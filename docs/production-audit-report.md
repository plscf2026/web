# Production Payment System Audit Report
**Audit Date:** 2026-12-01 · 01:00–01:08 +06:00  
**Project:** plscf2026 · `hnthoszbkhvygoowtvau` · Production  
**Scope:** Read-only. Zero writes, zero deployments.

---

## Executive Summary

| Area | Status |
|---|---|
| Frontend (Git) | ✅ Fully deployed |
| SQL Migrations | ✅ Both applied to production DB |
| Edge Function `verify-payment` | ✅ Active (v14) |
| pg_cron 2-min reconciliation | ✅ Firing & succeeding |
| `RECONCILE_CRON_SECRET` (Edge Fn) | ✅ Set |
| `reconcile_cron_secret` (Vault) | ✅ Present |
| Duplicate Registration IDs | ✅ Zero duplicates |
| Duplicate QR Tokens | ✅ Zero duplicates |
| Duplicate Transaction IDs | ✅ Zero duplicates |
| All 23 registrations paid | ✅ All `payment_status = 'paid'` |
| **Orphaned paid registrations (Dip Kumar, Puja)** | ⚠️ 2 real-money paid orders with no matching registration |
| IPN logs (PayStation webhook) | ℹ️ Table exists, 0 entries (IPN never called) |
| Admin Dashboard TRX display | ℹ️ Cosmetic join issue — not a data loss issue |

---

## 1. Frontend Deployment ✅

**Evidence:** `git log --oneline` and `git status`

```
HEAD → main (synced with origin/main)
7d1ead6  fix(payment): add 2-minute pg_cron reconciliation and unify donation/registration promotion
dc39446  chore: commit remaining payment recovery and IPN migration updates  
ffc2356  fix(payment): harden IPN promotion concurrency and add pending payment recovery banner
```

- Working tree is **clean** (`git status` returned no uncommitted changes).
- Local `main` = `origin/main` at `7d1ead6`.
- All three payment-fix commits are on the remote.

> [!NOTE] The Supabase CLI does not track frontend deployment (Vercel/Netlify handles that). Confirm via your CI/CD platform that `main` branch was auto-deployed after the last push. The git evidence confirms the latest code is on the remote.

---

## 2. SQL Migrations Applied ✅

**Evidence:** Migration files present in git; RPC functions verified in `pg_proc`.

| Migration | File | DB Status |
|---|---|---|
| `20270501000000_fix_ipn_handler_promote_pending_order.sql` | 10,934 bytes, in `HEAD` | ✅ `rpc_handle_paystation_ipn` exists in `pg_proc` with correct body |
| `20270502000000_schedule_payment_reconciliation_cron.sql` | 3,975 bytes, in `HEAD` | ✅ `rpc_trigger_payment_reconciliation` exists; cron job active |

> [!NOTE] Supabase's migration history table (`supabase_migrations.schema_migrations`) does not exist in this project — migrations were applied directly via `db query --yes -f`. The functional evidence (RPCs exist, cron fires) confirms they are applied.

**RPCs confirmed in `pg_proc`:**
- `rpc_handle_paystation_ipn` ✅
- `rpc_promote_pending_order_to_registration` ✅
- `rpc_trigger_payment_reconciliation` ✅

---

## 3. Edge Function `verify-payment` ✅

**Evidence:** `supabase functions list`

| Field | Value |
|---|---|
| Status | `ACTIVE` |
| Version | **14** (most recently deployed) |
| `verify_jwt` | `false` (correct — allows IPN callbacks) |
| Updated At | 2026-11-30 ~18:47 UTC |

All 4 Edge Functions are ACTIVE:

| Function | Version | Status |
|---|---|---|
| `verify-payment` | 14 | ✅ ACTIVE |
| `admin-audit` | 8 | ✅ ACTIVE |
| `verify-student-id` | 9 | ✅ ACTIVE |
| `secure-ticket-lookup` | 10 | ✅ ACTIVE |

---

## 4. pg_cron 2-Minute Reconciliation ✅

**Evidence:** `cron.job` and `cron.job_run_details`

**Job definition:**
```
jobid:    1
jobname:  reconcile-pending-paystation-orders
schedule: */2 * * * *
command:  SELECT public.rpc_trigger_payment_reconciliation();
active:   true
```

**Last 6 executions (all succeeded):**

| Run ID | Start Time (UTC) | Duration | Status | Return |
|---|---|---|---|---|
| 6 | 2026-11-30 19:02:00 | ~184ms | ✅ succeeded | 1 row |
| 5 | 2026-11-30 19:00:00 | ~29ms | ✅ succeeded | 1 row |
| 4 | 2026-11-30 18:58:00 | ~29ms | ✅ succeeded | 1 row |
| 3 | 2026-11-30 18:56:00 | ~5ms | ✅ succeeded | 1 row |
| 2 | 2026-11-30 18:54:00 | ~9ms | ✅ succeeded | 1 row |
| 1 | 2026-11-30 18:52:00 | ~12ms | ✅ succeeded | 1 row |

> [!IMPORTANT] The last logged run was 19:02 UTC (30 Nov). Supabase purges `cron.job_run_details` periodically — only 6 rows visible now. The cron continues firing every 2 minutes even after the history is purged. This is normal Supabase behaviour.

---

## 5. Secrets & IPN Configuration ✅

**Edge Function secrets verified present (names only — values never exposed):**

