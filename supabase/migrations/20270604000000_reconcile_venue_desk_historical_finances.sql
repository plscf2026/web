-- ============================================================================
-- Migration: 20270604000000_reconcile_venue_desk_historical_finances.sql
-- Purpose:
--   Safe, read-only inspection + idempotent, unambiguous historical
--   reconciliation for Venue Desk registrations & Central Finance.
-- Safety Guarantees:
--   - Does NOT modify opening balances, bank settlements, or expenses.
--   - NEVER assumes missing ledger rows automatically equal physical cash;
--     cash treasury creation defaults to dry-run and skips ambiguous records
--     or rows that already match an HCS entry or reconciliation adjustment.
--   - Fully idempotent: running reconciliation twice produces ZERO duplicates.
--   - Preserves original timestamps, registration IDs, and trx references.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_finance_preview_manual_reconciliation()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor                   RECORD;
  v_sync                    public.finance_sync_settings%ROWTYPE;
  v_cash_approved_count     INT := 0;
  v_cash_approved_amount    NUMERIC(14,2) := 0;
  v_cash_with_hcs_count     INT := 0;
  v_cash_with_hcs_amount    NUMERIC(14,2) := 0;
  v_cash_missing_hcs_count  INT := 0;
  v_cash_missing_hcs_amount NUMERIC(14,2) := 0;
  v_bkash_misclass_count    INT := 0;
  v_bkash_misclass_amount   NUMERIC(14,2) := 0;
  v_bank_misclass_count     INT := 0;
  v_bank_misclass_amount    NUMERIC(14,2) := 0;
  v_existing_reg_adj_net    NUMERIC(14,2) := 0;
  v_existing_cash_adj_net   NUMERIC(14,2) := 0;
  v_ambiguous_count         INT := 0;
  v_ambiguous_items         JSONB := '[]'::jsonb;
  v_unmatched_cash_items    JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';

  -- Approved manual Cash records summary
  SELECT
    COUNT(*)::int,
    COALESCE(SUM(CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END), 0),
    COUNT(*) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND (hc.manual_registration_id = m.id OR upper(COALESCE(hc.registration_id, '')) = upper(m.id))
    ))::int,
    COALESCE(SUM(CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END) FILTER (WHERE EXISTS (
      SELECT 1 FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND (hc.manual_registration_id = m.id OR upper(COALESCE(hc.registration_id, '')) = upper(m.id))
    )), 0),
    COUNT(*) FILTER (WHERE NOT EXISTS (
      SELECT 1 FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND (hc.manual_registration_id = m.id OR upper(COALESCE(hc.registration_id, '')) = upper(m.id))
    ))::int,
    COALESCE(SUM(CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END) FILTER (WHERE NOT EXISTS (
      SELECT 1 FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND (hc.manual_registration_id = m.id OR upper(COALESCE(hc.registration_id, '')) = upper(m.id))
    )), 0)
  INTO
    v_cash_approved_count, v_cash_approved_amount,
    v_cash_with_hcs_count, v_cash_with_hcs_amount,
    v_cash_missing_hcs_count, v_cash_missing_hcs_amount
  FROM public.manual_registrations m
  WHERE m.financial_approval_status = 'approved'
    AND lower(trim(COALESCE(m.payment_status, ''))) = 'paid'
    AND public.fn_resolve_manual_gateway_provider(m.payment_method, m.gateway_provider) = 'MANUAL_CASH';

  -- Direct bKash records still labeled PAYSTATION in registrations_2027 or manual_registrations
  SELECT COUNT(*)::int, COALESCE(SUM(principal), 0)
  INTO v_bkash_misclass_count, v_bkash_misclass_amount
  FROM (
    SELECT m.id, (CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END) AS principal
    FROM public.manual_registrations m
    WHERE m.financial_approval_status = 'approved'
      AND lower(trim(COALESCE(m.payment_method, ''))) = 'bkash'
      AND upper(trim(COALESCE(m.gateway_provider, 'PAYSTATION'))) <> 'MANUAL_BKASH'
      AND NOT EXISTS (
        SELECT 1 FROM public.pending_orders po
        WHERE (po.manual_registration_id = m.id OR po.invoice_number = m.gateway_invoice_number)
          AND po.status = 'paid'
      )
  ) b;

  -- Direct Bank Transfers still labeled PAYSTATION
  SELECT COUNT(*)::int, COALESCE(SUM(principal), 0)
  INTO v_bank_misclass_count, v_bank_misclass_amount
  FROM (
    SELECT m.id, (CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END) AS principal
    FROM public.manual_registrations m
    WHERE m.financial_approval_status = 'approved'
      AND lower(trim(COALESCE(m.payment_method, ''))) IN ('bank_transfer', 'bank transfer', 'bank')
      AND upper(trim(COALESCE(m.gateway_provider, 'PAYSTATION'))) <> 'MANUAL_BANK'
  ) bk;

  SELECT
    COALESCE(SUM(CASE WHEN adjustment_type = 'ADDITION' THEN amount ELSE -amount END) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION'), 0),
    COALESCE(SUM(CASE WHEN adjustment_type = 'ADDITION' THEN amount ELSE -amount END) FILTER (WHERE target_metric = 'CASH_BALANCE'), 0)
  INTO v_existing_reg_adj_net, v_existing_cash_adj_net
  FROM public.finance_adjustments
  WHERE approval_status = 'APPROVED';

  -- Ambiguous / discrepancy checks (e.g. amount mismatch, missing amount, duplicate trx ref, payment/approval conflict)
  SELECT COUNT(*)::int, COALESCE(jsonb_agg(row_to_json(amb)), '[]'::jsonb)
  INTO v_ambiguous_count, v_ambiguous_items
  FROM (
    SELECT
      m.id,
      m.full_name,
      m.category,
      m.payment_method,
      m.financial_approval_status,
      m.registration_approval_status,
      m.payment_status,
      m.financial_amount,
      m.registration_fee,
      m.total_paid,
      CASE
        WHEN m.financial_approval_status = 'approved' AND COALESCE(m.financial_amount, 0) <= 0 AND COALESCE(m.registration_fee, 0) <= 0 THEN 'ZERO_OR_MISSING_PRINCIPAL'
        WHEN m.registration_approval_status = 'rejected' AND m.payment_status = 'paid' THEN 'PAID_BUT_REGISTRATION_REJECTED'
        WHEN m.payment_status = 'paid' AND m.financial_approval_status <> 'approved' THEN 'STATUS_CONFLICT_PAID_WITHOUT_FIN_APPROVAL'
        WHEN ABS(COALESCE(m.total_paid, 0) - (CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END)) > 0.01 AND COALESCE(m.gateway_charge, 0) = 0 THEN 'TOTAL_PAID_VS_PRINCIPAL_DIFF'
        ELSE 'OTHER_EXCEPTION'
      END AS exception_reason
    FROM public.manual_registrations m
    WHERE (
      (m.financial_approval_status = 'approved' AND COALESCE(m.financial_amount, 0) <= 0 AND COALESCE(m.registration_fee, 0) <= 0)
      OR (m.registration_approval_status = 'rejected' AND m.payment_status = 'paid')
      OR (m.payment_status = 'paid' AND COALESCE(m.financial_approval_status, 'pending') <> 'approved')
      OR (m.financial_approval_status = 'approved' AND ABS(COALESCE(m.total_paid, 0) - (CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END)) > 0.01 AND COALESCE(m.gateway_charge, 0) = 0)
    )
    ORDER BY COALESCE(m.registered_at, m.updated_at) ASC
    LIMIT 100
  ) amb;

  SELECT COALESCE(jsonb_agg(row_to_json(uc)), '[]'::jsonb)
  INTO v_unmatched_cash_items
  FROM (
    SELECT
      m.id,
      m.full_name,
      m.category,
      COALESCE(m.financial_amount, m.registration_fee) AS principal_amount,
      m.financial_approved_at,
      m.registration_approval_status
    FROM public.manual_registrations m
    WHERE m.financial_approval_status = 'approved'
      AND lower(trim(COALESCE(m.payment_status, ''))) = 'paid'
      AND public.fn_resolve_manual_gateway_provider(m.payment_method, m.gateway_provider) = 'MANUAL_CASH'
      AND NOT EXISTS (
        SELECT 1 FROM public.finance_hand_cash_collections hc
        WHERE hc.status = 'VERIFIED'
          AND (hc.manual_registration_id = m.id OR upper(COALESCE(hc.registration_id, '')) = upper(m.id))
      )
    ORDER BY COALESCE(m.registered_at, m.updated_at) ASC
    LIMIT 100
  ) uc;

  RETURN jsonb_build_object(
    'success', true,
    'openingCashBalance', COALESCE(v_sync.opening_cash_balance, 0),
    'openingBankBalance', COALESCE(v_sync.opening_bank_balance, 0),
    'existingRegistrationAdjustmentNet', v_existing_reg_adj_net,
    'existingCashAdjustmentNet', v_existing_cash_adj_net,
    'approvedManualCash', jsonb_build_object(
      'totalCount', v_cash_approved_count,
      'totalAmount', v_cash_approved_amount,
      'alreadyLinkedHcsCount', v_cash_with_hcs_count,
      'alreadyLinkedHcsAmount', v_cash_with_hcs_amount,
      'missingHcsCount', v_cash_missing_hcs_count,
      'missingHcsAmount', v_cash_missing_hcs_amount
    ),
    'misclassifiedNonPaystation', jsonb_build_object(
      'directBkashCount', v_bkash_misclass_count,
      'directBkashAmount', v_bkash_misclass_amount,
      'bankTransferCount', v_bank_misclass_count,
      'bankTransferAmount', v_bank_misclass_amount
    ),
    'quarantinedExceptions', jsonb_build_object(
      'count', v_ambiguous_count,
      'items', v_ambiguous_items
    ),
    'unmatchedCashSample', v_unmatched_cash_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_preview_manual_reconciliation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_preview_manual_reconciliation() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_apply_manual_reconciliation(
  p_dry_run BOOLEAN DEFAULT true,
  p_include_unmatched_cash BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor              RECORD;
  v_sync               public.finance_sync_settings%ROWTYPE;
  v_bkash_fixed        INT := 0;
  v_bank_fixed         INT := 0;
  v_cash_posted        INT := 0;
  v_cash_posted_amount NUMERIC(14,2) := 0;
  v_skipped_ambiguous  INT := 0;
  v_row                RECORD;
  v_post_res           JSONB;
  v_preview            JSONB;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  IF p_dry_run IS TRUE THEN
    v_preview := public.rpc_finance_preview_manual_reconciliation();
    RETURN jsonb_build_object('success', true, 'dryRun', true, 'preview', v_preview);
  END IF;

  -- 1. Unambiguous classification fix: Direct bKash venue rows not backed by PayStation pending_orders
  UPDATE public.manual_registrations m
  SET gateway_provider = 'MANUAL_BKASH',
      finance_posting_key = COALESCE(finance_posting_key, 'MANREG:' || m.id || ':MANUAL_BKASH'),
      finance_posting_status = CASE WHEN m.financial_approval_status = 'approved' THEN 'RECONCILED_EXISTING' ELSE m.finance_posting_status END
  WHERE lower(trim(COALESCE(m.payment_method, ''))) = 'bkash'
    AND upper(trim(COALESCE(m.gateway_provider, 'PAYSTATION'))) <> 'MANUAL_BKASH'
    AND NOT EXISTS (
      SELECT 1 FROM public.pending_orders po
      WHERE (po.manual_registration_id = m.id OR po.invoice_number = m.gateway_invoice_number)
        AND po.status = 'paid'
    );
  GET DIAGNOSTICS v_bkash_fixed = ROW_COUNT;

  UPDATE public.registrations_2027 r
  SET gateway_provider = 'MANUAL_BKASH'
  FROM public.manual_registrations m
  WHERE r.id = m.id
    AND m.gateway_provider = 'MANUAL_BKASH'
    AND upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) <> 'MANUAL_BKASH';

  -- 2. Unambiguous classification fix: Direct Bank Transfer venue rows
  UPDATE public.manual_registrations m
  SET gateway_provider = 'MANUAL_BANK',
      finance_posting_key = COALESCE(finance_posting_key, 'MANREG:' || m.id || ':MANUAL_BANK'),
      finance_posting_status = CASE WHEN m.financial_approval_status = 'approved' THEN 'RECONCILED_EXISTING' ELSE m.finance_posting_status END
  WHERE lower(trim(COALESCE(m.payment_method, ''))) IN ('bank_transfer', 'bank transfer', 'bank')
    AND upper(trim(COALESCE(m.gateway_provider, 'PAYSTATION'))) <> 'MANUAL_BANK';
  GET DIAGNOSTICS v_bank_fixed = ROW_COUNT;

  UPDATE public.registrations_2027 r
  SET gateway_provider = 'MANUAL_BANK'
  FROM public.manual_registrations m
  WHERE r.id = m.id
    AND m.gateway_provider = 'MANUAL_BANK'
    AND upper(trim(COALESCE(r.gateway_provider, 'PAYSTATION'))) <> 'MANUAL_BANK';

  -- 3. Unambiguous historical Hand Cash posting (ONLY when explicitly enabled after confirming not already in opening balance/adjustments)
  IF p_include_unmatched_cash IS TRUE THEN
    FOR v_row IN
      SELECT m.*
      FROM public.manual_registrations m
      WHERE m.financial_approval_status = 'approved'
        AND lower(trim(COALESCE(m.payment_status, ''))) = 'paid'
        AND public.fn_resolve_manual_gateway_provider(m.payment_method, m.gateway_provider) = 'MANUAL_CASH'
        AND (CASE WHEN COALESCE(m.financial_amount, 0) > 0 THEN m.financial_amount ELSE COALESCE(m.registration_fee, 0) + COALESCE(m.parent_fee, 0) END) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.status = 'VERIFIED'
            AND (hc.manual_registration_id = m.id OR upper(COALESCE(hc.registration_id, '')) = upper(m.id))
        )
      ORDER BY COALESCE(m.registered_at, m.updated_at) ASC
      FOR UPDATE OF m
    LOOP
      -- Quarantine if rejected registration or inconsistent principal vs total_paid without explanation
      IF v_row.registration_approval_status = 'rejected'
         OR ABS(COALESCE(v_row.total_paid, 0) - (CASE WHEN COALESCE(v_row.financial_amount, 0) > 0 THEN v_row.financial_amount ELSE COALESCE(v_row.registration_fee, 0) + COALESCE(v_row.parent_fee, 0) END)) > 0.01
      THEN
        v_skipped_ambiguous := v_skipped_ambiguous + 1;
        CONTINUE;
      END IF;

      v_post_res := public.fn_post_manual_financial_to_central_finance(
        v_row.id,
        v_actor.admin_id,
        v_actor.admin_name || ' [Historical Reconciler]',
        NULL
      );
      IF COALESCE((v_post_res->>'success')::boolean, false) IS TRUE
         AND COALESCE((v_post_res->>'alreadyPosted')::boolean, false) IS FALSE
      THEN
        v_cash_posted := v_cash_posted + 1;
        v_cash_posted_amount := v_cash_posted_amount + (CASE WHEN COALESCE(v_row.financial_amount, 0) > 0 THEN v_row.financial_amount ELSE COALESCE(v_row.registration_fee, 0) + COALESCE(v_row.parent_fee, 0) END);
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.finance_audit_logs (
    entity_type, entity_id, action, after_data, performed_by, performed_by_name
  ) VALUES (
    'MANUAL_RECONCILIATION', 'default', 'HISTORICAL_RECONCILIATION_RUN',
    jsonb_build_object(
      'bkashReclassified', v_bkash_fixed,
      'bankReclassified', v_bank_fixed,
      'cashPostedCount', v_cash_posted,
      'cashPostedAmount', v_cash_posted_amount,
      'skippedAmbiguous', v_skipped_ambiguous
    ),
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'dryRun', false,
    'bkashReclassified', v_bkash_fixed,
    'bankReclassified', v_bank_fixed,
    'cashPostedCount', v_cash_posted,
    'cashPostedAmount', v_cash_posted_amount,
    'skippedAmbiguous', v_skipped_ambiguous
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_apply_manual_reconciliation(BOOLEAN, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_apply_manual_reconciliation(BOOLEAN, BOOLEAN) TO authenticated, service_role;

COMMIT;
