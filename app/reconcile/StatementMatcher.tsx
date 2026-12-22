"use client";
import { useActionState } from "react";
import { plural } from "@/lib/money";
import { previewStatement, confirmMatches, type ReconcileState } from "@/lib/actions";

const inr = (p: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(p / 100);
const label = { number: "Invoice no. in narration", "amount+name": "Amount + client name", amount: "Amount only, check it" } as const;

function guessMethod(narration: string): string {
  const n = narration.toUpperCase();
  for (const m of ["UPI", "NEFT", "RTGS", "IMPS"]) if (n.includes(m)) return m.toLowerCase();
  if (/CHQ|CHEQUE|CLG/.test(n)) return "cheque";
  return "other";
}

export default function StatementMatcher() {
  const [preview, upload, reading] = useActionState<ReconcileState, FormData>(previewStatement, {});
  const [result, confirm, saving] = useActionState<ReconcileState, FormData>(confirmMatches, {});

  if (result.done) return <p className="success">{result.done} <a href="/reconcile">Match another statement</a></p>;

  return (
    <>
      <form action={upload} className="row">
        <input type="file" name="statement" accept=".csv,text/csv" required style={{ width: "auto" }} />
        <button disabled={reading}>{reading ? "Reading…" : "Find matches"}</button>
      </form>
      {preview.error && <p className="error">{preview.error}</p>}

      {preview.suggestions && (
        <form action={confirm} style={{ marginTop: 16 }}>
          {!preview.suggestions.length && <p className="muted">No credits in this statement match an open invoice.</p>}
          {!!preview.suggestions.length && (
            <table>
              <thead><tr><th></th><th>Date</th><th>Narration</th><th className="r">Credit</th><th>Invoice</th><th>Why</th></tr></thead>
              <tbody>
                {preview.suggestions.map((s) => (
                  <tr key={s.credit.row}>
                    <td>
                      <input type="checkbox" name="match" defaultChecked={s.confidence !== "amount"} style={{ width: "auto" }}
                        value={JSON.stringify({
                          invoiceId: s.invoice.id, date: s.credit.date, method: guessMethod(s.credit.narration),
                          reference: s.credit.reference || `stmt:${s.credit.date}:${s.credit.amountPaise}:${s.credit.narration.replace(/[^A-Za-z0-9]/g, "").slice(0, 30)}`,
                        })} />
                    </td>
                    <td>{s.credit.date}</td>
                    <td style={{ fontSize: 13, maxWidth: 320, wordBreak: "break-word" }}>{s.credit.narration}<div className="muted">{s.credit.reference}</div></td>
                    <td className="r">{inr(s.credit.amountPaise)}</td>
                    <td>{s.invoice.number}<div className="muted">{s.invoice.client_name}</div></td>
                    <td className="muted" style={{ fontSize: 13 }}>{label[s.confidence]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="muted" style={{ fontSize: 13 }}>
            {plural(preview.unmatched ?? 0, "other credit")} didn&apos;t match an open invoice
            {preview.skipped ? `, ${preview.skipped} were already recorded` : ""}. Use Mark paid on the Invoices page for those.
          </p>
          {!!preview.suggestions.length && (
            <div className="row">
              <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0 }}>
                <input type="checkbox" name="email_receipt" defaultChecked style={{ width: "auto" }} /> Email receipts to clients
              </label>
              <button disabled={saving}>{saving ? "Saving…" : "Mark ticked invoices paid"}</button>
            </div>
          )}
        </form>
      )}
    </>
  );
}
