-- ============================================================================
-- MIGRATION: 20270505000000_admin_settle_pending_order.sql
-- PURPOSE:
--   Add Super Admin RPC `rpc_admin_settle_pending_order` so an authorized
--   Super Admin can settle/pay a pending registration manually from the Admin
--   Dashboard (Cash / bKash / Nagad / Rocket / Bank Transfer / Card),
--   atomically promoting the record into `registrations_2027`, creating the
--   guardian pass if eligible, recording `financial_ledger` inflow, marking
--   `current_student_ids` as USED, and writing `admin_audit_logs`.
-- SAFETY:
--   - Strictly Super Admin only (`current_admin_role() = 'super_admin'`).
--   - Refuses to double-promote if invoice, trx_id, or participant is already paid.
--   - Marks the settled pending_orders row as `paid` while preserving history.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_admin_settle_pending_order(
  p_invoice_number     TEXT,
  p_payment_method     TEXT DEFAULT 'cash',
  p_reference          TEXT DEFAULT NULL,
  p_notes              TEXT DEFAULT NULL,
  p_include_gateway_fee BOOLEAN DEFAULT FALSE,
  p_admin_id           TEXT DEFAULT NULL,
  p_admin_name         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role       TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role        TEXT := public.current_admin_role();
  v_admin_actor       TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), public.current_admin_id(), 'Super Admin');
  v_invoice           TEXT := trim(COALESCE(p_invoice_number, ''));
  v_raw_method        TEXT := lower(trim(COALESCE(NULLIF(p_payment_method, ''), 'cash')));
  v_norm_method       TEXT;
  v_ref               TEXT := trim(COALESCE(p_reference, ''));
  v_notes             TEXT := NULLIF(trim(COALESCE(p_notes, '')), '');
  v_order             RECORD;
  v_existing_reg      RECORD;
  v_existing_guard    RECORD;
  v_gateway_env       TEXT;
  v_category          TEXT;
  v_gender            TEXT;
  v_current_class     TEXT;
  v_has_parent        BOOLEAN;
  v_full_name         TEXT;
  v_mobile_number     TEXT;
  v_photo_url         TEXT;
  v_photo_path        TEXT;
  v_address           TEXT;
  v_batch_name        TEXT;
  v_tshirt_size       TEXT;
  v_student_id        TEXT;
  v_document_url      TEXT;
  v_document_name     TEXT;
  v_parent_name       TEXT;
  v_parent_phone      TEXT;
  v_parent_rel        TEXT;
  v_parent_age        TEXT;
  v_parent_photo      TEXT;
  v_parent_photo_path TEXT;
  v_reg_fee           NUMERIC := 0;
  v_parent_fee        NUMERIC := 0;
  v_don_amt           NUMERIC := 0;
  v_gw_charge         NUMERIC := 0;
  v_settle_amount     NUMERIC := 0;
  v_year              INTEGER;
  v_reg_id            TEXT;
  v_qr_token          TEXT;
  v_guard_id          TEXT;
  v_guard_token       TEXT;
  v_signature         TEXT;
  v_attempts          INTEGER := 0;
