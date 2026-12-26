# Venue Registration Desk — Complete Technical Analysis & Documentation

**System:** Police Lines School & College, Faridpur — Grand Reunion 2027 (`PLSCF 2027`)  
**Module:** Venue Registration Desk (`manualRegistration`) & Manual Approval Gate (`manualApproval`)  
**Document Purpose:** Complete architectural, functional, financial, and security specification detailing **all business logic**, **every location where amounts are calculated, staged, approved, and added**, and **known financial reconciliation nuances**.

---

## 1. Executive Summary & Architectural Design

The **Venue Registration Desk** is an isolated, dual-stage offline/on-site registration and payment intake system. It allows authorized desk staff (`registration_officer`, `admin`, and `super_admin`) to enroll students on-site, collect **Cash**, **bKash**, or **Bank Transfer** payments, and immediately print ID cards—while strictly withholding QR activation and official treasury inclusion until a **Super Admin** (or **Finance Manager** for financials) verifies and approves the record.

### Core Architectural Principles

1. **Database Isolation (Staging vs. Authoritative):**
   - On submission, manual entries are saved **only** to `public.manual_registrations` (and local cache `plscf_manual_registrations_v1`).
   - They are **never** written to `public.registrations_2027` or `AppStore.getRegistrations()` until Super Admin registration approval occurs.
2. **Dual Independent Approval Engine:**
   - **Registration & QR Approval** (`registration_approval_status`: `'pending' | 'approved' | 'rejected'`) controls QR code activation, gate entry, `registrations_2027` sync, `current_student_ids` lock, and Centralized ID Card (`IdCardStore`) inclusion.
   - **Financial & Treasury Approval** (`financial_approval_status`: `'none' | 'pending' | 'approved' | 'rejected'`) controls whether `total_paid` is recognized (`paid` vs `pending`), whether an entry is written to `public.financial_transactions`, and whether financial dashboards count the revenue.
   - Super Admins can either execute both together (**Verify Pay & Approve**) or act on each independently (**Approve Reg** vs **Approve ৳**).
3. **Intentional Decoupling from Online Portal Switches:**
   - `ManualRegistrationTab.tsx` and `rpc_create_manual_registration` intentionally **do not check** `registrationOpen`, `alumniRegistrationOpen`, or `currentStudentRegistrationOpen`. Venue staff can continue processing on-spot registrations even when public online registration is closed.
4. **Zero-Trust Financial Protection for Desk Staff:**
   - Desk staff (`registration_officer`, `admin`) can only view/edit registrations they personally created (`createdByAdminId === actor.id`) and can **only** edit `fullName`, `fullNameBn`, and `mobileNumber`. Any attempt to modify fees, payment amounts, payment status, approval status, or QR tokens is blocked on both the client (`PROTECTED_FINANCIAL_OR_APPROVAL_FIELDS`) and the database (`rpc_staff_update_manual_registration`).

---

## 2. Role-Based Access Control (RBAC) & Portal Routing

Defined in `src/types/index.ts` (`PORTAL_ROLE_CONFIGS`) and `src/components/AdminDashboard.tsx`:

| Role | Portal Slug | `manualRegistration` (Desk) | `manualApproval` (Approval Gate) | Capabilities & Scope |
| :--- | :--- | :---: | :---: | :--- |
| **`super_admin`** | `/admin/super-admin` | Yes (via sidebar) | Yes | View all staff records, full edit, approve/reject registrations, approve/reject financials, unified verify & approve. |
| **`admin`** | `/admin/admin` | Yes | No | Create venue registrations, view/edit **own** records (name & mobile only), reprint cards. |
| **`registration_officer`** | `/admin/registration` | Yes (Default tab) | No | Create venue registrations, view/edit **own** records (name & mobile only), reprint cards. |
| **`finance_manager`** | `/admin/finance` | No | Yes | Review/approve/reject manual financial amounts (`rpc_approve_manual_financial`, `rpc_reject_manual_financial`). |
| **`moderator`** | `/admin/moderator` | No | No | Read-only operational views (`allBookings`, `tickets`, `idCardManagement`, `notices`, `masterOverview`). |

