import "server-only";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

/** Server-side Supabase client with the service-role key. Never import in client components. */
export function db(): SupabaseClient {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
    client = createClient(url, key, { auth: { persistSession: false } });
  }
  return client;
}

/** Throws on a Supabase error so callers can't silently ignore it. */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  if (res.data === null) throw new Error(`${what}: not found`);
  return res.data;
}

export type Agency = {
  legal_name: string; gstin: string | null; pan: string | null; state_code: string;
  address: string | null; email: string | null; phone: string | null; invoice_prefix: string;
  default_sac: string; gst_rate: number; payment_terms_days: number; bank_details: string | null;
  upi_id: string | null; upi_payee_name: string | null; lut_number: string | null;
};
export type Client = {
  id: string; name: string; company: string | null; email: string | null; phone: string | null;
  status: "active" | "inactive"; notes: string | null;
  gstin: string | null; state_code: string; address: string | null;
  razorpay_customer_id: string | null; va_id: string | null; va_account_number: string | null;
  va_ifsc: string | null; va_bank_name: string | null; va_vpa: string | null;
};
export type ProposalItem = {
  id: string; proposal_id: string; kind: "retainer" | "milestone"; description: string;
  amount_paise: number; sac_code: string | null; months: number | null;
  due_on_accept: boolean; due_date: string | null; billed: boolean; position: number;
};
export type Invoice = {
  id: string; number: string | null; token: string; client_id: string; proposal_item_id: string | null;
  subscription_id: string | null; period_label: string | null; issue_date: string; due_date: string | null;
  place_of_supply: string | null; subtotal_paise: number; cgst_paise: number; sgst_paise: number;
  igst_paise: number; total_paise: number; amount_paid_paise: number; status: "draft" | "issued" | "paid" | "overdue" | "cancelled";
  client_service_id: string | null;
  razorpay_payment_link_id: string | null; payment_link_url: string | null;
  razorpay_payment_id: string | null; payment_method: string | null;
  payment_reference: string | null; paid_at: string | null; reminders_sent: number;
  last_reminder_at: string | null; created_at: string;
  autocharge_on: string | null; autocharge_status: "scheduled" | "processing" | "failed" | null;
  razorpay_order_id: string | null; notes: string | null;
};
export type Mandate = {
  id: string; client_id: string; token: string; method: "emandate" | "card" | null;
  status: "requested" | "link_sent" | "pending" | "active" | "rejected" | "cancelled" | "paused" | "expired";
  max_amount_paise: number; razorpay_customer_id: string | null; razorpay_auth_link_id: string | null;
  auth_url: string | null; razorpay_token_id: string | null; card_last4: string | null; bank_name: string | null;
  activated_at: string | null; created_at: string;
};

export async function getAgency(): Promise<Agency> {
  return must(await db().from("agency_settings").select("*").eq("id", 1).single(), "agency settings");
}

export type BillingCycle = "monthly" | "quarterly" | "one_off";
export type Service = {
  id: string; name: string; description: string | null; default_price_paise: number;
  billing_cycle: BillingCycle; sac_code: string | null; active: boolean;
};
export type ClientService = {
  id: string; client_id: string; service_id: string; price_paise: number; billing_cycle: BillingCycle;
  status: "active" | "paused" | "ended"; start_date: string | null; last_billed_period: string | null; notes: string | null;
};
export type InvoiceLine = { id?: string; description: string; sac_code: string | null; amount_paise: number; quantity?: number; service_id?: string | null; position?: number };
export type InvoicePayment = { id: string; invoice_id: string; amount_paise: number; method: string; reference: string | null; paid_at: string };
export type TeamMember = { id: string; login_id: string; name: string; active: boolean; last_login_at: string | null };

export type ExpenseCategory = { id: string; name: string; is_cost: boolean; active: boolean };
export type RecurringExpense = {
  id: string; category_id: string; vendor: string; description: string | null; amount_paise: number; gst_paise: number;
  client_id: string | null; every_months: 1 | 3 | 12; day_of_month: number; start_period: string; end_period: string | null;
  auto_paid: boolean; active: boolean; posted_through: string | null;
};
export type Expense = {
  id: string; spent_on: string; category_id: string; vendor: string; description: string | null; amount_paise: number; gst_paise: number;
  client_id: string | null; paid_on: string | null; method: string | null; reference: string | null; recurring_id: string | null; period: string | null;
};
export type Employee = { id: string; name: string; role: string | null; monthly_paise: number; joined_on: string | null; left_on: string | null };
export type PayrollEntry = {
  id: string; employee_id: string; period: string; salary_paise: number; bonus_paise: number; deductions_paise: number; employer_paise: number;
  paid_on: string | null; method: string | null; reference: string | null; notes: string | null;
};

/** Every row of a query, past Supabase's 1,000-row limit. `page` must order by something unique. */
export async function fetchAll<T>(what: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await page(from, from + 999);
    if (res.error) throw new Error(`${what}: ${res.error.message}`);
    const batch = (res.data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < 1000) return rows;
  }
}
