import Link from "next/link";
import Shell from "@/components/Shell";
import LinesEditor from "@/components/LinesEditor";
import { db, getAgency } from "@/lib/db";
import { createStandaloneInvoiceAction } from "@/lib/actions";

export const dynamic = "force-dynamic";

/** One-off invoice that isn't part of a proposal. */
export default async function NewInvoice({ searchParams }: { searchParams: Promise<{ client?: string }> }) {
  const { client } = await searchParams;
  const [{ data: clients }, { data: mandates }, agency] = await Promise.all([
    db().from("clients").select("id, name, company").order("company"),
    db().from("payment_mandates").select("client_id").eq("status", "active"),
    getAgency(),
  ]);
  if (!clients?.length) return <Shell><div className="card">Add a client first. <Link href="/clients">Go to clients →</Link></div></Shell>;
  const onFile = new Set((mandates ?? []).map((m) => m.client_id));

  return (
    <Shell>
      <form action={createStandaloneInvoiceAction} className="card">
        <h3 style={{ marginTop: 0 }}>New invoice</h3>
        <div className="grid">
          <div><label>Client *</label>
            <select name="client_id" defaultValue={client} required>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company || c.name}{onFile.has(c.id) ? " · payment method on file" : ""}</option>)}
            </select>
          </div>
          <div><label>Due in (days)</label><input name="due_days" type="number" min={0} defaultValue={agency.payment_terms_days} /></div>
        </div>
        <h4>Lines</h4>
        <LinesEditor />
        <label>Note on invoice (optional)</label><textarea name="notes" rows={2} />
        <label>How to collect</label>
        <select name="collect" defaultValue="request">
          <option value="request">Request payment: email the invoice with a pay link (UPI / card / netbanking)</option>
          <option value="autocharge">Charge the saved payment method (client is notified, charged in 2 days)</option>
          <option value="none">Just email the invoice (bank transfer / UPI QR only)</option>
        </select>
        <p className="muted" style={{ fontSize: 13 }}>GST is added automatically. The invoice is numbered and emailed as soon as you save, and the usual reminders apply.</p>
        <p><button>Create &amp; send invoice</button></p>
      </form>
    </Shell>
  );
}
