import Shell, { PageHeader, Flash } from "@/components/Shell";
import { db } from "@/lib/db";
import { inr, fmtDate, balanceOf } from "@/lib/money";
import { applyUnmatchedCredit } from "@/lib/actions";
import StatementMatcher from "./StatementMatcher";

export const dynamic = "force-dynamic";

/** Match money that came in outside Razorpay payment links to open invoices. */
export default async function Reconcile({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const [credits, open] = await Promise.all([
    db().from("unmatched_credits").select("*, clients(name, company)").is("applied_invoice_id", null).order("received_at", { ascending: false }),
    db().from("invoices").select("id, number, total_paise, amount_paid_paise, client_id, clients(name, company)").in("status", ["issued", "overdue"]).order("due_date"),
  ]);
  type Open = { id: string; number: string; total_paise: number; amount_paid_paise: number; client_id: string; clients: { name: string; company: string | null } | null };
  const invoices = (open.data ?? []) as unknown as Open[];

  return (
    <Shell>
      <PageHeader title="Reconcile" sub="Match money that came in by bank transfer or UPI to open invoices." />
      <Flash error={error} />
      {!!credits.data?.length && (
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Payments waiting to be applied</h3>
          <p className="muted">These arrived in a client&apos;s bank transfer account, but no open invoice had exactly that amount (part-payment, TDS deducted, or several invoices paid together).</p>
          <table>
            <thead><tr><th>Received</th><th>From</th><th className="r">Amount</th><th>Reference</th><th>Apply to</th></tr></thead>
            <tbody>
              {credits.data.map((c) => (
                <tr key={c.id}>
                  <td>{fmtDate(c.received_at)}</td>
                  <td>{c.clients?.company || c.clients?.name || c.payer || "Unknown"}</td>
                  <td className="r">{inr(c.amount_paise)}</td>
                  <td>{String(c.method ?? "").toUpperCase()} {c.reference}</td>
                  <td>
                    <form action={applyUnmatchedCredit} className="row">
                      <input type="hidden" name="credit_id" value={c.id} />
                      <select name="invoice_id" required style={{ width: "auto" }}>
                        {invoices.filter((i) => !c.client_id || i.client_id === c.client_id).map((i) => (
                          <option key={i.id} value={i.id}>{i.number} · {inr(balanceOf(i))} due</option>
                        ))}
                      </select>
                      <button className="secondary">Apply</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h3>Match a bank statement</h3>
        <p className="muted">
          In net banking, download your account statement as <b>CSV</b> (for Excel files, open and “Save as CSV”).
          Upload it here: we suggest which credits pay which open invoices, you tick the ones that are right, and they&apos;re marked paid.
          Nothing is saved until you confirm, and a UTR already used on an invoice is skipped.
        </p>
        <StatementMatcher />
      </div>
    </Shell>
  );
}
