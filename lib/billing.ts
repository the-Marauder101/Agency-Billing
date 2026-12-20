import "server-only";
import { db, must, getAgency, type Client, type ProposalItem, type Invoice, type Agency } from "./db";
import { computeGst } from "./gst";
import {
  createPaymentLink, createPlan, createSubscription, cancelPaymentLink,
  createCustomer, createVirtualAccount, smartCollectEnabled, type VirtualAccount,
} from "./razorpay";
import { sendEmail, templates } from "./email";
import { todayIST, addDays, daysBetween } from "./money";

const APP_URL = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const invoiceUrl = (token: string) => `${APP_URL()}/i/${token}`;
export const proposalUrl = (token: string) => `${APP_URL()}/p/${token}`;

const displayName = (c: Client) => c.company || c.name;

async function getClient(id: string): Promise<Client> {
  return must(await db().from("clients").select("*").eq("id", id).single(), "client");
}

/** Tell the agency when something needs a human. Never throws. */
export async function alertAgency(text: string) {
  try {
    const agency = await getAgency();
    if (agency.email) {
      const t = templates.internalAlert(agency.legal_name, text);
      await sendEmail(agency.email, t.subject, t.html);
    }
  } catch (e) {
    console.error("alertAgency failed", e);
  }
  console.warn("[billing alert]", text);
}

type Line = { description: string; sac_code: string | null; amount_paise: number };

/** Creates a numbered GST invoice. Optionally marks it paid (subscription charges). */
async function createInvoice(opts: {
  agency: Agency; client: Client; lines: Line[];
  proposalItemId?: string; subscriptionId?: string; periodLabel?: string;
  paid?: { paymentId: string; paidAt: string };
}): Promise<Invoice> {
  const { agency, client, lines } = opts;
  const subtotal = lines.reduce((s, l) => s + l.amount_paise, 0);
  const tax = computeGst({
    subtotalPaise: subtotal, agencyGstin: agency.gstin, agencyState: agency.state_code,
    clientState: client.state_code, ratePct: Number(agency.gst_rate),
  });
  const today = todayIST();
  const number = must(await db().rpc("next_invoice_number", { p_date: today }), "invoice number") as unknown as string;

  const invoice = must(
    await db().from("invoices").insert({
      number,
      client_id: client.id,
      proposal_item_id: opts.proposalItemId ?? null,
      subscription_id: opts.subscriptionId ?? null,
      period_label: opts.periodLabel ?? null,
      issue_date: today,
      due_date: opts.paid ? today : addDays(today, agency.payment_terms_days),
      place_of_supply: client.state_code,
      subtotal_paise: subtotal,
      cgst_paise: tax.cgst, sgst_paise: tax.sgst, igst_paise: tax.igst,
      total_paise: tax.total,
      status: opts.paid ? "paid" : "issued",
      razorpay_payment_id: opts.paid?.paymentId ?? null,
      payment_method: opts.paid ? "razorpay" : null,
      paid_at: opts.paid?.paidAt ?? null,
    }).select("*").single(),
    "insert invoice",
  ) as Invoice;

  must(await db().from("invoice_lines").insert(lines.map((l) => ({ ...l, invoice_id: invoice.id }))).select("id"), "insert lines");
  return invoice;
}

/** Adds a Razorpay payment link to an unpaid invoice. Safe to retry. */
export async function attachPaymentLink(invoice: Invoice, client: Client): Promise<Invoice> {
  if (invoice.payment_link_url || invoice.status === "paid") return invoice;
  const link = await createPaymentLink({
    amountPaise: invoice.total_paise,
    referenceId: invoice.number,
    description: `Invoice ${invoice.number}`,
    customer: { name: displayName(client), email: client.email, contact: client.phone },
    callbackUrl: invoiceUrl(invoice.token),
    notes: { invoice_id: invoice.id },
  });
  return must(
    await db().from("invoices").update({ razorpay_payment_link_id: link.id, payment_link_url: link.short_url })
      .eq("id", invoice.id).select("*").single(),
    "save payment link",
  ) as Invoice;
}

async function emailInvoice(agency: Agency, client: Client, inv: Invoice) {
  const t = templates.invoice(agency.legal_name, client.name, inv.number, inv.total_paise, inv.due_date, invoiceUrl(inv.token), inv.payment_link_url);
  await sendEmail(client.email, t.subject, t.html);
}

