"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, must, getAgency, type Client, type Invoice } from "./db";
import { SESSION_COOKIE, expectedSessionToken, safeEqual } from "./auth";
import { toPaise } from "./money";
import { sendEmail, templates } from "./email";
import {
  proposalUrl, attachPaymentLink, recordOfflinePayment, ensureVirtualAccount,
  requestPaymentMethod, scheduleAutocharge, createStandaloneInvoice, getClient,
} from "./billing";
import { readStatement, suggestMatches, type Suggestion } from "./reconcile";
import { todayIST } from "./money";

/** Server actions can be POSTed from any URL, so each one checks the session itself. */
async function requireAdmin() {
  const c = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  if (!c || !safeEqual(c, await expectedSessionToken())) throw new Error("Not signed in");
}

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const opt = (f: FormData, k: string) => str(f, k) || null;

export async function saveSettings(f: FormData) {
  await requireAdmin();
  must(await db().from("agency_settings").update({
    legal_name: str(f, "legal_name"), gstin: opt(f, "gstin")?.toUpperCase() ?? null, pan: opt(f, "pan"),
    state_code: str(f, "state_code"), address: opt(f, "address"), email: opt(f, "email"), phone: opt(f, "phone"),
    invoice_prefix: str(f, "invoice_prefix") || "INV", default_sac: str(f, "default_sac") || "998361",
    gst_rate: Number(str(f, "gst_rate") || 18), payment_terms_days: Number(str(f, "payment_terms_days") || 7),
    bank_details: opt(f, "bank_details"), upi_id: opt(f, "upi_id"), upi_payee_name: opt(f, "upi_payee_name"),
    updated_at: new Date().toISOString(),
  }).eq("id", 1).select("id"), "save settings");
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}

export async function createClientAction(f: FormData) {
  await requireAdmin();
  must(await db().from("clients").insert({
    name: str(f, "name"), company: opt(f, "company"), email: str(f, "email").toLowerCase(),
    phone: opt(f, "phone"), gstin: opt(f, "gstin")?.toUpperCase() ?? null,
    state_code: str(f, "state_code"), address: opt(f, "address"),
  }).select("id"), "create client");
  revalidatePath("/clients");
  redirect("/clients");
}

type ItemInput = { kind: "retainer" | "milestone"; description: string; amount: string; sac_code?: string; months?: string; due_on_accept?: boolean; due_date?: string };

export async function createProposal(f: FormData) {
  await requireAdmin();
  const items = JSON.parse(str(f, "items") || "[]") as ItemInput[];
  if (!items.length) throw new Error("Add at least one line item");

  const proposal = must(await db().from("proposals").insert({
    client_id: str(f, "client_id"), title: str(f, "title"), scope: opt(f, "scope"), terms: opt(f, "terms"),
    collect_payment_method: f.get("collect_payment_method") === "on",
  }).select("id").single(), "create proposal") as { id: string };

  const rows = items.map((it, i) => {
    const amount = toPaise(it.amount);
    if (!it.description || !(amount > 0)) throw new Error(`Line ${i + 1}: description and amount are required`);
    return {
      proposal_id: proposal.id, kind: it.kind, description: it.description, amount_paise: amount,
      sac_code: it.sac_code || null, position: i,
      months: it.kind === "retainer" ? Math.max(1, Number(it.months || 12)) : null,
      due_on_accept: it.kind === "milestone" ? !!it.due_on_accept : false,
      due_date: it.kind === "milestone" && !it.due_on_accept ? it.due_date || null : null,
    };
  });
  must(await db().from("proposal_items").insert(rows).select("id"), "create items");
  redirect(`/proposals/${proposal.id}`);
}

