-- ============================================================================
-- Migration: 20270605000000_hotfix_audit_columns_reporting_and_guardian_rls.sql
-- Purpose:
--   Production Hotfix addressing issues verified in POST_DEPLOYMENT_VERIFICATION_AUDIT.md:
--   PHASE 1: Fix audit log INSERT columns in manual_registration_audit_logs
--            (registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data)
--            and finance_audit_logs
--            (entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name),
--            plus additive financial_rejection_reason column guard on manual_registrations.
--   PHASE 3: Integrate v_finance_authoritative_reg_collections into
--            rpc_finance_get_official_report_data, rpc_finance_get_revenue_source_details,
--            and rpc_finance_get_account_history without double counting.
--   PHASE 4: Drop permissive legacy anon/auth policies on public.guardian_registrations_2027
--            while preserving admin/staff RLS, service_role, and SECURITY DEFINER public flows.
-- Safety:
--   - Additive & backward-compatible; zero historical row deletions or balance rewrites.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 0. SCHEMA GUARD FOR REJECTION REASON COLUMN
-- ============================================================================
ALTER TABLE public.manual_registrations
  ADD COLUMN IF NOT EXISTS financial_rejection_reason TEXT;

-- ============================================================================
-- 1. CENTRAL FINANCE POSTING ENGINE (FIXED finance_audit_logs COLUMNS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_post_manual_financial_to_central_finance(
  p_manual_id TEXT,
  p_actor_id TEXT DEFAULT 'SYSTEM',
  p_actor_name TEXT DEFAULT 'System',
  p_verify_bank_receipt BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_rec           public.manual_registrations%ROWTYPE;
  v_provider      TEXT;
  v_principal     NUMERIC(14,2);
  v_posting_key   TEXT;
  v_existing_hcs  public.finance_hand_cash_collections%ROWTYPE;
  v_hcs_id        UUID;
  v_cash_tx_id    UUID;
  v_receipt_code  TEXT;
  v_col_date      DATE;
  v_target_reg_id TEXT;
  v_bank_verified BOOLEAN;
  v_actor_id_safe TEXT := COALESCE(NULLIF(trim(p_actor_id), ''), 'SYSTEM');
  v_actor_nm_safe TEXT := COALESCE(NULLIF(trim(p_actor_name), ''), v_actor_id_safe);
BEGIN
  IF p_manual_id IS NULL OR trim(p_manual_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_ID', 'message', 'Manual registration ID is required.');
  END IF;

  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  SELECT * INTO v_rec
  FROM public.manual_registrations
  WHERE id = p_manual_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found for financial posting.');
  END IF;

  IF COALESCE(v_rec.financial_approval_status, 'pending') <> 'approved' OR COALESCE(v_rec.payment_status, 'pending') <> 'paid' THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FINANCIALLY_APPROVED', 'message', 'Manual financial approval is required before posting to Central Finance.');
  END IF;

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_principal := ROUND(
    CASE
      WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount
      ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0)
    END,
    2
  );

  IF v_principal <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Authoritative registration principal must be greater than zero.');
  END IF;

  v_posting_key := 'MANREG:' || v_rec.id || ':' || v_provider;
  v_col_date := COALESCE((v_rec.financial_approved_at AT TIME ZONE 'Asia/Dhaka')::date, (NOW() AT TIME ZONE 'Asia/Dhaka')::date);
  v_target_reg_id := CASE
    WHEN v_rec.category = 'guardian' THEN COALESCE(NULLIF(trim(v_rec.linked_guardian_id), ''), v_rec.id)
    ELSE v_rec.id
  END;

  IF v_rec.finance_posting_status IN ('POSTED', 'RECONCILED_EXISTING')
     AND v_rec.finance_posting_key = v_posting_key
  THEN
    IF v_provider = 'MANUAL_BANK' AND p_verify_bank_receipt IS TRUE AND COALESCE(v_rec.bank_receipt_verified, false) IS FALSE THEN
      UPDATE public.manual_registrations
      SET bank_receipt_verified = true,
          bank_receipt_verified_by = v_actor_nm_safe,
          bank_receipt_verified_at = NOW(),
          updated_at = NOW()
      WHERE id = v_rec.id;

      UPDATE public.registrations_2027
      SET bank_receipt_verified = true,
          bank_receipt_verified_by = v_actor_nm_safe,
          bank_receipt_verified_at = NOW()
      WHERE id = v_rec.id;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', true,
      'provider', v_provider,
      'postingKey', v_posting_key,
      'handCashCollectionId', v_rec.finance_hand_cash_collection_id,
      'cashTransactionId', v_rec.finance_cash_transaction_id
    );
  END IF;

  -- Branch 1: Hand Cash -> finance_hand_cash_collections + finance_cash_transactions (CASH_RECEIVED)
  IF v_provider = 'MANUAL_CASH' THEN
    SELECT * INTO v_existing_hcs
    FROM public.finance_hand_cash_collections
    WHERE status = 'VERIFIED'
      AND (
        manual_registration_id = v_rec.id
        OR finance_posting_key = v_posting_key
        OR upper(COALESCE(registration_id, '')) = upper(v_target_reg_id)
      )
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.manual_registrations
      SET gateway_provider = 'MANUAL_CASH',
          finance_posting_key = v_posting_key,
          finance_posted_at = COALESCE(finance_posted_at, NOW()),
          finance_hand_cash_collection_id = v_existing_hcs.id,
          finance_cash_transaction_id = v_existing_hcs.cash_transaction_id,
          finance_posting_status = 'POSTED',
          updated_at = NOW()
      WHERE id = v_rec.id;

      RETURN jsonb_build_object(
        'success', true,
        'alreadyPosted', true,
        'provider', 'MANUAL_CASH',
        'postingKey', v_posting_key,
        'handCashCollectionId', v_existing_hcs.id,
        'cashTransactionId', v_existing_hcs.cash_transaction_id
      );
    END IF;

    v_hcs_id := gen_random_uuid();
    v_receipt_code := 'HCS-' || lpad(nextval('seq_finance_hand_cash_code')::text, 5, '0');

    INSERT INTO public.finance_hand_cash_collections (
      id, receipt_code, collection_type, payer_name, mobile_number, email, batch_name,
      registration_id, linked_existing_registration, marked_registration_paid,
      registration_amount, donation_amount, total_amount, gateway_charge,
      purpose, collection_date, notes, is_anonymous, status,
      registration_source, manual_registration_id, finance_posting_key,
      created_by, created_by_name
    ) VALUES (
      v_hcs_id,
      v_receipt_code,
      'CASH_REGISTRATION',
      v_rec.full_name,
      v_rec.mobile_number,
      v_rec.email,
      v_rec.batch_name,
      v_target_reg_id,
      false,
      true,
      v_principal,
      0,
      v_principal,
      0,
      format('Venue Desk Hand Cash Registration (%s)%s',
        initcap(v_rec.category),
        CASE WHEN v_rec.category = 'guardian' AND v_rec.linked_student_reg_id IS NOT NULL
          THEN ' [Student: ' || v_rec.linked_student_reg_id || ']'
          ELSE '' END
      ),
      v_col_date,
      COALESCE(v_rec.financial_notes, v_rec.notes, 'Auto-posted from Venue Registration Desk financial approval'),
      false,
      'VERIFIED',
      'manual_venue',
      v_rec.id,
      v_posting_key,
      v_actor_id_safe,
      v_actor_nm_safe
    );

    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, reference_no, description,
      status, hand_cash_collection_id, manual_registration_id, finance_posting_key,
      created_by, created_by_name
    ) VALUES (
      'CASH_RECEIVED',
      v_principal,
      v_col_date,
      v_receipt_code,
      format('Venue Hand Cash Reg (%s): %s [%s]', initcap(v_rec.category), v_rec.full_name, v_rec.id),
      'VERIFIED',
      v_hcs_id,
      v_rec.id,
      v_posting_key,
      v_actor_id_safe,
      v_actor_nm_safe
    )
    RETURNING id INTO v_cash_tx_id;

    UPDATE public.finance_hand_cash_collections
    SET cash_transaction_id = v_cash_tx_id
    WHERE id = v_hcs_id;

    UPDATE public.manual_registrations
    SET gateway_provider = 'MANUAL_CASH',
        finance_posting_key = v_posting_key,
        finance_posted_at = NOW(),
        finance_hand_cash_collection_id = v_hcs_id,
        finance_cash_transaction_id = v_cash_tx_id,
        finance_posting_status = 'POSTED',
        updated_at = NOW()
    WHERE id = v_rec.id;

    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION_CASH',
      v_rec.id,
      'MANUAL_CASH_POSTED',
      NULL,
      jsonb_build_object(
        'manualId', v_rec.id,
        'receiptCode', v_receipt_code,
        'handCashCollectionId', v_hcs_id,
        'cashTransactionId', v_cash_tx_id,
        'amount', v_principal,
        'postingKey', v_posting_key
      ),
      format('Auto-posted Venue Hand Cash registration %s (BDT %s) to Central Finance cash ledger.', v_rec.id, v_principal),
      v_actor_id_safe,
      v_actor_nm_safe
    );

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', false,
      'provider', 'MANUAL_CASH',
      'receiptCode', v_receipt_code,
      'postingKey', v_posting_key,
      'handCashCollectionId', v_hcs_id,
      'cashTransactionId', v_cash_tx_id
    );
  END IF;

  -- Branch 2: Direct bKash -> electronic Registration Payment (non-PayStation wallet until transferred)
  IF v_provider = 'MANUAL_BKASH' THEN
    UPDATE public.manual_registrations
    SET gateway_provider = 'MANUAL_BKASH',
        finance_posting_key = v_posting_key,
        finance_posted_at = NOW(),
        finance_posting_status = 'POSTED',
        updated_at = NOW()
    WHERE id = v_rec.id;

    UPDATE public.registrations_2027
    SET gateway_provider = 'MANUAL_BKASH',
        finance_posting_key = v_posting_key
    WHERE id = v_rec.id;

    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION_BKASH',
      v_rec.id,
      'MANUAL_DIRECT_BKASH_VERIFIED',
      NULL,
      jsonb_build_object(
        'manualId', v_rec.id,
        'reference', COALESCE(v_rec.financial_reference, v_rec.transaction_id),
        'amount', v_principal,
        'postingKey', v_posting_key
      ),
      format('Verified Venue Direct bKash registration %s (BDT %s). Tracked in Direct bKash wallet balance.', v_rec.id, v_principal),
      v_actor_id_safe,
      v_actor_nm_safe
    );

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', false,
      'provider', 'MANUAL_BKASH',
      'postingKey', v_posting_key
    );
  END IF;

  -- Branch 3: Direct Bank Transfer -> verified receipt increases Available Bank Balance
  IF v_provider = 'MANUAL_BANK' THEN
    v_bank_verified := COALESCE(p_verify_bank_receipt, v_rec.bank_receipt_verified, true);

    UPDATE public.manual_registrations
    SET gateway_provider = 'MANUAL_BANK',
        bank_receipt_verified = v_bank_verified,
        bank_receipt_verified_by = CASE WHEN v_bank_verified THEN v_actor_nm_safe ELSE bank_receipt_verified_by END,
        bank_receipt_verified_at = CASE WHEN v_bank_verified THEN COALESCE(bank_receipt_verified_at, NOW()) ELSE bank_receipt_verified_at END,
        finance_posting_key = v_posting_key,
        finance_posted_at = NOW(),
        finance_posting_status = 'POSTED',
        updated_at = NOW()
    WHERE id = v_rec.id;

    UPDATE public.registrations_2027
    SET gateway_provider = 'MANUAL_BANK',
        bank_receipt_verified = v_bank_verified,
        bank_receipt_verified_by = CASE WHEN v_bank_verified THEN v_actor_nm_safe ELSE bank_receipt_verified_by END,
        bank_receipt_verified_at = CASE WHEN v_bank_verified THEN COALESCE(bank_receipt_verified_at, NOW()) ELSE bank_receipt_verified_at END,
        finance_posting_key = v_posting_key
    WHERE id = v_rec.id;

    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION_BANK',
      v_rec.id,
      'MANUAL_BANK_TRANSFER_POSTED',
      NULL,
      jsonb_build_object(
        'manualId', v_rec.id,
        'reference', COALESCE(v_rec.financial_reference, v_rec.transaction_id),
        'amount', v_principal,
        'bankReceiptVerified', v_bank_verified,
        'postingKey', v_posting_key
      ),
      format('Posted Venue Direct Bank Transfer registration %s (BDT %s, receiptVerified=%s).', v_rec.id, v_principal, v_bank_verified),
      v_actor_id_safe,
      v_actor_nm_safe
    );

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', false,
      'provider', 'MANUAL_BANK',
      'bankReceiptVerified', v_bank_verified,
      'postingKey', v_posting_key
    );
  END IF;

  -- Branch 4: PAYSTATION (must already be server-verified)
  UPDATE public.manual_registrations
  SET gateway_provider = 'PAYSTATION',
      finance_posting_key = v_posting_key,
      finance_posted_at = COALESCE(finance_posted_at, NOW()),
      finance_posting_status = 'POSTED',
      updated_at = NOW()
  WHERE id = v_rec.id;

  RETURN jsonb_build_object(
    'success', true,
    'alreadyPosted', false,
    'provider', 'PAYSTATION',
    'postingKey', v_posting_key
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_post_manual_financial_to_central_finance(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_post_manual_financial_to_central_finance(TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

-- ============================================================================
-- 2. VENUE DESK RPCs (FIXED manual_registration_audit_logs & finance_audit_logs)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_lookup_student_for_manual_guardian(
  p_student_reg_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_clean_id   TEXT := upper(trim(COALESCE(p_student_reg_id, '')));
  v_reg        RECORD;
  v_man        RECORD;
  v_guard      RECORD;
  v_man_guard  RECORD;
  v_eligible   BOOLEAN := false;
  v_has_existing BOOLEAN := false;
  v_existing_id TEXT := NULL;
  v_existing_status TEXT := NULL;
  v_existing_pay_status TEXT := NULL;
BEGIN
  IF NOT v_is_service AND NOT v_is_console
     AND v_actor_role NOT IN ('super_admin', 'admin', 'registration_officer', 'finance_manager', 'moderator')
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Admin authentication required.');
  END IF;

  IF v_clean_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_STUDENT_REG_ID', 'message', 'Student registration number is required.');
  END IF;

  SELECT
    id, full_name, full_name_bn, category, gender, batch_name, passing_year,
    current_class, mobile_number, student_id, payment_status,
    registration_approval_status, has_parent, parent_name, registration_type,
    gateway_environment
  INTO v_reg
  FROM public.registrations_2027
  WHERE upper(id) = v_clean_id
    AND COALESCE(gateway_environment, 'production') = 'production'
  LIMIT 1;

  IF FOUND THEN
    IF COALESCE(v_reg.registration_approval_status, 'approved') = 'rejected'
       OR lower(COALESCE(v_reg.payment_status, '')) = 'rejected'
    THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'STUDENT_REJECTED',
        'message', format('Registration %s is rejected and cannot host a Guardian pass.', v_reg.id)
      );
    END IF;

    v_eligible := public.is_guardian_eligible(v_reg.category, v_reg.gender, v_reg.current_class);

    SELECT id, registration_approval_status, payment_status
    INTO v_guard
    FROM public.guardian_registrations_2027
    WHERE upper(student_registration_id) = v_clean_id
      AND COALESCE(registration_approval_status, 'approved') <> 'rejected'
    LIMIT 1;

    IF FOUND THEN
      v_has_existing := true;
      v_existing_id := v_guard.id;
      v_existing_status := v_guard.registration_approval_status;
      v_existing_pay_status := v_guard.payment_status;
    ELSIF COALESCE(v_reg.has_parent, false) IS TRUE THEN
      v_has_existing := true;
      v_existing_id := COALESCE(v_reg.id || '-GRD', v_reg.id);
      v_existing_status := COALESCE(v_reg.registration_approval_status, 'approved');
      v_existing_pay_status := v_reg.payment_status;
    END IF;

    IF NOT v_has_existing THEN
      SELECT id, registration_approval_status, payment_status
      INTO v_man_guard
      FROM public.manual_registrations
      WHERE upper(COALESCE(linked_student_reg_id, '')) = v_clean_id
        AND category = 'guardian'
        AND registration_approval_status <> 'rejected'
        AND payment_status <> 'rejected'
      LIMIT 1;

      IF FOUND THEN
        v_has_existing := true;
        v_existing_id := v_man_guard.id;
        v_existing_status := v_man_guard.registration_approval_status;
        v_existing_pay_status := v_man_guard.payment_status;
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'source', 'registrations_2027',
      'isApprovedInMain', true,
      'eligible', v_eligible,
      'alreadyHasGuardian', v_has_existing,
      'existingGuardianId', v_existing_id,
      'existingGuardianApprovalStatus', v_existing_status,
      'existingGuardianPaymentStatus', v_existing_pay_status,
      'student', jsonb_build_object(
        'id', v_reg.id,
        'fullName', v_reg.full_name,
        'fullNameBn', v_reg.full_name_bn,
        'category', v_reg.category,
        'gender', v_reg.gender,
        'batchName', v_reg.batch_name,
        'passingYear', v_reg.passing_year,
        'currentClass', v_reg.current_class,
        'mobileNumber', v_reg.mobile_number,
        'studentId', v_reg.student_id,
        'paymentStatus', v_reg.payment_status,
        'registrationApprovalStatus', COALESCE(v_reg.registration_approval_status, 'approved'),
        'registrationType', COALESCE(v_reg.registration_type, 'online')
      )
    );
  END IF;

  SELECT
    id, full_name, full_name_bn, category, gender, batch_name, passing_year,
    current_class, mobile_number, student_id, payment_status,
    registration_approval_status, has_parent, registration_type
  INTO v_man
  FROM public.manual_registrations
  WHERE upper(id) = v_clean_id
    AND category IN ('former', 'current')
    AND registration_approval_status <> 'rejected'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'STUDENT_NOT_FOUND',
      'message', format('No active Former or Current Student registration found for "%s".', v_clean_id)
    );
  END IF;

  v_eligible := public.is_guardian_eligible(v_man.category, v_man.gender, v_man.current_class);

  SELECT id, registration_approval_status, payment_status
  INTO v_man_guard
  FROM public.manual_registrations
  WHERE upper(COALESCE(linked_student_reg_id, '')) = v_clean_id
    AND category = 'guardian'
    AND registration_approval_status <> 'rejected'
    AND payment_status <> 'rejected'
  LIMIT 1;

  IF FOUND THEN
    v_has_existing := true;
    v_existing_id := v_man_guard.id;
    v_existing_status := v_man_guard.registration_approval_status;
    v_existing_pay_status := v_man_guard.payment_status;
  ELSIF COALESCE(v_man.has_parent, false) IS TRUE THEN
    v_has_existing := true;
    v_existing_id := v_man.id || '-GRD';
    v_existing_status := v_man.registration_approval_status;
    v_existing_pay_status := v_man.payment_status;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'source', 'manual_registrations',
    'isApprovedInMain', false,
    'eligible', v_eligible,
    'alreadyHasGuardian', v_has_existing,
    'existingGuardianId', v_existing_id,
    'existingGuardianApprovalStatus', v_existing_status,
    'existingGuardianPaymentStatus', v_existing_pay_status,
    'student', jsonb_build_object(
      'id', v_man.id,
      'fullName', v_man.full_name,
      'fullNameBn', v_man.full_name_bn,
      'category', v_man.category,
      'gender', v_man.gender,
      'batchName', v_man.batch_name,
      'passingYear', v_man.passing_year,
      'currentClass', v_man.current_class,
      'mobileNumber', v_man.mobile_number,
      'studentId', v_man.student_id,
      'paymentStatus', v_man.payment_status,
      'registrationApprovalStatus', v_man.registration_approval_status,
      'registrationType', COALESCE(v_man.registration_type, 'manual_venue')
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_lookup_student_for_manual_guardian(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_lookup_student_for_manual_guardian(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_create_manual_registration(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role     TEXT := COALESCE(public.current_admin_role(), '');
  v_id             TEXT;
  v_qr_token       TEXT;
  v_category       TEXT;
  v_full_name      TEXT;
  v_mobile         TEXT;
  v_batch          TEXT;
  v_tshirt         TEXT;
  v_gender         TEXT;
  v_student_id     TEXT;
  v_created_by_id  TEXT;
  v_created_by_nm  TEXT;
  v_reg_fee        NUMERIC(14,2);
  v_parent_fee     NUMERIC(14,2) := 0;
  v_fin_amount     NUMERIC(14,2);
  v_gateway_charge NUMERIC(14,2) := 0;
  v_pay_method     TEXT;
  v_gw_provider    TEXT;
  v_fin_method     TEXT;
  v_fin_ref        TEXT;
  v_linked_stu_id  TEXT;
  v_linked_stu_nm  TEXT;
  v_linked_stu_cat TEXT;
  v_linked_stu_bat TEXT;
  v_parent_rel     TEXT;
  v_parent_age     TEXT;
  v_parent_photo   TEXT;
  v_lookup         JSONB;
  v_inserted       public.manual_registrations%ROWTYPE;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND v_actor_role NOT IN ('super_admin', 'admin', 'registration_officer')
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Only Registration Officer, Admin, or Super Admin can create manual registrations.');
  END IF;

  v_category  := lower(trim(COALESCE(p_payload->>'category', 'former')));
  v_full_name := trim(COALESCE(p_payload->>'full_name', ''));
  v_mobile    := trim(COALESCE(p_payload->>'mobile_number', ''));
  v_batch     := trim(COALESCE(p_payload->>'batch_name', ''));
  v_tshirt    := COALESCE(NULLIF(trim(COALESCE(p_payload->>'t_shirt_size', '')), ''), CASE WHEN v_category = 'guardian' THEN 'N/A' ELSE 'L' END);
  v_gender    := NULLIF(lower(trim(COALESCE(p_payload->>'gender', ''))), '');
  v_student_id := NULLIF(trim(COALESCE(p_payload->>'student_id', '')), '');
  v_created_by_id := COALESCE(NULLIF(trim(COALESCE(p_payload->>'created_by_admin_id', '')), ''), 'STAFF');
  v_created_by_nm := COALESCE(NULLIF(trim(COALESCE(p_payload->>'created_by_admin_name', '')), ''), 'Registration Officer');

  IF v_category NOT IN ('former', 'current', 'guardian') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Category must be former, current, or guardian.');
  END IF;

  IF v_gender IS NOT NULL AND v_gender NOT IN ('male', 'female') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Gender must be male or female.');
  END IF;

  IF length(v_full_name) < 2 THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Full name must be at least 2 characters.');
  END IF;

  IF v_mobile = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Mobile number is required.');
  END IF;

  BEGIN
    v_fin_amount := ROUND(COALESCE(
      NULLIF(p_payload->>'financial_amount', '')::numeric,
      NULLIF(p_payload->>'registration_fee', '')::numeric
    ), 2);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be a valid finite number.');
  END;

  IF v_fin_amount IS NULL OR v_fin_amount <= 0 OR v_fin_amount > 1000000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Authoritative custom payment amount must be strictly greater than zero.');
  END IF;

  v_reg_fee := COALESCE(ROUND(NULLIF(p_payload->>'registration_fee', '')::numeric, 2), v_fin_amount);
  IF v_reg_fee <= 0 THEN
    v_reg_fee := v_fin_amount;
  END IF;

  IF v_category = 'guardian' THEN
    v_linked_stu_id := upper(trim(COALESCE(p_payload->>'linked_student_reg_id', '')));
    v_parent_rel    := NULLIF(trim(COALESCE(p_payload->>'parent_relation', p_payload->>'guardian_relation', '')), '');
    v_parent_age    := NULLIF(trim(COALESCE(p_payload->>'parent_age', p_payload->>'guardian_age', '')), '');
    v_parent_photo  := NULLIF(trim(COALESCE(p_payload->>'parent_photo_url', p_payload->>'photo_url', '')), '');

    IF v_linked_stu_id = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'STUDENT_REG_REQUIRED', 'message', 'Linked Student Registration Number is required for Guardian registration.');
    END IF;

    IF v_parent_rel IS NULL OR lower(v_parent_rel) NOT IN ('father', 'mother', 'sister', 'husband') THEN
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Guardian relation must be Father, Mother, Sister, or Husband.');
    END IF;

    IF v_parent_photo IS NULL OR v_parent_photo = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Guardian portrait photo is required.');
    END IF;

    v_lookup := public.rpc_lookup_student_for_manual_guardian(v_linked_stu_id);
    IF COALESCE((v_lookup->>'success')::boolean, false) IS NOT TRUE THEN
      RETURN v_lookup;
    END IF;

    IF COALESCE((v_lookup->>'eligible')::boolean, false) IS NOT TRUE THEN
      RETURN jsonb_build_object('success', false, 'error', 'GUARDIAN_NOT_ELIGIBLE', 'message', 'Linked student is not eligible for a Guardian pass under reunion policy.');
    END IF;

    IF COALESCE((v_lookup->>'alreadyHasGuardian')::boolean, false) IS TRUE THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_GUARDIAN',
        'message', format('Student %s already has a registered/pending Guardian (%s). Duplicate guardian fee is not allowed.', v_linked_stu_id, COALESCE(v_lookup->>'existingGuardianId', 'Existing'))
      );
    END IF;

    v_linked_stu_nm  := v_lookup->'student'->>'fullName';
    v_linked_stu_cat := v_lookup->'student'->>'category';
    v_linked_stu_bat := v_lookup->'student'->>'batchName';
    IF v_batch = '' THEN
      v_batch := COALESCE('Guardian · ' || COALESCE(v_linked_stu_bat, v_linked_stu_id), 'Guardian');
    END IF;
    v_parent_fee := v_fin_amount;
    v_reg_fee    := v_fin_amount;
  ELSE
    IF v_batch = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Batch or Class is required.');
    END IF;

    IF COALESCE((p_payload->>'has_parent')::boolean, false) IS TRUE THEN
      v_parent_fee := COALESCE(ROUND(NULLIF(p_payload->>'parent_fee', '')::numeric, 2), 0);
      v_reg_fee := GREATEST(0, v_fin_amount - v_parent_fee);
    END IF;
  END IF;

  v_pay_method  := public.fn_normalize_manual_payment_method(COALESCE(p_payload->>'payment_method', p_payload->>'financial_method', 'cash'));
  v_gw_provider := public.fn_resolve_manual_gateway_provider(v_pay_method, p_payload->>'gateway_provider');
  v_fin_method  := COALESCE(
    NULLIF(trim(COALESCE(p_payload->>'financial_method', '')), ''),
    CASE v_gw_provider
      WHEN 'MANUAL_CASH' THEN 'Hand Cash'
      WHEN 'MANUAL_BKASH' THEN 'Direct bKash'
      WHEN 'MANUAL_BANK' THEN 'Bank Transfer'
      ELSE 'PayStation'
    END
  );
  v_fin_ref := NULLIF(trim(COALESCE(p_payload->>'financial_reference', p_payload->>'transaction_id', '')), '');

  IF v_gw_provider IN ('MANUAL_BKASH', 'MANUAL_BANK') AND v_fin_ref IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REFERENCE_REQUIRED',
      'message', format('%s requires a valid transaction or slip reference.', v_fin_method)
    );
  END IF;

  IF v_gw_provider = 'PAYSTATION' THEN
    v_gateway_charge := GREATEST(0, COALESCE(ROUND(NULLIF(p_payload->>'gateway_charge', '')::numeric, 2), 0));
  ELSE
    v_gateway_charge := 0;
  END IF;

  IF v_category = 'current' AND v_student_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(student_id) = upper(v_student_id))
       OR EXISTS (
         SELECT 1 FROM public.manual_registrations
         WHERE upper(student_id) = upper(v_student_id)
           AND registration_approval_status <> 'rejected'
           AND payment_status <> 'rejected'
       )
    THEN
      RETURN jsonb_build_object('success', false, 'error', 'DUPLICATE_STUDENT_ID', 'message', format('Student ID %s is already registered.', v_student_id));
    END IF;
  END IF;

  v_id := NULLIF(trim(COALESCE(p_payload->>'id', '')), '');
  IF v_id IS NULL OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE id = v_id) THEN
    v_id := 'PLSCF-2027-' ||
      CASE v_category
        WHEN 'current' THEN 'MC'
        WHEN 'guardian' THEN 'MG'
        ELSE 'MF'
      END || lpad(floor(1000 + random() * 9000)::int::text, 4, '0');
  END IF;

  v_qr_token := NULLIF(upper(trim(COALESCE(p_payload->>'qr_token', ''))), '');
  IF v_qr_token IS NULL
     OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE qr_token = v_qr_token)
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE qr_token = v_qr_token)
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE qr_token = v_qr_token)
  THEN
    v_qr_token := public.generate_unique_participant_qr_token();
  END IF;

  INSERT INTO public.manual_registrations (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number,
    email, address, category, student_id, passing_year, last_class_attended,
    current_class, batch_name, group_or_section, roll_number, t_shirt_size,
    gender, blood_group, has_parent, parent_name, parent_age, parent_phone,
    parent_relation, parent_photo_url, parent_photo_storage_path, parent_fee,
    registration_fee, donation_amount, total_paid, payment_status, payment_method,
    transaction_id, qr_token, notes, year, is_manual_registration,
    registration_type, registration_approval_status, created_by_admin_id,
    created_by_admin_name, financial_amount, financial_description,
    financial_method, financial_reference, financial_notes, financial_approval_status,
    linked_student_reg_id, linked_student_name, linked_student_category, linked_student_batch,
    gateway_charge, gateway_invoice_number, gateway_provider, gateway_environment
  ) VALUES (
    v_id,
    v_full_name,
    NULLIF(trim(COALESCE(p_payload->>'full_name_bn', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'photo_url', '')), ''), v_parent_photo, ''),
    NULLIF(trim(COALESCE(p_payload->>'photo_storage_path', '')), ''),
    v_mobile,
    NULLIF(trim(COALESCE(p_payload->>'email', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'address', '')), ''), 'Faridpur'),
    v_category,
    v_student_id,
    NULLIF(trim(COALESCE(p_payload->>'passing_year', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'last_class_attended', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'current_class', '')), ''),
    v_batch,
    NULLIF(trim(COALESCE(p_payload->>'group_or_section', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'roll_number', '')), ''),
    v_tshirt,
    v_gender,
    NULLIF(trim(COALESCE(p_payload->>'blood_group', '')), ''),
    CASE WHEN v_category = 'guardian' THEN false ELSE COALESCE((p_payload->>'has_parent')::boolean, false) END,
    CASE WHEN v_category = 'guardian' THEN v_full_name ELSE NULLIF(trim(COALESCE(p_payload->>'parent_name', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_parent_age ELSE NULLIF(trim(COALESCE(p_payload->>'parent_age', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_mobile ELSE NULLIF(trim(COALESCE(p_payload->>'parent_phone', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_parent_rel ELSE NULLIF(trim(COALESCE(p_payload->>'parent_relation', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_parent_photo ELSE NULLIF(trim(COALESCE(p_payload->>'parent_photo_url', '')), '') END,
    NULLIF(trim(COALESCE(p_payload->>'parent_photo_storage_path', '')), ''),
    v_parent_fee,
    v_reg_fee,
    0,
    0,
    'pending',
    v_pay_method,
    v_fin_ref,
    v_qr_token,
    NULLIF(trim(COALESCE(p_payload->>'notes', '')), ''),
    COALESCE((p_payload->>'year')::int, 2027),
    true,
    'manual_venue',
    'pending',
    v_created_by_id,
    v_created_by_nm,
    v_fin_amount,
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'financial_description', '')), ''), 'Venue Desk Registration (' || initcap(v_category) || ')'),
    v_fin_method,
    v_fin_ref,
    NULLIF(trim(COALESCE(p_payload->>'financial_notes', '')), ''),
    'pending',
    v_linked_stu_id,
    v_linked_stu_nm,
    v_linked_stu_cat,
    v_linked_stu_bat,
    v_gateway_charge,
    NULLIF(trim(COALESCE(p_payload->>'gateway_invoice_number', '')), ''),
    v_gw_provider,
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'gateway_environment', '')), ''), 'production')
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
  ) VALUES (
    v_id,
    v_created_by_id,
    v_created_by_nm,
    COALESCE(NULLIF(v_actor_role, ''), 'registration_officer'),
    'CREATE_MANUAL_REGISTRATION',
    format('Manual registration submitted by %s (%s). Category: %s. Payment: %s BDT %s (pending).',
      v_created_by_nm, v_created_by_id, v_category, v_fin_method, v_fin_amount),
    NULL,
    to_jsonb(v_inserted)
  );

  RETURN jsonb_build_object(
    'success', true,
    'data', to_jsonb(v_inserted),
    'id', v_inserted.id,
    'qr_token', v_inserted.qr_token
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_create_manual_registration(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_manual_registration(jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_approve_manual_registration(
  p_id text,
  p_admin_id text,
  p_notes text DEFAULT NULL::text,
  p_approve_payment boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role     TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service     BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console     BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_rec            public.manual_registrations%ROWTYPE;
  v_admin_name     TEXT;
  v_provider       TEXT;
  v_pay_method     TEXT;
  v_principal      NUMERIC(14,2);
  v_new_pay_status TEXT;
  v_new_total_paid NUMERIC(14,2);
  v_new_fin_status TEXT;
  v_card_serial    INTEGER;
  v_guard_id       TEXT;
  v_guard_serial   INTEGER;
  v_stu_reg        RECORD;
  v_post_res       JSONB;
  v_fin_ref        TEXT;
BEGIN
  IF NOT v_is_service AND NOT v_is_console THEN
    IF p_approve_payment IS TRUE THEN
      IF v_actor_role <> 'super_admin' THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'UNAUTHORIZED_FINANCIAL_APPROVAL',
          'message', 'Only Super Admin may execute combined registration + payment verification approval.'
        );
      END IF;
    ELSIF v_actor_role NOT IN ('super_admin', 'admin') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'UNAUTHORIZED',
        'message', 'Only Super Admin or Admin can approve registrations.'
      );
    END IF;
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF v_rec.registration_approval_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_REJECTED', 'message', 'Registration was already rejected.');
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, p_admin_id)
  INTO v_admin_name
  FROM public.admin_accounts
  WHERE id = p_admin_id OR auth_user_id = auth.uid()
  LIMIT 1;
  v_admin_name := COALESCE(NULLIF(trim(v_admin_name), ''), NULLIF(trim(p_admin_id), ''), 'Super Admin');

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_pay_method := public.fn_normalize_manual_payment_method(v_rec.payment_method);
  v_principal := ROUND(CASE WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0) END, 2);

  IF p_approve_payment IS TRUE AND v_provider = 'PAYSTATION' AND COALESCE(v_rec.payment_status, 'pending') <> 'paid' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pending_orders po
      WHERE (po.invoice_number = v_rec.gateway_invoice_number OR po.manual_registration_id = v_rec.id)
        AND po.status = 'paid'
    ) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'PAYSTATION_UNVERIFIED',
        'message', 'PayStation payments can only be verified via server-side PayStation verification/IPN, never manually.'
      );
    END IF;
  END IF;

  IF p_approve_payment IS TRUE THEN
    v_new_fin_status := 'approved';
    v_new_pay_status := 'paid';
    v_new_total_paid := v_principal + COALESCE(v_rec.gateway_charge, 0);
  ELSE
    v_new_fin_status := v_rec.financial_approval_status;
    v_new_pay_status := v_rec.payment_status;
    v_new_total_paid := v_rec.total_paid;
  END IF;

  v_fin_ref := COALESCE(NULLIF(trim(v_rec.transaction_id), ''), NULLIF(trim(v_rec.financial_reference), ''), 'MAN-' || v_rec.id);

  -- Branch A: Standalone Guardian Registration (linked to an existing approved student)
  IF v_rec.category = 'guardian' THEN
    SELECT id, full_name, category, gender, current_class, has_parent
    INTO v_stu_reg
    FROM public.registrations_2027
    WHERE upper(id) = upper(COALESCE(v_rec.linked_student_reg_id, ''))
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'LINKED_STUDENT_NOT_APPROVED',
        'message', format('Linked student %s must be approved in main registrations before approving the Guardian registration.', COALESCE(v_rec.linked_student_reg_id, ''))
      );
    END IF;

    v_guard_id := COALESCE(
      NULLIF(trim(v_rec.linked_guardian_id), ''),
      (SELECT id FROM public.guardian_registrations_2027 WHERE manual_registration_id = v_rec.id LIMIT 1),
      public.generate_unique_guardian_reg_id(COALESCE(v_rec.year, 2027))
    );

    UPDATE public.manual_registrations
    SET registration_approval_status = 'approved',
        approved_by = v_admin_name,
        approved_at = COALESCE(approved_at, NOW()),
        approval_notes = COALESCE(p_notes, approval_notes),
        financial_approval_status = v_new_fin_status,
        financial_approved_by = CASE WHEN p_approve_payment THEN v_admin_name ELSE financial_approved_by END,
        financial_approved_at = CASE WHEN p_approve_payment THEN COALESCE(financial_approved_at, NOW()) ELSE financial_approved_at END,
        payment_status = v_new_pay_status,
        total_paid = v_new_total_paid,
        gateway_provider = v_provider,
        linked_guardian_id = v_guard_id,
        transaction_id = COALESCE(NULLIF(trim(transaction_id), ''), v_fin_ref),
        updated_at = NOW()
    WHERE id = v_rec.id;

    IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
      INSERT INTO public.guardian_registrations_2027 (
        id, registration_id, student_registration_id, event_id, year,
        guardian_name, guardian_name_bn, mobile_number, relation,
        guardian_phone, guardian_relation, guardian_age,
        photo_url, photo_storage_path, qr_token,
        registration_fee, guardian_fee, gateway_charge, total_paid,
        payment_status, registration_approval_status, financial_approval_status,
        transaction_id, payment_method, gateway_invoice_number, gateway_provider,
        gateway_environment, is_manual_registration, registration_source,
        manual_registration_id, approved_by, approved_at,
        financial_approved_by, financial_approved_at, registered_at
      ) VALUES (
        v_guard_id,
        v_guard_id,
        v_stu_reg.id,
        'PLSCF-2027',
        COALESCE(v_rec.year, 2027),
        v_rec.full_name,
        v_rec.full_name_bn,
        v_rec.mobile_number,
        COALESCE(v_rec.parent_relation, 'Guardian'),
        v_rec.mobile_number,
        COALESCE(v_rec.parent_relation, 'Guardian'),
        v_rec.parent_age,
        COALESCE(v_rec.parent_photo_url, v_rec.photo_url, ''),
        COALESCE(v_rec.parent_photo_storage_path, v_rec.photo_storage_path),
        v_rec.qr_token,
        v_principal,
        v_principal,
        COALESCE(v_rec.gateway_charge, 0),
        v_new_total_paid,
        v_new_pay_status,
        'approved',
        v_new_fin_status,
        v_fin_ref,
        v_pay_method,
        v_rec.gateway_invoice_number,
        v_provider,
        COALESCE(v_rec.gateway_environment, 'production'),
        true,
        'manual_venue',
        v_rec.id,
        v_admin_name,
        NOW(),
        CASE WHEN v_new_fin_status = 'approved' THEN v_admin_name ELSE NULL END,
        CASE WHEN v_new_fin_status = 'approved' THEN NOW() ELSE NULL END,
        COALESCE(v_rec.registered_at, v_rec.updated_at, NOW())
      )
      ON CONFLICT (id) DO UPDATE SET
        payment_status = EXCLUDED.payment_status,
        financial_approval_status = EXCLUDED.financial_approval_status,
        total_paid = EXCLUDED.total_paid,
        gateway_provider = EXCLUDED.gateway_provider,
        registration_approval_status = 'approved',
        approved_by = COALESCE(public.guardian_registrations_2027.approved_by, EXCLUDED.approved_by),
        approved_at = COALESCE(public.guardian_registrations_2027.approved_at, EXCLUDED.approved_at),
        financial_approved_by = COALESCE(EXCLUDED.financial_approved_by, public.guardian_registrations_2027.financial_approved_by),
        financial_approved_at = COALESCE(EXCLUDED.financial_approved_at, public.guardian_registrations_2027.financial_approved_at),
        updated_at = NOW();

      SELECT card_serial_number INTO v_guard_serial
      FROM public.guardian_registrations_2027
      WHERE id = v_guard_id;
    END IF;

    IF v_new_fin_status = 'approved' AND v_new_pay_status = 'paid' THEN
      v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, COALESCE(NULLIF(trim(p_admin_id), ''), 'ADMIN'), v_admin_name, NULL);
    END IF;

    INSERT INTO public.manual_registration_audit_logs (
      registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
    ) VALUES (
      v_rec.id,
      COALESCE(NULLIF(trim(p_admin_id), ''), 'ADMIN'),
      v_admin_name,
      COALESCE(NULLIF(v_actor_role, ''), CASE WHEN p_approve_payment THEN 'super_admin' ELSE 'admin' END),
      CASE WHEN p_approve_payment THEN 'APPROVE_GUARDIAN_AND_PAYMENT' ELSE 'APPROVE_GUARDIAN_REGISTRATION' END,
      format('Guardian registration approved (Linked student: %s). Payment status: %s. Notes: %s',
        v_stu_reg.id, v_new_pay_status, COALESCE(NULLIF(trim(p_notes), ''), 'N/A')),
      to_jsonb(v_rec),
      jsonb_build_object('guardianId', v_guard_id, 'studentId', v_stu_reg.id, 'paymentStatus', v_new_pay_status, 'centralFinance', v_post_res)
    );

    RETURN jsonb_build_object(
      'success', true,
      'id', v_rec.id,
      'guardian_id', v_guard_id,
      'student_registration_id', v_stu_reg.id,
      'payment_status', v_new_pay_status,
      'financial_approval_status', v_new_fin_status,
      'card_serial_number', v_guard_serial,
      'central_finance', v_post_res
    );
  END IF;

  -- Branch B: Former / Current Student Registration -> sync into registrations_2027
  UPDATE public.manual_registrations
  SET registration_approval_status = 'approved',
      approved_by = v_admin_name,
      approved_at = COALESCE(approved_at, NOW()),
      approval_notes = COALESCE(p_notes, approval_notes),
      financial_approval_status = v_new_fin_status,
      financial_approved_by = CASE WHEN p_approve_payment THEN v_admin_name ELSE financial_approved_by END,
      financial_approved_at = CASE WHEN p_approve_payment THEN COALESCE(financial_approved_at, NOW()) ELSE financial_approved_at END,
      payment_status = v_new_pay_status,
      total_paid = v_new_total_paid,
      gateway_provider = v_provider,
      transaction_id = COALESCE(NULLIF(trim(transaction_id), ''), v_fin_ref),
      updated_at = NOW()
  WHERE id = v_rec.id;

  INSERT INTO public.registrations_2027 (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
    category, student_id, passing_year, last_class_attended, current_class, batch_name,
    group_or_section, roll_number, t_shirt_size, gender, blood_group,
    has_parent, parent_name, parent_age, parent_phone, parent_relation,
    parent_photo_url, parent_photo_storage_path, parent_fee,
    registration_fee, donation_amount, gateway_charge, total_paid,
    payment_status, payment_method, transaction_id, qr_token, notes, year, event_id,
    is_manual_registration, registration_type, registration_approval_status,
    approval_notes, approved_by, approved_at, gateway_invoice_number,
    gateway_provider, gateway_environment, registered_at
  ) VALUES (
    v_rec.id, v_rec.full_name, v_rec.full_name_bn, v_rec.photo_url, v_rec.photo_storage_path,
    v_rec.mobile_number, v_rec.email, v_rec.address, v_rec.category, v_rec.student_id,
    v_rec.passing_year, v_rec.last_class_attended, v_rec.current_class, v_rec.batch_name,
    v_rec.group_or_section, v_rec.roll_number, v_rec.t_shirt_size, v_rec.gender, v_rec.blood_group,
    v_rec.has_parent, v_rec.parent_name, v_rec.parent_age, v_rec.parent_phone, v_rec.parent_relation,
    v_rec.parent_photo_url, v_rec.parent_photo_storage_path, COALESCE(v_rec.parent_fee, 0),
    GREATEST(0, v_principal - COALESCE(v_rec.parent_fee, 0)),
    COALESCE(v_rec.donation_amount, 0), COALESCE(v_rec.gateway_charge, 0), v_new_total_paid,
    v_new_pay_status, v_pay_method, v_fin_ref, v_rec.qr_token, v_rec.notes, v_rec.year, 'PLSCF-2027',
    true, 'manual_venue', 'approved', p_notes, v_admin_name, NOW(), v_rec.gateway_invoice_number,
    v_provider, COALESCE(v_rec.gateway_environment, 'production'), COALESCE(v_rec.registered_at, v_rec.updated_at, NOW())
  )
  ON CONFLICT (id) DO UPDATE SET
    payment_status = EXCLUDED.payment_status,
    payment_method = EXCLUDED.payment_method,
    total_paid = EXCLUDED.total_paid,
    registration_fee = EXCLUDED.registration_fee,
    parent_fee = EXCLUDED.parent_fee,
    gateway_charge = EXCLUDED.gateway_charge,
    gateway_provider = EXCLUDED.gateway_provider,
    registration_approval_status = 'approved',
    approval_notes = COALESCE(EXCLUDED.approval_notes, public.registrations_2027.approval_notes),
    approved_by = COALESCE(public.registrations_2027.approved_by, EXCLUDED.approved_by),
    approved_at = COALESCE(public.registrations_2027.approved_at, EXCLUDED.approved_at);

  SELECT card_serial_number INTO v_card_serial
  FROM public.registrations_2027
  WHERE id = v_rec.id;

  IF v_new_fin_status = 'approved' AND v_new_pay_status = 'paid' THEN
    v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, COALESCE(NULLIF(trim(p_admin_id), ''), 'ADMIN'), v_admin_name, NULL);
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
  ) VALUES (
    v_rec.id,
    COALESCE(NULLIF(trim(p_admin_id), ''), 'ADMIN'),
    v_admin_name,
    COALESCE(NULLIF(v_actor_role, ''), CASE WHEN p_approve_payment THEN 'super_admin' ELSE 'admin' END),
    CASE WHEN p_approve_payment THEN 'APPROVE_AND_SYNC_TO_MAIN' ELSE 'APPROVE_MANUAL_REGISTRATION' END,
    format('Registration approved (%s) and synced to main portal. Payment status: %s. Notes: %s',
      v_rec.category, v_new_pay_status, COALESCE(NULLIF(trim(p_notes), ''), 'N/A')),
    to_jsonb(v_rec),
    jsonb_build_object('paymentStatus', v_new_pay_status, 'financialStatus', v_new_fin_status, 'cardSerialNumber', v_card_serial, 'centralFinance', v_post_res)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'payment_status', v_new_pay_status,
    'financial_approval_status', v_new_fin_status,
    'card_serial_number', v_card_serial,
    'central_finance', v_post_res
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_approve_manual_registration(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_manual_registration(text, text, text, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_approve_manual_financial(
  p_id text,
  p_fin_id text,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_rec        public.manual_registrations%ROWTYPE;
  v_actor_name TEXT;
  v_provider   TEXT;
  v_pay_method TEXT;
  v_principal  NUMERIC(14,2);
  v_total_paid NUMERIC(14,2);
  v_fin_ref    TEXT;
  v_post_res   JSONB;
  v_actor_id_s TEXT := COALESCE(NULLIF(trim(p_fin_id), ''), 'FINANCE');
BEGIN
  IF NOT v_is_service AND NOT v_is_console AND v_actor_role NOT IN ('super_admin', 'finance_manager') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNAUTHORIZED',
      'message', 'Only Super Admin or Finance Manager can approve manual registration financials.'
    );
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, v_actor_id_s)
  INTO v_actor_name
  FROM public.admin_accounts
  WHERE id = p_fin_id OR auth_user_id = auth.uid()
  LIMIT 1;
  v_actor_name := COALESCE(NULLIF(trim(v_actor_name), ''), v_actor_id_s, 'Finance Approver');

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_pay_method := public.fn_normalize_manual_payment_method(v_rec.payment_method);
  v_principal := ROUND(CASE WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0) END, 2);

  IF v_provider = 'PAYSTATION' AND COALESCE(v_rec.payment_status, 'pending') <> 'paid' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pending_orders po
      WHERE (po.invoice_number = v_rec.gateway_invoice_number OR po.manual_registration_id = v_rec.id)
        AND po.status = 'paid'
    ) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'PAYSTATION_UNVERIFIED',
        'message', 'PayStation transactions cannot be manually marked paid; complete server-side PayStation verification instead.'
      );
    END IF;
  END IF;

  IF v_rec.financial_approval_status = 'approved' AND v_rec.payment_status = 'paid' THEN
    v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, v_actor_id_s, v_actor_name, NULL);
    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_APPROVED',
      'id', v_rec.id,
      'payment_status', 'paid',
      'central_finance', v_post_res
    );
  END IF;

  v_total_paid := v_principal + COALESCE(v_rec.gateway_charge, 0);
  v_fin_ref := COALESCE(NULLIF(trim(v_rec.transaction_id), ''), NULLIF(trim(v_rec.financial_reference), ''), 'FIN-' || v_rec.id);

  UPDATE public.manual_registrations
  SET financial_approval_status = 'approved',
      financial_approved_by = v_actor_name,
      financial_approved_at = NOW(),
      financial_notes = COALESCE(p_notes, financial_notes),
      payment_status = 'paid',
      total_paid = v_total_paid,
      gateway_provider = v_provider,
      payment_method = v_pay_method,
      transaction_id = v_fin_ref,
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET payment_status = 'paid',
      total_paid = v_total_paid,
      payment_method = v_pay_method,
      gateway_provider = v_provider,
      transaction_id = COALESCE(NULLIF(trim(transaction_id), ''), v_fin_ref),
      verified_by = v_actor_name,
      verification_timestamp = NOW()
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET payment_status = 'paid',
        financial_approval_status = 'approved',
        financial_approved_by = v_actor_name,
        financial_approved_at = NOW(),
        total_paid = v_total_paid,
        gateway_provider = v_provider,
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, v_actor_id_s, v_actor_name, NULL);

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
  ) VALUES (
    v_rec.id,
    v_actor_id_s,
    v_actor_name,
    COALESCE(NULLIF(v_actor_role, ''), 'finance_manager'),
    'APPROVE_MANUAL_PAYMENT',
    format('Financial amount BDT %s verified and approved (%s). Notes: %s',
      v_principal, v_provider, COALESCE(NULLIF(trim(p_notes), ''), 'Approved')),
    to_jsonb(v_rec),
    jsonb_build_object('amount', v_principal, 'provider', v_provider, 'centralFinance', v_post_res)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'payment_status', 'paid',
    'financial_approval_status', 'approved',
    'central_finance', v_post_res
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_approve_manual_financial(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_manual_financial(text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_reject_manual_registration(
  p_id text,
  p_admin_id text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_rec        public.manual_registrations%ROWTYPE;
  v_admin_name TEXT;
  v_keep_paid  BOOLEAN;
  v_actor_id_s TEXT := COALESCE(NULLIF(trim(p_admin_id), ''), 'ADMIN');
BEGIN
  IF NOT v_is_service AND NOT v_is_console AND v_actor_role NOT IN ('super_admin', 'admin') THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Admin or Super Admin privileges required.');
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, v_actor_id_s)
  INTO v_admin_name FROM public.admin_accounts WHERE id = p_admin_id OR auth_user_id = auth.uid() LIMIT 1;
  v_admin_name := COALESCE(NULLIF(trim(v_admin_name), ''), v_actor_id_s, 'Admin');

  v_keep_paid := (v_rec.financial_approval_status = 'approved' AND v_rec.payment_status = 'paid');

  UPDATE public.manual_registrations
  SET registration_approval_status = 'rejected',
      rejected_by = v_admin_name,
      rejected_at = NOW(),
      rejection_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Rejected during verification'),
      financial_approval_status = CASE WHEN v_keep_paid THEN 'approved' ELSE 'rejected' END,
      payment_status = CASE WHEN v_keep_paid THEN 'paid' ELSE 'rejected' END,
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET registration_approval_status = 'rejected',
      payment_status = CASE WHEN v_keep_paid THEN payment_status ELSE 'rejected' END
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET registration_approval_status = 'rejected',
        payment_status = CASE WHEN v_keep_paid THEN payment_status ELSE 'rejected' END,
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
  ) VALUES (
    v_rec.id,
    v_actor_id_s,
    v_admin_name,
    COALESCE(NULLIF(v_actor_role, ''), 'admin'),
    'REJECT_MANUAL_REGISTRATION',
    format('Registration rejected: %s (Financial receipt preserved: %s)',
      COALESCE(NULLIF(trim(p_reason), ''), 'Rejected during verification'), v_keep_paid),
    to_jsonb(v_rec),
    jsonb_build_object('reason', p_reason, 'preservedPaidFinancialReceipt', v_keep_paid)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'registration_approval_status', 'rejected',
    'financial_preserved', v_keep_paid
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_reject_manual_registration(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reject_manual_registration(text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_reject_manual_financial(
  p_id text,
  p_fin_id text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_rec        public.manual_registrations%ROWTYPE;
  v_actor_name TEXT;
  v_actor_id_s TEXT := COALESCE(NULLIF(trim(p_fin_id), ''), 'FINANCE');
  v_reason_txt TEXT := COALESCE(NULLIF(trim(p_reason), ''), 'Payment verification failed');
BEGIN
  IF NOT v_is_service AND NOT v_is_console AND v_actor_role NOT IN ('super_admin', 'finance_manager') THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Super Admin or Finance Manager privileges required.');
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF v_rec.financial_approval_status = 'approved' AND v_rec.finance_posting_status = 'POSTED' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'ALREADY_POSTED_USE_REFUND',
      'message', 'Verified payments already posted to Central Finance cannot be silently rejected. Use authorized refund/reversal instead.'
    );
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, v_actor_id_s)
  INTO v_actor_name FROM public.admin_accounts WHERE id = p_fin_id OR auth_user_id = auth.uid() LIMIT 1;
  v_actor_name := COALESCE(NULLIF(trim(v_actor_name), ''), v_actor_id_s, 'Finance');

  UPDATE public.manual_registrations
  SET financial_approval_status = 'rejected',
      financial_rejected_by = v_actor_name,
      financial_rejected_at = NOW(),
      financial_rejection_reason = v_reason_txt,
      payment_status = 'rejected',
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET payment_status = 'rejected'
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET payment_status = 'rejected',
        financial_approval_status = 'rejected',
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
  ) VALUES (
    v_rec.id,
    v_actor_id_s,
    v_actor_name,
    COALESCE(NULLIF(v_actor_role, ''), 'finance_manager'),
    'REJECT_MANUAL_FINANCIAL',
    format('Financial verification rejected: %s', v_reason_txt),
    to_jsonb(v_rec),
    jsonb_build_object('reason', v_reason_txt)
  );

  RETURN jsonb_build_object('success', true, 'id', v_rec.id, 'financial_approval_status', 'rejected');
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_reject_manual_financial(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reject_manual_financial(text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_manual_verify_bank_receipt(
  p_id TEXT,
  p_verified BOOLEAN DEFAULT true,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_rec   public.manual_registrations%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider) <> 'MANUAL_BANK' THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_BANK_TRANSFER', 'message', 'Record is not a Direct Bank Transfer registration.');
  END IF;

  UPDATE public.manual_registrations
  SET bank_receipt_verified = COALESCE(p_verified, true),
      bank_receipt_verified_by = CASE WHEN COALESCE(p_verified, true) THEN v_actor.admin_name ELSE NULL END,
      bank_receipt_verified_at = CASE WHEN COALESCE(p_verified, true) THEN NOW() ELSE NULL END,
      financial_notes = COALESCE(NULLIF(trim(p_notes), ''), financial_notes),
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET bank_receipt_verified = COALESCE(p_verified, true),
      bank_receipt_verified_by = CASE WHEN COALESCE(p_verified, true) THEN v_actor.admin_name ELSE NULL END,
      bank_receipt_verified_at = CASE WHEN COALESCE(p_verified, true) THEN NOW() ELSE NULL END
  WHERE id = v_rec.id;

  INSERT INTO public.finance_audit_logs (
    entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
  ) VALUES (
    'MANUAL_REGISTRATION_BANK',
    v_rec.id,
    'BANK_RECEIPT_VERIFICATION_UPDATED',
    jsonb_build_object('bankReceiptVerified', COALESCE(v_rec.bank_receipt_verified, false)),
    jsonb_build_object('verified', COALESCE(p_verified, true), 'notes', p_notes),
    format('Bank receipt verification updated to %s for %s%s',
      COALESCE(p_verified, true), v_rec.id,
      CASE WHEN NULLIF(trim(COALESCE(p_notes, '')), '') IS NOT NULL THEN ': ' || trim(p_notes) ELSE '' END),
    COALESCE(NULLIF(v_actor.admin_id, ''), 'SUPER_ADMIN'),
    COALESCE(NULLIF(v_actor.admin_name, ''), 'Super Admin')
  );

  RETURN jsonb_build_object('success', true, 'id', v_rec.id, 'bank_receipt_verified', COALESCE(p_verified, true));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_manual_verify_bank_receipt(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_manual_verify_bank_receipt(TEXT, BOOLEAN, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_manual_record_refund(
  p_id TEXT,
  p_refund_amount NUMERIC,
  p_reason TEXT,
  p_refund_source TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor       RECORD;
  v_sync        public.finance_sync_settings%ROWTYPE;
  v_rec         public.manual_registrations%ROWTYPE;
  v_principal   NUMERIC(14,2);
  v_amt         NUMERIC(14,2);
  v_source      TEXT;
  v_provider    TEXT;
  v_next_pay_st TEXT;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RETURN jsonb_build_object('success', false, 'error', 'REASON_REQUIRED', 'message', 'Refund reason (at least 3 chars) is mandatory.');
  END IF;

  v_principal := ROUND(CASE WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0) END, 2);
  v_amt := ROUND(COALESCE(p_refund_amount, 0), 2);
  IF v_amt <= 0 OR (COALESCE(v_rec.refund_amount, 0) + v_amt) > v_principal THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_REFUND_AMOUNT', 'message', 'Refund amount must be positive and cannot exceed remaining paid principal.');
  END IF;

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_source := upper(COALESCE(NULLIF(trim(p_refund_source), ''), CASE WHEN v_provider = 'MANUAL_CASH' THEN 'CASH' ELSE 'BANK' END));
  v_next_pay_st := CASE WHEN (COALESCE(v_rec.refund_amount, 0) + v_amt) >= v_principal THEN 'refunded' ELSE 'partially_refunded' END;

  IF v_source = 'CASH' THEN
    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, reference_no, description,
      status, manual_registration_id, created_by, created_by_name
    ) VALUES (
      'CASH_ADJUSTMENT_DEDUCT',
      v_amt,
      (NOW() AT TIME ZONE 'Asia/Dhaka')::date,
      'REF-' || v_rec.id,
      format('Manual Registration Cash Refund (%s): %s', v_rec.id, trim(p_reason)),
      'VERIFIED',
      v_rec.id,
      COALESCE(NULLIF(v_actor.admin_id, ''), 'SUPER_ADMIN'),
      COALESCE(NULLIF(v_actor.admin_name, ''), 'Super Admin')
    );
  END IF;

  UPDATE public.manual_registrations
  SET refund_amount = COALESCE(refund_amount, 0) + v_amt,
      refund_reason = trim(p_reason),
      refunded_by = COALESCE(NULLIF(v_actor.admin_name, ''), 'Super Admin'),
      refunded_at = NOW(),
      payment_status = v_next_pay_st,
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET payment_status = CASE WHEN v_next_pay_st = 'refunded' THEN 'refunded' ELSE payment_status END,
      notes = trim(COALESCE(notes, '') || ' | Refund BDT ' || v_amt || ': ' || trim(p_reason))
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET payment_status = CASE WHEN v_next_pay_st = 'refunded' THEN 'refunded' ELSE payment_status END,
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  INSERT INTO public.finance_audit_logs (
    entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
  ) VALUES (
    'MANUAL_REGISTRATION_REFUND',
    v_rec.id,
    'MANUAL_REGISTRATION_REFUNDED',
    jsonb_build_object('refundAmount', COALESCE(v_rec.refund_amount, 0), 'paymentStatus', v_rec.payment_status),
    jsonb_build_object('refundAmount', v_amt, 'totalRefunded', COALESCE(v_rec.refund_amount, 0) + v_amt, 'source', v_source, 'paymentStatus', v_next_pay_st),
    trim(p_reason),
    COALESCE(NULLIF(v_actor.admin_id, ''), 'SUPER_ADMIN'),
    COALESCE(NULLIF(v_actor.admin_name, ''), 'Super Admin')
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'refund_amount', COALESCE(v_rec.refund_amount, 0) + v_amt,
    'payment_status', v_next_pay_st
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_manual_record_refund(TEXT, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_manual_record_refund(TEXT, NUMERIC, TEXT, TEXT) TO authenticated, service_role;

-- Also update rpc_finance_apply_manual_reconciliation finance_audit_logs columns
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
    entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
  ) VALUES (
    'MANUAL_RECONCILIATION',
    'default',
    'HISTORICAL_RECONCILIATION_RUN',
    NULL,
    jsonb_build_object(
      'bkashReclassified', v_bkash_fixed,
      'bankReclassified', v_bank_fixed,
      'cashPostedCount', v_cash_posted,
      'cashPostedAmount', v_cash_posted_amount,
      'skippedAmbiguous', v_skipped_ambiguous
    ),
    format('Historical Venue Desk financial reconciliation executed (includeUnmatchedCash=%s).', p_include_unmatched_cash),
    COALESCE(NULLIF(v_actor.admin_id, ''), 'SUPER_ADMIN'),
    COALESCE(NULLIF(v_actor.admin_name, ''), 'Super Admin')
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

-- ============================================================================
-- 3. PHASE 3: AUTHORITATIVE REPORTING & LEDGER INTEGRATION
--    (Official Financial Report, Revenue Source Details, Account History)
-- ============================================================================

-- 3A. Official Financial Report RPC (integrates v_finance_authoritative_reg_collections)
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

  v_mode TEXT;
  v_m_reg TEXT;
  v_m_don TEXT;

  v_sys_open_cash NUMERIC(14,2) := 0;
  v_sys_open_bank NUMERIC(14,2) := 0;
  v_open_cash NUMERIC(14,2) := 0;
  v_open_bank NUMERIC(14,2) := 0;
  v_open_pending_gw NUMERIC(14,2) := 0;

  v_pre_gw_reg NUMERIC(14,2) := 0;
  v_pre_verified_bank_reg NUMERIC(14,2) := 0;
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

  v_online_reg_base NUMERIC(14,2) := 0;
  v_online_reg_count INT := 0;
  v_parent_fee NUMERIC(14,2) := 0;
  v_parent_fee_count INT := 0;
  v_public_online_reg NUMERIC(14,2) := 0;
  v_venue_paystation_reg NUMERIC(14,2) := 0;
  v_venue_direct_bkash_reg NUMERIC(14,2) := 0;
  v_venue_verified_bank_reg NUMERIC(14,2) := 0;
  v_venue_unverified_bank_reg NUMERIC(14,2) := 0;
  v_offline_reg NUMERIC(14,2) := 0;
  v_offline_reg_count INT := 0;
  v_hcs_reg_cash_inflow NUMERIC(14,2) := 0;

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

  v_gw_charges_reg NUMERIC(14,2) := 0;
  v_gw_charges_reg_count INT := 0;
  v_gw_charges_stl NUMERIC(14,2) := 0;
  v_refunds_reg NUMERIC(14,2) := 0;
  v_refunds_reg_count INT := 0;
  v_refunds_don NUMERIC(14,2) := 0;
  v_refunds_don_count INT := 0;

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

  v_bank_stl NUMERIC(14,2) := 0;
  v_bank_stl_count INT := 0;
  v_bank_stmt_credit NUMERIC(14,2) := 0;
  v_stl_discrepancy_count INT := 0;
  v_stl_discrepancy_amount NUMERIC(14,2) := 0;
  v_cash_to_bank NUMERIC(14,2) := 0;
  v_bank_to_cash NUMERIC(14,2) := 0;
  v_cash_ledger_exp NUMERIC(14,2) := 0;

  v_approved_exp_total NUMERIC(14,2) := 0;
  v_cash_exp NUMERIC(14,2) := 0;
  v_bank_exp NUMERIC(14,2) := 0;
  v_personal_adv_exp NUMERIC(14,2) := 0;
  v_pending_exp_total NUMERIC(14,2) := 0;
  v_pending_exp_count INT := 0;
  v_voided_exp_count INT := 0;
  v_reimb_paid_total NUMERIC(14,2) := 0;
  v_cash_reimb NUMERIC(14,2) := 0;
  v_bank_reimb NUMERIC(14,2) := 0;
  v_docs_attached_count INT := 0;
  v_missing_receipt_count INT := 0;
  v_missing_receipt_amount NUMERIC(14,2) := 0;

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

  v_categories JSONB := '[]'::jsonb;
  v_expense_items JSONB := '[]'::jsonb;
  v_settlement_rows JSONB := '[]'::jsonb;
  v_pending_reimb_rows JSONB := '[]'::jsonb;
  v_pending_exp_rows JSONB := '[]'::jsonb;
  v_refund_rows JSONB := '[]'::jsonb;
  v_monthly_trend JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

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

  IF v_from_date IS NOT NULL AND v_to_date IS NOT NULL AND v_from_date > v_to_date THEN
    RAISE EXCEPTION 'Invalid date range: start date cannot be after end date.' USING ERRCODE = '22023';
  END IF;

  -- 1. Prior opening movement when date-bounded (< v_from_date)
  IF v_from_date IS NOT NULL THEN
    -- Only PAYSTATION inflows enter PayStation pending settlement pool
    SELECT
      COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION'), 0),
      COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true), 0)
    INTO v_pre_gw_reg, v_pre_verified_bank_reg
    FROM public.v_finance_authoritative_reg_collections
    WHERE paid_date < v_from_date;

    SELECT COALESCE(SUM(registration_amount), 0)
    INTO v_pre_offline_reg
    FROM public.finance_hand_cash_collections
    WHERE status = 'VERIFIED' AND registration_amount > 0 AND collection_date < v_from_date;

    SELECT
      COALESCE(SUM(amount) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) <> 'cash' AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'), 0),
      COALESCE(SUM(amount) FILTER (WHERE lower(trim(COALESCE(payment_method, ''))) = 'cash' OR COALESCE(gateway_provider, '') = 'HAND_CASH'), 0)
    INTO v_pre_gw_don, v_pre_offline_don
    FROM public.donations d
    WHERE COALESCE(d.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND COALESCE(d.donation_date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date) < v_from_date;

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
      v_sys_open_bank + v_pre_bank_stl + v_pre_verified_bank_reg + v_pre_cash_to_bank - v_pre_bank_to_cash
      + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE v_pre_adj_bnk_net END)
      - v_pre_bank_exp - v_pre_bank_reimb;

    v_open_pending_gw := (v_pre_gw_reg + v_pre_gw_don) - v_pre_bank_stl;
  ELSE
    v_open_cash := v_sys_open_cash;
    v_open_bank := v_sys_open_bank;
    v_open_pending_gw := 0;
  END IF;

  -- 2. Period Income — Authoritative Registration Collections (Public + Venue Electronic + Bank + Hand Cash)
  SELECT
    COALESCE(SUM(principal_amount) FILTER (
      WHERE resolved_provider IN ('PAYSTATION', 'MANUAL_BKASH')
         OR (resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true)
    ), 0),
    COUNT(*) FILTER (
      WHERE resolved_provider IN ('PAYSTATION', 'MANUAL_BKASH')
         OR (resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true)
    )::int,
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION' AND is_manual_registration = false), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'PAYSTATION' AND is_manual_registration = true), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BKASH'), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = true), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_BANK' AND bank_receipt_verified = false), 0),
    COALESCE(SUM(principal_amount) FILTER (WHERE resolved_provider = 'MANUAL_CASH'), 0),
    COUNT(*) FILTER (WHERE resolved_provider = 'MANUAL_CASH')::int,
    COALESCE(SUM(gateway_charge) FILTER (WHERE resolved_provider = 'PAYSTATION'), 0),
    COUNT(*) FILTER (WHERE resolved_provider = 'PAYSTATION' AND gateway_charge > 0)::int
  INTO
    v_online_reg_base, v_online_reg_count,
    v_public_online_reg, v_venue_paystation_reg,
    v_venue_direct_bkash_reg, v_venue_verified_bank_reg,
    v_venue_unverified_bank_reg,
    v_offline_reg, v_offline_reg_count,
    v_gw_charges_reg, v_gw_charges_reg_count
  FROM public.v_finance_authoritative_reg_collections
  WHERE (v_from_date IS NULL OR paid_date >= v_from_date)
    AND (v_to_date IS NULL OR paid_date <= v_to_date);

  -- Parent/Guardian principal visibility (derived from registrations_2027 parent_fee + verified guardian passes)
  SELECT
    COALESCE(SUM(COALESCE(r.parent_fee, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') NOT IN ('HAND_CASH', 'MANUAL_CASH')
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
    ), 0),
    COUNT(*) FILTER (
      WHERE COALESCE(r.parent_fee, 0) > 0
        AND COALESCE(r.gateway_provider, 'PAYSTATION') NOT IN ('HAND_CASH', 'MANUAL_CASH')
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
    )::int
  INTO v_parent_fee, v_parent_fee_count, v_online_don_reg_linked, v_online_don_reg_linked_count
  FROM public.registrations_2027 r
  WHERE COALESCE(r.year, v_event_year) = v_event_year
    AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (COALESCE(r.is_manual_registration, false) = false OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved')
    AND (v_from_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
    AND (v_to_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date);

  -- Adjust v_online_reg_base so v_online_reg_base + v_parent_fee = exact electronic principal (no double counting!)
  v_online_reg_base := GREATEST(0, v_online_reg_base - v_parent_fee);

  -- Standalone HCS registration collections not in v_finance_authoritative_reg_collections
  v_offline_reg := v_offline_reg + COALESCE((
    SELECT SUM(hc.registration_amount)
    FROM public.finance_hand_cash_collections hc
    WHERE hc.status = 'VERIFIED'
      AND hc.registration_amount > 0
      AND hc.manual_registration_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.v_finance_authoritative_reg_collections v
        WHERE upper(v.registration_number) = upper(COALESCE(hc.registration_id, ''))
      )
      AND (v_from_date IS NULL OR hc.collection_date >= v_from_date)
      AND (v_to_date IS NULL OR hc.collection_date <= v_to_date)
  ), 0);

  v_offline_reg_count := v_offline_reg_count + COALESCE((
    SELECT COUNT(*)::int
    FROM public.finance_hand_cash_collections hc
    WHERE hc.status = 'VERIFIED'
      AND hc.registration_amount > 0
      AND hc.manual_registration_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.v_finance_authoritative_reg_collections v
        WHERE upper(v.registration_number) = upper(COALESCE(hc.registration_id, ''))
      )
      AND (v_from_date IS NULL OR hc.collection_date >= v_from_date)
      AND (v_to_date IS NULL OR hc.collection_date <= v_to_date)
  ), 0);

  -- Actual verified HCS cash registration inflow to cash drawer (matches availableCashBalance)
  SELECT COALESCE(SUM(hc.registration_amount), 0)
  INTO v_hcs_reg_cash_inflow
  FROM public.finance_hand_cash_collections hc
  WHERE hc.status = 'VERIFIED'
    AND hc.registration_amount > 0
    AND (v_from_date IS NULL OR hc.collection_date >= v_from_date)
    AND (v_to_date IS NULL OR hc.collection_date <= v_to_date);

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

  -- Refunded registrations in period (main + manual)
  SELECT
    COALESCE(SUM(amt), 0),
    COUNT(*)::int
  INTO v_refunds_reg, v_refunds_reg_count
  FROM (
    SELECT r.id, COALESCE(r.total_paid, 0) AS amt
    FROM public.registrations_2027 r
    WHERE COALESCE(r.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND (v_from_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
      AND (v_to_date IS NULL OR (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date)
    UNION ALL
    SELECT m.id, COALESCE(m.refund_amount, 0) AS amt
    FROM public.manual_registrations m
    WHERE COALESCE(m.refund_amount, 0) > 0
      AND lower(trim(COALESCE(m.payment_status, ''))) <> 'refunded'
      AND COALESCE(m.gateway_environment, 'production') = 'production'
      AND (v_from_date IS NULL OR (COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
      AND (v_to_date IS NULL OR (COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date)
  ) rf;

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
    SELECT m.id, to_char((COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD'),
           'MANUAL_REGISTRATION', m.full_name, m.payment_method, COALESCE(m.refund_amount, 0)::numeric(14,2)
    FROM public.manual_registrations m
    WHERE COALESCE(m.refund_amount, 0) > 0
      AND NOT EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.id = m.id AND lower(trim(COALESCE(r.payment_status, ''))) = 'refunded')
      AND (v_from_date IS NULL OR (COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka')::date >= v_from_date)
      AND (v_to_date IS NULL OR (COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka')::date <= v_to_date)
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

  WITH monthly_inc AS (
    SELECT to_char(v.paid_date, 'YYYY-MM') AS mk,
           SUM(v.principal_amount) AS inc
    FROM public.v_finance_authoritative_reg_collections v
    WHERE NOT (v.resolved_provider = 'MANUAL_BANK' AND v.bank_receipt_verified = false)
      AND (v_from_date IS NULL OR v.paid_date >= v_from_date)
      AND (v_to_date IS NULL OR v.paid_date <= v_to_date)
    GROUP BY 1
    UNION ALL
    SELECT to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM'),
           SUM(COALESCE(r.donation_amount, 0))
    FROM public.registrations_2027 r
    WHERE COALESCE(r.year, v_event_year) = v_event_year
      AND lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (SELECT 1 FROM public.donations d WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid')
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

  -- PayStation-only online pool entering pending gateway settlement
  v_online_total_period := v_public_online_reg + v_venue_paystation_reg + v_online_don_reg_linked + v_online_don_standalone;
  v_gross_excl_gw :=
    v_online_reg_base + v_parent_fee + v_offline_reg
    + v_online_don_reg_linked + v_online_don_standalone + v_offline_don
    + v_other_cash_income
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_reg_add + v_adj_don_add) END);

  v_gross_incl_gw := v_gross_excl_gw + v_gw_charges_reg;
  v_total_deductions := v_gw_charges_reg + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_reg_ded + v_adj_don_ded) END);
  v_net_revenue := v_eff_reg + v_eff_don + v_other_cash_income;
  v_outstanding_reimb := GREATEST(0, v_personal_adv_exp - v_reimb_paid_total);

  -- Closing Cash / Bank / Pending Gateway matching fn_finance_compute_metrics() treasury rules
  v_close_cash :=
    v_open_cash
    + v_cash_open_tx
    + v_hcs_reg_cash_inflow + v_offline_don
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
    + v_venue_verified_bank_reg
    + v_cash_to_bank
    - v_bank_to_cash
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_bank_exp
    - v_bank_reimb;

  v_close_pending_gw := v_open_pending_gw + v_online_total_period - v_eff_stl;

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
      'publicOnlineReg', v_public_online_reg,
      'venuePaystationReg', v_venue_paystation_reg,
      'venueDirectBkashReg', v_venue_direct_bkash_reg,
      'venueVerifiedBankReg', v_venue_verified_bank_reg,
      'venueUnverifiedBankReg', v_venue_unverified_bank_reg,
      'offlineReg', v_offline_reg,
      'manualRegistrationCollection', v_offline_reg,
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
        'offlineCollections', v_hcs_reg_cash_inflow + v_offline_don,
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
        'verifiedDirectBankTransfer', v_venue_verified_bank_reg,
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

REVOKE ALL ON FUNCTION public.rpc_finance_get_official_report_data(DATE, DATE, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_official_report_data(DATE, DATE, INT) TO authenticated, service_role;

-- 3B. Revenue Source Details RPC (integrates v_finance_authoritative_reg_collections for ONLINE/OFFLINE registration rows)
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
    FROM public.v_finance_authoritative_reg_collections v
    WHERE v.resolved_provider IN ('PAYSTATION', 'MANUAL_BKASH')
       OR (v.resolved_provider = 'MANUAL_BANK' AND v.bank_receipt_verified = true);

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', v.registration_number,
        'date', to_char(v.paid_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'),
        'label', v.participant_name,
        'sublabel', CASE
          WHEN v.category = 'guardian' AND v.linked_student_reg_id IS NOT NULL
            THEN 'Guardian -> ' || v.linked_student_reg_id || ' (' || COALESCE(v.linked_student_name, '') || ')'
          ELSE COALESCE(NULLIF(v.registration_source, ''), initcap(v.category))
        END,
        'method', v.resolved_provider || ' (' || v.payment_method || ')',
        'channel', CASE WHEN v.is_manual_registration THEN 'VENUE_' || v.resolved_provider ELSE 'ONLINE' END,
        'reference', v.transaction_reference,
        'baseAmount', v.principal_amount,
        'parentAmount', CASE WHEN v.category = 'guardian' THEN v.principal_amount ELSE 0 END,
        'donationAmount', 0,
        'gatewayCharge', v.gateway_charge,
        'netAmount', v.principal_amount,
        'grossAmount', v.gross_amount,
        'status', UPPER(v.financial_approval_status)
      ) AS row_obj
      FROM public.v_finance_authoritative_reg_collections v
      WHERE v.resolved_provider IN ('PAYSTATION', 'MANUAL_BKASH')
         OR (v.resolved_provider = 'MANUAL_BANK' AND v.bank_receipt_verified = true)
      ORDER BY v.paid_at DESC NULLS LAST, v.registration_number DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'OFFLINE_REGISTRATION' THEN
    WITH cash_rows AS (
      SELECT
        v.registration_number AS id,
        to_char(v.paid_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        v.paid_at AS sort_at,
        v.participant_name AS label,
        CASE
          WHEN v.category = 'guardian' AND v.linked_student_reg_id IS NOT NULL
            THEN 'Guardian -> ' || v.linked_student_reg_id || ' [Manual Cash]'
          ELSE 'Venue Desk Hand Cash (' || initcap(v.category) || ')'
        END AS sublabel,
        'MANUAL_CASH'::text AS method,
        v.transaction_reference AS ref_no,
        v.principal_amount AS amt,
        UPPER(v.financial_approval_status) AS st
      FROM public.v_finance_authoritative_reg_collections v
      WHERE v.resolved_provider = 'MANUAL_CASH'
      UNION ALL
      SELECT
        hc.receipt_code,
        to_char(hc.collection_date, 'YYYY-MM-DD'),
        hc.created_at,
        hc.payer_name,
        COALESCE(hc.batch_name, hc.registration_id, 'Hand Cash Registration'),
        'CASH',
        hc.registration_id,
        hc.registration_amount,
        hc.status
      FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND hc.registration_amount > 0
        AND hc.manual_registration_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.v_finance_authoritative_reg_collections v
          WHERE upper(v.registration_number) = upper(COALESCE(hc.registration_id, ''))
        )
    )
    SELECT COUNT(*)::int INTO v_total FROM cash_rows;

    WITH cash_rows AS (
      SELECT
        v.registration_number AS id,
        to_char(v.paid_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        v.paid_at AS sort_at,
        v.participant_name AS label,
        CASE
          WHEN v.category = 'guardian' AND v.linked_student_reg_id IS NOT NULL
            THEN 'Guardian -> ' || v.linked_student_reg_id || ' [Manual Cash]'
          ELSE 'Venue Desk Hand Cash (' || initcap(v.category) || ')'
        END AS sublabel,
        'MANUAL_CASH'::text AS method,
        v.transaction_reference AS ref_no,
        v.principal_amount AS amt,
        UPPER(v.financial_approval_status) AS st
      FROM public.v_finance_authoritative_reg_collections v
      WHERE v.resolved_provider = 'MANUAL_CASH'
      UNION ALL
      SELECT
        hc.receipt_code,
        to_char(hc.collection_date, 'YYYY-MM-DD'),
        hc.created_at,
        hc.payer_name,
        COALESCE(hc.batch_name, hc.registration_id, 'Hand Cash Registration'),
        'CASH',
        hc.registration_id,
        hc.registration_amount,
        hc.status
      FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND hc.registration_amount > 0
        AND hc.manual_registration_id IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM public.v_finance_authoritative_reg_collections v
          WHERE upper(v.registration_number) = upper(COALESCE(hc.registration_id, ''))
        )
    )
    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', id,
        'date', dt,
        'label', label,
        'sublabel', sublabel,
        'method', method,
        'channel', 'OFFLINE_MANUAL_CASH',
        'reference', ref_no,
        'baseAmount', amt,
        'gatewayCharge', 0,
        'netAmount', amt,
        'grossAmount', amt,
        'status', st
      ) AS row_obj
      FROM cash_rows
      ORDER BY sort_at DESC NULLS LAST, id DESC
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
    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', id,
        'date', dt,
        'label', label,
        'sublabel', sublabel,
        'method', method,
        'channel', 'ONLINE',
        'reference', ref_no,
        'baseAmount', amt,
        'gatewayCharge', 0,
        'netAmount', amt,
        'grossAmount', amt,
        'status', st
      ) AS row_obj
      FROM combined
      ORDER BY sort_at DESC NULLS LAST, id DESC
      LIMIT v_lim OFFSET v_off
    ) q;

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
        'date', to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'),
        'label', CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END,
        'sublabel', COALESCE(d.purpose, 'Hand Cash Donation'),
        'method', 'CASH',
        'channel', 'OFFLINE',
        'reference', d.transaction_id,
        'baseAmount', d.amount,
        'gatewayCharge', 0,
        'netAmount', d.amount,
        'grossAmount', d.amount,
        'status', UPPER(d.payment_status)
      ) AS row_obj
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND (lower(trim(COALESCE(d.payment_method, ''))) = 'cash' OR COALESCE(d.gateway_provider, '') = 'HAND_CASH')
      ORDER BY d.created_at DESC NULLS LAST
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'OTHER_INCOME' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.finance_cash_transactions ct
    WHERE ct.status = 'VERIFIED'
      AND ct.transaction_type = 'CASH_RECEIVED'
      AND ct.hand_cash_collection_id IS NULL;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', ct.cash_code,
        'date', to_char(ct.transaction_date, 'YYYY-MM-DD'),
        'label', COALESCE(ct.description, 'Other Verified Cash Receipt'),
        'sublabel', COALESCE(ct.reference_no, 'Direct Cash Inflow'),
        'method', 'CASH',
        'channel', 'CASH_LEDGER',
        'reference', ct.reference_no,
        'baseAmount', ct.amount,
        'gatewayCharge', 0,
        'netAmount', ct.amount,
        'grossAmount', ct.amount,
        'status', ct.status
      ) AS row_obj
      FROM public.finance_cash_transactions ct
      WHERE ct.status = 'VERIFIED'
        AND ct.transaction_type = 'CASH_RECEIVED'
        AND ct.hand_cash_collection_id IS NULL
      ORDER BY ct.transaction_date DESC, ct.created_at DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'GATEWAY_CHARGES' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.v_finance_authoritative_reg_collections v
    WHERE v.resolved_provider = 'PAYSTATION' AND v.gateway_charge > 0;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', v.registration_number,
        'date', to_char(v.paid_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI'),
        'label', v.participant_name,
        'sublabel', 'PayStation gateway charge on registration (' || v.registration_number || ')',
        'method', v.payment_method,
        'channel', 'GATEWAY_FEE',
        'reference', v.transaction_reference,
        'baseAmount', v.principal_amount,
        'gatewayCharge', v.gateway_charge,
        'netAmount', v.gateway_charge,
        'grossAmount', v.gross_amount,
        'status', 'PASS_THROUGH'
      ) AS row_obj
      FROM public.v_finance_authoritative_reg_collections v
      WHERE v.resolved_provider = 'PAYSTATION' AND v.gateway_charge > 0
      ORDER BY v.paid_at DESC NULLS LAST, v.registration_number DESC
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'REFUNDS' THEN
    WITH ref AS (
      SELECT
        r.id,
        to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        r.registered_at AS sort_at,
        r.full_name AS label,
        'Refunded registration' AS sublabel,
        COALESCE(r.payment_method, 'PAYSTATION') AS method,
        COALESCE(r.transaction_id, r.gateway_invoice_number) AS ref_no,
        COALESCE(r.total_paid, 0) AS amt,
        'REFUNDED' AS st
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
      UNION ALL
      SELECT
        m.id,
        to_char(COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        COALESCE(m.refunded_at, m.updated_at) AS sort_at,
        m.full_name AS label,
        'Manual registration refund: ' || COALESCE(m.refund_reason, 'Approved') AS sublabel,
        COALESCE(m.payment_method, 'cash') AS method,
        m.id AS ref_no,
        COALESCE(m.refund_amount, 0) AS amt,
        UPPER(m.payment_status) AS st
      FROM public.manual_registrations m
      WHERE COALESCE(m.refund_amount, 0) > 0
        AND NOT EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.id = m.id AND lower(trim(COALESCE(r.payment_status, ''))) = 'refunded')
      UNION ALL
      SELECT
        d.id,
        to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        d.created_at AS sort_at,
        CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END AS label,
        'Refunded donation' AS sublabel,
        COALESCE(d.payment_method, 'PAYSTATION') AS method,
        COALESCE(d.transaction_id, d.gateway_invoice_number) AS ref_no,
        COALESCE(d.amount, 0) AS amt,
        'REFUNDED' AS st
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'refunded'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
    )
    SELECT COUNT(*)::int INTO v_total FROM ref;

    WITH ref AS (
      SELECT
        r.id,
        to_char(r.registered_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        r.registered_at AS sort_at,
        r.full_name AS label,
        'Refunded registration' AS sublabel,
        COALESCE(r.payment_method, 'PAYSTATION') AS method,
        COALESCE(r.transaction_id, r.gateway_invoice_number) AS ref_no,
        COALESCE(r.total_paid, 0) AS amt,
        'REFUNDED' AS st
      FROM public.registrations_2027 r
      WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'refunded'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
      UNION ALL
      SELECT
        m.id,
        to_char(COALESCE(m.refunded_at, m.updated_at) AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        COALESCE(m.refunded_at, m.updated_at) AS sort_at,
        m.full_name AS label,
        'Manual registration refund: ' || COALESCE(m.refund_reason, 'Approved') AS sublabel,
        COALESCE(m.payment_method, 'cash') AS method,
        m.id AS ref_no,
        COALESCE(m.refund_amount, 0) AS amt,
        UPPER(m.payment_status) AS st
      FROM public.manual_registrations m
      WHERE COALESCE(m.refund_amount, 0) > 0
        AND NOT EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.id = m.id AND lower(trim(COALESCE(r.payment_status, ''))) = 'refunded')
      UNION ALL
      SELECT
        d.id,
        to_char(d.created_at AT TIME ZONE 'Asia/Dhaka', 'YYYY-MM-DD HH24:MI') AS dt,
        d.created_at AS sort_at,
        CASE WHEN d.is_anonymous THEN 'Anonymous Donor' ELSE d.donor_name END AS label,
        'Refunded donation' AS sublabel,
        COALESCE(d.payment_method, 'PAYSTATION') AS method,
        COALESCE(d.transaction_id, d.gateway_invoice_number) AS ref_no,
        COALESCE(d.amount, 0) AS amt,
        'REFUNDED' AS st
      FROM public.donations d
      WHERE lower(trim(COALESCE(d.payment_status, ''))) = 'refunded'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
    )
    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', id,
        'date', dt,
        'label', label,
        'sublabel', sublabel,
        'method', method,
        'channel', 'REFUND',
        'reference', ref_no,
        'baseAmount', amt,
        'gatewayCharge', 0,
        'netAmount', amt,
        'grossAmount', amt,
        'status', st
      ) AS row_obj
      FROM ref
      ORDER BY sort_at DESC NULLS LAST
      LIMIT v_lim OFFSET v_off
    ) q;

  ELSIF v_src = 'ADJUSTMENTS' THEN
    SELECT COUNT(*)::int INTO v_total
    FROM public.finance_adjustments
    WHERE approval_status = 'APPROVED';

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_items
    FROM (
      SELECT jsonb_build_object(
        'id', adjustment_code,
        'date', to_char(effective_date, 'YYYY-MM-DD'),
        'label', target_metric || ' (' || adjustment_type || ')',
        'sublabel', reason,
        'method', adjustment_type,
        'channel', 'ADJUSTMENT',
        'reference', adjustment_code,
        'baseAmount', amount,
        'gatewayCharge', 0,
        'netAmount', CASE WHEN adjustment_type = 'ADDITION' THEN amount ELSE -amount END,
        'grossAmount', amount,
        'status', approval_status
      ) AS row_obj
      FROM public.finance_adjustments
      WHERE approval_status = 'APPROVED'
      ORDER BY effective_date DESC, created_at DESC
      LIMIT v_lim OFFSET v_off
    ) q;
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

REVOKE ALL ON FUNCTION public.rpc_finance_get_revenue_source_details(TEXT, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_revenue_source_details(TEXT, INT, INT) TO authenticated, service_role;

-- 3C. Account History RPC (integrates v_finance_authoritative_reg_collections cleanly in BANK & PENDING_GATEWAY)
CREATE OR REPLACE FUNCTION public.rpc_finance_get_account_history(
  p_bucket TEXT,
  p_filters JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor         RECORD;
  v_bucket        TEXT := upper(trim(COALESCE(p_bucket, '')));
  v_sync          public.finance_sync_settings%ROWTYPE;
  v_metrics       JSONB;
  v_mode          TEXT;
  v_m_stl         TEXT;
  v_search        TEXT := trim(COALESCE(p_filters->>'search', ''));
  v_date_from     DATE := NULLIF(trim(COALESCE(p_filters->>'dateFrom', '')), '')::date;
  v_date_to       DATE := NULLIF(trim(COALESCE(p_filters->>'dateTo', '')), '')::date;
  v_tx_type       TEXT := upper(trim(COALESCE(NULLIF(p_filters->>'transactionType', ''), 'ALL')));
  v_flow_type     TEXT := upper(trim(COALESCE(NULLIF(p_filters->>'flowType', ''), 'ALL')));
  v_pay_status    TEXT := upper(trim(COALESCE(NULLIF(p_filters->>'paymentStatus', ''), 'ALL')));
  v_lifecycle     TEXT := upper(trim(COALESCE(NULLIF(p_filters->>'lifecycleState', ''), 'ALL')));
  v_min_amt       NUMERIC := NULLIF(trim(COALESCE(p_filters->>'minAmount', '')), '')::numeric;
  v_max_amt       NUMERIC := NULLIF(trim(COALESCE(p_filters->>'maxAmount', '')), '')::numeric;
  v_sort_order    TEXT := upper(trim(COALESCE(NULLIF(p_filters->>'sortOrder', ''), 'DESC')));
  v_page          INT := GREATEST(1, COALESCE((p_filters->>'page')::int, 1));
  v_page_size     INT := LEAST(200, GREATEST(5, COALESCE((p_filters->>'pageSize')::int, 25)));
  v_offset        INT;
  v_total_count   INT := 0;
  v_items         JSONB := '[]'::jsonb;
  v_opening_balance NUMERIC(14,2) := 0;
  v_total_credits   NUMERIC(14,2) := 0;
  v_total_debits    NUMERIC(14,2) := 0;
  v_closing_balance NUMERIC(14,2) := 0;
  v_unallocated_settlement NUMERIC(14,2) := 0;
  v_online_gross    NUMERIC(14,2) := 0;
  v_online_charges  NUMERIC(14,2) := 0;
  v_online_net      NUMERIC(14,2) := 0;
  v_active_count    INT := 0;
  v_voided_count    INT := 0;
  v_deleted_count   INT := 0;
  v_corrected_count INT := 0;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_bucket NOT IN ('CASH', 'BANK', 'PENDING_GATEWAY') THEN
    RAISE EXCEPTION 'Invalid account bucket: %. Expected CASH, BANK, or PENDING_GATEWAY.', v_bucket;
  END IF;

  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';
  v_metrics := public.fn_finance_compute_metrics();
  v_mode := COALESCE(v_sync.operating_mode, 'AUTO_SYNC');
  v_m_stl := COALESCE(COALESCE(v_sync.per_metric_modes, '{}'::jsonb)->>'BANK_SETTLEMENT', v_mode);
  v_offset := (v_page - 1) * v_page_size;

  DROP TABLE IF EXISTS pg_temp.tmp_acct_hist;
  CREATE TEMP TABLE pg_temp.tmp_acct_hist (
    entity_kind TEXT,
    entity_id TEXT,
    tx_code TEXT,
    sort_date DATE,
    sort_at TIMESTAMPTZ,
    sort_seq INT,
    transaction_date TEXT,
    created_at TIMESTAMPTZ,
    transaction_type TEXT,
    party_name TEXT,
    party_mobile TEXT,
    description TEXT,
    payment_source TEXT,
    payment_method TEXT,
    reference_no TEXT,
    credit_amount NUMERIC(14,2),
    debit_amount NUMERIC(14,2),
    net_effect NUMERIC(14,2),
    original_amount NUMERIC(14,2),
    gross_amount NUMERIC(14,2),
    gateway_charge NUMERIC(14,2),
    net_amount NUMERIC(14,2),
    settled_amount NUMERIC(14,2),
    unsettled_amount NUMERIC(14,2),
    settlement_date TEXT,
    linked_bank_settlement_ref TEXT,
    payment_status TEXT,
    lifecycle_state TEXT,
    is_corrected BOOLEAN,
    document_count INT,
    receipt_missing BOOLEAN,
    first_document_id TEXT,
    created_by_name TEXT,
    created_timestamp TIMESTAMPTZ,
    last_modified_by_name TEXT,
    last_modified_timestamp TIMESTAMPTZ,
    raw_payload JSONB
  ) ON COMMIT DROP;

  IF v_bucket = 'CASH' THEN
    IF COALESCE(v_sync.opening_cash_balance, 0) <> 0 THEN
      INSERT INTO pg_temp.tmp_acct_hist VALUES (
        'OPENING_SETTING', 'default', 'OPEN-CASH',
        COALESCE(v_sync.updated_at::date, CURRENT_DATE), COALESCE(v_sync.updated_at, NOW()), 1,
        to_char(COALESCE((v_sync.updated_at AT TIME ZONE 'Asia/Dhaka')::date, CURRENT_DATE), 'YYYY-MM-DD'),
        COALESCE(v_sync.updated_at, NOW()),
        'OPENING_BALANCE', 'Treasury Opening Cash', NULL,
        'Configured Opening Cash Balance in Central Finance Settings',
        'CASH', 'CASH', 'OPENING-CASH',
        GREATEST(0, v_sync.opening_cash_balance), GREATEST(0, -v_sync.opening_cash_balance), v_sync.opening_cash_balance,
        ABS(v_sync.opening_cash_balance), NULL, 0, NULL, NULL, NULL, NULL, NULL,
        'VERIFIED', 'ACTIVE', false, 0, false, NULL,
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        jsonb_build_object('openingCashBalance', v_sync.opening_cash_balance)
      );
    END IF;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'HAND_CASH',
      hc.id::text,
      hc.receipt_code,
      hc.collection_date,
      hc.created_at,
      20,
      hc.collection_date::text,
      hc.created_at,
      hc.collection_type,
      hc.payer_name,
      hc.mobile_number,
      trim(
        COALESCE(hc.purpose, 'Hand Cash Collection') ||
        CASE WHEN hc.registration_id IS NOT NULL THEN ' [' || hc.registration_id || ']' ELSE '' END ||
        CASE WHEN hc.collection_type = 'CASH_REG_AND_DONATION'
          THEN format(' (Reg: BDT %s + Don: BDT %s)', hc.registration_amount, hc.donation_amount)
          ELSE '' END ||
        CASE WHEN hc.status = 'VOIDED' AND hc.void_reason IS NOT NULL
          THEN ' [VOIDED: ' || hc.void_reason || ']' ELSE '' END
      ),
      'CASH',
      'HAND CASH',
      COALESCE(hc.donation_id, hc.receipt_code),
      CASE WHEN hc.status = 'VERIFIED' THEN hc.total_amount ELSE 0 END,
      0,
      CASE WHEN hc.status = 'VERIFIED' THEN hc.total_amount ELSE 0 END,
      hc.total_amount,
      hc.total_amount, 0, hc.total_amount, hc.total_amount, 0, hc.collection_date::text, NULL,
      hc.status,
      CASE
        WHEN hc.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = hc.id::text AND l.action IN ('HAND_CASH_EDITED')) THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = hc.id::text AND l.action IN ('HAND_CASH_EDITED')),
      1, false, NULL,
      hc.created_by_name, hc.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = hc.id::text ORDER BY l.created_at DESC LIMIT 1), hc.voided_by, hc.created_by_name),
      COALESCE(hc.voided_at, hc.updated_at, hc.created_at),
      to_jsonb(hc)
    FROM public.finance_hand_cash_collections hc;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'CASH_LEDGER',
      ct.id::text,
      ct.cash_code,
      ct.transaction_date,
      ct.created_at,
      30,
      ct.transaction_date::text,
      ct.created_at,
      ct.transaction_type,
      CASE
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'Cash -> Bank Transfer'
        WHEN ct.transaction_type = 'BANK_TO_CASH' THEN 'Bank -> Cash Transfer'
        WHEN ct.transaction_type = 'OPENING_BALANCE' THEN 'Opening Cash Entry'
        ELSE 'Cash Treasury Ledger'
      END,
      NULL,
      ct.description,
      CASE WHEN ct.transaction_type IN ('BANK_TO_CASH') THEN 'BANK -> CASH' WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH -> BANK' ELSE 'CASH' END,
      replace(ct.transaction_type, '_', ' '),
      COALESCE(ct.reference_no, ct.cash_code),
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD', 'BANK_TO_CASH') THEN ct.amount ELSE 0 END,
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type IN ('CASH_ADJUSTMENT_DEDUCT', 'CASH_TO_BANK', 'CASH_EXPENSE', 'CASH_REIMBURSEMENT') THEN ct.amount ELSE 0 END,
      CASE
        WHEN ct.status <> 'VERIFIED' THEN 0
        WHEN ct.transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED', 'CASH_ADJUSTMENT_ADD', 'BANK_TO_CASH') THEN ct.amount
        ELSE -ct.amount
      END,
      ct.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      ct.status,
      CASE
        WHEN ct.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%'),
      0, false, NULL,
      ct.created_by_name, ct.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text ORDER BY l.created_at DESC LIMIT 1), ct.created_by_name),
      COALESCE(ct.updated_at, ct.created_at),
      to_jsonb(ct)
    FROM public.finance_cash_transactions ct
    WHERE ct.hand_cash_collection_id IS NULL
      AND ct.linked_expense_id IS NULL
      AND ct.linked_reimbursement_id IS NULL;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'EXPENSE',
      e.id::text,
      e.expense_code,
      COALESCE(e.payment_date, e.expense_date),
      e.created_at,
      40,
      COALESCE(e.payment_date, e.expense_date)::text,
      e.created_at,
      'CASH_EXPENSE',
      COALESCE(NULLIF(e.vendor_name, ''), e.responsible_name),
      e.responsible_mobile,
      format('%s — %s (%s)', e.title, COALESCE(c.name_en, 'Expense'), COALESCE(e.responsible_name, '')),
      e.payment_source,
      replace(COALESCE(e.payment_method, 'CASH'), '_', ' '),
      COALESCE(e.transaction_reference, e.expense_code),
      0,
      CASE WHEN e.status = 'APPROVED' THEN e.amount ELSE 0 END,
      CASE WHEN e.status = 'APPROVED' THEN -e.amount ELSE 0 END,
      e.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      e.status,
      CASE
        WHEN e.status = 'DELETED' THEN 'DELETED'
        WHEN e.status IN ('VOIDED', 'REJECTED') THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED'),
      COALESCE((SELECT COUNT(*)::int FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true), 0),
      e.receipt_missing,
      (SELECT d.id::text FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true ORDER BY d.uploaded_at ASC LIMIT 1),
      e.created_by_name, e.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text ORDER BY l.created_at DESC LIMIT 1), e.approved_by_name, e.created_by_name),
      COALESCE(e.updated_at, e.created_at),
      to_jsonb(e) || jsonb_build_object('category_name_en', c.name_en, 'category_name_bn', c.name_bn, 'subcategory_name_en', s.name_en)
    FROM public.finance_expenses e
    LEFT JOIN public.finance_expense_categories c ON c.id = e.category_id
    LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
    WHERE e.payment_source = 'CASH';

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'REIMBURSEMENT',
      rb.id::text,
      rb.reimbursement_code,
      rb.reimbursement_date,
      rb.created_at,
      50,
      rb.reimbursement_date::text,
      rb.created_at,
      'CASH_REIMBURSEMENT',
      rb.person_name,
      rb.person_mobile,
      format('Cash Reimbursement for %s (%s)', COALESCE(e.expense_code, 'Personal Advance'), COALESCE(rb.notes, 'Settled')),
      rb.payment_source,
      replace(COALESCE(rb.payment_method, 'CASH'), '_', ' '),
      COALESCE(rb.transaction_reference, rb.reimbursement_code),
      0,
      CASE WHEN rb.status = 'PAID' THEN rb.reimbursement_amount ELSE 0 END,
      CASE WHEN rb.status = 'PAID' THEN -rb.reimbursement_amount ELSE 0 END,
      rb.reimbursement_amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      rb.status,
      CASE WHEN rb.status = 'VOIDED' THEN 'VOIDED' ELSE 'ACTIVE' END,
      false, 0, false, NULL,
      rb.created_by_name, rb.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = rb.id::text ORDER BY l.created_at DESC LIMIT 1), rb.created_by_name),
      COALESCE(rb.updated_at, rb.created_at),
      to_jsonb(rb)
    FROM public.finance_reimbursements rb
    LEFT JOIN public.finance_expenses e ON e.id = rb.expense_id
    WHERE rb.payment_source = 'CASH';

    IF v_mode <> 'AUTO_SYNC' THEN
      INSERT INTO pg_temp.tmp_acct_hist
      SELECT
        'ADJUSTMENT',
        a.id::text,
        a.adjustment_code,
        a.effective_date,
        a.created_at,
        60,
        a.effective_date::text,
        a.created_at,
        'CASH_MANUAL_ADJUSTMENT',
        'Super Admin Adjustment',
        NULL,
        format('Manual %s Adjustment (%s): %s', a.target_metric, a.adjustment_type, a.reason),
        'CASH',
        'MANUAL ADJUSTMENT',
        a.adjustment_code,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION' THEN a.amount ELSE 0 END,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION' THEN a.amount ELSE 0 END,
        CASE
          WHEN a.approval_status <> 'APPROVED' THEN 0
          WHEN a.adjustment_type = 'ADDITION' THEN a.amount
          ELSE -a.amount
        END,
        a.amount,
        NULL, 0, NULL, NULL, NULL, NULL, NULL,
        a.approval_status,
        CASE WHEN a.approval_status IN ('VOIDED', 'REJECTED') THEN 'VOIDED' ELSE 'ACTIVE' END,
        false, 0, false, NULL,
        a.created_by_name, a.created_at,
        COALESCE(a.approved_by_name, a.created_by_name),
        COALESCE(a.updated_at, a.created_at),
        to_jsonb(a)
      FROM public.finance_adjustments a
      WHERE a.target_metric = 'CASH_BALANCE';
    END IF;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'AUDIT_DELETED',
      l.id::text,
      COALESCE(NULLIF(l.previous_values->>'receipt_code', ''), NULLIF(l.previous_values->>'cash_code', ''), NULLIF(l.previous_values->>'expense_code', ''), l.audit_code),
      COALESCE(NULLIF(l.previous_values->>'collection_date', '')::date, NULLIF(l.previous_values->>'transaction_date', '')::date, NULLIF(l.previous_values->>'expense_date', '')::date, (l.created_at AT TIME ZONE 'Asia/Dhaka')::date),
      l.created_at,
      90,
      COALESCE(NULLIF(l.previous_values->>'collection_date', ''), NULLIF(l.previous_values->>'transaction_date', ''), NULLIF(l.previous_values->>'expense_date', ''), to_char((l.created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD')),
      l.created_at,
      'DELETED_RECORD',
      COALESCE(NULLIF(l.previous_values->>'payer_name', ''), NULLIF(l.previous_values->>'vendor_name', ''), NULLIF(l.previous_values->>'responsible_name', ''), 'Deleted Entry'),
      l.previous_values->>'mobile_number',
      format('[DELETED] %s — Reason: %s', COALESCE(NULLIF(l.previous_values->>'purpose', ''), NULLIF(l.previous_values->>'description', ''), NULLIF(l.previous_values->>'title', ''), l.action), l.reason),
      'CASH', 'DELETED RECORD', l.audit_code,
      0, 0, 0,
      COALESCE(NULLIF(l.previous_values->>'total_amount', '')::numeric, NULLIF(l.previous_values->>'amount', '')::numeric, 0),
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      'DELETED', 'DELETED', false, 0, false, NULL,
      COALESCE(l.previous_values->>'created_by_name', l.performed_by_name),
      COALESCE(NULLIF(l.previous_values->>'created_at', '')::timestamptz, l.created_at),
      l.performed_by_name,
      l.created_at,
      jsonb_build_object('audit_id', l.id, 'audit_code', l.audit_code, 'deleted_entity_id', l.entity_id, 'previous_values', l.previous_values, 'reason', l.reason)
    FROM public.finance_audit_logs l
    WHERE l.action IN ('HAND_CASH_DELETED', 'CASH_TRANSACTION_DELETED', 'REIMBURSEMENT_DELETED');

    v_opening_balance := COALESCE(v_sync.opening_cash_balance, 0);
    v_total_credits := COALESCE((SELECT SUM(credit_amount) FROM pg_temp.tmp_acct_hist WHERE NOT (transaction_type = 'OPENING_BALANCE')), 0);
    v_total_debits := COALESCE((SELECT SUM(debit_amount) FROM pg_temp.tmp_acct_hist), 0);
    v_closing_balance := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);

  ELSIF v_bucket = 'BANK' THEN
    IF COALESCE(v_sync.opening_bank_balance, 0) <> 0 THEN
      INSERT INTO pg_temp.tmp_acct_hist VALUES (
        'OPENING_SETTING', 'default', 'OPEN-BANK',
        COALESCE(v_sync.updated_at::date, CURRENT_DATE), COALESCE(v_sync.updated_at, NOW()), 1,
        to_char(COALESCE((v_sync.updated_at AT TIME ZONE 'Asia/Dhaka')::date, CURRENT_DATE), 'YYYY-MM-DD'),
        COALESCE(v_sync.updated_at, NOW()),
        'OPENING_BALANCE', 'Treasury Opening Bank', NULL,
        'Configured Opening Bank Balance in Central Finance Settings',
        'BANK', 'BANK', 'OPEN-BANK',
        GREATEST(0, v_sync.opening_bank_balance), GREATEST(0, -v_sync.opening_bank_balance), v_sync.opening_bank_balance,
        ABS(v_sync.opening_bank_balance), NULL, 0, NULL, NULL, NULL, NULL, NULL,
        'VERIFIED', 'ACTIVE', false, 0, false, NULL,
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        COALESCE(v_sync.updated_by_name, 'Super Admin'), COALESCE(v_sync.updated_at, NOW()),
        jsonb_build_object('openingBankBalance', v_sync.opening_bank_balance)
      );
    END IF;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'BANK_SETTLEMENT',
      s.id::text,
      s.settlement_code,
      s.settlement_date,
      s.created_at,
      20,
      s.settlement_date::text,
      s.created_at,
      'BANK_SETTLEMENT',
      COALESCE(s.bank_account_label, 'Reunion Treasury Account'),
      NULL,
      format('Gateway Settlement (%s): %s', s.bank_reference, s.description),
      'BANK',
      'BANK SETTLEMENT',
      COALESCE(NULLIF(s.transaction_reference, ''), s.bank_reference),
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN s.amount ELSE 0 END,
      0,
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN s.amount ELSE 0 END,
      s.amount,
      COALESCE(s.gateway_settled_amount, s.amount), COALESCE(s.gateway_fee_deducted, 0), COALESCE(s.bank_statement_credit, s.amount), s.amount, 0,
      s.settlement_date::text, s.bank_reference,
      s.status,
      CASE
        WHEN s.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED'),
      CASE WHEN s.statement_storage_path IS NOT NULL THEN 1 ELSE 0 END,
      false, NULL,
      s.created_by_name, s.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text ORDER BY l.created_at DESC LIMIT 1), s.created_by_name),
      COALESCE(s.updated_at, s.created_at),
      to_jsonb(s)
    FROM public.finance_bank_settlements s;

    -- Verified Venue Direct Bank Transfers credited into Available Bank Balance
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'DIRECT_BANK_REG',
      v.id,
      v.registration_number,
      v.paid_date,
      v.paid_at,
      25,
      v.paid_date::text,
      v.paid_at,
      'MANUAL_BANK_REG',
      v.participant_name,
      v.mobile_number,
      format('Verified Direct Bank Transfer (%s): %s', initcap(v.category), v.participant_name),
      'BANK',
      'DIRECT BANK TRANSFER',
      COALESCE(NULLIF(v.transaction_reference, ''), v.registration_number),
      v.principal_amount,
      0,
      v.principal_amount,
      v.principal_amount,
      v.gross_amount, 0, v.principal_amount, v.principal_amount, 0,
      v.paid_date::text, v.transaction_reference,
      'VERIFIED',
      'ACTIVE',
      false, 0, false, NULL,
      v.approved_by, v.paid_at,
      v.approved_by, v.paid_at,
      to_jsonb(v)
    FROM public.v_finance_authoritative_reg_collections v
    WHERE v.resolved_provider = 'MANUAL_BANK'
      AND v.bank_receipt_verified = true;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'CASH_LEDGER',
      ct.id::text,
      ct.cash_code,
      ct.transaction_date,
      ct.created_at,
      30,
      ct.transaction_date::text,
      ct.created_at,
      ct.transaction_type,
      CASE WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'Cash -> Bank Deposit' ELSE 'Bank -> Cash Withdrawal' END,
      NULL,
      ct.description,
      CASE WHEN ct.transaction_type = 'CASH_TO_BANK' THEN 'CASH -> BANK' ELSE 'BANK -> CASH' END,
      replace(ct.transaction_type, '_', ' '),
      COALESCE(ct.reference_no, ct.cash_code),
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type = 'CASH_TO_BANK' THEN ct.amount ELSE 0 END,
      CASE WHEN ct.status = 'VERIFIED' AND ct.transaction_type = 'BANK_TO_CASH' THEN ct.amount ELSE 0 END,
      CASE
        WHEN ct.status <> 'VERIFIED' THEN 0
        WHEN ct.transaction_type = 'CASH_TO_BANK' THEN ct.amount
        ELSE -ct.amount
      END,
      ct.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      ct.status,
      CASE
        WHEN ct.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text AND l.action LIKE '%CORRECTED%'),
      0, false, NULL,
      ct.created_by_name, ct.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = ct.id::text ORDER BY l.created_at DESC LIMIT 1), ct.created_by_name),
      COALESCE(ct.updated_at, ct.created_at),
      to_jsonb(ct)
    FROM public.finance_cash_transactions ct
    WHERE ct.transaction_type IN ('CASH_TO_BANK', 'BANK_TO_CASH');

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'EXPENSE',
      e.id::text,
      e.expense_code,
      COALESCE(e.payment_date, e.expense_date),
      e.created_at,
      40,
      COALESCE(e.payment_date, e.expense_date)::text,
      e.created_at,
      'BANK_EXPENSE',
      COALESCE(NULLIF(e.vendor_name, ''), e.responsible_name),
      e.responsible_mobile,
      format('%s — %s (%s)', e.title, COALESCE(c.name_en, 'Expense'), COALESCE(e.responsible_name, '')),
      e.payment_source,
      replace(COALESCE(e.payment_method, 'BANK_TRANSFER'), '_', ' '),
      COALESCE(e.transaction_reference, e.expense_code),
      0,
      CASE WHEN e.status = 'APPROVED' THEN e.amount ELSE 0 END,
      CASE WHEN e.status = 'APPROVED' THEN -e.amount ELSE 0 END,
      e.amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      e.status,
      CASE
        WHEN e.status = 'DELETED' THEN 'DELETED'
        WHEN e.status IN ('VOIDED', 'REJECTED') THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text AND l.action = 'EXPENSE_CORRECTED'),
      COALESCE((SELECT COUNT(*)::int FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true), 0),
      e.receipt_missing,
      (SELECT d.id::text FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true ORDER BY d.uploaded_at ASC LIMIT 1),
      e.created_by_name, e.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = e.id::text ORDER BY l.created_at DESC LIMIT 1), e.approved_by_name, e.created_by_name),
      COALESCE(e.updated_at, e.created_at),
      to_jsonb(e) || jsonb_build_object('category_name_en', c.name_en, 'category_name_bn', c.name_bn, 'subcategory_name_en', s.name_en)
    FROM public.finance_expenses e
    LEFT JOIN public.finance_expense_categories c ON c.id = e.category_id
    LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
    WHERE e.payment_source = 'BANK';

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'REIMBURSEMENT',
      rb.id::text,
      rb.reimbursement_code,
      rb.reimbursement_date,
      rb.created_at,
      50,
      rb.reimbursement_date::text,
      rb.created_at,
      'BANK_REIMBURSEMENT',
      rb.person_name,
      rb.person_mobile,
      format('Bank Reimbursement for %s (%s)', COALESCE(e.expense_code, 'Personal Advance'), COALESCE(rb.notes, 'Settled')),
      rb.payment_source,
      replace(COALESCE(rb.payment_method, 'BANK_TRANSFER'), '_', ' '),
      COALESCE(rb.transaction_reference, rb.reimbursement_code),
      0,
      CASE WHEN rb.status = 'PAID' THEN rb.reimbursement_amount ELSE 0 END,
      CASE WHEN rb.status = 'PAID' THEN -rb.reimbursement_amount ELSE 0 END,
      rb.reimbursement_amount,
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      rb.status,
      CASE WHEN rb.status = 'VOIDED' THEN 'VOIDED' ELSE 'ACTIVE' END,
      false, 0, false, NULL,
      rb.created_by_name, rb.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = rb.id::text ORDER BY l.created_at DESC LIMIT 1), rb.created_by_name),
      COALESCE(rb.updated_at, rb.created_at),
      to_jsonb(rb)
    FROM public.finance_reimbursements rb
    LEFT JOIN public.finance_expenses e ON e.id = rb.expense_id
    WHERE rb.payment_source = 'BANK';

    IF v_mode <> 'AUTO_SYNC' THEN
      INSERT INTO pg_temp.tmp_acct_hist
      SELECT
        'ADJUSTMENT',
        a.id::text,
        a.adjustment_code,
        a.effective_date,
        a.created_at,
        60,
        a.effective_date::text,
        a.created_at,
        'BANK_MANUAL_ADJUSTMENT',
        'Super Admin Adjustment',
        NULL,
        format('Manual %s Adjustment (%s): %s', a.target_metric, a.adjustment_type, a.reason),
        'BANK',
        'MANUAL ADJUSTMENT',
        a.adjustment_code,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION' THEN a.amount ELSE 0 END,
        CASE WHEN a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION' THEN a.amount ELSE 0 END,
        CASE
          WHEN a.approval_status <> 'APPROVED' THEN 0
          WHEN a.adjustment_type = 'ADDITION' THEN a.amount
          ELSE -a.amount
        END,
        a.amount,
        NULL, 0, NULL, NULL, NULL, NULL, NULL,
        a.approval_status,
        CASE WHEN a.approval_status IN ('VOIDED', 'REJECTED') THEN 'VOIDED' ELSE 'ACTIVE' END,
        false, 0, false, NULL,
        a.created_by_name, a.created_at,
        COALESCE(a.approved_by_name, a.created_by_name),
        COALESCE(a.updated_at, a.created_at),
        to_jsonb(a)
      FROM public.finance_adjustments a
      WHERE a.target_metric = 'BANK_BALANCE'
         OR (a.target_metric = 'BANK_SETTLEMENT' AND v_m_stl <> 'AUTO_SYNC');
    END IF;

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'AUDIT_DELETED',
      l.id::text,
      COALESCE(NULLIF(l.previous_values->>'settlement_code', ''), NULLIF(l.previous_values->>'cash_code', ''), NULLIF(l.previous_values->>'expense_code', ''), NULLIF(l.previous_values->>'reimbursement_code', ''), l.audit_code),
      COALESCE(NULLIF(l.previous_values->>'settlement_date', '')::date, NULLIF(l.previous_values->>'transaction_date', '')::date, NULLIF(l.previous_values->>'expense_date', '')::date, (l.created_at AT TIME ZONE 'Asia/Dhaka')::date),
      l.created_at,
      90,
      COALESCE(NULLIF(l.previous_values->>'settlement_date', ''), NULLIF(l.previous_values->>'transaction_date', ''), NULLIF(l.previous_values->>'expense_date', ''), to_char((l.created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD')),
      l.created_at,
      'DELETED_RECORD',
      COALESCE(NULLIF(l.previous_values->>'bank_reference', ''), NULLIF(l.previous_values->>'vendor_name', ''), NULLIF(l.previous_values->>'responsible_name', ''), NULLIF(l.previous_values->>'person_name', ''), 'Deleted Entry'),
      l.previous_values->>'responsible_mobile',
      format('[DELETED] %s — Reason: %s', COALESCE(NULLIF(l.previous_values->>'description', ''), NULLIF(l.previous_values->>'title', ''), l.action), l.reason),
      'BANK', 'DELETED RECORD', l.audit_code,
      0, 0, 0,
      COALESCE(NULLIF(l.previous_values->>'amount', '')::numeric, NULLIF(l.previous_values->>'reimbursement_amount', '')::numeric, 0),
      NULL, 0, NULL, NULL, NULL, NULL, NULL,
      'DELETED', 'DELETED', false, 0, false, NULL,
      COALESCE(l.previous_values->>'created_by_name', l.performed_by_name),
      COALESCE(NULLIF(l.previous_values->>'created_at', '')::timestamptz, l.created_at),
      l.performed_by_name,
      l.created_at,
      jsonb_build_object('audit_id', l.id, 'audit_code', l.audit_code, 'deleted_entity_id', l.entity_id, 'previous_values', l.previous_values, 'reason', l.reason)
    FROM public.finance_audit_logs l
    WHERE l.action IN ('SETTLEMENT_DELETED', 'CASH_TRANSACTION_DELETED', 'REIMBURSEMENT_DELETED')
      AND (
        l.action = 'SETTLEMENT_DELETED'
        OR (l.action = 'CASH_TRANSACTION_DELETED' AND COALESCE(l.previous_values->>'transaction_type', '') IN ('CASH_TO_BANK', 'BANK_TO_CASH'))
        OR (l.action = 'REIMBURSEMENT_DELETED' AND COALESCE(l.previous_values->>'payment_source', '') = 'BANK')
      );

    v_opening_balance := COALESCE(v_sync.opening_bank_balance, 0);
    v_total_credits := COALESCE((SELECT SUM(credit_amount) FROM pg_temp.tmp_acct_hist WHERE entity_kind <> 'OPENING_SETTING'), 0);
    v_total_debits := COALESCE((SELECT SUM(debit_amount) FROM pg_temp.tmp_acct_hist WHERE entity_kind <> 'OPENING_SETTING'), 0);
    v_closing_balance := COALESCE((v_metrics->>'availableBankBalance')::numeric, 0);

  ELSE
    -- PENDING_GATEWAY: PayStation Registrations (Public + Venue) + Online Donations + Settlement Reconciliation
    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'ONLINE_REGISTRATION',
      v.id,
      v.registration_number,
      v.paid_date,
      v.paid_at,
      10,
      v.paid_date::text,
      v.paid_at,
      CASE WHEN v.is_manual_registration THEN 'VENUE_PAYSTATION_REG' ELSE 'ONLINE_REGISTRATION' END,
      v.participant_name,
      v.mobile_number,
      CASE
        WHEN v.is_manual_registration THEN format('Venue PayStation (%s): %s', initcap(v.category), v.participant_name)
        ELSE format('Online Registration: %s (%s)', v.participant_name, initcap(v.category))
      END,
      'PAYSTATION',
      upper(COALESCE(v.payment_method, 'PAYSTATION')),
      COALESCE(NULLIF(v.transaction_reference, ''), v.registration_number),
      v.principal_amount,
      0,
      v.principal_amount,
      v.principal_amount,
      v.gross_amount,
      v.gateway_charge,
      v.principal_amount,
      LEAST(v.principal_amount, COALESCE(m_stl.matched_amount, 0)),
      GREATEST(0, v.principal_amount - COALESCE(m_stl.matched_amount, 0)),
      m_stl.latest_stl_date::text,
      m_stl.matched_refs,
      CASE
        WHEN COALESCE(m_stl.matched_amount, 0) >= v.principal_amount - 0.01 AND COALESCE(m_stl.matched_amount, 0) > 0 THEN 'SETTLED'
        WHEN COALESCE(m_stl.matched_amount, 0) > 0 THEN 'PARTIALLY_SETTLED'
        ELSE 'PENDING'
      END,
      CASE
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = v.id) THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = v.id),
      0, false, NULL,
      v.approved_by, v.paid_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = v.id ORDER BY l.created_at DESC LIMIT 1), v.approved_by),
      COALESCE((SELECT l.created_at FROM public.finance_audit_logs l WHERE l.entity_id = v.id ORDER BY l.created_at DESC LIMIT 1), v.paid_at),
      to_jsonb(v)
    FROM public.v_finance_authoritative_reg_collections v
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(s.amount), 0) AS matched_amount,
        MAX(s.settlement_date) AS latest_stl_date,
        string_agg(s.settlement_code || ' (' || s.bank_reference || ')', ', ') AS matched_refs
      FROM public.finance_bank_settlements s
      WHERE s.status = 'VERIFIED'
        AND NULLIF(trim(COALESCE(s.transaction_reference, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(v.transaction_reference, '')), '') IS NOT NULL
        AND upper(trim(s.transaction_reference)) = upper(trim(v.transaction_reference))
    ) m_stl ON true
    WHERE v.resolved_provider = 'PAYSTATION';

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'ONLINE_REGISTRATION',
      r.id,
      'DON-REG-' || r.id,
      COALESCE((r.verification_timestamp AT TIME ZONE 'Asia/Dhaka')::date, (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date),
      COALESCE(r.verification_timestamp, r.registered_at),
      15,
      to_char(COALESCE((r.verification_timestamp AT TIME ZONE 'Asia/Dhaka')::date, (r.registered_at AT TIME ZONE 'Asia/Dhaka')::date), 'YYYY-MM-DD'),
      COALESCE(r.verification_timestamp, r.registered_at),
      'ONLINE_DONATION',
      r.full_name,
      r.mobile_number,
      format('Online Registration Donation: %s', r.full_name),
      'PAYSTATION',
      upper(COALESCE(r.payment_method, 'PAYSTATION')),
      COALESCE(NULLIF(r.transaction_id, ''), r.id),
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN r.donation_amount ELSE 0 END,
      0,
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN r.donation_amount ELSE 0 END,
      r.donation_amount,
      r.donation_amount, 0, r.donation_amount, 0,
      CASE WHEN lower(trim(r.payment_status)) = 'paid' THEN r.donation_amount ELSE 0 END,
      NULL, NULL,
      CASE WHEN lower(trim(r.payment_status)) = 'refunded' THEN 'REFUNDED' ELSE 'PENDING' END,
      CASE WHEN lower(trim(r.payment_status)) = 'refunded' THEN 'VOIDED' ELSE 'ACTIVE' END,
      false, 0, false, NULL,
      COALESCE(r.verified_by, 'PAYSTATION_GATEWAY'), COALESCE(r.verification_timestamp, r.registered_at),
      COALESCE(r.verified_by, 'PAYSTATION_GATEWAY'), COALESCE(r.verification_timestamp, r.registered_at),
      jsonb_build_object('id', r.id, 'embedded_donation', true, 'donation_amount', r.donation_amount, 'payment_status', r.payment_status, 'transaction_id', r.transaction_id)
    FROM public.registrations_2027 r
    WHERE lower(trim(COALESCE(r.payment_status, ''))) IN ('paid', 'refunded')
      AND COALESCE(r.gateway_environment, 'production') = 'production'
      AND COALESCE(r.donation_amount, 0) > 0
      AND NOT EXISTS (
        SELECT 1 FROM public.donations d
        WHERE d.id = 'DON-' || r.id
          AND lower(trim(COALESCE(d.payment_status, ''))) IN ('paid', 'refunded')
      );

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'ONLINE_DONATION',
      d.id,
      d.id,
      COALESCE(d.donation_date, d.date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date),
      d.created_at,
      20,
      COALESCE(d.donation_date, d.date, (d.created_at AT TIME ZONE 'Asia/Dhaka')::date)::text,
      d.created_at,
      'ONLINE_DONATION',
      d.donor_name,
      d.mobile_number,
      format('Online Donation: %s — %s', d.donor_name, COALESCE(d.purpose, 'Patron Fund')),
      'PAYSTATION',
      upper(COALESCE(d.payment_method, 'BKASH')),
      COALESCE(NULLIF(d.transaction_id, ''), NULLIF(d.gateway_invoice_number, ''), d.id),
      CASE WHEN lower(trim(d.payment_status)) = 'paid' THEN d.amount ELSE 0 END,
      0,
      CASE WHEN lower(trim(d.payment_status)) = 'paid' THEN d.amount ELSE 0 END,
      d.amount,
      d.amount, 0, d.amount,
      CASE WHEN lower(trim(d.payment_status)) <> 'paid' THEN 0 ELSE LEAST(d.amount, COALESCE(m_stl.matched_amount, 0)) END,
      CASE WHEN lower(trim(d.payment_status)) <> 'paid' THEN 0 ELSE GREATEST(0, d.amount - COALESCE(m_stl.matched_amount, 0)) END,
      m_stl.latest_stl_date::text,
      m_stl.matched_refs,
      CASE
        WHEN lower(trim(d.payment_status)) = 'refunded' THEN 'REFUNDED'
        WHEN COALESCE(m_stl.matched_amount, 0) >= d.amount - 0.01 AND COALESCE(m_stl.matched_amount, 0) > 0 THEN 'SETTLED'
        WHEN COALESCE(m_stl.matched_amount, 0) > 0 THEN 'PARTIALLY_SETTLED'
        ELSE 'PENDING'
      END,
      CASE
        WHEN lower(trim(d.payment_status)) = 'refunded' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = d.id) THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = d.id),
      0, false, NULL,
      COALESCE(d.gateway_provider, 'PAYSTATION'), d.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = d.id ORDER BY l.created_at DESC LIMIT 1), COALESCE(d.gateway_provider, 'PAYSTATION')),
      COALESCE((SELECT l.created_at FROM public.finance_audit_logs l WHERE l.entity_id = d.id ORDER BY l.created_at DESC LIMIT 1), d.created_at),
      to_jsonb(d)
    FROM public.donations d
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(s.amount), 0) AS matched_amount,
        MAX(s.settlement_date) AS latest_stl_date,
        string_agg(s.settlement_code || ' (' || s.bank_reference || ')', ', ') AS matched_refs
      FROM public.finance_bank_settlements s
      WHERE s.status = 'VERIFIED'
        AND NULLIF(trim(COALESCE(s.transaction_reference, '')), '') IS NOT NULL
        AND NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
        AND upper(trim(s.transaction_reference)) = upper(trim(d.transaction_id))
    ) m_stl ON true
    WHERE lower(trim(COALESCE(d.payment_status, ''))) IN ('paid', 'refunded')
      AND COALESCE(d.gateway_environment, 'production') = 'production'
      AND lower(trim(COALESCE(d.payment_method, ''))) <> 'cash'
      AND COALESCE(d.gateway_provider, 'PAYSTATION') <> 'HAND_CASH';

    INSERT INTO pg_temp.tmp_acct_hist
    SELECT
      'BANK_SETTLEMENT',
      s.id::text,
      s.settlement_code,
      s.settlement_date,
      s.created_at,
      30,
      s.settlement_date::text,
      s.created_at,
      'AGGREGATE_SETTLEMENT',
      COALESCE(s.bank_account_label, 'Reunion Treasury Account'),
      NULL,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM public.registrations_2027 r
          WHERE NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(r.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        ) OR EXISTS (
          SELECT 1 FROM public.donations d
          WHERE NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(d.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        )
        THEN format('Transaction-Linked Bank Settlement (%s): %s', s.bank_reference, s.description)
        ELSE format('Unallocated Aggregate Bank Settlement (%s): %s', s.bank_reference, s.description)
      END,
      'BANK',
      'BANK SETTLEMENT',
      COALESCE(NULLIF(s.transaction_reference, ''), s.bank_reference),
      0,
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN s.amount ELSE 0 END,
      CASE WHEN s.status = 'VERIFIED' AND v_m_stl <> 'MANUAL_ADJUSTMENT' THEN -s.amount ELSE 0 END,
      s.amount,
      COALESCE(s.gateway_settled_amount, s.amount), COALESCE(s.gateway_fee_deducted, 0),
      COALESCE(s.bank_statement_credit, s.amount),
      CASE WHEN s.status = 'VERIFIED' THEN s.amount ELSE 0 END,
      0,
      s.settlement_date::text,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM public.registrations_2027 r
          WHERE NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(r.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        ) OR EXISTS (
          SELECT 1 FROM public.donations d
          WHERE NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
            AND upper(trim(d.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
        )
        THEN s.settlement_code || ' • ' || s.bank_reference
        ELSE 'UNALLOCATED AGGREGATE • ' || s.bank_reference
      END,
      CASE WHEN s.status = 'VOIDED' THEN 'VOIDED' ELSE 'SETTLED' END,
      CASE
        WHEN s.status = 'VOIDED' THEN 'VOIDED'
        WHEN EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED') THEN 'CORRECTED'
        ELSE 'ACTIVE'
      END,
      EXISTS (SELECT 1 FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text AND l.action = 'SETTLEMENT_CORRECTED'),
      CASE WHEN s.statement_storage_path IS NOT NULL THEN 1 ELSE 0 END,
      false, NULL,
      s.created_by_name, s.created_at,
      COALESCE((SELECT l.performed_by_name FROM public.finance_audit_logs l WHERE l.entity_id = s.id::text ORDER BY l.created_at DESC LIMIT 1), s.created_by_name),
      COALESCE(s.updated_at, s.created_at),
      to_jsonb(s) || jsonb_build_object(
        'is_unallocated_aggregate', NOT (
          EXISTS (
            SELECT 1 FROM public.registrations_2027 r
            WHERE NULLIF(trim(COALESCE(r.transaction_id, '')), '') IS NOT NULL
              AND upper(trim(r.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
          ) OR EXISTS (
            SELECT 1 FROM public.donations d
            WHERE NULLIF(trim(COALESCE(d.transaction_id, '')), '') IS NOT NULL
              AND upper(trim(d.transaction_id)) = upper(trim(COALESCE(s.transaction_reference, '')))
          )
        )
      )
    FROM public.finance_bank_settlements s;

    v_unallocated_settlement := COALESCE((
      SELECT SUM(debit_amount)
      FROM pg_temp.tmp_acct_hist
      WHERE entity_kind = 'BANK_SETTLEMENT'
        AND COALESCE((raw_payload->>'is_unallocated_aggregate')::boolean, true) = true
    ), 0);
    v_online_gross := COALESCE((SELECT SUM(COALESCE(gross_amount, 0)) FROM pg_temp.tmp_acct_hist WHERE entity_kind IN ('ONLINE_REGISTRATION', 'ONLINE_DONATION') AND lifecycle_state <> 'VOIDED'), 0);
    v_online_charges := COALESCE((v_metrics->>'gatewayCharges')::numeric, 0);
    v_online_net := COALESCE((v_metrics->>'totalOnlineCollection')::numeric, 0);
    v_opening_balance := 0;
    v_total_credits := v_online_net;
    v_total_debits := COALESCE((v_metrics->>'totalBankSettlement')::numeric, 0);
    v_closing_balance := COALESCE((v_metrics->>'pendingSettlement')::numeric, 0);
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE lifecycle_state = 'ACTIVE')::int,
    COUNT(*) FILTER (WHERE lifecycle_state = 'VOIDED')::int,
    COUNT(*) FILTER (WHERE lifecycle_state = 'DELETED')::int,
    COUNT(*) FILTER (WHERE is_corrected = true OR lifecycle_state = 'CORRECTED')::int
  INTO v_active_count, v_voided_count, v_deleted_count, v_corrected_count
  FROM pg_temp.tmp_acct_hist;

  WITH ordered_chronological AS (
    SELECT
      *,
      SUM(net_effect) OVER (
        ORDER BY sort_date ASC, sort_at ASC, sort_seq ASC, tx_code ASC
        ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
      )::numeric(14,2) AS running_balance
    FROM pg_temp.tmp_acct_hist
  ),
  filtered AS (
    SELECT *
    FROM ordered_chronological o
    WHERE (v_date_from IS NULL OR o.sort_date >= v_date_from)
      AND (v_date_to IS NULL OR o.sort_date <= v_date_to)
      AND (v_tx_type = 'ALL' OR o.transaction_type = v_tx_type)
      AND (
        v_flow_type = 'ALL'
        OR (v_flow_type = 'CREDIT' AND (o.credit_amount > 0 OR (o.credit_amount = 0 AND o.debit_amount = 0 AND o.net_effect >= 0 AND o.lifecycle_state = 'VOIDED' AND o.transaction_type IN ('CASH_REGISTRATION','CASH_DONATION','CASH_REG_AND_DONATION','CASH_RECEIVED','BANK_TO_CASH','BANK_SETTLEMENT','CASH_TO_BANK','MANUAL_BANK_REG'))))
        OR (v_flow_type = 'DEBIT' AND o.debit_amount > 0)
      )
      AND (
        v_pay_status = 'ALL'
        OR UPPER(o.payment_status) = v_pay_status
        OR (v_pay_status = 'SETTLED' AND UPPER(o.payment_status) IN ('SETTLED', 'VERIFIED', 'APPROVED', 'PAID'))
      )
      AND (
        v_lifecycle = 'ALL'
        OR (v_lifecycle = 'ACTIVE' AND o.lifecycle_state IN ('ACTIVE', 'CORRECTED'))
        OR (v_lifecycle = 'VOIDED' AND o.lifecycle_state = 'VOIDED')
        OR (v_lifecycle = 'DELETED' AND o.lifecycle_state = 'DELETED')
        OR (v_lifecycle = 'CORRECTED' AND (o.is_corrected = true OR o.lifecycle_state = 'CORRECTED'))
      )
      AND (v_min_amt IS NULL OR GREATEST(o.credit_amount, o.debit_amount, COALESCE(o.original_amount, 0)) >= v_min_amt)
      AND (v_max_amt IS NULL OR GREATEST(o.credit_amount, o.debit_amount, COALESCE(o.original_amount, 0)) <= v_max_amt)
      AND (
        v_search = ''
        OR o.tx_code ILIKE '%' || v_search || '%'
        OR o.entity_id ILIKE '%' || v_search || '%'
        OR COALESCE(o.party_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.party_mobile, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.description, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.reference_no, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.linked_bank_settlement_ref, '') ILIKE '%' || v_search || '%'
        OR COALESCE(o.payment_method, '') ILIKE '%' || v_search || '%'
      )
  )
  SELECT
    COUNT(*)::int,
    COALESCE(
      (
        SELECT jsonb_agg(row_to_json(paged))
        FROM (
          SELECT *
          FROM filtered f
          ORDER BY
            CASE WHEN v_sort_order = 'ASC' THEN f.sort_date END ASC NULLS LAST,
            CASE WHEN v_sort_order = 'ASC' THEN f.sort_at END ASC NULLS LAST,
            CASE WHEN v_sort_order = 'ASC' THEN f.sort_seq END ASC,
            CASE WHEN v_sort_order <> 'ASC' THEN f.sort_date END DESC NULLS LAST,
            CASE WHEN v_sort_order <> 'ASC' THEN f.sort_at END DESC NULLS LAST,
            CASE WHEN v_sort_order <> 'ASC' THEN f.sort_seq END DESC,
            f.tx_code DESC
          LIMIT v_page_size
          OFFSET v_offset
        ) paged
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'success', true,
    'bucket', v_bucket,
    'summary', jsonb_build_object(
      'openingBalance', v_opening_balance,
      'totalCredits', v_total_credits,
      'totalDebits', v_total_debits,
      'closingBalance', v_closing_balance,
      'unallocatedSettlementAmount', v_unallocated_settlement,
      'onlineGrossCollection', v_online_gross,
      'onlineGatewayCharges', v_online_charges,
      'onlineNetCollection', v_online_net,
      'activeCount', v_active_count,
      'voidedCount', v_voided_count,
      'deletedCount', v_deleted_count,
      'correctedCount', v_corrected_count
    ),
    'totalCount', v_total_count,
    'page', v_page,
    'pageSize', v_page_size,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_account_history(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_account_history(TEXT, JSONB) TO authenticated, service_role;

-- ============================================================================
-- 4. PHASE 4: GUARDIAN RLS SECURITY HARDENING (guardian_registrations_2027)
-- ============================================================================

DO $$
BEGIN
  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    ALTER TABLE public.guardian_registrations_2027 ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "guardian_reg_anon_all" ON public.guardian_registrations_2027;
    DROP POLICY IF EXISTS "guardian_reg_anon_read" ON public.guardian_registrations_2027;
    DROP POLICY IF EXISTS "guardian_reg_auth_all" ON public.guardian_registrations_2027;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'guardian_registrations_2027'
        AND policyname = 'guardian_reg_2027_admin_staff_read'
    ) THEN
      CREATE POLICY "guardian_reg_2027_admin_staff_read"
        ON public.guardian_registrations_2027
        FOR SELECT
        TO authenticated
        USING (public.current_admin_role() IS NOT NULL OR public.current_event_staff_role() IS NOT NULL);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'guardian_registrations_2027'
        AND policyname = 'guardian_reg_2027_admin_write'
    ) THEN
      CREATE POLICY "guardian_reg_2027_admin_write"
        ON public.guardian_registrations_2027
        FOR ALL
        TO authenticated
        USING (public.current_admin_role() IS NOT NULL)
        WITH CHECK (public.current_admin_role() IS NOT NULL);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'guardian_registrations_2027'
        AND policyname = 'guardian_reg_2027_service_all'
    ) THEN
      CREATE POLICY "guardian_reg_2027_service_all"
        ON public.guardian_registrations_2027
        FOR ALL
        TO service_role
        USING (true)
        WITH CHECK (true);
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
