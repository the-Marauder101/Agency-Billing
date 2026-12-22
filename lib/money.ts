/** ₹ formatting in Indian digit grouping, from paise. */
export function inr(paise: number): string {
  // Whole rupees print without ".00"; amounts with paise keep two decimals.
  const whole = paise % 100 === 0;
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 }).format(paise / 100);
}

/** "12,500.50" or "12500" -> 1250050 paise. Returns NaN on bad input. */
export function toPaise(rupees: string | number): number {
  const n = typeof rupees === "number" ? rupees : Number(String(rupees).replace(/[,\s₹]/g, ""));
  return Math.round(n * 100);
}

/** Today's date in India as YYYY-MM-DD. */
export function todayIST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
  });
}

/** What is still owed on an invoice after part payments and TDS. */
export const balanceOf = (i: { total_paise: number; amount_paid_paise: number }) => i.total_paise - i.amount_paid_paise;

/** Invoice line text, with the quantity and rate when there is more than one. */
export function lineQty(l: { amount_paise: number; quantity?: number }): string {
  const q = Number(l.quantity ?? 1);
  return q === 1 ? "" : `${q} × ${inr(l.amount_paise / q)}`;
}

/** "1 invoice", "3 invoices". */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
