-- ============================================================================
-- Migration: 20270603010000_central_finance_venue_metrics_and_drilldown.sql
-- Purpose:
--   Update Central Finance calculation, revenue breakdown, official report,
--   public transparency, and clickable drill-down RPCs so that:
--     1. Hand Cash from Venue Desk stays strictly SEPARATE as
--        Manual Registration Collection (never added to Main/Online
--        Registration Payment total, never added to Other Income, never
--        added to PayStation Pending Settlement), while automatically increasing
--        Available Cash Balance via verified HCS + CASH_RECEIVED rows.
--     2. Direct bKash is included in Registration Payment (electronic),
--        classified as Venue Direct bKash (not PayStation), and tracked in a
--        separate non-spendable Direct bKash Wallet balance until bank transfer.
--     3. Direct Bank Transfer is never classified as PayStation Settlement;
--        verified bank receipts enter Available Bank Balance explicitly.
--     4. Venue PayStation uses custom principal + separate gateway charge and
--        feeds PayStation Pending Settlement until bank settlement occurs.
--     5. Standalone manual Guardians are counted cleanly without duplication.
--     6. Clickable drill-down RPC `rpc_finance_get_registration_collection_details`
--        returns filtered rows & exact filtered totals.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. DEDUPLICATED AUTHORITATIVE REGISTRATION FINANCIAL VIEW HELPER
--    Emits one row per verified/paid student OR standalone manual guardian.
--    Guarantees custom principal accuracy & zero double-counting.
-- ============================================================================

