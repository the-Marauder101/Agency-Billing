import { db, getAgency, type ProposalItem } from "@/lib/db";
import { computeGst } from "@/lib/gst";
import { inr, fmtDate } from "@/lib/money";
import { razorpayOn } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

/** Public proposal page the client opens, reviews and accepts. */
export default async function PublicProposal({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const { data: p } = await db().from("proposals").select("*, clients(*), proposal_items(*)").eq("token", token).maybeSingle();
  if (!p || p.status === "declined") return <div className="doc">This proposal isn't available.</div>;
  const agency = await getAgency();
  const autopay = razorpayOn(agency);
  const items = (p.proposal_items as ProposalItem[]).sort((a, b) => a.position - b.position);
  const gst = (paise: number) => computeGst({ subtotalPaise: paise, agencyGstin: agency.gstin, agencyState: agency.state_code, clientState: p.clients.state_code, ratePct: Number(agency.gst_rate) });

  const upfront = items.filter((i) => i.kind === "milestone" && i.due_on_accept).reduce((s, i) => s + i.amount_paise, 0);
  const monthly = items.filter((i) => i.kind === "retainer").reduce((s, i) => s + i.amount_paise, 0);

  return (
    <div className="public"><div className="doc">
      <p className="muted">{agency.legal_name}</p>
      <h1>{p.title}</h1>
      <p>Prepared for <b>{p.clients.company || p.clients.name}</b> · {fmtDate(p.created_at)}</p>

      {p.scope && (<><h3>Scope of work</h3><p style={{ whiteSpace: "pre-wrap" }}>{p.scope}</p></>)}

      <h3>Investment</h3>
      <table>
        <thead><tr><th>Item</th><th>Billing</th><th className="r">Amount</th></tr></thead>
        <tbody>
          {items.map((it) => (
            <tr key={it.id}>
              <td>{it.description}</td>
              <td>{it.kind === "retainer" ? `Monthly for ${it.months} months${autopay ? " (autopay)" : ""}` : it.due_on_accept ? "On acceptance" : `On ${fmtDate(it.due_date)}`}</td>
              <td className="r">{inr(it.amount_paise)}{it.kind === "retainer" ? "/mo" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">
        {agency.gstin ? `Amounts exclude GST @ ${agency.gst_rate}%. ` : ""}
        {upfront > 0 && <>Due on acceptance: <b>{inr(gst(upfront).total)}</b>{agency.gstin ? " incl. GST" : ""}. </>}
        {monthly > 0 && <>Monthly retainer: <b>{inr(gst(monthly).total)}</b>{agency.gstin ? " incl. GST" : ""}.</>}
      </p>

      {p.terms && (<><h3>Terms</h3><p style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{p.terms}</p></>)}

      {p.status === "accepted" ? (
        <div className="success">
          Accepted by {p.accepted_name} on {fmtDate(p.accepted_at)}. Thank you!{" "}
          {autopay ? <>Check your email for {[upfront > 0 && "your first invoice", monthly > 0 && "a link to set up monthly autopay",
            p.collect_payment_method && "a link to set up automatic payments for future invoices"].filter(Boolean).join(", and ") || "updates"}.</>
            : upfront > 0 ? "We'll email your first invoice, with our bank and UPI details." : "We'll email each invoice as it falls due, with our bank and UPI details."}
        </div>
      ) : (
        <form action={`/api/proposals/${token}/accept`} method="post" className="card noprint" style={{ marginTop: 24 }}>
          <h3 style={{ marginTop: 0 }}>Accept this proposal</h3>
          {error && <p className="error">{error}</p>}
          <label>Your full name (acts as your signature)</label>
          <input name="name" required autoComplete="name" />
          <label className="row" style={{ color: "var(--ink)" }}>
            <input type="checkbox" name="agree" style={{ width: "auto" }} required /> I agree to the scope, pricing and terms above on behalf of {p.clients.company || p.clients.name}.
          </label>
          <p><button>Accept proposal</button></p>
        </form>
      )}
    </div></div>
  );
}
