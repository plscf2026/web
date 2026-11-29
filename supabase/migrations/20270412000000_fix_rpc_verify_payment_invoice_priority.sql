BEGIN;

-- ============================================================================
-- Fix rpc_verify_payment pending_orders resolution priority
-- ============================================================================
-- Root Cause Fixed:
--   Previously rpc_verify_payment looked up pending_orders using:
--     WHERE (v_invoice_hint IS NOT NULL AND invoice_number = v_invoice_hint)
--        OR invoice_number = trim(p_reg_id)
--        OR promoted_registration_id = trim(p_reg_id)
--        OR (form_data->>'registrationId') = trim(p_reg_id)
--     LIMIT 1;
--   When two pending_orders shared a random 4-digit candidate registrationId
--   in form_data (e.g. an earlier abandoned order + a later paid order),
--   Postgres could return the abandoned order via (form_data->>'registrationId')
--   instead of the exact paid invoice_number in v_invoice_hint, wrongly blocking
--   promotion with DUPLICATE_REGISTRATION for the abandoned user.
--
-- Fix:
--   1. Resolve strictly by v_invoice_hint FIRST (never fall back to another
--      order's candidate registrationId if v_invoice_hint is provided and found).
--   2. Then invoice_number = trim(p_reg_id).
--   3. Then promoted_registration_id = trim(p_reg_id).
--   4. Only if v_invoice_hint IS NULL, fall back to (form_data->>'registrationId')
--      ordered by paid status & newest created_at DESC.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_verify_payment(
  p_reg_id TEXT,
  p_trx_id TEXT,
  p_method TEXT,
  p_amount NUMERIC,
  p_signature TEXT,
  p_verified_by TEXT DEFAULT 'PAYSTATION_GATEWAY'::text,
  p_pending_data JSONB DEFAULT NULL::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_invoice_hint TEXT := NULLIF(trim(COALESCE(p_pending_data->>'gatewayInvoiceNumber', p_pending_data->>'gateway_invoice_number', '')), '');
  v_trx_id       TEXT := trim(COALESCE(p_trx_id, ''));
  v_order_inv    TEXT;
  v_promote_res  JSONB;
  v_reg          RECORD;
  v_guard        RECORD;
  v_guard_id     TEXT;
  v_guard_token  TEXT;
  v_qr_token     TEXT;
  v_gateway_env  TEXT;
BEGIN
  IF p_reg_id IS NULL OR trim(p_reg_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_REG_ID', 'message', 'Registration ID is required.');
  END IF;
  IF v_trx_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TRX_ID', 'message', 'Transaction ID is required.');
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be greater than zero.');
  END IF;

  -- Priority 1: Authoritative gateway invoice hint from PayStation/caller
  IF v_invoice_hint IS NOT NULL THEN
    SELECT invoice_number INTO v_order_inv
    FROM public.pending_orders
    WHERE invoice_number = v_invoice_hint
    LIMIT 1;
  END IF;

  -- Priority 2: Caller passed invoice_number directly as p_reg_id
  IF v_order_inv IS NULL THEN
    SELECT invoice_number INTO v_order_inv
    FROM public.pending_orders
    WHERE invoice_number = trim(p_reg_id)
    LIMIT 1;
  END IF;

  -- Priority 3: Already-promoted registration ID
  IF v_order_inv IS NULL THEN
    SELECT invoice_number INTO v_order_inv
    FROM public.pending_orders
    WHERE promoted_registration_id = trim(p_reg_id)
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  -- Priority 4: Candidate draft registrationId ONLY when no invoice hint was supplied
  IF v_order_inv IS NULL AND v_invoice_hint IS NULL THEN
    SELECT invoice_number INTO v_order_inv
    FROM public.pending_orders
    WHERE (form_data->>'registrationId') = trim(p_reg_id)
    ORDER BY (status = 'paid') DESC, created_at DESC
    LIMIT 1;
  END IF;

  IF v_order_inv IS NOT NULL THEN
    v_promote_res := public.rpc_promote_pending_order_to_registration(
      v_order_inv, v_trx_id, p_amount, p_method, p_verified_by
    );
    RETURN v_promote_res;
  END IF;

  SELECT * INTO v_reg
  FROM public.registrations_2027
  WHERE id = trim(p_reg_id) OR gateway_invoice_number = COALESCE(v_invoice_hint, trim(p_reg_id))
  FOR UPDATE
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REGISTRATION_NOT_FOUND',
      'message', format('Registration "%s" not found in central database.', p_reg_id)
    );
  END IF;

  v_gateway_env := COALESCE(NULLIF(trim(v_reg.gateway_environment), ''), 'production');

  IF v_reg.payment_status = 'paid' THEN
    IF v_reg.transaction_id IS NOT NULL AND trim(v_reg.transaction_id) <> '' AND upper(trim(v_reg.transaction_id)) <> upper(v_trx_id) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Registration already paid with a different transaction ID.'
      );
    END IF;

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
      'guardian_qr_token', v_guard.qr_token,
      'gateway_environment', v_gateway_env
    );
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.registrations_2027
    WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
      AND id <> v_reg.id
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'DUPLICATE_TRANSACTION',
      'message', 'Transaction ID already committed to another registration.'
    );
  END IF;

  v_qr_token := NULLIF(trim(v_reg.qr_token), '');
  IF v_qr_token IS NULL THEN
    v_qr_token := public.generate_unique_participant_qr_token();
  END IF;

  UPDATE public.registrations_2027
  SET payment_status = 'paid',
      transaction_id = v_trx_id,
      payment_method = public.rpc_normalize_payment_method(p_method),
      total_paid = p_amount,
      qr_token = v_qr_token,
      server_verification_signature = p_signature,
      verification_timestamp = clock_timestamp(),
      verified_by = p_verified_by,
      gateway_provider = 'PAYSTATION',
      gateway_environment = v_gateway_env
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
        v_trx_id,
        public.rpc_normalize_payment_method(p_method),
        v_reg.gateway_invoice_number,
        'PAYSTATION'
      );
    ELSE
      v_guard_id := v_guard.id;
      v_guard_token := v_guard.qr_token;
    END IF;
  END IF;

  IF to_regclass('public.financial_ledger') IS NOT NULL THEN
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE reference_id = v_trx_id) THEN
        INSERT INTO public.financial_ledger (
          staff_id, transaction_type, amount, reference_id,
          description, created_by, gross_amount, gateway_fee, net_amount, gateway_environment
        ) VALUES (
          'GATEWAY_PAYSTATION', 'REGISTRATION_INFLOW', p_amount, v_trx_id,
          'Online Registration: ' || v_reg.full_name || ' (' || v_reg.id || ')' ||
            CASE WHEN v_guard_id IS NOT NULL THEN ' + Guardian (' || v_guard_id || ')' ELSE '' END,
          p_verified_by, p_amount,
          COALESCE(v_reg.gateway_charge, 0),
          p_amount - COALESCE(v_reg.gateway_charge, 0),
          v_gateway_env
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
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
    'trx_id', v_trx_id,
    'gateway_environment', v_gateway_env
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_verify_payment(text, text, text, numeric, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_verify_payment(text, text, text, numeric, text, text, jsonb) TO service_role;

COMMIT;
