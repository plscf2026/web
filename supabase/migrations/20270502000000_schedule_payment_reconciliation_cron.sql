-- ============================================================================
-- MIGRATION: 20270502000000_schedule_payment_reconciliation_cron.sql
-- PURPOSE:
--   Automatic server-side backup reconciliation every 2 minutes via pg_cron +
--   pg_net, independent of the Admin Dashboard or any browser session.
--
-- PRODUCTION SAFETY:
--   1. Never hardcodes service_role or cron secrets in SQL; reads from Supabase
--      Vault (`vault.decrypted_secrets`) at runtime.
--   2. Safe no-op if pg_cron, pg_net, or vault secret is not yet enabled,
--      so `supabase db push` will never fail or disrupt live traffic.
--   3. Pacing & rate-limit protection (max 15 orders/run, 45s min age, 150ms
--      delay between gateway calls) are enforced inside verify-payment.
--   4. Locked down to postgres/service_role only (anon/authenticated revoked).
-- ============================================================================

BEGIN;

-- Attempt to enable pg_cron and pg_net if permitted (ignore if already enabled or restricted)
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE '[reconcile-cron] pg_cron extension not enabled automatically: %', SQLERRM;
END;
$$;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE '[reconcile-cron] pg_net extension not enabled automatically: %', SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_trigger_payment_reconciliation()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_cron_secret TEXT;
  v_service_key TEXT;
  v_headers     JSONB;
  v_edge_url    TEXT := 'https://hnthoszbkhvygoowtvau.supabase.co/functions/v1/verify-payment';
BEGIN
  -- Require pg_net
  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN;
  END IF;

  -- Read secret from Supabase Vault (never hardcoded in migration)
  IF to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    SELECT decrypted_secret INTO v_cron_secret
    FROM vault.decrypted_secrets
    WHERE name = 'reconcile_cron_secret'
    LIMIT 1;

    IF v_cron_secret IS NULL THEN
      SELECT decrypted_secret INTO v_service_key
      FROM vault.decrypted_secrets
      WHERE name = 'service_role_key'
      LIMIT 1;
    END IF;
  END IF;

  IF NULLIF(trim(COALESCE(v_cron_secret, '')), '') IS NOT NULL THEN
    v_headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-reconcile-secret', v_cron_secret
    );
  ELSIF NULLIF(trim(COALESCE(v_service_key, '')), '') IS NOT NULL THEN
    v_headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_service_key
    );
  ELSE
    -- Fail closed: do not send unauthenticated requests
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_edge_url,
    body := jsonb_build_object('action', 'reconcile-pending-orders'),
    params := '{}'::jsonb,
    headers := v_headers,
    timeout_milliseconds := 10000
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_trigger_payment_reconciliation() FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_trigger_payment_reconciliation() TO service_role;

-- Schedule every 2 minutes (*/2 * * * *) idempotently if pg_cron is available
DO $$
DECLARE
  v_existing_job_id BIGINT;
BEGIN
  IF to_regclass('cron.job') IS NOT NULL AND to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    SELECT jobid INTO v_existing_job_id
    FROM cron.job
    WHERE jobname = 'reconcile-pending-paystation-orders'
    LIMIT 1;

    IF v_existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_existing_job_id);
    END IF;

    PERFORM cron.schedule(
      'reconcile-pending-paystation-orders',
      '*/2 * * * *',
      'SELECT public.rpc_trigger_payment_reconciliation();'
    );
  ELSE
    RAISE NOTICE '[reconcile-cron] cron.job not available; schedule skipped safely.';
  END IF;
END;
$$;

COMMIT;
