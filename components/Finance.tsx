import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import type { ExpenseCategory } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { addMonths, periodLabel } from "@/lib/period";

/** Salaries and profit are for the main admin only, until team roles exist. Call first on every page here. */
export async function ownerOnly() {
  if (!(await currentUser())?.owner) redirect("/");
}

export function Field({ label, help, wide, id, children }: { label: string; help?: string; wide?: boolean; id: string; children: ReactNode }) {
  return <div style={wide ? { gridColumn: "1 / -1" } : undefined}><label htmlFor={id}>{label}</label>{children}{help && <p className="help">{help}</p>}</div>;
}

/** A saved amount for an input. 0 shows as empty unless `zero`, for fields that can't be left empty. */
export const rupees = (paise: number | undefined, zero = false) => (paise || (zero && paise === 0) ? String(paise / 100) : "");

export const METHODS = ["bank transfer", "upi", "card", "auto-debit", "cash", "cheque", "other"];
export function MethodSelect({ id, value }: { id: string; value?: string | null }) {
  return <select id={id} name="method" defaultValue={value ?? ""}><option value="">Not set</option>{METHODS.map((m) => <option key={m} value={m}>{m === "upi" ? "UPI" : m[0].toUpperCase() + m.slice(1)}</option>)}</select>;
}

export function MonthPicker({ month, href }: { month: string; href: (m: string) => string }) {
  return (
    <div className="row">
      <Link className="btn secondary sm" aria-label={`Go to ${periodLabel(addMonths(month, -1))}`} href={href(addMonths(month, -1))}>←</Link>
      <b style={{ minWidth: 130, textAlign: "center" }}>{periodLabel(month)}</b>
      <Link className="btn secondary sm" aria-label={`Go to ${periodLabel(addMonths(month, 1))}`} href={href(addMonths(month, 1))}>→</Link>
    </div>
  );
}

export type ClientOption = { id: string; name: string; company: string | null };
type Cost = { category_id: string; vendor: string; description: string | null; amount_paise: number; gst_paise: number; client_id: string | null };

/** Fields shared by a one-time expense and a repeating cost. */
export function CostFields({ c, categories, clients }: { c?: Cost; categories: ExpenseCategory[]; clients: ClientOption[] }) {
  return (
    <>
      <Field id="vendor" label="Paid to *"><input id="vendor" name="vendor" defaultValue={c?.vendor} required maxLength={200} /></Field>
      <Field id="category_id" label="Category *">
        <select id="category_id" name="category_id" defaultValue={c?.category_id ?? ""} required>
          <option value="" disabled>Choose…</option>
          {categories.filter((k) => k.active || k.id === c?.category_id).map((k) => <option key={k.id} value={k.id}>{k.name}{k.is_cost ? "" : " (not a cost)"}</option>)}
        </select>
      </Field>
      <Field id="amount" label="Total amount, GST included (₹) *"><input id="amount" name="amount" inputMode="decimal" defaultValue={rupees(c?.amount_paise, true)} required /></Field>
      <Field id="gst" label="GST you will claim back (₹)" help="Leave empty if the bill has no GST or you don't claim it."><input id="gst" name="gst" inputMode="decimal" defaultValue={rupees(c?.gst_paise)} /></Field>
      <Field id="client_id" label="Spent for a client">
        <select id="client_id" name="client_id" defaultValue={c?.client_id ?? ""}>
          <option value="">No, a general cost</option>
          {clients.map((k) => <option key={k.id} value={k.id}>{k.company || k.name}</option>)}
        </select>
      </Field>
      <Field id="description" label="Details"><input id="description" name="description" defaultValue={c?.description ?? ""} maxLength={500} /></Field>
    </>
  );
}

export function ExpenseTabs({ on }: { on: "list" | "unpaid" | "recurring" | "categories" }) {
  const tabs = [["list", "By month", "/expenses"], ["unpaid", "To pay", "/expenses?view=unpaid"], ["recurring", "Repeating", "/expenses/recurring"], ["categories", "Categories", "/expenses/categories"]] as const;
  return <div className="tabs">{tabs.map(([k, label, href]) => <Link key={k} href={href} className={on === k ? "on" : ""}>{label}</Link>)}</div>;
}
export function PayrollTabs({ on }: { on: "month" | "people" }) {
  return <div className="tabs"><Link href="/payroll" className={on === "month" ? "on" : ""}>By month</Link><Link href="/payroll/people" className={on === "people" ? "on" : ""}>People</Link></div>;
}