CREATE OR REPLACE VIEW public.v_finance_authoritative_reg_collections AS
WITH paid_main AS (
  SELECT
    r.id,
    r.id AS registration_number,
    r.full_name AS participant_name,
    r.mobile_number,
    r.category,
    COALESCE(NULLIF(trim(r.registration_type), ''), CASE WHEN COALESCE(r.is_manual_registration, false) THEN 'manual_venue' ELSE 'online' END) AS registration_source,
    COALESCE(r.is_manual_registration, false) AS is_manual_registration,
    NULL::text AS linked_student_reg_id,
    NULL::text AS linked_student_name,
    NULL::text AS linked_student_category,
    ROUND(COALESCE(r.registration_fee, 0) + COALESCE(r.parent_fee, 0), 2) AS principal_amount,
    ROUND(COALESCE(r.gateway_charge, 0), 2) AS gateway_charge,
    ROUND(COALESCE(r.total_paid, 0), 2) AS gross_amount,
    lower(trim(COALESCE(r.payment_method, 'bkash'))) AS payment_method,
    CASE
      WHEN upper(trim(COALESCE(r.gateway_provider, ''))) IN ('MANUAL_CASH', 'HAND_CASH')
        OR lower(trim(COALESCE(r.payment_method, ''))) = 'cash'
        THEN 'MANUAL_CASH'
      WHEN upper(trim(COALESCE(r.gateway_provider, ''))) = 'MANUAL_BKASH'
        OR (COALESCE(r.is_manual_registration, false) AND lower(trim(COALESCE(r.payment_method, ''))) = 'bkash' AND upper(trim(COALESCE(r.gateway_provider, ''))) <> 'PAYSTATION')
        THEN 'MANUAL_BKASH'
      WHEN upper(trim(COALESCE(r.gateway_provider, ''))) = 'MANUAL_BANK'
        OR lower(trim(COALESCE(r.payment_method, ''))) IN ('bank_transfer', 'bank transfer', 'bank')
        THEN 'MANUAL_BANK'
      ELSE 'PAYSTATION'
    END AS resolved_provider,
    COALESCE(r.bank_receipt_verified, false) AS bank_receipt_verified,
    COALESCE(r.transaction_id, '') AS transaction_reference,
    COALESCE(r.registered_at, NOW()) AS paid_at,
    (COALESCE(r.registered_at, NOW()) AT TIME ZONE 'Asia/Dhaka')::date AS paid_date,
    COALESCE(r.registration_approval_status, 'approved') AS registration_approval_status,
    COALESCE(m.financial_approval_status, 'approved') AS financial_approval_status,
    COALESCE(m.financial_approved_by, r.verified_by, r.approved_by, 'System') AS approved_by,
    COALESCE(r.gateway_environment, 'production') AS gateway_environment,
    r.id AS dedup_key
  FROM public.registrations_2027 r
  LEFT JOIN public.manual_registrations m ON m.id = r.id
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (
      COALESCE(r.is_manual_registration, false) = false
      OR lower(trim(COALESCE(m.financial_approval_status, 'approved'))) = 'approved'
    )
),
paid_manual_guardians_promoted AS (
  SELECT
    g.id,
    g.id AS registration_number,
    g.guardian_name AS participant_name,
    COALESCE(g.guardian_phone, g.mobile_number) AS mobile_number,
    'guardian'::text AS category,
    'manual_venue'::text AS registration_source,
    true AS is_manual_registration,
    g.student_registration_id AS linked_student_reg_id,
    s.full_name AS linked_student_name,
    s.category AS linked_student_category,
    ROUND(COALESCE(NULLIF(g.guardian_fee, 0), g.registration_fee, m.financial_amount, 0), 2) AS principal_amount,
    ROUND(COALESCE(g.gateway_charge, 0), 2) AS gateway_charge,
    ROUND(COALESCE(g.total_paid, 0), 2) AS gross_amount,
    lower(trim(COALESCE(g.payment_method, 'cash'))) AS payment_method,
    CASE
      WHEN upper(trim(COALESCE(g.gateway_provider, ''))) IN ('MANUAL_CASH', 'HAND_CASH')
        OR lower(trim(COALESCE(g.payment_method, ''))) = 'cash'
        THEN 'MANUAL_CASH'
      WHEN upper(trim(COALESCE(g.gateway_provider, ''))) = 'MANUAL_BKASH'
        OR (lower(trim(COALESCE(g.payment_method, ''))) = 'bkash' AND upper(trim(COALESCE(g.gateway_provider, ''))) <> 'PAYSTATION')
        THEN 'MANUAL_BKASH'
      WHEN upper(trim(COALESCE(g.gateway_provider, ''))) = 'MANUAL_BANK'
        OR lower(trim(COALESCE(g.payment_method, ''))) IN ('bank_transfer', 'bank transfer', 'bank')
        THEN 'MANUAL_BANK'
      ELSE 'PAYSTATION'
    END AS resolved_provider,
    COALESCE(m.bank_receipt_verified, false) AS bank_receipt_verified,
    COALESCE(g.transaction_id, '') AS transaction_reference,
    COALESCE(g.financial_approved_at, g.registered_at, g.created_at, NOW()) AS paid_at,
    (COALESCE(g.financial_approved_at, g.registered_at, g.created_at, NOW()) AT TIME ZONE 'Asia/Dhaka')::date AS paid_date,
    COALESCE(g.registration_approval_status, 'approved') AS registration_approval_status,
    COALESCE(g.financial_approval_status, 'approved') AS financial_approval_status,
    COALESCE(g.financial_approved_by, g.approved_by, 'Super Admin') AS approved_by,
    COALESCE(g.gateway_environment, 'production') AS gateway_environment,
    COALESCE(g.manual_registration_id, g.id) AS dedup_key
  FROM public.guardian_registrations_2027 g
  LEFT JOIN public.registrations_2027 s ON s.id = g.student_registration_id
  LEFT JOIN public.manual_registrations m ON m.id = g.manual_registration_id
  WHERE COALESCE(g.registration_source, 'online') = 'manual_venue'
    AND lower(trim(COALESCE(g.payment_status, ''))) = 'paid'
    AND COALESCE(g.gateway_environment, 'production') = 'production'
    AND lower(trim(COALESCE(g.financial_approval_status, 'approved'))) = 'approved'
),
paid_manual_unpromoted AS (
  SELECT
    m.id,
    m.id AS registration_number,
    m.full_name AS participant_name,
    m.mobile_number,
    m.category,
    COALESCE(m.registration_type, 'manual_venue') AS registration_source,
    true AS is_manual_registration,
    m.linked_student_reg_id,
    m.linked_student_name,
    m.linked_student_category,
    ROUND(CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END, 2) AS principal_amount,
    ROUND(COALESCE(m.gateway_charge, 0), 2) AS gateway_charge,
    ROUND(COALESCE(m.total_paid, 0), 2) AS gross_amount,
    lower(trim(COALESCE(m.payment_method, 'cash'))) AS payment_method,
    public.fn_resolve_manual_gateway_provider(m.payment_method, m.gateway_provider) AS resolved_provider,
    COALESCE(m.bank_receipt_verified, false) AS bank_receipt_verified,
    COALESCE(m.transaction_id, m.financial_reference, '') AS transaction_reference,
    COALESCE(m.financial_approved_at, m.updated_at, m.registered_at, NOW()) AS paid_at,
    (COALESCE(m.financial_approved_at, m.updated_at, m.registered_at, NOW()) AT TIME ZONE 'Asia/Dhaka')::date AS paid_date,
    m.registration_approval_status,
    m.financial_approval_status,
    COALESCE(m.financial_approved_by, 'Finance Approver') AS approved_by,
    COALESCE(m.gateway_environment, 'production') AS gateway_environment,
    m.id AS dedup_key
  FROM public.manual_registrations m
  WHERE m.financial_approval_status = 'approved'
    AND lower(trim(COALESCE(m.payment_status, ''))) = 'paid'
    AND COALESCE(m.gateway_environment, 'production') = 'production'
    AND NOT EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.id = m.id)
    AND NOT EXISTS (SELECT 1 FROM public.guardian_registrations_2027 g WHERE g.manual_registration_id = m.id)
)
SELECT * FROM paid_main
UNION ALL
SELECT * FROM paid_manual_guardians_promoted
UNION ALL
SELECT * FROM paid_manual_unpromoted;

REVOKE ALL ON public.v_finance_authoritative_reg_collections FROM PUBLIC, anon;
GRANT SELECT ON public.v_finance_authoritative_reg_collections TO authenticated, service_role;