export async function sendProposal(f: FormData) {
  await requireAdmin();
  const id = str(f, "id");
  const p = must(await db().from("proposals").select("*, clients(*)").eq("id", id).single(), "proposal") as
    { id: string; token: string; title: string; status: string; clients: Client };
  const agency = await getAgency();
  const t = templates.proposal(agency.legal_name, p.clients.name, p.title, proposalUrl(p.token));
  await sendEmail(p.clients.email, t.subject, t.html);
  if (p.status === "draft") await db().from("proposals").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", id);
  revalidatePath(`/proposals/${id}`);
}

/** For clients who pay by UPI / NEFT / cheque instead of the link. */
export async function markInvoicePaidManually(f: FormData) {
  await requireAdmin();
  const ok = await recordOfflinePayment(str(f, "id"), {
    method: str(f, "method") || "neft",
    reference: str(f, "reference"),
    paidAt: new Date((str(f, "paid_on") || todayIST()) + "T12:00:00+05:30").toISOString(),
  }, { emailReceipt: f.get("email_receipt") === "on" });
  revalidatePath("/invoices");
  revalidatePath("/");
  redirect(ok ? "/invoices" : "/invoices?error=" + encodeURIComponent("Not marked: already paid, or that UTR/reference is already on another invoice."));
}

export async function retryPaymentLink(f: FormData) {
  await requireAdmin();
  const inv = must(await db().from("invoices").select("*").eq("id", str(f, "id")).single(), "invoice") as Invoice;
  const client = must(await db().from("clients").select("*").eq("id", inv.client_id).single(), "client") as Client;
  await attachPaymentLink(inv, client);
  revalidatePath("/invoices");
}

/** Gives a client their own Smart Collect bank account + UPI ID (Razorpay must have enabled it). */
export async function createVirtualAccountAction(f: FormData) {
  await requireAdmin();
  const client = must(await db().from("clients").select("*").eq("id", str(f, "id")).single(), "client") as Client;
  await ensureVirtualAccount(client);
  revalidatePath("/clients");
}

// ---------- Bank statement reconciliation ----------

export type ReconcileState = { error?: string; suggestions?: Suggestion[]; unmatched?: number; skipped?: number; done?: string };

async function openInvoicesForMatching() {
  const res = await db().from("invoices").select("id, number, total_paise, due_date, clients(name, company)")
    .in("status", ["issued", "overdue"]);
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []).map((i) => {
    const c = i.clients as unknown as { name: string; company: string | null } | null;
    return { id: i.id, number: i.number, total_paise: i.total_paise, due_date: i.due_date, client_name: `${c?.company ?? ""} ${c?.name ?? ""}`.trim() };
  });
}

/** Step 1: read the uploaded CSV and suggest matches. Nothing is saved. */
export async function previewStatement(_prev: ReconcileState, f: FormData): Promise<ReconcileState> {
  await requireAdmin();
  const file = f.get("statement");
  if (!(file instanceof File) || !file.size) return { error: "Choose a CSV file first." };
  if (file.size > 5_000_000) return { error: "That file is over 5 MB. Export a shorter date range." };
  const { credits, error } = readStatement(await file.text());
  if (error) return { error };

  const known = new Set<string>();
  const refs = credits.map((c) => c.reference).filter(Boolean);
  if (refs.length) {
    const used = await db().from("invoices").select("payment_reference").in("payment_reference", refs);
    (used.data ?? []).forEach((r) => r.payment_reference && known.add(r.payment_reference));
  }
  const fresh = credits.filter((c) => !c.reference || !known.has(c.reference));
  const suggestions = suggestMatches(fresh, await openInvoicesForMatching());
  return { suggestions, unmatched: fresh.length - suggestions.length, skipped: credits.length - fresh.length };
}

