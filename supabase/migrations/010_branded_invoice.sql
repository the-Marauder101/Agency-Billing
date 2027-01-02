-- Branded invoice layout: logo, colour and signatory, chosen per business in Settings. Safe to run more than once.
alter table agency_settings add column if not exists invoice_style text not null default 'plain';
alter table agency_settings add column if not exists brand_color text not null default '#4f46e5';
alter table agency_settings add column if not exists logo text;        -- small PNG/JPEG as a data: URL
alter table agency_settings add column if not exists signatory text;
do $$ begin
  alter table agency_settings add constraint agency_invoice_style_check check (invoice_style in ('plain','branded'));
exception when duplicate_object then null; end $$;
