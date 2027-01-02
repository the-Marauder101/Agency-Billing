import Shell, { PageHeader, Flash } from "@/components/Shell";
import NumberingField from "@/components/NumberingField";
import { getAgency } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { todayIST } from "@/lib/money";
import { emailConfigured } from "@/lib/email";
import { peekInvoiceNumber } from "@/lib/invoice-ui";
import { saveSettings } from "@/lib/actions";

export const dynamic = "force-dynamic";

export default async function Settings({ searchParams }: { searchParams: Promise<{ saved?: string; error?: string }> }) {
  const a = await getAgency();
  const { saved, error } = await searchParams;
  const nextNumber = await peekInvoiceNumber(a);
  const before = a.reminder_days.filter((d) => d < 0).map((d) => -d).sort((x, y) => x - y);
  const after = a.reminder_days.filter((d) => d >= 0);
  const razorpayKeys = !!process.env.RAZORPAY_KEY_ID;
  return (
    <Shell>
      <PageHeader title="Settings" />
      <Flash msg={saved && "Saved."} error={error} />
      <form action={saveSettings}>
        <div className="card" id="numbers">
          <h3>Invoice numbers</h3>
          <p className="muted">Type the number your next invoice should have, exactly as it should print: 1 to start fresh, or the one after your last invoice to carry on your sequence. Numbers go up by one from there.</p>
          <div className="grid"><NumberingField key={nextNumber} current={nextNumber} today={todayIST()} /></div>
        </div>

        <div className="card">
          <h3>Business details</h3>
          <p className="muted">These print on every invoice.</p>
          <div className="grid">
            <div><label>Legal name *</label><input name="legal_name" defaultValue={a.legal_name} required /></div>
            <div><label>GSTIN</label><input name="gstin" defaultValue={a.gstin ?? ""} maxLength={15} /><p className="help">Leave empty if you aren&apos;t GST-registered. Invoices then carry no tax.</p></div>
            <div><label>GST rate %</label><input name="gst_rate" type="number" step="0.01" defaultValue={a.gst_rate} /></div>
            <div><label>State *</label>
              <select name="state_code" defaultValue={a.state_code}>{Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>
            </div>
            <div><label>PAN</label><input name="pan" defaultValue={a.pan ?? ""} /></div>
            <div><label>Default SAC code</label><input name="default_sac" defaultValue={a.default_sac} /></div>
            <div><label>Billing email (also gets alerts)</label><input name="email" type="email" defaultValue={a.email ?? ""} /></div>
            <div><label>Phone</label><input name="phone" defaultValue={a.phone ?? ""} /></div>
            <div><label>LUT number (exports)</label><input name="lut_number" defaultValue={a.lut_number ?? ""} /><p className="help">Printed on invoices to clients outside India, which carry 0% GST.</p></div>
          </div>
          <label>Address</label><textarea name="address" defaultValue={a.address ?? ""} />
        </div>

        <div className="card" id="design">
          <h3>Invoice design</h3>
          <div className="grid">
            <div><label>Layout</label>
              <select name="invoice_style" defaultValue={a.invoice_style}>
                <option value="plain">Plain</option>
                <option value="branded">Branded</option>
              </select>
              <p className="help">Branded adds your logo, colour and the amount in words. It also prints the instalment schedule when an accepted proposal has several milestones.</p>
            </div>
            <div><label>Colour</label><input name="brand_color" type="color" style={{ height: 42, padding: 4 }} defaultValue={a.brand_color} /></div>
            <div><label>Authorised signatory</label><input name="signatory" defaultValue={a.signatory ?? ""} /></div>
            <div><label>Logo</label><input name="logo" type="file" accept="image/png,image/jpeg" /><p className="help">PNG or JPEG, under 200 KB.{a.logo && " Leave empty to keep the current one."}</p>
              {a.logo && <label className="check"><input type="checkbox" name="remove_logo" /> Remove the current logo</label>}
            </div>
          </div>
        </div>

        <div className="card" id="payments">
          <h3>Getting paid</h3>
          <p className="muted">Shown on every unpaid invoice and written into every invoice and reminder email.</p>
          <div className="grid">
            <div><label>UPI ID</label><input name="upi_id" defaultValue={a.upi_id ?? ""} placeholder="youragency@hdfcbank" /><p className="help">Use a business UPI ID. Invoices show a QR code with the amount filled in.</p></div>
            <div><label>Name shown in the payer&apos;s UPI app</label><input name="upi_payee_name" defaultValue={a.upi_payee_name ?? ""} placeholder={a.legal_name} /></div>
            <div><label>Payment terms (days)</label><input name="payment_terms_days" type="number" min={0} defaultValue={a.payment_terms_days} /></div>
          </div>
          <label>Bank account details</label>
          <textarea name="bank_details" rows={5} defaultValue={a.bank_details ?? ""} placeholder={"Account name: \nAccount number: \nIFSC: \nBank and branch: "} />
          <label className="check" style={{ marginTop: 14 }}><input type="checkbox" name="razorpay_enabled" defaultChecked={a.razorpay_enabled} /> Also collect through Razorpay (pay links, autopay and saved cards)</label>
          <p className="help">{razorpayKeys ? "Razorpay charges a fee on each payment." : "Needs your Razorpay keys on the server first. Until then this does nothing."} When off, clients pay straight to your bank account or UPI ID.</p>
        </div>

        <div className="card" id="automation">
          <h3>Recurring invoices and reminders</h3>
          {!emailConfigured() && <p className="notice">Email sending isn&apos;t set up yet, so invoices and reminders aren&apos;t reaching clients. Add a Resend API key and sender address on the server.</p>}
          <div className="grid">
            <div><label>Each month, for recurring services</label>
              <select name="recurring_mode" defaultValue={a.recurring_mode}>
                <option value="draft">Create drafts for me to review</option>
                <option value="send">Issue and email the invoices automatically</option>
                <option value="manual">Do nothing until I click “Draft this month’s bills”</option>
              </select>
              <p className="help">A client with no email address always stays a draft.</p>
            </div>
            <div><label>On day of the month</label><input name="billing_day" type="number" min={1} max={28} defaultValue={a.billing_day} /><p className="help">1 to 28, at about 9 AM.</p></div>
            <div><label>Remind before the due date (days)</label><input name="remind_before" defaultValue={before.join(", ")} placeholder="none" /></div>
            <div><label>Remind after the due date (days)</label><input name="remind_after" defaultValue={after.join(", ")} placeholder="none" /><p className="help">E.g. 1, 7, 14. Reminders stop once the invoice is paid.</p></div>
          </div>
        </div>
        <div className="form-actions"><button>Save settings</button></div>
      </form>
    </Shell>
  );
}
