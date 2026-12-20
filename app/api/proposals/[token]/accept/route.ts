import { NextResponse } from "next/server";
import { acceptProposal } from "@/lib/billing";

export const maxDuration = 60;

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await req.formData();
  const name = String(form.get("name") ?? "").trim();
  const agreed = form.get("agree") === "on";
  const back = new URL(`/p/${token}`, req.url);

  if (!name || !agreed) {
    back.searchParams.set("error", "Please type your full name and tick the box to accept.");
    return NextResponse.redirect(back, 303);
  }
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const ua = req.headers.get("user-agent") ?? "";

  try {
    const result = await acceptProposal(token, { name: name.slice(0, 120), ip, ua: ua.slice(0, 300) });
    if (!result.ok) back.searchParams.set("error", result.reason);
  } catch (e) {
    console.error(e);
    back.searchParams.set("error", "Something went wrong. Please try again or contact us.");
  }
  return NextResponse.redirect(back, 303);
}
