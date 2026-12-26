-- Migration: 20270606000000_fix_revenue_breakdown_deductions_and_reconciliation.sql
-- Purpose:
--   1. Fix v_total_deductions in rpc_finance_get_revenue_breakdown() so it includes
--      gateway charges included in grossCollectionsInclGateway (v_gw_on_reg),
--      settlement-level gateway fees deducted (v_gw_on_stl), and applied revenue
--      deduction adjustments — guaranteeing Gross Collected - Deductions = Net Revenue.
--   2. Fix v_explained_diff so v_exp_offline_reg (Manual Cash Registrations outside
--      registrations_2027) and verified electronic/Guardian registrations outside
--      registrations_2027 are included cleanly instead of causing a false
--      "Variance Detected" badge for legitimate venue/manual cash collections.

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

  v_online_base_fee NUMERIC(14,2) := 0;
  v_online_parent_fee NUMERIC(14,2) := 0;
  v_online_reg_net NUMERIC(14,2) := 0;
  v_online_reg_count INT := 0;

  -- Channel splits inside electronic Registration Payment (NO Cash)
  v_pub_online_amt NUMERIC(14,2) := 0;
  v_pub_online_cnt INT := 0;
  v_venue_ps_amt NUMERIC(14,2) := 0;
  v_venue_ps_cnt INT := 0;
  v_venue_bkash_amt NUMERIC(14,2) := 0;
  v_venue_bkash_cnt INT := 0;
  v_venue_bank_amt NUMERIC(14,2) := 0;
  v_venue_bank_cnt INT := 0;

  -- Separate Manual Cash Registration Collection
  v_offline_reg_net NUMERIC(14,2) := 0;
  v_offline_reg_count INT := 0;

  v_don_reg_linked NUMERIC(14,2) := 0;
  v_don_reg_linked_cnt INT := 0;
  v_don_in_both NUMERIC(14,2) := 0;
  v_don_standalone NUMERIC(14,2) := 0;
  v_don_standalone_cnt INT := 0;
  v_don_online_net NUMERIC(14,2) := 0;
  v_don_online_cnt INT := 0;
  v_don_offline_net NUMERIC(14,2) := 0;
  v_don_offline_cnt INT := 0;

  v_other_income_net NUMERIC(14,2) := 0;
  v_other_income_cnt INT := 0;

  v_gw_on_reg NUMERIC(14,2) := 0;
  v_gw_on_reg_cnt INT := 0;
  v_gw_on_stl NUMERIC(14,2) := 0;
  v_gw_total NUMERIC(14,2) := 0;

  v_refund_reg NUMERIC(14,2) := 0;
  v_refund_reg_cnt INT := 0;
  v_refund_don NUMERIC(14,2) := 0;
  v_refund_don_cnt INT := 0;
  v_refund_total NUMERIC(14,2) := 0;
  v_refund_cnt INT := 0;

  v_adj_reg_add NUMERIC(14,2) := 0;
  v_adj_reg_ded NUMERIC(14,2) := 0;
  v_adj_don_add NUMERIC(14,2) := 0;
  v_adj_don_ded NUMERIC(14,2) := 0;
  v_adj_add NUMERIC(14,2) := 0;
  v_adj_ded NUMERIC(14,2) := 0;
  v_adj_net NUMERIC(14,2) := 0;
  v_adj_cnt INT := 0;
  v_applied_adj_ded NUMERIC(14,2) := 0;

  v_excl_internal NUMERIC(14,2) := 0;
  v_excl_opening NUMERIC(14,2) := 0;

  v_legacy_reg_portal_total NUMERIC(14,2) := 0;
  v_legacy_cash_in_r NUMERIC(14,2) := 0;
  v_legacy_paid_count INT := 0;
  v_today_verified_count INT := 0;
  v_pending_payments_count INT := 0;
  v_pending_payments_amount NUMERIC(14,2) := 0;
  v_failed_payments_count INT := 0;

  v_eff_reg_total NUMERIC(14,2) := 0;
  v_eff_don_total NUMERIC(14,2) := 0;
  v_gross_excl_gw NUMERIC(14,2) := 0;
  v_gross_incl_gw NUMERIC(14,2) := 0;
  v_total_deductions NUMERIC(14,2) := 0;
  v_net_verified_revenue NUMERIC(14,2) := 0;

  v_diff_total NUMERIC(14,2) := 0;
  v_exp_standalone_don NUMERIC(14,2) := 0;
  v_exp_offline_don NUMERIC(14,2) := 0;
  v_exp_offline_reg NUMERIC(14,2) := 0;
  v_exp_online_outside_reg NUMERIC(14,2) := 0;
  v_exp_other_income NUMERIC(14,2) := 0;
  v_exp_gw_in_legacy NUMERIC(14,2) := 0;
  v_exp_mode_adj_diff NUMERIC(14,2) := 0;
  v_explained_diff NUMERIC(14,2) := 0;
  v_unresolved_diff NUMERIC(14,2) := 0;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  v_metrics := public.fn_finance_compute_metrics();

  v_mode := COALESCE(v_metrics->>'operatingMode', 'HYBRID');
  v_m_reg := COALESCE(v_metrics->'perMetricModes'->>'REGISTRATION_COLLECTION', v_mode);
  v_m_don := COALESCE(v_metrics->'perMetricModes'->>'DONATION_COLLECTION', v_mode);

  -- 1. Electronic & Verified Bank Registration Payment (EXCLUDES Hand Cash!)
  SELECT
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider <> 'MANUAL_CASH' AND NOT (resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = false)), 0),
    COUNT(*) FILTER (WHERE resolved_provider <> 'MANUAL_CASH' AND NOT (resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = false))::int,
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION' AND registration_source <> 'manual_venue' AND is_manual_registration = false), 0),
    COUNT(*) FILTER (WHERE resolved_provider = 'PAYSTATION' AND registration_source <> 'manual_venue' AND is_manual_registration = false)::int,
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION' AND (registration_source = 'manual_venue' OR is_manual_registration = true)), 0),
    COUNT(*) FILTER (WHERE resolved_provider = 'PAYSTATION' AND (registration_source = 'manual_venue' OR is_manual_registration = true))::int,
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BKASH'), 0),
    COUNT(*) FILTER (WHERE resolved_provider = 'MANUAL_BKASH')::int,
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true), 0),
    COUNT(*) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true)::int
  INTO
    v_online_reg_net, v_online_reg_count,
    v_pub_online_amt, v_pub_online_cnt,
    v_venue_ps_amt, v_venue_ps_cnt,
    v_venue_bkash_amt, v_venue_bkash_cnt,
    v_venue_bank_amt, v_venue_bank_cnt
  FROM public.v_finance_authoritative_reg_collections;

  -- Electronic/Guardian collections approved outside registrations_2027 (e.g., Guardian table or unpromoted manual electronic)
  SELECT COALESCE(SUM(v.principal_amount), 0)
  INTO v_exp_online_outside_reg
  FROM public.v_finance_authoritative_reg_collections v
  WHERE v.resolved_provider <> 'MANUAL_CASH'
    AND NOT (v.resolved_provider = 'MANUAL_BANK' AND v.bank_receipt_verified = false)
    AND NOT EXISTS (
      SELECT 1 FROM public.registrations_2027 r
      WHERE r.id = v.id
        AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
    );

  SELECT
    COALESCE(SUM(COALESCE(r.registration_fee, 0)) FILTER (
      WHERE lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) NOT IN ('MANUAL_CASH', 'HAND_CASH')
    ), 0),
    COALESCE(SUM(COALESCE(r.parent_fee, 0)) FILTER (
      WHERE lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) NOT IN ('MANUAL_CASH', 'HAND_CASH')
    ), 0),
    COALESCE(SUM(COALESCE(r.gateway_charge, 0)) FILTER (
      WHERE upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) = 'PAYSTATION'
        AND lower(trim(COALESCE(r.payment_method, ''))) NOT IN ('cash', 'bank_transfer', 'bank transfer')
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.gateway_charge, 0) > 0
        AND upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) = 'PAYSTATION'
    )::int,
    COALESCE(SUM(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0)) FILTER (
      WHERE lower(trim(COALESCE(r.payment_method, ''))) = 'cash'
         OR upper(trim(COALESCE(r.gateway_provider, ''))) IN ('MANUAL_CASH', 'HAND_CASH')
    ), 0)
  INTO v_online_base_fee, v_online_parent_fee, v_gw_on_reg, v_gw_on_reg_cnt, v_legacy_cash_in_r
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production';

  -- 2. Separate Manual Registration Hand Cash Collection (HCS + any unposted historical cash)
  SELECT COALESCE(SUM(hc.registration_amount), 0), COUNT(*)::int
  INTO v_offline_reg_net, v_offline_reg_count
  FROM public.finance_hand_cash_collections hc
  WHERE hc.status = 'VERIFIED'
    AND hc.registration_amount > 0;

  -- Add any unposted approved cash reg not yet in HCS
  v_offline_reg_net := v_offline_reg_net + COALESCE((
    SELECT SUM(v.principal_amount)
    FROM public.v_finance_authoritative_reg_collections v
    WHERE v.resolved_provider = 'MANUAL_CASH'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_hand_cash_collections hc
        WHERE hc.status = 'VERIFIED'
          AND (hc.manual_registration_id = v.dedup_key OR upper(COALESCE(hc.registration_id, '')) = upper(v.registration_number))
      )
  ), 0);

  v_offline_reg_count := v_offline_reg_count + COALESCE((
    SELECT COUNT(*)::int
    FROM public.v_finance_authoritative_reg_collections v
    WHERE v.resolved_provider = 'MANUAL_CASH'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_hand_cash_collections hc
        WHERE hc.status = 'VERIFIED'
          AND (hc.manual_registration_id = v.dedup_key OR upper(COALESCE(hc.registration_id, '')) = upper(v.registration_number))
      )
  ), 0);

  -- 3. Donations
  SELECT
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (SELECT 1 FROM public.donations d WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid')
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (SELECT 1 FROM public.donations d WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid')
    )::int,
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND EXISTS (SELECT 1 FROM public.donations d WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid')
    ), 0)
  INTO v_don_reg_linked, v_don_reg_linked_cnt, v_don_in_both
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production';

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) <> 'cash' AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'), 0),
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) <> 'cash' AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH')::int,
    COALESCE(SUM(amount) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) = 'cash' OR COALESCE(gateway_provider, '') = 'HAND_CASH'), 0),
    COUNT(*) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) = 'cash' OR COALESCE(gateway_provider, '') = 'HAND_CASH')::int
  INTO v_don_standalone, v_don_standalone_cnt, v_don_offline_net, v_don_offline_cnt
  FROM public.donations
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
    AND COALESCE(gateway_environment, 'production') = 'production';

  v_don_online_net := v_don_reg_linked + v_don_standalone;
  v_don_online_cnt := v_don_reg_linked_cnt + v_don_standalone_cnt;

  -- 4. Other Verified Income (strictly excludes Hand Cash Collection linked receipts!)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL AND manual_registration_id IS NULL), 0),
    COUNT(*) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL AND manual_registration_id IS NULL)::int,
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type IN ('CASH_TO_BANK', 'BANK_TO_CASH')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'OPENING_BALANCE'), 0)
  INTO v_other_income_net, v_other_income_cnt, v_excl_internal, v_excl_opening
  FROM public.finance_cash_transactions;

  v_excl_opening := v_excl_opening + COALESCE((v_metrics->>'openingBankBalance')::numeric, 0) + COALESCE((v_metrics->>'openingCashBalance')::numeric, 0);

  SELECT COALESCE(SUM(COALESCE(gateway_fee_deducted, 0)), 0)
  INTO v_gw_on_stl
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED';

  v_gw_total := v_gw_on_reg + v_gw_on_stl;

  SELECT COALESCE(SUM(COALESCE(total_paid, 0)), 0), COUNT(*)::int
  INTO v_refund_reg, v_refund_reg_cnt
  FROM public.registrations_2027
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded'
    AND COALESCE(gateway_environment, 'production') = 'production';

  SELECT COALESCE(SUM(COALESCE(amount, 0)), 0), COUNT(*)::int
  INTO v_refund_don, v_refund_don_cnt
  FROM public.donations
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'refunded'
    AND COALESCE(gateway_environment, 'production') = 'production';

  v_refund_total := v_refund_reg + v_refund_don;
  v_refund_cnt := v_refund_reg_cnt + v_refund_don_cnt;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COUNT(*) FILTER (WHERE target_metric IN ('REGISTRATION_COLLECTION', 'DONATION_COLLECTION'))::int
  INTO v_adj_reg_add, v_adj_reg_ded, v_adj_don_add, v_adj_don_ded, v_adj_cnt
  FROM public.finance_adjustments
  WHERE approval_status = 'APPROVED';

  v_adj_add := v_adj_reg_add + v_adj_don_add;
  v_adj_ded := v_adj_reg_ded + v_adj_don_ded;
  v_adj_net := v_adj_add - v_adj_ded;

  SELECT
    COALESCE(SUM(COALESCE(r.total_paid, 0)), 0),
    COUNT(*)::int,
    COUNT(*) FILTER (WHERE (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date = (NOW() AT TIME ZONE 'Asia/Dhaka')::date)::int
  INTO v_legacy_reg_portal_total, v_legacy_paid_count, v_today_verified_count
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production';

  SELECT
    COUNT(*) FILTER (WHERE status = 'pending' AND COALESCE(is_deleted, false) = false AND lower(trim(COALESCE(gateway_status, ''))) NOT IN ('failed', 'cancelled', 'expired', 'initiation_failed'))::int,
    COALESCE(SUM(amount) FILTER (WHERE status = 'pending' AND COALESCE(is_deleted, false) = false AND lower(trim(COALESCE(gateway_status, ''))) NOT IN ('failed', 'cancelled', 'expired', 'initiation_failed')), 0),
    COUNT(*) FILTER (WHERE COALESCE(is_deleted, false) = false AND (status = 'failed' OR lower(trim(COALESCE(gateway_status, ''))) IN ('failed', 'cancelled', 'expired', 'initiation_failed')))::int
  INTO v_pending_payments_count, v_pending_payments_amount, v_failed_payments_count
  FROM public.pending_orders
  WHERE COALESCE(gateway_environment, 'production') = 'production';

  v_eff_reg_total := v_online_reg_net + v_offline_reg_net;
  v_eff_don_total := v_don_online_net + v_don_offline_net;

  v_applied_adj_ded :=
    (CASE WHEN v_m_reg = 'AUTO_SYNC' THEN 0 ELSE v_adj_reg_ded END)
    + (CASE WHEN v_m_don = 'AUTO_SYNC' THEN 0 ELSE v_adj_don_ded END);

  v_gross_excl_gw :=
    (CASE v_m_reg
      WHEN 'AUTO_SYNC' THEN v_eff_reg_total
      WHEN 'MANUAL_ADJUSTMENT' THEN v_adj_reg_add
      ELSE (v_eff_reg_total + v_adj_reg_add)
    END)
    + (CASE v_m_don
      WHEN 'AUTO_SYNC' THEN v_eff_don_total
      WHEN 'MANUAL_ADJUSTMENT' THEN v_adj_don_add
      ELSE (v_eff_don_total + v_adj_don_add)
    END)
    + v_other_income_net;

  v_gross_incl_gw := v_gross_excl_gw + v_gw_on_reg;
  v_total_deductions := v_gw_on_reg + v_gw_on_stl + v_applied_adj_ded;

  v_net_verified_revenue :=
    (CASE v_m_reg
      WHEN 'AUTO_SYNC' THEN v_eff_reg_total
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
      ELSE (v_eff_reg_total + v_adj_reg_add - v_adj_reg_ded)
    END)
    + (CASE v_m_don
      WHEN 'AUTO_SYNC' THEN v_eff_don_total
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
      ELSE (v_eff_don_total + v_adj_don_add - v_adj_don_ded)
    END)
    + v_other_income_net
    - v_gw_on_stl;

  v_diff_total := v_net_verified_revenue - v_legacy_reg_portal_total;
  v_exp_standalone_don := v_don_standalone - v_don_in_both;
  v_exp_offline_don := v_don_offline_net;
  v_exp_offline_reg := v_offline_reg_net - v_legacy_cash_in_r;
  v_exp_other_income := v_other_income_net;
  v_exp_gw_in_legacy := -v_gw_on_reg;
  v_exp_mode_adj_diff :=
    v_net_verified_revenue
    - (v_online_reg_net + v_offline_reg_net + v_don_reg_linked + v_don_standalone + v_don_offline_net + v_other_income_net - v_gw_on_stl);
  v_explained_diff :=
    v_exp_standalone_don
    + v_exp_offline_don
    + v_exp_offline_reg
    + v_exp_online_outside_reg
    + v_exp_other_income
    + v_exp_gw_in_legacy
    - v_gw_on_stl
    + v_exp_mode_adj_diff;
  v_unresolved_diff := v_diff_total - v_explained_diff;

  RETURN jsonb_build_object(
    'success', true,
    'operatingMode', v_mode,
    'registrationMode', v_m_reg,
    'donationMode', v_m_don,
    'computedAt', NOW(),
    'netVerifiedRevenue', v_net_verified_revenue,
    'grossCollectionsExclGateway', v_gross_excl_gw,
    'grossCollectionsInclGateway', v_gross_incl_gw,
    'totalDeductions', v_total_deductions,
    -- Registration Payment (Electronic & Verified Bank ONLY — excludes Hand Cash!)
    'onlineRegistration', jsonb_build_object(
      'baseFee', v_online_base_fee,
      'parentFee', v_online_parent_fee,
      'net', v_online_reg_net,
      'count', v_online_reg_count,
      'publicOnline', jsonb_build_object('net', v_pub_online_amt, 'count', v_pub_online_cnt),
      'venuePaystation', jsonb_build_object('net', v_venue_ps_amt, 'count', v_venue_ps_cnt),
      'venueDirectBkash', jsonb_build_object('net', v_venue_bkash_amt, 'count', v_venue_bkash_cnt),
      'venueVerifiedBank', jsonb_build_object('net', v_venue_bank_amt, 'count', v_venue_bank_cnt)
    ),
    -- Separate Manual Registration Hand Cash Collection
    'offlineRegistration', jsonb_build_object(
      'net', v_offline_reg_net,
      'count', v_offline_reg_count
    ),
    'manualRegistrationCollection', jsonb_build_object(
      'net', v_offline_reg_net,
      'count', v_offline_reg_count
    ),
    'onlineDonation', jsonb_build_object(
      'regLinked', v_don_reg_linked,
      'regLinkedCount', v_don_reg_linked_cnt,
      'standalone', v_don_standalone,
      'standaloneCount', v_don_standalone_cnt,
      'net', v_don_online_net,
      'count', v_don_online_cnt
    ),
    'offlineDonation', jsonb_build_object(
      'net', v_don_offline_net,
      'count', v_don_offline_cnt
    ),
    'otherVerifiedIncome', jsonb_build_object(
      'net', v_other_income_net,
      'count', v_other_income_cnt
    ),
    'gatewayCharges', jsonb_build_object(
      'onRegistrations', v_gw_on_reg,
      'onRegistrationsCount', v_gw_on_reg_cnt,
      'onSettlements', v_gw_on_stl,
      'total', v_gw_total
    ),
    'refunds', jsonb_build_object(
      'registrations', v_refund_reg,
      'registrationsCount', v_refund_reg_cnt,
      'donations', v_refund_don,
      'donationsCount', v_refund_don_cnt,
      'total', v_refund_total,
      'count', v_refund_cnt
    ),
    'adjustments', jsonb_build_object(
      'regAdditions', v_adj_reg_add,
      'regDeductions', v_adj_reg_ded,
      'donAdditions', v_adj_don_add,
      'donDeductions', v_adj_don_ded,
      'additions', v_adj_add,
      'deductions', v_adj_ded,
      'net', v_adj_net,
      'count', v_adj_cnt
    ),
    'excluded', jsonb_build_object(
      'internalTransfers', v_excl_internal,
      'openingBalances', v_excl_opening
    ),
    'paymentManagement', jsonb_build_object(
      'legacyRegPortalTotalPaid', v_legacy_reg_portal_total,
      'paidRegistrationsCount', v_legacy_paid_count,
      'todayVerifiedCount', v_today_verified_count,
      'pendingPaymentsCount', v_pending_payments_count,
      'pendingPaymentsAmount', v_pending_payments_amount,
      'failedPaymentsCount', v_failed_payments_count
    ),
    'reconciliation', jsonb_build_object(
      'legacyRegPortalTotalPaid', v_legacy_reg_portal_total,
      'netVerifiedRevenue', v_net_verified_revenue,
      'differenceTotal', v_diff_total,
      'plusStandaloneOnlineDonations', v_exp_standalone_don,
      'plusOfflineDonations', v_exp_offline_don,
      'plusOfflineRegistrationsDiff', v_exp_offline_reg,
      'plusOutsidePortalElectronicDiff', v_exp_online_outside_reg,
      'plusOtherVerifiedIncome', v_exp_other_income,
      'lessGatewayChargesInLegacy', v_exp_gw_in_legacy,
      'lessSettlementGatewayFees', -v_gw_on_stl,
      'plusOperatingModeAndAdjDiff', v_exp_mode_adj_diff,
      'explainedDifference', v_explained_diff,
      'unresolvedDifference', v_unresolved_diff,
      'isFullyReconciled', ABS(v_unresolved_diff) <= 0.01
    ),
    'separateBalances', jsonb_build_object(
      'availableCashBalance', COALESCE((v_metrics->>'availableCashBalance')::numeric, 0),
      'availableBankBalance', COALESCE((v_metrics->>'availableBankBalance')::numeric, 0),
      'totalAvailableBalance', COALESCE((v_metrics->>'totalAvailableBalance')::numeric, 0),
      'pendingGatewaySettlement', COALESCE((v_metrics->>'pendingSettlement')::numeric, 0),
      'directBkashWalletBalance', COALESCE((v_metrics->>'directBkashWalletBalance')::numeric, 0),
      'venueUnverifiedBankReg', COALESCE((v_metrics->>'venueUnverifiedBankReg')::numeric, 0),
      'totalBankSettlement', COALESCE((v_metrics->>'totalBankSettlement')::numeric, 0),
      'totalApprovedExpenses', COALESCE((v_metrics->>'totalApprovedExpenses')::numeric, 0)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_revenue_breakdown() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_revenue_breakdown() TO authenticated, service_role;
