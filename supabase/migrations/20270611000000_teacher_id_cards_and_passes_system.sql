-- ============================================================================
-- TEACHER ID CARDS, PERSONAL PASSES, ATTENDANCE & MEAL MANAGEMENT SYSTEM
-- Event: Police Lines School & College, Faridpur – Grand Reunion 2027
-- File: supabase/migrations/20270611000000_teacher_id_cards_and_passes_system.sql
--
-- Non-destructive migration: creates independent teacher_* tables, private
-- storage bucket `teacher-assets`, atomic SECURITY DEFINER RPCs, RLS policies,
-- and Realtime publication membership. Does NOT modify existing production data.
-- ============================================================================

-- Ensure pgcrypto is available for secure random token generation
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. SEQUENCES (Authoritative server-side pass & teacher serial numbers)
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.teacher_code_seq START 1 INCREMENT 1;
CREATE SEQUENCE IF NOT EXISTS public.teacher_pass_serial_seq START 1 INCREMENT 1;

-- ----------------------------------------------------------------------------
-- 2. TABLES
-- ----------------------------------------------------------------------------

-- 2a. Permanent Teacher Identity (independent from replaceable pass credentials)
CREATE TABLE IF NOT EXISTS public.teachers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_code TEXT UNIQUE NOT NULL DEFAULT ('TCHR-' || lpad(nextval('public.teacher_code_seq')::text, 4, '0')),
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 1),
  normalized_name TEXT GENERATED ALWAYS AS (lower(regexp_replace(trim(full_name), '\s+', ' ', 'g'))) STORED,
  designation TEXT,
  department TEXT,
  category TEXT DEFAULT 'Current Teacher',
  mobile_number TEXT,
  blood_group TEXT,
  notes TEXT,
  current_photo_path TEXT,
  photo_transform JSONB NOT NULL DEFAULT '{"zoom":1,"offsetX":0,"offsetY":0,"rotation":0}'::jsonb,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  deleted_by TEXT,
  deletion_reason TEXT,
  idempotency_key TEXT UNIQUE,
  created_by TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teachers_normalized_name ON public.teachers (normalized_name);
CREATE INDEX IF NOT EXISTS idx_teachers_mobile_number ON public.teachers (mobile_number) WHERE mobile_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_teachers_is_deleted ON public.teachers (is_deleted);

-- 2b. Replaceable Teacher Pass Credentials (one current active/primary pass per teacher)
CREATE TABLE IF NOT EXISTS public.teacher_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE RESTRICT,
  pass_id TEXT UNIQUE NOT NULL DEFAULT ('TCH-2027-' || lpad(nextval('public.teacher_pass_serial_seq')::text, 4, '0')),
  token TEXT UNIQUE NOT NULL DEFAULT ('TCH-' || upper(encode(gen_random_bytes(8), 'hex'))),
  qr_payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (
    status IN ('DRAFT','PENDING_APPROVAL','APPROVED','ACTIVE','INACTIVE','SUSPENDED','REVOKED','DELETED')
  ),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  template_id UUID,
  replaced_pass_id UUID REFERENCES public.teacher_passes(id),
  reissue_reason TEXT,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  revoked_by TEXT,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_current_pass
  ON public.teacher_passes (teacher_id)
  WHERE is_current = TRUE;
CREATE INDEX IF NOT EXISTS idx_teacher_passes_status ON public.teacher_passes (status);
CREATE INDEX IF NOT EXISTS idx_teacher_passes_pass_id ON public.teacher_passes (pass_id);
CREATE INDEX IF NOT EXISTS idx_teacher_passes_token ON public.teacher_passes (token);

-- 2c. Cloud Photo Asset History (private Supabase Storage references)
CREATE TABLE IF NOT EXISTS public.teacher_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT,
  transform_settings JSONB NOT NULL DEFAULT '{"zoom":1,"offsetX":0,"offsetY":0,"rotation":0}'::jsonb,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  uploaded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_photos_teacher ON public.teacher_photos (teacher_id, is_current);

-- 2d. Global Card Templates (versioned cloud-only)
CREATE TABLE IF NOT EXISTS public.teacher_card_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT,
  orientation TEXT NOT NULL DEFAULT 'portrait' CHECK (orientation IN ('portrait','landscape')),
  width_mm NUMERIC(6,2) NOT NULL DEFAULT 60,
  height_mm NUMERIC(6,2) NOT NULL DEFAULT 90,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  back_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INT NOT NULL DEFAULT 1,
  parent_template_id UUID REFERENCES public.teacher_card_templates(id),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2e. Individual Teacher Card Customizations (never wiped by global template edits)
CREATE TABLE IF NOT EXISTS public.teacher_card_customizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID UNIQUE NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  template_id UUID REFERENCES public.teacher_card_templates(id),
  override_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2f. Attendance Tracking (unique active check-in per permanent teacher identity)
CREATE TABLE IF NOT EXISTS public.teacher_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE RESTRICT,
  pass_id TEXT NOT NULL,
  token_hash TEXT,
  gate_id TEXT NOT NULL DEFAULT 'Main Gate',
  operator_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  verification_method TEXT NOT NULL DEFAULT 'QR_SCAN' CHECK (verification_method IN ('QR_SCAN','MANUAL')),
  status TEXT NOT NULL DEFAULT 'CHECKED_IN' CHECK (status IN ('CHECKED_IN','REVERSED')),
  reason TEXT,
  reversed_by TEXT,
  reversed_at TIMESTAMPTZ,
  reversal_reason TEXT,
  checked_in_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_active_attendance
  ON public.teacher_attendance (teacher_id)
  WHERE status = 'CHECKED_IN';
CREATE INDEX IF NOT EXISTS idx_teacher_attendance_checked_in ON public.teacher_attendance (checked_in_at DESC);