/** Step 2: mark the ticked matches paid. */
export async function confirmMatches(_prev: ReconcileState, f: FormData): Promise<ReconcileState> {
  await requireAdmin();
  const picks = f.getAll("match").map((v) => JSON.parse(String(v)) as { invoiceId: string; reference: string; date: string; method: string });
  const emailReceipt = f.get("email_receipt") === "on";
  let n = 0;
  const failed: string[] = [];
  for (const p of picks) {
    const paidAt = /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? new Date(p.date + "T12:00:00+05:30").toISOString() : new Date().toISOString();
    if (await recordOfflinePayment(p.invoiceId, { method: p.method, reference: p.reference, paidAt }, { emailReceipt })) n++;
    else failed.push(p.reference || p.invoiceId);
  }
  revalidatePath("/invoices");
  revalidatePath("/");
  return { done: `${n} invoice(s) marked paid.` + (failed.length ? ` Skipped ${failed.length} already paid or already-used reference(s).` : "") };
}

/** Apply a Smart Collect credit that didn't auto-match to a chosen invoice. */
export async function applyUnmatchedCredit(f: FormData) {
  await requireAdmin();
  const credit = must(await db().from("unmatched_credits").select("*").eq("id", str(f, "credit_id")).single(), "credit") as
    { id: string; razorpay_payment_id: string | null; method: string | null; reference: string | null; received_at: string; applied_invoice_id: string | null };
  if (credit.applied_invoice_id) return;
  const invoiceId = str(f, "invoice_id");
  const ok = await recordOfflinePayment(invoiceId, {
    method: credit.method ?? "bank", reference: credit.reference ?? "", paidAt: credit.received_at,
    razorpayPaymentId: credit.razorpay_payment_id ?? undefined,
  });
  if (ok) await db().from("unmatched_credits").update({ applied_invoice_id: invoiceId }).eq("id", credit.id);
  revalidatePath("/reconcile");
}

// ---------- Payment method on file & standalone invoices ----------

/** Email the client a link to save a bank mandate or card for automatic payments. */
export async function requestPaymentMethodAction(f: FormData) {
  await requireAdmin();
  const client = await getClient(str(f, "client_id"));
  const max = toPaise(str(f, "max_amount") || "500000");
  if (!(max >= 100)) throw new Error("Enter a valid per-payment limit");
  await requestPaymentMethod(client, max);
  revalidatePath("/clients");
  revalidatePath(`/clients/${client.id}`);
  redirect(`/clients/${client.id}?msg=` + encodeURIComponent("Payment method request emailed to the client."));
}

/** Schedule an open invoice to be charged to the saved method (after the 24h+ notice). */
export async function scheduleAutochargeAction(f: FormData) {
  await requireAdmin();
  const err = await scheduleAutocharge(str(f, "id"));
  revalidatePath("/invoices");
  redirect("/invoices?" + (err ? "error=" + encodeURIComponent(err) : "msg=" + encodeURIComponent("Charge scheduled and the client notified.")));
}

type LineInput = { description: string; amount: string; sac_code?: string };

export async function createStandaloneInvoiceAction(f: FormData) {
  await requireAdmin();
  const lines = (JSON.parse(str(f, "lines") || "[]") as LineInput[])
    .filter((l) => l.description || l.amount)
    .map((l, i) => {
      const amount = toPaise(l.amount);
      if (!l.description || !(amount > 0)) throw new Error(`Line ${i + 1}: description and amount are required`);
      return { description: l.description, amount_paise: amount, sac_code: l.sac_code || null };
    });
  if (!lines.length) throw new Error("Add at least one line");
  const agency = await getAgency();
  const collect = (["request", "autocharge", "none"].includes(str(f, "collect")) ? str(f, "collect") : "request") as "request" | "autocharge" | "none";
  const { warning } = await createStandaloneInvoice({
    clientId: str(f, "client_id"),
    lines: lines.map((l) => ({ ...l, sac_code: l.sac_code ?? agency.default_sac })),
    dueDays: Math.max(0, Number(str(f, "due_days") || agency.payment_terms_days)),
    notes: opt(f, "notes"),
    collect,
  });
  revalidatePath("/invoices");
  redirect("/invoices?" + (warning ? "error=" + encodeURIComponent(warning) : "msg=" + encodeURIComponent("Invoice created and emailed.")));
}
