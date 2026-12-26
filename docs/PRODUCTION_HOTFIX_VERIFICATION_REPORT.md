# Production Hotfix Verification Report — Venue Registration & Central Finance Integration

**Project:** PLSCF 2027 — Police Lines School & College, Faridpur, Grand Reunion  
**Hotfix Timestamp:** `2026-12-26T23:57+06:00` (`Asia/Dhaka`)  
**Scope:** Remediation of all critical and high-severity issues identified in [POST_DEPLOYMENT_VERIFICATION_AUDIT.md](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/docs/POST_DEPLOYMENT_VERIFICATION_AUDIT.md)

---

## 1. Deployment Status & Production Identifiers

| Target | Identifier / Reference | Status |
|---|---|---|
| **Git Production Commit** | `6f8e9bc9a45dc10d0682f0157bb4a9d5ee09a033` (`main`) | Committed & Pushed |
| **Vercel Production Deploy** | `dpl_8utLotr7oPQBRG6RFzhj95ULxRux` (`prj_10rV0ugjdqDlsO7L4FjtFViqI8JE`) | `READY` (`target: production`, `aliasError: null`) |
| **Production URL & Asset** | https://www.plscf65.online (`assets/index-4oI7OZ1T.js`) | `HTTP 200` (`0.723s`) |
| **Supabase Project** | `hnthoszbkhvygoowtvau` (`plscf2026`, Postgres `17.11`) | Live |
| **Hotfix DB Migration** | [20270605000000_hotfix_audit_columns_reporting_and_guardian_rls.sql](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270605000000_hotfix_audit_columns_reporting_and_guardian_rls.sql) | Applied & Committed |
| **Rollback Migration** | [20270605000000_rollback.sql](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/rollback/20270605000000_rollback.sql) | Verified & Ready |
| **Edge Function** | `verify-payment` **v21** (`--no-verify-jwt`) | `ACTIVE` (`OPTIONS 204`, `0.603s`) |
| **Pre-Hotfix DB Backup** | `/Users/sagarkumarsaha/.gemini/antigravity/brain/b1ac3e65-8055-4f87-a74c-daf608e3bae9/scratch/backups/plscf_prod_pre_hotfix_20270605.dump` | Verified (`5.8M`, `2230` TOC entries via `pg_restore --list`) |

---

## 2. Fixes Implemented Across Phases 1–4

### PHASE 1 — Critical Database Audit Column Fixes
1. **`public.manual_registration_audit_logs` Fixed Across All Venue Desk RPCs:**
   - Replaced erroneous `(manual_registration_id, action_type, after_data)` inserts with actual live production columns `(registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data)` in:
     - `rpc_create_manual_registration`
     - `rpc_approve_manual_registration` (both Guardian and Student branches)
     - `rpc_approve_manual_financial`
     - `rpc_reject_manual_registration`
     - `rpc_reject_manual_financial`
   - Added `ALTER TABLE public.manual_registrations ADD COLUMN IF NOT EXISTS financial_rejection_reason TEXT` safety guard.
   - Updated `rpc_lookup_student_for_manual_guardian` so internal calls from Postgres console / SQL transactional verification alongside authenticated admins & `service_role` execute reliably without lowering external security.
2. **`public.finance_audit_logs` Fixed Across All Treasury & Reconciliation Functions:**
   - Replaced erroneous `after_data` inserts and supplied mandatory non-null `reason` across `(entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name)` in:
     - `fn_post_manual_financial_to_central_finance` (`MANUAL_CASH`, `MANUAL_BKASH`, `MANUAL_BANK`)
     - `rpc_manual_verify_bank_receipt`
     - `rpc_manual_record_refund`
     - `rpc_finance_apply_manual_reconciliation`
3. **Production Verification Query (`pg_proc` scan after commit):**
   - `bad_audit_refs` matching `manual_registration_audit_logs...manual_registration_id` or `finance_audit_logs...after_data` across all `public` functions returned **`0`**.

