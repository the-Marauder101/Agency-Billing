"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, must, type Employee, type RecurringExpense } from "./db";
import { requireOwner } from "./session";
import { toPaise, todayIST, plural } from "./money";
import { addMonths, employedIn, isPeriod, periodLabel, salaryFor } from "./period";
import { postRecurringExpenses } from "./expenses";

// Expenses, payroll and reports show salaries and profit, so every action here is for the main admin only.

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const opt = (f: FormData, k: string) => str(f, k) || null;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** Goes back to a page with a message. `to` may already have a query. */
function back(to: string, kind: "msg" | "error", text: string): never {
  redirect(`${to}${to.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(text)}`);
}
/** An amount field in paise; empty is 0, anything unreadable or negative is NaN. */
const money = (f: FormData, k: string) => {
  const n = toPaise(str(f, k) || "0");
  return n >= 0 ? n : NaN;
};

function costFields(f: FormData, failTo: string, allowZero = false) {
  const amount_paise = money(f, "amount"), gst_paise = money(f, "gst");
  if (!str(f, "vendor") || !str(f, "category_id")) back(failTo, "error", "Enter who it was paid to and pick a category.");
  if (!(amount_paise > 0 || (allowZero && amount_paise === 0))) back(failTo, "error", allowZero ? "Enter a valid amount." : "Enter an amount above zero.");
  if (!(gst_paise <= amount_paise)) back(failTo, "error", "GST can't be more than the total amount.");
  return { vendor: str(f, "vendor"), category_id: str(f, "category_id"), description: opt(f, "description"), client_id: opt(f, "client_id"), amount_paise, gst_paise };
}

// ---------- Expenses ----------

export async function saveExpense(f: FormData) {
  await requireOwner();
  const id = str(f, "id"), spent_on = str(f, "spent_on"), paid_on = opt(f, "paid_on");
  const month = isDate(spent_on) ? spent_on.slice(0, 7) : todayIST().slice(0, 7);
  const list = `/expenses?m=${month}`;
  const failTo = id ? `${list}&edit=${id}` : list;
  if (!isDate(spent_on) || (paid_on && !isDate(paid_on))) back(failTo, "error", "Enter a valid date.");
  const row = { ...costFields(f, failTo), spent_on, paid_on, method: opt(f, "method"), reference: opt(f, "reference") };
  if (id) must(await db().from("expenses").update(row).eq("id", id).select("id"), "update expense");
  else must(await db().from("expenses").insert(row).select("id"), "add expense");
  revalidatePath("/expenses");
  back(list, "msg", id ? "Expense saved." : "Expense added.");
}

const listOf = (f: FormData) => (str(f, "view") === "unpaid" ? "/expenses?view=unpaid" : `/expenses?m=${isPeriod(str(f, "m")) ? str(f, "m") : todayIST().slice(0, 7)}`);

export async function markExpensePaid(f: FormData) {
  await requireOwner();
  must(await db().from("expenses").update({ paid_on: todayIST() }).eq("id", str(f, "id")).is("paid_on", null).select("id"), "mark expense paid");
  revalidatePath("/expenses");
  back(listOf(f), "msg", "Marked as paid today.");
}

export async function deleteExpense(f: FormData) {
  await requireOwner();
  must(await db().from("expenses").delete().eq("id", str(f, "id")).select("id"), "delete expense");
  revalidatePath("/expenses");
  back(listOf(f), "msg", "Expense deleted.");
}

// ---------- Repeating costs ----------

const REPEATING = "/expenses/recurring";

/** Treats everything before this month as already added. */
function lastMonthOr(posted: string | null): string {
  const last = addMonths(todayIST().slice(0, 7), -1);
  return posted && posted > last ? posted : last;
}