> **Note on Database Authorization (`20270322000000_security_rpc_and_rls_hardening.sql`):**  
> - `rpc_create_manual_registration`: Requires `service_role` or an authenticated admin (`public.current_admin_role() IS NOT NULL`).  
> - `rpc_staff_update_manual_registration`: Enforces `created_by_admin_id = current_admin_id()` unless caller is `super_admin`.  
> - `rpc_approve_manual_registration` & `rpc_reject_manual_registration`: Restricted to `super_admin` or `admin` (or `service_role`).  
> - `rpc_approve_manual_financial` & `rpc_reject_manual_financial`: Restricted to `super_admin` or `finance_manager` (or `service_role`).

---

## 3. Where & How the Amount Is Added (End-to-End Financial Lifecycle)

This section traces the **exact code paths and database tables** where monetary amounts are calculated, stored, verified, and aggregated.

```mermaid
flowchart TD
    A["1. Desk Form UI<br/>ManualRegistrationTab.tsx<br/>calculateTotalFee()"] -->|"submittedAmount (default = totalPayable)<br/>paymentMethod: Cash / bKash / Bank Transfer"| B["2. Create Service & RPC<br/>ManualRegistrationService.createManualRegistration()<br/>rpc_create_manual_registration()"]
    B -->|"Writes ONLY to staging<br/>total_paid = 0, payment_status = 'pending'<br/>financial_approval_status = 'pending'"| C[("public.manual_registrations<br/>+ localStorage plscf_manual_registrations_v1")]

    C -->|"Pending State<br/>(Excluded from official totals)"| D["Visible in Pending Counters:<br/>• Staff Desk: pendingPaymentCount<br/>• Approval Tab: stats.pendingFinAmount<br/>• Breakdown: totalPendingCollection<br/>• Public Transparency: total_pending_collection"]

    C -->|"Super Admin / Finance Approval"| E{"Approval Action"}
    E -->|"Verify Pay & Approve<br/>(p_approve_payment = true)"| F["rpc_approve_manual_registration()"]
    E -->|"Approve ৳ Independently"| G["rpc_approve_manual_financial()"]
    E -->|"Approve Reg Only<br/>(p_approve_payment = false)"| H["Registration Approved Only<br/>total_paid stays 0, status='pending'"]

    F --> I["Updates manual_registrations:<br/>total_paid = v_paid_amt, payment_status = 'paid'<br/>financial_approval_status = 'approved'"]
    G --> I

    F --> J[("Upserts public.registrations_2027<br/>& AppStore + IdCardStore")]
    G -->|"Updates if already synced"| J

    F --> K[("Inserts public.financial_transactions<br/>id = 'FTX-MAN-' || id<br/>transaction_type = 'income'<br/>source_type = 'registration_fee'")]
    G --> K

    J --> L["Downstream Revenue & Totals"]
```

### Stage 1 — Fee Calculation in the Desk UI (`ManualRegistrationTab.tsx`)

1. **Fee Settings Source:**  
   `const feeSettings = useMemo(() => AppStore.getFeeSettings(), []);` (`ManualRegistrationTab.tsx:89`).  
   Default values in `INITIAL_FEE_SETTINGS` (`src/services/store.ts:183-186`):
   - `formerStudentFee`: `1500` BDT
   - `currentStudentFee`: `500` BDT
   - `parentFee`: `1500` BDT (note: `calculateTotalFee` falls back to `500` if `feeSettings.parentFee` is unset/non-numeric)
   - `gatewayChargePercent`: `2`% (for online PayStation only — **NOT** applied at the Venue Desk)

2. **Calculated Payable Amount (`ManualRegistrationTab.tsx:241-244`):**
   ```ts
   const calculatedFees = useMemo(
     () => calculateTotalFee(category, feeSettings, 0, effectiveHasParent),
     [category, feeSettings, effectiveHasParent]
   );
   ```
   Inside `calculateTotalFee` (`src/utils/rules.ts:372-388`):
   - `registrationFee` = `feeSettings.formerStudentFee` (for `'former'`) or `feeSettings.currentStudentFee` (for `'current'`)
   - `parentFee` = `effectiveHasParent ? configuredParentFee : 0`
   - `donationAmount` = `0` (the Venue Desk form does not collect standalone/embedded donations)
   - `totalPayable` = `registrationFee + parentFee`
   - **No 2% gateway charge** is added at the desk.

