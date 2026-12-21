-- =============================================================================
-- Migration: 20270523000000_revenue_collection_breakdown_rpc.sql
-- Purpose  : Strictly READ-ONLY, backward-compatible reporting RPCs for
--            Super Admin "Total Revenue & Collection Breakdown" and
--            authoritative reconciliation against legacy Payment Management.
-- Safety   : ZERO table changes, ZERO data mutations, ZERO changes to existing
--            functions, triggers, RLS policies, registration, payment, IPN,
--            or donation flows.
-- Rollback : DROP FUNCTION IF EXISTS public.rpc_finance_get_revenue_source_details(TEXT, INT, INT);
--            DROP FUNCTION IF EXISTS public.rpc_finance_get_revenue_breakdown();
-- =============================================================================

CREATE OR REPLACE FUNCTION public.rpc_finance_get_revenue_breakdown()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_metrics JSONB;
  v_mode TEXT;
  v_m_reg TEXT;
  v_m_don TEXT;

  -- Authoritative Registration Breakdown (production, paid, approved)
  v_online_reg_base NUMERIC(14,2) := 0;
  v_online_reg_parent NUMERIC(14,2) := 0;
  v_online_reg_count INT := 0;
  v_online_don_reg_linked NUMERIC(14,2) := 0;
  v_online_don_reg_linked_count INT := 0;
  v_reg_gateway_charges NUMERIC(14,2) := 0;
  v_reg_gateway_charges_count INT := 0;

  -- Legacy Payment Management scope (SUM(r.total_paid) across paid production approved regs)
  v_legacy_reg_scope_total NUMERIC(14,2) := 0;
  v_legacy_reg_scope_count INT := 0;
  v_legacy_hand_cash_reg_total NUMERIC(14,2) := 0;
  v_today_dhaka DATE;
  v_today_payments_count INT := 0;
  v_pending_payments_count INT := 0;
  v_pending_payments_amount NUMERIC(14,2) := 0;
  v_failed_payments_count INT := 0;

  -- Hand Cash Registration
  v_offline_reg_total NUMERIC(14,2) := 0;
  v_offline_reg_count INT := 0;

  -- Donations Breakdown (production, paid)
  v_online_don_standalone NUMERIC(14,2) := 0;
  v_online_don_standalone_count INT := 0;
  v_offline_don_total NUMERIC(14,2) := 0;
  v_offline_don_count INT := 0;

  -- Other Verified Income (strictly excludes hand cash links, opening balances, internal transfers)
  v_other_income NUMERIC(14,2) := 0;
  v_other_income_count INT := 0;

  -- Strictly Excluded Non-Revenue Items (shown transparently)
  v_internal_transfers_excluded NUMERIC(14,2) := 0;
  v_opening_balances_excluded NUMERIC(14,2) := 0;

  -- Gateway charges deducted on settlements (if separately logged)
  v_settlement_gw_fees NUMERIC(14,2) := 0;

  -- Refunds (production, payment_status = 'refunded' — already excluded from paid totals)
  v_refunds_reg NUMERIC(14,2) := 0;
  v_refunds_reg_count INT := 0;
  v_refunds_don NUMERIC(14,2) := 0;
  v_refunds_don_count INT := 0;
  v_refunds_total NUMERIC(14,2) := 0;
  v_refunds_count INT := 0;

  -- Approved Revenue Adjustments (from fn_finance_compute_metrics breakdown)
  v_adj_reg_add NUMERIC(14,2) := 0;
  v_adj_reg_ded NUMERIC(14,2) := 0;
  v_adj_don_add NUMERIC(14,2) := 0;
  v_adj_don_ded NUMERIC(14,2) := 0;
  v_adj_count INT := 0;
  v_adj_add_total NUMERIC(14,2) := 0;
  v_adj_ded_total NUMERIC(14,2) := 0;
  v_adj_net NUMERIC(14,2) := 0;

  -- Reconciled Totals (exact NUMERIC(14,2))
  v_online_reg_net NUMERIC(14,2) := 0;
  v_online_don_net NUMERIC(14,2) := 0;
  v_eff_reg NUMERIC(14,2) := 0;
  v_eff_don NUMERIC(14,2) := 0;
  v_gross_excl_gw NUMERIC(14,2) := 0;
  v_gross_incl_gw NUMERIC(14,2) := 0;
  v_total_deductions NUMERIC(14,2) := 0;
  v_net_verified_revenue NUMERIC(14,2) := 0;

  -- Reconciliation Bridge vs Legacy Payment Management scope (SUM(r.total_paid))
  v_diff_from_legacy NUMERIC(14,2) := 0;
  v_mode_diff NUMERIC(14,2) := 0;
  v_explained_diff NUMERIC(14,2) := 0;
  v_unresolved_diff NUMERIC(14,2) := 0;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  -- Reuse authoritative shared server-side calculation
  v_metrics := public.fn_finance_compute_metrics();
  v_mode := COALESCE(v_metrics->>'operatingMode', 'HYBRID');
  v_m_reg := COALESCE(v_metrics->'breakdown'->'registrationCollection'->>'mode', v_mode);
  v_m_don := COALESCE(v_metrics->'breakdown'->'donationCollection'->>'mode', v_mode);

  v_today_dhaka := (NOW() AT TIME ZONE 'Asia/Dhaka')::date;

  -- 1. Registrations breakdown (exact mirror of fn_finance_compute_metrics dedup rules)
  SELECT
    COALESCE(SUM(COALESCE(r.registration_fee, 0)) FILTER (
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
    COALESCE(SUM(COALESCE(r.parent_fee, 0)) FILTER (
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
    COUNT(*) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id
            AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0
            AND hc.marked_registration_paid = true
        )
    )::int,
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id
            AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id
            AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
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
    )::int,
    COALESCE(SUM(COALESCE(r.total_paid, 0)), 0),
    COUNT(*)::int,
    COALESCE(SUM(COALESCE(r.total_paid, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') = 'HAND_CASH'
         OR lower(trim(COALESCE(r.payment_method, ''))) = 'cash'
         OR EXISTS (
           SELECT 1 FROM public.finance_hand_cash_collections hc
           WHERE hc.registration_id = r.id
             AND hc.status = 'VERIFIED'
             AND hc.registration_amount > 0
             AND hc.marked_registration_paid = true
         )
    ), 0),
    COUNT(*) FILTER (
      WHERE (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date = v_today_dhaka
    )::int
  INTO
    v_online_reg_base,
    v_online_reg_parent,
    v_online_reg_count,
    v_online_don_reg_linked,
    v_online_don_reg_linked_count,
    v_reg_gateway_charges,
    v_reg_gateway_charges_count,
    v_legacy_reg_scope_total,
    v_legacy_reg_scope_count,
    v_legacy_hand_cash_reg_total,
    v_today_payments_count
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (
      COALESCE(r.is_manual_registration, false) = false
      OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved'
    );

  -- Pending / Failed / Refunded registrations (production)
  SELECT
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(payment_status, ''))) = 'pending')::int,
    COALESCE(SUM(COALESCE(registration_fee, 0) + COALESCE(parent_fee, 0) + COALESCE(donation_amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'pending'
    ), 0),
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(payment_status, ''))) = 'failed')::int,
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded')::int,
    COALESCE(SUM(COALESCE(total_paid, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded'
    ), 0)
  INTO
    v_pending_payments_count,
    v_pending_payments_amount,
    v_failed_payments_count,
    v_refunds_reg_count,
    v_refunds_reg
  FROM public.registrations_2027
  WHERE COALESCE(gateway_environment, 'production') = 'production';

  -- 2. Verified Hand Cash Registrations
  SELECT
    COALESCE(SUM(registration_amount), 0),
    COUNT(*)::int
  INTO v_offline_reg_total, v_offline_reg_count
  FROM public.finance_hand_cash_collections
  WHERE status = 'VERIFIED'
    AND registration_amount > 0;

  -- 3. Donations (production, paid vs refunded)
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
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded'
    ), 0),
    COUNT(*) FILTER (
      WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded'
    )::int
  INTO
    v_online_don_standalone,
    v_online_don_standalone_count,
    v_offline_don_total,
    v_offline_don_count,
    v_refunds_don,
    v_refunds_don_count
  FROM public.donations
  WHERE COALESCE(gateway_environment, 'production') = 'production';

  -- 4. Other Verified Income (non-hand-cash CASH_RECEIVED only; excludes transfers & opening balances)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL), 0),
    COUNT(*) FILTER (WHERE transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL)::int,
    COALESCE(SUM(amount) FILTER (WHERE transaction_type IN ('BANK_TO_CASH', 'CASH_TO_BANK')), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'OPENING_BALANCE'), 0)
  INTO
    v_other_income,
    v_other_income_count,
    v_internal_transfers_excluded,
    v_opening_balances_excluded
  FROM public.finance_cash_transactions
  WHERE status = 'VERIFIED';

  v_opening_balances_excluded :=
    v_opening_balances_excluded
    + COALESCE((v_metrics->>'openingBankBalance')::numeric, 0)
    + COALESCE((v_metrics->>'openingCashBalance')::numeric, 0);

  -- 5. Settlement gateway fees deducted
  SELECT COALESCE(SUM(COALESCE(gateway_fee_deducted, 0)), 0)
  INTO v_settlement_gw_fees
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED';

  -- 6. Approved Revenue Adjustments
  v_adj_reg_add := COALESCE((v_metrics->'breakdown'->'registrationCollection'->>'additions')::numeric, 0);
  v_adj_reg_ded := COALESCE((v_metrics->'breakdown'->'registrationCollection'->>'deductions')::numeric, 0);
  v_adj_don_add := COALESCE((v_metrics->'breakdown'->'donationCollection'->>'additions')::numeric, 0);
  v_adj_don_ded := COALESCE((v_metrics->'breakdown'->'donationCollection'->>'deductions')::numeric, 0);

  SELECT COUNT(*)::int
  INTO v_adj_count
  FROM public.finance_adjustments
  WHERE approval_status = 'APPROVED'
    AND target_metric IN ('REGISTRATION_COLLECTION', 'DONATION_COLLECTION');

  v_adj_add_total := v_adj_reg_add + v_adj_don_add;
  v_adj_ded_total := v_adj_reg_ded + v_adj_don_ded;
  v_adj_net := v_adj_add_total - v_adj_ded_total;

  v_refunds_total := v_refunds_reg + v_refunds_don;
  v_refunds_count := v_refunds_reg_count + v_refunds_don_count;

  -- 7. Effective Totals
  v_online_reg_net := v_online_reg_base + v_online_reg_parent;
  v_online_don_net := v_online_don_reg_linked + v_online_don_standalone;
  v_eff_reg := COALESCE((v_metrics->>'totalRegistrationCollection')::numeric, v_online_reg_net + v_offline_reg_total);
  v_eff_don := COALESCE((v_metrics->>'totalDonationCollection')::numeric, v_online_don_net + v_offline_don_total);

  -- Gross collections (before deductions & excl/incl payer-paid gateway charges)
  v_gross_excl_gw :=
    v_online_reg_net
    + v_offline_reg_total
    + v_online_don_net
    + v_offline_don_total
    + v_other_income
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE v_adj_add_total END);

  v_gross_incl_gw := v_gross_excl_gw + v_reg_gateway_charges;
  v_total_deductions := v_reg_gateway_charges + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE v_adj_ded_total END);

  -- Authoritative Unified Net Revenue (reusing fn_finance_compute_metrics effective reg + don + other verified income)
  v_net_verified_revenue := v_eff_reg + v_eff_don + v_other_income;

  -- 8. Exact Reconciliation Bridge: Net Verified Revenue vs Legacy Registration Portal total_paid
  v_diff_from_legacy := v_net_verified_revenue - v_legacy_reg_scope_total;

  v_mode_diff :=
    (v_eff_reg - (v_online_reg_net + v_offline_reg_total))
    + (v_eff_don - (v_online_don_net + v_offline_don_total));

  -- Explain every structural difference between Unified Net Revenue and SUM(r.total_paid)
  v_explained_diff :=
    v_online_don_standalone
    + v_offline_don_total
    + (v_offline_reg_total - v_legacy_hand_cash_reg_total)
    + v_other_income
    - v_reg_gateway_charges
    + v_mode_diff;

  v_unresolved_diff := v_diff_from_legacy - v_explained_diff;

  RETURN jsonb_build_object(
    'success', true,
    'operatingMode', v_mode,
    'registrationMode', v_m_reg,
    'donationMode', v_m_don,
    'computedAt', NOW(),
    -- Headline totals (identical source for Payment Management & Central Financial Overview)
    'netVerifiedRevenue', v_net_verified_revenue,
    'grossCollectionsExclGateway', v_gross_excl_gw,
    'grossCollectionsInclGateway', v_gross_incl_gw,
    'totalDeductions', v_total_deductions,
    -- Source-wise breakdown
    'onlineRegistration', jsonb_build_object(
      'baseFee', v_online_reg_base,
      'parentFee', v_online_reg_parent,
      'net', v_online_reg_net,
      'count', v_online_reg_count
    ),
    'offlineRegistration', jsonb_build_object(
      'net', v_offline_reg_total,
      'count', v_offline_reg_count
    ),
    'onlineDonation', jsonb_build_object(
      'regLinked', v_online_don_reg_linked,
      'regLinkedCount', v_online_don_reg_linked_count,
      'standalone', v_online_don_standalone,
      'standaloneCount', v_online_don_standalone_count,
      'net', v_online_don_net,
      'count', v_online_don_reg_linked_count + v_online_don_standalone_count
    ),
    'offlineDonation', jsonb_build_object(
      'net', v_offline_don_total,
      'count', v_offline_don_count
    ),
    'otherVerifiedIncome', jsonb_build_object(
      'net', v_other_income,
      'count', v_other_income_count
    ),
    'gatewayCharges', jsonb_build_object(
      'onRegistrations', v_reg_gateway_charges,
      'onRegistrationsCount', v_reg_gateway_charges_count,
      'onSettlements', v_settlement_gw_fees,
      'total', v_reg_gateway_charges + v_settlement_gw_fees
    ),
    'refunds', jsonb_build_object(
      'registrations', v_refunds_reg,
      'registrationsCount', v_refunds_reg_count,
      'donations', v_refunds_don,
      'donationsCount', v_refunds_don_count,
      'total', v_refunds_total,
      'count', v_refunds_count
    ),
    'adjustments', jsonb_build_object(
      'regAdditions', v_adj_reg_add,
      'regDeductions', v_adj_reg_ded,
      'donAdditions', v_adj_don_add,
      'donDeductions', v_adj_don_ded,
      'additions', v_adj_add_total,
      'deductions', v_adj_ded_total,
      'net', v_adj_net,
      'count', v_adj_count
    ),
    -- Strictly excluded non-revenue items
    'excluded', jsonb_build_object(
      'internalTransfers', v_internal_transfers_excluded,
      'openingBalances', v_opening_balances_excluded
    ),
    -- Legacy Payment Management scope & operational stats
    'paymentManagement', jsonb_build_object(
      'legacyRegPortalTotalPaid', v_legacy_reg_scope_total,
      'paidRegistrationsCount', v_legacy_reg_scope_count,
      'todayVerifiedCount', v_today_payments_count,
      'pendingPaymentsCount', v_pending_payments_count,
      'pendingPaymentsAmount', v_pending_payments_amount,
      'failedPaymentsCount', v_failed_payments_count
    ),
    -- Transparent reconciliation bridge (never invents entries or forces zero)
    'reconciliation', jsonb_build_object(
      'legacyRegPortalTotalPaid', v_legacy_reg_scope_total,
      'netVerifiedRevenue', v_net_verified_revenue,
      'differenceTotal', v_diff_from_legacy,
      'plusStandaloneOnlineDonations', v_online_don_standalone,
      'plusOfflineDonations', v_offline_don_total,
      'plusOfflineRegistrationsDiff', v_offline_reg_total - v_legacy_hand_cash_reg_total,
      'plusOtherVerifiedIncome', v_other_income,
      'lessGatewayChargesInLegacy', -v_reg_gateway_charges,
      'plusOperatingModeAndAdjDiff', v_mode_diff,
      'explainedDifference', v_explained_diff,
      'unresolvedDifference', v_unresolved_diff,
      'isFullyReconciled', ABS(v_unresolved_diff) <= 0.005
    ),
    -- Separate non-revenue ledger snapshot (strictly NOT mixed into revenue)
    'separateBalances', jsonb_build_object(
      'availableCashBalance', COALESCE((v_metrics->>'availableCashBalance')::numeric, 0),
      'availableBankBalance', COALESCE((v_metrics->>'availableBankBalance')::numeric, 0),
      'totalAvailableBalance', COALESCE((v_metrics->>'totalAvailableBalance')::numeric, 0),
      'pendingGatewaySettlement', COALESCE((v_metrics->>'pendingSettlement')::numeric, 0),
      'totalBankSettlement', COALESCE((v_metrics->>'totalBankSettlement')::numeric, 0),
      'totalApprovedExpenses', COALESCE((v_metrics->>'totalApprovedExpenses')::numeric, 0)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_finance_get_revenue_source_details(
  p_source TEXT,
  p_limit INT DEFAULT 25,
  p_offset INT DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_src TEXT := UPPER(trim(COALESCE(p_source, '')));
  v_lim INT := GREATEST(1, LEAST(COALESCE(p_limit, 25), 100));
  v_off INT := GREATEST(0, COALESCE(p_offset, 0));
  v_total INT := 0;
  v_items JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_src = 'ONLINE_REGISTRATION' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.registrations_2027 r
    WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
      AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
      AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_hand_cash_collections hc
        WHERE hc.registration_id = r.id
          AND hc.status = 'VERIFIED'
          AND hc.registration_amount > 0
          AND hc.marked_registration_paid = true
      );

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', r.id,
        'date', to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'),
        'label', r.full_name,
        'sublabel', COALESCE(NULLIF(trim(r.passing_year), ''), NULLIF(trim(r.current_class), ''), r.category),
        'method', COALESCE(r.payment_method, 'PAYSTATION'),
        'channel', 'ONLINE',
        'reference', COALESCE(r.transaction_id, r.gateway_invoice_number),
        'baseAmount', COALESCE(r.registration_fee, 0),
        'parentAmount', COALESCE(r.parent_fee, 0),
        'donationAmount', COALESCE(r.donation_amount, 0),
        'gatewayCharge', COALESCE(r.gateway_charge, 0),
        'netAmount', COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0),
        'grossAmount', COALESCE(r.total_paid, 0),
        'status', UPPER(r.payment_status)
      ) AS row_obj
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
        AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id
            AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0
            AND hc.marked_registration_paid = true
        )
      ORDER BY r.registered_at DESC NULLS LAST, r.id DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'OFFLINE_REGISTRATION' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.finance_hand_cash_collections hc
    WHERE hc.status = 'VERIFIED' AND hc.registration_amount > 0;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', hc.receipt_code,
        'date', to_char(hc.collection_date, 'YYYY-MM-DD'),
        'label', hc.payer_name,
        'sublabel', COALESCE(hc.batch_name, hc.registration_id, 'Hand Cash Registration'),
        'method', 'CASH',
        'channel', 'OFFLINE',
        'reference', hc.registration_id,
        'baseAmount', hc.registration_amount,
        'gatewayCharge', 0,
        'netAmount', hc.registration_amount,
        'grossAmount', hc.registration_amount,
        'status', hc.status
      ) AS row_obj
      FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED' AND hc.registration_amount > 0
      ORDER BY hc.collection_date DESC, hc.created_at DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'ONLINE_DONATION' THEN
    WITH combined AS (
      SELECT
        'REG-DON-' || r.id AS id,
        to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        r.registered_at AS sort_at,
        r.full_name AS label,
        'Registration-linked donation (' || r.id || ')' AS sublabel,
        COALESCE(r.payment_method, 'PAYSTATION') AS method,
        COALESCE(r.transaction_id, r.gateway_invoice_number) AS ref_no,
        COALESCE(r.donation_amount, 0)::numeric(14,2) AS amt,
        'PAID' AS st
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
        AND COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id
            AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
      UNION ALL
      SELECT
        d.id,
        to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        d.created_at AS sort_at,
        CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END AS label,
        'Standalone online donation' AS sublabel,
        COALESCE(d.payment_method, 'PAYSTATION') AS method,
        COALESCE(d.transaction_id, d.gateway_invoice_number) AS ref_no,
        COALESCE(d.amount, 0)::numeric(14,2) AS amt,
        UPPER(d.payment_status) AS st
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND lower(trim(COALESCE(d.payment_method, ''))) <> 'cash'
        AND COALESCE(d.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
    )
    SELECT COUNT(*)::int INTO v_total FROM combined;

    WITH combined AS (
      SELECT
        'REG-DON-' || r.id AS id,
        to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        r.registered_at AS sort_at,
        r.full_name AS label,
        'Registration-linked donation (' || r.id || ')' AS sublabel,
        COALESCE(r.payment_method, 'PAYSTATION') AS method,
        COALESCE(r.transaction_id, r.gateway_invoice_number) AS ref_no,
        COALESCE(r.donation_amount, 0)::numeric(14,2) AS amt,
        'PAID' AS st
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
        AND COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id
            AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
      UNION ALL
      SELECT
        d.id,
        to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        d.created_at AS sort_at,
        CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END AS label,
        'Standalone online donation' AS sublabel,
        COALESCE(d.payment_method, 'PAYSTATION') AS method,
        COALESCE(d.transaction_id, d.gateway_invoice_number) AS ref_no,
        COALESCE(d.amount, 0)::numeric(14,2) AS amt,
        UPPER(d.payment_status) AS st
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND lower(trim(COALESCE(d.payment_method, ''))) <> 'cash'
        AND COALESCE(d.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', c.id,
      'date', c.dt,
      'label', c.label,
      'sublabel', c.sublabel,
      'method', c.method,
      'channel', 'ONLINE',
      'reference', c.ref_no,
      'netAmount', c.amt,
      'grossAmount', c.amt,
      'gatewayCharge', 0,
      'status', c.st
    )), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT * FROM combined ORDER BY sort_at DESC NULLS LAST, id DESC LIMIT v_lim OFFSET v_off
    ) c;

  ELSIF v_src = 'OFFLINE_DONATION' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.donations d
    WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND (lower(trim(COALESCE(d.payment_method, ''))) = 'cash' OR COALESCE(d.gateway_provider, '') = 'HAND_CASH');

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', d.id,
        'date', to_char(COALESCE(d.donation_date::timestamptz, d.created_at) AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD'),
        'label', CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END,
        'sublabel', COALESCE(NULLIF(trim(d.purpose), ''), COALESCE(d.batch_name, 'Hand Cash Donation')),
        'method', 'CASH',
        'channel', 'OFFLINE',
        'reference', COALESCE(d.transaction_id, d.gateway_invoice_number),
        'netAmount', COALESCE(d.amount, 0),
        'grossAmount', COALESCE(d.amount, 0),
        'gatewayCharge', 0,
        'status', UPPER(d.payment_status)
      ) AS row_obj
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND (lower(trim(COALESCE(d.payment_method, ''))) = 'cash' OR COALESCE(d.gateway_provider, '') = 'HAND_CASH')
      ORDER BY d.donation_date DESC NULLS LAST, d.created_at DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'OTHER_INCOME' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.finance_cash_transactions t
    WHERE t.status = 'VERIFIED'
      AND t.transaction_type = 'CASH_RECEIVED'
      AND t.hand_cash_collection_id IS NULL;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', t.cash_code,
        'date', to_char(t.transaction_date, 'YYYY-MM-DD'),
        'label', t.description,
        'sublabel', 'Verified non-transfer cash receipt',
        'method', 'CASH',
        'channel', 'OFFLINE',
        'reference', t.reference_no,
        'netAmount', t.amount,
        'grossAmount', t.amount,
        'gatewayCharge', 0,
        'status', t.status
      ) AS row_obj
      FROM public.finance_cash_transactions t
      WHERE t.status = 'VERIFIED'
        AND t.transaction_type = 'CASH_RECEIVED'
        AND t.hand_cash_collection_id IS NULL
      ORDER BY t.transaction_date DESC, t.created_at DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'GATEWAY_CHARGES' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.registrations_2027 r
    WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
      AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
      AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
      AND COALESCE(r.gateway_charge, 0) > 0;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', r.id,
        'date', to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'),
        'label', r.full_name,
        'sublabel', 'Base + Don: ৳' || to_char(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0) + COALESCE(r.donation_amount, 0), 'FM999999990.00'),
        'method', COALESCE(r.payment_method, 'PAYSTATION'),
        'channel', 'ONLINE',
        'reference', COALESCE(r.transaction_id, r.gateway_invoice_number),
        'netAmount', COALESCE(r.gateway_charge, 0),
        'grossAmount', COALESCE(r.total_paid, 0),
        'gatewayCharge', COALESCE(r.gateway_charge, 0),
        'status', 'FEE'
      ) AS row_obj
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
        AND COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND COALESCE(r.gateway_charge, 0) > 0
      ORDER BY r.registered_at DESC NULLS LAST, r.id DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'REFUNDS' THEN
    WITH ref_rows AS (
      SELECT
        r.id,
        to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') AS dt,
        r.registered_at AS sort_at,
        r.full_name AS label,
        'Refunded registration' AS sublabel,
        COALESCE(r.payment_method, 'PAYSTATION') AS method,
        COALESCE(r.transaction_id, r.gateway_invoice_number) AS ref_no,
        COALESCE(r.total_paid, 0)::numeric(14,2) AS amt
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
      UNION ALL
      SELECT
        d.id,
        to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') AS dt,
        d.created_at AS sort_at,
        CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END AS label,
        'Refunded donation' AS sublabel,
        COALESCE(d.payment_method, 'PAYSTATION') AS method,
        COALESCE(d.transaction_id, d.gateway_invoice_number) AS ref_no,
        COALESCE(d.amount, 0)::numeric(14,2) AS amt
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'refunded'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
    )
    SELECT COUNT(*)::int INTO v_total FROM ref_rows;

    WITH ref_rows AS (
      SELECT
        r.id,
        to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') AS dt,
        r.registered_at AS sort_at,
        r.full_name AS label,
        'Refunded registration' AS sublabel,
        COALESCE(r.payment_method, 'PAYSTATION') AS method,
        COALESCE(r.transaction_id, r.gateway_invoice_number) AS ref_no,
        COALESCE(r.total_paid, 0)::numeric(14,2) AS amt
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
      UNION ALL
      SELECT
        d.id,
        to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD') AS dt,
        d.created_at AS sort_at,
        CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END AS label,
        'Refunded donation' AS sublabel,
        COALESCE(d.payment_method, 'PAYSTATION') AS method,
        COALESCE(d.transaction_id, d.gateway_invoice_number) AS ref_no,
        COALESCE(d.amount, 0)::numeric(14,2) AS amt
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'refunded'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', x.id,
      'date', x.dt,
      'label', x.label,
      'sublabel', x.sublabel,
      'method', x.method,
      'channel', 'ONLINE',
      'reference', x.ref_no,
      'netAmount', x.amt,
      'grossAmount', x.amt,
      'gatewayCharge', 0,
      'status', 'REFUNDED'
    )), '[]'::jsonb)
    INTO v_items
    FROM (
      SELECT * FROM ref_rows ORDER BY sort_at DESC NULLS LAST, id DESC LIMIT v_lim OFFSET v_off
    ) x;

  ELSIF v_src = 'ADJUSTMENTS' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.finance_adjustments a
    WHERE a.approval_status = 'APPROVED'
      AND a.target_metric IN ('REGISTRATION_COLLECTION', 'DONATION_COLLECTION');

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', a.adjustment_code,
        'date', to_char(a.effective_date, 'YYYY-MM-DD'),
        'label', a.reason,
        'sublabel', a.target_metric || ' • ' || a.adjustment_type,
        'method', 'ADJUSTMENT',
        'channel', 'OFFLINE',
        'reference', a.approved_by_name,
        'netAmount', CASE WHEN a.adjustment_type = 'DEDUCTION' THEN -a.amount ELSE a.amount END,
        'grossAmount', a.amount,
        'gatewayCharge', 0,
        'status', a.approval_status
      ) AS row_obj
      FROM public.finance_adjustments a
      WHERE a.approval_status = 'APPROVED'
        AND a.target_metric IN ('REGISTRATION_COLLECTION', 'DONATION_COLLECTION')
      ORDER BY a.effective_date DESC, a.created_at DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSE
    RETURN jsonb_build_object('success', false, 'error', 'Unsupported revenue source key: ' || v_src);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'source', v_src,
    'totalCount', v_total,
    'limit', v_lim,
    'offset', v_off,
    'items', v_items
  );
END;
$$;

-- Strict Super Admin-only execute grants (mirroring rpc_finance_get_admin_dashboard)
REVOKE ALL ON FUNCTION public.rpc_finance_get_revenue_breakdown() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_finance_get_revenue_breakdown() FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_revenue_breakdown() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_revenue_breakdown() TO service_role;

REVOKE ALL ON FUNCTION public.rpc_finance_get_revenue_source_details(TEXT, INT, INT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rpc_finance_get_revenue_source_details(TEXT, INT, INT) FROM anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_revenue_source_details(TEXT, INT, INT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_revenue_source_details(TEXT, INT, INT) TO service_role;
