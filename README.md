# Agency Billing – an Ignition-style payment autopilot for Indian agencies

Proposal → client accepts online → billing runs on its own.

| Step | What happens automatically |
|---|---|
| You create a proposal | Scope, terms, monthly retainers and one-off milestones |
| Client opens the link and accepts | Name + tick box, timestamp, IP and browser recorded as e-acceptance |
| Milestone "on acceptance" | Invoice numbered and emailed with your UPI ID and bank details (plus a pay link if Razorpay is on) |
| Milestone "on a date" | Daily job issues the invoice on that date |
| Monthly retainer | Becomes a recurring service on the client, invoiced each month for the agreed number of months |
| Monthly retainer (Razorpay on) | Razorpay subscription created; client approves UPI Autopay / card / e-mandate once; charged every month |
| Every retainer charge | Paid GST tax invoice created and emailed as a receipt |
| Payment link paid | Invoice marked paid via webhook, receipt emailed |
| Unpaid invoices | Reminders with your UPI ID and bank details, by default 2 days before due, then 1, 7 and 14 days late (change the days in Settings); status → overdue; you're alerted after the last one |
| Failed / cancelled autopay | You get an email alert |
| Client pays by UPI QR / bank transfer | Every invoice shows a UPI QR and bank details. Upload your bank statement CSV on **Reconcile** to match them, including part payments and amounts short by TDS, or use **Mark paid** with the UTR |
| Part payment or TDS | **Record payment** takes any amount up to the balance; the pay link is replaced with one for what is left, and the invoice closes when nothing is owed |
| Payment method on file | Client saves a bank e-mandate or card once (on proposal acceptance, or when you click **Request payment method**); shows on the client row |
| Standalone invoice | **Invoices → New invoice**: send a payment request (pay link) or charge the saved method |
| Charge saved method | Client gets a pre-debit email at once; the daily job charges it 2 days later (RBI: ≥24h notice); failure → client gets a pay link, you get an alert |
| Services & prices | **Services** lists what you sell; each client has its own price per service on their page |
| Recurring invoices | From the billing day in Settings, the daily job drafts them for review, or issues and emails them. Clients with no email stay drafts |
| Invoice numbers | **Settings → Invoice numbers**: type the next number as it should print (`1`, `VBOG/26-27/0045`); the rest follow from it |
| Monthly billing by hand | **Draft this month's bills** creates a draft per active client service; edit, then **Issue & send** |
| Proposal not accepted | Reminders 3, 7 and 14 days after sending; you're alerted after the last |
| Team logins | **Team** (main admin only): give each person an ID and password, reset it, or remove their access, which signs them out at once |
| Smart Collect (optional) | Each client gets their own bank account no. + UPI ID from Razorpay; money paid there marks the matching invoice paid automatically |

Stack: Next.js 15 (App Router) on Vercel · Supabase Postgres · Razorpay · Resend (email).

> Why not Stripe? Stripe is invite-only for Indian businesses since May 2024, so this uses Razorpay.

---

## 1. Supabase (5 min)
1. Create a project at supabase.com (region: Mumbai).
2. SQL Editor → paste `supabase/schema.sql` → Run.
3. Project Settings → API → copy the **URL** and the **service_role** key.

## 2. Razorpay (optional)
Off by default: clients pay straight to your UPI ID or bank account. To use it, set the keys below and tick Razorpay in Settings → Getting paid. KYC can take a few days.
1. Sign up at razorpay.com and complete KYC (PAN, GST, bank account, website/business proof).
2. Ask Razorpay support to enable **Subscriptions** and **Payment Links** on your account if they aren't already.
3. Switch to **Test mode** first. Account & Settings → API Keys → generate `rzp_test_…` keys.
4. Webhooks (after you deploy, step 4): URL `https://YOUR-APP.vercel.app/api/webhooks/razorpay`, set a secret, and tick:
   `payment_link.paid`, `subscription.activated`, `subscription.charged`, `subscription.pending`,
   `subscription.halted`, `subscription.cancelled`, `subscription.completed`
   (+ `virtual_account.credited` if you use Smart Collect)
   (+ `payment.authorized`, `payment.captured`, `payment.failed`, `token.confirmed`, `token.rejected`,
   `token.cancelled`, `token.paused` for saved payment methods).
5. For saved payment methods, ask Razorpay support to enable **Recurring Payments** (e-mandate and cards) and **registration links**.

