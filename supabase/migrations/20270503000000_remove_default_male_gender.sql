-- ============================================================================
-- MIGRATION: 20270503000000_remove_default_male_gender.sql
-- PURPOSE:
--   Ensure the backend never automatically assigns 'male' when no gender is
--   selected, while leaving all existing registered users' gender data and
--   other registration fields completely untouched.
--
-- CHANGES:
--   1. Drop column DEFAULT 'male' from registrations_2027.gender and
--      manual_registrations.gender (schema-only; zero existing rows updated).
--   2. Update rpc_promote_pending_order_to_registration to require an explicit
--      'male' or 'female' gender for registration orders instead of defaulting
--      to 'male'.
--   3. Update rpc_create_manual_registration to require an explicit 'male' or
--      'female' gender instead of COALESCE(..., 'male').
--   4. Update rpc_approve_manual_registration to copy v_rec.gender directly
--      without COALESCE(v_rec.gender, 'male').
-- ============================================================================

BEGIN;

-- 1. Drop implicit 'male' column defaults without modifying any existing rows
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'registrations_2027'
      AND column_name = 'gender'
  ) THEN
    ALTER TABLE public.registrations_2027 ALTER COLUMN gender DROP DEFAULT;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'manual_registrations'
      AND column_name = 'gender'
  ) THEN
    ALTER TABLE public.manual_registrations ALTER COLUMN gender DROP DEFAULT;
  END IF;
END;
$$;

-- 2. Enforce explicit gender selection in rpc_promote_pending_order_to_registration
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
  v_invoice           TEXT := trim(COALESCE(p_invoice_number, ''));
  v_trx_id            TEXT := trim(COALESCE(p_trx_id, ''));
  v_order             RECORD;
  v_existing_reg      RECORD;
  v_existing_guard    RECORD;
  v_existing_don      RECORD;
  v_fee_eval          JSONB;
  v_expected_amt      NUMERIC;
  v_order_type        TEXT;
  v_gateway_env       TEXT;
  v_category          TEXT;
  v_gender            TEXT;
  v_current_class     TEXT;
  v_has_parent        BOOLEAN;
  v_don_amt           NUMERIC;
  v_pay_with_chg      INTEGER;
  v_norm_method       TEXT;
  v_don_norm_method   TEXT;
  v_reg_id            TEXT;
  v_qr_token          TEXT;
  v_guard_id          TEXT;
  v_guard_token       TEXT;
  v_year              INTEGER;
  v_signature         TEXT;
  v_full_name         TEXT;
  v_mobile_number     TEXT;
  v_email             TEXT;
  v_photo_url         TEXT;
  v_photo_path        TEXT;
  v_address           TEXT;
  v_batch_name        TEXT;
  v_tshirt_size       TEXT;
  v_student_id        TEXT;
  v_parent_name       TEXT;
  v_parent_phone      TEXT;
  v_parent_rel        TEXT;
  v_parent_age        TEXT;
  v_parent_photo      TEXT;
  v_parent_photo_path TEXT;
  v_purpose           TEXT;
  v_is_anon           BOOLEAN;
  v_attempts          INTEGER := 0;
