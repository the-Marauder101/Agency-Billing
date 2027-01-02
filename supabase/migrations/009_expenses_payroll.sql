-- Expenses, repeating costs and payroll, for the P&L and reports.
-- Safe to run more than once, and safe to run before the matching app version is deployed.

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
