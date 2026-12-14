-- ============================================================================
-- Migration: 20270515060000_interactive_balance_history_and_tx_management.sql
-- Purpose:
--   1. Authoritative Balance History RPC (`rpc_finance_get_account_history`)
--      for CASH, BANK, and PENDING_GATEWAY with full chronological running
--      balances calculated across the entire ledger before filtering/paging,
--      Asia/Dhaka timezone support, active/voided/deleted/corrected lifecycle
--      visibility, unallocated vs linked aggregate gateway settlement tracking,
--      and Super Admin enforcement.
--   2. Server-authoritative 7-metric mutation impact preview RPC
--      (`rpc_finance_preview_tx_mutation`) for Edit, Correction, Void, Delete,
--      and Authorized Refund before confirmation.
--   3. Atomic transaction management RPCs with dependency checks, balance/
--      overdraft guards, duplicate-reversal protection & immutable audit logs:
--      - `rpc_finance_update_cash_transaction` / `void` / `delete`
--      - `rpc_finance_save_bank_settlement` (extended for Edit/Correct + Safe Delete)
--      - `rpc_finance_delete_expense` & reimbursement dependency guards on
--        `rpc_finance_save_expense` + `rpc_finance_transition_expense`
--      - `rpc_finance_record_reimbursement` (sufficiency guard) + `void`/`delete`
--      - `rpc_finance_online_payment_action` (Authorized Refund & Adjustment only;
--        never arbitrarily deletes or marks PayStation records unpaid)
--      - `rpc_finance_get_entity_audit_history` (per-transaction audit timeline)
-- ============================================================================

-- 0. Extend finance_expenses status check safely to allow logical 'DELETED' state
--    while keeping immutable `finance_approval_history` & `finance_audit_logs` intact.
DO $$
DECLARE
  v_con TEXT;
BEGIN
  SELECT c.conname INTO v_con
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  WHERE t.relname = 'finance_expenses'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) LIKE '%VOIDED%'
  LIMIT 1;
  IF v_con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.finance_expenses DROP CONSTRAINT %I', v_con);
  END IF;
  ALTER TABLE public.finance_expenses
    ADD CONSTRAINT finance_expenses_status_check
    CHECK (status IN ('DRAFT', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED', 'APPROVED', 'REJECTED', 'VOIDED', 'DELETED'));
END $$;

-- 1. Account History Query RPC (Super Admin Only, Complete Chronological Running Balance)
CREATE OR REPLACE FUNCTION public.rpc_finance_get_account_history(
  p_bucket TEXT,
  p_filters JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_bucket TEXT := UPPER(trim(COALESCE(p_bucket, '')));
  v_search TEXT := trim(COALESCE(p_filters->>'search', ''));
  v_date_from DATE := NULLIF(p_filters->>'dateFrom', '')::date;
  v_date_to DATE := NULLIF(p_filters->>'dateTo', '')::date;
  v_tx_type TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'txType'), ''), 'ALL'));
  v_flow_type TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'flowType'), ''), 'ALL')); -- ALL | CREDIT | DEBIT
  v_pay_status TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'paymentStatus'), ''), 'ALL'));
  v_lifecycle TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'lifecycleState'), ''), 'ALL')); -- ALL | ACTIVE | VOIDED | DELETED | CORRECTED
  v_min_amt NUMERIC := NULLIF(trim(COALESCE(p_filters->>'minAmount', '')), '')::numeric;
  v_max_amt NUMERIC := NULLIF(trim(COALESCE(p_filters->>'maxAmount', '')), '')::numeric;
  v_sort_order TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'sortOrder'), ''), 'DESC'));
  v_page INTEGER := GREATEST(1, COALESCE((p_filters->>'page')::integer, 1));
  v_page_size INTEGER := GREATEST(5, LEAST(COALESCE((p_filters->>'pageSize')::integer, 20), 100));
  v_offset INTEGER := (v_page - 1) * v_page_size;

  v_sync RECORD;
  v_mode TEXT;
  v_m_stl TEXT;
  v_metrics JSONB;

  v_opening_balance NUMERIC(14,2) := 0;
  v_total_credits NUMERIC(14,2) := 0;
  v_total_debits NUMERIC(14,2) := 0;
  v_closing_balance NUMERIC(14,2) := 0;
  v_unallocated_settlement NUMERIC(14,2) := 0;
  v_online_gross NUMERIC(14,2) := 0;
  v_online_charges NUMERIC(14,2) := 0;
  v_online_net NUMERIC(14,2) := 0;
  v_total_count INTEGER := 0;
  v_active_count INTEGER := 0;
  v_voided_count INTEGER := 0;
  v_deleted_count INTEGER := 0;
  v_corrected_count INTEGER := 0;
  v_items JSONB := '[]'::jsonb;
