import Shell, { PageHeader, Flash } from "@/components/Shell";
import { ExpenseTabs, Field, ownerOnly } from "@/components/Finance";
import { db, must, type ExpenseCategory } from "@/lib/db";
import { saveCategory } from "@/lib/finance-actions";

export const dynamic = "force-dynamic";

export default async function Categories({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string }> }) {
  await ownerOnly();
  const { msg, error } = await searchParams;
  const rows = must(await db().from("expense_categories").select("id, name, is_cost, active").order("active", { ascending: false }).order("name"), "categories") as ExpenseCategory[];
  return (
    <Shell>
      <PageHeader title="Expenses" sub="Each category that is a cost is a line in the profit and loss report." />
      <Flash msg={msg} error={error} />
      <ExpenseTabs on="categories" />
      <div className="split">
        <div className="card">
          {rows.map((c) => (
            <form key={`${c.id}-${c.name}-${c.active}-${c.is_cost}`} action={saveCategory} className="row" style={{ flexWrap: "nowrap", marginBottom: 8 }}>
              <input type="hidden" name="id" value={c.id} />
              <input name="name" aria-label="Category name" defaultValue={c.name} required maxLength={80} />
              <label className="check" style={{ margin: 0, whiteSpace: "nowrap" }}><input type="checkbox" name="is_cost" defaultChecked={c.is_cost} /> Is a cost</label>
              <label className="check" style={{ margin: 0, whiteSpace: "nowrap" }}><input type="checkbox" name="active" defaultChecked={c.active} /> In use</label>
              <button className="secondary sm">Save</button>
            </form>
          ))}
          <p className="help">Untick “Is a cost” for money that moves without being spent, such as GST paid to the government, loan repayments and transfers between your own accounts. It is listed in Expenses but doesn’t lower profit.</p>
          <p className="help">Untick “In use” to hide a category from new expenses. Past expenses keep it.</p>
        </div>
        <div className="card">
          <h3>Add a category</h3>
          <form action={saveCategory}>
            <Field id="name" label="Name *"><input id="name" name="name" required maxLength={80} /></Field>
            <label className="check"><input type="checkbox" name="is_cost" defaultChecked /> Is a cost, so it lowers profit</label>
            <div className="form-actions"><button>Add category</button></div>
          </form>
        </div>
      </div>
    </Shell>
  );
}
