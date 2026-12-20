import "server-only";
import { inr, fmtDate } from "./money";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) {
    console.warn(`[email skipped: RESEND not configured] to=${to} subject=${subject}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  if (!res.ok) throw new Error(`Email to ${to} failed: ${res.status} ${await res.text()}`);
}

function layout(agency: string, body: string) {
  return `<div style="font-family:system-ui,Arial,sans-serif;max-width:560px;margin:auto;color:#1f2937;line-height:1.5">
  ${body}
  <p style="color:#6b7280;font-size:13px;margin-top:32px">${esc(agency)}</p></div>`;
}

function button(href: string, label: string) {
  return `<p><a href="${href}" style="display:inline-block;background:#111827;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${esc(label)}</a></p>`;
}

export const templates = {
  proposal(agency: string, clientName: string, title: string, url: string) {
    return {
      subject: `Proposal: ${title}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>Here's our proposal for <b>${esc(title)}</b>. You can review the scope and pricing, and accept it online.</p>
        ${button(url, "Review & accept proposal")}`),
    };
  },
  invoice(agency: string, clientName: string, number: string, totalPaise: number, due: string | null, viewUrl: string, payUrl: string | null) {
    return {
      subject: `Invoice ${number} – ${inr(totalPaise)}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>Invoice <b>${esc(number)}</b> for <b>${inr(totalPaise)}</b> is ready${due ? `, due ${fmtDate(due)}` : ""}.</p>
        ${payUrl ? button(payUrl, "Pay now (UPI / card / netbanking)") : ""}
        <p><a href="${viewUrl}">View / download invoice</a></p>`),
    };
  },
  receipt(agency: string, clientName: string, number: string, totalPaise: number, viewUrl: string) {
    return {
      subject: `Payment received – ${number}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>Thanks! We've received <b>${inr(totalPaise)}</b> against invoice <b>${esc(number)}</b>.</p>
        <p><a href="${viewUrl}">View / download tax invoice</a></p>`),
    };
  },
  reminder(agency: string, clientName: string, number: string, totalPaise: number, due: string | null, overdueDays: number, payUrl: string | null, viewUrl: string) {
    const when = overdueDays > 0 ? `was due ${overdueDays} day${overdueDays === 1 ? "" : "s"} ago` : `is due ${fmtDate(due)}`;
    return {
      subject: `${overdueDays > 0 ? "Overdue" : "Reminder"}: invoice ${number} – ${inr(totalPaise)}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>A friendly reminder that invoice <b>${esc(number)}</b> for <b>${inr(totalPaise)}</b> ${when}.</p>
        ${payUrl ? button(payUrl, "Pay now") : ""}
        <p><a href="${viewUrl}">View invoice</a></p>`),
    };
  },
  autopay(agency: string, clientName: string, description: string, monthlyPaise: number, months: number, url: string) {
    return {
      subject: `Set up monthly autopay – ${description}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>Thanks for accepting! Your retainer <b>${esc(description)}</b> is <b>${inr(monthlyPaise)}/month</b> (incl. GST) for ${months} months.</p>
        <p>Please approve autopay once using UPI, card or bank mandate. You'll get a GST invoice by email after each charge.</p>
        ${button(url, "Set up autopay")}`),
    };
  },
  internalAlert(agency: string, text: string) {
    return { subject: `[Billing] ${text}`, html: layout(agency, `<p>${esc(text)}</p>`) };
  },
};
