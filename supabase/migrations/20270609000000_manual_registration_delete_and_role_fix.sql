-- ============================================================================
-- Migration: 20270609000000_manual_registration_delete_and_role_fix.sql
-- Purpose:
--   1. Add authoritative public.rpc_delete_manual_registration(...) to allow
--      Super Admin to permanently delete ANY manual registration (pending /
--      unapproved, approved, or rejected) while atomically:
--        - Voiding linked VERIFIED Central Finance hand cash / bank entries
--          (finance_hand_cash_collections, finance_cash_transactions,
--          finance_bank_settlements) and recording finance_audit_logs.
--        - Removing synced records from registrations_2027 and
--          guardian_registrations_2027 plus gate/food/dress records.
--        - Releasing any reserved/used current_student_ids entry.
--        - Unlinking payment_transactions & pending_orders (preserving logs).
--        - Deleting the manual_registrations row and writing audit entries to
--          manual_registration_audit_logs & admin_audit_logs.
--   2. Fix service_role detection in manual approval/rejection RPCs and
--      rpc_delete_registration to recognize auth.role() = 'service_role'
--      (compatible with Supabase sb_secret_* keys as well as legacy JWTs).
--   3. Prevent orphaned manual_registrations & Central Finance entries when a
--      synced manual registration is deleted via rpc_delete_registration.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. DEDICATED MANUAL REGISTRATION DELETE RPC (PENDING, APPROVED, OR REJECTED)
-- ============================================================================
DROP FUNCTION IF EXISTS public.rpc_delete_manual_registration(TEXT, TEXT, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.rpc_delete_manual_registration(
  p_id TEXT,
  p_reason TEXT,
  p_admin_id TEXT DEFAULT 'SUPER_ADMIN',
  p_admin_name TEXT DEFAULT 'Super Administrator'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role     TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service     BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), NULLIF(auth.role(), ''), '') = 'service_role';
  v_is_console     BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND NULLIF(auth.role(), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_clean_id       TEXT := trim(COALESCE(p_id, ''));
  v_clean_reason   TEXT := trim(COALESCE(p_reason, ''));
  v_rec            public.manual_registrations%ROWTYPE;
  v_admin_id_safe  TEXT;
  v_admin_nm_safe  TEXT;
  v_voided_hcs     INTEGER := 0;
  v_voided_ctx     INTEGER := 0;
  v_voided_bs      INTEGER := 0;
  v_del_main       INTEGER := 0;
  v_del_guard      INTEGER := 0;
  v_guard_id       TEXT;
  v_target_ids     TEXT[];
BEGIN
  IF NOT v_is_service AND NOT v_is_console THEN
    IF v_actor_role <> 'super_admin' THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'UNAUTHORIZED',
        'message', 'Only Super Admin privileges are authorized to permanently delete manual registrations.'
      );
    END IF;
  END IF;

  IF v_clean_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_ID', 'message', 'Manual registration ID is required.');
  END IF;

  IF v_clean_reason = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'REASON_REQUIRED', 'message', 'A deletion reason is mandatory for audit logs.');
  END IF;

  SELECT * INTO v_rec
  FROM public.manual_registrations
  WHERE upper(id) = upper(v_clean_id)
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'NOT_FOUND',
      'message', format('Manual registration "%s" not found.', v_clean_id)
    );
  END IF;

  SELECT
    COALESCE(NULLIF(trim(id), ''), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN'),
    COALESCE(NULLIF(trim(full_name), ''), username, NULLIF(trim(p_admin_name), ''), 'Super Administrator')
  INTO v_admin_id_safe, v_admin_nm_safe
  FROM public.admin_accounts
  WHERE (auth.uid() IS NOT NULL AND auth_user_id = auth.uid())
     OR id = p_admin_id
  LIMIT 1;

  v_admin_id_safe := COALESCE(NULLIF(trim(v_admin_id_safe), ''), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN');
  v_admin_nm_safe := COALESCE(NULLIF(trim(v_admin_nm_safe), ''), NULLIF(trim(p_admin_name), ''), 'Super Administrator');

  -- Collect linked guardian ID (if any) before removing rows
  v_guard_id := NULLIF(trim(COALESCE(v_rec.linked_guardian_id, '')), '');
  IF v_guard_id IS NULL AND to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    SELECT id INTO v_guard_id
    FROM public.guardian_registrations_2027
    WHERE manual_registration_id = v_rec.id
    LIMIT 1;
  END IF;

  v_target_ids := ARRAY[v_rec.id];
  IF v_guard_id IS NOT NULL THEN
    v_target_ids := array_append(v_target_ids, v_guard_id);
  END IF;

  -- 1. Void any linked Central Finance Hand Cash collections & Cash Transactions
  IF to_regclass('public.finance_hand_cash_collections') IS NOT NULL THEN
    UPDATE public.finance_hand_cash_collections
    SET status = 'VOIDED',
        void_reason = format('Manual registration %s deleted by %s: %s', v_rec.id, v_admin_nm_safe, v_clean_reason),
        voided_by = v_admin_nm_safe,
        voided_at = NOW(),
        updated_at = NOW()
    WHERE status = 'VERIFIED'
      AND (
        manual_registration_id = v_rec.id
        OR (v_rec.finance_posting_key IS NOT NULL AND finance_posting_key = v_rec.finance_posting_key)
        OR upper(COALESCE(registration_id, '')) = ANY(SELECT upper(x) FROM unnest(v_target_ids) x)
      );
    GET DIAGNOSTICS v_voided_hcs = ROW_COUNT;
  END IF;

  IF to_regclass('public.finance_cash_transactions') IS NOT NULL THEN
    UPDATE public.finance_cash_transactions
    SET status = 'VOIDED',
        description = left(COALESCE(description, '') || format(' [VOIDED: Deleted %s - %s]', v_rec.id, v_clean_reason), 500),
        updated_at = NOW()
    WHERE status = 'VERIFIED'
      AND (
        manual_registration_id = v_rec.id
        OR (v_rec.finance_posting_key IS NOT NULL AND finance_posting_key = v_rec.finance_posting_key)
        OR (v_rec.finance_hand_cash_collection_id IS NOT NULL AND hand_cash_collection_id = v_rec.finance_hand_cash_collection_id)
        OR (v_rec.finance_cash_transaction_id IS NOT NULL AND id = v_rec.finance_cash_transaction_id)
      );
    GET DIAGNOSTICS v_voided_ctx = ROW_COUNT;
  END IF;

  IF to_regclass('public.finance_bank_settlements') IS NOT NULL THEN
    UPDATE public.finance_bank_settlements
    SET status = 'VOIDED',
        description = left(COALESCE(description, '') || format(' [VOIDED: Deleted %s - %s]', v_rec.id, v_clean_reason), 500),
        updated_at = NOW()
    WHERE status = 'VERIFIED'
      AND (
        manual_registration_id = v_rec.id
        OR (v_rec.finance_posting_key IS NOT NULL AND finance_posting_key = v_rec.finance_posting_key)
      );
    GET DIAGNOSTICS v_voided_bs = ROW_COUNT;
  END IF;

  IF (v_voided_hcs > 0 OR v_voided_ctx > 0 OR v_voided_bs > 0) AND to_regclass('public.finance_audit_logs') IS NOT NULL THEN
    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION',
      v_rec.id,
      'MANUAL_REGISTRATION_DELETED_VOID_FINANCE',
      jsonb_build_object(
        'manualId', v_rec.id,
        'fullName', v_rec.full_name,
        'financialAmount', v_rec.financial_amount,
        'paymentMethod', v_rec.payment_method,
        'financePostingKey', v_rec.finance_posting_key
      ),
      jsonb_build_object(
        'voidedHandCashCollections', v_voided_hcs,
        'voidedCashTransactions', v_voided_ctx,
        'voidedBankSettlements', v_voided_bs
      ),
      format('Voided linked Central Finance postings because manual registration %s was deleted. Reason: %s', v_rec.id, v_clean_reason),
      v_admin_id_safe,
      v_admin_nm_safe
    );
  END IF;

  -- 2. Unlink payment gateway / pending order audit records (preserve history)
  IF to_regclass('public.payment_transactions') IS NOT NULL THEN
    UPDATE public.payment_transactions
    SET registration_id = NULL
    WHERE upper(COALESCE(registration_id, '')) = ANY(SELECT upper(x) FROM unnest(v_target_ids) x);
  END IF;

  IF to_regclass('public.pending_orders') IS NOT NULL THEN
    UPDATE public.pending_orders
    SET manual_registration_id = NULL
    WHERE manual_registration_id = v_rec.id;
  END IF;

  -- 3. Remove synced guardian & main registration rows
  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    DELETE FROM public.guardian_registrations_2027
    WHERE manual_registration_id = v_rec.id
       OR (v_guard_id IS NOT NULL AND id = v_guard_id);
    GET DIAGNOSTICS v_del_guard = ROW_COUNT;
  END IF;

  IF to_regclass('public.registrations_2027') IS NOT NULL THEN
    DELETE FROM public.registrations_2027
    WHERE upper(id) = upper(v_rec.id);
    GET DIAGNOSTICS v_del_main = ROW_COUNT;
  END IF;

  -- 4. Clean up distribution / gate event rows
  IF to_regclass('public.food_distributions') IS NOT NULL THEN
    DELETE FROM public.food_distributions WHERE upper(registration_id) = ANY(SELECT upper(x) FROM unnest(v_target_ids) x);
  END IF;
  IF to_regclass('public.dress_distributions') IS NOT NULL THEN
    DELETE FROM public.dress_distributions WHERE upper(registration_id) = ANY(SELECT upper(x) FROM unnest(v_target_ids) x);
  END IF;
  IF to_regclass('public.gate_events') IS NOT NULL THEN
    DELETE FROM public.gate_events WHERE upper(registration_id) = ANY(SELECT upper(x) FROM unnest(v_target_ids) x);
  END IF;

  -- 5. Release student_id if present
  IF v_rec.student_id IS NOT NULL AND trim(v_rec.student_id) <> '' AND to_regclass('public.current_student_ids') IS NOT NULL THEN
    UPDATE public.current_student_ids
    SET verification_status = 'AVAILABLE',
        reserved_until = NULL,
        updated_at = NOW()
    WHERE upper(trim(student_id)) = upper(trim(v_rec.student_id));
  END IF;

  -- 6. Audit logs BEFORE deleting manual row (strip giant base64 blobs)
  IF to_regclass('public.manual_registration_audit_logs') IS NOT NULL THEN
    INSERT INTO public.manual_registration_audit_logs (
      registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data
    ) VALUES (
      v_rec.id,
      v_admin_id_safe,
      v_admin_nm_safe,
      COALESCE(NULLIF(v_actor_role, ''), 'super_admin'),
      'DELETE_MANUAL_REGISTRATION',
      format(
        'Permanently deleted manual registration %s (%s, regStatus=%s, finStatus=%s, amount=%s). Main deleted=%s, Guardian deleted=%s, Voided HCS=%s, Voided CTX=%s, Voided BS=%s. Reason: %s',
        v_rec.id, v_rec.full_name, COALESCE(v_rec.registration_approval_status, 'pending'),
        COALESCE(v_rec.financial_approval_status, 'none'), COALESCE(v_rec.financial_amount, 0),
        v_del_main, v_del_guard, v_voided_hcs, v_voided_ctx, v_voided_bs, v_clean_reason
      ),
      (to_jsonb(v_rec) - 'document_url'),
      jsonb_build_object(
        'deletedMainRows', v_del_main,
        'deletedGuardianRows', v_del_guard,
        'voidedHandCashCollections', v_voided_hcs,
        'voidedCashTransactions', v_voided_ctx,
        'voidedBankSettlements', v_voided_bs,
        'reason', v_clean_reason
      )
    );
  END IF;

  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    INSERT INTO public.admin_audit_logs (
      admin_id, admin_username, admin_role, action, target_type, target_id, details
    ) VALUES (
      v_admin_id_safe,
      v_admin_nm_safe,
      COALESCE(NULLIF(v_actor_role, ''), 'super_admin'),
      'DELETE_MANUAL_REGISTRATION',
      'manual_registrations',
      v_rec.id,
      format('Deleted manual registration %s (%s). Reason: %s. Main=%s, VoidedFinance(HCS=%s,CTX=%s,BS=%s).',
        v_rec.id, v_rec.full_name, v_clean_reason, v_del_main, v_voided_hcs, v_voided_ctx, v_voided_bs)
    );
  END IF;

  -- 7. Delete from manual_registrations
  DELETE FROM public.manual_registrations WHERE id = v_rec.id;

  RETURN jsonb_build_object(
    'success', true,
    'deleted', true,
    'id', v_rec.id,
    'deleted_main_rows', v_del_main,
    'deleted_guardian_rows', v_del_guard,
    'voided_hand_cash_collections', v_voided_hcs,
    'voided_cash_transactions', v_voided_ctx,
    'voided_bank_settlements', v_voided_bs,
    'message', format('Manual registration %s permanently deleted.', v_rec.id)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_delete_manual_registration(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_delete_manual_registration(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 2. FIX service_role CHECK (auth.role()) IN MANUAL APPROVAL / REJECT RPCs
--    AND PREVENT ORPHANS IN rpc_delete_registration
-- ============================================================================
DO $$
DECLARE
  v_fn_name TEXT;
  v_def     TEXT;
  v_new_def TEXT;
  v_old_svc TEXT := 'COALESCE(NULLIF(current_setting(''request.jwt.claim.role'', true), ''''), '''') = ''service_role''';
  v_new_svc TEXT := 'COALESCE(NULLIF(current_setting(''request.jwt.claim.role'', true), ''''), NULLIF(auth.role(), ''''), '''') = ''service_role''';
  v_old_con TEXT := '(auth.uid() IS NULL AND NULLIF(current_setting(''request.jwt.claim.role'', true), '''') IS NULL AND session_user IN (''postgres'', ''supabase_admin''))';
  v_new_con TEXT := '(auth.uid() IS NULL AND NULLIF(current_setting(''request.jwt.claim.role'', true), '''') IS NULL AND NULLIF(auth.role(), '''') IS NULL AND session_user IN (''postgres'', ''supabase_admin''))';
BEGIN
  FOREACH v_fn_name IN ARRAY ARRAY[
    'rpc_approve_manual_registration',
    'rpc_approve_manual_financial',
    'rpc_reject_manual_registration',
    'rpc_reject_manual_financial'
  ]
  LOOP
    SELECT pg_get_functiondef(p.oid)
    INTO v_def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = v_fn_name
    LIMIT 1;

    IF v_def IS NOT NULL AND position(v_old_svc IN v_def) > 0 THEN
      v_new_def := replace(v_def, v_old_svc, v_new_svc);
      v_new_def := replace(v_new_def, v_old_con, v_new_con);
      EXECUTE v_new_def;
    END IF;
  END LOOP;
END $$;

-- Update rpc_delete_registration so deleting a synced manual registration from All Bookings
-- also cleans up manual_registrations & voids linked Central Finance entries cleanly,
-- and recognizes auth.role() = 'service_role'.
CREATE OR REPLACE FUNCTION public.rpc_delete_registration(
  p_reg_id TEXT,
  p_reason TEXT DEFAULT '',
  p_admin_id TEXT DEFAULT 'SUPER_ADMIN',
  p_admin_name TEXT DEFAULT 'Administrator'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_found        BOOLEAN := false;
  v_is_service   BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), NULLIF(auth.role(), ''), '') = 'service_role';
  v_is_console   BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND NULLIF(auth.role(), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_actor_role   TEXT := COALESCE(public.current_admin_role(), '');
  v_student_id   TEXT := NULL;
  v_full_name    TEXT := '';
  v_deleted_count INTEGER := 0;
  v_manual_rec   RECORD;
  v_manual_res   JSONB := NULL;
BEGIN
  IF NOT v_is_service
     AND v_actor_role NOT IN ('super_admin', 'admin')
     AND NOT v_is_console
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Super Admin or Admin privileges required to delete registrations.');
  END IF;

  IF p_reg_id IS NULL OR trim(p_reg_id) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_ID', 'message', 'Registration ID is required');
  END IF;

  -- If this ID exists in manual_registrations and caller is super_admin / service / console,
  -- cascade cleanly via rpc_delete_manual_registration so Central Finance postings are voided too.
  IF to_regclass('public.manual_registrations') IS NOT NULL THEN
    SELECT id, full_name INTO v_manual_rec
    FROM public.manual_registrations
    WHERE upper(id) = upper(trim(p_reg_id))
    LIMIT 1;

    IF FOUND AND (v_is_service OR v_is_console OR v_actor_role = 'super_admin') THEN
      v_manual_res := public.rpc_delete_manual_registration(
        v_manual_rec.id,
        COALESCE(NULLIF(trim(p_reason), ''), 'Deleted from All Bookings'),
        p_admin_id,
        p_admin_name
      );
      IF COALESCE((v_manual_res->>'success')::boolean, false) IS TRUE THEN
        RETURN jsonb_build_object(
          'success', true,
          'deleted', true,
          'registration_id', p_reg_id,
          'manual_cleanup', v_manual_res,
          'message', 'Registration and linked manual/finance entries deleted and audit logged'
        );
      END IF;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'registrations_2027') THEN
    SELECT student_id, full_name INTO v_student_id, v_full_name
    FROM public.registrations_2027
    WHERE id = p_reg_id;

    IF FOUND THEN
      v_found := true;
      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'payment_transactions') THEN
        UPDATE public.payment_transactions SET registration_id = NULL WHERE registration_id = p_reg_id;
      END IF;
      DELETE FROM public.registrations_2027 WHERE id = p_reg_id;
      GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'registrations_2026') THEN
    IF NOT v_found THEN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'registrations_2026' AND column_name = 'student_id'
      ) THEN
        EXECUTE 'SELECT student_id, full_name FROM public.registrations_2026 WHERE id = $1'
        INTO v_student_id, v_full_name
        USING p_reg_id;
        IF v_full_name IS NOT NULL THEN
          v_found := true;
        END IF;
      ELSE
        SELECT full_name INTO v_full_name
        FROM public.registrations_2026
        WHERE id = p_reg_id;
        IF FOUND THEN
          v_found := true;
        END IF;
      END IF;
    END IF;
    DELETE FROM public.registrations_2026 WHERE id = p_reg_id;
  END IF;

  IF v_student_id IS NOT NULL AND trim(v_student_id) <> '' THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'current_student_ids') THEN
      UPDATE public.current_student_ids
      SET verification_status = 'AVAILABLE',
          reserved_until = NULL,
          updated_at = NOW()
      WHERE upper(trim(student_id)) = upper(trim(v_student_id));
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'food_distributions') THEN
    DELETE FROM public.food_distributions WHERE registration_id = p_reg_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'dress_distributions') THEN
    DELETE FROM public.dress_distributions WHERE registration_id = p_reg_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'gate_events') THEN
    DELETE FROM public.gate_events WHERE registration_id = p_reg_id;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'admin_audit_logs') THEN
    INSERT INTO public.admin_audit_logs (
      admin_id, admin_username, admin_role, action, target_type, target_id, details
    ) VALUES (
      COALESCE(public.current_admin_id(), p_admin_id, 'SUPER_ADMIN'),
      COALESCE(p_admin_name, 'Administrator'),
      COALESCE(NULLIF(v_actor_role, ''), 'admin'),
      'DELETE_REGISTRATION',
      'registrations_2027',
      p_reg_id,
      'Deleted registration (' || COALESCE(NULLIF(v_full_name, ''), p_reg_id) || '). Reason: ' || COALESCE(NULLIF(p_reason, ''), 'Admin removal')
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'deleted', v_found,
    'registration_id', p_reg_id,
    'message', CASE WHEN v_found THEN 'Registration permanently deleted and audit logged' ELSE 'Record cleaned up successfully' END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_delete_registration(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_delete_registration(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

COMMIT;
