import Link from "next/link";
import Shell, { PageHeader, Pill } from "@/components/Shell";
import { db, getAgency } from "@/lib/db";
import { inr, fmtDate, todayIST, balanceOf, plural } from "@/lib/money";
import { emailConfigured } from "@/lib/email";
import { draftThisMonthAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

export default async function Dashboard() {
  const today = todayIST();
  const monthStart = today.slice(0, 8) + "01";
  const [open, paidMonth, drafts, cs, recent, agency, proposals] = await Promise.all([
    db().from("invoices").select("id, number, total_paise, amount_paid_paise, status, due_date, clients(name, company)").in("status", ["issued", "overdue"]).order("due_date"),
    db().from("invoice_payments").select("amount_paise").neq("method", "tds").gte("paid_at", monthStart + "T00:00:00+05:30"),
    db().from("invoices").select("total_paise").eq("status", "draft"),
    db().from("client_services").select("price_paise, billing_cycle, clients!inner(status)").eq("status", "active").eq("clients.status", "active"),
    db().from("invoices").select("id, number, total_paise, status, paid_at, payment_method, clients(name, company)").eq("status", "paid").order("paid_at", { ascending: false }).limit(6),
    getAgency(),
    db().from("proposals").select("id, title, status, sent_at, clients(name, company)").eq("status", "sent").order("sent_at"),
  ]);
  type Row = { id: string; number: string; total_paise: number; amount_paid_paise: number; status: string; due_date: string; clients: { name: string; company: string | null } | null };
  const openRows = (open.data ?? []) as unknown as Row[];
  const sum = (rows: { total_paise: number }[] | null) => (rows ?? []).reduce((s, r) => s + r.total_paise, 0);
  const owed = (rows: Row[]) => rows.reduce((s, r) => s + balanceOf(r), 0);
  const collected = (paidMonth.data ?? []).reduce((s, p) => s + p.amount_paise, 0);
  const overdue = openRows.filter((r) => r.status === "overdue");
  const mrr = (cs.data ?? []).reduce((s, r) => s + (r.billing_cycle === "monthly" ? r.price_paise : r.billing_cycle === "quarterly" ? r.price_paise / 3 : 0), 0);
  const setupNeeded = agency.legal_name === "Your Agency Pvt Ltd" || (!agency.upi_id && !agency.bank_details);
  const name = (r: { clients: { name: string; company: string | null } | null }) => r.clients?.company || r.clients?.name;

  return (
    <Shell>
      <PageHeader title="Dashboard" sub={new Date(today + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
        actions={<>
          <form action={draftThisMonthAction}><button className="secondary">Draft this month&apos;s bills</button></form>
          <Link className="btn" href="/invoices/new">New invoice</Link>
        </>} />
      {setupNeeded && <p className="notice">Finish setup: add your legal name, bank details and UPI ID in <Link href="/settings">Settings</Link>, so clients know how to pay. GST is added to invoices only if you enter a GSTIN.</p>}
      {!emailConfigured() && <p className="notice">Email isn&apos;t set up yet, so invoices and reminders aren&apos;t being sent to clients.</p>}

      <div className="stats">
        <div className="stat"><small>Outstanding</small><b className="num">{inr(owed(openRows))}</b><div className="hint">{plural(openRows.length, "unpaid invoice")}</div></div>
        <div className={`stat${overdue.length ? " bad" : ""}`}><small>Overdue</small><b className="num">{inr(owed(overdue))}</b><div className="hint">{plural(overdue.length, "invoice")}</div></div>
        <div className="stat ok"><small>Collected this month</small><b className="num">{inr(collected)}</b></div>
        <div className="stat"><small>Recurring revenue</small><b className="num">{inr(Math.round(mrr))}</b><div className="hint">per month, before GST</div></div>
        <div className="stat"><small>Drafts to review</small><b className="num">{inr(sum(drafts.data))}</b><div className="hint"><Link href="/invoices?status=draft">{plural(drafts.data?.length ?? 0, "draft")}</Link></div></div>
      </div>

      <div className="grid-2">
        <div className="card flush">
          <div className="card-head"><h3>Waiting for payment</h3><div className="actions"><Link className="btn ghost sm" href="/invoices?status=open">All unpaid</Link></div></div>
          <table>
            <tbody>
              {openRows.slice(0, 8).map((i) => (
                <tr key={i.id}>
                  <td><Link href={`/invoices/${i.id}`}><b>{name(i)}</b></Link><div className="muted">{i.number} · due {fmtDate(i.due_date)}</div></td>
                  <td className="r num">{inr(balanceOf(i))}<div><Pill s={i.status} /></div></td>
                </tr>
              ))}
              {!openRows.length && <tr><td className="empty">Nothing outstanding.</td></tr>}
            </tbody>
          </table>
        </div>
        <div>
          <div className="card flush">
            <div className="card-head"><h3>Recent payments</h3></div>
            <table>
              <tbody>
                {(recent.data ?? []).map((i) => (
                  <tr key={i.id}>
                    <td><b>{name(i as unknown as Row)}</b><div className="muted">{i.number} · {fmtDate(i.paid_at)}</div></td>
                    <td className="r num" style={{ color: "var(--ok)" }}>+{inr(i.total_paise)}<div className="muted">{(i.payment_method ?? "").replace(/_/g, " ").toUpperCase()}</div></td>
                  </tr>
                ))}
                {!recent.data?.length && <tr><td className="empty">No payments yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="card flush">
            <div className="card-head"><h3>Proposals awaiting acceptance</h3></div>
            <table>
              <tbody>
                {(proposals.data ?? []).map((p) => (
                  <tr key={p.id}><td><Link href={`/proposals/${p.id}`}><b>{p.title}</b></Link><div className="muted">{(p.clients as unknown as Row["clients"])?.company || (p.clients as unknown as Row["clients"])?.name} · sent {fmtDate(p.sent_at)}</div></td></tr>
                ))}
                {!proposals.data?.length && <tr><td className="empty">None waiting.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Shell>
  );
}