3. **Editable Payment Input (`submittedAmount`):**
   - `submittedAmount` (`ManualRegistrationTab.tsx:194`) automatically tracks `calculatedFees.totalPayable` (`ManualRegistrationTab.tsx:248-252`) until the operator types a custom number (`amountManuallyEdited = true`).
   - That input (`amtNum = Number(submittedAmount) || 0`) is passed as `financialAmount` into `ManualRegistrationService.createManualRegistration(...)`.

---

### Stage 2 — Staging on Creation (Amount Is **NOT** Added to Revenue Yet)

Executed by `ManualRegistrationService.createManualRegistration` (`src/services/manualRegistrationService.ts:278-545`) and `public.rpc_create_manual_registration` (`supabase/migrations/20270503000000_remove_default_male_gender.sql:927-1100`):

1. **Fields Recorded on Creation:**
   - `registration_fee` = `input.registrationFee` (fallback: `500` current / `1500` former)
   - `parent_fee` = `input.hasParent ? Number(input.parentFee ?? configuredParentFee) : 0`
   - `donation_amount` = `0`
   - `financial_amount` = `GREATEST(0, input.financialAmount)` (the amount entered by desk staff)
   - `financial_method` = `'Cash' | 'bKash' | 'Bank Transfer'`
   - `payment_method` (normalized) = `'cash' | 'bkash' | 'bank_transfer'`
   - `financial_reference` / `transaction_id` = Trx/Token ID (mandatory for bKash/Bank Transfer, optional receipt ref for Cash)
   - `total_paid` = **`0`** (strictly zero until Super Admin / Finance approval)
   - `payment_status` = **`'pending'`**
   - `registration_approval_status` = **`'pending'`**
   - `financial_approval_status` = **`'pending'`** (in RPC, unconditionally `'pending'`; in JS service, `finAmt > 0 ? 'pending' : 'none'`)

2. **Where It Appears While Pending:**
   - **Local Storage:** `plscf_manual_registrations_v1` (via `writeManualStorage`).
   - **Database:** `public.manual_registrations` ONLY.
   - **Audit Log:** `public.manual_registration_audit_logs` (`CREATE_MANUAL_REGISTRATION`) + `FinancialService.recordAuditLog` (`entity_type: 'expense'`, `action: 'create'`, `updated_amount: finAmt`).
   - **Pending Counters (Excluded from Official Revenue):**
     - `ManualRegistrationTab` top strip: `staffStats.pendingPaymentCount`
     - `ManualApprovalTab` KPI card: `stats.pendingFinAmount` & `stats.pendingFinCount`
     - `ManualRegistrationService.getFinancialBreakdown().totalPendingCollection`
     - `FinancialService.computeLocalFinancialSummary().total_pending_collection` (shown in `FinancialTransparencyDashboard` as `"Pending Review — Awaiting Approval (Excluded)"`)

---

### Stage 3 — Where the Amount Is Officially Added (Approval Actions)

There are **three** approval methods in `ManualRegistrationService` (`src/services/manualRegistrationService.ts`) and their corresponding PostgreSQL `SECURITY DEFINER` RPCs:

#### A. Unified Approval: `verifyPaymentAndApproveRegistration` (`ManualRegistrationService:676`)
Triggered by **"Verify Pay & Approve"** in `ManualApprovalTab.tsx`. Calls `rpc_approve_manual_registration(..., p_approve_payment = true)`.

- **Amount Resolution Formula (JS & SQL):**
  ```sql
  v_paid_amt := CASE
    WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount
    WHEN COALESCE(v_rec.registration_fee, 0) > 0 THEN v_rec.registration_fee
    WHEN v_rec.category = 'current' THEN 500
    ELSE 1500
  END;
  ```