### Bank transfer & UPI without payment links
- **Free, works today:** Settings → add your business **UPI ID** (and bank details). Every unpaid invoice then shows a UPI QR with the amount and invoice number pre-filled. This money goes straight to your bank, not through Razorpay, so record it: **Reconcile** → upload the bank statement CSV → tick the suggested matches. Or **Invoices → Mark paid** with method + UTR.
- **Razorpay Smart Collect (auto-matching):** ask Razorpay support to enable *Smart Collect 2.0* (customer identifiers with bank account + VPA). Then set `RAZORPAY_SMART_COLLECT=on`, tick the `virtual_account.credited` webhook event, and on **Clients** press **Create** (new clients get one automatically when they accept a proposal). Payments into a client's account mark their oldest open invoice of exactly that amount paid; anything else (part-payment, TDS, several invoices at once) waits on **Reconcile** for you to apply. Razorpay charges a per-transaction fee for these; check your pricing.
- Existing database? Run the files in `supabase/migrations/` in order, once, in the SQL Editor.

## 3. Resend (email)
Sign up at resend.com, add and verify your domain (DNS records), create an API key.
Until it's set up, emails are skipped and logged instead – everything else still works.

## 4. Deploy to Vercel
```bash
npm install
cp .env.example .env.local   # fill in every value
npm run dev                  # http://localhost:3000
```
Push to GitHub → import into Vercel → add the same env vars → deploy.
`vercel.json` schedules the daily billing job at 09:00 IST.

## 5. First run (in test mode)
1. Log in with the ID `admin` and `ADMIN_PASSWORD` → **Settings**: legal name, GSTIN, state, address, billing email.
2. **Clients** → add yourself as a test client (use your own email).
3. **Proposals → New**: one ₹1,000/month retainer (2 months) + one ₹500 milestone "on acceptance". Save → **Email proposal**.
4. Open the email, accept. You should get an invoice email and an autopay email.
5. Pay both with Razorpay's test UPI/cards. Check **Invoices**: both paid, a retainer invoice created.
6. Trigger reminders manually: `curl -H "Authorization: Bearer $CRON_SECRET" https://YOUR-APP/api/cron/billing`

When it all works: swap to live Razorpay keys + a new live webhook secret, and redeploy.

---

## Adding another business
Every business runs this same code (`main`) with its own Vercel project, URL and database, so invoice numbers, GST, bank details, clients and logins never mix. Don't fork or copy the code: what differs between businesses belongs in Settings or an environment variable.

1. **Database:** create a new Supabase project and run `supabase/schema.sql` once. It already includes every migration.
   Or share an existing project: run the output of `scripts/business-sql.sh acme supabase/schema.sql` in the SQL Editor, add `acme` under Project Settings → API → Exposed schemas, and set `SUPABASE_SCHEMA=acme`. Each business has its own tables, but the service-role key and the project's limits are shared.
2. **Site:** in Vercel, add a new project from this same repository, named for the business (that gives the URL).
3. **Environment variables:** fill in everything in `.env.example` with values for this business only. Set `BUSINESS_NAME`, and generate a new `ADMIN_PASSWORD`, `SESSION_SECRET` and `CRON_SECRET`. Never point two sites at the same database and schema.
4. **Settings:** legal name, GSTIN, state, next invoice number, bank details, UPI ID and invoice design. Then add **Services** and each client's own price.

When the code changes, run the new file in `supabase/migrations/` on **every** business's database first (through `scripts/business-sql.sh <schema> <file>` for one in a shared project), then redeploy every project.

---

## Things to confirm with your CA
- **SAC code**: default is `998361` (advertising services) – change per service in Settings or per line item.
- **GST rate**: 18% default. Same state → CGST+SGST, other state → IGST. Leave GSTIN blank if unregistered.
- **Invoice numbers** are sequential and never reused, as GST requires. With the financial year in the format they restart at 1 each April; without it they never restart.

## Known gaps (good next tasks for Claude Code)
- **TDS certificates**: TDS is recorded per invoice (Record payment → TDS deducted), but not matched to Form 16A / 26AS.
- **Credit notes / cancelling an issued invoice** (GST needs a credit note, not deletion).
- **Foreign-currency invoices**: clients outside India are billed in INR at 0% GST (set their state to "Outside India (export)" and add your LUT number in Settings; confirm with your CA).
- **Autopay limits**: RBI caps automatic debits that don't need the client's extra approval. For large retainers, check Razorpay's current UPI/card limits or use bank e-mandate.
- Tally / Zoho Books export, WhatsApp reminders, roles for team logins (every member has full access today), PDF attachments in email.
- Accounting reconciliation against your bank: Razorpay settles to your bank account; download the settlement report from Razorpay, or add RazorpayX later.

## Security notes
- The Supabase service-role key and Razorpay secret live only in server env vars.
- Webhooks are verified with HMAC and de-duplicated; cron is protected by `CRON_SECRET`.
- Every admin server action re-checks the login cookie.
