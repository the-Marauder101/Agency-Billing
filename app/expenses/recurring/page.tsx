import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import { CostFields, ExpenseTabs, Field, ownerOnly, type ClientOption } from "@/components/Finance";
import { db, must, type ExpenseCategory, type RecurringExpense } from "@/lib/db";
import { inr, todayIST } from "@/lib/money";
import { periodLabel } from "@/lib/period";
import { saveRecurring, setRecurringActive } from "@/lib/finance-actions";

export const dynamic = "force-dynamic";

const EVERY = { 1: "Every month", 3: "Every 3 months", 12: "Every year" } as const;

export default async function Recurring({ searchParams }: { searchParams: Promise<{ edit?: string; msg?: string; error?: string }> }) {
  await ownerOnly();
  const { edit, msg, error } = await searchParams;
  const [rows, categories, clients] = await Promise.all([
    db().from("recurring_expenses").select("*").order("active", { ascending: false }).order("vendor").then((r) => must(r, "repeating costs") as RecurringExpense[]),
    db().from("expense_categories").select("id, name, is_cost, active").order("name").then((r) => must(r, "categories") as ExpenseCategory[]),
    db().from("clients").select("id, name, company").order("company").then((r) => must(r, "clients") as ClientOption[]),
  ]);
  const month = todayIST().slice(0, 7);
  const editing = rows.find((r) => r.id === edit);
  const live = rows.filter((r) => r.active && (!r.end_period || r.end_period >= month));
  const perMonth = Math.round(live.reduce((s, r) => s + r.amount_paise / r.every_months, 0));
  const catName = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <Shell>
      <PageHeader title="Expenses" sub="Costs that repeat. Each one is added to Expenses by itself on its date. With an amount of 0 it stays on this list and adds nothing." />
      <Flash msg={msg} error={error} />
      <ExpenseTabs on="recurring" />
      <div className="split">
        <div className="card flush">
          <div className="card-head"><h3>Repeating costs</h3><div className="actions num"><b>{inr(perMonth)}</b><span className="muted">a month on average</span></div></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Paid to</th><th>When</th><th className="r">Amount</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} style={{ opacity: r.active ? 1 : .55 }}>
                    <td><b>{r.vendor}</b><div className="muted">{[catName.get(r.category_id), r.description].filter(Boolean).join(" · ")}</div></td>
                    <td>{EVERY[r.every_months]}, day {r.day_of_month}<div className="muted">From {periodLabel(r.start_period)}{r.end_period && ` to ${periodLabel(r.end_period)}`}{r.auto_paid && " · auto-debited"}</div></td>
                    <td className="r num">{r.amount_paise ? inr(r.amount_paise) : <span className="muted">Not set</span>}</td>
                    <td><Pill s={r.active ? "active" : "inactive"} /></td>
                    <td className="r">
                      <form action={setRecurringActive} className="row" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                        <input type="hidden" name="id" value={r.id} /><input type="hidden" name="active" value={r.active ? "off" : "on"} />
                        <Link className="btn secondary sm" href={`/expenses/recurring?edit=${r.id}`}>Edit</Link>
                        <button className="secondary sm">{r.active ? "Stop" : "Restart"}</button>
                      </form>
                    </td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={5} className="empty">Nothing repeats yet. Add rent, software or anything else you pay regularly.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>{editing ? `Edit ${editing.vendor}` : "Add a repeating cost"}</h3>
          {editing && <p className="muted">Changes apply from the next one. Expenses already added stay as they are.</p>}
          <form action={saveRecurring} key={editing?.id ?? "new"}>
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <div className="grid">
              <CostFields c={editing} categories={categories} clients={clients} />
              <Field id="every_months" label="Repeats"><select id="every_months" name="every_months" defaultValue={editing?.every_months ?? 1}>{Object.entries(EVERY).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
              <Field id="day_of_month" label="Day of the month"><input id="day_of_month" type="number" name="day_of_month" min={1} max={31} defaultValue={editing?.day_of_month ?? 1} required /></Field>
              {!editing && <Field id="start_period" label="First month" help="A past month fills in every one since then."><input id="start_period" type="month" name="start_period" defaultValue={month} placeholder="YYYY-MM" required /></Field>}
              <Field id="end_period" label="Last month" help="Leave empty to keep going."><input id="end_period" type="month" name="end_period" defaultValue={editing?.end_period ?? ""} placeholder="YYYY-MM" /></Field>
            </div>
            <label className="check"><input type="checkbox" name="auto_paid" defaultChecked={editing?.auto_paid} /> Auto-debited, so record it as paid</label>
            <div className="form-actions"><button>{editing ? "Save changes" : "Add repeating cost"}</button>{editing && <Link className="btn secondary" href="/expenses/recurring">Cancel</Link>}</div>
          </form>
        </div>
      </div>
    </Shell>
  );
}
