# Central Finance & Expenses — Complete Technical Analysis & Documentation

**System:** Police Lines School & College, Faridpur — Grand Reunion 2027 (`PLSCF 2027`)  
**Module:** Central Finance & Expenses (`centralFinance` tab → `CentralFinanceWorkspace.tsx`)  
**Access:** Strictly **Super Admin** (`isSuperAdminAccount` in `AdminDashboard.tsx` & `finance_require_super_admin()` in PostgreSQL)  
**Document Purpose:** Complete architectural, accounting, mathematical, and security specification detailing **where every amount is added or deducted**, **all business logic and balance guards**, and **all database tables/RPCs**.

---

## 1. Executive Summary & Architecture

The **Central Finance & Expenses** system is a Supabase-authoritative, double-entry-style treasury, expense, reimbursement, and public-transparency engine introduced in the `20270513`–`20270602` database migrations.

### Key Design Principles

1. **100% Database-Authoritative (No Offline Local Mutations):**
   - Unlike legacy client-cached tabs, `CentralFinanceWorkspace.tsx` and `CentralFinanceService` never fall back to `localStorage` for mutations. If Supabase is unreachable, mutations are paused with a retry banner (`unavailableError`).
   - Live UI updates are driven by `CentralFinanceService.subscribeRealtime(...)` across all `finance_*` tables, `registrations_2027`, and `donations`, plus configurable auto-refresh polling (`syncSettings.auto_refresh_enabled`).
2. **Strict Separation of Three Financial Buckets:**
   - **Available Cash Balance** (Physical cash on hand — immediately spendable).
   - **Available Bank Balance** (Verified bank settlements + cash deposits - bank withdrawals/expenses — immediately spendable).
   - **Pending Gateway Settlement** (Online collections not yet settled into the bank — **strictly excluded** from Available Cash and Available Bank Balances).
3. **Serialized Concurrency & Balance Guards:**
   - Every balance-affecting RPC (`rpc_finance_save_expense`, `rpc_finance_save_cash_transaction`, `rpc_finance_save_bank_settlement`, `rpc_finance_record_reimbursement`, `rpc_finance_delete_expense`, `rpc_finance_online_payment_action`) acquires a row lock (`SELECT 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE`) before reading metrics and committing, preventing race conditions and negative balances.
4. **Immutable Append-Only Audit Trails:**
   - `finance_audit_logs`, `finance_approval_history`, and `finance_publication_history` are protected by database triggers (`fn_finance_prevent_mutation`) that reject any `UPDATE` or `DELETE`.

### Workspace Navigation (11 Sections)

Implemented in [`CentralFinanceWorkspace.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/CentralFinanceWorkspace.tsx):

| Section ID | Label | Primary Component | Purpose |
| :--- | :--- | :--- | :--- |
| `overview` | Overview | `FinanceOverviewView` | Revenue breakdown, Available Cash/Bank/Pending cards (clickable account history), collection cards, bank reconciliation, category spending, and unified transaction ledger. |
| `expenses` | Expenses | `FinanceExpensesView` | Searchable/filterable expense ledger, detail drawer, voiding, editing, and quick receipt upload. |
| `categories` | Categories | `FinanceCategoriesView` | Unlimited hierarchical expense categories & subcategories, drag/drop sort order, active/inactive/archive, homepage visibility. |
| `settlements` | Bank Settlements | `FinanceBankSettlementsView` | Record/void verified gateway-to-bank settlements with weekly & monthly summaries. |
| `cash` | Cash Management | `FinanceCashManagementView` | Hand Cash collections CRUD, internal transfers (`CASH_TO_BANK` / `BANK_TO_CASH`), opening cash, and cash adjustments. |
| `reimbursements` | Reimbursements | `FinanceReimbursementsView` | Settle approved `PERSONAL_ADVANCE` expenses from Bank or Cash without double-counting. |
| `documents` | Receipts & Docs | `FinanceDocumentsVaultView` | Central vault of all uploaded receipts/vouchers (`finance-documents` private bucket) with signed-URL viewer. |
| `adjustments` | Sync & Adjustments | `FinanceAdjustmentsAndSyncView` | Switch `AUTO_SYNC` / `MANUAL_ADJUSTMENT` / `HYBRID` modes, view formula breakdown, create/approve adjustments, inspect sync logs. |
| `reports` | Reports (16) | `FinanceReportsCenterView` | Export 16 verified datasets to CSV, PDF, or Print. |
| `audit` | Audit Trail | `FinanceAuditTrailView` | View immutable `finance_audit_logs`. |
| `governance` | Governance Settings | `FinancialTransparencyControlPanel` | Control public homepage transparency visibility toggles, Asia/Dhaka schedule window, and layout. |

> **Legacy Note:** The `finance_manager` portal (`/admin/finance`) uses the separate legacy `'finances'` tab (`BudgetManagementTab.tsx`) rather than `centralFinance`, which is gated exclusively to `super_admin`.

---

## 2. Where Every Amount Is Added, Transferred, or Deducted

The authoritative calculation engine is **`public.fn_finance_compute_metrics()`** (latest definition in [`20270515040000_bank_to_cash_internal_transfer.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515040000_bank_to_cash_internal_transfer.sql)).

