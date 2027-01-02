import "server-only";
import { db, must, getAgency, type Client, type ClientService, type ProposalItem, type Invoice, type Agency, type Mandate } from "./db";
import { computeGst, EXPORT_STATE } from "./gst";
import {
  createPaymentLink, createPlan, createSubscription, cancelPaymentLink,
  createCustomer, createVirtualAccount, smartCollectEnabled, type VirtualAccount,
  createRegistrationLink, createOrder, createRecurringPayment, razorpayOn,
} from "./razorpay";
import { sendEmail, emailConfigured, templates, type HowToPay } from "./email";
import { payTo } from "./upi";
import { todayIST, addDays, daysBetween, balanceOf, plural } from "./money";

const APP_URL = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const invoiceUrl = (token: string) => `${APP_URL()}/i/${token}`;
export const proposalUrl = (token: string) => `${APP_URL()}/p/${token}`;
export const mandateUrl = (token: string) => `${APP_URL()}/pm/${token}`;

const displayName = (c: Client) => c.company || c.name;
/** What a recurring line is called: its own text, or the catalogue service's name. */
export const serviceName = (cs: { description: string | null; services: { name: string } | null }) => cs.description || cs.services?.name || "Service";

export async function getClient(id: string): Promise<Client> {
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

type Line = { description: string; sac_code: string | null; amount_paise: number; quantity?: number; service_id?: string | null };

/**
 * Creates a numbered GST invoice, or a draft (no number, editable, never emailed).
 * Optionally marks it paid (subscription charges).
 */
export async function createInvoice(opts: {
  agency: Agency; client: Client; lines: Line[];
  proposalItemId?: string; subscriptionId?: string; periodLabel?: string;
  paid?: { paymentId: string; paidAt: string };
  dueDays?: number; notes?: string | null; draft?: boolean; clientServiceId?: string;
}): Promise<Invoice> {
  const { agency, client, lines } = opts;
  const subtotal = lines.reduce((s, l) => s + l.amount_paise, 0);
  const tax = computeGst({
    subtotalPaise: subtotal, agencyGstin: agency.gstin, agencyState: agency.state_code,
    clientState: client.state_code, ratePct: Number(agency.gst_rate),
  });
  const today = todayIST();
  const number = opts.draft ? null
    : must(await db().rpc("next_invoice_number", { p_date: today }), "invoice number") as unknown as string;

  const invoice = must(
    await db().from("invoices").insert({
      number,
      client_id: client.id,
      proposal_item_id: opts.proposalItemId ?? null,
      subscription_id: opts.subscriptionId ?? null,
      period_label: opts.periodLabel ?? null,
      issue_date: today,
      due_date: opts.paid ? today : addDays(today, opts.dueDays ?? agency.payment_terms_days),
      notes: opts.notes ?? null,
      place_of_supply: client.state_code,
      subtotal_paise: subtotal,
      cgst_paise: tax.cgst, sgst_paise: tax.sgst, igst_paise: tax.igst,
      total_paise: tax.total,
      amount_paid_paise: opts.paid ? tax.total : 0,
      status: opts.draft ? "draft" : opts.paid ? "paid" : "issued",
      client_service_id: opts.clientServiceId ?? null,
      razorpay_payment_id: opts.paid?.paymentId ?? null,
      payment_method: opts.paid ? "razorpay" : null,
      paid_at: opts.paid?.paidAt ?? null,
    }).select("*").single(),
    "insert invoice",
  ) as Invoice;

  must(await db().from("invoice_lines").insert(lines.map((l, i) => ({ ...l, position: i, invoice_id: invoice.id }))).select("id"), "insert lines");
  if (opts.paid) {
    must(await db().from("invoice_payments").insert({
      invoice_id: invoice.id, amount_paise: tax.total, method: "razorpay", razorpay_payment_id: opts.paid.paymentId, paid_at: opts.paid.paidAt,
    }).select("id"), "record payment");
  }
  return invoice;
}

// ---------- Draft invoices ----------

/** Replace a draft's client, lines, due date and note, and recompute GST. */
export async function saveDraftInvoice(id: string, d: { clientId: string; lines: Line[]; dueDate: string | null; notes: string | null }): Promise<Invoice> {
  const inv = must(await db().from("invoices").select("*").eq("id", id).single(), "invoice") as Invoice;
  if (inv.status !== "draft") throw new Error("Only drafts can be edited. Issued invoices need a credit note under GST.");
  if (!d.lines.length) throw new Error("Add at least one line");
  const [agency, client] = await Promise.all([getAgency(), getClient(d.clientId)]);
  const subtotal = d.lines.reduce((s, l) => s + l.amount_paise, 0);
  const tax = computeGst({ subtotalPaise: subtotal, agencyGstin: agency.gstin, agencyState: agency.state_code, clientState: client.state_code, ratePct: Number(agency.gst_rate) });
  must(await db().from("invoice_lines").delete().eq("invoice_id", id).select("id"), "clear lines");
  must(await db().from("invoice_lines").insert(d.lines.map((l, i) => ({ ...l, position: i, invoice_id: id }))).select("id"), "save lines");
  return must(await db().from("invoices").update({
    client_id: client.id, due_date: d.dueDate, notes: d.notes, place_of_supply: client.state_code,
    subtotal_paise: subtotal, cgst_paise: tax.cgst, sgst_paise: tax.sgst, igst_paise: tax.igst, total_paise: tax.total,
  }).eq("id", id).eq("status", "draft").select("*").single(), "save draft") as Invoice;
}

/**
 * Turns a draft into a real GST invoice: recomputes tax with today's settings, assigns the
 * next number, dates it today, then (optionally) adds a pay link and emails it.
 */
export async function issueDraftInvoice(id: string, collect: "request" | "autocharge" | "none"): Promise<{ invoice: Invoice; warning?: string }> {
  const draft = must(await db().from("invoices").select("*, invoice_lines(*)").eq("id", id).single(), "invoice") as Invoice & { invoice_lines: Line[] };
  if (draft.status !== "draft") throw new Error("This invoice is already issued.");
  const [agency, client] = await Promise.all([getAgency(), getClient(draft.client_id)]);
  const tax = computeGst({ subtotalPaise: draft.subtotal_paise, agencyGstin: agency.gstin, agencyState: agency.state_code, clientState: client.state_code, ratePct: Number(agency.gst_rate) });
  const today = todayIST();
  const due = draft.due_date && draft.due_date >= today ? draft.due_date : addDays(today, agency.payment_terms_days);
  // Claim the draft first so a double click can't burn two numbers.
  const claim = await db().from("invoices").update({ status: "issued", issue_date: today, due_date: due }).eq("id", id).eq("status", "draft").select("id");
  if (!claim.data?.length) throw new Error("This invoice is already issued.");
  const num = await db().rpc("next_invoice_number", { p_date: today });
  if (num.error) {
    await db().from("invoices").update({ status: "draft" }).eq("id", id); // never leave an issued invoice without a number
    throw new Error(`invoice number: ${num.error.message}`);
  }
  const number = num.data as string;
  let inv = must(await db().from("invoices").update({
    number, place_of_supply: client.state_code, cgst_paise: tax.cgst, sgst_paise: tax.sgst, igst_paise: tax.igst, total_paise: tax.total,
  }).eq("id", id).select("*").single(), "issue invoice") as Invoice;

  let warning: string | undefined;
  if (collect !== "none") {
    try { inv = await attachPaymentLink(inv, client); }
    catch (e) { warning = `Payment link failed (the daily job will retry): ${(e as Error).message}`; }
  }
  // The invoice is already issued, so a failed email is a warning and can be sent again from its page.
  const problem = await emailInvoice(agency, client, inv).catch((e) => (e as Error).message);
  if (problem) warning = (warning ? warning + " " : "") + `${inv.number} is issued but was not emailed: ${problem}`;
  if (collect === "autocharge") {
    const err = await scheduleAutocharge(inv.id);
    if (err) warning = (warning ? warning + " " : "") + `Not scheduled for automatic charge: ${err}`;
  }
  return { invoice: inv, warning };
}

/** Drafts have no number, so deleting one leaves no gap. Issued invoices are never deleted. */
export async function deleteDraftInvoice(id: string) {
  const r = await db().from("invoices").delete().eq("id", id).eq("status", "draft").select("id");
  if (r.error) throw new Error(r.error.message);
}

// ---------- Recurring services ----------

const monthKey = (iso: string) => iso.slice(0, 7);
const monthsBetween = (a: string, b: string) =>
  (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * Creates one draft invoice per active client service due this month (monthly, or every
 * 3rd month from its start for quarterly). Nothing is numbered or emailed; review the
 * drafts and issue them. Running it twice in a month does nothing the second time.
 * `onSchedule` (the daily job) also waits for a service's exact start date.
 */
export async function draftThisMonth(onSchedule = false): Promise<{ created: Invoice[]; skipped: string[] }> {
  const today = todayIST();
  const period = monthKey(today);
  const label = new Date(today + "T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  const res = await db().from("client_services").select("*, services(name, sac_code), clients!inner(*)")
    .eq("status", "active").eq("clients.status", "active").in("billing_cycle", ["monthly", "quarterly"]);
  if (res.error) throw new Error(res.error.message);
  const agency = await getAgency();
  const created: Invoice[] = [];
  const skipped: string[] = [];
  for (const row of res.data ?? []) {
    const cs = row as unknown as ClientService & { services: { name: string; sac_code: string | null } | null; clients: Client };
    if (cs.last_billed_period === period || cs.price_paise <= 0) continue;
    if (cs.start_date && (onSchedule ? cs.start_date > today : monthKey(cs.start_date) > period)) continue;
    if (cs.end_date && monthKey(cs.end_date) < period) continue;
    if (cs.billing_cycle === "quarterly" && cs.start_date && monthsBetween(cs.start_date, today) % 3 !== 0) continue;
    // Claim the period first so two clicks can't create two drafts: only the run that still sees the old value wins.
    // (Not an .or() filter: PostgREST rejects that on an update that returns only other columns.)
    const mine = db().from("client_services").update({ last_billed_period: period }).eq("id", cs.id);
    const claim = await (cs.last_billed_period === null ? mine.is("last_billed_period", null) : mine.eq("last_billed_period", cs.last_billed_period)).select("id");
    if (claim.error) { skipped.push(`${displayName(cs.clients)}: ${claim.error.message}`); continue; }
    if (!claim.data.length) continue;
    try {
      const cycleLabel = cs.billing_cycle === "quarterly" ? `${label} – quarter` : label;
      created.push(await createInvoice({
        agency, client: cs.clients, draft: true, clientServiceId: cs.id, periodLabel: cycleLabel,
        lines: [{ description: `${serviceName(cs)} – ${cycleLabel}`, sac_code: cs.sac_code ?? cs.services?.sac_code ?? agency.default_sac, amount_paise: cs.price_paise, service_id: cs.service_id }],
      }));
    } catch (e) {
      await db().from("client_services").update({ last_billed_period: cs.last_billed_period }).eq("id", cs.id);
      skipped.push(`${displayName(cs.clients)}: ${(e as Error).message}`);
    }
  }
  return { created, skipped };
}

/**
 * Daily job: from the billing day on, turn this month's recurring services into drafts, or issue
 * and email them, as chosen in Settings. Anything that can't be emailed stays a draft.
 */
async function runRecurring(agency: Agency, today: string): Promise<string[]> {
  const ended = await db().from("client_services").update({ status: "ended" }).eq("status", "active").lt("end_date", today.slice(0, 8) + "01").select("id");
  if (ended.error) throw new Error(ended.error.message);
  if (agency.recurring_mode === "manual" || Number(today.slice(8)) < agency.billing_day) return [];

  const { created, skipped } = await draftThisMonth(true);
  const problems = [...skipped];
  let sent = 0, kept = 0;
  for (const draft of created) {
    if (agency.recurring_mode === "draft") { kept++; continue; }
    try {
      const client = await getClient(draft.client_id);
      const to = payTo(agency, client, client.state_code);
      const blocker = !client.email ? "no email address"
        : !emailConfigured() ? "email sending isn't set up"
        : !to.vpa && !to.bank && !razorpayOn(agency) ? "no UPI ID or bank details in Settings" : null;
      if (blocker) { kept++; problems.push(`${displayName(client)}: ${blocker}, kept as a draft`); continue; }
      const { warning } = await issueDraftInvoice(draft.id, razorpayOn(agency) && await activeMandate(client.id) ? "autocharge" : "request");
      sent++;
      if (warning) problems.push(`${displayName(client)}: ${warning}`);
    } catch (e) {
      kept++;
      problems.push(`draft ${draft.id}: ${(e as Error).message}`);
    }
  }
  if (!sent && !kept && !problems.length) return [];
  const summary = [sent && `${plural(sent, "recurring invoice")} sent`, kept && `${plural(kept, "draft")} waiting for you to review and issue`].filter(Boolean).join(", ") || "Recurring billing needs attention";
  await alertAgency(`${summary}.${problems.length ? ` Check: ${problems.join(" | ")}` : ""}`);
  return [summary];
}

/** Adds a Razorpay payment link for the balance of an unpaid invoice. Safe to retry. Clients abroad pay by transfer. */
export async function attachPaymentLink(invoice: Invoice, client: Client): Promise<Invoice> {
  if (invoice.payment_link_url || invoice.status === "paid" || invoice.place_of_supply === EXPORT_STATE || !razorpayOn(await getAgency())) return invoice;
  const link = await createPaymentLink({
    amountPaise: balanceOf(invoice),
    // Razorpay wants a unique reference per link; a part payment replaces the link.
    referenceId: invoice.amount_paid_paise ? `${invoice.number}-${invoice.amount_paid_paise}` : invoice.number!,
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

function howToPay(agency: Agency, client: Client, inv: Invoice): HowToPay {
  const { vpa, bank } = payTo(agency, client, inv.place_of_supply);
  return {
    number: inv.number!, balancePaise: balanceOf(inv), viewUrl: invoiceUrl(inv.token),
    payUrl: razorpayOn(agency) ? inv.payment_link_url : null, vpa, payee: agency.upi_payee_name || agency.legal_name, bank,
  };
}

/** Emails the invoice, or a reminder once it has gone out before. Returns why nothing was sent, or null. */
export async function emailInvoice(agency: Agency, client: Client, inv: Invoice, remind = false): Promise<string | null> {
  const pay = howToPay(agency, client, inv);
  const t = remind
    ? templates.reminder(agency.legal_name, client.name, inv.due_date, inv.due_date ? daysBetween(inv.due_date, todayIST()) : 0, pay)
    : templates.invoice(agency.legal_name, client.name, inv.due_date, pay);
  if (!await sendEmail(client.email, t.subject, t.html, agency.email)) {
    return client.email ? "email sending isn't set up yet." : `${displayName(client)} has no email address yet.`;
  }
  await db().from("invoices").update({ emailed_at: new Date().toISOString() }).eq("id", inv.id);
  return null;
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

/**
 * Start a monthly retainer. With Razorpay on: plan + subscription, and email the autopay link.
 * Otherwise it becomes a recurring service, invoiced each month for the agreed number of months.
 */
export async function startRetainer(item: ProposalItem, client: Client) {
  const existing = await db().from("subscriptions").select("id").eq("proposal_item_id", item.id).maybeSingle();
  if (existing.data) return;

  const agency = await getAgency();
  if (!razorpayOn(agency)) {
    const start = todayIST();
    const last = new Date(start.slice(0, 8) + "01T00:00:00Z"); // the 1st, so adding months can't overflow
    last.setUTCMonth(last.getUTCMonth() + Math.max(1, item.months ?? 12) - 1);
    const ins = await db().from("client_services").insert({
      client_id: client.id, proposal_item_id: item.id, description: item.description, sac_code: item.sac_code,
      price_paise: item.amount_paise, billing_cycle: "monthly", start_date: start, end_date: last.toISOString().slice(0, 10),
    });
    if (ins.error && ins.error.code !== "23505") throw new Error(ins.error.message);
    return;
  }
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

  const proposal = upd.data as { id: string; title: string; client_id: string; collect_payment_method: boolean; proposal_items: ProposalItem[] };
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
  if (proposal.collect_payment_method && razorpayOn(await getAgency())) {
    try {
      await requestPaymentMethod(client);
    } catch (e) {
      problems.push(`payment method request: ${(e as Error).message}`);
    }
  }
  await alertAgency(
    `${displayName(client)} accepted "${proposal.title}" (signed by ${signer.name}).` +
      (problems.length ? ` Needs attention: ${problems.join(" | ")}` : ""),
  );
  return { ok: true as const };
}

/** Webhook: a payment link was paid. */
export async function markPaymentLinkPaid(linkId: string, paymentId: string, amountPaise: number, paidAtUnix: number) {
  const found = await db().from("invoices").select("*").eq("razorpay_payment_link_id", linkId).maybeSingle();
  if (found.error) throw new Error(found.error.message);
  const inv = found.data as Invoice | null;
  if (!inv) return; // not one of our links
  const due = balanceOf(inv);
  const ok = await recordOfflinePayment(inv.id, {
    method: "razorpay", reference: "", paidAt: new Date(paidAtUnix * 1000).toISOString(), razorpayPaymentId: paymentId,
    amountPaise: Math.min(amountPaise, due),
  });
  if (ok ? amountPaise > due : inv.razorpay_payment_id !== paymentId) {
    await alertAgency(`${inv.number} received ${amountPaise / 100} by payment link but only ${due / 100} was due. Check for a double payment in Razorpay.`);
  }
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
  const t = templates.receipt(agency.legal_name, client.name, inv.number!, inv.total_paise, invoiceUrl(inv.token));
  await sendEmail(client.email, t.subject, t.html);
}

/** Daily job: bill dated milestones and recurring services, chase unpaid invoices, charge saved methods. */
export async function runDailyBilling() {
  const today = todayIST();
  const log: string[] = [];
  const agency = await getAgency();
  const online = razorpayOn(agency);
  const offsets = [...agency.reminder_days].sort((a, b) => a - b); // days relative to the due date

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

  // 2. Recurring services.
  try { log.push(...await runRecurring(agency, today)); }
  catch (e) { await alertAgency(`Recurring billing failed: ${(e as Error).message}`); }

  // 3. Unpaid invoices: retry missing payment links, mark overdue, send reminders.
  const open = await db().from("invoices").select("*").in("status", ["issued", "overdue"]);
  if (open.error) throw new Error(open.error.message);
  for (let inv of (open.data ?? []) as Invoice[]) {
    try {
      const client = await getClient(inv.client_id);
      if (!inv.payment_link_url && online) {
        // A failed link shouldn't stop reminders; the next run retries it.
        try { inv = await attachPaymentLink(inv, client); } catch (e) { log.push(`pay link failed for ${inv.number}: ${(e as Error).message}`); }
      }
      if (!inv.due_date) continue;
      if (online && (inv.autocharge_status === "scheduled" || inv.autocharge_status === "processing")) continue;

      const late = daysBetween(inv.due_date, today);
      if (late > 0 && inv.status === "issued") {
        await db().from("invoices").update({ status: "overdue" }).eq("id", inv.id);
      }
      // How many reminders should have gone by now. If some were missed (no email address yet), send one, not all of them.
      const dueCount = offsets.filter((o) => late >= o).length;
      const sentToday = inv.last_reminder_at && inv.last_reminder_at.slice(0, 10) === today;
      if (dueCount > inv.reminders_sent && !sentToday) {
        const problem = await emailInvoice(agency, client, inv, true);
        if (problem) { log.push(`no reminder for ${inv.number}: ${problem}`); continue; }
        await db().from("invoices").update({ reminders_sent: dueCount, last_reminder_at: new Date().toISOString() }).eq("id", inv.id);
        log.push(`reminded ${inv.number} (${late}d)`);
        if (dueCount === offsets.length && late > 0) {
          await alertAgency(`${inv.number} (${displayName(client)}) is ${plural(late, "day")} overdue after all automatic reminders. Time for a call.`);
        }
      }
    } catch (e) {
      await alertAgency(`Daily billing failed for ${inv.number}: ${(e as Error).message}`);
    }
  }

  // 4. Charge saved payment methods whose 24-hour notice has passed.
  if (online) log.push(...await runAutocharges(today));

  // 5. Nudge clients who haven't accepted a sent proposal.
  log.push(...await remindProposals(agency));
  return log;
}

/** Days after sending when an unaccepted proposal gets a reminder. */
const PROPOSAL_REMINDER_DAYS = [3, 7, 14];

async function remindProposals(agency: Agency): Promise<string[]> {
  const log: string[] = [];
  const res = await db().from("proposals").select("*, clients(*)").eq("status", "sent").not("sent_at", "is", null);
  if (res.error) throw new Error(res.error.message);
  const today = todayIST();
  for (const p of res.data ?? []) {
    try {
      const next = PROPOSAL_REMINDER_DAYS[p.reminders_sent ?? 0];
      if (next === undefined) continue;
      const sentDay = new Date(p.sent_at).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const age = daysBetween(sentDay, today);
      const sentToday = p.last_reminder_at && String(p.last_reminder_at).slice(0, 10) === today;
      if (age < next || sentToday) continue;
      const c = p.clients as Client;
      const t = templates.proposalReminder(agency.legal_name, c.name, p.title, proposalUrl(p.token), age);
      if (!await sendEmail(c.email, t.subject, t.html)) continue;
      await db().from("proposals").update({ reminders_sent: (p.reminders_sent ?? 0) + 1, last_reminder_at: new Date().toISOString() }).eq("id", p.id);
      log.push(`proposal reminder: ${p.title} (${age}d)`);
      if ((p.reminders_sent ?? 0) + 1 === PROPOSAL_REMINDER_DAYS.length) {
        await alertAgency(`"${p.title}" for ${displayName(c)} is still not accepted after ${age} days and all reminders. Worth a call.`);
      }
    } catch (e) {
      await alertAgency(`Proposal reminder failed for "${p.title}": ${(e as Error).message}`);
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
  amountPaise?: number;    // default: everything still owed
};

/**
 * Records money received (or TDS deducted) against an unpaid invoice, in full or in part.
 * The invoice is marked paid once nothing is owed. The old payment link is cancelled, since
 * its amount is now wrong; after a part payment a new one is made for the balance. Returns
 * false if the invoice isn't open or the reference was already used.
 */
export async function recordOfflinePayment(invoiceId: string, p: OfflinePayment, opts: { emailReceipt?: boolean } = {}): Promise<boolean> {
  const res = await db().rpc("record_invoice_payment", {
    p_invoice: invoiceId, p_amount: p.amountPaise ?? null, p_method: p.method, p_reference: p.reference.trim() || null,
    p_paid_at: p.paidAt, p_razorpay_payment_id: p.razorpayPaymentId ?? null,
  });
  if (res.error) throw new Error(res.error.message);
  let inv = (res.data as Invoice[] | null)?.[0];
  if (!inv) return false;
  const [agency, client] = await Promise.all([getAgency(), getClient(inv.client_id)]);

  // A link that was itself just paid can't be cancelled, and doesn't need to be.
  if (inv.razorpay_payment_link_id && p.method !== "razorpay") {
    try {
      await cancelPaymentLink(inv.razorpay_payment_link_id);
      if (inv.status !== "paid") {
        inv = must(await db().from("invoices").update({ razorpay_payment_link_id: null, payment_link_url: null })
          .eq("id", inv.id).select("*").single(), "clear payment link") as Invoice;
        inv = await attachPaymentLink(inv, client);
      }
    } catch (e) {
      // If it couldn't be cancelled it may have just been paid; keep it so the webhook still finds the invoice.
      console.warn(`could not replace payment link for ${inv.number}`, e);
      if (inv.status !== "paid") await alertAgency(`${inv.number} is part-paid but its payment link could not be replaced. The old link may still show the earlier amount.`);
    }
  }
  if (opts.emailReceipt !== false && p.method !== "tds") {
    const received = p.amountPaise ?? inv.total_paise;
    const t = templates.receipt(agency.legal_name, client.name, inv.number!, received, invoiceUrl(inv.token), balanceOf(inv));
    // The payment is already recorded, so a receipt that fails to send must not undo or hide it.
    await sendEmail(client.email, t.subject, t.html).catch((e) => alertAgency(`${inv.number}: payment recorded but the receipt wasn't emailed: ${(e as Error).message}`));
  }
  return true;
}

/** Gives a client their own Smart Collect bank account + UPI ID. Safe to call repeatedly. */
export async function ensureVirtualAccount(client: Client): Promise<Client> {
  if (client.va_id || !smartCollectEnabled() || !razorpayOn(await getAgency())) return client;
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
 * Pays the oldest open invoice with exactly that much owed; otherwise parks it for /reconcile.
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
    const open = await db().from("invoices").select("id, total_paise, amount_paid_paise")
      .eq("client_id", client.id).in("status", ["issued", "overdue"])
      .order("due_date", { ascending: true });
    if (open.error) throw new Error(open.error.message);
    const inv = open.data?.find((i) => balanceOf(i) === e.amountPaise);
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

// ---------- Payment method on file (bank e-mandate / card) ----------

const DEFAULT_MANDATE_MAX_PAISE = 5_00_000_00; // ₹5,00,000 per debit
const AUTOCHARGE_NOTICE_DAYS = 2;              // RBI needs ≥24h notice; the daily job runs once a day

export async function latestMandate(clientId: string): Promise<Mandate | null> {
  const r = await db().from("payment_mandates").select("*").eq("client_id", clientId)
    .order("created_at", { ascending: false }).limit(1);
  if (r.error) throw new Error(r.error.message);
  return (r.data?.[0] as Mandate) ?? null;
}

export async function activeMandate(clientId: string): Promise<Mandate | null> {
  const r = await db().from("payment_mandates").select("*").eq("client_id", clientId).eq("status", "active")
    .order("activated_at", { ascending: false }).limit(1);
  if (r.error) throw new Error(r.error.message);
  return (r.data?.[0] as Mandate) ?? null;
}

export const mandateLabel = (m: Mandate | null) =>
  !m ? "none"
  : m.method === "card" ? `card${m.card_last4 ? ` ••${m.card_last4}` : ""}`
  : m.method === "emandate" ? `bank mandate${m.bank_name ? ` (${m.bank_name})` : ""}`
  : "not chosen yet";

/**
 * Emails the client a link to save a payment method. Reuses an open request,
 * and does nothing if one is already active or waiting for the bank.
 */
export async function requestPaymentMethod(client: Client, maxAmountPaise = DEFAULT_MANDATE_MAX_PAISE): Promise<Mandate> {
  const last = await latestMandate(client.id);
  if (last && ["active", "pending"].includes(last.status)) return last;
  const m = last && ["requested", "link_sent"].includes(last.status) && last.max_amount_paise === maxAmountPaise
    ? last
    : must(await db().from("payment_mandates").insert({ client_id: client.id, max_amount_paise: maxAmountPaise }).select("*").single(), "create mandate request") as Mandate;
  const agency = await getAgency();
  const t = templates.paymentMethodRequest(agency.legal_name, client.name, mandateUrl(m.token), m.max_amount_paise);
  await sendEmail(client.email, t.subject, t.html);
  return m;
}

/** Client picked a method on /pm/<token>: create (or reuse) the Razorpay registration link. */
export async function startMandateRegistration(token: string, method: "emandate" | "card"): Promise<{ url?: string; error?: string }> {
  const m = (await db().from("payment_mandates").select("*").eq("token", token).maybeSingle()).data as Mandate | null;
  if (!m) return { error: "This link isn't valid any more." };
  if (m.status === "active" || m.status === "pending") return { error: "Your payment method is already set up. Thank you!" };
  if (m.method === method && m.auth_url && m.status === "link_sent") return { url: m.auth_url };

  const client = await getClient(m.client_id);
  // Card mandates are capped by Razorpay at ₹10,00,000 per debit.
  const max = method === "card" ? Math.min(m.max_amount_paise, 10_00_000_00) : m.max_amount_paise;
  const link = await createRegistrationLink({
    method, maxAmountPaise: max,
    customer: { name: displayName(client), email: client.email, contact: client.phone },
    description: `Automatic payments to ${(await getAgency()).legal_name}`,
    receipt: `mandate-${m.id.slice(0, 8)}-${method}`,
    notes: { mandate_id: m.id, client_id: client.id },
    expireByUnix: Math.floor(Date.now() / 1000) + 14 * 86400,
  });
  must(await db().from("payment_mandates").update({
    method, max_amount_paise: max, razorpay_auth_link_id: link.id, auth_url: link.short_url,
    razorpay_customer_id: link.customer_id, status: "link_sent",
  }).eq("id", m.id).select("id"), "save registration link");
  return { url: link.short_url };
}

type RzpPayment = {
  id: string; amount: number; status: string; method: string; order_id: string | null; invoice_id: string | null;
  token_id?: string | null; customer_id?: string | null; bank?: string | null; card?: { last4?: string } | null;
  error_description?: string | null; created_at: number;
};

/** Webhook: a payment.authorized / captured / failed event. Routes to mandates or auto-charges. */
export async function handlePaymentEvent(event: string, p: RzpPayment) {
  // 1. The authorisation payment of a registration link.
  if (p.invoice_id) {
    const m = (await db().from("payment_mandates").select("*").eq("razorpay_auth_link_id", p.invoice_id).maybeSingle()).data as Mandate | null;
    if (m) {
      if (event === "payment.failed" || !p.token_id) return;
      if (m.status === "active" || m.razorpay_token_id === p.token_id) return; // already recorded (authorized + captured both fire)
      // Cards are usable right away; bank e-mandates wait for the bank (token.confirmed).
      const status = m.method === "card" ? "active" : "pending";
      await db().from("payment_mandates").update({
        razorpay_token_id: p.token_id, razorpay_customer_id: p.customer_id ?? m.razorpay_customer_id,
        card_last4: p.card?.last4 ?? m.card_last4, bank_name: p.bank ?? m.bank_name, status,
        ...(status === "active" ? { activated_at: new Date().toISOString() } : {}),
      }).eq("id", m.id);
      const client = await getClient(m.client_id);
      await alertAgency(status === "active"
        ? `${displayName(client)} saved a card for automatic payments (up to ${m.max_amount_paise / 100} per charge).`
        : `${displayName(client)} authorised a bank mandate. Waiting for their bank to confirm (usually 1–3 days).`);
      return;
    }
  }
  // 2. A charge we made against a saved method.
  if (!p.order_id) return;
  const inv = (await db().from("invoices").select("*").eq("razorpay_order_id", p.order_id).maybeSingle()).data as Invoice | null;
  if (!inv) return;
  if (event === "payment.captured") {
    const mandate = await activeMandate(inv.client_id);
    await recordOfflinePayment(inv.id, {
      method: mandate?.method === "card" ? "card_on_file" : "emandate",
      reference: "", paidAt: new Date(p.created_at * 1000).toISOString(), razorpayPaymentId: p.id,
    });
    await db().from("invoices").update({ autocharge_status: null }).eq("id", inv.id);
  } else if (event === "payment.failed") {
    await autochargeFailed(inv, p.error_description ?? "payment failed");
  }
}

/** Webhook: token.confirmed / rejected / cancelled / paused. */
export async function handleTokenEvent(event: string, tokenId: string) {
  const status = ({ "token.confirmed": "active", "token.rejected": "rejected", "token.cancelled": "cancelled", "token.paused": "paused" } as const)[event as "token.confirmed"];
  if (!status) return;
  const upd = await db().from("payment_mandates")
    .update({ status, ...(status === "active" ? { activated_at: new Date().toISOString() } : {}) })
    .eq("razorpay_token_id", tokenId).select("*").maybeSingle();
  if (upd.error) throw new Error(upd.error.message);
  const m = upd.data as Mandate | null;
  if (!m) return;
  const client = await getClient(m.client_id);
  await alertAgency(status === "active"
    ? `${displayName(client)}'s bank mandate is now active. You can charge invoices to it.`
    : `${displayName(client)}'s saved payment method is now "${status}". Automatic charges are off for them; request a new one.`);
}

/**
 * Schedules an invoice to be charged to the client's saved method and emails the
 * pre-debit notice. The daily job charges it once the notice period has passed.
 */
export async function scheduleAutocharge(invoiceId: string): Promise<string | null> {
  if (!razorpayOn(await getAgency())) return "Razorpay is switched off in Settings.";
  const inv = must(await db().from("invoices").select("*").eq("id", invoiceId).single(), "invoice") as Invoice;
  if (!["issued", "overdue"].includes(inv.status)) return "This invoice isn't open.";
  if (inv.autocharge_status === "scheduled" || inv.autocharge_status === "processing") return "A charge is already scheduled.";
  const m = await activeMandate(inv.client_id);
  if (!m) return "This client has no active saved payment method.";
  if (balanceOf(inv) > m.max_amount_paise) return `The invoice is above the client's approved limit of ${m.max_amount_paise / 100} per charge.`;

  const chargeOn = addDays(todayIST(), AUTOCHARGE_NOTICE_DAYS);
  await db().from("invoices").update({ autocharge_on: chargeOn, autocharge_status: "scheduled" }).eq("id", inv.id);
  const [agency, client] = await Promise.all([getAgency(), getClient(inv.client_id)]);
  const t = templates.preDebitNotice(agency.legal_name, client.name, inv.number!, balanceOf(inv), chargeOn, mandateLabel(m), invoiceUrl(inv.token), inv.payment_link_url);
  await sendEmail(client.email, t.subject, t.html);
  return null;
}

async function autochargeFailed(inv: Invoice, reason: string) {
  await db().from("invoices").update({ autocharge_status: "failed" }).eq("id", inv.id);
  const [agency, client] = await Promise.all([getAgency(), getClient(inv.client_id)]);
  let withLink = inv;
  try { withLink = await attachPaymentLink(inv, client); } catch { /* the daily job retries */ }
  const t = templates.autochargeFailed(agency.legal_name, client.name, inv.number!, balanceOf(inv), withLink.payment_link_url, invoiceUrl(inv.token));
  await sendEmail(client.email, t.subject, t.html);
  await alertAgency(`Automatic charge for ${inv.number} (${displayName(client)}) failed: ${reason}. The client was emailed a pay link.`);
}

/** Daily job step: charge invoices whose notice period has passed. */
async function runAutocharges(today: string): Promise<string[]> {
  const log: string[] = [];
  const due = await db().from("invoices").select("*").eq("autocharge_status", "scheduled").lte("autocharge_on", today)
    .in("status", ["issued", "overdue"]);
  if (due.error) throw new Error(due.error.message);
  for (const inv of (due.data ?? []) as Invoice[]) {
    // Claim it so two runs can't charge twice.
    const claim = await db().from("invoices").update({ autocharge_status: "processing" })
      .eq("id", inv.id).eq("autocharge_status", "scheduled").select("id");
    if (!claim.data?.length) continue;
    try {
      const m = await activeMandate(inv.client_id);
      if (!m?.razorpay_token_id || !m.razorpay_customer_id) throw new Error("no active saved payment method");
      if (balanceOf(inv) > m.max_amount_paise) throw new Error("amount is above the approved limit");
      const client = await getClient(inv.client_id);
      const order = await createOrder({ amountPaise: balanceOf(inv), receipt: inv.number!, notes: { invoice_id: inv.id } });
      await db().from("invoices").update({ razorpay_order_id: order.id }).eq("id", inv.id);
      await createRecurringPayment({
        orderId: order.id, customerId: m.razorpay_customer_id, tokenId: m.razorpay_token_id,
        amountPaise: balanceOf(inv), email: client.email, contact: client.phone,
        description: `Invoice ${inv.number}`, notes: { invoice_id: inv.id },
      });
      log.push(`charging ${inv.number}`);
    } catch (e) {
      await autochargeFailed(inv, (e as Error).message);
    }
  }
  return log;
}

/** A one-off invoice outside any proposal: saved as a draft, or issued and sent straight away. */
export async function createStandaloneInvoice(opts: {
  clientId: string; lines: Line[]; dueDays: number; notes: string | null;
  collect: "request" | "autocharge" | "none"; draft?: boolean;
}): Promise<{ invoice: Invoice; warning?: string }> {
  const [agency, client] = await Promise.all([getAgency(), getClient(opts.clientId)]);
  const draft = await createInvoice({ agency, client, lines: opts.lines, dueDays: opts.dueDays, notes: opts.notes, draft: true });
  if (opts.draft) return { invoice: draft };
  return issueDraftInvoice(draft.id, opts.collect);
}
