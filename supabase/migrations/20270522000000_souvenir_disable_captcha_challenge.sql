-- ============================================================================
-- MIGRATION: 20270522000000_souvenir_disable_captcha_challenge.sql
-- PURPOSE:
--   Disable the math spam challenge (require_captcha_challenge = false) in
--   souvenir_feature_flags so contributors can submit directly after checking
--   the publication consent box, while keeping duplicate-submission checks,
--   rate limits, and optional registered-mobile verification intact.
-- ============================================================================

BEGIN;

UPDATE public.souvenir_settings
SET value = COALESCE(value, '{}'::jsonb) || jsonb_build_object('require_captcha_challenge', false),
    updated_at = now()
WHERE key = 'souvenir_feature_flags';

COMMIT;
