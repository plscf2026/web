-- ============================================================================
-- Migration: 20270405000000_sync_photo_and_tshirt_across_all_lookup_and_qr_rpcs.sql
-- Purpose:
--   Ensure all three registration retrieval paths (post-payment promotion,
--   mobile/ticket lookup via rpc_lookup_ticket, and QR scanner verification via
--   rpc_verify_student_qr) return the exact authoritative photo_url,
--   photo_storage_path, and t_shirt_size from registrations_2027 (and guardian
--   photo fields from guardian_registrations_2027) without altering table schema
--   or exposing PII (phone, email, address, transaction_id, payment amounts) to
--   QR scanner endpoints.
-- ============================================================================

BEGIN;

-- 1. Enhance rpc_promote_pending_order_to_registration to return authoritative photo & t_shirt_size
CREATE OR REPLACE FUNCTION public.rpc_promote_pending_order_to_registration(
  p_invoice_number text,
  p_trx_id text,
  p_amount numeric,
  p_method text,
  p_verified_by text DEFAULT 'PAYSTATION_GATEWAY'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_order         RECORD;
  v_existing_reg  RECORD;
  v_existing_guard RECORD;
  v_fee_eval      JSONB;
  v_expected_amt  NUMERIC;
  v_category      TEXT;
  v_gender        TEXT;
  v_current_class TEXT;
  v_has_parent    BOOLEAN;
  v_don_amt       NUMERIC;
  v_norm_method   TEXT;
  v_reg_id        TEXT;
  v_qr_token      TEXT;
  v_guard_id      TEXT;
  v_guard_token   TEXT;
  v_year          INTEGER;
  v_signature     TEXT;
  v_full_name     TEXT;
  v_mobile_number TEXT;
  v_photo_url     TEXT;
  v_photo_path    TEXT;
  v_address       TEXT;
  v_batch_name    TEXT;
  v_tshirt_size   TEXT;
  v_student_id    TEXT;
  v_parent_name   TEXT;
  v_parent_phone  TEXT;
  v_parent_rel    TEXT;
  v_parent_age    TEXT;
  v_parent_photo  TEXT;
  v_parent_photo_path TEXT;
BEGIN
  IF p_invoice_number IS NULL OR trim(p_invoice_number) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = trim(p_invoice_number)
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', 'Pending order not found.');
  END IF;

  IF v_order.order_type <> 'registration' THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_TYPE_MISMATCH', 'message', 'Pending order is not a registration order.');
  END IF;

  IF v_order.status = 'paid' AND v_order.promoted_registration_id IS NOT NULL THEN
    SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
           t_shirt_size, batch_name, passing_year, current_class,
           parent_photo_url, parent_photo_storage_path
    INTO v_existing_reg
    FROM public.registrations_2027
    WHERE id = v_order.promoted_registration_id
    LIMIT 1;

    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_order.promoted_registration_id
    LIMIT 1;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', COALESCE(v_existing_reg.id, v_order.promoted_registration_id),
      'qr_token', v_existing_reg.qr_token,
      'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn,
      'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path,
      't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name,
      'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id,
      'guardian_qr_token', v_existing_guard.qr_token,
      'message', 'Order already promoted idempotently.'
    );
  END IF;

  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE upper(transaction_id) = upper(trim(p_trx_id))
     OR gateway_invoice_number = trim(p_invoice_number)
  LIMIT 1;

  IF FOUND THEN
    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_existing_reg.id
    LIMIT 1;

    UPDATE public.pending_orders
    SET status = 'paid',
        promoted_registration_id = v_existing_reg.id,
        promoted_guardian_id = v_existing_guard.id,
        transaction_id = p_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = p_invoice_number;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', v_existing_reg.id,
      'qr_token', v_existing_reg.qr_token,
      'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn,
      'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path,
      't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name,
      'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id,
      'guardian_qr_token', v_existing_guard.qr_token,
      'message', 'Transaction already verified.'
    );
  END IF;

  v_category      := NULLIF(trim(COALESCE(v_order.form_data->>'category', '')), '');
  IF v_category IS NULL THEN
    v_category := 'former';
  END IF;
  v_gender        := COALESCE(NULLIF(lower(trim(v_order.form_data->>'gender')), ''), 'male');
  v_current_class := NULLIF(trim(v_order.form_data->>'currentClass'), '');
  v_has_parent    := COALESCE((v_order.form_data->>'hasParent')::boolean, false);
  v_don_amt       := COALESCE((v_order.fees->>'donationAmount')::numeric, 0);
  v_norm_method   := public.rpc_normalize_payment_method(p_method);

  v_fee_eval := public.rpc_compute_expected_order_amount(
    COALESCE(NULLIF(trim(v_order.order_type), ''), 'registration'),
    v_category,
    v_has_parent,
    v_don_amt,
    p_method,
    CASE
      WHEN COALESCE((v_order.fees->>'gatewayCharge')::numeric, 0) > 0
        OR COALESCE((v_order.form_data->>'payWithCharge')::integer, 0) = 1 THEN 1
      ELSE 0
    END
  );

  IF COALESCE((v_fee_eval->>'valid')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', COALESCE(v_fee_eval->>'error', 'FEE_VALIDATION_FAILED'),
      'message', COALESCE(v_fee_eval->>'message', 'Unable to validate authoritative registration fees.')
    );
  END IF;

  v_expected_amt := (v_fee_eval->>'expected_total')::numeric;

  IF ABS(p_amount - v_expected_amt) > 1.0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Paid amount %s disagrees with expected server total %s', p_amount, v_expected_amt)
    );
  END IF;

  v_full_name     := NULLIF(trim(COALESCE(v_order.form_data->>'fullName', v_order.customer_name, '')), '');
  v_mobile_number := NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), '');
  v_photo_url     := NULLIF(trim(COALESCE(v_order.form_data->>'photoUrl', '')), '');
  v_photo_path    := NULLIF(trim(COALESCE(v_order.form_data->>'photoStoragePath', '')), '');
  v_address       := NULLIF(trim(COALESCE(v_order.form_data->>'address', '')), '');
  v_batch_name    := NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), '');
  v_tshirt_size   := NULLIF(trim(COALESCE(v_order.form_data->>'tShirtSize', '')), '');
  v_student_id    := NULLIF(trim(COALESCE(v_order.form_data->>'studentId', '')), '');

  IF v_full_name IS NULL
     OR v_mobile_number IS NULL
     OR v_photo_url IS NULL
     OR v_photo_url ILIKE '%via.placeholder.com%'
     OR v_address IS NULL
     OR v_batch_name IS NULL
     OR v_tshirt_size IS NULL
     OR (v_category = 'current' AND v_student_id IS NULL)
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'MISSING_REGISTRATION_DATA',
      'message', 'Pending order lacks complete authoritative registration fields; refusing to fabricate fallback defaults.'
    );
  END IF;

  IF v_tshirt_size NOT IN ('XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_REGISTRATION_DATA',
      'message', format('Invalid T-shirt size in pending order: %s', v_tshirt_size)
    );
  END IF;

  IF v_has_parent THEN
    v_parent_name       := NULLIF(trim(COALESCE(v_order.form_data->>'parentName', '')), '');
    v_parent_phone      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhone', '')), '');
    v_parent_rel        := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'parentRelation', '')), ''), 'Guardian');
    v_parent_age        := NULLIF(trim(COALESCE(v_order.form_data->>'parentAge', '')), '');
    v_parent_photo      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoUrl', '')), '');
    v_parent_photo_path := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoStoragePath', '')), '');

    IF v_parent_name IS NULL OR v_parent_phone IS NULL OR v_parent_photo IS NULL OR v_parent_photo ILIKE '%via.placeholder.com%' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'MISSING_GUARDIAN_DATA',
        'message', 'Guardian name, phone, and photo are required when adding a guardian.'
      );
    END IF;
  END IF;

  v_year   := COALESCE(NULLIF(v_order.form_data->>'year', '')::int, 2027);
  v_reg_id := COALESCE(
    NULLIF(trim(v_order.form_data->>'registrationId'), ''),
    'PLSCF-' || v_year || '-' || (CASE WHEN v_category = 'current' THEN 'C' ELSE 'F' END) || floor(1000 + random() * 9000)::text
  );

  v_qr_token := NULLIF(trim(v_order.form_data->>'qrToken'), '');
  IF v_qr_token IS NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(qr_token) = upper(v_qr_token) AND id <> v_reg_id)
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(qr_token) = upper(v_qr_token))
  THEN
    v_qr_token := public.generate_unique_participant_qr_token();
  END IF;

  v_signature := 'SIG-PAY-' || encode(sha256((v_reg_id || ':' || p_trx_id || ':' || p_amount)::bytea), 'hex');

  BEGIN
    INSERT INTO public.registrations_2027 (
      id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
      gender, blood_group, has_parent, parent_name, parent_age,
      parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path,
      parent_fee, gateway_charge, category, student_id, passing_year,
      last_class_attended, current_class, batch_name, group_or_section,
      roll_number, t_shirt_size, registration_fee, donation_amount,
      total_paid, payment_status, transaction_id, payment_method,
      gateway_invoice_number, gateway_provider, registered_at,
      qr_token, is_tshirt_collected, is_manual_registration, registration_type,
      registration_approval_status, year, event_id,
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
      (v_fee_eval->>'parent_fee')::numeric,
      (v_fee_eval->>'gateway_charge')::numeric,
      v_category,
      v_student_id,
      v_order.form_data->>'passingYear',
      v_order.form_data->>'lastClassAttended',
      v_current_class,
      v_batch_name,
      v_order.form_data->>'groupOrSection',
      v_order.form_data->>'rollNumber',
      v_tshirt_size,
      (v_fee_eval->>'registration_fee')::numeric,
      (v_fee_eval->>'donation_amount')::numeric,
      p_amount,
      'paid',
      p_trx_id,
      v_norm_method,
      p_invoice_number,
      'PAYSTATION',
      NOW(),
      v_qr_token,
      false,
      false,
      'online',
      'approved',
      v_year,
      'PLSCF-2027',
      v_signature,
      NOW(),
      p_verified_by
    )
    ON CONFLICT (id) DO NOTHING;

    -- Insert independent guardian record in the same transaction if hasParent = true
    IF v_has_parent THEN
      SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
      FROM public.guardian_registrations_2027
      WHERE student_registration_id = v_reg_id
        AND event_id = 'PLSCF-2027'
      LIMIT 1;

      IF FOUND THEN
        v_guard_id := v_existing_guard.id;
        v_guard_token := v_existing_guard.qr_token;
      ELSE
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
          COALESCE((v_fee_eval->>'parent_fee')::numeric, 0),
          COALESCE((v_fee_eval->>'parent_fee')::numeric, 0),
          COALESCE((v_fee_eval->>'parent_fee')::numeric, 0),
          'paid',
          'approved',
          p_trx_id,
          v_norm_method,
          p_invoice_number,
          'PAYSTATION',
          false,
          'NOT_ENTERED',
          NOW()
        );
      END IF;
    END IF;

  EXCEPTION
    WHEN unique_violation THEN
      SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
             t_shirt_size, batch_name, passing_year, current_class,
             parent_photo_url, parent_photo_storage_path
      INTO v_existing_reg
      FROM public.registrations_2027
      WHERE gateway_invoice_number = p_invoice_number
      LIMIT 1;
      IF FOUND THEN
        SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
        FROM public.guardian_registrations_2027
        WHERE student_registration_id = v_existing_reg.id
        LIMIT 1;
        RETURN jsonb_build_object(
          'success', true, 'status', 'ALREADY_PAID',
          'registration_id', v_existing_reg.id,
          'qr_token', v_existing_reg.qr_token,
          'full_name', v_existing_reg.full_name,
          'full_name_bn', v_existing_reg.full_name_bn,
          'photo_url', v_existing_reg.photo_url,
          'photo_storage_path', v_existing_reg.photo_storage_path,
          't_shirt_size', v_existing_reg.t_shirt_size,
          'batch_name', v_existing_reg.batch_name,
          'passing_year', v_existing_reg.passing_year,
          'current_class', v_existing_reg.current_class,
          'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
          'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
          'guardian_id', v_existing_guard.id,
          'guardian_qr_token', v_existing_guard.qr_token,
          'message', 'Registration confirmed concurrently by another session.'
        );
      END IF;
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Concurrent anti-replay: transaction committed by another session.'
      );
  END;

  UPDATE public.pending_orders
  SET status = 'paid',
      promoted_registration_id = v_reg_id,
      promoted_guardian_id = v_guard_id,
      transaction_id = p_trx_id,
      reconciled_at = NOW(),
      updated_at = NOW()
  WHERE invoice_number = p_invoice_number;

  IF to_regclass('public.financial_ledger') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.financial_ledger (
        staff_id, transaction_type, amount, reference_id,
        description, created_by, gross_amount, gateway_fee, net_amount
      ) VALUES (
        'GATEWAY_PAYSTATION', 'REGISTRATION_INFLOW', p_amount, p_trx_id,
        'Online Registration: ' || v_full_name || ' (' || v_reg_id || ')' ||
          CASE WHEN v_guard_id IS NOT NULL THEN ' + Guardian (' || v_guard_id || ')' ELSE '' END,
        p_verified_by, p_amount,
        (v_fee_eval->>'gateway_charge')::numeric,
        p_amount - (v_fee_eval->>'gateway_charge')::numeric
      ) ON CONFLICT DO NOTHING;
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

  RETURN jsonb_build_object(
    'success', true,
    'status', 'PROMOTED',
    'registration_id', v_reg_id,
    'qr_token', v_qr_token,
    'full_name', v_full_name,
    'full_name_bn', v_order.form_data->>'fullNameBn',
    'photo_url', v_photo_url,
    'photo_storage_path', v_photo_path,
    't_shirt_size', v_tshirt_size,
    'batch_name', v_batch_name,
    'passing_year', v_order.form_data->>'passingYear',
    'current_class', v_current_class,
    'parent_photo_url', v_parent_photo,
    'parent_photo_storage_path', v_parent_photo_path,
    'guardian_id', v_guard_id,
    'guardian_qr_token', v_guard_token
  );
