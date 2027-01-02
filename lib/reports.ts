import "server-only";
import { db, fetchAll, must, type Expense, type PayrollEntry, type Employee } from "./db";
import { balanceOf, daysBetween, todayIST } from "./money";
import { addMonths, employedIn, firstDay, fyPeriods, lastDay, periodLabel } from "./period";

/** invoiced: counted on the invoice / bill date. received: counted when the money moved. */
export type Basis = "invoiced" | "received";

/** One report, shown on screen and downloaded as CSV from the same rows. `pct` cells are percentages, the rest paise. */
export type ReportRow = { label: string; cells: (number | null)[]; kind?: "head" | "total" | "pct" };
export type Report = { title: string; columns: string[]; rows: ReportRow[] };

type Named = { name: string; company: string | null } | null;
type InvoiceRow = {
  id: string; client_id: string; issue_date: string; subtotal_paise: number; total_paise: number;
  cgst_paise: number; sgst_paise: number; igst_paise: number; clients: Named;
};
type PaymentRow = {
  id: string; invoice_id: string; amount_paise: number; method: string; paid_at: string;
  invoices: { client_id: string; subtotal_paise: number; total_paise: number; status: string; clients: Named };
};
const clientName = (c: Named) => c?.company || c?.name || "Unknown client";
const istDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

const ISSUED = ["issued", "overdue", "paid"];

const invoicesIn = (from: string, to: string) => fetchAll<InvoiceRow>("invoices", (a, b) => db().from("invoices")
  .select("id, client_id, issue_date, subtotal_paise, total_paise, cgst_paise, sgst_paise, igst_paise, clients(name, company)")
  .in("status", ISSUED).gte("issue_date", from).lte("issue_date", to).order("id").range(a, b));

const paymentsUpTo = (to: string) => fetchAll<PaymentRow>("payments", (a, b) => db().from("invoice_payments")
  .select("id, invoice_id, amount_paise, method, paid_at, invoices!inner(client_id, subtotal_paise, total_paise, status, clients(name, company))")
  .in("invoices.status", ISSUED).lte("paid_at", to + "T23:59:59.999+05:30").order("paid_at").order("id").range(a, b));

export type Income = { month: string; client: string; paise: number };

/**
 * The before-GST share of each receipt. Each invoice is rounded on its running total, so once it is
 * fully paid its receipts add up to exactly its subtotal. `payments` must be in date order.
 */
export function incomeFromPayments(payments: PaymentRow[]): (Income & { day: string })[] {
  const paid = new Map<string, number>();
  return payments.map((p) => {
    const before = paid.get(p.invoice_id) ?? 0;
    const after = before + p.amount_paise;
    paid.set(p.invoice_id, after);
    const share = (n: number) => Math.round((n * p.invoices.subtotal_paise) / p.invoices.total_paise);
    const day = istDay(p.paid_at);
    return { day, month: day.slice(0, 7), client: clientName(p.invoices.clients), paise: share(after) - share(before) };
  });
}

async function incomeIn(basis: Basis, from: string, to: string): Promise<Income[]> {
  if (basis === "received") return incomeFromPayments(await paymentsUpTo(to)).filter((i) => i.day >= from);
  return (await invoicesIn(from, to)).map((i) => ({ month: i.issue_date.slice(0, 7), client: clientName(i.clients), paise: i.subtotal_paise }));
}

