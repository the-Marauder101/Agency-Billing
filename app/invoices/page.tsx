import Shell, { Pill } from "@/components/Shell";
import { db } from "@/lib/db";
import { inr, fmtDate } from "@/lib/money";
import { markInvoicePaidManually, retryPaymentLink, scheduleAutochargeAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

export default async function Invoices({ searchParams }: { searchParams: Promise<{ error?: string; msg?: string }> }) {
  const { error, msg } = await searchParams;
  const { data: mandates } = await db().from("payment_mandates").select("client_id").eq("status", "active");
  const onFile = new Set((mandates ?? []).map((m) => m.client_id));
  const { data } = await db().from("invoices").select("*, clients(name, company)").order("created_at", { ascending: false }).limit(200);
  return (
    <Shell>
      <div className="card">
        <div className="row"><h3 style={{ margin: 0, marginRight: "auto" }}>Invoices</h3><a className="btn secondary" href="/reconcile">Match bank statement</a><a className="btn" href="/invoices/new">New invoice</a></div>
        {error && <p className="error">{error}</p>}
        {msg && <p className="success">{msg}</p>}
        <table>
          <thead><tr><th>Number</th><th>Client</th><th>Issued</th><th>Due</th><th className="r">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {(data ?? []).map((i) => (
              <tr key={i.id}>
                <td><a href={`/i/${i.token}`} target="_blank">{i.number}</a>{i.period_label && <div className="muted">{i.period_label}</div>}</td>
                <td>{i.clients?.company || i.clients?.name}</td>
                <td>{fmtDate(i.issue_date)}</td>
                <td>{fmtDate(i.due_date)}</td>
                <td className="r">{inr(i.total_paise)}</td>
                <td><Pill s={i.status} />{i.status === "paid" && i.payment_method && <div className="muted">{i.payment_method.toUpperCase()}{i.payment_reference ? ` · ${i.payment_reference}` : ""}</div>}{i.reminders_sent > 0 && i.status !== "paid" && <div className="muted">{i.reminders_sent} reminder(s)</div>}
                  {i.status !== "paid" && i.autocharge_status === "scheduled" && <div className="muted">Auto-charge on {fmtDate(i.autocharge_on)}</div>}
                  {i.status !== "paid" && i.autocharge_status === "processing" && <div className="muted">Auto-charge in progress</div>}
                  {i.status !== "paid" && i.autocharge_status === "failed" && <div style={{ color: "var(--bad)", fontSize: 13 }}>Auto-charge failed</div>}</td>
                <td>
                  {i.status !== "paid" && (
                    <div className="row">
                      {onFile.has(i.client_id) && i.autocharge_status !== "scheduled" && i.autocharge_status !== "processing" && (
                        <form action={scheduleAutochargeAction}><input type="hidden" name="id" value={i.id} /><button className="secondary" title="Client is emailed now and charged in 2 days">Charge saved method</button></form>
                      )}
                      {!i.payment_link_url && (
                        <form action={retryPaymentLink}><input type="hidden" name="id" value={i.id} /><button className="secondary">Create pay link</button></form>
                      )}
                      <details>
                        <summary className="btn secondary">Mark paid</summary>
                        <form action={markInvoicePaidManually} className="card" style={{ marginTop: 8, minWidth: 240 }}>
                          <input type="hidden" name="id" value={i.id} />
                          <label>Method</label>
                          <select name="method" defaultValue="upi">
                            <option value="upi">UPI</option><option value="neft">NEFT</option><option value="imps">IMPS</option>
                            <option value="rtgs">RTGS</option><option value="cheque">Cheque</option><option value="cash">Cash</option><option value="other">Other</option>
                          </select>
                          <label>UTR / reference</label><input name="reference" placeholder="e.g. 634512345678" />
                          <label>Received on</label><input name="paid_on" type="date" />
                          <label style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" name="email_receipt" defaultChecked style={{ width: "auto" }} /> Email receipt to client</label>
                          <p style={{ marginBottom: 0 }}><button>Save</button></p>
                        </form>
                      </details>
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {!data?.length && <tr><td colSpan={7} className="muted">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