-- ============================================================================
-- 2. CENTRAL FINANCE MASTER METRIC ENGINE: fn_finance_compute_metrics()
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_finance_compute_metrics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sync RECORD;
  v_mode TEXT;
  v_per_metric JSONB;

  v_m_reg TEXT;
  v_m_don TEXT;
  v_m_stl TEXT;
  v_m_exp TEXT;

  -- Registration channel decomposition
  v_public_online_reg NUMERIC(14,2) := 0;
  v_venue_paystation_reg NUMERIC(14,2) := 0;
  v_venue_direct_bkash_reg NUMERIC(14,2) := 0;
  v_venue_verified_bank_reg NUMERIC(14,2) := 0;
  v_venue_unverified_bank_reg NUMERIC(14,2) := 0;

  -- Electronic Registration Payment total (PayStation + Direct bKash + Bank Transfer; NO Cash!)
  v_db_gateway_reg_collection NUMERIC(14,2) := 0;
  -- PayStation-only registration total for PayStation Pending Gateway Settlement
  v_db_paystation_reg_collection NUMERIC(14,2) := 0;
  -- Separate Manual Registration Hand Cash collection
  v_db_hcs_cash_reg_collection NUMERIC(14,2) := 0;
  v_db_unposted_cash_reg_collection NUMERIC(14,2) := 0;
  v_db_cash_reg_collection NUMERIC(14,2) := 0;
  v_db_reg_collection NUMERIC(14,2) := 0;

  -- Donations
  v_db_reg_donations NUMERIC(14,2) := 0;
  v_db_reg_gateway_charges NUMERIC(14,2) := 0;
  v_db_gateway_standalone_donations NUMERIC(14,2) := 0;
  v_db_cash_donations NUMERIC(14,2) := 0;
  v_db_gateway_don_collection NUMERIC(14,2) := 0;
  v_db_donation_collection NUMERIC(14,2) := 0;

  -- Settlements & Direct bKash Wallet
  v_db_bank_settlement NUMERIC(14,2) := 0;
  v_db_bkash_to_bank_settlement NUMERIC(14,2) := 0;
  v_db_gateway_settled_gross NUMERIC(14,2) := 0;
  v_db_statement_credits NUMERIC(14,2) := 0;
  v_db_settlement_gw_fees NUMERIC(14,2) := 0;
  v_db_gateway_charges NUMERIC(14,2) := 0;
  v_discrepancy_count INT := 0;
  v_discrepancy_amount NUMERIC(14,2) := 0;

  -- Expenses & Reimbursements
  v_db_approved_expenses NUMERIC(14,2) := 0;
  v_db_pending_verification NUMERIC(14,2) := 0;
  v_db_bank_expenses NUMERIC(14,2) := 0;
  v_db_cash_expenses NUMERIC(14,2) := 0;
  v_db_personal_advance_expenses NUMERIC(14,2) := 0;
  v_db_reimbursements_paid NUMERIC(14,2) := 0;
  v_db_reimbursements_bank NUMERIC(14,2) := 0;
  v_db_reimbursements_cash NUMERIC(14,2) := 0;
  v_outstanding_reimbursements NUMERIC(14,2) := 0;
  v_missing_receipt_count INT := 0;
  v_missing_receipt_amount NUMERIC(14,2) := 0;
  v_pending_approval_count INT := 0;

  -- Cash Ledger & Internal Transfers
  v_db_cash_received NUMERIC(14,2) := 0;
  v_db_other_cash_receipts NUMERIC(14,2) := 0;
  v_db_cash_adj_net NUMERIC(14,2) := 0;
  v_db_cash_ledger_expenses NUMERIC(14,2) := 0;
  v_db_cash_to_bank NUMERIC(14,2) := 0;
  v_db_bank_to_cash NUMERIC(14,2) := 0;

  -- Adjustments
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

  v_eff_reg NUMERIC(14,2) := 0;
  v_eff_don NUMERIC(14,2) := 0;
  v_eff_stl NUMERIC(14,2) := 0;
  v_eff_exp NUMERIC(14,2) := 0;
  v_eff_paystation_collect NUMERIC(14,2) := 0;

  v_pending_settlement NUMERIC(14,2) := 0;
  v_direct_bkash_wallet_balance NUMERIC(14,2) := 0;
  v_available_bank_balance NUMERIC(14,2) := 0;
  v_available_cash_balance NUMERIC(14,2) := 0;
  v_actual_bank_credits NUMERIC(14,2) := 0;
