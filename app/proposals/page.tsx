import Link from "next/link";
import Shell, { Pill } from "@/components/Shell";
import { db } from "@/lib/db";
import { fmtDate } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function Proposals() {
  const { data } = await db().from("proposals").select("*, clients(name, company)").order("created_at", { ascending: false });
  return (
    <Shell>
      <div className="card">
        <div className="row"><h3 style={{ margin: 0, marginRight: "auto" }}>Proposals</h3><Link className="btn" href="/proposals/new">New proposal</Link></div>
        <table>
          <thead><tr><th>Title</th><th>Client</th><th>Created</th><th>Status</th></tr></thead>
          <tbody>
            {(data ?? []).map((p) => (
              <tr key={p.id}>
                <td><Link href={`/proposals/${p.id}`}>{p.title}</Link></td>
                <td>{p.clients?.company || p.clients?.name}</td>
                <td>{fmtDate(p.created_at)}</td>
                <td><Pill s={p.status} /></td>
              </tr>
            ))}
            {!data?.length && <tr><td colSpan={4} className="muted">No proposals yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
