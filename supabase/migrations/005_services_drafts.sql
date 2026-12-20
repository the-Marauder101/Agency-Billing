-- Service catalogue, per-client services (what each client is on, at what price),
-- draft invoices you can edit before issuing, and clients without an email yet.
-- Safe to run more than once.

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
