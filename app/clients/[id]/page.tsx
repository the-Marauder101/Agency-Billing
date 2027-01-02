import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import { db, getAgency, type Client, type Invoice, type Mandate, type Service, type ClientService } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { inr, fmtDate, balanceOf, plural } from "@/lib/money";
import { razorpayOn } from "@/lib/razorpay";
import { mandateLabel, mandateUrl, serviceName } from "@/lib/billing";
import { requestPaymentMethodAction, updateClientAction, saveClientService } from "@/lib/actions";

export const dynamic = "force-dynamic";

const CYCLES = [["monthly", "Monthly"], ["quarterly", "Quarterly"], ["one_off", "One-off"]] as const;
const per = (c: string) => (c === "monthly" ? "/ month" : c === "quarterly" ? "/ quarter" : "one-off");

function ServiceRowForm({ clientId, services, cs }: { clientId: string; services: Service[]; cs?: ClientService }) {
  return (
    <form action={saveClientService}>
      <input type="hidden" name="client_id" value={clientId} />
      {cs && <input type="hidden" name="id" value={cs.id} />}
      <div className="grid">
        <div><label>Service</label><select name="service_id" defaultValue={cs ? cs.service_id ?? "" : services[0]?.id ?? ""}><option value="">Custom</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
        <div><label>Text on invoice</label><input name="description" defaultValue={cs?.description ?? ""} placeholder="service name" /></div>
        <div><label>Price (₹, pre-GST)</label><input name="price" inputMode="decimal" defaultValue={cs ? cs.price_paise / 100 : services[0] ? services[0].default_price_paise / 100 : ""} /></div>
        <div><label>Billing</label><select name="billing_cycle" defaultValue={cs?.billing_cycle ?? "monthly"}>{CYCLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div><label>Starts (first bill)</label><input type="date" name="start_date" defaultValue={cs?.start_date ?? ""} /></div>
        <div><label>Ends (last bill, optional)</label><input type="date" name="end_date" defaultValue={cs?.end_date ?? ""} /></div>
        <div><label>Status</label><select name="status" defaultValue={cs?.status ?? "active"}><option value="active">Active</option><option value="paused">Paused (e.g. free months)</option><option value="ended">Ended</option></select></div>
      </div>
      <label>Notes</label><input name="notes" defaultValue={cs?.notes ?? ""} />
      <div className="form-actions"><button className="sm">{cs ? "Save" : "Add service"}</button></div>
    </form>
  );
}

/** One client: status, services and prices, saved payment method, invoices, proposals, details. */
export default async function ClientDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string; error?: string; edit?: string }> }) {
  const { id } = await params;
  const { msg, error, edit } = await searchParams;
  const [{ data: c }, { data: invs }, { data: mandates }, { data: proposals }, { data: cs }, { data: services }] = await Promise.all([
    db().from("clients").select("*").eq("id", id).maybeSingle(),
    db().from("invoices").select("*").eq("client_id", id).order("created_at", { ascending: false }),
    db().from("payment_mandates").select("*").eq("client_id", id).order("created_at", { ascending: false }),
    db().from("proposals").select("id, title, status, created_at").eq("client_id", id).order("created_at", { ascending: false }),
    db().from("client_services").select("*, services(name)").eq("client_id", id).order("created_at"),
    db().from("services").select("*").eq("active", true).order("name"),
  ]);
  if (!c) return <Shell><PageHeader title="Client not found" /></Shell>;
  const client = c as Client;
  const razorpay = razorpayOn(await getAgency());
  const invoices = (invs ?? []) as Invoice[];
  const ms = (mandates ?? []) as Mandate[];
  const active = ms.find((m) => m.status === "active") ?? null;
  const latest = ms[0] ?? null;
  const open = invoices.filter((i) => i.status === "issued" || i.status === "overdue");
  const outstanding = open.reduce((s, i) => s + balanceOf(i), 0);
  const overdue = open.filter((i) => i.status === "overdue").reduce((s, i) => s + balanceOf(i), 0);
  const paidTotal = invoices.reduce((s, i) => s + i.amount_paid_paise, 0);
  const drafts = invoices.filter((i) => i.status === "draft").length;
  const plans = (cs ?? []) as (ClientService & { services: { name: string } | null })[];

  return (
    <Shell>
      <PageHeader crumb={<Link href="/clients">← Clients</Link>}
        title={<>{client.company || client.name} <Pill s={client.status} /></>}
        sub={<>{client.company && client.company !== client.name ? `${client.name} · ` : ""}{client.email ?? <span style={{ color: "var(--warn)" }}>No email yet</span>}{client.phone ? ` · ${client.phone}` : ""}</>}
        actions={<><Link className="btn secondary" href="/proposals/new">New proposal</Link><Link className="btn" href={`/invoices/new?client=${client.id}`}>New invoice</Link></>} />
      <Flash msg={msg} error={error} />
      {!client.email && <p className="notice">Add {client.name}&apos;s email below so proposals, invoices and reminders can be sent. Until then nothing is emailed to them.</p>}

      <div className="stats">
        <div className="stat"><small>Outstanding</small><b className="num">{inr(outstanding)}</b><div className="hint">{plural(open.length, "unpaid invoice")}</div></div>
        <div className={`stat${overdue ? " bad" : ""}`}><small>Overdue</small><b className="num">{inr(overdue)}</b></div>
        <div className="stat ok"><small>Paid to date</small><b className="num">{inr(paidTotal)}</b></div>
        <div className="stat"><small>Drafts</small><b>{drafts}</b><div className="hint">{drafts ? <Link href="/invoices?status=draft">Review drafts</Link> : "none"}</div></div>
      </div>

      <div className="split">
        <div>
          <div className="card flush">
            <div className="card-head"><h3>Services</h3><div className="actions"><Link className="btn secondary sm" href={`/clients/${id}?edit=new#svc`}>Add service</Link></div></div>
            <table>
              <thead><tr><th>Service</th><th className="r">Price</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {plans.map((p) => (
                  <tr key={p.id}>
                    <td><b>{serviceName(p)}</b><div className="muted">{p.start_date ? `from ${fmtDate(p.start_date)}` : ""}{p.end_date ? ` until ${fmtDate(p.end_date)}` : ""}{p.notes ? `${p.start_date ? " · " : ""}${p.notes}` : ""}</div></td>
                    <td className="r num">{inr(p.price_paise)} <span className="muted">{per(p.billing_cycle)}</span></td>
                    <td><Pill s={p.status} /></td>
                    <td className="r"><Link className="btn ghost sm" href={`/clients/${id}?edit=${p.id}#svc`}>Edit</Link></td>
                  </tr>
                ))}
                {!plans.length && <tr><td colSpan={4} className="empty">No services yet.</td></tr>}
              </tbody>
            </table>
            {edit && (
              <div className="card-body" id="svc" style={{ borderTop: "1px solid var(--line)" }}>
                <h4>{edit === "new" ? "Add a service" : "Edit service"}</h4>
                <ServiceRowForm clientId={id} services={(services ?? []) as Service[]} cs={plans.find((p) => p.id === edit)} />
              </div>
            )}
          </div>

          <div className="card flush">
            <div className="card-head"><h3>Invoices</h3></div>
            <table>
              <thead><tr><th>Invoice</th><th>Due</th><th className="r">Total</th><th>Status</th></tr></thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td><Link href={`/invoices/${i.id}`}><b>{i.number ?? "Draft"}</b></Link>{i.period_label && <div className="muted">{i.period_label}</div>}</td>
                    <td>{fmtDate(i.due_date)}</td>
                    <td className="r num">{inr(i.total_paise)}</td>
                    <td><Pill s={i.status} />{i.status === "paid" && <div className="muted">{fmtDate(i.paid_at)}</div>}</td>
                  </tr>
                ))}
                {!invoices.length && <tr><td colSpan={4} className="empty">No invoices yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          {razorpay && <div className="card">
            <h3>Payment method on file</h3>
            {active ? (
              <p><Pill s="active" /> {mandateLabel(active)}<br /><span className="muted">Up to {inr(active.max_amount_paise)} per charge · since {fmtDate(active.activated_at)}</span></p>
            ) : latest ? (
              <p><Pill s={latest.status} /> <span className="muted">{latest.status === "pending" ? "Waiting for the bank to confirm (1–3 days)."
                : latest.status === "requested" || latest.status === "link_sent" ? <>Requested {fmtDate(latest.created_at)}. <a href={mandateUrl(latest.token)} target="_blank">Client link</a></>
                : `Last authorisation is ${latest.status}.`}</span></p>
            ) : <p className="muted">None yet. Saving a bank mandate or card lets you charge invoices automatically.</p>}
            {!active && latest?.status !== "pending" && (
              client.email ? (
                <form action={requestPaymentMethodAction}>
                  <input type="hidden" name="client_id" value={client.id} />
                  <label>Per-charge limit (₹)</label>
                  <input name="max_amount" defaultValue="500000" inputMode="decimal" />
                  <div className="form-actions"><button className="sm">{latest ? "Send request again" : "Request payment method"}</button></div>
                </form>
              ) : <p className="help">Add an email first to send the request.</p>
            )}
          </div>}

          <div className="card">
            <h3>Details</h3>
            <form action={updateClientAction}>
              <input type="hidden" name="id" value={client.id} />
              <label>Contact name *</label><input name="name" defaultValue={client.name} required />
              <label>Company</label><input name="company" defaultValue={client.company ?? ""} />
              <label>Email</label><input name="email" type="email" defaultValue={client.email ?? ""} />
              <label>Mobile</label><input name="phone" defaultValue={client.phone ?? ""} placeholder="+919876543210" />
              <label>GSTIN</label><input name="gstin" defaultValue={client.gstin ?? ""} maxLength={15} />
              <label>State (place of supply)</label>
              <select name="state_code" defaultValue={client.state_code}>{Object.entries(STATES).map(([k, v]) => <option key={k} value={k}>{k} – {v}</option>)}</select>
              <label>Billing address</label><textarea name="address" rows={2} defaultValue={client.address ?? ""} />
              <label>Internal notes</label><textarea name="notes" rows={2} defaultValue={client.notes ?? ""} />
              <label>Status</label><select name="status" defaultValue={client.status}><option value="active">Active</option><option value="inactive">Inactive</option></select>
              <div className="form-actions"><button className="sm">Save details</button></div>
            </form>
          </div>

          <div className="card">
            <h3>Proposals</h3>
            {(proposals ?? []).map((p) => (
              <div key={p.id} className="row" style={{ padding: "4px 0" }}><Link href={`/proposals/${p.id}`}>{p.title}</Link><span className="spacer" /><Pill s={p.status} /></div>
            ))}
            {!proposals?.length && <p className="muted" style={{ margin: 0 }}>None yet.</p>}
          </div>
        </div>
      </div>
    </Shell>
  );
}
