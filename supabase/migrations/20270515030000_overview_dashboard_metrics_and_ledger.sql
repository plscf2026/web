-- ============================================================================
-- Migration: 20270515030000_overview_dashboard_metrics_and_ledger.sql
-- Purpose:
--   1. Extend `finance_bank_settlements` additively with optional statement
--      reconciliation columns (`gateway_settled_amount`, `bank_statement_credit`,
--      `gateway_fee_deducted`, `statement_reconciled`) without altering existing data.
--   2. Extend `fn_finance_compute_metrics()` with authoritative DB breakdowns:
--      - `totalAvailableBalance` (Cash + Bank, strictly excluding pending gateway)
--      - `openingBankBalance`, `openingCashBalance`, `otherCashReceipts`
--      - `totalOnlineCollection`, `gatewayCharges`, `actualBankCredits`,
--        `gatewayStatementCredits`, `gatewaySettledGross`,
--        `settlementDiscrepancyCount`, `settlementDiscrepancyAmount`
--   3. Create `rpc_finance_get_overview_transactions(p_filters JSONB)`
--      (Super Admin Only) returning unified, non-duplicated database-backed
--      transaction history across Online/Offline Registrations, Online/Offline
--      Donations, Bank Settlements, Expenses, Cash Ledger, and Reimbursements,
--      supporting all required server-side filters & pagination.
-- ============================================================================

