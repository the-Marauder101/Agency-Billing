/**
 * Bank statement reconciliation (pure functions, no DB).
 * Reads a CSV exported from net banking and suggests which credits pay which open invoices.
 * Works with the usual Indian bank exports (HDFC, ICICI, SBI, Axis, Kotak): it looks for a
 * header row with a date column and a credit/deposit column, ignoring the preamble above it.
 */

export type StatementCredit = { row: number; date: string; amountPaise: number; narration: string; reference: string };
export type OpenInvoice = { id: string; number: string; balance_paise: number; client_name: string; due_date: string | null };
export type Suggestion = { credit: StatementCredit; invoice: OpenInvoice; confidence: "number" | "amount+name" | "amount" };

/** Minimal RFC 4180 CSV parser (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const findCol = (header: string[], ...patterns: RegExp[]) =>
  header.findIndex((h) => patterns.some((p) => p.test(h.toLowerCase())));

function toIsoDate(s: string): string {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[\/\-. ](\d{1,2}|[A-Za-z]{3})[\/\-. ](\d{2,4})/); // dd/mm/yy, dd-Mon-yyyy
  if (m) {
    const months = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
    const mo = /^\d+$/.test(m[2]) ? Number(m[2]) : months.indexOf(m[2].toLowerCase()) + 1;
    const yr = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (mo >= 1 && mo <= 12) return `${yr}-${String(mo).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  }
  return t;
}

const money = (s: string) => {
  const n = Number(s.replace(/[,₹\s]|INR|Cr\.?$/gi, ""));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
};

/** UTR / RRN inside a narration, e.g. "NEFT-HDFCN52026122012345-ACME PVT LTD" or "UPI/634512345678/..." */
function referenceFromNarration(n: string): string {
  const m = n.match(/\b([A-Z]{4}[A-Z0-9]?\d{10,18})\b/) ?? n.match(/\b(\d{12})\b/);
  return m ? m[1] : "";
}

export function readStatement(text: string): { credits: StatementCredit[]; error?: string } {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  const headerIdx = rows.findIndex((r) =>
    findCol(r, /date/) >= 0 && (findCol(r, /credit|deposit/) >= 0 || findCol(r, /^amount|amount \(inr\)|amt/) >= 0));
  if (headerIdx < 0) return { credits: [], error: "Couldn't find a header row with Date and Credit/Deposit columns. Export the statement as CSV from net banking." };
  const h = rows[headerIdx];
  const cDate = findCol(h, /value date/) >= 0 ? findCol(h, /value date/) : findCol(h, /date/);
  const cCredit = findCol(h, /credit|deposit/);
  const cAmount = cCredit >= 0 ? -1 : findCol(h, /amount|amt/);
  const cType = findCol(h, /^(cr ?\/ ?dr|dr ?\/ ?cr|type|transaction type)$/);
  const cNarr = findCol(h, /narration|description|particulars|remarks|details/);
  const cRef = findCol(h, /utr|ref|chq|cheque/);

  const credits: StatementCredit[] = [];
  rows.slice(headerIdx + 1).forEach((r, i) => {
    let amount: number;
    if (cCredit >= 0) amount = money(r[cCredit] ?? "");
    else {
      const type = (r[cType] ?? "").toLowerCase();
      if (cType >= 0 && !type.startsWith("c")) return;
      amount = money(r[cAmount] ?? "");
    }
    if (!(amount > 0)) return;
    const narration = cNarr >= 0 ? r[cNarr] ?? "" : "";
    const ref = (cRef >= 0 ? (r[cRef] ?? "").replace(/^0+$/, "") : "") || referenceFromNarration(narration);
    credits.push({ row: headerIdx + i + 2, date: toIsoDate(r[cDate] ?? ""), amountPaise: amount, narration, reference: ref });
  });
  return { credits };
}

/** True if the narration names the client (any distinctive word of 4+ letters). */
function mentionsClient(narration: string, clientName: string): boolean {
  const n = narration.toLowerCase();
  const stop = new Set(["private", "limited", "pvt", "ltd", "india", "services", "solutions", "technologies", "the", "and"]);
  return clientName.toLowerCase().split(/[^a-z0-9]+/).some((w) => w.length >= 4 && !stop.has(w) && n.includes(w));
}

/**
 * Suggest at most one invoice per credit and one credit per invoice, strongest evidence first:
 * 1. narration contains the invoice number (ignoring punctuation), any amount ≥ total
 * 2. exact amount, and the narration names the client
 * 3. exact amount, and only one open invoice has that amount
 */
export function suggestMatches(credits: StatementCredit[], invoices: OpenInvoice[]): Suggestion[] {
  const out: Suggestion[] = [];
  const usedInv = new Set<string>(), usedCredit = new Set<number>();
  const take = (credit: StatementCredit, invoice: OpenInvoice, confidence: Suggestion["confidence"]) => {
    out.push({ credit, invoice, confidence }); usedInv.add(invoice.id); usedCredit.add(credit.row);
  };
  const free = () => invoices.filter((i) => !usedInv.has(i.id));

  for (const c of credits) {
    const n = norm(c.narration);
    const inv = free().find((i) => n.includes(norm(i.number)) && c.amountPaise === i.balance_paise);
    if (inv) take(c, inv, "number");
  }
  for (const c of credits.filter((c) => !usedCredit.has(c.row))) {
    const same = free().filter((i) => i.balance_paise === c.amountPaise && mentionsClient(c.narration, i.client_name));
    if (same.length) take(c, same.sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""))[0], "amount+name");
  }
  for (const c of credits.filter((c) => !usedCredit.has(c.row))) {
    const same = free().filter((i) => i.balance_paise === c.amountPaise);
    const sameCredits = credits.filter((x) => !usedCredit.has(x.row) && x.amountPaise === c.amountPaise);
    if (same.length === 1 && sameCredits.length === 1) take(c, same[0], "amount");
  }
  return out;
}
