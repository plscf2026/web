-- =============================================================================
-- Migration: 20270524000000_official_financial_report_rpc.sql
-- Purpose  : Strictly additive, read-only Official Financial Report snapshot RPC
--            plus Super Admin audit logging RPC for report generation.
-- Safety   : ZERO modifications to existing tables, rows, triggers, policies,
--            or existing financial/registration/payment/donation RPCs.
-- Rollback : DROP FUNCTION IF EXISTS public.rpc_finance_log_report_generation(JSONB);
--            DROP FUNCTION IF EXISTS public.rpc_finance_get_official_report_data(DATE, DATE, INT);
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_finance_get_official_report_data(
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL,
  p_event_year INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_metrics JSONB;
  v_sync RECORD;
  v_settings JSONB;
  v_event_year INT;
  v_is_all_time BOOLEAN := (p_date_from IS NULL AND p_date_to IS NULL);
  v_from_date DATE := p_date_from;
  v_to_date DATE := COALESCE(p_date_to, (NOW() AT TIME ZONE 'Asia/Dhaka')::date);
  v_now_dhaka TIMESTAMP := NOW() AT TIME ZONE 'Asia/Dhaka';
  v_report_ref TEXT;

  -- Operating mode
  v_mode TEXT;
  v_m_reg TEXT;
  v_m_don TEXT;

  -- Opening balances (system settings + prior movement when custom range)
  v_sys_open_cash NUMERIC(14,2) := 0;
  v_sys_open_bank NUMERIC(14,2) := 0;
  v_open_cash NUMERIC(14,2) := 0;
  v_open_bank NUMERIC(14,2) := 0;
  v_open_pending_gw NUMERIC(14,2) := 0;

  -- Prior movement (strictly < v_from_date when custom range)
  v_pre_gw_reg NUMERIC(14,2) := 0;
  v_pre_gw_don NUMERIC(14,2) := 0;
  v_pre_offline_reg NUMERIC(14,2) := 0;
  v_pre_offline_don NUMERIC(14,2) := 0;
  v_pre_cash_rx_other NUMERIC(14,2) := 0;
  v_pre_cash_open_tx NUMERIC(14,2) := 0;
  v_pre_cash_adj_net NUMERIC(14,2) := 0;
  v_pre_cash_exp NUMERIC(14,2) := 0;
  v_pre_cash_ledger_exp NUMERIC(14,2) := 0;
  v_pre_cash_reimb NUMERIC(14,2) := 0;
  v_pre_cash_to_bank NUMERIC(14,2) := 0;
  v_pre_bank_to_cash NUMERIC(14,2) := 0;
  v_pre_bank_stl NUMERIC(14,2) := 0;
  v_pre_bank_exp NUMERIC(14,2) := 0;
  v_pre_bank_reimb NUMERIC(14,2) := 0;
  v_pre_adj_bnk_net NUMERIC(14,2) := 0;
  v_pre_adj_csh_net NUMERIC(14,2) := 0;

  -- Period Income Breakdown
  v_online_reg_base NUMERIC(14,2) := 0;
  v_online_reg_count INT := 0;
  v_parent_fee NUMERIC(14,2) := 0;
  v_parent_fee_count INT := 0;
  v_offline_reg NUMERIC(14,2) := 0;
  v_offline_reg_count INT := 0;
  v_online_don_reg_linked NUMERIC(14,2) := 0;
  v_online_don_reg_linked_count INT := 0;
  v_online_don_standalone NUMERIC(14,2) := 0;
  v_online_don_standalone_count INT := 0;
  v_offline_don NUMERIC(14,2) := 0;
  v_offline_don_count INT := 0;
  v_other_cash_income NUMERIC(14,2) := 0;
  v_other_cash_income_count INT := 0;
  v_cash_open_tx NUMERIC(14,2) := 0;
  v_cash_adj_net NUMERIC(14,2) := 0;

  -- Deductions & Refunds
  v_gw_charges_reg NUMERIC(14,2) := 0;
  v_gw_charges_reg_count INT := 0;
  v_gw_charges_stl NUMERIC(14,2) := 0;
  v_refunds_reg NUMERIC(14,2) := 0;
  v_refunds_reg_count INT := 0;
  v_refunds_don NUMERIC(14,2) := 0;
  v_refunds_don_count INT := 0;

  -- Manual adjustments in period
  v_adj_reg_add NUMERIC(14,2) := 0;
  v_adj_reg_ded NUMERIC(14,2) := 0;
  v_adj_don_add NUMERIC(14,2) := 0;
  v_adj_don_ded NUMERIC(14,2) := 0;
  v_adj_stl_add NUMERIC(14,2) := 0;
  v_adj_stl_ded NUMERIC(14,2) := 0;
  v_adj_bnk_add NUMERIC(14,2) := 0;
  v_adj_bnk_ded NUMERIC(14,2) := 0;
  v_adj_csh_add NUMERIC(14,2) := 0;
  v_adj_csh_ded NUMERIC(14,2) := 0;
  v_adj_count INT := 0;

  -- Period Cash & Bank Movements
  v_cash_exp NUMERIC(14,2) := 0;
  v_cash_ledger_exp NUMERIC(14,2) := 0;
  v_cash_reimb NUMERIC(14,2) := 0;
  v_bank_exp NUMERIC(14,2) := 0;
  v_bank_reimb NUMERIC(14,2) := 0;
  v_personal_adv_exp NUMERIC(14,2) := 0;
  v_reimb_paid_total NUMERIC(14,2) := 0;
  v_cash_to_bank NUMERIC(14,2) := 0;
  v_bank_to_cash NUMERIC(14,2) := 0;
  v_bank_stl NUMERIC(14,2) := 0;
  v_bank_stl_count INT := 0;
  v_bank_stmt_credit NUMERIC(14,2) := 0;
  v_stl_discrepancy_count INT := 0;
  v_stl_discrepancy_amount NUMERIC(14,2) := 0;
  v_approved_exp_total NUMERIC(14,2) := 0;
  v_pending_exp_total NUMERIC(14,2) := 0;
  v_pending_exp_count INT := 0;
  v_voided_exp_count INT := 0;
  v_missing_receipt_count INT := 0;
  v_missing_receipt_amount NUMERIC(14,2) := 0;
  v_docs_attached_count INT := 0;

  -- Closing Computed Balances
  v_close_cash NUMERIC(14,2) := 0;
  v_close_bank NUMERIC(14,2) := 0;
  v_close_pending_gw NUMERIC(14,2) := 0;
  v_online_total_period NUMERIC(14,2) := 0;
  v_eff_reg NUMERIC(14,2) := 0;
  v_eff_don NUMERIC(14,2) := 0;
  v_eff_stl NUMERIC(14,2) := 0;
  v_gross_incl_gw NUMERIC(14,2) := 0;
  v_gross_excl_gw NUMERIC(14,2) := 0;
  v_total_deductions NUMERIC(14,2) := 0;
  v_net_revenue NUMERIC(14,2) := 0;
  v_outstanding_reimb NUMERIC(14,2) := 0;

  -- Reconciliation checks against fn_finance_compute_metrics()
  v_auth_cash NUMERIC(14,2) := 0;
  v_auth_bank NUMERIC(14,2) := 0;
  v_auth_pending NUMERIC(14,2) := 0;
  v_auth_avail NUMERIC(14,2) := 0;
  v_cash_diff NUMERIC(14,2) := 0;
  v_bank_diff NUMERIC(14,2) := 0;
  v_pending_diff NUMERIC(14,2) := 0;
  v_avail_diff NUMERIC(14,2) := 0;
  v_rev_diff NUMERIC(14,2) := 0;
  v_unexplained_diff NUMERIC(14,2) := 0;
  v_is_reconciled BOOLEAN := true;

  -- Lists
  v_categories JSONB := '[]'::jsonb;
  v_expense_items JSONB := '[]'::jsonb;
  v_settlement_rows JSONB := '[]'::jsonb;
  v_pending_reimb_rows JSONB := '[]'::jsonb;
  v_pending_exp_rows JSONB := '[]'::jsonb;
  v_refund_rows JSONB := '[]'::jsonb;
  v_monthly_trend JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  -- Resolve active event year from database configuration
  SELECT value INTO v_settings FROM public.system_settings WHERE key = 'portal_fee_settings' LIMIT 1;
  v_event_year := COALESCE(
    p_event_year,
    NULLIF(substring(COALESCE(v_settings->>'eventTargetDate', '') FROM '^(\d{4})'), '')::int,
    2027
  );

  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';
  v_metrics := public.fn_finance_compute_metrics();
  v_mode := COALESCE(v_sync.operating_mode, 'HYBRID');
  v_m_reg := COALESCE(v_sync.per_metric_modes->>'REGISTRATION_COLLECTION', v_mode);
  v_m_don := COALESCE(v_sync.per_metric_modes->>'DONATION_COLLECTION', v_mode);

  v_sys_open_cash := COALESCE(v_sync.opening_cash_balance, 0);
  v_sys_open_bank := COALESCE(v_sync.opening_bank_balance, 0);

  v_report_ref :=
    'PLSCF-FIN-' || v_event_year || '-' || to_char(v_now_dhaka, 'YYYYMMDD') || '-' || to_char(v_now_dhaka, 'HH24MISS');

  -- Validate range ordering
  IF v_from_date IS NOT NULL AND v_to_date IS NOT NULL AND v_from_date > v_to_date THEN
    RAISE EXCEPTION 'Invalid date range: start date cannot be after end date.' USING ERRCODE = '22023';
  END IF;

  -- 1. If custom date range with start date, compute exact prior opening balances (< v_from_date)
  IF v_from_date IS NOT NULL THEN
    SELECT
      COALESCE(SUM(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) FILTER (
        WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
          AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
          AND NOT EXISTS (
            SELECT 1 FROM public.finance_hand_cash_collections hc
            WHERE hc.registration_id = r.id AND hc.status = 'VERIFIED'
              AND hc.registration_amount > 0 AND hc.marked_registration_paid = true
          )
      ), 0),
      COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
        WHERE COALESCE(r.donation_amount, 0) > 0
          AND NOT EXISTS (
            SELECT 1 FROM public.donations d
            WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
          )
      ), 0)
    INTO v_pre_gw_reg, v_pre_gw_don
    FROM public.registrations_2027 r
    WHERE COALESCE(r.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
      AND (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date < v_from_date;

    SELECT COALESCE(SUM(registration_amount), 0)
    INTO v_pre_offline_reg
    FROM public.finance_hand_cash_collections
    WHERE status = 'VERIFIED' AND registration_amount > 0 AND collection_date < v_from_date;

    SELECT
      COALESCE(SUM(amount) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) <> 'cash' AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'), 0),
      COALESCE(SUM(amount) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) = 'cash' OR COALESCE(gateway_provider, '') = 'HAND_CASH'), 0)
    INTO v_pre_gw_don, v_pre_offline_don
    FROM (
      SELECT d.amount, d.payment_method, d.gateway_provider
      FROM public.donations d
      WHERE COALESCE(d.year, v_event_year) = v_event_year
        AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date) < v_from_date
    ) dx;

    -- Re-add registration-linked donations properly (avoid overwriting v_pre_gw_don)
    SELECT v_pre_gw_don + COALESCE(SUM(COALESCE(r.donation_amount, 0)), 0)
    INTO v_pre_gw_don
    FROM public.registrations_2027 r
    WHERE COALESCE(r.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      )
      AND (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date < v_from_date;

    SELECT
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'OPENING_BALANCE'), 0),
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL), 0),
      COALESCE(SUM(CASE WHEN transaction_type = 'CASH_ADJUSTMENT_ADD' THEN amount WHEN transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN -amount ELSE 0 END), 0),
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_EXPENSE'), 0),
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_TO_BANK'), 0),
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'BANK_TO_CASH'), 0)
    INTO v_pre_cash_open_tx, v_pre_cash_rx_other, v_pre_cash_adj_net, v_pre_cash_ledger_exp, v_pre_cash_to_bank, v_pre_bank_to_cash
    FROM public.finance_cash_transactions
    WHERE status = 'VERIFIED' AND transaction_date < v_from_date;

    SELECT
      COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'CASH'), 0),
      COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'BANK'), 0)
    INTO v_pre_cash_exp, v_pre_bank_exp
    FROM public.finance_expenses
    WHERE expense_date < v_from_date;

    SELECT
      COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'CASH'), 0),
      COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'BANK'), 0)
    INTO v_pre_cash_reimb, v_pre_bank_reimb
    FROM public.finance_reimbursements
    WHERE reimbursement_date < v_from_date;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_pre_bank_stl
    FROM public.finance_bank_settlements
    WHERE status = 'VERIFIED' AND settlement_date < v_from_date;

    SELECT
      COALESCE(SUM(CASE WHEN adjustment_type = 'ADDITION' THEN amount ELSE -amount END) FILTER (WHERE target_metric = 'BANK_BALANCE'), 0),
      COALESCE(SUM(CASE WHEN adjustment_type = 'ADDITION' THEN amount ELSE -amount END) FILTER (WHERE target_metric = 'CASH_BALANCE'), 0)
    INTO v_pre_adj_bnk_net, v_pre_adj_csh_net
    FROM public.finance_adjustments
    WHERE approval_status = 'APPROVED' AND effective_date < v_from_date;

    v_open_cash :=
      v_sys_open_cash + v_pre_cash_open_tx + v_pre_offline_reg + v_pre_offline_don + v_pre_cash_rx_other
      + v_pre_bank_to_cash + v_pre_cash_adj_net
      + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE v_pre_adj_csh_net END)
      - v_pre_cash_to_bank - GREATEST(v_pre_cash_exp, v_pre_cash_ledger_exp) - v_pre_cash_reimb;

    v_open_bank :=
      v_sys_open_bank + v_pre_bank_stl + v_pre_cash_to_bank - v_pre_bank_to_cash
      + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE v_pre_adj_bnk_net END)
      - v_pre_bank_exp - v_pre_bank_reimb;

    v_open_pending_gw := (v_pre_gw_reg + v_pre_gw_don) - v_pre_bank_stl;
  ELSE
    v_open_cash := v_sys_open_cash;
    v_open_bank := v_sys_open_bank;
    v_open_pending_gw := 0;
  END IF;

  -- 2. Period Income — Registrations (year-scoped & date-scoped, deduplicated)
  SELECT
    COALESCE(SUM(COALESCE(r.registration_fee, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0 AND hc.marked_registration_paid = true
        )
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0 AND hc.marked_registration_paid = true
        )
    )::int,
    COALESCE(SUM(COALESCE(r.parent_fee, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0 AND hc.marked_registration_paid = true
        )
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.parent_fee, 0) > 0
        AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
    )::int,
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
    )::int,
    COALESCE(SUM(COALESCE(r.gateway_charge, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND COALESCE(r.gateway_charge, 0) > 0
    )::int
  INTO
    v_online_reg_base, v_online_reg_count,
    v_parent_fee, v_parent_fee_count,
    v_online_don_reg_linked, v_online_don_reg_linked_count,
    v_gw_charges_reg, v_gw_charges_reg_count
  FROM public.registrations_2027 r
  WHERE COALESCE(r.year, v_event_year) = v_event_year
    AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
    AND (v_from_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
    AND (v_to_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date);

  -- Offline Registrations (Hand Cash)
  SELECT COALESCE(SUM(registration_amount), 0), COUNT(*)::int
  INTO v_offline_reg, v_offline_reg_count
  FROM public.finance_hand_cash_collections
  WHERE status = 'VERIFIED' AND registration_amount > 0
    AND (v_from_date IS NULL OR collection_date >= v_from_date)
    AND (v_to_date IS NULL OR collection_date <= v_to_date);

  -- Period Donations (Online Standalone & Offline Cash)
  SELECT
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
        AND lower(trim(COALESCE(payment_method, ''))) <> 'cash'
        AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
    ), 0),
    COUNT(*) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
        AND lower(trim(COALESCE(payment_method, ''))) <> 'cash'
        AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
    )::int,
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
        AND (lower(trim(COALESCE(payment_method, ''))) = 'cash' OR COALESCE(gateway_provider, '') = 'HAND_CASH')
    ), 0),
    COUNT(*) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
        AND (lower(trim(COALESCE(payment_method, ''))) = 'cash' OR COALESCE(gateway_provider, '') = 'HAND_CASH')
    )::int,
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded'), 0),
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded')::int
  INTO
    v_online_don_standalone, v_online_don_standalone_count,
    v_offline_don, v_offline_don_count,
    v_refunds_don, v_refunds_don_count
  FROM public.donations
  WHERE COALESCE(year, v_event_year) = v_event_year
    AND COALESCE(gateway_environment, 'production') = 'production'
    AND (v_from_date IS NULL OR COALESCE(donation_date, (created_at AT TIME ZONE 'Asia/Dhaka')::date) >= v_from_date)
    AND (v_to_date IS NULL OR COALESCE(donation_date, (created_at AT TIME ZONE 'Asia/Dhaka')::date) <= v_to_date);

  -- Refunded registrations in period
  SELECT
    COALESCE(SUM(COALESCE(total_paid, 0)), 0),
    COUNT(*)::int
  INTO v_refunds_reg, v_refunds_reg_count
  FROM public.registrations_2027 r
  WHERE COALESCE(r.year, v_event_year) = v_event_year
    AND lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (v_from_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
    AND (v_to_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date);

  -- Cash Transactions in period
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'OPENING_BALANCE'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL), 0),
    COUNT(*) FILTER (WHERE transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL)::int,
    COALESCE(SUM(CASE WHEN transaction_type = 'CASH_ADJUSTMENT_ADD' THEN amount WHEN transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN -amount ELSE 0 END), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_EXPENSE'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_TO_BANK'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'BANK_TO_CASH'), 0)
  INTO
    v_cash_open_tx, v_other_cash_income, v_other_cash_income_count,
    v_cash_adj_net, v_cash_ledger_exp, v_cash_to_bank, v_bank_to_cash
  FROM public.finance_cash_transactions
  WHERE status = 'VERIFIED'
    AND (v_from_date IS NULL OR transaction_date >= v_from_date)
    AND (v_to_date IS NULL OR transaction_date <= v_to_date);

  -- Bank Settlements in period
  SELECT
    COALESCE(SUM(amount), 0),
    COUNT(*)::int,
    COALESCE(SUM(COALESCE(bank_statement_credit, amount)), 0),
    COALESCE(SUM(COALESCE(gateway_fee_deducted, 0)), 0),
    COUNT(*) FILTER (
      WHERE ABS(COALESCE(bank_statement_credit, amount) - COALESCE(gateway_settled_amount, amount)) > 0.01
         OR statement_reconciled = false
    )::int,
    COALESCE(SUM(COALESCE(bank_statement_credit, amount) - COALESCE(gateway_settled_amount, amount)), 0)
  INTO
    v_bank_stl, v_bank_stl_count, v_bank_stmt_credit,
    v_gw_charges_stl, v_stl_discrepancy_count, v_stl_discrepancy_amount
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED'
    AND (v_from_date IS NULL OR settlement_date >= v_from_date)
    AND (v_to_date IS NULL OR settlement_date <= v_to_date);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'code', s.settlement_code,
    'date', to_char(s.settlement_date, 'YYYY-MM-DD'),
    'description', s.description,
    'bankAccountLabel', s.bank_account_label,
    'bankRef', s.bank_reference,
    'amount', s.amount,
    'gatewaySettledAmount', COALESCE(s.gateway_settled_amount, s.amount),
    'bankStatementCredit', COALESCE(s.bank_statement_credit, s.amount),
    'gatewayFeeDeducted', COALESCE(s.gateway_fee_deducted, 0),
    'reconciled', s.statement_reconciled
  ) ORDER BY s.settlement_date ASC, s.settlement_code ASC), '[]'::jsonb)
  INTO v_settlement_rows
  FROM public.finance_bank_settlements s
  WHERE s.status = 'VERIFIED'
    AND (v_from_date IS NULL OR s.settlement_date >= v_from_date)
    AND (v_to_date IS NULL OR s.settlement_date <= v_to_date);

  -- Approved Manual Adjustments in period
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_SETTLEMENT' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_SETTLEMENT' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_BALANCE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_BALANCE' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CASH_BALANCE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CASH_BALANCE' AND adjustment_type = 'DEDUCTION'), 0),
    COUNT(*)::int
  INTO
    v_adj_reg_add, v_adj_reg_ded, v_adj_don_add, v_adj_don_ded,
    v_adj_stl_add, v_adj_stl_ded, v_adj_bnk_add, v_adj_bnk_ded,
    v_adj_csh_add, v_adj_csh_ded, v_adj_count
  FROM public.finance_adjustments
  WHERE approval_status = 'APPROVED'
    AND (v_from_date IS NULL OR effective_date >= v_from_date)
    AND (v_to_date IS NULL OR effective_date <= v_to_date);

  -- Expenses aggregates in period
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'CASH'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'PERSONAL_ADVANCE'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status IN ('DRAFT', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED')), 0),
    COUNT(*) FILTER (WHERE status IN ('DRAFT', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED'))::int,
    COUNT(*) FILTER (WHERE status = 'VOIDED')::int,
    COUNT(*) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED', 'DELETED'))::int,
    COALESCE(SUM(amount) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED', 'DELETED')), 0)
  INTO
    v_approved_exp_total, v_cash_exp, v_bank_exp, v_personal_adv_exp,
    v_pending_exp_total, v_pending_exp_count, v_voided_exp_count,
    v_missing_receipt_count, v_missing_receipt_amount
  FROM public.finance_expenses
  WHERE status <> 'DELETED'
    AND (v_from_date IS NULL OR expense_date >= v_from_date)
    AND (v_to_date IS NULL OR expense_date <= v_to_date);

  -- Reimbursements in period
  SELECT
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'CASH'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'BANK'), 0)
  INTO v_reimb_paid_total, v_cash_reimb, v_bank_reimb
  FROM public.finance_reimbursements
  WHERE (v_from_date IS NULL OR reimbursement_date >= v_from_date)
    AND (v_to_date IS NULL OR reimbursement_date <= v_to_date);

  SELECT COUNT(*)::int INTO v_docs_attached_count
  FROM public.finance_expense_documents
  WHERE is_current = true;

  -- Dynamic Categories Summary (all active categories)
  SELECT COALESCE(jsonb_agg(cat_row ORDER BY (cat_row->>'sortOrder')::int), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'nameEn', c.name_en,
      'nameBn', c.name_bn,
      'budgetAllocated', c.budget_allocated,
      'sortOrder', c.sort_order,
      'txCount', COALESCE(agg.tx_count, 0),
      'cashExpenses', COALESCE(agg.cash_exp, 0),
      'bankExpenses', COALESCE(agg.bank_exp, 0),
      'personalAdvanceExpenses', COALESCE(agg.adv_exp, 0),
      'totalExpenses', COALESCE(agg.total_exp, 0)
    ) AS cat_row
    FROM public.finance_expense_categories c
    LEFT JOIN (
      SELECT
        e.category_id,
        COUNT(*) FILTER (WHERE e.status = 'APPROVED')::int AS tx_count,
        COALESCE(SUM(e.amount) FILTER (WHERE e.status = 'APPROVED' AND e.payment_source = 'CASH'), 0) AS cash_exp,
        COALESCE(SUM(e.amount) FILTER (WHERE e.status = 'APPROVED' AND e.payment_source = 'BANK'), 0) AS bank_exp,
        COALESCE(SUM(e.amount) FILTER (WHERE e.status = 'APPROVED' AND e.payment_source = 'PERSONAL_ADVANCE'), 0) AS adv_exp,
        COALESCE(SUM(e.amount) FILTER (WHERE e.status = 'APPROVED'), 0) AS total_exp
      FROM public.finance_expenses e
      WHERE (v_from_date IS NULL OR e.expense_date >= v_from_date)
        AND (v_to_date IS NULL OR e.expense_date <= v_to_date)
      GROUP BY e.category_id
    ) agg ON agg.category_id = c.id
    WHERE c.status <> 'ARCHIVED'
  ) t;

  -- Full Itemized Approved Expense Ledger (no arbitrary truncation, no personal phone leakage)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'expenseCode', e.expense_code,
    'expenseDate', to_char(e.expense_date, 'YYYY-MM-DD'),
    'categoryNameEn', COALESCE(c.name_en, 'Uncategorized'),
    'categoryNameBn', COALESCE(c.name_bn, 'অন্যান্য'),
    'title', e.title,
    'titleBn', COALESCE(NULLIF(trim(e.title_bn), ''), e.title),
    'description', COALESCE(NULLIF(trim(e.description), ''), e.purchased_item, e.title),
    'descriptionBn', COALESCE(NULLIF(trim(e.description_bn), ''), NULLIF(trim(e.description), ''), e.title_bn, e.title),
    'vendorName', COALESCE(NULLIF(trim(e.vendor_name), ''), '—'),
    'paymentSource', e.payment_source,
    'paymentMethod', e.payment_method,
    'reference', e.transaction_reference,
    'amount', e.amount,
    'status', e.status,
    'receiptMissing', e.receipt_missing,
    'receiptCode', doc.document_code
  ) ORDER BY e.expense_date ASC, e.expense_code ASC), '[]'::jsonb)
  INTO v_expense_items
  FROM public.finance_expenses e
  LEFT JOIN public.finance_expense_categories c ON c.id = e.category_id
  LEFT JOIN LATERAL (
    SELECT d.document_code
    FROM public.finance_expense_documents d
    WHERE d.expense_id = e.id AND d.is_current = true
    ORDER BY d.uploaded_at DESC
    LIMIT 1
  ) doc ON true
  WHERE e.status = 'APPROVED'
    AND (v_from_date IS NULL OR e.expense_date >= v_from_date)
    AND (v_to_date IS NULL OR e.expense_date <= v_to_date);

  -- Pending / Unpaid Expenses (Liabilities)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'code', e.expense_code,
    'date', to_char(e.expense_date, 'YYYY-MM-DD'),
    'title', e.title,
    'titleBn', COALESCE(NULLIF(trim(e.title_bn), ''), e.title),
    'categoryNameEn', COALESCE(c.name_en, 'Uncategorized'),
    'categoryNameBn', COALESCE(c.name_bn, 'অন্যান্য'),
    'vendorName', COALESCE(NULLIF(trim(e.vendor_name), ''), '—'),
    'paymentSource', e.payment_source,
    'amount', e.amount,
    'status', e.status
  ) ORDER BY e.expense_date ASC), '[]'::jsonb)
  INTO v_pending_exp_rows
  FROM public.finance_expenses e
  LEFT JOIN public.finance_expense_categories c ON c.id = e.category_id
  WHERE e.status IN ('DRAFT', 'SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED')
    AND (v_from_date IS NULL OR e.expense_date >= v_from_date)
    AND (v_to_date IS NULL OR e.expense_date <= v_to_date);

  -- Pending Reimbursements
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'code', r.reimbursement_code,
    'date', to_char(r.reimbursement_date, 'YYYY-MM-DD'),
    'personName', r.person_name,
    'amount', r.reimbursement_amount,
    'paymentSource', r.payment_source,
    'status', r.status
  ) ORDER BY r.reimbursement_date ASC), '[]'::jsonb)
  INTO v_pending_reimb_rows
  FROM public.finance_reimbursements r
  WHERE r.status = 'PENDING'
    AND (v_from_date IS NULL OR r.reimbursement_date >= v_from_date)
    AND (v_to_date IS NULL OR r.reimbursement_date <= v_to_date);

  -- Refunded Records in Period (masked/no PII phone or email)
  WITH refs AS (
    SELECT r.id AS ref_id, to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') AS dt,
           'REGISTRATION' AS kind, r.full_name AS party, r.payment_method AS method, COALESCE(r.total_paid, 0)::numeric(14,2) AS amt
    FROM public.registrations_2027 r
    WHERE COALESCE(r.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (v_from_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
      AND (v_to_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date)
    UNION ALL
    SELECT d.id, to_char(COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date), 'YYYY-MM-DD'),
           'DONATION', CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END, d.payment_method, COALESCE(d.amount, 0)::numeric(14,2)
    FROM public.donations d
    WHERE COALESCE(d.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(d.payment_status, ''))) = 'refunded'
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND (v_from_date IS NULL OR COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date) >= v_from_date)
      AND (v_to_date IS NULL OR COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date) <= v_to_date)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ref_id, 'date', dt, 'kind', kind, 'party', party, 'method', method, 'amount', amt
  ) ORDER BY dt ASC, ref_id ASC), '[]'::jsonb)
  INTO v_refund_rows
  FROM refs;

  -- Monthly Financial Trend (Asia/Dhaka YYYY-MM)
  WITH monthly_inc AS (
    SELECT to_char((r.registered_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM') AS mk,
           SUM(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0) +
               CASE WHEN COALESCE(r.donation_amount, 0) > 0 AND NOT EXISTS (
                 SELECT 1 FROM public.donations d WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
               ) THEN COALESCE(r.donation_amount, 0) ELSE 0 END) AS inc
    FROM public.registrations_2027 r
    WHERE COALESCE(r.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
      AND (v_from_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
      AND (v_to_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date)
    GROUP BY 1
    UNION ALL
    SELECT to_char(COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date), 'YYYY-MM'),
           SUM(COALESCE(d.amount, 0))
    FROM public.donations d
    WHERE COALESCE(d.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND (v_from_date IS NULL OR COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date) >= v_from_date)
      AND (v_to_date IS NULL OR COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date) <= v_to_date)
    GROUP BY 1
  ),
  monthly_exp AS (
    SELECT to_char(e.expense_date, 'YYYY-MM') AS mk,
           SUM(e.amount) AS exp
    FROM public.finance_expenses e
    WHERE e.status = 'APPROVED'
      AND (v_from_date IS NULL OR e.expense_date >= v_from_date)
      AND (v_to_date IS NULL OR e.expense_date <= v_to_date)
    GROUP BY 1
  ),
  all_months AS (
    SELECT mk FROM monthly_inc WHERE mk IS NOT NULL
    UNION
    SELECT mk FROM monthly_exp WHERE mk IS NOT NULL
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'monthKey', m.mk,
    'income', COALESCE((SELECT SUM(inc) FROM monthly_inc i WHERE i.mk = m.mk), 0),
    'expense', COALESCE((SELECT SUM(exp) FROM monthly_exp x WHERE x.mk = m.mk), 0)
  ) ORDER BY m.mk ASC), '[]'::jsonb)
  INTO v_monthly_trend
  FROM all_months m;

  -- Effective period totals (exact NUMERIC(14,2))
  v_eff_reg := CASE v_m_reg
    WHEN 'AUTO_SYNC' THEN (v_online_reg_base + v_parent_fee + v_offline_reg)
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
    ELSE (v_online_reg_base + v_parent_fee + v_offline_reg + v_adj_reg_add - v_adj_reg_ded)
  END;

  v_eff_don := CASE v_m_don
    WHEN 'AUTO_SYNC' THEN (v_online_don_reg_linked + v_online_don_standalone + v_offline_don)
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
    ELSE (v_online_don_reg_linked + v_online_don_standalone + v_offline_don + v_adj_don_add - v_adj_don_ded)
  END;

  v_eff_stl := CASE COALESCE(v_sync.per_metric_modes->>'BANK_SETTLEMENT', v_mode)
    WHEN 'AUTO_SYNC' THEN v_bank_stl
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_stl_add - v_adj_stl_ded)
    ELSE (v_bank_stl + v_adj_stl_add - v_adj_stl_ded)
  END;

  v_online_total_period := v_online_reg_base + v_parent_fee + v_online_don_reg_linked + v_online_don_standalone;
  v_gross_excl_gw :=
    v_online_reg_base + v_parent_fee + v_offline_reg
    + v_online_don_reg_linked + v_online_don_standalone + v_offline_don
    + v_other_cash_income
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_reg_add + v_adj_don_add) END);

  v_gross_incl_gw := v_gross_excl_gw + v_gw_charges_reg;
  v_total_deductions := v_gw_charges_reg + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_reg_ded + v_adj_don_ded) END);
  v_net_revenue := v_eff_reg + v_eff_don + v_other_cash_income;
  v_outstanding_reimb := GREATEST(0, v_personal_adv_exp - v_reimb_paid_total);

  -- Closing Cash / Bank / Pending Gateway
  v_close_cash :=
    v_open_cash
    + v_cash_open_tx
    + v_offline_reg + v_offline_don
    + v_other_cash_income
    + v_bank_to_cash
    + v_cash_adj_net
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_csh_add - v_adj_csh_ded) END)
    - v_cash_to_bank
    - GREATEST(v_cash_exp, v_cash_ledger_exp)
    - v_cash_reimb;

  v_close_bank :=
    v_open_bank
    + v_eff_stl
    + v_cash_to_bank
    - v_bank_to_cash
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_bank_exp
    - v_bank_reimb;

  v_close_pending_gw := v_open_pending_gw + v_online_total_period - v_eff_stl;

  -- Reconciliation checks against authoritative fn_finance_compute_metrics()
  IF v_is_all_time THEN
    v_auth_cash := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);
    v_auth_bank := COALESCE((v_metrics->>'availableBankBalance')::numeric, 0);
    v_auth_pending := COALESCE((v_metrics->>'pendingSettlement')::numeric, 0);
    v_auth_avail := COALESCE((v_metrics->>'totalAvailableBalance')::numeric, 0);

    v_cash_diff := v_close_cash - v_auth_cash;
    v_bank_diff := v_close_bank - v_auth_bank;
    v_pending_diff := v_close_pending_gw - v_auth_pending;
    v_avail_diff := (v_close_cash + v_close_bank) - v_auth_avail;
    v_rev_diff := (v_gross_incl_gw - v_total_deductions) - v_net_revenue;
    v_unexplained_diff := v_avail_diff + v_pending_diff + v_rev_diff;
    v_is_reconciled := (
      ABS(v_cash_diff) <= 0.01
      AND ABS(v_bank_diff) <= 0.01
      AND ABS(v_pending_diff) <= 0.01
      AND ABS(v_avail_diff) <= 0.01
      AND ABS(v_rev_diff) <= 0.01
      AND v_stl_discrepancy_count = 0
    );
  ELSE
    v_rev_diff := (v_gross_incl_gw - v_total_deductions) - v_net_revenue;
    v_avail_diff := 0;
    v_unexplained_diff := v_rev_diff;
    v_is_reconciled := (ABS(v_rev_diff) <= 0.01 AND v_stl_discrepancy_count = 0);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'meta', jsonb_build_object(
      'reportRef', v_report_ref,
      'eventYear', v_event_year,
      'institutionEn', 'Police Lines School & College, Faridpur',
      'institutionBn', 'পুলিশ লাইনস স্কুল এন্ড কলেজ, ফরিদপুর',
      'eventNameEn', 'Grand Reunion – ' || v_event_year,
      'eventNameBn', 'মহা পুনর্মিলনী – ' || v_event_year,
      'operatingMode', v_mode,
      'isAllTime', v_is_all_time,
      'dateFrom', CASE WHEN v_from_date IS NULL THEN NULL ELSE to_char(v_from_date, 'YYYY-MM-DD') END,
      'dateTo', CASE WHEN v_to_date IS NULL THEN NULL ELSE to_char(v_to_date, 'YYYY-MM-DD') END,
      'generatedAt', NOW(),
      'generatedAtDhaka', to_char(v_now_dhaka, 'YYYY-MM-DD HH24:MI:SS'),
      'lastSyncAt', COALESCE(v_sync.last_sync_at, NOW()),
      'preparedByName', v_actor.admin_name,
      'docsAttachedCount', v_docs_attached_count,
      'missingReceiptCount', v_missing_receipt_count,
      'missingReceiptAmount', v_missing_receipt_amount
    ),
    'opening', jsonb_build_object(
      'openingCash', v_open_cash,
      'openingBank', v_open_bank,
      'openingPendingGateway', v_open_pending_gw,
      'totalOpeningBalance', v_open_cash + v_open_bank
    ),
    'income', jsonb_build_object(
      'onlineRegBase', v_online_reg_base,
      'onlineRegCount', v_online_reg_count,
      'offlineReg', v_offline_reg,
      'offlineRegCount', v_offline_reg_count,
      'parentFee', v_parent_fee,
      'parentFeeCount', v_parent_fee_count,
      'otherReg', 0,
      'onlineDonRegLinked', v_online_don_reg_linked,
      'onlineDonRegLinkedCount', v_online_don_reg_linked_count,
      'onlineDonStandalone', v_online_don_standalone,
      'onlineDonStandaloneCount', v_online_don_standalone_count,
      'offlineDon', v_offline_don,
      'offlineDonCount', v_offline_don_count,
      'patronSponsorship', 0,
      'otherCashIncome', v_other_cash_income,
      'otherCashIncomeCount', v_other_cash_income_count,
      'approvedAdjAdd', v_adj_reg_add + v_adj_don_add,
      'approvedAdjDed', v_adj_reg_ded + v_adj_don_ded,
      'approvedAdjCount', v_adj_count,
      'gatewayChargesOnReg', v_gw_charges_reg,
      'gatewayChargesRegCount', v_gw_charges_reg_count,
      'gatewayChargesOnSettlement', v_gw_charges_stl,
      'refundsReg', v_refunds_reg,
      'refundsRegCount', v_refunds_reg_count,
      'refundsDon', v_refunds_don,
      'refundsDonCount', v_refunds_don_count,
      'totalRegistrationNet', v_eff_reg,
      'totalDonationNet', v_eff_don,
      'grossExclGateway', v_gross_excl_gw,
      'grossInclGateway', v_gross_incl_gw,
      'totalDeductions', v_total_deductions,
      'netRevenue', v_net_revenue
    ),
    'expenditure', jsonb_build_object(
      'categories', v_categories,
      'items', v_expense_items,
      'approvedTotal', v_approved_exp_total,
      'cashTotal', v_cash_exp,
      'bankTotal', v_bank_exp,
      'personalAdvanceTotal', v_personal_adv_exp,
      'pendingTotal', v_pending_exp_total,
      'pendingCount', v_pending_exp_count,
      'voidedCount', v_voided_exp_count
    ),
    'cashFlow', jsonb_build_object(
      'cashInHand', jsonb_build_object(
        'openingCash', v_open_cash + v_cash_open_tx,
        'offlineCollections', v_offline_reg + v_offline_don,
        'otherCashReceipts', v_other_cash_income + v_cash_adj_net,
        'bankToCash', v_bank_to_cash,
        'cashExpenses', GREATEST(v_cash_exp, v_cash_ledger_exp) + v_cash_reimb,
        'cashToBank', v_cash_to_bank,
        'cashAdjustmentsNet', (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_csh_add - v_adj_csh_ded) END),
        'closingCash', v_close_cash
      ),
      'bankAccount', jsonb_build_object(
        'openingBank', v_open_bank,
        'gatewaySettlements', v_eff_stl,
        'cashToBank', v_cash_to_bank,
        'otherBankCredits', (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END),
        'bankExpenses', v_bank_exp + v_bank_reimb,
        'bankToCash', v_bank_to_cash,
        'closingBank', v_close_bank
      ),
      'gateway', jsonb_build_object(
        'openingUnsettled', v_open_pending_gw,
        'onlineCollections', v_online_total_period,
        'gatewayCharges', v_gw_charges_reg + v_gw_charges_stl,
        'refundsAndAdj', v_refunds_reg + v_refunds_don,
        'settledIntoBank', v_eff_stl,
        'remainingPendingSettlement', v_close_pending_gw
      ),
      'settlementRows', v_settlement_rows,
      'settlementCount', v_bank_stl_count,
      'settlementDiscrepancyCount', v_stl_discrepancy_count,
      'settlementDiscrepancyAmount', v_stl_discrepancy_amount
    ),
    'liabilities', jsonb_build_object(
      'outstandingReimbursements', v_outstanding_reimb,
      'pendingReimbursements', v_pending_reimb_rows,
      'pendingExpensesTotal', v_pending_exp_total,
      'pendingExpenses', v_pending_exp_rows,
      'refundsTotal', v_refunds_reg + v_refunds_don,
      'refunds', v_refund_rows,
      'totalLiabilities', v_outstanding_reimb + v_pending_exp_total
    ),
    'monthlyTrend', v_monthly_trend,
    'reconciliation', jsonb_build_object(
      'isReconciled', v_is_reconciled,
      'totalAvailableBalance', v_close_cash + v_close_bank,
      'pendingGatewaySettlement', v_close_pending_gw,
      'netSurplusOrDeficit', v_net_revenue - v_approved_exp_total,
      'cashLedgerDiff', v_cash_diff,
      'bankLedgerDiff', v_bank_diff,
      'pendingGatewayDiff', v_pending_diff,
      'availableBalanceDiff', v_avail_diff,
      'revenueIdentityDiff', v_rev_diff,
      'unexplainedDifference', v_unexplained_diff,
      'authoritative', CASE WHEN v_is_all_time THEN jsonb_build_object(
        'availableCashBalance', v_auth_cash,
        'availableBankBalance', v_auth_bank,
        'totalAvailableBalance', v_auth_avail,
        'pendingSettlement', v_auth_pending
      ) ELSE NULL END
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_finance_log_report_generation(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_ref TEXT := COALESCE(NULLIF(trim(p_payload->>'reportRef'), ''), 'PLSCF-FIN-REPORT');
  v_lang TEXT := COALESCE(NULLIF(trim(p_payload->>'language'), ''), 'en');
  v_audit_code TEXT;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  v_audit_code := 'AUD-RPT-' || to_char(NOW() AT TIME ZONE 'Asia/Dhaka', 'YYYYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 4);

  INSERT INTO public.finance_audit_logs (
    audit_code,
    entity_type,
    entity_id,
    action,
    previous_values,
    new_values,
    reason,
    performed_by,
    performed_by_name
  ) VALUES (
    v_audit_code,
    'OFFICIAL_FINANCIAL_REPORT',
    v_ref,
    'REPORT_GENERATED',
    NULL,
    jsonb_build_object(
      'reportRef', v_ref,
      'language', v_lang,
      'isAllTime', COALESCE((p_payload->>'isAllTime')::boolean, true),
      'dateFrom', p_payload->>'dateFrom',
      'dateTo', p_payload->>'dateTo',
      'eventYear', p_payload->>'eventYear',
      'netRevenue', p_payload->>'netRevenue',
      'totalExpenditure', p_payload->>'totalExpenditure',
      'totalAvailableBalance', p_payload->>'totalAvailableBalance',
      'isReconciled', p_payload->>'isReconciled'
    ),
    'Official Financial Report PDF generated (' || UPPER(v_lang) || ')',
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'auditCode', v_audit_code);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_official_report_data(DATE, DATE, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_finance_get_official_report_data(DATE, DATE, INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_official_report_data(DATE, DATE, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_official_report_data(DATE, DATE, INT) TO service_role;

REVOKE ALL ON FUNCTION public.rpc_finance_log_report_generation(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_finance_log_report_generation(JSONB) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_log_report_generation(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finance_log_report_generation(JSONB) TO service_role;
