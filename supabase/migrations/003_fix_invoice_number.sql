-- Fix: "column reference fy is ambiguous" made every invoice fail. Safe to run more than once.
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
