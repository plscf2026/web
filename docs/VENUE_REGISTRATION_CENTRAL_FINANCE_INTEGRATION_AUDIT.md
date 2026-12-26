# Complete Integration Audit: Venue Registration Desk & Central Finance

**Project:** PLSCF 2027 — Police Lines School & College, Faridpur, Grand Reunion  
**Audit Type:** Read-Only Technical & Financial Integration Audit  
**Scope:** (1) Venue Registration Desk & Manual Registration Approval ↔ (2) Central Finance & Expenses  
**Audit Date:** 2026-12-26  
**Status:** Read-Only Investigation Completed (Zero code, schema, or production data mutations performed)

---

## Executive Summary

A deep, line-by-line audit of the frontend components, service layers, TypeScript rule engines, PostgreSQL migrations, triggers, RLS policies, and RPC definitions reveals **a critical financial integration disconnect** between the **Venue Registration Desk** (`manualRegistration` / `manualApproval`) and **Central Finance & Expenses** (`centralFinance`).

### Headline Findings

1. **Approved Venue Registration Cash Payments Are Invisible to Central Finance (`CRITICAL`):**
   - When an administrator approves a **Cash** registration created at the Venue Registration Desk (`rpc_approve_manual_registration` or `rpc_approve_manual_financial`), the database writes to `public.manual_registrations`, `public.registrations_2027`, and the legacy write-only sink `public.financial_transactions` (`FTX-MAN-<id>`). It **does not** insert into `public.finance_hand_cash_collections` or `public.finance_cash_transactions`.
   - Meanwhile, Central Finance (`fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_official_report_data`, `rpc_finance_get_overview_transactions`) explicitly **excludes** `payment_method = 'cash'` rows from `registrations_2027` and reads **nothing** from `public.financial_transactions`.
   - Consequently, **approved Cash registrations from the Venue Registration Desk add `৳0`** to Central Finance's `Offline Registration Collection`, `Total Registration Collection`, `Available Cash Balance`, `Total Available Balance`, `Cash Transaction History`, `Unified Transaction Ledger`, `Official Financial Reports`, and Central Finance `Public Financial Transparency`.
   - Attempting to reconcile an already-approved manual cash registration afterward via the `+ Hand Cash` modal (`rpc_finance_record_hand_cash`) is **explicitly blocked** with `Registration "..." is already marked PAID`.

2. **Approved Manual bKash & Bank Transfer Payments Are Misclassified as PayStation Online Gateway Collections (`HIGH`):**
   - Because `registrations_2027.gateway_provider` defaults to `'PAYSTATION'` and `rpc_approve_manual_registration` omits `gateway_provider`, approved manual `bkash` and `bank_transfer` rows are treated by Central Finance as **PayStation Online Gateway** collections and placed into **`Pending Gateway Settlement`**.
   - Direct bank transfers made at the Venue Desk therefore fail to increase **`Available Bank Balance`** until a synthetic `finance_bank_settlements` record is manually created, and non-PayStation desk bKash payments create phantom pending gateway settlements.

3. **Central Finance Sums `registration_fee + parent_fee` Instead of `total_paid`, Overstating Custom/Discounted Payments (`HIGH`):**
   - Central Finance RPCs sum `COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)` while `manual_registrations` / `registrations_2027` store the actual collected amount in `total_paid` (copied from `financial_amount`). Any custom/discounted manual payment (e.g., BDT 1,200 on a BDT 1,500 category) is overstated by BDT 300 in Central Finance (when bKash/Bank Transfer) or omitted entirely (when Cash).

4. **Client-Side `approveRegistration()` Marks `paymentStatus = 'paid'` When Payment Is Still Pending (`HIGH`):**
   - `ManualRegistrationService.approveRegistration()` (`src/services/manualRegistrationService.ts:796`) hardcodes `paymentStatus: 'paid'` even when `financialApprovalStatus` is `'pending'` or `'rejected'` (unlike the SQL RPC which sets `payment_status = 'pending'`). This causes client-side `calculateFinancialSummary()` in `AdminDashboard.tsx` to prematurely count unapproved registration fees.

5. **Guardian (`parent_fee`) Omitted in Legacy Transparency & Admin Overview (`HIGH`) + Split-Order & Rejection State Bugs (`MEDIUM`):**
   - `calculateFinancialSummary()` and `rpc_get_financial_transparency_summary()` sum `registration_fee` only, omitting `parent_fee`.
   - Approving financials before registration leaves the money absent from PostgreSQL Central Finance until registration is approved.
   - Rejecting a registration after financial approval leaves `financial_approval_status = 'approved'` in `manual_registrations`, causing `ManualRegistrationService.getFinancialBreakdown()` to continue counting it.

---

## 1. End-to-End Financial Data Flow

### 1.1 Payment-Method-Wise Lifecycle Trace

#### A. Manual Cash Registration (`paymentMethod = 'Cash'`)
1. **Initial Entry (`ManualRegistrationTab.tsx`):**
   - Operator selects `Cash Payment` (`L1579-1607`). `submittedAmount` defaults to `calculatedFees.totalPayable` (`calculateTotalFee(category, feeSettings, 0, effectiveHasParent)` from `src/utils/rules.ts:359`). Must be `> 0`; receipt ref (`transactionOrTokenId`) is optional.
2. **Pending Storage (`ManualRegistrationService.createManualRegistration` + `rpc_create_manual_registration`):**
   - Saved **only** to `plscf_manual_registrations_v1` (localStorage/memory) and `public.manual_registrations`.
   - `financial_amount = amtNum`, `financial_method = 'Cash'`, `payment_method = 'cash'`, **`total_paid = 0`**, `payment_status = 'pending'`, `registration_approval_status = 'pending'`, `financial_approval_status = 'pending'`.
   - Appears in Desk Staff `pendingPaymentCount`, `ManualApprovalTab` `Pending Payment` KPI, `ManualRegistrationService.getFinancialBreakdown().totalPendingCollection`, and `FinancialTransparencyDashboard` `Pending Review (Excluded)`.
3. **After Financial Approval (`rpc_approve_manual_financial` OR `rpc_approve_manual_registration(..., true)`):**
   - `manual_registrations` updated: `financial_approval_status = 'approved'`, `payment_status = 'paid'`, `total_paid = v_amt`.
   - If registration is NOT yet approved (`approveFinancial` alone), `UPDATE public.registrations_2027` updates **0 rows** because the row is not in `registrations_2027` yet.
   - `public.financial_transactions` gets `'FTX-MAN-' || v_rec.id` (`transaction_type = 'income'`, `source_type = 'registration_fee'`, `payment_method = 'Cash'`).
   - **No insert** into `finance_hand_cash_collections` or `finance_cash_transactions`.
4. **After Registration Approval (`rpc_approve_manual_registration`):**
   - Upserts row into `public.registrations_2027` with `payment_method = 'cash'`, `gateway_provider = 'PAYSTATION'` (table default, omitted in `INSERT`), `payment_status = 'paid'` (if financially approved), `total_paid = v_paid_amt`, `registration_fee`, `parent_fee`.
   - Marks `current_student_ids.registration_status = 'REGISTERED'` if `category = 'current'`.
   - Client `syncApprovedRecordToMainAndCards()` updates `AppStore` and `IdCardStore`.
