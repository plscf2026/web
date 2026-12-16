-- ============================================================================
-- MIGRATION: 20270517000000_fix_pending_soft_delete_deduplication.sql
-- PURPOSE:
--   1. Enforce at most ONE active Deleted / Trash entry per registration/member
--      (`uq_pending_orders_single_active_trash_member`) at the PostgreSQL level.
--   2. Make `rpc_admin_soft_delete_pending_order` member-scoped and idempotent:
--      - Soft-deleting a grouped pending member safely moves ALL unpaid,
--        non-promoted, non-paid, non-active-processing (<15m) retry attempts
--        for that member/registration into Trash as 1 single grouped Trash row,
--        so older retry attempts do not re-appear in Pending Payments.
--      - Repeated/concurrent soft-delete requests return idempotent success
--        without duplicating Trash entries or audit log rows.
--      - Preserves all strict payment safety gates (blocks if ANY sibling has
--        status='paid', promoted_registration_id, transaction_id, or <15m processing).
--   3. Make `rpc_admin_restore_pending_order` restore all soft-deleted attempts
--      for that member cleanly.
--   4. Update `rpc_admin_list_pending_bookings` to group Deleted / Trash rows
--      by member_key (counting deleted attempts accurately) while keeping
--      historical records and audit logs intact.
--
-- SAFETY & ROLLBACK:
--   - Strictly additive & zero data deletion (historical rows & audit logs preserved).
--   - Zero changes to PayStation checkout, IPN, or payment promotion RPCs.
--   - Rollback: re-apply `20270504000000` delete/restore functions + `20270516000000`
--     list function, and `DROP INDEX IF EXISTS uq_pending_orders_single_active_trash_member`.
-- ============================================================================

BEGIN;

-- 1. Additive column to mark secondary retry attempts covered by a single member Trash entry
ALTER TABLE public.pending_orders
  ADD COLUMN IF NOT EXISTS is_trash_superseded BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. Immutable canonical member key helper matching list grouping + order_type isolation
