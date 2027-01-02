import "server-only";
import { db, must, type RecurringExpense } from "./db";
import { dueOccurrences } from "./period";

/**
 * Adds every repeating cost whose date has come, catching up on missed days. `posted_through` moves
 * forward only, so an entry someone deletes is not added again. Returns how many entries were due.
 */
export async function postRecurringExpenses(today: string, onlyId?: string): Promise<number> {
  let q = db().from("recurring_expenses").select("*").eq("active", true).gt("amount_paise", 0);
  if (onlyId) q = q.eq("id", onlyId);
  let added = 0;
  for (const r of must(await q, "repeating expenses") as RecurringExpense[]) {
    const due = dueOccurrences(r, today);
    if (!due.length) continue;
    // The unique (recurring_id, period) pair makes two runs at once harmless.
    must(await db().from("expenses").upsert(due.map(({ period, date }) => ({
      recurring_id: r.id, period, spent_on: date, paid_on: r.auto_paid ? date : null, method: r.auto_paid ? "auto-debit" : null,
      category_id: r.category_id, vendor: r.vendor, description: r.description, amount_paise: r.amount_paise, gst_paise: r.gst_paise, client_id: r.client_id,
    })), { onConflict: "recurring_id,period", ignoreDuplicates: true }).select("id"), "add repeating expense");
    must(await db().from("recurring_expenses").update({ posted_through: due[due.length - 1].period }).eq("id", r.id).select("id"), "update repeating expense");
    added += due.length;
  }
  return added;
}
