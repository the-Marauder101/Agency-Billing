-- Agency billing schema. Run once in Supabase -> SQL Editor.
-- All money is stored in paise (integer). ₹1,000.00 = 100000.

create extension if not exists pgcrypto;

-- One row: your agency's details, printed on every invoice.
create table if not exists agency_settings (
  id int primary key default 1 check (id = 1),
  legal_name text not null default 'Your Agency Pvt Ltd',
  gstin text,                       -- leave empty if not GST-registered
  pan text,
  state_code text not null default '33',  -- 33 = Tamil Nadu
  address text,
  email text,
  phone text,
  invoice_prefix text not null default 'INV',
  default_sac text not null default '998361',
  gst_rate numeric not null default 18,
  payment_terms_days int not null default 7,
  bank_details text,                -- optional, printed for NEFT payers
  upi_id text,                      -- optional, e.g. youragency@hdfcbank: invoices show a UPI QR
  upi_payee_name text,
  updated_at timestamptz default now()
);
insert into agency_settings (id) values (1) on conflict do nothing;

create table if not exists clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,               -- contact person
  company text,
  email text not null,
  phone text,                       -- +91XXXXXXXXXX, used for Razorpay SMS
  gstin text,
  state_code text not null default '33',
  address text,
  -- Razorpay Smart Collect: the client's own bank account + UPI ID for paying you
  razorpay_customer_id text,
  va_id text unique,
  va_account_number text,
  va_ifsc text,
  va_bank_name text,
  va_vpa text,
  created_at timestamptz default now()
);

create table if not exists proposals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete restrict,
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  title text not null,
  scope text,
  terms text,
  status text not null default 'draft' check (status in ('draft','sent','accepted','declined')),
  sent_at timestamptz,
  accepted_at timestamptz,
  accepted_name text,
  accepted_ip text,
  accepted_user_agent text,
  created_at timestamptz default now()
);

-- Each line is either a monthly retainer or a one-off milestone.
create table if not exists proposal_items (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references proposals(id) on delete cascade,
  kind text not null check (kind in ('retainer','milestone')),
  description text not null,
  amount_paise bigint not null check (amount_paise > 0),  -- before GST
  sac_code text,
  months int,                        -- retainer: number of monthly charges
  due_on_accept boolean default false, -- milestone: bill as soon as accepted
  due_date date,                     -- milestone: bill on this date
  billed boolean default false,      -- milestone already invoiced
  position int default 0
);

create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  proposal_item_id uuid references proposal_items(id),
  razorpay_plan_id text,
  razorpay_subscription_id text unique,
  short_url text,                    -- link the client opens to set up autopay
  status text not null default 'created',
  base_paise bigint not null,        -- per month before GST
  created_at timestamptz default now()
);

create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  number text unique,                -- e.g. INV/26-27/0001
  token text not null unique default encode(gen_random_bytes(18), 'hex'),
  client_id uuid not null references clients(id),
  proposal_item_id uuid references proposal_items(id),
  subscription_id uuid references subscriptions(id),
  period_label text,                 -- e.g. "Dec 2026" for retainers
  issue_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  due_date date,
  place_of_supply text,
  subtotal_paise bigint not null,
  cgst_paise bigint not null default 0,
  sgst_paise bigint not null default 0,
  igst_paise bigint not null default 0,
  total_paise bigint not null,
  status text not null default 'issued' check (status in ('issued','paid','overdue','cancelled')),
  razorpay_payment_link_id text unique,
  payment_link_url text,
  razorpay_payment_id text unique,
  payment_method text,               -- razorpay | upi | neft | imps | rtgs | cheque | cash | other
  payment_reference text unique,     -- UTR / cheque no. for payments outside Razorpay
  paid_at timestamptz,
  reminders_sent int not null default 0,
  last_reminder_at timestamptz,
  created_at timestamptz default now()
);

create table if not exists invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  description text not null,
  sac_code text,
  amount_paise bigint not null
);

-- Money that arrived (Smart Collect) but couldn't be matched to one invoice. Applied on /reconcile.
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

-- Webhook de-duplication + audit trail.
create table if not exists webhook_events (
  id text primary key,               -- x-razorpay-event-id
  event text not null,
  payload jsonb not null,
  received_at timestamptz default now()
);

