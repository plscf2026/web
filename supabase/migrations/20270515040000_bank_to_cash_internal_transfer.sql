-- ============================================================================
-- Migration: 20270515040000_bank_to_cash_internal_transfer.sql
-- Purpose:
--   1. Allow 'BANK_TO_CASH' in `finance_cash_transactions_transaction_type_check`
--      while preserving all existing Cash-to-Bank & Cash Ledger records.
--   2. Update `rpc_finance_save_cash_transaction(p_payload)` to validate & record
--      `BANK_TO_CASH` (Source: Bank -> Destination: Cash in Hand) with:
--      - Row-level lock on `finance_sync_settings` to prevent race conditions
--      - Balance sufficiency check (cannot exceed Available Bank Balance)
--      - Duplicate-click submission guard (10s window)
--      - Immutable `BANK_TO_CASH_TRANSFER` audit log entry
--   3. Update `fn_finance_compute_metrics()` so:
--      - `BANK_TO_CASH` decreases `availableBankBalance` and increases `availableCashBalance`
--      - `CASH_TO_BANK` decreases `availableCashBalance` and increases `availableBankBalance`
--      - `totalAvailableBalance` remains strictly invariant for both transfers
--      - Collections, Gateway Settlement, Pending Settlement, and Expenses remain unaffected
--   4. Update `rpc_finance_get_overview_transactions(p_filters)` so `BANK_TO_CASH`
--      renders clearly as a `TRANSFER` (`BANK -> CASH`) visible when filtering
--      either `CASH` or `BANK`, without counting as inflow collection or outflow expense.
-- ============================================================================

-- 1. Extend CHECK constraint safely to include 'BANK_TO_CASH'
ALTER TABLE public.finance_cash_transactions
  DROP CONSTRAINT IF EXISTS finance_cash_transactions_transaction_type_check;

ALTER TABLE public.finance_cash_transactions
  ADD CONSTRAINT finance_cash_transactions_transaction_type_check
  CHECK (
    transaction_type = ANY (
      ARRAY[
        'OPENING_BALANCE'::text,
        'CASH_RECEIVED'::text,
        'CASH_EXPENSE'::text,
        'CASH_ADJUSTMENT_ADD'::text,
        'CASH_ADJUSTMENT_DEDUCT'::text,
        'CASH_REIMBURSEMENT'::text,
        'CASH_TO_BANK'::text,
        'BANK_TO_CASH'::text
      ]
    )
  );

