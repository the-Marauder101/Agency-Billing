import Link from "next/link";
import Shell, { Pill } from "@/components/Shell";
import { inr, fmtDate } from "@/lib/money";
import { mandateLabel } from "@/lib/billing";
import type { Mandate } from "@/lib/db";
import { db } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { createClientAction, createVirtualAccountAction } from "@/lib/actions";
import { smartCollectEnabled } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

export default async function Clients() {
  const { data: clients } = await db().from("clients").select("*").order("created_at", { ascending: false });
  const sc = smartCollectEnabled();
  const [{ data: invs }, { data: mandates }] = await Promise.all([
    db().from("invoices").select("client_id, status, total_paise, paid_at"),
    db().from("payment_mandates").select("*").order("created_at", { ascending: false }),
  ]);
  // Per-client billing status for the row.
  const stat = new Map<string, { outstanding: number; overdue: number; lastPaid: string | null }>();
  for (const i of invs ?? []) {
    const r = stat.get(i.client_id) ?? { outstanding: 0, overdue: 0, lastPaid: null };
    if (i.status === "issued" || i.status === "overdue") r.outstanding += i.total_paise;
    if (i.status === "overdue") r.overdue += i.total_paise;
    if (i.status === "paid" && i.paid_at && (!r.lastPaid || i.paid_at > r.lastPaid)) r.lastPaid = i.paid_at;
    stat.set(i.client_id, r);
  }
  const mandateOf = new Map<string, Mandate>();
  for (const m of (mandates ?? []) as Mandate[]) {
    const cur = mandateOf.get(m.client_id);
    if (!cur || (cur.status !== "active" && m.status === "active")) mandateOf.set(m.client_id, m);
  }
  return (
    <Shell>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Clients</h3>
        <table>
          <thead><tr><th>Company / name</th><th>Payment method</th><th className="r">Outstanding</th><th>Last paid</th><th>State</th>{sc && <th>Bank transfer account</th>}</tr></thead>
          <tbody>
            {(clients ?? []).map((c) => (
              <tr key={c.id}>
                <td><Link href={`/clients/${c.id}`}><b>{c.company || c.name}</b></Link><div className="muted">{c.email}</div></td>
                <td>{mandateOf.get(c.id) ? <><Pill s={mandateOf.get(c.id)!.status} /><div className="muted">{mandateLabel(mandateOf.get(c.id)!)}</div></> : <span className="muted">none</span>}</td>
                <td className="r">{inr(stat.get(c.id)?.outstanding ?? 0)}{(stat.get(c.id)?.overdue ?? 0) > 0 && <div style={{ color: "var(--bad)", fontSize: 13 }}>{inr(stat.get(c.id)!.overdue)} overdue</div>}</td>
                <td>{fmtDate(stat.get(c.id)?.lastPaid ?? null)}</td>
                <td>{STATES[c.state_code]}</td>
                {sc && <td>{c.va_id
                  ? <span style={{ fontSize: 13 }}>{c.va_account_number} · {c.va_ifsc}<div className="muted">{c.va_vpa}</div></span>
                  : <form action={createVirtualAccountAction}><input type="hidden" name="id" value={c.id} /><button className="secondary">Create</button></form>}</td>}
              </tr>
            ))}
            {!clients?.length && <tr><td colSpan={sc ? 6 : 5} className="muted">No clients yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Add client</h3>
        <form action={createClientAction}>
          <div className="grid">
            <div><label>Contact name *</label><input name="name" required /></div>
            <div><label>Company</label><input name="company" /></div>
            <div><label>Email *</label><input name="email" type="email" required /></div>
            <div><label>Mobile (+91…)</label><input name="phone" placeholder="+919876543210" /></div>
            <div><label>GSTIN (if B2B)</label><input name="gstin" maxLength={15} /></div>
            <div><label>State (place of supply) *</label>
              <select name="state_code" defaultValue="33">{Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>
            </div>
          </div>
          <label>Billing address</label><textarea name="address" />
          <p><button>Add client</button></p>
        </form>
      </div>
    </Shell>
  );
}