### PHASE 2 — Frontend Reliability (Fail-Closed RPC Persistence)
- Updated [manualRegistrationService.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts) with shared `executeAuthoritativeRpc()` helper so **every** RPC error (`error` object, rejected `success: false`, or thrown exception) aborts the mutation and returns `{ success: false, error }` **before** updating `localStorage` or `AppStore`:
  - `createManualRegistration` (no localStorage phantom rows written on DB failure)
  - `staffUpdateStudentDetails`
  - `verifyPaymentAndApproveRegistration`
  - `approveRegistration`
  - `rejectRegistration`
  - `approveFinancial`
  - `rejectFinancial`
  - `updateRegistrationDetails` (checks `.update(...)` error before mutating local caches)
  - `verifyBankReceipt`
  - `recordManualRefund`

### PHASE 3 — Authoritative Financial Reporting & Ledger Integration
Updated all three remaining Central Finance reporting/history RPCs in [20270605000000_hotfix_audit_columns_reporting_and_guardian_rls.sql](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270605000000_hotfix_audit_columns_reporting_and_guardian_rls.sql) to source registration collections from `v_finance_authoritative_reg_collections`:
1. **`rpc_finance_get_official_report_data(p_date_from, p_date_to, p_event_year)`:**
   - Separately computes `publicOnlineReg`, `venuePaystationReg`, `venueDirectBkashReg`, `venueVerifiedBankReg`, `venueUnverifiedBankReg`, and `manualRegistrationCollection` (`MANUAL_CASH`).
   - Ensures only PayStation inflows feed `gateway.onlineCollections` / `pendingGatewaySettlement`, while verified Direct Bank Transfers feed `bankAccount.verifiedDirectBankTransfer` -> `closingBank` and HCS Cash receipts feed `cashInHand` -> `closingCash`.
   - Zero double counting between `registrations_2027`, `guardian_registrations_2027`, and `manual_registrations`.
2. **`rpc_finance_get_revenue_source_details(p_source, p_limit, p_offset)`:**
   - Updated `ONLINE_REGISTRATION` (PayStation + Direct bKash + Verified Bank Transfer), `OFFLINE_REGISTRATION` (`MANUAL_CASH` + standalone unlinked HCS), `GATEWAY_CHARGES`, and `REFUNDS` (including manual refunds).
3. **`rpc_finance_get_account_history(p_bucket, p_filters)`:**
   - Added `DIRECT_BANK_REG` (`MANUAL_BANK` with `bank_receipt_verified = true`) to the `BANK` bucket and updated `PENDING_GATEWAY` to track both public online and `VENUE_PAYSTATION_REG` rows (never Direct bKash, unverified Bank, or Hand Cash).

### PHASE 4 — Guardian Table Security (`public.guardian_registrations_2027`)
- Dropped permissive legacy policies `guardian_reg_anon_all`, `guardian_reg_anon_read`, and `guardian_reg_auth_all`.
- Active policies confirmed in `pg_policies`:
  - `guardian_reg_2027_admin_staff_read` (`SELECT`, `authenticated`)
  - `guardian_reg_2027_admin_write` (`ALL`, `authenticated`)
  - `guardian_reg_2027_service_all` (`ALL`, `service_role`)
- Verified that public workflows (`rpc_get_financial_transparency_summary`, `verify-payment` Edge Function, `verify-student-id`, `secure-ticket-lookup`) remain operational via `service_role` / `SECURITY DEFINER`, while setting `ROLE anon` directly against `public.guardian_registrations_2027` yields **`0` rows** and blocks `INSERT` (`insufficient_privilege`), and denies direct access to `manual_registrations` and `finance_hand_cash_collections`.

---

## 3. Exact Verification & Test Results