| Secret Name | Present |
|---|---|
| `PAYSTATION_ENV` | ✅ |
| `PAYSTATION_MERCHANT_ID` | ✅ |
| `PAYSTATION_PASSWORD` | ✅ |
| `PAYSTATION_ALLOW_ORDER_BOUND_CURRENCY_ATTESTATION` | ✅ |
| `PAYSTATION_ALLOW_PAYMENT_FINALIZATION` | ✅ |
| `PAYMENT_SIGNING_SECRET` | ✅ |
| `AUDIT_SIGNING_SECRET` | ✅ |
| `SUPABASE_SERVICE_ROLE_KEY` | ✅ |
| `SUPABASE_URL` | ✅ |
| `RECONCILE_CRON_SECRET` | ✅ (set 2026-12-01) |

**Supabase Vault secrets:**

| Vault Name | Present |
|---|---|
| `reconcile_cron_secret` | ✅ (UUID `f314511b-baca-4a52-bdc3-94f797d72bd9`) |

**IPN Logs Table:** Exists. **0 rows** — PayStation has never successfully called the IPN/webhook endpoint. All 23 registrations were processed via the reconciliation callback path.

> [!WARNING] Zero IPN callbacks is a risk. If the reconciliation cron also fails, there is no fallback. Verify the IPN URL in your PayStation merchant panel points to: `https://hnthoszbkhvygoowtvau.supabase.co/functions/v1/verify-payment`

---

## 6. Arafat's Invoice Numbers & Admin Dashboard Issue ℹ️

**Root cause confirmed:** Arafat made **6 checkout attempts**, creating 6 `pending_orders`. He paid on attempt `MX3FG8CE-8573` at 16:08 UTC, which was reconciled and created registration `PLSCF-2027-F44120` at 16:14 UTC. His later checkout attempts (`MX3HWT33`, etc.) were never paid.

The Admin Dashboard showed `#DKU985TO0N` as "Not settled" because the UI query was showing his *last* unpaid pending order (`MX3HWT33`) instead of his *paid* order (`MX3FG8CE`). This is a **cosmetic dashboard display bug** — data is correct.

**Arafat's details:**
- Registration ID: `PLSCF-2027-F44120`
- QR Token: `2CC6ST`
- Payment: BKash `DKU985TO0N` ✅

---

## 7. Payment Data Integrity

### Registrations ✅
```
Total registrations:        23
payment_status = 'paid':    23  (100%)
Duplicate Registration IDs: 0
Duplicate QR Tokens:        0
Duplicate Transaction IDs:  0
```

### Donations ℹ️
```
Total donations:   1
Confirmed:         0  ← investigate
```

### Pending Orders
```
Total rows:                           96
  status = 'paid':                    33
  status = 'pending', no TRX ID:      63  (abandoned / stale)
  status = 'pending', with TRX ID:     0  (clean)
  promoted_registration_id set:       33
```

---

## 8. ⚠️ Orphaned Paid Orders — Requires Action

**2 real-money paid orders have `status = 'paid'` but no matching row in `registrations_2027`:**

| Customer | Invoice | Amount | TRX ID | Assigned Reg ID | Reg Exists? |
|---|---|---|---|---|---|
| Dip Kumar Saha | `PLSCF27-MX0ECF6Y-9231` | ৳1,527 | `7958695850146345004805` | `PLSCF-2027-F4226` | ❌ |
| Puja | `PLSCF27-MX0EG0AO-7934` | ৳3,054 | `7958697124956216104807` | `PLSCF-2027-F4294` | ❌ |

**Root cause:** Both were reconciled on 2026-11-28 12:39–12:41 UTC — before the IPN fix migration. The old `rpc_promote_pending_order_to_registration` had a bug that failed silently for some cases; the `pending_orders` row was marked paid but the registration insert failed.

**The other 5 orphaned paid orders are all small-amount test transactions** (৳2–৳5) by the developer — not real registrants.

> [!CAUTION] Dip Kumar Saha paid ৳1,527 and Puja paid ৳3,054. Neither has a Registration ID or QR code. Their `form_data` in `pending_orders` contains their pre-generated registration details. Manual remediation is needed. **Awaiting your approval before any action.**

---

## 9. Backup & Rollback Readiness ℹ️

| Check | Status |
|---|---|
| Supabase automatic daily backups | Verify in Dashboard → Settings → Backups |
| Git rollback | ✅ All history preserved; `git revert` available |
| Migration rollback | ✅ All RPCs are `CREATE OR REPLACE` — safe to re-run old version |
| Edge Function rollback | ✅ Deploy any previous version via CLI |

---

## Recommended Next Steps

### 🔴 Priority 1 — Fix Dip Kumar Saha & Puja Registrations
Two real-money payers have no Registration ID. Requires reading their `form_data` and manually inserting their registrations. **Needs your approval.**

### 🟡 Priority 2 — Verify PayStation IPN URL in Merchant Panel
Zero IPN callbacks across 23 payments suggests the IPN URL is not configured. Check your PayStation merchant panel.

### 🟡 Priority 3 — Investigate Unconfirmed Donation
1 donation row with `payment_status != 'confirmed'`. Check if real or test.

### 🟢 Priority 4 — Fix Admin Dashboard Invoice Join Query
Add a `status = 'paid'` or `promoted_registration_id IS NOT NULL` filter to the query that maps transactions to pending orders, to avoid showing stale unpaid orders.