-- 1. Additive reconciliation columns on `finance_bank_settlements`
ALTER TABLE public.finance_bank_settlements
  ADD COLUMN IF NOT EXISTS gateway_settled_amount NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS bank_statement_credit NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS gateway_fee_deducted NUMERIC(14,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS statement_reconciled BOOLEAN DEFAULT true;

-- Extend `rpc_finance_save_bank_settlement` to support optional reconciliation fields
CREATE OR REPLACE FUNCTION public.rpc_finance_save_bank_settlement(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_saved RECORD;
  v_void_id UUID := NULLIF(p_payload->>'voidId', '')::uuid;
  v_prev RECORD;
  v_amount NUMERIC(14,2);
  v_gw_settled NUMERIC(14,2);
  v_bank_credit NUMERIC(14,2);
  v_gw_fee NUMERIC(14,2);
  v_reconciled BOOLEAN;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_void_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.finance_bank_settlements WHERE id = v_void_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found.' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.finance_bank_settlements SET status = 'VOIDED' WHERE id = v_void_id RETURNING * INTO v_saved;
    PERFORM public.fn_finance_write_audit('SETTLEMENT', v_void_id::text, 'SETTLEMENT_VOIDED', to_jsonb(v_prev), to_jsonb(v_saved), COALESCE(NULLIF(trim(p_payload->>'reason'), ''), 'Settlement voided'), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'settlement', to_jsonb(v_saved));
  END IF;

  v_amount := ROUND((p_payload->>'amount')::numeric, 2);
  v_gw_settled := COALESCE(ROUND(NULLIF(p_payload->>'gatewaySettledAmount', '')::numeric, 2), v_amount);
  v_bank_credit := COALESCE(ROUND(NULLIF(p_payload->>'bankStatementCredit', '')::numeric, 2), v_amount);
  v_gw_fee := COALESCE(ROUND(NULLIF(p_payload->>'gatewayFeeDeducted', '')::numeric, 2), 0);
  v_reconciled := COALESCE((p_payload->>'statementReconciled')::boolean, ABS(v_gw_settled - v_bank_credit) <= 0.01);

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

-- 2. Extend `fn_finance_compute_metrics()` with full reconciliation & overview breakdowns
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

  -- 7. Cash ledger entries
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'CASH_ADJUSTMENT_ADD' THEN amount WHEN transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN -amount ELSE 0 END) FILTER (WHERE status = 'VERIFIED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_EXPENSE'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_TO_BANK'), 0)
  INTO v_db_cash_received, v_db_other_cash_receipts, v_db_cash_adj_net, v_db_cash_ledger_expenses, v_db_cash_to_bank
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

  -- Bank balance: Opening + Verified Statement Credits (or effective settlements) + Cash-to-Bank + Bank Adj - Bank Expenses - Bank Reimb
  v_available_bank_balance :=
    COALESCE(v_sync.opening_bank_balance, 0)
    + v_eff_stl
    + v_db_cash_to_bank
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_db_bank_expenses
    - v_db_reimbursements_bank;

  -- Cash balance: Opening + Cash Received (incl. Hand Cash) + Cash Adj - Cash-to-Bank - Cash Expenses - Cash Reimb
  v_available_cash_balance :=
    COALESCE(v_sync.opening_cash_balance, 0)
    + v_db_cash_received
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

-- 3. Unified Filtered Transaction History RPC (Super Admin Only, DB-Authoritative, Zero Duplication)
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
  v_channel TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'channel'), ''), 'ALL')); -- ALL | ONLINE | OFFLINE
  v_source TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'source'), ''), 'ALL'));   -- ALL | REGISTRATION | DONATION | SETTLEMENT | EXPENSE | OTHER
  v_account TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'account'), ''), 'ALL')); -- ALL | CASH | BANK
  v_stl_status TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'settlementStatus'), ''), 'ALL')); -- ALL | SETTLED | PENDING
  v_app_status TEXT := UPPER(COALESCE(NULLIF(trim(p_filters->>'approvalStatus'), ''), 'ALL'));   -- ALL | APPROVED | PENDING_APPROVAL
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

    -- C) Online Standalone / Separate Donations (`donations` table, excluding Hand Cash rows)
    SELECT
      d.id AS tx_id,
      COALESCE(d.donation_date, d.date, d.created_at::date) AS tx_date,
      d.created_at AS tx_at,
      format('Donation: %s — %s', d.donor_name, COALESCE(d.purpose, 'Patron Fund')) AS description,
      'DONATION'::text AS transaction_type,
      'DONATION'::text AS source,
      'ONLINE'::text AS channel,
      'BANK'::text AS account_bucket,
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

    -- D1) Offline Hand Cash — Registration component (exact amount, zero duplication)
    SELECT
      hc.receipt_code || '-REG' AS tx_id,
      hc.collection_date AS tx_date,
      hc.created_at AS tx_at,
      format('Hand Cash Registration: %s%s', hc.payer_name, COALESCE(' [' || NULLIF(hc.registration_id, '') || ']', '')) AS description,
      'HAND_CASH_REG'::text AS transaction_type,
      'REGISTRATION'::text AS source,
      'OFFLINE'::text AS channel,
      'CASH'::text AS account_bucket,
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

    -- D2) Offline Hand Cash — Donation component (exact amount, zero duplication)
    SELECT
      COALESCE(NULLIF(hc.donation_id, ''), hc.receipt_code) AS tx_id,
      hc.collection_date AS tx_date,
      hc.created_at AS tx_at,
      format('Hand Cash Donation: %s — %s', hc.payer_name, COALESCE(hc.purpose, 'Patron Fund')) AS description,
      'HAND_CASH_DONATION'::text AS transaction_type,
      'DONATION'::text AS source,
      'OFFLINE'::text AS channel,
      'CASH'::text AS account_bucket,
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

    -- E) Bank Settlements (PayStation gateway payouts deposited to Bank)
    SELECT
      s.settlement_code AS tx_id,
      s.settlement_date AS tx_date,
      s.created_at AS tx_at,
      format('Gateway Settlement: %s (%s)', s.description, s.bank_reference) AS description,
      'BANK_SETTLEMENT'::text AS transaction_type,
      'SETTLEMENT'::text AS source,
      'ONLINE'::text AS channel,
      'BANK'::text AS account_bucket,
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

    -- F) Standalone Cash Ledger Entries (Cash-to-Bank transfers, Opening balance, other cash receipts)
    SELECT
      ct.cash_code AS tx_id,
      ct.transaction_date AS tx_date,
      ct.created_at AS tx_at,
      ct.description AS description,
      ct.transaction_type AS transaction_type,
      'OTHER'::text AS source,
      'OFFLINE'::text AS channel,
      CASE WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'BANK' ELSE 'CASH' END AS account_bucket,
      CASE WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH -> BANK' ELSE 'CASH LEDGER' END AS payment_method,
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

    -- G) Event Expenses (both Approved & Pending Approval so filter works accurately)
    SELECT
      e.expense_code AS tx_id,
      e.expense_date AS tx_date,
      e.created_at AS tx_at,
      format('%s%s', e.title, COALESCE(' (' || NULLIF(e.vendor_name, '') || ')', '')) AS description,
      'EXPENSE'::text AS transaction_type,
      'EXPENSE'::text AS source,
      CASE WHEN e.payment_source = 'CASH' THEN 'OFFLINE' ELSE 'ONLINE' END AS channel,
      CASE WHEN e.payment_source = 'CASH' THEN 'CASH' ELSE 'BANK' END AS account_bucket,
      replace(COALESCE(e.payment_method, e.payment_source), '_', ' ') AS payment_method,
      e.amount::numeric(14,2) AS amount,
      'OUTFLOW'::text AS direction,
      CASE WHEN e.status = 'APPROVED' THEN 'SETTLED' ELSE 'PENDING' END AS settlement_status,
      CASE WHEN e.status = 'APPROVED' THEN 'APPROVED' ELSE 'PENDING_APPROVAL' END AS approval_status,
      COALESCE(e.transaction_reference, e.expense_code) AS reference_no
    FROM public.finance_expenses e
    WHERE e.status NOT IN ('REJECTED', 'VOIDED', 'DRAFT')

    UNION ALL

    -- H) Paid Reimbursements (Settling Personal Advance)
    SELECT
      rb.reimbursement_code AS tx_id,
      rb.reimbursement_date AS tx_date,
      rb.created_at AS tx_at,
      format('Reimbursement to %s', rb.person_name) AS description,
      'REIMBURSEMENT'::text AS transaction_type,
      'OTHER'::text AS source,
      'OFFLINE'::text AS channel,
      rb.payment_source AS account_bucket,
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
      AND (v_account = 'ALL' OR account_bucket = v_account)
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
          SELECT *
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

REVOKE ALL ON FUNCTION public.rpc_finance_get_overview_transactions(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_overview_transactions(JSONB) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
