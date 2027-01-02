import Link from "next/link";
import Shell, { PageHeader } from "@/components/Shell";
import { ownerOnly } from "@/components/Finance";
import { inr, todayIST } from "@/lib/money";
import { fyLabel, fyOf, periodLabel } from "@/lib/period";
import { clientProfit, gstSummary, monthsMissingPayroll, owedToYou, profitAndLoss, tdsByClient, youOwe, type Basis, type Report } from "@/lib/reports";

export const dynamic = "force-dynamic";

const TABS = [["pnl", "Profit and loss"], ["clients", "By client"], ["tax", "GST and TDS"], ["unpaid", "Unpaid"]] as const;
const BASIS: Record<Basis, [string, string]> = {
  invoiced: ["When invoiced", "Revenue counts on the invoice date and costs on the bill date or salary month, whether or not they have been paid."],
  received: ["When paid", "Revenue counts when the client pays and costs when you pay them. TDS a client deducts counts as received, because it is your income with the tax already paid."],
};

function ReportTable({ r, empty, csv }: { r: Report; empty: string; csv: string }) {
  return (
    <div className="card flush">
      <div className="card-head"><h3>{r.title}</h3><div className="actions"><a className="btn secondary sm" href={csv}>Download CSV</a></div></div>
      <div className="table-wrap">
        <table className="report">
          <thead><tr><th />{r.columns.map((c) => <th key={c} className="r">{c}</th>)}</tr></thead>
          <tbody>
            {r.rows.map((row, i) => (
              <tr key={i} className={row.kind}>
                <td>{row.label}</td>
                {r.columns.map((c, j) => {
                  const v = row.cells[j];
                  return <td key={c} className="r num" style={v != null && v < 0 ? { color: "var(--bad)" } : undefined}>{v == null ? (row.kind === "head" ? "" : "—") : row.kind === "pct" ? `${v}%` : v === 0 ? "—" : inr(Math.round(v / 100) * 100)}</td>;
                })}
              </tr>
            ))}
            {!r.rows.length && <tr><td colSpan={r.columns.length + 1} className="empty">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default async function Reports({ searchParams }: { searchParams: Promise<{ tab?: string; fy?: string; basis?: string }> }) {
  await ownerOnly();
  const q = await searchParams;
  const tab = TABS.find(([t]) => t === q.tab)?.[0] ?? "pnl";
  const thisFy = fyOf(todayIST().slice(0, 7));
  const fy = /^20\d\d$/.test(q.fy ?? "") ? Math.min(Number(q.fy), thisFy) : thisFy;
  const basis: Basis = q.basis === "received" ? "received" : "invoiced";
  const url = (o: { tab?: string; fy?: number; basis?: Basis }) => `/reports?${new URLSearchParams({ tab: o.tab ?? tab, fy: String(o.fy ?? fy), basis: o.basis ?? basis })}`;
  const csv = (report: string) => `/api/reports?${new URLSearchParams({ report, fy: String(fy), basis })}`;
  const usesBasis = tab === "pnl" || tab === "clients";

  const pnl = tab === "pnl" ? await profitAndLoss(fy, basis) : null;
  const missing = tab === "pnl" ? await monthsMissingPayroll(fy) : [];
  const clients = tab === "clients" ? await clientProfit(fy, basis) : null;
  const [gst, tds] = tab === "tax" ? await Promise.all([gstSummary(fy), tdsByClient(fy)]) : [];
  const [owed, owe] = tab === "unpaid" ? await Promise.all([owedToYou(), youOwe()]) : [];

  return (
    <Shell>
      <PageHeader title="Reports" sub="Only the main admin can see this."
        actions={<><a className="btn secondary" href={csv("expenses")}>Expense list (CSV)</a><a className="btn secondary" href={csv("payroll")}>Payroll register (CSV)</a></>} />
      <div className="tabs">{TABS.map(([t, label]) => <Link key={t} href={url({ tab: t })} className={tab === t ? "on" : ""}>{label}</Link>)}</div>
      {tab !== "unpaid" && (
        <div className="row" style={{ marginBottom: 12 }}>
          <Link className="btn secondary sm" aria-label={`Go to ${fyLabel(fy - 1)}`} href={url({ fy: fy - 1 })}>←</Link>
          <b style={{ minWidth: 96, textAlign: "center" }}>{fyLabel(fy)}</b>
          {fy < thisFy && <Link className="btn secondary sm" aria-label={`Go to ${fyLabel(fy + 1)}`} href={url({ fy: fy + 1 })}>→</Link>}
          {usesBasis && <div className="row spacer"><span className="muted">Count money</span>{(Object.keys(BASIS) as Basis[]).map((b) => <Link key={b} aria-current={basis === b || undefined} className={`btn sm${basis === b ? "" : " secondary"}`} href={url({ basis: b })}>{BASIS[b][0].toLowerCase()}</Link>)}</div>}
        </div>
      )}
      {usesBasis && <p className="muted" style={{ marginTop: 0 }}><b>{BASIS[basis][0]}.</b> {BASIS[basis][1]} GST is left out, and draft invoices are not counted.</p>}

      {missing.length > 0 && <p className="notice">Profit looks higher than it is: there is no payroll for {missing.map((p, i) => <span key={p}>{i > 0 && ", "}<Link href={`/payroll?m=${p}`}>{periodLabel(p)}</Link></span>)}.</p>}
      {pnl && <>
        <div className="stats">
          <div className="stat"><small>Revenue before GST</small><b className="num">{inr(Math.round(pnl.totals.revenue / 100) * 100)}</b></div>
          <div className="stat"><small>Payroll</small><b className="num">{inr(Math.round(pnl.totals.payroll / 100) * 100)}</b></div>
          <div className="stat"><small>Other expenses</small><b className="num">{inr(Math.round(pnl.totals.expenses / 100) * 100)}</b></div>
          <div className={`stat${pnl.totals.profit < 0 ? " bad" : ""}`}><small>{pnl.totals.profit < 0 ? "Net loss" : "Net profit"}</small><b className="num">{inr(Math.round(pnl.totals.profit / 100) * 100)}</b>{pnl.totals.margin !== null && <div className="hint">{pnl.totals.margin}% of revenue</div>}</div>
        </div>
        <ReportTable r={pnl.report} empty="" csv={csv("pnl")} />
        <p className="help">This is before income tax, and the current month is still running.</p>
      </>}
      {clients && <>
        <ReportTable r={clients} empty="" csv={csv("clients")} />
        <p className="help">“Spent on them” is every expense marked as spent for that client. Salaries are not split between clients.</p>
      </>}
      {gst && <>
        <ReportTable r={gst} empty="" csv={csv("gst")} />
        <p className="help">An estimate from your invoice and bill dates. Your CA&apos;s return is what counts. A minus in Net GST is credit to carry forward.</p>
      </>}
      {tds && <div style={{ marginTop: 20 }}>
        <ReportTable r={tds} empty="No TDS recorded this year." csv={csv("tds")} />
        <p className="help">Check these against Form 26AS. They come from payments recorded as “TDS deducted” on an invoice.</p>
      </div>}
      {owed && <ReportTable r={owed} empty="Nobody owes you anything." csv={csv("owed")} />}
      {owe && <ReportTable r={owe} empty="Nothing waiting to be paid." csv={csv("owe")} />}
    </Shell>
  );
}
