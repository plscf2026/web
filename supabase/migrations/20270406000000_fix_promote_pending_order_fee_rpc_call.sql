-- ============================================================================
-- Migration: 20270406000000_fix_promote_pending_order_fee_rpc_call.sql
-- Purpose:
--   Fix production payment persistence failure introduced by 20270405000000:
--   1. Restore the exact 6-argument call to public.rpc_compute_expected_order_amount
--      (p_order_type, p_category, p_has_parent, p_donation_amount, p_method, p_pay_with_charge)
--      inside public.rpc_promote_pending_order_to_registration instead of the
--      non-existent 7-argument call.
--   2. Restore regressions inadvertently dropped from 20270402000000 & 20270403000000:
--      - Donation order promotion support ('donation' in addition to 'registration')
--      - Guardian eligibility enforcement via public.is_guardian_eligible(...)
--      - Strict v_order.amount vs expected_total tolerance checks (0.01 BDT)
--      - Explicit gateway_environment propagation across registrations_2027,
--        donations, donations_2027, and financial_ledger
--      - Anti-replay transaction_id conflict detection & fallback financial_ledger
--        recording in rpc_verify_payment
--      - Preserve photo_url, photo_storage_path, parent_photo_url,
--        parent_photo_storage_path, and t_shirt_size in all JSONB return payloads
--      - Explicit EXECUTE privilege lockdown to service_role
-- ============================================================================

BEGIN;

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
  v_gender        := COALESCE(NULLIF(lower(trim(v_order.form_data->>'gender')), ''), 'male');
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

  SELECT invoice_number INTO v_order_inv
  FROM public.pending_orders
  WHERE (v_invoice_hint IS NOT NULL AND invoice_number = v_invoice_hint)
     OR invoice_number = trim(p_reg_id)
     OR promoted_registration_id = trim(p_reg_id)
     OR (form_data->>'registrationId') = trim(p_reg_id)
  LIMIT 1;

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
