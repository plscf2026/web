BEGIN;

-- 1. Set portal_fee_settings.minDonation to at least 200 BDT in system_settings
UPDATE public.system_settings
SET value = jsonb_set(
      COALESCE(value, '{}'::jsonb),
      '{minDonation}',
      to_jsonb(GREATEST(COALESCE(NULLIF((value->>'minDonation')::numeric, 0), 200), 200)),
      true
    ),
    updated_at = NOW()
WHERE key = 'portal_fee_settings';

-- 2. Enforce minDonation >= 200 in rpc_get_public_governance_settings()
CREATE OR REPLACE FUNCTION public.rpc_get_public_governance_settings()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
  v_val JSONB;
BEGIN
  SELECT value, updated_at, updated_by
  INTO v_row
  FROM public.system_settings
  WHERE key = 'portal_fee_settings';

  IF NOT FOUND OR v_row.value IS NULL OR jsonb_typeof(v_row.value) <> 'object' THEN
    RAISE EXCEPTION 'portal_fee_settings is unavailable' USING ERRCODE = 'P0002';
  END IF;

  v_val := v_row.value;

  RETURN jsonb_build_object(
    'registrationOpen', COALESCE((v_val->>'registrationOpen')::boolean, false),
    'alumniRegistrationOpen', COALESCE((v_val->>'alumniRegistrationOpen')::boolean, false),
    'currentStudentRegistrationOpen', COALESCE((v_val->>'currentStudentRegistrationOpen')::boolean, false),
    'donationOpen', COALESCE((v_val->>'donationOpen')::boolean, false),
    'formerStudentFee', COALESCE((v_val->>'formerStudentFee')::numeric, 1500),
    'currentStudentFee', COALESCE((v_val->>'currentStudentFee')::numeric, 500),
    'parentFee', COALESCE((v_val->>'parentFee')::numeric, 500),
    'minDonation', GREATEST(COALESCE((v_val->>'minDonation')::numeric, 200), 200),
    'maxDonation', COALESCE((v_val->>'maxDonation')::numeric, 50000),
    'gatewayChargePercent', COALESCE((v_val->>'gatewayChargePercent')::numeric, 1.8),
    'closedMessageEn', COALESCE(v_val->>'closedMessageEn', 'Online registration is currently closed. If you need special authorization, please contact the Reunion Secretariat.'),
    'closedMessageBn', COALESCE(v_val->>'closedMessageBn', 'অনলাইন রেজিস্ট্রেশন কার্যক্রম বর্তমানে বন্ধ রয়েছে। জরুরি প্রয়োজনে অনুগ্রহ করে পুনর্মিলনী সচিবালয়ে যোগাযোগ করুন।'),
    'donationClosedMessageEn', COALESCE(v_val->>'donationClosedMessageEn', 'Online donations are currently paused by the Reunion Secretariat. Thank you for your continued support.'),
    'donationClosedMessageBn', COALESCE(v_val->>'donationClosedMessageBn', 'অনলাইন অনুদান কার্যক্রম বর্তমানে সাময়িকভাবে বন্ধ রয়েছে। পুনর্মিলনী তহবিলে সহযোগিতার জন্য আন্তরিক ধন্যবাদ।'),
    'closureNotices', v_val->'closureNotices',
    'eventTargetDate', COALESCE(v_val->>'eventTargetDate', '2027-01-29T09:00:00'),
    'simulateEventCompleted', COALESCE((v_val->>'simulateEventCompleted')::boolean, false),
    'hideDonationAmounts', COALESCE((v_val->>'hideDonationAmounts')::boolean, false),
    'homePageSections', v_val->'homePageSections',
    'registrationStatsVisible', COALESCE((v_val->>'registrationStatsVisible')::boolean, true),
    'registrationStatsMode', CASE WHEN lower(trim(COALESCE(v_val->>'registrationStatsMode', ''))) = 'manual' THEN 'manual' ELSE 'automatic' END,
    'registrationStatsFilters', v_val->'registrationStatsFilters',
    'manualRegistrationStats', v_val->'manualRegistrationStats',
    'startDate', COALESCE(v_val->>'startDate', '2026-01-01'),
    'endDate', COALESCE(v_val->>'endDate', '2027-01-20'),
    'lateFeeEnabled', COALESCE((v_val->>'lateFeeEnabled')::boolean, false),
    'lateFeeAmount', COALESCE((v_val->>'lateFeeAmount')::numeric, 300),
    'updatedAt', v_row.updated_at,
    'updatedBy', v_row.updated_by
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_get_public_governance_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_get_public_governance_settings() TO anon, authenticated, service_role;

-- 3. Enforce minimum BDT 200 for donation orders in expected-order-amount RPC
CREATE OR REPLACE FUNCTION public.rpc_compute_expected_order_amount(
  p_order_type text,
  p_category text DEFAULT NULL::text,
  p_has_parent boolean DEFAULT false,
  p_donation_amount numeric DEFAULT 0,
  p_method text DEFAULT 'paystation'::text,
  p_pay_with_charge integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_cfg              JSONB;
  v_current_fee      NUMERIC;
  v_former_fee       NUMERIC;
  v_parent_fee_cfg   NUMERIC;
  v_min_donation     NUMERIC;
  v_max_donation     NUMERIC;
  v_max_total        NUMERIC;
  v_rate_text        TEXT;
  v_rate             NUMERIC;
  v_raw_method       TEXT := COALESCE(NULLIF(lower(trim(p_method)), ''), 'paystation');
  v_method           TEXT;
  v_base_fee         NUMERIC := 0;
  v_parent_fee       NUMERIC := 0;
  v_donation         NUMERIC := COALESCE(p_donation_amount, 0);
  v_subtotal         NUMERIC;
  v_gateway_charge   NUMERIC := 0;
  v_total            NUMERIC;
BEGIN
  v_method := CASE
    WHEN v_raw_method LIKE '%bkash%' THEN 'bkash'
    WHEN v_raw_method LIKE '%nagad%' THEN 'nagad'
    WHEN v_raw_method LIKE '%rocket%' OR v_raw_method LIKE '%dbbl%' THEN 'rocket'
    WHEN v_raw_method LIKE '%upay%' THEN 'upay'
    WHEN v_raw_method LIKE '%amex%' THEN 'amex'
    WHEN v_raw_method LIKE '%cybersource%'
      OR v_raw_method LIKE '%visa%'
      OR v_raw_method LIKE '%master%'
      OR v_raw_method LIKE '%sslcommerz%'
      OR v_raw_method LIKE '%card%' THEN 'card'
    ELSE v_raw_method
  END;

  SELECT value INTO v_cfg
  FROM public.system_settings
  WHERE key = 'portal_fee_settings';

  IF v_cfg IS NULL OR jsonb_typeof(v_cfg) <> 'object' THEN
    RETURN jsonb_build_object('valid', false, 'error', 'FEE_SETTINGS_MISSING', 'message', 'portal_fee_settings not found in system_settings.');
  END IF;

  IF NOT (
    v_cfg ? 'currentStudentFee' AND v_cfg ? 'formerStudentFee' AND v_cfg ? 'parentFee'
    AND v_cfg ? 'minDonation' AND v_cfg ? 'maxDonation' AND v_cfg ? 'maxTotalPayable'
    AND v_cfg ? 'gatewayChargeRates'
  ) THEN
    RETURN jsonb_build_object('valid', false, 'error', 'FEE_SETTINGS_MISSING', 'message', 'Required fee settings keys are missing in system_settings.');
  END IF;

  BEGIN
    v_current_fee    := (v_cfg->>'currentStudentFee')::numeric;
    v_former_fee     := (v_cfg->>'formerStudentFee')::numeric;
    v_parent_fee_cfg := (v_cfg->>'parentFee')::numeric;
    v_min_donation   := GREATEST((v_cfg->>'minDonation')::numeric, 200);
    v_max_donation   := (v_cfg->>'maxDonation')::numeric;
    v_max_total      := (v_cfg->>'maxTotalPayable')::numeric;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_FEE_SETTINGS', 'message', 'Non-numeric fee configuration in system_settings.');
  END;

  IF v_current_fee <= 0 OR v_former_fee <= 0 OR v_parent_fee_cfg < 0 OR v_min_donation < 200 OR v_max_donation < v_min_donation OR v_max_total <= 0 THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_FEE_SETTINGS', 'message', 'Invalid negative/zero fee bounds in system_settings.');
  END IF;

  IF p_order_type IS NULL OR p_order_type NOT IN ('registration', 'donation') THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_ORDER_TYPE', 'message', 'Order type must be registration or donation.');
  END IF;

  IF p_pay_with_charge NOT IN (0, 1) THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_PAY_WITH_CHARGE', 'message', 'pay_with_charge must be 0 or 1.');
  END IF;

  v_rate_text := COALESCE(v_cfg->'gatewayChargeRates'->>v_method, v_cfg->'gatewayChargeRates'->>'paystation');
  IF v_rate_text IS NULL AND (v_cfg ? 'gatewayChargePercent') THEN
    v_rate := (v_cfg->>'gatewayChargePercent')::numeric / 100.0;
  ELSIF v_rate_text IS NULL THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_PAYMENT_METHOD', 'message', format('Unsupported or unconfigured payment method: %s', p_method));
  ELSE
    v_rate := v_rate_text::numeric;
  END IF;

  IF v_rate < 0 OR v_rate > 0.25 THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_FEE_SETTINGS', 'message', 'Invalid gateway rate in system_settings.');
  END IF;

  IF v_donation < 0 OR v_donation > v_max_donation THEN
    RETURN jsonb_build_object('valid', false, 'error', 'INVALID_DONATION_AMOUNT', 'message', format('Donation amount %s is outside configured bounds [0, %s].', v_donation, v_max_donation));
  END IF;

  IF p_order_type = 'registration' THEN
    IF p_category IS NULL OR p_category NOT IN ('current', 'former') THEN
      RETURN jsonb_build_object('valid', false, 'error', 'INVALID_CATEGORY', 'message', 'Category must be current or former.');
    END IF;
    v_base_fee   := CASE WHEN p_category = 'current' THEN v_current_fee ELSE v_former_fee END;
    v_parent_fee := CASE WHEN COALESCE(p_has_parent, false) THEN v_parent_fee_cfg ELSE 0 END;
    v_subtotal   := round(v_base_fee + v_parent_fee + v_donation, 2);
  ELSE
    IF COALESCE(p_has_parent, false) THEN
      RETURN jsonb_build_object('valid', false, 'error', 'INVALID_ORDER_PARAMS', 'message', 'Donation order cannot include parent pass.');
    END IF;
    IF v_donation < v_min_donation THEN
      RETURN jsonb_build_object('valid', false, 'error', 'INVALID_DONATION_AMOUNT', 'message', format('Minimum donation amount is BDT %s.', v_min_donation));
    END IF;
    v_subtotal := round(v_donation, 2);
  END IF;

  v_gateway_charge := round(v_subtotal * v_rate, 2);
  v_total := round(v_subtotal + v_gateway_charge, 2);

  IF v_total <= 0 OR v_total > v_max_total THEN
    RETURN jsonb_build_object('valid', false, 'error', 'AMOUNT_OVERFLOW', 'message', format('Calculated total %s exceeds allowed max %s.', v_total, v_max_total));
  END IF;

  RETURN jsonb_build_object(
    'valid', true,
    'order_type', p_order_type,
    'registration_fee', v_base_fee,
    'parent_fee', v_parent_fee,
    'donation_amount', v_donation,
    'gateway_charge', v_gateway_charge,
    'subtotal', v_subtotal,
    'expected_total', v_total
  );
END;
$function$;

-- 4. Enforce minimum BDT 200 inside rpc_record_donation()
CREATE OR REPLACE FUNCTION public.rpc_record_donation(
  p_id text,
  p_donor_name text,
  p_mobile_number text,
  p_email text DEFAULT ''::text,
  p_amount numeric DEFAULT 0,
  p_purpose text DEFAULT 'General Reunion Fund'::text,
  p_payment_method text DEFAULT 'bkash'::text,
  p_transaction_id text DEFAULT ''::text,
  p_gateway_invoice_number text DEFAULT NULL::text,
  p_token text DEFAULT NULL::text,
  p_year integer DEFAULT 2027
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_token text := COALESCE(NULLIF(trim(COALESCE(p_token, '')), ''), upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6)));
  v_trx text := NULLIF(trim(COALESCE(p_transaction_id, '')), '');
  v_inv text := NULLIF(trim(COALESCE(p_gateway_invoice_number, '')), '');
  v_rec record;
BEGIN
  IF current_user <> 'service_role'
     AND COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND COALESCE(NULLIF((current_setting('request.jwt.claims', true)::jsonb ->> 'role'), ''), '') <> 'service_role' THEN
    RAISE EXCEPTION 'UNAUTHORIZED: service_role required for donation recording.'
      USING ERRCODE = '42501';
  END IF;

  IF COALESCE(p_amount, 0) < 200 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_DONATION_AMOUNT',
      'message', 'Minimum donation amount is BDT 200.'
    );
  END IF;

  -- Check if already promoted by IPN or earlier return callback
  IF v_inv IS NOT NULL OR v_trx IS NOT NULL THEN
    SELECT * INTO v_rec
    FROM public.donations
    WHERE (v_inv IS NOT NULL AND gateway_invoice_number = v_inv)
       OR (v_trx IS NOT NULL AND upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx))
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'success', true,
        'idempotent', true,
        'donation', row_to_json(v_rec)
      );
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.donations (
      id, donor_name, mobile_number, email, amount, purpose,
      payment_method, transaction_id, gateway_invoice_number,
      token, qr_token, donation_date, date, year, payment_status, created_at
    )
    VALUES (
      p_id,
      p_donor_name,
      p_mobile_number,
      COALESCE(p_email, ''),
      p_amount,
      COALESCE(NULLIF(trim(COALESCE(p_purpose, '')), ''), 'General Reunion Fund'),
      COALESCE(NULLIF(trim(COALESCE(p_payment_method, '')), ''), 'bkash'),
      COALESCE(v_trx, 'TRX'),
      v_inv,
      v_token,
      v_token,
      CURRENT_DATE,
      CURRENT_DATE,
      COALESCE(p_year, 2027),
      'paid',
      now()
    )
    ON CONFLICT (id) DO UPDATE SET
      amount = EXCLUDED.amount,
      payment_status = 'paid',
      transaction_id = EXCLUDED.transaction_id,
      gateway_invoice_number = COALESCE(public.donations.gateway_invoice_number, EXCLUDED.gateway_invoice_number),
      token = COALESCE(public.donations.token, EXCLUDED.token),
      qr_token = COALESCE(public.donations.qr_token, EXCLUDED.qr_token)
    RETURNING * INTO v_rec;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT * INTO v_rec
      FROM public.donations
      WHERE (v_inv IS NOT NULL AND gateway_invoice_number = v_inv)
         OR (v_trx IS NOT NULL AND upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx))
         OR id = p_id
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE;
      END IF;
  END;

  IF to_regclass('public.donations_2027') IS NOT NULL THEN
    INSERT INTO public.donations_2027 (
      id, donor_name, mobile_number, email, amount, purpose,
      payment_method, transaction_id, gateway_invoice_number,
      token, qr_token, date, year, payment_status, created_at
    )
    VALUES (
      v_rec.id, v_rec.donor_name, v_rec.mobile_number, v_rec.email, v_rec.amount, v_rec.purpose,
      v_rec.payment_method, v_rec.transaction_id, v_rec.gateway_invoice_number,
      v_rec.token, COALESCE(v_rec.token, v_rec.qr_token), v_rec.date, v_rec.year, 'paid', now()
    )
    ON CONFLICT (id) DO UPDATE SET
      amount = EXCLUDED.amount,
      payment_status = 'paid',
      gateway_invoice_number = COALESCE(public.donations_2027.gateway_invoice_number, EXCLUDED.gateway_invoice_number),
      token = COALESCE(public.donations_2027.token, EXCLUDED.token);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'donation', row_to_json(v_rec)
  );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.rpc_record_donation(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_record_donation(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER) TO service_role;

COMMIT;
