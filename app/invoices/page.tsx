import Link from "next/link";
import Shell, { PageHeader, Pill, Flash } from "@/components/Shell";
import { db, getAgency } from "@/lib/db";
import { peekInvoiceNumber } from "@/lib/invoice-ui";
import { inr, fmtDate, balanceOf, plural } from "@/lib/money";
import { draftThisMonthAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

const TABS = [["all", "All"], ["draft", "Drafts"], ["open", "Unpaid"], ["overdue", "Overdue"], ["paid", "Paid"]] as const;

export default async function Invoices({ searchParams }: { searchParams: Promise<{ error?: string; msg?: string; status?: string }> }) {
  const { error, msg, status = "all" } = await searchParams;
  const { data } = await db().from("invoices").select("*, clients(name, company)").order("created_at", { ascending: false }).limit(500);
  const all = data ?? [];
  const match = (s: string, t: string) => t === "all" || (t === "open" ? s === "issued" || s === "overdue" : s === t);
  const rows = all.filter((i) => match(i.status, status));
  const count = (t: string) => all.filter((i) => match(i.status, t)).length;
  const total = rows.reduce((s, i) => s + i.total_paise, 0);

  return (
    <Shell>
      <PageHeader title="Invoices" sub={<>Next number: <b>{await peekInvoiceNumber(await getAgency())}</b> · <Link href="/settings#numbers">Change</Link></>}
        actions={<>
          <form action={draftThisMonthAction}><button className="secondary" title="Creates draft invoices for every active client service due this month">Draft this month&apos;s bills</button></form>
          <Link className="btn secondary" href="/reconcile">Match bank statement</Link>
          <Link className="btn" href="/invoices/new">New invoice</Link>
        </>} />
      <Flash msg={msg} error={error} />
      <div className="tabs">
        {TABS.map(([t, label]) => <Link key={t} href={`/invoices?status=${t}`} className={status === t ? "on" : ""}>{label}<span className="count">{count(t)}</span></Link>)}
      </div>
      <div className="card flush">
        <table>
          <thead><tr><th>Invoice</th><th>Client</th><th>Issued</th><th>Due</th><th className="r">Total</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td><Link href={`/invoices/${i.id}`}><b>{i.number ?? "Draft"}</b></Link>{i.period_label && <div className="muted">{i.period_label}</div>}</td>
                <td>{i.clients?.company || i.clients?.name}</td>
                <td>{i.status === "draft" ? <span className="muted">—</span> : fmtDate(i.issue_date)}</td>
                <td>{fmtDate(i.due_date)}</td>
                <td className="r num">{inr(i.total_paise)}{i.status !== "paid" && i.amount_paid_paise > 0 && <div className="muted">{inr(balanceOf(i))} due</div>}</td>
                <td><Pill s={i.status} />
                  {i.status === "paid" && i.payment_method && <div className="muted">{i.payment_method.replace(/_/g, " ").toUpperCase()}{i.payment_reference ? ` · ${i.payment_reference}` : ""}</div>}
                  {i.status !== "paid" && i.autocharge_status && <div className="muted">auto-charge {i.autocharge_status}</div>}
                  {i.status !== "paid" && i.last_reminder_at && <div className="muted">reminded {fmtDate(i.last_reminder_at)}</div>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="empty">{status === "draft" ? "No drafts. Use “Draft this month’s bills” or New invoice." : "No invoices here yet."}</td></tr>}
          </tbody>
          {rows.length > 0 && <tfoot><tr><td colSpan={4} className="r muted">{plural(rows.length, "invoice")}</td><td className="r num"><b>{inr(total)}</b></td><td></td></tr></tfoot>}
        </table>
      </div>
    </Shell>
  );
}