```mermaid
flowchart LR
    subgraph Inflows["INFLOWS (Where Money Enters)"]
        OR["Online Registrations<br/>(registrations_2027: paid, prod, non-cash)"]
        OD["Online Donations<br/>(registrations_2027.donation_amount + donations)"]
        HC["Hand Cash Collections<br/>(rpc_finance_record_hand_cash)<br/>CASH_REGISTRATION / CASH_DONATION"]
        OC["Other Cash / Opening Balances<br/>(finance_cash_transactions + finance_sync_settings)"]
    end

    subgraph Buckets["TREASURY BUCKETS"]
        PG["Pending Gateway Settlement<br/>= Online Collections - Verified Settlements"]
        BANK["Available Bank Balance"]
        CASH["Available Cash Balance"]
    end

    subgraph Outflows["OUTFLOWS (Where Money Leaves)"]
        EB["Bank Expenses<br/>(payment_source = 'BANK')"]
        EC["Cash Expenses<br/>(payment_source = 'CASH')"]
        PA["Personal Advance Expenses<br/>(payment_source = 'PERSONAL_ADVANCE')"]
        RMB["Reimbursements<br/>(rpc_finance_record_reimbursement)"]
    end

    OR --> PG
    OD --> PG
    PG -->|"Verified Bank Settlement<br/>(rpc_finance_save_bank_settlement)"| BANK
    HC -->|"CASH_RECEIVED (0% fee)"| CASH
    OC --> CASH
    OC -->|"opening_bank_balance"| BANK
    CASH <-->|"CASH_TO_BANK / BANK_TO_CASH<br/>(rpc_finance_save_cash_transaction)"| BANK

    BANK -->|"Deducts"| EB
    CASH -->|"Deducts (+ CASH_EXPENSE row)"| EC
    PA -->|"Increases Outstanding Liability<br/>(No Cash/Bank deduction yet)"| RMB
    RMB -->|"Paid from BANK"| BANK
    RMB -->|"Paid from CASH (+ CASH_REIMBURSEMENT)"| CASH
```

### 2.1 Inflows — Where Revenue & Cash Are Added

1. **Online Registration Collection (`v_db_gateway_reg_collection`):**
   - **Source Table:** `public.registrations_2027`
   - **Formula:** `SUM(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0))`
   - **Filter:**
     - `lower(trim(COALESCE(r.payment_status, ''))) = 'paid'`
     - `COALESCE(r.gateway_environment, 'production') = 'production'`
     - `COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved'`
     - `COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'` AND `lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'`
     - `NOT EXISTS` in `finance_hand_cash_collections` (`status = 'VERIFIED' AND registration_amount > 0 AND marked_registration_paid = true`)
   - **Where it lands:** Increases **Total Registration Collection** and **Pending Gateway Settlement** (until settled to Bank). Note that `r.gateway_charge` is tracked separately in `v_db_reg_gateway_charges` and excluded from net revenue.

2. **Online Donations (`v_db_gateway_don_collection`):**
   - **Source Tables:**
     - Registration-embedded: `public.registrations_2027.donation_amount` (paid, production, `> 0`, excluding rows already mirrored as `'DON-' || r.id` in `donations`).
     - Standalone online: `public.donations.amount` (paid, production, `payment_method <> 'cash'`, `gateway_provider <> 'HAND_CASH'`).
   - **Where it lands:** Increases **Total Donation Collection** and **Pending Gateway Settlement**.