BEGIN
  IF v_caller_role <> 'service_role'
     AND v_admin_role IS DISTINCT FROM 'super_admin'
     AND NOT (auth.uid() IS NULL AND v_caller_role = '' AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'FORBIDDEN',
      'message', 'Only authorized Super Admins can settle pending payments manually.'
    );
  END IF;

  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  v_norm_method := CASE
    WHEN v_raw_method IN ('cash', 'bkash', 'nagad', 'rocket', 'upay', 'card', 'bank_transfer', 'manual') THEN v_raw_method
    WHEN v_raw_method = 'bank transfer' THEN 'bank_transfer'
    ELSE NULL
  END;

  IF v_norm_method IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_PAYMENT_METHOD', 'message', format('Unsupported payment method: %s', p_payment_method));
  END IF;

  IF v_norm_method NOT IN ('cash', 'manual') AND length(v_ref) < 3 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REFERENCE_REQUIRED',
      'message', format('A valid transaction/reference ID is required for %s settlement.', upper(v_norm_method))
    );
  END IF;

  IF v_ref = '' THEN
    v_ref := 'ADM-' || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 8));
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', 'Pending booking not found.');
  END IF;

  IF COALESCE(v_order.is_deleted, FALSE) THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_IS_DELETED', 'message', 'Restore this pending booking before settling payment.');
  END IF;

  IF COALESCE(NULLIF(trim(v_order.order_type), ''), 'registration') <> 'registration' THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNSUPPORTED_ORDER_TYPE', 'message', 'Only registration orders can be settled via this workflow.');
  END IF;

  IF v_order.status = 'paid'
     OR v_order.promoted_registration_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.gateway_invoice_number = v_invoice)
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'ORDER_ALREADY_PAID',
      'message', 'This booking has already been paid and promoted.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(v_order.transaction_id, '')), '') IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'EXISTING_TRANSACTION_VERIFY_FIRST',
      'message', format('Order already carries transaction "%s". Verify PayStation status instead of manual settlement.', v_order.transaction_id)
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_ref)) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'DUPLICATE_REFERENCE',
      'message', format('Reference ID "%s" is already used on another paid registration.', v_ref)
    );
  END IF;

  v_gateway_env   := COALESCE(NULLIF(trim(v_order.gateway_environment), ''), 'production');
  v_category      := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'category', '')), ''), 'former');
  v_gender        := lower(trim(COALESCE(v_order.form_data->>'gender', '')));
  v_current_class := NULLIF(trim(COALESCE(v_order.form_data->>'currentClass', '')), '');
  v_has_parent    := COALESCE((v_order.form_data->>'hasParent')::boolean, false);
  v_full_name     := NULLIF(trim(COALESCE(v_order.form_data->>'fullName', v_order.customer_name, '')), '');
  v_mobile_number := NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), '');
  v_photo_url     := NULLIF(trim(COALESCE(v_order.form_data->>'photoUrl', '')), '');
  v_photo_path    := NULLIF(trim(COALESCE(v_order.form_data->>'photoStoragePath', '')), '');
  v_address       := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'address', '')), ''), 'Faridpur');
  v_batch_name    := NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), '');
  v_tshirt_size   := NULLIF(trim(COALESCE(v_order.form_data->>'tShirtSize', '')), '');
  v_student_id    := NULLIF(trim(COALESCE(v_order.form_data->>'studentId', '')), '');
  v_document_url  := COALESCE(NULLIF(trim(COALESCE(v_order.document_url, '')), ''), NULLIF(trim(COALESCE(v_order.form_data->>'documentUrl', '')), ''));
  v_document_name := COALESCE(NULLIF(trim(COALESCE(v_order.document_name, '')), ''), NULLIF(trim(COALESCE(v_order.form_data->>'documentName', '')), ''));

  IF v_gender NOT IN ('male', 'female') THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_REGISTRATION_DATA', 'message', 'Valid gender (male or female) is required before finalizing.');
  END IF;

  IF v_full_name IS NULL OR v_mobile_number IS NULL OR v_photo_url IS NULL OR v_batch_name IS NULL OR v_tshirt_size IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'MISSING_REGISTRATION_DATA', 'message', 'Pending order lacks required participant fields; modify it first.');
  END IF;

  -- Check if member already has a paid registration in registrations_2027
  SELECT id INTO v_existing_reg
  FROM public.registrations_2027 r
  WHERE r.payment_status = 'paid'
    AND (
      (v_category = 'current' AND v_student_id IS NOT NULL AND upper(trim(COALESCE(r.student_id, ''))) = upper(trim(v_student_id)))
      OR (
        v_category <> 'current'
        AND lower(trim(regexp_replace(COALESCE(r.full_name, ''), '\s+', ' ', 'g'))) = lower(trim(regexp_replace(v_full_name, '\s+', ' ', 'g')))
        AND public.normalize_mobile_number(r.mobile_number) = public.normalize_mobile_number(v_mobile_number)
      )
    )
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'DUPLICATE_REGISTRATION',
      'existing_registration_id', v_existing_reg.id,
      'message', format('Member "%s" already has an active paid registration (%s). Soft-delete this stale pending entry instead.', v_full_name, v_existing_reg.id)
    );
  END IF;

  IF v_has_parent THEN
    v_parent_name       := NULLIF(trim(COALESCE(v_order.form_data->>'parentName', '')), '');
    v_parent_phone      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhone', '')), '');
    v_parent_rel        := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'parentRelation', '')), ''), 'Guardian');
    v_parent_age        := NULLIF(trim(COALESCE(v_order.form_data->>'parentAge', '')), '');
    v_parent_photo      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoUrl', '')), '');
    v_parent_photo_path := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoStoragePath', '')), '');
    IF v_parent_name IS NULL OR v_parent_phone IS NULL OR v_parent_photo IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'MISSING_GUARDIAN_DATA', 'message', 'Guardian name, phone, and photo are incomplete.');
    END IF;
  END IF;

  v_reg_fee    := COALESCE((v_order.fees->>'registrationFee')::numeric, CASE WHEN v_category = 'current' THEN 500 ELSE 1500 END);
  v_parent_fee := CASE WHEN v_has_parent THEN COALESCE((v_order.fees->>'parentFee')::numeric, 1500) ELSE 0 END;
  v_don_amt    := COALESCE((v_order.fees->>'donationAmount')::numeric, 0);
  IF p_include_gateway_fee THEN
    v_gw_charge     := COALESCE((v_order.fees->>'gatewayCharge')::numeric, 0);
    v_settle_amount := v_order.amount;
  ELSE
    v_gw_charge     := 0;
    v_settle_amount := GREATEST(v_reg_fee + v_parent_fee + v_don_amt, COALESCE((v_order.fees->>'subtotal')::numeric, v_order.amount - COALESCE((v_order.fees->>'gatewayCharge')::numeric, 0)));
  END IF;

  v_year := CASE
    WHEN trim(COALESCE(v_order.form_data->>'year', '')) ~ '^\d{4}$' THEN (trim(v_order.form_data->>'year'))::int
    ELSE 2027
  END;

  v_reg_id := NULLIF(trim(v_order.form_data->>'registrationId'), '');
  v_attempts := 0;
  WHILE v_reg_id IS NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE id = v_reg_id)
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(id) = upper(v_reg_id))
  LOOP
    v_attempts := v_attempts + 1;
    v_reg_id := 'PLSCF-' || v_year || '-' || (CASE WHEN v_category = 'current' THEN 'C' ELSE 'F' END) || floor(1000 + random() * 9000)::int::text;
    IF v_attempts > 40 THEN
      v_reg_id := 'PLSCF-' || v_year || '-' || (CASE WHEN v_category = 'current' THEN 'C' ELSE 'F' END) || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));
      EXIT;
    END IF;
  END LOOP;

  v_qr_token := NULLIF(trim(v_order.form_data->>'qrToken'), '');
  IF v_qr_token IS NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(qr_token) = upper(v_qr_token))
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(qr_token) = upper(v_qr_token))
  THEN
    v_qr_token := public.generate_unique_participant_qr_token();
  END IF;

  v_signature := 'SIG-ADM-' || encode(sha256((v_reg_id || ':' || v_ref || ':' || v_settle_amount)::bytea), 'hex');

  INSERT INTO public.registrations_2027 (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
    gender, blood_group, has_parent, parent_name, parent_age,
    parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path,
    parent_fee, gateway_charge, category, student_id, passing_year,
    last_class_attended, current_class, batch_name, group_or_section,
    roll_number, t_shirt_size, registration_fee, donation_amount,
    total_paid, payment_status, transaction_id, payment_method,
    gateway_invoice_number, gateway_provider, gateway_environment, registered_at,
    qr_token, is_tshirt_collected, is_manual_registration, registration_type,
    registration_approval_status, year, event_id, document_url, document_name, notes,
    server_verification_signature, verification_timestamp, verified_by
  ) VALUES (
    v_reg_id,
    v_full_name,
    v_order.form_data->>'fullNameBn',
    v_photo_url,
    v_photo_path,
    v_mobile_number,
    COALESCE(NULLIF(trim(v_order.form_data->>'email'), ''), v_order.customer_email),
    v_address,
    v_gender,
    v_order.form_data->>'bloodGroup',
    v_has_parent,
    v_parent_name,
    v_parent_age,
    v_parent_phone,
    v_parent_rel,
    v_parent_photo,
    v_parent_photo_path,
    v_parent_fee,
    v_gw_charge,
    v_category,
    v_student_id,
    v_order.form_data->>'passingYear',
    v_order.form_data->>'lastClassAttended',
    v_current_class,
    v_batch_name,
    v_order.form_data->>'groupOrSection',
    v_order.form_data->>'rollNumber',
    v_tshirt_size,
    v_reg_fee,
    v_don_amt,
    v_settle_amount,
    'paid',
    v_ref,
    v_norm_method,
    v_invoice,
    'ADMIN_MANUAL_SETTLEMENT',
    v_gateway_env,
    NOW(),
    v_qr_token,
    false,
    true,
    'manual_admin',
    'approved',
    v_year,
    'PLSCF-2027',
    v_document_url,
    v_document_name,
    COALESCE(v_notes, NULLIF(trim(COALESCE(v_order.form_data->>'notes', '')), '')),
    v_signature,
    NOW(),
    'ADMIN_SETTLED:' || v_admin_actor
  );

  IF v_has_parent THEN
    v_guard_id := NULLIF(trim(v_order.form_data->>'guardianRegistrationId'), '');
    IF v_guard_id IS NULL
       OR upper(v_guard_id) = upper(v_reg_id)
       OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(id) = upper(v_guard_id))
       OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(id) = upper(v_guard_id))
    THEN
      v_guard_id := public.generate_unique_guardian_reg_id(v_year);
    END IF;

    v_guard_token := NULLIF(trim(v_order.form_data->>'guardianQrToken'), '');
    IF v_guard_token IS NULL
       OR upper(v_guard_token) = upper(v_qr_token)
       OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(qr_token) = upper(v_guard_token))
       OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(qr_token) = upper(v_guard_token))
    THEN
      v_guard_token := public.generate_unique_participant_qr_token();
    END IF;

    INSERT INTO public.guardian_registrations_2027 (
      id, registration_id, student_registration_id, event_id, year,
      guardian_name, mobile_number, relation, guardian_phone, guardian_relation, guardian_age,
      photo_url, photo_storage_path, qr_token,
      registration_fee, guardian_fee, total_paid, payment_status, registration_approval_status,
      transaction_id, payment_method, gateway_invoice_number, gateway_provider,
      is_checked_in, gate_status, registered_at
    ) VALUES (
      v_guard_id,
      v_guard_id,
      v_reg_id,
      'PLSCF-2027',
      v_year,
      v_parent_name,
      v_parent_phone,
      v_parent_rel,
      v_parent_phone,
      v_parent_rel,
      v_parent_age,
      v_parent_photo,
      v_parent_photo_path,
      v_guard_token,
      v_parent_fee,
      v_parent_fee,
      v_parent_fee,
      'paid',
      'approved',
      v_ref,
      v_norm_method,
      v_invoice,
      'ADMIN_MANUAL_SETTLEMENT',
      false,
      'NOT_ENTERED',
      NOW()
    );
  END IF;

  UPDATE public.pending_orders
  SET status = 'paid',
      is_deleted = FALSE,
      gateway_status = 'manual_settled',
      payment_failure_reason = NULL,
      promoted_registration_id = v_reg_id,
      promoted_guardian_id = v_guard_id,
      transaction_id = v_ref,
      reconciled_at = NOW(),
      updated_by = v_admin_actor,
      updated_at = NOW()
  WHERE invoice_number = v_invoice;

  IF to_regclass('public.financial_ledger') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.financial_ledger (
        staff_id, transaction_type, amount, reference_id,
        description, created_by, gross_amount, gateway_fee, net_amount, gateway_environment
      ) VALUES (
        COALESCE(public.current_admin_id(), NULLIF(trim(p_admin_id), ''), 'ADMIN_DESK'),
        'REGISTRATION_INFLOW',
        v_settle_amount,
        v_ref,
        'Admin Settled Pending Booking: ' || v_full_name || ' (' || v_reg_id || ' via ' || upper(v_norm_method) || ')' ||
          CASE WHEN v_notes IS NOT NULL THEN ' — ' || v_notes ELSE '' END,
        v_admin_actor,
        v_settle_amount,
        v_gw_charge,
        v_settle_amount - v_gw_charge,
        v_gateway_env
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF v_student_id IS NOT NULL AND to_regclass('public.current_student_ids') IS NOT NULL THEN
    BEGIN
      UPDATE public.current_student_ids
      SET verification_status = 'USED',
          used_registration_id = v_reg_id,
          reserved_until = NULL,
          updated_at = NOW()
      WHERE upper(trim(student_id)) = upper(trim(v_student_id));
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.admin_audit_logs (
        admin_id, admin_username, admin_role, action, target_type, target_id, details, checksum
      ) VALUES (
        COALESCE(public.current_admin_id(), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN'),
        v_admin_actor,
        COALESCE(v_admin_role, 'super_admin'),
        'SETTLE_PENDING_BOOKING_MANUAL',
        'pending_orders',
        v_invoice,
        jsonb_build_object(
          'invoice_number', v_invoice,
          'registration_id', v_reg_id,
          'customer_name', v_full_name,
          'payment_method', v_norm_method,
          'reference_id', v_ref,
          'settled_amount', v_settle_amount,
          'notes', v_notes,
          'settled_by', v_admin_actor
        )::text,
        md5(v_invoice || ':settle:' || v_ref || ':' || clock_timestamp()::text)
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'PROMOTED',
    'registration_id', v_reg_id,
    'qr_token', v_qr_token,
    'guardian_id', v_guard_id,
    'transaction_id', v_ref,
    'settled_amount', v_settle_amount,
    'payment_method', v_norm_method
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_settle_pending_order(text, text, text, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_settle_pending_order(text, text, text, text, boolean, text, text) TO authenticated, service_role;

COMMIT;