BEGIN
  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  IF v_trx_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TRX_ID', 'message', 'Transaction ID is required.');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be greater than zero.');
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', format('Pending order "%s" not found.', v_invoice));
  END IF;

  v_order_type  := COALESCE(NULLIF(trim(v_order.order_type), ''), 'registration');
  v_gateway_env := COALESCE(NULLIF(trim(v_order.gateway_environment), ''), 'production');

  IF v_order_type NOT IN ('registration', 'donation') THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_TYPE_MISMATCH', 'message', format('Unsupported pending order type: %s', v_order_type));
  END IF;

  -- Idempotency if already promoted on pending_orders
  IF v_order.status = 'paid' AND v_order.promoted_registration_id IS NOT NULL THEN
    IF v_order_type = 'donation' THEN
      SELECT id, qr_token, token, donor_name, amount, gateway_environment
      INTO v_existing_don
      FROM public.donations
      WHERE id = v_order.promoted_registration_id
      LIMIT 1;

      RETURN jsonb_build_object(
        'success', true,
        'status', 'ALREADY_PAID',
        'order_type', 'donation',
        'registration_id', COALESCE(v_existing_don.id, v_order.promoted_registration_id),
        'donation_id', COALESCE(v_existing_don.id, v_order.promoted_registration_id),
        'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
        'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
        'message', 'Donation order already promoted idempotently.'
      );
    END IF;

    SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
           t_shirt_size, batch_name, passing_year, current_class,
           parent_photo_url, parent_photo_storage_path, gateway_environment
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
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Order already promoted idempotently.'
    );
  END IF;

  -- Top-level transaction_id anti-replay and same-invoice idempotency across registrations_2027
  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path, gateway_invoice_number, gateway_environment
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_reg.gateway_invoice_number IS DISTINCT FROM v_invoice THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Transaction ID already committed on a different invoice. Anti-replay check failed.'
      );
    END IF;

    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_existing_reg.id
    LIMIT 1;

    UPDATE public.pending_orders
    SET status = 'paid',
        promoted_registration_id = v_existing_reg.id,
        promoted_guardian_id = v_existing_guard.id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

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
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Transaction already verified.'
    );
  END IF;

  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path, gateway_environment
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE gateway_invoice_number = v_invoice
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
        transaction_id = COALESCE(transaction_id, v_trx_id),
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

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
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Invoice already verified.'
    );
  END IF;

  -- Top-level transaction_id / invoice anti-replay across donations
  SELECT id, qr_token, token, gateway_invoice_number, gateway_environment
  INTO v_existing_don
  FROM public.donations
  WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
     OR gateway_invoice_number = v_invoice
  LIMIT 1;

  IF FOUND THEN
    IF upper(trim(COALESCE(v_existing_don.gateway_invoice_number, ''))) <> upper(v_invoice) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Transaction ID already committed on a different donation invoice.'
      );
    END IF;

    UPDATE public.pending_orders
    SET status = 'paid',
        promoted_registration_id = v_existing_don.id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'order_type', 'donation',
      'registration_id', v_existing_don.id,
      'donation_id', v_existing_don.id,
      'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
      'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
      'message', 'Donation already verified.'
    );
  END IF;

  -- Authoritative fee computation using exact 6-argument signature
  v_category      := NULLIF(trim(COALESCE(v_order.form_data->>'category', '')), '');
  IF v_order_type = 'registration' AND v_category IS NULL THEN
    v_category := 'former';
  END IF;
  v_gender        := NULLIF(lower(trim(COALESCE(v_order.form_data->>'gender', ''))), '');
  IF v_order_type = 'registration' AND (v_gender IS NULL OR v_gender NOT IN ('male', 'female')) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_REGISTRATION_DATA',
      'message', 'Valid gender (male or female) is required.'
    );
  END IF;
  v_current_class := NULLIF(trim(COALESCE(v_order.form_data->>'currentClass', '')), '');
  v_has_parent    := COALESCE((v_order.form_data->>'hasParent')::boolean, false);
  v_don_amt       := COALESCE((v_order.fees->>'donationAmount')::numeric, 0);
  v_pay_with_chg  := CASE
    WHEN COALESCE((v_order.fees->>'gatewayCharge')::numeric, 0) > 0
      OR COALESCE((v_order.form_data->>'payWithCharge')::integer, 0) = 1 THEN 1
    ELSE 0
  END;
  v_norm_method   := public.rpc_normalize_payment_method(p_method);

  IF v_order_type = 'registration' AND v_has_parent THEN
    IF NOT public.is_guardian_eligible(v_category, v_gender, v_current_class) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'GUARDIAN_NOT_ELIGIBLE',
        'message', 'Selected category, gender, or class is not eligible for Guardian Pass.'
      );
    END IF;
  END IF;

  v_fee_eval := public.rpc_compute_expected_order_amount(
    v_order_type,
    v_category,
    v_has_parent,
    v_don_amt,
    p_method,
    v_pay_with_chg
  );

  IF COALESCE((v_fee_eval->>'valid')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', COALESCE(v_fee_eval->>'error', 'FEE_VALIDATION_FAILED'),
      'message', COALESCE(v_fee_eval->>'message', 'Unable to validate authoritative payment fees.')
    );
  END IF;

  v_expected_amt := (v_fee_eval->>'expected_total')::numeric;

  IF ABS(v_order.amount - v_expected_amt) > 0.01 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Order amount %s does not match server fee calculation %s.', v_order.amount, v_expected_amt)
    );
  END IF;

  IF p_amount < v_order.amount - 0.01 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Paid amount %s is less than expected total %s.', p_amount, v_order.amount)
    );
  END IF;

  IF p_amount > v_order.amount + 0.01 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Paid amount %s exceeds expected total %s.', p_amount, v_order.amount)
    );
  END IF;

  -- Branch A: Donation Order Promotion
  IF v_order_type = 'donation' THEN
    v_year        := COALESCE(NULLIF(v_order.form_data->>'year', '')::int, 2027);
    v_full_name   := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'donorName', v_order.form_data->>'fullName', v_order.customer_name, '')), ''), 'Anonymous Donor');
    v_mobile_number := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), ''), '');
    v_email       := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'email', v_order.customer_email, '')), ''), '');
    v_purpose     := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'purpose', '')), ''), 'General Reunion Fund');
    v_is_anon     := COALESCE((v_order.form_data->>'isAnonymous')::boolean, false);
    v_don_norm_method := CASE
      WHEN v_norm_method IN ('bkash', 'nagad', 'rocket', 'card', 'bank_transfer', 'cash') THEN v_norm_method
      ELSE 'card'
    END;

    v_reg_id := COALESCE(
      NULLIF(trim(v_order.form_data->>'donationId'), ''),
      NULLIF(trim(v_order.form_data->>'registrationId'), '')
    );
    v_attempts := 0;
    WHILE v_reg_id IS NULL
       OR EXISTS (SELECT 1 FROM public.donations WHERE id = v_reg_id)
       OR (to_regclass('public.donations_2027') IS NOT NULL AND EXISTS (SELECT 1 FROM public.donations_2027 WHERE id = v_reg_id))
    LOOP
      v_attempts := v_attempts + 1;
      v_reg_id := 'DON-' || v_year || '-' || floor(1000 + random() * 9000)::int::text;
      IF v_attempts > 40 THEN
        v_reg_id := 'DON-' || v_year || '-' || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));
        EXIT;
      END IF;
    END LOOP;

    v_qr_token := COALESCE(
      NULLIF(trim(v_order.form_data->>'qrToken'), ''),
      upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6))
    );

    BEGIN
      INSERT INTO public.donations (
        id, donor_name, donor_name_bn, mobile_number, email,
        batch_name, passing_year, amount, purpose, payment_method,
        transaction_id, gateway_invoice_number, payment_status,
        donation_date, date, year, is_anonymous, token, qr_token,
        gateway_provider, gateway_environment
      ) VALUES (
        v_reg_id,
        v_full_name,
        v_order.form_data->>'donorNameBn',
        v_mobile_number,
        v_email,
        NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), ''),
        NULLIF(trim(COALESCE(v_order.form_data->>'passingYear', '')), ''),
        (v_fee_eval->>'donation_amount')::numeric,
        v_purpose,
        v_don_norm_method,
        v_trx_id,
        v_invoice,
        'paid',
        CURRENT_DATE,
        CURRENT_DATE,
        v_year,
        v_is_anon,
        v_qr_token,
        v_qr_token,
        'PAYSTATION',
        v_gateway_env
      );

      IF to_regclass('public.donations_2027') IS NOT NULL THEN
        INSERT INTO public.donations_2027 (
          id, donor_name, mobile_number, email, amount, purpose,
          payment_method, transaction_id, date, donation_date, year,
          payment_status, gateway_invoice_number, gateway_provider,
          token, qr_token, gateway_environment
        ) VALUES (
          v_reg_id,
          v_full_name,
          v_mobile_number,
          v_email,
          (v_fee_eval->>'donation_amount')::numeric,
          v_purpose,
          v_don_norm_method,
          v_trx_id,
          CURRENT_DATE,
          CURRENT_DATE,
          v_year,
          'paid',
          v_invoice,
          'PAYSTATION',
          v_qr_token,
          v_qr_token,
          v_gateway_env
        )
        ON CONFLICT (id) DO NOTHING;
      END IF;
    EXCEPTION
      WHEN unique_violation THEN
        SELECT id, qr_token, token, gateway_invoice_number, gateway_environment
        INTO v_existing_don
        FROM public.donations
        WHERE gateway_invoice_number = v_invoice
           OR upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
        LIMIT 1;
        IF FOUND AND upper(trim(COALESCE(v_existing_don.gateway_invoice_number, ''))) = upper(v_invoice) THEN
          UPDATE public.pending_orders
          SET status = 'paid',
              promoted_registration_id = v_existing_don.id,
              transaction_id = v_trx_id,
              reconciled_at = NOW(),
              updated_at = NOW()
          WHERE invoice_number = v_invoice;

          RETURN jsonb_build_object(
            'success', true,
            'status', 'ALREADY_PAID',
            'order_type', 'donation',
            'registration_id', v_existing_don.id,
            'donation_id', v_existing_don.id,
            'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
            'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
            'message', 'Donation confirmed concurrently by another session.'
          );
        END IF;
        RETURN jsonb_build_object(
          'success', false,
          'error', 'DUPLICATE_TRANSACTION',
          'message', 'Concurrent anti-replay: donation transaction already committed.'
        );
    END;

    UPDATE public.pending_orders
    SET status = 'paid',
        promoted_registration_id = v_reg_id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    IF to_regclass('public.financial_ledger') IS NOT NULL THEN
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE reference_id = v_trx_id) THEN
          INSERT INTO public.financial_ledger (
            staff_id, transaction_type, amount, reference_id,
            description, created_by, gross_amount, gateway_fee, net_amount, gateway_environment
          ) VALUES (
            'GATEWAY_PAYSTATION', 'DONATION_INFLOW', p_amount, v_trx_id,
            'Online Donation: ' || v_full_name || ' (' || v_reg_id || ')',
            p_verified_by, p_amount,
            (v_fee_eval->>'gateway_charge')::numeric,
            p_amount - (v_fee_eval->>'gateway_charge')::numeric,
            v_gateway_env
          );
        END IF;
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'PROMOTED',
      'order_type', 'donation',
      'registration_id', v_reg_id,
      'donation_id', v_reg_id,
      'qr_token', v_qr_token,
      'gateway_environment', v_gateway_env
    );
  END IF;

  -- Branch B: Registration Order Promotion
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

  v_signature := 'SIG-PAY-' || encode(sha256((v_reg_id || ':' || v_trx_id || ':' || p_amount)::bytea), 'hex');

  BEGIN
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
      v_trx_id,
      v_norm_method,
      v_invoice,
      'PAYSTATION',
      v_gateway_env,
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
    );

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
          v_trx_id,
          v_norm_method,
          v_invoice,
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
             parent_photo_url, parent_photo_storage_path, gateway_environment
      INTO v_existing_reg
      FROM public.registrations_2027
      WHERE gateway_invoice_number = v_invoice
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
            transaction_id = COALESCE(transaction_id, v_trx_id),
            reconciled_at = NOW(),
            updated_at = NOW()
        WHERE invoice_number = v_invoice;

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
          'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
          'message', 'Registration confirmed concurrently by another session.'
        );
      END IF;

      SELECT id INTO v_existing_reg
      FROM public.registrations_2027
      WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
      LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'DUPLICATE_TRANSACTION',
          'message', 'Concurrent anti-replay: transaction committed by another session.'
        );
      END IF;

      SELECT id INTO v_existing_reg
      FROM public.registrations_2027
      WHERE payment_status = 'paid'
        AND (
          (v_category = 'current' AND v_student_id IS NOT NULL AND upper(trim(student_id)) = upper(v_student_id))
          OR (
            v_category = 'former'
            AND lower(trim(regexp_replace(full_name, '\s+', ' ', 'g'))) = lower(trim(regexp_replace(v_full_name, '\s+', ' ', 'g')))
            AND lower(trim(batch_name)) = lower(trim(v_batch_name))
            AND public.normalize_mobile_number(mobile_number) = public.normalize_mobile_number(v_mobile_number)
          )
        )
      LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'DUPLICATE_REGISTRATION',
          'existing_registration_id', v_existing_reg.id,
          'message', format('Participant "%s" already has an active paid registration (%s).', v_full_name, v_existing_reg.id)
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
      transaction_id = v_trx_id,
      reconciled_at = NOW(),
      updated_at = NOW()
  WHERE invoice_number = v_invoice;

  IF to_regclass('public.financial_ledger') IS NOT NULL THEN
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE reference_id = v_trx_id) THEN
        INSERT INTO public.financial_ledger (
          staff_id, transaction_type, amount, reference_id,
          description, created_by, gross_amount, gateway_fee, net_amount, gateway_environment
        ) VALUES (
          'GATEWAY_PAYSTATION', 'REGISTRATION_INFLOW', p_amount, v_trx_id,
          'Online Registration: ' || v_full_name || ' (' || v_reg_id || ')' ||
            CASE WHEN v_guard_id IS NOT NULL THEN ' + Guardian (' || v_guard_id || ')' ELSE '' END,
          p_verified_by, p_amount,
          (v_fee_eval->>'gateway_charge')::numeric,
          p_amount - (v_fee_eval->>'gateway_charge')::numeric,
          v_gateway_env
        );
      END IF;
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
    'gender', v_gender,
    'photo_url', v_photo_url,
    'photo_storage_path', v_photo_path,
    't_shirt_size', v_tshirt_size,
    'batch_name', v_batch_name,
    'passing_year', v_order.form_data->>'passingYear',
    'current_class', v_current_class,
    'parent_photo_url', v_parent_photo,
    'parent_photo_storage_path', v_parent_photo_path,
    'guardian_id', v_guard_id,
    'guardian_qr_token', v_guard_token,
    'gateway_environment', v_gateway_env
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_promote_pending_order_to_registration(text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_promote_pending_order_to_registration(text, text, numeric, text, text) TO service_role;

-- 3. Enforce explicit gender selection in rpc_create_manual_registration
CREATE OR REPLACE FUNCTION public.rpc_create_manual_registration(p_data jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_id text;
  v_qr_token text;
  v_student_id text := trim(upper(COALESCE(p_data->>'student_id', '')));
  v_mobile text := regexp_replace(trim(COALESCE(p_data->>'mobile_number', '')), '\D', '', 'g');
  v_full_name text := trim(COALESCE(p_data->>'full_name', ''));
  v_gender text := lower(trim(COALESCE(p_data->>'gender', '')));
  v_financial_amount numeric := GREATEST(0, COALESCE((p_data->>'financial_amount')::numeric, 0));
  v_financial_method text := trim(COALESCE(p_data->>'financial_method', 'Cash'));
  v_financial_ref text := trim(COALESCE(p_data->>'financial_reference', ''));
  v_fin_status text := 'pending';
  v_pay_method_norm text;
  v_staff_id text := COALESCE(NULLIF(trim(COALESCE(p_data->>'created_by_admin_id', '')), ''), public.current_admin_id(), 'VENUE_DESK');
  v_staff_name text := COALESCE(NULLIF(trim(COALESCE(p_data->>'created_by_admin_name', '')), ''), 'Registration Desk Staff');
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND public.current_admin_role() IS NULL
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED: Administrator login required for manual registration.');
  END IF;

  IF v_full_name = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Student Full Name is required.');
  END IF;

  IF v_gender NOT IN ('male', 'female') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Gender selection (male or female) is required.');
  END IF;

  IF length(v_mobile) < 10 THEN
    RETURN jsonb_build_object('success', false, 'error', 'A valid 11-digit Bangladeshi mobile number is required.');
  END IF;

  IF v_mobile LIKE '880%' THEN
    v_mobile := '0' || substr(v_mobile, 4);
  ELSIF length(v_mobile) = 10 AND v_mobile LIKE '1%' THEN
    v_mobile := '0' || v_mobile;
  END IF;

  IF lower(v_financial_method) = 'cash' THEN
    IF v_financial_amount <= 0 THEN
      RETURN jsonb_build_object('success', false, 'error', 'Cash amount received must be greater than 0.');
    END IF;
  ELSIF lower(v_financial_method) IN ('bkash', 'bank transfer', 'bank_transfer') THEN
    IF v_financial_ref = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'Transaction ID or Payment Token ID is mandatory for ' || v_financial_method || '.');
    END IF;
  END IF;

  IF v_student_id <> '' THEN
    IF EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(student_id) = v_student_id)
       OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE upper(student_id) = v_student_id AND registration_approval_status <> 'rejected') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_STUDENT_ID: Student ID ' || v_student_id || ' is already registered.'
      );
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM public.registrations_2027 WHERE mobile_number = v_mobile)
     OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE mobile_number = v_mobile AND registration_approval_status <> 'rejected') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'DUPLICATE_MOBILE: Mobile number ' || v_mobile || ' is already registered.'
    );
  END IF;

  v_id := COALESCE(
    NULLIF(trim(COALESCE(p_data->>'id', '')), ''),
    'PLSCF-2027-' || CASE WHEN p_data->>'category' = 'current' THEN 'C' ELSE 'F' END || (floor(random() * 9000 + 1000))::text
  );
  v_qr_token := COALESCE(
    NULLIF(trim(COALESCE(p_data->>'qr_token', '')), ''),
    upper(substring(md5(random()::text || clock_timestamp()::text) from 1 for 6))
  );

  v_pay_method_norm := CASE
    WHEN lower(v_financial_method) IN ('bank transfer', 'bank_transfer') THEN 'bank_transfer'
    WHEN lower(v_financial_method) = 'bkash' THEN 'bkash'
    ELSE 'cash'
  END;

  INSERT INTO public.manual_registrations (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
    category, student_id, passing_year, last_class_attended, current_class, batch_name,
    group_or_section, roll_number, t_shirt_size, gender, blood_group,
    has_parent, parent_name, parent_age, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path, parent_fee,
    registration_fee, donation_amount, total_paid, payment_status, payment_method, transaction_id, qr_token, notes, year,
    is_manual_registration, registration_type, registration_approval_status,
    created_by_admin_id, created_by_admin_name,
    financial_amount, financial_description, financial_method, financial_reference, financial_notes, financial_approval_status,
    document_url, document_name, registered_at, updated_at
  ) VALUES (
    v_id,
    v_full_name,
    p_data->>'full_name_bn',
    COALESCE(p_data->>'photo_url', ''),
    p_data->>'photo_storage_path',
    v_mobile,
    NULLIF(trim(COALESCE(p_data->>'email', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_data->>'address', '')), ''), 'Faridpur'),
    COALESCE(p_data->>'category', 'former'),
    NULLIF(v_student_id, ''),
    p_data->>'passing_year',
    p_data->>'last_class_attended',
    p_data->>'current_class',
    COALESCE(NULLIF(trim(COALESCE(p_data->>'batch_name', '')), ''), 'General'),
    p_data->>'group_or_section',
    p_data->>'roll_number',
    COALESCE(p_data->>'t_shirt_size', 'L'),
    v_gender,
    p_data->>'blood_group',
    COALESCE((p_data->>'has_parent')::boolean, false),
    p_data->>'parent_name',
    p_data->>'parent_age',
    p_data->>'parent_phone',
    p_data->>'parent_relation',
    p_data->>'parent_photo_url',
    p_data->>'parent_photo_storage_path',
    COALESCE((p_data->>'parent_fee')::numeric, 0),
    COALESCE((p_data->>'registration_fee')::numeric, CASE WHEN p_data->>'category' = 'current' THEN 500 ELSE 1500 END),
    0,
    0,
    'pending',
    v_pay_method_norm,
    NULLIF(v_financial_ref, ''),
    v_qr_token,
    p_data->>'notes',
    2027,
    TRUE,
    COALESCE(p_data->>'registration_type', 'manual_venue'),
    'pending',
    v_staff_id,
    v_staff_name,
    v_financial_amount,
    p_data->>'financial_description',
    v_financial_method,
    NULLIF(v_financial_ref, ''),
    p_data->>'financial_notes',
    v_fin_status,
    p_data->>'document_url',
    p_data->>'document_name',
    now(),
    now()
  );

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details, new_data
  ) VALUES (
    v_id, v_staff_id, v_staff_name, COALESCE(public.current_admin_role(), 'registration_officer'), 'CREATE_MANUAL_REGISTRATION',
    'Manual registration submitted by ' || v_staff_name || ' (' || v_staff_id || '). Status: pending approval. Payment: ' || v_financial_method || ' BDT ' || v_financial_amount,
    p_data
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_id,
    'qr_token', v_qr_token,
    'registration_approval_status', 'pending',
    'financial_approval_status', v_fin_status,
    'payment_status', 'pending'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_create_manual_registration(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_manual_registration(jsonb) TO authenticated, service_role;

-- 4. Remove implicit 'male' fallback when approving manual registrations (preserves v_rec.gender as-is)
CREATE OR REPLACE FUNCTION public.rpc_approve_manual_registration(
  p_registration_id text,
  p_admin_name text,
  p_notes text DEFAULT '',
  p_approve_payment boolean DEFAULT TRUE
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_clean_id text := upper(trim(COALESCE(p_registration_id, '')));
  v_rec public.manual_registrations%ROWTYPE;
  v_paid_amt numeric;
  v_fin_status text;
  v_pay_status text;
  v_caller_role text := COALESCE(public.current_admin_role(), '');
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND v_caller_role NOT IN ('super_admin', 'admin')
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED: Only Super Admin or Admin can approve manual registrations.');
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE upper(id) = v_clean_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Manual registration not found: ' || p_registration_id);
  END IF;

  IF p_approve_payment THEN
    v_fin_status := 'approved';
    v_paid_amt := CASE
      WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount
      WHEN COALESCE(v_rec.registration_fee, 0) > 0 THEN v_rec.registration_fee
      WHEN v_rec.category = 'current' THEN 500
      ELSE 1500
    END;
    v_pay_status := 'paid';
  ELSE
    v_fin_status := v_rec.financial_approval_status;
    v_paid_amt := CASE
      WHEN v_rec.financial_approval_status = 'approved' THEN COALESCE(v_rec.financial_amount, v_rec.registration_fee, 0)
      WHEN COALESCE(v_rec.financial_amount, 0) = 0 THEN COALESCE(v_rec.registration_fee, 500)
      ELSE 0
    END;
    v_pay_status := CASE WHEN v_fin_status IN ('pending', 'rejected') AND COALESCE(v_rec.financial_amount, 0) > 0 THEN 'pending' ELSE 'paid' END;
  END IF;

  UPDATE public.manual_registrations
  SET
    registration_approval_status = 'approved',
    payment_status = v_pay_status,
    total_paid = v_paid_amt,
    financial_approval_status = v_fin_status,
    financial_approved_by = CASE WHEN p_approve_payment THEN COALESCE(financial_approved_by, p_admin_name) ELSE financial_approved_by END,
    financial_approved_at = CASE WHEN p_approve_payment THEN COALESCE(financial_approved_at, now()) ELSE financial_approved_at END,
    approved_by = p_admin_name,
    approved_at = COALESCE(approved_at, now()),
    approval_notes = NULLIF(trim(COALESCE(p_notes, '')), ''),
    synced_to_main_at = now(),
    main_registration_id = v_rec.id,
    updated_at = now()
  WHERE upper(id) = v_clean_id;

  INSERT INTO public.registrations_2027 (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
    category, student_id, passing_year, last_class_attended, current_class, batch_name,
    group_or_section, roll_number, t_shirt_size, gender, blood_group,
    has_parent, parent_name, parent_age, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path, parent_fee,
    registration_fee, donation_amount, total_paid, payment_status, transaction_id, payment_method,
    verified_by, verification_timestamp, registered_at, qr_token, notes, year,
    is_manual_registration, registration_type, registration_approval_status, approval_notes, approved_by, approved_at,
    created_by_admin_id, created_by_admin_name,
    financial_amount, financial_description, financial_method, financial_reference, financial_notes,
    financial_approval_status, financial_approved_by, financial_approved_at,
    document_url, document_name
  ) VALUES (
    v_rec.id, v_rec.full_name, v_rec.full_name_bn, COALESCE(v_rec.photo_url, ''), v_rec.photo_storage_path,
    v_rec.mobile_number, v_rec.email, COALESCE(v_rec.address, 'Faridpur'),
    v_rec.category, v_rec.student_id, v_rec.passing_year, v_rec.last_class_attended, v_rec.current_class, v_rec.batch_name,
    v_rec.group_or_section, v_rec.roll_number, COALESCE(v_rec.t_shirt_size, 'L'), v_rec.gender, v_rec.blood_group,
    COALESCE(v_rec.has_parent, false), v_rec.parent_name,
    CASE WHEN v_rec.parent_age ~ '^\d+$' THEN v_rec.parent_age::integer ELSE NULL END,
    v_rec.parent_phone, v_rec.parent_relation, v_rec.parent_photo_url, v_rec.parent_photo_storage_path, COALESCE(v_rec.parent_fee, 0),
    COALESCE(v_rec.registration_fee, 1500), 0, v_paid_amt, v_pay_status,
    COALESCE(v_rec.financial_reference, v_rec.transaction_id, 'MANUAL-' || v_rec.id),
    COALESCE(v_rec.payment_method, 'cash'),
    p_admin_name, now(), COALESCE(v_rec.registered_at, now()), v_rec.qr_token, v_rec.notes, COALESCE(v_rec.year, 2027),
    TRUE, COALESCE(v_rec.registration_type, 'manual_venue'), 'approved', NULLIF(trim(COALESCE(p_notes, '')), ''), p_admin_name, now(),
    v_rec.created_by_admin_id, v_rec.created_by_admin_name,
    COALESCE(v_rec.financial_amount, 0), v_rec.financial_description, v_rec.financial_method, v_rec.financial_reference, v_rec.financial_notes,
    v_fin_status, CASE WHEN p_approve_payment THEN p_admin_name ELSE v_rec.financial_approved_by END,
    CASE WHEN p_approve_payment THEN now() ELSE v_rec.financial_approved_at END,
    v_rec.document_url, v_rec.document_name
  )
  ON CONFLICT (id) DO UPDATE SET
    full_name = EXCLUDED.full_name,
    full_name_bn = EXCLUDED.full_name_bn,
    photo_url = EXCLUDED.photo_url,
    photo_storage_path = EXCLUDED.photo_storage_path,
    mobile_number = EXCLUDED.mobile_number,
    registration_approval_status = 'approved',
    payment_status = EXCLUDED.payment_status,
    total_paid = EXCLUDED.total_paid,
    financial_approval_status = EXCLUDED.financial_approval_status,
    financial_approved_by = EXCLUDED.financial_approved_by,
    financial_approved_at = EXCLUDED.financial_approved_at,
    approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at,
    approval_notes = EXCLUDED.approval_notes;

  IF v_rec.category = 'current' AND COALESCE(v_rec.student_id, '') <> '' THEN
    BEGIN
      UPDATE public.current_student_ids
      SET registration_status = 'REGISTERED', registered_by_reg_id = v_rec.id, updated_at = now()
      WHERE upper(student_id) = upper(v_rec.student_id);
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF p_approve_payment AND v_paid_amt > 0 THEN
    BEGIN
      INSERT INTO public.financial_transactions (
        id, transaction_type, source_type, reference_id, amount, payment_method,
        gateway_trx_id, description, transaction_date, created_by
      ) VALUES (
        'FTX-MAN-' || v_rec.id, 'income', 'registration_fee', v_rec.id, v_paid_amt,
        COALESCE(v_rec.financial_method, 'Cash'), v_rec.financial_reference,
        'Manual registration payment approved for ' || v_rec.full_name || ' (' || v_rec.id || ')',
        CURRENT_DATE, p_admin_name
      )
      ON CONFLICT (id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    registration_id, actor_id, actor_name, actor_role, action, details
  ) VALUES (
    v_clean_id, COALESCE(public.current_admin_id(), 'ADMIN'), p_admin_name, COALESCE(NULLIF(v_caller_role, ''), 'super_admin'), 'APPROVE_AND_SYNC_TO_MAIN',
    'Approved by ' || p_admin_name || '. Transferred to registrations_2027 & QR activated. Payment approved: ' || p_approve_payment::text || ', Total Paid: BDT ' || v_paid_amt
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_clean_id,
    'status', 'approved',
    'payment_status', v_pay_status,
    'financial_approval_status', v_fin_status,
    'total_paid', v_paid_amt
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_approve_manual_registration(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_manual_registration(text, text, text, boolean) TO authenticated, service_role;

COMMIT;
