-- ============================================================================
-- Rollback: 20270403000000_rollback.sql
-- Safely reverses column additions from 20270403000000_production_gateway_isolation.sql
-- ============================================================================

BEGIN;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'financial_ledger',
    'pending_orders',
    'registrations_2027',
    'donations',
    'donations_2027'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', tbl, tbl || '_gateway_env_check');
      EXECUTE format('ALTER TABLE public.%I DROP COLUMN IF EXISTS gateway_environment', tbl);
    END IF;
  END LOOP;
END $$;

COMMIT;