- **Places Updated / Added:**
  1. **`public.manual_registrations`**: Sets `registration_approval_status = 'approved'`, `financial_approval_status = 'approved'`, `payment_status = 'paid'`, `total_paid = v_paid_amt`, `synced_to_main_at = now()`, `main_registration_id = v_rec.id`.
  2. **`public.registrations_2027`** (Upsert `ON CONFLICT (id) DO UPDATE`): Inserts/updates the full record with `payment_status = 'paid'`, `financial_approval_status = 'approved'`, `total_paid = v_paid_amt`, `registration_fee`, `parent_fee`, `is_manual_registration = true`.
  3. **`public.financial_transactions`** (Idempotent Insert):
     - `id`: `'FTX-MAN-' || v_rec.id` (`ON CONFLICT (id) DO NOTHING`)
     - `transaction_type`: `'income'`
     - `source_type`: `'registration_fee'`
     - `reference_id`: `v_rec.id`
     - `amount`: `v_paid_amt`
     - `payment_method`: `COALESCE(v_rec.financial_method, 'Cash')`
     - `gateway_trx_id`: `v_rec.financial_reference`
  4. **`public.current_student_ids`**: If `category = 'current'` and `student_id` is present, marks `registration_status = 'REGISTERED'` and `registered_by_reg_id = v_rec.id`.
  5. **Client Stores**: Updates `plscf_manual_registrations_v1`, upserts into `AppStore` (`registrations_2027` cache), and calls `IdCardStore.syncWithRegistrations()`.
  6. **Audit Logs**: Inserts `APPROVE_AND_SYNC_TO_MAIN` in `manual_registration_audit_logs` and logs to `FinancialService.recordAuditLog`.

#### B. Independent Financial Approval: `approveFinancial` (`ManualRegistrationService:908`)
Triggered by **"Approve ৳"** in `ManualApprovalTab.tsx`. Calls `rpc_approve_manual_financial(...)`.

- **Guard:** Idempotent — returns early in JS if `existing.financialApprovalStatus === 'approved'`; rejects if `financialAmount <= 0`.
- **Amount Resolution Formula:**
  - Client JS: `amount = Number(existing.financialAmount) || 0`
  - SQL RPC: `v_amt := GREATEST(0, COALESCE(v_rec.financial_amount, v_rec.registration_fee, 0))`
- **Places Updated / Added:**
  1. **`public.manual_registrations`**: Sets `financial_approval_status = 'approved'`, `payment_status = 'paid'`, `total_paid = v_amt`.
  2. **`public.registrations_2027`**: Updates matching row (if already synced via prior registration approval) with `financial_approval_status = 'approved'`, `payment_status = 'paid'`, `total_paid = v_amt`.
  3. **`public.financial_transactions`**: Inserts `'FTX-MAN-' || v_rec.id` with `amount = v_amt` (`ON CONFLICT (id) DO NOTHING`).
  4. **Client Stores**: Updates `plscf_manual_registrations_v1`, updates `AppStore` if present, and syncs `IdCardStore`.
  5. **Audit Logs**: Inserts `APPROVE_MANUAL_PAYMENT` in `manual_registration_audit_logs` and logs to `FinancialService.recordAuditLog`.

#### C. Registration-Only Approval: `approveRegistration` (`ManualRegistrationService:770`)
Triggered by **"Approve Reg"** in `ManualApprovalTab.tsx`. Calls `rpc_approve_manual_registration(..., p_approve_payment = false)`.

- **Amount Behavior:**
  - If `financial_amount > 0` and `financial_approval_status` is `'pending'` or `'rejected'`, **`total_paid` stays `0`** and **`payment_status` stays `'pending'`**.
  - The student's QR code is activated and the record is synced to `registrations_2027`, but **no money is added** to treasury/revenue totals until `approveFinancial` is separately triggered.

---

### Stage 4 — Downstream Totals, Dashboards & Reports Where the Amount Is Counted