-- 2. Extend `fn_finance_compute_metrics()` to account for both CASH_TO_BANK and BANK_TO_CASH
CREATE OR REPLACE FUNCTION public.fn_finance_compute_metrics()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_sync RECORD;
  v_mode TEXT;
  v_per_metric JSONB;

  -- DB raw collection breakdown
  v_db_gateway_reg_collection NUMERIC(14,2) := 0;
  v_db_cash_reg_collection NUMERIC(14,2) := 0;
  v_db_reg_collection NUMERIC(14,2) := 0;

  v_db_reg_donations NUMERIC(14,2) := 0;
  v_db_gateway_standalone_donations NUMERIC(14,2) := 0;
  v_db_cash_donations NUMERIC(14,2) := 0;
  v_db_gateway_don_collection NUMERIC(14,2) := 0;
  v_db_donation_collection NUMERIC(14,2) := 0;

  -- Gateway charges & bank settlement reconciliation
  v_db_reg_gateway_charges NUMERIC(14,2) := 0;
  v_db_settlement_gw_fees NUMERIC(14,2) := 0;
  v_db_gateway_charges NUMERIC(14,2) := 0;
  v_db_bank_settlement NUMERIC(14,2) := 0;
  v_db_gateway_settled_gross NUMERIC(14,2) := 0;
  v_db_statement_credits NUMERIC(14,2) := 0;
  v_discrepancy_count INTEGER := 0;
  v_discrepancy_amount NUMERIC(14,2) := 0;

  v_db_cash_to_bank NUMERIC(14,2) := 0;
  v_db_bank_to_cash NUMERIC(14,2) := 0;

  v_db_approved_expenses NUMERIC(14,2) := 0;
  v_db_pending_verification NUMERIC(14,2) := 0;
  v_db_bank_expenses NUMERIC(14,2) := 0;
  v_db_cash_expenses NUMERIC(14,2) := 0;
  v_db_personal_advance_expenses NUMERIC(14,2) := 0;
  v_db_reimbursements_paid NUMERIC(14,2) := 0;
  v_db_reimbursements_bank NUMERIC(14,2) := 0;
  v_db_reimbursements_cash NUMERIC(14,2) := 0;
  v_db_cash_received NUMERIC(14,2) := 0;
  v_db_other_cash_receipts NUMERIC(14,2) := 0;
  v_db_cash_adj_net NUMERIC(14,2) := 0;
  v_db_cash_ledger_expenses NUMERIC(14,2) := 0;

  -- Approved manual adjustments per metric
  v_adj_reg_add NUMERIC(14,2) := 0;
  v_adj_reg_ded NUMERIC(14,2) := 0;
  v_adj_don_add NUMERIC(14,2) := 0;
  v_adj_don_ded NUMERIC(14,2) := 0;
  v_adj_stl_add NUMERIC(14,2) := 0;
  v_adj_stl_ded NUMERIC(14,2) := 0;
  v_adj_exp_add NUMERIC(14,2) := 0;
  v_adj_exp_ded NUMERIC(14,2) := 0;
  v_adj_bnk_add NUMERIC(14,2) := 0;
  v_adj_bnk_ded NUMERIC(14,2) := 0;
  v_adj_csh_add NUMERIC(14,2) := 0;
  v_adj_csh_ded NUMERIC(14,2) := 0;

  -- Effective resolved metrics
  v_eff_reg NUMERIC(14,2) := 0;
  v_eff_don NUMERIC(14,2) := 0;
  v_eff_stl NUMERIC(14,2) := 0;
  v_eff_exp NUMERIC(14,2) := 0;
  v_eff_gateway_collect NUMERIC(14,2) := 0;
  v_pending_settlement NUMERIC(14,2) := 0;
  v_outstanding_reimbursements NUMERIC(14,2) := 0;
  v_available_bank_balance NUMERIC(14,2) := 0;
  v_available_cash_balance NUMERIC(14,2) := 0;
  v_actual_bank_credits NUMERIC(14,2) := 0;
  v_missing_receipt_count INTEGER := 0;
  v_missing_receipt_amount NUMERIC(14,2) := 0;
  v_pending_approval_count INTEGER := 0;

  v_m_reg TEXT;
  v_m_don TEXT;
  v_m_stl TEXT;
  v_m_exp TEXT;
