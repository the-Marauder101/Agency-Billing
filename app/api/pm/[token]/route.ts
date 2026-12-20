import { NextResponse } from "next/server";
import { startMandateRegistration } from "@/lib/billing";

export const maxDuration = 30;

/** Client chose e-mandate or card on /pm/<token>: send them to Razorpay's hosted page. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const method = String((await req.formData()).get("method"));
  const back = new URL(`/pm/${token}`, req.url);
  if (method !== "emandate" && method !== "card") return NextResponse.redirect(back, 303);
  try {
    const r = await startMandateRegistration(token, method);
    if (r.url) return NextResponse.redirect(r.url, 303);
    back.searchParams.set("error", r.error ?? "Something went wrong.");
  } catch (e) {
    console.error(e);
    back.searchParams.set("error", "We couldn't start the setup. Please try again in a minute, or contact us.");
  }
  return NextResponse.redirect(back, 303);
}
