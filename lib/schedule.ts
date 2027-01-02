import "server-only";
import { db, must, type Agency, type Invoice } from "./db";
import { computeGst } from "./gst";

export type Instalment = { amount: number; tax: number; date: string | null; current: boolean };

/** All instalments of the proposal this invoice belongs to, or null when it isn't one of several. */
export async function paymentSchedule(inv: Invoice, agency: Agency): Promise<{ title: string; rows: Instalment[] } | null> {
  if (!inv.proposal_item_id) return null;
  const own = must(await db().from("proposal_items").select("kind, proposal_id, proposals(title)").eq("id", inv.proposal_item_id).single(), "proposal item") as unknown as { kind: string; proposal_id: string; proposals: { title: string } };
  if (own.kind !== "milestone") return null;
  const items = must(await db().from("proposal_items").select("id, amount_paise, due_date, position, invoices(issue_date, status)")
    .eq("proposal_id", own.proposal_id).eq("kind", "milestone").order("position"), "instalments") as { id: string; amount_paise: number; due_date: string | null; invoices: { issue_date: string; status: string }[] }[];
  if (items.length < 2) return null;
  return {
    title: own.proposals.title,
    rows: items.map((i) => ({
      amount: i.amount_paise,
      tax: computeGst({ subtotalPaise: i.amount_paise, agencyGstin: agency.gstin, agencyState: agency.state_code, clientState: inv.place_of_supply ?? agency.state_code, ratePct: Number(agency.gst_rate) }).total - i.amount_paise,
      date: i.id === inv.proposal_item_id ? inv.issue_date : i.due_date ?? i.invoices.find((x) => x.status !== "cancelled")?.issue_date ?? null,
      current: i.id === inv.proposal_item_id,
    })),
  };
}
