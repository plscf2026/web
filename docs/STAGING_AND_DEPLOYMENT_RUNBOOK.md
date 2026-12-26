# Staging, Reconciliation & Production Rollout Runbook

**Branch:** `feat/venue-registration-finance-integration` (branched cleanly from `main` at `0570c18`; `main` untouched)
**Status:** Code, additive SQL migrations, rollback script, and unit/build checks prepared locally. **Not deployed to production** per instruction.

---

## 1. Environment & Access Requirements (Why Live Staging/DB Checks Were Blocked Locally)

During preparation in this workspace, the following environment constraints prevented running live database/staging checks directly:

| Resource | Project Identifier | Current Local Status | Access Needed for Staging Execution |
|---|---|---|---|
| **Supabase CLI Auth** | `hnthoszbkhvygoowtvau` | Not logged in (`supabase projects list` returned `NO_SUPABASE_LOGIN`) | `SUPABASE_ACCESS_TOKEN` or interactive `supabase login` on an authenticated operator workstation |
| **PostgreSQL Direct Connection / Staging Branch** | Target staging DB (`staging` / Supabase Branch) | No local PostgreSQL (`NO_LOCAL_POSTGRES`), no Docker (`docker not found`), no local Supabase (`NO_LOCAL_SUPABASE`), sandbox offline | A **staging Supabase project** (or Supabase Preview Branch / anonymized `pg_dump` restore into isolated PostgreSQL 15+) + staging `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and staging `DATABASE_URL` |
| **Edge Function Deploy & Secrets** | `supabase/functions/verify-payment` | Local TypeScript validated (`npm run lint`); Deno Edge runtime deployment requires Supabase CLI + project secrets | Staging Supabase secrets: `PAYSTATION_ENV=sandbox`, `PAYSTATION_MERCHANT_ID`, `PAYSTATION_PASSWORD`, `PAYMENT_SIGNING_SECRET`, `APP_ALLOWED_ORIGINS` (staging Vercel preview origin), `PAYSTATION_ALLOW_PAYMENT_FINALIZATION=true` (staging only) |
| **Hosting Preview Deploy** | Vercel project `plscf65` (`prj_10rV0ugjdqDlsO7L4FjtFViqI8JE`) | Not deployed from feature branch | Push feature branch `feat/venue-registration-finance-integration` OR trigger a **Vercel Preview Deployment** pointed exclusively at the **staging Supabase URL/keys** (never production keys during staging tests!) |

> [!CAUTION]
> **Do not run staging tests against production Supabase credentials (`hnthoszbkhvygoowtvau`) or production PayStation credentials (`PAYSTATION_ENV=production`).** Always bind staging Vercel previews strictly to isolated staging Supabase + PayStation sandbox secrets.

---

## 2. Staging Options

### Option A: Supabase Branching / Dedicated Staging Project + Vercel Preview (Recommended)
1. Create a Supabase staging branch (or dedicated staging Supabase project) seeded from an **anonymized** schema + data backup of production (`hnthoszbkhvygoowtvau`).
2. Link CLI to the staging project and verify backup before migrating:
   ```bash
   supabase link --project-ref <STAGING_PROJECT_REF>
   pg_dump "$STAGING_DB_URL" --format=custom --file=staging_pre_migration.dump
   ```
3. Apply the three additive migrations in timestamp order:
   - `supabase/migrations/20270603000000_venue_desk_guardian_paystation_finance_integration.sql`
   - `supabase/migrations/20270603010000_central_finance_venue_metrics_and_drilldown.sql`
   - `supabase/migrations/20270604000000_reconcile_venue_desk_historical_finances.sql`
4. Deploy the updated `verify-payment` Edge Function to staging:
   ```bash
   supabase functions deploy verify-payment --project-ref <STAGING_PROJECT_REF>
   ```
5. Create a Vercel Preview Deployment for `feat/venue-registration-finance-integration` configured with **Preview-scoped** environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_PAYSTATION_ENV=sandbox`).

