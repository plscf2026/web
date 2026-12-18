-- ==============================================================================
-- DATABASE MIGRATION: 20270520000000_guest_batch_edit_delete_rpcs.sql
-- POLICE LINES SCHOOL & COLLEGE, FARIDPUR — GRAND REUNION 2027
-- Database-Authoritative Edit & Delete RPCs for Generated Guest Card Batches
-- Additive & Non-Destructive: preserves all existing QR tokens, serial registry
-- monotonicity (never recycles deleted serials), and audit trail history.
-- ==============================================================================

-- 1. RPC: Edit a Generated Guest Batch (updates batch metadata + card category)
CREATE OR REPLACE FUNCTION public.rpc_update_guest_card_batch(
    p_batch_id TEXT,
    p_batch_name TEXT,
    p_category TEXT,
    p_admin_id TEXT DEFAULT 'SUPER_ADMIN',
    p_admin_name TEXT DEFAULT 'Super Administrator'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_batch_id TEXT := NULLIF(trim(p_batch_id), '');
    v_batch_name TEXT := NULLIF(trim(p_batch_name), '');
    v_category TEXT := NULLIF(trim(p_category), '');
    v_admin_id TEXT := COALESCE(NULLIF(trim(public.current_admin_id()), ''), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN');
    v_admin_name TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), 'Super Administrator');
    v_existing RECORD;
    v_updated_cards INT := 0;
BEGIN
    -- Strict Admin authorization (same pattern as rpc_generate_guest_card_batch)
    IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
       AND public.current_admin_role() IS NULL
       AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'UNAUTHORIZED: Administrator login required to edit guest batches.'
        );
    END IF;

    IF v_batch_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Batch ID is required.');
    END IF;

    IF v_batch_name IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Batch Name / Note cannot be empty.');
    END IF;

    IF v_category IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Guest Category cannot be empty.');
    END IF;

    SELECT * INTO v_existing
    FROM public.guest_card_batches
    WHERE id = v_batch_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format('Guest batch "%s" was not found in the database.', v_batch_id)
        );
    END IF;

    UPDATE public.guest_card_batches
    SET batch_name = v_batch_name,
        category = v_category
    WHERE id = v_batch_id;

    IF v_existing.category IS DISTINCT FROM v_category THEN
        UPDATE public.guest_cards
        SET category = v_category,
            updated_at = NOW()
        WHERE batch_id = v_batch_id;
        GET DIAGNOSTICS v_updated_cards = ROW_COUNT;
    END IF;

    IF to_regclass('public.admin_audit_history') IS NOT NULL THEN
        INSERT INTO public.admin_audit_history (
            id,
            admin_id,
            admin_name,
            entity_type,
            entity_id,
            action,
            previous_value,
            new_value,
            reason,
            timestamp
        ) VALUES (
            'HIST-GST-' || substr(gen_random_uuid()::text, 1, 10),
            v_admin_id,
            v_admin_name,
            'GATE',
            v_batch_id,
            'GUEST_BATCH_UPDATED',
            jsonb_build_object(
                'batchName', v_existing.batch_name,
                'category', v_existing.category
            )::text,
            jsonb_build_object(
                'batchName', v_batch_name,
                'category', v_category,
                'updatedCardsCount', v_updated_cards
            )::text,
            'Edited from Generated Batches Archive',
            NOW()
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'batchId', v_batch_id,
        'batchName', v_batch_name,
        'category', v_category,
        'updatedCardsCount', v_updated_cards
    );
END;
$$;

