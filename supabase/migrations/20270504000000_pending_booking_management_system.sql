-- ============================================================================
-- MIGRATION: 20270504000000_pending_booking_management_system.sql
-- PURPOSE:
--   Implement a complete, production-safe Pending Booking Management System
--   with Supabase as the single source of truth:
--     1. Additive schema columns & indexes on public.pending_orders for gateway
--        failure diagnostics, document storage metadata, soft-delete & restore
--        tracking, and administrative audit metadata.
--     2. Authoritative SECURITY DEFINER RPCs:
--        - rpc_admin_list_pending_bookings
--        - rpc_admin_update_pending_order
--        - rpc_admin_soft_delete_pending_order
--        - rpc_admin_restore_pending_order
--     3. Harden rpc_promote_pending_order_to_registration so delayed/verified
--        payments clear deletion flags & copy document metadata cleanly.
-- SAFETY:
--   - Strictly additive; zero destructive alterations to existing rows.
--   - Paid / promoted registrations in registrations_2027 remain untouched.
--   - T-shirt pending logic is completely separate and untouched.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. ADDITIVE SCHEMA EXTENSIONS ON public.pending_orders
-- ----------------------------------------------------------------------------
ALTER TABLE public.pending_orders
  ADD COLUMN IF NOT EXISTS payment_failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS gateway_status TEXT,
  ADD COLUMN IF NOT EXISTS last_gateway_check_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gateway_retry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS parent_booking_invoice TEXT,
  ADD COLUMN IF NOT EXISTS document_url TEXT,
  ADD COLUMN IF NOT EXISTS document_name TEXT,
  ADD COLUMN IF NOT EXISTS document_storage_path TEXT,
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by TEXT,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT,
  ADD COLUMN IF NOT EXISTS restored_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS restored_by TEXT,
  ADD COLUMN IF NOT EXISTS updated_by TEXT;