### A. Automated Local Test Suite (`npm run lint && npm test && npm run build`)
- `tsc --noEmit`: exited **`0`** (zero type errors).
- `tsx --test src/utils/*.test.ts`: **`664 / 664` tests passed across `28` suites** (`0` failed, `0` cancelled, `0` skipped).
- Updated unit tests covering fail-closed DB RPC errors, zero `localStorage` phantom rows, BDT 1 Hand Cash accounting separation, and hotfix SQL invariants across [venueFinanceIntegration.test.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/venueFinanceIntegration.test.ts), [manualRegistrationAndApproval.test.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/manualRegistrationAndApproval.test.ts), [manualRegApprovalAndParentPass.test.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/manualRegApprovalAndParentPass.test.ts), and [manualWorkflowEnhancement.test.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/manualWorkflowEnhancement.test.ts).
- `vite build`: exited **`0`** (`built in 955ms`).

### B. Rolled-Back Live Production PostgreSQL Transaction Tests
Executed directly inside `BEGIN ... ROLLBACK` blocks against production Postgres `hnthoszbkhvygoowtvau` after applying `20270605000000`:

1. **BDT 1 Custom Hand Cash Lifecycle (`PLSCF-2027-TST1`):**
   - Pending state did **not** change `manualRegistrationCollection` or `availableCashBalance`.
   - `rpc_approve_manual_financial` succeeded and auto-posted to `finance_hand_cash_collections` (`CASH_REGISTRATION`), `finance_cash_transactions` (`CASH_RECEIVED`), and `finance_audit_logs` — increasing `availableCashBalance` (`12,000.00 -> 12,001.00`), `manualRegistrationCollection` (`1.00 -> 2.00`), and `totalRegistrationCollection` (`405,502.00 -> 405,503.00`), while leaving `publicOnlineReg` (`405,501.00`), `totalOnlineCollection` (`414,002.00`), and `pendingSettlement` (`136,669.18`) untouched.
   - Repeated `rpc_approve_manual_financial` call remained idempotent (zero double posting).
   - `rpc_approve_manual_registration` incremented `registrations_2027` (`387 -> 388`, `+1`) without double-counting registration collection.
2. **Direct bKash (`PLSCF-2027-TST2`, BDT 800):** Verified `venueDirectBkashReg = 800.00` and `directBkashWalletBalance = 800.00`, zero inflation of `pendingSettlement` or `availableBankBalance`.
3. **Current Student Custom Amount (`PLSCF-2027-TST3`, BDT 350) + Reject After Paid:** Verified `rpc_reject_manual_registration` preserved `financial_preserved = true` and `CASH` (`12,001 + 350 = 12,351.00`).
4. **Guardian Linking & Duplicate Block (`PLSCF-2027-TSTG`, BDT 600 linked to `PLSCF-2027-F82815`):** Verified `guardian_registrations_2027` incremented (`2 -> 3`), `CASH` reached `12,951.00`, and a second Guardian for the same student failed with `DUPLICATE_GUARDIAN`.
5. **PayStation `manual_venue` (`PLSCF-2027-TSTPS`, BDT 1,200 + 24 GW charge):** Verified manual financial approval failed with `PAYSTATION_UNVERIFIED`, while `rpc_promote_pending_order_to_registration` promoted cleanly (`venuePaystationReg = 1200.00`, `pendingSettlement = 136,669.18 + 1,200 = 137,869.18`).
6. **Verified Bank Transfer (`PLSCF-2027-TSTBNK`, BDT 1,500) + Cash Refund (`PLSCF-2027-TSTREF`, BDT 1):** Impersonated active `super_admin` JWT; verified `rpc_manual_verify_bank_receipt` incremented `venueVerifiedBankReg = 1500.00` & `availableBankBalance` by `+1500.00`, and `rpc_manual_record_refund` transitioned `payment_status` to `refunded` with `CASH_ADJUSTMENT_DEDUCT`.
7. **Official Report, Source Details & Account History Parity:** Verified `rpc_finance_get_official_report_data(NULL, NULL, 2027)` returned `isReconciled: true`, `cashLedgerDiff: 0.00`, `bankLedgerDiff: 0.00` both on unmodified baseline data and after synthetic bank/refund transactions; verified `rpc_finance_get_revenue_source_details` (`ONLINE_REGISTRATION = 388`, `OFFLINE_REGISTRATION = 1`) and `rpc_finance_get_account_history` (`BANK = 6`, `CASH = 11`, `PENDING_GATEWAY = 403`).
8. **Guardian RLS & Public Anon Parity:** Under `SET LOCAL ROLE anon`, confirmed `guardian_registrations_2027` returns `0` rows, `INSERT` fails with `insufficient_privilege`, direct reads on `manual_registrations` / `finance_hand_cash_collections` fail with `insufficient_privilege`, and `rpc_get_financial_transparency_summary()` executes cleanly (`total_collected = 485,503.00`, `paid_student_count = 388`).