5. **Where the Amount Appears (and Does NOT Appear):**
   - **Appears in:** `ManualRegistrationService.getFinancialBreakdown()`, `AdminDashboard` Bookings/Payments/Overview (`calculateFinancialSummary`), `DailyAnalyticsTab`, `rpc_get_financial_transparency_summary()` (sums `registration_fee` only), and `rpc_finance_get_revenue_breakdown().paymentManagement.legacyRegPortalTotalPaid`.
   - **Does NOT appear in:** Central Finance `Available Cash Balance`, `Total Available Balance`, `Offline Registration Collection`, `Total Registration Collection`, `Cash Transaction History`, `Unified Transaction Ledger` (`rpc_finance_get_overview_transactions`), `Official Financial Reports` (`rpc_finance_get_official_report_data`), or Central Finance `Public Transparency` (`rpc_finance_public_transparency`).

#### B. Manual bKash Registration (`paymentMethod = 'bKash'`)
1. **Initial Entry:** Operator selects `bKash`; `submittedAmount > 0` and `transactionOrTokenId` (`financialReference`) are mandatory (`ManualRegistrationTab.tsx:582-596`).
2. **Pending Storage:** Stored in `public.manual_registrations` with `financial_method = 'bKash'`, `payment_method = 'bkash'`, `financial_reference = TrxID`, `total_paid = 0`, `payment_status = 'pending'`, `financial_approval_status = 'pending'`.
3. **After Financial + Registration Approval:**
   - Upserted into `public.registrations_2027` with `payment_method = 'bkash'`, `gateway_provider = 'PAYSTATION'` (default), `payment_status = 'paid'`, `total_paid = v_paid_amt`, `gateway_charge = NULL/0`, and `FTX-MAN-<id>` in `financial_transactions`.
4. **Central Finance Classification:**
   - Because `payment_method = 'bkash'` (`<> 'cash'`) and `gateway_provider` is `'PAYSTATION'` (`<> 'HAND_CASH'`), Central Finance (`fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_official_report_data`, `rpc_finance_get_account_history('PENDING_GATEWAY')`) **classifies it as an Online PayStation Gateway collection**.
   - **Balance State:** Increases **`Online Registration`** (`gatewayRegistrationCollection`) and **`Pending Gateway Settlement`**. It does **not** become `Available Cash` or `Available Bank Balance` unless a `finance_bank_settlements` record is created.
   - **Official Financial Reports:** Included in `onlineRegBase` / `parentFee` (`registration_fee + parent_fee`, **not** `total_paid`), and appears under `gateway.onlineCollections` / `remainingPendingSettlement`.

#### C. Manual Bank Transfer Registration (`paymentMethod = 'Bank Transfer'`)
1. **Initial Entry:** Operator selects `Bank Transfer`; `submittedAmount > 0` and `transactionOrTokenId` (`financialReference`) are mandatory.
2. **Pending Storage:** Stored in `public.manual_registrations` with `financial_method = 'Bank Transfer'`, `payment_method = 'bank_transfer'`, `total_paid = 0`, `payment_status = 'pending'`, `financial_approval_status = 'pending'`.
3. **After Financial + Registration Approval:**
   - Upserted into `public.registrations_2027` with `payment_method = 'bank_transfer'`, `gateway_provider = 'PAYSTATION'` (default), `payment_status = 'paid'`, `total_paid = v_paid_amt`, and `FTX-MAN-<id>` in `financial_transactions`.
4. **Central Finance Classification:**
   - Identical to bKash above: misclassified as **PayStation Online Gateway (`Online Registration`)** and added to **`Pending Gateway Settlement`** rather than **`Available Bank Balance`**, even though the money was already deposited into the bank account!
   - **Official Financial Reports:** Included in `onlineRegBase` / `parentFee` (`registration_fee + parent_fee`), inflating `remainingPendingSettlement` until a manual `finance_bank_settlements` row (`STL-*`) is entered.

### 1.2 Payment-Method-Wise Accounting Matrix

| Accounting Dimension | Manual Cash (Approved) | Manual bKash (Approved) | Manual Bank Transfer (Approved) | Hand Cash Modal (`+ Hand Cash`) |
| :--- | :--- | :--- | :--- | :--- |
| **Staging Table** | `manual_registrations` | `manual_registrations` | `manual_registrations` | N/A (Direct) |
| **Main Registration Table** | `registrations_2027` (`payment_method='cash'`, `gateway_provider='PAYSTATION'`) | `registrations_2027` (`payment_method='bkash'`, `gateway_provider='PAYSTATION'`) | `registrations_2027` (`payment_method='bank_transfer'`, `gateway_provider='PAYSTATION'`) | `registrations_2027` (`payment_method='cash'`, `gateway_provider='HAND_CASH'`) |
| **Legacy Ledger (`financial_transactions`)** | Inserted (`FTX-MAN-<id>`) — **Unread** | Inserted (`FTX-MAN-<id>`) — **Unread** | Inserted (`FTX-MAN-<id>`) — **Unread** | Not written |
| **`finance_hand_cash_collections`** | **NOT WRITTEN** (Bug) | Not applicable | Not applicable | Inserted (`HCS-*`, `VERIFIED`) |
| **`finance_cash_transactions`** | **NOT WRITTEN** (Bug) | Not applicable | Not applicable | Inserted (`CASH_RECEIVED`) |
| **Central Finance Bucket** | **NOWHERE (Excluded!)** | `Online Registration` → **`Pending Gateway Settlement`** | `Online Registration` → **`Pending Gateway Settlement`** | `Offline Registration` → **`Available Cash Balance`** |
| **Available Cash Balance** | **৳0 (Missing)** | ৳0 | ৳0 | **+Amount** |
| **Available Bank Balance** | ৳0 | ৳0 (until `STL-*`) | **৳0 (Missing until `STL-*`)** | ৳0 (until `CASH_TO_BANK`) |
| **Pending Gateway Settlement** | ৳0 | **+(`reg_fee + parent_fee`)** | **+(`reg_fee + parent_fee`)** | ৳0 |
| **Central Finance Revenue (`Total Reg`)** | **৳0 (Missing)** | **+(`reg_fee + parent_fee`)** | **+(`reg_fee + parent_fee`)** | **+`registration_amount`** |
| **Official Financial Report PDF** | **Excluded** | Included under `Online Reg` | Included under `Online Reg` | Included under `Offline Reg` |
| **Public Transparency (Central Finance)** | **Excluded** | Included (if published) | Included (if published) | Included (if published) |
| **Public Transparency (Legacy RPC)** | Included (`registration_fee` only) | Included (`registration_fee` only) | Included (`registration_fee` only) | Included (`registration_amount`) |
| **Legacy Reg Portal (`SUM(total_paid)`)** | Included (`total_paid`) | Included (`total_paid`) | Included (`total_paid`) | Included (`total_paid`) |

---

## 2. Database Integration Mapping

### 2.1 Table Inventory, Keys & Relationships

