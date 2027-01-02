import type { Agency, Client, Invoice, InvoiceLine } from "@/lib/db";
import type { Instalment } from "@/lib/schedule";
import { STATES, EXPORT_STATE } from "@/lib/gst";
import { amountInWords, balanceOf, lineQty, longDate, rupees } from "@/lib/money";
import { payTo } from "@/lib/upi";

const state = (code: string | null) => (code ? (code === EXPORT_STATE ? "Outside India" : `${STATES[code] ?? ""} (${code})`) : "—");
const ordinal = (n: number) => n + (["th", "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th");

/** The "branded" invoice layout (Settings -> Invoice design): logo, colour band, amount in words, instalment schedule. */
export default function BrandedInvoice({ inv, client: c, lines, agency: a, schedule, qr, tds }: {
  inv: Invoice; client: Client; lines: InvoiceLine[]; agency: Agency; qr: string | null; tds: number;
  schedule: { title: string; rows: Instalment[] } | null;
}) {
  const paid = inv.status === "paid", open = !paid && inv.status !== "cancelled";
  const isExport = inv.place_of_supply === EXPORT_STATE;
  const inter = inv.igst_paise > 0, rate = Number(a.gst_rate);
  const taxType = !a.gstin ? "Not applicable" : isExport ? "Export (0% GST)" : inter ? "IGST (inter-state)" : "CGST + SGST (intra-state)";
  const taxLabel = !a.gstin || isExport ? "GST" : `${inter ? "IGST" : "GST"} @ ${rate}%`;
  const current = schedule?.rows.findIndex((r) => r.current) ?? -1;
  const { vpa, bank } = payTo(a, c, inv.place_of_supply);
  const sum = (k: "amount" | "tax") => schedule!.rows.reduce((s, r) => s + r[k], 0);

  return (
    <div className="binv" style={{ "--accent": a.brand_color } as React.CSSProperties}>
      <style>{"@page { size: A4; margin: 0; }"}</style>
      <header>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {a.logo ? <img src={a.logo} alt={a.legal_name} /> : <h2>{a.legal_name}</h2>}
        <div className="r">
          <h1>{a.gstin ? "Tax Invoice" : "Invoice"}</h1>
          <div className="no">No. {inv.number}</div>
          {inv.status !== "issued" && <span className={`pill noprint ${inv.status}`}>{inv.status}</span>}
        </div>
      </header>

      <dl className="meta">
        <div><dt>Invoice date</dt><dd>{longDate(inv.issue_date)}</dd></div>
        <div><dt>Place of supply</dt><dd>{state(inv.place_of_supply)}</dd></div>
        <div><dt>Tax type</dt><dd>{taxType}</dd></div>
        <div><dt>Reverse charge</dt><dd>No</dd></div>
      </dl>

      <div className="two">
        <div><h4>Bill to</h4><b>{c.company || c.name}</b><p>{c.address}</p>{c.gstin && <div>GSTIN: {c.gstin}</div>}{c.gstin && <div>PAN: {c.gstin.slice(2, 12)}</div>}</div>
        <div><h4>Issued by</h4><b>{a.legal_name}</b><p>{a.address}</p>{a.gstin && <div>GSTIN: {a.gstin}</div>}{!a.gstin && a.pan && <div>PAN: {a.pan}</div>}<div>State: {state(a.state_code)}</div></div>
      </div>

      <table>
        <thead><tr><th>Description</th><th>SAC</th><th className="c">Qty</th><th className="r">Amount (₹)</th></tr></thead>
        <tbody>
          {lines.map((l, n) => {
            const [title, ...rest] = l.description.split("\n");
            const sub = [...rest, lineQty(l), n === 0 && !rest.length && current >= 0 ? `Instalment ${current + 1} of ${schedule!.rows.length}` : ""].filter(Boolean);
            return <tr key={l.id}><td><b>{title}</b>{sub.map((s, i) => <small key={i}>{s}</small>)}</td><td>{l.sac_code}</td><td className="c">{Number(l.quantity ?? 1)}</td><td className="r">{rupees(l.amount_paise)}</td></tr>;
          })}
        </tbody>
      </table>

      <div className="two sums">
        <div><h4>Amount in words</h4>{amountInWords(inv.total_paise)}</div>
        <div>
          <div className="sum"><span>Subtotal</span>{rupees(inv.subtotal_paise)}</div>
          {inv.cgst_paise > 0 && <div className="sum"><span>CGST @ {rate / 2}%</span>{rupees(inv.cgst_paise)}</div>}
          {inv.sgst_paise > 0 && <div className="sum"><span>SGST @ {rate / 2}%</span>{rupees(inv.sgst_paise)}</div>}
          {inter && <div className="sum"><span>IGST @ {rate}%</span>{rupees(inv.igst_paise)}</div>}
          <div className="total"><span>Total payable</span>₹{rupees(inv.total_paise)}</div>
          {inv.amount_paid_paise > tds && <div className="sum"><span>Amount received</span>{rupees(inv.amount_paid_paise - tds)}</div>}
          {tds > 0 && <div className="sum"><span>TDS deducted</span>{rupees(tds)}</div>}
          {open && inv.amount_paid_paise > 0 && <div className="sum"><span>Balance due</span><b>{rupees(balanceOf(inv))}</b></div>}
        </div>
      </div>

      {schedule && (
        <section>
          <h4>Schedule of payment — {schedule.title}</h4>
          <table className="sched">
            <thead><tr><th>Instalment</th><th>Due date</th><th className="r">Amount (₹)</th><th className="r">{taxLabel}</th><th className="r">Total (₹)</th></tr></thead>
            <tbody>
              {schedule.rows.map((r, i) => (
                <tr key={i} className={r.current ? "on" : ""}><td>{ordinal(i + 1)} instalment {r.current && <em>This invoice</em>}</td><td>{r.date ? longDate(r.date) : "On acceptance"}</td><td className="r">{rupees(r.amount)}</td><td className="r">{rupees(r.tax)}</td><td className="r">{rupees(r.amount + r.tax)}</td></tr>
              ))}
              <tr className="on"><td colSpan={2}>Total</td><td className="r">{rupees(sum("amount"))}</td><td className="r">{rupees(sum("tax"))}</td><td className="r">{rupees(sum("amount") + sum("tax"))}</td></tr>
            </tbody>
          </table>
          <small>Instalments fall due on the dates above. Each is invoiced separately and payable within {a.payment_terms_days} days of receipt.</small>
        </section>
      )}

      {isExport && a.gstin && a.lut_number && <p>Supply meant for export under Letter of Undertaking without payment of integrated tax. LUT: {a.lut_number}</p>}
      {inv.notes && <p>{inv.notes}</p>}

      <div className="two foot">
        <div>
          {open && (bank || vpa) && <>
            <h4>Payment details</h4>
            <div className="pay">
              {(bank ?? "").split("\n").filter((l) => l.trim()).map((l, i) => {
                const at = l.indexOf(":");
                return at > 0 ? <div key={i}><span>{l.slice(0, at)}</span>{l.slice(at + 1).trim()}</div> : <div key={i}>{l}</div>;
              })}
              {vpa && <div><span>UPI ID</span>{vpa}</div>}
              <div><span>Reference</span>Invoice {inv.number}</div>
              {inv.due_date && <div><span>Due date</span>{longDate(inv.due_date)}</div>}
            </div>
            {qr && <div className="qr" dangerouslySetInnerHTML={{ __html: qr }} />}
          </>}
          {paid && <><h4>Paid</h4>{longDate(inv.paid_at)}{inv.payment_reference && `, ref ${inv.payment_reference}`}</>}
        </div>
        {a.signatory && <div className="sign"><span>Authorised Signatory</span><b>{a.signatory}</b></div>}
      </div>
      <small>This is a computer-generated invoice.</small>
    </div>
  );
}
