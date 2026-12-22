-- Part payments and TDS, export (outside India) clients, quantities on invoice lines.
-- Safe to run more than once, and safe to run before the matching app version is deployed.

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