3. **Hand Cash Collections (`rpc_finance_record_hand_cash` in `20270515010000`):**
   - Triggered from `+ Hand Cash` modal (`FinanceHandCashModal.tsx`). Supports three collection types: `CASH_REGISTRATION`, `CASH_DONATION`, `CASH_REG_AND_DONATION`.
   - **Exact Mutations Performed Atomically:**
     1. **If `registrationId` is linked & `registrationAmount > 0`:** Locks `registrations_2027` row (`FOR UPDATE`). Rejects if already `'paid'`. If `(total_paid + reg_amt) >= (registration_fee + parent_fee)`, updates `registrations_2027` to `payment_status = 'paid'`, `payment_method = 'cash'`, `gateway_provider = 'HAND_CASH'`, `total_paid += reg_amt`; otherwise adds partial `reg_amt` to `total_paid`.
     2. **If `donationAmount > 0`:** Generates `DON-HC-YYYYMMDD-XXXXX` and inserts a paid `'HAND_CASH'` record into `public.donations` (and `public.donations_2027` if present).
     3. **Inserts into `public.finance_hand_cash_collections`** (`status = 'VERIFIED'`, `gateway_charge = 0`, receipt code `HCS-00001+`).
     4. **Inserts `CASH_RECEIVED` into `public.finance_cash_transactions`** for `v_total = registrationAmount + donationAmount`, immediately increasing **Available Cash Balance** (`0%` fee, never creates Pending Gateway Settlement).
     5. Writes an immutable entry to `finance_audit_logs`.
   - **Where it lands:** `registration_amount` adds to `cashRegistrationCollection` (`Total Registration Collection`); `donation_amount` adds to `cashDonationCollection` (`Total Donation Collection`); `total_amount` adds to **Available Cash Balance**.

4. **Other Cash Receipts & Opening Balances:**
   - **Opening Balances:** `finance_sync_settings.opening_bank_balance` adds directly to `Available Bank Balance`; `finance_sync_settings.opening_cash_balance` plus `finance_cash_transactions` rows with `transaction_type = 'OPENING_BALANCE'` add to `Available Cash Balance`.
   - **Other Cash Receipts:** `rpc_finance_save_cash_transaction` with `transactionType = 'CASH_RECEIVED'` (without `hand_cash_collection_id`) adds to `Available Cash Balance` and is counted as `otherIncome` in `rpc_finance_get_revenue_breakdown()`.
   - **Cash Adjustments (`CASH_ADJUSTMENT_ADD` / `CASH_ADJUSTMENT_DEDUCT`):** Added/subtracted directly in `v_db_cash_adj_net` for `Available Cash Balance`.

5. **Bank Settlements (`rpc_finance_save_bank_settlement` in `20270515060000`):**
   - Inserts `VERIFIED` record (`STL-00001+`) into `public.finance_bank_settlements` with `amount`, `gateway_settled_amount`, `bank_statement_credit`, `gateway_fee_deducted`, and `statement_reconciled`.
   - **Where it lands:** Adds to `totalBankSettlement` and **`Available Bank Balance`**, and reduces **`Pending Gateway Settlement`**. (Does **not** increase Total Registration/Donation Collection—it converts pending online funds into settled bank funds.)

6. **Internal Transfers (`CASH_TO_BANK` & `BANK_TO_CASH` via `rpc_finance_save_cash_transaction`):**
   - **`CASH_TO_BANK`:** Requires `amount <= availableCashBalance`. Subtracts from `Available Cash Balance` and adds to `Available Bank Balance`.
   - **`BANK_TO_CASH`:** Requires `amount <= availableBankBalance`. Subtracts from `Available Bank Balance` and adds to `Available Cash Balance`.
   - **Net Effect:** `Total Available Balance` (`Cash + Bank`) remains strictly **unchanged**.

---

### 2.2 Outflows — Where Expenses & Reimbursements Are Deducted

