import "server-only";
import { inr, fmtDate } from "./money";

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sendEmail(to: string | null | undefined, subject: string, html: string): Promise<void> {
  if (!to) {
    console.warn(`[email skipped: client has no email] subject=${subject}`);
    return;
  }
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
  receipt(agency: string, clientName: string, number: string, totalPaise: number, viewUrl: string, balancePaise = 0) {
    return {
      subject: `Payment received – ${number}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>Thanks! We've received <b>${inr(totalPaise)}</b> against invoice <b>${esc(number)}</b>.${balancePaise > 0 ? ` The balance due is <b>${inr(balancePaise)}</b>.` : ""}</p>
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
  proposalReminder(agency: string, clientName: string, title: string, url: string, daysSinceSent: number) {
    return {
      subject: `Reminder: proposal – ${title}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>Just following up on our proposal for <b>${esc(title)}</b>, sent ${daysSinceSent} days ago.
        You can review it and accept online in a minute. Happy to answer any questions.</p>
        ${button(url, "Review & accept proposal")}`),
    };
  },
  paymentMethodRequest(agency: string, clientName: string, url: string, maxPaise: number) {
    return {
      subject: `Set up automatic payments with ${agency}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>To make future invoices hassle-free, please authorise automatic payments once, using a
        bank mandate (netbanking or debit card) or a card. You approve a limit of up to <b>${inr(maxPaise)}</b> per payment.</p>
        <p>We'll always email you the invoice and the amount at least 24 hours before any payment is collected.</p>
        ${button(url, "Set up automatic payments")}`),
    };
  },
  preDebitNotice(agency: string, clientName: string, number: string, totalPaise: number, chargeOn: string, method: string, viewUrl: string, payUrl: string | null) {
    return {
      subject: `Upcoming payment: ${inr(totalPaise)} for invoice ${number} on ${fmtDate(chargeOn)}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>As per your automatic payment authorisation, <b>${inr(totalPaise)}</b> for invoice <b>${esc(number)}</b>
        will be collected from your ${esc(method)} on or after <b>${fmtDate(chargeOn)}</b>.</p>
        <p><a href="${viewUrl}">View invoice</a></p>
        ${payUrl ? `<p style="font-size:14px;color:#6b7280">Prefer to pay another way before then? <a href="${payUrl}">Pay now</a> and we won't collect it automatically.</p>` : ""}`),
    };
  },
  autochargeFailed(agency: string, clientName: string, number: string, totalPaise: number, payUrl: string | null, viewUrl: string) {
    return {
      subject: `Payment didn't go through – invoice ${number}`,
      html: layout(agency, `<p>Hi ${esc(clientName)},</p>
        <p>We tried to collect <b>${inr(totalPaise)}</b> for invoice <b>${esc(number)}</b> using your saved payment method, but it didn't go through.</p>
        ${payUrl ? button(payUrl, "Pay now (UPI / card / netbanking)") : ""}
        <p><a href="${viewUrl}">View invoice</a></p>`),
    };
  },
  internalAlert(agency: string, text: string) {
    return { subject: `[Billing] ${text}`, html: layout(agency, `<p>${esc(text)}</p>`) };
  },
};
