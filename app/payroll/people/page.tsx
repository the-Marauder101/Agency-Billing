import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import ConfirmButton from "@/components/ConfirmButton";
import { Field, ownerOnly, PayrollTabs, rupees } from "@/components/Finance";
import { db, must, type Employee } from "@/lib/db";
import { inr, fmtDate, todayIST } from "@/lib/money";
import { deleteEmployee, saveEmployee } from "@/lib/finance-actions";

export const dynamic = "force-dynamic";

export default async function People({ searchParams }: { searchParams: Promise<{ edit?: string; msg?: string; error?: string }> }) {
  await ownerOnly();
  const { edit, msg, error } = await searchParams;
  const today = todayIST();
  const all = must(await db().from("employees").select("*").order("name"), "people") as Employee[];
  const gone = (e: Employee) => !!e.left_on && e.left_on < today;
  const rows = [...all.filter((e) => !gone(e)), ...all.filter(gone)];
  const editing = all.find((e) => e.id === edit);
  return (
    <Shell>
      <PageHeader title="Payroll" sub="Everyone you pay a monthly salary. This is not the Team page: adding someone here gives them no login." />
      <Flash msg={msg} error={error} />
      <PayrollTabs on="people" />
      <div className="split">
        <div className="card flush">
          <div className="card-head"><h3>People</h3><div className="actions num"><b>{inr(all.filter((e) => !gone(e)).reduce((s, e) => s + e.monthly_paise, 0))}</b><span className="muted">a month</span></div></div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th className="r">Monthly salary</th><th>Joined</th><th>Status</th><th /></tr></thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} style={{ opacity: gone(e) ? .55 : 1 }}>
                    <td><b>{e.name}</b>{e.role && <div className="muted">{e.role}</div>}</td>
                    <td className="r num">{inr(e.monthly_paise)}</td>
                    <td>{fmtDate(e.joined_on)}</td>
                    <td><Pill s={gone(e) ? "inactive" : "active"} />{e.left_on && <div className="muted">Last day {fmtDate(e.left_on)}</div>}</td>
                    <td className="r"><Link className="btn secondary sm" href={`/payroll/people?edit=${e.id}`}>Edit</Link></td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={5} className="empty">Nobody added yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>{editing ? `Edit ${editing.name}` : "Add a person"}</h3>
          <form action={saveEmployee} key={editing?.id ?? "new"}>
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <div className="grid">
              <Field id="name" label="Name *"><input id="name" name="name" defaultValue={editing?.name} required maxLength={120} /></Field>
              <Field id="role" label="Role"><input id="role" name="role" defaultValue={editing?.role ?? ""} maxLength={120} /></Field>
              <Field id="monthly" label="Monthly salary (₹) *" help="Before deductions."><input id="monthly" name="monthly" inputMode="decimal" defaultValue={rupees(editing?.monthly_paise, true)} required /></Field>
              <Field id="joined_on" label="Joined on" help="A part month is worked out by days."><input id="joined_on" type="date" name="joined_on" defaultValue={editing?.joined_on ?? ""} /></Field>
              {editing && <Field id="left_on" label="Last day" help="Leave empty while they work with you."><input id="left_on" type="date" name="left_on" defaultValue={editing.left_on ?? ""} /></Field>}
            </div>
            <div className="form-actions">
              <button>{editing ? "Save changes" : "Add person"}</button>
              {editing && <><Link className="btn secondary" href="/payroll/people">Cancel</Link><ConfirmButton className="danger" ask={`Delete ${editing.name}?`} formAction={deleteEmployee}>Delete</ConfirmButton></>}
            </div>
          </form>
        </div>
      </div>
    </Shell>
  );
}