1. **Expenses (`rpc_finance_save_expense` in `20270515050000`):**
   - **Direct-Approved on Creation:** When a Super Admin saves a new expense in `FinanceExpenseEntryModal.tsx`, `rpc_finance_save_expense` sets `status = 'APPROVED'` immediately (no pending approval queue). *(Note: the multi-step transition RPC `rpc_finance_transition_expense` supporting `DRAFT → SUBMITTED → PENDING_VERIFICATION → VERIFIED → APPROVED` still exists for workflow compatibility.)*
   - **Explicit Deduction Source (`payment_source`):** Must be `'CASH'`, `'BANK'`, or `'PERSONAL_ADVANCE'`:
     - **`CASH`:**
       - Blocked if `amount > availableCashBalance` (during edit, prior `APPROVED` cash amount on the same record is credited back before checking).
       - Adds to `totalApprovedExpenses`, `cashExpenses`, and category `dbSpent`.
       - Automatically inserts a `CASH_EXPENSE` row into `public.finance_cash_transactions` (deducting from `Available Cash Balance`).
       - *Double-count prevention:* `fn_finance_compute_metrics` deducts `GREATEST(v_db_cash_expenses, v_db_cash_ledger_expenses)` from `Available Cash Balance`.
     - **`BANK`:**
       - Blocked if `amount > availableBankBalance`.
       - Adds to `totalApprovedExpenses`, `bankExpenses`, and category `dbSpent`.
       - Deducts from `Available Bank Balance`.
     - **`PERSONAL_ADVANCE`:**
       - Adds to `totalApprovedExpenses`, `personalAdvanceExpenses`, and category `dbSpent` immediately.
       - **Does NOT deduct** from `Available Bank Balance` or `Available Cash Balance` yet; instead increases `outstandingReimbursements`.

2. **Reimbursements (`rpc_finance_record_reimbursement` in `20270515060000`):**
   - Targets an `APPROVED` `PERSONAL_ADVANCE` expense.
   - **Overpayment Guard:** Enforced in both the RPC and trigger `trg_guard_reimbursement` (`(already_paid + reimbursement_amount) <= expense.amount`).
   - **Balance Guard:** Requires `reimbursement_amount <= availableCashBalance` (if `CASH`) or `<= availableBankBalance` (if `BANK`).
   - **Mutations:**
     - Inserts `PAID` row (`RMB-00001+`) into `public.finance_reimbursements`.
     - If `paymentSource = 'CASH'`, inserts a `CASH_REIMBURSEMENT` row into `public.finance_cash_transactions`.
   - **Zero Double-Counting:** Reimbursing deducts from `Available Bank Balance` or `Available Cash Balance` (`reimbursementsBank` / `reimbursementsCash`) and reduces `outstandingReimbursements`—it **never** increases `totalApprovedExpenses` or category spending a second time.

---

### 2.3 Traceable Manual Adjustments (`rpc_finance_manage_adjustment`)

Stored in `public.finance_adjustments` (`ADJ-00001+`) with `adjustment_type` (`'ADDITION' | 'DEDUCTION'`) and `approval_status` (`'PENDING' | 'APPROVED' | 'REJECTED' | 'VOIDED'`). Only `'APPROVED'` adjustments affect metrics, targeting one of six `target_metric` values:
- `REGISTRATION_COLLECTION`
- `DONATION_COLLECTION`
- `BANK_SETTLEMENT`
- `CATEGORY_EXPENSE` (optionally scoped to `category_id` / `subcategory_id`)
- `BANK_BALANCE`
- `CASH_BALANCE`

---

## 3. Exact Mathematical Formulas

### 3.1 Operating Modes (`finance_sync_settings`)
Controlled globally (`operating_mode`) or per-metric (`per_metric_modes`):
- **`AUTO_SYNC`:** `Final = DB_Amount`
- **`MANUAL_ADJUSTMENT`:** `Final = Approved_Additions - Approved_Deductions`
- **`HYBRID` (Default):** `Final = DB_Amount + Approved_Additions - Approved_Deductions`

*(Note: `BANK_BALANCE` and `CASH_BALANCE` adjustments are applied when global `operating_mode <> 'AUTO_SYNC'`.)*

### 3.2 Treasury & Balance Formulas (`fn_finance_compute_metrics`)

$$\text{Available Bank Balance} = \text{Opening Bank} + \text{Effective Bank Settlements} + \text{Cash}\!\to\!\text{Bank} - \text{Bank}\!\to\!\text{Cash} + \text{Bank Adj}_{\text{net}} - \text{Bank Expenses} - \text{Bank Reimbursements}$$