BEGIN
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';

  IF NOT FOUND THEN
    v_mode := 'HYBRID';
    v_per_metric := jsonb_build_object(
      'REGISTRATION_COLLECTION', 'HYBRID',
      'DONATION_COLLECTION', 'HYBRID',
      'BANK_SETTLEMENT', 'HYBRID',
      'TOTAL_EXPENSES', 'HYBRID'
    );
  ELSE
    v_mode := COALESCE(v_sync.operating_mode, 'HYBRID');
    v_per_metric := COALESCE(v_sync.per_metric_modes, '{}'::jsonb);
  END IF;

  v_m_reg := COALESCE(v_per_metric->>'REGISTRATION_COLLECTION', v_mode);
  v_m_don := COALESCE(v_per_metric->>'DONATION_COLLECTION', v_mode);
  v_m_stl := COALESCE(v_per_metric->>'BANK_SETTLEMENT', v_mode);
  v_m_exp := COALESCE(v_per_metric->>'TOTAL_EXPENSES', v_mode);

  -- 1. Authoritative electronic & non-cash registrations by payment source
  SELECT
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION' AND registration_source <> 'manual_venue' AND is_manual_registration = false), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION' AND (registration_source = 'manual_venue' OR is_manual_registration = true)), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BKASH'), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = false), 0),
    COALESCE(SUM(principal_amount) FILTER (
      WHERE resolved_provider = 'MANUAL_CASH'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.status = 'VERIFIED'
            AND (
              hc.manual_registration_id = v.dedup_key
              OR upper(COALESCE(hc.registration_id, '')) = upper(v.registration_number)
            )
        )
    ), 0)
  INTO
    v_public_online_reg,
    v_venue_paystation_reg,
    v_venue_direct_bkash_reg,
    v_venue_verified_bank_reg,
    v_venue_unverified_bank_reg,
    v_db_unposted_cash_reg_collection
  FROM public.v_finance_authoritative_reg_collections v;

  -- Registration Payment (Main/Online/Electronic Total) EXCLUDES Hand Cash!
  v_db_gateway_reg_collection :=
    v_public_online_reg
    + v_venue_paystation_reg
    + v_venue_direct_bkash_reg
    + v_venue_verified_bank_reg;

  -- PayStation settlement pool ONLY includes PayStation gateway registrations
  v_db_paystation_reg_collection := v_public_online_reg + v_venue_paystation_reg;

  -- Registration donations & gateway charges from registrations_2027 (production)
  SELECT
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      )
    ), 0),
    COALESCE(SUM(COALESCE(r.gateway_charge, 0)) FILTER (
      WHERE upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) = 'PAYSTATION'
        AND lower(trim(COALESCE(r.payment_method, ''))) NOT IN ('cash', 'bank_transfer', 'bank transfer')
    ), 0)
  INTO v_db_reg_donations, v_db_reg_gateway_charges
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (
      COALESCE(r.is_manual_registration, false) = false
      OR EXISTS (
        SELECT 1 FROM public.manual_registrations m
        WHERE m.id = r.id AND m.financial_approval_status = 'approved'
      )
    );

  -- 2. Verified Hand Cash Registration Collection (Separate Manual Registration Amount!)
  SELECT COALESCE(SUM(registration_amount), 0)
  INTO v_db_hcs_cash_reg_collection
  FROM public.finance_hand_cash_collections
  WHERE status = 'VERIFIED'
    AND registration_amount > 0;

  v_db_cash_reg_collection := v_db_hcs_cash_reg_collection + v_db_unposted_cash_reg_collection;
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

  -- 4. Verified Bank Settlements (PayStation settlements vs Direct bKash transfers)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE COALESCE(settlement_source, 'PAYSTATION_GATEWAY') = 'PAYSTATION_GATEWAY'), 0),
    COALESCE(SUM(amount) FILTER (WHERE settlement_source = 'DIRECT_BKASH_TRANSFER'), 0),
    COALESCE(SUM(COALESCE(gateway_settled_amount, amount)) FILTER (WHERE COALESCE(settlement_source, 'PAYSTATION_GATEWAY') = 'PAYSTATION_GATEWAY'), 0),
    COALESCE(SUM(COALESCE(bank_statement_credit, amount)), 0),
    COALESCE(SUM(COALESCE(gateway_fee_deducted, 0)), 0),
    COUNT(*) FILTER (
      WHERE ABS(COALESCE(bank_statement_credit, amount) - COALESCE(gateway_settled_amount, amount)) > 0.01
         OR statement_reconciled = false
    )::int,
    COALESCE(SUM(COALESCE(bank_statement_credit, amount) - COALESCE(gateway_settled_amount, amount)), 0)
  INTO
    v_db_bank_settlement,
    v_db_bkash_to_bank_settlement,
    v_db_gateway_settled_gross,
    v_db_statement_credits,
    v_db_settlement_gw_fees,
    v_discrepancy_count,
    v_discrepancy_amount
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED';

  v_db_gateway_charges := v_db_reg_gateway_charges + v_db_settlement_gw_fees;

  -- 5. Expenses
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status IN ('SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'CASH'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'PERSONAL_ADVANCE'), 0),
    COUNT(*) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED', 'DELETED')),
    COALESCE(SUM(amount) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED', 'DELETED')), 0),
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

  -- 6. Reimbursements
  SELECT
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'CASH'), 0)
  INTO v_db_reimbursements_paid, v_db_reimbursements_bank, v_db_reimbursements_cash
  FROM public.finance_reimbursements;

  -- 7. Cash Ledger (includes auto-posted HCS CASH_RECEIVED rows!)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_RECEIVED' AND hand_cash_collection_id IS NULL AND manual_registration_id IS NULL), 0),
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

  -- Pending Gateway Settlement = ONLY PayStation gateway collections minus PayStation settlements
  v_eff_paystation_collect :=
    (CASE v_m_reg
      WHEN 'AUTO_SYNC' THEN v_db_paystation_reg_collection
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
      ELSE (v_db_paystation_reg_collection + v_adj_reg_add - v_adj_reg_ded)
    END)
    +
    (CASE v_m_don
      WHEN 'AUTO_SYNC' THEN v_db_gateway_don_collection
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
      ELSE (v_db_gateway_don_collection + v_adj_don_add - v_adj_don_ded)
    END);

  v_pending_settlement := v_eff_paystation_collect - v_eff_stl;
  v_direct_bkash_wallet_balance := GREATEST(0, v_venue_direct_bkash_reg - v_db_bkash_to_bank_settlement);
  v_outstanding_reimbursements := GREATEST(0, v_db_personal_advance_expenses - v_db_reimbursements_paid);

  v_actual_bank_credits :=
    v_db_statement_credits
    + v_venue_verified_bank_reg
    + v_db_cash_to_bank
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE GREATEST(0, v_adj_bnk_add - v_adj_bnk_ded) END);

  -- Bank balance: Opening + Verified PayStation Settlements + Verified Direct Bank Transfers + bKash->Bank + Cash->Bank - Bank->Cash + Bank Adj - Bank Expenses - Bank Reimb
  v_available_bank_balance :=
    COALESCE(v_sync.opening_bank_balance, 0)
    + v_eff_stl
    + v_venue_verified_bank_reg
    + v_db_bkash_to_bank_settlement
    + v_db_cash_to_bank
    - v_db_bank_to_cash
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_db_bank_expenses
    - v_db_reimbursements_bank;

  -- Cash balance: Opening + Verified Cash Received (incl. auto-posted HCS CASH_RECEIVED) + Bank->Cash + Cash Adj - Cash->Bank - Cash Expenses - Cash Reimb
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
    -- Electronic / Online / Verified Bank Registration Payment (EXCLUDES Hand Cash!)
    'gatewayRegistrationCollection', v_db_gateway_reg_collection,
    -- Separate Manual Registration Hand Cash Collection
    'cashRegistrationCollection', v_db_cash_reg_collection,
    'manualRegistrationCollection', v_db_cash_reg_collection,
    -- Detailed registration channel breakdown
    'publicOnlineReg', v_public_online_reg,
    'venuePaystationReg', v_venue_paystation_reg,
    'venueDirectBkashReg', v_venue_direct_bkash_reg,
    'venueVerifiedBankReg', v_venue_verified_bank_reg,
    'venueUnverifiedBankReg', v_venue_unverified_bank_reg,
    'directBkashWalletBalance', v_direct_bkash_wallet_balance,
    'gatewayDonationCollection', v_db_gateway_don_collection,
    'cashDonationCollection', v_db_cash_donations,
    'totalOnlineCollection', v_eff_paystation_collect,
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