-- Gap-free invoice numbering per Indian financial year (Apr–Mar),
-- as GST rules require. Returns e.g. 'INV/26-27/0007'.
create table if not exists invoice_counters (
  fy text primary key,
  last_seq int not null default 0
);

create or replace function next_invoice_number(p_date date default (now() at time zone 'Asia/Kolkata')::date)
returns text language plpgsql as $$
declare
  y int := extract(year from p_date);
  v_fy text;
  v_seq int;
  v_prefix text;
begin
  if extract(month from p_date) < 4 then y := y - 1; end if;
  v_fy := lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0');
  insert into invoice_counters as c (fy, last_seq) values (v_fy, 1)
    on conflict on constraint invoice_counters_pkey do update set last_seq = c.last_seq + 1
    returning c.last_seq into v_seq;
  select invoice_prefix into v_prefix from agency_settings where id = 1;
  return v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 4, '0');
end $$;

create index if not exists invoices_status_idx on invoices (status, due_date);
create index if not exists proposal_items_due_idx on proposal_items (kind, billed, due_date);

-- Lock everything down: the app talks to the DB only with the service-role key
-- from the server, so no browser access is needed.
alter table agency_settings enable row level security;
alter table clients enable row level security;
alter table proposals enable row level security;
alter table proposal_items enable row level security;
alter table subscriptions enable row level security;
alter table invoices enable row level security;
alter table invoice_lines enable row level security;
alter table webhook_events enable row level security;
alter table invoice_counters enable row level security;
alter table unmatched_credits enable row level security;

-- ---------- Payment method on file, standalone invoices, proposal reminders ----------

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

-- ---------- Services, client services, draft invoices ----------

create table if not exists services (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  default_price_paise bigint not null default 0 check (default_price_paise >= 0),  -- before GST
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','quarterly','one_off')),
  sac_code text,
  active boolean not null default true,
  created_at timestamptz default now()
);
alter table services enable row level security;
insert into services (name, description, default_price_paise, billing_cycle)
values ('Social Media Management - SARA Framework', 'Social media management using the SARA Framework', 3000000, 'monthly')
on conflict (name) do nothing;

create table if not exists client_services (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id) on delete cascade,
  service_id uuid not null references services(id),
  price_paise bigint not null check (price_paise >= 0),      -- this client's price, before GST
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly','quarterly','one_off')),
  status text not null default 'active' check (status in ('active','paused','ended')),
  start_date date,                                           -- first month billed; quarterly bills every 3rd month from here
  last_billed_period text,                                   -- e.g. '2026-12'; stops "Bill this month" doubling up
  notes text,
  created_at timestamptz default now()
);
create index if not exists client_services_client_idx on client_services (client_id);
alter table client_services enable row level security;

alter table clients alter column email drop not null;
alter table clients add column if not exists status text not null default 'active';
alter table clients add column if not exists notes text;
do $$ begin
  alter table clients add constraint clients_status_check check (status in ('active','inactive'));
exception when duplicate_object then null; end $$;

-- Draft invoices: no number until issued (numbers stay gap-free), editable, never emailed.
alter table invoices drop constraint if exists invoices_status_check;
alter table invoices add constraint invoices_status_check check (status in ('draft','issued','paid','overdue','cancelled'));
alter table invoices add column if not exists client_service_id uuid references client_services(id);
alter table invoice_lines add column if not exists service_id uuid references services(id);
alter table invoice_lines add column if not exists position int not null default 0;

-- ---------- Part payments, export clients, quantities ----------

alter table agency_settings add column if not exists lut_number text;       -- GST Letter of Undertaking, printed on export invoices
alter table invoice_lines add column if not exists quantity numeric not null default 1 check (quantity > 0);

alter table invoices add column if not exists amount_paid_paise bigint not null default 0;

-- One row per receipt against an invoice. TDS a client deducts is a row with method 'tds'.
create table if not exists invoice_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  method text not null,
  reference text unique,              -- UTR / cheque no.
  razorpay_payment_id text unique,
  paid_at timestamptz not null default now(),
  created_at timestamptz default now()
);
create index if not exists invoice_payments_invoice_idx on invoice_payments (invoice_id, paid_at);
create index if not exists invoice_payments_paid_at_idx on invoice_payments (paid_at);
alter table invoice_payments enable row level security;

