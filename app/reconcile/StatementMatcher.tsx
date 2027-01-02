"use client";
import { useActionState } from "react";
import { plural } from "@/lib/money";
import { previewStatement, confirmMatches, type ReconcileState, type MatchPick } from "@/lib/actions";
import { referenceOf, type StatementCredit } from "@/lib/reconcile";

const inr = (p: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(p / 100);
const label = { number: "Invoice no. in narration", "amount+name": "Amount + client name", tds: "Amount less TDS", part: "Part payment, invoice no. in narration", amount: "Amount only, check it" } as const;

function guessMethod(narration: string): string {
  const n = narration.toUpperCase();
  for (const m of ["UPI", "NEFT", "RTGS", "IMPS"]) if (n.includes(m)) return m.toLowerCase();
  if (/CHQ|CHEQUE|CLG/.test(n)) return "cheque";
  return "other";
}

const pick = (c: StatementCredit, invoiceId: string, tds: MatchPick["tds"]) => JSON.stringify({
  invoiceId, amountPaise: c.amountPaise, tds, reference: referenceOf(c), date: c.date, method: guessMethod(c.narration),
} satisfies MatchPick);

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
                        value={pick(s.credit, s.invoice.id, s.tdsPaise)} />
                    </td>
                    <td>{s.credit.date}</td>
                    <td style={{ fontSize: 13, maxWidth: 320, wordBreak: "break-word" }}>{s.credit.narration}<div className="muted">{s.credit.reference}</div></td>
                    <td className="r">{inr(s.credit.amountPaise)}</td>
                    <td>{s.invoice.number}<div className="muted">{s.invoice.client_name}</div></td>
                    <td className="muted" style={{ fontSize: 13 }}>{label[s.confidence]}{s.tdsPaise > 0 && <div>{inr(s.tdsPaise)} recorded as TDS</div>}{s.confidence === "part" && <div>{inr(s.invoice.balance_paise - s.credit.amountPaise)} stays due</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!!preview.others?.length && !!preview.invoices?.length && (
            <details style={{ marginTop: 16 }} open={!preview.suggestions.length}>
              <summary>{plural(preview.others.length, "other credit")} with no match. Apply any that are client payments.</summary>
              <table>
                <thead><tr><th>Date</th><th>Narration</th><th className="r">Credit</th><th>Apply to</th></tr></thead>
                <tbody>
                  {preview.others.map((c) => {
                    const fits = preview.invoices!.filter((i) => i.balance_paise >= c.amountPaise);
                    return (
                      <tr key={c.row}>
                        <td>{c.date}</td>
                        <td style={{ fontSize: 13, maxWidth: 320, wordBreak: "break-word" }}>{c.narration}<div className="muted">{c.reference}</div></td>
                        <td className="r">{inr(c.amountPaise)}</td>
                        <td>
                          <select name="match" defaultValue="" aria-label={`Apply ${inr(c.amountPaise)} to`}>
                            <option value="">{fits.length ? "Leave it" : "No invoice owes this much"}</option>
                            {fits.flatMap((i) => {
                              const left = i.balance_paise - c.amountPaise, who = `${i.number} · ${i.client_name}`;
                              return left === 0 ? [<option key={i.id} value={pick(c, i.id, 0)}>{who} (pays it in full)</option>] : [
                                <option key={i.id} value={pick(c, i.id, 0)}>{who} (part payment, {inr(left)} stays due)</option>,
                                // TDS is 1-10% of the pre-GST value, so a bigger gap isn't TDS.
                                ...(left <= i.subtotal_paise * 0.105 ? [<option key={i.id + "tds"} value={pick(c, i.id, "rest")}>{who} (paid in full, {inr(left)} is TDS)</option>] : []),
                              ];
                            })}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </details>
          )}
          {!!preview.skipped && <p className="muted" style={{ fontSize: 13 }}>{plural(preview.skipped, "credit")} already recorded, so not shown.</p>}
          {(!!preview.suggestions.length || (!!preview.others?.length && !!preview.invoices?.length)) && (
            <div className="row">
              <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0 }}>
                <input type="checkbox" name="email_receipt" defaultChecked style={{ width: "auto" }} /> Email receipts to clients
              </label>
              <button disabled={saving}>{saving ? "Saving…" : "Record payments"}</button>
            </div>
          )}
        </form>
      )}
    </>
  );
}
