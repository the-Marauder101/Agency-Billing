import Link from "next/link";
import Shell, { PageHeader, Pill } from "@/components/Shell";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function Proposals() {
  const { data } = await db().from("proposals").select("*, clients(name, company)").order("created_at", { ascending: false });
  return (
    <Shell>
      <PageHeader title="Proposals" sub="Clients review and accept online. Billing starts automatically on acceptance."
        actions={<Link className="btn" href="/proposals/new">New proposal</Link>} />
      <div className="card flush">
        <table>
          <thead><tr><th>Proposal</th><th>Client</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {(data ?? []).map((p) => (
              <tr key={p.id}>
                <td><Link href={`/proposals/${p.id}`}><b>{p.title}</b></Link></td>
                <td>{p.clients?.company || p.clients?.name}</td>
                <td>{fmtDate(p.created_at)}</td>
                <td><Pill s={p.status} />{p.status === "sent" && p.reminders_sent > 0 && <div className="muted">{p.reminders_sent} reminder(s)</div>}</td>
              </tr>
            ))}
            {!data?.length && <tr><td colSpan={4} className="empty">No proposals yet. <Link href="/proposals/new">Create your first one</Link>.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
