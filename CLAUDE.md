# Notes for Claude Code

Single-agency billing app for an Indian marketing agency (Ignition-style). See README.md for the product flow.

## Architecture
- Next.js 15 App Router, TypeScript, no UI library (plain CSS in app/globals.css).
- Supabase used **only server-side** with the service-role key (`lib/db.ts`). RLS is on with no policies, so the browser can't touch the DB.
- Razorpay via raw REST (`lib/razorpay.ts`), no SDK. All money is integer **paise**.
- Business logic lives in `lib/billing.ts` (accept proposal, issue milestone, start retainer, webhook handlers, daily job).
- Admin mutations are server actions in `lib/actions.ts`; every one calls `requireAdmin()` first – keep it that way, because server actions can be POSTed from public pages.
- Auth: signed cookies (`lib/auth.ts`, `lib/session.ts`, `middleware.ts`). The main admin is `ADMIN_PASSWORD` (login ID `admin`, no DB row, so it can't be locked out). Team members are `app_users` rows, looked up on every request; raising `session_version` signs one out. Public routes are listed in `middleware.ts`.
- There are no roles yet: every member has full access except `/team`, `/expenses`, `/payroll` and `/reports`, whose actions call `requireOwner()` (which calls `requireAdmin()`).
- Public pages: `/p/[token]` proposal, `/i/[token]` invoice (print to PDF), `/pm/[token]` save a payment method.
- UI: `components/Shell.tsx` (sidebar, `PageHeader`, `Pill`, `Flash`) + tokens/components in `app/globals.css`.
- Look: VBOG branding (`components/Brand.tsx`, `.app, .auth` overrides in `globals.css`) is for the admin side only. Client-facing pages carry the agency's own name and the neutral style.

## Invariants
- Invoice numbers come only from the `next_invoice_number()` Postgres function (gap-free per FY), assigned when an invoice is issued. Never delete an issued invoice; drafts (`status='draft'`, no number) are editable and deletable.
- Clients may have no email (imported); `sendEmail` skips a null address, so nothing is sent to them.
- `client_services` holds each client's price per service; "Draft this month's bills" (`draftThisMonth`) creates drafts once per period via `last_billed_period`.
- Milestones are billed exactly once: `issueMilestone` claims the row with `billed=false → true` before creating the invoice.
- Retainer invoices are created on `subscription.charged`, deduped by `razorpay_payment_id`.
- Webhooks are deduped by `x-razorpay-event-id` in `webhook_events`; on failure the row is deleted so Razorpay retries.
- Dates are India time (`todayIST()`).
- Every payment outside a payment link (manual, statement CSV, Smart Collect) goes through `recordOfflinePayment` in `lib/billing.ts`: it refuses an already-paid invoice and a UTR (`payment_reference`, unique) already used.
- Receipts live in `invoice_payments` (TDS is a row with method `tds`), written only by the `record_invoice_payment()` Postgres function, which locks the invoice. Anything asking a client for money uses `balanceOf(inv)`, never `total_paise`.
- State code `96` (`EXPORT_STATE`) means a client outside India: 0% GST, no Razorpay link or UPI QR.
- Smart Collect is behind `RAZORPAY_SMART_COLLECT=on`; unmatched credits go to `unmatched_credits` and are applied on `/reconcile`.
- Saved payment methods (`payment_mandates`): charges go only through `scheduleAutocharge` → daily `runAutocharges`, which emails the pre-debit notice ≥24h ahead (RBI) and claims `scheduled → processing` before charging. Never charge a token directly.
- Expenses, payroll and reports are main admin only (`requireOwner()`, `ownerOnly()` on pages, a check in `/api/reports`), because they show salaries and profit.
- P&L (`lib/reports.ts`): revenue is before GST, either by `issue_date` ("when invoiced") or by receipt ("when paid", TDS included, each receipt's pre-GST share). Claimable GST and categories with `is_cost = false` (GST paid, loans, transfers) are never costs.
- Repeating costs are posted once per period by `postRecurringExpenses` (daily job); `posted_through` only moves forward, so a deleted entry stays deleted.
- The repo may be public: never put real salaries, expenses or names in code, migrations or PR text.
- Schema changes: edit `supabase/schema.sql` **and** add a file in `supabase/migrations/`.

## Commands
- `npm run dev`, `npm run build`, `npm run typecheck`
- Run the daily job locally: `curl -H "Authorization: Bearer $CRON_SECRET" localhost:3000/api/cron/billing`
- Test webhooks locally with a tunnel (e.g. `npx ngrok http 3000`) and point a Razorpay test webhook at it.

## Backlog
See "Known gaps" in README.md (credit notes, foreign-currency invoices, Tally export, WhatsApp reminders).
