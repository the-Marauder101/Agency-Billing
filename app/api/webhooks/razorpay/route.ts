import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyWebhookSignature } from "@/lib/razorpay";
import { markPaymentLinkPaid, recordSubscriptionCharge, recordVirtualAccountCredit, alertAgency, handlePaymentEvent, handleTokenEvent } from "@/lib/billing";

export const maxDuration = 60;

/**
 * Subscribe to these events in Razorpay -> Webhooks:
 *   payment_link.paid, subscription.activated, subscription.charged,
 *   subscription.pending, subscription.halted, subscription.cancelled, subscription.completed
 * and, once Smart Collect is enabled: virtual_account.credited
 * and, for saved payment methods: payment.authorized, payment.captured, payment.failed,
 *   token.confirmed, token.rejected, token.cancelled, token.paused
 */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyWebhookSignature(raw, req.headers.get("x-razorpay-signature"))) {
    return NextResponse.json({ error: "bad signature" }, { status: 400 });
  }
  const body = JSON.parse(raw);
  const event: string = body.event;
  const eventId = req.headers.get("x-razorpay-event-id") ?? `${event}:${body.created_at}:${raw.length}`;

  // Idempotency: Razorpay retries; process each event once.
  const ins = await db().from("webhook_events").insert({ id: eventId, event, payload: body });
  if (ins.error) {
    if (ins.error.code === "23505") return NextResponse.json({ ok: true, duplicate: true });
    return NextResponse.json({ error: ins.error.message }, { status: 500 });
  }

  try {
    const p = body.payload ?? {};
    switch (event) {
      case "payment_link.paid": {
        const payment = p.payment?.entity;
        await markPaymentLinkPaid(p.payment_link.entity.id, payment.id, payment.amount, payment.created_at);
        break;
      }
      case "subscription.charged": {
        const payment = p.payment?.entity;
        await recordSubscriptionCharge(p.subscription.entity.id, payment.id, payment.amount, payment.created_at);
        await setSubStatus(p.subscription.entity.id, p.subscription.entity.status);
        break;
      }
      case "virtual_account.credited": {
        const payment = p.payment.entity;
        const bank = p.bank_transfer?.entity;
        const upi = p.upi_transfer?.entity;
        await recordVirtualAccountCredit({
          vaId: p.virtual_account.entity.id,
          paymentId: payment.id,
          amountPaise: payment.amount,
          paidAtUnix: payment.created_at,
          method: bank ? String(bank.mode ?? "bank").toLowerCase() : "upi",
          reference: bank?.bank_reference ?? upi?.rrn ?? "",
          payer: bank?.payer_bank_account?.name ?? upi?.payer_vpa ?? "",
        });
        break;
      }
      case "payment.authorized":
      case "payment.captured":
      case "payment.failed":
        await handlePaymentEvent(event, p.payment.entity);
        break;
      case "token.confirmed":
      case "token.rejected":
      case "token.cancelled":
      case "token.paused":
        await handleTokenEvent(event, p.token.entity.id);
        break;
      case "subscription.activated":
      case "subscription.completed":
        await setSubStatus(p.subscription.entity.id, p.subscription.entity.status);
        break;
      case "subscription.pending":
      case "subscription.halted":
      case "subscription.cancelled": {
        const sub = p.subscription.entity;
        await setSubStatus(sub.id, sub.status);
        await alertAgency(`Retainer subscription ${sub.id} is now "${sub.status}". A charge may have failed or the client cancelled the mandate – follow up.`);
        break;
      }
    }
  } catch (e) {
    // Remove the dedupe row so Razorpay's retry can try again.
    await db().from("webhook_events").delete().eq("id", eventId);
    console.error("webhook failed", e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}

async function setSubStatus(rzpId: string, status: string) {
  await db().from("subscriptions").update({ status }).eq("razorpay_subscription_id", rzpId);
}
