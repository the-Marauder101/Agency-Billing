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
  invoice_prefix text not null default 'INV',  -- unused since invoice_number_format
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

-- next_invoice_number() is defined with the number format at the end of this file.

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

-- ---------- Razorpay switch, recurring bills, reminders, invoice numbers ----------

-- Razorpay is a switch in Settings now, off unless someone turns it on.
alter table agency_settings add column if not exists razorpay_enabled boolean not null default false;
-- What the daily job does with recurring bills: 'manual' nothing, 'draft' makes drafts, 'send' issues and emails them.
alter table agency_settings add column if not exists recurring_mode text not null default 'draft';
alter table agency_settings add column if not exists billing_day int not null default 1;
-- Days from the due date: -2 is two days before, 7 is a week late. Empty = no reminders.
alter table agency_settings add column if not exists reminder_days int[] not null default '{-2,1,7,14}';
do $$ begin
  alter table agency_settings add constraint agency_recurring_mode_check check (recurring_mode in ('manual','draft','send'));
  alter table agency_settings add constraint agency_billing_day_check check (billing_day between 1 and 28);
exception when duplicate_object then null; end $$;

-- Recurring lines can come from an accepted proposal (or be custom), so they don't need a catalogue service.
alter table client_services alter column service_id drop not null;
alter table client_services add column if not exists description text;       -- printed instead of the service name
alter table client_services add column if not exists sac_code text;
alter table client_services add column if not exists end_date date;          -- last month billed; empty = until stopped
alter table client_services add column if not exists proposal_item_id uuid unique references proposal_items(id);

alter table invoices add column if not exists emailed_at timestamptz;        -- last time the client was emailed this invoice

-- ---------- Invoice numbers ----------
-- {SEQ} = the running number, {FY} = 26-27, {FY4} = 2026-27. With a year in it the number restarts at 1 each April.
do $$ begin
  if not exists (select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'agency_settings' and column_name = 'invoice_number_format') then
    alter table agency_settings add column invoice_number_format text not null default 'INV/{FY}/{SEQ}';
    alter table agency_settings add column invoice_number_pad int not null default 4;
    update agency_settings set invoice_number_format = invoice_prefix || '/{FY}/{SEQ}';  -- replaces invoice_prefix
  end if;
end $$;

create or replace function invoice_fy(p_date date) returns text language sql immutable as $$
  select lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select extract(year from p_date)::int - (extract(month from p_date) < 4)::int as y) t
$$;

-- The format with the year filled in, {SEQ} left in place.
create or replace function invoice_number_template(p_format text, p_date date) returns text language sql immutable as $$
  select replace(replace(p_format, '{FY4}', (extract(year from p_date)::int - (extract(month from p_date) < 4)::int)::text
    || right(invoice_fy(p_date), 3)), '{FY}', invoice_fy(p_date))
$$;

-- Which counter a format uses: one per financial year, or one that never restarts.
create or replace function invoice_series(p_format text, p_date date) returns text language sql immutable as $$
  select case when p_format like '%{FY%' then invoice_fy(p_date) else 'all' end
$$;

create or replace function next_invoice_number(p_date date default (now() at time zone 'Asia/Kolkata')::date)
returns text language plpgsql as $$
declare
  a agency_settings;
  v_seq int;
begin
  select * into a from agency_settings where id = 1 for share;
  insert into invoice_counters as c (fy, last_seq) values (invoice_series(a.invoice_number_format, p_date), 1)
    on conflict on constraint invoice_counters_pkey do update set last_seq = c.last_seq + 1
    returning c.last_seq into v_seq;
  return replace(invoice_number_template(a.invoice_number_format, p_date), '{SEQ}',
    lpad(v_seq::text, greatest(a.invoice_number_pad, length(v_seq::text)), '0'));
end $$;

-- Sets the format and the next number. It can go back (even to 1) as long as no issued invoice
-- in the same format already has that number or a later one.
create or replace function set_invoice_numbering(p_format text, p_pad int, p_next int) returns void language plpgsql as $$
declare
  d date := (now() at time zone 'Asia/Kolkata')::date;
  t text := invoice_number_template(p_format, d);
  v_before text := split_part(t, '{SEQ}', 1);
  v_after text := split_part(t, '{SEQ}', 2);
  v_used int;
begin
  if p_next < 1 or p_pad not between 1 and 9 or p_format not like '%{SEQ}%' then
    raise exception 'Invalid invoice number';
  end if;
  perform 1 from agency_settings where id = 1 for update;
  select max(seq::int) into v_used from (
    select substr(number, length(v_before) + 1, length(number) - length(v_before) - length(v_after)) as seq
    from invoices
    where length(number) > length(v_before) + length(v_after)
      and left(number, length(v_before)) = v_before and right(number, length(v_after)) = v_after
  ) s where seq ~ '^\d{1,9}$';
  if v_used >= p_next then
    raise exception 'USED:%', v_used;
  end if;
  update agency_settings set invoice_number_format = p_format, invoice_number_pad = p_pad where id = 1;
  insert into invoice_counters as c (fy, last_seq) values (invoice_series(p_format, d), p_next - 1)
    on conflict on constraint invoice_counters_pkey do update set last_seq = excluded.last_seq;
end $$;
revoke execute on function set_invoice_numbering(text, int, int) from public;
do $$ begin
  revoke execute on function set_invoice_numbering(text, int, int) from anon, authenticated;
  grant execute on function set_invoice_numbering(text, int, int) to service_role;
exception when undefined_object then null; end $$;

-- ---------- Branded invoice layout ----------
alter table agency_settings add column if not exists invoice_style text not null default 'plain';
alter table agency_settings add column if not exists brand_color text not null default '#4f46e5';
alter table agency_settings add column if not exists logo text;        -- small PNG/JPEG as a data: URL
alter table agency_settings add column if not exists signatory text;
do $$ begin
  alter table agency_settings add constraint agency_invoice_style_check check (invoice_style in ('plain','branded'));
exception when duplicate_object then null; end $$;
