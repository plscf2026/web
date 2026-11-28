-- ============================================================================
-- Migration: Fix Student Name in rpc_verify_student_id & Add registrations View
-- File: supabase/migrations/20270404000000_fix_student_name_rpc_and_registrations_view.sql
-- ============================================================================

-- 1. Update rpc_verify_student_id to return student_name so registration badges and full_name auto-fill correctly
CREATE OR REPLACE FUNCTION public.rpc_verify_student_id(
  p_student_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_rec RECORD;
  v_clean TEXT := upper(trim(COALESCE(p_student_id, '')));
BEGIN
  IF v_clean = '' THEN
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_STUDENT_ID', 'message', 'Student ID is required.');
  END IF;

  SELECT student_id, student_name, class_name, academic_year, status, verification_status, reserved_until
  INTO v_rec
  FROM public.current_student_ids
  WHERE upper(trim(student_id)) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'NOT_FOUND');
  END IF;

  IF v_rec.status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('success', false, 'status', 'INACTIVE', 'student_id', v_rec.student_id);
  END IF;

  IF v_rec.verification_status IN ('USED', 'ALREADY_USED') THEN
    RETURN jsonb_build_object('success', false, 'status', 'ALREADY_USED', 'student_id', v_rec.student_id);
  END IF;

  IF v_rec.verification_status = 'RESERVED' AND v_rec.reserved_until > NOW() THEN
    RETURN jsonb_build_object('success', false, 'status', 'RESERVED', 'student_id', v_rec.student_id);
  END IF;

  -- Return verified student profile including student_name, class_name, academic_year
  RETURN jsonb_build_object(
    'success', true,
    'status', 'AVAILABLE',
    'student_id', v_rec.student_id,
    'student_name', v_rec.student_name,
    'class_name', v_rec.class_name,
    'academic_year', v_rec.academic_year
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_verify_student_id(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_verify_student_id(TEXT) TO anon, authenticated, service_role;

-- 2. Create public.registrations view pointing to public.registrations_2027
-- Prevents PGRST200 schema cache error if any query requests generic 'registrations'
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'registrations'
  ) THEN
    CREATE OR REPLACE VIEW public.registrations WITH (security_invoker = true) AS
      SELECT * FROM public.registrations_2027;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.registrations TO authenticated;
GRANT ALL ON public.registrations TO service_role;

-- 3. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
