import Shell from "@/components/Shell";
import { db } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { createClientAction, createVirtualAccountAction } from "@/lib/actions";
import { smartCollectEnabled } from "@/lib/razorpay";

export const dynamic = "force-dynamic";

export default async function Clients() {
  const { data: clients } = await db().from("clients").select("*").order("created_at", { ascending: false });
  const sc = smartCollectEnabled();
  return (
    <Shell>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Clients</h3>
        <table>
          <thead><tr><th>Company / name</th><th>Email</th><th>GSTIN</th><th>State</th>{sc && <th>Bank transfer account</th>}</tr></thead>
          <tbody>
            {(clients ?? []).map((c) => (
              <tr key={c.id}><td>{c.company || c.name}<div className="muted">{c.company ? c.name : ""}</div></td><td>{c.email}</td><td>{c.gstin || "—"}</td><td>{STATES[c.state_code]}</td>
                {sc && <td>{c.va_id
                  ? <span style={{ fontSize: 13 }}>{c.va_account_number} · {c.va_ifsc}<div className="muted">{c.va_vpa}</div></span>
                  : <form action={createVirtualAccountAction}><input type="hidden" name="id" value={c.id} /><button className="secondary">Create</button></form>}</td>}
              </tr>
            ))}
            {!clients?.length && <tr><td colSpan={sc ? 5 : 4} className="muted">No clients yet.</td></tr>}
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
