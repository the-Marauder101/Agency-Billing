import "server-only";
import crypto from "node:crypto";

/** Minimal Razorpay REST client (no SDK needed). Amounts are in paise. */
async function rzp<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const id = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!id || !secret) throw new Error("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET not set");
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: {
      Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.description ?? res.statusText;
    throw new Error(`Razorpay ${method} ${path} failed: ${msg}`);
  }
  return json as T;
}

type Customer = { name: string; email: string; contact?: string | null };

/** One-off payment link (UPI, cards, netbanking, wallets). Used for milestone invoices. */
export function createPaymentLink(opts: {
  amountPaise: number; referenceId: string; description: string; customer: Customer;
  callbackUrl: string; expireBy?: number; notes?: Record<string, string>;
}) {
  return rzp<{ id: string; short_url: string; status: string }>("POST", "/payment_links", {
    amount: opts.amountPaise,
    currency: "INR",
    accept_partial: false,
    reference_id: opts.referenceId.slice(0, 40),
    description: opts.description.slice(0, 2048),
    customer: { name: opts.customer.name, email: opts.customer.email, ...(opts.customer.contact ? { contact: opts.customer.contact } : {}) },
    notify: { sms: !!opts.customer.contact, email: true },
    reminder_enable: false, // our cron sends reminders
    callback_url: opts.callbackUrl,
    callback_method: "get",
    ...(opts.expireBy ? { expire_by: opts.expireBy } : {}),
    notes: opts.notes ?? {},
  });
}

/** Monthly plan. amountPaise should already include GST. */
export function createPlan(opts: { name: string; amountPaise: number; description?: string; notes?: Record<string, string> }) {
  return rzp<{ id: string }>("POST", "/plans", {
    period: "monthly",
    interval: 1,
    item: { name: opts.name.slice(0, 100), amount: opts.amountPaise, currency: "INR", description: opts.description ?? "" },
    notes: opts.notes ?? {},
  });
}

/**
 * Recurring subscription. The client opens short_url once to approve
 * UPI Autopay / card / e-mandate; Razorpay then charges every month.
 */
export function createSubscription(opts: {
  planId: string; totalCount: number; customer: Customer; startAt?: number; notes?: Record<string, string>;
}) {
  return rzp<{ id: string; short_url: string; status: string }>("POST", "/subscriptions", {
    plan_id: opts.planId,
    total_count: opts.totalCount,
    quantity: 1,
    customer_notify: 1,
    ...(opts.startAt ? { start_at: opts.startAt } : {}),
    notify_info: {
      notify_email: opts.customer.email,
      ...(opts.customer.contact ? { notify_phone: opts.customer.contact } : {}),
    },
    notes: opts.notes ?? {},
  });
}

export function cancelPaymentLink(id: string) {
  return rzp("POST", `/payment_links/${id}/cancel`);
}

/** Verify X-Razorpay-Signature against the raw request body. */
export function verifyWebhookSignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Smart Collect (bank transfer / UPI to a per-client account) ----------

/** True once Razorpay has enabled Smart Collect on the account and you've set the env flag. */
export const smartCollectEnabled = () => process.env.RAZORPAY_SMART_COLLECT === "on";

/** Creates (or returns the existing) Razorpay customer for this email/contact. */
export function createCustomer(c: Customer) {
  return rzp<{ id: string }>("POST", "/customers", {
    name: c.name.slice(0, 50), email: c.email, ...(c.contact ? { contact: c.contact } : {}), fail_existing: "0",
  });
}

export type VirtualAccount = {
  id: string; status: string;
  receivers: Array<
    | { entity: "bank_account"; account_number: string; ifsc: string; bank_name: string | null; name: string }
    | { entity: "vpa"; address: string }
  >;
};

/**
 * A permanent "customer identifier": a bank account number + UPI ID that belong to one client.
 * Anything paid into it lands in your Razorpay balance and fires virtual_account.credited.
 */
export function createVirtualAccount(opts: { customerId: string; description: string; notes?: Record<string, string> }) {
  return rzp<VirtualAccount>("POST", "/virtual_accounts", {
    receivers: { types: ["bank_account", "vpa"] },
    description: opts.description.slice(0, 2048),
    customer_id: opts.customerId,
    notes: opts.notes ?? {},
  });
}