BEGIN
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';
  v_mode := COALESCE(v_sync.operating_mode, 'HYBRID');
  v_per_metric := COALESCE(v_sync.per_metric_modes, '{}'::jsonb);

  v_m_reg := COALESCE(v_per_metric->>'REGISTRATION_COLLECTION', v_mode);
  v_m_don := COALESCE(v_per_metric->>'DONATION_COLLECTION', v_mode);
  v_m_stl := COALESCE(v_per_metric->>'BANK_SETTLEMENT', v_mode);
  v_m_exp := COALESCE(v_per_metric->>'CATEGORY_EXPENSE', v_mode);

  -- 1. Gateway/Online Registration Collection + Gateway Charges (exclude Hand Cash rows)
  SELECT
    COALESCE(SUM(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id
            AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0
            AND hc.marked_registration_paid = true
        )
    ), 0),
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id
            AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
    ), 0),
    COALESCE(SUM(COALESCE(r.gateway_charge, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
    ), 0)
  INTO v_db_gateway_reg_collection, v_db_reg_donations, v_db_reg_gateway_charges
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (
      COALESCE(r.is_manual_registration, false) = false
      OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved'
    );

  -- 2. Verified Hand Cash Registration Collection
  SELECT COALESCE(SUM(registration_amount), 0)
  INTO v_db_cash_reg_collection
  FROM public.finance_hand_cash_collections
  WHERE status = 'VERIFIED'
    AND registration_amount > 0;

  v_db_reg_collection := v_db_gateway_reg_collection + v_db_cash_reg_collection;

  -- 3. Paid Production Donations split cleanly between Gateway vs Hand Cash
  SELECT
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_method, ''))) <> 'cash'
        AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
    ), 0),
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_method, ''))) = 'cash'
         OR COALESCE(gateway_provider, '') = 'HAND_CASH'
    ), 0)
  INTO v_db_gateway_standalone_donations, v_db_cash_donations
  FROM public.donations
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
    AND COALESCE(gateway_environment, 'production') = 'production';

  v_db_gateway_don_collection := v_db_reg_donations + v_db_gateway_standalone_donations;
  v_db_donation_collection := v_db_gateway_don_collection + v_db_cash_donations;

  -- 4. Verified Bank Settlements & Statement Reconciliation
  SELECT
    COALESCE(SUM(amount), 0),
    COALESCE(SUM(COALESCE(gateway_settled_amount, amount)), 0),
    COALESCE(SUM(COALESCE(bank_statement_credit, amount)), 0),
    COALESCE(SUM(COALESCE(gateway_fee_deducted, 0)), 0),
    COUNT(*) FILTER (
      WHERE ABS(COALESCE(bank_statement_credit, amount) - COALESCE(gateway_settled_amount, amount)) > 0.01
         OR statement_reconciled = false
    )::int,
    COALESCE(SUM(COALESCE(bank_statement_credit, amount) - COALESCE(gateway_settled_amount, amount)), 0)
  INTO
    v_db_bank_settlement,
    v_db_gateway_settled_gross,
    v_db_statement_credits,
    v_db_settlement_gw_fees,
    v_discrepancy_count,
    v_discrepancy_amount
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED';

  v_db_gateway_charges := v_db_reg_gateway_charges + v_db_settlement_gw_fees;

  -- 5. Individual expense totals
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status IN ('SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'CASH'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'PERSONAL_ADVANCE'), 0),
    COUNT(*) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED')),
    COALESCE(SUM(amount) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED')), 0),
    COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED'))
  INTO
    v_db_approved_expenses,
    v_db_pending_verification,
    v_db_bank_expenses,
    v_db_cash_expenses,
    v_db_personal_advance_expenses,
    v_missing_receipt_count,
    v_missing_receipt_amount,
    v_pending_approval_count
  FROM public.finance_expenses;

  -- 6. Linked reimbursements
  SELECT
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'CASH'), 0)
  INTO v_db_reimbursements_paid, v_db_reimbursements_bank, v_db_reimbursements_cash
  FROM public.finance_reimbursements;

  -- 7. Cash ledger entries & Internal Transfers (CASH_TO_BANK & BANK_TO_CASH)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'CASH_ADJUSTMENT_ADD' THEN amount WHEN transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN -amount ELSE 0 END) FILTER (WHERE status = 'VERIFIED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_EXPENSE'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_TO_BANK'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'BANK_TO_CASH'), 0)
  INTO v_db_cash_received, v_db_other_cash_receipts, v_db_cash_adj_net, v_db_cash_ledger_expenses, v_db_cash_to_bank, v_db_bank_to_cash
  FROM public.finance_cash_transactions;

  -- 8. Approved manual adjustments
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_SETTLEMENT' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_SETTLEMENT' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CATEGORY_EXPENSE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CATEGORY_EXPENSE' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_BALANCE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_BALANCE' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CASH_BALANCE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CASH_BALANCE' AND adjustment_type = 'DEDUCTION'), 0)
  INTO
    v_adj_reg_add, v_adj_reg_ded,
    v_adj_don_add, v_adj_don_ded,
    v_adj_stl_add, v_adj_stl_ded,
    v_adj_exp_add, v_adj_exp_ded,
    v_adj_bnk_add, v_adj_bnk_ded,
    v_adj_csh_add, v_adj_csh_ded
  FROM public.finance_adjustments
  WHERE approval_status = 'APPROVED';

  -- 9. Resolve operating mode formula per metric
  v_eff_reg := CASE v_m_reg
    WHEN 'AUTO_SYNC' THEN v_db_reg_collection
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
    ELSE (v_db_reg_collection + v_adj_reg_add - v_adj_reg_ded)
  END;

  v_eff_don := CASE v_m_don
    WHEN 'AUTO_SYNC' THEN v_db_donation_collection
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
    ELSE (v_db_donation_collection + v_adj_don_add - v_adj_don_ded)
  END;

  v_eff_stl := CASE v_m_stl
    WHEN 'AUTO_SYNC' THEN v_db_bank_settlement
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_stl_add - v_adj_stl_ded)
    ELSE (v_db_bank_settlement + v_adj_stl_add - v_adj_stl_ded)
  END;

  v_eff_exp := CASE v_m_exp
    WHEN 'AUTO_SYNC' THEN v_db_approved_expenses
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_exp_add - v_adj_exp_ded)
    ELSE (v_db_approved_expenses + v_adj_exp_add - v_adj_exp_ded)
  END;

  v_eff_gateway_collect :=
    (CASE v_m_reg
      WHEN 'AUTO_SYNC' THEN v_db_gateway_reg_collection
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
      ELSE (v_db_gateway_reg_collection + v_adj_reg_add - v_adj_reg_ded)
    END)
    +
    (CASE v_m_don
      WHEN 'AUTO_SYNC' THEN v_db_gateway_don_collection
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
      ELSE (v_db_gateway_don_collection + v_adj_don_add - v_adj_don_ded)
    END);

  v_pending_settlement := v_eff_gateway_collect - v_eff_stl;
  v_outstanding_reimbursements := GREATEST(0, v_db_personal_advance_expenses - v_db_reimbursements_paid);

  v_actual_bank_credits :=
    v_db_statement_credits
    + v_db_cash_to_bank
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE GREATEST(0, v_adj_bnk_add - v_adj_bnk_ded) END);

  -- Bank balance: Opening + Verified Settlements + Cash-to-Bank Transfers - Bank-to-Cash Transfers + Bank Adj - Bank Expenses - Bank Reimb
  v_available_bank_balance :=
    COALESCE(v_sync.opening_bank_balance, 0)
    + v_eff_stl
    + v_db_cash_to_bank
    - v_db_bank_to_cash
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_db_bank_expenses
    - v_db_reimbursements_bank;

  -- Cash balance: Opening + Cash Received (incl. Hand Cash) + Bank-to-Cash Transfers + Cash Adj - Cash-to-Bank Transfers - Cash Expenses - Cash Reimb
  v_available_cash_balance :=
    COALESCE(v_sync.opening_cash_balance, 0)
    + v_db_cash_received
    + v_db_bank_to_cash
    + v_db_cash_adj_net
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_csh_add - v_adj_csh_ded) END)
    - v_db_cash_to_bank
    - GREATEST(v_db_cash_expenses, v_db_cash_ledger_expenses)
    - v_db_reimbursements_cash;

  RETURN jsonb_build_object(
    'operatingMode', v_mode,
    'perMetricModes', v_per_metric,
    'totalRegistrationCollection', v_eff_reg,
    'totalDonationCollection', v_eff_don,
    'gatewayRegistrationCollection', v_db_gateway_reg_collection,
    'cashRegistrationCollection', v_db_cash_reg_collection,
    'gatewayDonationCollection', v_db_gateway_don_collection,
    'cashDonationCollection', v_db_cash_donations,
    'totalOnlineCollection', v_eff_gateway_collect,
    'gatewayCharges', v_db_gateway_charges,
    'gatewaySettledGross', v_db_gateway_settled_gross,
    'gatewayStatementCredits', v_db_statement_credits,
    'actualBankCredits', v_actual_bank_credits,
    'settlementDiscrepancyCount', v_discrepancy_count,
    'settlementDiscrepancyAmount', v_discrepancy_amount,
    'cashToBankTransfers', v_db_cash_to_bank,
    'bankToCashTransfers', v_db_bank_to_cash,
    'otherCashReceipts', v_db_other_cash_receipts + v_db_cash_adj_net,
    'openingBankBalance', COALESCE(v_sync.opening_bank_balance, 0),
    'openingCashBalance', COALESCE(v_sync.opening_cash_balance, 0),
    'totalBankSettlement', v_eff_stl,
    'pendingSettlement', v_pending_settlement,
    'totalApprovedExpenses', v_eff_exp,
    'pendingVerification', v_db_pending_verification,
    'pendingApprovalCount', v_pending_approval_count,
    'bankExpenses', v_db_bank_expenses,
    'cashExpenses', v_db_cash_expenses,
    'personalAdvanceExpenses', v_db_personal_advance_expenses,
    'reimbursementsPaid', v_db_reimbursements_paid,
    'reimbursementsBank', v_db_reimbursements_bank,
    'reimbursementsCash', v_db_reimbursements_cash,
    'outstandingReimbursements', v_outstanding_reimbursements,
    'availableBankBalance', v_available_bank_balance,
    'availableCashBalance', v_available_cash_balance,
    'totalAvailableBalance', v_available_bank_balance + v_available_cash_balance,
    'missingReceiptCount', v_missing_receipt_count,
    'missingReceiptAmount', v_missing_receipt_amount,
    'breakdown', jsonb_build_object(
      'registrationCollection', jsonb_build_object('mode', v_m_reg, 'db', v_db_reg_collection, 'additions', v_adj_reg_add, 'deductions', v_adj_reg_ded, 'final', v_eff_reg),
      'donationCollection', jsonb_build_object('mode', v_m_don, 'db', v_db_donation_collection, 'additions', v_adj_don_add, 'deductions', v_adj_don_ded, 'final', v_eff_don),
      'bankSettlement', jsonb_build_object('mode', v_m_stl, 'db', v_db_bank_settlement, 'additions', v_adj_stl_add, 'deductions', v_adj_stl_ded, 'final', v_eff_stl),
      'totalExpenses', jsonb_build_object('mode', v_m_exp, 'db', v_db_approved_expenses, 'additions', v_adj_exp_add, 'deductions', v_adj_exp_ded, 'final', v_eff_exp)
    ),
    'computedAt', NOW()
  );
