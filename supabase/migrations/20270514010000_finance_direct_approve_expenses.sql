-- ============================================================================
-- MIGRATION: 20270514010000_finance_direct_approve_expenses.sql
-- CHANGE: Direct-Approved Expense Entry (No Approval Workflow)
--   * New expenses save directly as 'APPROVED' so bank/cash/category balances
--     update immediately while preserving created_by, created_at, receipt status,
--     and full immutable audit logs.
--   * Corrections/Edits on existing expenses record full previous/new snapshots
--     in finance_audit_logs & finance_approval_history and re-sync linked
--     finance_cash_transactions without double-counting.
--   * Voiding remains enforced with a mandatory >= 5 char reason and voids any
--     linked cash ledger outflow.
-- ============================================================================

BEGIN;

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
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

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
      (p_payload->>'amount')::numeric,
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
      UPPER(trim(p_payload->>'paymentSource')),
      UPPER(trim(p_payload->>'paymentMethod')),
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
    SELECT * INTO v_prev FROM public.finance_expenses WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Expense record not found.' USING ERRCODE = 'P0002';
    END IF;
    IF v_prev.status = 'VOIDED' THEN
      RAISE EXCEPTION 'Voided expenses cannot be edited.' USING ERRCODE = '22023';
    END IF;
    IF v_reason IS NULL OR length(v_reason) < 5 THEN
      RAISE EXCEPTION 'A correction reason (at least 5 characters) is mandatory when editing an expense.'
        USING ERRCODE = '22023';
    END IF;

    UPDATE public.finance_expenses
    SET
      category_id = COALESCE(NULLIF(p_payload->>'categoryId', '')::uuid, category_id),
      subcategory_id = CASE WHEN p_payload ? 'subcategoryId' THEN NULLIF(p_payload->>'subcategoryId', '')::uuid ELSE subcategory_id END,
      title = COALESCE(NULLIF(trim(p_payload->>'title'), ''), title),
      title_bn = CASE WHEN p_payload ? 'titleBn' THEN NULLIF(trim(p_payload->>'titleBn'), '') ELSE title_bn END,
      description = COALESCE(NULLIF(trim(p_payload->>'description'), ''), description),
      description_bn = CASE WHEN p_payload ? 'descriptionBn' THEN NULLIF(trim(p_payload->>'descriptionBn'), '') ELSE description_bn END,
      amount = COALESCE(NULLIF(p_payload->>'amount', '')::numeric, amount),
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
      payment_source = COALESCE(NULLIF(UPPER(trim(p_payload->>'paymentSource')), ''), payment_source),
      payment_method = COALESCE(NULLIF(UPPER(trim(p_payload->>'paymentMethod')), ''), payment_method),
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

    -- Re-sync linked Cash Management entry cleanly when amount/source/date changes
    UPDATE public.finance_cash_transactions
    SET status = 'VOIDED'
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

