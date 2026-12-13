-- ============================================================================
-- MIGRATION: 20270513030000_finance_crud_rpcs.sql
-- PLSCF-2027 CENTRAL FINANCIAL MANAGEMENT, EXPENSE TRACKING & PUBLIC TRANSPARENCY
-- PHASE 3 (ADDITIVE): AUTHORITATIVE CATEGORY, DOCUMENT, SETTLEMENT, CASH &
--                     ADJUSTMENT RPCS WITH AUTOMATIC AUDIT TRAIL LOGGING
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. CATEGORY & SUBCATEGORY MANAGEMENT RPC (SUPER ADMIN ONLY)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_manage_category(
  p_action TEXT,
  p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_act TEXT := UPPER(trim(COALESCE(p_action, '')));
  v_id UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_prev JSONB;
  v_saved JSONB;
  v_slug TEXT;
  v_ord_item JSONB;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_act = 'CREATE_CATEGORY' THEN
    v_slug := lower(regexp_replace(trim(COALESCE(p_payload->>'slug', p_payload->>'nameEn')), '[^a-zA-Z0-9]+', '-', 'g'));
    INSERT INTO public.finance_expense_categories (
      slug, name_en, name_bn, icon, color, budget_allocated, sort_order, status, homepage_visible, created_by, created_by_name
    ) VALUES (
      trim(BOTH '-' FROM v_slug) || '-' || substr(gen_random_uuid()::text, 1, 4),
      trim(p_payload->>'nameEn'),
      COALESCE(NULLIF(trim(p_payload->>'nameBn'), ''), trim(p_payload->>'nameEn')),
      COALESCE(NULLIF(trim(p_payload->>'icon'), ''), 'Coins'),
      COALESCE(NULLIF(trim(p_payload->>'color'), ''), '#0284C7'),
      COALESCE((p_payload->>'budgetAllocated')::numeric, 0),
      COALESCE((p_payload->>'sortOrder')::integer, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM public.finance_expense_categories)),
      'ACTIVE',
      COALESCE((p_payload->>'homepageVisible')::boolean, true),
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING to_jsonb(finance_expense_categories.*) INTO v_saved;

    PERFORM public.fn_finance_write_audit('CATEGORY', v_saved->>'id', 'CATEGORY_CREATED', NULL, v_saved, 'Category created', v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'category', v_saved);

  ELSIF v_act = 'UPDATE_CATEGORY' THEN
    SELECT to_jsonb(c) INTO v_prev FROM public.finance_expense_categories c WHERE c.id = v_id;
    IF v_prev IS NULL THEN RAISE EXCEPTION 'Category not found.' USING ERRCODE = 'P0002'; END IF;

    UPDATE public.finance_expense_categories
    SET
      name_en = COALESCE(NULLIF(trim(p_payload->>'nameEn'), ''), name_en),
      name_bn = COALESCE(NULLIF(trim(p_payload->>'nameBn'), ''), name_bn),
      icon = COALESCE(NULLIF(trim(p_payload->>'icon'), ''), icon),
      color = COALESCE(NULLIF(trim(p_payload->>'color'), ''), color),
      budget_allocated = COALESCE((p_payload->>'budgetAllocated')::numeric, budget_allocated),
      status = COALESCE(NULLIF(UPPER(trim(p_payload->>'status')), ''), status),
      homepage_visible = COALESCE((p_payload->>'homepageVisible')::boolean, homepage_visible)
    WHERE id = v_id
    RETURNING to_jsonb(finance_expense_categories.*) INTO v_saved;

    PERFORM public.fn_finance_write_audit('CATEGORY', v_id::text, 'CATEGORY_CHANGED', v_prev, v_saved, COALESCE(NULLIF(trim(p_payload->>'reason'), ''), 'Category updated'), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'category', v_saved);

  ELSIF v_act = 'REORDER_CATEGORIES' THEN
    FOR v_ord_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::jsonb))
    LOOP
      UPDATE public.finance_expense_categories
      SET sort_order = (v_ord_item->>'sortOrder')::integer
      WHERE id = (v_ord_item->>'id')::uuid;
    END LOOP;
    PERFORM public.fn_finance_write_audit('CATEGORY', 'bulk', 'CATEGORIES_REORDERED', NULL, p_payload->'items', 'Categories reordered', v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true);

  ELSIF v_act = 'CREATE_SUBCATEGORY' THEN
    v_slug := lower(regexp_replace(trim(COALESCE(p_payload->>'slug', p_payload->>'nameEn')), '[^a-zA-Z0-9]+', '-', 'g'));
    INSERT INTO public.finance_expense_subcategories (
      category_id, slug, name_en, name_bn, sort_order, status, homepage_visible, created_by, created_by_name
    ) VALUES (
      (p_payload->>'categoryId')::uuid,
      trim(BOTH '-' FROM v_slug) || '-' || substr(gen_random_uuid()::text, 1, 4),
      trim(p_payload->>'nameEn'),
      COALESCE(NULLIF(trim(p_payload->>'nameBn'), ''), trim(p_payload->>'nameEn')),
      COALESCE((p_payload->>'sortOrder')::integer, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM public.finance_expense_subcategories WHERE category_id = (p_payload->>'categoryId')::uuid)),
      'ACTIVE',
      COALESCE((p_payload->>'homepageVisible')::boolean, true),
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING to_jsonb(finance_expense_subcategories.*) INTO v_saved;

    PERFORM public.fn_finance_write_audit('SUBCATEGORY', v_saved->>'id', 'SUBCATEGORY_CREATED', NULL, v_saved, 'Subcategory created', v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'subcategory', v_saved);

  ELSIF v_act = 'UPDATE_SUBCATEGORY' THEN
    SELECT to_jsonb(s) INTO v_prev FROM public.finance_expense_subcategories s WHERE s.id = v_id;
    IF v_prev IS NULL THEN RAISE EXCEPTION 'Subcategory not found.' USING ERRCODE = 'P0002'; END IF;

    UPDATE public.finance_expense_subcategories
    SET
      name_en = COALESCE(NULLIF(trim(p_payload->>'nameEn'), ''), name_en),
      name_bn = COALESCE(NULLIF(trim(p_payload->>'nameBn'), ''), name_bn),
      status = COALESCE(NULLIF(UPPER(trim(p_payload->>'status')), ''), status),
      homepage_visible = COALESCE((p_payload->>'homepageVisible')::boolean, homepage_visible)
    WHERE id = v_id
    RETURNING to_jsonb(finance_expense_subcategories.*) INTO v_saved;

    PERFORM public.fn_finance_write_audit('SUBCATEGORY', v_id::text, 'SUBCATEGORY_CHANGED', v_prev, v_saved, COALESCE(NULLIF(trim(p_payload->>'reason'), ''), 'Subcategory updated'), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'subcategory', v_saved);

  ELSIF v_act = 'REORDER_SUBCATEGORIES' THEN
    FOR v_ord_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::jsonb))
    LOOP
      UPDATE public.finance_expense_subcategories
      SET sort_order = (v_ord_item->>'sortOrder')::integer
      WHERE id = (v_ord_item->>'id')::uuid;
    END LOOP;
    PERFORM public.fn_finance_write_audit('SUBCATEGORY', 'bulk', 'SUBCATEGORIES_REORDERED', NULL, p_payload->'items', 'Subcategories reordered', v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true);
  END IF;

  RAISE EXCEPTION 'Unknown category action: %', v_act USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_manage_category(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_manage_category(TEXT, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. DOCUMENT METADATA, REPLACEMENT & VISIBILITY RPC (SUPER ADMIN ONLY)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_manage_document(
  p_action TEXT,
  p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_act TEXT := UPPER(trim(COALESCE(p_action, '')));
  v_doc_id UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_prev RECORD;
  v_saved RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_act = 'ATTACH' THEN
    INSERT INTO public.finance_expense_documents (
      expense_id, document_type, original_filename, receipt_number,
      bucket_name, storage_path, thumbnail_path, file_size_bytes, mime_type, file_format,
      verification_status, public_visibility, is_current, notes, uploaded_by, uploaded_by_name
    ) VALUES (
      (p_payload->>'expenseId')::uuid,
      UPPER(trim(p_payload->>'documentType')),
      trim(p_payload->>'originalFilename'),
      NULLIF(trim(p_payload->>'receiptNumber'), ''),
      COALESCE(NULLIF(trim(p_payload->>'bucketName'), ''), 'finance-documents'),
      trim(p_payload->>'storagePath'),
      NULLIF(trim(p_payload->>'thumbnailPath'), ''),
      (p_payload->>'fileSizeBytes')::bigint,
      trim(p_payload->>'mimeType'),
      UPPER(trim(p_payload->>'fileFormat')),
      'PENDING',
      COALESCE(NULLIF(UPPER(trim(p_payload->>'publicVisibility')), ''), 'ADMIN_ONLY'),
      true,
      NULLIF(trim(p_payload->>'notes'), ''),
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING * INTO v_saved;

    PERFORM public.fn_finance_write_audit('DOCUMENT', v_saved.id::text, 'RECEIPT_UPLOADED', NULL, to_jsonb(v_saved), 'Document attached to expense', v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'document', to_jsonb(v_saved));

  ELSIF v_act = 'REPLACE' THEN
    SELECT * INTO v_prev FROM public.finance_expense_documents WHERE id = v_doc_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Document not found.' USING ERRCODE = 'P0002'; END IF;

    INSERT INTO public.finance_expense_documents (
      expense_id, document_type, original_filename, receipt_number,
      bucket_name, storage_path, thumbnail_path, file_size_bytes, mime_type, file_format,
      verification_status, public_visibility, is_current, notes, uploaded_by, uploaded_by_name
    ) VALUES (
      v_prev.expense_id,
      COALESCE(NULLIF(UPPER(trim(p_payload->>'documentType')), ''), v_prev.document_type),
      trim(p_payload->>'originalFilename'),
      COALESCE(NULLIF(trim(p_payload->>'receiptNumber'), ''), v_prev.receipt_number),
      COALESCE(NULLIF(trim(p_payload->>'bucketName'), ''), 'finance-documents'),
      trim(p_payload->>'storagePath'),
      NULLIF(trim(p_payload->>'thumbnailPath'), ''),
      (p_payload->>'fileSizeBytes')::bigint,
      trim(p_payload->>'mimeType'),
      UPPER(trim(p_payload->>'fileFormat')),
      'PENDING',
      COALESCE(NULLIF(UPPER(trim(p_payload->>'publicVisibility')), ''), v_prev.public_visibility),
      true,
      NULLIF(trim(p_payload->>'notes'), ''),
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING * INTO v_saved;

    UPDATE public.finance_expense_documents
    SET is_current = false,
        verification_status = 'REPLACED',
        replaced_by_document_id = v_saved.id
    WHERE id = v_prev.id;

    PERFORM public.fn_finance_write_audit('DOCUMENT', v_saved.id::text, 'RECEIPT_REPLACED', to_jsonb(v_prev), to_jsonb(v_saved), COALESCE(NULLIF(trim(p_payload->>'reason'), ''), 'Document replaced'), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'document', to_jsonb(v_saved));

  ELSIF v_act = 'UPDATE_POLICY' THEN
    SELECT * INTO v_prev FROM public.finance_expense_documents WHERE id = v_doc_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Document not found.' USING ERRCODE = 'P0002'; END IF;

    UPDATE public.finance_expense_documents
    SET
      verification_status = COALESCE(NULLIF(UPPER(trim(p_payload->>'verificationStatus')), ''), verification_status),
      public_visibility = COALESCE(NULLIF(UPPER(trim(p_payload->>'publicVisibility')), ''), public_visibility),
      notes = CASE WHEN p_payload ? 'notes' THEN NULLIF(trim(p_payload->>'notes'), '') ELSE notes END
    WHERE id = v_doc_id
    RETURNING * INTO v_saved;

    PERFORM public.fn_finance_write_audit('DOCUMENT', v_doc_id::text, 'DOCUMENT_POLICY_UPDATED', to_jsonb(v_prev), to_jsonb(v_saved), COALESCE(NULLIF(trim(p_payload->>'reason'), ''), 'Document visibility/verification updated'), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'document', to_jsonb(v_saved));
  END IF;

  RAISE EXCEPTION 'Unknown document action: %', v_act USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_manage_document(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_manage_document(TEXT, JSONB) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. BANK SETTLEMENT, CASH TRANSACTION & MANUAL ADJUSTMENT RPCS
-- ----------------------------------------------------------------------------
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
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_void_id IS NOT NULL THEN
    SELECT * INTO v_prev FROM public.finance_bank_settlements WHERE id = v_void_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Settlement not found.' USING ERRCODE = 'P0002'; END IF;
    UPDATE public.finance_bank_settlements SET status = 'VOIDED' WHERE id = v_void_id RETURNING * INTO v_saved;
    PERFORM public.fn_finance_write_audit('SETTLEMENT', v_void_id::text, 'SETTLEMENT_VOIDED', to_jsonb(v_prev), to_jsonb(v_saved), COALESCE(NULLIF(trim(p_payload->>'reason'), ''), 'Settlement voided'), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'settlement', to_jsonb(v_saved));
  END IF;

  INSERT INTO public.finance_bank_settlements (
    settlement_date, amount, bank_reference, transaction_reference, bank_account_label,
    statement_bucket, statement_storage_path, statement_filename, description, status, created_by, created_by_name
  ) VALUES (
    (p_payload->>'settlementDate')::date,
    (p_payload->>'amount')::numeric,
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

REVOKE ALL ON FUNCTION public.rpc_finance_save_bank_settlement(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_save_bank_settlement(JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_save_cash_transaction(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_saved RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  INSERT INTO public.finance_cash_transactions (
    transaction_type, amount, transaction_date, reference_no, description, status, created_by, created_by_name
  ) VALUES (
    UPPER(trim(p_payload->>'transactionType')),
    (p_payload->>'amount')::numeric,
    COALESCE(NULLIF(p_payload->>'transactionDate', '')::date, CURRENT_DATE),
    NULLIF(trim(p_payload->>'referenceNo'), ''),
    trim(p_payload->>'description'),
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit('CASH', v_saved.id::text, 'CASH_TRANSACTION_CREATED', NULL, to_jsonb(v_saved), v_saved.description, v_actor.admin_id, v_actor.admin_name);
  RETURN jsonb_build_object('success', true, 'cashTransaction', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_save_cash_transaction(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_save_cash_transaction(JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_manage_adjustment(
  p_action TEXT,
  p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_act TEXT := UPPER(trim(COALESCE(p_action, '')));
  v_id UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_prev RECORD;
  v_saved RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_act = 'CREATE' THEN
    INSERT INTO public.finance_adjustments (
      target_metric, category_id, subcategory_id, adjustment_type, amount,
      effective_date, reason, supporting_bucket, supporting_storage_path, supporting_filename,
      approval_status, approved_by, approved_by_name, approved_at, created_by, created_by_name
    ) VALUES (
      UPPER(trim(p_payload->>'targetMetric')),
      NULLIF(p_payload->>'categoryId', '')::uuid,
      NULLIF(p_payload->>'subcategoryId', '')::uuid,
      UPPER(trim(p_payload->>'adjustmentType')),
      (p_payload->>'amount')::numeric,
      COALESCE(NULLIF(p_payload->>'effectiveDate', '')::date, CURRENT_DATE),
      trim(p_payload->>'reason'),
      NULLIF(trim(p_payload->>'supportingBucket'), ''),
      NULLIF(trim(p_payload->>'supportingStoragePath'), ''),
      NULLIF(trim(p_payload->>'supportingFilename'), ''),
      CASE WHEN COALESCE((p_payload->>'autoApprove')::boolean, false) THEN 'APPROVED' ELSE 'PENDING' END,
      CASE WHEN COALESCE((p_payload->>'autoApprove')::boolean, false) THEN v_actor.admin_id ELSE NULL END,
      CASE WHEN COALESCE((p_payload->>'autoApprove')::boolean, false) THEN v_actor.admin_name ELSE NULL END,
      CASE WHEN COALESCE((p_payload->>'autoApprove')::boolean, false) THEN NOW() ELSE NULL END,
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING * INTO v_saved;

    PERFORM public.fn_finance_write_audit('ADJUSTMENT', v_saved.id::text, 'ADJUSTMENT_CREATED', NULL, to_jsonb(v_saved), v_saved.reason, v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'adjustment', to_jsonb(v_saved));

  ELSIF v_act IN ('APPROVE', 'REJECT', 'VOID') THEN
    SELECT * INTO v_prev FROM public.finance_adjustments WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Adjustment not found.' USING ERRCODE = 'P0002'; END IF;

    UPDATE public.finance_adjustments
    SET
      approval_status = CASE v_act WHEN 'APPROVE' THEN 'APPROVED' WHEN 'REJECT' THEN 'REJECTED' ELSE 'VOIDED' END,
      approved_by = CASE WHEN v_act = 'APPROVE' THEN v_actor.admin_id ELSE approved_by END,
      approved_by_name = CASE WHEN v_act = 'APPROVE' THEN v_actor.admin_name ELSE approved_by_name END,
      approved_at = CASE WHEN v_act = 'APPROVE' THEN NOW() ELSE approved_at END
    WHERE id = v_id
    RETURNING * INTO v_saved;

    PERFORM public.fn_finance_write_audit('ADJUSTMENT', v_id::text, 'ADJUSTMENT_' || v_act, to_jsonb(v_prev), to_jsonb(v_saved), COALESCE(NULLIF(trim(p_payload->>'reason'), ''), v_prev.reason), v_actor.admin_id, v_actor.admin_name);
    RETURN jsonb_build_object('success', true, 'adjustment', to_jsonb(v_saved));
  END IF;

  RAISE EXCEPTION 'Unknown adjustment action: %', v_act USING ERRCODE = '22023';
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_manage_adjustment(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_manage_adjustment(TEXT, JSONB) TO authenticated, service_role;

COMMIT;