/** Bill a milestone exactly once: invoice + payment link + email. */
export async function issueMilestone(item: ProposalItem, client: Client): Promise<Invoice | null> {
  // Claim the item atomically so two runs can't double-bill.
  const claimed = await db().from("proposal_items").update({ billed: true })
    .eq("id", item.id).eq("billed", false).select("id");
  if (claimed.error) throw new Error(claimed.error.message);
  if (!claimed.data?.length) return null;

  const agency = await getAgency();
  let inv = await createInvoice({
    agency, client, proposalItemId: item.id,
    lines: [{ description: item.description, sac_code: item.sac_code ?? agency.default_sac, amount_paise: item.amount_paise }],
  });
  try {
    inv = await attachPaymentLink(inv, client);
  } catch (e) {
    await alertAgency(`Invoice ${inv.number} created but payment link failed (will retry daily): ${(e as Error).message}`);
  }
  await emailInvoice(agency, client, inv);
  return inv;
}

/** Start a monthly retainer: Razorpay plan + subscription, email the autopay link. */
export async function startRetainer(item: ProposalItem, client: Client) {
  const existing = await db().from("subscriptions").select("id").eq("proposal_item_id", item.id).maybeSingle();
  if (existing.data) return;

  const agency = await getAgency();
  const monthly = computeGst({
    subtotalPaise: item.amount_paise, agencyGstin: agency.gstin, agencyState: agency.state_code,
    clientState: client.state_code, ratePct: Number(agency.gst_rate),
  }).total;
  const months = item.months && item.months > 0 ? item.months : 12;

  const plan = await createPlan({
    name: `${displayName(client)} – ${item.description}`,
    amountPaise: monthly,
    description: item.description,
    notes: { proposal_item_id: item.id },
  });
  const sub = await createSubscription({
    planId: plan.id, totalCount: months,
    customer: { name: displayName(client), email: client.email, contact: client.phone },
    notes: { proposal_item_id: item.id, client_id: client.id },
  });
  must(await db().from("subscriptions").insert({
    client_id: client.id, proposal_item_id: item.id, razorpay_plan_id: plan.id,
    razorpay_subscription_id: sub.id, short_url: sub.short_url, status: sub.status, base_paise: item.amount_paise,
  }).select("id"), "insert subscription");

  const t = templates.autopay(agency.legal_name, client.name, item.description, monthly, months, sub.short_url);
  await sendEmail(client.email, t.subject, t.html);
}

/** Client clicked "Accept". Locks the proposal, then kicks off billing. */
export async function acceptProposal(token: string, signer: { name: string; ip: string; ua: string }) {
  const upd = await db().from("proposals")
    .update({ status: "accepted", accepted_at: new Date().toISOString(), accepted_name: signer.name, accepted_ip: signer.ip, accepted_user_agent: signer.ua })
    .eq("token", token).in("status", ["draft", "sent"])
    .select("*, proposal_items(*)").maybeSingle();
  if (upd.error) throw new Error(upd.error.message);
  if (!upd.data) return { ok: false as const, reason: "This proposal was already accepted or is no longer available." };

  const proposal = upd.data as { id: string; title: string; client_id: string; proposal_items: ProposalItem[] };
  let client = await getClient(proposal.client_id);
  const problems: string[] = [];
  try {
    client = await ensureVirtualAccount(client);
  } catch (e) {
    problems.push(`bank transfer account: ${(e as Error).message}`);
  }

  for (const item of proposal.proposal_items.sort((a, b) => a.position - b.position)) {
    try {
      if (item.kind === "retainer") await startRetainer(item, client);
      else if (item.due_on_accept) await issueMilestone(item, client);
      // dated milestones are billed by the daily cron
    } catch (e) {
      problems.push(`${item.description}: ${(e as Error).message}`);
    }
  }
  await alertAgency(
    `${displayName(client)} accepted "${proposal.title}" (signed by ${signer.name}).` +
      (problems.length ? ` Needs attention: ${problems.join(" | ")}` : ""),
  );
  return { ok: true as const };
}

/** Webhook: a payment link was paid. */
export async function markPaymentLinkPaid(linkId: string, paymentId: string, paidAtUnix: number) {
  const upd = await db().from("invoices")
    .update({ status: "paid", payment_method: "razorpay", razorpay_payment_id: paymentId, paid_at: new Date(paidAtUnix * 1000).toISOString() })
    .eq("razorpay_payment_link_id", linkId).neq("status", "paid")
    .select("*").maybeSingle();
  if (upd.error) throw new Error(upd.error.message);
  if (!upd.data) return; // unknown link or already paid
  const inv = upd.data as Invoice;
  const [agency, client] = await Promise.all([getAgency(), getClient(inv.client_id)]);
  const t = templates.receipt(agency.legal_name, client.name, inv.number, inv.total_paise, invoiceUrl(inv.token));
  await sendEmail(client.email, t.subject, t.html);
}