type ExpenseRow = Expense & { expense_categories: { name: string; is_cost: boolean }; clients: Named };
const expensesIn = (basis: Basis, from: string, to: string) => {
  const col = basis === "received" ? "paid_on" : "spent_on";
  return fetchAll<ExpenseRow>("expenses", (a, b) => db().from("expenses").select("*, expense_categories(name, is_cost), clients(name, company)")
    .gte(col, from).lte(col, to).order(col).order("id").range(a, b));
};
type PayRow = PayrollEntry & { employees: { name: string } };
const payrollIn = (basis: Basis, periods: string[]) => {
  const first = periods[0], last = periods[periods.length - 1];
  return fetchAll<PayRow>("payroll", (a, b) => {
    const q = db().from("payroll_entries").select("*, employees(name)");
    return (basis === "received" ? q.gte("paid_on", firstDay(first)).lte("paid_on", lastDay(last)) : q.gte("period", first).lte("period", last))
      .order("period").order("id").range(a, b);
  });
};
export const payrollCost = (p: Pick<PayrollEntry, "salary_paise" | "bonus_paise" | "employer_paise">) => p.salary_paise + p.bonus_paise + p.employer_paise;
export const takeHome = (p: Pick<PayrollEntry, "salary_paise" | "bonus_paise" | "deductions_paise">) => p.salary_paise + p.bonus_paise - p.deductions_paise;
const isCost = (e: ExpenseRow) => e.expense_categories.is_cost;
/** GST that will be claimed back is not a cost. */
const expenseCost = (e: Expense) => e.amount_paise - e.gst_paise;

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export async function profitAndLoss(fy: number, basis: Basis) {
  let periods = fyPeriods(fy, todayIST().slice(0, 7));
  if (!periods.length) return null;
  const from = firstDay(periods[0]), to = lastDay(periods[periods.length - 1]);
  const [income, allExpenses, payroll] = await Promise.all([incomeIn(basis, from, to), expensesIn(basis, from, to), payrollIn(basis, periods)]);
  const expenses = allExpenses.filter(isCost), moved = allExpenses.filter((e) => !isCost(e));
  const payMonth = (r: PayRow) => (basis === "received" ? r.paid_on!.slice(0, 7) : r.period);
  const expenseMonth = (e: Expense) => (basis === "received" ? e.paid_on! : e.spent_on).slice(0, 7);

  // Start at the first month with anything in it, so a new set of books isn't mostly empty columns.
  const first = [...income.map((i) => i.month), ...allExpenses.map(expenseMonth), ...payroll.map(payMonth)].sort()[0] ?? periods[periods.length - 1];
  periods = periods.filter((p) => p >= first);

  const perMonth = <T,>(rows: T[], month: (r: T) => string, paise: (r: T) => number) =>
    periods.map((p) => sum(rows.filter((r) => month(r) === p).map(paise)));
  const withTotal = (months: number[]) => [...months, sum(months)];

  const revenue = withTotal(perMonth(income, (i) => i.month, (i) => i.paise));
  const people = withTotal(perMonth(payroll, payMonth, payrollCost));
  const byCategory = (list: ExpenseRow[], paise: (e: Expense) => number) => [...new Set(list.map((e) => e.expense_categories.name))].map((name) => ({
    label: name, cells: withTotal(perMonth(list.filter((e) => e.expense_categories.name === name), expenseMonth, paise)),
  })).sort((a, b) => b.cells[periods.length] - a.cells[periods.length]);
  const categories = byCategory(expenses, expenseCost);
  const costs = people.map((c, i) => c + sum(categories.map((k) => k.cells[i])));
  const profit = revenue.map((r, i) => r - costs[i]);
  const last = periods.length;

  const report: Report = {
    title: "Profit and loss",
    columns: [...periods.map((p) => periodLabel(p, "short")), "Total"],
    rows: [
      { label: "Revenue (before GST)", cells: revenue, kind: "total" },
      { label: "Costs", cells: [], kind: "head" },
      { label: "Payroll", cells: people },
      ...categories,
      { label: "Total costs", cells: costs, kind: "total" },
      { label: "Net profit", cells: profit, kind: "total" },
      { label: "Net profit margin", cells: profit.map((p, i) => pct(p, revenue[i])), kind: "pct" },
      ...(moved.length ? [{ label: "Money out that is not a cost", cells: [], kind: "head" as const }, ...byCategory(moved, (e) => e.amount_paise)] : []),
    ],
  };
  return { report, totals: { revenue: revenue[last], payroll: people[last], expenses: costs[last] - people[last], profit: profit[last], margin: pct(profit[last], revenue[last]) } };
}

/** Finished months with people employed but no payroll entered, which would make profit look too high. */
export async function monthsMissingPayroll(fy: number): Promise<string[]> {
  const current = todayIST().slice(0, 7);
  const [employees, entries] = await Promise.all([
    fetchAll<Employee>("people", (a, b) => db().from("employees").select("*").order("id").range(a, b)),
    fetchAll<{ period: string }>("payroll", (a, b) => db().from("payroll_entries").select("period").order("id").range(a, b)),
  ]);
  const done = new Set(entries.map((e) => e.period));
  const start = [...done].sort()[0] ?? addMonths(current, -1);
  return fyPeriods(fy, addMonths(current, -1)).filter((p) => p >= start && !done.has(p) && employees.some((e) => employedIn(e, p)));
}

