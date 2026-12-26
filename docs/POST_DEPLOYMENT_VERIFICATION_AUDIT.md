# Post-Deployment Verification Audit — PLSCF 2027

**Project:** Police Lines School & College, Faridpur — Grand Reunion 2027  
**Audit Date:** December 26, 2026 (`2026-12-26T23:33+06:00`)  
**Audit Mode:** Strictly Read-Only Verification (zero code edits, zero new migrations, zero DB mutations, zero synthetic payments/registrations)  
**Production Environment Audited:**
- **Frontend Deployment:** Vercel `dpl_4zGG3X89RVhHdr1pnzidL24kPgaj` (`READY`, `target: production`, `https://www.plscf65.online`, `HTTP 200`, merge commit `23f5a273dca581506272881e8ef5ae083e64d086` on `main`, entry script `assets/index-mmbE3bWr.js`)
- **Supabase Project:** `hnthoszbkhvygoowtvau` (`plscf2026`, Postgres `17.11`)
- **Edge Function:** `verify-payment` **v21** (`ACTIVE`, `verify_jwt: false`, `OPTIONS 204`)

---

## Executive Summary & Critical Findings

The frontend UI, PayStation `initiate-payment` Edge Function support for `manual_venue`, separated `Manual Registration Collection (Hand Cash)` overview metrics, Guardian bookings merge, and public transparency RPCs are live on production and passing read-only HTTP and read-only SQL metric parity checks with **zero data corruption** (`registrations_2027`: `387`, `guardian_registrations_2027`: `2`, `manual_registrations`: `1`, `availableCashBalance`: `12,000.00`, `availableBankBalance`: `262,832.82`, `pendingSettlement`: `136,669.18`).

However, live `information_schema.columns`, `pg_proc`, and `pg_policies` inspection uncovered **two Critical blocking bugs** on Venue Desk write/posting paths plus **two High/Medium gaps** that must be patched before operators create or approve live Venue Desk registrations:

1. **CRITICAL — Audit Column Mismatch Breaks All New Venue Desk Write RPCs (`manual_registration_audit_logs`):**  
   Live `public.manual_registration_audit_logs` has columns `(id, registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data, created_at)`. However, deployed RPCs `rpc_create_manual_registration`, `rpc_approve_manual_registration`, `rpc_approve_manual_financial`, `rpc_reject_manual_registration`, and `rpc_reject_manual_financial` insert into non-existent columns `(manual_registration_id, action_type, actor_id, actor_name, after_data)`. Calling any of these RPCs will fail in PostgreSQL and roll back the server write, while `ManualRegistrationService` catches/warns `rpcErr` and still returns `{ success: true }` locally (`localStorage`), creating silent local-only phantom state.
2. **CRITICAL — Finance Audit Column Mismatch Breaks Central Finance Posting, Bank Verification, & Refunds (`finance_audit_logs`):**  
   Live `public.finance_audit_logs` has columns `(id, audit_code, entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name, created_at)` where `reason` is `NOT NULL` with no default. Deployed functions `fn_post_manual_financial_to_central_finance`, `rpc_manual_verify_bank_receipt`, `rpc_manual_record_refund`, and `rpc_finance_apply_manual_reconciliation` insert into non-existent column `after_data` and omit `reason`. Any live Cash posting (`MANUAL_CASH`), Direct bKash/Bank posting, Bank receipt verification, manual refund, or `rpc_promote_pending_order_to_registration` (`manual_venue`) financial sync will fail in PostgreSQL.
3. **HIGH — Secondary Finance Read RPCs Still Exclude Non-Promoted Venue Registrations:**  
   While `fn_finance_compute_metrics()`, `rpc_finance_get_revenue_breakdown()`, `rpc_finance_get_registration_collection_details()`, and `rpc_get_financial_transparency_summary()` use `v_finance_authoritative_reg_collections`, the **Official Financial Report** (`rpc_finance_get_official_report_data`), **Revenue Breakdown Inline Row Expansion** (`rpc_finance_get_revenue_source_details`), and **Account History** (`rpc_finance_get_account_history`) still query legacy `registrations_2027` + `finance_hand_cash_collections` only (missing pending-reg/financially-approved venue records and Direct bKash wallet tracking until promoted).
