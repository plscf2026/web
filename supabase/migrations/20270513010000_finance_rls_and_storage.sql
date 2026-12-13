-- ============================================================================
-- MIGRATION: 20270513010000_finance_rls_and_storage.sql
-- PLSCF-2027 CENTRAL FINANCIAL MANAGEMENT, EXPENSE TRACKING & PUBLIC TRANSPARENCY
-- PHASE 3 (STEP 2/3): STRICT SUPER ADMIN AUTHORIZATION, RLS & PRIVATE STORAGE
--
-- SECURITY GUARANTEES:
--   * Strict non-null boolean `public.finance_is_super_admin()` immune to SQL
--     3-valued NULL logic.
--   * Zero `anon` / `PUBLIC` direct table access on all 15 `finance_*` tables.
--   * Existing `registrations_2027`, `donations`, `central_budget`,
--     `staff_expenses`, and `admin_accounts` policies remain untouched.
--   * Private bucket `finance-documents` (`public = false`) accessed only by
--     Super Admin or via signed URLs minted by authorized server functions.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. STRICT SUPER ADMIN HELPER (NON-NULL BOOLEAN, AUTH-BOUND)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finance_is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.admin_accounts a
      WHERE a.auth_user_id = auth.uid()
        AND lower(trim(COALESCE(a.role, ''))) = 'super_admin'
        AND COALESCE(a.is_locked, false) = false
        AND upper(COALESCE(a.status, 'ACTIVE')) = 'ACTIVE'
    );
$$;

REVOKE ALL ON FUNCTION public.finance_is_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finance_is_super_admin() TO anon, authenticated, service_role;

-- Internal helper returning verified Super Admin id & name, or raising 42501
CREATE OR REPLACE FUNCTION public.finance_require_super_admin()
RETURNS TABLE(admin_id UUID, admin_name TEXT)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_admin RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required: only an active Super Admin may perform financial operations.'
      USING ERRCODE = '42501';
  END IF;

  SELECT a.id, COALESCE(NULLIF(trim(a.full_name), ''), NULLIF(trim(a.username), ''), 'Super Admin') AS actor_name
  INTO v_admin
  FROM public.admin_accounts a
  WHERE a.auth_user_id = auth.uid()
    AND lower(trim(COALESCE(a.role, ''))) = 'super_admin'
    AND COALESCE(a.is_locked, false) = false
    AND upper(COALESCE(a.status, 'ACTIVE')) = 'ACTIVE'
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permission denied: only an active, unlocked Super Admin may access or modify central finance.'
      USING ERRCODE = '42501';
  END IF;

  admin_id := v_admin.id;
  admin_name := v_admin.actor_name;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.finance_require_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_require_super_admin() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. ENABLE RLS & APPLY STRICT SUPER ADMIN POLICIES ON ALL 15 FINANCE TABLES
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_rw_table TEXT;
  v_rw_tables TEXT[] := ARRAY[
    'finance_expense_categories',
    'finance_expense_subcategories',
    'finance_expenses',
    'finance_expense_documents',
    'finance_bank_settlements',
    'finance_cash_transactions',
    'finance_reimbursements',
    'finance_adjustments',
    'finance_sync_settings',
    'finance_publication_settings',
    'finance_homepage_layouts'
  ];
  v_append_table TEXT;
  v_append_tables TEXT[] := ARRAY[
    'finance_approval_history',
    'finance_audit_logs',
    'finance_sync_logs',
    'finance_publication_history'
  ];
BEGIN
  -- Read/Write administrative tables
  FOREACH v_rw_table IN ARRAY v_rw_tables
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_rw_table);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', v_rw_table);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', v_rw_table);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', v_rw_table);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_rw_table || '_service_all', v_rw_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      v_rw_table || '_service_all',
      v_rw_table
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_rw_table || '_super_admin_all', v_rw_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.finance_is_super_admin()) WITH CHECK (public.finance_is_super_admin())',
      v_rw_table || '_super_admin_all',
      v_rw_table
    );
  END LOOP;

  -- Append-only audit & history tables (SELECT + INSERT only for authenticated Super Admin)
  FOREACH v_append_table IN ARRAY v_append_tables
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_append_table);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', v_append_table);
    EXECUTE format('GRANT SELECT, INSERT ON public.%I TO authenticated', v_append_table);
    EXECUTE format('GRANT ALL ON public.%I TO service_role', v_append_table);

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_append_table || '_service_all', v_append_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
      v_append_table || '_service_all',
      v_append_table
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_append_table || '_super_admin_select', v_append_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.finance_is_super_admin())',
      v_append_table || '_super_admin_select',
      v_append_table
    );

    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_append_table || '_super_admin_insert', v_append_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.finance_is_super_admin())',
      v_append_table || '_super_admin_insert',
      v_append_table
    );
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. PRIVATE SUPABASE STORAGE BUCKET FOR RECEIPTS, VOUCHERS & STATEMENTS
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'finance-documents',
  'finance-documents',
  false,
  10485760, -- 10 MB max
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DO $$
BEGIN
  DROP POLICY IF EXISTS finance_docs_super_admin_select ON storage.objects;
  CREATE POLICY finance_docs_super_admin_select
    ON storage.objects
    FOR SELECT
    TO authenticated
    USING (
      bucket_id = 'finance-documents'
      AND public.finance_is_super_admin()
    );

  DROP POLICY IF EXISTS finance_docs_super_admin_insert ON storage.objects;
  CREATE POLICY finance_docs_super_admin_insert
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
      bucket_id = 'finance-documents'
      AND public.finance_is_super_admin()
      AND lower(storage.extension(name)) = ANY (ARRAY['jpg', 'jpeg', 'png', 'webp', 'pdf'])
    );

  DROP POLICY IF EXISTS finance_docs_super_admin_update ON storage.objects;
  CREATE POLICY finance_docs_super_admin_update
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
      bucket_id = 'finance-documents'
      AND public.finance_is_super_admin()
    )
    WITH CHECK (
      bucket_id = 'finance-documents'
      AND public.finance_is_super_admin()
    );

  DROP POLICY IF EXISTS finance_docs_super_admin_delete ON storage.objects;
  CREATE POLICY finance_docs_super_admin_delete
    ON storage.objects
    FOR DELETE
    TO authenticated
    USING (
      bucket_id = 'finance-documents'
      AND public.finance_is_super_admin()
    );
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Skipped storage.objects policy creation due to non-owner role; configure finance-documents policies via Supabase Storage Dashboard.';
END $$;

COMMIT;