CREATE OR REPLACE FUNCTION public.fn_pending_member_key(
  p_order_type     TEXT,
  p_form_data      JSONB,
  p_customer_phone TEXT,
  p_customer_name  TEXT,
  p_invoice_number TEXT
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  SELECT COALESCE(NULLIF(trim(p_order_type), ''), 'registration') || ':' ||
    CASE
      WHEN COALESCE(p_form_data->>'category', 'former') = 'current'
        AND NULLIF(upper(trim(COALESCE(p_form_data->>'studentId', ''))), '') IS NOT NULL
        THEN 'CUR:' || upper(trim(p_form_data->>'studentId'))
      WHEN NULLIF(public.normalize_mobile_number(COALESCE(NULLIF(trim(p_form_data->>'mobileNumber'), ''), p_customer_phone, '')), '') IS NOT NULL
        AND NULLIF(lower(trim(regexp_replace(COALESCE(NULLIF(trim(p_form_data->>'fullName'), ''), p_customer_name, ''), '\s+', ' ', 'g'))), '') IS NOT NULL
        THEN 'FRM:' || public.normalize_mobile_number(COALESCE(NULLIF(trim(p_form_data->>'mobileNumber'), ''), p_customer_phone, ''))
             || ':' || lower(trim(regexp_replace(COALESCE(NULLIF(trim(p_form_data->>'fullName'), ''), p_customer_name, ''), '\s+', ' ', 'g')))
      ELSE COALESCE(NULLIF(trim(p_form_data->>'registrationId'), ''), p_invoice_number)
    END;
$$;

-- 3. Non-destructive backfill: mark duplicate historical soft-deleted attempts as superseded
--    (retaining the newest deleted row per member as the single primary Trash entry)
WITH ranked_deleted AS (
  SELECT
    invoice_number,
    ROW_NUMBER() OVER (
      PARTITION BY public.fn_pending_member_key(order_type, form_data, customer_phone, customer_name, invoice_number)
      ORDER BY deleted_at DESC NULLS LAST, created_at DESC, invoice_number DESC
    ) AS rn
  FROM public.pending_orders
  WHERE COALESCE(is_deleted, FALSE) = TRUE
)
UPDATE public.pending_orders po
SET is_trash_superseded = TRUE
FROM ranked_deleted rd
WHERE po.invoice_number = rd.invoice_number
  AND rd.rn > 1
  AND COALESCE(po.is_trash_superseded, FALSE) = FALSE;

-- Also collapse duplicates sharing the same registrationId if names differed across retries
WITH ranked_deleted_by_reg AS (
  SELECT
    invoice_number,
    ROW_NUMBER() OVER (
      PARTITION BY trim(form_data->>'registrationId')
      ORDER BY deleted_at DESC NULLS LAST, created_at DESC, invoice_number DESC
    ) AS rn
  FROM public.pending_orders
  WHERE COALESCE(is_deleted, FALSE) = TRUE
    AND COALESCE(is_trash_superseded, FALSE) = FALSE
    AND NULLIF(trim(COALESCE(form_data->>'registrationId', '')), '') IS NOT NULL
)
UPDATE public.pending_orders po
SET is_trash_superseded = TRUE
FROM ranked_deleted_by_reg rdr
WHERE po.invoice_number = rdr.invoice_number
  AND rdr.rn > 1;

-- 4. Database-level safeguard: max ONE active primary Trash row per member
CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_orders_single_active_trash_member
  ON public.pending_orders (
    public.fn_pending_member_key(order_type, form_data, customer_phone, customer_name, invoice_number)
  )
  WHERE COALESCE(is_deleted, FALSE) = TRUE AND COALESCE(is_trash_superseded, FALSE) = FALSE;

-- 5. Update rpc_admin_soft_delete_pending_order (idempotent + safe member-level soft delete)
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
  v_caller_role           TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role            TEXT := public.current_admin_role();
  v_invoice               TEXT := trim(COALESCE(p_invoice_number, ''));
  v_reason                TEXT := trim(COALESCE(p_reason, ''));
  v_order                 RECORD;
  v_updated               RECORD;
  v_admin_actor           TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), public.current_admin_id(), 'Super Admin');
  v_eff_checked_at        TIMESTAMPTZ;
  v_eff_gw_status         TEXT;
  v_eff_trx_id            TEXT;
  v_member_key            TEXT;
  v_reg_id                TEXT;
  v_existing_trash_inv    TEXT;
  v_sibling               RECORD;
  v_active_sibling_count  INTEGER := 0;
  v_affected_invoices     JSONB := '[]'::jsonb;
  v_superseded_count      INTEGER := 0;
  v_now                   TIMESTAMPTZ := NOW();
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

  v_member_key := public.fn_pending_member_key(
    v_order.order_type,
    v_order.form_data,
    v_order.customer_phone,
    v_order.customer_name,
    v_order.invoice_number
  );
  v_reg_id := NULLIF(trim(COALESCE(v_order.form_data->>'registrationId', '')), '');

  -- Serialize concurrent delete/restore operations for the same member
  PERFORM pg_advisory_xact_lock(hashtext('pending_trash:' || v_member_key));

  -- Lock all related attempts for this member/registration & verify safety across all siblings
  FOR v_sibling IN
    SELECT *
    FROM public.pending_orders po
    WHERE po.invoice_number = v_invoice
       OR public.fn_pending_member_key(po.order_type, po.form_data, po.customer_phone, po.customer_name, po.invoice_number) = v_member_key
       OR (v_reg_id IS NOT NULL AND NULLIF(trim(COALESCE(po.form_data->>'registrationId', '')), '') = v_reg_id)
    ORDER BY po.created_at DESC
    FOR UPDATE
  LOOP
    -- Critical Payment Safety Gate 1: Never delete if target or any sibling is paid/promoted
    IF v_sibling.status = 'paid' OR v_sibling.promoted_registration_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'CANNOT_DELETE_PAID_BOOKING',
        'message', format('Invoice %s is already confirmed paid. Deletion is strictly blocked.', v_sibling.invoice_number)
      );
    END IF;

    IF EXISTS (SELECT 1 FROM public.registrations_2027 r WHERE r.gateway_invoice_number = v_sibling.invoice_number)
       OR EXISTS (SELECT 1 FROM public.donations d WHERE d.gateway_invoice_number = v_sibling.invoice_number)
    THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'CANNOT_DELETE_PROMOTED_BOOKING',
        'message', format('Invoice %s is linked to a finalized record and cannot be deleted.', v_sibling.invoice_number)
      );
    END IF;

    -- Critical Payment Safety Gate 2: Never delete if any sibling holds a transaction ID
    IF NULLIF(trim(COALESCE(v_sibling.transaction_id, '')), '') IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'CANNOT_DELETE_WITH_TRANSACTION_ID',
        'message', format('Transaction ID "%s" exists on invoice %s. Verify and promote instead of deleting.', v_sibling.transaction_id, v_sibling.invoice_number)
      );
    END IF;

    IF lower(trim(COALESCE(v_sibling.gateway_status, ''))) IN ('success', 'successful', 'paid', 'completed', 'captured') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'CANNOT_DELETE_GATEWAY_PAID',
        'message', format('PayStation reports invoice %s as successful. Finalize instead of deleting.', v_sibling.invoice_number)
      );
    END IF;

    -- Block if an active sibling checkout is still inside the 15-minute processing settlement window
    IF COALESCE(v_sibling.is_deleted, FALSE) = FALSE
       AND v_sibling.invoice_number <> v_invoice
       AND COALESCE(lower(trim(v_sibling.gateway_status)), 'processing') = 'processing'
       AND v_sibling.created_at > NOW() - INTERVAL '15 minutes'
    THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'PAYMENT_PROCESSING_WAIT_REQUIRED',
        'message', format('Another attempt (%s) is still within the 15-minute gateway settlement window. Wait before deleting.', v_sibling.invoice_number)
      );
    END IF;

    IF COALESCE(v_sibling.is_deleted, FALSE) = FALSE THEN
      v_active_sibling_count := v_active_sibling_count + 1;
    END IF;
  END LOOP;

  -- Idempotent short-circuit: target & all member siblings are already soft-deleted
  IF COALESCE(v_order.is_deleted, FALSE) = TRUE AND v_active_sibling_count = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'idempotent', true,
      'already_deleted', true,
      'invoice_number', v_order.invoice_number,
      'deleted_at', v_order.deleted_at,
      'deleted_by', v_order.deleted_by,
      'deleted_count', 0,
      'message', 'Booking is already in Deleted / Trash (no duplicate created).'
    );
  END IF;

  -- Verify Safety Gates 2 & 3 on target invoice when target itself is active
  IF COALESCE(v_order.is_deleted, FALSE) = FALSE THEN
    v_eff_trx_id := COALESCE(NULLIF(trim(p_gateway_trx_id), ''), NULLIF(trim(v_order.transaction_id), ''));
    IF v_eff_trx_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'CANNOT_DELETE_WITH_TRANSACTION_ID',
        'message', format('Transaction ID "%s" exists on this invoice. Verify and promote instead of deleting.', v_eff_trx_id)
      );
    END IF;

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
  END IF;

  -- Check if a primary Trash entry already exists for this member_key (e.g. partial historical trash)
  SELECT po.invoice_number INTO v_existing_trash_inv
  FROM public.pending_orders po
  WHERE COALESCE(po.is_deleted, FALSE) = TRUE
    AND COALESCE(po.is_trash_superseded, FALSE) = FALSE
    AND (
      public.fn_pending_member_key(po.order_type, po.form_data, po.customer_phone, po.customer_name, po.invoice_number) = v_member_key
      OR (v_reg_id IS NOT NULL AND NULLIF(trim(COALESCE(po.form_data->>'registrationId', '')), '') = v_reg_id)
    )
  ORDER BY po.deleted_at DESC NULLS LAST, po.created_at DESC
  LIMIT 1;

  -- Soft-delete all active unpaid attempts for this member atomically while maintaining max 1 primary Trash entry
  WITH target_rows AS (
    SELECT po.invoice_number
    FROM public.pending_orders po
    WHERE COALESCE(po.is_deleted, FALSE) = FALSE
      AND po.status <> 'paid'
      AND po.promoted_registration_id IS NULL
      AND (
        po.invoice_number = v_invoice
        OR public.fn_pending_member_key(po.order_type, po.form_data, po.customer_phone, po.customer_name, po.invoice_number) = v_member_key
        OR (v_reg_id IS NOT NULL AND NULLIF(trim(COALESCE(po.form_data->>'registrationId', '')), '') = v_reg_id)
      )
  ),
  do_update AS (
    UPDATE public.pending_orders po
    SET is_deleted          = TRUE,
        is_trash_superseded = CASE
                                WHEN v_existing_trash_inv IS NOT NULL THEN TRUE
                                WHEN po.invoice_number = v_invoice THEN FALSE
                                ELSE TRUE
                              END,
        deleted_at          = v_now,
        deleted_by          = v_admin_actor,
        deletion_reason     = v_reason,
        updated_by          = v_admin_actor,
        updated_at          = v_now
    FROM target_rows tr
    WHERE po.invoice_number = tr.invoice_number
    RETURNING po.invoice_number, po.is_trash_superseded
  )
  SELECT
    COALESCE(jsonb_agg(du.invoice_number ORDER BY du.invoice_number), '[]'::jsonb),
    COUNT(*)::int
  INTO v_affected_invoices, v_superseded_count
  FROM do_update du;

  SELECT * INTO v_updated
  FROM public.pending_orders
  WHERE invoice_number = COALESCE(v_existing_trash_inv, v_invoice);

  IF v_superseded_count > 0 AND to_regclass('public.admin_audit_logs') IS NOT NULL THEN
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
          'primary_trash_invoice', COALESCE(v_existing_trash_inv, v_invoice),
          'affected_invoices', v_affected_invoices,
          'deleted_attempts_count', v_superseded_count,
          'registration_id', v_order.form_data->>'registrationId',
          'customer_name', v_order.customer_name,
          'customer_phone', v_order.customer_phone,
          'amount', v_order.amount,
          'gateway_status', COALESCE(v_eff_gw_status, v_order.gateway_status),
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
    'idempotent', false,
    'already_deleted', false,
    'invoice_number', v_updated.invoice_number,
    'deleted_count', v_superseded_count,
    'affected_invoices', v_affected_invoices,
    'deleted_at', v_updated.deleted_at,
    'deleted_by', v_updated.deleted_by
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_soft_delete_pending_order(text, text, text, text, timestamptz, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_soft_delete_pending_order(text, text, text, text, timestamptz, text, text) TO authenticated, service_role;

-- 6. Update rpc_admin_restore_pending_order to restore all soft-deleted attempts of the member cleanly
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
  v_caller_role       TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '');
  v_admin_role        TEXT := public.current_admin_role();
  v_invoice           TEXT := trim(COALESCE(p_invoice_number, ''));
  v_order             RECORD;
  v_updated           RECORD;
  v_admin_actor       TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), public.current_admin_id(), 'Super Admin');
  v_reason            TEXT := COALESCE(NULLIF(trim(p_reason), ''), 'Restored by Super Admin');
  v_member_key        TEXT;
  v_reg_id            TEXT;
  v_restored_invoices JSONB := '[]'::jsonb;
  v_restored_count    INTEGER := 0;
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

  v_member_key := public.fn_pending_member_key(
    v_order.order_type,
    v_order.form_data,
    v_order.customer_phone,
    v_order.customer_name,
    v_order.invoice_number
  );
  v_reg_id := NULLIF(trim(COALESCE(v_order.form_data->>'registrationId', '')), '');

  PERFORM pg_advisory_xact_lock(hashtext('pending_trash:' || v_member_key));

  WITH restored_rows AS (
    UPDATE public.pending_orders po
    SET is_deleted          = FALSE,
        is_trash_superseded = FALSE,
        restored_at         = NOW(),
        restored_by         = v_admin_actor,
        updated_by          = v_admin_actor,
        updated_at          = NOW()
    WHERE COALESCE(po.is_deleted, FALSE) = TRUE
      AND (
        po.invoice_number = v_invoice
        OR public.fn_pending_member_key(po.order_type, po.form_data, po.customer_phone, po.customer_name, po.invoice_number) = v_member_key
        OR (v_reg_id IS NOT NULL AND NULLIF(trim(COALESCE(po.form_data->>'registrationId', '')), '') = v_reg_id)
      )
    RETURNING po.invoice_number
  )
  SELECT
    COALESCE(jsonb_agg(rr.invoice_number ORDER BY rr.invoice_number), '[]'::jsonb),
    COUNT(*)::int
  INTO v_restored_invoices, v_restored_count
  FROM restored_rows rr;

  IF v_restored_count = 0 THEN
    RETURN jsonb_build_object(
      'success', true,
      'idempotent', true,
      'already_restored', true,
      'invoice_number', v_invoice,
      'restored_count', 0,
      'message', 'Pending booking is already active.'
    );
  END IF;

  SELECT * INTO v_updated
  FROM public.pending_orders
  WHERE invoice_number = v_invoice;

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
          'restored_invoices', v_restored_invoices,
          'restored_count', v_restored_count,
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
    'idempotent', false,
    'invoice_number', v_updated.invoice_number,
    'restored_count', v_restored_count,
    'restored_invoices', v_restored_invoices,
    'restored_at', v_updated.restored_at,
    'restored_by', v_updated.restored_by
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_admin_restore_pending_order(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_restore_pending_order(text, text, text, text) TO authenticated, service_role;

-- 7. Update rpc_admin_list_pending_bookings so Deleted / Trash is deduplicated per member
--    and reports accurate deleted attempt counts without double-counting Trash entries.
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
      public.fn_pending_member_key(so.order_type, so.form_data, so.customer_phone, so.customer_name, so.invoice_number) AS member_key,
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
      COALESCE(ub.is_deleted, FALSE) AS is_deleted_bucket,
      COUNT(*)::int AS attempt_count,
      COALESCE(jsonb_agg(ub.invoice_number ORDER BY ub.created_at DESC), '[]'::jsonb) AS member_invoices
    FROM unpaid_base ub
    GROUP BY ub.member_key, COALESCE(ub.is_deleted, FALSE)
  ),
  annotated AS MATERIALIZED (
    SELECT
      ub.*,
      CASE
        WHEN COALESCE(ub.is_deleted, FALSE) = TRUE THEN
          ROW_NUMBER() OVER (
            PARTITION BY ub.member_key, COALESCE(ub.is_deleted, FALSE)
            ORDER BY COALESCE(ub.is_trash_superseded, FALSE) ASC, ub.deleted_at DESC NULLS LAST, ub.created_at DESC
          )
        WHEN ub.paid_match_json IS NULL THEN
          ROW_NUMBER() OVER (
            PARTITION BY ub.member_key, (ub.paid_match_json IS NULL), COALESCE(ub.is_deleted, FALSE)
            ORDER BY ub.created_at DESC
          )
        ELSE 1
      END AS member_rn,
      COALESCE(ma.attempt_count, 1) AS attempt_count,
      COALESCE(ma.member_invoices, '[]'::jsonb) AS member_invoices
    FROM unpaid_base ub
    LEFT JOIN member_attempts ma
      ON ma.member_key = ub.member_key
     AND ma.is_deleted_bucket = COALESCE(ub.is_deleted, FALSE)
  ),
  counts_summary AS (
    SELECT
      (SELECT COUNT(*)::int FROM annotated a WHERE a.paid_match_json IS NULL AND COALESCE(a.is_deleted, FALSE) = FALSE AND a.member_rn = 1) AS active_unpaid,
      (SELECT COUNT(*)::int FROM annotated a WHERE a.paid_match_json IS NULL AND COALESCE(a.is_deleted, FALSE) = FALSE AND a.member_rn = 1 AND a.effective_outcome = 'pending') AS pending_cnt,
      (SELECT COUNT(*)::int FROM annotated a WHERE a.paid_match_json IS NULL AND COALESCE(a.is_deleted, FALSE) = FALSE AND a.member_rn = 1 AND a.effective_outcome IN ('failed', 'cancelled', 'expired')) AS failed_cnt,
      (SELECT COUNT(*)::int FROM annotated a WHERE COALESCE(a.is_deleted, FALSE) = TRUE AND COALESCE(a.is_trash_superseded, FALSE) = FALSE AND a.member_rn = 1) AS deleted_cnt,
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
          AND COALESCE(a.is_deleted, FALSE) = TRUE
          AND COALESCE(a.is_trash_superseded, FALSE) = FALSE
          AND a.member_rn = 1)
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

COMMIT;
