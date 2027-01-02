import { db, getAgency } from "@/lib/db";
import { STATES, EXPORT_STATE } from "@/lib/gst";
import { inr, fmtDate, balanceOf, lineQty } from "@/lib/money";
import BrandedInvoice from "@/components/BrandedInvoice";
import { paymentSchedule } from "@/lib/schedule";
import PrintButton from "@/components/PrintButton";
import { upiUri, qrSvg, payTo } from "@/lib/upi";
import { razorpayOn } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

/** Public GST tax invoice. Clients print / "Save as PDF" from the browser. */
export default async function PublicInvoice({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { data: inv } = await db().from("invoices").select("*, clients(*), invoice_lines(*), invoice_payments(*)").eq("token", token).maybeSingle();
  if (!inv || inv.status === "draft") return <div className="doc">Invoice not found.</div>;
  const a = await getAgency();
  const c = inv.clients;
  const paid = inv.status === "paid";
  const isExport = inv.place_of_supply === EXPORT_STATE;
  const balance = balanceOf(inv);
  const tds = inv.invoice_payments.filter((p: { method: string }) => p.method === "tds").reduce((s: number, p: { amount_paise: number }) => s + p.amount_paise, 0);
  const open = !paid && inv.status !== "cancelled";

  const razorpay = razorpayOn(a);
  const { vpa: payVpa, bank, dedicated } = payTo(a, c, inv.place_of_supply);
  const upi = open && payVpa ? upiUri({ vpa: payVpa, payee: a.upi_payee_name || a.legal_name, amountPaise: balance, note: inv.number }) : null;
  const qr = upi ? await qrSvg(upi) : null;

  if (a.invoice_style === "branded") {
    const lines = [...inv.invoice_lines].sort((x, y) => x.position - y.position);
    return (
      <div className="public">
        <div className="row noprint" style={{ justifyContent: "flex-end", maxWidth: 820, margin: "0 auto 16px" }}>
          {open && razorpay && inv.payment_link_url && <a className="btn" href={inv.payment_link_url}>Pay {inr(balance)}</a>}
          {upi && <a className="btn secondary" href={upi}>Pay by UPI app</a>}
          <PrintButton />
        </div>
        <BrandedInvoice inv={inv} client={c} lines={lines} agency={a} schedule={await paymentSchedule(inv, a)} qr={qr} tds={tds} />
      </div>
    );
  }

  return (
    <div className="public"><div className="doc">
      <div className="row noprint" style={{ justifyContent: "flex-end", marginBottom: 16 }}>
        {open && razorpay && inv.payment_link_url && <a className="btn" href={inv.payment_link_url}>Pay {inr(balance)}</a>}
        <PrintButton />
      </div>

      <div className="row" style={{ alignItems: "flex-start" }}>
        <div style={{ marginRight: "auto" }}>
          <h2 style={{ margin: 0 }}>{a.legal_name}</h2>
          <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{a.address}</div>
          {a.gstin && <div style={{ fontSize: 14 }}>GSTIN: {a.gstin}</div>}
          {a.pan && <div style={{ fontSize: 14 }}>PAN: {a.pan}</div>}
        </div>
        <div style={{ textAlign: "right" }}>
          <h1 style={{ margin: 0 }}>{a.gstin ? "Tax Invoice" : "Invoice"}</h1>
          <div><b>{inv.number}</b></div>
          <div className="muted">Date: {fmtDate(inv.issue_date)}</div>
          {!paid && <div className="muted">Due: {fmtDate(inv.due_date)}</div>}
          <div style={{ marginTop: 6 }}><span className={`pill ${inv.status}`}>{paid ? `Paid ${fmtDate(inv.paid_at)}` : inv.status}</span></div>
        </div>
      </div>

      <div style={{ marginTop: 24 }}>
        <div className="muted" style={{ fontSize: 13 }}>Bill to</div>
        <b>{c.company || c.name}</b>
        <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{c.address}</div>
        {c.gstin && <div style={{ fontSize: 14 }}>GSTIN: {c.gstin}</div>}
        <div style={{ fontSize: 14 }}>Place of supply: {inv.place_of_supply} – {STATES[inv.place_of_supply]}</div>
      </div>

      <table style={{ marginTop: 24 }}>
        <thead><tr><th>#</th><th>Description</th><th>SAC</th><th className="r">Amount</th></tr></thead>
        <tbody>
          {[...inv.invoice_lines].sort((x, y) => x.position - y.position).map((l: { id: string; description: string; sac_code: string | null; amount_paise: number; quantity: number }, n: number) => (
            <tr key={l.id}><td>{n + 1}</td><td>{l.description}{lineQty(l) && <div className="muted" style={{ fontSize: 13 }}>{lineQty(l)}</div>}</td><td>{l.sac_code}</td><td className="r">{inr(l.amount_paise)}</td></tr>
          ))}
          <tr><td colSpan={3} className="r">Taxable value</td><td className="r">{inr(inv.subtotal_paise)}</td></tr>
          {inv.cgst_paise > 0 && <tr><td colSpan={3} className="r">CGST @ {Number(a.gst_rate) / 2}%</td><td className="r">{inr(inv.cgst_paise)}</td></tr>}
          {inv.sgst_paise > 0 && <tr><td colSpan={3} className="r">SGST @ {Number(a.gst_rate) / 2}%</td><td className="r">{inr(inv.sgst_paise)}</td></tr>}
          {inv.igst_paise > 0 && <tr><td colSpan={3} className="r">IGST @ {a.gst_rate}%</td><td className="r">{inr(inv.igst_paise)}</td></tr>}
          <tr className="total-row"><td colSpan={3} className="r"><b>Total</b></td><td className="r"><b>{inr(inv.total_paise)}</b></td></tr>
          {inv.amount_paid_paise > tds && <tr><td colSpan={3} className="r">Amount received</td><td className="r">{inr(inv.amount_paid_paise - tds)}</td></tr>}
          {tds > 0 && <tr><td colSpan={3} className="r">TDS deducted</td><td className="r">{inr(tds)}</td></tr>}
          {open && inv.amount_paid_paise > 0 && <tr><td colSpan={3} className="r"><b>Balance due</b></td><td className="r"><b>{inr(balance)}</b></td></tr>}
        </tbody>
      </table>

      {isExport && a.gstin && a.lut_number && <p style={{ fontSize: 14, marginTop: 16 }}>Supply meant for export under Letter of Undertaking without payment of integrated tax. LUT: {a.lut_number}</p>}

      {inv.notes && <p style={{ whiteSpace: "pre-wrap", fontSize: 14, marginTop: 16 }}>{inv.notes}</p>}
      {open && razorpay && inv.autocharge_status === "scheduled" && (
        <p className="muted" style={{ fontSize: 14 }}>This invoice will be collected automatically from your saved payment method on or after {fmtDate(inv.autocharge_on)}.</p>
      )}

      {open && (qr || bank) && (
        <div className="row" style={{ marginTop: 24, fontSize: 14, alignItems: "flex-start", gap: 24 }}>
          {qr && (
            <div style={{ textAlign: "center" }}>
              <div style={{ width: 148, height: 148 }} dangerouslySetInnerHTML={{ __html: qr }} />
              <div className="muted" style={{ fontSize: 12 }}>Scan with any UPI app</div>
              <div style={{ fontSize: 12 }}>{payVpa}</div>
              {upi && <a className="btn secondary noprint" style={{ marginTop: 6, fontSize: 13 }} href={upi}>Pay by UPI app</a>}
            </div>
          )}
          {dedicated ? (
            <div>
              <div className="muted">Or pay by bank transfer (NEFT / RTGS / IMPS) to your dedicated account</div>
              <div>Account name: {a.legal_name}</div>
              <div>Account no: <b>{c.va_account_number}</b></div>
              <div>IFSC: <b>{c.va_ifsc}</b>{c.va_bank_name ? ` (${c.va_bank_name})` : ""}</div>
              <div className="muted" style={{ fontSize: 12 }}>Payments to this account are matched to your invoices automatically.</div>
            </div>
          ) : bank && (
            <div>
              <div className="muted">Or pay by bank transfer (mention {inv.number})</div>
              <div style={{ whiteSpace: "pre-wrap" }}>{bank}</div>
            </div>
          )}
        </div>
      )}
      {paid && inv.payment_reference && (
        <p className="muted" style={{ fontSize: 13, marginTop: 24 }}>
          Received by {String(inv.payment_method ?? "").toUpperCase()}, ref {inv.payment_reference}.
        </p>
      )}
      <p className="muted" style={{ fontSize: 12, marginTop: 32 }}>This is a computer-generated invoice.</p>
    </div></div>
  );
}