/** Webhook: a retainer was charged. Creates the paid GST invoice for that month. */
export async function recordSubscriptionCharge(rzpSubId: string, paymentId: string, amountPaise: number, paidAtUnix: number) {
  const dup = await db().from("invoices").select("id").eq("razorpay_payment_id", paymentId).maybeSingle();
  if (dup.data) return;

  const sub = await db().from("subscriptions").select("*, proposal_items(*)").eq("razorpay_subscription_id", rzpSubId).maybeSingle();
  if (sub.error) throw new Error(sub.error.message);
  if (!sub.data) {
    await alertAgency(`Charge ${paymentId} for unknown subscription ${rzpSubId}. Check Razorpay.`);
    return;
  }
  const s = sub.data as { id: string; client_id: string; base_paise: number; proposal_items: ProposalItem | null };
  const [agency, client] = await Promise.all([getAgency(), getClient(s.client_id)]);
  const paidAt = new Date(paidAtUnix * 1000);
  const period = paidAt.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  const desc = s.proposal_items?.description ?? "Monthly retainer";

  const inv = await createInvoice({
    agency, client, subscriptionId: s.id, proposalItemId: s.proposal_items?.id, periodLabel: period,
    lines: [{ description: `${desc} – ${period}`, sac_code: s.proposal_items?.sac_code ?? agency.default_sac, amount_paise: s.base_paise }],
    paid: { paymentId, paidAt: paidAt.toISOString() },
  });
  if (inv.total_paise !== amountPaise) {
    await alertAgency(`Invoice ${inv.number}: charged ${amountPaise / 100} but invoice total is ${inv.total_paise / 100}. GST settings may have changed – review.`);
  }
  const t = templates.receipt(agency.legal_name, client.name, inv.number, inv.total_paise, invoiceUrl(inv.token));
  await sendEmail(client.email, t.subject, t.html);
}

/** Reminder schedule in days relative to due date: 2 days before, then 1, 7, 14 days late. */
const REMINDER_OFFSETS = [-2, 1, 7, 14];

/** Daily job: bill dated milestones, retry failed links, chase unpaid invoices. */
export async function runDailyBilling() {
  const today = todayIST();
  const log: string[] = [];
  const agency = await getAgency();

  // 1. Dated milestones that are due, on accepted proposals.
  const due = await db().from("proposal_items")
    .select("*, proposals!inner(status, client_id)")
    .eq("kind", "milestone").eq("billed", false).lte("due_date", today)
    .eq("proposals.status", "accepted");
  if (due.error) throw new Error(due.error.message);
  for (const row of due.data ?? []) {
    const item = row as ProposalItem & { proposals: { client_id: string } };
    try {
      const inv = await issueMilestone(item, await getClient(item.proposals.client_id));
      if (inv) log.push(`issued ${inv.number}`);
    } catch (e) {
      await alertAgency(`Milestone "${item.description}" failed to bill: ${(e as Error).message}`);
    }
  }

  // 2. Unpaid invoices: retry missing payment links, mark overdue, send reminders.
  const open = await db().from("invoices").select("*").in("status", ["issued", "overdue"]);
  if (open.error) throw new Error(open.error.message);
  for (let inv of (open.data ?? []) as Invoice[]) {
    try {
      const client = await getClient(inv.client_id);
      if (!inv.payment_link_url) inv = await attachPaymentLink(inv, client);
      if (!inv.due_date) continue;

      const late = daysBetween(inv.due_date, today);
      if (late > 0 && inv.status === "issued") {
        await db().from("invoices").update({ status: "overdue" }).eq("id", inv.id);
      }
      const nextOffset = REMINDER_OFFSETS[inv.reminders_sent];
      const sentToday = inv.last_reminder_at && inv.last_reminder_at.slice(0, 10) === today;
      if (nextOffset !== undefined && late >= nextOffset && !sentToday) {
        const t = templates.reminder(agency.legal_name, client.name, inv.number, inv.total_paise, inv.due_date, late, inv.payment_link_url, invoiceUrl(inv.token));
        await sendEmail(client.email, t.subject, t.html);
        await db().from("invoices").update({ reminders_sent: inv.reminders_sent + 1, last_reminder_at: new Date().toISOString() }).eq("id", inv.id);
        log.push(`reminded ${inv.number} (${late}d)`);
        if (inv.reminders_sent + 1 === REMINDER_OFFSETS.length) {
          await alertAgency(`${inv.number} (${displayName(client)}) is ${late} days overdue after all automatic reminders. Time for a call.`);
        }
      }
    } catch (e) {
      await alertAgency(`Daily billing failed for ${inv.number}: ${(e as Error).message}`);
    }
  }
  return log;
}

// ---------- Payments outside payment links: bank transfer, UPI, Smart Collect ----------

export type OfflinePayment = {
  method: string;          // upi | neft | imps | rtgs | cheque | cash | other | razorpay
  reference: string;       // UTR / RRN / cheque no.
  paidAt: string;          // ISO
  razorpayPaymentId?: string;
};

