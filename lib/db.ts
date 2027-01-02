import "server-only";
import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { DB_SCHEMA } from "./schema";

let client: SupabaseClient | null = null;

/** Server-side Supabase client with the service-role key. Never import in client components. */
export function db(): SupabaseClient {
  if (!client) {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set");
    // The schema is only known at runtime, so the client is typed as the default one.
    client = createClient(url, key, { auth: { persistSession: false }, db: { schema: DB_SCHEMA } }) as unknown as SupabaseClient;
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
  address: string | null; email: string | null; phone: string | null;
  default_sac: string; gst_rate: number; payment_terms_days: number; bank_details: string | null;
  upi_id: string | null; upi_payee_name: string | null; lut_number: string | null;
  razorpay_enabled: boolean; recurring_mode: "manual" | "draft" | "send"; billing_day: number; reminder_days: number[];
  invoice_number_format: string; invoice_number_pad: number;
  invoice_style: "plain" | "branded"; brand_color: string; logo: string | null; signatory: string | null;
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
  razorpay_order_id: string | null; notes: string | null; emailed_at: string | null;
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
  id: string; client_id: string; service_id: string | null; description: string | null; sac_code: string | null; end_date: string | null; proposal_item_id: string | null; price_paise: number; billing_cycle: BillingCycle;
  status: "active" | "paused" | "ended"; start_date: string | null; last_billed_period: string | null; notes: string | null;
};
export type InvoiceLine = { id?: string; description: string; sac_code: string | null; amount_paise: number; quantity?: number; service_id?: string | null; position?: number };
export type InvoicePayment = { id: string; invoice_id: string; amount_paise: number; method: string; reference: string | null; paid_at: string };
export type TeamMember = { id: string; login_id: string; name: string; active: boolean; last_login_at: string | null };
