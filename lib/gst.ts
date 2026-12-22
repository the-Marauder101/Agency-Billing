/**
 * GST split for services.
 * - Agency not GST-registered -> no tax.
 * - Same state as client -> CGST + SGST (half each).
 * - Different state -> IGST.
 * - Client outside India -> 0% (export of services; needs a valid LUT, so confirm with your CA).
 */
/** GST state code for a client outside India ("Other Countries"). */
export const EXPORT_STATE = "96";

export type TaxBreakup = { cgst: number; sgst: number; igst: number; total: number };

export function computeGst(opts: {
  subtotalPaise: number;
  agencyGstin: string | null;
  agencyState: string;
  clientState: string;
  ratePct: number;
}): TaxBreakup {
  const { subtotalPaise, agencyGstin, agencyState, clientState, ratePct } = opts;
  if (!agencyGstin || clientState === EXPORT_STATE) return { cgst: 0, sgst: 0, igst: 0, total: subtotalPaise };
  const tax = Math.round((subtotalPaise * ratePct) / 100);
  if (agencyState === clientState) {
    const half = Math.round(tax / 2);
    return { cgst: half, sgst: tax - half, igst: 0, total: subtotalPaise + tax };
  }
  return { cgst: 0, sgst: 0, igst: tax, total: subtotalPaise + tax };
}

/** GST state codes, for the client form and "place of supply". */
export const STATES: Record<string, string> = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman & Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
  "96": "Outside India (export)",
};

/** A GSTIN starts with its state code, which decides the place of supply; it wins over the form's choice. */
export function clientState(gstin: string | null, chosen: string): string {
  const fromGstin = gstin?.slice(0, 2) ?? "";
  return fromGstin !== EXPORT_STATE && STATES[fromGstin] ? fromGstin : chosen;
}
