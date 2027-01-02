import Link from "next/link";
import Shell, { PageHeader, Pill } from "@/components/Shell";
import { db, getAgency, type Mandate, type Client } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { inr, fmtDate, balanceOf } from "@/lib/money";
import { razorpayOn } from "@/lib/razorpay";
import { mandateLabel } from "@/lib/billing";
import { createClientAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

export default async function Clients({ searchParams }: { searchParams: Promise<{ show?: string; add?: string }> }) {
  const { show = "active", add } = await searchParams;
  const [{ data: clients }, { data: invs }, { data: mandates }, { data: cs }, agency] = await Promise.all([
    db().from("clients").select("*").order("company"),
    db().from("invoices").select("client_id, status, total_paise, amount_paid_paise, paid_at"),
    db().from("payment_mandates").select("*").order("created_at", { ascending: false }),
    db().from("client_services").select("client_id, price_paise, billing_cycle, status, services(name)").neq("status", "ended"),
    getAgency(),
  ]);
  const stat = new Map<string, { outstanding: number; overdue: number; lastPaid: string | null }>();
  for (const i of invs ?? []) {
    const r = stat.get(i.client_id) ?? { outstanding: 0, overdue: 0, lastPaid: null };
    if (i.status === "issued" || i.status === "overdue") r.outstanding += balanceOf(i);
    if (i.status === "overdue") r.overdue += balanceOf(i);
    if (i.status === "paid" && i.paid_at && (!r.lastPaid || i.paid_at > r.lastPaid)) r.lastPaid = i.paid_at;
    stat.set(i.client_id, r);
  }
  const mandateOf = new Map<string, Mandate>();
  for (const m of (mandates ?? []) as Mandate[]) {
    const cur = mandateOf.get(m.client_id);
    if (!cur || (cur.status !== "active" && m.status === "active")) mandateOf.set(m.client_id, m);
  }
  const plan = (id: string) => (cs ?? []).filter((x) => x.client_id === id);
  const list = ((clients ?? []) as Client[]).filter((c) => show === "all" || c.status === show);
  const n = (s: string) => ((clients ?? []) as Client[]).filter((c) => s === "all" || c.status === s).length;
  const mrr = (cs ?? []).filter((x) => x.status === "active").reduce((s, x) => s + (x.billing_cycle === "monthly" ? x.price_paise : x.billing_cycle === "quarterly" ? x.price_paise / 3 : 0), 0);

  const razorpay = razorpayOn(agency);

  return (
    <Shell>
      <PageHeader title="Clients" sub={<><span className="num">{inr(Math.round(mrr))}</span> a month before GST</>}
        actions={<Link className="btn" href="/clients?add=1#add">Add client</Link>} />
      <div className="tabs">
        {[["active", "Active"], ["inactive", "Inactive"], ["all", "All"]].map(([v, l]) => <Link key={v} href={`/clients?show=${v}`} className={show === v ? "on" : ""}>{l}<span className="count">{n(v)}</span></Link>)}
      </div>
      <div className="card flush">
        <table>
          <thead><tr><th>Client</th><th>Services</th>{razorpay && <th>Payment method</th>}<th className="r">Outstanding</th><th>Last paid</th></tr></thead>
          <tbody>
            {list.map((c) => {
              const s = stat.get(c.id), m = mandateOf.get(c.id), p = plan(c.id);
              return (
                <tr key={c.id}>
                  <td><Link href={`/clients/${c.id}`}><b>{c.company || c.name}</b></Link>
                    <div className="muted">{c.company && c.name !== c.company ? `${c.name} · ` : ""}{c.email ?? <span style={{ color: "var(--warn)" }}>no email</span>}</div></td>
                  <td>{p.length ? p.map((x, i) => <div key={i} className="num" style={{ opacity: x.status === "paused" ? .55 : 1 }}>{inr(x.price_paise)}<span className="muted"> / {x.billing_cycle === "quarterly" ? "qtr" : x.billing_cycle === "monthly" ? "mo" : "one-off"}{x.status === "paused" ? " · paused" : ""}</span></div>) : <span className="muted">—</span>}</td>
                  {razorpay && <td>{m ? <><Pill s={m.status} /><div className="muted">{mandateLabel(m)}</div></> : <span className="muted">None</span>}</td>}
                  <td className="r num">{inr(s?.outstanding ?? 0)}{(s?.overdue ?? 0) > 0 && <div style={{ color: "var(--bad)", fontSize: 12.5 }}>{inr(s!.overdue)} overdue</div>}</td>
                  <td>{fmtDate(s?.lastPaid ?? null)}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={5} className="empty">No clients here.</td></tr>}
          </tbody>
        </table>
      </div>

      {add && (
        <div className="card" id="add">
          <h3>Add client</h3>
          <form action={createClientAction}>
            <div className="grid">
              <div><label>Contact name *</label><input name="name" required /></div>
              <div><label>Company</label><input name="company" /></div>
              <div><label>Email</label><input name="email" type="email" /><p className="help">Needed to send proposals and invoices.</p></div>
              <div><label>Mobile (+91…)</label><input name="phone" placeholder="+919876543210" /></div>
              <div><label>GSTIN (if B2B)</label><input name="gstin" maxLength={15} /></div>
              <div><label>State (place of supply) *</label>
                <select name="state_code" defaultValue={agency.state_code}>{Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>
              </div>
            </div>
            <label>Billing address</label><textarea name="address" rows={2} />
            <div className="form-actions"><button>Add client</button><Link href="/clients" className="btn ghost">Cancel</Link></div>
          </form>
        </div>
      )}
    </Shell>
  );
}
