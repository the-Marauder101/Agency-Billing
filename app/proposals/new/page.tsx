import Link from "next/link";
import Shell, { PageHeader } from "@/components/Shell";
import ItemsEditor from "@/components/ItemsEditor";
import { db, getAgency } from "@/lib/db";
import { razorpayOn } from "@/lib/razorpay";
import { createProposal } from "@/lib/actions";

export const dynamic = "force-dynamic";

const defaultTerms = (autopay: boolean) => `1. Retainers are billed monthly in advance${autopay ? " via autopay" : ""} until the agreed term ends. Either party may end the engagement with 30 days' written notice.
2. One-off invoices are payable within the stated due date.
3. Ad spend, if any, is paid by the client directly to the platform and is not included above.
4. All amounts are exclusive of GST, which is added at the applicable rate.`;

export default async function NewProposal() {
  const { data: clients } = await db().from("clients").select("id, name, company").order("company");
  const razorpay = razorpayOn(await getAgency());
  if (!clients?.length) {
    return <Shell><PageHeader title="New proposal" /><div className="card">Add a client first. <Link href="/clients">Go to clients →</Link></div></Shell>;
  }
  return (
    <Shell>
      <PageHeader crumb={<Link href="/proposals">← Proposals</Link>} title="New proposal" sub={`Retainers become monthly ${razorpay ? "autopay" : "invoices"}; milestones are invoiced on acceptance or on a date.`} />
      <form action={createProposal} className="card">
        <div className="grid">
          <div><label>Client *</label>
            <select name="client_id" required>{clients.map((c) => <option key={c.id} value={c.id}>{c.company || c.name}</option>)}</select>
          </div>
          <div><label>Title *</label><input name="title" required placeholder="Digital marketing retainer 2027" /></div>
        </div>
        <label>Scope of work</label><textarea name="scope" rows={6} placeholder="What's included, deliverables, timelines…" />
        <h3 style={{ marginTop: 20 }}>Pricing</h3>
        <ItemsEditor />
        {razorpay && <label className="check" style={{ marginTop: 16 }}>
          <input type="checkbox" name="collect_payment_method" defaultChecked />
          On acceptance, ask the client to save a payment method (bank mandate or card) for future invoices
        </label>}
        <label>Terms</label><textarea name="terms" rows={6} defaultValue={defaultTerms(razorpay)} />
        <div className="form-actions"><button>Save proposal</button></div>
      </form>
    </Shell>
  );
}
