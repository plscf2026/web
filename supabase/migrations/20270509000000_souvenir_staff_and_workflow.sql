-- ============================================================================
-- MIGRATION: 20270509000000_souvenir_staff_and_workflow.sql
-- PROJECT:   PLSC Faridpur 65 Years Reunion — Isolated Souvenir Staff, RBAC &
--            Strict Two-Stage Editorial Approval + Publication Workflow
-- SAFETY:
--   * Strictly ADDITIVE — modifies ONLY souvenir_* objects.
--   * Zero changes to registrations_2027, donations*, payment_transactions,
--     financial_ledger, admin_accounts, staff_accounts, existing triggers/RLS.
--   * Souvenir Staff are NEVER stored in admin_accounts or staff_accounts,
--     so existing admin/finance/registration/scanner portals reject them automatically.
-- ============================================================================

BEGIN;

-- ── 1. ROLES & PERMISSIONS CATALOG ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_roles (
  id             TEXT PRIMARY KEY,
  title_bn       TEXT NOT NULL,
  title_en       TEXT NOT NULL,
  description_bn TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  classification TEXT NOT NULL CHECK (classification IN ('teacher','student','both')),
  sort_order     INTEGER NOT NULL DEFAULT 0,
  is_system      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.souvenir_roles (id, title_bn, title_en, description_bn, description_en, classification, sort_order)
VALUES
  ('teacher_reviewer', 'শিক্ষক পর্যালোচক (Teacher Reviewer)', 'Teacher Reviewer',
   'জমা পড়া লেখা পড়া, নোট যোগ করা ও অনুমোদন/বাতিল/সংশোধন করতে পারবেন',
   'Can read submissions, add editorial notes, and approve, reject, or request corrections', 'teacher', 1),
  ('teacher_editor', 'শিক্ষক সম্পাদক (Teacher Editor)', 'Teacher Editor',
   'লেখা ও শিরোনাম সম্পাদনা, বিভাগ পরিবর্তন ও অনুমোদন করতে পারবেন',
   'Can read, edit writing, titles, categories, attachments, and approve/reject submissions', 'teacher', 2),
  ('student_editor', 'শিক্ষার্থী সম্পাদক (Student Editor)', 'Student Editor',
   'বানান ও বিন্যাস ঠিক করা, লেখা সম্পাদনা ও অনুমোদন/সংশোধন পাঠাতে পারবেন',
   'Can edit spelling/formatting, edit titles, and approve/reject or request corrections', 'student', 3),
  ('student_reviewer', 'শিক্ষার্থী পর্যালোচক (Student Reviewer)', 'Student Reviewer',
   'লেখা পড়া, প্রাথমিক নোট যোগ ও অনুমোদন/সংশোধন অনুরোধ করতে পারবেন',
   'Can review assigned/all submissions, add notes, and approve or request corrections', 'student', 4),
  ('read_only_viewer', 'শুধুমাত্র পাঠক (Read-Only Viewer)', 'Read-Only Viewer',
   'শুধুমাত্র জমা পড়া স্মরণিকা ও সংযুক্ত ফাইল দেখতে পারবেন',
   'Can only view submissions and search without making changes', 'both', 5),
  ('custom_editorial_staff', 'কাস্টম কর্মী (Custom Editorial Staff)', 'Custom Editorial Staff',
   'সুপার অ্যাডমিন কর্তৃক নির্ধারিত স্বতন্ত্র অনুমতি অনুযায়ী কাজ করবেন',
   'Custom permission set configured individually by Super Admin', 'both', 6)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.souvenir_permissions (
  key            TEXT PRIMARY KEY,
  label_bn       TEXT NOT NULL,
  label_en       TEXT NOT NULL,
  description_bn TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  sort_order     INTEGER NOT NULL DEFAULT 0
);

INSERT INTO public.souvenir_permissions (key, label_bn, label_en, description_bn, description_en, sort_order)
VALUES
  ('view_submissions',         'সকল জমা দেখুন',               'View All Submissions',      'সকল স্মরণিকা ও সংযুক্ত ফাইল দেখা',               'Read all non-deleted souvenir submissions', 1),
  ('view_assigned_submissions','নির্ধারিত জমা দেখুন',        'View Assigned Submissions', 'শুধুমাত্র দায়িত্বপ্রাপ্ত স্মরণিকা দেখা',          'Read submissions or categories assigned to staff member', 2),
  ('edit_content',             'মূল লেখা সম্পাদনা',           'Edit Written Content',      'বানান, ব্যাকরণ ও অনুচ্ছেদ সম্পাদনা',              'Edit HTML/plain story body content', 3),
  ('edit_titles',              'শিরোনাম সম্পাদনা',            'Edit Titles',               'স্মরণিকার শিরোনাম পরিবর্তন',                     'Update submission titles', 4),
  ('edit_categories',          'বিভাগ পরিবর্তন',              'Edit Categories',           'স্মরণিকার ক্যাটাগরি পরিবর্তন',                   'Change submission categories', 5),
  ('replace_attachments',      'ছবি/ফাইল পরিবর্তন',            'Replace Attachments',       'সংযুক্ত ছবি বা ফাইল প্রতিস্থাপন',                 'Upload replacement media attachments', 6),
  ('approve_submissions',      'অনুমোদন (প্রকাশের অপেক্ষায়)', 'Approve Submissions',       'অনুমোদন দিয়ে Waiting for Publication কিউতে পাঠানো', 'Move reviewed item to Approved — Waiting for Publication', 7),
  ('reject_submissions',       'বাতিল (রিজেক্ট) করুন',        'Reject Submissions',        'কারণ উল্লেখসহ স্মরণিকা বাতিল করা',                'Mark submission as Rejected with reason', 8),
  ('request_corrections',      'সংশোধনের নির্দেশ দিন',       'Request Corrections',       'লেখককে সংশোধনের জন্য ফেরত পাঠানো',               'Return submission to contributor for correction', 9),
  ('add_editorial_notes',      'সম্পাদকীয় নোট যোগ',          'Add Editorial Notes',       'অভ্যন্তরীণ সম্পাদকীয় মন্তব্য লেখা',             'Record internal editorial notes', 10),
  ('use_search_filters',       'স্মার্ট সার্চ ও ফিল্টার',      'Use Search & Filters',      'অনুসন্ধান ও ফিল্টার টুল ব্যবহার করা',             'Use search and filter tools in editorial workspace', 11),
  ('view_own_activity',        'নিজ কার্যক্রম দেখা',           'View Own Activity',         'নিজের সম্পাদনা ও পর্যালোচনার ইতিহাস দেখা',        'View personal editorial activity log', 12)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.souvenir_role_permissions (
  role_id        TEXT NOT NULL REFERENCES public.souvenir_roles(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES public.souvenir_permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_key)
);

INSERT INTO public.souvenir_role_permissions (role_id, permission_key)
SELECT r.role_id, p.perm
FROM (VALUES
  ('teacher_editor', 'view_submissions'),
  ('teacher_editor', 'view_assigned_submissions'),
  ('teacher_editor', 'edit_content'),
  ('teacher_editor', 'edit_titles'),
  ('teacher_editor', 'edit_categories'),
  ('teacher_editor', 'replace_attachments'),
  ('teacher_editor', 'approve_submissions'),
  ('teacher_editor', 'reject_submissions'),
  ('teacher_editor', 'request_corrections'),
  ('teacher_editor', 'add_editorial_notes'),
  ('teacher_editor', 'use_search_filters'),
  ('teacher_editor', 'view_own_activity'),

  ('teacher_reviewer', 'view_submissions'),
  ('teacher_reviewer', 'view_assigned_submissions'),
  ('teacher_reviewer', 'approve_submissions'),
  ('teacher_reviewer', 'reject_submissions'),
  ('teacher_reviewer', 'request_corrections'),
  ('teacher_reviewer', 'add_editorial_notes'),
  ('teacher_reviewer', 'use_search_filters'),
  ('teacher_reviewer', 'view_own_activity'),

  ('student_editor', 'view_submissions'),
  ('student_editor', 'view_assigned_submissions'),
  ('student_editor', 'edit_content'),
  ('student_editor', 'edit_titles'),
  ('student_editor', 'approve_submissions'),
  ('student_editor', 'reject_submissions'),
  ('student_editor', 'request_corrections'),
  ('student_editor', 'add_editorial_notes'),
  ('student_editor', 'use_search_filters'),
  ('student_editor', 'view_own_activity'),

  ('student_reviewer', 'view_submissions'),
  ('student_reviewer', 'view_assigned_submissions'),
  ('student_reviewer', 'approve_submissions'),
  ('student_reviewer', 'reject_submissions'),
  ('student_reviewer', 'request_corrections'),
  ('student_reviewer', 'add_editorial_notes'),
  ('student_reviewer', 'use_search_filters'),
  ('student_reviewer', 'view_own_activity'),

  ('read_only_viewer', 'view_submissions'),
  ('read_only_viewer', 'use_search_filters'),
  ('read_only_viewer', 'view_own_activity')
) AS x(role_id, perm)
JOIN (SELECT id AS role_id FROM public.souvenir_roles) r ON r.role_id = x.role_id
JOIN (SELECT key AS perm FROM public.souvenir_permissions) p ON p.perm = x.perm
ON CONFLICT DO NOTHING;

-- ── 2. SOUVENIR STAFF PROFILES & INDIVIDUAL PERMISSION OVERRIDES ──────────────
CREATE TABLE IF NOT EXISTS public.souvenir_staff (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_code             TEXT NOT NULL UNIQUE,
  auth_user_id           UUID NOT NULL UNIQUE,
  full_name              TEXT NOT NULL,
  login_id               TEXT NOT NULL UNIQUE,
  auth_email             TEXT NOT NULL UNIQUE,
  display_email          TEXT NOT NULL DEFAULT '',
  mobile_number          TEXT NOT NULL DEFAULT '',
  designation            TEXT NOT NULL DEFAULT '',
  classification         TEXT NOT NULL CHECK (classification IN ('teacher','student')),
  role_id                TEXT NOT NULL REFERENCES public.souvenir_roles(id),
  status                 TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended')),
  must_change_password   BOOLEAN NOT NULL DEFAULT true,
  expires_at             TIMESTAMPTZ,
  last_login_at          TIMESTAMPTZ,
  last_activity_at       TIMESTAMPTZ,
  failed_login_attempts  INTEGER NOT NULL DEFAULT 0,
  locked_until           TIMESTAMPTZ,
  created_by             UUID,
  created_by_name        TEXT NOT NULL DEFAULT 'Super Admin',
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_souvenir_staff_login_lower
  ON public.souvenir_staff (lower(login_id));
CREATE INDEX IF NOT EXISTS idx_souvenir_staff_status_class
  ON public.souvenir_staff (status, classification, created_at DESC);

DROP TRIGGER IF EXISTS trg_souvenir_staff_updated_at ON public.souvenir_staff;
CREATE TRIGGER trg_souvenir_staff_updated_at
  BEFORE UPDATE ON public.souvenir_staff
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

CREATE TABLE IF NOT EXISTS public.souvenir_staff_permissions (
  staff_id       UUID NOT NULL REFERENCES public.souvenir_staff(id) ON DELETE CASCADE,
  permission_key TEXT NOT NULL REFERENCES public.souvenir_permissions(key) ON DELETE CASCADE,
  granted        BOOLEAN NOT NULL DEFAULT true,
  updated_by     UUID,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (staff_id, permission_key)
);

-- ── 3. EXTEND SOUVENIR_SUBMISSIONS FOR TWO-STAGE WORKFLOW & ASSIGNMENTS ───────
ALTER TABLE public.souvenir_submissions
  ADD COLUMN IF NOT EXISTS approved_by_staff_id     UUID REFERENCES public.souvenir_staff(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by_staff_name   TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS approved_revision_number INTEGER,
  ADD COLUMN IF NOT EXISTS last_edited_by_id        UUID,
  ADD COLUMN IF NOT EXISTS last_edited_by_name      TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS last_edited_by_role      TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS assigned_to_staff_id     UUID REFERENCES public.souvenir_staff(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_at              TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_deadline          TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS editorial_notes          TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS version_stamp            INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS deleted_by               UUID,
  ADD COLUMN IF NOT EXISTS deleted_reason           TEXT NOT NULL DEFAULT '';

ALTER TABLE public.souvenir_submissions
  DROP CONSTRAINT IF EXISTS souvenir_submissions_moderation_status_check;
ALTER TABLE public.souvenir_submissions
  ADD CONSTRAINT souvenir_submissions_moderation_status_check
  CHECK (moderation_status IN ('pending','under_review','approved','rejected','correction_requested','archived'));

ALTER TABLE public.souvenir_submissions
  DROP CONSTRAINT IF EXISTS souvenir_submissions_publication_status_check;
ALTER TABLE public.souvenir_submissions
  ADD CONSTRAINT souvenir_submissions_publication_status_check
  CHECK (publication_status IN ('unpublished','waiting_for_publication','draft','published','withdrawn'));

CREATE INDEX IF NOT EXISTS idx_souvenir_sub_waiting_pub
  ON public.souvenir_submissions (approved_at DESC NULLS LAST, created_at DESC)
  WHERE moderation_status = 'approved' AND publication_status IN ('waiting_for_publication','draft') AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_souvenir_sub_assigned_staff
  ON public.souvenir_submissions (assigned_to_staff_id, moderation_status, created_at DESC)
  WHERE is_deleted = false;

-- ── 4. ASSIGNMENTS, STAFF ACTIVITY & GLOBAL NOTIFICATIONS ─────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_staff_assignments (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id    UUID REFERENCES public.souvenir_submissions(id) ON DELETE CASCADE,
  category_id      TEXT REFERENCES public.souvenir_categories(id) ON DELETE CASCADE,
  staff_id         UUID NOT NULL REFERENCES public.souvenir_staff(id) ON DELETE CASCADE,
  assigned_by      UUID,
  assigned_by_name TEXT NOT NULL DEFAULT 'Super Admin',
  deadline         TIMESTAMPTZ,
  notes            TEXT NOT NULL DEFAULT '',
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (submission_id IS NOT NULL OR category_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_souvenir_assign_staff
  ON public.souvenir_staff_assignments (staff_id, is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_souvenir_assign_cat
  ON public.souvenir_staff_assignments (category_id, is_active);

CREATE TABLE IF NOT EXISTS public.souvenir_staff_activity (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id       UUID REFERENCES public.souvenir_staff(id) ON DELETE SET NULL,
  staff_name     TEXT NOT NULL,
  classification TEXT NOT NULL DEFAULT '',
  designation    TEXT NOT NULL DEFAULT '',
  action         TEXT NOT NULL,
  submission_id  UUID REFERENCES public.souvenir_submissions(id) ON DELETE SET NULL,
  tracking_id    TEXT NOT NULL DEFAULT '',
  revision_id    UUID,
  previous_state JSONB,
  new_state      JSONB,
  notes          TEXT NOT NULL DEFAULT '',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_souvenir_staff_act_staff_time
  ON public.souvenir_staff_activity (staff_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_souvenir_staff_act_action
  ON public.souvenir_staff_activity (action, created_at DESC);

-- Prevent modification or deletion of audit logs & staff activity logs
CREATE OR REPLACE FUNCTION public.souvenir_prevent_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit and activity logs are immutable and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_souvenir_audit_immutable ON public.souvenir_audit_logs;
CREATE TRIGGER trg_souvenir_audit_immutable
  BEFORE UPDATE OR DELETE ON public.souvenir_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_prevent_log_mutation();

DROP TRIGGER IF EXISTS trg_souvenir_staff_act_immutable ON public.souvenir_staff_activity;
CREATE TRIGGER trg_souvenir_staff_act_immutable
  BEFORE UPDATE OR DELETE ON public.souvenir_staff_activity
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_prevent_log_mutation();

CREATE TABLE IF NOT EXISTS public.souvenir_notifications (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_type     TEXT NOT NULL CHECK (recipient_type IN ('super_admin','staff')),
  recipient_staff_id UUID REFERENCES public.souvenir_staff(id) ON DELETE CASCADE,
  event_type         TEXT NOT NULL,
  title_bn           TEXT NOT NULL,
  title_en           TEXT NOT NULL,
  message_bn         TEXT NOT NULL DEFAULT '',
  message_en         TEXT NOT NULL DEFAULT '',
  submission_id      UUID REFERENCES public.souvenir_submissions(id) ON DELETE CASCADE,
  tracking_id        TEXT NOT NULL DEFAULT '',
  is_read            BOOLEAN NOT NULL DEFAULT false,
  read_at            TIMESTAMPTZ,
  created_by_name    TEXT NOT NULL DEFAULT 'System',
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_souvenir_notif_admin
  ON public.souvenir_notifications (recipient_type, is_read, created_at DESC)
  WHERE recipient_type = 'super_admin';
CREATE INDEX IF NOT EXISTS idx_souvenir_notif_staff
  ON public.souvenir_notifications (recipient_staff_id, is_read, created_at DESC)
  WHERE recipient_type = 'staff';

-- ── 5. SECURITY HELPERS FOR ACTIVE SOUVENIR STAFF & PERMISSIONS ───────────────
CREATE OR REPLACE FUNCTION public.souvenir_current_staff_row()
RETURNS public.souvenir_staff
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT s.*
  FROM public.souvenir_staff s
  WHERE auth.uid() IS NOT NULL
    AND s.auth_user_id = auth.uid()
    AND s.status = 'active'
    AND (s.expires_at IS NULL OR s.expires_at > now())
  LIMIT 1
$$;

CREATE OR REPLACE FUNCTION public.souvenir_is_active_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.souvenir_staff s
    WHERE auth.uid() IS NOT NULL
      AND s.auth_user_id = auth.uid()
      AND s.status = 'active'
      AND (s.expires_at IS NULL OR s.expires_at > now())
  )
$$;

CREATE OR REPLACE FUNCTION public.souvenir_staff_effective_permissions(p_staff_id UUID)
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(array_agg(perm_key ORDER BY sort_order), '{}')
  FROM (
    SELECT p.key AS perm_key, p.sort_order
    FROM public.souvenir_permissions p
    JOIN public.souvenir_staff st ON st.id = p_staff_id
    LEFT JOIN public.souvenir_role_permissions rp
      ON rp.role_id = st.role_id AND rp.permission_key = p.key
    LEFT JOIN public.souvenir_staff_permissions sp
      ON sp.staff_id = st.id AND sp.permission_key = p.key
    WHERE st.status = 'active'
      AND (st.expires_at IS NULL OR st.expires_at > now())
      AND COALESCE(sp.granted, rp.permission_key IS NOT NULL, false) = true
  ) q
$$;

CREATE OR REPLACE FUNCTION public.souvenir_staff_has_permission(p_perm TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.souvenir_staff st
    LEFT JOIN public.souvenir_role_permissions rp
      ON rp.role_id = st.role_id AND rp.permission_key = p_perm
    LEFT JOIN public.souvenir_staff_permissions sp
      ON sp.staff_id = st.id AND sp.permission_key = p_perm
    WHERE auth.uid() IS NOT NULL
      AND st.auth_user_id = auth.uid()
      AND st.status = 'active'
      AND st.must_change_password = false
      AND (st.expires_at IS NULL OR st.expires_at > now())
      AND p_perm IN (
        'view_submissions','view_assigned_submissions','edit_content','edit_titles',
        'edit_categories','replace_attachments','approve_submissions','reject_submissions',
        'request_corrections','add_editorial_notes','use_search_filters','view_own_activity'
      )
      AND COALESCE(sp.granted, rp.permission_key IS NOT NULL, false) = true
  )
$$;

CREATE OR REPLACE FUNCTION public.souvenir_staff_can_access_submission(p_staff_id UUID, p_sub_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.souvenir_submissions s
    JOIN public.souvenir_staff st ON st.id = p_staff_id
    WHERE s.id = p_sub_id
      AND s.is_deleted = false
      AND st.status = 'active'
      AND st.must_change_password = false
      AND (st.expires_at IS NULL OR st.expires_at > now())
      AND (
        'view_submissions' = ANY(public.souvenir_staff_effective_permissions(p_staff_id))
        OR (
          'view_assigned_submissions' = ANY(public.souvenir_staff_effective_permissions(p_staff_id))
          AND (
            s.assigned_to_staff_id = p_staff_id
            OR EXISTS (
              SELECT 1 FROM public.souvenir_staff_assignments a
              WHERE a.staff_id = p_staff_id
                AND a.is_active = true
                AND (a.submission_id = s.id OR a.category_id = s.category_id)
            )
          )
        )
      )
  )
$$;

-- Storage read predicate for authorized active Souvenir Staff (preview only; never delete)
CREATE OR REPLACE FUNCTION public.souvenir_is_storage_object_staff_readable(
  p_bucket TEXT,
  p_path   TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    public.souvenir_is_active_staff()
    AND (
      public.souvenir_staff_has_permission('view_submissions')
      OR public.souvenir_staff_has_permission('view_assigned_submissions')
    )
    AND EXISTS (
      SELECT 1
      FROM public.souvenir_attachments a
      JOIN public.souvenir_submissions s ON s.id = a.submission_id
      WHERE (
        (a.bucket_name = p_bucket AND a.storage_path = p_path)
        OR (p_bucket = 'souvenir-thumbnails' AND a.thumbnail_path = p_path)
      )
      AND a.is_deleted = false
      AND s.is_deleted = false
      AND public.souvenir_staff_can_access_submission(
        (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1),
        s.id
      )
    )
$$;

-- ── 6. RLS POLICIES ON NEW TABLES (DEFAULT DENY ALL OTHERS) ───────────────────
ALTER TABLE public.souvenir_roles              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_permissions        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_role_permissions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_staff              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_staff_permissions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_staff_assignments  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_staff_activity     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_notifications      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS souvenir_roles_read ON public.souvenir_roles;
CREATE POLICY souvenir_roles_read ON public.souvenir_roles
  FOR SELECT TO authenticated
  USING (public.is_super_admin_caller() OR public.souvenir_is_active_staff());

DROP POLICY IF EXISTS souvenir_roles_admin ON public.souvenir_roles;
CREATE POLICY souvenir_roles_admin ON public.souvenir_roles
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_perms_read ON public.souvenir_permissions;
CREATE POLICY souvenir_perms_read ON public.souvenir_permissions
  FOR SELECT TO authenticated
  USING (public.is_super_admin_caller() OR public.souvenir_is_active_staff());

DROP POLICY IF EXISTS souvenir_role_perms_read ON public.souvenir_role_permissions;
CREATE POLICY souvenir_role_perms_read ON public.souvenir_role_permissions
  FOR SELECT TO authenticated
  USING (public.is_super_admin_caller() OR public.souvenir_is_active_staff());

DROP POLICY IF EXISTS souvenir_staff_super_admin_all ON public.souvenir_staff;
CREATE POLICY souvenir_staff_super_admin_all ON public.souvenir_staff
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_staff_self_read ON public.souvenir_staff;
CREATE POLICY souvenir_staff_self_read ON public.souvenir_staff
  FOR SELECT TO authenticated
  USING (auth.uid() = auth_user_id AND status = 'active' AND (expires_at IS NULL OR expires_at > now()));

DROP POLICY IF EXISTS souvenir_sp_super_admin_all ON public.souvenir_staff_permissions;
CREATE POLICY souvenir_sp_super_admin_all ON public.souvenir_staff_permissions
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_sp_self_read ON public.souvenir_staff_permissions;
CREATE POLICY souvenir_sp_self_read ON public.souvenir_staff_permissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.souvenir_staff st
      WHERE st.id = staff_id AND st.auth_user_id = auth.uid() AND st.status = 'active'
    )
  );

DROP POLICY IF EXISTS souvenir_assign_super_admin_all ON public.souvenir_staff_assignments;
CREATE POLICY souvenir_assign_super_admin_all ON public.souvenir_staff_assignments
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_assign_staff_self_read ON public.souvenir_staff_assignments;
CREATE POLICY souvenir_assign_staff_self_read ON public.souvenir_staff_assignments
  FOR SELECT TO authenticated
  USING (
    public.souvenir_is_active_staff() AND staff_id = (
      SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1
    )
  );

DROP POLICY IF EXISTS souvenir_staff_act_super_admin_read ON public.souvenir_staff_activity;
CREATE POLICY souvenir_staff_act_super_admin_read ON public.souvenir_staff_activity
  FOR SELECT TO authenticated
  USING (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_staff_act_self_read ON public.souvenir_staff_activity;
CREATE POLICY souvenir_staff_act_self_read ON public.souvenir_staff_activity
  FOR SELECT TO authenticated
  USING (
    public.souvenir_staff_has_permission('view_own_activity')
    AND staff_id = (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1)
  );

DROP POLICY IF EXISTS souvenir_notif_super_admin_all ON public.souvenir_notifications;
CREATE POLICY souvenir_notif_super_admin_all ON public.souvenir_notifications
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_notif_staff_self ON public.souvenir_notifications;
CREATE POLICY souvenir_notif_staff_self ON public.souvenir_notifications
  FOR SELECT TO authenticated
  USING (
    public.souvenir_is_active_staff()
    AND recipient_type = 'staff'
    AND recipient_staff_id = (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1)
  );

DROP POLICY IF EXISTS souvenir_notif_staff_mark_read ON public.souvenir_notifications;
CREATE POLICY souvenir_notif_staff_mark_read ON public.souvenir_notifications
  FOR UPDATE TO authenticated
  USING (
    public.souvenir_is_active_staff()
    AND recipient_type = 'staff'
    AND recipient_staff_id = (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1)
  )
  WITH CHECK (
    public.souvenir_is_active_staff()
    AND recipient_type = 'staff'
    AND recipient_staff_id = (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1)
  );

-- Allow active staff to read submissions via RPC ONLY (direct table select still restricted to super_admin + Realtime read for authorized staff/admin via safe RPC/channel)
DROP POLICY IF EXISTS souvenir_storage_staff_read ON storage.objects;
CREATE POLICY souvenir_storage_staff_read
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails')
  AND public.souvenir_is_storage_object_staff_readable(bucket_id, name)
);

-- Allow authorized active staff to insert replacement attachments into submissions/... path only (NEVER update or delete!)
DROP POLICY IF EXISTS souvenir_storage_staff_upload ON storage.objects;
CREATE POLICY souvenir_storage_staff_upload
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails')
  AND name LIKE 'submissions/%'
  AND public.souvenir_staff_has_permission('replace_attachments')
);

-- ── 7. HARDENED STAFF WORKSPACE RPCs (TWO-STAGE GUARANTEE!) ──────────────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_staff_my_profile()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_st    RECORD;
  v_perms TEXT[];
  v_role  RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_st
  FROM public.souvenir_staff
  WHERE auth_user_id = auth.uid()
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not a registered Souvenir Staff account.';
  END IF;
  IF v_st.status <> 'active' THEN
    RAISE EXCEPTION 'Account is %. Contact Super Admin.', v_st.status;
  END IF;
  IF v_st.expires_at IS NOT NULL AND v_st.expires_at <= now() THEN
    RAISE EXCEPTION 'Staff account access has expired.';
  END IF;

  SELECT * INTO v_role FROM public.souvenir_roles WHERE id = v_st.role_id;
  v_perms := public.souvenir_staff_effective_permissions(v_st.id);

  RETURN jsonb_build_object(
    'id', v_st.id,
    'staffCode', v_st.staff_code,
    'fullName', v_st.full_name,
    'loginId', v_st.login_id,
    'displayEmail', v_st.display_email,
    'mobileNumber', v_st.mobile_number,
    'designation', v_st.designation,
    'classification', v_st.classification,
    'roleId', v_st.role_id,
    'roleTitleBn', COALESCE(v_role.title_bn, v_st.role_id),
    'roleTitleEn', COALESCE(v_role.title_en, v_st.role_id),
    'status', v_st.status,
    'mustChangePassword', v_st.must_change_password,
    'expiresAt', v_st.expires_at,
    'lastLoginAt', v_st.last_login_at,
    'permissions', to_jsonb(v_perms)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_staff_dashboard_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_st          RECORD;
  v_today_start TIMESTAMPTZ := date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka';
  v_sub_stats   JSONB;
  v_my_stats    JSONB;
  v_unread      BIGINT := 0;
BEGIN
  v_st := public.souvenir_current_staff_row();
  IF v_st.id IS NULL OR v_st.must_change_password THEN
    RAISE EXCEPTION 'Unauthorized or password change required.';
  END IF;

  SELECT jsonb_build_object(
    'totalAccessible',      COUNT(*),
    'pendingReview',        COUNT(*) FILTER (WHERE s.moderation_status IN ('pending','under_review')),
    'approvedWaitingCount', COUNT(*) FILTER (WHERE s.moderation_status = 'approved' AND s.publication_status = 'waiting_for_publication'),
    'rejectedCount',        COUNT(*) FILTER (WHERE s.moderation_status = 'rejected'),
    'correctionRequested',  COUNT(*) FILTER (WHERE s.moderation_status = 'correction_requested'),
    'todaySubmissions',     COUNT(*) FILTER (WHERE s.created_at >= v_today_start),
    'assignedToMe',         COUNT(*) FILTER (WHERE s.assigned_to_staff_id = v_st.id)
  ) INTO v_sub_stats
  FROM public.souvenir_submissions s
  WHERE public.souvenir_staff_can_access_submission(v_st.id, s.id);

  SELECT jsonb_build_object(
    'reviewedByMe', COUNT(DISTINCT submission_id) FILTER (WHERE action IN ('STAFF_EDIT','STAFF_APPROVE','STAFF_REJECT','STAFF_CORRECTION','STAFF_START_REVIEW')),
    'approvedByMe', COUNT(*) FILTER (WHERE action = 'STAFF_APPROVE'),
    'rejectedByMe', COUNT(*) FILTER (WHERE action = 'STAFF_REJECT')
  ) INTO v_my_stats
  FROM public.souvenir_staff_activity
  WHERE staff_id = v_st.id;

  SELECT COUNT(*) INTO v_unread
  FROM public.souvenir_notifications
  WHERE recipient_type = 'staff' AND recipient_staff_id = v_st.id AND is_read = false;

  RETURN v_sub_stats || v_my_stats || jsonb_build_object('unreadNotifications', v_unread);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_staff_list_submissions(
  p_page              INTEGER DEFAULT 1,
  p_page_size         INTEGER DEFAULT 25,
  p_search            TEXT DEFAULT NULL,
  p_moderation_status TEXT DEFAULT NULL,
  p_category_id       TEXT DEFAULT NULL,
  p_assigned_only     BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_st     RECORD;
  v_limit  INTEGER := LEAST(100, GREATEST(1, COALESCE(p_page_size, 25)));
  v_offset INTEGER := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(p_page_size, 25))));
  v_search TEXT := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_total  BIGINT := 0;
  v_rows   JSONB := '[]'::jsonb;
BEGIN
  v_st := public.souvenir_current_staff_row();
  IF v_st.id IS NULL OR v_st.must_change_password THEN
    RAISE EXCEPTION 'Unauthorized or password change required.';
  END IF;
  IF NOT (
    public.souvenir_staff_has_permission('view_submissions')
    OR public.souvenir_staff_has_permission('view_assigned_submissions')
  ) THEN
    RAISE EXCEPTION 'Permission denied: submission view permission required.';
  END IF;

  IF v_search IS NOT NULL AND NOT public.souvenir_staff_has_permission('use_search_filters') THEN
    RAISE EXCEPTION 'Permission denied: search permission required.';
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_submissions s
  WHERE public.souvenir_staff_can_access_submission(v_st.id, s.id)
    AND (p_moderation_status IS NULL OR p_moderation_status = '' OR s.moderation_status = p_moderation_status)
    AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
    AND (NOT COALESCE(p_assigned_only, false) OR s.assigned_to_staff_id = v_st.id)
    AND (
      v_search IS NULL
      OR s.tracking_id ILIKE '%' || v_search || '%'
      OR s.title ILIKE '%' || v_search || '%'
      OR s.contributor_name ILIKE '%' || v_search || '%'
      OR s.ssc_batch ILIKE '%' || v_search || '%'
      OR s.content_plain ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', s.id,
      'trackingId', s.tracking_id,
      'contributorName', s.contributor_name,
      'contributorType', s.contributor_type,
      'sscBatch', s.ssc_batch,
      'title', s.title,
      'categoryId', s.category_id,
      'excerpt', s.excerpt,
      'language', s.language,
      'moderationStatus', s.moderation_status,
      'publicationStatus', s.publication_status,
      'currentRevisionNumber', s.current_revision_number,
      'versionStamp', s.version_stamp,
      'approvedByStaffName', s.approved_by_staff_name,
      'lastEditedByName', s.last_edited_by_name,
      'assignedToStaffId', s.assigned_to_staff_id,
      'reviewDeadline', s.review_deadline,
      'createdAt', s.created_at,
      'updatedAt', s.updated_at,
      'attachmentCount', (SELECT COUNT(*) FROM public.souvenir_attachments a WHERE a.submission_id = s.id AND a.is_deleted = false AND a.attachment_role <> 'print_original')
    ) AS row_obj
    FROM public.souvenir_submissions s
    WHERE public.souvenir_staff_can_access_submission(v_st.id, s.id)
      AND (p_moderation_status IS NULL OR p_moderation_status = '' OR s.moderation_status = p_moderation_status)
      AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
      AND (NOT COALESCE(p_assigned_only, false) OR s.assigned_to_staff_id = v_st.id)
      AND (
        v_search IS NULL
        OR s.tracking_id ILIKE '%' || v_search || '%'
        OR s.title ILIKE '%' || v_search || '%'
        OR s.contributor_name ILIKE '%' || v_search || '%'
        OR s.ssc_batch ILIKE '%' || v_search || '%'
        OR s.content_plain ILIKE '%' || v_search || '%'
      )
    ORDER BY (s.moderation_status = 'pending') DESC, s.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  ) q;

  RETURN jsonb_build_object('total', v_total, 'items', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_staff_get_submission(p_submission_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_st   RECORD;
  v_sub  RECORD;
  v_atts JSONB;
  v_revs JSONB;
BEGIN
  v_st := public.souvenir_current_staff_row();
  IF v_st.id IS NULL OR v_st.must_change_password THEN
    RAISE EXCEPTION 'Unauthorized or password change required.';
  END IF;
  IF NOT public.souvenir_staff_can_access_submission(v_st.id, p_submission_id) THEN
    RAISE EXCEPTION 'Permission denied for this submission.';
  END IF;

  SELECT * INTO v_sub FROM public.souvenir_submissions WHERE id = p_submission_id AND is_deleted = false;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'attachmentRole', a.attachment_role,
      'bucketName', a.bucket_name,
      'storagePath', a.storage_path,
      'thumbnailPath', a.thumbnail_path,
      'fileName', a.file_name,
      'mimeType', a.mime_type,
      'originalSizeBytes', a.original_size_bytes,
      'compressedSizeBytes', a.compressed_size_bytes,
      'compressionStatus', a.compression_status,
      'width', a.width,
      'height', a.height,
      'audioDurationSeconds', a.audio_duration_seconds
    ) ORDER BY a.display_order, a.created_at
  ), '[]'::jsonb)
  INTO v_atts
  FROM public.souvenir_attachments a
  WHERE a.submission_id = v_sub.id AND a.is_deleted = false AND a.attachment_role <> 'print_original';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'revisionNumber', r.revision_number,
      'editorRole', r.editor_role,
      'editorName', r.editor_name,
      'title', r.title,
      'contentHtml', r.content_html,
      'revisionStatus', r.revision_status,
      'changeSummary', r.change_summary,
      'createdAt', r.created_at
    ) ORDER BY r.revision_number DESC
  ), '[]'::jsonb)
  INTO v_revs
  FROM public.souvenir_revisions r
  WHERE r.submission_id = v_sub.id;

  -- Note: omits contributor private mobile_number & email cleanly for privacy!
  RETURN jsonb_build_object(
    'id', v_sub.id,
    'trackingId', v_sub.tracking_id,
    'contributorName', v_sub.contributor_name,
    'contributorType', v_sub.contributor_type,
    'sscBatch', v_sub.ssc_batch,
    'title', v_sub.title,
    'categoryId', v_sub.category_id,
    'contentHtml', v_sub.content_html,
    'contentPlain', v_sub.content_plain,
    'language', v_sub.language,
    'moderationStatus', v_sub.moderation_status,
    'publicationStatus', v_sub.publication_status,
    'currentRevisionNumber', v_sub.current_revision_number,
    'versionStamp', v_sub.version_stamp,
    'editorialNotes', v_sub.editorial_notes,
    'rejectionReason', v_sub.rejection_reason,
    'correctionMessage', v_sub.correction_message,
    'approvedByStaffName', v_sub.approved_by_staff_name,
    'approvedAt', v_sub.approved_at,
    'lastEditedByName', v_sub.last_edited_by_name,
    'createdAt', v_sub.created_at,
    'updatedAt', v_sub.updated_at,
    'attachments', v_atts,
    'revisions', v_revs
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_staff_review_action(
  p_submission_id     UUID,
  p_action            TEXT, -- 'save_edit' | 'approve' | 'reject' | 'request_correction' | 'add_note' | 'start_review'
  p_expected_version  INTEGER,
  p_title             TEXT DEFAULT NULL,
  p_category_id       TEXT DEFAULT NULL,
  p_content_html      TEXT DEFAULT NULL,
  p_content_plain     TEXT DEFAULT NULL,
  p_reason_or_note    TEXT DEFAULT '',
  p_new_attachments   JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_st          RECORD;
  v_sub         RECORD;
  v_prev_state  JSONB;
  v_next_rev    INTEGER;
  v_rev_id      UUID;
  v_new_title   TEXT;
  v_new_cat     TEXT;
  v_new_html    TEXT;
  v_new_plain   TEXT;
  v_act_code    TEXT;
  v_att_item    JSONB;
  v_att_ids     UUID[];
  v_keep_live   BOOLEAN;
BEGIN
  v_st := public.souvenir_current_staff_row();
  IF v_st.id IS NULL OR v_st.must_change_password THEN
    RAISE EXCEPTION 'Unauthorized or password change required.';
  END IF;

  -- Strictly block ANY Super Admin-exclusive action by role or API call!
  IF p_action NOT IN ('save_edit','approve','reject','request_correction','add_note','start_review') THEN
    RAISE EXCEPTION 'Unauthorized: Action "%" is forbidden or reserved exclusively for Super Admin.', p_action;
  END IF;

  IF NOT public.souvenir_staff_can_access_submission(v_st.id, p_submission_id) THEN
    RAISE EXCEPTION 'Permission denied: cannot access this submission.';
  END IF;

  SELECT * INTO v_sub FROM public.souvenir_submissions WHERE id = p_submission_id AND is_deleted = false FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found.';
  END IF;

  IF p_expected_version IS NOT NULL AND v_sub.version_stamp <> p_expected_version THEN
    RAISE EXCEPTION 'CONFLICT_MODIFIED:This submission was modified by % (version %). Reload before saving.',
      COALESCE(NULLIF(v_sub.last_edited_by_name, ''), 'another reviewer'), v_sub.version_stamp;
  END IF;

  v_prev_state := jsonb_build_object(
    'moderationStatus', v_sub.moderation_status,
    'publicationStatus', v_sub.publication_status,
    'revisionNumber', v_sub.current_revision_number,
    'title', v_sub.title,
    'categoryId', v_sub.category_id,
    'versionStamp', v_sub.version_stamp
  );

  v_new_title := v_sub.title;
  v_new_cat := v_sub.category_id;
  v_new_html := v_sub.content_html;
  v_new_plain := v_sub.content_plain;

  -- Granular permission enforcement per mutated field
  IF p_title IS NOT NULL AND btrim(p_title) <> '' AND btrim(p_title) <> v_sub.title THEN
    IF NOT public.souvenir_staff_has_permission('edit_titles') THEN
      RAISE EXCEPTION 'Permission denied: edit_titles permission required.';
    END IF;
    v_new_title := left(btrim(p_title), 200);
  END IF;

  IF p_category_id IS NOT NULL AND btrim(p_category_id) <> '' AND btrim(p_category_id) <> v_sub.category_id THEN
    IF NOT public.souvenir_staff_has_permission('edit_categories') THEN
      RAISE EXCEPTION 'Permission denied: edit_categories permission required.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.souvenir_categories WHERE id = btrim(p_category_id) AND is_enabled = true) THEN
      RAISE EXCEPTION 'Invalid category.';
    END IF;
    v_new_cat := btrim(p_category_id);
  END IF;

  IF p_content_html IS NOT NULL AND p_content_html <> v_sub.content_html THEN
    IF NOT public.souvenir_staff_has_permission('edit_content') THEN
      RAISE EXCEPTION 'Permission denied: edit_content permission required.';
    END IF;
    v_new_html := regexp_replace(p_content_html, '<\s*script[^>]*>.*?<\s*/\s*script\s*>', '', 'gi');
    v_new_plain := left(regexp_replace(COALESCE(p_content_plain, v_sub.content_plain), '\s+', ' ', 'g'), 25000);
  END IF;

  IF jsonb_typeof(p_new_attachments) = 'array' AND jsonb_array_length(p_new_attachments) > 0 THEN
    IF NOT public.souvenir_staff_has_permission('replace_attachments') THEN
      RAISE EXCEPTION 'Permission denied: replace_attachments permission required.';
    END IF;
  END IF;

  -- Action-level permission enforcement
  IF p_action = 'save_edit' AND NOT (
    public.souvenir_staff_has_permission('edit_content')
    OR public.souvenir_staff_has_permission('edit_titles')
    OR public.souvenir_staff_has_permission('edit_categories')
    OR public.souvenir_staff_has_permission('replace_attachments')
  ) THEN
    RAISE EXCEPTION 'Permission denied: editorial edit permission required.';
  ELSIF p_action = 'approve' AND NOT public.souvenir_staff_has_permission('approve_submissions') THEN
    RAISE EXCEPTION 'Permission denied: approve_submissions permission required.';
  ELSIF p_action = 'reject' AND NOT public.souvenir_staff_has_permission('reject_submissions') THEN
    RAISE EXCEPTION 'Permission denied: reject_submissions permission required.';
  ELSIF p_action = 'request_correction' AND NOT public.souvenir_staff_has_permission('request_corrections') THEN
    RAISE EXCEPTION 'Permission denied: request_corrections permission required.';
  ELSIF p_action = 'add_note' AND NOT public.souvenir_staff_has_permission('add_editorial_notes') THEN
    RAISE EXCEPTION 'Permission denied: add_editorial_notes permission required.';
  END IF;

  -- Insert replacement attachments only (never delete existing files — retention policy!)
  IF jsonb_typeof(p_new_attachments) = 'array' AND jsonb_array_length(p_new_attachments) > 0 THEN
    FOR v_att_item IN SELECT * FROM jsonb_array_elements(p_new_attachments)
    LOOP
      INSERT INTO public.souvenir_attachments (
        submission_id, revision_number, attachment_role, bucket_name, storage_path,
        thumbnail_path, file_name, file_ext, mime_type, original_size_bytes,
        compressed_size_bytes, compression_status, width, height, audio_duration_seconds,
        display_order, is_approved
      ) VALUES (
        v_sub.id, COALESCE(v_sub.current_revision_number, 1) + 1,
        v_att_item->>'attachmentRole', v_att_item->>'bucketName', v_att_item->>'storagePath',
        NULLIF(v_att_item->>'thumbnailPath', ''),
        COALESCE(v_att_item->>'fileName', 'attachment'), COALESCE(v_att_item->>'fileExt', ''),
        COALESCE(v_att_item->>'mimeType', 'application/octet-stream'),
        GREATEST(0, COALESCE((v_att_item->>'originalSizeBytes')::bigint, 0)),
        GREATEST(0, COALESCE((v_att_item->>'compressedSizeBytes')::bigint, 0)),
        COALESCE(v_att_item->>'compressionStatus', 'compressed'),
        NULLIF(v_att_item->>'width', '')::integer, NULLIF(v_att_item->>'height', '')::integer,
        NULLIF(v_att_item->>'audioDurationSeconds', '')::numeric, 50, false
      );
    END LOOP;
  END IF;

  SELECT COALESCE(array_agg(id), '{}') INTO v_att_ids
  FROM public.souvenir_attachments WHERE submission_id = v_sub.id AND is_deleted = false;

  v_keep_live := (v_sub.publication_status = 'published' AND v_sub.approved_content_snapshot IS NOT NULL);
  v_next_rev := v_sub.current_revision_number;

  IF (v_new_title IS DISTINCT FROM v_sub.title)
     OR (v_new_cat IS DISTINCT FROM v_sub.category_id)
     OR (v_new_html IS DISTINCT FROM v_sub.content_html)
     OR (jsonb_typeof(p_new_attachments) = 'array' AND jsonb_array_length(p_new_attachments) > 0) THEN
    v_next_rev := COALESCE(v_sub.current_revision_number, 1) + 1;
    INSERT INTO public.souvenir_revisions (
      submission_id, revision_number, editor_role, editor_name, editor_id,
      title, category_id, contributor_name, contributor_type, ssc_batch,
      content_html, content_plain, attachment_ids, revision_status, change_summary
    ) VALUES (
      v_sub.id, v_next_rev, 'system',
      v_st.full_name || ' (' || initcap(v_st.classification) || ')',
      v_st.id,
      v_new_title, v_new_cat, v_sub.contributor_name, v_sub.contributor_type, v_sub.ssc_batch,
      v_new_html, v_new_plain, v_att_ids,
      CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'pending' END,
      COALESCE(NULLIF(btrim(p_reason_or_note), ''), 'Editorial edit by ' || v_st.full_name)
    )
    RETURNING id INTO v_rev_id;
  END IF;

  IF p_action = 'approve' THEN
    -- STAGE 1 -> STRICTLY 'waiting_for_publication' (NEVER 'published'!)
    UPDATE public.souvenir_submissions
    SET title = v_new_title,
        category_id = v_new_cat,
        content_html = v_new_html,
        content_plain = v_new_plain,
        excerpt = left(v_new_plain, 220),
        current_revision_number = v_next_rev,
        moderation_status = 'approved',
        publication_status = CASE WHEN v_keep_live THEN 'published' ELSE 'waiting_for_publication' END,
        approved_by_staff_id = v_st.id,
        approved_by_staff_name = v_st.full_name,
        approved_revision_number = v_next_rev,
        approved_at = now(),
        last_edited_by_id = v_st.id,
        last_edited_by_name = v_st.full_name,
        last_edited_by_role = v_st.classification,
        editorial_notes = CASE WHEN btrim(COALESCE(p_reason_or_note,'')) <> '' THEN left(btrim(p_reason_or_note), 2000) ELSE editorial_notes END,
        rejection_reason = '',
        correction_message = '',
        version_stamp = version_stamp + 1
    WHERE id = v_sub.id;

    UPDATE public.souvenir_revisions
    SET revision_status = 'approved'
    WHERE submission_id = v_sub.id AND revision_number = v_next_rev;

    v_act_code := 'STAFF_APPROVE';

    INSERT INTO public.souvenir_notifications (
      recipient_type, event_type, title_bn, title_en, message_bn, message_en,
      submission_id, tracking_id, created_by_name
    ) VALUES (
      'super_admin', 'WAITING_FOR_PUBLICATION',
      'প্রকাশনার অপেক্ষায় অনুমোদিত: ' || v_sub.tracking_id,
      'Approved & Waiting for Publication: ' || v_sub.tracking_id,
      v_st.full_name || ' "' || v_new_title || '" অনুমোদন করেছেন। চূড়ান্ত প্রকাশনার জন্য অপেক্ষমাণ।',
      v_st.full_name || ' approved "' || v_new_title || '". Ready in Waiting for Publication queue.',
      v_sub.id, v_sub.tracking_id, v_st.full_name
    );

  ELSIF p_action = 'reject' THEN
    IF btrim(COALESCE(p_reason_or_note, '')) = '' THEN
      RAISE EXCEPTION 'Rejection reason is required.';
    END IF;
    UPDATE public.souvenir_submissions
    SET moderation_status = 'rejected',
        publication_status = CASE WHEN v_keep_live THEN 'published' ELSE 'unpublished' END,
        rejection_reason = left(btrim(p_reason_or_note), 1000),
        last_edited_by_id = v_st.id,
        last_edited_by_name = v_st.full_name,
        last_edited_by_role = v_st.classification,
        version_stamp = version_stamp + 1
    WHERE id = v_sub.id;
    v_act_code := 'STAFF_REJECT';

    INSERT INTO public.souvenir_notifications (
      recipient_type, event_type, title_bn, title_en, message_bn, message_en,
      submission_id, tracking_id, created_by_name
    ) VALUES (
      'super_admin', 'STAFF_REJECTED',
      'কর্মী কর্তৃক বাতিলকৃত: ' || v_sub.tracking_id,
      'Rejected by Staff: ' || v_sub.tracking_id,
      v_st.full_name || ' "' || v_sub.title || '" বাতিল করেছেন (' || left(btrim(p_reason_or_note), 120) || ')',
      v_st.full_name || ' rejected "' || v_sub.title || '"',
      v_sub.id, v_sub.tracking_id, v_st.full_name
    );

  ELSIF p_action = 'request_correction' THEN
    IF btrim(COALESCE(p_reason_or_note, '')) = '' THEN
      RAISE EXCEPTION 'Correction instructions are required.';
    END IF;
    UPDATE public.souvenir_submissions
    SET moderation_status = 'correction_requested',
        correction_message = left(btrim(p_reason_or_note), 1000),
        last_edited_by_id = v_st.id,
        last_edited_by_name = v_st.full_name,
        last_edited_by_role = v_st.classification,
        version_stamp = version_stamp + 1
    WHERE id = v_sub.id;
    v_act_code := 'STAFF_CORRECTION';

    INSERT INTO public.souvenir_notifications (
      recipient_type, event_type, title_bn, title_en, message_bn, message_en,
      submission_id, tracking_id, created_by_name
    ) VALUES (
      'super_admin', 'CORRECTION_REQUESTED',
      'সংশোধন অনুরোধ: ' || v_sub.tracking_id,
      'Correction Requested: ' || v_sub.tracking_id,
      v_st.full_name || ' সংশোধনের নির্দেশ দিয়েছেন: ' || left(btrim(p_reason_or_note), 120),
      v_st.full_name || ' requested correction on "' || v_sub.title || '"',
      v_sub.id, v_sub.tracking_id, v_st.full_name
    );

  ELSIF p_action = 'add_note' THEN
    UPDATE public.souvenir_submissions
    SET editorial_notes = left(btrim(COALESCE(p_reason_or_note, '')), 2000),
        version_stamp = version_stamp + 1
    WHERE id = v_sub.id;
    v_act_code := 'STAFF_NOTE';

  ELSIF p_action = 'start_review' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = CASE WHEN moderation_status = 'pending' THEN 'under_review' ELSE moderation_status END,
        last_edited_by_id = v_st.id,
        last_edited_by_name = v_st.full_name,
        last_edited_by_role = v_st.classification,
        version_stamp = version_stamp + 1
    WHERE id = v_sub.id;
    v_act_code := 'STAFF_START_REVIEW';

  ELSE
    -- save_edit
    UPDATE public.souvenir_submissions
    SET title = v_new_title,
        category_id = v_new_cat,
        content_html = v_new_html,
        content_plain = v_new_plain,
        excerpt = left(v_new_plain, 220),
        current_revision_number = v_next_rev,
        moderation_status = CASE WHEN moderation_status IN ('pending','under_review','approved') THEN 'under_review' ELSE moderation_status END,
        last_edited_by_id = v_st.id,
        last_edited_by_name = v_st.full_name,
        last_edited_by_role = v_st.classification,
        editorial_notes = CASE WHEN btrim(COALESCE(p_reason_or_note,'')) <> '' THEN left(btrim(p_reason_or_note), 2000) ELSE editorial_notes END,
        version_stamp = version_stamp + 1
    WHERE id = v_sub.id;
    v_act_code := 'STAFF_EDIT';
  END IF;

  UPDATE public.souvenir_staff SET last_activity_at = now() WHERE id = v_st.id;

  INSERT INTO public.souvenir_staff_activity (
    staff_id, staff_name, classification, designation, action, submission_id, tracking_id, revision_id,
    previous_state, new_state, notes
  ) VALUES (
    v_st.id, v_st.full_name, v_st.classification, v_st.designation, v_act_code,
    v_sub.id, v_sub.tracking_id, v_rev_id,
    v_prev_state,
    jsonb_build_object(
      'action', p_action,
      'title', v_new_title,
      'categoryId', v_new_cat,
      'revisionNumber', v_next_rev,
      'versionStamp', v_sub.version_stamp + 1
    ),
    left(btrim(COALESCE(p_reason_or_note, '')), 500)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_sub.id,
    'action', p_action,
    'revisionNumber', v_next_rev,
    'versionStamp', v_sub.version_stamp + 1,
    'keptLivePublished', v_keep_live
  );
END;
$$;

-- ── 8. SUPER ADMIN-ONLY STAFF, WAITING QUEUE, ASSIGNMENT & NOTIFICATION RPCs ──
CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_waiting_queue(
  p_page      INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 50
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit  INTEGER := LEAST(200, GREATEST(1, COALESCE(p_page_size, 50)));
  v_offset INTEGER := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(200, GREATEST(1, COALESCE(p_page_size, 50))));
  v_total  BIGINT := 0;
  v_rows   JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_submissions s
  WHERE s.moderation_status = 'approved'
    AND s.publication_status IN ('waiting_for_publication','draft')
    AND s.is_deleted = false;

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', s.id,
      'trackingId', s.tracking_id,
      'contributorName', s.contributor_name,
      'contributorType', s.contributor_type,
      'sscBatch', s.ssc_batch,
      'title', s.title,
      'categoryId', s.category_id,
      'moderationStatus', s.moderation_status,
      'publicationStatus', s.publication_status,
      'approvedByStaffId', s.approved_by_staff_id,
      'approvedByStaffName', COALESCE(NULLIF(s.approved_by_staff_name, ''), s.reviewed_by_name, 'Admin'),
      'approvedAt', s.approved_at,
      'lastEditedByName', s.last_edited_by_name,
      'assignedPageId', s.assigned_page_id,
      'displayPosition', s.display_position,
      'currentRevisionNumber', s.current_revision_number,
      'publishedRevisionNumber', s.published_revision_number,
      'createdAt', s.created_at
    ) AS row_obj
    FROM public.souvenir_submissions s
    WHERE s.moderation_status = 'approved'
      AND s.publication_status IN ('waiting_for_publication','draft')
      AND s.is_deleted = false
    ORDER BY s.approved_at DESC NULLS LAST, s.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  ) q;

  RETURN jsonb_build_object('total', v_total, 'items', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_bulk_publish_waiting(
  p_submission_ids UUID[],
  p_page_id        UUID DEFAULT NULL,
  p_admin_name     TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub_id UUID;
  v_done   INTEGER := 0;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin authority strictly required to publish';
  END IF;

  FOREACH v_sub_id IN ARRAY p_submission_ids
  LOOP
    PERFORM public.rpc_souvenir_admin_moderate_publish(
      v_sub_id, 'approve_publish', p_page_id, 'Published from Waiting Queue', NULL, p_admin_name
    );
    v_done := v_done + 1;
  END LOOP;

  RETURN jsonb_build_object('success', true, 'publishedCount', v_done);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_assign_staff(
  p_staff_id       UUID,
  p_submission_ids UUID[] DEFAULT NULL,
  p_category_id    TEXT DEFAULT NULL,
  p_deadline       TIMESTAMPTZ DEFAULT NULL,
  p_notes          TEXT DEFAULT '',
  p_admin_name     TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_st     RECORD;
  v_sub_id UUID;
  v_cnt    INTEGER := 0;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT * INTO v_st FROM public.souvenir_staff WHERE id = p_staff_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Souvenir staff member not found.';
  END IF;

  IF p_submission_ids IS NOT NULL AND array_length(p_submission_ids, 1) > 0 THEN
    FOREACH v_sub_id IN ARRAY p_submission_ids
    LOOP
      UPDATE public.souvenir_submissions
      SET assigned_to_staff_id = v_st.id,
          assigned_at = now(),
          review_deadline = p_deadline
      WHERE id = v_sub_id AND is_deleted = false;

      INSERT INTO public.souvenir_staff_assignments (
        submission_id, staff_id, assigned_by, assigned_by_name, deadline, notes
      ) VALUES (
        v_sub_id, v_st.id, auth.uid(), p_admin_name, p_deadline, COALESCE(p_notes, '')
      );
      v_cnt := v_cnt + 1;
    END LOOP;

    INSERT INTO public.souvenir_notifications (
      recipient_type, recipient_staff_id, event_type, title_bn, title_en, message_bn, message_en, created_by_name
    ) VALUES (
      'staff', v_st.id, 'SUBMISSION_ASSIGNED',
      v_cnt::text || 'টি নতুন স্মরণিকা আপনাকে দায়িত্ব দেওয়া হয়েছে',
      v_cnt::text || ' new submission(s) assigned to you',
      p_admin_name || ' আপনাকে ' || v_cnt::text || 'টি স্মরণিকা পর্যালোচনার দায়িত্ব দিয়েছেন।',
      p_admin_name || ' assigned ' || v_cnt::text || ' submission(s) for editorial review.',
      p_admin_name
    );
  ELSIF NULLIF(btrim(COALESCE(p_category_id, '')), '') IS NOT NULL THEN
    INSERT INTO public.souvenir_staff_assignments (
      category_id, staff_id, assigned_by, assigned_by_name, deadline, notes
    ) VALUES (
      btrim(p_category_id), v_st.id, auth.uid(), p_admin_name, p_deadline, COALESCE(p_notes, '')
    );

    INSERT INTO public.souvenir_notifications (
      recipient_type, recipient_staff_id, event_type, title_bn, title_en, message_bn, message_en, created_by_name
    ) VALUES (
      'staff', v_st.id, 'CATEGORY_ASSIGNED',
      'একটি স্মরণিকা বিভাগের দায়িত্ব দেওয়া হয়েছে',
      'Category assigned for editorial review',
      p_admin_name || ' আপনাকে নির্দিষ্ট বিভাগের স্মরণিকা দেখার দায়িত্ব দিয়েছেন।',
      p_admin_name || ' assigned category "' || btrim(p_category_id) || '" to you.',
      p_admin_name
    );
    v_cnt := 1;
  END IF;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'super_admin', COALESCE(auth.uid()::text, 'service_role'), p_admin_name,
    'ASSIGN_SOUVENIR_STAFF', 'souvenir_staff_assignment', v_st.id::text,
    jsonb_build_object('count', v_cnt, 'categoryId', p_category_id)
  );

  RETURN jsonb_build_object('success', true, 'assignedCount', v_cnt);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_staff_directory(
  p_search         TEXT DEFAULT NULL,
  p_classification TEXT DEFAULT NULL,
  p_role_id        TEXT DEFAULT NULL,
  p_status         TEXT DEFAULT NULL,
  p_page           INTEGER DEFAULT 1,
  p_page_size      INTEGER DEFAULT 25
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_search TEXT := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_limit  INTEGER := LEAST(100, GREATEST(1, COALESCE(p_page_size, 25)));
  v_offset INTEGER := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(100, GREATEST(1, COALESCE(p_page_size, 25))));
  v_total  BIGINT := 0;
  v_rows   JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_staff st
  WHERE (p_classification IS NULL OR p_classification = '' OR st.classification = p_classification)
    AND (p_role_id IS NULL OR p_role_id = '' OR st.role_id = p_role_id)
    AND (p_status IS NULL OR p_status = '' OR st.status = p_status)
    AND (
      v_search IS NULL
      OR st.full_name ILIKE '%' || v_search || '%'
      OR st.login_id ILIKE '%' || v_search || '%'
      OR st.staff_code ILIKE '%' || v_search || '%'
      OR st.designation ILIKE '%' || v_search || '%'
      OR st.display_email ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', st.id,
      'staffCode', st.staff_code,
      'authUserId', st.auth_user_id,
      'fullName', st.full_name,
      'loginId', st.login_id,
      'displayEmail', st.display_email,
      'mobileNumber', st.mobile_number,
      'designation', st.designation,
      'classification', st.classification,
      'roleId', st.role_id,
      'roleTitleBn', COALESCE(r.title_bn, st.role_id),
      'roleTitleEn', COALESCE(r.title_en, st.role_id),
      'status', st.status,
      'mustChangePassword', st.must_change_password,
      'expiresAt', st.expires_at,
      'lastLoginAt', st.last_login_at,
      'lastActivityAt', st.last_activity_at,
      'createdAt', st.created_at,
      'permissions', to_jsonb(public.souvenir_staff_effective_permissions(st.id)),
      'reviewedCount', (SELECT COUNT(DISTINCT submission_id) FROM public.souvenir_staff_activity a WHERE a.staff_id = st.id AND a.action IN ('STAFF_EDIT','STAFF_APPROVE','STAFF_REJECT','STAFF_CORRECTION')),
      'editedCount',   (SELECT COUNT(*) FROM public.souvenir_staff_activity a WHERE a.staff_id = st.id AND a.action = 'STAFF_EDIT'),
      'approvedCount', (SELECT COUNT(*) FROM public.souvenir_staff_activity a WHERE a.staff_id = st.id AND a.action = 'STAFF_APPROVE'),
      'rejectedCount', (SELECT COUNT(*) FROM public.souvenir_staff_activity a WHERE a.staff_id = st.id AND a.action = 'STAFF_REJECT')
    ) AS row_obj
    FROM public.souvenir_staff st
    LEFT JOIN public.souvenir_roles r ON r.id = st.role_id
    WHERE (p_classification IS NULL OR p_classification = '' OR st.classification = p_classification)
      AND (p_role_id IS NULL OR p_role_id = '' OR st.role_id = p_role_id)
      AND (p_status IS NULL OR p_status = '' OR st.status = p_status)
      AND (
        v_search IS NULL
        OR st.full_name ILIKE '%' || v_search || '%'
        OR st.login_id ILIKE '%' || v_search || '%'
        OR st.staff_code ILIKE '%' || v_search || '%'
        OR st.designation ILIKE '%' || v_search || '%'
        OR st.display_email ILIKE '%' || v_search || '%'
      )
    ORDER BY st.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  ) q;

  RETURN jsonb_build_object('total', v_total, 'items', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_update_staff_permissions(
  p_staff_id        UUID,
  p_role_id         TEXT,
  p_permission_keys TEXT[],
  p_admin_name      TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_st      RECORD;
  v_prev    TEXT[];
  v_perm    RECORD;
  v_allowed TEXT[];
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin authority required';
  END IF;

  SELECT * INTO v_st FROM public.souvenir_staff WHERE id = p_staff_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Staff account not found.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.souvenir_roles WHERE id = p_role_id) THEN
    RAISE EXCEPTION 'Invalid Souvenir Staff role.';
  END IF;

  v_prev := public.souvenir_staff_effective_permissions(p_staff_id);

  UPDATE public.souvenir_staff
  SET role_id = p_role_id
  WHERE id = p_staff_id;

  DELETE FROM public.souvenir_staff_permissions WHERE staff_id = p_staff_id;

  v_allowed := ARRAY(
    SELECT DISTINCT key FROM public.souvenir_permissions
    WHERE key = ANY(COALESCE(p_permission_keys, '{}'))
  );

  -- Record explicit grants/revocations per configurable permission so role presets can be customized safely
  FOR v_perm IN SELECT key FROM public.souvenir_permissions
  LOOP
    INSERT INTO public.souvenir_staff_permissions (staff_id, permission_key, granted, updated_by)
    VALUES (p_staff_id, v_perm.key, v_perm.key = ANY(v_allowed), auth.uid());
  END LOOP;

  INSERT INTO public.souvenir_notifications (
    recipient_type, recipient_staff_id, event_type, title_bn, title_en, message_bn, message_en, created_by_name
  ) VALUES (
    'staff', p_staff_id, 'PERMISSIONS_UPDATED',
    'আপনার অনুমতিসমূহ হালনাগাদ করা হয়েছে',
    'Your editorial permissions were updated',
    p_admin_name || ' আপনার স্মরণিকা সম্পাদনার অনুমতি হালনাগাদ করেছেন।',
    p_admin_name || ' updated your Souvenir editorial role/permissions.',
    p_admin_name
  );

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, previous_state, new_state
  ) VALUES (
    'super_admin', COALESCE(auth.uid()::text, 'service_role'), p_admin_name,
    'UPDATE_SOUVENIR_STAFF_PERMISSIONS', 'souvenir_staff', p_staff_id::text,
    jsonb_build_object('roleId', v_st.role_id, 'permissions', to_jsonb(v_prev)),
    jsonb_build_object('roleId', p_role_id, 'permissions', to_jsonb(v_allowed))
  );

  RETURN jsonb_build_object('success', true, 'permissions', to_jsonb(v_allowed));
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_list_notifications(p_limit INTEGER DEFAULT 40)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_is_admin BOOLEAN := public.is_super_admin_caller();
  v_st_id    UUID;
  v_rows     JSONB := '[]'::jsonb;
  v_unread   BIGINT := 0;
BEGIN
  IF v_is_admin THEN
    SELECT COUNT(*) INTO v_unread
    FROM public.souvenir_notifications WHERE recipient_type = 'super_admin' AND is_read = false;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT jsonb_build_object(
        'id', id, 'eventType', event_type, 'titleBn', title_bn, 'titleEn', title_en,
        'messageBn', message_bn, 'messageEn', message_en,
        'submissionId', submission_id, 'trackingId', tracking_id,
        'isRead', is_read, 'createdByName', created_by_name, 'createdAt', created_at
      ) AS row_obj
      FROM public.souvenir_notifications
      WHERE recipient_type = 'super_admin'
      ORDER BY created_at DESC
      LIMIT LEAST(100, GREATEST(1, COALESCE(p_limit, 40)))
    ) q;
  ELSIF public.souvenir_is_active_staff() THEN
    v_st_id := (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1);
    SELECT COUNT(*) INTO v_unread
    FROM public.souvenir_notifications WHERE recipient_type = 'staff' AND recipient_staff_id = v_st_id AND is_read = false;

    SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb) INTO v_rows
    FROM (
      SELECT jsonb_build_object(
        'id', id, 'eventType', event_type, 'titleBn', title_bn, 'titleEn', title_en,
        'messageBn', message_bn, 'messageEn', message_en,
        'submissionId', submission_id, 'trackingId', tracking_id,
        'isRead', is_read, 'createdByName', created_by_name, 'createdAt', created_at
      ) AS row_obj
      FROM public.souvenir_notifications
      WHERE recipient_type = 'staff' AND recipient_staff_id = v_st_id
      ORDER BY created_at DESC
      LIMIT LEAST(100, GREATEST(1, COALESCE(p_limit, 40)))
    ) q;
  ELSE
    RAISE EXCEPTION 'Unauthorized.';
  END IF;

  RETURN jsonb_build_object('unreadCount', v_unread, 'items', v_rows);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_mark_notifications_read(p_notification_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_st_id UUID;
BEGIN
  IF public.is_super_admin_caller() THEN
    UPDATE public.souvenir_notifications
    SET is_read = true, read_at = now()
    WHERE recipient_type = 'super_admin'
      AND (p_notification_id IS NULL OR id = p_notification_id);
  ELSIF public.souvenir_is_active_staff() THEN
    v_st_id := (SELECT id FROM public.souvenir_staff WHERE auth_user_id = auth.uid() LIMIT 1);
    UPDATE public.souvenir_notifications
    SET is_read = true, read_at = now()
    WHERE recipient_type = 'staff'
      AND recipient_staff_id = v_st_id
      AND (p_notification_id IS NULL OR id = p_notification_id);
  ELSE
    RAISE EXCEPTION 'Unauthorized.';
  END IF;

  RETURN jsonb_build_object('success', true);
END;
$$;

-- Upgrade Super Admin Dashboard Stats to include Waiting Queue, Under Review, Staff counts & Unread Notifications
CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_dashboard_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_today_start TIMESTAMPTZ := date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka';
  v_stats       JSONB;
  v_storage     JSONB;
  v_staff_stats JSONB;
  v_pages_cnt   BIGINT := 0;
  v_failed_jobs BIGINT := 0;
  v_unread      BIGINT := 0;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT jsonb_build_object(
    'totalSubmissions',      COUNT(*) FILTER (WHERE is_deleted = false),
    'newSubmissions',        COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'pending'),
    'pendingSubmissions',    COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'pending'),
    'underReviewSubmissions',COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'under_review'),
    'approvedSubmissions',   COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'approved'),
    'waitingForPublication', COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'approved' AND publication_status IN ('waiting_for_publication','draft')),
    'publishedSubmissions',  COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'approved' AND publication_status = 'published'),
    'rejectedSubmissions',   COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'rejected'),
    'correctionRequested',   COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'correction_requested'),
    'archivedSubmissions',   COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'archived'),
    'deletedSubmissions',    COUNT(*) FILTER (WHERE is_deleted = true),
    'todaySubmissions',      COUNT(*) FILTER (WHERE is_deleted = false AND created_at >= v_today_start),
    'unassignedSubmissions', COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'approved' AND assigned_page_id IS NULL)
  ) INTO v_stats
  FROM public.souvenir_submissions;

  SELECT COUNT(*) INTO v_pages_cnt FROM public.souvenir_pages;

  SELECT jsonb_build_object(
    'totalFiles',      COUNT(*) FILTER (WHERE is_deleted = false AND attachment_role <> 'print_original'),
    'originalBytes',   COALESCE(SUM(original_size_bytes) FILTER (WHERE is_deleted = false), 0),
    'compressedBytes', COALESCE(SUM(compressed_size_bytes) FILTER (WHERE is_deleted = false), 0),
    'savedBytes',      GREATEST(0, COALESCE(SUM(original_size_bytes - compressed_size_bytes) FILTER (WHERE is_deleted = false AND original_size_bytes >= compressed_size_bytes), 0)),
    'failedAttachments', COUNT(*) FILTER (WHERE is_deleted = false AND compression_status = 'failed')
  ) INTO v_storage
  FROM public.souvenir_attachments;

  SELECT jsonb_build_object(
    'activeTeacherStaff', COUNT(*) FILTER (WHERE classification = 'teacher' AND status = 'active' AND (expires_at IS NULL OR expires_at > now())),
    'activeStudentStaff', COUNT(*) FILTER (WHERE classification = 'student' AND status = 'active' AND (expires_at IS NULL OR expires_at > now())),
    'totalStaffAccounts', COUNT(*)
  ) INTO v_staff_stats
  FROM public.souvenir_staff;

  SELECT COUNT(*) INTO v_failed_jobs FROM public.souvenir_processing_jobs WHERE status = 'failed';
  SELECT COUNT(*) INTO v_unread FROM public.souvenir_notifications WHERE recipient_type = 'super_admin' AND is_read = false;

  RETURN v_stats
    || v_storage
    || v_staff_stats
    || jsonb_build_object(
      'totalPages', v_pages_cnt,
      'failedJobs', v_failed_jobs,
      'unreadNotifications', v_unread
    );
