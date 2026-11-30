-- ============================================================================
-- MIGRATION: 20270501000000_fix_ipn_handler_promote_pending_order.sql
-- PURPOSE:
--   Fix critical gap in rpc_handle_paystation_ipn: when a verified successful
--   PayStation IPN arrives for a registration whose pending_orders row was
--   already promoted or is racing a concurrent verify-payment callback,
--   ensure the IPN path atomically delegates to rpc_promote_pending_order_to_registration
--   with FOR UPDATE SKIP LOCKED and never performs an unvalidated bare UPDATE.
--
-- SAFETY CONSTRAINTS:
--   1. NEVER trusts the IPN body — the Edge Function (verify-payment/index.ts)
--      has already re-verified against PayStation API before calling this RPC.
--   2. All existing idempotency checks are preserved and tightened.
--   3. ipn_logs audit writes remain non-blocking (EXCEPTION WHEN OTHERS THEN NULL).
--   4. Exact function signature preserved for P0-3 REVOKE/GRANT compatibility.
--   5. All existing paid registrations are NEVER touched (ALREADY_PAID fast path).
--   6. No table structure changes.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_handle_paystation_ipn(
  p_invoice_number   TEXT,
  p_trx_id           TEXT,
  p_amount           NUMERIC,
  p_method           TEXT,
  p_order_date_time  TEXT,
  p_reference        TEXT DEFAULT NULL,
  p_raw_payload      JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_order      RECORD;
  v_reg        RECORD;
  v_don        RECORD;
  v_result     JSONB;
  v_log_status TEXT := 'PROCESSED';
  v_log_http   INTEGER := 200;
BEGIN
  -- ── 1. Input validation (non-negotiable) ──────────────────────────────────
  IF p_invoice_number IS NULL OR trim(p_invoice_number) = '' THEN
    v_result := jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES ('UNKNOWN', p_trx_id, 'FAILED', COALESCE(p_amount, 0), p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result, 400);
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  IF p_trx_id IS NULL OR trim(p_trx_id) = '' THEN
    v_result := jsonb_build_object('success', false, 'error', 'INVALID_TRX_ID', 'message', 'Transaction ID is required.');
    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES (p_invoice_number, 'UNKNOWN', 'FAILED', COALESCE(p_amount, 0), p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result, 400);
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    v_result := jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'IPN amount must be greater than zero.');
    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES (p_invoice_number, p_trx_id, 'FAILED', COALESCE(p_amount, 0), p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result, 400);
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  -- ── 2. Anti-replay: trx_id already in registrations_2027 ─────────────────
  IF EXISTS (
    SELECT 1 FROM public.registrations_2027
    WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(trim(p_trx_id))
  ) THEN
    SELECT id, qr_token, full_name, gateway_invoice_number INTO v_reg
    FROM public.registrations_2027
    WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(trim(p_trx_id))
    LIMIT 1;

    IF v_reg.gateway_invoice_number = p_invoice_number THEN
      v_result     := jsonb_build_object(
        'success', true,
        'status', 'ALREADY_PAID',
        'registration_id', v_reg.id,
        'qr_token', v_reg.qr_token,
        'full_name', v_reg.full_name
      );
      v_log_status := 'ALREADY_PAID';
    ELSE
      v_result     := jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Transaction ID already committed on a different invoice. Anti-replay check failed.'
      );
      v_log_status := 'DUPLICATE';
      v_log_http   := 409;
    END IF;

    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES (p_invoice_number, p_trx_id, v_log_status, p_amount, p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result, v_log_http);
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  -- ── 3. Anti-replay: trx_id already in donations ───────────────────────────
  IF EXISTS (
    SELECT 1 FROM public.donations
    WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(trim(p_trx_id))
  ) THEN
    SELECT id, COALESCE(qr_token, token) AS tok, gateway_invoice_number INTO v_don
    FROM public.donations
    WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(trim(p_trx_id))
    LIMIT 1;

    IF v_don.gateway_invoice_number = p_invoice_number THEN
      v_result     := jsonb_build_object('success', true, 'status', 'ALREADY_PAID', 'donation_id', v_don.id, 'qr_token', v_don.tok);
      v_log_status := 'ALREADY_PAID';
    ELSE
      v_result     := jsonb_build_object('success', false, 'error', 'DUPLICATE_TRANSACTION', 'message', 'Transaction ID already committed on a different donation invoice.');
      v_log_status := 'DUPLICATE';
      v_log_http   := 409;
    END IF;

    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES (p_invoice_number, p_trx_id, v_log_status, p_amount, p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result, v_log_http);
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  -- ── 4. PRIMARY PATH: pending_orders row exists → promote atomically ───────
  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = p_invoice_number
  FOR UPDATE SKIP LOCKED;

  IF FOUND THEN
    SELECT public.rpc_promote_pending_order_to_registration(
      p_invoice_number,
      p_trx_id,
      p_amount,
      p_method,
      'PAYSTATION_IPN'
    ) INTO v_result;

    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES (
          p_invoice_number, p_trx_id,
          COALESCE(v_result->>'status', CASE WHEN (v_result->>'success')::boolean THEN 'SUCCESS' ELSE 'FAILED' END),
          p_amount, p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result,
          CASE WHEN (v_result->>'success')::boolean THEN 200 ELSE 422 END
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  -- ── 5. SKIP LOCKED fallback: pending_orders row is locked by concurrent
  --       promote (verify-payment callback racing the IPN). ──────────────────
  SELECT id, qr_token, full_name, payment_status, gateway_invoice_number INTO v_reg
  FROM public.registrations_2027
  WHERE gateway_invoice_number = p_invoice_number
  LIMIT 1;

  IF FOUND THEN
    IF v_reg.payment_status = 'paid' THEN
      v_result := jsonb_build_object(
        'success', true,
        'status', 'ALREADY_PAID',
        'registration_id', v_reg.id,
        'qr_token', v_reg.qr_token,
        'full_name', v_reg.full_name,
        'note', 'Promoted by concurrent verify-payment callback; IPN arrived late.'
      );
    ELSE
      v_result := jsonb_build_object(
        'success', false,
        'error', 'ORDER_LOCKED_OR_MISSING',
        'message', 'Registration found but no promotable pending_orders record available. Retry expected.',
        'registration_id', v_reg.id
      );
    END IF;

    IF to_regclass('public.ipn_logs') IS NOT NULL THEN
      BEGIN
        INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
        VALUES (
          p_invoice_number, p_trx_id,
          CASE WHEN (v_result->>'success')::boolean THEN 'ALREADY_PAID' ELSE 'LOCKED' END,
          p_amount, p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result,
          CASE WHEN (v_result->>'success')::boolean THEN 200 ELSE 202 END
        );
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;
    RETURN v_result;
  END IF;

  -- ── 6. Invoice genuinely not found anywhere ───────────────────────────────
  v_result := jsonb_build_object(
    'success', false,
    'error', 'INVOICE_NOT_FOUND',
    'message', format('No pending order or registration found for invoice: %s', p_invoice_number)
  );
  IF to_regclass('public.ipn_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.ipn_logs (invoice_number, trx_id, trx_status, trx_amount, payment_method, order_date_time, reference, raw_payload, ipn_response, http_status)
      VALUES (p_invoice_number, p_trx_id, 'NOT_FOUND', p_amount, p_method, p_order_date_time, p_reference, COALESCE(p_raw_payload, '{}'::jsonb), v_result, 404);
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
  RETURN v_result;
END;
$$;

-- Preserve exact P0-3 grant policy: service_role only
REVOKE EXECUTE ON FUNCTION public.rpc_handle_paystation_ipn(TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB)
  FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_handle_paystation_ipn(TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB)
  TO service_role;

COMMIT;

