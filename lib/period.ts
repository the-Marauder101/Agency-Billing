/** Months written 'YYYY-MM' (they sort as text) and Indian financial years, named by the year they start in. */
export const isPeriod = (s: string | undefined | null): s is string => /^\d{4}-(0[1-9]|1[0-2])$/.test(s ?? "");

const index = (p: string) => Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1;
const fromIndex = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

export const addMonths = (p: string, n: number) => fromIndex(index(p) + n);
export const monthsBetween = (from: string, to: string) => index(to) - index(from);
export const daysInPeriod = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).getUTCDate();
export const firstDay = (p: string) => `${p}-01`;
export const lastDay = (p: string) => `${p}-${daysInPeriod(p)}`;

/** A day of the month, or the month's last day when it is shorter. */
export const dayIn = (p: string, day: number) => `${p}-${String(Math.min(day, daysInPeriod(p))).padStart(2, "0")}`;

export function periodLabel(p: string, style: "long" | "short" = "long"): string {
  return new Date(firstDay(p) + "T00:00:00Z").toLocaleDateString("en-IN", { month: style, year: style === "long" ? "numeric" : "2-digit", timeZone: "UTC" });
}

/** 2026 for any month from Apr 2026 to Mar 2027. */
export const fyOf = (p: string) => Number(p.slice(0, 4)) - (Number(p.slice(5, 7)) < 4 ? 1 : 0);
export const fyLabel = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, "0")}`;
/** The year's months, April first, stopping at `until`. */
export const fyPeriods = (fy: number, until: string) =>
  Array.from({ length: 12 }, (_, i) => addMonths(`${fy}-04`, i)).filter((p) => p <= until);

/** Months from `start` to `today` that a repeating cost still has to be added for, with each date. */
export function dueOccurrences(
  r: { start_period: string; end_period: string | null; every_months: number; day_of_month: number; posted_through: string | null },
  today: string,
): { period: string; date: string }[] {
  const out: { period: string; date: string }[] = [];
  const last = today.slice(0, 7);
  for (let p = r.start_period; p <= last && (!r.end_period || p <= r.end_period); p = addMonths(p, r.every_months)) {
    const date = dayIn(p, r.day_of_month);
    if ((!r.posted_through || p > r.posted_through) && date <= today) out.push({ period: p, date });
  }
  return out;
}

/** Salary for a month, cut by calendar days when someone joined or left part-way. 0 = not employed that month. */
export function salaryFor(e: { monthly_paise: number; joined_on: string | null; left_on: string | null }, p: string): number {
  const days = daysInPeriod(p);
  if ((e.joined_on && e.joined_on > lastDay(p)) || (e.left_on && e.left_on < firstDay(p))) return 0;
  const from = e.joined_on && e.joined_on > firstDay(p) ? Number(e.joined_on.slice(8)) : 1;
  const to = e.left_on && e.left_on < lastDay(p) ? Number(e.left_on.slice(8)) : days;
  return Math.round((e.monthly_paise * (to - from + 1)) / days);
}
export const employedIn = (e: { joined_on: string | null; left_on: string | null }, p: string) =>
  !(e.joined_on && e.joined_on > lastDay(p)) && !(e.left_on && e.left_on < firstDay(p));