### Option B: Local Docker Supabase Stack (`supabase start`)
On a machine with Docker Desktop installed:
1. Run `supabase start`
2. Run `supabase db reset` (applies the entire `supabase/migrations/` chain end-to-end against local Postgres 15)
3. Serve Edge Functions locally (`supabase functions serve verify-payment --env-file .env.local`) and Vite (`npm run dev`).

---

## 3. Historical Reconciliation Execution Protocol (Read-Only First)

After applying migrations to staging (or later to production during release window):

1. **Always run read-only preview first** (as Super Admin):
   ```sql
   SELECT public.rpc_finance_preview_manual_reconciliation();
   ```
   Inspect:
   - `approvedManualCash.missingHcsCount` & `missingHcsAmount`
   - `openingCashBalance` & `existingCashAdjustmentNet` (verify whether missing Cash entries were ALREADY compensated via opening cash or manual adjustments!)
   - `misclassifiedNonPaystation` (`directBkashCount`, `bankTransferCount`)
   - `quarantinedExceptions` (records requiring manual Super Admin decision; never auto-guessed)

2. **Reclassify unambiguous Direct bKash & Bank Transfer rows (zero cash balance mutation):**
   ```sql
   SELECT public.rpc_finance_apply_manual_reconciliation(false, false);
   ```

3. **Backfill missing Hand Cash `HCS-*` + `CASH_RECEIVED` ONLY after confirming no compensating opening-balance/adjustment overlap:**
   ```sql
   SELECT public.rpc_finance_apply_manual_reconciliation(false, true);
   ```

4. **Prove idempotency (run a second time and verify `cashPostedCount = 0`):**
   ```sql
   SELECT public.rpc_finance_apply_manual_reconciliation(false, true);
   ```

---

## 4. Mandatory Staging Verification Checklist

Before merging `feat/venue-registration-finance-integration` into `main`:
- [ ] **Custom Principal:** Former Student ৳1,200, Former ৳2,000, Current ৳350, Guardian ৳800; confirm ৳0 / negative / invalid rejected cleanly.
- [ ] **Guardian Workflow:** Lookup existing Former & Current student Reg #; verify ineligible student blocked; verify duplicate guardian blocked; verify pending Guardian visible in All Bookings Register & searchable by Student Reg #; verify Guardian excluded from T-shirt eligibility.
- [ ] **Hand Cash Separation Rule:** Approve Hand Cash registration ৳2,000; confirm `Available Cash Balance` increases by ৳2,000 automatically via `HCS-*` + `CASH_RECEIVED`, `+ Manual Registration Collection` shows +৳2,000, and **Main/Online `Registration Payment` total does NOT include ৳2,000** (`Pending Gateway Settlement` unchanged, `Other Income` unchanged).
- [ ] **Direct bKash & Bank Transfer:** Verify Direct bKash appears under `Registration Payment` → `Venue Direct bKash` and updates `Direct bKash Wallet`, not `Pending Settlement` or `Available Bank`; verify Bank Transfer credits `Available Bank Balance` ONLY after `Verify Bank Receipt`.
- [ ] **PayStation Venue Checkout:** Complete sandbox checkout with custom principal (e.g. ৳1,200 + 2% = ৳1,224); verify server IPN/callback finalizes order, prevents manual fake approval before payment, and records separate gateway charge.
- [ ] **Clickable Drill-Downs:** Click `Registration Payment` and `+ Manual Registration Collection`; verify filters, search, pagination, CSV export, and that `Filtered Total` equals visible rows sum.
- [ ] **RBAC Lockdown:** Confirm `admin` role receives `UNAUTHORIZED_FINANCIAL_APPROVAL` if attempting `rpc_approve_manual_registration(..., p_approve_payment => true)` directly via PostgREST, while `registration_only` (`p_approve_payment => false`) preserves `payment_status = 'pending'`.

---

## 5. Emergency Rollback Procedure

- **Application Rollback:** Redeploy prior Vercel production deployment (no database changes needed for UI revert; old UI remains backward compatible).
- **Database Rollback (Non-Destructive):** Execute `supabase/rollback/20270603000000_rollback.sql` followed by re-applying only the prior function definitions listed in that file's comments from `main` commit `0570c18`. **Never** drop tables or truncate live registrations, guardians, PayStation orders, or `finance_hand_cash_collections`.
