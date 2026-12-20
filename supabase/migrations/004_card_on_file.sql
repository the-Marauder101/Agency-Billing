-- Payment method on file (Razorpay recurring: bank e-mandate or card), standalone invoices
-- charged to it, and automatic proposal reminders. Safe to run more than once.

create table if not exists payment_mandates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  token text not null unique default encode(gen_random_bytes(18), 'hex'),  -- public /pm/<token> link
  method text check (method in ('emandate','card')),                       -- chosen by the client
  status text not null default 'requested'
    check (status in ('requested','link_sent','pending','active','rejected','cancelled','paused','expired')),
  max_amount_paise bigint not null,               -- per-debit ceiling the client approves
  razorpay_customer_id text,
  razorpay_auth_link_id text unique,              -- registration link (an inv_... id)
  auth_url text,
  razorpay_token_id text unique,                  -- token_... used for later charges
  card_last4 text,
  bank_name text,
  activated_at timestamptz,
  created_at timestamptz default now()
);
create index if not exists payment_mandates_client_idx on payment_mandates (client_id, created_at desc);
alter table payment_mandates enable row level security;

alter table proposals add column if not exists collect_payment_method boolean not null default true;
alter table proposals add column if not exists reminders_sent int not null default 0;
alter table proposals add column if not exists last_reminder_at timestamptz;

alter table invoices add column if not exists autocharge_on date;            -- charge the saved method on/after this date
alter table invoices add column if not exists autocharge_status text
  check (autocharge_status in ('scheduled','processing','failed'));
alter table invoices add column if not exists razorpay_order_id text unique;  -- order used for the recurring charge
alter table invoices add column if not exists notes text;                     -- printed on standalone invoices
