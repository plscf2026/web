-- ============================================================================
-- Migration: 20270514020000_meal_scanner_controls_end_to_end_fix.sql
-- Purpose:
--   1. Ensure public.meal_scanner_controls table exists on live Supabase with
--      REPLICA IDENTITY FULL and membership in supabase_realtime publication.
--   2. Enforce clean staff READ + admin/super_admin WRITE RLS policies.
--   3. Create/replace public.check_meal_scanner_active(p_meal_type TEXT)
--      supporting Asia/Dhaka schedule windows, MANUAL_ON, MANUAL_OFF, and
--      master enabled/disabled toggle.
--   4. Create/replace public.rpc_update_meal_schedule(...) & public.rpc_get_meal_scanner_controls()
--      supporting both Admin Portal (admin_accounts) & Scanner Portal (SUPER_ADMIN staff).
--   5. Enforce check_meal_scanner_active(...) inside rpc_confirm_food_distribution(...)
--      and update food_staff_insert RLS so MANUAL_ON / custom schedules work at any hour.
-- ============================================================================

-- 1. Table & Seed Rows
CREATE TABLE IF NOT EXISTS public.meal_scanner_controls (
  id TEXT PRIMARY KEY,
  meal_type TEXT NOT NULL UNIQUE,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'SCHEDULED',
  enabled BOOLEAN NOT NULL DEFAULT true,
  updated_by TEXT DEFAULT 'Super Admin',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.meal_scanner_controls
  DROP CONSTRAINT IF EXISTS meal_scanner_controls_meal_type_check;
ALTER TABLE public.meal_scanner_controls
  ADD CONSTRAINT meal_scanner_controls_meal_type_check
  CHECK (meal_type IN ('breakfast', 'lunch', 'dinner'));

ALTER TABLE public.meal_scanner_controls
  DROP CONSTRAINT IF EXISTS meal_scanner_controls_mode_check;
ALTER TABLE public.meal_scanner_controls
  ADD CONSTRAINT meal_scanner_controls_mode_check
  CHECK (mode IN ('SCHEDULED', 'MANUAL_ON', 'MANUAL_OFF'));

INSERT INTO public.meal_scanner_controls (id, meal_type, start_time, end_time, mode, enabled, updated_by, updated_at)
VALUES
  ('breakfast', 'breakfast', '07:00', '10:30', 'SCHEDULED', true, 'System Default', now()),
  ('lunch', 'lunch', '12:00', '15:30', 'SCHEDULED', true, 'System Default', now()),
  ('dinner', 'dinner', '19:00', '22:00', 'SCHEDULED', true, 'System Default', now())
ON CONFLICT (id) DO NOTHING;

-- 2. Realtime Publication & Replica Identity
ALTER TABLE public.meal_scanner_controls REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'meal_scanner_controls'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.meal_scanner_controls;
    END IF;
  END IF;
END;
$$;

-- 3. RLS Policies on meal_scanner_controls
ALTER TABLE public.meal_scanner_controls ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "meal_scanner_controls_select_all" ON public.meal_scanner_controls;
DROP POLICY IF EXISTS "meal_scanner_controls_write_all" ON public.meal_scanner_controls;
DROP POLICY IF EXISTS "meal_scanner_controls_service_all" ON public.meal_scanner_controls;
DROP POLICY IF EXISTS "meal_scanner_controls_staff_read" ON public.meal_scanner_controls;
DROP POLICY IF EXISTS "meal_scanner_controls_admin_write" ON public.meal_scanner_controls;

REVOKE ALL ON public.meal_scanner_controls FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.meal_scanner_controls TO authenticated;
GRANT ALL ON public.meal_scanner_controls TO service_role;

CREATE POLICY "meal_scanner_controls_service_all" ON public.meal_scanner_controls
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "meal_scanner_controls_staff_read" ON public.meal_scanner_controls
  FOR SELECT TO authenticated
  USING (
    public.current_admin_role() IS NOT NULL
    OR public.current_event_staff_role() IS NOT NULL
  );

CREATE POLICY "meal_scanner_controls_admin_write" ON public.meal_scanner_controls
  FOR ALL TO authenticated
  USING (
    public.current_admin_role() IS NOT NULL
    OR public.current_event_staff_role() = 'SUPER_ADMIN'
  )
  WITH CHECK (
    public.current_admin_role() IS NOT NULL
    OR public.current_event_staff_role() = 'SUPER_ADMIN'
  );

-- 4. Authoritative Bangladesh Standard Time (Asia/Dhaka) Active Validator
CREATE OR REPLACE FUNCTION public.check_meal_scanner_active(p_meal_type TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_meal TEXT := lower(trim(COALESCE(p_meal_type, '')));
  v_ctrl RECORD;
  v_now_dhaka TIME;
  v_start TIME;
  v_end TIME;
  v_meal_display TEXT;
  v_is_in_window BOOLEAN := false;
BEGIN
  IF v_meal NOT IN ('breakfast', 'lunch', 'dinner') THEN
    RETURN jsonb_build_object(
      'is_open', false,
      'status', 'INVALID_MEAL',
      'error', 'Invalid meal type specified: ' || v_meal
    );
  END IF;

  v_meal_display := initcap(v_meal);

  SELECT * INTO v_ctrl
  FROM public.meal_scanner_controls
  WHERE meal_type = v_meal
  LIMIT 1;

  IF v_ctrl.id IS NULL THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'status', 'ACTIVE',
      'mode', 'SCHEDULED',
      'enabled', true
    );
  END IF;

  -- 1. MANUAL_OFF or Master Disabled always blocks scanning
  IF v_ctrl.mode = 'MANUAL_OFF' OR v_ctrl.enabled IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'is_open', false,
      'status', 'TIMEOUT',
      'enabled', COALESCE(v_ctrl.enabled, false),
      'mode', 'MANUAL_OFF',
      'start_time', left(v_ctrl.start_time, 5),
      'end_time', left(v_ctrl.end_time, 5),
      'error', 'Time Out: ' || v_meal_display || ' scanner is currently disabled by Super Admin.'
    );
  END IF;

  -- 2. MANUAL_ON overrides scheduled hours
  IF v_ctrl.mode = 'MANUAL_ON' THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'status', 'ACTIVE',
      'enabled', true,
      'mode', 'MANUAL_ON',
      'start_time', left(v_ctrl.start_time, 5),
      'end_time', left(v_ctrl.end_time, 5)
    );
  END IF;

  -- 3. SCHEDULED mode evaluated against Asia/Dhaka current time
  BEGIN
    v_now_dhaka := date_trunc('minute', timezone('Asia/Dhaka', now()))::time;
    v_start := left(v_ctrl.start_time, 5)::time;
    v_end := left(v_ctrl.end_time, 5)::time;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'is_open', false,
      'status', 'TIMEOUT',
      'mode', 'SCHEDULED',
      'error', 'Invalid meal schedule time configuration in database.'
    );
  END;

  IF v_start <= v_end THEN
    v_is_in_window := (v_now_dhaka >= v_start AND v_now_dhaka <= v_end);
  ELSE
    -- Support overnight schedule window (e.g. 22:00 - 01:00)
    v_is_in_window := (v_now_dhaka >= v_start OR v_now_dhaka <= v_end);
  END IF;

  IF v_is_in_window THEN
    RETURN jsonb_build_object(
      'is_open', true,
      'status', 'ACTIVE',
      'enabled', true,
      'mode', 'SCHEDULED',
      'start_time', left(v_ctrl.start_time, 5),
      'end_time', left(v_ctrl.end_time, 5),
      'dhaka_time', to_char(v_now_dhaka, 'HH24:MI')
    );
  ELSIF v_start <= v_end AND v_now_dhaka < v_start THEN
    RETURN jsonb_build_object(
      'is_open', false,
      'status', 'TIMEOUT',
      'enabled', true,
      'mode', 'SCHEDULED',
      'start_time', left(v_ctrl.start_time, 5),
      'end_time', left(v_ctrl.end_time, 5),
      'dhaka_time', to_char(v_now_dhaka, 'HH24:MI'),
      'error', 'Time Out: ' || v_meal_display || ' distribution starts at ' || to_char(v_start, 'FMHH12:MI AM') || ' (Bangladesh Time).'
    );
  ELSE
    RETURN jsonb_build_object(
      'is_open', false,
      'status', 'TIMEOUT',
      'enabled', true,
      'mode', 'SCHEDULED',
      'start_time', left(v_ctrl.start_time, 5),
      'end_time', left(v_ctrl.end_time, 5),
      'dhaka_time', to_char(v_now_dhaka, 'HH24:MI'),
      'error', 'Time Out: ' || v_meal_display || ' distribution closed at ' || to_char(v_end, 'FMHH12:MI AM') || ' (Bangladesh Time).'
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.check_meal_scanner_active(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_meal_scanner_active(TEXT) TO authenticated, service_role;

-- 5. RPC: rpc_get_meal_scanner_controls (authoritative sync + server Asia/Dhaka clock)
CREATE OR REPLACE FUNCTION public.rpc_get_meal_scanner_controls()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true), '') <> 'service_role'
     AND public.current_admin_role() IS NULL
     AND public.current_event_staff_role() IS NULL
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED: Staff or administrator login required.');
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(c) ORDER BY
    CASE c.meal_type
      WHEN 'breakfast' THEN 1
      WHEN 'lunch' THEN 2
      WHEN 'dinner' THEN 3
      ELSE 4
    END), '[]'::jsonb)
  INTO v_rows
  FROM public.meal_scanner_controls c;

  RETURN jsonb_build_object(
    'success', true,
    'controls', v_rows,
    'server_dhaka_time', to_char(timezone('Asia/Dhaka', now()), 'HH24:MI'),
    'synced_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_get_meal_scanner_controls() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_get_meal_scanner_controls() TO authenticated, service_role;

-- 6. RPC: rpc_update_meal_schedule (persists Enable/Disable, Mode, and Start/End times)
CREATE OR REPLACE FUNCTION public.rpc_update_meal_schedule(
  p_meal_type TEXT,
  p_start_time TEXT,
  p_end_time TEXT,
  p_mode TEXT,
  p_enabled BOOLEAN,
  p_updated_by TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_meal TEXT := lower(trim(COALESCE(p_meal_type, '')));
  v_mode TEXT := upper(trim(COALESCE(p_mode, 'SCHEDULED')));
  v_start TEXT := left(trim(COALESCE(p_start_time, '')), 5);
  v_end TEXT := left(trim(COALESCE(p_end_time, '')), 5);
  v_res RECORD;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true), '') <> 'service_role'
     AND public.current_admin_role() IS NULL
     AND public.current_event_staff_role() IS DISTINCT FROM 'SUPER_ADMIN'
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED: Super Admin login required to update meal scanner controls.');
  END IF;

  IF v_meal NOT IN ('breakfast', 'lunch', 'dinner') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid meal type: ' || COALESCE(p_meal_type, ''));
  END IF;

  IF v_mode NOT IN ('SCHEDULED', 'MANUAL_ON', 'MANUAL_OFF') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Invalid scanner mode: ' || COALESCE(p_mode, ''));
  END IF;

  IF v_start !~ '^\d{2}:\d{2}$' OR v_end !~ '^\d{2}:\d{2}$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Start and end time must be HH:MM 24-hour format.');
  END IF;

  INSERT INTO public.meal_scanner_controls (
    id, meal_type, start_time, end_time, mode, enabled, updated_by, updated_at
  ) VALUES (
    v_meal, v_meal, v_start, v_end, v_mode, COALESCE(p_enabled, true), COALESCE(NULLIF(trim(p_updated_by), ''), 'Super Admin'), now()
  )
  ON CONFLICT (id) DO UPDATE SET
    start_time = EXCLUDED.start_time,
    end_time = EXCLUDED.end_time,
    mode = EXCLUDED.mode,
    enabled = EXCLUDED.enabled,
    updated_by = EXCLUDED.updated_by,
    updated_at = now()
  RETURNING * INTO v_res;

  RETURN jsonb_build_object(
    'success', true,
    'schedule', row_to_json(v_res)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_update_meal_schedule(TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_update_meal_schedule(TEXT, TEXT, TEXT, TEXT, BOOLEAN, TEXT) TO authenticated, service_role;

-- 7. Enforce check_meal_scanner_active inside rpc_confirm_food_distribution (Students & Guardians)
CREATE OR REPLACE FUNCTION public.rpc_confirm_food_distribution(
  p_registration_id TEXT,
  p_meal_type TEXT,
  p_staff_id TEXT,
  p_staff_name TEXT,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_clean_id TEXT := upper(trim(COALESCE(p_registration_id, '')));
  v_clean_meal TEXT := lower(trim(COALESCE(p_meal_type, '')));
  v_student RECORD;
  v_guardian RECORD;
  v_target_id TEXT;
  v_target_name TEXT;
  v_target_batch TEXT;
  v_target_checked_in BOOLEAN;
  v_target_gate_status TEXT;
  v_participant_type TEXT := 'student';
  v_last_gate RECORD;
  v_already_collected RECORD;
  v_record_id TEXT;
  v_is_inside BOOLEAN;
  v_gate_status TEXT;
  v_time_check JSONB;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_setting('role', true), '') <> 'service_role'
     AND public.current_admin_role() IS NULL
     AND public.current_event_staff_role() IS NULL
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Staff or administrator login required for food distribution.');
  END IF;

  IF v_clean_meal NOT IN ('breakfast', 'lunch', 'dinner') THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_MEAL', 'message', 'Invalid meal type. Must be breakfast, lunch, or dinner.');
  END IF;

  -- Enforce live Meal Scanner Controls (Enable/Disable, Scheduled BST window, Manual ON/OFF)
  v_time_check := public.check_meal_scanner_active(v_clean_meal);
  IF (v_time_check->>'is_open')::boolean IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'TIMEOUT',
      'errorType', 'TIMEOUT',
      'message', COALESCE(v_time_check->>'error', 'Time Out: Meal distribution is currently closed.')
    );
  END IF;

  SELECT g.id, g.guardian_name, g.payment_status, g.is_checked_in, g.gate_status, s.batch_name
  INTO v_guardian
  FROM public.guardian_registrations_2027 g
  JOIN public.registrations_2027 s ON s.id = g.student_registration_id
  WHERE upper(g.id) = v_clean_id OR upper(g.qr_token) = v_clean_id
  LIMIT 1
  FOR UPDATE OF g;

  IF FOUND THEN
    IF v_guardian.payment_status <> 'paid' THEN
      RETURN jsonb_build_object('success', false, 'error', 'UNPAID', 'message', 'Guardian registration is not paid.');
    END IF;
    v_participant_type := 'guardian';
    v_target_id := v_guardian.id;
    v_target_name := v_guardian.guardian_name;
    v_target_batch := COALESCE(v_guardian.batch_name, 'Guardian Pass');
    v_target_checked_in := v_guardian.is_checked_in;
    v_target_gate_status := v_guardian.gate_status;
  ELSE
    SELECT id, full_name, batch_name, payment_status, is_checked_in, gate_status
    INTO v_student
    FROM public.registrations_2027
    WHERE upper(id) = v_clean_id OR upper(student_id) = v_clean_id OR upper(qr_token) = v_clean_id
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Participant registration not found.');
    END IF;
    IF v_student.payment_status <> 'paid' THEN
      RETURN jsonb_build_object('success', false, 'error', 'UNPAID', 'message', 'Student registration is not paid.');
    END IF;
    v_participant_type := 'student';
    v_target_id := v_student.id;
    v_target_name := v_student.full_name;
    v_target_batch := v_student.batch_name;
    v_target_checked_in := v_student.is_checked_in;
    v_target_gate_status := v_student.gate_status;
  END IF;

  SELECT event_type, status INTO v_last_gate
  FROM public.gate_events
  WHERE registration_id = v_target_id AND status = 'APPROVED'
  ORDER BY timestamp DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_last_gate.event_type = 'ENTRY' THEN
      v_gate_status := 'ENTRY';
      v_is_inside := TRUE;
    ELSE
      v_gate_status := 'BACK';
      v_is_inside := FALSE;
    END IF;
  ELSE
    IF v_target_checked_in IS TRUE THEN
      v_gate_status := 'ENTRY';
      v_is_inside := TRUE;
    ELSE
      v_gate_status := COALESCE(v_target_gate_status, 'NOT_ENTERED');
      v_is_inside := FALSE;
    END IF;
  END IF;

  IF v_gate_status = 'BACK' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'BACK_TO_THE_GATE',
      'gate_status', 'BACK',
      'title', 'BACK TO THE GATE',
      'message', 'Participant has exited the event. Food collection is not allowed. Please enter through the gate first.'
    );
  END IF;

  IF NOT v_is_inside OR v_gate_status = 'NOT_ENTERED' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'NOT_ENTERED',
      'gate_status', 'NOT_ENTERED',
      'title', 'GATE ENTRY REQUIRED',
      'message', 'Participant has not entered the event. Please complete gate entry first.'
    );
  END IF;

  SELECT id, collected_at INTO v_already_collected
  FROM public.food_distributions
  WHERE registration_id = v_target_id
    AND meal_type = v_clean_meal
    AND status = 'COLLECTED'
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'ALREADY_COLLECTED',
      'message', format('Meal %s already collected at %s', upper(v_clean_meal), v_already_collected.collected_at)
    );
  END IF;

  v_record_id := 'FOOD-' || EXTRACT(EPOCH FROM NOW())::BIGINT || '-' || floor(random() * 1000)::INT;

  INSERT INTO public.food_distributions (
    id, registration_id, participant_type, student_name, batch_name, meal_type,
    status, collected_at, staff_id, staff_name, notes
  ) VALUES (
    v_record_id, v_target_id, v_participant_type, v_target_name, v_target_batch,
    v_clean_meal, 'COLLECTED', NOW(),
    COALESCE(public.current_staff_id(), public.current_admin_id(), p_staff_id), p_staff_name, p_notes
  );

  RETURN jsonb_build_object(
    'success', true,
    'record_id', v_record_id,
    'participant_type', v_participant_type,
    'registration_id', v_target_id,
    'meal_type', v_clean_meal,
    'student_name', v_target_name,
    'batch_name', v_target_batch,
    'collected_at', NOW()
  );