-- ============================================================================
-- 3. REVENUE COLLECTION BREAKDOWN RPC (SEPARATES REGISTRATION PAYMENT VS MANUAL CASH)
-- ============================================================================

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

  v_excl_internal NUMERIC(14,2) := 0;
  v_excl_opening NUMERIC(14,2) := 0;

  v_legacy_reg_portal_total NUMERIC(14,2) := 0;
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
    )::int
  INTO v_online_base_fee, v_online_parent_fee, v_gw_on_reg, v_gw_on_reg_cnt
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
    )::int
  INTO v_don_reg_linked, v_don_reg_linked_cnt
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
  v_gross_excl_gw := v_eff_reg_total + v_eff_don_total + v_other_income_net;
  v_gross_incl_gw := v_gross_excl_gw + v_gw_on_reg;
  v_total_deductions := v_gw_on_stl + v_refund_total;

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
  v_exp_standalone_don := v_don_standalone;
  v_exp_offline_don := v_don_offline_net;
  v_exp_offline_reg := v_offline_reg_net;
  v_exp_other_income := v_other_income_net;
  v_exp_gw_in_legacy := -v_gw_on_reg;
  v_exp_mode_adj_diff := v_net_verified_revenue - (v_online_reg_net + v_offline_reg_net + v_don_reg_linked + v_don_standalone + v_don_offline_net + v_other_income_net - v_gw_on_stl);
  v_explained_diff := v_exp_standalone_don + v_exp_offline_don + v_exp_other_income + v_exp_gw_in_legacy - v_gw_on_stl + v_exp_mode_adj_diff;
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
      'plusOtherVerifiedIncome', v_exp_other_income,
      'lessGatewayChargesInLegacy', v_exp_gw_in_legacy,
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

