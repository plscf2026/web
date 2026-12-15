-- ============================================================================
-- MIGRATION: 20270516000000_fix_pending_bookings_timeout_and_status.sql
-- PURPOSE:
--   1. Eliminate the O(N*M) correlated subqueries inside
--      `rpc_admin_list_pending_bookings` (which ran 600+ sequential scans of
--      `registrations_2027` per call and hit PostgREST's 8s statement_timeout
--      during Realtime/cron bursts).
--   2. Classify gateway-level failures/cancellations (`gateway_status` in
--      failed / initiation_failed / cancelled / expired) accurately under
--      `failed_or_cancelled_count` and `'failed_cancelled'` filter even when
--      `pending_orders.status` remains `'pending'`.
--   3. Provide a lightweight `rpc_admin_get_pending_badge_count` RPC for
--      AdminDashboard's tab counter without serializing row payloads.
--   4. Add a partial index on `(last_gateway_check_at ASC NULLS FIRST)` for
--      `reconcile-pending-orders` round-robin ordering without updating `updated_at`.
--
-- SAFETY:
--   - Strictly additive & backward-compatible; zero data mutations or drops.
--   - Does NOT modify `registrations_2027`, `pending_orders` data, or RLS.
--   - Rollback: re-apply `20270504000000_pending_booking_management_system.sql`
--     and `DROP FUNCTION IF EXISTS public.rpc_admin_get_pending_badge_count(INTEGER);`.
-- ============================================================================

BEGIN;

-- 1. Partial index for reconciler queue ordering without touching updated_at
CREATE INDEX IF NOT EXISTS idx_pending_orders_reconcile_queue
  ON public.pending_orders (last_gateway_check_at ASC NULLS FIRST, created_at ASC)
  WHERE status = 'pending' AND promoted_registration_id IS NULL;

