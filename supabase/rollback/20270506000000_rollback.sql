-- Rollback for 20270506000000_rls_and_reconciler_security_hardening.sql
-- Only run manually if an emergency rollback of RLS policies is ever required.
BEGIN;

-- Note: Restoring permissive anon policies is discouraged in production unless debugging.
DO $$
BEGIN
  IF to_regclass('public.gallery_media') IS NOT NULL THEN
    DROP POLICY IF EXISTS "gallery_media_admin_write" ON public.gallery_media;
  END IF;

  IF to_regclass('public.organizing_committee_members') IS NOT NULL THEN
    DROP POLICY IF EXISTS "organizing_committee_members_admin_write" ON public.organizing_committee_members;
    DROP POLICY IF EXISTS "organizing_committee_members_service_all" ON public.organizing_committee_members;
    CREATE POLICY "organizing_committee_members_write_all"
      ON public.organizing_committee_members
      FOR ALL
      TO anon, authenticated, service_role
      USING (true)
      WITH CHECK (true);
  END IF;

  IF to_regclass('public.organizing_committee_settings') IS NOT NULL THEN
    DROP POLICY IF EXISTS "organizing_committee_settings_admin_write" ON public.organizing_committee_settings;
    DROP POLICY IF EXISTS "organizing_committee_settings_service_all" ON public.organizing_committee_settings;
    CREATE POLICY "organizing_committee_settings_write_all"
      ON public.organizing_committee_settings
      FOR ALL
      TO anon, authenticated, service_role
      USING (true)
      WITH CHECK (true);
  END IF;

  IF to_regclass('public.staff_accounts') IS NOT NULL THEN
    DROP POLICY IF EXISTS "staff_profile_read_own_or_admin" ON public.staff_accounts;
    CREATE POLICY "staff_profile_read_own_or_admin"
      ON public.staff_accounts
      FOR SELECT
      TO anon, authenticated
      USING (true);
  END IF;

  IF to_regclass('public.registrations_2026') IS NOT NULL THEN
    DROP POLICY IF EXISTS "registrations_2026_admin_staff_read" ON public.registrations_2026;
  END IF;
END;
$$;

COMMIT;