END;
$$;

-- Create Super Admin notification on public submission too
CREATE OR REPLACE FUNCTION public.souvenir_notify_on_submission()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.souvenir_notifications (
    recipient_type, event_type, title_bn, title_en, message_bn, message_en,
    submission_id, tracking_id, created_by_name
  ) VALUES (
    'super_admin', 'NEW_SUBMISSION',
    'নতুন স্মরণিকা জমা: ' || NEW.tracking_id,
    'New Souvenir Submission: ' || NEW.tracking_id,
    NEW.contributor_name || ' "' || NEW.title || '" জমা দিয়েছেন।',
    NEW.contributor_name || ' submitted "' || NEW.title || '".',
    NEW.id, NEW.tracking_id, NEW.contributor_name
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_souvenir_notify_new_sub ON public.souvenir_submissions;
CREATE TRIGGER trg_souvenir_notify_new_sub
  AFTER INSERT ON public.souvenir_submissions
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_notify_on_submission();

-- Grants for RPCs
GRANT EXECUTE ON FUNCTION public.souvenir_current_staff_row() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.souvenir_is_active_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.souvenir_staff_effective_permissions(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.souvenir_staff_has_permission(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.souvenir_staff_can_access_submission(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.souvenir_is_storage_object_staff_readable(TEXT, TEXT) TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_staff_my_profile() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_staff_dashboard_stats() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_staff_list_submissions(INTEGER, INTEGER, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_staff_get_submission(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_staff_review_action(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_waiting_queue(INTEGER, INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_bulk_publish_waiting(UUID[], UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_assign_staff(UUID, UUID[], TEXT, TIMESTAMPTZ, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_staff_directory(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_update_staff_permissions(UUID, TEXT, TEXT[], TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_list_notifications(INTEGER) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_mark_notifications_read(UUID) TO authenticated, service_role;

-- Safe Supabase Realtime publication registration for Souvenir sync across devices
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.souvenir_submissions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.souvenir_notifications; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.souvenir_staff; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.souvenir_staff_permissions; EXCEPTION WHEN duplicate_object THEN NULL; END;
    BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.souvenir_page_items; EXCEPTION WHEN duplicate_object THEN NULL; END;
  END IF;
END $$;

COMMIT;