BEGIN
  PERFORM public.finance_require_super_admin();

  IF v_bucket NOT IN ('CASH', 'BANK', 'PENDING_GATEWAY') THEN
    RAISE EXCEPTION 'Invalid account bucket: %. Expected CASH, BANK, or PENDING_GATEWAY.', v_bucket
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';
  v_mode := COALESCE(v_sync.operating_mode, 'HYBRID');
  v_m_stl := COALESCE(COALESCE(v_sync.per_metric_modes, '{}'::jsonb)->>'BANK_SETTLEMENT', v_mode);
  v_metrics := public.fn_finance_compute_metrics();

  DROP TABLE IF EXISTS pg_temp.tmp_acct_hist;
  CREATE TEMP TABLE pg_temp.tmp_acct_hist (
    entity_kind TEXT,
    entity_id TEXT,
    tx_code TEXT,
    sort_date DATE,
    sort_at TIMESTAMPTZ,
    sort_seq INTEGER,
    tx_date TEXT,
    tx_at TIMESTAMPTZ,
    transaction_type TEXT,
    party_name TEXT,
    party_mobile TEXT,
    description TEXT,
    payment_source TEXT,
    payment_method TEXT,
    reference_no TEXT,
    credit_amount NUMERIC(14,2),
    debit_amount NUMERIC(14,2),
    net_effect NUMERIC(14,2),
    original_amount NUMERIC(14,2),
    gross_amount NUMERIC(14,2),
    gateway_charge NUMERIC(14,2),
    net_settlement_amount NUMERIC(14,2),
    settled_amount NUMERIC(14,2),
    outstanding_amount NUMERIC(14,2),
    settlement_date TEXT,
    linked_bank_settlement_ref TEXT,
    payment_status TEXT,
    lifecycle_state TEXT,
    is_corrected BOOLEAN,
    receipt_count INTEGER,
    receipt_missing BOOLEAN,
    primary_doc_id TEXT,
    created_by_name TEXT,
    created_at TIMESTAMPTZ,
    last_modified_by TEXT,
    last_modified_at TIMESTAMPTZ,
    raw_payload JSONB
  ) ON COMMIT DROP;

  TRUNCATE TABLE pg_temp.tmp_acct_hist;

  IF v_bucket = 'CASH' THEN
    -- 1) Baseline Opening Cash Setting if non-zero
    IF COALESCE(v_sync.opening_cash_balance, 0) <> 0 THEN
      INSERT INTO pg_temp.tmp_acct_hist VALUES (
        'OPENING_SETTING', 'default', 'OPEN-CASH',
        COALESCE(v_sync.updated_at::date, CURRENT_DATE), COALESCE(v_sync.updated_at, NOW()), 1,
        to_char(COALESCE((v_sync.updated_at AT TIME ZONE 'Asia/Dhaka')::date, CURRENT_DATE), 'YYYY-MM-DD'),
        COALESCE(v_sync.updated_at, NOW()),
        'OPENING_BALANCE', 'Treasury Opening Cash', NULL,
        'Configured Opening Cash Balance in Central Finance Settings',
        'CASH', 'CASH', 'OPENING-CASH',
        GREATEST(0, v_sync.opening_cash_balance), GREATEST(0, -v_sync.opening_cash_balance), v_sync.opening_cash_balance,
        ABS(v_sync.opening_cash_balance), NULL, 0, NULL, NULL, NULL, NULL, NULL,
        'VERIFIED', 'ACTIVE', false, 0, false, NULL,
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        jsonb_build_object('openingCashBalance', v_sync.opening_cash_balance)
      );
    END IF;

    -- 2) Hand Cash Collections (Registrations, Donations, Combined)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'HAND_CASH',
      hc.id::text,
      hc.receipt_code,
      hc.collection_date,
      hc.created_at,
      20,
      hc.collection_date::text,
      hc.created_at,
      hc.collection_type,
      hc.payer_name,
      hc.mobile_number,
      trim(
        COALESCE(hc.purpose, 'Hand Cash Collection') ||
        CASE WHEN hc.registration_id IS NOT NULL THEN ' [' || hc.registration_id || ']' ELSE '' END ||
        CASE WHEN hc.collection_type = 'CASH_REG_AND_DONATION'
          THEN format(' (Reg: BDT %s + Don: BDT %s)', hc.registration_amount, hc.donation_amount)
          ELSE '' END ||
        CASE WHEN hc.status = 'VOIDED' AND hc.void_reason IS NOT NULL
          THEN ' [VOIDED: ' || hc.void_reason || ']' ELSE '' END
      ),
      'CASH',
      'HAND CASH',
      COALESCE(hc.donation_id, hc.receipt_code),
      CASE WHEN hc.status = 'VERIFIED' THEN hc.total_amount ELSE 0 END,
      0,
      CASE WHEN hc.status = 'VERIFIED' THEN hc.total_amount ELSE 0 END,
      hc.total_amount,
      hc.total_amount, 0, hc.total_amount, hc.total_amount, 0, hc.collection_date::text, NULL,
      hc.status,
      CASE
        WHEN hc.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = hc.id::text AND l.action IN ('HAND_CASH_EDITED')) THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = hc.id::text AND l.action IN ('HAND_CASH_EDITED')),
      1, false, NULL,
      hc.created_by_name, hc.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = hc.id::text ORDER BY l.created_at DESC LIMIT 1), hc.voided_by, hc.created_by_name),
      COALESCE(hc.voided_at, hc.updated_at, hc.created_at),
      to_jsonb(hc)
    FROM public.finance_hand_cash_collections hc;

    -- 3) Standalone Cash Ledger Entries (Opening Balance, Other Cash Received, B->C Inflow, C->B Outflow, Cash Adj +/-, Orphan Cash Expense)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'CASH_LEDGER',
      ct.id::text,
      ct.cash_code,
      ct.transaction_date,
      ct.created_at,
      30,
      ct.transaction_date::text,
      ct.created_at,
      ct.transaction_type,
      CASE
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'Cash -> Bank Transfer'
        WHEN ct.transaction_type = 'BANK_TO_CASH' THEN 'Bank -> Cash Transfer'
        WHEN ct.transaction_type = 'OPENING_BALANCE' THEN 'Opening Cash Entry'
        ELSE 'Cash Treasury Ledger'
      END,
      NULL,
      ct.description,
      CASE WHEN ct.transaction_type IN ('BANK_TO_CASH') THEN 'BANK -> CASH' WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH -> BANK' ELSE 'CASH' END,
      replace(ct.transaction_type, '_', ' '),
      COALESCE(ct.reference_no, ct.cash_code),
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD', 'BANK_TO_CASH') THEN ct.amount ELSE 0 END,
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type IN ('CASH_ADJUSTMENT_DEDUCT', 'CASH_TO_BANK', 'CASH_EXPENSE', 'CASH_REIMBURSEMENT') THEN ct.amount ELSE 0 END,
      CASE
        WHEN ct.status <> 'VERIFIED' THEN 0
        WHEN ct.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD', 'BANK_TO_CASH') THEN ct.amount
        ELSE -ct.amount
      END,
      ct.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      ct.status,
      CASE
        WHEN ct.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%'),
      0, false, NULL,
      ct.created_by_name, ct.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text ORDER BY l.created_at DESC LIMIT 1), ct.created_by_name),
      COALESCE(ct.updated_at, ct.created_at),
      to_jsonb(ct)
    FROM public.finance_cash_transactions ct
    WHERE ct.hand_cash_collection_id IS NULL
      AND ct.linked_expense_id IS NULL
      AND ct.linked_reimbursement_id IS NULL;

    -- 4) Cash Expenses (from finance_expenses, preventing double-count with linked cash_transactions)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'EXPENSE',
      e.id::text,
      e.expense_code,
      COALESCE(e.payment_date, e.expense_date),
      e.created_at,
      40,
      COALESCE(e.payment_date, e.expense_date)::text,
      e.created_at,
      'CASH_EXPENSE',
      COALESCE(NULLIF(e.vendor_name, ''), e.responsible_name),
      e.responsible_mobile,
      format('%s — %s (%s)', e.title, COALESCE(c.name_en, 'Expense'), COALESCE(e.responsible_name, '')),
      e.payment_source,
      replace(COALESCE(e.payment_method, 'CASH'), '_', ' '),
      COALESCE(e.transaction_reference, e.expense_code),
      0,
      CASE WHEN e.status = 'APPROVED' THEN e.amount ELSE 0 END,
      CASE WHEN e.status = 'APPROVED' THEN -e.amount ELSE 0 END,
      e.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      e.status,
      CASE
        WHEN e.status = 'DELETED' THEN 'DELETED'
        WHEN e.status IN ('VOIDED', 'REJECTED') THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED'),
      COALESCE((SELECT COUNT(*)::int FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true), 0),
      e.receipt_missing,
      (SELECT d.id::text FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true ORDER BY d.uploaded_at ASC LIMIT 1),
      e.created_by_name, e.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text ORDER BY l.created_at DESC LIMIT 1), e.approved_by_name, e.created_by_name),
      COALESCE(e.updated_at, e.created_at),
      to_jsonb(e) || jsonb_build_object('category_name_en', c.name_en, 'category_name_bn', c.name_bn, 'subcategory_name_en', s.name_en)
    FROM public.finance_expenses e
    LEFT JOIN public.finance_expense_categories c ON c.id = e.category_id
    LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
    WHERE e.payment_source = 'CASH';

    -- 5) Cash Reimbursements
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'REIMBURSEMENT',
      rb.id::text,
      rb.reimbursement_code,
      rb.reimbursement_date,
      rb.created_at,
      50,
      rb.reimbursement_date::text,
      rb.created_at,
      'CASH_REIMBURSEMENT',
      rb.person_name,
      rb.person_mobile,
      format('Cash Reimbursement for %s (%s)', COALESCE(e.expense_code, 'Personal Advance'), COALESCE(rb.notes, 'Settled')),
      rb.payment_source,
      replace(COALESCE(rb.payment_method, 'CASH'), '_', ' '),
      COALESCE(rb.transaction_reference, rb.reimbursement_code),
      0,
      CASE WHEN rb.status = 'PAID' THEN rb.reimbursement_amount ELSE 0 END,
      CASE WHEN rb.status = 'PAID' THEN -rb.reimbursement_amount ELSE 0 END,
      rb.reimbursement_amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      rb.status,
      CASE WHEN rb.status = 'VOIDED' THEN 'VOIDED' ELSE 'ACTIVE' END,
      false,
      0, false, NULL,
      rb.created_by_name, rb.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = rb.id::text ORDER BY l.created_at DESC LIMIT 1), rb.created_by_name),
      COALESCE(rb.updated_at, rb.created_at),
      to_jsonb(rb)
    FROM public.finance_reimbursements rb
    LEFT JOIN public.finance_expenses e ON e.id = rb.expense_id
    WHERE rb.payment_source = 'CASH';

    -- 6) Manual CASH_BALANCE Adjustments (if not in AUTO_SYNC mode)
    IF v_mode <> 'AUTO_SYNC' THEN
      INSERT INTO pg_temp.tmp_acct_hist
      SELECT
        'ADJUSTMENT',
        a.id::text,
        a.adjustment_code,
        a.effective_date,
        a.created_at,
        60,
        a.effective_date::text,
        a.created_at,
        'CASH_MANUAL_ADJUSTMENT',
        'Super Admin Adjustment',
        NULL,
        format('Manual Cash Adjustment (%s): %s', a.adjustment_type, a.reason),
        'CASH',
        'MANUAL ADJUSTMENT',
        a.adjustment_code,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION' THEN a.amount ELSE 0 END,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION' THEN a.amount ELSE 0 END,
        CASE
          WHEN a.approval_status <> 'APPROVED' THEN 0
          WHEN a.adjustment_type = 'ADDITION' THEN a.amount
          ELSE -a.amount
        END,
        a.amount,
        NULL, 0, NULL, NULL, NULL, NULL, NULL,
        a.approval_status,
        CASE WHEN a.approval_status IN ('VOIDED', 'REJECTED') THEN 'VOIDED' ELSE 'ACTIVE' END,
        false, 0, false, NULL,
        a.created_by_name, a.created_at,
        COALESCE(a.approved_by_name, a.created_by_name),
        COALESCE(a.updated_at, a.created_at),
        to_jsonb(a)
      FROM public.finance_adjustments a
      WHERE a.target_metric = 'CASH_BALANCE';
    END IF;

    -- 7) Deleted Cash-affecting Records (from Immutable Audit Trail, zero active balance effect)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'AUDIT_DELETED',
      l.id::text,
      COALESCE(
        NULLIF(l.previous_values->>'receipt_code', ''),
        NULLIF(l.previous_values->>'cash_code', ''),
        NULLIF(l.previous_values->>'expense_code', ''),
        NULLIF(l.previous_values->>'reimbursement_code', ''),
        l.audit_code
      ),
      COALESCE(
        NULLIF(l.previous_values->>'collection_date', '')::date,
        NULLIF(l.previous_values->>'transaction_date', '')::date,
        NULLIF(l.previous_values->>'expense_date', '')::date,
        NULLIF(l.previous_values->>'reimbursement_date', '')::date,
        (l.created_at AT TIME ZONE 'Asia/Dhaka')::date
      ),
      l.created_at,
      90,
      COALESCE(
        NULLIF(l.previous_values->>'collection_date', ''),
        NULLIF(l.previous_values->>'transaction_date', ''),
        NULLIF(l.previous_values->>'expense_date', ''),
        to_char((l.created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD')
      ),
      l.created_at,
      'DELETED_RECORD',
      COALESCE(
        NULLIF(l.previous_values->>'payer_name', ''),
        NULLIF(l.previous_values->>'vendor_name', ''),
        NULLIF(l.previous_values->>'responsible_name', ''),
        NULLIF(l.previous_values->>'person_name', ''),
        'Deleted Entry'
      ),
      COALESCE(l.previous_values->>'mobile_number', l.previous_values->>'responsible_mobile'),
      format('[DELETED] %s — Reason: %s',
        COALESCE(
          NULLIF(l.previous_values->>'description', ''),
          NULLIF(l.previous_values->>'title', ''),
          NULLIF(l.previous_values->>'purpose', ''),
          l.action
        ),
        l.reason
      ),
      'CASH',
      'DELETED RECORD',
      l.audit_code,
      0, 0, 0,
      COALESCE(
        NULLIF(l.previous_values->>'total_amount', '')::numeric,
        NULLIF(l.previous_values->>'amount', '')::numeric,
        NULLIF(l.previous_values->>'reimbursement_amount', '')::numeric,
        0
      ),
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      'DELETED',
      'DELETED',
      false, 0, false, NULL,
      COALESCE(l.previous_values->>'created_by_name', l.performed_by_name),
      COALESCE(NULLIF(l.previous_values->>'created_at', '')::timestamptz, l.created_at),
      l.performed_by_name,
      l.created_at,
      jsonb_build_object('audit_id', l.id, 'audit_code', l.audit_code, 'deleted_entity_id', l.entity_id, 'previous_values', l.previous_values, 'reason', l.reason)
    FROM public.finance_audit_logs l
    WHERE l.action IN ('HAND_CASH_DELETED', 'CASH_TRANSACTION_DELETED', 'REIMBURSEMENT_DELETED')
      AND (
        l.action IN ('HAND_CASH_DELETED')
        OR (l.action = 'CASH_TRANSACTION_DELETED' AND COALESCE(l.previous_values->>'transaction_type', '') IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD', 'CASH_ADJUSTMENT_DEDUCT', 'CASH_TO_BANK', 'BANK_TO_CASH'))
        OR (l.action = 'REIMBURSEMENT_DELETED' AND COALESCE(l.previous_values->>'payment_source', '') = 'CASH')
      );

    v_opening_balance := COALESCE(v_sync.opening_cash_balance, 0) + COALESCE((
      SELECT SUM(credit_amount) FROM pg_temp.tmp_acct_hist WHERE entity_kind <> 'OPENING_SETTING' AND transaction_type = 'OPENING_BALANCE'
    ), 0);
    v_total_credits := COALESCE((
      SELECT SUM(credit_amount) FROM pg_temp.tmp_acct_hist WHERE NOT (transaction_type = 'OPENING_BALANCE')
    ), 0);
    v_total_debits := COALESCE((SELECT SUM(debit_amount) FROM pg_temp.tmp_acct_hist), 0);
    v_closing_balance := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);

  ELSIF v_bucket = 'BANK' THEN
    -- 1) Opening Bank Balance setting if non-zero
    IF COALESCE(v_sync.opening_bank_balance, 0) <> 0 THEN
      INSERT INTO pg_temp.tmp_acct_hist VALUES (
        'OPENING_SETTING', 'default', 'OPEN-BANK',
        COALESCE(v_sync.updated_at::date, CURRENT_DATE), COALESCE(v_sync.updated_at, NOW()), 1,
        to_char(COALESCE((v_sync.updated_at AT TIME ZONE 'Asia/Dhaka')::date, CURRENT_DATE), 'YYYY-MM-DD'),
        COALESCE(v_sync.updated_at, NOW()),
        'OPENING_BALANCE', 'Treasury Opening Bank', NULL,
        'Configured Opening Bank Balance in Central Finance Settings',
        'BANK', 'BANK', 'OPEN-BANK',
        GREATEST(0, v_sync.opening_bank_balance), GREATEST(0, -v_sync.opening_bank_balance), v_sync.opening_bank_balance,
        ABS(v_sync.opening_bank_balance), NULL, 0, NULL, NULL, NULL, NULL, NULL,
        'VERIFIED', 'ACTIVE', false, 0, false, NULL,
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        jsonb_build_object('openingBankBalance', v_sync.opening_bank_balance)
      );
    END IF;

    -- 2) Verified / Voided Bank Settlements
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'BANK_SETTLEMENT',
      s.id::text,
      s.settlement_code,
      s.settlement_date,
      s.created_at,
      20,
      s.settlement_date::text,
      s.created_at,
      'BANK_SETTLEMENT',
      COALESCE(s.bank_account_label, 'Reunion Treasury Account'),
      NULL,
      format('Gateway Settlement (%s): %s', s.bank_reference, s.description),
      'BANK',
      'BANK SETTLEMENT',
      COALESCE(NULLIF(s.transaction_reference, ''), s.bank_reference),
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN s.amount ELSE 0 END,
      0,
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN s.amount ELSE 0 END,
      s.amount,
      COALESCE(s.gateway_settled_amount, s.amount), COALESCE(s.gateway_fee_deducted, 0), COALESCE(s.bank_statement_credit, s.amount), s.amount, 0,
      s.settlement_date::text, s.bank_reference,
      s.status,
      CASE
        WHEN s.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED'),
      CASE WHEN s.statement_storage_path IS NOT NULL THEN 1 ELSE 0 END,
      false, NULL,
      s.created_by_name, s.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text ORDER BY l.created_at DESC LIMIT 1), s.created_by_name),
      COALESCE(s.updated_at, s.created_at),
      to_jsonb(s)
    FROM public.finance_bank_settlements s;

    -- 3) Internal Transfers (CASH_TO_BANK increases Bank; BANK_TO_CASH decreases Bank)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'CASH_LEDGER',
      ct.id::text,
      ct.cash_code,
      ct.transaction_date,
      ct.created_at,
      30,
      ct.transaction_date::text,
      ct.created_at,
      ct.transaction_type,
      CASE WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'Cash -> Bank Deposit' ELSE 'Bank -> Cash Withdrawal' END,
      NULL,
      ct.description,
      CASE WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH -> BANK' ELSE 'BANK -> CASH' END,
      replace(ct.transaction_type, '_', ' '),
      COALESCE(ct.reference_no, ct.cash_code),
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type = 'CASH_TO_BANK' THEN ct.amount ELSE 0 END,
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type = 'BANK_TO_CASH' THEN ct.amount ELSE 0 END,
      CASE
        WHEN ct.status <> 'VERIFIED' THEN 0
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN ct.amount
        ELSE -ct.amount
      END,
      ct.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      ct.status,
      CASE
        WHEN ct.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%'),
      0, false, NULL,
      ct.created_by_name, ct.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text ORDER BY l.created_at DESC LIMIT 1), ct.created_by_name),
      COALESCE(ct.updated_at, ct.created_at),
      to_jsonb(ct)
    FROM public.finance_cash_transactions ct
    WHERE ct.transaction_type IN ('CASH_TO_BANK', 'BANK_TO_CASH');

    -- 4) Bank Expenses
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'EXPENSE',
      e.id::text,
      e.expense_code,
      COALESCE(e.payment_date, e.expense_date),
      e.created_at,
      40,
      COALESCE(e.payment_date, e.expense_date)::text,
      e.created_at,
      'BANK_EXPENSE',
      COALESCE(NULLIF(e.vendor_name, ''), e.responsible_name),
      e.responsible_mobile,
      format('%s — %s (%s)', e.title, COALESCE(c.name_en, 'Expense'), COALESCE(e.responsible_name, '')),
      e.payment_source,
      replace(COALESCE(e.payment_method, 'BANK_TRANSFER'), '_', ' '),
      COALESCE(e.transaction_reference, e.expense_code),
      0,
      CASE WHEN e.status = 'APPROVED' THEN e.amount ELSE 0 END,
      CASE WHEN e.status = 'APPROVED' THEN -e.amount ELSE 0 END,
      e.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      e.status,
      CASE
        WHEN e.status = 'DELETED' THEN 'DELETED'
        WHEN e.status IN ('VOIDED', 'REJECTED') THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED'),
      COALESCE((SELECT COUNT(*)::int FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true), 0),
      e.receipt_missing,
      (SELECT d.id::text FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true ORDER BY d.uploaded_at ASC LIMIT 1),
      e.created_by_name, e.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text ORDER BY l.created_at DESC LIMIT 1), e.approved_by_name, e.created_by_name),
      COALESCE(e.updated_at, e.created_at),
      to_jsonb(e) || jsonb_build_object('category_name_en', c.name_en, 'category_name_bn', c.name_bn, 'subcategory_name_en', s.name_en)
    FROM public.finance_expenses e
    LEFT JOIN public.finance_expense_categories c ON c.id = e.category_id
    LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
    WHERE e.payment_source = 'BANK';

    -- 5) Bank Reimbursements
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'REIMBURSEMENT',
      rb.id::text,
      rb.reimbursement_code,
      rb.reimbursement_date,
      rb.created_at,
      50,
      rb.reimbursement_date::text,
      rb.created_at,
      'BANK_REIMBURSEMENT',
      rb.person_name,
      rb.person_mobile,
      format('Bank Reimbursement for %s (%s)', COALESCE(e.expense_code, 'Personal Advance'), COALESCE(rb.notes, 'Settled')),
      rb.payment_source,
      replace(COALESCE(rb.payment_method, 'BANK_TRANSFER'), '_', ' '),
      COALESCE(rb.transaction_reference, rb.reimbursement_code),
      0,
      CASE WHEN rb.status = 'PAID' THEN rb.reimbursement_amount ELSE 0 END,
      CASE WHEN rb.status = 'PAID' THEN -rb.reimbursement_amount ELSE 0 END,
      rb.reimbursement_amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      rb.status,
      CASE WHEN rb.status = 'VOIDED' THEN 'VOIDED' ELSE 'ACTIVE' END,
      false, 0, false, NULL,
      rb.created_by_name, rb.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = rb.id::text ORDER BY l.created_at DESC LIMIT 1), rb.created_by_name),
      COALESCE(rb.updated_at, rb.created_at),
      to_jsonb(rb)
    FROM public.finance_reimbursements rb
    LEFT JOIN public.finance_expenses e ON e.id = rb.expense_id
    WHERE rb.payment_source = 'BANK';

    -- 6) Manual BANK_BALANCE / BANK_SETTLEMENT adjustments
    IF v_mode <> 'AUTO_SYNC' THEN
      INSERT INTO pg_temp.tmp_acct_hist
      SELECT
        'ADJUSTMENT',
        a.id::text,
        a.adjustment_code,
        a.effective_date,
        a.created_at,
        60,
        a.effective_date::text,
        a.created_at,
        'BANK_MANUAL_ADJUSTMENT',
        'Super Admin Adjustment',
        NULL,
        format('Manual %s Adjustment (%s): %s', a.target_metric, a.adjustment_type, a.reason),
        'BANK',
        'MANUAL ADJUSTMENT',
        a.adjustment_code,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION' THEN a.amount ELSE 0 END,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION' THEN a.amount ELSE 0 END,
        CASE
          WHEN a.approval_status <> 'APPROVED' THEN 0
          WHEN a.adjustment_type = 'ADDITION' THEN a.amount
          ELSE -a.amount
        END,
        a.amount,
        NULL, 0, NULL, NULL, NULL, NULL, NULL,
        a.approval_status,
        CASE WHEN a.approval_status IN ('VOIDED', 'REJECTED') THEN 'VOIDED' ELSE 'ACTIVE' END,
        false, 0, false, NULL,
        a.created_by_name, a.created_at,
        COALESCE(a.approved_by_name, a.created_by_name),
        COALESCE(a.updated_at, a.created_at),
        to_jsonb(a)
      FROM public.finance_adjustments a
      WHERE a.target_metric = 'BANK_BALANCE'
         OR (a.target_metric = 'BANK_SETTLEMENT' AND v_m_stl <> 'AUTO_SYNC');
    END IF;

    -- 7) Deleted Bank-affecting Records (from Immutable Audit Trail)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'AUDIT_DELETED',
      l.id::text,
      COALESCE(
        NULLIF(l.previous_values->>'settlement_code', ''),
        NULLIF(l.previous_values->>'cash_code', ''),
        NULLIF(l.previous_values->>'expense_code', ''),
        NULLIF(l.previous_values->>'reimbursement_code', ''),
        l.audit_code
      ),
      COALESCE(
        NULLIF(l.previous_values->>'settlement_date', '')::date,
        NULLIF(l.previous_values->>'transaction_date', '')::date,
        NULLIF(l.previous_values->>'expense_date', '')::date,
        (l.created_at AT TIME ZONE 'Asia/Dhaka')::date
      ),
      l.created_at,
      90,
      COALESCE(
        NULLIF(l.previous_values->>'settlement_date', ''),
        NULLIF(l.previous_values->>'transaction_date', ''),
        NULLIF(l.previous_values->>'expense_date', ''),
        to_char((l.created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD')
      ),
      l.created_at,
      'DELETED_RECORD',
      COALESCE(
        NULLIF(l.previous_values->>'bank_reference', ''),
        NULLIF(l.previous_values->>'vendor_name', ''),
        NULLIF(l.previous_values->>'responsible_name', ''),
        NULLIF(l.previous_values->>'person_name', ''),
        'Deleted Entry'
      ),
      l.previous_values->>'responsible_mobile',
      format('[DELETED] %s — Reason: %s',
        COALESCE(
          NULLIF(l.previous_values->>'description', ''),
          NULLIF(l.previous_values->>'title', ''),
          l.action
        ),
        l.reason
      ),
      'BANK',
      'DELETED RECORD',
      l.audit_code,
      0, 0, 0,
      COALESCE(
        NULLIF(l.previous_values->>'amount', '')::numeric,
        NULLIF(l.previous_values->>'reimbursement_amount', '')::numeric,
        0
      ),
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      'DELETED',
      'DELETED',
      false, 0, false, NULL,
      COALESCE(l.previous_values->>'created_by_name', l.performed_by_name),
      COALESCE(NULLIF(l.previous_values->>'created_at', '')::timestamptz, l.created_at),
      l.performed_by_name,
      l.created_at,
      jsonb_build_object('audit_id', l.id, 'audit_code', l.audit_code, 'deleted_entity_id', l.entity_id, 'previous_values', l.previous_values, 'reason', l.reason)
    FROM public.finance_audit_logs l
    WHERE l.action IN ('SETTLEMENT_DELETED', 'CASH_TRANSACTION_DELETED', 'REIMBURSEMENT_DELETED')
      AND (
        l.action = 'SETTLEMENT_DELETED'
        OR (l.action = 'CASH_TRANSACTION_DELETED' AND COALESCE(l.previous_values->>'transaction_type', '') IN ('CASH_TO_BANK', 'BANK_TO_CASH'))
        OR (l.action = 'REIMBURSEMENT_DELETED' AND COALESCE(l.previous_values->>'payment_source', '') = 'BANK')
      );

    v_opening_balance := COALESCE(v_sync.opening_bank_balance, 0);
    v_total_credits := COALESCE((SELECT SUM(credit_amount) FROM pg_temp.tmp_acct_hist WHERE entity_kind <> 'OPENING_SETTING'), 0);
    v_total_debits := COALESCE((SELECT SUM(debit_amount) FROM pg_temp.tmp_acct_hist WHERE entity_kind <> 'OPENING_SETTING'), 0);
    v_closing_balance := COALESCE((v_metrics->>'availableBankBalance')::numeric, 0);

  ELSE
    -- PENDING_GATEWAY: Online Registrations + Online Donations + Settlement Reconciliation (never fake transaction links)
    -- 1) Online Registrations (fee + parent_fee; show gross, gateway charge, net, matched settlement or pending)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'ONLINE_REGISTRATION',
      r.id,
      r.id,
      COALESCE((r.verification_timestamp AT TIME ZONE 'Asia/Dhaka')::date, (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date),
      COALESCE(r.verification_timestamp, r.registered_at),
      10,
      to_char(COALESCE((r.verification_timestamp AT TIME ZONE 'Asia/Dhaka')::date, (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date), 'YYYY-MM-DD'),
      COALESCE(r.verification_timestamp, r.registered_at),
      'ONLINE_REGISTRATION',
      r.full_name,
      r.mobile_number,
      format('Online Registration: %s (%s)', r.full_name, COALESCE(r.batch_name, 'Participant')),
      'PAYSTATION',
      upper(COALESCE(r.payment_method, 'PAYSTATION')),
      COALESCE(NULLIF(r.transaction_id, ''), NULLIF(r.gateway_invoice_number, ''), r.id),
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN (COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) ELSE 0 END,
      0,
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN (COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) ELSE 0 END,
      COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0),
      COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0) + COALESCE(r.gateway_charge, 0),
      COALESCE(r.gateway_charge, 0),
      COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0),
      CASE
        WHEN lower(trim(r.payment_status)) <> 'paid' THEN 0
        ELSE LEAST(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0), COALESCE(m_stl.matched_amount, 0))
      END,
      CASE
        WHEN lower(trim(r.payment_status)) <> 'paid' THEN 0
        ELSE GREATEST(0, (COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) - COALESCE(m_stl.matched_amount, 0))
      END,
      m_stl.latest_stl_date::text,
      m_stl.matched_refs,
      CASE
        WHEN lower(trim(r.payment_status)) = 'refunded' THEN 'REFUNDED'
        WHEN COALESCE(m_stl.matched_amount, 0) >= (COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) - 0.01 AND COALESCE(m_stl.matched_amount, 0) > 0 THEN 'SETTLED'
        WHEN COALESCE(m_stl.matched_amount, 0) > 0 THEN 'PARTIALLY_SETTLED'
        ELSE 'PENDING'
      END,
      CASE
        WHEN lower(trim(r.payment_status)) = 'refunded' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = r.id) THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = r.id),
      0, false, NULL,
      COALESCE(r.verified_by, 'PAYSTATION_GATEWAY'), COALESCE(r.verification_timestamp, r.registered_at),
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = r.id ORDER BY l.created_at DESC LIMIT 1), COALESCE(r.verified_by, 'PAYSTATION_GATEWAY')),
      COALESCE((SELECT l.created_at FROM public.finance_audit_logs l WHERE l.entity_id = r.id ORDER BY l.created_at DESC LIMIT 1), COALESCE(r.verification_timestamp, r.registered_at)),
      jsonb_build_object(
        'id', r.id,
        'full_name', r.full_name,
        'batch_name', r.batch_name,
        'registration_fee', r.registration_fee,
        'parent_fee', r.parent_fee,
        'donation_amount', r.donation_amount,
        'gateway_charge', COALESCE(r.gateway_charge, 0),
        'total_paid', r.total_paid,
        'payment_status', r.payment_status,
        'transaction_id', r.transaction_id,
        'gateway_invoice_number', r.gateway_invoice_number,
        'gateway_provider', COALESCE(r.gateway_provider, 'PAYSTATION')
      )
    FROM public.registrations_2027 r
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(s.amount), 0) AS matched_amount,
        MAX(s.settlement_date) AS latest_stl_date,
        string_agg(s.settlement_code || ' (' || s.bank_reference || ')', ', ') AS matched_refs
      FROM public.finance_bank_settlements s
      WHERE s.status = 'VERIFIED'
        AND NULLIF(trim(COALESCE(s.transaction_reference, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
        AND upper(trim(s.transaction_reference)) = upper(trim(r.transaction_id))
    ) m_stl ON true
    WHERE lower(trim(COALESCE(r.payment_status, ''))) IN ('paid', 'refunded')
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
      AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
      AND (
        COALESCE(r.is_manual_registration, false) = false
        OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_hand_cash_collections hc
        WHERE hc.registration_id = r.id
          AND hc.status = 'VERIFIED'
          AND hc.registration_amount > 0
          AND hc.marked_registration_paid = true
      );

    -- 2) Online Registration-Embedded Donations (when not in `donations`)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'ONLINE_REGISTRATION',
      r.id,
      'DON-REG-' || r.id,
      COALESCE((r.verification_timestamp AT TIME ZONE 'Asia/Dhaka')::date, (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date),
      COALESCE(r.verification_timestamp, r.registered_at),
      15,
      to_char(COALESCE((r.verification_timestamp AT TIME ZONE 'Asia/Dhaka')::date, (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date), 'YYYY-MM-DD'),
      COALESCE(r.verification_timestamp, r.registered_at),
      'ONLINE_DONATION',
      r.full_name,
      r.mobile_number,
      format('Online Registration Donation: %s', r.full_name),
      'PAYSTATION',
      upper(COALESCE(r.payment_method, 'PAYSTATION')),
      COALESCE(NULLIF(r.transaction_id, ''), r.id),
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN r.donation_amount ELSE 0 END,
      0,
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN r.donation_amount ELSE 0 END,
      r.donation_amount,
      r.donation_amount, 0, r.donation_amount, 0,
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN r.donation_amount ELSE 0 END,
      NULL, NULL,
      CASE WHEN lower(trim(r.payment_status)) = 'refunded' THEN 'REFUNDED' ELSE 'PENDING' END,
      CASE WHEN lower(trim(r.payment_status)) = 'refunded' THEN 'VOIDED' ELSE 'ACTIVE' END,
      false, 0, false, NULL,
      COALESCE(r.verified_by, 'PAYSTATION_GATEWAY'), COALESCE(r.verification_timestamp, r.registered_at),
      COALESCE(r.verified_by, 'PAYSTATION_GATEWAY'), COALESCE(r.verification_timestamp, r.registered_at),
      jsonb_build_object('id', r.id, 'embedded_donation', true, 'donation_amount', r.donation_amount, 'payment_status', r.payment_status, 'transaction_id', r.transaction_id)
    FROM public.registrations_2027 r
    WHERE lower(trim(COALESCE(r.payment_status, ''))) IN ('paid', 'refunded')
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id
          AND lower(trim(COALESCE(d.payment_status, ''))) IN ('paid', 'refunded')
      );

    -- 3) Online Standalone & Linked Donations (`donations` table, excluding Hand Cash)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'ONLINE_DONATION',
      d.id,
      d.id,
      COALESCE(d.donation_date, d.date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date),
      d.created_at,
      20,
      COALESCE(d.donation_date, d.date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date)::text,
      d.created_at,
      'ONLINE_DONATION',
      d.donor_name,
      d.mobile_number,
      format('Online Donation: %s — %s', d.donor_name, COALESCE(d.purpose, 'Patron Fund')),
      'PAYSTATION',
      upper(COALESCE(d.payment_method, 'BKASH')),
      COALESCE(NULLIF(d.transaction_id, ''), NULLIF(d.gateway_invoice_number, ''), d.id),
      CASE WHEN lower(trim(d.payment_status)) = 'paid' THEN d.amount ELSE 0 END,
      0,
      CASE WHEN lower(trim(d.payment_status)) = 'paid' THEN d.amount ELSE 0 END,
      d.amount,
      d.amount, 0, d.amount,
      CASE WHEN lower(trim(d.payment_status)) <> 'paid' THEN 0 ELSE LEAST(d.amount, COALESCE(m_stl.matched_amount, 0)) END,
      CASE WHEN lower(trim(d.payment_status)) <> 'paid' THEN 0 ELSE GREATEST(0, d.amount - COALESCE(m_stl.matched_amount, 0)) END,
      m_stl.latest_stl_date::text,
      m_stl.matched_refs,
      CASE
        WHEN lower(trim(d.payment_status)) = 'refunded' THEN 'REFUNDED'
        WHEN COALESCE(m_stl.matched_amount, 0) >= d.amount - 0.01 AND COALESCE(m_stl.matched_amount, 0) > 0 THEN 'SETTLED'
        WHEN COALESCE(m_stl.matched_amount, 0) > 0 THEN 'PARTIALLY_SETTLED'
        ELSE 'PENDING'
      END,
      CASE
        WHEN lower(trim(d.payment_status)) = 'refunded' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = d.id) THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = d.id),
      0, false, NULL,
      COALESCE(d.gateway_provider, 'PAYSTATION'), d.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = d.id ORDER BY l.created_at DESC LIMIT 1), COALESCE(d.gateway_provider, 'PAYSTATION')),
      COALESCE((SELECT l.created_at FROM public.finance_audit_logs l WHERE l.entity_id = d.id ORDER BY l.created_at DESC LIMIT 1), d.created_at),
      to_jsonb(d)
    FROM public.donations d
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(s.amount), 0) AS matched_amount,
        MAX(s.settlement_date) AS latest_stl_date,
        string_agg(s.settlement_code || ' (' || s.bank_reference || ')', ', ') AS matched_refs
      FROM public.finance_bank_settlements s
      WHERE s.status = 'VERIFIED'
        AND NULLIF(trim(COALESCE(s.transaction_reference, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
        AND upper(trim(s.transaction_reference)) = upper(trim(d.transaction_id))
    ) m_stl ON true
    WHERE lower(trim(COALESCE(d.payment_status, ''))) IN ('paid', 'refunded')
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND lower(trim(COALESCE(d.payment_method, ''))) <> 'cash'
      AND COALESCE(d.gateway_provider, 'PAYSTATION') <> 'HAND_CASH';

    -- 4) Verified / Voided Bank Settlements (reducing Pending Gateway Pool; clearly labeled if Unallocated Batch)
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'BANK_SETTLEMENT',
      s.id::text,
      s.settlement_code,
      s.settlement_date,
      s.created_at,
      30,
      s.settlement_date::text,
      s.created_at,
      'AGGREGATE_SETTLEMENT',
      COALESCE(s.bank_account_label, 'Reunion Treasury Account'),
      NULL,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM public.registrations_2027 r
          WHERE NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(r.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        ) OR EXISTS (
          SELECT 1 FROM public.donations d
          WHERE NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(d.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        )
        THEN format('Transaction-Linked Bank Settlement (%s): %s', s.bank_reference, s.description)
        ELSE format('Unallocated Aggregate Bank Settlement (%s): %s', s.bank_reference, s.description)
      END,
      'BANK',
      'BANK SETTLEMENT',
      COALESCE(NULLIF(s.transaction_reference, ''), s.bank_reference),
      0,
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN s.amount ELSE 0 END,
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN -s.amount ELSE 0 END,
      s.amount,
      COALESCE(s.gateway_settled_amount, s.amount), COALESCE(s.gateway_fee_deducted, 0),
      COALESCE(s.bank_statement_credit, s.amount),
      CASE WHEN s.status = 'VERIFIED' THEN s.amount ELSE 0 END,
      0,
      s.settlement_date::text,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM public.registrations_2027 r
          WHERE NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(r.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        ) OR EXISTS (
          SELECT 1 FROM public.donations d
          WHERE NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(d.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        )
        THEN s.settlement_code || ' • ' || s.bank_reference
        ELSE 'UNALLOCATED AGGREGATE • ' || s.bank_reference
      END,
      CASE WHEN s.status = 'VOIDED' THEN 'VOIDED' ELSE 'SETTLED' END,
      CASE
        WHEN s.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED'),
      CASE WHEN s.statement_storage_path IS NOT NULL THEN 1 ELSE 0 END,
      false, NULL,
      s.created_by_name, s.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text ORDER BY l.created_at DESC LIMIT 1), s.created_by_name),
      COALESCE(s.updated_at, s.created_at),
      to_jsonb(s) || jsonb_build_object(
        'is_unallocated_aggregate', NOT (
          EXISTS (
            SELECT 1 FROM public.registrations_2027 r
            WHERE NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
              AND upper(trim(r.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
          ) OR EXISTS (
            SELECT 1 FROM public.donations d
            WHERE NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
              AND upper(trim(d.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
          )
        )
      )
    FROM public.finance_bank_settlements s;

    v_unallocated_settlement := COALESCE((
      SELECT SUM(debit_amount)
      FROM pg_temp.tmp_acct_hist
      WHERE entity_kind = 'BANK_SETTLEMENT'
        AND COALESCE((raw_payload->>'is_unallocated_aggregate')::boolean, true) = true
    ), 0);
    v_online_gross := COALESCE((SELECT SUM(COALESCE(gross_amount, 0)) FROM pg_temp.tmp_acct_hist WHERE entity_kind IN ('ONLINE_REGISTRATION', 'ONLINE_DONATION') AND lifecycle_state <> 'VOIDED'), 0);
    v_online_charges := COALESCE((v_metrics->>'gatewayCharges')::numeric, 0);
    v_online_net := COALESCE((v_metrics->>'totalOnlineCollection')::numeric, 0);
    v_opening_balance := 0;
    v_total_credits := v_online_net;
    v_total_debits := COALESCE((v_metrics->>'totalBankSettlement')::numeric, 0);
    v_closing_balance := COALESCE((v_metrics->>'pendingSettlement')::numeric, 0);
  END IF;

  -- Lifecycle counts across complete bucket
  SELECT
    COUNT(*) FILTER (WHERE lifecycle_state = 'ACTIVE')::int,
    COUNT(*) FILTER (WHERE lifecycle_state = 'VOIDED')::int,
    COUNT(*) FILTER (WHERE lifecycle_state = 'DELETED')::int,
    COUNT(*) FILTER (WHERE is_corrected = true OR lifecycle_state = 'CORRECTED')::int
  INTO v_active_count, v_voided_count, v_deleted_count, v_corrected_count
  FROM pg_temp.tmp_acct_hist;

  -- Compute complete chronological running balance BEFORE applying filters/pagination
  WITH ordered_chronological AS (
    SELECT
      *,
      SUM(net_effect) OVER (
        ORDER BY sort_date ASC, sort_at ASC, sort_seq ASC, tx_code ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      )::numeric(14,2) AS running_balance
    FROM pg_temp.tmp_acct_hist
  ),
  filtered AS (
    SELECT *
    FROM ordered_chronological o
    WHERE (v_date_from IS NULL OR o.sort_date >= v_date_from)
      AND (v_date_to IS NULL OR o.sort_date <= v_date_to)
      AND (v_tx_type = 'ALL' OR o.transaction_type = v_tx_type)
      AND (
        v_flow_type = 'ALL'
        OR (v_flow_type = 'CREDIT' AND (o.credit_amount > 0 OR (o.credit_amount = 0 AND o.debit_amount = 0 AND o.net_effect >= 0 AND o.lifecycle_state = 'VOIDED' AND o.transaction_type IN ('CASH_REGISTRATION','CASH_DONATION','CASH_REG_AND_DONATION','CASH_RECEIVED','BANK_TO_CASH','BANK_SETTLEMENT','CASH_TO_BANK'))))
        OR (v_flow_type = 'DEBIT' AND o.debit_amount > 0)
      )
      AND (
        v_pay_status = 'ALL'
        OR UPPER(o.payment_status) = v_pay_status
        OR (v_pay_status = 'SETTLED' AND UPPER(o.payment_status) IN ('SETTLED', 'VERIFIED', 'APPROVED', 'PAID'))
      )
      AND (
        v_lifecycle = 'ALL'
        OR (v_lifecycle = 'ACTIVE' AND o.lifecycle_state IN ('ACTIVE', 'CORRECTED'))
        OR (v_lifecycle = 'VOIDED' AND o.lifecycle_state = 'VOIDED')
        OR (v_lifecycle = 'DELETED' AND o.lifecycle_state = 'DELETED')
        OR (v_lifecycle = 'CORRECTED' AND (o.is_corrected = true OR o.lifecycle_state = 'CORRECTED'))
      )
      AND (v_min_amt IS NULL OR GREATEST(o.credit_amount, o.debit_amount, COALESCE(o.original_amount, 0)) >= v_min_amt)
      AND (v_max_amt IS NULL OR GREATEST(o.credit_amount, o.debit_amount, COALESCE(o.original_amount, 0)) <= v_max_amt)
      AND (
        v_search = ''
        OR o.tx_code ILIKE '%' || v_search || '%'
        OR o.entity_id ILIKE '%' || v_search || '%'
        OR COALESCE(o.party_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.party_mobile, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.description, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.reference_no, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.linked_bank_settlement_ref, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.payment_method, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT
    COUNT(*)::int,
    COALESCE(
      (
        SELECT jsonb_agg(row_to_json(paged))
        FROM (
          SELECT *
          FROM filtered f
          ORDER BY
            CASE WHEN v_sort_order = 'ASC' THEN f.sort_date END ASC NULLS LAST,
            CASE WHEN v_sort_order = 'ASC' THEN f.sort_at END ASC NULLS LAST,
            CASE WHEN v_sort_order = 'ASC' THEN f.sort_seq END ASC,
            CASE WHEN v_sort_order <> 'ASC' THEN f.sort_date END DESC NULLS LAST,
            CASE WHEN v_sort_order <> 'ASC' THEN f.sort_at END DESC NULLS LAST,
            CASE WHEN v_sort_order <> 'ASC' THEN f.sort_seq END DESC,
            f.tx_code DESC
          LIMIT v_page_size
          OFFSET v_offset
        ) paged
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'success', true,
    'bucket', v_bucket,
    'summary', jsonb_build_object(
      'openingBalance', v_opening_balance,
      'totalCredits', v_total_credits,
      'totalDebits', v_total_debits,
      'closingBalance', v_closing_balance,
      'unallocatedSettlementAmount', v_unallocated_settlement,
      'onlineGrossCollection', v_online_gross,
      'onlineGatewayCharges', v_online_charges,
      'onlineNetCollection', v_online_net,
      'activeCount', v_active_count,
      'voidedCount', v_voided_count,
      'deletedCount', v_deleted_count,
      'correctedCount', v_corrected_count
    ),
    'totalCount', v_total_count,
    'page', v_page,
    'pageSize', v_page_size,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_account_history(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_account_history(TEXT, JSONB) TO authenticated, service_role;

-- 2. Database-Authoritative 7-Metric Impact Preview RPC (Super Admin Only)
CREATE OR REPLACE FUNCTION public.rpc_finance_preview_tx_mutation(
  p_kind TEXT,
  p_action TEXT,
  p_id TEXT,
  p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_kind TEXT := UPPER(trim(COALESCE(p_kind, '')));
  v_action TEXT := UPPER(trim(COALESCE(p_action, '')));
  v_m JSONB;

  v_b_cash NUMERIC(14,2);
  v_b_bank NUMERIC(14,2);
  v_b_pending NUMERIC(14,2);
  v_b_total NUMERIC(14,2);
  v_b_exp NUMERIC(14,2);
  v_b_reg NUMERIC(14,2);
  v_b_don NUMERIC(14,2);

  v_a_cash NUMERIC(14,2);
  v_a_bank NUMERIC(14,2);
  v_a_pending NUMERIC(14,2);
  v_a_exp NUMERIC(14,2);
  v_a_reg NUMERIC(14,2);
  v_a_don NUMERIC(14,2);

  v_hc RECORD;
  v_ct RECORD;
  v_exp RECORD;
  v_stl RECORD;
  v_rb RECORD;
  v_reg RECORD;
  v_don RECORD;

  v_new_amt NUMERIC(14,2);
  v_new_reg NUMERIC(14,2);
  v_new_don NUMERIC(14,2);
  v_new_src TEXT;
  v_new_type TEXT;
  v_blocked_reason TEXT := NULL;
BEGIN
  PERFORM public.finance_require_super_admin();
  v_m := public.fn_finance_compute_metrics();

  v_b_cash := COALESCE((v_m->>'availableCashBalance')::numeric, 0);
  v_b_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);
  v_b_pending := COALESCE((v_m->>'pendingSettlement')::numeric, 0);
  v_b_total := COALESCE((v_m->>'totalAvailableBalance')::numeric, v_b_cash + v_b_bank);
  v_b_exp := COALESCE((v_m->>'totalApprovedExpenses')::numeric, 0);
  v_b_reg := COALESCE((v_m->>'totalRegistrationCollection')::numeric, 0);
  v_b_don := COALESCE((v_m->>'totalDonationCollection')::numeric, 0);

  v_a_cash := v_b_cash;
  v_a_bank := v_b_bank;
  v_a_pending := v_b_pending;
  v_a_exp := v_b_exp;
  v_a_reg := v_b_reg;
  v_a_don := v_b_don;

  IF v_kind = 'HAND_CASH' THEN
    SELECT * INTO v_hc FROM public.finance_hand_cash_collections WHERE id = p_id::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Hand Cash record not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_action IN ('VOID', 'DELETE') AND v_hc.status = 'VERIFIED' THEN
      v_a_cash := v_b_cash - v_hc.total_amount;
      v_a_reg := v_b_reg - COALESCE(v_hc.registration_amount, 0);
      v_a_don := v_b_don - COALESCE(v_hc.donation_amount, 0);
      IF v_a_cash < 0 THEN
        v_blocked_reason := format('Reversing %s (BDT %s) would make Available Cash negative (BDT %s).', v_hc.receipt_code, v_hc.total_amount, v_a_cash);
      END IF;
    ELSIF v_action IN ('EDIT', 'CORRECT') AND v_hc.status = 'VERIFIED' THEN
      v_new_reg := ROUND(COALESCE(NULLIF(p_payload->>'registrationAmount', '')::numeric, v_hc.registration_amount), 2);
      v_new_don := ROUND(COALESCE(NULLIF(p_payload->>'donationAmount', '')::numeric, v_hc.donation_amount), 2);
      v_a_cash := v_b_cash + ((v_new_reg + v_new_don) - v_hc.total_amount);
      v_a_reg := v_b_reg + (v_new_reg - COALESCE(v_hc.registration_amount, 0));
      v_a_don := v_b_don + (v_new_don - COALESCE(v_hc.donation_amount, 0));
      IF v_a_cash < 0 THEN
        v_blocked_reason := format('Reducing cash receipt would make Available Cash negative (BDT %s).', v_a_cash);
      END IF;
    END IF;

  ELSIF v_kind = 'EXPENSE' THEN
    SELECT * INTO v_exp FROM public.finance_expenses WHERE id = p_id::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Expense record not found.' USING ERRCODE = 'P0002'; END IF;

    IF v_action IN ('VOID', 'DELETE') THEN
      IF v_exp.payment_source = 'PERSONAL_ADVANCE' AND EXISTS (
        SELECT 1 FROM public.finance_reimbursements r WHERE r.expense_id = v_exp.id AND r.status = 'PAID'
      ) THEN
        v_blocked_reason := 'This Personal Advance has active PAID reimbursement(s). Void those reimbursements before voiding/deleting the expense.';
      ELSIF v_exp.status = 'APPROVED' THEN
        v_a_exp := v_b_exp - v_exp.amount;
        IF v_exp.payment_source = 'CASH' THEN v_a_cash := v_b_cash + v_exp.amount; END IF;
        IF v_exp.payment_source = 'BANK' THEN v_a_bank := v_b_bank + v_exp.amount; END IF;
      END IF;
    ELSIF v_action IN ('EDIT', 'CORRECT') AND v_exp.status = 'APPROVED' THEN
      v_new_amt := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, v_exp.amount), 2);
      v_new_src := UPPER(COALESCE(NULLIF(trim(p_payload->>'paymentSource'), ''), v_exp.payment_source));
      IF v_exp.payment_source = 'CASH' THEN v_a_cash := v_a_cash + v_exp.amount; END IF;
      IF v_exp.payment_source = 'BANK' THEN v_a_bank := v_a_bank + v_exp.amount; END IF;
      IF v_new_src = 'CASH' THEN v_a_cash := v_a_cash - v_new_amt; END IF;
      IF v_new_src = 'BANK' THEN v_a_bank := v_a_bank - v_new_amt; END IF;
      v_a_exp := v_b_exp - v_exp.amount + v_new_amt;
      IF v_exp.payment_source = 'PERSONAL_ADVANCE' AND v_new_src <> 'PERSONAL_ADVANCE' AND EXISTS (
        SELECT 1 FROM public.finance_reimbursements r WHERE r.expense_id = v_exp.id AND r.status = 'PAID'
      ) THEN
        v_blocked_reason := 'Cannot switch payment source away from Personal Advance while PAID reimbursements exist.';
      ELSIF v_new_src = 'CASH' AND v_a_cash < 0 THEN
        v_blocked_reason := format('Insufficient Available Cash Balance after reversal/re-apply (Projected: BDT %s).', v_a_cash);
      ELSIF v_new_src = 'BANK' AND v_a_bank < 0 THEN
        v_blocked_reason := format('Insufficient Available Bank Balance after reversal/re-apply (Projected: BDT %s).', v_a_bank);
      END IF;
    END IF;

  ELSIF v_kind = 'CASH_LEDGER' THEN
    SELECT * INTO v_ct FROM public.finance_cash_transactions WHERE id = p_id::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cash ledger entry not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_ct.status = 'VERIFIED' THEN
      -- Undo old effect
      IF v_ct.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD') THEN v_a_cash := v_a_cash - v_ct.amount;
      ELSIF v_ct.transaction_type IN ('CASH_ADJUSTMENT_DEDUCT', 'CASH_EXPENSE', 'CASH_REIMBURSEMENT') THEN v_a_cash := v_a_cash + v_ct.amount;
      ELSIF v_ct.transaction_type = 'CASH_TO_BANK' THEN v_a_cash := v_a_cash + v_ct.amount; v_a_bank := v_a_bank - v_ct.amount;
      ELSIF v_ct.transaction_type = 'BANK_TO_CASH' THEN v_a_cash := v_a_cash - v_ct.amount; v_a_bank := v_a_bank + v_ct.amount;
      END IF;

      -- Apply new effect if Edit
      IF v_action IN ('EDIT', 'CORRECT') THEN
        v_new_amt := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, v_ct.amount), 2);
        v_new_type := UPPER(COALESCE(NULLIF(trim(p_payload->>'transactionType'), ''), v_ct.transaction_type));
        IF v_new_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD') THEN v_a_cash := v_a_cash + v_new_amt;
        ELSIF v_new_type IN ('CASH_ADJUSTMENT_DEDUCT') THEN v_a_cash := v_a_cash - v_new_amt;
        ELSIF v_new_type = 'CASH_TO_BANK' THEN v_a_cash := v_a_cash - v_new_amt; v_a_bank := v_a_bank + v_new_amt;
        ELSIF v_new_type = 'BANK_TO_CASH' THEN v_a_cash := v_a_cash + v_new_amt; v_a_bank := v_a_bank - v_new_amt;
        END IF;
      END IF;

      IF v_a_cash < 0 THEN
        v_blocked_reason := format('Operation would make Available Cash negative (BDT %s).', v_a_cash);
      ELSIF v_a_bank < 0 THEN
        v_blocked_reason := format('Operation would make Available Bank Balance negative (BDT %s).', v_a_bank);
      END IF;
    END IF;

  ELSIF v_kind = 'BANK_SETTLEMENT' THEN
    SELECT * INTO v_stl FROM public.finance_bank_settlements WHERE id = p_id::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Bank settlement not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_stl.status = 'VERIFIED' THEN
      IF v_action IN ('VOID', 'DELETE') THEN
        v_a_bank := v_b_bank - v_stl.amount;
        v_a_pending := v_b_pending + v_stl.amount;
      ELSIF v_action IN ('EDIT', 'CORRECT') THEN
        v_new_amt := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, v_stl.amount), 2);
        v_a_bank := v_b_bank - v_stl.amount + v_new_amt;
        v_a_pending := v_b_pending + v_stl.amount - v_new_amt;
      END IF;
      IF v_a_bank < 0 THEN
        v_blocked_reason := format('Settlement adjustment would make Available Bank Balance negative (BDT %s).', v_a_bank);
      END IF;
    END IF;

  ELSIF v_kind = 'REIMBURSEMENT' THEN
    SELECT * INTO v_rb FROM public.finance_reimbursements WHERE id = p_id::uuid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reimbursement not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_rb.status = 'PAID' AND v_action IN ('VOID', 'DELETE') THEN
      IF v_rb.payment_source = 'CASH' THEN v_a_cash := v_b_cash + v_rb.reimbursement_amount; END IF;
      IF v_rb.payment_source = 'BANK' THEN v_a_bank := v_b_bank + v_rb.reimbursement_amount; END IF;
    END IF;

  ELSIF v_kind = 'ONLINE_REGISTRATION' THEN
    SELECT * INTO v_reg FROM public.registrations_2027 WHERE id = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Registration not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_action = 'AUTHORIZED_REFUND' AND lower(trim(v_reg.payment_status)) = 'paid' THEN
      v_a_reg := v_b_reg - (COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0));
      v_a_pending := v_b_pending - (COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0));
      IF COALESCE(v_reg.donation_amount, 0) > 0 THEN
        v_a_don := v_b_don - v_reg.donation_amount;
        v_a_pending := v_a_pending - v_reg.donation_amount;
      END IF;
    END IF;

  ELSIF v_kind = 'ONLINE_DONATION' THEN
    SELECT * INTO v_don FROM public.donations WHERE id = p_id;
    IF FOUND AND v_action = 'AUTHORIZED_REFUND' AND lower(trim(v_don.payment_status)) = 'paid' THEN
      v_a_don := v_b_don - v_don.amount;
      v_a_pending := v_b_pending - v_don.amount;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'allowed', v_blocked_reason IS NULL,
    'blockedReason', v_blocked_reason,
    'before', jsonb_build_object(
      'availableCashBalance', v_b_cash,
      'availableBankBalance', v_b_bank,
      'pendingSettlement', v_b_pending,
      'totalAvailableBalance', v_b_cash + v_b_bank,
      'totalApprovedExpenses', v_b_exp,
      'totalRegistrationCollection', v_b_reg,
      'totalDonationCollection', v_b_don
    ),
    'after', jsonb_build_object(
      'availableCashBalance', v_a_cash,
      'availableBankBalance', v_a_bank,
      'pendingSettlement', v_a_pending,
      'totalAvailableBalance', v_a_cash + v_a_bank,
      'totalApprovedExpenses', v_a_exp,
      'totalRegistrationCollection', v_a_reg,
      'totalDonationCollection', v_a_don
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_preview_tx_mutation(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_preview_tx_mutation(TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

-- 3. Cash Transaction Edit, Void, Delete RPCs (Atomic + Balance Protected + Audit Logged)
CREATE OR REPLACE FUNCTION public.rpc_finance_update_cash_transaction(
  p_id UUID,
  p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_saved RECORD;
  v_type TEXT;
  v_amount NUMERIC(14,2);
  v_tx_date DATE;
  v_ref_no TEXT;
  v_desc TEXT;
  v_reason TEXT := trim(COALESCE(p_payload->>'reason', ''));
  v_m JSONB;
  v_sim_cash NUMERIC(14,2);
  v_sim_bank NUMERIC(14,2);
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'A correction reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  SELECT * INTO v_prev FROM public.finance_cash_transactions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cash transaction not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_prev.status <> 'VERIFIED' THEN
    RAISE EXCEPTION 'Only VERIFIED cash ledger entries can be edited.' USING ERRCODE = '22023';
  END IF;
  IF v_prev.hand_cash_collection_id IS NOT NULL OR v_prev.linked_expense_id IS NOT NULL OR v_prev.linked_reimbursement_id IS NOT NULL THEN
    RAISE EXCEPTION 'Linked ledger rows must be edited from their parent collection, expense, or reimbursement record.' USING ERRCODE = '22023';
  END IF;

  v_type := UPPER(trim(COALESCE(p_payload->>'transactionType', v_prev.transaction_type)));
  v_amount := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, v_prev.amount), 2);
  v_tx_date := COALESCE(NULLIF(p_payload->>'transactionDate', '')::date, v_prev.transaction_date);
  v_ref_no := CASE WHEN p_payload ? 'referenceNo' THEN NULLIF(trim(COALESCE(p_payload->>'referenceNo', '')), '') ELSE v_prev.reference_no END;
  v_desc := trim(COALESCE(p_payload->>'description', v_prev.description));

  IF v_type NOT IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD', 'CASH_ADJUSTMENT_DEDUCT', 'CASH_TO_BANK', 'BANK_TO_CASH') THEN
    RAISE EXCEPTION 'Unsupported cash transaction type: %', v_type USING ERRCODE = '22023';
  END IF;
  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;
  IF length(v_desc) < 2 THEN
    RAISE EXCEPTION 'Description is required.' USING ERRCODE = '22023';
  END IF;

  v_m := public.fn_finance_compute_metrics();
  v_sim_cash := COALESCE((v_m->>'availableCashBalance')::numeric, 0);
  v_sim_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);

  -- Reverse previous impact
  IF v_prev.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD') THEN v_sim_cash := v_sim_cash - v_prev.amount;
  ELSIF v_prev.transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN v_sim_cash := v_sim_cash + v_prev.amount;
  ELSIF v_prev.transaction_type = 'CASH_TO_BANK' THEN v_sim_cash := v_sim_cash + v_prev.amount; v_sim_bank := v_sim_bank - v_prev.amount;
  ELSIF v_prev.transaction_type = 'BANK_TO_CASH' THEN v_sim_cash := v_sim_cash - v_prev.amount; v_sim_bank := v_sim_bank + v_prev.amount;
  END IF;

  -- Apply new impact
  IF v_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD') THEN v_sim_cash := v_sim_cash + v_amount;
  ELSIF v_type = 'CASH_ADJUSTMENT_DEDUCT' THEN v_sim_cash := v_sim_cash - v_amount;
  ELSIF v_type = 'CASH_TO_BANK' THEN v_sim_cash := v_sim_cash - v_amount; v_sim_bank := v_sim_bank + v_amount;
  ELSIF v_type = 'BANK_TO_CASH' THEN v_sim_cash := v_sim_cash + v_amount; v_sim_bank := v_sim_bank - v_amount;
  END IF;

  IF v_sim_cash < 0 THEN
    RAISE EXCEPTION 'Edit blocked: Available Cash Balance cannot become negative (Projected: BDT %).', v_sim_cash USING ERRCODE = '22023';
  END IF;
  IF v_sim_bank < 0 THEN
    RAISE EXCEPTION 'Edit blocked: Available Bank Balance cannot become negative (Projected: BDT %).', v_sim_bank USING ERRCODE = '22023';
  END IF;

  UPDATE public.finance_cash_transactions
  SET
    transaction_type = v_type,
    amount = v_amount,
    transaction_date = v_tx_date,
    reference_no = v_ref_no,
    description = v_desc,
    updated_at = NOW()
  WHERE id = p_id
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit(
    'CASH', p_id::text, 'CASH_TRANSACTION_CORRECTED',
    to_jsonb(v_prev), to_jsonb(v_saved), v_reason,
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'cashTransaction', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_update_cash_transaction(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_update_cash_transaction(UUID, JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_void_cash_transaction(
  p_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_saved RECORD;
  v_reason TEXT := trim(COALESCE(p_reason, ''));
  v_m JSONB;
  v_sim_cash NUMERIC(14,2);
  v_sim_bank NUMERIC(14,2);
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Void reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_prev FROM public.finance_cash_transactions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cash transaction not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_prev.status = 'VOIDED' THEN
    RAISE EXCEPTION 'This transaction is already voided.' USING ERRCODE = '22023';
  END IF;
  IF v_prev.hand_cash_collection_id IS NOT NULL OR v_prev.linked_expense_id IS NOT NULL OR v_prev.linked_reimbursement_id IS NOT NULL THEN
    RAISE EXCEPTION 'Linked ledger rows must be voided from their parent collection, expense, or reimbursement record.' USING ERRCODE = '22023';
  END IF;

  v_m := public.fn_finance_compute_metrics();
  v_sim_cash := COALESCE((v_m->>'availableCashBalance')::numeric, 0);
  v_sim_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);

  IF v_prev.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD') THEN v_sim_cash := v_sim_cash - v_prev.amount;
  ELSIF v_prev.transaction_type = 'CASH_TO_BANK' THEN v_sim_bank := v_sim_bank - v_prev.amount;
  ELSIF v_prev.transaction_type = 'BANK_TO_CASH' THEN v_sim_cash := v_sim_cash - v_prev.amount;
  END IF;

  IF v_sim_cash < 0 THEN
    RAISE EXCEPTION 'Void blocked: Reversing this transaction would push Available Cash negative (BDT %).', v_sim_cash USING ERRCODE = '22023';
  END IF;
  IF v_sim_bank < 0 THEN
    RAISE EXCEPTION 'Void blocked: Reversing this transaction would push Available Bank Balance negative (BDT %).', v_sim_bank USING ERRCODE = '22023';
  END IF;

  UPDATE public.finance_cash_transactions
  SET status = 'VOIDED',
      description = description || ' [VOIDED: ' || v_reason || ']',
      updated_at = NOW()
  WHERE id = p_id
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit(
    'CASH', p_id::text, 'CASH_TRANSACTION_VOIDED',
    to_jsonb(v_prev), to_jsonb(v_saved), v_reason,
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'cashTransaction', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_void_cash_transaction(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_void_cash_transaction(UUID, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_delete_cash_transaction(
  p_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_reason TEXT := trim(COALESCE(p_reason, ''));
  v_m JSONB;
  v_sim_cash NUMERIC(14,2);
  v_sim_bank NUMERIC(14,2);
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Delete reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_prev FROM public.finance_cash_transactions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cash transaction not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_prev.hand_cash_collection_id IS NOT NULL OR v_prev.linked_expense_id IS NOT NULL OR v_prev.linked_reimbursement_id IS NOT NULL THEN
    RAISE EXCEPTION 'Linked ledger rows must be deleted from their parent collection, expense, or reimbursement record.' USING ERRCODE = '22023';
  END IF;

  IF v_prev.status = 'VERIFIED' THEN
    v_m := public.fn_finance_compute_metrics();
    v_sim_cash := COALESCE((v_m->>'availableCashBalance')::numeric, 0);
    v_sim_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);

    IF v_prev.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD') THEN v_sim_cash := v_sim_cash - v_prev.amount;
    ELSIF v_prev.transaction_type = 'CASH_TO_BANK' THEN v_sim_bank := v_sim_bank - v_prev.amount;
    ELSIF v_prev.transaction_type = 'BANK_TO_CASH' THEN v_sim_cash := v_sim_cash - v_prev.amount;
    END IF;

    IF v_sim_cash < 0 THEN
      RAISE EXCEPTION 'Delete blocked: Reversing this transaction would push Available Cash negative (BDT %).', v_sim_cash USING ERRCODE = '22023';
    END IF;
    IF v_sim_bank < 0 THEN
      RAISE EXCEPTION 'Delete blocked: Reversing this transaction would push Available Bank Balance negative (BDT %).', v_sim_bank USING ERRCODE = '22023';
    END IF;
  END IF;

  DELETE FROM public.finance_cash_transactions WHERE id = p_id;

  PERFORM public.fn_finance_write_audit(
    'CASH', p_id::text, 'CASH_TRANSACTION_DELETED',
    to_jsonb(v_prev), NULL, v_reason,
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'deletedId', p_id, 'cashCode', v_prev.cash_code);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_delete_cash_transaction(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_delete_cash_transaction(UUID, TEXT) TO authenticated, service_role;

-- 4. Upgrade `rpc_finance_save_bank_settlement` to support Edit/Correct, Safe Void (duplicate & negative guard), and Safe Delete
CREATE OR REPLACE FUNCTION public.rpc_finance_save_bank_settlement(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_saved RECORD;
  v_id UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_void_id UUID := NULLIF(p_payload->>'voidId', '')::uuid;
  v_delete_id UUID := NULLIF(p_payload->>'deleteId', '')::uuid;
  v_prev RECORD;
  v_amount NUMERIC(14,2);
  v_gw_settled NUMERIC(14,2);
  v_bank_credit NUMERIC(14,2);
  v_gw_fee NUMERIC(14,2);
  v_reconciled BOOLEAN;
  v_reason TEXT := trim(COALESCE(p_payload->>'reason', ''));
  v_m JSONB;
  v_avail_bank NUMERIC(14,2);
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  IF v_delete_id IS NOT NULL THEN
    IF length(v_reason) < 5 THEN
      RAISE EXCEPTION 'Delete reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_prev FROM public.finance_bank_settlements WHERE id = v_delete_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_prev.status = 'VERIFIED' THEN
      v_m := public.fn_finance_compute_metrics();
      v_avail_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);
      IF (v_avail_bank - v_prev.amount) < 0 THEN
        RAISE EXCEPTION 'Delete blocked: Removing this settlement would make Available Bank Balance negative (BDT %).', (v_avail_bank - v_prev.amount) USING ERRCODE = '22023';
      END IF;
    END IF;
    DELETE FROM public.finance_bank_settlements WHERE id = v_delete_id;
    PERFORM public.fn_finance_write_audit('SETTLEMENT', v_delete_id::text, 'SETTLEMENT_DELETED', to_jsonb(v_prev), NULL, v_reason, v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'deletedId', v_delete_id);
  END IF;

  IF v_void_id IS NOT NULL THEN
    IF length(v_reason) < 5 THEN
      RAISE EXCEPTION 'Void reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_prev FROM public.finance_bank_settlements WHERE id = v_void_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_prev.status = 'VOIDED' THEN RAISE EXCEPTION 'Settlement is already voided.' USING ERRCODE = '22023'; END IF;
    v_m := public.fn_finance_compute_metrics();
    v_avail_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);
    IF (v_avail_bank - v_prev.amount) < 0 THEN
      RAISE EXCEPTION 'Void blocked: Voiding this settlement would make Available Bank Balance negative (BDT %).', (v_avail_bank - v_prev.amount) USING ERRCODE = '22023';
    END IF;
    UPDATE public.finance_bank_settlements SET status = 'VOIDED', updated_at = NOW() WHERE id = v_void_id RETURNING * INTO v_saved;
    PERFORM public.fn_finance_write_audit('SETTLEMENT', v_void_id::text, 'SETTLEMENT_VOIDED', to_jsonb(v_prev), to_jsonb(v_saved), v_reason, v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'settlement', to_jsonb(v_saved));
  END IF;

  v_amount := ROUND((p_payload->>'amount')::numeric, 2);
  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Settlement amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  v_gw_settled := COALESCE(ROUND(NULLIF(p_payload->>'gatewaySettledAmount', '')::numeric, 2), v_amount);
  v_bank_credit := COALESCE(ROUND(NULLIF(p_payload->>'bankStatementCredit', '')::numeric, 2), v_amount);
  v_gw_fee := COALESCE(ROUND(NULLIF(p_payload->>'gatewayFeeDeducted', '')::numeric, 2), 0);
  v_reconciled := COALESCE((p_payload->>'statementReconciled')::boolean, ABS(v_gw_settled - v_bank_credit) <= 0.01);

  IF v_id IS NOT NULL THEN
    IF length(v_reason) < 5 THEN
      RAISE EXCEPTION 'Correction reason (at least 5 characters) is mandatory when editing a bank settlement.' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_prev FROM public.finance_bank_settlements WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found.' USING ERRCODE = 'P0002'; END IF;
    IF v_prev.status = 'VOIDED' THEN RAISE EXCEPTION 'Voided settlements cannot be edited.' USING ERRCODE = '22023'; END IF;

    v_m := public.fn_finance_compute_metrics();
    v_avail_bank := COALESCE((v_m->>'availableBankBalance')::numeric, 0);
    IF (v_avail_bank - v_prev.amount + v_amount) < 0 THEN
      RAISE EXCEPTION 'Edit blocked: Reducing this settlement would make Available Bank Balance negative (BDT %).', (v_avail_bank - v_prev.amount + v_amount) USING ERRCODE = '22023';
    END IF;

    UPDATE public.finance_bank_settlements
    SET
      settlement_date = COALESCE(NULLIF(p_payload->>'settlementDate', '')::date, settlement_date),
      amount = v_amount,
      gateway_settled_amount = v_gw_settled,
      bank_statement_credit = v_bank_credit,
      gateway_fee_deducted = v_gw_fee,
      statement_reconciled = v_reconciled,
      bank_reference = COALESCE(NULLIF(trim(p_payload->>'bankReference'), ''), bank_reference),
      transaction_reference = CASE WHEN p_payload ? 'transactionReference' THEN NULLIF(trim(COALESCE(p_payload->>'transactionReference', '')), '') ELSE transaction_reference END,
      bank_account_label = COALESCE(NULLIF(trim(p_payload->>'bankAccountLabel'), ''), bank_account_label),
      description = COALESCE(NULLIF(trim(p_payload->>'description'), ''), description),
      updated_at = NOW()
    WHERE id = v_id
    RETURNING * INTO v_saved;

    PERFORM public.fn_finance_write_audit('SETTLEMENT', v_saved.id::text, 'SETTLEMENT_CORRECTED', to_jsonb(v_prev), to_jsonb(v_saved), v_reason, v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'settlement', to_jsonb(v_saved));
  END IF;

  INSERT INTO public.finance_bank_settlements (
    settlement_date, amount, gateway_settled_amount, bank_statement_credit,
    gateway_fee_deducted, statement_reconciled, bank_reference, transaction_reference,
    bank_account_label, statement_bucket, statement_storage_path, statement_filename,
    description, status, created_by, created_by_name
  ) VALUES (
    (p_payload->>'settlementDate')::date,
    v_amount,
    v_gw_settled,
    v_bank_credit,
    v_gw_fee,
    v_reconciled,
    trim(p_payload->>'bankReference'),
    NULLIF(trim(p_payload->>'transactionReference'), ''),
    COALESCE(NULLIF(trim(p_payload->>'bankAccountLabel'), ''), 'Reunion Treasury Account'),
    NULLIF(trim(p_payload->>'statementBucket'), ''),
    NULLIF(trim(p_payload->>'statementStoragePath'), ''),
    NULLIF(trim(p_payload->>'statementFilename'), ''),
    trim(p_payload->>'description'),
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit('SETTLEMENT', v_saved.id::text, 'SETTLEMENT_CREATED', NULL, to_jsonb(v_saved), v_saved.description, v_actor.admin_id, v_actor.admin_name);
  RETURN jsonb_build_object('success', true, 'settlement', to_jsonb(v_saved));
END;
$$;

-- 5. Reimbursement Dependency Guards & Safe Expense Delete RPC
CREATE OR REPLACE FUNCTION public.rpc_finance_transition_expense(
  p_expense_id UUID,
  p_new_status TEXT,
  p_reason TEXT,
  p_verification_notes TEXT DEFAULT NULL,
  p_public_visibility BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_exp RECORD;
  v_next TEXT := UPPER(trim(COALESCE(p_new_status, '')));
  v_doc_count INTEGER := 0;
  v_allowed BOOLEAN := false;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT * INTO v_exp FROM public.finance_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found.' USING ERRCODE = 'P0002';
  END IF;

  v_allowed := CASE v_exp.status
    WHEN 'DRAFT' THEN v_next IN ('SUBMITTED', 'VOIDED')
    WHEN 'SUBMITTED' THEN v_next IN ('PENDING_VERIFICATION', 'REJECTED', 'VOIDED')
    WHEN 'PENDING_VERIFICATION' THEN v_next IN ('VERIFIED', 'REJECTED', 'VOIDED')
    WHEN 'VERIFIED' THEN v_next IN ('APPROVED', 'REJECTED', 'VOIDED')
    WHEN 'APPROVED' THEN v_next IN ('VOIDED')
    WHEN 'REJECTED' THEN v_next IN ('DRAFT', 'VOIDED')
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Invalid status transition from % to %.', v_exp.status, v_next
      USING ERRCODE = '22023';
  END IF;

  IF v_next IN ('REJECTED', 'VOIDED') AND length(trim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'A verifiable reason (at least 5 characters) is mandatory when marking an expense %.', v_next
      USING ERRCODE = '22023';
  END IF;

  IF v_next = 'VOIDED' AND v_exp.payment_source = 'PERSONAL_ADVANCE' AND EXISTS (
    SELECT 1 FROM public.finance_reimbursements r WHERE r.expense_id = p_expense_id AND r.status = 'PAID'
  ) THEN
    RAISE EXCEPTION 'This Personal Advance has active PAID reimbursement(s). Void those reimbursements first.'
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*) INTO v_doc_count
  FROM public.finance_expense_documents
  WHERE expense_id = p_expense_id AND is_current = true;

  IF v_next IN ('VERIFIED', 'APPROVED') AND v_doc_count = 0 AND v_exp.receipt_missing = false THEN
    RAISE EXCEPTION 'Cannot mark expense % without at least one uploaded document or an explicit Missing Receipt declaration.', v_next
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.finance_expenses
  SET
    status = v_next,
    verification_notes = COALESCE(NULLIF(trim(p_verification_notes), ''), verification_notes),
    public_visibility = COALESCE(p_public_visibility, public_visibility),
    verified_by = CASE WHEN v_next = 'VERIFIED' THEN v_actor.admin_id ELSE verified_by END,
    verified_by_name = CASE WHEN v_next = 'VERIFIED' THEN v_actor.admin_name ELSE verified_by_name END,
    verified_at = CASE WHEN v_next = 'VERIFIED' THEN NOW() ELSE verified_at END,
    approved_by = CASE WHEN v_next = 'APPROVED' THEN v_actor.admin_id ELSE approved_by END,
    approved_by_name = CASE WHEN v_next = 'APPROVED' THEN v_actor.admin_name ELSE approved_by_name END,
    approved_at = CASE WHEN v_next = 'APPROVED' THEN NOW() ELSE approved_at END,
    updated_at = NOW()
  WHERE id = p_expense_id;

  IF v_exp.payment_source = 'CASH' AND v_next = 'APPROVED' THEN
    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, linked_expense_id, reference_no, description, created_by, created_by_name
    ) VALUES (
      'CASH_EXPENSE', v_exp.amount, v_exp.payment_date, v_exp.id, v_exp.expense_code,
      'Approved cash expense: ' || v_exp.title, v_actor.admin_id, v_actor.admin_name
    );
  ELSIF v_exp.payment_source = 'CASH' AND v_next = 'VOIDED' AND v_exp.status = 'APPROVED' THEN
    UPDATE public.finance_cash_transactions
    SET status = 'VOIDED',
        description = description || ' [VOIDED: ' || trim(p_reason) || ']',
        updated_at = NOW()
    WHERE linked_expense_id = v_exp.id AND transaction_type = 'CASH_EXPENSE' AND status = 'VERIFIED';
  END IF;

  INSERT INTO public.finance_approval_history (
    expense_id, previous_status, new_status, decision, reason, reviewer_id, reviewer_name
  ) VALUES (
    p_expense_id, v_exp.status, v_next, v_next, COALESCE(NULLIF(trim(p_reason), ''), v_next), v_actor.admin_id, v_actor.admin_name
  );

  PERFORM public.fn_finance_write_audit(
    'EXPENSE',
    p_expense_id::text,
    CASE v_next WHEN 'APPROVED' THEN 'EXPENSE_APPROVED' WHEN 'REJECTED' THEN 'EXPENSE_REJECTED' WHEN 'VOIDED' THEN 'EXPENSE_VOIDED' ELSE 'EXPENSE_STATUS_' || v_next END,
    to_jsonb(v_exp),
    jsonb_build_object('status', v_next, 'verificationNotes', p_verification_notes),
    COALESCE(NULLIF(trim(p_reason), ''), v_next),
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'previousStatus', v_exp.status, 'newStatus', v_next);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_finance_delete_expense(
  p_expense_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_saved RECORD;
  v_reason TEXT := trim(COALESCE(p_reason, ''));
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Delete reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_prev FROM public.finance_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expense record not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_prev.status = 'DELETED' THEN
    RAISE EXCEPTION 'Expense record is already deleted.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.finance_reimbursements r WHERE r.expense_id = p_expense_id AND r.status = 'PAID') THEN
    RAISE EXCEPTION 'Delete blocked: This expense has active PAID reimbursement(s). Void those reimbursements first.' USING ERRCODE = '22023';
  END IF;

  -- Logical deletion preserves immutable `finance_approval_history` & reverses linked cash ledger cleanly
  UPDATE public.finance_cash_transactions
  SET status = 'VOIDED',
      description = description || ' [DELETED: ' || v_reason || ']',
      updated_at = NOW()
  WHERE linked_expense_id = p_expense_id AND status = 'VERIFIED';

  UPDATE public.finance_expenses
  SET status = 'DELETED',
      public_visibility = false,
      receipt_missing = false,
      verification_notes = COALESCE(verification_notes || ' | ', '') || '[DELETED: ' || v_reason || ']',
      updated_at = NOW()
  WHERE id = p_expense_id
  RETURNING * INTO v_saved;

  INSERT INTO public.finance_approval_history (
    expense_id, previous_status, new_status, decision, reason, reviewer_id, reviewer_name
  ) VALUES (
    p_expense_id, v_prev.status, 'DELETED', 'DELETED', v_reason, v_actor.admin_id, v_actor.admin_name
  );

  PERFORM public.fn_finance_write_audit(
    'EXPENSE', p_expense_id::text, 'EXPENSE_DELETED',
    to_jsonb(v_prev), to_jsonb(v_saved), v_reason,
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'deletedId', p_expense_id, 'expenseCode', v_prev.expense_code);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_delete_expense(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_delete_expense(UUID, TEXT) TO authenticated, service_role;

-- 6. Reimbursement Balance Guard + Void & Delete RPCs
CREATE OR REPLACE FUNCTION public.rpc_finance_record_reimbursement(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_reimb RECORD;
  v_exp RECORD;
  v_amt NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'reimbursementAmount', '')::numeric, 0), 2);
  v_src TEXT := UPPER(trim(COALESCE(p_payload->>'paymentSource', 'BANK')));
  v_m JSONB;
  v_avail NUMERIC(14,2);
  v_already_paid NUMERIC(14,2) := 0;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF COALESCE(v_amt, 0) <= 0 THEN
    RAISE EXCEPTION 'Reimbursement amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;
  IF v_src NOT IN ('CASH', 'BANK') THEN
    RAISE EXCEPTION 'Reimbursement paymentSource must be CASH or BANK.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_exp FROM public.finance_expenses WHERE id = (p_payload->>'expenseId')::uuid FOR UPDATE;
  IF NOT FOUND OR v_exp.payment_source <> 'PERSONAL_ADVANCE' OR v_exp.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Eligible approved Personal Advance expense not found.' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(SUM(reimbursement_amount), 0) INTO v_already_paid
  FROM public.finance_reimbursements WHERE expense_id = v_exp.id AND status = 'PAID';
  IF (v_already_paid + v_amt) > v_exp.amount + 0.01 THEN
    RAISE EXCEPTION 'Reimbursement exceeds outstanding personal advance (Remaining: BDT %).', (v_exp.amount - v_already_paid) USING ERRCODE = '22023';
  END IF;

  v_m := public.fn_finance_compute_metrics();
  v_avail := COALESCE((v_m->>CASE WHEN v_src = 'CASH' THEN 'availableCashBalance' ELSE 'availableBankBalance' END)::numeric, 0);
  IF v_amt > v_avail THEN
    RAISE EXCEPTION 'Insufficient Available % Balance. Available: BDT %, Required: BDT %.', v_src, v_avail, v_amt USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.finance_reimbursements (
    expense_id, person_name, person_mobile, reimbursement_amount,
    payment_source, payment_method, transaction_reference, reimbursement_date,
    proof_bucket, proof_storage_path, notes, status, created_by, created_by_name
  ) VALUES (
    v_exp.id,
    trim(p_payload->>'personName'),
    NULLIF(trim(p_payload->>'personMobile'), ''),
    v_amt,
    v_src,
    UPPER(trim(COALESCE(p_payload->>'paymentMethod', v_src))),
    NULLIF(trim(p_payload->>'transactionReference'), ''),
    COALESCE(NULLIF(p_payload->>'reimbursementDate', '')::date, CURRENT_DATE),
    NULLIF(trim(p_payload->>'proofBucket'), ''),
    NULLIF(trim(p_payload->>'proofStoragePath'), ''),
    NULLIF(trim(p_payload->>'notes'), ''),
    'PAID',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_reimb;

  IF v_reimb.payment_source = 'CASH' THEN
    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, linked_expense_id, linked_reimbursement_id,
      reference_no, description, created_by, created_by_name
    ) VALUES (
      'CASH_REIMBURSEMENT', v_reimb.reimbursement_amount, v_reimb.reimbursement_date,
      v_reimb.expense_id, v_reimb.id, v_reimb.reimbursement_code,
      'Cash reimbursement to ' || v_reimb.person_name, v_actor.admin_id, v_actor.admin_name
    );
  END IF;

  PERFORM public.fn_finance_write_audit(
    'REIMBURSEMENT', v_reimb.id::text, 'REIMBURSEMENT_PAID', NULL, to_jsonb(v_reimb),
    COALESCE(NULLIF(trim(p_payload->>'notes'), ''), 'Personal advance reimbursed'),
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'reimbursement', to_jsonb(v_reimb));
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_finance_void_reimbursement(
  p_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_saved RECORD;
  v_reason TEXT := trim(COALESCE(p_reason, ''));
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF length(v_reason) < 5 THEN RAISE EXCEPTION 'Void reason (min 5 characters) is required.' USING ERRCODE = '22023'; END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_prev FROM public.finance_reimbursements WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reimbursement not found.' USING ERRCODE = 'P0002'; END IF;
  IF v_prev.status = 'VOIDED' THEN RAISE EXCEPTION 'Reimbursement is already voided.' USING ERRCODE = '22023'; END IF;

  UPDATE public.finance_reimbursements
  SET status = 'VOIDED',
      notes = COALESCE(notes || ' ', '') || '[VOIDED: ' || v_reason || ']',
      updated_at = NOW()
  WHERE id = p_id
  RETURNING * INTO v_saved;

  UPDATE public.finance_cash_transactions
  SET status = 'VOIDED',
      description = description || ' [VOIDED: ' || v_reason || ']',
      updated_at = NOW()
  WHERE linked_reimbursement_id = p_id AND status = 'VERIFIED';

  PERFORM public.fn_finance_write_audit(
    'REIMBURSEMENT', p_id::text, 'REIMBURSEMENT_VOIDED',
    to_jsonb(v_prev), to_jsonb(v_saved), v_reason,
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'reimbursement', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_void_reimbursement(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_void_reimbursement(UUID, TEXT) TO authenticated, service_role;

-- 7. Authorized Online Payment Action RPC (Authorized Refund or Manual Adjustment — NEVER deletes verified PayStation rows)
CREATE OR REPLACE FUNCTION public.rpc_finance_online_payment_action(
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_action TEXT,
  p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_etype TEXT := UPPER(trim(COALESCE(p_entity_type, '')));
  v_act TEXT := UPPER(trim(COALESCE(p_action, '')));
  v_reason TEXT := trim(COALESCE(p_payload->>'reason', ''));
  v_reg RECORD;
  v_don RECORD;
  v_saved_reg RECORD;
  v_saved_don RECORD;
  v_adj RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'A verifiable audit reason (at least 5 characters) is mandatory.' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  IF v_act = 'CREATE_ADJUSTMENT' THEN
    INSERT INTO public.finance_adjustments (
      target_metric, adjustment_type, amount, effective_date, reason,
      approval_status, approved_by, approved_by_name, approved_at,
      created_by, created_by_name
    ) VALUES (
      CASE WHEN v_etype = 'ONLINE_REGISTRATION' THEN 'REGISTRATION_COLLECTION' ELSE 'DONATION_COLLECTION' END,
      UPPER(COALESCE(NULLIF(p_payload->>'adjustmentType', ''), 'DEDUCTION')),
      ROUND((p_payload->>'amount')::numeric, 2),
      COALESCE(NULLIF(p_payload->>'effectiveDate', '')::date, CURRENT_DATE),
      format('[%s %s] %s', v_etype, p_entity_id, v_reason),
      'APPROVED',
      v_actor.admin_id, v_actor.admin_name, NOW(),
      v_actor.admin_id, v_actor.admin_name
    ) RETURNING * INTO v_adj;

    PERFORM public.fn_finance_write_audit(
      v_etype, p_entity_id, 'ONLINE_ADJUSTMENT_CREATED',
      NULL, to_jsonb(v_adj), v_reason, v_actor.admin_id, v_actor.admin_name
    );
    RETURN jsonb_build_object('success', true, 'adjustment', to_jsonb(v_adj));
  END IF;

  IF v_act <> 'AUTHORIZED_REFUND' THEN
    RAISE EXCEPTION 'Verified online PayStation records cannot be arbitrarily deleted or marked unpaid. Use AUTHORIZED_REFUND or CREATE_ADJUSTMENT.'
      USING ERRCODE = '22023';
  END IF;

  IF v_etype = 'ONLINE_REGISTRATION' THEN
    SELECT * INTO v_reg FROM public.registrations_2027 WHERE id = p_entity_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Registration not found.' USING ERRCODE = 'P0002'; END IF;
    IF lower(trim(v_reg.payment_status)) = 'refunded' THEN
      RAISE EXCEPTION 'This registration is already marked refunded.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.finance_bank_settlements s
      WHERE s.status = 'VERIFIED'
        AND NULLIF(trim(COALESCE(s.transaction_reference, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(v_reg.transaction_id, '')), '') IS NOT NULL
        AND upper(trim(s.transaction_reference)) = upper(trim(v_reg.transaction_id))
    ) THEN
      RAISE EXCEPTION 'Refund blocked: A verified bank settlement explicitly links this transaction ID. Void that settlement first.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.registrations_2027
    SET payment_status = 'refunded',
        notes = COALESCE(notes || E'\n', '') || format('[REFUNDED by %s on %s: %s]', v_actor.admin_name, to_char(NOW() AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'), v_reason)
    WHERE id = p_entity_id
    RETURNING * INTO v_saved_reg;

    UPDATE public.donations SET payment_status = 'refunded' WHERE id = 'DON-' || p_entity_id;
    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      UPDATE public.donations_2027 SET payment_status = 'refunded' WHERE id = 'DON-' || p_entity_id;
    END IF;

    PERFORM public.fn_finance_write_audit(
      'ONLINE_REGISTRATION', p_entity_id, 'ONLINE_PAYMENT_REFUNDED',
      to_jsonb(v_reg), to_jsonb(v_saved_reg), v_reason,
      v_actor.admin_id, v_actor.admin_name
    );
    RETURN jsonb_build_object('success', true, 'registration', to_jsonb(v_saved_reg));

  ELSIF v_etype = 'ONLINE_DONATION' THEN
    SELECT * INTO v_don FROM public.donations WHERE id = p_entity_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Donation not found.' USING ERRCODE = 'P0002'; END IF;
    IF lower(trim(v_don.payment_status)) = 'refunded' THEN
      RAISE EXCEPTION 'This donation is already marked refunded.' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.finance_bank_settlements s
      WHERE s.status = 'VERIFIED'
        AND NULLIF(trim(COALESCE(s.transaction_reference, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(v_don.transaction_id, '')), '') IS NOT NULL
        AND upper(trim(s.transaction_reference)) = upper(trim(v_don.transaction_id))
    ) THEN
      RAISE EXCEPTION 'Refund blocked: A verified bank settlement explicitly links this transaction ID. Void that settlement first.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.donations SET payment_status = 'refunded' WHERE id = p_entity_id RETURNING * INTO v_saved_don;
    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      UPDATE public.donations_2027 SET payment_status = 'refunded' WHERE id = p_entity_id;
    END IF;

    PERFORM public.fn_finance_write_audit(
      'ONLINE_DONATION', p_entity_id, 'ONLINE_PAYMENT_REFUNDED',
      to_jsonb(v_don), to_jsonb(v_saved_don), v_reason,
      v_actor.admin_id, v_actor.admin_name
    );
    RETURN jsonb_build_object('success', true, 'donation', to_jsonb(v_saved_don));
  END IF;

  RAISE EXCEPTION 'Unsupported online entity type: %', v_etype USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_online_payment_action(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_online_payment_action(TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;

-- 8. Entity-Specific Audit History Lookup RPC (Super Admin Only)
CREATE OR REPLACE FUNCTION public.rpc_finance_get_entity_audit_history(
  p_entity_id TEXT,
  p_secondary_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_logs JSONB := '[]'::jsonb;
  v_approvals JSONB := '[]'::jsonb;
BEGIN
  PERFORM public.finance_require_super_admin();

  SELECT COALESCE(jsonb_agg(row_to_json(l)), '[]'::jsonb)
  INTO v_logs
  FROM (
    SELECT *
    FROM public.finance_audit_logs
    WHERE entity_id = p_entity_id
       OR (p_secondary_id IS NOT NULL AND entity_id = p_secondary_id)
    ORDER BY created_at DESC
    LIMIT 100
  ) l;

  BEGIN
    SELECT COALESCE(jsonb_agg(row_to_json(a)), '[]'::jsonb)
    INTO v_approvals
    FROM (
      SELECT *
      FROM public.finance_approval_history
      WHERE expense_id = p_entity_id::uuid
      ORDER BY reviewed_at DESC
      LIMIT 50
    ) a;
  EXCEPTION WHEN OTHERS THEN
    v_approvals := '[]'::jsonb;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'auditLogs', v_logs,
    'approvalHistory', v_approvals
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_entity_audit_history(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_entity_audit_history(TEXT, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
