import { NextResponse } from "next/server";
import { runDailyBilling } from "@/lib/billing";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

// Vercel Cron calls this daily (see vercel.json) with Authorization: Bearer $CRON_SECRET.
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const log = await runDailyBilling();
  return NextResponse.json({ ok: true, log });
}