END;
$$;

-- 8. Replace hardcoded < 13:00 breakfast cutoff in food_distributions RLS policy with live control check
DO $$
BEGIN
  IF to_regclass('public.food_distributions') IS NOT NULL THEN
    DROP POLICY IF EXISTS "food_staff_insert" ON public.food_distributions;
    DROP POLICY IF EXISTS "food_distributions_staff_rw" ON public.food_distributions;
    DROP POLICY IF EXISTS "food_distributions_staff_select" ON public.food_distributions;
    DROP POLICY IF EXISTS "food_distributions_admin_delete" ON public.food_distributions;

    CREATE POLICY "food_staff_insert" ON public.food_distributions
      FOR INSERT TO authenticated
      WITH CHECK (
        (
          public.current_admin_role() = 'super_admin'
          OR public.current_event_staff_role() = 'SUPER_ADMIN'
          OR public.current_event_staff_role() = CASE meal_type
            WHEN 'breakfast' THEN 'BREAKFAST_STAFF'
            WHEN 'lunch' THEN 'LUNCH_STAFF'
            WHEN 'dinner' THEN 'DINNER_STAFF'
            ELSE NULL::text
          END
        )
        AND COALESCE((public.check_meal_scanner_active(meal_type)->>'is_open')::boolean, false) IS TRUE
      );

    -- Preserve read/update/delete for authorized staff & admins (inserts go through food_staff_insert above)
    CREATE POLICY "food_distributions_staff_select" ON public.food_distributions
      FOR SELECT TO authenticated
      USING (public.current_admin_role() IS NOT NULL OR public.current_event_staff_role() IS NOT NULL);

    CREATE POLICY "food_distributions_admin_delete" ON public.food_distributions
      FOR DELETE TO authenticated
      USING (public.current_admin_role() = 'super_admin' OR public.current_event_staff_role() = 'SUPER_ADMIN');
  END IF;
END;
$$;

-- Notify PostgREST to reload schema cache immediately
NOTIFY pgrst, 'reload schema';

