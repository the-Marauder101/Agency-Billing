"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db, must, getAgency, type Client, type Invoice } from "./db";
import { OWNER_LOGIN, type SessionUser } from "./auth";
import { currentUser } from "./session";
import { hashPassword } from "./password";
import { toPaise, balanceOf, plural } from "./money";
import { clientState } from "./gst";
import { sendEmail, templates } from "./email";
import {
  proposalUrl, attachPaymentLink, recordOfflinePayment, ensureVirtualAccount,
  requestPaymentMethod, scheduleAutocharge, createStandaloneInvoice, getClient,
  saveDraftInvoice, issueDraftInvoice, deleteDraftInvoice, draftThisMonth,
} from "./billing";
import { readStatement, suggestMatches, type Suggestion } from "./reconcile";
import { todayIST } from "./money";

/** Server actions can be POSTed from any URL, so each one checks the session itself. */
async function requireAdmin(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) throw new Error("Not signed in");
  return user;
}

/** Managing logins is for the main admin only, so a member can't add accounts or change someone's password. */
async function requireOwner() {
  if (!(await requireAdmin()).owner) throw new Error("Only the main admin can manage the team");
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
    bank_details: opt(f, "bank_details"), lut_number: opt(f, "lut_number"), upi_id: opt(f, "upi_id"), upi_payee_name: opt(f, "upi_payee_name"),
    updated_at: new Date().toISOString(),
  }).eq("id", 1).select("id"), "save settings");
  const next = Number(str(f, "next_number"));
  if (Number.isInteger(next) && next > 0) must(await db().rpc("set_next_invoice_seq", { p_next: next }), "next invoice number");
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}