$$\text{Available Cash Balance} = \text{Opening Cash} + \text{Cash Received}_{\text{(incl. Hand Cash + Opening Tx)}} + \text{Bank}\!\to\!\text{Cash} + \text{Cash Ledger Adj}_{\text{net}} + \text{Cash Adj}_{\text{net}} - \text{Cash}\!\to\!\text{Bank} - \max(\text{Cash Expenses}, \text{Cash Ledger Expenses}) - \text{Cash Reimbursements}$$

$$\text{Total Available Balance} = \text{Available Bank Balance} + \text{Available Cash Balance}$$

$$\text{Pending Gateway Settlement} = \text{Effective Gateway Collections (Online Reg + Online Don)} - \text{Effective Bank Settlements}$$

$$\text{Outstanding Reimbursements} = \max\big(0,\; \text{Personal Advance Expenses} - \text{Reimbursements Paid}\big)$$

### 3.3 Revenue Breakdown & Reconciliation Bridge (`rpc_finance_get_revenue_breakdown`)

Implemented in [`20270523000000_revenue_collection_breakdown_rpc.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql):

- **Net Verified Revenue** = `Effective Registration Collection + Effective Donation Collection + Other Verified Non-Hand-Cash Cash Receipts`
- **Gross Collections (Excl. Gateway Fees)** = `Online Reg + Offline Hand-Cash Reg + Online Don + Offline Hand-Cash Don + Other Cash Income + Approved Additions (if not AUTO_SYNC)`
- **Gross Collections (Incl. Gateway Fees)** = `Gross Collections (Excl. Gateway Fees) + Registration Gateway Charges`
- **Reconciliation Bridge vs. Legacy Registration Portal (`SUM(r.total_paid)`):** Explicitly explains differences caused by standalone/offline donations, hand cash registration deltas, other cash receipts, `-gateway_charges`, and mode/adjustment deltas.

> **Important Nuance with Venue Registration Desk (Cash):**  
> `fn_finance_compute_metrics`, `rpc_finance_get_revenue_breakdown`, and `rpc_finance_get_official_report_data` exclude `payment_method = 'cash'` rows from `registrations_2027` (assuming cash inflows come from `finance_hand_cash_collections`). Because the Venue Registration Desk's `rpc_approve_manual_registration` writes approved cash entries to `financial_transactions` (`FTX-MAN-<id>`) rather than `finance_hand_cash_collections`, **bKash / Bank Transfer** manual registrations are counted automatically in Central Finance's online registration bucket, while **Cash** manual registrations show up in `legacyRegPortalTotalPaid` and the Reconciliation Bridge unless also recorded via Hand Cash Collection or a Manual Adjustment.

---

## 4. All Business Logic, Validation & Security Controls

### 4.1 Expense Lifecycle, Edits & Logical Deletion
- **Allowed Status Graph (`ALLOWED_EXPENSE_TRANSITIONS`):**
  - `DRAFT → SUBMITTED | VOIDED`
  - `SUBMITTED → PENDING_VERIFICATION | REJECTED | VOIDED`
  - `PENDING_VERIFICATION → VERIFIED | REJECTED | VOIDED`
  - `VERIFIED → APPROVED | REJECTED | VOIDED`
  - `APPROVED → VOIDED` (plus `DELETED` via `rpc_finance_delete_expense`)
  - `REJECTED → DRAFT | VOIDED`
- **Editing an Expense (`rpc_finance_save_expense`):**
  - Blocked if `status IN ('VOIDED', 'DELETED')`.
  - Requires `auditReason` ≥ 5 characters.
  - Blocks switching away from `PERSONAL_ADVANCE` if any `PAID` reimbursement exists.
  - Atomically voids the previous `CASH_EXPENSE` row in `finance_cash_transactions` (`[SUPERSEDED BY CORRECTION]`) and inserts a fresh `CASH_EXPENSE` row if the updated `payment_source = 'CASH'`.
- **Voiding / Deleting (`rpc_finance_transition_expense` / `rpc_finance_delete_expense`):**
  - Requires reason ≥ 5 characters.
  - Blocked if `PERSONAL_ADVANCE` has active `PAID` reimbursements (must void reimbursements first).
  - Reverses any linked `CASH_EXPENSE` row (`status = 'VOIDED'`) and marks `public_visibility = false`, `receipt_missing = false` on delete while preserving immutable `finance_approval_history` and `finance_audit_logs`.

### 4.2 Duplicate Expense Detection (`rpc_finance_check_duplicates`)
- Before saving a new expense, `FinanceExpenseEntryModal.tsx` queries `rpc_finance_check_duplicates` (and client helper `findPossibleDuplicateExpenses` in `centralFinanceRules.ts`).
- Flags existing non-rejected/non-voided expenses matching the same `amount`, `expense_date`, `category_id`, same `responsible_mobile` or `responsible_name`, and similar title/token overlap (≥ 25% token overlap or 12-char prefix match).
- Never auto-merges; if acknowledged, records `duplicate_warning_acknowledged = true`, `duplicate_review_note`, and `duplicate_of_expense_id`.

### 4.3 Interactive Balance History & Impact Preview (`20270515060000`)
- Clicking **Available Cash**, **Available Bank Balance**, or **Pending Gateway Settlement** in `FinanceOverviewView` opens `FinanceAccountHistoryModal.tsx` (`rpc_finance_get_account_history`).
- Before executing any edit, void, delete, or refund (`FinanceTxActionDialogs.tsx`), the UI calls **`rpc_finance_preview_tx_mutation`**, which computes exact `before` and `after` balance snapshots and returns `allowed: false` + `blockedReason` if the mutation would produce a negative balance or violate dependency guards.
- **Online Payment Protection (`rpc_finance_online_payment_action`):** Verified online PayStation registrations/donations can **never** be arbitrarily deleted or flipped to unpaid; only `AUTHORIZED_REFUND` (marks `'refunded'`, blocked if linked by `transaction_reference` to a verified `finance_bank_settlements` row) or `CREATE_ADJUSTMENT` is allowed.

### 4.4 Receipt & Supporting Document Vault
- **Storage:** Private Supabase bucket `finance-documents`.
- **Client Validation (`validateFinanceDocumentFile`):** Enforces ≤ 10 MB and magic-byte verification for JPEG (`FF D8 FF`), PNG (`89 50 4E 47`), WebP (`RIFF...WEBP`), and PDF (`%PDF`). Images are compressed to WebP (`maxDim = 1600`, `quality = 0.82`).
- **Lifecycle (`rpc_finance_manage_document`):** Supports `ATTACH`, `REPLACE` (marks prior doc `REPLACED` + `is_current = false`, links `replaced_by_document_id`), and `UPDATE_POLICY` (`verificationStatus`: `PENDING | VERIFIED | REJECTED`; `publicVisibility`: `ADMIN_ONLY | PUBLIC | APPROVED_PUBLIC_PREVIEW`).
- **Document Enforcement on Approval:** Transitioning to `VERIFIED` or `APPROVED` via `rpc_finance_transition_expense` requires at least 1 active document (`is_current = true`) OR `receipt_missing = true` with `missing_receipt_reason` ≥ 5 characters (`chk_fin_missing_receipt_reason`).
- **Access:** Admin previews use 300-second signed URLs; public previews go through the `finance-documents` Edge Function (`public_document_signed_url`).

### 4.5 Categories, Subcategories & Delete Protection
- Managed via `rpc_finance_manage_category` (`CREATE_CATEGORY`, `UPDATE_CATEGORY`, `REORDER_CATEGORIES`, `CREATE_SUBCATEGORY`, `UPDATE_SUBCATEGORY`, `REORDER_SUBCATEGORIES`).
- Database triggers `trg_protect_cat_delete` and `trg_protect_subcat_delete` forbid deleting categories/subcategories that have linked `finance_expenses` or `finance_adjustments` (must be deactivated or archived instead).

### 4.6 Public Transparency Governance & Homepage Projection
- Configured in `FinancialTransparencyControlPanel.tsx` via `rpc_finance_update_governance_config` (updates `finance_sync_settings`, `finance_publication_settings`, `finance_homepage_layouts`, and logs to `finance_publication_history`).
- Served to the public homepage via `rpc_finance_public_transparency` ([20270602000000_finance_popup_ledger_toggle.sql](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270602000000_finance_popup_ledger_toggle.sql)):
  - Checks `is_enabled = true AND is_published = true` and the **Asia/Dhaka (UTC+6)** schedule window (`publish_start_at_dhaka` / `unpublish_at_dhaka`).
  - Applies independent `visibility_toggles` (`registrationCollection`, `donationCollection`, `bankSettlement`, `totalExpenses`, `availableBankBalance`, `categoryCards`, `charts`, `transactionHistory`, `popupTransactionHistory`, `receiptPreviews`, `responsiblePersonNames`, `lastUpdatedDate`).
  - Strictly excludes private mobile numbers, internal audit notes, and non-public expenses (`status = 'APPROVED' AND public_visibility = true`).

### 4.7 Reports Center (16 Datasets) & Official Financial Report PDF
- **`FinanceReportsCenterView` (`CentralFinanceReportService`):** Generates 16 datasets with CSV formula-injection sanitization, PDF export, and print views.
- **`OfficialFinancialReportModal` (`rpc_finance_get_official_report_data`):** Produces a date-scoped or all-time official audited financial statement with opening balances, period inflows/outflows, closing balances, monthly trend, category breakdown, refunded records, and audit log stamping (`rpc_finance_log_report_generation`).

---

## 5. Database Tables & Key File Reference

### Database Tables (`public.finance_*`)
- `finance_expense_categories` (`cat-*`), `finance_expense_subcategories`
- `finance_expenses` (`EXP-00001+`), `finance_expense_documents` (`DOC-000001+`)
- `finance_bank_settlements` (`STL-00001+`)
- `finance_hand_cash_collections` (`HCS-00001+`), `finance_cash_transactions` (`CSH-00001+`)
- `finance_reimbursements` (`RMB-00001+`)
- `finance_adjustments` (`ADJ-00001+`)
- `finance_sync_settings`, `finance_sync_logs`
- `finance_publication_settings`, `finance_publication_history`, `finance_homepage_layouts`
- `finance_approval_history`, `finance_audit_logs` (`AUD-*`)

### Frontend & Migration Files

| Component / Layer | File Path |
| :--- | :--- |
| **Workspace Shell** | [`src/components/admin/finance/CentralFinanceWorkspace.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/CentralFinanceWorkspace.tsx) |
| **Overview & Breakdown** | [`src/components/admin/finance/FinanceOverviewView.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceOverviewView.tsx), [`RevenueCollectionBreakdown.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/RevenueCollectionBreakdown.tsx) |
| **Expenses & Categories** | [`src/components/admin/finance/FinanceExpensesView.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceExpensesView.tsx), [`FinanceExpenseEntryModal.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceExpenseEntryModal.tsx), [`FinanceCategoriesView.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceCategoriesView.tsx) |
| **Treasury, Cash & Modals** | [`src/components/admin/finance/FinanceTreasuryViews.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceTreasuryViews.tsx), [`FinanceHandCashModal.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceHandCashModal.tsx), [`FinanceAccountHistoryModal.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceAccountHistoryModal.tsx), [`FinanceTxActionDialogs.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinanceTxActionDialogs.tsx) |
| **Governance & Official PDF** | [`FinancialTransparencyControlPanel.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/FinancialTransparencyControlPanel.tsx), [`OfficialFinancialReportModal.tsx`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/components/admin/finance/OfficialFinancialReportModal.tsx) |
| **Services, Rules & Types** | [`src/services/centralFinanceService.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/centralFinanceService.ts), [`centralFinanceReportService.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/services/centralFinanceReportService.ts), [`src/utils/centralFinanceRules.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/utils/centralFinanceRules.ts), [`src/types/centralFinance.ts`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/src/types/centralFinance.ts) |
| **Core Schema & RLS** | [`20270513000000_finance_core_schema.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270513000000_finance_core_schema.sql), [`20270513010000_finance_rls_and_storage.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270513010000_finance_rls_and_storage.sql) |
| **Latest Metrics & Guards** | [`20270515040000_bank_to_cash_internal_transfer.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515040000_bank_to_cash_internal_transfer.sql), [`20270515050000_expense_deduction_source_balance_guard.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515050000_expense_deduction_source_balance_guard.sql), [`20270515060000_interactive_balance_history_and_tx_management.sql`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515060000_interactive_balance_history_and_tx_management.sql) |
| **Hand Cash, Breakdown & Report RPCs** | [`20270515010000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515010000_unified_donor_search_and_identity_link.sql), [`20270515020000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270515020000_hand_cash_edit_and_delete.sql), [`20270523000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql), [`20270524000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270524000000_official_financial_report_rpc.sql), [`20270602000000`](file:///Users/sagarkumarsaha/Desktop/1%20plsc2027/plscf65/supabase/migrations/20270602000000_finance_popup_ledger_toggle.sql) |
