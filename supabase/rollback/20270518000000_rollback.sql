-- ============================================================================
-- Rollback for: 20270518000000_advanced_committee_management.sql
-- Safely removes newly added RPCs, view, hierarchy columns, and hierarchy tables
-- while preserving all existing organizing_committee_members rows & photos.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.rpc_admin_bulk_import_committee_members(text, jsonb, jsonb, text);
DROP FUNCTION IF EXISTS public.rpc_get_public_committee_directory();
DROP VIEW IF EXISTS public.organizing_committee_members_public;
DROP FUNCTION IF EXISTS public.fn_normalize_bd_mobile_committee(text);

-- Restore previous permissive select policy on organizing_committee_members
-- (admin_write remains intact unless explicitly rolled back separately)
DROP POLICY IF EXISTS "organizing_committee_members_select_all" ON public.organizing_committee_members;
CREATE POLICY "organizing_committee_members_select_all"
  ON public.organizing_committee_members
  FOR SELECT
  TO anon, authenticated, service_role
  USING (true);

ALTER TABLE public.organizing_committee_members
  DROP COLUMN IF EXISTS photo_storage_path,
  DROP COLUMN IF EXISTS is_visible,
  DROP COLUMN IF EXISTS is_featured,
  DROP COLUMN IF EXISTS responsibility_bn,
  DROP COLUMN IF EXISTS responsibility,
  DROP COLUMN IF EXISTS designation,
  DROP COLUMN IF EXISTS year,
  DROP COLUMN IF EXISTS sub_committee_id,
  DROP COLUMN IF EXISTS committee_id;

DROP TABLE IF EXISTS public.organizing_sub_committees CASCADE;
DROP TABLE IF EXISTS public.organizing_committees CASCADE;

COMMIT;