4. **HIGH (Pre-existing) — Permissive `anon` Policy on `guardian_registrations_2027`:**  
   Live `pg_policies` shows legacy policies `guardian_reg_anon_all` (`ALL` to `anon`, `qual = true`, `with_check = true`) and `guardian_reg_auth_all` (`ALL` to `authenticated,service_role`, `qual = true`), allowing anonymous table reads/writes outside RPCs if exploited directly via PostgREST.

---

## Classification Status Matrix

| Audit Area | Implemented | Production Deployed | Verified via Read-Only Checks | Verified via Actual Transactions | Not Yet Tested / Blocked Status |
|---|---:|---:|---:|---:|---|
| 1. Venue Desk Category Selection | Yes | Yes | Yes (UI + RPC code & schema) | No | Interactive UI submission blocked by Audit Finding #1 |
| 2. Guardian Lookup & Linking | Yes | Yes | Yes (UI + RPC RBAC + DB state) | Legacy online (`2` rows) | Live venue Guardian create/approve blocked by Finding #1; legacy `anon ALL` policy present (#4) |
| 3. Custom Payment Amount | Yes | Yes | Yes (UI + Fee rules + Edge + DB) | Existing `৳1` on `F6726` | New end-to-end DB insert blocked by Finding #1 |
| 4. Hand Cash Separation | Yes | Yes | Yes (`fn_finance_compute_metrics`, UI, HCS schema) | Online/Donations baseline verified | New `MANUAL_CASH` HCS posting blocked by Findings #1 & #2 |
| 5. PayStation Checkout & Callback | Yes | Yes | Yes (`verify-payment` v21, `system_settings`, secrets, `OPTIONS 204`) | Legacy online (`387` rows) | Live `manual_venue` checkout blocked end-to-end by Findings #1 & #2; not executed with real money |
| 6. Direct bKash Classification | Yes | Yes | Yes (UI, `fn_resolve_manual_gateway_provider`, metrics) | No (`0` live rows) | Financial posting/approval blocked by Findings #1 & #2 |
| 7. All Bookings Counts & Totals | Yes | Yes | Yes (DB counts + UI merge logic) | Legacy `387` + `2` | Authenticated Admin browser render of pending venue Guardian not tested live |
| 8. Central Finance Balances | Yes | Yes | Yes (`fn_finance_compute_metrics` exact paisa parity) | Baseline live (`4` HCS, `3` settlements, `3` cash expenses) | Cash-to-bank / refund flows for venue entries not executed |
| 9. Cancellation, Refund & Audit Trail | Partial | Partial | **Defect proven** (`manual_registration_audit_logs` & `finance_audit_logs` mismatch) | Legacy `MAUD` logs verified on `F6726` | **Fails at runtime** until audit column patch + `rpcErr` client fail-fast fix |
| 10. Financial Reports & Drill-Down | Partial | Yes | Yes (Overview drill-down & Transparency pass; Official Report / Source Details / Account History gap proven) | Public transparency RPC queried cleanly | Super Admin authenticated modal drill-down & PDF export in live browser |

---

## Detailed Verification of All 10 Audit Areas