export async function createClientAction(f: FormData) {
  await requireAdmin();
  must(await db().from("clients").insert({
    name: str(f, "name"), company: opt(f, "company"), email: opt(f, "email")?.toLowerCase() ?? null,
    phone: opt(f, "phone"), gstin: opt(f, "gstin")?.toUpperCase() ?? null,
    state_code: clientState(opt(f, "gstin"), str(f, "state_code")), address: opt(f, "address"),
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
  if (!p.clients.email) throw new Error("Add the client's email first");
  const agency = await getAgency();
  const t = templates.proposal(agency.legal_name, p.clients.name, p.title, proposalUrl(p.token));
  await sendEmail(p.clients.email, t.subject, t.html);
  if (p.status === "draft") await db().from("proposals").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", id);
  revalidatePath(`/proposals/${id}`);
}

/** Money received outside the pay link, in full or in part, or TDS the client deducted. */
export async function markInvoicePaidManually(f: FormData) {
  await requireAdmin();
  const id = str(f, "id");
  const inv = must(await db().from("invoices").select("*").eq("id", id).single(), "invoice") as Invoice;
  const amount = str(f, "amount") ? toPaise(str(f, "amount")) : balanceOf(inv);
  if (!(amount > 0) || amount > balanceOf(inv)) {
    redirect(`/invoices/${id}?error=` + encodeURIComponent("Enter an amount above zero and no more than the balance due."));
  }
  const ok = await recordOfflinePayment(id, {
    amountPaise: amount,
    method: str(f, "method") || "neft",
    reference: str(f, "reference"),
    paidAt: new Date((str(f, "paid_on") || todayIST()) + "T12:00:00+05:30").toISOString(),
  }, { emailReceipt: f.get("email_receipt") === "on" });
  revalidatePath("/invoices");
  revalidatePath("/");
  redirect(`/invoices/${id}?` + (ok ? "msg=" + encodeURIComponent(amount === balanceOf(inv) ? "Invoice paid in full." : "Part payment recorded.")
    : "error=" + encodeURIComponent("Not recorded: already paid, or that UTR/reference is already on another invoice.")));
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
  const res = await db().from("invoices").select("id, number, total_paise, amount_paid_paise, due_date, clients(name, company)")
    .in("status", ["issued", "overdue"]);
  if (res.error) throw new Error(res.error.message);
  return (res.data ?? []).map((i) => {
    const c = i.clients as unknown as { name: string; company: string | null } | null;
    return { id: i.id, number: i.number, balance_paise: balanceOf(i), due_date: i.due_date, client_name: `${c?.company ?? ""} ${c?.name ?? ""}`.trim() };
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
  return { done: `${plural(n, "invoice")} marked paid.` + (failed.length ? ` Skipped ${failed.length}: already paid, or the reference is already used.` : "") };
}

/** Apply a Smart Collect credit that didn't auto-match to a chosen invoice. */
export async function applyUnmatchedCredit(f: FormData) {
  await requireAdmin();
  const credit = must(await db().from("unmatched_credits").select("*").eq("id", str(f, "credit_id")).single(), "credit") as
    { id: string; amount_paise: number; razorpay_payment_id: string | null; method: string | null; reference: string | null; received_at: string; applied_invoice_id: string | null };
  if (credit.applied_invoice_id) return;
  const invoiceId = str(f, "invoice_id");
  const inv = must(await db().from("invoices").select("*").eq("id", invoiceId).single(), "invoice") as Invoice;
  if (credit.amount_paise > balanceOf(inv)) {
    redirect("/reconcile?error=" + encodeURIComponent(`That payment is more than ${inv.number} still owes. Pick another invoice.`));
  }
  const ok = await recordOfflinePayment(invoiceId, {
    method: credit.method ?? "bank", reference: credit.reference ?? "", paidAt: credit.received_at,
    razorpayPaymentId: credit.razorpay_payment_id ?? undefined, amountPaise: credit.amount_paise,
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

type LineInput = { description: string; amount: string; quantity?: string; sac_code?: string; service_id?: string };

function parseLines(f: FormData, defaultSac: string) {
  return (JSON.parse(str(f, "lines") || "[]") as LineInput[])
    .filter((l) => l.description || l.amount)
    .map((l, i) => {
      const quantity = Number(l.quantity || 1);
      const amount = Math.round(toPaise(l.amount) * quantity);
      if (!(quantity > 0)) throw new Error(`Line ${i + 1}: quantity must be above zero`);
      if (!l.description || !(amount >= 0) || Number.isNaN(amount)) throw new Error(`Line ${i + 1}: description and amount are required`);
      return { description: l.description.trim(), amount_paise: amount, quantity, sac_code: l.sac_code || defaultSac, service_id: l.service_id || null };
    });
}
const collectOf = (f: FormData) =>
  (["request", "autocharge", "none"].includes(str(f, "collect")) ? str(f, "collect") : "request") as "request" | "autocharge" | "none";

export async function createStandaloneInvoiceAction(f: FormData) {
  await requireAdmin();
  const agency = await getAgency();
  const lines = parseLines(f, agency.default_sac);
  if (!lines.length) throw new Error("Add at least one line");
  const draft = str(f, "intent") === "draft";
  const { invoice, warning } = await createStandaloneInvoice({
    clientId: str(f, "client_id"), lines,
    dueDays: Math.max(0, Number(str(f, "due_days") || agency.payment_terms_days)),
    notes: opt(f, "notes"), collect: collectOf(f), draft,
  });
  revalidatePath("/invoices");
  if (draft) redirect(`/invoices/${invoice.id}?msg=` + encodeURIComponent("Draft saved. Nothing has been sent."));
  redirect(`/invoices/${invoice.id}?` + (warning ? "error=" + encodeURIComponent(warning) : "msg=" + encodeURIComponent(`Invoice ${invoice.number} issued and emailed.`)));
}

export async function saveDraftAction(f: FormData) {
  await requireAdmin();
  const agency = await getAgency();
  const id = str(f, "id");
  await saveDraftInvoice(id, { clientId: str(f, "client_id"), lines: parseLines(f, agency.default_sac), dueDate: opt(f, "due_date"), notes: opt(f, "notes") });
  revalidatePath("/invoices");
  if (str(f, "intent") === "issue") {
    const { invoice, warning } = await issueDraftInvoice(id, collectOf(f));
    redirect(`/invoices/${id}?` + (warning ? "error=" + encodeURIComponent(warning) : "msg=" + encodeURIComponent(`Invoice ${invoice.number} issued and emailed.`)));
  }
  redirect(`/invoices/${id}?msg=` + encodeURIComponent("Draft saved."));
}

export async function deleteDraftAction(f: FormData) {
  await requireAdmin();
  await deleteDraftInvoice(str(f, "id"));
  revalidatePath("/invoices");
  redirect("/invoices?msg=" + encodeURIComponent("Draft deleted."));
}

export async function draftThisMonthAction() {
  await requireAdmin();
  const { created, skipped } = await draftThisMonth();
  revalidatePath("/invoices");
  redirect("/invoices?status=draft&" + (skipped.length ? "error=" + encodeURIComponent(`Skipped: ${skipped.join("; ")}`) + "&" : "")
    + "msg=" + encodeURIComponent(created ? `${plural(created, "draft invoice")} created for this month. Review and issue them.` : "Nothing new to bill this month."));
}

// ---------- Services & clients ----------

const cycleOf = (f: FormData) =>
  (["monthly", "quarterly", "one_off"].includes(str(f, "billing_cycle")) ? str(f, "billing_cycle") : "monthly") as "monthly" | "quarterly" | "one_off";

export async function saveService(f: FormData) {
  await requireAdmin();
  const row = {
    name: str(f, "name"), description: opt(f, "description"), default_price_paise: toPaise(str(f, "price") || "0"),
    billing_cycle: cycleOf(f), sac_code: opt(f, "sac_code"), active: f.get("active") !== "off",
  };
  if (!row.name || Number.isNaN(row.default_price_paise)) throw new Error("Name and a valid price are required");
  const id = str(f, "id");
  if (id) must(await db().from("services").update(row).eq("id", id).select("id"), "update service");
  else must(await db().from("services").insert(row).select("id"), "add service");
  revalidatePath("/services");
  redirect("/services?msg=" + encodeURIComponent("Saved."));
}

export async function updateClientAction(f: FormData) {
  await requireAdmin();
  const id = str(f, "id");
  must(await db().from("clients").update({
    name: str(f, "name"), company: opt(f, "company"), email: opt(f, "email")?.toLowerCase() ?? null,
    phone: opt(f, "phone"), gstin: opt(f, "gstin")?.toUpperCase() ?? null, state_code: clientState(opt(f, "gstin"), str(f, "state_code")),
    address: opt(f, "address"), notes: opt(f, "notes"), status: str(f, "status") === "inactive" ? "inactive" : "active",
  }).eq("id", id).select("id"), "update client");
  revalidatePath(`/clients/${id}`);
  redirect(`/clients/${id}?msg=` + encodeURIComponent("Client saved."));
}

export async function saveClientService(f: FormData) {
  await requireAdmin();
  const clientId = str(f, "client_id");
  const row = {
    client_id: clientId, service_id: str(f, "service_id"), price_paise: toPaise(str(f, "price") || "0"),
    billing_cycle: cycleOf(f), status: (["active", "paused", "ended"].includes(str(f, "status")) ? str(f, "status") : "active"),
    start_date: opt(f, "start_date"), notes: opt(f, "notes"),
  };
  if (Number.isNaN(row.price_paise)) throw new Error("Enter a valid price");
  const id = str(f, "id");
  if (id) must(await db().from("client_services").update(row).eq("id", id).select("id"), "update client service");
  else must(await db().from("client_services").insert(row).select("id"), "add client service");
  revalidatePath(`/clients/${clientId}`);
  redirect(`/clients/${clientId}?msg=` + encodeURIComponent("Service saved."));
}

// ---------- Team logins ----------

export type TeamState = { error?: string; savedLogin?: string };

const passwordError = (pw: string) => (pw.length < 10 || pw.length > 200 ? "Use a password of at least 10 characters." : null);

export async function addTeamMember(_prev: TeamState, f: FormData): Promise<TeamState> {
  await requireOwner();
  const name = str(f, "name");
  const loginId = str(f, "login_id").toLowerCase();
  const password = String(f.get("password") ?? "");
  if (!name) return { error: "Enter their name." };
  if (!/^[a-z0-9._@+-]{3,80}$/.test(loginId)) return { error: "The login ID needs at least 3 characters: letters, numbers and . _ - @ + only, no spaces." };
  const bad = passwordError(password);
  if (bad) return { error: bad };
  const taken = { error: `The login ID "${loginId}" is already taken.` };
  if (loginId === OWNER_LOGIN) return taken;
  const { error } = await db().from("app_users").insert({ name, login_id: loginId, password_hash: await hashPassword(password) });
  if (error?.code === "23505") return taken;
  if (error) throw new Error(`add team member: ${error.message}`);
  revalidatePath("/team");
  return { savedLogin: loginId };
}

/** Raising session_version makes every cookie the member already has stop working. */
async function updateMember(id: string, changes: { password_hash?: string; active?: boolean }) {
  const member = must(await db().from("app_users").select("session_version").eq("id", id).single(), "team member") as { session_version: number };
  return must(await db().from("app_users").update({ ...changes, session_version: member.session_version + 1 })
    .eq("id", id).select("name, login_id").single(), "update team member") as { name: string; login_id: string };
}

export async function resetTeamPassword(_prev: TeamState, f: FormData): Promise<TeamState> {
  await requireOwner();
  const password = String(f.get("password") ?? "");
  const bad = passwordError(password);
  if (bad) return { error: bad };
  const member = await updateMember(str(f, "id"), { password_hash: await hashPassword(password) });
  return { savedLogin: member.login_id };
}

export async function setTeamAccess(f: FormData) {
  await requireOwner();
  const active = str(f, "active") === "on";
  const { name } = await updateMember(str(f, "id"), { active });
  revalidatePath("/team");
  redirect("/team?msg=" + encodeURIComponent(active ? `${name} can sign in again.` : `${name} has been signed out and can no longer sign in.`));
}
