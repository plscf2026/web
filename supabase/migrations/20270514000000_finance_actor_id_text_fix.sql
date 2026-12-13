-- ============================================================================
-- MIGRATION: 20270514000000_finance_actor_id_text_fix.sql
-- FIX: public.admin_accounts.id is TEXT (e.g. 'ADM-SUPER-ROOT-001'), not UUID.
--      Update finance_require_super_admin(), fn_finance_write_audit(),
--      rpc_finance_sync_now(), and actor-id columns on finance_* tables to TEXT.
-- ============================================================================

BEGIN;

-- 1. Convert actor-id columns on finance_* tables from UUID to TEXT
ALTER TABLE public.finance_expense_categories
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_expense_subcategories
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_expenses
  ALTER COLUMN verified_by TYPE TEXT USING verified_by::text,
  ALTER COLUMN approved_by TYPE TEXT USING approved_by::text,
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_expense_documents
  ALTER COLUMN uploaded_by TYPE TEXT USING uploaded_by::text;

ALTER TABLE public.finance_bank_settlements
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_cash_transactions
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_reimbursements
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_adjustments
  ALTER COLUMN approved_by TYPE TEXT USING approved_by::text,
  ALTER COLUMN created_by TYPE TEXT USING created_by::text;

ALTER TABLE public.finance_approval_history
  ALTER COLUMN reviewer_id TYPE TEXT USING reviewer_id::text;

ALTER TABLE public.finance_audit_logs
  ALTER COLUMN performed_by TYPE TEXT USING performed_by::text;

ALTER TABLE public.finance_sync_settings
  ALTER COLUMN updated_by TYPE TEXT USING updated_by::text;

ALTER TABLE public.finance_sync_logs
  ALTER COLUMN triggered_by TYPE TEXT USING triggered_by::text;

ALTER TABLE public.finance_publication_settings
  ALTER COLUMN published_by TYPE TEXT USING published_by::text,
  ALTER COLUMN updated_by TYPE TEXT USING updated_by::text;

ALTER TABLE public.finance_homepage_layouts
  ALTER COLUMN updated_by TYPE TEXT USING updated_by::text;

ALTER TABLE public.finance_publication_history
  ALTER COLUMN changed_by TYPE TEXT USING changed_by::text;

-- 2. Recreate finance_require_super_admin() returning TEXT admin_id
DROP FUNCTION IF EXISTS public.finance_require_super_admin();

CREATE OR REPLACE FUNCTION public.finance_require_super_admin()
RETURNS TABLE(admin_id TEXT, admin_name TEXT)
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

  SELECT a.id::text AS aid, COALESCE(NULLIF(trim(a.full_name), ''), NULLIF(trim(a.username), ''), 'Super Admin') AS actor_name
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

  admin_id := v_admin.aid;
  admin_name := v_admin.actor_name;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.finance_require_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finance_require_super_admin() TO authenticated, service_role;

-- 3. Replace fn_finance_write_audit with TEXT p_actor_id
DROP FUNCTION IF EXISTS public.fn_finance_write_audit(TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.fn_finance_write_audit(
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_action TEXT,
  p_previous_values JSONB,
  p_new_values JSONB,
  p_reason TEXT,
  p_actor_id TEXT,
  p_actor_name TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.finance_audit_logs (
    entity_type,
    entity_id,
    action,
    previous_values,
    new_values,
    reason,
    performed_by,
    performed_by_name
  ) VALUES (
    p_entity_type,
    p_entity_id,
    p_action,
    p_previous_values,
    p_new_values,
    COALESCE(NULLIF(trim(p_reason), ''), p_action),
    COALESCE(NULLIF(trim(p_actor_id), ''), 'SUPER_ADMIN'),
    COALESCE(NULLIF(trim(p_actor_name), ''), 'Super Admin')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_finance_write_audit(TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, TEXT) FROM PUBLIC, anon;

-- 4. Fix exception fallback in rpc_finance_sync_now to cast auth.uid()::text cleanly
CREATE OR REPLACE FUNCTION public.rpc_finance_sync_now(
  p_trigger_source TEXT DEFAULT 'MANUAL'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_t0 TIMESTAMPTZ := clock_timestamp();
  v_metrics JSONB;
  v_duration INTEGER;
  v_source TEXT := UPPER(COALESCE(NULLIF(trim(p_trigger_source), ''), 'MANUAL'));
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF v_source NOT IN ('MANUAL', 'AUTO_REFRESH', 'SYSTEM') THEN
    v_source := 'MANUAL';
  END IF;

  UPDATE public.finance_sync_settings
  SET last_sync_status = 'RUNNING'
  WHERE id = 'default';

  v_metrics := public.fn_finance_compute_metrics();
  v_duration := GREATEST(0, floor(extract(epoch FROM (clock_timestamp() - v_t0)) * 1000)::integer);

  UPDATE public.finance_sync_settings
  SET last_sync_at = NOW(),
      last_sync_status = 'SUCCESS',
      last_sync_error = NULL,
      last_synced_snapshot = v_metrics,
      updated_by = v_actor.admin_id,
      updated_by_name = v_actor.admin_name
  WHERE id = 'default';

  INSERT INTO public.finance_sync_logs (
    trigger_source, status, metrics_snapshot, duration_ms, triggered_by, triggered_by_name
  ) VALUES (
    v_source, 'SUCCESS', v_metrics, v_duration, v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'metrics', v_metrics, 'durationMs', v_duration);
EXCEPTION WHEN OTHERS THEN
  UPDATE public.finance_sync_settings
  SET last_sync_status = 'ERROR',
      last_sync_error = SQLERRM
  WHERE id = 'default';

  INSERT INTO public.finance_sync_logs (
    trigger_source, status, error_details, triggered_by, triggered_by_name
  ) VALUES (
    v_source, 'ERROR', SQLERRM, COALESCE(v_actor.admin_id, auth.uid()::text, 'SYSTEM'), COALESCE(v_actor.admin_name, 'Super Admin')
  );

  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_sync_now(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_sync_now(TEXT) TO authenticated, service_role;

COMMIT;