END;
$$;

-- 3. Update `rpc_finance_save_cash_transaction` to support BANK_TO_CASH with lock, validation & duplicate prevention
CREATE OR REPLACE FUNCTION public.rpc_finance_save_cash_transaction(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_saved RECORD;
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'transactionType', '')));
  v_amount NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, 0), 2);
  v_tx_date DATE := COALESCE(NULLIF(p_payload->>'transactionDate', '')::date, CURRENT_DATE);
  v_ref_no TEXT := NULLIF(trim(COALESCE(p_payload->>'referenceNo', '')), '');
  v_desc TEXT := trim(COALESCE(p_payload->>'description', ''));
  v_metrics JSONB;
  v_avail_cash NUMERIC(14,2);
  v_avail_bank NUMERIC(14,2);
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_type NOT IN (
    'OPENING_BALANCE',
    'CASH_RECEIVED',
    'CASH_ADJUSTMENT_ADD',
    'CASH_ADJUSTMENT_DEDUCT',
    'CASH_TO_BANK',
    'BANK_TO_CASH'
  ) THEN
    RAISE EXCEPTION 'Unsupported cash transaction type: %', v_type USING ERRCODE = '22023';
  END IF;

  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  IF v_desc = '' THEN
    v_desc := CASE
      WHEN v_type = 'CASH_TO_BANK' THEN 'Internal Cash-to-Bank deposit'
      WHEN v_type = 'BANK_TO_CASH' THEN 'Internal Bank-to-Cash withdrawal'
      ELSE ''
    END;
  END IF;

  IF length(v_desc) < 2 THEN
    RAISE EXCEPTION 'Description is required.' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent transfer writes on sync settings lock
  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  -- Duplicate-submission guard (prevents accidental double-click duplicate transfers within 10s)
  IF EXISTS (
    SELECT 1
    FROM public.finance_cash_transactions t
    WHERE t.status = 'VERIFIED'
      AND t.transaction_type = v_type
      AND t.amount = v_amount
      AND t.transaction_date = v_tx_date
      AND COALESCE(t.reference_no, '') = COALESCE(v_ref_no, '')
      AND trim(t.description) = v_desc
      AND t.created_at >= (NOW() - INTERVAL '10 seconds')
  ) THEN
    RAISE EXCEPTION 'Duplicate transfer detected. This identical entry was already recorded seconds ago.'
      USING ERRCODE = '22023';
  END IF;

  IF v_type IN ('CASH_TO_BANK', 'BANK_TO_CASH') THEN
    v_metrics := public.fn_finance_compute_metrics();
    IF v_type = 'CASH_TO_BANK' THEN
      v_avail_cash := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);
      IF v_amount > v_avail_cash THEN
        RAISE EXCEPTION 'Transfer amount (BDT %) exceeds Available Cash Balance (BDT %).', v_amount, v_avail_cash
          USING ERRCODE = '22023';
      END IF;
    ELSE
      v_avail_bank := COALESCE((v_metrics->>'availableBankBalance')::numeric, 0);
      IF v_amount > v_avail_bank THEN
        RAISE EXCEPTION 'Transfer amount (BDT %) exceeds Available Bank Balance (BDT %).', v_amount, v_avail_bank
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.finance_cash_transactions (
    transaction_type, amount, transaction_date, reference_no, description, status, created_by, created_by_name
  ) VALUES (
    v_type,
    v_amount,
    v_tx_date,
    v_ref_no,
    v_desc,
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit(
    'CASH',
    v_saved.id::text,
    CASE
      WHEN v_type = 'CASH_TO_BANK' THEN 'CASH_TO_BANK_TRANSFER'
      WHEN v_type = 'BANK_TO_CASH' THEN 'BANK_TO_CASH_TRANSFER'
      ELSE 'CASH_TRANSACTION_CREATED'
    END,
    NULL,
    to_jsonb(v_saved),
    v_saved.description,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'cashTransaction', to_jsonb(v_saved));
END;
$$;

-- 4. Update `rpc_finance_get_overview_transactions` so BANK_TO_CASH & CASH_TO_BANK show cleanly
--    as internal TRANSFER entries across both CASH and BANK filters without distorting Inflow/Outflow
CREATE OR REPLACE FUNCTION public.rpc_finance_get_overview_transactions(
  p_filters JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_date_from DATE := NULLIF(p_filters->>'dateFrom', '')::date;
  v_date_to DATE := NULLIF(p_filters->>'dateTo', '')::date;
  v_channel TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'channel'), ''), 'ALL'));
  v_source TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'source'), ''), 'ALL'));
  v_account TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'account'), ''), 'ALL'));
  v_stl_status TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'settlementStatus'), ''), 'ALL'));
  v_app_status TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'approvalStatus'), ''), 'ALL'));
  v_search TEXT := trim(COALESCE(p_filters->>'search', ''));
  v_limit INTEGER := GREATEST(1, LEAST(COALESCE((p_filters->>'limit')::integer, 20), 100));
  v_offset INTEGER := GREATEST(0, COALESCE((p_filters->>'offset')::integer, 0));

  v_items JSONB;
  v_total_count INTEGER := 0;
  v_filtered_inflow NUMERIC(14,2) := 0;
  v_filtered_outflow NUMERIC(14,2) := 0;
