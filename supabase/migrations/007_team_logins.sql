-- Team logins: one ID and password per person.
-- Safe to run more than once, and safe to run before the matching app version is deployed.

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
