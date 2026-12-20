import Link from "next/link";
import Shell, { Pill, PageHeader } from "@/components/Shell";
import { db, type ProposalItem } from "@/lib/db";
import { inr, fmtDate } from "@/lib/money";
import { sendProposal } from "@/lib/actions";
import { proposalUrl } from "@/lib/billing";

export const dynamic = "force-dynamic";

export default async function ProposalDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { data: p } = await db().from("proposals").select("*, clients(*), proposal_items(*)").eq("id", id).single();
  if (!p) return <Shell><div className="card">Not found.</div></Shell>;
  const items = (p.proposal_items as ProposalItem[]).sort((a, b) => a.position - b.position);
  const link = proposalUrl(p.token);

  return (
    <Shell>
      <PageHeader crumb={<Link href="/proposals">← Proposals</Link>} title={<>{p.title} <Pill s={p.status} /></>}
        sub={<>For <Link href={`/clients/${p.client_id}`}>{p.clients.company || p.clients.name}</Link>{p.clients.email ? ` · ${p.clients.email}` : " · no email yet"}</>}
        actions={<a className="btn secondary" href={link} target="_blank">Preview client page</a>} />
      <div className="card">
        <label style={{ marginTop: 0 }}>Client link</label><input readOnly value={link} />
        {p.status !== "accepted" && (
          <form action={sendProposal} className="form-actions"><input type="hidden" name="id" value={p.id} />
            <button disabled={!p.clients.email}>{p.status === "draft" ? "Email proposal to client" : "Resend email"}</button>
          </form>
        )}
        {p.status === "accepted" && (
          <p className="success">Accepted by {p.accepted_name} on {fmtDate(p.accepted_at)} (IP {p.accepted_ip}).</p>
        )}
      </div>
      <div className="card flush">
        <table>
          <thead><tr><th>Item</th><th>Billing</th><th className="r">Amount (pre-GST)</th></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id}>
                <td>{it.description}</td>
                <td>{it.kind === "retainer" ? `Monthly × ${it.months}` : it.due_on_accept ? "On acceptance" : `On ${fmtDate(it.due_date)}`}{it.billed ? " · billed" : ""}</td>
                <td className="r">{inr(it.amount_paise)}{it.kind === "retainer" ? "/mo" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
