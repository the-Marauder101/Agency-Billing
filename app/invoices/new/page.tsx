import Link from "next/link";
import Shell, { PageHeader } from "@/components/Shell";
import LinesEditor from "@/components/LinesEditor";
import { createStandaloneInvoiceAction } from "@/lib/actions";
import { editorData, peekInvoiceNumber } from "@/lib/invoice-ui";

export const dynamic = "force-dynamic";

/** One-off invoice outside a proposal. Save as a draft, or issue and send now. */
export default async function NewInvoice({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const { client } = await searchParams;
  const d = await editorData();
  if (!d.clients.length) return <Shell><PageHeader title="New invoice" /><div className="card">Add a client first. <Link href="/clients">Go to clients →</Link></div></Shell>;
  // Prefill the client's own service price when a client is chosen in the URL.
  const own = d.clientPrices.filter((p) => p.client_id === client);
  const initial = own.map((p) => {
    const s = d.services.find((x) => x.id === p.service_id);
    return { service_id: p.service_id ?? "", description: p.description || s?.name || "", amount: String(p.price_paise / 100), sac_code: p.sac_code ?? s?.sac_code ?? "" };
  });

  return (
    <Shell>
      <PageHeader crumb={<Link href="/invoices">← Invoices</Link>} title="New invoice" sub={<>{d.gstRate ? "GST is added automatically. " : ""}If issued now it will be <b>{await peekInvoiceNumber(d.agency)}</b> (<Link href="/settings#numbers">change</Link>). Drafts aren&apos;t numbered or sent until you issue them.</>} />
      <form action={createStandaloneInvoiceAction}>
        <div className="card">
          <div className="grid">
            <div><label>Client *</label>
              <select name="client_id" defaultValue={client} required>
                {d.clients.map((c) => <option key={c.id} value={c.id}>{c.company || c.name}{!c.email ? " (no email)" : ""}{d.onFile.has(c.id) ? " · payment method on file" : ""}</option>)}
              </select>
              {!client && <p className="help">Tip: start from a client&apos;s page to prefill their price.</p>}
            </div>
            <div><label>Due in (days)</label><input name="due_days" type="number" min={0} defaultValue={d.agency.payment_terms_days} /></div>
          </div>
        </div>
        <div className="card">
          <h3>Lines</h3>
          <LinesEditor key={client ?? "none"} initial={initial} services={d.services} gstRate={d.gstRate} />
          <label>Note on invoice (optional)</label><textarea name="notes" rows={2} placeholder="e.g. For the month of January 2027" />
        </div>
        <div className="card">
          {d.razorpay ? <>
          <label style={{ marginTop: 0 }}>When issued, collect payment by</label>
          <select name="collect" defaultValue="request">
            <option value="request">Payment request: email with a pay link (UPI / card / netbanking)</option>
            <option value="autocharge">Charge the saved payment method (client notified, charged in 2 days)</option>
            <option value="none">Just email the invoice (bank transfer / UPI QR)</option>
          </select>
          </> : <p className="muted" style={{ margin: 0 }}>The client is emailed the invoice with your UPI ID and bank details.</p>}
          <div className="form-actions">
            <button name="intent" value="draft" className="secondary">Save as draft</button>
            <button name="intent" value="send">Issue &amp; send now</button>
          </div>
        </div>
      </form>
    </Shell>
  );
}