END;
$function$;

-- 2. Enhance rpc_verify_payment to return authoritative photo & t_shirt_size on fallback updates too
CREATE OR REPLACE FUNCTION public.rpc_verify_payment(
  p_reg_id text,
  p_trx_id text,
  p_method text,
  p_amount numeric,
  p_signature text,
  p_verified_by text DEFAULT 'PAYSTATION_GATEWAY'::text,
  p_pending_data jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_invoice_hint TEXT := NULLIF(trim(COALESCE(p_pending_data->>'gatewayInvoiceNumber', p_pending_data->>'gateway_invoice_number', '')), '');
  v_order_inv    TEXT;
  v_promote_res  JSONB;
  v_reg          RECORD;
  v_guard        RECORD;
  v_guard_id     TEXT;
  v_guard_token  TEXT;
  v_qr_token     TEXT;
BEGIN
  IF p_reg_id IS NULL OR trim(p_reg_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_REG_ID', 'message', 'Registration ID is required.');
  END IF;
  IF p_trx_id IS NULL OR trim(p_trx_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TRX_ID', 'message', 'Transaction ID is required.');
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be greater than zero.');
  END IF;

  SELECT invoice_number INTO v_order_inv
  FROM public.pending_orders
  WHERE (v_invoice_hint IS NOT NULL AND invoice_number = v_invoice_hint)
     OR invoice_number = p_reg_id
     OR promoted_registration_id = p_reg_id
     OR (form_data->>'registrationId') = p_reg_id
  LIMIT 1;

  IF v_order_inv IS NOT NULL THEN
    v_promote_res := public.rpc_promote_pending_order_to_registration(
      v_order_inv, p_trx_id, p_amount, p_method, p_verified_by
    );
    RETURN v_promote_res;
  END IF;

  SELECT * INTO v_reg
  FROM public.registrations_2027
  WHERE id = p_reg_id OR gateway_invoice_number = COALESCE(v_invoice_hint, p_reg_id)
  FOR UPDATE
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REGISTRATION_NOT_FOUND',
      'message', format('Registration "%s" not found in central database.', p_reg_id)
    );
  END IF;

  IF v_reg.payment_status = 'paid' THEN
    SELECT id, qr_token, photo_url, photo_storage_path INTO v_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_reg.id
    LIMIT 1;
    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', v_reg.id,
      'full_name', v_reg.full_name,
      'full_name_bn', v_reg.full_name_bn,
      'photo_url', v_reg.photo_url,
      'photo_storage_path', v_reg.photo_storage_path,
      't_shirt_size', v_reg.t_shirt_size,
      'batch_name', v_reg.batch_name,
      'passing_year', v_reg.passing_year,
      'current_class', v_reg.current_class,
      'parent_photo_url', COALESCE(v_guard.photo_url, v_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_guard.photo_storage_path, v_reg.parent_photo_storage_path),
      'qr_token', v_reg.qr_token,
      'guardian_id', v_guard.id,
      'guardian_qr_token', v_guard.qr_token
    );
  END IF;

  v_qr_token := COALESCE(NULLIF(trim(v_reg.qr_token), ''), public.generate_unique_participant_qr_token());

  UPDATE public.registrations_2027
  SET payment_status = 'paid',
      transaction_id = p_trx_id,
      payment_method = public.rpc_normalize_payment_method(p_method),
      total_paid = p_amount,
      qr_token = v_qr_token,
      server_verification_signature = p_signature,
      verification_timestamp = clock_timestamp(),
      verified_by = p_verified_by,
      gateway_provider = 'PAYSTATION'
  WHERE id = v_reg.id;

  IF COALESCE(v_reg.has_parent, false) IS TRUE THEN
    SELECT id, qr_token INTO v_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_reg.id
    LIMIT 1;

    IF NOT FOUND THEN
      v_guard_id := public.generate_unique_guardian_reg_id(COALESCE(v_reg.year, 2027));
      v_guard_token := public.generate_unique_participant_qr_token();
      INSERT INTO public.guardian_registrations_2027 (
        id, registration_id, student_registration_id, event_id, year,
        guardian_name, mobile_number, relation, guardian_phone, guardian_relation, guardian_age,
        photo_url, photo_storage_path, qr_token,
        registration_fee, guardian_fee, total_paid, payment_status, registration_approval_status,
        transaction_id, payment_method, gateway_invoice_number, gateway_provider
      ) VALUES (
        v_guard_id, v_guard_id, v_reg.id, COALESCE(v_reg.event_id, 'PLSCF-2027'), COALESCE(v_reg.year, 2027),
        COALESCE(NULLIF(trim(v_reg.parent_name), ''), 'Guardian of ' || v_reg.full_name),
        COALESCE(NULLIF(trim(v_reg.parent_phone), ''), v_reg.mobile_number),
        COALESCE(NULLIF(trim(v_reg.parent_relation), ''), 'Guardian'),
        COALESCE(NULLIF(trim(v_reg.parent_phone), ''), v_reg.mobile_number),
        COALESCE(NULLIF(trim(v_reg.parent_relation), ''), 'Guardian'),
        v_reg.parent_age,
        COALESCE(v_reg.parent_photo_url, ''),
        v_reg.parent_photo_storage_path,
        v_guard_token,
        COALESCE(v_reg.parent_fee, 0),
        COALESCE(v_reg.parent_fee, 0),
        COALESCE(v_reg.parent_fee, 0),
        'paid',
        'approved',
        p_trx_id,
        public.rpc_normalize_payment_method(p_method),
        v_reg.gateway_invoice_number,
        'PAYSTATION'
      );
    ELSE
      v_guard_id := v_guard.id;
      v_guard_token := v_guard.qr_token;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'PAID',
    'registration_id', v_reg.id,
    'full_name', v_reg.full_name,
    'full_name_bn', v_reg.full_name_bn,
    'photo_url', v_reg.photo_url,
    'photo_storage_path', v_reg.photo_storage_path,
    't_shirt_size', v_reg.t_shirt_size,
    'batch_name', v_reg.batch_name,
    'passing_year', v_reg.passing_year,
    'current_class', v_reg.current_class,
    'parent_photo_url', v_reg.parent_photo_url,
    'parent_photo_storage_path', v_reg.parent_photo_storage_path,
    'qr_token', v_qr_token,
    'guardian_id', v_guard_id,
    'guardian_qr_token', v_guard_token,
    'amount', p_amount,
    'trx_id', p_trx_id
  );