-- 2. RPC: Delete a Generated Guest Batch & Cascade Cards Atomically
CREATE OR REPLACE FUNCTION public.rpc_delete_guest_card_batch(
    p_batch_id TEXT,
    p_admin_id TEXT DEFAULT 'SUPER_ADMIN',
    p_admin_name TEXT DEFAULT 'Super Administrator',
    p_reason TEXT DEFAULT 'Deleted from Generated Batches Archive'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
    v_batch_id TEXT := NULLIF(trim(p_batch_id), '');
    v_admin_id TEXT := COALESCE(NULLIF(trim(public.current_admin_id()), ''), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN');
    v_admin_name TEXT := COALESCE(NULLIF(trim(p_admin_name), ''), 'Super Administrator');
    v_reason TEXT := COALESCE(NULLIF(trim(p_reason), ''), 'Deleted from Generated Batches Archive');
    v_existing RECORD;
    v_total_cards INT := 0;
    v_active_cards INT := 0;
    v_gate_count INT := 0;
    v_food_count INT := 0;
BEGIN
    IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
       AND public.current_admin_role() IS NULL
       AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
    THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'UNAUTHORIZED: Administrator login required to delete guest batches.'
        );
    END IF;

    IF v_batch_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'Batch ID is required.');
    END IF;

    SELECT * INTO v_existing
    FROM public.guest_card_batches
    WHERE id = v_batch_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', format('Guest batch "%s" was not found in the database.', v_batch_id)
        );
    END IF;

    SELECT
        COUNT(*)::INT,
        COUNT(*) FILTER (WHERE status = 'ACTIVE' OR is_activated = TRUE)::INT
    INTO v_total_cards, v_active_cards
    FROM public.guest_cards
    WHERE batch_id = v_batch_id;

    SELECT COUNT(*)::INT
    INTO v_gate_count
    FROM public.guest_gate_activations gga
    JOIN public.guest_cards gc ON gc.id = gga.guest_id
    WHERE gc.batch_id = v_batch_id;

    SELECT COUNT(*)::INT
    INTO v_food_count
    FROM public.guest_food_collections gfc
    JOIN public.guest_cards gc ON gc.id = gfc.guest_id
    WHERE gc.batch_id = v_batch_id;

    -- Cascades cleanly to guest_cards, guest_gate_activations, guest_food_collections
    -- and fires trg_guest_cards_serial_delete to mark deleted serials CANCELLED (no reuse)
    DELETE FROM public.guest_card_batches
    WHERE id = v_batch_id;

    IF to_regclass('public.admin_audit_history') IS NOT NULL THEN
        INSERT INTO public.admin_audit_history (
            id,
            admin_id,
            admin_name,
            entity_type,
            entity_id,
            action,
            previous_value,
            new_value,
            reason,
            timestamp
        ) VALUES (
            'HIST-GST-' || substr(gen_random_uuid()::text, 1, 10),
            v_admin_id,
            v_admin_name,
            'GATE',
            v_batch_id,
            'GUEST_BATCH_DELETED',
            jsonb_build_object(
                'batchId', v_existing.id,
                'batchName', v_existing.batch_name,
                'batchNumber', v_existing.batch_number,
                'category', v_existing.category,
                'declaredTotalCards', v_existing.total_cards,
                'actualCardsCount', v_total_cards,
                'activeCardsCount', v_active_cards,
                'gateActivationsCount', v_gate_count,
                'foodCollectionsCount', v_food_count
            )::text,
            'DELETED',
            v_reason,
            NOW()
        );
    END IF;

    RETURN jsonb_build_object(
        'success', true,
        'batchId', v_batch_id,
        'deletedCardsCount', v_total_cards,
        'deletedActiveCardsCount', v_active_cards,
        'deletedGateCount', v_gate_count,
        'deletedFoodCount', v_food_count
    );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_update_guest_card_batch(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_guest_card_batch(TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_delete_guest_card_batch(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_delete_guest_card_batch(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

COMMENT ON FUNCTION public.rpc_update_guest_card_batch(TEXT, TEXT, TEXT, TEXT, TEXT)
IS 'Atomically updates a guest card batch name/note and category with admin auth and audit logging.';

COMMENT ON FUNCTION public.rpc_delete_guest_card_batch(TEXT, TEXT, TEXT, TEXT)
IS 'Atomically deletes a guest card batch and cascades child cards/logs while preserving global card serial monotonicity and audit history.';
