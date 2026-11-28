-- ============================================================================
-- Migration: 20270402020000_fix_rpc_record_donation_service_role_check.sql
-- Purpose:
--   Allow service_role invocations using Supabase sb_secret_* keys (where
--   current_user = 'service_role' even when request.jwt.claim.role is unset)
--   while continuing to block anon/authenticated callers (42501).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_record_donation(p_id text, p_donor_name text, p_mobile_number text, p_email text DEFAULT ''::text, p_amount numeric DEFAULT 0, p_purpose text DEFAULT 'General Reunion Fund'::text, p_payment_method text DEFAULT 'bkash'::text, p_transaction_id text DEFAULT ''::text, p_gateway_invoice_number text DEFAULT NULL::text, p_token text DEFAULT NULL::text, p_year integer DEFAULT 2027)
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
$function$
;

REVOKE EXECUTE ON FUNCTION public.rpc_record_donation(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_record_donation(TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER) TO service_role;

COMMIT;