| Table | Primary Key | Foreign Keys / Reference IDs | Status Dependencies & Sync Mechanism |
| :--- | :--- | :--- | :--- |
| **`public.manual_registrations`** | `id` (`TEXT`, e.g., `PLSCF-2027-F1234`) | `qr_token` (`UNIQUE`), `student_id` (soft ref), `main_registration_id` (soft ref to `registrations_2027.id`), `created_by_admin_id` | Staging table. `registration_approval_status` (`pending`/`approved`/`rejected`), `financial_approval_status` (`none`/`pending`/`approved`/`rejected`), `payment_status` (`pending`/`paid`/`rejected`). Synced to `registrations_2027` only via `rpc_approve_manual_registration`. |
| **`public.registrations_2027`** | `id` (`TEXT`) | `qr_token` (`UNIQUE`), `student_id` (soft ref) | Authoritative main table. Trigger `trg_registrations_2027_card_serial` & `trg_registrations_2027_sync_id_cards_serial` (`20270519000000`) assign 5-digit card serials when `payment_status = 'paid'` and `registration_approval_status = 'approved'`. `gateway_provider` defaults to `'PAYSTATION'`; `gateway_environment` defaults to `'production'`. |
| **`public.financial_transactions`** | `id` (`TEXT`, `'FTX-MAN-' \|\| id`) | `reference_id` (`TEXT`, soft ref to `registrations_2027.id` / `manual_registrations.id`) | **Orphaned legacy table** (`20270110000000:114`). Written by `rpc_approve_manual_registration`, `rpc_approve_manual_financial`, and `FinancialService.recordExpense`. **Never queried by any Central Finance RPC or report.** |
| **`public.finance_hand_cash_collections`** | `id` (`UUID`), `receipt_code` (`UNIQUE`, `HCS-00001+`) | `registration_id` (`TEXT`, soft ref to `registrations_2027.id`), `donation_id` (`TEXT`), `cash_transaction_id` (`UUID`, soft ref to `finance_cash_transactions.id`) | Trigger `trg_finance_hand_cash_touch` updates `updated_at`. Only `status = 'VERIFIED'` rows count toward `cashRegistrationCollection`. |
| **`public.finance_cash_transactions`** | `id` (`UUID`), `cash_code` (`UNIQUE`, `CSH-00001+`) | `linked_expense_id` (`FK -> finance_expenses.id`), `linked_reimbursement_id` (`UUID`), `hand_cash_collection_id` (`FK -> finance_hand_cash_collections.id` ON DELETE SET NULL) | `status = 'VERIFIED'` rows drive `Available Cash Balance` and `CASH_TO_BANK`/`BANK_TO_CASH` transfers. **No link to `manual_registrations` or `financial_transactions`.** |
| **`public.finance_bank_settlements`** | `id` (`UUID`), `settlement_code` (`UNIQUE`, `STL-00001+`) | `transaction_reference` (`TEXT`, soft match against `registrations_2027.transaction_id` / `donations.transaction_id` in `PENDING_GATEWAY` history) | `status = 'VERIFIED'` rows increase `Available Bank Balance` and reduce `Pending Gateway Settlement`. |
| **`public.finance_adjustments`** | `id` (`UUID`), `adjustment_code` (`UNIQUE`, `ADJ-00001+`) | `category_id` (`FK -> finance_expense_categories.id`), `subcategory_id` (`FK -> finance_expense_subcategories.id`) | Only `approval_status = 'APPROVED'` rows alter metrics in `HYBRID` or `MANUAL_ADJUSTMENT` mode. |
| **`public.finance_sync_settings`** | `id` (`TEXT`, `'default'`) | None | Controls `operating_mode`, `per_metric_modes`, `opening_bank_balance`, `opening_cash_balance`. Also serves as the **global pessimistic lock target (`FOR UPDATE`)** for Central Finance mutations. |
| **`public.finance_audit_logs`** | `id` (`UUID`), `audit_code` (`UNIQUE`, `AUD-*`) | `entity_id` (`TEXT`, polymorphic) | Immutable (`trg_immutable_finance_audit_logs` rejects `UPDATE`/`DELETE`). Central Finance actions log here; Manual Desk actions log to `manual_registration_audit_logs` and `financial_audit_logs` instead. |

### 2.2 Missing Connections & Broken Relationships

1. **`manual_registrations` / `financial_transactions` ↔ `finance_hand_cash_collections` / `finance_cash_transactions`:** Zero foreign keys, triggers, or RPC links connect manual cash approvals to Central Finance cash ledgers.
2. **`manual_registrations` ↔ `finance_audit_logs`:** Manual desk approvals log to `manual_registration_audit_logs` and `financial_audit_logs`, not `finance_audit_logs`, so `rpc_finance_get_entity_audit_history` finds no manual approval trail unless inspecting `registrations_2027`.
3. **`rpc_admin_update_registration` (`20270409000000:351`) vs `manual_registrations`:** `rpc_admin_update_registration` syncs updates to `manual_registrations` if a matching row exists, **but** `rpc_staff_update_manual_registration` syncs only `full_name`, `full_name_bn`, `mobile_number` back to `registrations_2027`, and `ManualRegistrationService.updateRegistrationDetails` (Super Admin edit in `ManualApprovalTab`) uses a direct `.from('manual_registrations').update(...)` without updating `registrations_2027` in Supabase (only `AppStore` locally!).
4. **`rpc_approve_manual_registration` vs `gateway_provider`:** Fails to set `gateway_provider = 'MANUAL_DESK'` or `'HAND_CASH'`, leaving it to default to `'PAYSTATION'`.

---

## 3. RPC and Function-Level Analysis

> **Deployment vs. Repository Note:** Live database access is unavailable from this read-only sandbox (see Section 7). All RPC analyses below reflect the **latest cumulative migration definitions** in `supabase/migrations/`.

