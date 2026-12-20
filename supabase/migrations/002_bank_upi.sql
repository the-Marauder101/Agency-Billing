-- Bank transfer / UPI payments without Razorpay. Safe to run more than once.
alter table agency_settings add column if not exists upi_id text;          -- e.g. youragency@hdfcbank
alter table agency_settings add column if not exists upi_payee_name text;  -- name shown in the payer's UPI app

alter table invoices add column if not exists payment_method text;     -- razorpay | upi | neft | imps | rtgs | cheque | cash | other
alter table invoices add column if not exists payment_reference text;  -- UTR / cheque no. for payments outside Razorpay
create unique index if not exists invoices_payment_reference_key on invoices (payment_reference) where payment_reference is not null;

-- Razorpay Smart Collect: one permanent bank account + UPI ID per client.
alter table clients add column if not exists razorpay_customer_id text;
alter table clients add column if not exists va_id text unique;            -- Razorpay virtual account id (va_...)
alter table clients add column if not exists va_account_number text;
alter table clients add column if not exists va_ifsc text;
alter table clients add column if not exists va_bank_name text;
alter table clients add column if not exists va_vpa text;

-- Money that arrived but couldn't be matched to exactly one invoice. Apply it on /reconcile.
create table if not exists unmatched_credits (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references clients(id),
  razorpay_payment_id text unique,
  amount_paise bigint not null,
  method text,
  reference text,
  payer text,
  received_at timestamptz not null default now(),
  applied_invoice_id uuid references invoices(id),
  created_at timestamptz default now()
);
alter table unmatched_credits enable row level security;