END;
$function$;

-- 3. Fix rpc_lookup_ticket to return student/guardian photos and exact t_shirt_size
CREATE OR REPLACE FUNCTION public.rpc_lookup_ticket(
  p_identifier text DEFAULT ''::text,
  p_mobile text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_clean           TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_clean_mobile    TEXT := regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g');
  v_mobile_supplied BOOLEAN := false;
  v_student         RECORD;
  v_guardian        RECORD;
  v_donation        RECORD;
BEGIN
  IF v_clean_mobile LIKE '880%' AND length(v_clean_mobile) >= 13 THEN
    v_clean_mobile := '0' || substr(v_clean_mobile, 4);
  END IF;
  IF v_clean_mobile = '' AND v_clean ~ '^01[0-9]{9}$' THEN
    v_clean_mobile := v_clean;
  END IF;

  v_mobile_supplied := length(v_clean_mobile) >= 10;

  IF v_clean = '' AND NOT v_mobile_supplied THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration identifier or registered mobile is required.');
  END IF;

  -- A) Student Lookup
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT id, full_name, full_name_bn, photo_url, photo_storage_path, category, batch_name,
           passing_year, current_class, t_shirt_size, payment_status, registration_approval_status,
           qr_token, total_paid, year, registered_at, is_tshirt_collected, is_checked_in,
           has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path
    INTO v_student
    FROM public.registrations_2027
    WHERE (upper(id) = v_clean OR upper(qr_token) = v_clean)
      AND regexp_replace(mobile_number, '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT id, full_name, full_name_bn, photo_url, photo_storage_path, category, batch_name,
           passing_year, current_class, t_shirt_size, payment_status, registration_approval_status,
           qr_token, total_paid, year, registered_at, is_tshirt_collected, is_checked_in,
           has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path
    INTO v_student
    FROM public.registrations_2027
    WHERE regexp_replace(mobile_number, '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY (payment_status = 'paid') DESC, registered_at DESC
    LIMIT 1;
  ELSE
    SELECT id, full_name, full_name_bn, photo_url, photo_storage_path, category, batch_name,
           passing_year, current_class, t_shirt_size, payment_status, registration_approval_status,
           qr_token, total_paid, year, registered_at, is_tshirt_collected, is_checked_in,
           has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path
    INTO v_student
    FROM public.registrations_2027
    WHERE upper(qr_token) = v_clean
    LIMIT 1;
  END IF;

  IF FOUND THEN
    SELECT g.id, g.student_registration_id, g.guardian_name, g.guardian_phone,
           g.guardian_relation, g.photo_url, g.photo_storage_path, g.qr_token, g.payment_status,
           g.is_checked_in, g.gate_status, g.year
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    WHERE g.student_registration_id = v_student.id
      AND g.payment_status = 'paid'
    LIMIT 1;

    RETURN jsonb_build_object(
      'success', true,
      'type', 'registration',
      'ticket', jsonb_build_object(
        'id', v_student.id,
        'full_name', v_student.full_name,
        'full_name_bn', v_student.full_name_bn,
        'photo_url', v_student.photo_url,
        'photo_storage_path', v_student.photo_storage_path,
        'category', v_student.category,
        'batch_name', v_student.batch_name,
        'passing_year', v_student.passing_year,
        'current_class', v_student.current_class,
        't_shirt_size', v_student.t_shirt_size,
        'payment_status', v_student.payment_status,
        'registration_approval_status', COALESCE(v_student.registration_approval_status, 'approved'),
        'total_paid', v_student.total_paid,
        'year', v_student.year,
        'registered_at', v_student.registered_at,
        'is_tshirt_collected', v_student.is_tshirt_collected,
        'is_checked_in', v_student.is_checked_in,
        'qr_token', v_student.qr_token,
        'has_parent', COALESCE(v_student.has_parent, false),
        'parent_name', COALESCE(v_guardian.guardian_name, v_student.parent_name),
        'parent_relation', COALESCE(v_guardian.guardian_relation, v_student.parent_relation),
        'parent_photo_url', COALESCE(v_guardian.photo_url, v_student.parent_photo_url),
        'parent_photo_storage_path', COALESCE(v_guardian.photo_storage_path, v_student.parent_photo_storage_path),
        'guardian_registration_id', v_guardian.id,
        'guardian_qr_token', v_guardian.qr_token
      ),
      'guardian', CASE WHEN v_guardian.id IS NOT NULL THEN jsonb_build_object(
        'id', v_guardian.id,
        'student_registration_id', v_guardian.student_registration_id,
        'guardian_name', v_guardian.guardian_name,
        'guardian_relation', v_guardian.guardian_relation,
        'photo_url', COALESCE(v_guardian.photo_url, v_student.parent_photo_url),
        'photo_storage_path', COALESCE(v_guardian.photo_storage_path, v_student.parent_photo_storage_path),
        'qr_token', v_guardian.qr_token,
        'payment_status', v_guardian.payment_status,
        'is_checked_in', v_guardian.is_checked_in,
        'gate_status', v_guardian.gate_status,
        'year', v_guardian.year
      ) ELSE NULL END
    );
  END IF;

  -- B) Direct Guardian Lookup by Guardian ID / Guardian QR Token / Guardian Phone
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT g.*, s.batch_name, s.current_class, s.passing_year, s.category, s.full_name AS student_name
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    JOIN public.registrations_2027 s ON s.id = g.student_registration_id
    WHERE (upper(g.id) = v_clean OR upper(COALESCE(g.registration_id, '')) = v_clean OR upper(g.qr_token) = v_clean)
      AND regexp_replace(COALESCE(g.guardian_phone, g.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT g.*, s.batch_name, s.current_class, s.passing_year, s.category, s.full_name AS student_name
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    JOIN public.registrations_2027 s ON s.id = g.student_registration_id
    WHERE regexp_replace(COALESCE(g.guardian_phone, g.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY (g.payment_status = 'paid') DESC, g.registered_at DESC
    LIMIT 1;
  ELSE
    SELECT g.*, s.batch_name, s.current_class, s.passing_year, s.category, s.full_name AS student_name
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    JOIN public.registrations_2027 s ON s.id = g.student_registration_id
    WHERE upper(g.qr_token) = v_clean
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'type', 'guardian',
      'ticket', jsonb_build_object(
        'id', v_guardian.id,
        'participant_type', 'guardian',
        'student_registration_id', v_guardian.student_registration_id,
        'full_name', v_guardian.guardian_name,
        'photo_url', v_guardian.photo_url,
        'photo_storage_path', v_guardian.photo_storage_path,
        'category', COALESCE(v_guardian.category, 'current'),
        'batch_name', COALESCE(v_guardian.batch_name, 'Guardian Pass'),
        'current_class', v_guardian.current_class,
        'passing_year', v_guardian.passing_year,
        'payment_status', v_guardian.payment_status,
        'registration_approval_status', COALESCE(v_guardian.registration_approval_status, 'approved'),
        'total_paid', v_guardian.total_paid,
        'qr_token', v_guardian.qr_token,
        'year', v_guardian.year,
        'registered_at', v_guardian.registered_at,
        'is_checked_in', v_guardian.is_checked_in,
        'gate_status', v_guardian.gate_status,
        'has_parent', true,
        'parent_name', v_guardian.guardian_name,
        'parent_relation', v_guardian.guardian_relation,
        'parent_photo_url', v_guardian.photo_url,
        'parent_photo_storage_path', v_guardian.photo_storage_path,
        'guardian_registration_id', v_guardian.id,
        'guardian_qr_token', v_guardian.qr_token
      ),
      'guardian', jsonb_build_object(
        'id', v_guardian.id,
        'student_registration_id', v_guardian.student_registration_id,
        'student_name', v_guardian.student_name,
        'batch_name', v_guardian.batch_name,
        'current_class', v_guardian.current_class,
        'guardian_name', v_guardian.guardian_name,
        'guardian_relation', v_guardian.guardian_relation,
        'photo_url', v_guardian.photo_url,
        'photo_storage_path', v_guardian.photo_storage_path,
        'qr_token', v_guardian.qr_token,
        'payment_status', v_guardian.payment_status,
        'is_checked_in', v_guardian.is_checked_in,
        'gate_status', v_guardian.gate_status,
        'year', v_guardian.year
      )
    );
  END IF;

  -- C) Donation lookup (preserved)
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE (upper(id) = v_clean OR upper(COALESCE(token, '')) = v_clean OR upper(COALESCE(qr_token, '')) = v_clean)
      AND regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY created_at DESC
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE upper(COALESCE(token, '')) = v_clean
       OR upper(COALESCE(qr_token, '')) = v_clean
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'type', 'donation',
      'donation', jsonb_build_object(
        'id', v_donation.id,
        'donor_name', v_donation.donor_name,
        'amount', v_donation.amount,
        'purpose', v_donation.purpose,
        'payment_status', v_donation.payment_status,
        'year', v_donation.year,
        'donation_date', v_donation.donation_date,
        'token', COALESCE(v_donation.token, v_donation.qr_token)
      )
    );
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'No verified ticket or donation matched those details.');
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) TO anon, authenticated, service_role;