-- 2g. Configurable Meal Sessions
CREATE TABLE IF NOT EXISTS public.teacher_meal_sessions (
  session_key TEXT PRIMARY KEY,
  display_name_en TEXT NOT NULL,
  display_name_bn TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_custom BOOLEAN NOT NULL DEFAULT FALSE,
  start_time TEXT,
  end_time TEXT,
  require_entry_before_meal BOOLEAN NOT NULL DEFAULT FALSE,
  default_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  opening_stock INT NOT NULL DEFAULT 0,
  low_stock_threshold INT NOT NULL DEFAULT 15,
  sort_order INT NOT NULL DEFAULT 10,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.teacher_meal_sessions (session_key, display_name_en, display_name_bn, is_enabled, start_time, end_time, sort_order)
VALUES
  ('breakfast', 'Breakfast', 'সকালের নাস্তা', TRUE, '07:00', '10:30', 1),
  ('lunch',     'Lunch',     'দুপুরের খাবার', TRUE, '12:00', '16:00', 2),
  ('dinner',    'Dinner',    'রাতের খাবার',   TRUE, '18:30', '22:30', 3)
ON CONFLICT (session_key) DO NOTHING;

-- 2h. Per-Teacher Meal Entitlements (bound to permanent teacher_id)
CREATE TABLE IF NOT EXISTS public.teacher_meal_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE CASCADE,
  session_key TEXT NOT NULL REFERENCES public.teacher_meal_sessions(session_key) ON DELETE CASCADE,
  is_eligible BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (teacher_id, session_key)
);

-- 2i. Meal Redemptions (atomic unique per teacher + session; immune to reissue/concurrent scans)
CREATE TABLE IF NOT EXISTS public.teacher_meal_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID NOT NULL REFERENCES public.teachers(id) ON DELETE RESTRICT,
  session_key TEXT NOT NULL REFERENCES public.teacher_meal_sessions(session_key) ON DELETE RESTRICT,
  pass_id TEXT NOT NULL,
  counter_id TEXT NOT NULL DEFAULT 'Teacher Counter',
  operator_id TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  verification_method TEXT NOT NULL DEFAULT 'QR_SCAN' CHECK (verification_method IN ('QR_SCAN','MANUAL')),
  status TEXT NOT NULL DEFAULT 'COLLECTED' CHECK (status IN ('COLLECTED','REVERSED')),
  reason TEXT,
  reversed_by TEXT,
  reversed_at TIMESTAMPTZ,
  reversal_reason TEXT,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_teacher_active_meal_redemption
  ON public.teacher_meal_redemptions (teacher_id, session_key)
  WHERE status = 'COLLECTED';
CREATE INDEX IF NOT EXISTS idx_teacher_meal_redemptions_session ON public.teacher_meal_redemptions (session_key, collected_at DESC);

-- 2j. Live Food Inventory Transactions Ledger
CREATE TABLE IF NOT EXISTS public.teacher_inventory_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_key TEXT NOT NULL REFERENCES public.teacher_meal_sessions(session_key) ON DELETE RESTRICT,
  tx_type TEXT NOT NULL CHECK (
    tx_type IN ('OPENING','ADDITIONAL','TRANSFER_IN','TRANSFER_OUT','DISTRIBUTED','WASTAGE','OTHER_DISTRIBUTION','ADJUSTMENT','REVERSAL')
  ),
  quantity INT NOT NULL, -- Signed: + adds stock, - deducts stock
  reference_id TEXT,
  reason TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_inv_tx_session ON public.teacher_inventory_transactions (session_key, created_at DESC);

-- 2k. Cloud Import History
CREATE TABLE IF NOT EXISTS public.teacher_import_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type TEXT NOT NULL CHECK (source_type IN ('CSV','EXCEL','WORD','PASTE','MANUAL')),
  file_name TEXT,
  total_rows INT NOT NULL DEFAULT 0,
  imported_count INT NOT NULL DEFAULT 0,
  duplicate_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('IN_PROGRESS','COMPLETED','PARTIAL','FAILED')),
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.teacher_import_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.teacher_import_batches(id) ON DELETE CASCADE,
  row_number INT NOT NULL,
  raw_data JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('IMPORTED','DUPLICATE','SKIPPED','FAILED')),
  teacher_id UUID REFERENCES public.teachers(id),
  pass_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2l. Scan Activity Logs (for Live Activity Feed & Analytics)
CREATE TABLE IF NOT EXISTS public.teacher_scan_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id UUID REFERENCES public.teachers(id),
  pass_id TEXT,
  activity_type TEXT NOT NULL,
  result_code TEXT NOT NULL,
  is_success BOOLEAN NOT NULL DEFAULT FALSE,
  message TEXT,
  gate_or_counter TEXT,
  operator_id TEXT,
  operator_name TEXT,
  verification_method TEXT DEFAULT 'QR_SCAN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_scan_logs_created ON public.teacher_scan_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_teacher_scan_logs_teacher ON public.teacher_scan_logs (teacher_id, created_at DESC);

-- 2m. Immutable Administrative Audit Logs (no raw QR tokens or secrets)
CREATE TABLE IF NOT EXISTS public.teacher_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  teacher_id UUID REFERENCES public.teachers(id),
  pass_id TEXT,
  previous_values JSONB,
  updated_values JSONB,
  reason TEXT,
  reference_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_teacher_audit_logs_created ON public.teacher_audit_logs (created_at DESC);

