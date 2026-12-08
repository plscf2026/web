-- ============================================================================
-- ROLLBACK: 20270509030000_souvenir_access_control_autofill_idempotency_rollback.sql
-- Reverts strictly the Phase 3 Souvenir Access Control / Lookup / Idempotency updates.
-- Note: restores the previous 14-arg rpc_souvenir_submit_contribution if rolled back,
--       while never touching registrations_2027, donations_2027, or payment_transactions.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.rpc_souvenir_submit_contribution(
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, TEXT, TEXT, TEXT, TEXT
);
DROP FUNCTION IF EXISTS public.rpc_souvenir_lookup_eligible_registration(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_refresh_captcha();
DROP FUNCTION IF EXISTS public.souvenir_check_lookup_rate_limit(TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.souvenir_normalize_bd_mobile(TEXT);
DROP FUNCTION IF EXISTS public.souvenir_normalize_digits(TEXT);

DROP POLICY IF EXISTS souvenir_lookup_rl_deny_all ON public.souvenir_lookup_rate_limits;
DROP TABLE IF EXISTS public.souvenir_lookup_rate_limits;

DROP INDEX IF EXISTS public.idx_souvenir_submissions_client_sub_id;
ALTER TABLE public.souvenir_submissions
  DROP COLUMN IF EXISTS registered_record_id,
  DROP COLUMN IF EXISTS client_submission_id;

UPDATE public.souvenir_settings
SET value = COALESCE(value, '{}'::jsonb) - 'require_registered_mobile',
    updated_at = now()
WHERE key = 'souvenir_feature_flags';

COMMIT;