export async function saveRecurring(f: FormData) {
  await requireOwner();
  const id = str(f, "id");
  const failTo = id ? `${REPEATING}?edit=${id}` : REPEATING;
  const day = Number(str(f, "day_of_month") || 1), every = Number(str(f, "every_months") || 1), end = opt(f, "end_period");
  if (!Number.isInteger(day) || day < 1 || day > 31) back(failTo, "error", "The day must be between 1 and 31.");
  if (![1, 3, 12].includes(every)) back(failTo, "error", "Pick how often it repeats.");
  if (end && !isPeriod(end)) back(failTo, "error", "Enter the last month as YYYY-MM, such as 2027-03.");
  const row = { ...costFields(f, failTo, true), day_of_month: day, every_months: every, end_period: end, auto_paid: f.get("auto_paid") === "on" };
  let savedId = id;
  if (id) {
    // A cost that had no amount until now starts this month instead of filling in every past one.
    const old = must(await db().from("recurring_expenses").select("amount_paise, posted_through").eq("id", id).single(), "repeating cost") as Pick<RecurringExpense, "amount_paise" | "posted_through">;
    const posted_through = old.amount_paise ? old.posted_through : lastMonthOr(old.posted_through);
    must(await db().from("recurring_expenses").update({ ...row, posted_through }).eq("id", id).select("id"), "update repeating cost");
  } else {
    const start = str(f, "start_period") || todayIST().slice(0, 7);
    if (!isPeriod(start)) back(failTo, "error", "Enter the first month as YYYY-MM, such as 2026-04.");
    if (start < addMonths(todayIST().slice(0, 7), -36)) back(failTo, "error", "The first month can be at most 3 years ago.");
    if (end && end < start) back(failTo, "error", "The last month is before the first month.");
    savedId = (must(await db().from("recurring_expenses").insert({ ...row, start_period: start }).select("id").single(), "add repeating cost") as { id: string }).id;
  }
  const added = await postRecurringExpenses(todayIST(), savedId);
  revalidatePath("/expenses");
  back(REPEATING, "msg", added ? `Saved, and ${added === 1 ? "1 expense" : `${added} expenses`} added up to today.` : "Saved.");
}

/** Stop or restart. Restarting skips the months it was stopped for. */
export async function setRecurringActive(f: FormData) {
  await requireOwner();
  const id = str(f, "id"), active = str(f, "active") === "on";
  const r = must(await db().from("recurring_expenses").select("*").eq("id", id).single(), "repeating cost") as RecurringExpense;
  const posted_through = active && !r.active ? lastMonthOr(r.posted_through) : r.posted_through;
  must(await db().from("recurring_expenses").update({ active, posted_through }).eq("id", id).select("id"), "update repeating cost");
  if (active) await postRecurringExpenses(todayIST(), id);
  revalidatePath("/expenses");
  back(REPEATING, "msg", active ? `${r.vendor} will be added again from this month.` : `${r.vendor} stopped. Expenses already added stay.`);
}

// ---------- Categories ----------

export async function saveCategory(f: FormData) {
  await requireOwner();
  const id = str(f, "id"), name = str(f, "name");
  if (!name) back("/expenses/categories", "error", "Enter a name.");
  const { error } = id
    ? await db().from("expense_categories").update({ name, active: f.get("active") === "on", is_cost: f.get("is_cost") === "on" }).eq("id", id)
    : await db().from("expense_categories").insert({ name, is_cost: f.get("is_cost") === "on" });
  if (error?.code === "23505") back("/expenses/categories", "error", `There is already a category called "${name}".`);
  if (error) throw new Error(`save category: ${error.message}`);
  revalidatePath("/expenses");
  back("/expenses/categories", "msg", "Saved.");
}

// ---------- Payroll ----------

export async function saveEmployee(f: FormData) {
  await requireOwner();
  const id = str(f, "id"), failTo = id ? `/payroll/people?edit=${id}` : "/payroll/people";
  const row = { name: str(f, "name"), role: opt(f, "role"), monthly_paise: money(f, "monthly"), joined_on: opt(f, "joined_on"), left_on: opt(f, "left_on") };
  if (!row.name || !(row.monthly_paise >= 0)) back(failTo, "error", "Enter a name and a valid monthly salary.");
  if ((row.joined_on && !isDate(row.joined_on)) || (row.left_on && !isDate(row.left_on))) back(failTo, "error", "Enter a valid date.");
  if (row.joined_on && row.left_on && row.left_on < row.joined_on) back(failTo, "error", "The last day is before the joining date.");
  if (id) must(await db().from("employees").update(row).eq("id", id).select("id"), "update person");
  else must(await db().from("employees").insert(row).select("id"), "add person");
  revalidatePath("/payroll");
  back("/payroll/people", "msg", id ? "Saved. Months already prepared keep their old amounts." : `${row.name} added.`);
}