-- 2. Rewrite rpc_admin_list_pending_bookings with single-pass CTE materialization
CREATE OR REPLACE FUNCTION public.rpc_admin_list_pending_bookings(
  p_status_filter TEXT DEFAULT 'active_unpaid',
  p_environment   TEXT DEFAULT 'all',
  p_year          INTEGER DEFAULT NULL,
  p_search        TEXT DEFAULT NULL,
  p_limit         INTEGER DEFAULT 50,
  p_offset        INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role           TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role            TEXT := public.current_admin_role();
  v_status_filter         TEXT := lower(trim(COALESCE(NULLIF(p_status_filter, ''), 'active_unpaid')));
  v_env_filter            TEXT := lower(trim(COALESCE(NULLIF(p_environment, ''), 'all')));
  v_search                TEXT := NULLIF(trim(COALESCE(p_search, '')), '');
  v_limit                 INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_offset                INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_active_unpaid         INTEGER := 0;
  v_pending_count         INTEGER := 0;
  v_failed_count          INTEGER := 0;
  v_deleted_count         INTEGER := 0;
  v_paid_count            INTEGER := 0;
  v_raw_unpaid_attempts   INTEGER := 0;
  v_superseded_paid_count INTEGER := 0;
  v_total_matching        INTEGER := 0;
  v_items                 JSONB := '[]'::jsonb;
BEGIN
  IF v_caller_role <> 'service_role'
     AND v_admin_role IS NULL
     AND NOT (auth.uid() IS NULL AND v_caller_role = '' AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNAUTHORIZED',
      'message', 'Admin authentication is required to view pending bookings.'
    );
  END IF;

  -- Single-pass computation for counts + filtered page rows
  WITH paid_regs AS MATERIALIZED (
    SELECT
      r.id,
      r.gateway_invoice_number,
      r.registered_at,
      upper(trim(COALESCE(r.student_id, ''))) AS upper_student_id,
      public.normalize_mobile_number(r.mobile_number) AS norm_mobile,
      lower(trim(regexp_replace(COALESCE(r.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
    FROM public.registrations_2027 r
    WHERE r.payment_status = 'paid'
  ),
  scoped_orders AS MATERIALIZED (
    SELECT
      po.*,
      COALESCE(po.form_data->>'category', 'former') AS norm_category,
      upper(trim(COALESCE(po.form_data->>'studentId', ''))) AS upper_student_id,
      public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')) AS norm_mobile,
      lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g'))) AS norm_name,
      CASE
        WHEN po.status IN ('failed', 'cancelled', 'expired') THEN po.status
        WHEN lower(trim(COALESCE(po.gateway_status, ''))) IN ('failed', 'initiation_failed') THEN 'failed'
        WHEN lower(trim(COALESCE(po.gateway_status, ''))) IN ('cancelled', 'canceled') THEN 'cancelled'
        WHEN lower(trim(COALESCE(po.gateway_status, ''))) = 'expired' THEN 'expired'
        ELSE 'pending'
      END AS effective_outcome
    FROM public.pending_orders po
    WHERE COALESCE(NULLIF(trim(po.order_type), ''), 'registration') = 'registration'
      AND (
        v_env_filter = 'all'
        OR COALESCE(NULLIF(trim(po.gateway_environment), ''), 'production') = v_env_filter
      )
      AND (
        p_year IS NULL
        OR (
          CASE
            WHEN trim(COALESCE(po.form_data->>'year', '')) ~ '^\d{4}$'
              THEN (trim(po.form_data->>'year'))::int
            ELSE 2027
          END
        ) = p_year
      )
  ),
  unpaid_base AS MATERIALIZED (
    SELECT
      so.*,
      CASE
        WHEN so.norm_category = 'current' AND so.upper_student_id <> ''
          THEN 'CUR:' || so.upper_student_id
        WHEN NULLIF(so.norm_mobile, '') IS NOT NULL AND NULLIF(so.norm_name, '') IS NOT NULL
          THEN 'FRM:' || so.norm_mobile || ':' || so.norm_name
        ELSE COALESCE(NULLIF(trim(so.form_data->>'registrationId'), ''), so.invoice_number)
      END AS member_key,
      (
        SELECT jsonb_build_object('id', pr.id, 'gateway_invoice_number', pr.gateway_invoice_number)
        FROM paid_regs pr
        WHERE pr.gateway_invoice_number = so.invoice_number
           OR (so.norm_category = 'current' AND so.upper_student_id <> '' AND pr.upper_student_id = so.upper_student_id)
           OR (so.norm_category <> 'current' AND NULLIF(so.norm_mobile, '') IS NOT NULL AND pr.norm_mobile = so.norm_mobile AND pr.norm_name = so.norm_name)
        ORDER BY pr.registered_at DESC NULLS LAST
        LIMIT 1
      ) AS paid_match_json
    FROM scoped_orders so
    WHERE so.status <> 'paid'
      AND so.promoted_registration_id IS NULL
  ),
  member_attempts AS (
    SELECT
      ub.member_key,
      COUNT(*)::int AS attempt_count,
      COALESCE(jsonb_agg(ub.invoice_number ORDER BY ub.created_at DESC), '[]'::jsonb) AS member_invoices
    FROM unpaid_base ub
    WHERE COALESCE(ub.is_deleted, FALSE) = FALSE
    GROUP BY ub.member_key
  ),
  annotated AS MATERIALIZED (
    SELECT
      ub.*,
      CASE
        WHEN ub.paid_match_json IS NULL
          THEN ROW_NUMBER() OVER (
            PARTITION BY ub.member_key, (ub.paid_match_json IS NULL), COALESCE(ub.is_deleted, FALSE)
            ORDER BY ub.created_at DESC
          )
        ELSE 1
      END AS member_rn,
      COALESCE(ma.attempt_count, 1) AS attempt_count,
      COALESCE(ma.member_invoices, '[]'::jsonb) AS member_invoices
    FROM unpaid_base ub
    LEFT JOIN member_attempts ma ON ma.member_key = ub.member_key
  ),
  counts_summary AS (
    SELECT
      (SELECT COUNT(*)::int FROM annotated a WHERE a.paid_match_json IS NULL AND COALESCE(a.is_deleted, FALSE) = FALSE AND a.member_rn = 1) AS active_unpaid,
      (SELECT COUNT(*)::int FROM annotated a WHERE a.paid_match_json IS NULL AND COALESCE(a.is_deleted, FALSE) = FALSE AND a.member_rn = 1 AND a.effective_outcome = 'pending') AS pending_cnt,
      (SELECT COUNT(*)::int FROM annotated a WHERE a.paid_match_json IS NULL AND COALESCE(a.is_deleted, FALSE) = FALSE AND a.member_rn = 1 AND a.effective_outcome IN ('failed', 'cancelled', 'expired')) AS failed_cnt,
      (SELECT COUNT(*)::int FROM unpaid_base ub WHERE COALESCE(ub.is_deleted, FALSE) = TRUE) AS deleted_cnt,
      (SELECT COUNT(*)::int FROM scoped_orders so WHERE so.status = 'paid' OR so.promoted_registration_id IS NOT NULL) AS paid_cnt,
      (SELECT COUNT(*)::int FROM unpaid_base ub WHERE ub.paid_match_json IS NULL AND COALESCE(ub.is_deleted, FALSE) = FALSE) AS raw_unpaid_cnt,
      (SELECT COUNT(*)::int FROM unpaid_base ub WHERE ub.paid_match_json IS NOT NULL) AS superseded_cnt
  ),
  filtered AS (
    SELECT a.*
    FROM annotated a
    WHERE (
        (v_status_filter = 'active_unpaid'
          AND a.member_rn = 1
          AND COALESCE(a.is_deleted, FALSE) = FALSE
          AND a.effective_outcome IN ('pending', 'failed', 'cancelled', 'expired')
          AND a.paid_match_json IS NULL)
        OR (v_status_filter = 'pending'
          AND a.member_rn = 1
          AND COALESCE(a.is_deleted, FALSE) = FALSE
          AND a.effective_outcome = 'pending'
          AND a.paid_match_json IS NULL)
        OR (v_status_filter = 'failed_cancelled'
          AND a.member_rn = 1
          AND COALESCE(a.is_deleted, FALSE) = FALSE
          AND a.effective_outcome IN ('failed', 'cancelled', 'expired')
          AND a.paid_match_json IS NULL)
        OR (v_status_filter = 'deleted'
          AND COALESCE(a.is_deleted, FALSE) = TRUE)
        OR (v_status_filter = 'all_unpaid')
      )
      AND (
        v_search IS NULL
        OR a.invoice_number ILIKE ('%' || v_search || '%')
        OR COALESCE(a.customer_name, '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.customer_phone, '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.customer_email, '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.transaction_id, '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.payment_failure_reason, '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.form_data->>'registrationId', '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.form_data->>'studentId', '') ILIKE ('%' || v_search || '%')
        OR COALESCE(a.form_data->>'batchName', '') ILIKE ('%' || v_search || '%')
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    cs.active_unpaid,
    cs.pending_cnt,
    cs.failed_cnt,
    cs.deleted_cnt,
    cs.paid_cnt,
    cs.raw_unpaid_cnt,
    cs.superseded_cnt,
    (SELECT COUNT(*)::int FROM filtered),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'invoice_number', p.invoice_number,
            'amount', p.amount,
            'currency', p.currency,
            'status', p.status,
            'order_type', COALESCE(NULLIF(trim(p.order_type), ''), 'registration'),
            'gateway_provider', p.gateway_provider,
            'gateway_environment', COALESCE(NULLIF(trim(p.gateway_environment), ''), 'production'),
            'gateway_payment_url', p.gateway_payment_url,
            'gateway_status', p.gateway_status,
            'payment_failure_reason', p.payment_failure_reason,
            'last_gateway_check_at', p.last_gateway_check_at,
            'gateway_retry_count', COALESCE(p.gateway_retry_count, 0),
            'parent_booking_invoice', p.parent_booking_invoice,
            'transaction_id', p.transaction_id,
            'customer_name', p.customer_name,
            'customer_phone', p.customer_phone,
            'customer_email', p.customer_email,
            'form_data', COALESCE(p.form_data, '{}'::jsonb),
            'fees', COALESCE(p.fees, '{}'::jsonb),
            'document_url', COALESCE(NULLIF(trim(p.document_url), ''), NULLIF(trim(p.form_data->>'documentUrl'), '')),
            'document_name', COALESCE(NULLIF(trim(p.document_name), ''), NULLIF(trim(p.form_data->>'documentName'), '')),
            'document_storage_path', COALESCE(NULLIF(trim(p.document_storage_path), ''), NULLIF(trim(p.form_data->>'documentStoragePath'), '')),
            'is_deleted', COALESCE(p.is_deleted, FALSE),
            'deleted_at', p.deleted_at,
            'deleted_by', p.deleted_by,
            'deletion_reason', p.deletion_reason,
            'restored_at', p.restored_at,
            'restored_by', p.restored_by,
            'updated_by', p.updated_by,
            'created_at', p.created_at,
            'updated_at', p.updated_at,
            'expires_at', p.expires_at,
            'later_paid_registration_id', p.paid_match_json->>'id',
            'later_paid_invoice_number', p.paid_match_json->>'gateway_invoice_number',
            'attempt_count', COALESCE(p.attempt_count, 1)::int,
            'previous_invoices', COALESCE(p.member_invoices, '[]'::jsonb)
          )
          ORDER BY p.created_at DESC
        )
        FROM paged p
      ),
      '[]'::jsonb
    )
  INTO
    v_active_unpaid,
    v_pending_count,
    v_failed_count,
    v_deleted_count,
    v_paid_count,
    v_raw_unpaid_attempts,
    v_superseded_paid_count,
    v_total_matching,
    v_items
  FROM counts_summary cs;

  RETURN jsonb_build_object(
    'success', true,
    'counts', jsonb_build_object(
      'active_unpaid_count', v_active_unpaid,
      'pending_status_count', v_pending_count,
      'failed_or_cancelled_count', v_failed_count,
      'deleted_count', v_deleted_count,
      'paid_orders_count', v_paid_count,
      'raw_unpaid_attempts_count', v_raw_unpaid_attempts,
      'superseded_paid_count', v_superseded_paid_count,
      'total_matching', v_total_matching
    ),
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_list_pending_bookings(text, text, integer, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_list_pending_bookings(text, text, integer, text, integer, integer) TO authenticated, service_role;

-- 3. Lightweight badge count RPC for AdminDashboard tab counter
CREATE OR REPLACE FUNCTION public.rpc_admin_get_pending_badge_count(
  p_year INTEGER DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role  TEXT := public.current_admin_role();
  v_count       INTEGER := 0;
BEGIN
  IF v_caller_role <> 'service_role'
     AND v_admin_role IS NULL
     AND NOT (auth.uid() IS NULL AND v_caller_role = '' AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNAUTHORIZED',
      'message', 'Admin authentication is required.'
    );
  END IF;

  WITH paid_regs AS MATERIALIZED (
    SELECT
      r.gateway_invoice_number,
      upper(trim(COALESCE(r.student_id, ''))) AS upper_student_id,
      public.normalize_mobile_number(r.mobile_number) AS norm_mobile,
      lower(trim(regexp_replace(COALESCE(r.full_name, ''), '\s+', ' ', 'g'))) AS norm_name
    FROM public.registrations_2027 r
    WHERE r.payment_status = 'paid'
  ),
  unpaid_orders AS (
    SELECT
      CASE
        WHEN COALESCE(po.form_data->>'category', 'former') = 'current'
          AND upper(trim(COALESCE(po.form_data->>'studentId', ''))) <> ''
          THEN 'CUR:' || upper(trim(po.form_data->>'studentId'))
        WHEN NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')), '') IS NOT NULL
          AND NULLIF(lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g'))), '') IS NOT NULL
          THEN 'FRM:' || public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, ''))
               || ':' || lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g')))
        ELSE COALESCE(NULLIF(trim(po.form_data->>'registrationId'), ''), po.invoice_number)
      END AS member_key
    FROM public.pending_orders po
    WHERE COALESCE(NULLIF(trim(po.order_type), ''), 'registration') = 'registration'
      AND COALESCE(po.is_deleted, FALSE) = FALSE
      AND po.status <> 'paid'
      AND po.promoted_registration_id IS NULL
      AND (
        p_year IS NULL
        OR (
          CASE
            WHEN trim(COALESCE(po.form_data->>'year', '')) ~ '^\d{4}$'
              THEN (trim(po.form_data->>'year'))::int
            ELSE 2027
          END
        ) = p_year
      )
      AND NOT EXISTS (
        SELECT 1
        FROM paid_regs pr
        WHERE pr.gateway_invoice_number = po.invoice_number
           OR (
             COALESCE(po.form_data->>'category', 'former') = 'current'
             AND upper(trim(COALESCE(po.form_data->>'studentId', ''))) <> ''
             AND pr.upper_student_id = upper(trim(po.form_data->>'studentId'))
           )
           OR (
             COALESCE(po.form_data->>'category', 'former') <> 'current'
             AND NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')), '') IS NOT NULL
             AND pr.norm_mobile = public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, ''))
             AND pr.norm_name = lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g')))
           )
      )
  )
  SELECT COUNT(DISTINCT member_key)::int
  INTO v_count
  FROM unpaid_orders;

  RETURN jsonb_build_object(
    'success', true,
    'active_unpaid_count', COALESCE(v_count, 0)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_get_pending_badge_count(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_get_pending_badge_count(integer) TO authenticated, service_role;

COMMIT;