export async function clientProfit(fy: number, basis: Basis): Promise<Report | null> {
  const periods = fyPeriods(fy, todayIST().slice(0, 7));
  if (!periods.length) return null;
  const from = firstDay(periods[0]), to = lastDay(periods[periods.length - 1]);
  const [income, allExpenses, payroll] = await Promise.all([incomeIn(basis, from, to), expensesIn(basis, from, to), payrollIn(basis, periods)]);
  const expenses = allExpenses.filter(isCost);
  const revenue = new Map<string, number>(), cost = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  income.forEach((i) => add(revenue, i.client, i.paise));
  expenses.filter((e) => e.client_id).forEach((e) => add(cost, clientName(e.clients), expenseCost(e)));
  const row = (label: string, r: number, c: number, kind?: ReportRow["kind"]): ReportRow => ({ label, cells: [r, c, r - c], kind });
  const names = [...new Set([...revenue.keys(), ...cost.keys()])];
  const rows = names.map((n) => row(n, revenue.get(n) ?? 0, cost.get(n) ?? 0)).sort((a, b) => b.cells[2]! - a.cells[2]!);
  const shared = sum(expenses.filter((e) => !e.client_id).map(expenseCost)) + sum(payroll.map(payrollCost));
  const r = sum([...revenue.values()]), c = sum([...cost.values()]);
  return {
    title: "Profit by client", columns: ["Revenue (before GST)", "Spent on them", "Left over"],
    rows: [...rows, row("All clients", r, c, "total"), { label: "Payroll and costs not tied to a client", cells: [null, shared, -shared] }, row("Net profit", r, c + shared, "total")],
  };
}

/** GST charged on invoices less GST to claim on bills, by invoice and bill date. */
export async function gstSummary(fy: number): Promise<Report | null> {
  const periods = fyPeriods(fy, todayIST().slice(0, 7));
  if (!periods.length) return null;
  const from = firstDay(periods[0]), to = lastDay(periods[periods.length - 1]);
  const [invoices, expenses] = await Promise.all([invoicesIn(from, to), expensesIn("invoiced", from, to)]);
  const line = (inv: InvoiceRow[], exp: Expense[]) => {
    const [cgst, sgst, igst] = (["cgst_paise", "sgst_paise", "igst_paise"] as const).map((k) => sum(inv.map((i) => i[k])));
    const credit = sum(exp.map((e) => e.gst_paise));
    return [sum(inv.map((i) => i.subtotal_paise)), cgst, sgst, igst, credit, cgst + sgst + igst - credit];
  };
  return {
    title: "GST summary", columns: ["Invoiced before GST", "CGST", "SGST", "IGST", "GST to claim on bills", "Net GST"],
    rows: [
      ...periods.map((p) => ({ label: periodLabel(p), cells: line(invoices.filter((i) => i.issue_date.startsWith(p)), expenses.filter((e) => e.spent_on.startsWith(p))) })),
      { label: "Total", cells: line(invoices, expenses), kind: "total" as const },
    ],
  };
}

/** TDS clients deducted, by quarter, to check against Form 26AS. */
export async function tdsByClient(fy: number): Promise<Report> {
  const from = `${fy}-04-01`, to = `${fy + 1}-03-31`;
  const rows = new Map<string, number[]>();
  for (const p of await paymentsUpTo(to)) {
    const day = istDay(p.paid_at);
    if (p.method !== "tds" || day < from) continue;
    const name = clientName(p.invoices.clients);
    const q = rows.get(name) ?? [0, 0, 0, 0];
    q[Math.floor(((Number(day.slice(5, 7)) + 8) % 12) / 3)] += p.amount_paise;
    rows.set(name, q);
  }
  const all = [...rows].sort(([a], [b]) => a.localeCompare(b));
  const total = [0, 1, 2, 3].map((i) => sum(all.map(([, q]) => q[i])));
  return {
    title: "TDS deducted by clients", columns: ["Apr–Jun", "Jul–Sep", "Oct–Dec", "Jan–Mar", "Total"],
    rows: [...all.map(([label, q]) => ({ label, cells: [...q, sum(q)] })), ...(all.length ? [{ label: "Total", cells: [...total, sum(total)], kind: "total" as const }] : [])],
  };
}

/** What clients owe today (GST included), by how late it is. */
export async function owedToYou(): Promise<Report> {
  const today = todayIST();
  const open = await fetchAll<{ total_paise: number; amount_paid_paise: number; due_date: string | null; clients: Named }>("unpaid invoices", (a, b) =>
    db().from("invoices").select("id, total_paise, amount_paid_paise, due_date, clients(name, company)").in("status", ["issued", "overdue"]).order("id").range(a, b));
  const rows = new Map<string, number[]>();
  for (const i of open) {
    const late = i.due_date ? daysBetween(i.due_date, today) : 0;
    const q = rows.get(clientName(i.clients)) ?? [0, 0, 0, 0];
    q[late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : 3] += balanceOf(i);
    rows.set(clientName(i.clients), q);
  }
  const all = [...rows].map(([label, q]) => ({ label, cells: [...q, sum(q)] })).sort((a, b) => b.cells[4] - a.cells[4]);
  return {
    title: "Clients owe you", columns: ["Not due yet", "1–30 days late", "31–60 days late", "Over 60 days late", "Total"],
    rows: [...all, ...(all.length ? [{ label: "Total", cells: [0, 1, 2, 3, 4].map((i) => sum(all.map((r) => r.cells[i]))), kind: "total" as const }] : [])],
  };
}

