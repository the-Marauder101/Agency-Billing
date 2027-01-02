import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import ConfirmButton from "@/components/ConfirmButton";
import { Field, MethodSelect, MonthPicker, ownerOnly, PayrollTabs, rupees } from "@/components/Finance";
import { inr, fmtDate, todayIST, plural } from "@/lib/money";
import { isPeriod, periodLabel } from "@/lib/period";
import { payrollCost, payrollMonth, takeHome } from "@/lib/reports";
import { deletePayrollEntry, markPayrollPaid, preparePayroll, savePayrollEntry } from "@/lib/finance-actions";

export const dynamic = "force-dynamic";

export default async function Payroll({ searchParams }: { searchParams: Promise<{ m?: string; edit?: string; msg?: string; error?: string }> }) {
  await ownerOnly();
  const { m, edit, msg, error } = await searchParams;
  const month = isPeriod(m) ? m : todayIST().slice(0, 7);
  const { rows, people, missing } = await payrollMonth(month);
  const unpaid = rows.filter((r) => !r.paid_on);
  const editing = rows.find((r) => r.id === edit);
  const total = (f: (r: (typeof rows)[number]) => number, list = rows) => list.reduce((s, r) => s + f(r), 0);

  return (
    <Shell>
      <PageHeader title="Payroll" sub="Salaries month by month. Only the main admin can see this." />
      <Flash msg={msg} error={error} />
      <PayrollTabs on="month" />
      <div className="row" style={{ marginBottom: 14 }}>
        <MonthPicker month={month} href={(p) => `/payroll?m=${p}`} />
        {missing.length > 0 && (
          <form action={preparePayroll} className="spacer"><input type="hidden" name="period" value={month} />
            <button>{rows.length ? `Add ${plural(missing.length, "missing person").replace("persons", "people")}` : `Prepare ${periodLabel(month)} payroll`}</button>
          </form>
        )}
      </div>
      {!people.length && <p className="notice">Start by adding your team and their monthly salaries under <Link href="/payroll/people">People</Link>.</p>}
      {rows.length > 0 && (
        <div className="stats">
          <div className="stat"><small>Take-home</small><b className="num">{inr(total(takeHome))}</b><div className="hint">{plural(rows.length, "person").replace("persons", "people")}</div></div>
          <div className={`stat${unpaid.length ? " bad" : ""}`}><small>Still to pay</small><b className="num">{inr(total(takeHome, unpaid))}</b></div>
          <div className="stat"><small>Deductions</small><b className="num">{inr(total((r) => r.deductions_paise))}</b><div className="hint">TDS, PF and so on</div></div>
          <div className="stat"><small>Cost to the business</small><b className="num">{inr(total(payrollCost))}</b><div className="hint">used in the P&amp;L</div></div>
        </div>
      )}
      {editing && (
        <div className="card">
          <h3>{editing.employees.name}, {periodLabel(month)}</h3>
          <form action={savePayrollEntry} key={editing.id}>
            <input type="hidden" name="id" value={editing.id} /><input type="hidden" name="period" value={month} />
            <div className="grid">
              <Field id="salary" label="Salary this month (₹)" help="Lower it for unpaid leave."><input id="salary" name="salary" inputMode="decimal" defaultValue={rupees(editing.salary_paise)} /></Field>
              <Field id="bonus" label="Bonus or extra pay (₹)"><input id="bonus" name="bonus" inputMode="decimal" defaultValue={rupees(editing.bonus_paise)} /></Field>
              <Field id="deductions" label="Deductions (₹)" help="TDS, PF, professional tax or an advance taken back."><input id="deductions" name="deductions" inputMode="decimal" defaultValue={rupees(editing.deductions_paise)} /></Field>
              <Field id="employer" label="Employer PF / ESI (₹)" help="Your share, on top of salary."><input id="employer" name="employer" inputMode="decimal" defaultValue={rupees(editing.employer_paise)} /></Field>
              <Field id="paid_on" label="Paid on"><input id="paid_on" type="date" name="paid_on" defaultValue={editing.paid_on ?? ""} /></Field>
              <Field id="method" label="Paid by"><MethodSelect id="method" value={editing.method} /></Field>
              <Field id="reference" label="Reference"><input id="reference" name="reference" defaultValue={editing.reference ?? ""} maxLength={200} /></Field>
              <Field id="notes" label="Notes"><input id="notes" name="notes" defaultValue={editing.notes ?? ""} maxLength={500} /></Field>
            </div>
            <div className="form-actions">
              <button>Save</button><Link className="btn secondary" href={`/payroll?m=${month}`}>Cancel</Link>
              <ConfirmButton className="danger" ask={`Remove ${editing.employees.name} from ${periodLabel(month)}?`} formAction={deletePayrollEntry}>Remove from this month</ConfirmButton>
            </div>
          </form>
        </div>
      )}
      <div className="card flush">
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th className="r">Salary</th><th className="r">Bonus</th><th className="r">Deductions</th><th className="r">Take-home</th><th className="r">Employer PF / ESI</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.employees.name}</b>{(r.employees.role || r.notes) && <div className="muted">{[r.employees.role, r.notes].filter(Boolean).join(" · ")}</div>}</td>
                  <td className="r num">{inr(r.salary_paise)}</td>
                  <td className="r num">{r.bonus_paise ? inr(r.bonus_paise) : "—"}</td>
                  <td className="r num">{r.deductions_paise ? inr(r.deductions_paise) : "—"}</td>
                  <td className="r num"><b>{inr(takeHome(r))}</b></td>
                  <td className="r num">{r.employer_paise ? inr(r.employer_paise) : "—"}</td>
                  <td>{r.paid_on ? <><Pill s="paid" /><div className="muted">{fmtDate(r.paid_on)}</div></> : <Pill s="pending" />}</td>
                  <td className="r"><Link className="btn secondary sm" href={`/payroll?m=${month}&edit=${r.id}`}>Edit</Link></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={8} className="empty">No payroll for {periodLabel(month)} yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {unpaid.length > 0 && (
        <form action={markPayrollPaid} className="card row">
          <input type="hidden" name="period" value={month} />
          <span>Mark {unpaid.length === 1 ? "the unpaid salary" : `all ${unpaid.length} unpaid`} as paid on</span>
          <input type="date" name="paid_on" aria-label="Paid on" defaultValue={todayIST()} required style={{ width: "auto" }} />
          <span>by</span><div style={{ width: 160 }}><MethodSelect id="bulk-method" value="bank transfer" /></div>
          <button>Mark paid</button>
        </form>
      )}
    </Shell>
  );
}
