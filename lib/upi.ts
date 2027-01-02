import "server-only";
import QRCode from "qrcode";
import type { Agency, Client } from "./db";
import { EXPORT_STATE } from "./gst";
import { razorpayOn } from "./razorpay";

/**
 * Where a client sends money directly: their own Smart Collect account if they have one,
 * otherwise the agency's UPI ID and bank details. Clients abroad can't use UPI.
 */
export function payTo(a: Agency, c: Client, placeOfSupply: string | null): { vpa: string | null; bank: string | null; dedicated: boolean } {
  const own = razorpayOn(a);
  const dedicated = own && !!c.va_account_number;
  return {
    vpa: placeOfSupply === EXPORT_STATE ? null : (own && c.va_vpa) || a.upi_id || null,
    bank: dedicated
      ? `Account name: ${a.legal_name}\nAccount no: ${c.va_account_number}\nIFSC: ${c.va_ifsc}${c.va_bank_name ? ` (${c.va_bank_name})` : ""}`
      : a.bank_details || null,
    dedicated,
  };
}

/**
 * UPI deep link (NPCI "upi://pay" format). Any UPI app (GPay, PhonePe, Paytm, bank apps)
 * opens it with the amount and invoice number pre-filled. tn = note shown to both sides.
 */
export function upiUri(opts: { vpa: string; payee: string; amountPaise: number; note: string }): string {
  const q = new URLSearchParams({
    pa: opts.vpa.trim(),
    pn: opts.payee.slice(0, 50),
    am: (opts.amountPaise / 100).toFixed(2),
    cu: "INR",
    tn: opts.note.slice(0, 50),
  });
  // Some UPI apps reject "+" for spaces or an encoded "@" in the UPI ID.
  return "upi://pay?" + q.toString().replace(/\+/g, "%20").replace(/%40/g, "@").replace(/%2F/g, "/");
}

/** QR code as an inline SVG string (prints crisply, no image hosting needed). */
export function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
}