-- 4. Fix rpc_verify_student_qr to return student photoUrl, photoStoragePath, and exact tShirtSize (zero PII)
CREATE OR REPLACE FUNCTION public.rpc_verify_student_qr(
  p_identifier text,
  p_token text DEFAULT NULL::text,
  p_staff_id text DEFAULT 'SCANNER_DESK'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_raw_id        TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_raw_tok       TEXT := upper(trim(COALESCE(p_token, '')));
  v_student       RECORD;
  v_guardian      RECORD;
  v_last_gate     TEXT;
  v_gate_status   TEXT;
  v_token_matched BOOLEAN := false;
BEGIN
  IF v_raw_id = '' AND v_raw_tok = '' THEN
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_INPUT', 'error', 'Registration ID or QR token is required.');
  END IF;

  -- 1. Check Guardian table first for exact independent Guardian ID or Guardian QR Token
  SELECT g.*, s.category AS student_category, s.batch_name, s.passing_year, s.current_class, s.full_name AS student_name
  INTO v_guardian
  FROM public.guardian_registrations_2027 g
  JOIN public.registrations_2027 s ON s.id = g.student_registration_id
  WHERE upper(g.id) = v_raw_id
     OR upper(COALESCE(g.registration_id, '')) = v_raw_id
     OR upper(g.qr_token) = v_raw_id
     OR (v_raw_tok <> '' AND upper(g.qr_token) = v_raw_tok)
  LIMIT 1;

  IF FOUND THEN
    IF v_guardian.registration_approval_status = 'pending' THEN
      RETURN jsonb_build_object('success', false, 'status', 'PENDING_APPROVAL', 'error', 'Guardian Pass Not Approved by Admin.');
    END IF;
    IF v_guardian.registration_approval_status = 'rejected' THEN
      RETURN jsonb_build_object('success', false, 'status', 'REGISTRATION_REJECTED', 'error', 'Guardian Pass Rejected by Admin.');
    END IF;
    IF v_guardian.payment_status <> 'paid' THEN
      RETURN jsonb_build_object('success', false, 'status', 'UNPAID', 'error', 'Payment Pending: Guardian pass is unpaid.');
    END IF;

    IF v_raw_tok <> '' THEN
      IF upper(v_guardian.qr_token) <> v_raw_tok AND upper(v_guardian.id) <> v_raw_tok AND upper(COALESCE(v_guardian.registration_id, '')) <> v_raw_tok THEN
        RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
      END IF;
      v_token_matched := true;
    ELSIF upper(v_guardian.qr_token) = v_raw_id THEN
      v_token_matched := true;
    END IF;

    SELECT event_type INTO v_last_gate
    FROM public.gate_events
    WHERE registration_id = v_guardian.id AND status = 'APPROVED'
    ORDER BY timestamp DESC
    LIMIT 1;

    IF v_last_gate IS NOT NULL THEN
      v_gate_status := v_last_gate;
    ELSIF v_guardian.is_checked_in IS TRUE THEN
      v_gate_status := 'ENTRY';
    ELSE
      v_gate_status := COALESCE(v_guardian.gate_status, 'NOT_ENTERED');
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'VERIFIED',
      'participantType', 'guardian',
      'student', jsonb_build_object(
        'id', v_guardian.id,
        'participantType', 'guardian',
        'studentRegistrationId', v_guardian.student_registration_id,
        'fullName', v_guardian.guardian_name,
        'photoUrl', v_guardian.photo_url,
        'photoStoragePath', v_guardian.photo_storage_path,
        'parentPhotoUrl', v_guardian.photo_url,
        'parentPhotoStoragePath', v_guardian.photo_storage_path,
        'category', v_guardian.student_category,
        'batchName', COALESCE(v_guardian.batch_name, 'Guardian Pass'),
        'currentClass', v_guardian.current_class,
        'guardianRelation', v_guardian.guardian_relation,
        'paymentStatus', v_guardian.payment_status,
        'registrationApprovalStatus', COALESCE(v_guardian.registration_approval_status, 'approved'),
        'isCheckedIn', (v_gate_status = 'ENTRY'),
        'isInside', (v_gate_status = 'ENTRY'),
        'gateStatus', v_gate_status,
        'isGuardianPass', true,
        'qrToken', CASE WHEN v_token_matched THEN v_guardian.qr_token ELSE NULL END,
        'verifiedAt', NOW()
      )
    );
  END IF;

  -- 2. Student lookup in registrations_2027 (zero PII: excludes phone, email, address, trx_id, amounts)
  SELECT
    id, full_name, full_name_bn, photo_url, photo_storage_path,
    category, batch_name, passing_year, current_class,
    t_shirt_size, COALESCE(is_tshirt_collected, false) AS is_tshirt_collected,
    payment_status, registration_approval_status, COALESCE(is_manual_registration, false) AS is_manual_registration,
    qr_token, has_parent, parent_name, parent_relation, parent_photo_url, parent_photo_storage_path,
    is_checked_in
  INTO v_student
  FROM public.registrations_2027
  WHERE upper(id) = v_raw_id
     OR upper(qr_token) = v_raw_id
     OR (v_raw_tok <> '' AND upper(qr_token) = v_raw_tok)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'NOT_FOUND', 'error', 'Registration record not found.');
  END IF;

  IF v_student.registration_approval_status = 'pending' THEN
    RETURN jsonb_build_object('success', false, 'status', 'PENDING_APPROVAL', 'error', 'ID Card Not Approved by Admin: Pending approval.');
  END IF;
  IF v_student.registration_approval_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'status', 'REGISTRATION_REJECTED', 'error', 'ID Card Rejected by Admin.');
  END IF;
  IF v_student.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('success', false, 'status', 'UNPAID', 'error', 'Payment Pending: Registration is unpaid.');
  END IF;

  IF v_raw_tok <> '' THEN
    IF upper(v_student.qr_token) <> v_raw_tok AND upper(v_student.id) <> v_raw_tok THEN
      RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
    END IF;
    v_token_matched := true;
  ELSIF upper(v_student.qr_token) = v_raw_id THEN
    v_token_matched := true;
  END IF;

  SELECT event_type INTO v_last_gate
  FROM public.gate_events
  WHERE registration_id = v_student.id AND status = 'APPROVED'
  ORDER BY timestamp DESC
  LIMIT 1;

  IF v_last_gate IS NOT NULL THEN
    v_gate_status := v_last_gate;
  ELSIF v_student.is_checked_in IS TRUE THEN
    v_gate_status := 'ENTRY';
  ELSE
    v_gate_status := 'NOT_ENTERED';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'VERIFIED',
    'participantType', 'student',
    'student', jsonb_build_object(
      'id', v_student.id,
      'participantType', 'student',
      'fullName', v_student.full_name,
      'fullNameBn', v_student.full_name_bn,
      'photoUrl', v_student.photo_url,
      'photoStoragePath', v_student.photo_storage_path,
      'category', v_student.category,
      'batchName', v_student.batch_name,
      'passingYear', v_student.passing_year,
      'currentClass', v_student.current_class,
      'tShirtSize', v_student.t_shirt_size,
      'isTShirtCollected', v_student.is_tshirt_collected,
      'paymentStatus', v_student.payment_status,
      'registrationApprovalStatus', COALESCE(v_student.registration_approval_status, 'approved'),
      'isManualRegistration', v_student.is_manual_registration,
      'isCheckedIn', (v_gate_status = 'ENTRY'),
      'isInside', (v_gate_status = 'ENTRY'),
      'gateStatus', v_gate_status,
      'hasParent', COALESCE(v_student.has_parent, false),
      'parentName', v_student.parent_name,
      'parentRelation', v_student.parent_relation,
      'parentPhotoUrl', v_student.parent_photo_url,
      'parentPhotoStoragePath', v_student.parent_photo_storage_path,
      'isGuardianPass', false,
      'qrToken', CASE WHEN v_token_matched THEN v_student.qr_token ELSE NULL END,
      'verifiedAt', NOW()
    )
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rpc_verify_student_qr(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_verify_student_qr(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
