-- ============================================================================
-- MIGRATION: 20270506000000_rls_and_reconciler_security_hardening.sql
-- PURPOSE:
--   Remediate overly permissive anon/public RLS policies identified in the
--   security audit without disrupting any working public display, PayStation
--   checkout, @username login (`rpc_resolve_login_email`), ticket lookup,
--   scanner portal, or admin management workflows:
--     1. public.guardian_registrations_2027: remove rogue anon/open policies
--        (`guardian_reg_anon_all`, `guardian_reg_anon_read`,
--         `guardian_reg_auth_all`) while preserving `guardian_reg_2027_admin_*`
--        and `service_role` access.
--     2. public.gallery_media: remove `anon` and unrestricted `authenticated`
--        write policies (`gallery_media_anon_write`, `gallery_media_auth_write`),
--        allowing writes strictly for verified admins (`current_admin_role() IS NOT NULL`)
--        and `service_role`, while keeping public `SELECT` intact.
--     3. public.organizing_committee_members & organizing_committee_settings:
--        remove unrestricted `organizing_committee_*_write_all`, replace with
--        admin-only write policies + `service_role`, keeping public `SELECT`.
--     4. public.staff_accounts: restrict `staff_profile_read_own_or_admin` from
--        `anon/true` strictly to `authenticated` (`auth_user_id = auth.uid()`
--        or verified admin / super admin) + `service_role`. Pre-login
--        `@username` lookup continues working via `rpc_resolve_login_email`.
--     5. public.donations_2027: remove direct public `INSERT` policy
--        (`donations_insert_2027`); online donations route exclusively through
--        `verify-payment` -> `rpc_promote_pending_order_to_registration`.
--     6. public.registrations_2026: remove direct public `INSERT`
--        (`public_insert_registration_2026`) and scope reads strictly to
--        verified admins/staff and `service_role`.
-- SAFETY:
--   - Zero row deletions or modifications to existing data.
--   - Zero changes to PayStation payment initiation, IPN, or registrations_2027.
-- ============================================================================

BEGIN;

-- 1. public.guardian_registrations_2027: drop legacy wide-open policies
DO $$
BEGIN
  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    ALTER TABLE public.guardian_registrations_2027 ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "guardian_reg_anon_all" ON public.guardian_registrations_2027;
    DROP POLICY IF EXISTS "guardian_reg_anon_read" ON public.guardian_registrations_2027;
    DROP POLICY IF EXISTS "guardian_reg_auth_all" ON public.guardian_registrations_2027;

    -- Ensure strict policies remain in place
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'guardian_registrations_2027'
        AND policyname = 'guardian_reg_2027_admin_staff_read'
    ) THEN
      CREATE POLICY "guardian_reg_2027_admin_staff_read"
        ON public.guardian_registrations_2027
        FOR SELECT
        TO authenticated
        USING (public.current_admin_role() IS NOT NULL OR public.current_event_staff_role() IS NOT NULL);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'guardian_registrations_2027'
        AND policyname = 'guardian_reg_2027_admin_write'
    ) THEN
      CREATE POLICY "guardian_reg_2027_admin_write"
        ON public.guardian_registrations_2027
        FOR ALL
        TO authenticated
        USING (public.current_admin_role() IS NOT NULL)
        WITH CHECK (public.current_admin_role() IS NOT NULL);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public' AND tablename = 'guardian_registrations_2027'
        AND policyname = 'guardian_reg_2027_service_all'
    ) THEN
      CREATE POLICY "guardian_reg_2027_service_all"
        ON public.guardian_registrations_2027
        FOR ALL
        TO service_role
        USING (true)
        WITH CHECK (true);
    END IF;
  END IF;
END;
$$;

-- 2. public.gallery_media: keep public SELECT, restrict writes to admins & service_role
DO $$
BEGIN
  IF to_regclass('public.gallery_media') IS NOT NULL THEN
    ALTER TABLE public.gallery_media ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "gallery_media_anon_write" ON public.gallery_media;
    DROP POLICY IF EXISTS "gallery_media_auth_write" ON public.gallery_media;
    DROP POLICY IF EXISTS "gallery_media_admin_write" ON public.gallery_media;

    CREATE POLICY "gallery_media_admin_write"
      ON public.gallery_media
      FOR ALL
      TO authenticated
      USING (public.current_admin_role() IS NOT NULL)
      WITH CHECK (public.current_admin_role() IS NOT NULL);
  END IF;
