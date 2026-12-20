import Link from "next/link";
import Shell, { Pill } from "@/components/Shell";
import { db } from "@/lib/db";
import { inr, fmtDate, todayIST } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const monthStart = todayIST().slice(0, 8) + "01";
  const [open, paidMonth, subs, recent] = await Promise.all([
    db().from("invoices").select("total_paise, status").in("status", ["issued", "overdue"]),
    db().from("invoices").select("total_paise").eq("status", "paid").gte("paid_at", monthStart),
    db().from("subscriptions").select("*, clients(name, company)").order("created_at", { ascending: false }),
    db().from("invoices").select("*, clients(name, company)").order("created_at", { ascending: false }).limit(10),
  ]);
  const sum = (rows: { total_paise: number }[] | null) => (rows ?? []).reduce((s, r) => s + r.total_paise, 0);
  const overdue = (open.data ?? []).filter((r) => r.status === "overdue");
  const activeSubs = (subs.data ?? []).filter((s) => s.status === "active");
  const mrr = activeSubs.reduce((s, r) => s + r.base_paise, 0);

  return (
    <Shell>
      <div className="grid">
        <div className="card stat"><small>Outstanding</small><b>{inr(sum(open.data))}</b></div>
        <div className="card stat"><small>Overdue ({overdue.length})</small><b style={{ color: "var(--bad)" }}>{inr(sum(overdue))}</b></div>
        <div className="card stat"><small>Collected this month</small><b>{inr(sum(paidMonth.data))}</b></div>
        <div className="card stat"><small>Monthly retainers (pre-GST)</small><b>{inr(mrr)}</b></div>
      </div>

      <div className="card">
        <div className="row"><h3 style={{ margin: 0, marginRight: "auto" }}>Recent invoices</h3><Link href="/proposals/new" className="btn">New proposal</Link></div>
        <table>
          <thead><tr><th>Number</th><th>Client</th><th>Due</th><th className="r">Total</th><th>Status</th></tr></thead>
          <tbody>
            {(recent.data ?? []).map((i) => (
              <tr key={i.id}>
                <td><a href={`/i/${i.token}`} target="_blank">{i.number}</a></td>
                <td>{i.clients?.company || i.clients?.name}</td>
                <td>{fmtDate(i.due_date)}</td>
                <td className="r">{inr(i.total_paise)}</td>
                <td><Pill s={i.status} /></td>
              </tr>
            ))}
            {!recent.data?.length && <tr><td colSpan={5} className="muted">No invoices yet. Create a proposal to get started.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Retainers</h3>
        <table>
          <thead><tr><th>Client</th><th className="r">Monthly (pre-GST)</th><th>Status</th><th>Autopay link</th></tr></thead>
          <tbody>
            {(subs.data ?? []).map((s) => (
              <tr key={s.id}>
                <td>{s.clients?.company || s.clients?.name}</td>
                <td className="r">{inr(s.base_paise)}</td>
                <td><Pill s={s.status} /></td>
                <td>{s.status === "created" ? <a href={s.short_url} target="_blank">Waiting for client</a> : <span className="muted">—</span>}</td>
              </tr>
            ))}
            {!subs.data?.length && <tr><td colSpan={4} className="muted">No retainers yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}