-- 2n. Cloud Module Settings & Preferences
CREATE TABLE IF NOT EXISTS public.teacher_settings (
  setting_key TEXT PRIMARY KEY,
  setting_value JSONB NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.teacher_settings (setting_key, setting_value)
VALUES
  ('approval_mode_enabled', 'false'::jsonb),
  ('inventory_mode', '"independent"'::jsonb),
  ('timezone', '"Asia/Dhaka"'::jsonb),
  ('serial_prefix', '"TCH-2027-"'::jsonb),
  ('event_title', '"Grand Reunion 2027"'::jsonb),
  ('authorized_signature_label', '"Authorized Signature"'::jsonb),
  ('categories', '["Current Teacher","Former Teacher","Retired Teacher","Guest Faculty"]'::jsonb),
  ('designations', '["Principal","Former Principal","Vice Principal","Assistant Teacher","Senior Teacher","Lecturer","Headmaster","Other"]'::jsonb),
  ('table_columns', '["serial","photo","name","passId","designation","department","category","passStatus","entryStatus","breakfast","lunch","dinner","actions"]'::jsonb)
ON CONFLICT (setting_key) DO NOTHING;

-- Seed default Official Gold Teacher Template matching Teacher_Card.svg
INSERT INTO public.teacher_card_templates (id, name, description, orientation, width_mm, height_mm, is_default, config_json, back_config_json, created_by)
VALUES (
  '00000000-0000-4000-a000-000000002027',
  'Official Gold Faculty Pass 2027',
  'Default luxury gold Teacher ID card matching Teacher_Card.svg (60mm x 90mm portrait)',
  'portrait',
  60,
  90,
  TRUE,
  '{
    "theme":"gold",
    "primaryColor":"#2b1d00",
    "accentColor":"#e3aa29",
    "badgeBg":"#1a1300",
    "badgeText":"#ffe14d",
    "paperTop":"#fffef8",
    "paperBottom":"#fff3b0",
    "showCategory":false,
    "showBloodGroup":true,
    "showMobile":true,
    "showDepartment":true,
    "showDesignation":true,
    "showVerticalLabel":true,
    "verticalLabel":"FACULTY MEMBER",
    "badgeLabel":"TEACHER",
    "nameFontSize":50,
    "qrSize":170,
    "photoWidth":240,
    "photoHeight":248,
    "photoRadius":22
  }'::jsonb,
  '{
    "title":"FACULTY & TEACHER EVENT PASS",
    "subtitle":"Police Lines School & College, Faridpur",
    "eventTitle":"Grand Reunion 2027",
    "instructions":[
      "This pass is personal and non-transferable.",
      "Present the front QR code at the Main Gate and Meal Counters.",
      "Lost cards must be reported to the Super Admin help desk for replacement."
    ],
    "footer":"Official Credential • Verified by Cloud Database",
    "showSignature":true,
    "signatureLabel":"Principal / Convener"
  }'::jsonb,
  'SYSTEM'
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. PRIVATE SUPABASE STORAGE BUCKET
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'teacher-assets',
  'teacher-assets',
  FALSE,
  5242880, -- 5 MB max per image/asset
  ARRAY['image/jpeg','image/png','image/webp','image/svg+xml']
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY (RLS)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'teachers',
      'teacher_passes',
      'teacher_photos',
      'teacher_card_templates',
      'teacher_card_customizations',
      'teacher_attendance',
      'teacher_meal_sessions',
      'teacher_meal_entitlements',
      'teacher_meal_redemptions',
      'teacher_inventory_transactions',
      'teacher_import_batches',
      'teacher_import_records',
      'teacher_scan_logs',
      'teacher_audit_logs',
      'teacher_settings'
    ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS "teacher_admin_all_%s" ON public.%I;', tbl, tbl);
  END LOOP;
END $$;

-- Full access for authenticated admins / super admins
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'teachers',
      'teacher_passes',
      'teacher_photos',
      'teacher_card_templates',
      'teacher_card_customizations',
      'teacher_attendance',
      'teacher_meal_sessions',
      'teacher_meal_entitlements',
      'teacher_meal_redemptions',
      'teacher_inventory_transactions',
      'teacher_import_batches',
      'teacher_import_records',
      'teacher_scan_logs',
      'teacher_settings'
    ])
  LOOP
    EXECUTE format(
      'CREATE POLICY "teacher_admin_all_%s" ON public.%I FOR ALL TO authenticated USING (public.current_admin_role() IN (''super_admin'',''admin'',''superadmin'') OR auth.role() = ''service_role'') WITH CHECK (public.current_admin_role() IN (''super_admin'',''admin'',''superadmin'') OR auth.role() = ''service_role'');',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Immutable audit logs: authenticated admins can SELECT & INSERT only (NO UPDATE/DELETE)
CREATE POLICY "teacher_audit_select" ON public.teacher_audit_logs
  FOR SELECT TO authenticated
  USING (public.current_admin_role() IN ('super_admin','admin','superadmin') OR auth.role() = 'service_role');
CREATE POLICY "teacher_audit_insert" ON public.teacher_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.current_admin_role() IN ('super_admin','admin','superadmin') OR auth.role() = 'service_role');

-- Event staff read-only policies for meal sessions & teacher verification via RPC
DROP POLICY IF EXISTS "teacher_staff_read_sessions" ON public.teacher_meal_sessions;
CREATE POLICY "teacher_staff_read_sessions" ON public.teacher_meal_sessions
  FOR SELECT TO authenticated
  USING (public.current_event_staff_role() IS NOT NULL OR public.current_admin_role() IS NOT NULL);

-- Private storage policies for `teacher-assets`
DROP POLICY IF EXISTS "teacher_assets_admin_all" ON storage.objects;
CREATE POLICY "teacher_assets_admin_all" ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id = 'teacher-assets' AND (
      public.current_admin_role() IN ('super_admin','admin','superadmin')
      OR public.current_event_staff_role() IS NOT NULL
      OR auth.role() = 'service_role'
    )
  )
  WITH CHECK (
    bucket_id = 'teacher-assets' AND (
      public.current_admin_role() IN ('super_admin','admin','superadmin')
      OR auth.role() = 'service_role'
    )
  );

-- ----------------------------------------------------------------------------
-- 5. ATOMIC SECURITY DEFINER RPCs
-- ----------------------------------------------------------------------------

-- 5a. Helper: authorize admin or staff inside SECURITY DEFINER functions
CREATE OR REPLACE FUNCTION public._teacher_is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT (auth.role() = 'service_role')
      OR (lower(COALESCE(public.current_admin_role(), '')) IN ('super_admin','admin','superadmin'));
$$;

CREATE OR REPLACE FUNCTION public._teacher_is_scanner()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
  SELECT public._teacher_is_admin() OR (public.current_event_staff_role() IS NOT NULL);
$$;

