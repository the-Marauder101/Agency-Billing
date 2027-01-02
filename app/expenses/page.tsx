import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import ConfirmButton from "@/components/ConfirmButton";
import { CostFields, ExpenseTabs, Field, MethodSelect, MonthPicker, ownerOnly, type ClientOption } from "@/components/Finance";
import { db, fetchAll, must, type Expense, type ExpenseCategory } from "@/lib/db";
import { inr, fmtDate, todayIST, plural } from "@/lib/money";
import { firstDay, isPeriod, lastDay } from "@/lib/period";
import { deleteExpense, markExpensePaid, saveExpense } from "@/lib/finance-actions";

export const dynamic = "force-dynamic";

type Row = Expense & { clients: { name: string; company: string | null } | null };
type Params = { m?: string; view?: string; cat?: string; edit?: string; msg?: string; error?: string };

export default async function Expenses({ searchParams }: { searchParams: Promise<Params> }) {
  await ownerOnly();
  const { m, view, cat, edit, msg, error } = await searchParams;
  const today = todayIST();
  const month = isPeriod(m) ? m : today.slice(0, 7);
  const unpaid = view === "unpaid";
  const [all, categories, clients] = await Promise.all([
    fetchAll<Row>("expenses", (a, b) => {
      const q = db().from("expenses").select("*, clients(name, company)");
      return (unpaid ? q.is("paid_on", null) : q.gte("spent_on", firstDay(month)).lte("spent_on", lastDay(month)))
        .order("spent_on", { ascending: unpaid }).order("id").range(a, b);
    }),
    db().from("expense_categories").select("id, name, is_cost, active").order("name").then((r) => must(r, "categories") as ExpenseCategory[]),
    db().from("clients").select("id, name, company").order("company").then((r) => must(r, "clients") as ClientOption[]),
  ]);
  const rows = all.filter((e) => !cat || e.category_id === cat);
  const editing = all.find((e) => e.id === edit);
  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const sum = (list: Row[]) => list.reduce((s, e) => s + e.amount_paise, 0);
  const due = rows.filter((e) => !e.paid_on);
  const here = unpaid ? "/expenses?view=unpaid" : `/expenses?m=${month}`;
  const defaultDate = month === today.slice(0, 7) ? today : firstDay(month);

  return (
    <Shell>
      <PageHeader title="Expenses" sub="Everything the business spends, except salaries. Only the main admin can see this." />
      <Flash msg={msg} error={error} />
      <ExpenseTabs on={unpaid ? "unpaid" : "list"} />
      <div className="row" style={{ marginBottom: 14 }}>
        {!unpaid && <MonthPicker month={month} href={(p) => `/expenses?m=${p}${cat ? `&cat=${cat}` : ""}`} />}
        <form className="row spacer">
          {unpaid ? <input type="hidden" name="view" value="unpaid" /> : <input type="hidden" name="m" value={month} />}
          <select name="cat" defaultValue={cat ?? ""} aria-label="Category" style={{ width: "auto" }}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button className="secondary">Show</button>
        </form>
      </div>
      <div className="split">
        <div className="card flush">
          <div className="card-head">
            <h3>{plural(rows.length, "expense")}</h3>
            <div className="actions num">{due.length > 0 && !unpaid && <span className="muted">{inr(sum(due))} to pay</span>}<b>{inr(sum(rows))}</b></div>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Date</th><th>Paid to</th><th className="r">Amount</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(e.spent_on)}</td>
                    <td>
                      <b>{e.vendor}</b>
                      <div className="muted">{[catName.get(e.category_id), e.clients && `for ${e.clients.company || e.clients.name}`, e.recurring_id && "repeating", e.description].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="r num">{inr(e.amount_paise)}{e.gst_paise > 0 && <div className="muted">{inr(e.gst_paise)} GST to claim</div>}</td>
                    <td>{e.paid_on ? <><Pill s="paid" /><div className="muted">{fmtDate(e.paid_on)}</div></> : <Pill s="pending" />}</td>
                    <td className="r">
                      <div className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                        {!e.paid_on && <form action={markExpensePaid}><input type="hidden" name="id" value={e.id} /><input type="hidden" name={unpaid ? "view" : "m"} value={unpaid ? "unpaid" : month} /><button className="secondary sm">Mark paid</button></form>}
                        <Link className="btn secondary sm" href={`${here}&edit=${e.id}`}>Edit</Link>
                      </div>
                    </td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={5} className="empty">{unpaid ? "Nothing waiting to be paid." : "No expenses for this month."}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>{editing ? "Edit expense" : "Add an expense"}</h3>
          <form action={saveExpense} key={editing?.id ?? `new-${month}`}>
            {editing && <><input type="hidden" name="id" value={editing.id} /><input type="hidden" name={unpaid ? "view" : "m"} value={unpaid ? "unpaid" : month} /></>}
            <div className="grid">
              <Field id="spent_on" label="Bill date *"><input id="spent_on" type="date" name="spent_on" defaultValue={editing?.spent_on ?? defaultDate} required /></Field>
              <CostFields c={editing} categories={categories} clients={clients} />
              <Field id="paid_on" label="Paid on" help="Leave empty if you haven't paid it yet."><input id="paid_on" type="date" name="paid_on" defaultValue={editing ? editing.paid_on ?? "" : defaultDate} /></Field>
              <Field id="method" label="Paid by"><MethodSelect id="method" value={editing?.method} /></Field>
              <Field id="reference" label="Bill or payment reference"><input id="reference" name="reference" defaultValue={editing?.reference ?? ""} maxLength={200} /></Field>
            </div>
            <div className="form-actions">
              <button>{editing ? "Save changes" : "Add expense"}</button>
              {editing && <><Link className="btn secondary" href={here}>Cancel</Link><ConfirmButton className="danger" ask="Delete this expense?" formAction={deleteExpense}>Delete</ConfirmButton></>}
            </div>
          </form>
          {!editing && <p className="help">Same cost every month? Add it once under <Link href="/expenses/recurring">Repeating</Link>.</p>}
        </div>
      </div>
    </Shell>
  );
}