export async function deleteEmployee(f: FormData) {
  await requireOwner();
  const { error } = await db().from("employees").delete().eq("id", str(f, "id"));
  if (error?.code === "23503") back("/payroll/people", "error", "They have salary entries, so they can't be deleted. Enter their last day instead.");
  if (error) throw new Error(`delete person: ${error.message}`);
  revalidatePath("/payroll");
  back("/payroll/people", "msg", "Person deleted.");
}

const monthOf = (f: FormData) => {
  const m = str(f, "period");
  if (!isPeriod(m)) throw new Error("Invalid month");
  return m;
};

/** Adds everyone employed that month who isn't on it yet, at their monthly salary. */
export async function preparePayroll(f: FormData) {
  await requireOwner();
  const period = monthOf(f);
  const people = (must(await db().from("employees").select("*"), "people") as Employee[]).filter((e) => employedIn(e, period));
  const added = people.length ? must(await db().from("payroll_entries").upsert(
    people.map((e) => ({ employee_id: e.id, period, salary_paise: salaryFor(e, period) })),
    { onConflict: "employee_id,period", ignoreDuplicates: true },
  ).select("id"), "prepare payroll") as unknown[] : [];
  revalidatePath("/payroll");
  back(`/payroll?m=${period}`, "msg", added.length ? `${plural(added.length, "salary entry").replace("entrys", "entries")} added for ${periodLabel(period)}.` : "Everyone is already on this month.");
}

export async function savePayrollEntry(f: FormData) {
  await requireOwner();
  const id = str(f, "id"), list = `/payroll?m=${monthOf(f)}`, failTo = `${list}&edit=${id}`;
  const row = {
    salary_paise: money(f, "salary"), bonus_paise: money(f, "bonus"), deductions_paise: money(f, "deductions"), employer_paise: money(f, "employer"),
    paid_on: opt(f, "paid_on"), method: opt(f, "method"), reference: opt(f, "reference"), notes: opt(f, "notes"),
  };
  if ([row.salary_paise, row.bonus_paise, row.deductions_paise, row.employer_paise].some(Number.isNaN)) back(failTo, "error", "Enter valid amounts.");
  if (row.deductions_paise > row.salary_paise + row.bonus_paise) back(failTo, "error", "Deductions can't be more than salary plus bonus.");
  if (row.paid_on && !isDate(row.paid_on)) back(failTo, "error", "Enter a valid date.");
  must(await db().from("payroll_entries").update(row).eq("id", id).select("id"), "update salary");
  revalidatePath("/payroll");
  back(list, "msg", "Saved.");
}

export async function deletePayrollEntry(f: FormData) {
  await requireOwner();
  must(await db().from("payroll_entries").delete().eq("id", str(f, "id")).select("id"), "remove salary entry");
  revalidatePath("/payroll");
  back(`/payroll?m=${monthOf(f)}`, "msg", "Removed from this month.");
}

export async function markPayrollPaid(f: FormData) {
  await requireOwner();
  const period = monthOf(f), paid_on = str(f, "paid_on");
  if (!isDate(paid_on)) back(`/payroll?m=${period}`, "error", "Enter the date salaries were paid.");
  const rows = must(await db().from("payroll_entries").update({ paid_on, method: opt(f, "method") }).eq("period", period).is("paid_on", null).select("id"), "mark salaries paid") as unknown[];
  revalidatePath("/payroll");
  back(`/payroll?m=${period}`, "msg", `${rows.length} marked as paid.`);
}
