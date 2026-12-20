import { db, getAgency, type Mandate } from "@/lib/db";
import { inr } from "@/lib/money";

export const dynamic = "force-dynamic";

/** Public page where a client chooses how to authorise automatic payments. */
export default async function SavePaymentMethod({ params, searchParams }: {
  params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const m = (await db().from("payment_mandates").select("*, clients(name, company)").eq("token", token).maybeSingle()).data as
    (Mandate & { clients: { name: string; company: string | null } }) | null;
  if (!m) return <div className="doc">This link isn&apos;t valid any more.</div>;
  const agency = await getAgency();
  const done = m.status === "active" || m.status === "pending";

  return (
    <div className="public"><div className="doc">
      <p className="muted">{agency.legal_name}</p>
      <h1>Set up automatic payments</h1>
      <p>For <b>{m.clients.company || m.clients.name}</b>. Authorise once, and future invoices from {agency.legal_name} are collected automatically.</p>
      <ul style={{ fontSize: 14 }}>
        <li>You approve a limit of up to <b>{inr(m.max_amount_paise)}</b> per payment. Nothing is charged now.</li>
        <li>We email you the invoice and amount at least 24 hours before every payment.</li>
        <li>You can cancel the authorisation any time through your bank or by writing to us.</li>
      </ul>
      {done ? (
        <p className="success">{m.status === "active" ? "All set. Your payment method is active." : "Thanks! Your bank is confirming the mandate, which usually takes 1–3 working days."}</p>
      ) : (
        <>
          {error && <p className="error">{error}</p>}
          <div className="grid" style={{ marginTop: 16 }}>
            <form action={`/api/pm/${token}`} method="post" className="card">
              <input type="hidden" name="method" value="emandate" />
              <h3 style={{ marginTop: 0 }}>Bank account (e-mandate)</h3>
              <p className="muted" style={{ fontSize: 14 }}>Authorise with netbanking or your debit card. Best for larger amounts. Your bank confirms it in 1–3 working days.</p>
              <button>Use my bank account</button>
            </form>
            <form action={`/api/pm/${token}`} method="post" className="card">
              <input type="hidden" name="method" value="card" />
              <h3 style={{ marginTop: 0 }}>Credit or debit card</h3>
              <p className="muted" style={{ fontSize: 14 }}>Active immediately (₹1 authorisation). Under RBI rules, your bank may ask you to approve payments above ₹15,000.</p>
              <button className="secondary">Use a card</button>
            </form>
          </div>
        </>
      )}
      <p className="muted" style={{ fontSize: 12, marginTop: 24 }}>Payments are processed securely by Razorpay. We never see or store your card or bank login details.</p>
    </div></div>
  );
}
