/**
 * Invoice number formats (pure, shared by Settings and its live preview). Numbers themselves come
 * only from next_invoice_number() in Postgres; the tokens here must match the ones it fills in:
 * {SEQ} running number, {FY} = 26-27, {FY4} = 2026-27.
 */
export type Numbering = { format: string; pad: number; next: number };

function fy(dateIso: string) {
  const y = Number(dateIso.slice(0, 4)) - (Number(dateIso.slice(5, 7)) < 4 ? 1 : 0);
  const two = (n: number) => String(n % 100).padStart(2, "0");
  return { short: `${two(y)}-${two(y + 1)}`, long: `${y}-${two(y + 1)}` };
}

export const restartsYearly = (format: string) => format.includes("{FY");

/** The counter row a format uses, same as invoice_series() in Postgres. */
export const seriesKey = (format: string, dateIso: string) => (restartsYearly(format) ? fy(dateIso).short : "all");

export function renderNumber({ format, pad, next }: Numbering, dateIso: string): string {
  const y = fy(dateIso);
  return format.replaceAll("{FY4}", y.long).replaceAll("{FY}", y.short).replaceAll("{SEQ}", String(next).padStart(pad, "0"));
}

/**
 * Reads a number typed the way it should print ("VBOG/26-27/0045") into a format: this financial
 * year becomes a token, and the last run of digits outside it is the running number.
 */
export function parseNumber(input: string, dateIso: string): Numbering | { error: string } {
  const text = input.trim();
  if (!text) return { error: "Enter the number your next invoice should have." };
  if (!/^[A-Za-z0-9/#. -]+$/.test(text)) return { error: "Use letters, numbers, / and - only." };
  const y = fy(dateIso);
  let format = text;
  for (const [year, token] of [[y.long, "{FY4}"], [y.short, "{FY}"]]) {
    format = format.replace(new RegExp(`(?<!\\d)${year}(?!\\d)`), token);
    if (format !== text) break;
  }
  // Skip the "4" inside {FY4}.
  const runs = [...format.matchAll(/\d+/g)].filter((m) => format.slice(m.index - 3, m.index) !== "{FY");
  const last = runs.at(-1);
  if (!last) return { error: "Include the running number, e.g. 1 or 0001." };
  const next = Number(last[0]);
  if (next < 1) return { error: "The running number must be 1 or more." };
  if (last[0].length > 9) return { error: "The running number can have at most 9 digits." };
  return { format: format.slice(0, last.index) + "{SEQ}" + format.slice(last.index + last[0].length), pad: last[0].length, next };
}

/** GST (CGST Rule 46): at most 16 characters, only letters, digits, "-" and "/". */
export function gstNumberError(number: string): string | null {
  if (number.length > 16) return `GST allows at most 16 characters in an invoice number; ${number} has ${number.length}.`;
  return /^[A-Za-z0-9/-]+$/.test(number) ? null : "GST allows only letters, numbers, / and - in an invoice number.";
}
