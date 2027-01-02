import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import LinesEditor from "@/components/LinesEditor";
import { db, getAgency, type Invoice, type Client, type InvoicePayment } from "@/lib/db";
import { inr, fmtDate, balanceOf, lineQty } from "@/lib/money";
import { EXPORT_STATE } from "@/lib/gst";
import { razorpayOn } from "@/lib/razorpay";
import { editorData } from "@/lib/invoice-ui";
import { saveDraftAction, deleteDraftAction, markInvoicePaidManually, scheduleAutochargeAction, retryPaymentLink, emailInvoiceAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

type Row = Invoice & { clients: Client; invoice_payments: InvoicePayment[]; invoice_lines: { description: string; sac_code: string | null; amount_paise: number; quantity: number; service_id: string | null; position: number }[] };

/** A draft is edited here; an issued invoice shows its status and actions. */
export default async function InvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string }> }) {
  const { id } = await params;
  const { msg, error } = await searchParams;
  const { data } = await db().from("invoices").select("*, clients(*), invoice_lines(*), invoice_payments(*)").eq("id", id).maybeSingle();
  if (!data) return <Shell><PageHeader title="Invoice not found" /></Shell>;
  const inv = data as Row;
  const lines = [...inv.invoice_lines].sort((a, b) => a.position - b.position);
  const clientName = inv.clients.company || inv.clients.name;

  if (inv.status === "draft") {
    const d = await editorData();
    return (
      <Shell>
        <PageHeader crumb={<Link href="/invoices?status=draft">← Drafts</Link>} title={<>Draft invoice <Pill s="draft" /></>}
          sub={<>For {clientName}{inv.period_label ? ` · ${inv.period_label}` : ""}. Not numbered or sent yet. Edit freely, then issue.</>} />
        <Flash msg={msg} error={error} />
        <form action={saveDraftAction}>
          <input type="hidden" name="id" value={inv.id} />
          <div className="card">
            <div className="grid">
              <div><label>Client</label>
                <select name="client_id" defaultValue={inv.client_id}>{d.clients.map((c) => <option key={c.id} value={c.id}>{c.company || c.name}{!c.email ? " (no email)" : ""}</option>)}</select>
              </div>
              <div><label>Due date</label><input type="date" name="due_date" defaultValue={inv.due_date ?? ""} /><p className="help">Blank or past dates become today + your payment terms when issued.</p></div>
            </div>
          </div>
          <div className="card">
            <h3>Lines</h3>
            <LinesEditor services={d.services} gstRate={d.gstRate}
              initial={lines.map((l) => ({ description: l.description, quantity: String(Number(l.quantity)), amount: String(l.amount_paise / 100 / Number(l.quantity)), sac_code: l.sac_code ?? "", service_id: l.service_id ?? "" }))} />
            <label>Note on invoice</label><textarea name="notes" rows={2} defaultValue={inv.notes ?? ""} />
          </div>
          <div className="card">
            {d.razorpay ? <>
            <label style={{ marginTop: 0 }}>When issued, collect payment by</label>
            <select name="collect" defaultValue={d.onFile.has(inv.client_id) ? "autocharge" : "request"}>
              <option value="request">Payment request: email with a pay link</option>
              <option value="autocharge">Charge the saved payment method (notified now, charged in 2 days)</option>
              <option value="none">Just email the invoice (bank transfer / UPI QR)</option>
            </select>
            </> : <p className="muted" style={{ margin: 0 }}>When issued, the client is emailed the invoice with your UPI ID and bank details.</p>}
            {!inv.clients.email && <p className="notice" style={{ marginTop: 12 }}>{clientName} has no email yet, so issuing won&apos;t send anything. <Link href={`/clients/${inv.client_id}`}>Add an email</Link></p>}
            <div className="form-actions">
              <button name="intent" value="save" className="secondary">Save draft</button>
              <button name="intent" value="issue">Issue &amp; send</button>
            </div>
          </div>
        </form>
        <form action={deleteDraftAction}><input type="hidden" name="id" value={inv.id} /><button className="danger sm">Delete draft</button></form>
      </Shell>
    );
  }

  const payments = [...inv.invoice_payments].sort((a, b) => a.paid_at.localeCompare(b.paid_at));
  const open = inv.status === "issued" || inv.status === "overdue";
  const razorpay = razorpayOn(await getAgency());
  return (
    <Shell>
      <PageHeader crumb={<Link href="/invoices">← Invoices</Link>} title={<>{inv.number} <Pill s={inv.status} /></>}
        sub={<>{clientName} · issued {fmtDate(inv.issue_date)}{open ? ` · due ${fmtDate(inv.due_date)}` : ""}</>}
        actions={<a className="btn secondary" href={`/i/${inv.token}`} target="_blank">View / print</a>} />
      <Flash msg={msg} error={error} />
      <div className="split">
        <div className="card flush">
          <table>
            <thead><tr><th>Description</th><th>SAC</th><th className="r">Amount</th></tr></thead>
            <tbody>
              {lines.map((l, i) => <tr key={i}><td>{l.description}{lineQty(l) && <div className="muted">{lineQty(l)}</div>}</td><td>{l.sac_code}</td><td className="r num">{inr(l.amount_paise)}</td></tr>)}
              <tr><td colSpan={2} className="r muted">Taxable value</td><td className="r num">{inr(inv.subtotal_paise)}</td></tr>
              {inv.cgst_paise + inv.sgst_paise > 0 && <tr><td colSpan={2} className="r muted">CGST + SGST</td><td className="r num">{inr(inv.cgst_paise + inv.sgst_paise)}</td></tr>}
              {inv.igst_paise > 0 && <tr><td colSpan={2} className="r muted">IGST</td><td className="r num">{inr(inv.igst_paise)}</td></tr>}
              <tr><td colSpan={2} className="r"><b>Total</b></td><td className="r num"><b>{inr(inv.total_paise)}</b></td></tr>
              {open && inv.amount_paid_paise > 0 && <tr><td colSpan={2} className="r"><b>Balance due</b></td><td className="r num"><b>{inr(balanceOf(inv))}</b></td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card stack">
          <h3>Payment</h3>
          {(open || payments.length > 1) && payments.map((p) => (
            <p key={p.id} style={{ margin: 0 }}>{inr(p.amount_paise)} <span className="muted">{p.method.replace(/_/g, " ").toUpperCase()} · {fmtDate(p.paid_at)}{p.reference ? ` · ${p.reference}` : ""}</span></p>
          ))}
          {inv.status === "paid" ? (
            <p className="success" style={{ margin: 0 }}>Paid {fmtDate(inv.paid_at)}{inv.payment_method ? ` by ${inv.payment_method.replace(/_/g, " ").toUpperCase()}` : ""}{inv.payment_reference ? ` · ref ${inv.payment_reference}` : ""}</p>
          ) : (
            <>
              {razorpay && inv.autocharge_status && <p className={inv.autocharge_status === "failed" ? "error" : "notice"} style={{ margin: 0 }}>Auto-charge {inv.autocharge_status}{inv.autocharge_status === "scheduled" ? ` for ${fmtDate(inv.autocharge_on)}` : ""}</p>}
              {!razorpay ? null : inv.payment_link_url ? <p style={{ margin: 0 }}>Pay link: <a href={inv.payment_link_url} target="_blank">{inv.payment_link_url}</a></p>
                : inv.place_of_supply === EXPORT_STATE ? <p className="muted" style={{ margin: 0 }}>Client outside India: no Razorpay link. Put your transfer details (e.g. Payoneer) in the invoice note.</p>
                : <form action={retryPaymentLink}><input type="hidden" name="id" value={inv.id} /><button className="secondary sm">Create pay link</button></form>}
              <p className="muted" style={{ margin: 0 }}>{inv.emailed_at ? `Last emailed ${fmtDate(inv.emailed_at)}` : "Not emailed to the client yet"}{inv.last_reminder_at ? ` · last automatic reminder ${fmtDate(inv.last_reminder_at)}` : ""}</p>
              {open && (inv.clients.email
                ? <form action={emailInvoiceAction}><input type="hidden" name="id" value={inv.id} /><button className="secondary sm">{inv.emailed_at ? "Send a reminder now" : "Email invoice"}</button></form>
                : <p className="notice" style={{ margin: 0 }}>{clientName} has no email, so reminders can&apos;t be sent. <Link href={`/clients/${inv.client_id}`}>Add an email</Link></p>)}
              {open && razorpay && inv.autocharge_status !== "scheduled" && inv.autocharge_status !== "processing" && (
                <form action={scheduleAutochargeAction}><input type="hidden" name="id" value={inv.id} /><button className="secondary sm">Charge saved method</button></form>
              )}
              {open && (
                <details>
                  <summary className="btn secondary sm">Record payment…</summary>
                  <form action={markInvoicePaidManually} style={{ marginTop: 8 }}>
                    <input type="hidden" name="id" value={inv.id} />
                    <label>Amount (₹)</label><input name="amount" inputMode="decimal" defaultValue={balanceOf(inv) / 100} />
                    <p className="help">Enter less for a part payment. If the client deducted TDS, record what arrived, then the TDS as a second entry.</p>
                    <label>Method</label>
                    <select name="method" defaultValue="upi">{["upi", "neft", "imps", "rtgs", "cheque", "cash", "tds", "other"].map((m) => <option key={m} value={m}>{m === "tds" ? "TDS deducted" : m.toUpperCase()}</option>)}</select>
                    <label>UTR / reference</label><input name="reference" />
                    <label>Received on</label><input name="paid_on" type="date" />
                    <label className="check"><input type="checkbox" name="email_receipt" defaultChecked /> Email receipt</label>
                    <div className="form-actions"><button className="sm">Save</button></div>
                  </form>
                </details>
              )}
            </>
          )}
          <p className="help">Issued invoices can&apos;t be edited under GST. To change one, issue a corrected invoice and a credit note.</p>
        </div>
      </div>
    </Shell>
  );
}
