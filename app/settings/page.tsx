import Shell, { PageHeader } from "@/components/Shell";
import { getAgency } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { saveSettings } from "@/lib/actions";

export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const a = await getAgency();
  const { saved } = await searchParams;
  return (
    <Shell>
      <PageHeader title="Settings" sub="Your agency's details print on every invoice." />
      <form action={saveSettings} className="card">
        <h3>Agency details</h3>
        {saved && <p className="success">Saved.</p>}
        <p className="muted">These print on every invoice. Leave GSTIN empty if you aren't GST-registered – invoices will then carry no tax.</p>
        <div className="grid">
          <div><label>Legal name *</label><input name="legal_name" defaultValue={a.legal_name} required /></div>
          <div><label>GSTIN</label><input name="gstin" defaultValue={a.gstin ?? ""} maxLength={15} /></div>
          <div><label>PAN</label><input name="pan" defaultValue={a.pan ?? ""} /></div>
          <div><label>State *</label>
            <select name="state_code" defaultValue={a.state_code}>{Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>
          </div>
          <div><label>Billing email (also gets alerts)</label><input name="email" type="email" defaultValue={a.email ?? ""} /></div>
          <div><label>Phone</label><input name="phone" defaultValue={a.phone ?? ""} /></div>
          <div><label>Invoice prefix</label><input name="invoice_prefix" defaultValue={a.invoice_prefix} maxLength={5} /></div>
          <div><label>Default SAC code</label><input name="default_sac" defaultValue={a.default_sac} /></div>
          <div><label>GST rate %</label><input name="gst_rate" type="number" step="0.01" defaultValue={a.gst_rate} /></div>
          <div><label>Payment terms (days)</label><input name="payment_terms_days" type="number" defaultValue={a.payment_terms_days} /></div>
        </div>
        <label>Address</label><textarea name="address" defaultValue={a.address ?? ""} />
        <div className="grid">
          <div><label>UPI ID for payments (optional, shows a QR on every invoice)</label><input name="upi_id" defaultValue={a.upi_id ?? ""} placeholder="youragency@hdfcbank" /></div>
          <div><label>Name shown in the payer&apos;s UPI app</label><input name="upi_payee_name" defaultValue={a.upi_payee_name ?? ""} placeholder={a.legal_name} /></div>
        </div>
        <p className="muted" style={{ fontSize: 13 }}>Use a business/current account UPI ID. Payments made this way don&apos;t go through Razorpay, so match them on the Reconcile page or with Mark paid.</p>
        <label>Bank details for NEFT (optional, printed on invoice)</label><textarea name="bank_details" defaultValue={a.bank_details ?? ""} />
        <div className="form-actions"><button>Save settings</button></div>
      </form>
    </Shell>
  );
}