CREATE OR REPLACE FUNCTION public.rpc_finance_get_admin_dashboard()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_metrics JSONB;
  v_categories JSONB;
  v_weekly_settlements JSONB;
  v_monthly_expenses JSONB;
  v_recent_expenses JSONB;
  v_missing_receipts JSONB;
  v_sync_settings JSONB;
  v_pub_settings JSONB;
  v_layout JSONB;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  v_metrics := public.fn_finance_compute_metrics();

  SELECT COALESCE(jsonb_agg(cat_obj ORDER BY (cat_obj->>'sortOrder')::int), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'nameEn', c.name_en,
      'nameBn', c.name_bn,
      'icon', c.icon,
      'color', c.color,
      'budgetAllocated', c.budget_allocated,
      'sortOrder', c.sort_order,
      'status', c.status,
      'homepageVisible', c.homepage_visible,
      'dbSpent', COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0),
      'adjAdd', COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION'), 0),
      'adjDed', COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION'), 0),
      'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0),
      'subcategories', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', s.id,
          'categoryId', s.category_id,
          'slug', s.slug,
          'nameEn', s.name_en,
          'nameBn', s.name_bn,
          'sortOrder', s.sort_order,
          'status', s.status,
          'homepageVisible', s.homepage_visible,
          'dbSpent', COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED'), 0),
          'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED'), 0)
        ) ORDER BY s.sort_order ASC)
        FROM public.finance_expense_subcategories s
        WHERE s.category_id = c.id
      ), '[]'::jsonb)
    ) AS cat_obj
    FROM public.finance_expense_categories c
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(w)), '[]'::jsonb)
  INTO v_weekly_settlements
  FROM (
    SELECT
      to_char(date_trunc('week', settlement_date), 'YYYY-MM-DD') AS week_start,
      COALESCE(SUM(amount), 0) AS total_settled,
      COUNT(*) AS settlement_count
    FROM public.finance_bank_settlements
    WHERE status = 'VERIFIED'
    GROUP BY date_trunc('week', settlement_date)
    ORDER BY date_trunc('week', settlement_date) DESC
    LIMIT 12
  ) w;

  SELECT COALESCE(jsonb_agg(row_to_json(m)), '[]'::jsonb)
  INTO v_monthly_expenses
  FROM (
    SELECT
      to_char(date_trunc('month', expense_date), 'YYYY-MM') AS month_key,
      COALESCE(SUM(amount), 0) AS total_spent,
      COUNT(*) AS tx_count
    FROM public.finance_expenses
    WHERE status = 'APPROVED'
    GROUP BY date_trunc('month', expense_date)
    ORDER BY date_trunc('month', expense_date) DESC
    LIMIT 12
  ) m;

  SELECT COALESCE(jsonb_agg(row_to_json(re)), '[]'::jsonb)
  INTO v_recent_expenses
  FROM (
    SELECT
      e.id, e.expense_code, e.title, e.amount, e.expense_date, e.expense_time,
      e.responsible_name, e.payment_source, e.status, e.receipt_missing,
      e.created_by_name, e.created_at,
      c.name_en AS category_name_en, c.name_bn AS category_name_bn, c.color AS category_color,
      (SELECT COUNT(*) FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true) AS doc_count
    FROM public.finance_expenses e
    JOIN public.finance_expense_categories c ON c.id = e.category_id
    ORDER BY e.created_at DESC
    LIMIT 10
  ) re;

  -- Missing receipt / no-document verification follow-up list (replaces pending approvals)
  SELECT COALESCE(jsonb_agg(row_to_json(mr)), '[]'::jsonb)
  INTO v_missing_receipts
  FROM (
    SELECT
      e.id, e.expense_code, e.title, e.amount, e.expense_date, e.responsible_name,
      e.status, e.receipt_missing, e.missing_receipt_reason, e.created_by_name, e.created_at,
      c.name_en AS category_name_en,
      (SELECT COUNT(*) FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true) AS doc_count
    FROM public.finance_expenses e
    JOIN public.finance_expense_categories c ON c.id = e.category_id
    WHERE e.status <> 'VOIDED'
      AND (
        e.receipt_missing = true
        OR NOT EXISTS (SELECT 1 FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true)
      )
    ORDER BY e.created_at DESC
    LIMIT 20
  ) mr;

  SELECT to_jsonb(s) INTO v_sync_settings FROM public.finance_sync_settings s WHERE s.id = 'default';
  SELECT to_jsonb(p) INTO v_pub_settings FROM public.finance_publication_settings p WHERE p.id = 'default';
  SELECT to_jsonb(l) INTO v_layout FROM public.finance_homepage_layouts l WHERE l.id = 'default';

  RETURN jsonb_build_object(
    'metrics', v_metrics,
    'categories', v_categories,
    'weeklySettlements', v_weekly_settlements,
    'monthlyExpenses', v_monthly_expenses,
    'recentExpenses', v_recent_expenses,
    'pendingApprovals', v_missing_receipts,
    'syncSettings', v_sync_settings,
    'publicationSettings', v_pub_settings,
    'homepageLayout', v_layout
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_admin_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_admin_dashboard() TO authenticated, service_role;

COMMIT;
