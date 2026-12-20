import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import { db, type Service } from "@/lib/db";
import { inr } from "@/lib/money";
import { saveService } from "@/lib/actions";

export const dynamic = "force-dynamic";

const CYCLES = [["monthly", "Monthly"], ["quarterly", "Quarterly"], ["one_off", "One-off"]] as const;

function ServiceForm({ s }: { s?: Service }) {
  return (
    <form action={saveService}>
      {s && <input type="hidden" name="id" value={s.id} />}
      <div className="grid">
        <div style={{ gridColumn: "1 / -1" }}><label>Name *</label><input name="name" defaultValue={s?.name} required /></div>
        <div><label>Default price (₹, pre-GST)</label><input name="price" inputMode="decimal" defaultValue={s ? s.default_price_paise / 100 : ""} /></div>
        <div><label>Billing</label><select name="billing_cycle" defaultValue={s?.billing_cycle ?? "monthly"}>{CYCLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div><label>SAC code</label><input name="sac_code" defaultValue={s?.sac_code ?? ""} placeholder="uses default" /></div>
        {s && <div><label>Status</label><select name="active" defaultValue={s.active ? "on" : "off"}><option value="on">Active</option><option value="off">Archived</option></select></div>}
      </div>
      <label>Description</label><textarea name="description" rows={2} defaultValue={s?.description ?? ""} />
      <div className="form-actions"><button>{s ? "Save changes" : "Add service"}</button></div>
    </form>
  );
}

/** Service catalogue: what you sell and its default price. Each client can have its own price. */
export default async function Services({ searchParams }: { searchParams: Promise<{ msg?: string; edit?: string }> }) {
  const { msg, edit } = await searchParams;
  const [{ data }, { data: usage }] = await Promise.all([
    db().from("services").select("*").order("active", { ascending: false }).order("name"),
    db().from("client_services").select("service_id").eq("status", "active"),
  ]);
  const services = (data ?? []) as Service[];
  const count = (id: string) => (usage ?? []).filter((u) => u.service_id === id).length;
  const editing = services.find((s) => s.id === edit);

  return (
    <Shell>
      <PageHeader title="Services" sub="What you sell. Set a default price here and override it per client." />
      <Flash msg={msg} />
      <div className="split">
        <div className="card flush">
          <table>
            <thead><tr><th>Service</th><th>Billing</th><th className="r">Default price</th><th className="r">Clients</th><th></th></tr></thead>
            <tbody>
              {services.map((s) => (
                <tr key={s.id} style={{ opacity: s.active ? 1 : .55 }}>
                  <td><b>{s.name}</b>{s.description && <div className="muted">{s.description}</div>}</td>
                  <td><Pill s={s.billing_cycle} />{!s.active && <> <Pill s="inactive" /></>}</td>
                  <td className="r num">{inr(s.default_price_paise)}</td>
                  <td className="r num">{count(s.id)}</td>
                  <td className="r"><a className="btn secondary sm" href={`/services?edit=${s.id}`}>Edit</a></td>
                </tr>
              ))}
              {!services.length && <tr><td colSpan={5} className="empty">No services yet.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h3>{editing ? `Edit ${editing.name}` : "Add a service"}</h3>
          <ServiceForm key={editing?.id ?? "new"} s={editing} />
          {editing && <p className="help"><a href="/services">Cancel</a></p>}
        </div>
      </div>
    </Shell>
  );
}