CREATE INDEX IF NOT EXISTS idx_pending_orders_active_unpaid
  ON public.pending_orders (order_type, is_deleted, status, gateway_environment, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pending_orders_parent_booking
  ON public.pending_orders (parent_booking_invoice)
  WHERE parent_booking_invoice IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 2. RPC: rpc_admin_list_pending_bookings
--    Returns exact Supabase counts (deduplicated per unique pending member so
--    multiple payment retries or later-paid members never inflate counters)
--    and paginated pending registration rows ordered newest-first.
-- ----------------------------------------------------------------------------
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

  -- Compute authoritative counts strictly from Supabase pending_orders
  WITH scoped_orders AS (
    SELECT
      po.*,
      CASE
        WHEN COALESCE(po.form_data->>'category', 'former') = 'current'
          AND NULLIF(trim(COALESCE(po.form_data->>'studentId', '')), '') IS NOT NULL
          THEN 'CUR:' || upper(trim(po.form_data->>'studentId'))
        WHEN NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')), '') IS NOT NULL
          AND NULLIF(lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g'))), '') IS NOT NULL
          THEN 'FRM:' || public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, ''))
               || ':' || lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g')))
        ELSE COALESCE(NULLIF(trim(po.form_data->>'registrationId'), ''), po.invoice_number)
      END AS member_key,
      EXISTS (
        SELECT 1
        FROM public.registrations_2027 r
        WHERE r.payment_status = 'paid'
          AND (
            r.gateway_invoice_number = po.invoice_number
            OR (
              COALESCE(po.form_data->>'category', 'former') = 'current'
              AND NULLIF(trim(COALESCE(po.form_data->>'studentId', '')), '') IS NOT NULL
              AND upper(trim(COALESCE(r.student_id, ''))) = upper(trim(po.form_data->>'studentId'))
            )
            OR (
              COALESCE(po.form_data->>'category', 'former') <> 'current'
              AND NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')), '') IS NOT NULL
              AND public.normalize_mobile_number(r.mobile_number)
                = public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, ''))
              AND lower(trim(regexp_replace(COALESCE(r.full_name, ''), '\s+', ' ', 'g')))
                = lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g')))
            )
          )
      ) AS has_paid_registration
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
  unpaid_members AS (
    SELECT
      so.*,
      ROW_NUMBER() OVER (PARTITION BY so.member_key ORDER BY so.created_at DESC) AS member_rn
    FROM scoped_orders so
    WHERE so.status <> 'paid'
      AND so.promoted_registration_id IS NULL
      AND so.has_paid_registration = FALSE
  )
  SELECT
    (SELECT COUNT(*)::int FROM unpaid_members um WHERE um.member_rn = 1 AND COALESCE(um.is_deleted, FALSE) = FALSE),
    (SELECT COUNT(*)::int FROM unpaid_members um WHERE um.member_rn = 1 AND COALESCE(um.is_deleted, FALSE) = FALSE AND um.status = 'pending'),
    (SELECT COUNT(*)::int FROM unpaid_members um WHERE um.member_rn = 1 AND COALESCE(um.is_deleted, FALSE) = FALSE AND um.status IN ('failed', 'cancelled', 'expired')),
    (SELECT COUNT(*)::int FROM scoped_orders so WHERE COALESCE(so.is_deleted, FALSE) = TRUE AND so.status <> 'paid' AND so.promoted_registration_id IS NULL),
    (SELECT COUNT(*)::int FROM scoped_orders so WHERE so.status = 'paid' OR so.promoted_registration_id IS NOT NULL),
    (SELECT COUNT(*)::int FROM unpaid_members um WHERE COALESCE(um.is_deleted, FALSE) = FALSE),
    (SELECT COUNT(*)::int FROM scoped_orders so WHERE so.status <> 'paid' AND so.promoted_registration_id IS NULL AND so.has_paid_registration = TRUE)
  INTO
    v_active_unpaid,
    v_pending_count,
    v_failed_count,
    v_deleted_count,
    v_paid_count,
    v_raw_unpaid_attempts,
    v_superseded_paid_count;

  -- Build filtered result rows (with per-member attempt aggregation & latest-first ordering)
  WITH scoped_orders AS (
    SELECT
      po.*,
      CASE
        WHEN COALESCE(po.form_data->>'category', 'former') = 'current'
          AND NULLIF(trim(COALESCE(po.form_data->>'studentId', '')), '') IS NOT NULL
          THEN 'CUR:' || upper(trim(po.form_data->>'studentId'))
        WHEN NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')), '') IS NOT NULL
          AND NULLIF(lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g'))), '') IS NOT NULL
          THEN 'FRM:' || public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, ''))
               || ':' || lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g')))
        ELSE COALESCE(NULLIF(trim(po.form_data->>'registrationId'), ''), po.invoice_number)
      END AS member_key,
      (
        SELECT jsonb_build_object('id', r.id, 'gateway_invoice_number', r.gateway_invoice_number)
        FROM public.registrations_2027 r
        WHERE r.payment_status = 'paid'
          AND (
            r.gateway_invoice_number = po.invoice_number
            OR (
              COALESCE(po.form_data->>'category', 'former') = 'current'
              AND NULLIF(trim(COALESCE(po.form_data->>'studentId', '')), '') IS NOT NULL
              AND upper(trim(COALESCE(r.student_id, ''))) = upper(trim(po.form_data->>'studentId'))
            )
            OR (
              COALESCE(po.form_data->>'category', 'former') <> 'current'
              AND NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, '')), '') IS NOT NULL
              AND public.normalize_mobile_number(r.mobile_number)
                = public.normalize_mobile_number(COALESCE(NULLIF(trim(po.form_data->>'mobileNumber'), ''), po.customer_phone, ''))
              AND lower(trim(regexp_replace(COALESCE(r.full_name, ''), '\s+', ' ', 'g')))
                = lower(trim(regexp_replace(COALESCE(NULLIF(trim(po.form_data->>'fullName'), ''), po.customer_name, ''), '\s+', ' ', 'g')))
            )
          )
        ORDER BY r.registered_at DESC NULLS LAST
        LIMIT 1
      ) AS paid_match_json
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
  member_attempts AS (
    SELECT
      so.member_key,
      COUNT(*)::int AS attempt_count,
      COALESCE(jsonb_agg(so.invoice_number ORDER BY so.created_at DESC), '[]'::jsonb) AS member_invoices
    FROM scoped_orders so
    WHERE COALESCE(so.is_deleted, FALSE) = FALSE
      AND so.status <> 'paid'
      AND so.promoted_registration_id IS NULL
    GROUP BY so.member_key
  ),
  annotated AS (
    SELECT
      so.*,
      ROW_NUMBER() OVER (PARTITION BY so.member_key ORDER BY so.created_at DESC) AS member_rn,
      COALESCE(ma.attempt_count, 1) AS attempt_count,
      COALESCE(ma.member_invoices, '[]'::jsonb) AS member_invoices
    FROM scoped_orders so
    LEFT JOIN member_attempts ma ON ma.member_key = so.member_key
    WHERE so.status <> 'paid'
      AND so.promoted_registration_id IS NULL
  ),
  filtered AS (
    SELECT *
    FROM annotated a
    WHERE (
        (v_status_filter = 'active_unpaid'
          AND a.member_rn = 1
          AND COALESCE(a.is_deleted, FALSE) = FALSE
          AND a.status IN ('pending', 'failed', 'cancelled', 'expired')
          AND a.paid_match_json IS NULL)
        OR (v_status_filter = 'pending'
          AND a.member_rn = 1
          AND COALESCE(a.is_deleted, FALSE) = FALSE
          AND a.status = 'pending'
          AND a.paid_match_json IS NULL)
        OR (v_status_filter = 'failed_cancelled'
          AND a.member_rn = 1
          AND COALESCE(a.is_deleted, FALSE) = FALSE
          AND a.status IN ('failed', 'cancelled', 'expired')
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
  INTO v_total_matching, v_items;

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

-- ----------------------------------------------------------------------------
-- 3. RPC: rpc_admin_update_pending_order
--    Allows authorized Super Admins ONLY to modify editable registration fields
--    and photo/document paths on an unpaid, non-processing pending booking.
--    Strictly prohibits modifying financial amounts, invoice ID, trx ID, or
--    verification fields, and preserves registrationId & invoice_number.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_update_pending_order(
  p_invoice_number TEXT,
  p_updates        JSONB,
  p_admin_id       TEXT DEFAULT NULL,
  p_admin_name     TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role    TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role     TEXT := public.current_admin_role();
  v_invoice        TEXT := trim(COALESCE(p_invoice_number, ''));
  v_order          RECORD;
  v_updated        RECORD;
  v_form_data      JSONB;
  v_admin_actor    TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), public.current_admin_id(), 'Super Admin');
  v_forbidden_keys TEXT[] := ARRAY[
    'amount', 'invoice_number', 'invoiceNumber', 'gateway_invoice_number',
    'transaction_id', 'transactionId', 'status', 'payment_status', 'paymentStatus',
    'promoted_registration_id', 'promoted_guardian_id', 'reconciled_at',
    'server_verification_signature', 'verified_by', 'fees',
    'registrationFee', 'parentFee', 'gatewayCharge', 'totalPaid',
    'category', 'hasParent', 'donationAmount', 'registrationId', 'qrToken'
  ];
  v_bad_key        TEXT;
  v_gender         TEXT;
  v_tshirt_size    TEXT;
  v_full_name      TEXT;
  v_mobile         TEXT;
  v_email          TEXT;
  v_photo_url      TEXT;
  v_photo_path     TEXT;
  v_parent_photo   TEXT;
  v_parent_path    TEXT;
  v_doc_url        TEXT;
  v_doc_name       TEXT;
  v_doc_path       TEXT;
BEGIN
  IF v_caller_role <> 'service_role'
     AND v_admin_role IS DISTINCT FROM 'super_admin'
     AND NOT (auth.uid() IS NULL AND v_caller_role = '' AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'FORBIDDEN',
      'message', 'Only authorized Super Admins can modify pending registrations.'
    );
  END IF;

  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'object' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_PAYLOAD', 'message', 'Updates object is required.');
  END IF;

  -- Block any attempt to modify protected payment, invoice, transaction, or fee-driving fields
  FOREACH v_bad_key IN ARRAY v_forbidden_keys LOOP
    IF p_updates ? v_bad_key THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'FORBIDDEN_PAYMENT_FIELD_MODIFICATION',
        'message', format('Field "%s" cannot be edited directly on a pending booking.', v_bad_key)
      );
    END IF;
  END LOOP;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', 'Pending booking not found.');
  END IF;

  IF COALESCE(v_order.is_deleted, FALSE) THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_IS_DELETED', 'message', 'Restore this pending booking before editing.');
  END IF;

  IF v_order.status = 'paid'
     OR v_order.promoted_registration_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.gateway_invoice_number = v_invoice)
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'ORDER_ALREADY_PAID',
      'message', 'Payment has already been completed. Edit the finalized record in Paid Bookings instead.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(v_order.transaction_id, '')), '') IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'TRANSACTION_EXISTS_VERIFY_FIRST',
      'message', 'A transaction reference exists on this order. Run gateway verification before editing.'
    );
  END IF;

  IF lower(trim(COALESCE(v_order.gateway_status, ''))) IN ('success', 'successful', 'paid', 'completed', 'captured') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'GATEWAY_CONFIRMED_VERIFY_FIRST',
      'message', 'Gateway status indicates completed payment. Verify and finalize before any edits.'
    );
  END IF;

  -- If the checkout was created in the last 15 minutes and not explicitly failed/cancelled/expired, block sensitive edits
  IF v_order.created_at > NOW() - INTERVAL '15 minutes'
     AND lower(trim(COALESCE(v_order.gateway_status, ''))) NOT IN ('failed', 'cancelled', 'canceled', 'expired', 'initiation_failed', 'not_found')
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'PAYMENT_IN_PROGRESS_WAIT_OR_VERIFY',
      'message', 'Payment may currently be processing at PayStation (created under 15 minutes ago). Wait or check gateway status first.'
    );
  END IF;

  v_form_data := COALESCE(v_order.form_data, '{}'::jsonb);

  -- Merge allowed text fields carefully while preserving locked fields
  IF p_updates ? 'fullName' THEN
    v_full_name := NULLIF(trim(p_updates->>'fullName'), '');
    IF v_full_name IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_REGISTRATION_DATA', 'message', 'Full name cannot be empty.');
    END IF;
    v_form_data := jsonb_set(v_form_data, '{fullName}', to_jsonb(v_full_name));
  ELSE
    v_full_name := v_order.customer_name;
  END IF;

  IF p_updates ? 'mobileNumber' THEN
    v_mobile := NULLIF(trim(p_updates->>'mobileNumber'), '');
    IF v_mobile IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_REGISTRATION_DATA', 'message', 'Mobile number cannot be empty.');
    END IF;
    v_form_data := jsonb_set(v_form_data, '{mobileNumber}', to_jsonb(v_mobile));
  ELSE
    v_mobile := v_order.customer_phone;
  END IF;

  IF p_updates ? 'email' THEN
    v_email := COALESCE(trim(p_updates->>'email'), '');
    v_form_data := jsonb_set(v_form_data, '{email}', to_jsonb(v_email));
  ELSE
    v_email := v_order.customer_email;
  END IF;

  IF p_updates ? 'gender' THEN
    v_gender := lower(trim(COALESCE(p_updates->>'gender', '')));
    IF v_gender NOT IN ('male', 'female') THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_REGISTRATION_DATA', 'message', 'Gender must be male or female.');
    END IF;
    v_form_data := jsonb_set(v_form_data, '{gender}', to_jsonb(v_gender));
  END IF;

  IF p_updates ? 'tShirtSize' THEN
    v_tshirt_size := trim(COALESCE(p_updates->>'tShirtSize', ''));
    IF v_tshirt_size NOT IN ('XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50') THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_REGISTRATION_DATA', 'message', format('Invalid T-shirt size: %s', v_tshirt_size));
    END IF;
    v_form_data := jsonb_set(v_form_data, '{tShirtSize}', to_jsonb(v_tshirt_size));
  END IF;

  -- Simple nullable/text registration metadata keys
  FOREACH v_bad_key IN ARRAY ARRAY[
    'fullNameBn', 'address', 'bloodGroup', 'studentId', 'passingYear',
    'lastClassAttended', 'currentClass', 'batchName', 'groupOrSection',
    'rollNumber', 'notes', 'parentName', 'parentPhone', 'parentRelation', 'parentAge'
  ] LOOP
    IF p_updates ? v_bad_key THEN
      v_form_data := jsonb_set(v_form_data, ARRAY[v_bad_key], to_jsonb(COALESCE(trim(p_updates->>v_bad_key), '')));
    END IF;
  END LOOP;

  -- Photo & Storage path updates (must come from Supabase Storage uploads)
  IF p_updates ? 'photoUrl' THEN
    v_photo_url := NULLIF(trim(p_updates->>'photoUrl'), '');
    IF v_photo_url IS NULL OR v_photo_url ILIKE 'data:%' OR v_photo_url ILIKE '%via.placeholder.com%' THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_STORAGE_URL', 'message', 'Student photo must be uploaded to Supabase Storage.');
    END IF;
    v_form_data := jsonb_set(v_form_data, '{photoUrl}', to_jsonb(v_photo_url));
  END IF;

  IF p_updates ? 'photoStoragePath' THEN
    v_photo_path := NULLIF(trim(p_updates->>'photoStoragePath'), '');
    v_form_data := jsonb_set(v_form_data, '{photoStoragePath}', COALESCE(to_jsonb(v_photo_path), 'null'::jsonb));
  END IF;

  IF p_updates ? 'parentPhotoUrl' THEN
    v_parent_photo := NULLIF(trim(p_updates->>'parentPhotoUrl'), '');
    IF v_parent_photo IS NOT NULL AND (v_parent_photo ILIKE 'data:%' OR v_parent_photo ILIKE '%via.placeholder.com%') THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_STORAGE_URL', 'message', 'Guardian photo must be uploaded to Supabase Storage.');
    END IF;
    v_form_data := jsonb_set(v_form_data, '{parentPhotoUrl}', COALESCE(to_jsonb(v_parent_photo), '""'::jsonb));
  END IF;

  IF p_updates ? 'parentPhotoStoragePath' THEN
    v_parent_path := NULLIF(trim(p_updates->>'parentPhotoStoragePath'), '');
    v_form_data := jsonb_set(v_form_data, '{parentPhotoStoragePath}', COALESCE(to_jsonb(v_parent_path), 'null'::jsonb));
  END IF;

  v_doc_url  := COALESCE(NULLIF(trim(p_updates->>'documentUrl'), ''), v_order.document_url, NULLIF(trim(v_form_data->>'documentUrl'), ''));
  v_doc_name := COALESCE(NULLIF(trim(p_updates->>'documentName'), ''), v_order.document_name, NULLIF(trim(v_form_data->>'documentName'), ''));
  v_doc_path := COALESCE(NULLIF(trim(p_updates->>'documentStoragePath'), ''), v_order.document_storage_path, NULLIF(trim(v_form_data->>'documentStoragePath'), ''));

  IF p_updates ? 'documentUrl' THEN
    IF NULLIF(trim(p_updates->>'documentUrl'), '') IS NULL THEN
      v_doc_url := NULL;
      v_doc_name := NULL;
      v_doc_path := NULL;
    ELSIF p_updates->>'documentUrl' ILIKE 'data:%' THEN
      RETURN jsonb_build_object('success', false, 'error', 'INVALID_STORAGE_URL', 'message', 'Documents must be uploaded to Supabase Storage.');
    ELSE
      v_doc_url := trim(p_updates->>'documentUrl');
    END IF;
    v_form_data := jsonb_set(v_form_data, '{documentUrl}', COALESCE(to_jsonb(v_doc_url), '""'::jsonb));
    v_form_data := jsonb_set(v_form_data, '{documentName}', COALESCE(to_jsonb(v_doc_name), '""'::jsonb));
    v_form_data := jsonb_set(v_form_data, '{documentStoragePath}', COALESCE(to_jsonb(v_doc_path), '""'::jsonb));
  END IF;

  UPDATE public.pending_orders
  SET customer_name         = v_full_name,
      customer_phone        = v_mobile,
      customer_email        = NULLIF(v_email, ''),
      form_data             = v_form_data,
      document_url          = v_doc_url,
      document_name         = v_doc_name,
      document_storage_path = v_doc_path,
      updated_by            = v_admin_actor,
      updated_at            = NOW()
  WHERE invoice_number = v_invoice
  RETURNING * INTO v_updated;

  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.admin_audit_logs (
        admin_id, admin_username, admin_role, action, target_type, target_id, details, checksum
      ) VALUES (
        COALESCE(public.current_admin_id(), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN'),
        v_admin_actor,
        COALESCE(v_admin_role, 'super_admin'),
        'UPDATE_PENDING_BOOKING',
        'pending_orders',
        v_invoice,
        jsonb_build_object(
          'invoice_number', v_invoice,
          'registration_id', v_form_data->>'registrationId',
          'updated_keys', (SELECT COALESCE(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(p_updates) AS k),
          'previous_name', v_order.customer_name,
          'new_name', v_full_name,
          'updated_by', v_admin_actor
        )::text,
        md5(v_invoice || ':' || clock_timestamp()::text)
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'order', jsonb_build_object(
      'id', v_updated.id,
      'invoice_number', v_updated.invoice_number,
      'amount', v_updated.amount,
      'status', v_updated.status,
      'customer_name', v_updated.customer_name,
      'customer_phone', v_updated.customer_phone,
      'customer_email', v_updated.customer_email,
      'form_data', v_updated.form_data,
      'document_url', v_updated.document_url,
      'document_name', v_updated.document_name,
      'document_storage_path', v_updated.document_storage_path,
      'updated_by', v_updated.updated_by,
      'updated_at', v_updated.updated_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_update_pending_order(text, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_update_pending_order(text, jsonb, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. RPC: rpc_admin_soft_delete_pending_order
--    Soft-deletes an unpaid pending booking ONLY after backend PayStation
--    verification confirms the payment is NOT paid, NOT holding a transaction
--    ID, NOT uncertain, and NOT actively processing within the 15-min window.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_soft_delete_pending_order(
  p_invoice_number     TEXT,
  p_reason             TEXT,
  p_gateway_status     TEXT DEFAULT NULL,
  p_gateway_trx_id     TEXT DEFAULT NULL,
  p_gateway_checked_at TIMESTAMPTZ DEFAULT NULL,
  p_admin_id           TEXT DEFAULT NULL,
  p_admin_name         TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role    TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role     TEXT := public.current_admin_role();
  v_invoice        TEXT := trim(COALESCE(p_invoice_number, ''));
  v_reason         TEXT := trim(COALESCE(p_reason, ''));
  v_order          RECORD;
  v_updated        RECORD;
  v_admin_actor    TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), public.current_admin_id(), 'Super Admin');
  v_eff_checked_at TIMESTAMPTZ;
  v_eff_gw_status  TEXT;
  v_eff_trx_id     TEXT;
BEGIN
  IF v_caller_role <> 'service_role'
     AND v_admin_role IS DISTINCT FROM 'super_admin'
     AND NOT (auth.uid() IS NULL AND v_caller_role = '' AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'FORBIDDEN',
      'message', 'Only authorized Super Admins can soft-delete pending bookings.'
    );
  END IF;

  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  IF length(v_reason) < 5 THEN
    RETURN jsonb_build_object('success', false, 'error', 'REASON_REQUIRED', 'message', 'Please provide a clear deletion reason (at least 5 characters).');
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', 'Pending booking not found.');
  END IF;

  IF COALESCE(v_order.is_deleted, FALSE) THEN
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_DELETED', 'message', 'This pending booking is already in Deleted/Trash.');
  END IF;

  -- Critical Payment Safety Gate 1: Never delete paid/promoted orders
  IF v_order.status = 'paid' OR v_order.promoted_registration_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'CANNOT_DELETE_PAID_BOOKING',
      'message', 'Payment has already been confirmed for this booking. Deletion is strictly blocked.'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.gateway_invoice_number = v_invoice)
     OR EXISTS (SELECT 1 FROM public.donations d WHERE d.gateway_invoice_number = v_invoice)
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'CANNOT_DELETE_PROMOTED_BOOKING',
      'message', 'This invoice is linked to a finalized record and cannot be deleted.'
    );
  END IF;

  -- Critical Payment Safety Gate 2: Never delete if any transaction ID exists
  v_eff_trx_id := COALESCE(NULLIF(trim(p_gateway_trx_id), ''), NULLIF(trim(v_order.transaction_id), ''));
  IF v_eff_trx_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'CANNOT_DELETE_WITH_TRANSACTION_ID',
      'message', format('Transaction ID "%s" exists on this invoice. Verify and promote instead of deleting.', v_eff_trx_id)
    );
  END IF;

  -- Critical Payment Safety Gate 3: Require fresh backend PayStation verification (<= 10 minutes old)
  v_eff_checked_at := COALESCE(p_gateway_checked_at, v_order.last_gateway_check_at);
  IF v_eff_checked_at IS NULL OR v_eff_checked_at < NOW() - INTERVAL '10 minutes' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'LIVE_GATEWAY_CHECK_REQUIRED',
      'message', 'Backend gateway verification must be run immediately before deleting this pending booking.'
    );
  END IF;

  v_eff_gw_status := lower(trim(COALESCE(NULLIF(p_gateway_status, ''), v_order.gateway_status, '')));
  IF v_eff_gw_status IN ('success', 'successful', 'paid', 'completed', 'captured') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'CANNOT_DELETE_GATEWAY_PAID',
      'message', 'PayStation reports this payment as successful. Finalize the booking instead of deleting.'
    );
  END IF;

  IF v_eff_gw_status = '' OR v_eff_gw_status IN ('unknown', 'error', 'uncertain', 'check_failed') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNCERTAIN_PAYMENT_STATUS_BLOCKED',
      'message', 'Gateway status is uncertain or unreachable. Deletion is blocked until PayStation confirms unpaid status.'
    );
  END IF;

  IF v_eff_gw_status = 'processing' AND v_order.created_at > NOW() - INTERVAL '15 minutes' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'PAYMENT_PROCESSING_WAIT_REQUIRED',
      'message', 'This payment is currently processing at PayStation (under 15 minutes old). Deletion is blocked until settlement finishes.'
    );
  END IF;

  IF v_eff_gw_status NOT IN ('failed', 'cancelled', 'canceled', 'expired', 'not_found', 'initiation_failed', 'processing') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNCERTAIN_PAYMENT_STATUS_BLOCKED',
      'message', format('Unhandled gateway status "%s". Deletion blocked for safety.', v_eff_gw_status)
    );
  END IF;

  UPDATE public.pending_orders
  SET is_deleted      = TRUE,
      deleted_at      = NOW(),
      deleted_by      = v_admin_actor,
      deletion_reason = v_reason,
      updated_by      = v_admin_actor,
      updated_at      = NOW()
  WHERE invoice_number = v_invoice
  RETURNING * INTO v_updated;

  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.admin_audit_logs (
        admin_id, admin_username, admin_role, action, target_type, target_id, details, checksum
      ) VALUES (
        COALESCE(public.current_admin_id(), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN'),
        v_admin_actor,
        COALESCE(v_admin_role, 'super_admin'),
        'SOFT_DELETE_PENDING_BOOKING',
        'pending_orders',
        v_invoice,
        jsonb_build_object(
          'invoice_number', v_invoice,
          'registration_id', v_order.form_data->>'registrationId',
          'customer_name', v_order.customer_name,
          'customer_phone', v_order.customer_phone,
          'amount', v_order.amount,
          'gateway_status', v_eff_gw_status,
          'gateway_checked_at', v_eff_checked_at,
          'deletion_reason', v_reason,
          'deleted_by', v_admin_actor
        )::text,
        md5(v_invoice || ':soft_delete:' || clock_timestamp()::text)
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_number', v_updated.invoice_number,
    'deleted_at', v_updated.deleted_at,
    'deleted_by', v_updated.deleted_by
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_soft_delete_pending_order(text, text, text, text, timestamptz, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_soft_delete_pending_order(text, text, text, text, timestamptz, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. RPC: rpc_admin_restore_pending_order
--    Restores a soft-deleted pending booking back into active Pending Payments.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_restore_pending_order(
  p_invoice_number TEXT,
  p_reason         TEXT DEFAULT 'Restored by Super Admin',
  p_admin_id       TEXT DEFAULT NULL,
  p_admin_name     TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_caller_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role  TEXT := public.current_admin_role();
  v_invoice     TEXT := trim(COALESCE(p_invoice_number, ''));
  v_order       RECORD;
  v_updated     RECORD;
  v_admin_actor TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), public.current_admin_id(), 'Super Admin');
  v_reason      TEXT := COALESCE(NULLIF(trim(p_reason), ''), 'Restored by Super Admin');
BEGIN
  IF v_caller_role <> 'service_role'
     AND v_admin_role IS DISTINCT FROM 'super_admin'
     AND NOT (auth.uid() IS NULL AND v_caller_role = '' AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'FORBIDDEN',
      'message', 'Only authorized Super Admins can restore deleted pending bookings.'
    );
  END IF;

  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', 'Pending booking not found.');
  END IF;

  IF NOT COALESCE(v_order.is_deleted, FALSE) THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_DELETED', 'message', 'Pending booking is already active.');
  END IF;

  UPDATE public.pending_orders
  SET is_deleted  = FALSE,
      restored_at = NOW(),
      restored_by = v_admin_actor,
      updated_by  = v_admin_actor,
      updated_at  = NOW()
  WHERE invoice_number = v_invoice
  RETURNING * INTO v_updated;

  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.admin_audit_logs (
        admin_id, admin_username, admin_role, action, target_type, target_id, details, checksum
      ) VALUES (
        COALESCE(public.current_admin_id(), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN'),
        v_admin_actor,
        COALESCE(v_admin_role, 'super_admin'),
        'RESTORE_PENDING_BOOKING',
        'pending_orders',
        v_invoice,
        jsonb_build_object(
          'invoice_number', v_invoice,
          'registration_id', v_order.form_data->>'registrationId',
          'customer_name', v_order.customer_name,
          'restore_reason', v_reason,
          'restored_by', v_admin_actor
        )::text,
        md5(v_invoice || ':restore:' || clock_timestamp()::text)
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_number', v_updated.invoice_number,
    'restored_at', v_updated.restored_at,
    'restored_by', v_updated.restored_by
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_restore_pending_order(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_restore_pending_order(text, text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. UPDATE rpc_promote_pending_order_to_registration
--    Preserve explicit gender requirement from 20270503000000 while also:
--      - Copying document_url & document_name into registrations_2027
--      - Clearing is_deleted / payment_failure_reason & setting gateway_status
--        = 'successful' when genuine payment promotes a pending order
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_promote_pending_order_to_registration(
  p_invoice_number text,
  p_trx_id text,
  p_amount numeric,
  p_method text,
  p_verified_by text DEFAULT 'PAYSTATION_GATEWAY'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_invoice           TEXT := trim(COALESCE(p_invoice_number, ''));
  v_trx_id            TEXT := trim(COALESCE(p_trx_id, ''));
  v_order             RECORD;
  v_existing_reg      RECORD;
  v_existing_guard    RECORD;
  v_existing_don      RECORD;
  v_fee_eval          JSONB;
  v_expected_amt      NUMERIC;
  v_order_type        TEXT;
  v_gateway_env       TEXT;
  v_category          TEXT;
  v_gender            TEXT;
  v_current_class     TEXT;
  v_has_parent        BOOLEAN;
  v_don_amt           NUMERIC;
  v_pay_with_chg      INTEGER;
  v_norm_method       TEXT;
  v_don_norm_method   TEXT;
  v_reg_id            TEXT;
  v_qr_token          TEXT;
  v_guard_id          TEXT;
  v_guard_token       TEXT;
  v_year              INTEGER;
  v_signature         TEXT;
  v_full_name         TEXT;
  v_mobile_number     TEXT;
  v_email             TEXT;
  v_photo_url         TEXT;
  v_photo_path        TEXT;
  v_address           TEXT;
  v_batch_name        TEXT;
  v_tshirt_size       TEXT;
  v_student_id        TEXT;
  v_document_url      TEXT;
  v_document_name     TEXT;
  v_parent_name       TEXT;
  v_parent_phone      TEXT;
  v_parent_rel        TEXT;
  v_parent_age        TEXT;
  v_parent_photo      TEXT;
  v_parent_photo_path TEXT;
  v_purpose           TEXT;
  v_is_anon           BOOLEAN;
  v_attempts          INTEGER := 0;
BEGIN
  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  IF v_trx_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TRX_ID', 'message', 'Transaction ID is required.');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be greater than zero.');
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', format('Pending order "%s" not found.', v_invoice));
  END IF;

  v_order_type  := COALESCE(NULLIF(trim(v_order.order_type), ''), 'registration');
  v_gateway_env := COALESCE(NULLIF(trim(v_order.gateway_environment), ''), 'production');

  IF v_order_type NOT IN ('registration', 'donation') THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_TYPE_MISMATCH', 'message', format('Unsupported pending order type: %s', v_order_type));
  END IF;

  -- Idempotency if already promoted on pending_orders
  IF v_order.status = 'paid' AND v_order.promoted_registration_id IS NOT NULL THEN
    IF v_order_type = 'donation' THEN
      SELECT id, qr_token, token, donor_name, amount, gateway_environment
      INTO v_existing_don
      FROM public.donations
      WHERE id = v_order.promoted_registration_id
      LIMIT 1;

      RETURN jsonb_build_object(
        'success', true,
        'status', 'ALREADY_PAID',
        'order_type', 'donation',
        'registration_id', COALESCE(v_existing_don.id, v_order.promoted_registration_id),
        'donation_id', COALESCE(v_existing_don.id, v_order.promoted_registration_id),
        'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
        'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
        'message', 'Donation order already promoted idempotently.'
      );
    END IF;

    SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
           t_shirt_size, batch_name, passing_year, current_class,
           parent_photo_url, parent_photo_storage_path, gateway_environment
    INTO v_existing_reg
    FROM public.registrations_2027
    WHERE id = v_order.promoted_registration_id
    LIMIT 1;

    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_order.promoted_registration_id
    LIMIT 1;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', COALESCE(v_existing_reg.id, v_order.promoted_registration_id),
      'qr_token', v_existing_reg.qr_token,
      'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn,
      'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path,
      't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name,
      'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id,
      'guardian_qr_token', v_existing_guard.qr_token,
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Order already promoted idempotently.'
    );
  END IF;

  -- Top-level transaction_id anti-replay and same-invoice idempotency across registrations_2027
  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path, gateway_invoice_number, gateway_environment
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_reg.gateway_invoice_number IS DISTINCT FROM v_invoice THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Transaction ID already committed on a different invoice. Anti-replay check failed.'
      );
    END IF;

    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_existing_reg.id
    LIMIT 1;

    UPDATE public.pending_orders
    SET status = 'paid',
        is_deleted = FALSE,
        gateway_status = 'successful',
        payment_failure_reason = NULL,
        promoted_registration_id = v_existing_reg.id,
        promoted_guardian_id = v_existing_guard.id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', v_existing_reg.id,
      'qr_token', v_existing_reg.qr_token,
      'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn,
      'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path,
      't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name,
      'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id,
      'guardian_qr_token', v_existing_guard.qr_token,
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Transaction already verified.'
    );
  END IF;

  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path, gateway_environment
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE gateway_invoice_number = v_invoice
  LIMIT 1;

  IF FOUND THEN
    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027
    WHERE student_registration_id = v_existing_reg.id
    LIMIT 1;

    UPDATE public.pending_orders
    SET status = 'paid',
        is_deleted = FALSE,
        gateway_status = 'successful',
        payment_failure_reason = NULL,
        promoted_registration_id = v_existing_reg.id,
        promoted_guardian_id = v_existing_guard.id,
        transaction_id = COALESCE(transaction_id, v_trx_id),
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', v_existing_reg.id,
      'qr_token', v_existing_reg.qr_token,
      'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn,
      'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path,
      't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name,
      'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id,
      'guardian_qr_token', v_existing_guard.qr_token,
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Invoice already verified.'
    );
  END IF;

  -- Top-level transaction_id / invoice anti-replay across donations
  SELECT id, qr_token, token, gateway_invoice_number, gateway_environment
  INTO v_existing_don
  FROM public.donations
  WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
     OR gateway_invoice_number = v_invoice
  LIMIT 1;

  IF FOUND THEN
    IF upper(trim(COALESCE(v_existing_don.gateway_invoice_number, ''))) <> upper(v_invoice) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Transaction ID already committed on a different donation invoice.'
      );
    END IF;

    UPDATE public.pending_orders
    SET status = 'paid',
        is_deleted = FALSE,
        gateway_status = 'successful',
        payment_failure_reason = NULL,
        promoted_registration_id = v_existing_don.id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'order_type', 'donation',
      'registration_id', v_existing_don.id,
      'donation_id', v_existing_don.id,
      'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
      'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
      'message', 'Donation already verified.'
    );
  END IF;

  -- Authoritative fee computation using exact 6-argument signature
  v_category      := NULLIF(trim(COALESCE(v_order.form_data->>'category', '')), '');
  IF v_order_type = 'registration' AND v_category IS NULL THEN
    v_category := 'former';
  END IF;
  v_gender        := NULLIF(lower(trim(COALESCE(v_order.form_data->>'gender', ''))), '');
  IF v_order_type = 'registration' AND (v_gender IS NULL OR v_gender NOT IN ('male', 'female')) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_REGISTRATION_DATA',
      'message', 'Valid gender (male or female) is required.'
    );
  END IF;
  v_current_class := NULLIF(trim(COALESCE(v_order.form_data->>'currentClass', '')), '');
  v_has_parent    := COALESCE((v_order.form_data->>'hasParent')::boolean, false);
  v_don_amt       := COALESCE((v_order.fees->>'donationAmount')::numeric, 0);
  v_pay_with_chg  := CASE
    WHEN COALESCE((v_order.fees->>'gatewayCharge')::numeric, 0) > 0
      OR COALESCE((v_order.form_data->>'payWithCharge')::integer, 0) = 1 THEN 1
    ELSE 0
  END;
  v_norm_method   := public.rpc_normalize_payment_method(p_method);

  IF v_order_type = 'registration' AND v_has_parent THEN
    IF NOT public.is_guardian_eligible(v_category, v_gender, v_current_class) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'GUARDIAN_NOT_ELIGIBLE',
        'message', 'Selected category, gender, or class is not eligible for Guardian Pass.'
      );
    END IF;
  END IF;

  v_fee_eval := public.rpc_compute_expected_order_amount(
    v_order_type,
    v_category,
    v_has_parent,
    v_don_amt,
    p_method,
    v_pay_with_chg
  );

  IF COALESCE((v_fee_eval->>'valid')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', COALESCE(v_fee_eval->>'error', 'FEE_VALIDATION_FAILED'),
      'message', COALESCE(v_fee_eval->>'message', 'Unable to validate authoritative payment fees.')
    );
  END IF;

  v_expected_amt := (v_fee_eval->>'expected_total')::numeric;

  IF ABS(v_order.amount - v_expected_amt) > 0.01 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Order amount %s does not match server fee calculation %s.', v_order.amount, v_expected_amt)
    );
  END IF;

  IF p_amount < v_order.amount - 0.01 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Paid amount %s is less than expected total %s.', p_amount, v_order.amount)
    );
  END IF;

  IF p_amount > v_order.amount + 0.01 THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'AMOUNT_MISMATCH',
      'message', format('Paid amount %s exceeds expected total %s.', p_amount, v_order.amount)
    );
  END IF;

  -- Branch A: Donation Order Promotion
  IF v_order_type = 'donation' THEN
    v_year        := COALESCE(NULLIF(v_order.form_data->>'year', '')::int, 2027);
    v_full_name   := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'donorName', v_order.form_data->>'fullName', v_order.customer_name, '')), ''), 'Anonymous Donor');
    v_mobile_number := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), ''), '');
    v_email       := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'email', v_order.customer_email, '')), ''), '');
    v_purpose     := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'purpose', '')), ''), 'General Reunion Fund');
    v_is_anon     := COALESCE((v_order.form_data->>'isAnonymous')::boolean, false);
    v_don_norm_method := CASE
      WHEN v_norm_method IN ('bkash', 'nagad', 'rocket', 'card', 'bank_transfer', 'cash') THEN v_norm_method
      ELSE 'card'
    END;

    v_reg_id := COALESCE(
      NULLIF(trim(v_order.form_data->>'donationId'), ''),
      NULLIF(trim(v_order.form_data->>'registrationId'), '')
    );
    v_attempts := 0;
    WHILE v_reg_id IS NULL
       OR EXISTS (SELECT 1 FROM public.donations WHERE id = v_reg_id)
       OR (to_regclass('public.donations_2027') IS NOT NULL AND EXISTS (SELECT 1 FROM public.donations_2027 WHERE id = v_reg_id))
    LOOP
      v_attempts := v_attempts + 1;
      v_reg_id := 'DON-' || v_year || '-' || floor(1000 + random() * 9000)::int::text;
      IF v_attempts > 40 THEN
        v_reg_id := 'DON-' || v_year || '-' || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));
        EXIT;
      END IF;
    END LOOP;

    v_qr_token := COALESCE(
      NULLIF(trim(v_order.form_data->>'qrToken'), ''),
      upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6))
    );

    BEGIN
      INSERT INTO public.donations (
        id, donor_name, donor_name_bn, mobile_number, email,
        batch_name, passing_year, amount, purpose, payment_method,
        transaction_id, gateway_invoice_number, payment_status,
        donation_date, date, year, is_anonymous, token, qr_token,
        gateway_provider, gateway_environment
      ) VALUES (
        v_reg_id,
        v_full_name,
        v_order.form_data->>'donorNameBn',
        v_mobile_number,
        v_email,
        NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), ''),
        NULLIF(trim(COALESCE(v_order.form_data->>'passingYear', '')), ''),
        (v_fee_eval->>'donation_amount')::numeric,
        v_purpose,
        v_don_norm_method,
        v_trx_id,
        v_invoice,
        'paid',
        CURRENT_DATE,
        CURRENT_DATE,
        v_year,
        v_is_anon,
        v_qr_token,
        v_qr_token,
        'PAYSTATION',
        v_gateway_env
      );

      IF to_regclass('public.donations_2027') IS NOT NULL THEN
        INSERT INTO public.donations_2027 (
          id, donor_name, mobile_number, email, amount, purpose,
          payment_method, transaction_id, date, donation_date, year,
          payment_status, gateway_invoice_number, gateway_provider,
          token, qr_token, gateway_environment
        ) VALUES (
          v_reg_id,
          v_full_name,
          v_mobile_number,
          v_email,
          (v_fee_eval->>'donation_amount')::numeric,
          v_purpose,
          v_don_norm_method,
          v_trx_id,
          CURRENT_DATE,
          CURRENT_DATE,
          v_year,
          'paid',
          v_invoice,
          'PAYSTATION',
          v_qr_token,
          v_qr_token,
          v_gateway_env
        )
        ON CONFLICT (id) DO NOTHING;
      END IF;
    EXCEPTION
      WHEN unique_violation THEN
        SELECT id, qr_token, token, gateway_invoice_number, gateway_environment
        INTO v_existing_don
        FROM public.donations
        WHERE gateway_invoice_number = v_invoice
           OR upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
        LIMIT 1;
        IF FOUND AND upper(trim(COALESCE(v_existing_don.gateway_invoice_number, ''))) = upper(v_invoice) THEN
          UPDATE public.pending_orders
          SET status = 'paid',
              is_deleted = FALSE,
              gateway_status = 'successful',
              payment_failure_reason = NULL,
              promoted_registration_id = v_existing_don.id,
              transaction_id = v_trx_id,
              reconciled_at = NOW(),
              updated_at = NOW()
          WHERE invoice_number = v_invoice;

          RETURN jsonb_build_object(
            'success', true,
            'status', 'ALREADY_PAID',
            'order_type', 'donation',
            'registration_id', v_existing_don.id,
            'donation_id', v_existing_don.id,
            'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
            'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
            'message', 'Donation confirmed concurrently by another session.'
          );
        END IF;
        RETURN jsonb_build_object(
          'success', false,
          'error', 'DUPLICATE_TRANSACTION',
          'message', 'Concurrent anti-replay: donation transaction already committed.'
        );
    END;

    UPDATE public.pending_orders
    SET status = 'paid',
        is_deleted = FALSE,
        gateway_status = 'successful',
        payment_failure_reason = NULL,
        promoted_registration_id = v_reg_id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    IF to_regclass('public.financial_ledger') IS NOT NULL THEN
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE reference_id = v_trx_id) THEN
          INSERT INTO public.financial_ledger (
            staff_id, transaction_type, amount, reference_id,
            description, created_by, gross_amount, gateway_fee, net_amount, gateway_environment
          ) VALUES (
            'GATEWAY_PAYSTATION', 'DONATION_INFLOW', p_amount, v_trx_id,
            'Online Donation: ' || v_full_name || ' (' || v_reg_id || ')',
            p_verified_by, p_amount,
            (v_fee_eval->>'gateway_charge')::numeric,
            p_amount - (v_fee_eval->>'gateway_charge')::numeric,
            v_gateway_env
          );
        END IF;
      EXCEPTION WHEN OTHERS THEN NULL;
      END;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'PROMOTED',
      'order_type', 'donation',
      'registration_id', v_reg_id,
      'donation_id', v_reg_id,
      'qr_token', v_qr_token,
      'gateway_environment', v_gateway_env
    );
  END IF;

  -- Branch B: Registration Order Promotion
  v_full_name     := NULLIF(trim(COALESCE(v_order.form_data->>'fullName', v_order.customer_name, '')), '');
  v_mobile_number := NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), '');
  v_photo_url     := NULLIF(trim(COALESCE(v_order.form_data->>'photoUrl', '')), '');
  v_photo_path    := NULLIF(trim(COALESCE(v_order.form_data->>'photoStoragePath', '')), '');
  v_address       := NULLIF(trim(COALESCE(v_order.form_data->>'address', '')), '');
  v_batch_name    := NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), '');
  v_tshirt_size   := NULLIF(trim(COALESCE(v_order.form_data->>'tShirtSize', '')), '');
  v_student_id    := NULLIF(trim(COALESCE(v_order.form_data->>'studentId', '')), '');
  v_document_url  := COALESCE(NULLIF(trim(COALESCE(v_order.document_url, '')), ''), NULLIF(trim(COALESCE(v_order.form_data->>'documentUrl', '')), ''));
  v_document_name := COALESCE(NULLIF(trim(COALESCE(v_order.document_name, '')), ''), NULLIF(trim(COALESCE(v_order.form_data->>'documentName', '')), ''));

  IF v_full_name IS NULL
     OR v_mobile_number IS NULL
     OR v_photo_url IS NULL
     OR v_photo_url ILIKE '%via.placeholder.com%'
     OR v_address IS NULL
     OR v_batch_name IS NULL
     OR v_tshirt_size IS NULL
     OR (v_category = 'current' AND v_student_id IS NULL)
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'MISSING_REGISTRATION_DATA',
      'message', 'Pending order lacks complete authoritative registration fields; refusing to fabricate fallback defaults.'
    );
  END IF;

  IF v_tshirt_size NOT IN ('XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_REGISTRATION_DATA',
      'message', format('Invalid T-shirt size in pending order: %s', v_tshirt_size)
    );
  END IF;

  IF v_has_parent THEN
    v_parent_name       := NULLIF(trim(COALESCE(v_order.form_data->>'parentName', '')), '');
    v_parent_phone      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhone', '')), '');
    v_parent_rel        := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'parentRelation', '')), ''), 'Guardian');
    v_parent_age        := NULLIF(trim(COALESCE(v_order.form_data->>'parentAge', '')), '');
    v_parent_photo      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoUrl', '')), '');
    v_parent_photo_path := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoStoragePath', '')), '');

    IF v_parent_name IS NULL OR v_parent_phone IS NULL OR v_parent_photo IS NULL OR v_parent_photo ILIKE '%via.placeholder.com%' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'MISSING_GUARDIAN_DATA',
        'message', 'Guardian name, phone, and photo are required when adding a guardian.'
      );
    END IF;
  END IF;

  v_year   := COALESCE(NULLIF(v_order.form_data->>'year', '')::int, 2027);
  v_reg_id := NULLIF(trim(v_order.form_data->>'registrationId'), '');
  v_attempts := 0;
  WHILE v_reg_id IS NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE id = v_reg_id)
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(id) = upper(v_reg_id))
  LOOP
    v_attempts := v_attempts + 1;
    v_reg_id := 'PLSCF-' || v_year || '-' || (CASE WHEN v_category = 'current' THEN 'C' ELSE 'F' END) || floor(1000 + random() * 9000)::int::text;
    IF v_attempts > 40 THEN
      v_reg_id := 'PLSCF-' || v_year || '-' || (CASE WHEN v_category = 'current' THEN 'C' ELSE 'F' END) || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));
      EXIT;
    END IF;
  END LOOP;

  v_qr_token := NULLIF(trim(v_order.form_data->>'qrToken'), '');
  IF v_qr_token IS NULL
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(qr_token) = upper(v_qr_token))
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(qr_token) = upper(v_qr_token))
  THEN
    v_qr_token := public.generate_unique_participant_qr_token();
  END IF;

  v_signature := 'SIG-PAY-' || encode(sha256((v_reg_id || ':' || v_trx_id || ':' || p_amount)::bytea), 'hex');

  BEGIN
    INSERT INTO public.registrations_2027 (
      id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
      gender, blood_group, has_parent, parent_name, parent_age,
      parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path,
      parent_fee, gateway_charge, category, student_id, passing_year,
      last_class_attended, current_class, batch_name, group_or_section,
      roll_number, t_shirt_size, registration_fee, donation_amount,
      total_paid, payment_status, transaction_id, payment_method,
      gateway_invoice_number, gateway_provider, gateway_environment, registered_at,
      qr_token, is_tshirt_collected, is_manual_registration, registration_type,
      registration_approval_status, year, event_id, document_url, document_name,
      server_verification_signature, verification_timestamp, verified_by
    ) VALUES (
      v_reg_id,
      v_full_name,
      v_order.form_data->>'fullNameBn',
      v_photo_url,
      v_photo_path,
      v_mobile_number,
      COALESCE(NULLIF(trim(v_order.form_data->>'email'), ''), v_order.customer_email),
      v_address,
      v_gender,
      v_order.form_data->>'bloodGroup',
      v_has_parent,
      v_parent_name,
      v_parent_age,
      v_parent_phone,
      v_parent_rel,
      v_parent_photo,
      v_parent_photo_path,
      (v_fee_eval->>'parent_fee')::numeric,
      (v_fee_eval->>'gateway_charge')::numeric,
      v_category,
      v_student_id,
      v_order.form_data->>'passingYear',
      v_order.form_data->>'lastClassAttended',
      v_current_class,
      v_batch_name,
      v_order.form_data->>'groupOrSection',
      v_order.form_data->>'rollNumber',
      v_tshirt_size,
      (v_fee_eval->>'registration_fee')::numeric,
      (v_fee_eval->>'donation_amount')::numeric,
      p_amount,
      'paid',
      v_trx_id,
      v_norm_method,
      v_invoice,
      'PAYSTATION',
      v_gateway_env,
      NOW(),
      v_qr_token,
      false,
      false,
      'online',
      'approved',
      v_year,
      'PLSCF-2027',
      v_document_url,
      v_document_name,
      v_signature,
      NOW(),
      p_verified_by
    );

    IF v_has_parent THEN
      SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
      FROM public.guardian_registrations_2027
      WHERE student_registration_id = v_reg_id
        AND event_id = 'PLSCF-2027'
      LIMIT 1;

      IF FOUND THEN
        v_guard_id := v_existing_guard.id;
        v_guard_token := v_existing_guard.qr_token;
      ELSE
        v_guard_id := NULLIF(trim(v_order.form_data->>'guardianRegistrationId'), '');
        IF v_guard_id IS NULL
           OR upper(v_guard_id) = upper(v_reg_id)
           OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(id) = upper(v_guard_id))
           OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(id) = upper(v_guard_id))
        THEN
          v_guard_id := public.generate_unique_guardian_reg_id(v_year);
        END IF;

        v_guard_token := NULLIF(trim(v_order.form_data->>'guardianQrToken'), '');
        IF v_guard_token IS NULL
           OR upper(v_guard_token) = upper(v_qr_token)
           OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(qr_token) = upper(v_guard_token))
           OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE upper(qr_token) = upper(v_guard_token))
        THEN
          v_guard_token := public.generate_unique_participant_qr_token();
        END IF;

        INSERT INTO public.guardian_registrations_2027 (
          id, registration_id, student_registration_id, event_id, year,
          guardian_name, mobile_number, relation, guardian_phone, guardian_relation, guardian_age,
          photo_url, photo_storage_path, qr_token,
          registration_fee, guardian_fee, total_paid, payment_status, registration_approval_status,
          transaction_id, payment_method, gateway_invoice_number, gateway_provider,
          is_checked_in, gate_status, registered_at
        ) VALUES (
          v_guard_id,
          v_guard_id,
          v_reg_id,
          'PLSCF-2027',
          v_year,
          v_parent_name,
          v_parent_phone,
          v_parent_rel,
          v_parent_phone,
          v_parent_rel,
          v_parent_age,
          v_parent_photo,
          v_parent_photo_path,
          v_guard_token,
          COALESCE((v_fee_eval->>'parent_fee')::numeric, 0),
          COALESCE((v_fee_eval->>'parent_fee')::numeric, 0),
          COALESCE((v_fee_eval->>'parent_fee')::numeric, 0),
          'paid',
          'approved',
          v_trx_id,
          v_norm_method,
          v_invoice,
          'PAYSTATION',
          false,
          'NOT_ENTERED',
          NOW()
        );
      END IF;
    END IF;

  EXCEPTION
    WHEN unique_violation THEN
      SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
             t_shirt_size, batch_name, passing_year, current_class,
             parent_photo_url, parent_photo_storage_path, gateway_environment
      INTO v_existing_reg
      FROM public.registrations_2027
      WHERE gateway_invoice_number = v_invoice
      LIMIT 1;
      IF FOUND THEN
        SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
        FROM public.guardian_registrations_2027
        WHERE student_registration_id = v_existing_reg.id
        LIMIT 1;

        UPDATE public.pending_orders
        SET status = 'paid',
            is_deleted = FALSE,
            gateway_status = 'successful',
            payment_failure_reason = NULL,
            promoted_registration_id = v_existing_reg.id,
            promoted_guardian_id = v_existing_guard.id,
            transaction_id = COALESCE(transaction_id, v_trx_id),
            reconciled_at = NOW(),
            updated_at = NOW()
        WHERE invoice_number = v_invoice;

        RETURN jsonb_build_object(
          'success', true, 'status', 'ALREADY_PAID',
          'registration_id', v_existing_reg.id,
          'qr_token', v_existing_reg.qr_token,
          'full_name', v_existing_reg.full_name,
          'full_name_bn', v_existing_reg.full_name_bn,
          'photo_url', v_existing_reg.photo_url,
          'photo_storage_path', v_existing_reg.photo_storage_path,
          't_shirt_size', v_existing_reg.t_shirt_size,
          'batch_name', v_existing_reg.batch_name,
          'passing_year', v_existing_reg.passing_year,
          'current_class', v_existing_reg.current_class,
          'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
          'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
          'guardian_id', v_existing_guard.id,
          'guardian_qr_token', v_existing_guard.qr_token,
          'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
          'message', 'Registration confirmed concurrently by another session.'
        );
      END IF;

      SELECT id INTO v_existing_reg
      FROM public.registrations_2027
      WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
      LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'DUPLICATE_TRANSACTION',
          'message', 'Concurrent anti-replay: transaction committed by another session.'
        );
      END IF;

      SELECT id INTO v_existing_reg
      FROM public.registrations_2027
      WHERE payment_status = 'paid'
        AND (
          (v_category = 'current' AND v_student_id IS NOT NULL AND upper(trim(student_id)) = upper(v_student_id))
          OR (
            v_category = 'former'
            AND lower(trim(regexp_replace(full_name, '\s+', ' ', 'g'))) = lower(trim(regexp_replace(v_full_name, '\s+', ' ', 'g')))
            AND lower(trim(batch_name)) = lower(trim(v_batch_name))
            AND public.normalize_mobile_number(mobile_number) = public.normalize_mobile_number(v_mobile_number)
          )
        )
      LIMIT 1;
      IF FOUND THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'DUPLICATE_REGISTRATION',
          'existing_registration_id', v_existing_reg.id,
          'message', format('Participant "%s" already has an active paid registration (%s).', v_full_name, v_existing_reg.id)
        );
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_TRANSACTION',
        'message', 'Concurrent anti-replay: transaction committed by another session.'
      );
  END;

  UPDATE public.pending_orders
  SET status = 'paid',
      is_deleted = FALSE,
      gateway_status = 'successful',
      payment_failure_reason = NULL,
      promoted_registration_id = v_reg_id,
      promoted_guardian_id = v_guard_id,
      transaction_id = v_trx_id,
      reconciled_at = NOW(),
      updated_at = NOW()
  WHERE invoice_number = v_invoice;

  IF to_regclass('public.financial_ledger') IS NOT NULL THEN
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.financial_ledger WHERE reference_id = v_trx_id) THEN
        INSERT INTO public.financial_ledger (
          staff_id, transaction_type, amount, reference_id,
          description, created_by, gross_amount, gateway_fee, net_amount, gateway_environment
        ) VALUES (
          'GATEWAY_PAYSTATION', 'REGISTRATION_INFLOW', p_amount, v_trx_id,
          'Online Registration: ' || v_full_name || ' (' || v_reg_id || ')' ||
            CASE WHEN v_guard_id IS NOT NULL THEN ' + Guardian (' || v_guard_id || ')' ELSE '' END,
          p_verified_by, p_amount,
          (v_fee_eval->>'gateway_charge')::numeric,
          p_amount - (v_fee_eval->>'gateway_charge')::numeric,
          v_gateway_env
        );
      END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF v_student_id IS NOT NULL AND to_regclass('public.current_student_ids') IS NOT NULL THEN
    BEGIN
      UPDATE public.current_student_ids
      SET verification_status = 'USED',
          used_registration_id = v_reg_id,
          reserved_until = NULL,
          updated_at = NOW()
      WHERE upper(trim(student_id)) = upper(trim(v_student_id));
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'PROMOTED',
    'registration_id', v_reg_id,
    'qr_token', v_qr_token,
    'full_name', v_full_name,
    'full_name_bn', v_order.form_data->>'fullNameBn',
    'gender', v_gender,
    'photo_url', v_photo_url,
    'photo_storage_path', v_photo_path,
    't_shirt_size', v_tshirt_size,
    'batch_name', v_batch_name,
    'passing_year', v_order.form_data->>'passingYear',
    'current_class', v_current_class,
    'parent_photo_url', v_parent_photo,
    'parent_photo_storage_path', v_parent_photo_path,
    'document_url', v_document_url,
    'document_name', v_document_name,
    'guardian_id', v_guard_id,
    'guardian_qr_token', v_guard_token,
    'gateway_environment', v_gateway_env
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_promote_pending_order_to_registration(text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_promote_pending_order_to_registration(text, text, numeric, text, text) TO service_role;

COMMIT;