| Consumer / Report | File / RPC | Formula / Field Summed | Filter Applied to Manual Registrations |
| :--- | :--- | :--- | :--- |
| **Manual Financial Breakdown** | `ManualRegistrationService.getFinancialBreakdown()` (`manualRegistrationService.ts:1091`) | `totalManualCollection`: `SUM(totalPaid \|\| financialAmount)` | `financialApprovalStatus === 'approved'` from `manual_registrations` (zero double-counting with online `AppStore`). |
| **Admin Dashboard Overview KPI** | `AdminDashboard.tsx:1207` → `calculateFinancialSummary()` (`src/utils/rules.ts:471`) | `totalRegistrationRevenue`: `SUM(r.registrationFee)` | `paymentStatus === 'paid' && !r.isDemo` in `AppStore` (Note: uses `registrationFee`, **excludes** `parentFee`). |
| **Bookings & Payments Tabs** | `AdminDashboard.tsx:3282, 5225` | `SUM(r.totalPaid)` | All synced records in `AppStore` (`registrations_2027`). |
| **Daily Analytics & Event Rules** | `DailyAnalyticsTab.tsx`, `aggregatePaymentAnalytics()` (`src/utils/eventRules.ts:610`) | `SUM(r.totalPaid)` | `r.paymentStatus === 'paid'`. |
| **Public Financial Transparency (Cloud RPC)** | `rpc_get_financial_transparency_summary()` (`20270515010000`) | `SUM(r.registration_fee)` from `registrations_2027` | `payment_status = 'paid' AND gateway_environment = 'production'` (Note: sums `registration_fee` only, **not** `parent_fee`). |
| **Public Financial Transparency (Offline Fallback)** | `FinancialService.computeLocalFinancialSummary()` (`financialService.ts:627`) | `SUM(r.financialAmount \|\| r.totalPaid \|\| 0)` | `financialApprovalStatus === 'approved'`. |
| **Central Finance Metrics, Revenue Breakdown & Official Report** | `fn_finance_compute_metrics()` (`20270515030000`), `rpc_finance_get_revenue_breakdown()` (`20270523000000`), `rpc_finance_get_official_report()` (`20270524000000`) | `SUM(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0))` | `payment_status = 'paid'`, `gateway_environment = 'production'`, `(is_manual_registration = false OR financial_approval_status = 'approved')`, **AND `payment_method <> 'cash'` & `gateway_provider <> 'HAND_CASH'`**. |

---

### Important Financial Nuances & Reconciliation Findings (Verified in Code)