-- 5b. Create teacher + unique pass + default entitlements (idempotent)
CREATE OR REPLACE FUNCTION public.rpc_teacher_create_with_pass(
  p_full_name TEXT,
  p_designation TEXT DEFAULT NULL,
  p_department TEXT DEFAULT NULL,
  p_category TEXT DEFAULT 'Current Teacher',
  p_mobile_number TEXT DEFAULT NULL,
  p_blood_group TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_actor_id TEXT DEFAULT 'SUPER_ADMIN',
  p_actor_name TEXT DEFAULT 'Super Admin',
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions AS $$
DECLARE
  v_approval_mode BOOLEAN := FALSE;
  v_final_status TEXT;
  v_teacher public.teachers%ROWTYPE;
  v_pass public.teacher_passes%ROWTYPE;
  v_pass_id TEXT;
  v_token TEXT;
  v_qr_payload TEXT;
BEGIN
  IF NOT public._teacher_is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Admin permission required.');
  END IF;

  IF p_full_name IS NULL OR trim(p_full_name) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_NAME', 'message', 'Teacher full name is required.');
  END IF;

  -- Idempotency check
  IF p_idempotency_key IS NOT NULL AND trim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_teacher FROM public.teachers WHERE idempotency_key = trim(p_idempotency_key) LIMIT 1;
    IF FOUND THEN
      SELECT * INTO v_pass FROM public.teacher_passes WHERE teacher_id = v_teacher.id AND is_current = TRUE LIMIT 1;
      RETURN jsonb_build_object(
        'success', true,
        'idempotent_replay', true,
        'teacher', to_jsonb(v_teacher),
        'pass', to_jsonb(v_pass)
      );
    END IF;
  END IF;

  SELECT COALESCE((setting_value)::text::boolean, FALSE) INTO v_approval_mode
  FROM public.teacher_settings WHERE setting_key = 'approval_mode_enabled';

  IF p_status IS NOT NULL AND p_status IN ('DRAFT','PENDING_APPROVAL','APPROVED','ACTIVE','INACTIVE') THEN
    v_final_status := p_status;
  ELSIF v_approval_mode THEN
    v_final_status := 'PENDING_APPROVAL';
  ELSE
    v_final_status := 'ACTIVE';
  END IF;

  INSERT INTO public.teachers (
    full_name, designation, department, category, mobile_number, blood_group, notes,
    idempotency_key, created_by, updated_by
  ) VALUES (
    trim(p_full_name),
    NULLIF(trim(COALESCE(p_designation, '')), ''),
    NULLIF(trim(COALESCE(p_department, '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_category, '')), ''), 'Current Teacher'),
    NULLIF(trim(COALESCE(p_mobile_number, '')), ''),
    NULLIF(trim(COALESCE(p_blood_group, '')), ''),
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
    p_actor_id,
    p_actor_id
  )
  RETURNING * INTO v_teacher;

  v_pass_id := 'TCH-2027-' || lpad(nextval('public.teacher_pass_serial_seq')::text, 4, '0');
  v_token := 'TCH-' || upper(encode(gen_random_bytes(8), 'hex'));
  -- Safe QR payload: contains NO PII, only pass identifier and unpredictable token
  v_qr_payload := jsonb_build_object('type', 'TEACHER', 'id', v_pass_id, 'token', v_token)::text;

  INSERT INTO public.teacher_passes (
    teacher_id, pass_id, token, qr_payload, status, is_current, created_by
  ) VALUES (
    v_teacher.id, v_pass_id, v_token, v_qr_payload, v_final_status, TRUE, p_actor_id
  )
  RETURNING * INTO v_pass;

  -- Seed default meal entitlements for all existing sessions
  INSERT INTO public.teacher_meal_entitlements (teacher_id, session_key, is_eligible, updated_by)
  SELECT v_teacher.id, s.session_key, s.default_eligible, p_actor_id
  FROM public.teacher_meal_sessions s
  ON CONFLICT (teacher_id, session_key) DO NOTHING;

  INSERT INTO public.teacher_audit_logs (
    action_type, actor_id, actor_name, teacher_id, pass_id, updated_values, reference_id
  ) VALUES (
    'TEACHER_CREATED', p_actor_id, p_actor_name, v_teacher.id, v_pass.pass_id,
    jsonb_build_object('full_name', v_teacher.full_name, 'category', v_teacher.category, 'pass_status', v_pass.status),
    v_pass.id::text
  );

  INSERT INTO public.teacher_scan_logs (
    teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method
  ) VALUES (
    v_teacher.id, v_pass.pass_id, 'PASS_GENERATED', 'SUCCESS', TRUE, 'Personalized teacher pass generated.', 'Admin Portal', p_actor_id, p_actor_name, 'MANUAL'
  );

  RETURN jsonb_build_object(
    'success', true,
    'teacher', to_jsonb(v_teacher),
    'pass', to_jsonb(v_pass)
  );
END;
$$;

-- 5c. Reissue / Replace Lost Card (preserves teacher_id, attendance, and meal history!)
CREATE OR REPLACE FUNCTION public.rpc_teacher_reissue_pass(
  p_teacher_id UUID,
  p_reason TEXT DEFAULT 'Lost card replacement',
  p_actor_id TEXT DEFAULT 'SUPER_ADMIN',
  p_actor_name TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth, extensions AS $$
DECLARE
  v_teacher public.teachers%ROWTYPE;
  v_old_pass public.teacher_passes%ROWTYPE;
  v_new_pass public.teacher_passes%ROWTYPE;
  v_pass_id TEXT;
  v_token TEXT;
  v_qr_payload TEXT;
BEGIN
  IF NOT public._teacher_is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED');
  END IF;

  SELECT * INTO v_teacher FROM public.teachers WHERE id = p_teacher_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND');
  END IF;

  SELECT * INTO v_old_pass FROM public.teacher_passes
  WHERE teacher_id = p_teacher_id AND is_current = TRUE
  FOR UPDATE;

  IF FOUND THEN
    UPDATE public.teacher_passes
    SET is_current = FALSE,
        status = 'REVOKED',
        revoked_by = p_actor_id,
        revoked_at = NOW(),
        revocation_reason = COALESCE(p_reason, 'Reissued / replaced'),
        updated_at = NOW()
    WHERE id = v_old_pass.id;
  END IF;

  v_pass_id := 'TCH-2027-' || lpad(nextval('public.teacher_pass_serial_seq')::text, 4, '0');
  v_token := 'TCH-' || upper(encode(gen_random_bytes(8), 'hex'));
  v_qr_payload := jsonb_build_object('type', 'TEACHER', 'id', v_pass_id, 'token', v_token)::text;

  INSERT INTO public.teacher_passes (
    teacher_id, pass_id, token, qr_payload, status, is_current,
    replaced_pass_id, reissue_reason, created_by
  ) VALUES (
    p_teacher_id, v_pass_id, v_token, v_qr_payload, 'ACTIVE', TRUE,
    v_old_pass.id, p_reason, p_actor_id
  )
  RETURNING * INTO v_new_pass;

  INSERT INTO public.teacher_audit_logs (
    action_type, actor_id, actor_name, teacher_id, pass_id,
    previous_values, updated_values, reason, reference_id
  ) VALUES (
    'PASS_REISSUED', p_actor_id, p_actor_name, p_teacher_id, v_new_pass.pass_id,
    jsonb_build_object('old_pass_id', v_old_pass.pass_id, 'old_status', v_old_pass.status),
    jsonb_build_object('new_pass_id', v_new_pass.pass_id, 'new_status', 'ACTIVE'),
    p_reason, v_new_pass.id::text
  );

  INSERT INTO public.teacher_scan_logs (
    teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method
  ) VALUES (
    p_teacher_id, v_new_pass.pass_id, 'PASS_REISSUED', 'SUCCESS', TRUE,
    'Replacement pass issued; previous credential permanently revoked.', 'Admin Portal', p_actor_id, p_actor_name, 'MANUAL'
  );

  RETURN jsonb_build_object('success', true, 'pass', to_jsonb(v_new_pass), 'revoked_pass_id', v_old_pass.pass_id);
END;
$$;

-- 5d. Verify teacher pass (for entry & meal scanners)
CREATE OR REPLACE FUNCTION public.rpc_teacher_verify_pass(
  p_code TEXT,
  p_token TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_clean_code TEXT := upper(trim(COALESCE(p_code, '')));
  v_clean_token TEXT := upper(trim(COALESCE(p_token, '')));
  v_pass public.teacher_passes%ROWTYPE;
  v_teacher public.teachers%ROWTYPE;
  v_att public.teacher_attendance%ROWTYPE;
  v_meals JSONB;
BEGIN
  IF NOT public._teacher_is_scanner() THEN
    RETURN jsonb_build_object('success', false, 'status', 'UNAUTHORIZED', 'message', 'Scanner authorization required.');
  END IF;

  SELECT * INTO v_pass FROM public.teacher_passes
  WHERE upper(pass_id) = v_clean_code OR upper(token) = v_clean_code
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.teacher_scan_logs (pass_id, activity_type, result_code, is_success, message)
    VALUES (v_clean_code, 'SCAN_VERIFY', 'INVALID_PASS', FALSE, 'Teacher pass not found.');
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_PASS', 'message', 'INVALID PASS');
  END IF;

  IF v_clean_token <> '' AND upper(v_pass.token) <> v_clean_token THEN
    INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message)
    VALUES (v_pass.teacher_id, v_pass.pass_id, 'SCAN_VERIFY', 'INVALID_PASS', FALSE, 'Token mismatch.');
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_PASS', 'message', 'INVALID PASS');
  END IF;

  SELECT * INTO v_teacher FROM public.teachers WHERE id = v_pass.teacher_id;
  IF NOT FOUND OR v_teacher.is_deleted OR v_pass.status = 'DELETED' THEN
    RETURN jsonb_build_object('success', false, 'status', 'REVOKED_PASS', 'message', 'REVOKED PASS');
  END IF;

  SELECT * INTO v_att FROM public.teacher_attendance
  WHERE teacher_id = v_teacher.id AND status = 'CHECKED_IN' LIMIT 1;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'session_key', s.session_key,
    'display_name_en', s.display_name_en,
    'display_name_bn', s.display_name_bn,
    'is_enabled', s.is_enabled,
    'is_eligible', COALESCE(e.is_eligible, s.default_eligible),
    'collected', (r.id IS NOT NULL),
    'collected_at', r.collected_at,
    'counter_id', r.counter_id
  ) ORDER BY s.sort_order), '[]'::jsonb)
  INTO v_meals
  FROM public.teacher_meal_sessions s
  LEFT JOIN public.teacher_meal_entitlements e ON e.teacher_id = v_teacher.id AND e.session_key = s.session_key
  LEFT JOIN public.teacher_meal_redemptions r ON r.teacher_id = v_teacher.id AND r.session_key = s.session_key AND r.status = 'COLLECTED';

  RETURN jsonb_build_object(
    'success', (v_pass.status = 'ACTIVE' AND v_pass.is_current),
    'status', CASE
      WHEN NOT v_pass.is_current OR v_pass.status = 'REVOKED' THEN 'REVOKED_PASS'
      WHEN v_pass.status = 'SUSPENDED' THEN 'SUSPENDED_PASS'
      WHEN v_pass.status IN ('INACTIVE','DRAFT','PENDING_APPROVAL') THEN 'INACTIVE_PASS'
      ELSE 'VALID_TEACHER_PASS'
    END,
    'teacher', jsonb_build_object(
      'id', v_teacher.id,
      'teacher_code', v_teacher.teacher_code,
      'full_name', v_teacher.full_name,
      'designation', v_teacher.designation,
      'department', v_teacher.department,
      'category', v_teacher.category,
      'current_photo_path', v_teacher.current_photo_path,
      'photo_transform', v_teacher.photo_transform
    ),
    'pass', jsonb_build_object(
      'id', v_pass.id,
      'pass_id', v_pass.pass_id,
      'status', v_pass.status,
      'is_current', v_pass.is_current
    ),
    'attendance', CASE WHEN v_att.id IS NOT NULL THEN to_jsonb(v_att) ELSE NULL END,
    'meals', v_meals
  );
END;
$$;

-- 5e. Atomic Entry Check-In (prevents duplicate check-ins across simultaneous scanners)
CREATE OR REPLACE FUNCTION public.rpc_teacher_check_in(
  p_code TEXT,
  p_token TEXT DEFAULT NULL,
  p_gate_id TEXT DEFAULT 'Main Gate',
  p_operator_id TEXT DEFAULT 'OPERATOR',
  p_operator_name TEXT DEFAULT 'Operator',
  p_method TEXT DEFAULT 'QR_SCAN',
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_clean_code TEXT := upper(trim(COALESCE(p_code, '')));
  v_clean_token TEXT := upper(trim(COALESCE(p_token, '')));
  v_pass public.teacher_passes%ROWTYPE;
  v_teacher public.teachers%ROWTYPE;
  v_att public.teacher_attendance%ROWTYPE;
BEGIN
  IF NOT public._teacher_is_scanner() THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHORIZED', 'message', 'Scanner permission required.');
  END IF;

  SELECT * INTO v_pass FROM public.teacher_passes
  WHERE upper(pass_id) = v_clean_code OR upper(token) = v_clean_code
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.teacher_scan_logs (pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_clean_code, 'ENTRY_SCAN', 'INVALID_PASS', FALSE, 'INVALID PASS', p_gate_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_PASS', 'message', 'INVALID PASS');
  END IF;

  IF v_clean_token <> '' AND upper(v_pass.token) <> v_clean_token THEN
    INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_pass.teacher_id, v_pass.pass_id, 'ENTRY_SCAN', 'INVALID_PASS', FALSE, 'Token mismatch', p_gate_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_PASS', 'message', 'INVALID PASS');
  END IF;

  SELECT * INTO v_teacher FROM public.teachers WHERE id = v_pass.teacher_id FOR UPDATE;
  IF v_teacher.is_deleted OR NOT v_pass.is_current OR v_pass.status = 'REVOKED' THEN
    INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_teacher.id, v_pass.pass_id, 'ENTRY_SCAN', 'REVOKED_PASS', FALSE, 'REVOKED PASS', p_gate_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object('success', false, 'code', 'REVOKED_PASS', 'message', 'REVOKED PASS');
  END IF;

  IF v_pass.status = 'SUSPENDED' THEN
    RETURN jsonb_build_object('success', false, 'code', 'SUSPENDED_PASS', 'message', 'SUSPENDED PASS');
  END IF;

  IF v_pass.status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INACTIVE_PASS', 'message', 'INACTIVE PASS');
  END IF;

  SELECT * INTO v_att FROM public.teacher_attendance
  WHERE teacher_id = v_teacher.id AND status = 'CHECKED_IN' LIMIT 1;

  IF FOUND THEN
    INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_teacher.id, v_pass.pass_id, 'DUPLICATE_ENTRY', 'ALREADY_CHECKED_IN', FALSE, 'ALREADY CHECKED IN', p_gate_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object(
      'success', false,
      'code', 'ALREADY_CHECKED_IN',
      'message', 'ALREADY CHECKED IN',
      'checked_in_at', v_att.checked_in_at,
      'teacher', to_jsonb(v_teacher),
      'pass_id', v_pass.pass_id
    );
  END IF;

  INSERT INTO public.teacher_attendance (
    teacher_id, pass_id, gate_id, operator_id, operator_name, verification_method, reason
  ) VALUES (
    v_teacher.id, v_pass.pass_id, COALESCE(p_gate_id, 'Main Gate'), p_operator_id, p_operator_name,
    COALESCE(p_method, 'QR_SCAN'), p_reason
  )
  RETURNING * INTO v_att;

  INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
  VALUES (v_teacher.id, v_pass.pass_id, 'ENTRY_CHECK_IN', 'ENTRY_SUCCESSFUL', TRUE, 'ENTRY SUCCESSFUL', p_gate_id, p_operator_id, p_operator_name, p_method);

  IF p_method = 'MANUAL' THEN
    INSERT INTO public.teacher_audit_logs (action_type, actor_id, actor_name, teacher_id, pass_id, reason, updated_values, reference_id)
    VALUES ('MANUAL_ENTRY', p_operator_id, p_operator_name, v_teacher.id, v_pass.pass_id, p_reason, to_jsonb(v_att), v_att.id::text);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'code', 'ENTRY_SUCCESSFUL',
    'message', 'ENTRY SUCCESSFUL',
    'attendance', to_jsonb(v_att),
    'teacher', to_jsonb(v_teacher),
    'pass_id', v_pass.pass_id
  );
END;
$$;

-- 5f. Atomic Meal Redemption + Inventory Deduction (prevents double-redemption)
CREATE OR REPLACE FUNCTION public.rpc_teacher_redeem_meal(
  p_code TEXT,
  p_session_key TEXT,
  p_token TEXT DEFAULT NULL,
  p_counter_id TEXT DEFAULT 'Teacher Counter',
  p_operator_id TEXT DEFAULT 'OPERATOR',
  p_operator_name TEXT DEFAULT 'Operator',
  p_method TEXT DEFAULT 'QR_SCAN',
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_clean_code TEXT := upper(trim(COALESCE(p_code, '')));
  v_clean_token TEXT := upper(trim(COALESCE(p_token, '')));
  v_session public.teacher_meal_sessions%ROWTYPE;
  v_pass public.teacher_passes%ROWTYPE;
  v_teacher public.teachers%ROWTYPE;
  v_eligible BOOLEAN;
  v_redemption public.teacher_meal_redemptions%ROWTYPE;
  v_msg TEXT;
BEGIN
  IF NOT public._teacher_is_scanner() THEN
    RETURN jsonb_build_object('success', false, 'code', 'UNAUTHORIZED', 'message', 'Scanner permission required.');
  END IF;

  SELECT * INTO v_session FROM public.teacher_meal_sessions WHERE session_key = lower(trim(p_session_key));
  IF NOT FOUND OR NOT v_session.is_enabled THEN
    RETURN jsonb_build_object('success', false, 'code', 'SESSION_DISABLED', 'message', 'Meal session is disabled.');
  END IF;

  SELECT * INTO v_pass FROM public.teacher_passes
  WHERE upper(pass_id) = v_clean_code OR upper(token) = v_clean_code
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.teacher_scan_logs (pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_clean_code, upper(v_session.session_key) || '_SCAN', 'INVALID_PASS', FALSE, 'INVALID PASS', p_counter_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_PASS', 'message', 'INVALID PASS');
  END IF;

  IF v_clean_token <> '' AND upper(v_pass.token) <> v_clean_token THEN
    RETURN jsonb_build_object('success', false, 'code', 'INVALID_PASS', 'message', 'INVALID PASS');
  END IF;

  SELECT * INTO v_teacher FROM public.teachers WHERE id = v_pass.teacher_id FOR UPDATE;
  IF v_teacher.is_deleted OR NOT v_pass.is_current OR v_pass.status = 'REVOKED' THEN
    RETURN jsonb_build_object('success', false, 'code', 'REVOKED_PASS', 'message', 'REVOKED PASS');
  END IF;

  IF v_pass.status = 'SUSPENDED' THEN
    RETURN jsonb_build_object('success', false, 'code', 'SUSPENDED_PASS', 'message', 'SUSPENDED PASS');
  END IF;

  IF v_pass.status <> 'ACTIVE' THEN
    RETURN jsonb_build_object('success', false, 'code', 'INACTIVE_PASS', 'message', 'INACTIVE PASS');
  END IF;

  IF v_session.require_entry_before_meal THEN
    IF NOT EXISTS (SELECT 1 FROM public.teacher_attendance WHERE teacher_id = v_teacher.id AND status = 'CHECKED_IN') THEN
      RETURN jsonb_build_object('success', false, 'code', 'ENTRY_REQUIRED', 'message', 'NOT ELIGIBLE (Entry Required First)');
    END IF;
  END IF;

  SELECT COALESCE(e.is_eligible, v_session.default_eligible) INTO v_eligible
  FROM public.teacher_meal_sessions s
  LEFT JOIN public.teacher_meal_entitlements e ON e.teacher_id = v_teacher.id AND e.session_key = s.session_key
  WHERE s.session_key = v_session.session_key;

  IF NOT COALESCE(v_eligible, FALSE) THEN
    INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_teacher.id, v_pass.pass_id, upper(v_session.session_key) || '_SCAN', 'NOT_ELIGIBLE', FALSE, 'NOT ELIGIBLE', p_counter_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object('success', false, 'code', 'NOT_ELIGIBLE', 'message', 'NOT ELIGIBLE');
  END IF;

  SELECT * INTO v_redemption FROM public.teacher_meal_redemptions
  WHERE teacher_id = v_teacher.id AND session_key = v_session.session_key AND status = 'COLLECTED'
  LIMIT 1;

  IF FOUND THEN
    INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
    VALUES (v_teacher.id, v_pass.pass_id, 'DUPLICATE_MEAL', 'ALREADY_COLLECTED', FALSE, 'ALREADY COLLECTED', p_counter_id, p_operator_id, p_operator_name, p_method);
    RETURN jsonb_build_object(
      'success', false,
      'code', 'ALREADY_COLLECTED',
      'message', 'ALREADY COLLECTED',
      'collected_at', v_redemption.collected_at,
      'teacher', to_jsonb(v_teacher),
      'pass_id', v_pass.pass_id
    );
  END IF;

  INSERT INTO public.teacher_meal_redemptions (
    teacher_id, session_key, pass_id, counter_id, operator_id, operator_name, verification_method, reason
  ) VALUES (
    v_teacher.id, v_session.session_key, v_pass.pass_id, COALESCE(p_counter_id, 'Teacher Counter'),
    p_operator_id, p_operator_name, COALESCE(p_method, 'QR_SCAN'), p_reason
  )
  RETURNING * INTO v_redemption;

  -- Deduct 1 unit from food inventory ledger atomically
  INSERT INTO public.teacher_inventory_transactions (
    session_key, tx_type, quantity, reference_id, reason, actor_id, actor_name
  ) VALUES (
    v_session.session_key, 'DISTRIBUTED', -1, v_redemption.id::text,
    'Teacher meal collected: ' || v_pass.pass_id, p_operator_id, p_operator_name
  );

  v_msg := upper(v_session.display_name_en) || ' SUCCESSFULLY COLLECTED';

  INSERT INTO public.teacher_scan_logs (teacher_id, pass_id, activity_type, result_code, is_success, message, gate_or_counter, operator_id, operator_name, verification_method)
  VALUES (v_teacher.id, v_pass.pass_id, upper(v_session.session_key) || '_COLLECTED', 'MEAL_COLLECTED', TRUE, v_msg, p_counter_id, p_operator_id, p_operator_name, p_method);

  IF p_method = 'MANUAL' THEN
    INSERT INTO public.teacher_audit_logs (action_type, actor_id, actor_name, teacher_id, pass_id, reason, updated_values, reference_id)
    VALUES ('MANUAL_MEAL', p_operator_id, p_operator_name, v_teacher.id, v_pass.pass_id, p_reason, to_jsonb(v_redemption), v_redemption.id::text);
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'code', 'MEAL_COLLECTED',
    'message', v_msg,
    'redemption', to_jsonb(v_redemption),
    'teacher', to_jsonb(v_teacher),
    'pass_id', v_pass.pass_id
  );
END;
$$;

-- 5g. Audited Transaction Reversal (never erases historical records)
CREATE OR REPLACE FUNCTION public.rpc_teacher_reverse_transaction(
  p_kind TEXT, -- 'ATTENDANCE' or 'MEAL'
  p_record_id UUID,
  p_reason TEXT,
  p_actor_id TEXT DEFAULT 'SUPER_ADMIN',
  p_actor_name TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_att public.teacher_attendance%ROWTYPE;
  v_meal public.teacher_meal_redemptions%ROWTYPE;
BEGIN
  IF NOT public._teacher_is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED');
  END IF;
  IF p_reason IS NULL OR trim(p_reason) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'REASON_REQUIRED', 'message', 'A reason is mandatory for reversal.');
  END IF;

  IF upper(p_kind) = 'ATTENDANCE' THEN
    UPDATE public.teacher_attendance
    SET status = 'REVERSED', reversed_by = p_actor_name, reversed_at = NOW(), reversal_reason = trim(p_reason)
    WHERE id = p_record_id AND status = 'CHECKED_IN'
    RETURNING * INTO v_att;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND');
    END IF;
    INSERT INTO public.teacher_audit_logs (action_type, actor_id, actor_name, teacher_id, pass_id, reason, reference_id)
    VALUES ('ATTENDANCE_REVERSED', p_actor_id, p_actor_name, v_att.teacher_id, v_att.pass_id, trim(p_reason), v_att.id::text);
    RETURN jsonb_build_object('success', true);
  ELSIF upper(p_kind) = 'MEAL' THEN
    UPDATE public.teacher_meal_redemptions
    SET status = 'REVERSED', reversed_by = p_actor_name, reversed_at = NOW(), reversal_reason = trim(p_reason)
    WHERE id = p_record_id AND status = 'COLLECTED'
    RETURNING * INTO v_meal;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND');
    END IF;
    -- Restore 1 unit to inventory ledger
    INSERT INTO public.teacher_inventory_transactions (session_key, tx_type, quantity, reference_id, reason, actor_id, actor_name)
    VALUES (v_meal.session_key, 'REVERSAL', 1, v_meal.id::text, 'Reversal: ' || trim(p_reason), p_actor_id, p_actor_name);
    INSERT INTO public.teacher_audit_logs (action_type, actor_id, actor_name, teacher_id, pass_id, reason, reference_id)
    VALUES ('MEAL_REVERSED', p_actor_id, p_actor_name, v_meal.teacher_id, v_meal.pass_id, trim(p_reason), v_meal.id::text);
    RETURN jsonb_build_object('success', true);
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'INVALID_KIND');
END;
$$;

-- 5h. Soft Delete & Safe Restore (restore does NOT reactivate revoked QR)
CREATE OR REPLACE FUNCTION public.rpc_teacher_soft_delete(
  p_teacher_id UUID,
  p_reason TEXT,
  p_actor_id TEXT DEFAULT 'SUPER_ADMIN',
  p_actor_name TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_pass_id TEXT;
BEGIN
  IF NOT public._teacher_is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED');
  END IF;

  SELECT pass_id INTO v_pass_id FROM public.teacher_passes WHERE teacher_id = p_teacher_id AND is_current = TRUE;

  UPDATE public.teachers
  SET is_deleted = TRUE, deleted_at = NOW(), deleted_by = p_actor_name, deletion_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Deleted by Super Admin'), updated_at = NOW()
  WHERE id = p_teacher_id;

  UPDATE public.teacher_passes
  SET status = 'DELETED', revoked_by = p_actor_name, revoked_at = NOW(), revocation_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Pass deleted'), updated_at = NOW()
  WHERE teacher_id = p_teacher_id AND is_current = TRUE;

  INSERT INTO public.teacher_audit_logs (action_type, actor_id, actor_name, teacher_id, pass_id, reason)
  VALUES ('PASS_DELETED', p_actor_id, p_actor_name, p_teacher_id, v_pass_id, p_reason);

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_teacher_restore(
  p_teacher_id UUID,
  p_reason TEXT DEFAULT 'Restored from Deleted Passes',
  p_actor_id TEXT DEFAULT 'SUPER_ADMIN',
  p_actor_name TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_pass_id TEXT;
BEGIN
  IF NOT public._teacher_is_admin() THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED');
  END IF;

  SELECT pass_id INTO v_pass_id FROM public.teacher_passes WHERE teacher_id = p_teacher_id AND is_current = TRUE;

  -- Restoring sets teacher back to active list, but keeps the old credential INACTIVE
  -- so a previously revoked QR is NOT silently reactivated.
  UPDATE public.teachers
  SET is_deleted = FALSE, deleted_at = NULL, deleted_by = NULL, deletion_reason = NULL, updated_at = NOW()
  WHERE id = p_teacher_id;

  UPDATE public.teacher_passes
  SET status = 'INACTIVE', updated_at = NOW()
  WHERE teacher_id = p_teacher_id AND is_current = TRUE AND status = 'DELETED';

  INSERT INTO public.teacher_audit_logs (action_type, actor_id, actor_name, teacher_id, pass_id, reason)
  VALUES ('PASS_RESTORED', p_actor_id, p_actor_name, p_teacher_id, v_pass_id, p_reason);

  RETURN jsonb_build_object('success', true);
END;
$$;

-- Grants for authenticated users (internal checks enforce roles)
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_create_with_pass FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_reissue_pass FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_verify_pass FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_check_in FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_redeem_meal FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_reverse_transaction FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_soft_delete FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.rpc_teacher_restore FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.rpc_teacher_create_with_pass TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_reissue_pass TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_verify_pass TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_check_in TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_redeem_meal TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_reverse_transaction TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_soft_delete TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_teacher_restore TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. SUPABASE REALTIME PUBLICATION
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOR tbl IN
      SELECT unnest(ARRAY[
        'teachers',
        'teacher_passes',
        'teacher_attendance',
        'teacher_meal_sessions',
        'teacher_meal_entitlements',
        'teacher_meal_redemptions',
        'teacher_inventory_transactions',
        'teacher_scan_logs'
      ])
    LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', tbl);
      EXCEPTION WHEN duplicate_object THEN
        NULL;
      END;
    END LOOP;
  END IF;
END $$;