/** Bills and salaries not marked paid. */
export async function youOwe(): Promise<Report> {
  const [bills, pay] = await Promise.all([
    fetchAll<Expense>("unpaid bills", (a, b) => db().from("expenses").select("*").is("paid_on", null).order("spent_on").order("id").range(a, b)),
    fetchAll<PayRow>("unpaid salaries", (a, b) => db().from("payroll_entries").select("*, employees(name)").is("paid_on", null).order("period").order("id").range(a, b)),
  ]);
  const byMonth = new Map<string, number>();
  pay.forEach((p) => byMonth.set(p.period, (byMonth.get(p.period) ?? 0) + takeHome(p)));
  const rows = [
    ...[...byMonth].map(([p, n]) => ({ label: `Salaries, ${periodLabel(p)}`, cells: [n] })),
    ...bills.map((b) => ({ label: `${b.vendor}, ${periodLabel(b.spent_on.slice(0, 7))}`, cells: [b.amount_paise] })),
  ];
  return { title: "You owe", columns: ["Amount"], rows: [...rows, ...(rows.length ? [{ label: "Total", cells: [sum(rows.map((r) => r.cells[0]))], kind: "total" as const }] : [])] };
}

/** Full-year lists for the accountant, as CSV cells. */
export async function expenseList(fy: number): Promise<(string | number)[][]> {
  const rows = await expensesIn("invoiced", `${fy}-04-01`, `${fy + 1}-03-31`);
  return [["Bill date", "Category", "Paid to", "Details", "Client", "Amount", "GST to claim", "Paid on", "Method", "Reference"],
    ...rows.map((e) => [e.spent_on, e.expense_categories.name, e.vendor, e.description ?? "", e.clients ? clientName(e.clients) : "", e.amount_paise / 100, e.gst_paise / 100, e.paid_on ?? "", e.method ?? "", e.reference ?? ""])];
}
export async function payrollRegister(fy: number): Promise<(string | number)[][]> {
  const rows = await payrollIn("invoiced", [`${fy}-04`, `${fy + 1}-03`]);
  return [["Month", "Name", "Salary", "Bonus", "Deductions", "Take-home", "Employer PF/ESI", "Total cost", "Paid on", "Method", "Reference", "Notes"],
    ...rows.map((p) => [p.period, p.employees.name, p.salary_paise / 100, p.bonus_paise / 100, p.deductions_paise / 100, takeHome(p) / 100, p.employer_paise / 100, payrollCost(p) / 100, p.paid_on ?? "", p.method ?? "", p.reference ?? "", p.notes ?? ""])];
}

export const reportCells = (r: Report): (string | number)[][] => [["", ...r.columns],
  ...r.rows.map((row) => [row.label, ...row.cells.map((c) => (c === null ? "" : row.kind === "pct" ? `${c}%` : c / 100))])];

/** Text starting with = + - @ gets an apostrophe so a spreadsheet can't run it as a formula. */
export const toCsv = (rows: (string | number)[][]) => "\uFEFF" + rows.map((r) => r.map((c) => {
  if (typeof c === "number") return String(c);
  const safe = /^[=+\-@\t\r]/.test(c) && !/^-?[\d.]+%$/.test(c) ? `'${c}` : c;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}).join(",")).join("\r\n") + "\r\n";

/** People for a payroll month who aren't on it yet. */
export async function payrollMonth(period: string) {
  const [entries, employees] = await Promise.all([
    db().from("payroll_entries").select("*, employees(name, role)").eq("period", period).order("created_at").order("id"),
    db().from("employees").select("*").order("name"),
  ]);
  const rows = must(entries, "payroll") as (PayrollEntry & { employees: { name: string; role: string | null } })[];
  const people = must(employees, "people") as Employee[];
  const on = new Set(rows.map((r) => r.employee_id));
  return { rows: rows.sort((a, b) => a.employees.name.localeCompare(b.employees.name)), people, missing: people.filter((e) => employedIn(e, period) && !on.has(e.id)) };
}