1. **Cash Manual Registrations vs. Central Finance (`fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, `rpc_finance_get_official_report`):**
   - When a manual registration is paid via **bKash** (`payment_method = 'bkash'`) or **Bank Transfer** (`payment_method = 'bank_transfer'`) and approved, it passes `lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'` and is counted in Central Finance's `v_db_gateway_reg_collection` / `onlineRegistration` bucket.
   - However, when a manual registration is paid via **Cash** (`payment_method = 'cash'`) at the Venue Desk and approved via `rpc_approve_manual_registration` or `rpc_approve_manual_financial`, the RPC writes to `public.financial_transactions` (`FTX-MAN-<id>`), **NOT** to `public.finance_hand_cash_collections`.
   - Because `fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, and `rpc_finance_get_official_report` exclude `payment_method = 'cash'` from the `registrations_2027` query (assuming cash inflows come exclusively from `finance_hand_cash_collections`), **a Cash Venue Desk registration is counted in `legacyRegPortalTotalPaid` (`SUM(r.total_paid)`), `ManualRegistrationService.getFinancialBreakdown()`, and `rpc_get_financial_transparency_summary()`, but is NOT automatically added to Central Finance's `offlineRegistration` (`finance_hand_cash_collections`) unless also recorded in Hand Cash Collection (or reconciled via `finance_adjustments`)**.
   - In `rpc_finance_get_revenue_breakdown()`, this exact difference is tracked in the Reconciliation Bridge as `(v_offline_reg_total - v_legacy_hand_cash_reg_total)`.

2. **Custom Amount / Parent Fee Divergence (`total_paid` vs. `registration_fee` vs. `registration_fee + parent_fee`):**
   - `rpc_approve_manual_registration` sets `total_paid = financial_amount` (e.g., if `hasParent = true`, `1500 + 1500 = 3000`, or any custom edited amount).
   - `registration_fee` retains the base fee (`1500` or `500`), and `parent_fee` retains the guardian fee (`1500` / configured fee).
   - Therefore, queries summing `total_paid` (e.g., `Payments` tab, `ManualApprovalTab`, `aggregatePaymentAnalytics`) reflect `financial_amount`, whereas `calculateFinancialSummary()` and `rpc_get_financial_transparency_summary()` sum `registration_fee` only (excluding `parent_fee` and custom overrides).

3. **Hardcoded UI Label for Parent Fee (`ManualRegistrationTab.tsx:1471, 1485`):**
   - The UI label displays `+৳1,500` statically (`Accompanying Parent / Guardian Pass (Optional • +৳1,500)`), while the actual calculation uses `AppStore.getFeeSettings().parentFee` dynamically (which defaults to `1500` in `INITIAL_FEE_SETTINGS` or `500` fallback in `calculateTotalFee`).

---

## 4. Complete Business & Validation Logic

### 4.1 Sub-Views & Staff Dashboard (`ManualRegistrationTab.tsx`)
- **Sub-View A (`form`):** Full registration form with live card preview object (`previewStudentRecord`).
- **Sub-View B (`myRegistrations`):**
  - Scoped via `ManualRegistrationService.getRegistrationsForStaff(currentAdmin.id, isSuperAdmin)`:
    - `super_admin` sees **all** manual registrations across all desk officers.
    - `admin` / `registration_officer` sees **only** records where `createdByAdminId === currentAdmin.id`.
  - Computes 5 live counters via `ManualRegistrationService.getStats`: `Total Created`, `Pending Approval`, `Payment Pending`, `Approved`, `Rejected`.
  - Supports search (name, mobile, reg ID, student ID), status filter (`all`, `pending`, `approved`, `rejected`), cloud refresh (`syncFromSupabase`), **Card & Print** (`TicketView` modal), and **Edit Name/Mobile**.

### 4.2 Category Rules & Current Student ID Verification
- **Former Student (`'former'`):**
  - Base fee: `feeSettings.formerStudentFee` (`৳1,500`).
  - Passing years: `1962` to `2026`. Optional `lastClassAttended` (defaults to `'SSC'`).
  - Batch name defaults to `SSC <passingYear>` if `batchNameInput` is empty.
- **Current Student (`'current'`):**
  - Base fee: `feeSettings.currentStudentFee` (`৳500`).
  - Mandatory `studentId` verified against `StudentIdService.verifyStudentIdAsync(rawId)` **and** checked against non-rejected records in `manual_registrations` to prevent reuse while pending approval.
  - On valid verification (`status === 'AVAILABLE'`), auto-fills and locks `fullName`, `currentClass`, `passingYear` (`academicYear`), `batchNameInput`, and `mobileNumber` (if present and empty).
  - Form sections remain hidden until `idVerificationResult?.success` is `true`.

### 4.3 Duplicate Detection (Cross-Database)
Checked in real-time warning (`duplicateWarning`), client submit (`createManualRegistration`), and server RPC (`rpc_create_manual_registration`):
- **Scope:** Combined `registrations_2027` + `manual_registrations` (excluding `registrationApprovalStatus === 'rejected'`).
- **Client rules (`createManualRegistration`):**
  - Rejects if `studentId` (case-insensitive) matches any existing record (`DUPLICATE_RECORD`).
  - Rejects if normalized 11-digit BD mobile (`01XXXXXXXXX`) **AND** lowercased `fullName` match (`DUPLICATE_RECORD`). (Note: real-time UI `duplicateWarning` warns on mobile match alone).
- **Server RPC rules (`rpc_create_manual_registration`):**
  - Rejects if `upper(student_id)` exists in either table (`DUPLICATE_STUDENT_ID`).
  - Rejects if normalized `mobile_number` exists in either table (`DUPLICATE_MOBILE`).

### 4.4 Photo Capture, Compression & Storage
- Accepts live camera (`SynchronizedCameraCardModal`) or file upload (`image/jpeg`, `image/png`, `image/webp` validated by `readValidatedImage`).
- Compresses via `compressImageTo200KB` and uploads via `StudentPhotoStorageService.uploadStudentPhoto` (bucket `student-photos`), falling back to compressed base64 data URL if storage upload fails offline (and retrying upload during `createManualRegistration`).
- Mandatory for the student; also mandatory for the accompanying parent if `hasParent` is enabled.

### 4.5 Accompanying Parent / Guardian Pass Logic
- Eligibility controlled by `isGuardianEligible(category, gender, effectiveCurrentClass)` (`src/utils/rules.ts:75-87`):
  - **Female students** (both `'former'` and `'current'`): **Eligible**.
  - **Current male students**: Eligible **only** if `isStudentBelowClass6(currentClass)` (Play, Nursery, KG, Class 1–5; Class 6+ excluded).
  - **Former male students**: **Not eligible**.
- If gender changes so the student is no longer eligible, `setHasParent(false)` is triggered automatically.
- When `hasParent` is enabled, `validateRegistrationData` requires: `parentName` (≥ 2 chars), `parentPhotoUrl`, `parentAge`, `parentPhone` (valid 11-digit BD mobile), and `parentRelation` (`Father | Mother | Sister | Husband`).

### 4.6 Payment Validation Rules
- **Cash:** `financialAmount > 0` required (`transactionOrTokenId` optional receipt ref).
- **bKash / Bank Transfer:** Both `financialAmount > 0` (client) and non-empty `transactionOrTokenId` (`financialReference`) are mandatory.
- Optional payment slip/screenshot (`documentUrl`, `documentName`) read as Data URL and inspectable in `ManualApprovalTab` (`Slip` preview & download).

### 4.7 ID & QR Token Generation
- **Registration ID:** `PLSCF-2027-C<4-digits>` (current) or `PLSCF-2027-F<4-digits>` (former), collision-checked across both `AppStore` and `manual_registrations` (`generateUniqueManualRegId`).
- **QR Token:** 6-character unique token (`generateUniqueSixCharToken`), collision-checked across both databases.

### 4.8 Ticket Printing, QR Verification & Gate Security
- **Immediate Card Printing:** After submission, `TicketView` opens immediately for printing, displaying an amber warning banner: `MANUAL TICKET — PENDING SUPER ADMIN APPROVAL (UNVERIFIED)`.
- **Authoritative QR Scanner Enforcement (`rpc_verify_student_qr`):**
  1. Searches `registrations_2027` first.
  2. If not found in `registrations_2027`, searches `manual_registrations`:
     - If `registration_approval_status === 'rejected'` → returns `REGISTRATION_REJECTED` (`"ID Card Not Approved by Admin: Registration has been rejected by Super Admin."`).
     - Otherwise → returns `PENDING_APPROVAL` (`"ID Card Not Approved by Admin: Pending Super Admin approval & payment verification."`).
  3. Only once approved and synced into `registrations_2027` (with `registration_approval_status = 'approved'` and `payment_status = 'paid'`) does QR scanning return `VERIFIED` and permit gate/meal/kit access.

### 4.9 Rejection & Rollback Behavior
- **Reject Registration (`rejectRegistration` / `rpc_reject_manual_registration`):**
  - Requires a non-empty `reason` for audit integrity.
  - Sets `registration_approval_status = 'rejected'`, `payment_status = 'rejected'`, `total_paid = 0`.
  - Deletes any matching manual row from `registrations_2027`, removes it from `AppStore`, and re-syncs `IdCardStore` so the card/QR is permanently deactivated.
- **Reject Financial (`rejectFinancial` / `rpc_reject_manual_financial`):**
  - Sets `financial_approval_status = 'rejected'`, `total_paid = 0` in both `manual_registrations` and `registrations_2027` (if synced).
  - Leaves `registration_approval_status` untouched (independent lifecycle).

### 4.10 Restricted Desk Staff Edit vs. Super Admin Edit
- **Desk Staff (`staffUpdateStudentDetails` / `rpc_staff_update_manual_registration`):**
  - Verifies ownership (`createdByAdminId === actor.id`).
  - Rejects any payload containing keys from `PROTECTED_FINANCIAL_OR_APPROVAL_FIELDS` (`registrationFee`, `parentFee`, `donationAmount`, `totalPaid`, `financialAmount`, `financialApprovalStatus`, `paymentStatus`, `registrationApprovalStatus`, `qrToken`, etc.) with `FORBIDDEN_FINANCIAL_EDIT`.
  - Validates name (≥ 2 chars) and 11-digit BD mobile (checking duplicate mobile across both tables).
  - Syncs updated name/mobile to `manual_registrations`, `registrations_2027` (if approved), and `IdCardStore`.
- **Super Admin (`updateRegistrationDetails`):**
  - Allowed to edit `fullName`, `mobileNumber`, `email`, `batchName`, `studentId`, `tShirtSize`, `address`, `notes` via `ManualApprovalTab` modal (`Edit`), updating both `manual_registrations` and `AppStore` / `IdCardStore`. *(Note: the UI edit modal does not expose `financialAmount` or `totalPaid` directly).*

---

## 5. File & Database Reference Map

| Layer | File / Object | Responsibility |
| :--- | :--- | :--- |
| **Desk UI** | [`src/components/admin/manual/ManualRegistrationTab.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualRegistrationTab.tsx) | On-site registration form, Student ID verification, fee calculation, payment inputs, staff dashboard, restricted edit modal. |
| **Approval UI** | [`src/components/admin/manual/ManualApprovalTab.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/manual/ManualApprovalTab.tsx) | Super Admin / Finance approval queue, KPI cards, slip viewer, independent & unified approval/rejection actions. |
| **Service Layer** | [`src/services/manualRegistrationService.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/manualRegistrationService.ts) | `ManualRegistrationService`, local storage (`plscf_manual_registrations_v1`), RPC invocations, `getStats`, `getFinancialBreakdown`, `IdCardStore` sync. |
| **Rules & Validation** | [`src/utils/rules.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/rules.ts) | `calculateTotalFee`, `isGuardianEligible`, `validateRegistrationData`, `calculateFinancialSummary`. |
| **Portal Routing & Types** | [`src/types/index.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/types/index.ts) & [`src/components/AdminDashboard.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/AdminDashboard.tsx) | `PORTAL_ROLE_CONFIGS`, `ManualRegistrationInput`, `RegistrationRecord`, tab wiring (`manualRegistration`, `manualApproval`). |
| **Ticket / Card** | [`src/components/TicketView.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/TicketView.tsx) & [`src/services/idCardStore.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/idCardStore.ts) | Pending approval ticket banner; `syncWithRegistrations()` filtering for `paid` + `approved` records. |
| **Financial Transparency** | [`src/services/financialService.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/financialService.ts) & [`src/components/financials/FinancialTransparencyDashboard.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/financials/FinancialTransparencyDashboard.tsx) | `rpc_get_financial_transparency_summary` + local fallback (`total_manual_collection`, `total_pending_collection`). |
| **DB Schema & Base RPCs** | [`supabase/migrations/20270309000000_manual_registrations_separate_db_and_qr_security.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270309000000_manual_registrations_separate_db_and_qr_security.sql) | `manual_registrations`, `manual_registration_audit_logs`, `rpc_verify_student_qr`, `rpc_lookup_ticket`. |
| **DB Security Hardening** | [`supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql) | Role checks & `REVOKE ... FROM PUBLIC, anon` on all manual registration/approval RPCs. |
| **Latest Create/Approve RPCs** | [`supabase/migrations/20270503000000_remove_default_male_gender.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270503000000_remove_default_male_gender.sql) | Latest `rpc_create_manual_registration` (strict gender check) and `rpc_approve_manual_registration`. |
| **Finance Reporting RPCs** | [`20270515030000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515030000_overview_dashboard_metrics_and_ledger.sql), [`20270523000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql), [`20270524000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270524000000_official_financial_report_rpc.sql) | Central finance metrics, revenue breakdown & reconciliation bridge, and official financial report. |
