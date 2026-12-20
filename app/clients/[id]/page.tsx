import Link from "next/link";
import Shell, { Pill } from "@/components/Shell";
import { db, type Client, type Invoice, type Mandate } from "@/lib/db";
import { STATES } from "@/lib/gst";
import { inr, fmtDate } from "@/lib/money";
import { mandateLabel, mandateUrl } from "@/lib/billing";
import { requestPaymentMethodAction, scheduleAutochargeAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

/** One client: billing status, saved payment method, invoices and proposals. */
export default async function ClientDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }>;
}) {
  const { id } = await params;
  const { msg } = await searchParams;
  const [{ data: c }, { data: invs }, { data: mandates }, { data: proposals }] = await Promise.all([
    db().from("clients").select("*").eq("id", id).maybeSingle(),
    db().from("invoices").select("*").eq("client_id", id).order("created_at", { ascending: false }),
    db().from("payment_mandates").select("*").eq("client_id", id).order("created_at", { ascending: false }),
    db().from("proposals").select("id, title, status, created_at").eq("client_id", id).order("created_at", { ascending: false }),
  ]);
  if (!c) return <Shell><div className="card">Client not found.</div></Shell>;
  const client = c as Client;
  const invoices = (invs ?? []) as Invoice[];
  const ms = (mandates ?? []) as Mandate[];
  const active = ms.find((m) => m.status === "active") ?? null;
  const latest = ms[0] ?? null;
  const open = invoices.filter((i) => i.status === "issued" || i.status === "overdue");
  const outstanding = open.reduce((s, i) => s + i.total_paise, 0);
  const overdue = open.filter((i) => i.status === "overdue").reduce((s, i) => s + i.total_paise, 0);
  const paidTotal = invoices.filter((i) => i.status === "paid").reduce((s, i) => s + i.total_paise, 0);

  return (
    <Shell>
      {msg && <p className="success">{msg}</p>}
      <div className="card">
        <div className="row">
          <h3 style={{ margin: 0, marginRight: "auto" }}>{client.company || client.name}</h3>
          <Link className="btn" href={`/invoices/new?client=${client.id}`}>New invoice</Link>
          <Link className="btn secondary" href="/proposals/new">New proposal</Link>
        </div>
        <p className="muted" style={{ marginBottom: 0 }}>
          {client.name} · {client.email}{client.phone ? ` · ${client.phone}` : ""} · {STATES[client.state_code]}{client.gstin ? ` · GSTIN ${client.gstin}` : ""}
        </p>
      </div>

      <div className="grid">
        <div className="card stat"><small>Outstanding</small><b>{inr(outstanding)}</b></div>
        <div className="card stat"><small>Overdue</small><b style={{ color: overdue ? "var(--bad)" : undefined }}>{inr(overdue)}</b></div>
        <div className="card stat"><small>Paid to date</small><b>{inr(paidTotal)}</b></div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Payment method on file</h3>
        {active ? (
          <p><Pill s="active" /> {mandateLabel(active)}, up to <b>{inr(active.max_amount_paise)}</b> per charge, since {fmtDate(active.activated_at)}.
            Use <b>Charge saved method</b> on an invoice: the client is notified and charged 2 days later.</p>
        ) : latest ? (
          <p><Pill s={latest.status} /> {latest.status === "pending" ? "Bank mandate authorised; waiting for the bank to confirm (1–3 days)."
            : latest.status === "requested" || latest.status === "link_sent" ? <>Requested on {fmtDate(latest.created_at)}. Client link: <a href={mandateUrl(latest.token)} target="_blank">{mandateUrl(latest.token)}</a></>
            : `The last authorisation is ${latest.status}.`}</p>
        ) : <p className="muted">None yet.</p>}
        {!active && latest?.status !== "pending" && (
          <form action={requestPaymentMethodAction} className="row">
            <input type="hidden" name="client_id" value={client.id} />
            <label style={{ margin: 0 }}>Per-charge limit (₹)</label>
            <input name="max_amount" defaultValue="500000" inputMode="decimal" style={{ width: 140 }} />
            <button>{latest ? "Send request again" : "Request payment method"}</button>
          </form>
        )}
        <p className="muted" style={{ fontSize: 13 }}>The client chooses a bank e-mandate (up to ₹1 crore per charge, 1–3 days to confirm) or a card (capped at ₹10 lakh; their bank may ask them to approve charges above ₹15,000).</p>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Invoices</h3>
        <table>
          <thead><tr><th>Number</th><th>Issued</th><th>Due</th><th className="r">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {invoices.map((i) => (
              <tr key={i.id}>
                <td><a href={`/i/${i.token}`} target="_blank">{i.number}</a>{i.period_label && <div className="muted">{i.period_label}</div>}</td>
                <td>{fmtDate(i.issue_date)}</td><td>{fmtDate(i.due_date)}</td>
                <td className="r">{inr(i.total_paise)}</td>
                <td><Pill s={i.status} />
                  {i.status === "paid" && i.payment_method && <div className="muted">{i.payment_method.toUpperCase()} · {fmtDate(i.paid_at)}</div>}
                  {i.status !== "paid" && i.autocharge_status && <div className="muted">auto-charge {i.autocharge_status}{i.autocharge_status === "scheduled" ? ` for ${fmtDate(i.autocharge_on)}` : ""}</div>}
                </td>
                <td>{active && (i.status === "issued" || i.status === "overdue") && i.autocharge_status !== "scheduled" && i.autocharge_status !== "processing" && (
                  <form action={scheduleAutochargeAction}><input type="hidden" name="id" value={i.id} /><button className="secondary">Charge saved method</button></form>
                )}</td>
              </tr>
            ))}
            {!invoices.length && <tr><td colSpan={6} className="muted">No invoices yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Proposals</h3>
        {(proposals ?? []).map((p) => (
          <div key={p.id} className="row" style={{ padding: "4px 0" }}><Link href={`/proposals/${p.id}`}>{p.title}</Link><Pill s={p.status} /><span className="muted">{fmtDate(p.created_at)}</span></div>
        ))}
        {!proposals?.length && <p className="muted">None yet.</p>}
      </div>
    </Shell>
  );
}