-- ============================================================================
-- 4. CLICKABLE REGISTRATION COLLECTION DRILL-DOWN RPC
--    Powers clickable Registration Payment & Manual Registration Collection modals
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_finance_get_registration_collection_details(
  p_bucket TEXT,
  p_filters JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor        RECORD;
  v_bucket       TEXT := upper(trim(COALESCE(p_bucket, 'REGISTRATION_PAYMENT')));
  v_search       TEXT := lower(trim(COALESCE(p_filters->>'search', '')));
  v_date_from    DATE := NULLIF(trim(COALESCE(p_filters->>'dateFrom', '')), '')::date;
  v_date_to      DATE := NULLIF(trim(COALESCE(p_filters->>'dateTo', '')), '')::date;
  v_category     TEXT := lower(trim(COALESCE(p_filters->>'category', 'all')));
  v_method       TEXT := lower(trim(COALESCE(p_filters->>'paymentMethod', 'all')));
  v_page         INT := GREATEST(1, COALESCE((p_filters->>'page')::int, 1));
  v_page_size    INT := LEAST(200, GREATEST(5, COALESCE((p_filters->>'pageSize')::int, 25)));
  v_offset       INT;
  v_total_count  INT := 0;
  v_filtered_sum NUMERIC(14,2) := 0;
  v_items        JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  v_offset := (v_page - 1) * v_page_size;

  WITH base_rows AS (
    -- Electronic / Online / Direct bKash / Direct Bank (Registration Payment bucket)
    SELECT
      v.registration_number,
      v.participant_name,
      v.category,
      CASE
        WHEN v.resolved_provider = 'MANUAL_BKASH' THEN 'Venue Direct bKash'
        WHEN v.resolved_provider = 'MANUAL_BANK' THEN 'Venue Bank Transfer'
        WHEN v.registration_source = 'manual_venue' OR v.is_manual_registration THEN 'Venue PayStation'
        ELSE 'Public Online'
      END AS source_label,
      v.resolved_provider,
      v.linked_student_reg_id,
      v.linked_student_name,
      v.linked_student_category,
      v.principal_amount AS approved_amount,
      v.gateway_charge,
      v.payment_method,
      v.transaction_reference,
      v.paid_at,
      v.paid_date,
      v.registration_approval_status,
      v.financial_approval_status,
      v.approved_by,
      CASE
        WHEN v.resolved_provider = 'MANUAL_CASH' THEN 'CASH_LEDGER_VERIFIED'
        WHEN v.resolved_provider = 'MANUAL_BKASH' THEN 'DIRECT_BKASH_WALLET'
        WHEN v.resolved_provider = 'MANUAL_BANK' AND v.bank_receipt_verified THEN 'BANK_RECEIPT_VERIFIED'
        WHEN v.resolved_provider = 'MANUAL_BANK' THEN 'PENDING_BANK_VERIFICATION'
        ELSE 'PAYSTATION_GATEWAY'
      END AS settlement_status
    FROM public.v_finance_authoritative_reg_collections v
    WHERE (
      (v_bucket = 'REGISTRATION_PAYMENT' AND v.resolved_provider <> 'MANUAL_CASH' AND NOT (v.resolved_provider = 'MANUAL_BANK' AND v.bank_receipt_verified = false))
      OR (v_bucket = 'PUBLIC_ONLINE_REG' AND v.resolved_provider = 'PAYSTATION' AND v.registration_source <> 'manual_venue' AND v.is_manual_registration = false)
      OR (v_bucket = 'VENUE_PAYSTATION_REG' AND v.resolved_provider = 'PAYSTATION' AND (v.registration_source = 'manual_venue' OR v.is_manual_registration = true))
      OR (v_bucket = 'VENUE_DIRECT_BKASH_REG' AND v.resolved_provider = 'MANUAL_BKASH')
      OR (v_bucket = 'VENUE_BANK_TRANSFER_REG' AND v.resolved_provider = 'MANUAL_BANK')
    )

    UNION ALL

    -- Manual Registration Hand Cash Collection bucket
    SELECT
      COALESCE(NULLIF(trim(hc.registration_id), ''), hc.receipt_code) AS registration_number,
      hc.payer_name AS participant_name,
      COALESCE(m.category, CASE WHEN hc.registration_id LIKE '%-G%' THEN 'guardian' WHEN hc.registration_id LIKE '%-C%' THEN 'current' ELSE 'former' END) AS category,
      'Venue Hand Cash'::text AS source_label,
      'MANUAL_CASH'::text AS resolved_provider,
      m.linked_student_reg_id,
      m.linked_student_name,
      m.linked_student_category,
      hc.registration_amount AS approved_amount,
      0::numeric AS gateway_charge,
      'cash'::text AS payment_method,
      hc.receipt_code AS transaction_reference,
      hc.created_at AS paid_at,
      hc.collection_date AS paid_date,
      COALESCE(m.registration_approval_status, 'approved') AS registration_approval_status,
      'approved'::text AS financial_approval_status,
      hc.created_by_name AS approved_by,
      'CASH_IN_HAND_VERIFIED'::text AS settlement_status
    FROM public.finance_hand_cash_collections hc
    LEFT JOIN public.manual_registrations m ON m.id = hc.manual_registration_id
    WHERE v_bucket IN ('MANUAL_REGISTRATION', 'MANUAL_CASH_REG')
      AND hc.status = 'VERIFIED'
      AND hc.registration_amount > 0

    UNION ALL

    SELECT
      v.registration_number,
      v.participant_name,
      v.category,
      'Venue Hand Cash'::text AS source_label,
      'MANUAL_CASH'::text AS resolved_provider,
      v.linked_student_reg_id,
      v.linked_student_name,
      v.linked_student_category,
      v.principal_amount AS approved_amount,
      0::numeric AS gateway_charge,
      'cash'::text AS payment_method,
      v.transaction_reference,
      v.paid_at,
      v.paid_date,
      v.registration_approval_status,
      v.financial_approval_status,
      v.approved_by,
      'CASH_PENDING_HCS_LINK'::text AS settlement_status
    FROM public.v_finance_authoritative_reg_collections v
    WHERE v_bucket IN ('MANUAL_REGISTRATION', 'MANUAL_CASH_REG')
      AND v.resolved_provider = 'MANUAL_CASH'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_hand_cash_collections hc
        WHERE hc.status = 'VERIFIED'
          AND (hc.manual_registration_id = v.dedup_key OR upper(COALESCE(hc.registration_id, '')) = upper(v.registration_number))
      )
  ),
  filtered AS (
    SELECT *
    FROM base_rows b
    WHERE (v_date_from IS NULL OR b.paid_date >= v_date_from)
      AND (v_date_to IS NULL OR b.paid_date <= v_date_to)
      AND (v_category IN ('', 'all') OR lower(b.category) = v_category)
      AND (
        v_method IN ('', 'all')
        OR lower(b.payment_method) = v_method
        OR lower(b.resolved_provider) = v_method
      )
      AND (
        v_search = ''
        OR lower(b.registration_number) LIKE '%' || v_search || '%'
        OR lower(b.participant_name) LIKE '%' || v_search || '%'
        OR lower(COALESCE(b.transaction_reference, '')) LIKE '%' || v_search || '%'
        OR lower(COALESCE(b.linked_student_reg_id, '')) LIKE '%' || v_search || '%'
        OR lower(COALESCE(b.linked_student_name, '')) LIKE '%' || v_search || '%'
        OR lower(COALESCE(b.approved_by, '')) LIKE '%' || v_search || '%'
      )
  )
  SELECT
    COUNT(*)::int,
    COALESCE(SUM(approved_amount), 0),
    COALESCE((
      SELECT jsonb_agg(row_to_json(p))
      FROM (
        SELECT *
        FROM filtered
        ORDER BY paid_at DESC, registration_number ASC
        LIMIT v_page_size OFFSET v_offset
      ) p
    ), '[]'::jsonb)
  INTO v_total_count, v_filtered_sum, v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'success', true,
    'bucket', v_bucket,
    'totalCount', v_total_count,
    'filteredTotalAmount', v_filtered_sum,
    'page', v_page,
    'pageSize', v_page_size,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_registration_collection_details(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_registration_collection_details(TEXT, JSONB) TO authenticated, service_role;

-- ============================================================================
-- 5. FINANCIAL TRANSPARENCY SUMMARY SYNC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_get_financial_transparency_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_total_reg_fee numeric := 0;
    v_total_reg_donations numeric := 0;
    v_total_standalone_donations numeric := 0;
    v_total_donations numeric := 0;
    v_total_collected numeric := 0;
    v_total_direct_expenses numeric := 0;
    v_total_staff_approved_expenses numeric := 0;
    v_total_expenses numeric := 0;
    v_remaining_balance numeric := 0;
    v_paid_student_count integer := 0;
    v_donor_count integer := 0;
    v_categories jsonb := '[]'::jsonb;
    v_recent_expenses jsonb := '[]'::jsonb;
    v_recent_donations jsonb := '[]'::jsonb;
BEGIN
    SELECT
        COALESCE(SUM(principal_amount), 0),
        COUNT(*)::int
    INTO
        v_total_reg_fee,
        v_paid_student_count
    FROM public.v_finance_authoritative_reg_collections
    WHERE NOT (resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = false);

    -- Add standalone HCS registration entries not in registrations_2027 / manual_registrations
    v_total_reg_fee := v_total_reg_fee + COALESCE((
      SELECT SUM(hc.registration_amount)
      FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND hc.registration_amount > 0
        AND hc.manual_registration_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.v_finance_authoritative_reg_collections v
          WHERE upper(v.registration_number) = upper(COALESCE(hc.registration_id, ''))
        )
    ), 0);

    SELECT COALESCE(SUM(r.donation_amount), 0)
    INTO v_total_reg_donations
    FROM public.registrations_2027 r
    WHERE r.payment_status = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      );

    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_standalone_donations
    FROM public.donations
    WHERE payment_status = 'paid'
      AND COALESCE(gateway_environment, 'production') = 'production';

    v_total_donations := v_total_reg_donations + v_total_standalone_donations;
    v_total_collected := v_total_reg_fee + v_total_donations;

    WITH reg_phone_counts AS (
      SELECT
        public.fn_finance_mobile_match_key(mobile_number) AS phone_key,
        COUNT(*)::int AS cnt,
        MAX(id) AS sole_reg_id
      FROM public.registrations_2027
      WHERE public.fn_finance_mobile_match_key(mobile_number) IS NOT NULL
      GROUP BY 1
    ),
    eligible_donations AS (
      SELECT
        'DON-REG-' || r.id AS source_id,
        r.id AS raw_registration_id,
        r.full_name AS donor_name,
        r.mobile_number AS raw_mobile,
        r.batch_name,
        r.passing_year,
        r.donation_amount AS amount,
        'Reunion Registration Donation'::text AS purpose,
        COALESCE(r.payment_method, 'bkash') AS payment_method,
        COALESCE(r.registered_at::date, CURRENT_DATE) AS donation_date,
        false AS is_anonymous,
        r.registered_at AS created_at
      FROM public.registrations_2027 r
      WHERE r.payment_status = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (SELECT 1 FROM public.donations d WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid')
      UNION ALL
      SELECT
        d.id AS source_id,
        COALESCE(NULLIF(upper(trim(d.registration_id)), ''), CASE WHEN rpc.cnt = 1 THEN rpc.sole_reg_id ELSE NULL END) AS raw_registration_id,
        d.donor_name,
        d.mobile_number AS raw_mobile,
        d.batch_name,
        d.passing_year,
        d.amount,
        COALESCE(d.purpose, 'Reunion Patronage & Welfare Fund') AS purpose,
        COALESCE(d.payment_method, 'bkash') AS payment_method,
        COALESCE(d.donation_date, d.date, d.created_at::date, CURRENT_DATE) AS donation_date,
        COALESCE(d.is_anonymous, false) OR d.donor_name ILIKE '%Anonymous%' AS is_anonymous,
        d.created_at
      FROM public.donations d
      LEFT JOIN reg_phone_counts rpc
        ON NULLIF(trim(COALESCE(d.registration_id, '')), '') IS NULL
        AND rpc.phone_key = public.fn_finance_mobile_match_key(d.mobile_number)
      WHERE d.payment_status = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND d.amount > 0
    ),
    keyed_donations AS (
      SELECT *,
        CASE
          WHEN raw_registration_id IS NOT NULL AND trim(raw_registration_id) <> '' THEN 'reg:' || upper(trim(raw_registration_id))
          WHEN public.fn_finance_mobile_match_key(raw_mobile) IS NOT NULL THEN 'phone:' || public.fn_finance_mobile_match_key(raw_mobile)
          ELSE 'don:' || source_id
        END AS person_key
      FROM eligible_donations
    ),
    aggregated_people AS (
      SELECT
        person_key,
        MIN(source_id) AS id,
        MAX(CASE WHEN NOT is_anonymous AND donor_name NOT ILIKE '%Anonymous%' THEN donor_name ELSE NULL END) AS clean_name,
        MAX(donor_name) AS fallback_name,
        BOOL_AND(is_anonymous) AS all_anonymous,
        MAX(raw_registration_id) AS reg_id,
        MAX(raw_mobile) AS any_mobile,
        MAX(batch_name) AS batch_name,
        MAX(passing_year) AS passing_year,
        SUM(amount) AS total_amount,
        COUNT(*)::int AS donation_count,
        MAX(purpose) AS purpose,
        MAX(payment_method) AS payment_method,
        MAX(donation_date)::text AS donation_date,
        MAX(created_at) AS created_at
      FROM keyed_donations
      GROUP BY person_key
    )
    SELECT
      COUNT(*)::int,
      COALESCE((
        SELECT jsonb_agg(row_to_json(top_row))
        FROM (
          SELECT
            ap.id,
            CASE WHEN ap.all_anonymous THEN 'Anonymous Well-Wisher' ELSE COALESCE(ap.clean_name, ap.fallback_name) END AS donor_name,
            CASE WHEN ap.reg_id IS NOT NULL AND length(ap.reg_id) > 6 THEN substr(ap.reg_id, 1, length(ap.reg_id) - 4) || '****' ELSE ap.reg_id END AS masked_registration_id,
            CASE WHEN length(regexp_replace(COALESCE(ap.any_mobile, ''), '\D', '', 'g')) >= 10 THEN substr('0' || right(regexp_replace(ap.any_mobile, '\D', '', 'g'), 10), 1, 3) || '****' || right(regexp_replace(ap.any_mobile, '\D', '', 'g'), 4) ELSE NULL END AS masked_mobile,
            ap.batch_name, ap.passing_year, ap.total_amount AS amount, ap.donation_count, ap.purpose, ap.payment_method, ap.donation_date, ap.all_anonymous AS is_anonymous, ap.created_at
          FROM aggregated_people ap
          ORDER BY ap.total_amount DESC, ap.created_at ASC
          LIMIT 20
        ) top_row
      ), '[]'::jsonb)
    INTO v_donor_count, v_recent_donations
    FROM aggregated_people;

    SELECT COALESCE(SUM(amount), 0) INTO v_total_direct_expenses FROM public.expenses WHERE status = 'approved';
    SELECT COALESCE(SUM(se.amount), 0) INTO v_total_staff_approved_expenses FROM public.staff_expenses se WHERE se.status = 'APPROVED' AND NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = se.id);
    v_total_expenses := v_total_direct_expenses + v_total_staff_approved_expenses;
    v_remaining_balance := v_total_collected - v_total_expenses;

    SELECT COALESCE(jsonb_agg(cat_row), '[]'::jsonb)
    INTO v_categories
    FROM (
        SELECT
            c.id, c.name_en, c.name_bn, c.icon, c.color, c.budget_allocated,
            COALESCE((
                SELECT SUM(amount) FROM (
                    SELECT e.amount FROM public.expenses e WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                    UNION ALL
                    SELECT se.amount FROM public.staff_expenses se
                    WHERE se.status = 'APPROVED'
                      AND (
                        se.category ILIKE '%' || c.name_en || '%'
                        OR (c.id = 'cat-food' AND se.category ILIKE '%Food%')
                        OR (c.id = 'cat-stage' AND (se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%'))
                        OR (c.id = 'cat-souvenir' AND (se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%'))
                        OR (c.id = 'cat-security' AND (se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%'))
                        OR (c.id = 'cat-tshirt' AND se.category ILIKE '%Uniform%')
                        OR (c.id = 'cat-other' AND se.category ILIKE '%Supplies%')
                      )
                      AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
                ) combined_exp
            ), 0) AS total_spent,
            COALESCE((
                SELECT COUNT(*) FROM (
                    SELECT e.id FROM public.expenses e WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                    UNION ALL
                    SELECT se.id FROM public.staff_expenses se
                    WHERE se.status = 'APPROVED'
                      AND (
                        se.category ILIKE '%' || c.name_en || '%'
                        OR (c.id = 'cat-food' AND se.category ILIKE '%Food%')
                        OR (c.id = 'cat-stage' AND (se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%'))
                        OR (c.id = 'cat-souvenir' AND (se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%'))
                        OR (c.id = 'cat-security' AND (se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%'))
                        OR (c.id = 'cat-tshirt' AND se.category ILIKE '%Uniform%')
                        OR (c.id = 'cat-other' AND se.category ILIKE '%Supplies%')
                      )
                      AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
                ) combined_cnt
            ), 0) AS expense_count
        FROM public.expense_categories c
        ORDER BY c.display_order ASC
    ) cat_row;

    SELECT COALESCE(jsonb_agg(exp_row), '[]'::jsonb)
    INTO v_recent_expenses
    FROM (
        SELECT * FROM (
            SELECT e.id, e.category_id, e.category, e.amount, e.expense_date::text AS expense_date,
                   e.description, e.description_bn, e.vendor_name, e.responsible_person,
                   e.voucher_number, e.receipt_url, e.receipt_filename, e.status, e.created_at
            FROM public.expenses e WHERE e.status = 'approved'
            UNION ALL
            SELECT se.id,
                   CASE
                     WHEN se.category ILIKE '%Food%' THEN 'cat-food'
                     WHEN se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%' THEN 'cat-stage'
                     WHEN se.category ILIKE '%Sound%' THEN 'cat-sound'
                     WHEN se.category ILIKE '%Photo%' THEN 'cat-photo'
                     WHEN se.category ILIKE '%Marketing%' THEN 'cat-marketing'
                     WHEN se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%' THEN 'cat-security'
                     WHEN se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%' THEN 'cat-souvenir'
                     WHEN se.category ILIKE '%Uniform%' THEN 'cat-tshirt'
                     ELSE 'cat-other'
                   END AS category_id,
                   se.category, se.amount, se.expense_date::text AS expense_date, se.description,
                   NULL::text AS description_bn, se.vendor_name, se.staff_name AS responsible_person,
                   se.id AS voucher_number, se.receipt_url, NULL::text AS receipt_filename,
                   'approved'::text AS status, se.created_at
            FROM public.staff_expenses se
            WHERE se.status = 'APPROVED'
              AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
        ) all_exp
        ORDER BY created_at DESC
        LIMIT 15
    ) exp_row;

    RETURN jsonb_build_object(
      'total_collected', v_total_collected,
      'total_registration_fees', v_total_reg_fee,
      'total_donations', v_total_donations,
      'total_expenses', v_total_expenses,
      'remaining_balance', v_remaining_balance,
      'paid_student_count', v_paid_student_count,
      'donor_count', v_donor_count,
      'categories', v_categories,
      'recent_expenses', v_recent_expenses,
      'recent_donations', v_recent_donations,
      'updated_at', NOW()
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_financial_transparency_summary() TO anon, authenticated, service_role;

COMMIT;
