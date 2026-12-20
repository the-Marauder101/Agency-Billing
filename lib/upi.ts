import "server-only";
import QRCode from "qrcode";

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