-- Invoices already marked paid: one full payment each.
insert into invoice_payments (invoice_id, amount_paise, method, reference, razorpay_payment_id, paid_at)
select id, total_paise, coalesce(payment_method, 'other'), payment_reference, razorpay_payment_id, coalesce(paid_at, created_at)
from invoices i
where status = 'paid' and total_paise > 0
  and not exists (select 1 from invoice_payments p where p.invoice_id = i.id);
update invoices set amount_paid_paise = total_paise where status = 'paid' and amount_paid_paise <> total_paise;

/*
  Records one payment under a row lock, so two at once can't overpay an invoice.
  p_amount null = whatever is still owed. The invoice becomes 'paid' only when nothing is left.
  Returns no row when the invoice isn't open or the reference / Razorpay payment was already used.
*/
create or replace function record_invoice_payment(
  p_invoice uuid, p_amount bigint, p_method text, p_reference text, p_paid_at timestamptz, p_razorpay_payment_id text
) returns setof invoices language plpgsql as $$
declare
  inv invoices;
  v_due bigint;
  v_amount bigint;
begin
  select * into inv from invoices where id = p_invoice for update;
  if not found or inv.status not in ('issued', 'overdue') then return; end if;
  if p_reference is not null and (
    exists (select 1 from invoice_payments where reference = p_reference)
    or exists (select 1 from invoices where payment_reference = p_reference)) then return; end if;
  if p_razorpay_payment_id is not null
    and exists (select 1 from invoice_payments where razorpay_payment_id = p_razorpay_payment_id) then return; end if;

  v_due := inv.total_paise - inv.amount_paid_paise;
  v_amount := coalesce(p_amount, v_due);
  if v_amount <= 0 or v_amount > v_due then
    raise exception 'Amount must be more than zero and no more than the balance due';
  end if;

  insert into invoice_payments (invoice_id, amount_paise, method, reference, razorpay_payment_id, paid_at)
  values (p_invoice, v_amount, p_method, p_reference, p_razorpay_payment_id, p_paid_at);

  if v_amount = v_due then
    return query update invoices set
      amount_paid_paise = total_paise, status = 'paid', paid_at = p_paid_at, payment_method = p_method,
      payment_reference = p_reference, razorpay_payment_id = coalesce(p_razorpay_payment_id, 'manual:' || p_invoice::text)
      where id = p_invoice returning *;
  else
    return query update invoices set amount_paid_paise = amount_paid_paise + v_amount
      where id = p_invoice returning *;
  end if;
end $$;
revoke execute on function record_invoice_payment(uuid, bigint, text, text, timestamptz, text) from public;
do $$ begin
  revoke execute on function record_invoice_payment(uuid, bigint, text, text, timestamptz, text) from anon, authenticated;
  grant execute on function record_invoice_payment(uuid, bigint, text, text, timestamptz, text) to service_role;
exception when undefined_object then null; end $$;

-- Continue numbering from invoices raised elsewhere (Settings -> Next invoice number). Only ever moves forward.
create or replace function set_next_invoice_seq(p_next int) returns int language plpgsql as $$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  y int := extract(year from d);
  v_seq int;