| Function | Latest Migration Source | Mutations & Side Effects | Authorization & Grants | Identified Inconsistencies / Risks |
| :--- | :--- | :--- | :--- | :--- |
| **`rpc_create_manual_registration`** | [`20270503000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270503000000_remove_default_male_gender.sql#L927-L1100) | Inserts into `manual_registrations` (`total_paid=0`, `payment_status='pending'`, `financial_approval_status='pending'`) & `manual_registration_audit_logs`. | Checks `service_role` or `current_admin_role() IS NOT NULL`. Granted to `authenticated, service_role`. | Sets `financial_approval_status = 'pending'` even if `financial_amount = 0` (client sets `'none'`). No `gateway_provider` or `gateway_charge` stored. |
| **`rpc_approve_manual_registration`** | [`20270503000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270503000000_remove_default_male_gender.sql#L1103-L1260) | Updates `manual_registrations`; upserts `registrations_2027`; updates `current_student_ids`; inserts `'FTX-MAN-' \|\| id` into `financial_transactions` (if `p_approve_payment`); logs to `manual_registration_audit_logs`. | `service_role` or `current_admin_role() IN ('super_admin', 'admin')`. Legacy 3-arg overload locked to `service_role` (`20270325000000:346`). | **1)** Allows `'admin'` to approve payments when `p_approve_payment=true`, bypassing `finance_manager` role check on `rpc_approve_manual_financial`. **2)** Omits `gateway_provider` (defaults to `'PAYSTATION'`). **3)** Does not write to `finance_hand_cash_collections` or `finance_cash_transactions` for Cash. **4)** No `FOR UPDATE` row lock. |
| **`rpc_approve_manual_financial`** | [`20270322000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql#L882-L957) | Updates `manual_registrations` & `registrations_2027` (if already synced); inserts `'FTX-MAN-' \|\| id` into `financial_transactions`; logs to `manual_registration_audit_logs`. | `service_role` or `current_admin_role() IN ('super_admin', 'finance_manager')`. | **1)** If run before reg approval, `UPDATE registrations_2027` hits 0 rows. **2)** Uses `COALESCE(financial_amount, registration_fee, 0)` (note: `0` is not `NULL`, so if `financial_amount = 0`, `v_amt = 0`, unlike `rpc_approve_manual_registration`). **3)** Not idempotent in SQL (repeats audit log & overwrites timestamps). **4)** No `FOR UPDATE` lock; no Cash ledger entry. |
| **`rpc_reject_manual_registration`** | [`20270322000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql#L830-L880) | Updates `manual_registrations` (`registration_approval_status='rejected'`, `payment_status='rejected'`); deletes row from `registrations_2027`; logs audit. | `service_role` or `current_admin_role() IN ('super_admin', 'admin')`. | Does not reset `manual_registrations.total_paid = 0` or `financial_approval_status`, and does not reverse `'FTX-MAN-' \|\| id`. |
| **`rpc_reject_manual_financial`** | [`20270322000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql#L959-L1007) | Sets `financial_approval_status='rejected'`, `total_paid=0` in `manual_registrations` & `registrations_2027`; logs audit. | `service_role` or `current_admin_role() IN ('super_admin', 'finance_manager')`. | Leaves `registrations_2027.payment_status` unchanged (`'paid'` if previously approved!), and does not remove `'FTX-MAN-' \|\| id`! |
| **`rpc_finance_record_hand_cash`** | [`20270515010000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515010000_unified_donor_search_and_identity_link.sql#L630-L895) | Updates `registrations_2027` (`gateway_provider='HAND_CASH'`), inserts `donations`/`donations_2027`, inserts `finance_hand_cash_collections`, inserts `finance_cash_transactions` (`CASH_RECEIVED`), logs `finance_audit_logs`. | `finance_require_super_admin()`. | Raises exception if linked `registrations_2027` row already has `payment_status = 'paid'`, blocking reconciliation of approved manual cash registrations. Does not acquire `finance_sync_settings FOR UPDATE` lock. |
| **`fn_finance_compute_metrics`** | [`20270515040000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515040000_bank_to_cash_internal_transfer.sql#L44-L398) | Read-only `STABLE` calculation of all Central Finance KPIs & balances. | `SECURITY DEFINER` (called by dashboard, reports, public transparency). | **1)** Excludes `payment_method = 'cash'` from `registrations_2027` while reading offline reg cash solely from `finance_hand_cash_collections`. **2)** Sums `registration_fee + parent_fee` instead of `total_paid`. **3)** Treats manual `bkash`/`bank_transfer` as PayStation gateway revenue. |
| **`rpc_finance_get_revenue_breakdown`** | [`20270523000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql#L14-L539) | Read-only `STABLE` breakdown + reconciliation bridge vs `SUM(r.total_paid)`. | `finance_require_super_admin()`. | Mirrors `fn_finance_compute_metrics` filters; surfaces the cash gap in `plusOfflineRegistrationsDiff` (`v_offline_reg_total - v_legacy_hand_cash_reg_total`) and `unresolvedDifference`. |
| **`rpc_finance_get_official_report_data`** | [`20270524000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270524000000_official_financial_report_rpc.sql#L1-L945) | Read-only audited financial report JSON for PDF/Print. | `finance_require_super_admin()`. | Same exclusion of manual cash and same misclassification of manual `bkash`/`bank_transfer` as `gateway.onlineCollections`. |
| **`rpc_finance_get_account_history`** | [`20270515060000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515060000_interactive_balance_history_and_tx_management.sql#L47-L1153) | Chronological running-balance ledger for `CASH`, `BANK`, `PENDING_GATEWAY`. | `finance_require_super_admin()`. | Manual Cash never appears in `CASH` history; manual `bkash`/`bank_transfer` appear in `PENDING_GATEWAY` labeled `PAYSTATION`. |
| **`rpc_finance_public_transparency`** | [`20270602000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270602000000_finance_popup_ledger_toggle.sql#L37-L249) | Public homepage KPIs, category totals, & public expense ledger. | `anon, authenticated, service_role` (gated by `is_enabled`, `is_published`, Asia/Dhaka schedule, `p_preview` Super Admin check). | Calls `fn_finance_compute_metrics()`, so public homepage `Registration Collection` omits approved manual Cash registrations! |

---

## 4. Critical Cash Integration Investigation

### 4.1 Impact Checklist for Approved Venue Desk Cash Payments

| Metric / Ledger | Automatically Increased? | Verified Reason |
| :--- | :---: | :--- |
| **Offline Registration Collection** | **NO** | `fn_finance_compute_metrics` (`20270515040000:170-175`) and `rpc_finance_get_revenue_breakdown` (`20270523000000:229-234`) compute Offline Registration Collection exclusively from `public.finance_hand_cash_collections WHERE status = 'VERIFIED' AND registration_amount > 0`. |
| **Total Registration Collection** | **NO** | Defined as `v_db_gateway_reg_collection + v_db_cash_reg_collection`. Since `payment_method = 'cash'` excludes the row from `v_db_gateway_reg_collection`, and no row exists in `finance_hand_cash_collections`, **neither** term includes it. |
| **Available Cash Balance** | **NO** | `v_available_cash_balance` (`20270515040000:345-353`) reads `finance_sync_settings.opening_cash_balance` + `finance_cash_transactions` (`OPENING_BALANCE`, `CASH_RECEIVED`, etc.). Manual approval writes to `financial_transactions` (`FTX-MAN-*`), **not** `finance_cash_transactions`. |
| **Total Available Balance** | **NO** | `availableBankBalance + availableCashBalance` — both remain unchanged. |
| **Cash Transaction History** | **NO** | `rpc_finance_get_account_history('CASH')` (`20270515060000:176-360`) reads `finance_hand_cash_collections`, `finance_cash_transactions`, `finance_expenses`, `finance_reimbursements`, and `finance_adjustments`. None contain manual desk cash. |
| **Unified Transaction Ledger** | **NO** | `rpc_finance_get_overview_transactions` (`20270515040000:546-646`) filters `r.payment_method <> 'cash'` in Branch A and reads `finance_hand_cash_collections` in Branch D1. |
| **Official Financial Reports** | **NO** | `rpc_finance_get_official_report_data` (`20270524000000:308-381`) uses the exact same `payment_method <> 'cash'` + `finance_hand_cash_collections` split. |
| **Public Financial Transparency** | **NO** (Central Finance) / **YES** (Legacy RPC) | Central Finance's `rpc_finance_public_transparency` uses `fn_finance_compute_metrics()` (**NO**). Legacy `rpc_get_financial_transparency_summary()` (`20270515010000:1010`) sums `registrations_2027.registration_fee` without excluding `'cash'` (**YES**, `registration_fee` only). |

### 4.2 Does Manual Cash Approval Write to `finance_hand_cash_collections` and `finance_cash_transactions`?
**No.** Verified in `rpc_approve_manual_registration` (`20270503000000:1226-1237`) and `rpc_approve_manual_financial` (`20270322000000:931-942`): both RPCs only insert `'FTX-MAN-' || v_rec.id` into `public.financial_transactions`.

### 4.3 Does `rpc_finance_record_hand_cash` Reject Already-Paid Manual Registrations?
**Yes — strictly blocked.** In `20270515010000:717-720`:
```sql
IF lower(COALESCE(v_reg.payment_status, 'pending')) = 'paid' THEN
  RAISE EXCEPTION 'Registration "%" is already marked PAID. Use Cash Donation instead to avoid double payment.', v_reg.id
    USING ERRCODE = '22023';
END IF;
```
Once a manual cash registration is approved (`payment_status = 'paid'`), the Super Admin **cannot** link it via the Hand Cash modal to reconcile Central Finance.

### 4.4 Exact Root Cause
1. **Two disconnected generations of finance tables:** The Manual Registration module (`20270111` / `20270309` / `20270322` / `20270503`) was built against the legacy `public.financial_transactions` table, whereas Central Finance (`20270513`–`20270602`) introduced the `finance_*` tables (`finance_hand_cash_collections`, `finance_cash_transactions`) and assumed all `cash` rows in `registrations_2027` were created by `rpc_finance_record_hand_cash` (with `gateway_provider = 'HAND_CASH'`).
2. **Implicit `gateway_provider` default:** `registrations_2027` defaults `gateway_provider` to `'PAYSTATION'`, and `rpc_approve_manual_registration` omits `gateway_provider` on insert.

---

## 5. Financial Accuracy & Double-Counting Analysis

1. **Duplicate Revenue Counting:**
   - *Within Central Finance:* Zero double-counting between `registrations_2027` and `finance_hand_cash_collections` (`NOT EXISTS (SELECT 1 FROM finance_hand_cash_collections hc WHERE hc.registration_id = r.id AND hc.status = 'VERIFIED' AND hc.registration_amount > 0 AND hc.marked_registration_paid = true)`).
   - *In `ManualRegistrationService.getFinancialBreakdown()` (`manualRegistrationService.ts:1093-1122`):* Deduplicates properly by checking `!r.isManualRegistration` for online vs `manual_registrations` for manual.
   - *In `FinancialService.computeLocalFinancialSummary()` (`financialService.ts:627-686`):* Merges `AppStore` manual rows and `AppStore.getManualRegistrations()` into a `Map` by `id` (no double count).
   - *Risk if workaround used:* If an admin tries to fix missing Cash revenue by logging an **unlinked** Hand Cash receipt (`CASH_REGISTRATION` with `registrationId = NULL`) or `CASH_RECEIVED` while the manual registration is already `paid` in `registrations_2027`, **`legacyRegPortalTotalPaid` and `rpc_get_financial_transparency_summary()` will double-count that cash** (`registrations_2027` + `finance_hand_cash_collections`!).
2. **Missing Revenue:**
   - Approved **Cash** manual registrations missing from Central Finance (`Available Cash`, `Offline Reg`, `Official Report`).
   - `parent_fee` missing from `AdminDashboard` Overview (`calculateFinancialSummary`) and `rpc_get_financial_transparency_summary()`.
3. **Registration Fee vs. Actual Collected Amount (`total_paid`) & Custom Payment Amounts:**
   - Central Finance sums `registration_fee + parent_fee` instead of `total_paid`. For custom/discounted payments (e.g., BDT 1,200 on BDT 1,500 fee) or overpayments, Central Finance uses `registration_fee + parent_fee` (`1500`), diverging from `total_paid` (`1200`).
4. **Partial Payments & Overpayments:**
   - Venue Desk supports entering any `submittedAmount > 0`, which sets `total_paid = financial_amount` on approval while `payment_status` becomes `'paid'` regardless of whether `financial_amount < registration_fee + parent_fee`. Central Finance ignores `total_paid` and books full `registration_fee + parent_fee` (if non-cash).
5. **Gateway Charges on Manual Payments:**
   - `ManualRegistrationTab.tsx` does **not** apply the 2% PayStation gateway charge (`gatewayCharge` is `0`/`NULL`), so no gateway charge is falsely added.
6. **Misclassification of Manual bKash & Bank Transfer:**
   - Both are tagged `gateway_provider = 'PAYSTATION'` by default and counted as `Online Registration` + `Pending Gateway Settlement`.
7. **Out-of-Order Approvals:**
   - **Financial Approval BEFORE Registration Approval:** Client `ManualRegistrationService.getFinancialBreakdown()` counts it immediately; PostgreSQL Central Finance ignores it until `approveRegistration` inserts the row into `registrations_2027`.
   - **Registration Approval BEFORE Financial Approval:** Client `ManualRegistrationService.approveRegistration()` sets `paymentStatus: 'paid'` locally (even with `totalPaid: 0`), causing `calculateFinancialSummary()` in `AdminDashboard` to count `registrationFee` prematurely; SQL properly sets `payment_status = 'pending'`.
8. **Rejection, Refund & Reversal:**
   - `rpc_reject_manual_financial` sets `financial_approval_status = 'rejected'` and `total_paid = 0`, **but leaves `registrations_2027.payment_status = 'paid'`** if previously approved! Since `fn_finance_compute_metrics` checks `payment_status = 'paid' AND (is_manual_registration = false OR financial_approval_status = 'approved')`, Central Finance stops counting it—**but** `rpc_get_financial_transparency_summary()`, `AdminDashboard`, and `DailyAnalyticsTab` only check `payment_status = 'paid'` and still count it!
   - `rpc_reject_manual_registration` deletes from `registrations_2027`, **but** leaves `manual_registrations.financial_approval_status = 'approved'`, causing `ManualRegistrationService.getFinancialBreakdown()` (`Number(r.totalPaid) || amt`) to still count it in `totalManualCollection`!
   - `rpc_finance_online_payment_action(..., 'AUTHORIZED_REFUND')` updates `registrations_2027.payment_status = 'refunded'`, which does **not** sync back to `manual_registrations`.
9. **Repeated Approvals & Concurrency:**
   - `ManualRegistrationService.approveFinancial` checks `existing.financialApprovalStatus === 'approved'` in JS (idempotent), and `financial_transactions` uses `ON CONFLICT (id) DO NOTHING`. However, `rpc_approve_manual_financial` and `rpc_approve_manual_registration` lack `FOR UPDATE` locks and do not short-circuit repeated SQL calls.
10. **Authoritative Source of Truth per Metric:**
    - *Central Finance Cash / Bank / Pending Settlement / Expenses / Official PDF:* `fn_finance_compute_metrics()` & `rpc_finance_get_official_report_data()` (PostgreSQL).
    - *Venue Desk Staging & Dual-Approval Queue:* `public.manual_registrations`.
    - *Registration Portal Gross Paid Total:* `SUM(registrations_2027.total_paid)` (`paymentManagement.legacyRegPortalTotalPaid`).

---

## 6. Financial Scenario Testing (Code-Verified Static Trace)

*(Read-only simulation based on exact verified code paths; no production transactions were created.)*

| # | Scenario | Amount | Expected Accounting Result | Actual Verified System Behavior | Affected DB Tables | Dashboard Impact | Discrepancy |
| :-: | :--- | :---: | :--- | :--- | :--- | :--- | :--- |
| **1** | **Manual Cash Registration (Former)** | ৳1,500 | `Offline Reg` +৳1,500, `Available Cash` +৳1,500, `Total Reg` +৳1,500, `Total Avail` +৳1,500 | Written to `manual_registrations`, `registrations_2027` (`payment_method='cash'`, `total_paid=1500`), `financial_transactions` (`FTX-MAN-*`). **Skipped by all Central Finance RPCs.** | `manual_registrations`, `registrations_2027`, `financial_transactions`, `manual_registration_audit_logs` | Legacy Reg Portal & Admin Overview: **+৳1,500**.<br/>Central Finance (Cash / Offline Reg / Official PDF): **+৳0** | **-৳1,500 missing** from Central Finance Cash & Revenue |
| **2** | **Manual bKash Registration (Former)** | ৳1,500 | Classified as Manual bKash; adds to verified collection & appropriate bKash/Bank settlement tracking | Upserted to `registrations_2027` with `payment_method='bkash'`, `gateway_provider='PAYSTATION'` (default). Counted in Central Finance `Online Reg` & `Pending Gateway Settlement`. | `manual_registrations`, `registrations_2027`, `financial_transactions`, `manual_registration_audit_logs` | Central Finance `Online Reg`: **+৳1,500**; `Pending Gateway Settlement`: **+৳1,500**; `Available Bank`: **+৳0** | Misclassified as **PayStation Online** instead of Manual bKash |
| **3** | **Manual Bank Transfer (Former)** | ৳1,500 | Bank funds already in bank → `Available Bank Balance` +৳1,500, `Pending Gateway` +৳0 | Upserted to `registrations_2027` with `payment_method='bank_transfer'`, `gateway_provider='PAYSTATION'`. Counted in `Online Reg` & `Pending Gateway Settlement`; `Available Bank` stays **৳0** until manual `STL-*` entry. | `manual_registrations`, `registrations_2027`, `financial_transactions`, `manual_registration_audit_logs` | Central Finance `Online Reg`: **+৳1,500**; `Pending Gateway`: **+৳1,500**; `Available Bank`: **+৳0** | **-৳1,500 missing** from `Available Bank` & **+৳1,500 false** `Pending Gateway` |
| **4** | **Registration with Guardian (Cash vs bKash)** | ৳3,000 (`1500+1500`) | `Reg Fee` ৳1,500 + `Parent Fee` ৳1,500 = ৳3,000 in Cash or Bank | On `registrations_2027`: `registration_fee=1500`, `parent_fee=1500`, `total_paid=3000`.<br/>• If **bKash**: Central Finance sums `1500+1500 =` **৳3,000**; Admin Overview (`calculateFinancialSummary`) & Legacy Transparency RPC sum `registration_fee` = **৳1,500**.<br/>• If **Cash**: Central Finance = **৳0**; Admin Overview = **৳1,500**. | `manual_registrations`, `registrations_2027`, `financial_transactions` | Central Finance: **৳3,000** (bKash) / **৳0** (Cash).<br/>Admin Overview & Legacy Transparency: **৳1,500**. | `parent_fee` (**৳1,500**) dropped in `calculateFinancialSummary()` & `rpc_get_financial_transparency_summary()`; full **৳3,000** dropped in Central Finance if Cash |
| **5** | **Current Student Registration (Cash vs bKash)** | ৳500 | `Total Reg` +৳500, `current_student_ids` marked `REGISTERED` | `registration_fee=500`, `total_paid=500`, `current_student_ids.registration_status='REGISTERED'`. If Cash → **৳0** in Central Finance; if bKash → **+৳500** in `Online Reg` + `Pending Gateway`. | `manual_registrations`, `registrations_2027`, `current_student_ids`, `financial_transactions` | Legacy Reg Portal: **+৳500**.<br/>Central Finance: **৳0** (Cash) / **+৳500** (bKash). | Same Cash exclusion / bKash misclassification as Scenarios 1–2 |
| **6** | **Custom Payment Amount (Former)** | ৳1,200 (on ৳1,500 fee) | Actual collected **৳1,200** recognized | `registration_fee=1500`, `financial_amount=1200`, `total_paid=1200`. Central Finance (if bKash/Bank) sums `registration_fee + parent_fee` = **৳1,500**; if Cash = **৳0**. Legacy `SUM(total_paid)` = **৳1,200**. | `manual_registrations`, `registrations_2027`, `financial_transactions` | `Payments` & `ManualApprovalTab`: **৳1,200**.<br/>Central Finance: **৳1,500** (bKash) / **৳0** (Cash). | **+৳300 overstatement** in Central Finance (bKash/Bank) & Legacy Transparency |
| **7** | **Pending Financial Approval** | ৳1,500 | Excluded from all verified collections & balances; visible in pending queue only | `total_paid=0`, `payment_status='pending'`, `financial_approval_status='pending'`. Excluded from Central Finance & `ManualRegistrationService.getFinancialBreakdown().totalApprovedCollection`.<br/>*Exception:* If Reg approved first via JS `approveRegistration()`, JS sets `paymentStatus='paid'` locally! | `manual_registrations` (and `registrations_2027` if reg approved first) | Central Finance: **৳0**.<br/>Pending Counters: **+৳1,500**.<br/>*Bug if Reg approved first in JS:* Admin Overview counts **+৳1,500**! | Premature counting in JS `calculateFinancialSummary()` if Reg approved before Finance |
| **8** | **Rejected Financial Approval** | ৳1,500 | `total_paid=0`, excluded from all collections; visible in rejected counter only | `financial_approval_status='rejected'`, `total_paid=0`. Excluded from Central Finance (`fn_finance_compute_metrics` checks `financial_approval_status='approved'`).<br/>*Bug if Reg was approved:* `registrations_2027.payment_status` stays `'paid'`, so `rpc_get_financial_transparency_summary()` & `AdminDashboard` still count it! | `manual_registrations`, `registrations_2027` (if synced) | Central Finance: **৳0**.<br/>Legacy Transparency & Admin Overview (if reg approved): **+৳1,500**! | `rpc_reject_manual_financial` fails to set `payment_status = 'rejected'` or `'pending'` on `registrations_2027` |
| **9** | **Repeated Financial Approval** | ৳1,500 | Idempotent no-op after first approval; zero duplicate revenue or ledger rows | JS `approveFinancial` returns early on 2nd call. Direct SQL `rpc_approve_manual_financial` updates timestamps & inserts a 2nd `manual_registration_audit_logs` row, while `FTX-MAN-<id>` uses `ON CONFLICT DO NOTHING` (no duplicate row). | `manual_registrations`, `registrations_2027`, `financial_transactions`, `manual_registration_audit_logs` | Revenue remains **1x** (no double count in `total_paid` or `FTX-MAN-*`). | SQL RPC lacks early idempotency return & `FOR UPDATE` lock |

---

## 7. Historical Data Reconciliation (Access Limitation & Verification Queries)

### Access Limitation Statement
**Live production database access is unavailable from this execution environment** (isolated sandbox with no outbound network access and no local Supabase instance running via `supabase status`). Therefore, live aggregate row counts and BDT discrepancy figures could not be executed against production data.

### Read-Only SQL Verification Queries (Safe to Run in Supabase SQL Editor)

```sql
-- 1. Approved manual registrations summary by payment method
SELECT
  lower(trim(COALESCE(financial_method, payment_method, 'unknown'))) AS method,
  COUNT(*) AS record_count,
  COALESCE(SUM(registration_fee + COALESCE(parent_fee, 0)), 0) AS expected_fee_total,
  COALESCE(SUM(financial_amount), 0) AS submitted_financial_amount,
  COALESCE(SUM(total_paid), 0) AS total_paid_recorded
FROM public.manual_registrations
WHERE financial_approval_status = 'approved'
GROUP BY 1
ORDER BY 1;

-- 2. Approved manual CASH registrations synced to registrations_2027
--    that are MISSING from finance_hand_cash_collections (Central Finance gap)
SELECT
  COUNT(*) AS missing_cash_count,
  COALESCE(SUM(r.total_paid), 0) AS missing_cash_total_paid,
  COALESCE(SUM(r.registration_fee + COALESCE(r.parent_fee, 0)), 0) AS missing_cash_fee_sum
FROM public.registrations_2027 r
WHERE COALESCE(r.is_manual_registration, false) = true
  AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
  AND lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved'
  AND lower(trim(COALESCE(r.payment_method, ''))) = 'cash'
  AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
  AND NOT EXISTS (
    SELECT 1 FROM public.finance_hand_cash_collections hc
    WHERE hc.registration_id = r.id AND hc.status = 'VERIFIED'
  );

-- 3. Financially approved manual registrations NOT YET synced to registrations_2027
SELECT
  COUNT(*) AS unsynced_fin_approved_count,
  COALESCE(SUM(total_paid), 0) AS unsynced_total_paid
FROM public.manual_registrations m
WHERE m.financial_approval_status = 'approved'
  AND NOT EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.id = m.id);

-- 4. Custom/Fee-divergent manual records (total_paid <> registration_fee + parent_fee)
SELECT
  COUNT(*) AS divergent_count,
  COALESCE(SUM(r.total_paid), 0) AS sum_total_paid,
  COALESCE(SUM(r.registration_fee + COALESCE(r.parent_fee, 0)), 0) AS sum_fee_plus_parent,
  COALESCE(SUM(r.total_paid - (r.registration_fee + COALESCE(r.parent_fee, 0))), 0) AS net_variance
FROM public.registrations_2027 r
WHERE COALESCE(r.is_manual_registration, false) = true
  AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
  AND r.total_paid <> (r.registration_fee + COALESCE(r.parent_fee, 0));

-- 5. Manual bKash / Bank Transfer rows misclassified as PAYSTATION in registrations_2027
SELECT
  lower(trim(COALESCE(r.payment_method, ''))) AS method,
  COALESCE(r.gateway_provider, '<NULL>') AS gateway_provider,
  COUNT(*) AS count,
  COALESCE(SUM(r.total_paid), 0) AS total_paid_sum
FROM public.registrations_2027 r
WHERE COALESCE(r.is_manual_registration, false) = true
  AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
  AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
GROUP BY 1, 2;

-- 6. Check existing manual adjustments in Central Finance that may compensate for cash gaps
SELECT
  adjustment_code, target_metric, adjustment_type, amount, effective_date, approval_status, reason
FROM public.finance_adjustments
WHERE target_metric IN ('REGISTRATION_COLLECTION', 'CASH_BALANCE', 'BANK_BALANCE')
ORDER BY effective_date DESC, created_at DESC;

-- 7. Compare financial_transactions (FTX-MAN-*) vs Central Finance recognized manual amounts
SELECT
  COUNT(*) AS ftx_man_count,
  COALESCE(SUM(amount), 0) AS ftx_man_total,
  COALESCE(SUM(amount) FILTER (WHERE lower(trim(payment_method)) = 'cash'), 0) AS ftx_man_cash_total
FROM public.financial_transactions
WHERE id LIKE 'FTX-MAN-%';
```

---

## 8. Integration Architecture Diagrams

### 8.1 Current Broken Integration Architecture

```mermaid
flowchart TD
    Desk["Venue Registration Desk<br/>ManualRegistrationTab.tsx"] -->|"rpc_create_manual_registration<br/>(total_paid=0, status=pending)"| ManTbl[("manual_registrations")]
    ManTbl -->|"Super Admin Approval<br/>rpc_approve_manual_registration / financial"| RegTbl[("registrations_2027<br/>gateway_provider='PAYSTATION' default")]
    ManTbl -->|"Writes FTX-MAN-id"| FinTx[("financial_transactions<br/>(ORPHANED - NEVER READ)")]

    RegTbl -->|"payment_method = 'cash'<br/>EXCLUDED!"| X1["X Not in finance_hand_cash_collections"]
    RegTbl -->|"payment_method IN ('bkash','bank_transfer')<br/>gateway_provider = 'PAYSTATION'"| OnlineCol["Central Finance:<br/>Online Registration +<br/>Pending Gateway Settlement"]

    HC["+ Hand Cash Modal<br/>rpc_finance_record_hand_cash"] -->|"BLOCKS if payment_status='paid'!"| RegTbl
    HC --> HcTbl[("finance_hand_cash_collections")]
    HcTbl --> CashTx[("finance_cash_transactions")]

    CashTx --> CF["fn_finance_compute_metrics()<br/>Available Cash / Bank / Reports"]
    OnlineCol --> CF
```

### 8.2 Database Relationships & Missing Links

```mermaid
erDiagram
    manual_registrations ||--o| registrations_2027 : "main_registration_id (on reg approval only)"
    manual_registrations ||--o{ manual_registration_audit_logs : "registration_id"
    manual_registrations ||..o| financial_transactions : "FTX-MAN-id (write-only sink)"
    registrations_2027 ||--o| finance_hand_cash_collections : "registration_id (Hand Cash modal only)"
    finance_hand_cash_collections ||--|| finance_cash_transactions : "hand_cash_collection_id"
    finance_expenses ||--o{ finance_cash_transactions : "linked_expense_id"
    finance_reimbursements ||--o{ finance_cash_transactions : "linked_reimbursement_id"
    finance_sync_settings ||--o{ finance_expenses : "FOR UPDATE lock"
```

### 8.3 Recommended Corrected Integration Architecture

```mermaid
flowchart TD
    Desk["Venue Registration Desk<br/>ManualRegistrationTab.tsx"] -->|"rpc_create_manual_registration<br/>(Staging only, total_paid=0)"| ManTbl[("manual_registrations")]

    ManTbl -->|"Super Admin / Finance Approves<br/>FOR UPDATE lock + idempotent guard"| Gate{"Approval & Method Router"}
    Gate -->|"Cash"| CashSync["Upsert registrations_2027 (MANUAL_CASH)<br/>+ Idempotent Hand Cash Collection (HCS-MAN-id)<br/>+ Cash Ledger (CASH_RECEIVED)"]
    Gate -->|"Bank Transfer (Direct to Bank)"| BankSync["Upsert registrations_2027 (MANUAL_BANK)<br/>+ Verified Bank Settlement / Credit (STL-MAN-id)<br/>(Increases Available Bank directly)"]
    Gate -->|"bKash (Direct Desk Wallet)"| BkashSync["Upsert registrations_2027 (MANUAL_BKASH)<br/>(Tracked in Manual/Offline Digital Bucket,<br/>NOT PayStation Pending Gateway)"]

    CashSync --> CF["fn_finance_compute_metrics()<br/>Available Cash + Offline Reg"]
    BankSync --> CF2["fn_finance_compute_metrics()<br/>Available Bank + Bank Reg"]
    BkashSync --> CF3["fn_finance_compute_metrics()<br/>Verified Manual Digital Collection"]
```

---

## 9. Recommended Solution & Implementation Plan (Proposal Only — Not Implemented)

### 9.1 Architectural Objectives
1. **Single Authoritative Approval Bridge:** When a manual registration's payment is approved (via `rpc_approve_manual_registration` with `p_approve_payment = true` OR `rpc_approve_manual_financial`), route the money idempotently into Central Finance based on `financial_method`:
   - **Cash:** Set `gateway_provider = 'MANUAL_CASH'` on `registrations_2027` and idempotently insert a `VERIFIED` record (`HCS-MAN-<id>`) in `finance_hand_cash_collections` + `CASH_RECEIVED` in `finance_cash_transactions` (using `registration_amount = total_paid`).
   - **Bank Transfer:** Set `gateway_provider = 'MANUAL_BANK'` on `registrations_2027` and idempotently record a verified bank credit (`STL-MAN-<id>` in `finance_bank_settlements` or dedicated bank-transfer credit) so `Available Bank Balance` increases immediately without inflating `Pending Gateway Settlement`.
   - **bKash:** Set `gateway_provider = 'MANUAL_BKASH'` on `registrations_2027` and report it separately from PayStation `Pending Gateway Settlement` (or settle per operational bKash-to-bank policy).
2. **Use Actual Collected Amount (`total_paid` vs `registration_fee + parent_fee`):**
   - For manual registrations (`is_manual_registration = true`), Central Finance revenue queries should sum `COALESCE(r.total_paid, 0)` (not `registration_fee + parent_fee`) so custom/discounted payments (e.g. BDT 1,200) match cash/bank inflows exactly.
   - Update `calculateFinancialSummary()` (`src/utils/rules.ts`) and `rpc_get_financial_transparency_summary()` to include `parent_fee` and respect `financial_approval_status = 'approved'`.
3. **Fix Out-of-Order & Rejection State Bugs:**
   - **Client `ManualRegistrationService.approveRegistration()`:** Set `paymentStatus: hasPendingOrRejectedFin ? 'pending' : 'paid'` (matching SQL RPC).
   - **`rpc_approve_manual_financial`:** Add `FOR UPDATE` row lock, idempotent early return if already `'approved'`, and if `registrations_2027` row doesn't exist yet (financial approved before registration), ensure `rpc_approve_manual_registration` triggers the Central Finance cash/bank sync when syncing to `registrations_2027`.
   - **`rpc_reject_manual_financial` & `rpc_reject_manual_registration`:** Atomically set `payment_status = 'pending'`/`'rejected'`, zero `total_paid`, and void any linked `HCS-MAN-*` / `STL-MAN-*` / `CASH_RECEIVED` entry (blocked by balance guard if funds were already spent).
4. **Historical Data Backfill & Reconciliation:**
   - Run a one-time idempotent migration that inspects all existing approved manual registrations in `registrations_2027` lacking `finance_hand_cash_collections` (`HCS-MAN-%`) or settlement entries, checks against existing `finance_adjustments` to prevent double-counting, and backfills missing ledger rows with full audit log entries (`AUD-BACKFILL-*`).

### 9.2 Proposed Files & Database Objects to Touch (Upon Approval)

| Layer | Target | Planned Change |
| :--- | :--- | :--- |
| **SQL Migration** | New migration `20270603000000_venue_desk_central_finance_integration.sql` | Update `rpc_approve_manual_registration`, `rpc_approve_manual_financial`, `rpc_reject_manual_registration`, `rpc_reject_manual_financial`, `fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_official_report_data`, `rpc_finance_get_overview_transactions`, `rpc_finance_get_account_history`, `rpc_get_financial_transparency_summary`; add backfill block. |
| **Frontend Service** | `src/services/manualRegistrationService.ts` | Fix `approveRegistration` `paymentStatus` bug (`L796`); fix `rejectRegistration` `financialApprovalStatus` / `totalPaid` handling (`L851`); ensure `updateRegistrationDetails` calls secure RPC or syncs `registrations_2027`. |
| **Frontend Rules** | `src/utils/rules.ts` | Update `calculateFinancialSummary()` (`L479`) to include `parentFee` / `totalPaid` consistency and respect `financialApprovalStatus`. |
| **Tests** | `src/utils/manualRegistrationAndApproval.test.ts`, `src/utils/centralFinance.test.ts` | Add regression tests for Cash, bKash, Bank Transfer, Guardian, Custom Amount, Out-of-Order Approvals, Rejection Reversal, and Idempotency. |

### 9.3 Rollback & Regression Testing Strategy
- **Rollback:** Create companion `supabase/rollback/20270603000000_rollback.sql` restoring prior RPC definitions and deleting only rows tagged `'HCS-MAN-%'` / `'STL-MAN-%'` created by the new trigger/migration, leaving all pre-existing financial data intact.
- **Regression Suite:** Verify all 9 scenarios from Section 6, run existing `src/utils/*.test.ts` (`manualRegistrationAndApproval`, `manualRegApprovalAndParentPass`, `manualWorkflowEnhancement`, `centralFinance`, `revenueBreakdown`, `officialFinancialReport`, `rules`), and verify `rpc_finance_get_official_report_data().reconciliation.isReconciled === true`.

---

## 10. Verified Evidence Index

- **Venue Desk UI & Fee Calc:** [`src/components/admin/manual/ManualRegistrationTab.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualRegistrationTab.tsx#L89-L650)
- **Approval Queue UI:** [`src/components/admin/manual/ManualApprovalTab.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualApprovalTab.tsx#L204-L390)
- **Manual Service & Client Bug (`L796`, `L1093`):** [`src/services/manualRegistrationService.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts#L277-L1125)
- **Fee & Overview Summary Rules (`L359`, `L468`):** [`src/utils/rules.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/rules.ts#L359-L497)
- **Manual Registration Table & Legacy Sink (`financial_transactions`):** [`20270110000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270110000000_financial_transparency_dashboard_schema.sql#L114-L185), [`20270309000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270309000000_manual_registrations_separate_db_and_qr_security.sql#L42-L120)
- **Hardened Manual Financial/Reject RPCs:** [`20270322000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql#L830-L1007)
- **Latest Manual Create & Approve RPCs:** [`20270503000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270503000000_remove_default_male_gender.sql#L927-L1260)
- **Hand Cash Blocking Paid Registrations:** [`20270515010000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515010000_unified_donor_search_and_identity_link.sql#L630-L1150)
- **Central Finance Metrics & Overview Ledger:** [`20270515040000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515040000_bank_to_cash_internal_transfer.sql#L44-L848)
- **Account History (`CASH`, `BANK`, `PENDING_GATEWAY`):** [`20270515060000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515060000_interactive_balance_history_and_tx_management.sql#L47-L950)
- **Revenue Breakdown & Official Report:** [`20270523000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql#L14-L539), [`20270524000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270524000000_official_financial_report_rpc.sql#L308-L945)
- **Public Transparency Projection:** [`20270602000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270602000000_finance_popup_ledger_toggle.sql#L37-L249)
