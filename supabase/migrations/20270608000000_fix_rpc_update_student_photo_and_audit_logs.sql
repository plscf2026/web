-- ============================================================================
-- MIGRATION: 20270608000000_fix_rpc_update_student_photo_and_audit_logs.sql
-- PURPOSE:
--   Fix `public.rpc_update_student_photo` failing with `23502`
--   (`null value in column "target_type" of relation "admin_audit_logs"`)
--   when changing a student's photo in Admin Dashboard -> All Bookings Database.
--   Also sync `manual_registrations` if present and guard audit insertion so
--   audit schema variations never abort a valid photo update.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_update_student_photo(
  p_registration_id text,
  p_storage_path text,
  p_photo_url text,
  p_admin_name text DEFAULT 'Admin'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_clean_id   TEXT := trim(COALESCE(p_registration_id, ''));
  v_clean_url  TEXT := NULLIF(trim(COALESCE(p_photo_url, '')), '');
  v_clean_path TEXT := NULLIF(trim(COALESCE(p_storage_path, '')), '');
  v_admin_name TEXT := COALESCE(NULLIF(trim(COALESCE(p_admin_name, '')), ''), 'Admin');
  v_reg        RECORD;
  v_old_path   TEXT;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND public.current_admin_role() IS NULL
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNAUTHORIZED',
      'message', 'Administrator authorization required to update student photos.'
    );
  END IF;

  IF v_clean_id = '' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_ID',
      'message', 'Registration ID is required.'
    );
  END IF;

  IF v_clean_url IS NOT NULL AND (v_clean_url ILIKE '%via.placeholder.com%' OR v_clean_url ~* '^\s*javascript:') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'INVALID_PHOTO_URL',
      'message', 'Invalid photo URL provided.'
    );
  END IF;

  SELECT * INTO v_reg
  FROM public.registrations_2027
  WHERE id = v_clean_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REGISTRATION_NOT_FOUND',
      'message', format('Registration "%s" was not found.', v_clean_id)
    );
  END IF;

  v_old_path := v_reg.photo_storage_path;

  UPDATE public.registrations_2027
  SET
    photo_storage_path = v_clean_path,
    photo_url          = COALESCE(v_clean_url, photo_url),
    photo_updated_at   = NOW(),
    photo_updated_by   = v_admin_name
  WHERE id = v_clean_id;

  IF to_regclass('public.manual_registrations') IS NOT NULL THEN
    BEGIN
      UPDATE public.manual_registrations
      SET
        photo_storage_path = v_clean_path,
        photo_url          = COALESCE(v_clean_url, photo_url),
        updated_at         = NOW()
      WHERE id = v_clean_id;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.admin_audit_logs (
        id,
        admin_id,
        admin_username,
        admin_role,
        action,
        target_type,
        target_id,
        details,
        checksum,
        created_at
      ) VALUES (
        'AUD-PHT-' || FLOOR(EXTRACT(EPOCH FROM NOW())) || '-' || SUBSTRING(MD5(RANDOM()::TEXT) FROM 1 FOR 6),
        COALESCE(public.current_admin_id(), 'ADMIN-ACTION'),
        v_admin_name,
        COALESCE(public.current_admin_role(), 'admin'),
        'STUDENT_PHOTO_UPDATED',
        'registrations_2027',
        v_clean_id,
        jsonb_build_object(
          'registration_id', v_clean_id,
          'old_storage_path', v_old_path,
          'new_storage_path', v_clean_path,
          'updated_by', v_admin_name,
          'bucket', 'student-photos'
        )::text,
        MD5(v_clean_id || ':' || COALESCE(v_clean_path, '') || ':' || clock_timestamp()::text),
        NOW()
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'registration_id', v_clean_id,
    'storage_path', v_clean_path,
    'photo_url', COALESCE(v_clean_url, v_reg.photo_url)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_update_student_photo(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_student_photo(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

COMMIT;
