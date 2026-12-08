-- ============================================================================
-- MIGRATION: 20270509020000_souvenir_strict_super_admin_and_immutable_fk_fix.sql
-- CRITICAL SECURITY & INTEGRITY FIX:
--   1. public.current_admin_role() returns NULL when an authenticated user is
--      not in admin_accounts, making is_super_admin_caller() return NULL under
--      SQL 3-valued logic (TRUE AND NULL = NULL). In PL/pgSQL, IF NOT NULL
--      evaluates to FALSE instead of raising Unauthorized!
--      Fix WITHOUT modifying any non-souvenir DB function: introduce strict
--      non-null boolean public.souvenir_is_super_admin() and switch all
--      rpc_souvenir_* functions and souvenir_* RLS policies to it.
--   2. Drop ON DELETE SET NULL foreign keys on immutable souvenir_staff_activity
--      so Super Admin Permanent Delete never collides with the immutability trigger.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.souvenir_is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT COALESCE(public.is_super_admin_caller(), false) = true
$$;

GRANT EXECUTE ON FUNCTION public.souvenir_is_super_admin() TO anon, authenticated, service_role;

ALTER TABLE public.souvenir_staff_activity
  DROP CONSTRAINT IF EXISTS souvenir_staff_activity_staff_id_fkey,
  DROP CONSTRAINT IF EXISTS souvenir_staff_activity_submission_id_fkey;

DO $$
DECLARE
  v_fn   RECORD;
  v_def  TEXT;
  v_pol  RECORD;
  v_cmd  TEXT;
  v_roles TEXT;
  v_sql  TEXT;
BEGIN
  -- 1. Upgrade every Souvenir RPC / helper to call public.souvenir_is_super_admin()
  FOR v_fn IN
    SELECT p.oid, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'rpc_souvenir_%' OR p.proname LIKE 'souvenir_%')
      AND p.proname <> 'souvenir_is_super_admin'
      AND p.prosrc LIKE '%is_super_admin_caller%'
  LOOP
    v_def := pg_get_functiondef(v_fn.oid);
    v_def := replace(v_def, 'public.is_super_admin_caller()', 'public.souvenir_is_super_admin()');
    v_def := replace(v_def, 'is_super_admin_caller()', 'souvenir_is_super_admin()');
    EXECUTE v_def;
  END LOOP;

  -- 2. Upgrade every souvenir_* RLS policy (public + storage.objects) cleanly
  FOR v_pol IN
    SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE policyname LIKE 'souvenir_%'
      AND (
        COALESCE(qual, '') LIKE '%is_super_admin_caller%'
        OR COALESCE(with_check, '') LIKE '%is_super_admin_caller%'
      )
  LOOP
    v_cmd := CASE v_pol.cmd WHEN '*' THEN 'ALL' ELSE v_pol.cmd END;
    v_roles := CASE
      WHEN v_pol.roles IS NULL OR array_length(v_pol.roles, 1) IS NULL THEN 'PUBLIC'
      ELSE array_to_string(v_pol.roles, ', ')
    END;

    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);

    v_sql := format(
      'CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      v_pol.policyname,
      v_pol.schemaname,
      v_pol.tablename,
      v_pol.permissive,
      v_cmd,
      v_roles
    );

    IF v_pol.qual IS NOT NULL THEN
      v_sql := v_sql || ' USING (' || replace(replace(v_pol.qual, 'public.is_super_admin_caller()', 'public.souvenir_is_super_admin()'), 'is_super_admin_caller()', 'public.souvenir_is_super_admin()') || ')';
    END IF;
    IF v_pol.with_check IS NOT NULL THEN
      v_sql := v_sql || ' WITH CHECK (' || replace(replace(v_pol.with_check, 'public.is_super_admin_caller()', 'public.souvenir_is_super_admin()'), 'is_super_admin_caller()', 'public.souvenir_is_super_admin()') || ')';
    END IF;

    EXECUTE v_sql;
  END LOOP;

  -- 3. Ensure typed rowtype on staff RPCs so deactivated staff gets clean custom Unauthorized message
  FOR v_fn IN
    SELECT p.oid, p.proname
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'rpc_souvenir_staff_dashboard_stats',
        'rpc_souvenir_staff_list_submissions',
        'rpc_souvenir_staff_get_submission',
        'rpc_souvenir_staff_review_action'
      )
  LOOP
    v_def := pg_get_functiondef(v_fn.oid);
    v_def := regexp_replace(v_def, 'v_st\s+RECORD;', 'v_st public.souvenir_staff;', 'i');
    EXECUTE v_def;
  END LOOP;
END $$;

COMMIT;