END;
$$;

-- 3. public.organizing_committee_members & settings: keep public SELECT, restrict writes to admins & service_role
DO $$
BEGIN
  IF to_regclass('public.organizing_committee_members') IS NOT NULL THEN
    ALTER TABLE public.organizing_committee_members ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "organizing_committee_members_write_all" ON public.organizing_committee_members;
    DROP POLICY IF EXISTS "organizing_committee_members_admin_write" ON public.organizing_committee_members;
    DROP POLICY IF EXISTS "organizing_committee_members_service_all" ON public.organizing_committee_members;

    CREATE POLICY "organizing_committee_members_admin_write"
      ON public.organizing_committee_members
      FOR ALL
      TO authenticated
      USING (public.current_admin_role() IS NOT NULL)
      WITH CHECK (public.current_admin_role() IS NOT NULL);

    CREATE POLICY "organizing_committee_members_service_all"
      ON public.organizing_committee_members
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;

  IF to_regclass('public.organizing_committee_settings') IS NOT NULL THEN
    ALTER TABLE public.organizing_committee_settings ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "organizing_committee_settings_write_all" ON public.organizing_committee_settings;
    DROP POLICY IF EXISTS "organizing_committee_settings_admin_write" ON public.organizing_committee_settings;
    DROP POLICY IF EXISTS "organizing_committee_settings_service_all" ON public.organizing_committee_settings;

    CREATE POLICY "organizing_committee_settings_admin_write"
      ON public.organizing_committee_settings
      FOR ALL
      TO authenticated
      USING (public.current_admin_role() IS NOT NULL)
      WITH CHECK (public.current_admin_role() IS NOT NULL);

    CREATE POLICY "organizing_committee_settings_service_all"
      ON public.organizing_committee_settings
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END;
$$;

-- 4. public.staff_accounts: eliminate public anon SELECT exposure
DO $$
BEGIN
  IF to_regclass('public.staff_accounts') IS NOT NULL THEN
    ALTER TABLE public.staff_accounts ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "staff_profile_read_own_or_admin" ON public.staff_accounts;
    DROP POLICY IF EXISTS "staff_accounts_service_all" ON public.staff_accounts;

    CREATE POLICY "staff_profile_read_own_or_admin"
      ON public.staff_accounts
      FOR SELECT
      TO authenticated
      USING (
        auth_user_id = auth.uid()
        OR public.current_admin_role() IS NOT NULL
        OR public.is_super_admin_caller()
      );

    CREATE POLICY "staff_accounts_service_all"
      ON public.staff_accounts
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END;
$$;

-- 5. public.donations_2027: remove anonymous direct INSERT bypass
DO $$
BEGIN
  IF to_regclass('public.donations_2027') IS NOT NULL THEN
    ALTER TABLE public.donations_2027 ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "donations_insert_2027" ON public.donations_2027;
  END IF;
END;
$$;

-- 6. public.registrations_2026: lock down legacy table public INSERT & generic SELECT
DO $$
BEGIN
  IF to_regclass('public.registrations_2026') IS NOT NULL THEN
    ALTER TABLE public.registrations_2026 ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "public_insert_registration_2026" ON public.registrations_2026;
    DROP POLICY IF EXISTS "Allow single ticket lookup by ID and Mobile" ON public.registrations_2026;
    DROP POLICY IF EXISTS "registrations_2026_admin_staff_read" ON public.registrations_2026;

    CREATE POLICY "registrations_2026_admin_staff_read"
      ON public.registrations_2026
      FOR SELECT
      TO authenticated
      USING (
        public.current_admin_role() IS NOT NULL
        OR public.current_event_staff_role() IS NOT NULL
      );
  END IF;
END;
$$;

COMMIT;
