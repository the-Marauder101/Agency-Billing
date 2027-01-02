import { NextResponse } from "next/server";
import { currentUser } from "@/lib/session";
import { clientProfit, expenseList, gstSummary, owedToYou, payrollRegister, profitAndLoss, reportCells, tdsByClient, toCsv, youOwe, type Basis, type Report } from "@/lib/reports";

export const dynamic = "force-dynamic";

// CSV downloads for /reports. Main admin only, like the page.
export async function GET(req: Request) {
  if (!(await currentUser())?.owner) return NextResponse.json({ error: "Only the main admin can download reports" }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const name = q.get("report") ?? "", fy = Number(q.get("fy"));
  const basis: Basis = q.get("basis") === "received" ? "received" : "invoiced";
  if (!(fy >= 2000 && fy < 2100 && Number.isInteger(fy))) return NextResponse.json({ error: "Unknown year" }, { status: 400 });

  const report = async (r: Promise<Report | null>) => { const x = await r; return x ? reportCells(x) : []; };
  const rows = name === "pnl" ? await report(profitAndLoss(fy, basis).then((p) => p?.report ?? null))
    : name === "clients" ? await report(clientProfit(fy, basis))
    : name === "gst" ? await report(gstSummary(fy))
    : name === "tds" ? await report(tdsByClient(fy))
    : name === "owed" ? await report(owedToYou())
    : name === "owe" ? await report(youOwe())
    : name === "expenses" ? await expenseList(fy)
    : name === "payroll" ? await payrollRegister(fy)
    : null;
  if (!rows) return NextResponse.json({ error: "Unknown report" }, { status: 404 });
  const suffix = name === "pnl" || name === "clients" ? `-${basis === "received" ? "when-paid" : "when-invoiced"}` : "";
  const file = name === "owed" || name === "owe" ? `${name}.csv` : `${name}-${fy}-${String((fy + 1) % 100).padStart(2, "0")}${suffix}.csv`;
  return new NextResponse(toCsv(rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" } });
}