begin
  if p_next < 1 then raise exception 'Next invoice number must be 1 or more'; end if;
  if extract(month from d) < 4 then y := y - 1; end if;
  insert into invoice_counters as c (fy, last_seq)
    values (lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0'), p_next - 1)
    on conflict on constraint invoice_counters_pkey do update set last_seq = greatest(c.last_seq, excluded.last_seq)
    returning c.last_seq into v_seq;
  return v_seq + 1;
end $$;
revoke execute on function set_next_invoice_seq(int) from public;
do $$ begin
  revoke execute on function set_next_invoice_seq(int) from anon, authenticated;
  grant execute on function set_next_invoice_seq(int) to service_role;
exception when undefined_object then null; end $$;

-- Team logins. The main admin (ADMIN_PASSWORD) is not in here, so it works even if this table doesn't.
create table if not exists app_users (
  id uuid primary key default gen_random_uuid(),
  login_id text not null unique check (login_id = lower(login_id)),
  name text not null,
  password_hash text not null,                -- scrypt, see lib/password.ts
  active boolean not null default true,
  session_version int not null default 1,     -- raised to sign the person out everywhere
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);
alter table app_users enable row level security;

-- ---------- Expenses, repeating costs, payroll ----------

-- Periods are months written 'YYYY-MM'. Money is paise.
create table if not exists expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_cost boolean not null default true,                          -- false = money moved, not spent: GST paid over, loans, transfers
  active boolean not null default true,
  created_at timestamptz not null default now()
);
-- Starter list, only for an empty table, so renamed ones don't come back.
insert into expense_categories (name, is_cost)
select n, n not in ('GST paid', 'Loans & transfers') from unnest(array[
  'Rent & utilities', 'Software & subscriptions', 'Advertising spend', 'Freelancers & contractors', 'Internet & phone',
  'Travel', 'Office & supplies', 'Professional fees', 'Bank & payment charges', 'Taxes & government fees', 'Other',
  'GST paid', 'Loans & transfers'
]) n where not exists (select 1 from expense_categories);

-- A cost that comes back every month, quarter or year. The daily job adds each one to expenses on its date.
create table if not exists recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references expense_categories(id),
  vendor text not null,
  description text,
  amount_paise bigint not null check (amount_paise >= 0),         -- total, GST included; 0 = on the list, nothing added
  gst_paise bigint not null default 0 check (gst_paise >= 0 and gst_paise <= amount_paise),
  client_id uuid references clients(id) on delete set null,
  every_months int not null default 1 check (every_months in (1, 3, 12)),
  day_of_month int not null default 1 check (day_of_month between 1 and 31),  -- past the month's end = its last day
  start_period text not null check (start_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  end_period text check (end_period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  auto_paid boolean not null default false,                       -- auto-debited: recorded as already paid
  active boolean not null default true,
  posted_through text,                                            -- last month handled; deleted entries don't come back
  created_at timestamptz not null default now()
);

create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null,                                         -- bill date
  category_id uuid not null references expense_categories(id),
  vendor text not null,
  description text,
  amount_paise bigint not null check (amount_paise > 0),          -- total, GST included
  gst_paise bigint not null default 0 check (gst_paise >= 0 and gst_paise <= amount_paise),  -- input credit to claim; not a cost
  client_id uuid references clients(id) on delete set null,       -- set when spent for one client
  paid_on date,                                                   -- null = still to pay
  method text,
  reference text,
  recurring_id uuid references recurring_expenses(id) on delete set null,
  period text,                                                    -- month a repeating cost was added for
  created_at timestamptz not null default now(),
  unique (recurring_id, period)
);
create index if not exists expenses_spent_on_idx on expenses (spent_on);
create index if not exists expenses_paid_on_idx on expenses (paid_on);

create table if not exists employees (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text,
  monthly_paise bigint not null check (monthly_paise >= 0),       -- gross salary per month
  joined_on date,
  left_on date,                                                   -- last working day
  created_at timestamptz not null default now(),
  check (left_on is null or joined_on is null or left_on >= joined_on)
);

-- One person's pay for one month. Cost = salary + bonus + employer share; take-home = salary + bonus - deductions.
create table if not exists payroll_entries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete restrict,
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  salary_paise bigint not null check (salary_paise >= 0),
  bonus_paise bigint not null default 0 check (bonus_paise >= 0),
  deductions_paise bigint not null default 0 check (deductions_paise >= 0),   -- TDS, PF, professional tax, advances
  employer_paise bigint not null default 0 check (employer_paise >= 0),       -- employer's PF / ESI
  paid_on date,
  method text,
  reference text,
  notes text,
  created_at timestamptz not null default now(),
  unique (employee_id, period),
  check (deductions_paise <= salary_paise + bonus_paise)
);
create index if not exists payroll_entries_period_idx on payroll_entries (period);

alter table expense_categories enable row level security;
alter table recurring_expenses enable row level security;
alter table expenses enable row level security;
alter table employees enable row level security;
alter table payroll_entries enable row level security;