### 1. Venue Registration Desk Category Selection
- **Implemented & Production Deployed:** [ManualRegistrationTab.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualRegistrationTab.tsx#L1150-L1232) renders three distinct categories under `Select Registration Category`: `former` (*Former Student*, suggested `৳1,500`), `current` (*Current Student*, suggested `৳500`), and `guardian` (*Guardian*, suggested `৳{feeSettings.parentFee ?? 1500}`).
- **Verified (Read-Only):** Server-side `rpc_create_manual_registration` enforces `v_category IN ('former', 'current', 'guardian')` and validates role `super_admin`, `admin`, or `registration_officer`. Current student institutional ID lookup (`idVerificationResult?.success`) and former/guardian batch inputs preserve existing validations. Live DB `portal_fee_settings` confirms `formerStudentFee: 1500`, `currentStudentFee: 500`, `registrationOpen: true`, `alumniRegistrationOpen: true`, `currentStudentRegistrationOpen: true`.
- **Not Yet Tested / Blocked:** Live creation of new categories via UI/RPC will fail at the `manual_registration_audit_logs` `INSERT` (Critical Finding #1).

### 2. Guardian Lookup & Student Linking
- **Implemented & Production Deployed:** [ManualRegistrationTab.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualRegistrationTab.tsx#L366-L380) and `ManualRegistrationService.lookupStudentForGuardian` ([manualRegistrationService.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts#L305-L379)) call `rpc_lookup_student_for_manual_guardian(p_student_reg_id)` against Supabase, returning student profile, reunion eligibility (`isGuardianEligible`), and duplicate guardian block (`alreadyHasGuardian`). Guardian form only renders after `guardianLookupResult?.success && guardianLookupResult.eligible && !guardianLookupResult.alreadyHasGuardian` ([ManualRegistrationTab.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualRegistrationTab.tsx#L1496-L1499)).
- **Verified (Read-Only):**
  - Calling `public.rpc_lookup_student_for_manual_guardian('PLSCF-2027-NONEXISTENT')` unauthenticated in `psql` returned `{ "success": false, "error": "UNAUTHORIZED", "message": "Admin authentication required." }`, proving DB-level auth enforcement.
  - Existing live `guardian_registrations_2027` holds `2` online paid rows (`g_fee = 1500`, `reg_fee = 1500`, `total_paid = 1500`).
  - **Security Observation:** `pg_policies` confirms `public.guardian_registrations_2027` still carries legacy `guardian_reg_anon_all` (`ALL` to `{anon}`, `qual = true`, `with_check = true`), which should be restricted once safe.
- **Not Yet Tested:** End-to-end creation and approval of a new `manual_venue` Guardian in production (blocked by Critical Finding #1).

### 3. Custom Payment Amount Handling
- **Implemented & Production Deployed:** [ManualRegistrationTab.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualRegistrationTab.tsx#L254-L266) keeps `submittedAmount` synced to `calculatedFees.totalPayable` only until `amountManuallyEdited` becomes `true`, allowing any finite positive amount (`> 0`). Both client ([manualRegistrationService.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts#L441-L457)), Edge (`feeValidation.ts` `customPrincipal`), and DB (`rpc_create_manual_registration`, `fn_post_manual_financial_to_central_finance`, `v_finance_authoritative_reg_collections`) reject `<= 0` or invalid amounts and use `CASE WHEN COALESCE(financial_amount, 0) > 0 THEN financial_amount ELSE registration_fee + parent_fee END` so amounts below suggested fees (e.g. `৳350`, `৳800`, `৳1,200`) are never inflated.
- **Verified (Read-Only):**
  - Live query on `v_finance_authoritative_reg_collections` returned `manual_venue | MANUAL_CASH | 1 | principal_sum = 1.00` for `PLSCF-2027-F6726` (proving `financial_amount = 1` took precedence over `registration_fee = 1500`).
  - Deployed PayStation `feeValidation.ts` strictly enforces `gatewayCharge = round2(subtotal * rate)` (`rate = 0.02` in live `portal_fee_settings`) on top of `customPrincipal` without overriding `customPrincipal`.
- **Not Yet Tested:** Live submission of new `< 1500` or `> 1500` amounts in production (blocked by Finding #1).

### 4. Hand Cash Separation from Online Registration Collection
- **Implemented & Production Deployed:**
  - `fn_finance_compute_metrics()` routes `MANUAL_CASH` into `manualRegistrationCollection` and `cashRegistrationCollection`, adding it to `totalRegistrationCollection` (`405,501.00 + 1.00 = 405,502.00`), while **strictly excluding** it from `gatewayRegistrationCollection` (`405,501.00`), `publicOnlineReg` (`405,501.00`), `totalOnlineCollection` (`414,002.00`), and `pendingSettlement` (`136,669.18`).
  - `fn_post_manual_financial_to_central_finance()` creates idempotent `CASH_REGISTRATION` records in `finance_hand_cash_collections` (`HCS-*`) and `CASH_RECEIVED` entries in `finance_cash_transactions` linked by `finance_posting_key = 'MANREG:<id>:MANUAL_CASH'`. All `31` HCS columns and `17` cash transaction columns inserted by that function match live `information_schema.columns`.
  - [RevenueCollectionBreakdown.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/RevenueCollectionBreakdown.tsx#L244-L258) and [FinanceOverviewView.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceOverviewView.tsx#L563-L595) display **Registration Payment** (`৳405,501.00`) and **`+ Manual Registration Collection`** (`+৳1.00`) separately.
- **Verified (Read-Only):** Live `fn_finance_compute_metrics()` confirmed `manualRegistrationCollection: 1.00`, `publicOnlineReg: 405501.00`, `totalOnlineCollection: 414002.00`, `pendingSettlement: 136669.18`, `availableCashBalance: 12000.00`.
- **Not Yet Tested / Blocked:** Live automatic HCS + Cash ledger creation on financial approval currently aborts on `INSERT INTO public.finance_audit_logs` (`after_data` / missing `reason`, Finding #2).

### 5. PayStation Checkout Initiation & Callback Configuration
- **Implemented & Production Deployed:**
  - `ManualRegistrationTab` (`handleSubmit` -> `ManualRegistrationService.initiateVenuePayStationCheckout`) invokes deployed Edge Function `verify-payment` **v21** with `order_type: 'manual_venue'`, `manual_registration_id`, `custom_principal_amount`, and `return_origin`.
  - `initiationHandler.ts` validates `APP_ALLOWED_ORIGINS` via `resolveServerCallbackUrl()`, enforces `portal_fee_settings.paymentEnabled === true` (`true` in live DB), creates an authoritative `pending_orders` row with `pay_with_charge = 0`, and rejects client amount/fee/gatewayCharge mismatches.
  - Callback return (`App.tsx:295-315`) routes `type=manual_venue` to Admin dashboard and runs `PayStationService.verifyReturnedPayment()`, which calls `verify-payment` -> `rpc_verify_payment` -> `rpc_promote_pending_order_to_registration`. Live `rpc_promote_pending_order_to_registration` contains the `IF v_order_type = 'manual_venue'` branch.
- **Verified (Read-Only):**
  - Edge secrets configured on `hnthoszbkhvygoowtvau`: `APP_ALLOWED_ORIGINS`, `PAYSTATION_ENV`, `PAYSTATION_MERCHANT_ID`, `PAYSTATION_PASSWORD`, `PAYMENT_SIGNING_SECRET`, `PAYSTATION_ALLOW_PAYMENT_FINALIZATION`, `PAYSTATION_ALLOW_ORDER_BOUND_CURRENCY_ATTESTATION`, `RECONCILE_CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`.
  - Live `OPTIONS` request to `https://hnthoszbkhvygoowtvau.supabase.co/functions/v1/verify-payment` from `Origin: https://www.plscf65.online` returned `HTTP 204` (`2.41s`).
  - Live `pending_orders` table contains `396` paid production registrations (`420,199.42`), `2` paid production donations (`2,039.00`), and `0` `manual_venue` orders (`sandbox` rows remain isolated).
- **Not Yet Tested / Blocked:** Live PayStation checkout execution (`manual_venue`) was not run to avoid creating real payments, and server-side promotion would fail in DB on Findings #1/#2 (`manual_registration_audit_logs` & `finance_audit_logs`).

### 6. Direct bKash Classification (& Bank Transfer)
- **Implemented & Production Deployed:**
  - `ManualRegistrationTab` (`paymentMethod === 'bKash'` -> `gatewayProvider: 'MANUAL_BKASH'`) requires a non-empty `Transaction ID / Payment Token ID` client-side and server-side (`rpc_create_manual_registration`).
  - `fn_finance_compute_metrics()` counts verified `MANUAL_BKASH` under `venueDirectBkashReg` -> `Registration Payment` (`gatewayRegistrationCollection`) and tracks unsettled wallet funds separately in `directBkashWalletBalance = GREATEST(0, venueDirectBkashReg - BKASH_TO_BANK settlements)`, excluding them from `Available Bank Balance`, `Available Cash Balance`, and `Pending PayStation Settlement`.
  - Direct Bank Transfer (`MANUAL_BANK`) splits `venueVerifiedBankReg` (only when `bank_receipt_verified = true`, crediting `availableBankBalance`) from `venueUnverifiedBankReg` (`pendingVerification`).
- **Verified (Read-Only):** Live DB currently has `0` `MANUAL_BKASH` and `0` `MANUAL_BANK` records (`venueDirectBkashReg = 0.00`, `directBkashWalletBalance = 0.00`, `venueVerifiedBankReg = 0.00`, `venueUnverifiedBankReg = 0.00`).
- **Not Yet Tested / Blocked:** Live approval/posting of Direct bKash or Bank Transfer is blocked by Findings #1 & #2 (`manual_registration_audit_logs` and `finance_audit_logs`).

### 7. All Bookings Registration Counts & Payment Totals
- **Implemented & Production Deployed:** [AdminDashboard.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/AdminDashboard.tsx#L1254-L1270) merges confirmed guardians and pending `manual_venue` Guardians (`mergeManualPendingGuardiansForAllBookings`), groups them under their linked student (`groupGuardiansByStudent`), displays registration source/approval/payment badges, and separates `confirmedGuardianCount` from `pendingManualGuardiansCount`.
- **Verified Through Actual Production DB State (Read-Only):**
  - `registrations_2027` (`payment_status = 'paid'`, `gateway_environment = 'production'`): **`387`** total
    - `former`: **`212`** (`registration_fee = 316,501.00`, `donation_amount = 6,501.00`, `gateway_charge = 6,397.04`, `total_paid = 329,399.04`)
    - `current`: **`175`** (`registration_fee = 87,500.00`, `parent_fee = 1,500.00`, `gateway_charge = 1,780.00`, `total_paid = 90,780.00`)
    - By method: `bkash` `360` (`principal = 370,001`), `card` `12` (`16,000`), `nagad` `12` (`15,000`), `paystation` `2` (`3,000`), `upay` `1` (`1,500`).
  - `guardian_registrations_2027`: **`2`** (`online`, `paid`, `guardian_fee = 1,500`, `total_paid = 1,500`).
  - `manual_registrations`: **`1`** (`PLSCF-2027-F6726`, not in `registrations_2027`).
- **Not Yet Tested:** Live authenticated Admin UI rendering of pending venue Guardian rows in All Bookings.

### 8. Central Finance Collection Totals & Cash/Bank Balances
- **Verified Through Read-Only Production Queries (`fn_finance_compute_metrics()` + Underlying Ledgers):**

| Ledger / Metric | Exact Live Value (BDT) | Verification Source |
|---|---:|---|
| Operating Mode / Opening Balances | `AUTO_SYNC` (`cash: 0.00`, `bank: 0.00`) | `finance_sync_settings` |
| `publicOnlineReg` (`387` paid online regs) | **405,501.00** | `v_finance_authoritative_reg_collections` |
| `venuePaystationReg` / `venueDirectBkashReg` / `venueVerifiedBankReg` | **0.00** / **0.00** / **0.00** | `v_finance_authoritative_reg_collections` |
| `manualRegistrationCollection` (`MANUAL_CASH`: `F6726`) | **1.00** | `v_finance_authoritative_reg_collections` |
| `totalRegistrationCollection` (`405,501 + 1`) | **405,502.00** | `fn_finance_compute_metrics()` |
| `totalOnlineCollection` (`405,501 + 8,501` online donations) | **414,002.00** | `fn_finance_compute_metrics()` |
| `cashDonationCollection` (`4` `VERIFIED` `CASH_DONATION` HCS) | **71,500.00** | `finance_hand_cash_collections` |
| `totalDonationCollection` (`8,501 + 71,500`) | **80,001.00** | `fn_finance_compute_metrics()` |
| `gatewayCharges` (`6,397.04 + 1,780.00`) | **8,177.04** | `registrations_2027` + `donations` |
| `totalBankSettlement` (`3` `VERIFIED` `PAYSTATION_GATEWAY`) | **277,332.82** | `finance_bank_settlements` |
| `pendingSettlement` (`414,002.00 - 277,332.82`) | **136,669.18** | Exact match |
| Cash In/Out Ledger (`71,500 + 17,500 bank->cash - 3,000 cash->bank - 74,000 cash exp`) | **12,000.00** | `finance_cash_transactions` (`9 VERIFIED`, `1 VOIDED 51,500`) |
| `availableCashBalance` | **12,000.00** | Exact paisa parity |
| `availableBankBalance` (`277,332.82 + 3,000 - 17,500`) | **262,832.82** | Exact paisa parity |
| `totalAvailableBalance` (`12,000.00 + 262,832.82`) | **274,832.82** | Exact paisa parity |
| Approved Expenses (`3` Cash expenses; `1` Personal Advance `VOIDED`) | **74,000.00** | `finance_expenses` |

### 9. Cancellation, Refund, & Audit Trail Logic
- **Implemented Logic:**
  - `rpc_reject_manual_registration` preserves `payment_status = 'paid'` and `financial_approval_status = 'approved'` if payment was already approved (`v_keep_paid`), preventing silent deletion of financial history.
  - `rpc_reject_manual_financial` blocks rejecting an already-`POSTED` record (`ALREADY_POSTED_USE_REFUND`), requiring `rpc_manual_record_refund`.
  - `rpc_manual_record_refund` validates Super Admin role + positive refundable principal + `>= 3` char reason, and records `CASH_ADJUSTMENT_DEDUCT` in `finance_cash_transactions` when `source = 'CASH'`.
  - [ManualRegistrationService.approveRegistration](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts#L1066-L1068) was fixed to preserve `paymentStatus` instead of forcing `'paid'`.
- **Verified Production Defects (Critical):**
  1. `manual_registration_audit_logs` inserts in `20270603000000` (lines `1015, 1244, 1327, 1468, 1548, 1629`) use wrong columns `(manual_registration_id, action_type, after_data)` instead of live `(registration_id, action, details, new_data)`.
  2. `finance_audit_logs` inserts in `20270603000000` (lines `602, 639, 688, 1684, 1780`) and `20270604000000` (line `307`) use non-existent column `after_data` instead of `new_values` and omit required `NOT NULL` column `reason`.
  3. In [manualRegistrationService.ts](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts#L774-L780), `createManualRegistration`, `verifyPaymentAndApproveRegistration`, `approveRegistration`, and `approveFinancial` only fail on `!rpcErr && rpcRes?.success === false` — ignoring PostgreSQL `rpcErr` errors and falling back to local `localStorage` success.

### 10. Financial Reports & Drill-Down Accuracy
- **Verified Working in Production:**
  - `rpc_finance_get_registration_collection_details(p_bucket, p_filters)` & [RegistrationCollectionDrilldownModal.tsx](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/RegistrationCollectionDrilldownModal.tsx#L29-L90) expose searchable/filterable/paginated CSV-exportable drill-downs for both `REGISTRATION_PAYMENT` and `MANUAL_REGISTRATION` sourced directly from `v_finance_authoritative_reg_collections`.
  - `rpc_get_financial_transparency_summary()` verified live on production: `total_registration_fees: 405,502.00`, `total_donations: 80,001.00`, `total_collected: 485,503.00`, `paid_student_count: 388`, `donor_count: 14`, `categories: 9`.
  - `rpc_finance_public_transparency()` executed cleanly (`object`).
- **Verified Gaps Remaining in Secondary Report/Ledger RPCs:**
  - `rpc_finance_get_official_report_data(date, date, integer)` (`uses_authoritative_view = false`, `references_manual_registrations = false`).
  - `rpc_finance_get_revenue_source_details(text, integer, integer)` (`uses_auth_view = false` — affects clicking inline summary rows rather than the clickable Overview/Breakdown cards which open `RegistrationCollectionDrilldownModal`).
  - `rpc_finance_get_account_history(text, jsonb)` (`references_manual_registrations = false`).

---

## Forensic Investigation of Unresolved Record `PLSCF-2027-F6726` (Read-Only)

All non-PII columns and cross-table references for `PLSCF-2027-F6726` were inspected inside `BEGIN TRANSACTION READ ONLY`:

- **Row State in `public.manual_registrations`:**
  - `id`: `PLSCF-2027-F6726` | `category`: `former` | `registration_type`: `manual_venue`
  - `payment_method`: `cash` | `gateway_provider`: `MANUAL_CASH` | `gateway_environment`: `production`
  - `payment_status`: `paid` | `registration_approval_status`: `approved` | `financial_approval_status`: `approved`
  - `registration_fee`: `1500` | `parent_fee`: `0` | `financial_amount`: `1` | `donation_amount`: `0` | `gateway_charge`: `0.00` | `total_paid`: `1`
  - `finance_posting_status`: `UNPOSTED` | `finance_posting_key`: `NULL` | `finance_hand_cash_collection_id`: `NULL` | `finance_cash_transaction_id`: `NULL`
  - `registered_at`: `2026-12-22 16:02:27.390159+00`
  - `financial_approved_by` / `at`: `Super Administrator` at `2026-12-22 16:03:54.750714+00`
  - `approved_by` / `at`: `Super Administrator` at `2026-12-22 16:03:59.944383+00`
  - `approval_notes`: `Payment (Cash ৳1) verified & registration approved by Super Admin Super Administrator`
- **Audit History in `public.manual_registration_audit_logs` (`3` legacy rows):**
  1. `MAUD-ce09ce3d-9` (`2026-12-22 16:02:27Z`): `CREATE_MANUAL_REGISTRATION` by `ADM-SUPER-ROOT-001` — *"Payment: Cash BDT 1"*, `new_data` recorded `financial_amount = 1`, `registration_fee = 1500`.
  2. `MAUD-fcb510aa-1` (`2026-12-22 16:03:54Z`): `APPROVE_MANUAL_PAYMENT` — *"Payment BDT 1 verified & approved by Super Administrator"*.
  3. `MAUD-3b72be24-a` (`2026-12-22 16:03:59Z`): `APPROVE_AND_SYNC_TO_MAIN` — *"Approved by Super Administrator. Transferred to registrations_2027 & QR activated. Payment approved: true, Total Paid: BDT 1"*.
- **Cross-Table Reference Counts:**
  - `registrations_2027`: `0` | `guardian_registrations_2027`: `0` | `finance_hand_cash_collections`: `0` | `finance_cash_transactions`: `0` | `pending_orders`: `0` | `finance_audit_logs`: `0` | `payment_transactions`: `0`.
- **Root Cause & Financial Conclusion:**
  - Created on `2026-12-22` as a `৳1` cash validation/test submission before this integration existed.
  - Because `finance_hand_cash_collections` (`71,500.00` donations only) and `finance_cash_transactions` (`12,000.00` net) already reconcile to the exact paisa without `PLSCF-2027-F6726`, and it does not exist in `registrations_2027`, leaving it `UNPOSTED` preserved `availableCashBalance = 12,000.00` without inventing a cash treasury entry.
  - Currently, `v_finance_authoritative_reg_collections` and `fn_finance_compute_metrics()` surface its authoritative principal (`1.00` BDT) under `manualRegistrationCollection`, while `totalAvailableBalance` remains untouched. Super Admin should decide explicitly whether to void it as a test entry or confirm receipt of `৳1` physical cash once Findings #1 and #2 are patched.

---

## Consolidated Action Checklist (Stop Point Before Any Fix/Deployment)

No modifications were made during this audit. Recommended next hotfix sequence (requires explicit authorization to apply migration + frontend patch):

1. **Fix SQL Audit Inserts (`Critical`):** Update `rpc_create_manual_registration`, `rpc_approve_manual_registration`, `rpc_approve_manual_financial`, `rpc_reject_manual_registration`, `rpc_reject_manual_financial` to insert into `(registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data)` and update `fn_post_manual_financial_to_central_finance`, `rpc_manual_verify_bank_receipt`, `rpc_manual_record_refund`, `rpc_finance_apply_manual_reconciliation` to insert `(entity_type, entity_id, action, new_values, reason, performed_by, performed_by_name)`.
2. **Fix Client `rpcErr` Handling (`Critical`):** Fail closed in `ManualRegistrationService` when `rpcErr` is returned instead of saving unpersisted local-only state and returning `success: true`.
3. **Align Remaining Report/Ledger RPCs (`High`):** Update `rpc_finance_get_official_report_data`, `rpc_finance_get_revenue_source_details`, and `rpc_finance_get_account_history` to source from `v_finance_authoritative_reg_collections` and include `manual_registrations`.
4. **Tighten `guardian_registrations_2027` RLS (`High`):** Remove `guardian_reg_anon_all` and `guardian_reg_auth_all` after verifying public registration paths use `SECURITY DEFINER` RPCs.
5. **Resolve `PLSCF-2027-F6726` (`Low / Operational`):** Super Admin decides whether to void/archive the `2026-12-22` `৳1` record or settle it cleanly.