/**
 * Marks an unpaid invoice paid from a payment we saw outside its payment link.
 * Cancels the now-unneeded payment link and emails a receipt. Returns false if the
 * invoice was already paid or the reference was already used on another invoice.
 */
export async function recordOfflinePayment(invoiceId: string, p: OfflinePayment, opts: { emailReceipt?: boolean } = {}): Promise<boolean> {
  const reference = p.reference.trim() || null;
  if (reference) {
    const used = await db().from("invoices").select("number").eq("payment_reference", reference).maybeSingle();
    if (used.data) return false;
  }
  const upd = await db().from("invoices")
    .update({
      status: "paid", paid_at: p.paidAt, payment_method: p.method, payment_reference: reference,
      razorpay_payment_id: p.razorpayPaymentId ?? `manual:${invoiceId}`,
    })
    .eq("id", invoiceId).in("status", ["issued", "overdue"])
    .select("*").maybeSingle();
  if (upd.error) throw new Error(upd.error.message);
  if (!upd.data) return false;
  const inv = upd.data as Invoice;

  if (inv.razorpay_payment_link_id) {
    await cancelPaymentLink(inv.razorpay_payment_link_id).catch((e) =>
      console.warn(`could not cancel payment link for ${inv.number}`, e));
  }
  if (opts.emailReceipt !== false) {
    const [agency, client] = await Promise.all([getAgency(), getClient(inv.client_id)]);
    const t = templates.receipt(agency.legal_name, client.name, inv.number, inv.total_paise, invoiceUrl(inv.token));
    await sendEmail(client.email, t.subject, t.html);
  }
  return true;
}

/** Gives a client their own Smart Collect bank account + UPI ID. Safe to call repeatedly. */
export async function ensureVirtualAccount(client: Client): Promise<Client> {
  if (client.va_id || !smartCollectEnabled()) return client;
  const customerId = client.razorpay_customer_id ??
    (await createCustomer({ name: displayName(client), email: client.email, contact: client.phone })).id;
  const va = await createVirtualAccount({
    customerId, description: `Payments from ${displayName(client)}`, notes: { client_id: client.id },
  });
  const bank = va.receivers.find((r) => r.entity === "bank_account") as Extract<VirtualAccount["receivers"][number], { entity: "bank_account" }> | undefined;
  const vpa = va.receivers.find((r) => r.entity === "vpa") as Extract<VirtualAccount["receivers"][number], { entity: "vpa" }> | undefined;
  return must(await db().from("clients").update({
    razorpay_customer_id: customerId, va_id: va.id,
    va_account_number: bank?.account_number ?? null, va_ifsc: bank?.ifsc ?? null,
    va_bank_name: bank?.bank_name ?? null, va_vpa: vpa?.address ?? null,
  }).eq("id", client.id).select("*").single(), "save virtual account") as Client;
}

/**
 * Webhook: money arrived in a client's Smart Collect account.
 * Pays the oldest open invoice of exactly that amount; otherwise parks it for /reconcile.
 */
export async function recordVirtualAccountCredit(e: {
  vaId: string; paymentId: string; amountPaise: number; paidAtUnix: number;
  method: string; reference: string; payer: string;
}) {
  const done = await db().from("invoices").select("id").eq("razorpay_payment_id", e.paymentId).maybeSingle();
  if (done.data) return;
  const paidAt = new Date(e.paidAtUnix * 1000).toISOString();
  const client = (await db().from("clients").select("*").eq("va_id", e.vaId).maybeSingle()).data as Client | null;

  if (client) {
    const open = await db().from("invoices").select("id, number")
      .eq("client_id", client.id).in("status", ["issued", "overdue"]).eq("total_paise", e.amountPaise)
      .order("due_date", { ascending: true }).limit(1);
    if (open.error) throw new Error(open.error.message);
    const inv = open.data?.[0];
    if (inv && await recordOfflinePayment(inv.id, {
      method: e.method, reference: e.reference, paidAt, razorpayPaymentId: e.paymentId,
    })) return;
  }

  const ins = await db().from("unmatched_credits").insert({
    client_id: client?.id ?? null, razorpay_payment_id: e.paymentId, amount_paise: e.amountPaise,
    method: e.method, reference: e.reference, payer: e.payer, received_at: paidAt,
  });
  if (ins.error && ins.error.code !== "23505") throw new Error(ins.error.message);
  await alertAgency(
    `Received ${e.amountPaise / 100} by ${e.method.toUpperCase()} (ref ${e.reference || "n/a"}) from ` +
    `${client ? displayName(client) : e.payer || "an unknown payer"}, but no open invoice has exactly that amount. ` +
    `Apply it on the Reconcile page.`,
  );
}
