-- Invoicing without Razorpay: number format, recurring bills, reminder schedule. Run once.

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
drop function if exists set_next_invoice_seq(int);
