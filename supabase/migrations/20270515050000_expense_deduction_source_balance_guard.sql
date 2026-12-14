-- ============================================================================
-- Migration: 20270515050000_expense_deduction_source_balance_guard.sql
-- Purpose:
--   1. Enforce explicit deduction source ('CASH', 'BANK', or 'PERSONAL_ADVANCE')
--      inside `rpc_finance_save_expense(p_payload)` with row-level concurrency
--      lock (`finance_sync_settings FOR UPDATE`).
--   2. Block saving or editing an expense if the selected Available Cash Balance
--      or Available Bank Balance is insufficient (never auto-switching source).
--   3. Properly credit back the prior expense amount during same-source edits and
--      reverse/re-apply atomically across `finance_expenses` and
--      `finance_cash_transactions` on cross-source edits (`CASH` <-> `BANK`)
--      or voids (`rpc_finance_transition_expense`).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_finance_save_expense(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_id UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_prev RECORD;
  v_saved RECORD;
  v_reason TEXT := COALESCE(NULLIF(trim(p_payload->>'auditReason'), ''), NULL);

  v_amount NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, 0), 2);
  v_payment_source TEXT := NULLIF(UPPER(trim(COALESCE(p_payload->>'paymentSource', ''))), '');
  v_payment_method TEXT := UPPER(trim(COALESCE(p_payload->>'paymentMethod', '')));

  v_metrics JSONB;
  v_avail_cash NUMERIC(14,2) := 0;
  v_avail_bank NUMERIC(14,2) := 0;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.finance_expenses WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Expense record not found.' USING ERRCODE = 'P0002';
    END IF;
    IF v_prev.status IN ('VOIDED', 'DELETED') THEN
      RAISE EXCEPTION 'Voided or deleted expenses cannot be edited.' USING ERRCODE = '22023';
    END IF;
    IF v_reason IS NULL OR length(v_reason) < 5 THEN
      RAISE EXCEPTION 'A correction reason (at least 5 characters) is mandatory when editing an expense.'
        USING ERRCODE = '22023';
    END IF;
    v_payment_source := COALESCE(v_payment_source, v_prev.payment_source);
    IF v_prev.payment_source = 'PERSONAL_ADVANCE'
       AND v_payment_source <> 'PERSONAL_ADVANCE'
       AND EXISTS (
         SELECT 1 FROM public.finance_reimbursements r
         WHERE r.expense_id = v_id AND r.status = 'PAID'
       ) THEN
      RAISE EXCEPTION 'Cannot switch payment source away from Personal Advance while active PAID reimbursement(s) exist. Void those reimbursements first.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_payment_source IS NULL OR v_payment_source NOT IN ('CASH', 'BANK', 'PERSONAL_ADVANCE') THEN
    RAISE EXCEPTION 'Please explicitly select where this expense should be deducted from (Available Cash or Available Bank Balance).'
      USING ERRCODE = '22023';
  END IF;

  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Expense amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent expense balance checks on sync settings row
  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  IF v_payment_source IN ('CASH', 'BANK') THEN
    v_metrics := public.fn_finance_compute_metrics();

    IF v_payment_source = 'CASH' THEN
      v_avail_cash := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);
      IF v_id IS NOT NULL THEN
        IF v_prev.status = 'APPROVED' AND v_prev.payment_source = 'CASH' THEN
          v_avail_cash := v_avail_cash + COALESCE(v_prev.amount, 0);
        END IF;
      END IF;
      IF v_amount > v_avail_cash THEN
        RAISE EXCEPTION 'Insufficient Available Cash Balance. Available: BDT %, Required: BDT %.', v_avail_cash, v_amount
          USING ERRCODE = '22023';
      END IF;
    ELSIF v_payment_source = 'BANK' THEN
      v_avail_bank := COALESCE((v_metrics->>'availableBankBalance')::numeric, 0);
      IF v_id IS NOT NULL THEN
        IF v_prev.status = 'APPROVED' AND v_prev.payment_source = 'BANK' THEN
          v_avail_bank := v_avail_bank + COALESCE(v_prev.amount, 0);
        END IF;
      END IF;
      IF v_amount > v_avail_bank THEN
        RAISE EXCEPTION 'Insufficient Available Bank Balance. Available: BDT %, Required: BDT %.', v_avail_bank, v_amount
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  IF v_id IS NULL THEN
    -- Direct-Approved on creation (no pending/approval queue)
    INSERT INTO public.finance_expenses (
      category_id, subcategory_id, title, title_bn, description, description_bn,
      amount, expense_date, expense_time,
      responsible_name, responsible_mobile, committee_team, role_responsibility,
      purchased_item, purchased_for, purchased_where, vendor_name, location,
      payment_source, payment_method, transaction_reference, payment_date,
      additional_notes, receipt_missing, missing_receipt_reason, alternative_evidence, verification_notes,
      status, public_visibility, show_responsible_person, show_vendor,
      duplicate_warning_acknowledged, duplicate_review_note, duplicate_of_expense_id,
      approved_by, approved_by_name, approved_at,
      created_by, created_by_name
    ) VALUES (
      (p_payload->>'categoryId')::uuid,
      NULLIF(p_payload->>'subcategoryId', '')::uuid,
      trim(p_payload->>'title'),
      NULLIF(trim(p_payload->>'titleBn'), ''),
      trim(p_payload->>'description'),
      NULLIF(trim(p_payload->>'descriptionBn'), ''),
      v_amount,
      (p_payload->>'expenseDate')::date,
      (p_payload->>'expenseTime')::time,
      trim(p_payload->>'responsibleName'),
      trim(p_payload->>'responsibleMobile'),
      NULLIF(trim(p_payload->>'committeeTeam'), ''),
      NULLIF(trim(p_payload->>'roleResponsibility'), ''),
      trim(p_payload->>'purchasedItem'),
      trim(p_payload->>'purchasedFor'),
      trim(p_payload->>'purchasedWhere'),
      trim(p_payload->>'vendorName'),
      trim(p_payload->>'location'),
      v_payment_source,
      CASE
        WHEN v_payment_method <> '' THEN v_payment_method
        WHEN v_payment_source = 'CASH' THEN 'CASH'
        WHEN v_payment_source = 'PERSONAL_ADVANCE' THEN 'PERSONAL_ADVANCE'
        ELSE 'BANK_TRANSFER'
      END,
      NULLIF(trim(p_payload->>'transactionReference'), ''),
      COALESCE(NULLIF(p_payload->>'paymentDate', '')::date, (p_payload->>'expenseDate')::date),
      NULLIF(trim(p_payload->>'additionalNotes'), ''),
      COALESCE((p_payload->>'receiptMissing')::boolean, false),
      NULLIF(trim(p_payload->>'missingReceiptReason'), ''),
      NULLIF(trim(p_payload->>'alternativeEvidence'), ''),
      NULLIF(trim(p_payload->>'verificationNotes'), ''),
      'APPROVED',
      COALESCE((p_payload->>'publicVisibility')::boolean, false),
      COALESCE((p_payload->>'showResponsiblePerson')::boolean, false),
      COALESCE((p_payload->>'showVendor')::boolean, true),
      COALESCE((p_payload->>'duplicateWarningAcknowledged')::boolean, false),
      NULLIF(trim(p_payload->>'duplicateReviewNote'), ''),
      NULLIF(p_payload->>'duplicateOfExpenseId', '')::uuid,
      v_actor.admin_id,
      v_actor.admin_name,
      NOW(),
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING * INTO v_saved;

    -- Immediately sync Cash Management ledger if funded by CASH
    IF v_saved.payment_source = 'CASH' THEN
      INSERT INTO public.finance_cash_transactions (
        transaction_type, amount, transaction_date, linked_expense_id, reference_no, description, created_by, created_by_name
      ) VALUES (
        'CASH_EXPENSE', v_saved.amount, v_saved.payment_date, v_saved.id, v_saved.expense_code,
        'Direct cash expense: ' || v_saved.title, v_actor.admin_id, v_actor.admin_name
      );
    END IF;

    INSERT INTO public.finance_approval_history (
      expense_id, previous_status, new_status, decision, reason, reviewer_id, reviewer_name
    ) VALUES (
      v_saved.id, 'NEW', 'APPROVED', 'CREATED_DIRECT_APPROVED',
      COALESCE(v_reason, 'Expense recorded and directly approved'),
      v_actor.admin_id, v_actor.admin_name
    );

    PERFORM public.fn_finance_write_audit(
      'EXPENSE', v_saved.id::text, 'EXPENSE_CREATED', NULL, to_jsonb(v_saved),
      COALESCE(v_reason, 'Direct-approved expense recorded'),
      v_actor.admin_id, v_actor.admin_name
    );
  ELSE
    UPDATE public.finance_expenses
    SET
      category_id = COALESCE(NULLIF(p_payload->>'categoryId', '')::uuid, category_id),
      subcategory_id = CASE WHEN p_payload ? 'subcategoryId' THEN NULLIF(p_payload->>'subcategoryId', '')::uuid ELSE subcategory_id END,
      title = COALESCE(NULLIF(trim(p_payload->>'title'), ''), title),
      title_bn = CASE WHEN p_payload ? 'titleBn' THEN NULLIF(trim(p_payload->>'titleBn'), '') ELSE title_bn END,
      description = COALESCE(NULLIF(trim(p_payload->>'description'), ''), description),
      description_bn = CASE WHEN p_payload ? 'descriptionBn' THEN NULLIF(trim(p_payload->>'descriptionBn'), '') ELSE description_bn END,
      amount = v_amount,
      expense_date = COALESCE(NULLIF(p_payload->>'expenseDate', '')::date, expense_date),
      expense_time = COALESCE(NULLIF(p_payload->>'expenseTime', '')::time, expense_time),
      responsible_name = COALESCE(NULLIF(trim(p_payload->>'responsibleName'), ''), responsible_name),
      responsible_mobile = COALESCE(NULLIF(trim(p_payload->>'responsibleMobile'), ''), responsible_mobile),
      committee_team = CASE WHEN p_payload ? 'committeeTeam' THEN NULLIF(trim(p_payload->>'committeeTeam'), '') ELSE committee_team END,
      role_responsibility = CASE WHEN p_payload ? 'roleResponsibility' THEN NULLIF(trim(p_payload->>'roleResponsibility'), '') ELSE role_responsibility END,
      purchased_item = COALESCE(NULLIF(trim(p_payload->>'purchasedItem'), ''), purchased_item),
      purchased_for = COALESCE(NULLIF(trim(p_payload->>'purchasedFor'), ''), purchased_for),
      purchased_where = COALESCE(NULLIF(trim(p_payload->>'purchasedWhere'), ''), purchased_where),
      vendor_name = COALESCE(NULLIF(trim(p_payload->>'vendorName'), ''), vendor_name),
      location = COALESCE(NULLIF(trim(p_payload->>'location'), ''), location),
      payment_source = v_payment_source,
      payment_method = COALESCE(NULLIF(v_payment_method, ''), payment_method),
      transaction_reference = CASE WHEN p_payload ? 'transactionReference' THEN NULLIF(trim(p_payload->>'transactionReference'), '') ELSE transaction_reference END,
      payment_date = COALESCE(NULLIF(p_payload->>'paymentDate', '')::date, payment_date),
      additional_notes = CASE WHEN p_payload ? 'additionalNotes' THEN NULLIF(trim(p_payload->>'additionalNotes'), '') ELSE additional_notes END,
      receipt_missing = COALESCE((p_payload->>'receiptMissing')::boolean, receipt_missing),
      missing_receipt_reason = CASE WHEN p_payload ? 'missingReceiptReason' THEN NULLIF(trim(p_payload->>'missingReceiptReason'), '') ELSE missing_receipt_reason END,
      alternative_evidence = CASE WHEN p_payload ? 'alternativeEvidence' THEN NULLIF(trim(p_payload->>'alternativeEvidence'), '') ELSE alternative_evidence END,
      verification_notes = CASE WHEN p_payload ? 'verificationNotes' THEN NULLIF(trim(p_payload->>'verificationNotes'), '') ELSE verification_notes END,
      public_visibility = COALESCE((p_payload->>'publicVisibility')::boolean, public_visibility),
      show_responsible_person = COALESCE((p_payload->>'showResponsiblePerson')::boolean, show_responsible_person),
      show_vendor = COALESCE((p_payload->>'showVendor')::boolean, show_vendor),
      status = 'APPROVED',
      approved_by = COALESCE(approved_by, v_actor.admin_id),
      approved_by_name = COALESCE(approved_by_name, v_actor.admin_name),
      approved_at = COALESCE(approved_at, NOW())
    WHERE id = v_id
    RETURNING * INTO v_saved;

    -- Re-sync linked Cash Management entry atomically when amount/source/date changes
    UPDATE public.finance_cash_transactions
    SET status = 'VOIDED',
        description = description || ' [SUPERSEDED BY CORRECTION: ' || v_reason || ']'
    WHERE linked_expense_id = v_saved.id
      AND transaction_type = 'CASH_EXPENSE'
      AND status = 'VERIFIED';

    IF v_saved.payment_source = 'CASH' THEN
      INSERT INTO public.finance_cash_transactions (
        transaction_type, amount, transaction_date, linked_expense_id, reference_no, description, created_by, created_by_name
      ) VALUES (
        'CASH_EXPENSE', v_saved.amount, v_saved.payment_date, v_saved.id, v_saved.expense_code,
        'Corrected cash expense: ' || v_saved.title, v_actor.admin_id, v_actor.admin_name
      );
    END IF;

    INSERT INTO public.finance_approval_history (
      expense_id, previous_status, new_status, decision, reason, reviewer_id, reviewer_name
    ) VALUES (
      v_saved.id, v_prev.status, v_saved.status, 'CORRECTED', v_reason, v_actor.admin_id, v_actor.admin_name
    );

    PERFORM public.fn_finance_write_audit(
      'EXPENSE', v_saved.id::text, 'EXPENSE_CORRECTED', to_jsonb(v_prev), to_jsonb(v_saved), v_reason, v_actor.admin_id, v_actor.admin_name
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'expense', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_save_expense(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_save_expense(JSONB) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