### C. Post-Deployment Live Production State (Committed Database & Endpoints)

| Check / Table / Metric | Live Value After Hotfix | Baseline Before Hotfix | Delta |
|---|---:|---:|---:|
| `registrations_2027` rows | **387** | 387 | 0 |
| `guardian_registrations_2027` rows | **2** | 2 | 0 |
| `manual_registrations` rows | **1** (`PLSCF-2027-F6726`) | 1 | 0 |
| `finance_hand_cash_collections` (`VERIFIED`) | **4** | 4 | 0 |
| `finance_cash_transactions` (`VERIFIED`) | **9** | 9 | 0 |
| `finance_bank_settlements` (`VERIFIED`) | **3** | 3 | 0 |
| `donations` (paid, prod) | **6** | 6 | 0 |
| `publicOnlineReg` (`fn_finance_compute_metrics`) | **405,501.00 BDT** | 405,501.00 BDT | 0.00 |
| `manualRegistrationCollection` (`MANUAL_CASH`) | **1.00 BDT** | 1.00 BDT | 0.00 |
| `totalRegistrationCollection` | **405,502.00 BDT** | 405,502.00 BDT | 0.00 |
| `totalOnlineCollection` | **414,002.00 BDT** | 414,002.00 BDT | 0.00 |
| `availableCashBalance` | **12,000.00 BDT** | 12,000.00 BDT | 0.00 |
| `availableBankBalance` | **262,832.82 BDT** | 262,832.82 BDT | 0.00 |
| `pendingSettlement` | **136,669.18 BDT** | 136,669.18 BDT | 0.00 |
| `totalAvailableBalance` | **274,832.82 BDT** | 274,832.82 BDT | 0.00 |

---

## 4. Verification Scope Boundaries & Remaining Operational Item

- **Verified via live HTTP & Database Transactions (Rolled Back):** All DB RPCs, triggers, audit log schemas, Financial Overview / Official Report / Account History reconciliation (`0.00` diff), and Guardian RLS checks were verified directly on production Postgres `hnthoszbkhvygoowtvau`; live Vercel deployment `dpl_8utLotr7oPQBRG6RFzhj95ULxRux` (`HTTP 200`, `assets/index-4oI7OZ1T.js`) and Edge Function `verify-payment` v21 (`OPTIONS 204`) were verified live.
- **Not Executed on Live Production (Strict Safety Policy):** No synthetic live money payment was charged against the external PayStation gateway, and no committed write was performed via authenticated browser UI on production.
- **Remaining Operational Item (Untouched by Policy):** Pre-existing record `PLSCF-2027-F6726` (`2026-12-22`, `BDT 1`, Cash, `approved/paid`, `UNPOSTED` in `finance_hand_cash_collections`, `0` rows in `registrations_2027`) remains preserved untouched so `availableCashBalance = 12,000.00` stays intact until Super Admin explicitly decides to void or reconcile it.