BEGIN
  PERFORM public.finance_require_super_admin();

  WITH unified_tx AS (
    -- A) Online Registration Fee collections
    SELECT
      r.id AS tx_id,
      COALESCE(r.verification_timestamp, r.registered_at)::date AS tx_date,
      COALESCE(r.verification_timestamp, r.registered_at) AS tx_at,
      format('Registration: %s%s', r.full_name, COALESCE(' (' || NULLIF(r.batch_name, '') || ')', '')) AS description,
      'REGISTRATION_FEE'::text AS transaction_type,
      'REGISTRATION'::text AS source,
      'ONLINE'::text AS channel,
      'BANK'::text AS account_bucket,
      NULL::text AS secondary_account_bucket,
      upper(COALESCE(r.payment_method, 'PAYSTATION')) AS payment_method,
      (COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0))::numeric(14,2) AS amount,
      'INFLOW'::text AS direction,
      'GATEWAY_COLLECTED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      COALESCE(NULLIF(r.transaction_id, ''), r.id) AS reference_no
    FROM public.registrations_2027 r
    WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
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
      )

    UNION ALL

    -- B) Online Registration-Embedded Donations not duplicated in `donations`
    SELECT
      'DON-REG-' || r.id AS tx_id,
      COALESCE(r.verification_timestamp, r.registered_at)::date AS tx_date,
      COALESCE(r.verification_timestamp, r.registered_at) AS tx_at,
      format('Registration Donation: %s', r.full_name) AS description,
      'DONATION'::text AS transaction_type,
      'DONATION'::text AS source,
      'ONLINE'::text AS channel,
      'BANK'::text AS account_bucket,
      NULL::text AS secondary_account_bucket,
      upper(COALESCE(r.payment_method, 'PAYSTATION')) AS payment_method,
      r.donation_amount::numeric(14,2) AS amount,
      'INFLOW'::text AS direction,
      'GATEWAY_COLLECTED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      COALESCE(NULLIF(r.transaction_id, ''), r.id) AS reference_no
    FROM public.registrations_2027 r
    WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id
          AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      )

    UNION ALL

    -- C) Online Standalone / Separate Donations
    SELECT
      d.id AS tx_id,
      COALESCE(d.donation_date, d.date, d.created_at::date) AS tx_date,
      d.created_at AS tx_at,
      format('Donation: %s — %s', d.donor_name, COALESCE(d.purpose, 'Patron Fund')) AS description,
      'DONATION'::text AS transaction_type,
      'DONATION'::text AS source,
      'ONLINE'::text AS channel,
      'BANK'::text AS account_bucket,
      NULL::text AS secondary_account_bucket,
      upper(COALESCE(d.payment_method, 'BKASH')) AS payment_method,
      d.amount::numeric(14,2) AS amount,
      'INFLOW'::text AS direction,
      'GATEWAY_COLLECTED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      COALESCE(NULLIF(d.transaction_id, ''), d.id) AS reference_no
    FROM public.donations d
    WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND lower(trim(COALESCE(d.payment_method, ''))) <> 'cash'
      AND COALESCE(d.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'

    UNION ALL

    -- D1) Offline Hand Cash — Registration component
    SELECT
      hc.receipt_code || '-REG' AS tx_id,
      hc.collection_date AS tx_date,
      hc.created_at AS tx_at,
      format('Hand Cash Registration: %s%s', hc.payer_name, COALESCE(' [' || NULLIF(hc.registration_id, '') || ']', '')) AS description,
      'HAND_CASH_REG'::text AS transaction_type,
      'REGISTRATION'::text AS source,
      'OFFLINE'::text AS channel,
      'CASH'::text AS account_bucket,
      NULL::text AS secondary_account_bucket,
      'HAND CASH'::text AS payment_method,
      hc.registration_amount::numeric(14,2) AS amount,
      'INFLOW'::text AS direction,
      'SETTLED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      hc.receipt_code AS reference_no
    FROM public.finance_hand_cash_collections hc
    WHERE hc.status = 'VERIFIED'
      AND hc.registration_amount > 0

    UNION ALL

    -- D2) Offline Hand Cash — Donation component
    SELECT
      COALESCE(NULLIF(hc.donation_id, ''), hc.receipt_code) AS tx_id,
      hc.collection_date AS tx_date,
      hc.created_at AS tx_at,
      format('Hand Cash Donation: %s — %s', hc.payer_name, COALESCE(hc.purpose, 'Patron Fund')) AS description,
      'HAND_CASH_DONATION'::text AS transaction_type,
      'DONATION'::text AS source,
      'OFFLINE'::text AS channel,
      'CASH'::text AS account_bucket,
      NULL::text AS secondary_account_bucket,
      'HAND CASH'::text AS payment_method,
      hc.donation_amount::numeric(14,2) AS amount,
      'INFLOW'::text AS direction,
      'SETTLED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      hc.receipt_code AS reference_no
    FROM public.finance_hand_cash_collections hc
    WHERE hc.status = 'VERIFIED'
      AND hc.donation_amount > 0

    UNION ALL

    -- E) Bank Settlements
    SELECT
      s.settlement_code AS tx_id,
      s.settlement_date AS tx_date,
      s.created_at AS tx_at,
      format('Gateway Settlement: %s (%s)', s.description, s.bank_reference) AS description,
      'BANK_SETTLEMENT'::text AS transaction_type,
      'SETTLEMENT'::text AS source,
      'ONLINE'::text AS channel,
      'BANK'::text AS account_bucket,
      NULL::text AS secondary_account_bucket,
      'BANK SETTLEMENT'::text AS payment_method,
      s.amount::numeric(14,2) AS amount,
      'INFLOW'::text AS direction,
      CASE
        WHEN ABS(COALESCE(s.bank_statement_credit, s.amount) - COALESCE(s.gateway_settled_amount, s.amount)) > 0.01
          OR COALESCE(s.statement_reconciled, true) = false
          THEN 'DISCREPANCY'
        ELSE 'SETTLED'
      END AS settlement_status,
      'APPROVED'::text AS approval_status,
      COALESCE(s.transaction_reference, s.settlement_code) AS reference_no
    FROM public.finance_bank_settlements s
    WHERE s.status = 'VERIFIED'

    UNION ALL

    -- F) Standalone Cash Ledger & Internal Transfers (CASH_TO_BANK & BANK_TO_CASH)
    SELECT
      ct.cash_code AS tx_id,
      ct.transaction_date AS tx_date,
      ct.created_at AS tx_at,
      ct.description AS description,
      ct.transaction_type AS transaction_type,
      'OTHER'::text AS source,
      'OFFLINE'::text AS channel,
      CASE
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'BANK'
        WHEN ct.transaction_type = 'BANK_TO_CASH' THEN 'CASH'
        ELSE 'CASH'
      END AS account_bucket,
      CASE
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH'
        WHEN ct.transaction_type = 'BANK_TO_CASH' THEN 'BANK'
        ELSE NULL
      END AS secondary_account_bucket,
      CASE
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH -> BANK'
        WHEN ct.transaction_type = 'BANK_TO_CASH' THEN 'BANK -> CASH'
        ELSE 'CASH LEDGER'
      END AS payment_method,
      ct.amount::numeric(14,2) AS amount,
      CASE WHEN ct.transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN 'OUTFLOW' ELSE 'TRANSFER' END AS direction,
      'SETTLED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      COALESCE(ct.reference_no, ct.cash_code) AS reference_no
    FROM public.finance_cash_transactions ct
    WHERE ct.status = 'VERIFIED'
      AND ct.hand_cash_collection_id IS NULL
      AND ct.linked_expense_id IS NULL
      AND ct.linked_reimbursement_id IS NULL

    UNION ALL

    -- G) Event Expenses
    SELECT
      e.expense_code AS tx_id,
      e.expense_date AS tx_date,
      e.created_at AS tx_at,
      format('%s%s', e.title, COALESCE(' (' || NULLIF(e.vendor_name, '') || ')', '')) AS description,
      'EXPENSE'::text AS transaction_type,
      'EXPENSE'::text AS source,
      CASE WHEN e.payment_source = 'CASH' THEN 'OFFLINE' ELSE 'ONLINE' END AS channel,
      CASE WHEN e.payment_source = 'CASH' THEN 'CASH' ELSE 'BANK' END AS account_bucket,
      NULL::text AS secondary_account_bucket,
      replace(COALESCE(e.payment_method, e.payment_source), '_', ' ') AS payment_method,
      e.amount::numeric(14,2) AS amount,
      'OUTFLOW'::text AS direction,
      CASE WHEN e.status = 'APPROVED' THEN 'SETTLED' ELSE 'PENDING' END AS settlement_status,
      CASE WHEN e.status = 'APPROVED' THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END AS approval_status,
      COALESCE(e.transaction_reference, e.expense_code) AS reference_no
    FROM public.finance_expenses e
    WHERE e.status NOT IN ('REJECTED', 'VOIDED', 'DRAFT')

    UNION ALL

    -- H) Paid Reimbursements
    SELECT
      rb.reimbursement_code AS tx_id,
      rb.reimbursement_date AS tx_date,
      rb.created_at AS tx_at,
      format('Reimbursement to %s', rb.person_name) AS description,
      'REIMBURSEMENT'::text AS transaction_type,
      'OTHER'::text AS source,
      'OFFLINE'::text AS channel,
      rb.payment_source AS account_bucket,
      NULL::text AS secondary_account_bucket,
      replace(COALESCE(rb.payment_method, rb.payment_source), '_', ' ') AS payment_method,
      rb.reimbursement_amount::numeric(14,2) AS amount,
      'OUTFLOW'::text AS direction,
      'SETTLED'::text AS settlement_status,
      'APPROVED'::text AS approval_status,
      COALESCE(rb.transaction_reference, rb.reimbursement_code) AS reference_no
    FROM public.finance_reimbursements rb
    WHERE rb.status = 'PAID'
  ),
  filtered AS (
    SELECT *
    FROM unified_tx
    WHERE (v_date_from IS NULL OR tx_date >= v_date_from)
      AND (v_date_to IS NULL OR tx_date <= v_date_to)
      AND (v_channel = 'ALL' OR channel = v_channel)
      AND (v_source = 'ALL' OR source = v_source)
      AND (v_account = 'ALL' OR account_bucket = v_account OR secondary_account_bucket = v_account)
      AND (
        v_stl_status = 'ALL'
        OR (v_stl_status = 'SETTLED' AND settlement_status = 'SETTLED')
        OR (v_stl_status = 'PENDING' AND settlement_status IN ('GATEWAY_COLLECTED', 'PENDING', 'DISCREPANCY'))
      )
      AND (
        v_app_status = 'ALL'
        OR (v_app_status = 'APPROVED' AND approval_status = 'APPROVED')
        OR (v_app_status = 'PENDING_APPROVAL' AND approval_status = 'PENDING_APPROVAL')
      )
      AND (
        v_search = ''
        OR tx_id ILIKE ('%' || v_search || '%')
        OR description ILIKE ('%' || v_search || '%')
        OR payment_method ILIKE ('%' || v_search || '%')
        OR COALESCE(reference_no, '') ILIKE ('%' || v_search || '%')
      )
  )
  SELECT
    COUNT(*)::int,
    COALESCE(SUM(amount) FILTER (WHERE direction = 'INFLOW'), 0),
    COALESCE(SUM(amount) FILTER (WHERE direction = 'OUTFLOW'), 0),
    COALESCE(
      (
        SELECT jsonb_agg(row_to_json(paged))
        FROM (
          SELECT
            tx_id, tx_date, tx_at, description, transaction_type, source, channel,
            account_bucket, payment_method, amount, direction, settlement_status,
            approval_status, reference_no
          FROM filtered
          ORDER BY tx_date DESC NULLS LAST, tx_at DESC NULLS LAST
          LIMIT v_limit
          OFFSET v_offset
        ) paged
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_filtered_inflow, v_filtered_outflow, v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'success', true,
    'totalCount', v_total_count,
    'filteredInflow', v_filtered_inflow,
    'filteredOutflow', v_filtered_outflow,
    'items', v_items
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
