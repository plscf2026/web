-- ============================================================================
-- MIGRATION: 20270508000000_souvenir_management_system.sql
-- PURPOSE:
--   Isolated, purely additive database & private storage infrastructure for
--   the Complete Digital Souvenir Management & Publishing System (PLSC 65 Years).
-- SAFETY INVARIANTS:
--   - Creates ONLY souvenir_* tables, souvenir_* functions, and souvenir-* buckets.
--   - ZERO alterations to registrations_2027, donations*, pending_orders, payment*,
--     admin_accounts, staff_accounts, existing storage buckets, or existing RLS.
--   - Strict approval-based public visibility + PII protection (mobile/email hidden
--     from anon; pending/rejected/correction/draft/archived rows strictly blocked).
--   - Built cleanly for 20,000+ submissions with trigram + composite indexes.
-- ============================================================================

BEGIN;

-- ── 1. EXTENSIONS FOR FAST BANGLA/ENGLISH SEARCH ──────────────────────────────
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ── 2. HELPER: AUTHORITATIVE TIMESTAMPS & HASHES ──────────────────────────────
CREATE OR REPLACE FUNCTION public.souvenir_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ── 3. SOUVENIR CATEGORIES ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_categories (
  id             TEXT PRIMARY KEY,
  name_bn        TEXT NOT NULL,
  name_en        TEXT NOT NULL,
  description_bn TEXT NOT NULL DEFAULT '',
  description_en TEXT NOT NULL DEFAULT '',
  seal_number    INTEGER NOT NULL DEFAULT 1,
  icon_glyph     TEXT NOT NULL DEFAULT '✦',
  sort_order     INTEGER NOT NULL DEFAULT 0,
  is_enabled     BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_souvenir_categories_updated_at ON public.souvenir_categories;
CREATE TRIGGER trg_souvenir_categories_updated_at
  BEFORE UPDATE ON public.souvenir_categories
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

INSERT INTO public.souvenir_categories
  (id, name_bn, name_en, seal_number, icon_glyph, sort_order, is_enabled)
VALUES
  ('memories',         'স্মৃতিচারণ',            'Memories & Reminiscence', 1, '❦', 1,  true),
  ('poem',             'কবিতা',                 'Poetry',                  2, '✒', 2,  true),
  ('story',            'গল্প',                  'Short Story',             3, '📖', 3,  true),
  ('essay',            'প্রবন্ধ',                'Essay & Article',         4, '📜', 4,  true),
  ('school-history',   'বিদ্যালয়ের ইতিহাস',     'School History',          5, '🏛', 5,  true),
  ('teacher-memories', 'শিক্ষকদের স্মৃতিচারণ',   'Teachers'' Memories',     6, '🎓', 6,  true),
  ('old-photos',       'পুরোনো ছবি',             'Historical Photos',       7, '📷', 7,  true),
  ('audio-memories',   'অডিও স্মৃতিচারণ',        'Audio Memories',          8, '🎙', 8,  true),
  ('greetings',        'শুভেচ্ছা বার্তা',         'Greetings & Wishes',      9, '💐', 9,  true),
  ('other',            'অন্যান্য',               'Other Contributions',    10, '✦', 10, true)
ON CONFLICT (id) DO NOTHING;

-- ── 4. SOUVENIR EDITIONS & PAGES ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_editions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug           TEXT NOT NULL UNIQUE,
  title_bn       TEXT NOT NULL,
  title_en       TEXT NOT NULL,
  subtitle_bn    TEXT NOT NULL DEFAULT '',
  subtitle_en    TEXT NOT NULL DEFAULT '',
  edition_status TEXT NOT NULL DEFAULT 'draft' CHECK (edition_status IN ('draft','published','archived')),
  version_number INTEGER NOT NULL DEFAULT 1,
  published_at   TIMESTAMPTZ,
  published_by   UUID,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_souvenir_editions_updated_at ON public.souvenir_editions;
CREATE TRIGGER trg_souvenir_editions_updated_at
  BEFORE UPDATE ON public.souvenir_editions
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

INSERT INTO public.souvenir_editions
  (slug, title_bn, title_en, subtitle_bn, subtitle_en, edition_status, version_number, published_at)
VALUES
  (
    'reunion-2027-main',
    '৬৫ বছর পূর্তি মহাপুনর্মিলনী স্মরণিকা গ্রন্থ',
    '65 Years Grand Reunion Souvenir Book',
    'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর (স্থাপিত ১৯৬২)',
    'Police Lines School & College, Faridpur (Est. 1962)',
    'published',
    1,
    now()
  )
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.souvenir_pages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id      UUID NOT NULL REFERENCES public.souvenir_editions(id) ON DELETE CASCADE,
  page_number     INTEGER NOT NULL CHECK (page_number >= 1),
  title_bn        TEXT NOT NULL,
  title_en        TEXT NOT NULL,
  subtitle_bn     TEXT NOT NULL DEFAULT '',
  subtitle_en     TEXT NOT NULL DEFAULT '',
  layout_template TEXT NOT NULL DEFAULT 'classic_list'
                  CHECK (layout_template IN ('classic_list','featured_spread','photo_showcase','poem_columns','single_article')),
  is_visible      BOOLEAN NOT NULL DEFAULT true,
  is_published    BOOLEAN NOT NULL DEFAULT false,
  display_rank    BIGINT NOT NULL DEFAULT 1000,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (edition_id, page_number)
);

DROP TRIGGER IF EXISTS trg_souvenir_pages_updated_at ON public.souvenir_pages;
CREATE TRIGGER trg_souvenir_pages_updated_at
  BEFORE UPDATE ON public.souvenir_pages
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

CREATE INDEX IF NOT EXISTS idx_souvenir_pages_edition_order
  ON public.souvenir_pages (edition_id, display_rank, page_number);

-- Seed initial default pages inside main edition if none exist yet
INSERT INTO public.souvenir_pages
  (edition_id, page_number, title_bn, title_en, subtitle_bn, subtitle_en, layout_template, is_visible, is_published, display_rank)
SELECT
  e.id,
  p.page_number,
  p.title_bn,
  p.title_en,
  '',
  '',
  p.layout_template,
  true,
  true,
  p.page_number * 1000
FROM public.souvenir_editions e
CROSS JOIN (
  VALUES
    (1, 'বাণী ও বিদ্যালয়ের ইতিহাস', 'Messages & School History', 'featured_spread'),
    (2, 'নির্বাচিত স্মৃতিচারণ ও প্রবন্ধ', 'Selected Memories & Articles', 'classic_list'),
    (3, 'কবিতা ও সাহিত্য', 'Poetry & Literature', 'poem_columns'),
    (4, 'পুরোনো ছবি ও অডিও স্মৃতি', 'Historical Photos & Audio', 'photo_showcase')
) AS p(page_number, title_bn, title_en, layout_template)
WHERE e.slug = 'reunion-2027-main'
ON CONFLICT (edition_id, page_number) DO NOTHING;

-- ── 5. SOUVENIR SUBMISSIONS (SCALABLE CORE TABLE) ─────────────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_submissions (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tracking_id               TEXT NOT NULL UNIQUE,
  contributor_name          TEXT NOT NULL,
  contributor_type          TEXT NOT NULL
                            CHECK (contributor_type IN ('current_student','alumni','current_teacher','former_teacher','guardian','other')),
  ssc_batch                 TEXT NOT NULL DEFAULT '',
  mobile_number             TEXT NOT NULL DEFAULT '',
  email                     TEXT NOT NULL DEFAULT '',
  auth_user_id              UUID,
  title                     TEXT NOT NULL,
  category_id               TEXT NOT NULL REFERENCES public.souvenir_categories(id),
  content_html              TEXT NOT NULL,
  content_plain             TEXT NOT NULL DEFAULT '',
  excerpt                   TEXT NOT NULL DEFAULT '',
  language                  TEXT NOT NULL DEFAULT 'bn' CHECK (language IN ('bn','en')),
  publication_consent       BOOLEAN NOT NULL DEFAULT true,
  moderation_status         TEXT NOT NULL DEFAULT 'pending'
                            CHECK (moderation_status IN ('pending','approved','rejected','correction_requested','archived')),
  publication_status        TEXT NOT NULL DEFAULT 'unpublished'
                            CHECK (publication_status IN ('unpublished','draft','published')),
  current_revision_number   INTEGER NOT NULL DEFAULT 1,
  published_revision_number INTEGER,
  approved_content_snapshot JSONB,
  assigned_page_id          UUID REFERENCES public.souvenir_pages(id) ON DELETE SET NULL,
  display_position          BIGINT NOT NULL DEFAULT 0,
  is_featured               BOOLEAN NOT NULL DEFAULT false,
  is_deleted                BOOLEAN NOT NULL DEFAULT false,
  deleted_at                TIMESTAMPTZ,
  admin_notes               TEXT NOT NULL DEFAULT '',
  rejection_reason          TEXT NOT NULL DEFAULT '',
  correction_message        TEXT NOT NULL DEFAULT '',
  submission_fingerprint    TEXT,
  created_by_ip_hash        TEXT,
  reviewed_by               UUID,
  reviewed_by_name          TEXT,
  approved_at               TIMESTAMPTZ,
  published_at              TIMESTAMPTZ,
  published_by              UUID,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_souvenir_submissions_updated_at ON public.souvenir_submissions;
CREATE TRIGGER trg_souvenir_submissions_updated_at
  BEFORE UPDATE ON public.souvenir_submissions
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

-- High-scale indexes for 20,000+ rows
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_status_created
  ON public.souvenir_submissions (moderation_status, publication_status, is_deleted, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_public_read
  ON public.souvenir_submissions (assigned_page_id, display_position, published_at DESC)
  WHERE moderation_status = 'approved' AND publication_status = 'published' AND is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_category
  ON public.souvenir_submissions (category_id, moderation_status);
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_type_batch
  ON public.souvenir_submissions (contributor_type, ssc_batch);
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_fingerprint
  ON public.souvenir_submissions (submission_fingerprint, created_at DESC)
  WHERE submission_fingerprint IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_featured
  ON public.souvenir_submissions (is_featured, published_at DESC)
  WHERE is_featured = true AND is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_title_trgm
  ON public.souvenir_submissions USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_author_trgm
  ON public.souvenir_submissions USING gin (contributor_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_souvenir_sub_plain_trgm
  ON public.souvenir_submissions USING gin (content_plain gin_trgm_ops);

-- ── 6. REVISIONS & ATTACHMENTS ────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_revisions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id    UUID NOT NULL REFERENCES public.souvenir_submissions(id) ON DELETE CASCADE,
  revision_number  INTEGER NOT NULL,
  editor_role      TEXT NOT NULL CHECK (editor_role IN ('contributor','super_admin','system')),
  editor_name      TEXT NOT NULL DEFAULT '',
  editor_id        UUID,
  title            TEXT NOT NULL,
  category_id      TEXT NOT NULL,
  contributor_name TEXT NOT NULL,
  contributor_type TEXT NOT NULL,
  ssc_batch        TEXT NOT NULL DEFAULT '',
  content_html     TEXT NOT NULL,
  content_plain    TEXT NOT NULL DEFAULT '',
  attachment_ids   UUID[] NOT NULL DEFAULT '{}',
  revision_status  TEXT NOT NULL DEFAULT 'pending'
                   CHECK (revision_status IN ('pending','approved','rejected','published','superseded')),
  change_summary   TEXT NOT NULL DEFAULT '',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (submission_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_souvenir_revisions_sub
  ON public.souvenir_revisions (submission_id, revision_number DESC);

CREATE TABLE IF NOT EXISTS public.souvenir_attachments (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id          UUID NOT NULL REFERENCES public.souvenir_submissions(id) ON DELETE CASCADE,
  revision_number        INTEGER NOT NULL DEFAULT 1,
  attachment_role        TEXT NOT NULL
                         CHECK (attachment_role IN ('author_photo','supporting_image','inline_image','audio','document','print_original')),
  bucket_name            TEXT NOT NULL
                         CHECK (bucket_name IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails','souvenir-exports')),
  storage_path           TEXT NOT NULL,
  thumbnail_path         TEXT,
  print_original_path    TEXT,
  file_name              TEXT NOT NULL,
  file_ext               TEXT NOT NULL DEFAULT '',
  mime_type              TEXT NOT NULL,
  original_size_bytes    BIGINT NOT NULL DEFAULT 0,
  compressed_size_bytes  BIGINT NOT NULL DEFAULT 0,
  compression_status     TEXT NOT NULL DEFAULT 'compressed'
                         CHECK (compression_status IN ('pending','compressed','already_optimized','original_retained','failed')),
  width                  INTEGER,
  height                 INTEGER,
  audio_duration_seconds NUMERIC(10,2),
  checksum_sha256        TEXT,
  display_order          INTEGER NOT NULL DEFAULT 0,
  is_approved            BOOLEAN NOT NULL DEFAULT false,
  is_deleted             BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_souvenir_att_sub
  ON public.souvenir_attachments (submission_id, is_deleted, display_order);
CREATE INDEX IF NOT EXISTS idx_souvenir_att_bucket_path
  ON public.souvenir_attachments (bucket_name, storage_path)
  WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_souvenir_att_failed
  ON public.souvenir_attachments (compression_status)
  WHERE compression_status = 'failed' AND is_deleted = false;

-- ── 7. PAGE ITEMS (GAP-RANKED O(1) REORDERING) & VERSIONS ─────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_page_items (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id      UUID NOT NULL REFERENCES public.souvenir_editions(id) ON DELETE CASCADE,
  page_id         UUID NOT NULL REFERENCES public.souvenir_pages(id) ON DELETE CASCADE,
  submission_id   UUID NOT NULL REFERENCES public.souvenir_submissions(id) ON DELETE CASCADE,
  position_rank   BIGINT NOT NULL DEFAULT 1000,
  layout_override TEXT,
  is_draft_only   BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (edition_id, submission_id)
);

DROP TRIGGER IF EXISTS trg_souvenir_page_items_updated_at ON public.souvenir_page_items;
CREATE TRIGGER trg_souvenir_page_items_updated_at
  BEFORE UPDATE ON public.souvenir_page_items
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

CREATE INDEX IF NOT EXISTS idx_souvenir_page_items_page_rank
  ON public.souvenir_page_items (edition_id, page_id, position_rank, id);

CREATE TABLE IF NOT EXISTS public.souvenir_publication_versions (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id       UUID NOT NULL REFERENCES public.souvenir_editions(id) ON DELETE CASCADE,
  version_number   INTEGER NOT NULL,
  version_label    TEXT NOT NULL DEFAULT '',
  snapshot_json    JSONB NOT NULL,
  is_active_public BOOLEAN NOT NULL DEFAULT false,
  published_by     UUID,
  published_by_name TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (edition_id, version_number)
);

-- ── 8. SETTINGS, AUDIT LOGS, STORAGE METRICS, TOKENS, DRAFTS, JOBS ────────────
CREATE TABLE IF NOT EXISTS public.souvenir_settings (
  key             TEXT PRIMARY KEY,
  value           JSONB NOT NULL,
  updated_by      UUID,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_souvenir_settings_updated_at ON public.souvenir_settings;
CREATE TRIGGER trg_souvenir_settings_updated_at
  BEFORE UPDATE ON public.souvenir_settings
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

INSERT INTO public.souvenir_settings (key, value, updated_by_name)
VALUES
  (
    'souvenir_feature_flags',
    jsonb_build_object(
      'souvenir_enabled', true,
      'public_submissions_enabled', true,
      'public_reading_enabled', true,
      'contributor_editing_enabled', true,
      'show_sample_demo_when_empty', true,
      'require_captcha_challenge', true,
      'default_page_number', 2
    ),
    'System Migration 20270508000000'
  ),
  (
    'souvenir_media_policy',
    jsonb_build_object(
      'image_max_dimension', 1920,
      'image_webp_quality', 82,
      'thumbnail_dimension', 400,
      'retain_print_quality_originals', false,
      'retain_raw_originals', false,
      'max_image_size_mb', 15,
      'max_supporting_images', 5,
      'audio_speech_bitrate_kbps', 64,
      'audio_general_bitrate_kbps', 128,
      'max_audio_duration_seconds', 180,
      'max_audio_size_mb', 25,
      'max_document_size_mb', 20,
      'storage_budget_mb', 400,
      'allowed_image_types', jsonb_build_array('image/webp','image/jpeg','image/png'),
      'allowed_audio_types', jsonb_build_array('audio/webm','audio/ogg','audio/mpeg','audio/mp4','audio/wav','audio/aac'),
      'allowed_document_types', jsonb_build_array('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword')
    ),
    'System Migration 20270508000000'
  ),
  (
    'souvenir_admin_preferences',
    jsonb_build_object(
      'saved_filter_presets', jsonb_build_array(
        jsonb_build_object('id', 'pending-review', 'labelBn', 'অপেক্ষমাণ (Pending)', 'labelEn', 'Pending Review', 'status', 'pending'),
        jsonb_build_object('id', 'unassigned-approved', 'labelBn', 'পেজ বাকি (অনুমোদিত)', 'labelEn', 'Unassigned Approved', 'status', 'approved', 'unassignedOnly', true),
        jsonb_build_object('id', 'featured-live', 'labelBn', 'ফিচার্ড প্রকাশিত', 'labelEn', 'Featured Published', 'publicationStatus', 'published', 'featuredOnly', true)
      )
    ),
    'System Migration 20270508000000'
  )
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.souvenir_audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type    TEXT NOT NULL CHECK (actor_type IN ('super_admin','contributor','system')),
  actor_id      TEXT,
  actor_name    TEXT NOT NULL DEFAULT '',
  action        TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id   TEXT NOT NULL,
  previous_state JSONB,
  new_state     JSONB,
  reason        TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_souvenir_audit_created
  ON public.souvenir_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_souvenir_audit_resource
  ON public.souvenir_audit_logs (resource_type, resource_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.souvenir_storage_metrics (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  computed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  total_files      INTEGER NOT NULL DEFAULT 0,
  total_bytes      BIGINT NOT NULL DEFAULT 0,
  original_bytes   BIGINT NOT NULL DEFAULT 0,
  compressed_bytes BIGINT NOT NULL DEFAULT 0,
  bucket_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.souvenir_edit_tokens (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id   UUID NOT NULL REFERENCES public.souvenir_submissions(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  mobile_last4    TEXT NOT NULL DEFAULT '',
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ,
  last_used_at    TIMESTAMPTZ,
  is_revoked      BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_souvenir_edit_tokens_sub
  ON public.souvenir_edit_tokens (submission_id)
  WHERE is_revoked = false;

CREATE TABLE IF NOT EXISTS public.souvenir_drafts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  draft_key_hash   TEXT NOT NULL UNIQUE,
  contributor_name TEXT NOT NULL DEFAULT '',
  payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_souvenir_drafts_updated_at ON public.souvenir_drafts;
CREATE TRIGGER trg_souvenir_drafts_updated_at
  BEFORE UPDATE ON public.souvenir_drafts
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

CREATE TABLE IF NOT EXISTS public.souvenir_processing_jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_type      TEXT NOT NULL CHECK (job_type IN ('image_compress','audio_compress','export_csv','export_xlsx','export_pdf','orphan_scan')),
  target_id     TEXT,
  status        TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','completed','failed')),
  result_path   TEXT,
  error_message TEXT,
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by    UUID,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_souvenir_jobs_created
  ON public.souvenir_processing_jobs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.souvenir_rate_limits (
  rate_key     TEXT PRIMARY KEY,
  hits         INTEGER NOT NULL DEFAULT 1,
  window_start TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── 9. ROW LEVEL SECURITY (STRICT FAIL-CLOSED) ───────────────────────────────
ALTER TABLE public.souvenir_categories           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_editions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_pages                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_submissions          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_revisions            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_attachments          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_page_items           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_publication_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_settings             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_audit_logs           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_storage_metrics      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_edit_tokens          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_drafts               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_processing_jobs      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.souvenir_rate_limits          ENABLE ROW LEVEL SECURITY;

-- Categories: enabled public select; full control super_admin / service_role
DROP POLICY IF EXISTS souvenir_cat_public_read ON public.souvenir_categories;
CREATE POLICY souvenir_cat_public_read ON public.souvenir_categories
  FOR SELECT USING (is_enabled = true OR public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_cat_super_admin_all ON public.souvenir_categories;
CREATE POLICY souvenir_cat_super_admin_all ON public.souvenir_categories
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

-- Editions: published only for public
DROP POLICY IF EXISTS souvenir_ed_public_read ON public.souvenir_editions;
CREATE POLICY souvenir_ed_public_read ON public.souvenir_editions
  FOR SELECT USING (edition_status = 'published' OR public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_ed_super_admin_all ON public.souvenir_editions;
CREATE POLICY souvenir_ed_super_admin_all ON public.souvenir_editions
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

-- Pages: published + visible only for public
DROP POLICY IF EXISTS souvenir_pages_public_read ON public.souvenir_pages;
CREATE POLICY souvenir_pages_public_read ON public.souvenir_pages
  FOR SELECT USING ((is_published = true AND is_visible = true) OR public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_pages_super_admin_all ON public.souvenir_pages;
CREATE POLICY souvenir_pages_super_admin_all ON public.souvenir_pages
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

-- Settings: non-secret public policy & feature flags readable; all write strictly super_admin
DROP POLICY IF EXISTS souvenir_settings_public_read ON public.souvenir_settings;
CREATE POLICY souvenir_settings_public_read ON public.souvenir_settings
  FOR SELECT USING (key IN ('souvenir_feature_flags','souvenir_media_policy') OR public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_settings_super_admin_all ON public.souvenir_settings;
CREATE POLICY souvenir_settings_super_admin_all ON public.souvenir_settings
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

-- Sensitive & core editorial tables: NEVER readable directly by anon (public reads go through hardened RPC/API stripping PII & pending states)
DROP POLICY IF EXISTS souvenir_sub_super_admin_all ON public.souvenir_submissions;
CREATE POLICY souvenir_sub_super_admin_all ON public.souvenir_submissions
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_rev_super_admin_all ON public.souvenir_revisions;
CREATE POLICY souvenir_rev_super_admin_all ON public.souvenir_revisions
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_att_super_admin_all ON public.souvenir_attachments;
CREATE POLICY souvenir_att_super_admin_all ON public.souvenir_attachments
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_pi_super_admin_all ON public.souvenir_page_items;
CREATE POLICY souvenir_pi_super_admin_all ON public.souvenir_page_items
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_pv_super_admin_all ON public.souvenir_publication_versions;
CREATE POLICY souvenir_pv_super_admin_all ON public.souvenir_publication_versions
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_audit_super_admin_all ON public.souvenir_audit_logs;
CREATE POLICY souvenir_audit_super_admin_all ON public.souvenir_audit_logs
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_sm_super_admin_all ON public.souvenir_storage_metrics;
CREATE POLICY souvenir_sm_super_admin_all ON public.souvenir_storage_metrics
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_et_super_admin_all ON public.souvenir_edit_tokens;
CREATE POLICY souvenir_et_super_admin_all ON public.souvenir_edit_tokens
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_dr_super_admin_all ON public.souvenir_drafts;
CREATE POLICY souvenir_dr_super_admin_all ON public.souvenir_drafts
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_jobs_super_admin_all ON public.souvenir_processing_jobs;
CREATE POLICY souvenir_jobs_super_admin_all ON public.souvenir_processing_jobs
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

DROP POLICY IF EXISTS souvenir_rl_super_admin_all ON public.souvenir_rate_limits;
CREATE POLICY souvenir_rl_super_admin_all ON public.souvenir_rate_limits
  FOR ALL TO authenticated
  USING (public.is_super_admin_caller())
  WITH CHECK (public.is_super_admin_caller());

-- ── 10. SAFE PUBLIC CATALOG RPC (NO PII, ONLY APPROVED + PUBLISHED) ──────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_public_catalog(
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 100,
  p_category_id TEXT DEFAULT NULL,
  p_batch TEXT DEFAULT NULL,
  p_search TEXT DEFAULT NULL,
  p_page_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags   JSONB;
  v_edition RECORD;
  v_pages   JSONB;
  v_items   JSONB;
  v_total   BIGINT := 0;
  v_offset  INTEGER;
BEGIN
  SELECT value INTO v_flags
  FROM public.souvenir_settings
  WHERE key = 'souvenir_feature_flags';

  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_reading_enabled')::boolean, true) IS FALSE THEN
    RETURN jsonb_build_object(
      'enabled', false,
      'edition', NULL,
      'pages', '[]'::jsonb,
      'items', '[]'::jsonb,
      'total', 0
    );
  END IF;

  SELECT * INTO v_edition
  FROM public.souvenir_editions
  WHERE edition_status = 'published'
  ORDER BY published_at DESC NULLS LAST, version_number DESC
  LIMIT 1;

  IF v_edition.id IS NOT NULL THEN
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'pageNumber', p.page_number,
        'titleBn', p.title_bn,
        'titleEn', p.title_en,
        'subtitleBn', p.subtitle_bn,
        'subtitleEn', p.subtitle_en,
        'layoutTemplate', p.layout_template,
        'displayRank', p.display_rank
      ) ORDER BY p.display_rank, p.page_number
    ), '[]'::jsonb)
    INTO v_pages
    FROM public.souvenir_pages p
    WHERE p.edition_id = v_edition.id
      AND p.is_visible = true
      AND p.is_published = true;
  ELSE
    v_pages := '[]'::jsonb;
  END IF;

  v_offset := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(200, GREATEST(1, COALESCE(p_page_size, 100))));

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_submissions s
  WHERE s.moderation_status = 'approved'
    AND s.publication_status = 'published'
    AND s.is_deleted = false
    AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
    AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
    AND (p_page_id IS NULL OR s.assigned_page_id = p_page_id)
    AND (
      p_search IS NULL OR btrim(p_search) = ''
      OR COALESCE(s.approved_content_snapshot->>'title', s.title) ILIKE '%' || btrim(p_search) || '%'
      OR COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name) ILIKE '%' || btrim(p_search) || '%'
      OR COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain) ILIKE '%' || btrim(p_search) || '%'
      OR s.ssc_batch ILIKE '%' || btrim(p_search) || '%'
    );

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      jsonb_build_object(
        'id', s.id,
        'trackingId', s.tracking_id,
        'contributorName', COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name),
        'contributorType', COALESCE(s.approved_content_snapshot->>'contributorType', s.contributor_type),
        'sscBatch', COALESCE(s.approved_content_snapshot->>'sscBatch', s.ssc_batch),
        'title', COALESCE(s.approved_content_snapshot->>'title', s.title),
        'categoryId', COALESCE(s.approved_content_snapshot->>'categoryId', s.category_id),
        'contentHtml', COALESCE(s.approved_content_snapshot->>'contentHtml', s.content_html),
        'contentPlain', COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain),
        'excerpt', COALESCE(s.approved_content_snapshot->>'excerpt', s.excerpt),
        'language', COALESCE(s.approved_content_snapshot->>'language', s.language),
        'assignedPageId', s.assigned_page_id,
        'displayPosition', COALESCE(pi.position_rank, s.display_position, 0),
        'isFeatured', s.is_featured,
        'publishedAt', s.published_at,
        'attachments', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', a.id,
              'attachmentRole', a.attachment_role,
              'bucketName', a.bucket_name,
              'storagePath', a.storage_path,
              'thumbnailPath', a.thumbnail_path,
              'fileName', a.file_name,
              'mimeType', a.mime_type,
              'width', a.width,
              'height', a.height,
              'audioDurationSeconds', a.audio_duration_seconds,
              'displayOrder', a.display_order
            ) ORDER BY a.display_order, a.created_at
          )
          FROM public.souvenir_attachments a
          WHERE a.submission_id = s.id
            AND a.is_deleted = false
            AND a.is_approved = true
            AND a.attachment_role <> 'print_original'
        ), '[]'::jsonb)
      ) AS row_obj
    FROM public.souvenir_submissions s
    LEFT JOIN public.souvenir_page_items pi
      ON pi.submission_id = s.id AND (v_edition.id IS NULL OR pi.edition_id = v_edition.id)
    WHERE s.moderation_status = 'approved'
      AND s.publication_status = 'published'
      AND s.is_deleted = false
      AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
      AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
      AND (p_page_id IS NULL OR s.assigned_page_id = p_page_id)
      AND (
        p_search IS NULL OR btrim(p_search) = ''
        OR COALESCE(s.approved_content_snapshot->>'title', s.title) ILIKE '%' || btrim(p_search) || '%'
        OR COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name) ILIKE '%' || btrim(p_search) || '%'
        OR COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain) ILIKE '%' || btrim(p_search) || '%'
        OR s.ssc_batch ILIKE '%' || btrim(p_search) || '%'
      )
    ORDER BY s.is_featured DESC, COALESCE(pi.position_rank, s.display_position, 99999999), s.published_at ASC NULLS LAST
    LIMIT LEAST(200, GREATEST(1, COALESCE(p_page_size, 100)))
    OFFSET v_offset
  ) q;

  RETURN jsonb_build_object(
    'enabled', true,
    'edition', CASE WHEN v_edition.id IS NOT NULL THEN jsonb_build_object(
      'id', v_edition.id,
      'slug', v_edition.slug,
      'titleBn', v_edition.title_bn,
      'titleEn', v_edition.title_en,
      'subtitleBn', v_edition.subtitle_bn,
      'subtitleEn', v_edition.subtitle_en,
      'versionNumber', v_edition.version_number,
      'publishedAt', v_edition.published_at
    ) ELSE NULL END,
    'pages', v_pages,
    'items', v_items,
    'total', v_total
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_public_catalog(INTEGER, INTEGER, TEXT, TEXT, TEXT, UUID)
  TO anon, authenticated, service_role;

-- ── 11. PRIVATE STORAGE BUCKETS (5 DEDICATED BUCKETS) ────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('souvenir-images',     'souvenir-images',     false, 15728640, ARRAY['image/webp','image/jpeg','image/png']),
  ('souvenir-audio',      'souvenir-audio',      false, 26214400, ARRAY['audio/webm','audio/ogg','audio/mpeg','audio/mp4','audio/wav','audio/aac','video/webm']),
  ('souvenir-documents',  'souvenir-documents',  false, 20971520, ARRAY['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword']),
  ('souvenir-thumbnails', 'souvenir-thumbnails', false, 2097152,  ARRAY['image/webp','image/jpeg','image/png']),
  ('souvenir-exports',    'souvenir-exports',    false, 52428800, ARRAY['application/pdf','text/csv','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
ON CONFLICT (id) DO UPDATE
SET public             = EXCLUDED.public,
    file_size_limit    = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Private bucket policies: ONLY super_admin (or service_role via souvenir-api) can read/write directly.
-- Anonymous visitors receive short-lived signed upload URLs & short-lived signed read URLs strictly for published items.
DROP POLICY IF EXISTS souvenir_storage_super_admin_select ON storage.objects;
CREATE POLICY souvenir_storage_super_admin_select
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails','souvenir-exports')
  AND public.is_super_admin_caller()
);

DROP POLICY IF EXISTS souvenir_storage_super_admin_insert ON storage.objects;
CREATE POLICY souvenir_storage_super_admin_insert
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails','souvenir-exports')
  AND public.is_super_admin_caller()
);

DROP POLICY IF EXISTS souvenir_storage_super_admin_update ON storage.objects;
CREATE POLICY souvenir_storage_super_admin_update
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails','souvenir-exports')
  AND public.is_super_admin_caller()
)
WITH CHECK (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails','souvenir-exports')
  AND public.is_super_admin_caller()
);

DROP POLICY IF EXISTS souvenir_storage_super_admin_delete ON storage.objects;
CREATE POLICY souvenir_storage_super_admin_delete
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id IN ('souvenir-images','souvenir-audio','souvenir-documents','souvenir-thumbnails','souvenir-exports')
  AND public.is_super_admin_caller()
);

-- ── 12. SUPER ADMIN ATOMIC RPCs (STRICTLY GATED TO is_super_admin_caller) ────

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
  v_pages_cnt   BIGINT := 0;
  v_failed_jobs BIGINT := 0;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT jsonb_build_object(
    'totalSubmissions',    COUNT(*) FILTER (WHERE is_deleted = false),
    'newSubmissions',      COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'pending'),
    'pendingSubmissions',  COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'pending'),
    'approvedSubmissions', COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'approved'),
    'publishedSubmissions',COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'approved' AND publication_status = 'published'),
    'rejectedSubmissions', COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'rejected'),
    'correctionRequested', COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'correction_requested'),
    'archivedSubmissions', COUNT(*) FILTER (WHERE is_deleted = false AND moderation_status = 'archived'),
    'deletedSubmissions',  COUNT(*) FILTER (WHERE is_deleted = true),
    'todaySubmissions',    COUNT(*) FILTER (WHERE is_deleted = false AND created_at >= v_today_start),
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

  SELECT COUNT(*) INTO v_failed_jobs
  FROM public.souvenir_processing_jobs
  WHERE status = 'failed';

  RETURN v_stats
    || v_storage
    || jsonb_build_object(
      'totalPages', v_pages_cnt,
      'failedJobs', v_failed_jobs
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_list_submissions(
  p_page              INTEGER DEFAULT 1,
  p_page_size         INTEGER DEFAULT 25,
  p_search            TEXT DEFAULT NULL,
  p_moderation_status TEXT DEFAULT NULL,
  p_publication_status TEXT DEFAULT NULL,
  p_contributor_type  TEXT DEFAULT NULL,
  p_batch             TEXT DEFAULT NULL,
  p_category_id       TEXT DEFAULT NULL,
  p_page_id           UUID DEFAULT NULL,
  p_unassigned_only   BOOLEAN DEFAULT false,
  p_featured_only     BOOLEAN DEFAULT false,
  p_has_audio         BOOLEAN DEFAULT NULL,
  p_attachment_role   TEXT DEFAULT NULL,
  p_date_from         TIMESTAMPTZ DEFAULT NULL,
  p_date_to           TIMESTAMPTZ DEFAULT NULL,
  p_approval_from     TIMESTAMPTZ DEFAULT NULL,
  p_approval_to       TIMESTAMPTZ DEFAULT NULL,
  p_include_deleted   BOOLEAN DEFAULT false,
  p_sort_by           TEXT DEFAULT 'created_desc'
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit  INTEGER := LEAST(200, GREATEST(1, COALESCE(p_page_size, 25)));
  v_offset INTEGER := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * LEAST(200, GREATEST(1, COALESCE(p_page_size, 25))));
  v_search TEXT := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_total  BIGINT := 0;
  v_rows   JSONB := '[]'::jsonb;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_submissions s
  WHERE (p_include_deleted OR s.is_deleted = false)
    AND (p_moderation_status IS NULL OR p_moderation_status = '' OR s.moderation_status = p_moderation_status)
    AND (p_publication_status IS NULL OR p_publication_status = '' OR s.publication_status = p_publication_status)
    AND (p_contributor_type IS NULL OR p_contributor_type = '' OR s.contributor_type = p_contributor_type)
    AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
    AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
    AND (p_page_id IS NULL OR s.assigned_page_id = p_page_id)
    AND (NOT COALESCE(p_unassigned_only, false) OR s.assigned_page_id IS NULL)
    AND (NOT COALESCE(p_featured_only, false) OR s.is_featured = true)
    AND (p_date_from IS NULL OR s.created_at >= p_date_from)
    AND (p_date_to IS NULL OR s.created_at <= p_date_to)
    AND (p_approval_from IS NULL OR s.approved_at >= p_approval_from)
    AND (p_approval_to IS NULL OR s.approved_at <= p_approval_to)
    AND (
      p_has_audio IS NULL OR (
        p_has_audio = EXISTS (
          SELECT 1 FROM public.souvenir_attachments a
          WHERE a.submission_id = s.id AND a.attachment_role = 'audio' AND a.is_deleted = false
        )
      )
    )
    AND (
      p_attachment_role IS NULL OR p_attachment_role = '' OR EXISTS (
        SELECT 1 FROM public.souvenir_attachments a
        WHERE a.submission_id = s.id AND a.attachment_role = p_attachment_role AND a.is_deleted = false
      )
    )
    AND (
      v_search IS NULL
      OR s.tracking_id ILIKE '%' || v_search || '%'
      OR s.title ILIKE '%' || v_search || '%'
      OR s.contributor_name ILIKE '%' || v_search || '%'
      OR s.mobile_number ILIKE '%' || v_search || '%'
      OR s.email ILIKE '%' || v_search || '%'
      OR s.ssc_batch ILIKE '%' || v_search || '%'
      OR s.content_plain ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(item_obj), '[]'::jsonb) INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', s.id,
      'trackingId', s.tracking_id,
      'contributorName', s.contributor_name,
      'contributorType', s.contributor_type,
      'sscBatch', s.ssc_batch,
      'mobileNumber', s.mobile_number,
      'email', s.email,
      'title', s.title,
      'categoryId', s.category_id,
      'contentHtml', s.content_html,
      'contentPlain', s.content_plain,
      'excerpt', s.excerpt,
      'language', s.language,
      'publicationConsent', s.publication_consent,
      'moderationStatus', s.moderation_status,
      'publicationStatus', s.publication_status,
      'currentRevisionNumber', s.current_revision_number,
      'publishedRevisionNumber', s.published_revision_number,
      'approvedContentSnapshot', s.approved_content_snapshot,
      'assignedPageId', s.assigned_page_id,
      'displayPosition', s.display_position,
      'isFeatured', s.is_featured,
      'isDeleted', s.is_deleted,
      'adminNotes', s.admin_notes,
      'rejectionReason', s.rejection_reason,
      'correctionMessage', s.correction_message,
      'reviewedByName', s.reviewed_by_name,
      'approvedAt', s.approved_at,
      'publishedAt', s.published_at,
      'createdAt', s.created_at,
      'updatedAt', s.updated_at,
      'attachmentStats', COALESCE((
        SELECT jsonb_build_object(
          'count', COUNT(*),
          'hasAudio', BOOL_OR(a.attachment_role = 'audio'),
          'hasDocument', BOOL_OR(a.attachment_role = 'document'),
          'hasImage', BOOL_OR(a.attachment_role IN ('author_photo','supporting_image','inline_image')),
          'totalCompressedBytes', COALESCE(SUM(a.compressed_size_bytes), 0),
          'totalOriginalBytes', COALESCE(SUM(a.original_size_bytes), 0)
        )
        FROM public.souvenir_attachments a
        WHERE a.submission_id = s.id AND a.is_deleted = false
      ), '{}'::jsonb)
    ) AS item_obj
    FROM public.souvenir_submissions s
    WHERE (p_include_deleted OR s.is_deleted = false)
      AND (p_moderation_status IS NULL OR p_moderation_status = '' OR s.moderation_status = p_moderation_status)
      AND (p_publication_status IS NULL OR p_publication_status = '' OR s.publication_status = p_publication_status)
      AND (p_contributor_type IS NULL OR p_contributor_type = '' OR s.contributor_type = p_contributor_type)
      AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
      AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
      AND (p_page_id IS NULL OR s.assigned_page_id = p_page_id)
      AND (NOT COALESCE(p_unassigned_only, false) OR s.assigned_page_id IS NULL)
      AND (NOT COALESCE(p_featured_only, false) OR s.is_featured = true)
      AND (p_date_from IS NULL OR s.created_at >= p_date_from)
      AND (p_date_to IS NULL OR s.created_at <= p_date_to)
      AND (p_approval_from IS NULL OR s.approved_at >= p_approval_from)
      AND (p_approval_to IS NULL OR s.approved_at <= p_approval_to)
      AND (
        p_has_audio IS NULL OR (
          p_has_audio = EXISTS (
            SELECT 1 FROM public.souvenir_attachments a
            WHERE a.submission_id = s.id AND a.attachment_role = 'audio' AND a.is_deleted = false
          )
        )
      )
      AND (
        p_attachment_role IS NULL OR p_attachment_role = '' OR EXISTS (
          SELECT 1 FROM public.souvenir_attachments a
          WHERE a.submission_id = s.id AND a.attachment_role = p_attachment_role AND a.is_deleted = false
        )
      )
      AND (
        v_search IS NULL
        OR s.tracking_id ILIKE '%' || v_search || '%'
        OR s.title ILIKE '%' || v_search || '%'
        OR s.contributor_name ILIKE '%' || v_search || '%'
        OR s.mobile_number ILIKE '%' || v_search || '%'
        OR s.email ILIKE '%' || v_search || '%'
        OR s.ssc_batch ILIKE '%' || v_search || '%'
        OR s.content_plain ILIKE '%' || v_search || '%'
      )
    ORDER BY
      CASE WHEN p_sort_by = 'created_asc' THEN s.created_at END ASC,
      CASE WHEN p_sort_by = 'batch_desc' THEN s.ssc_batch END DESC,
      CASE WHEN p_sort_by = 'batch_asc' THEN s.ssc_batch END ASC,
      CASE WHEN p_sort_by = 'title_asc' THEN s.title END ASC,
      CASE WHEN p_sort_by = 'position_asc' THEN s.display_position END ASC,
      s.created_at DESC
    LIMIT v_limit OFFSET v_offset
  ) q;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total', v_total,
    'page', GREATEST(1, COALESCE(p_page, 1)),
    'pageSize', v_limit
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_moderate_publish(
  p_submission_id     UUID,
  p_action            TEXT, -- 'approve_publish' | 'approve_draft' | 'reject' | 'request_correction' | 'unpublish' | 'archive' | 'restore' | 'soft_delete'
  p_page_id           UUID DEFAULT NULL,
  p_reason            TEXT DEFAULT '',
  p_admin_notes       TEXT DEFAULT NULL,
  p_admin_name        TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub         RECORD;
  v_admin_uid   UUID := auth.uid();
  v_edition_id  UUID;
  v_target_page UUID;
  v_next_rank   BIGINT;
  v_snapshot    JSONB;
  v_prev_state  JSONB;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin approval authority required';
  END IF;

  SELECT * INTO v_sub FROM public.souvenir_submissions WHERE id = p_submission_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission not found';
  END IF;

  v_prev_state := jsonb_build_object(
    'moderationStatus', v_sub.moderation_status,
    'publicationStatus', v_sub.publication_status,
    'assignedPageId', v_sub.assigned_page_id,
    'isDeleted', v_sub.is_deleted
  );

  SELECT id INTO v_edition_id
  FROM public.souvenir_editions
  ORDER BY (edition_status = 'published') DESC, version_number DESC
  LIMIT 1;

  IF p_action IN ('approve_publish', 'approve_draft') THEN
    v_target_page := COALESCE(p_page_id, v_sub.assigned_page_id);
    IF v_target_page IS NULL AND v_edition_id IS NOT NULL THEN
      SELECT id INTO v_target_page
      FROM public.souvenir_pages
      WHERE edition_id = v_edition_id AND page_number = 2
      LIMIT 1;
      IF v_target_page IS NULL THEN
        SELECT id INTO v_target_page
        FROM public.souvenir_pages
        WHERE edition_id = v_edition_id
        ORDER BY display_rank, page_number
        LIMIT 1;
      END IF;
    END IF;

    SELECT COALESCE(MAX(position_rank), 0) + 1000 INTO v_next_rank
    FROM public.souvenir_page_items
    WHERE edition_id = v_edition_id AND page_id = v_target_page;

    v_snapshot := jsonb_build_object(
      'title', v_sub.title,
      'contributorName', v_sub.contributor_name,
      'contributorType', v_sub.contributor_type,
      'sscBatch', v_sub.ssc_batch,
      'categoryId', v_sub.category_id,
      'contentHtml', v_sub.content_html,
      'contentPlain', v_sub.content_plain,
      'excerpt', v_sub.excerpt,
      'language', v_sub.language,
      'revisionNumber', v_sub.current_revision_number
    );

    UPDATE public.souvenir_attachments
    SET is_approved = true
    WHERE submission_id = p_submission_id AND is_deleted = false;

    UPDATE public.souvenir_revisions
    SET revision_status = CASE WHEN p_action = 'approve_publish' THEN 'published' ELSE 'approved' END
    WHERE submission_id = p_submission_id AND revision_number = v_sub.current_revision_number;

    UPDATE public.souvenir_submissions
    SET moderation_status = 'approved',
        publication_status = CASE WHEN p_action = 'approve_publish' THEN 'published' ELSE 'draft' END,
        published_revision_number = CASE WHEN p_action = 'approve_publish' THEN current_revision_number ELSE published_revision_number END,
        approved_content_snapshot = CASE WHEN p_action = 'approve_publish' THEN v_snapshot ELSE COALESCE(approved_content_snapshot, v_snapshot) END,
        assigned_page_id = v_target_page,
        display_position = COALESCE(NULLIF(display_position, 0), v_next_rank),
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        rejection_reason = '',
        correction_message = '',
        reviewed_by = v_admin_uid,
        reviewed_by_name = p_admin_name,
        approved_at = COALESCE(approved_at, now()),
        published_at = CASE WHEN p_action = 'approve_publish' THEN COALESCE(published_at, now()) ELSE published_at END,
        published_by = CASE WHEN p_action = 'approve_publish' THEN v_admin_uid ELSE published_by END
    WHERE id = p_submission_id;

    IF v_edition_id IS NOT NULL AND v_target_page IS NOT NULL THEN
      INSERT INTO public.souvenir_page_items (edition_id, page_id, submission_id, position_rank, is_draft_only)
      VALUES (v_edition_id, v_target_page, p_submission_id, COALESCE(NULLIF(v_sub.display_position, 0), v_next_rank), p_action = 'approve_draft')
      ON CONFLICT (edition_id, submission_id) DO UPDATE
      SET page_id = EXCLUDED.page_id,
          is_draft_only = EXCLUDED.is_draft_only;
    END IF;

  ELSIF p_action = 'reject' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = 'rejected',
        publication_status = 'unpublished',
        rejection_reason = COALESCE(p_reason, ''),
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        reviewed_by = v_admin_uid,
        reviewed_by_name = p_admin_name
    WHERE id = p_submission_id;

  ELSIF p_action = 'request_correction' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = 'correction_requested',
        correction_message = COALESCE(p_reason, ''),
        admin_notes = COALESCE(p_admin_notes, admin_notes),
        reviewed_by = v_admin_uid,
        reviewed_by_name = p_admin_name
    WHERE id = p_submission_id;

  ELSIF p_action = 'unpublish' THEN
    UPDATE public.souvenir_submissions
    SET publication_status = CASE WHEN moderation_status = 'approved' THEN 'draft' ELSE 'unpublished' END,
        admin_notes = COALESCE(p_admin_notes, admin_notes)
    WHERE id = p_submission_id;

  ELSIF p_action = 'archive' THEN
    UPDATE public.souvenir_submissions
    SET moderation_status = 'archived',
        publication_status = 'unpublished'
    WHERE id = p_submission_id;

  ELSIF p_action = 'soft_delete' THEN
    UPDATE public.souvenir_submissions
    SET is_deleted = true,
        deleted_at = now(),
        publication_status = 'unpublished'
    WHERE id = p_submission_id;

  ELSIF p_action = 'restore' THEN
    UPDATE public.souvenir_submissions
    SET is_deleted = false,
        deleted_at = NULL,
        moderation_status = CASE WHEN moderation_status = 'archived' THEN 'pending' ELSE moderation_status END
    WHERE id = p_submission_id;
  ELSE
    RAISE EXCEPTION 'Invalid moderation action: %', p_action;
  END IF;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, previous_state, new_state, reason
  ) VALUES (
    'super_admin',
    COALESCE(v_admin_uid::text, 'service_role'),
    COALESCE(p_admin_name, 'Super Admin'),
    'MODERATION_' || upper(p_action),
    'souvenir_submission',
    p_submission_id::text,
    v_prev_state,
    jsonb_build_object('action', p_action, 'pageId', v_target_page),
    COALESCE(p_reason, '')
  );

  RETURN jsonb_build_object('success', true, 'id', p_submission_id, 'action', p_action, 'pageId', v_target_page);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_move_item(
  p_edition_id        UUID,
  p_submission_id     UUID,
  p_target_page_id    UUID,
  p_new_position_rank BIGINT,
  p_admin_name        TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prev_page UUID;
  v_prev_rank BIGINT;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT page_id, position_rank INTO v_prev_page, v_prev_rank
  FROM public.souvenir_page_items
  WHERE edition_id = p_edition_id AND submission_id = p_submission_id;

  INSERT INTO public.souvenir_page_items (edition_id, page_id, submission_id, position_rank, is_draft_only)
  VALUES (p_edition_id, p_target_page_id, p_submission_id, p_new_position_rank, false)
  ON CONFLICT (edition_id, submission_id) DO UPDATE
  SET page_id = EXCLUDED.page_id,
      position_rank = EXCLUDED.position_rank;

  UPDATE public.souvenir_submissions
  SET assigned_page_id = p_target_page_id,
      display_position = p_new_position_rank
  WHERE id = p_submission_id;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, previous_state, new_state
  ) VALUES (
    'super_admin',
    COALESCE(auth.uid()::text, 'service_role'),
    p_admin_name,
    'MOVE_LAYOUT_ITEM',
    'souvenir_page_item',
    p_submission_id::text,
    jsonb_build_object('pageId', v_prev_page, 'rank', v_prev_rank),
    jsonb_build_object('pageId', p_target_page_id, 'rank', p_new_position_rank)
  );

  RETURN jsonb_build_object('success', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_publish_edition(
  p_edition_id    UUID,
  p_version_label TEXT DEFAULT '',
  p_page_ids      UUID[] DEFAULT NULL,
  p_admin_name    TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next_ver INTEGER;
  v_snapshot JSONB;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  -- Mark target pages published (or all visible pages in edition)
  UPDATE public.souvenir_pages
  SET is_published = true
  WHERE edition_id = p_edition_id
    AND is_visible = true
    AND (p_page_ids IS NULL OR id = ANY(p_page_ids));

  -- Promote approved page items in published pages to live published status
  UPDATE public.souvenir_page_items pi
  SET is_draft_only = false
  FROM public.souvenir_pages p
  WHERE pi.page_id = p.id
    AND p.edition_id = p_edition_id
    AND p.is_published = true;

  UPDATE public.souvenir_submissions s
  SET publication_status = 'published',
      published_revision_number = s.current_revision_number,
      approved_content_snapshot = jsonb_build_object(
        'title', s.title,
        'contributorName', s.contributor_name,
        'contributorType', s.contributor_type,
        'sscBatch', s.ssc_batch,
        'categoryId', s.category_id,
        'contentHtml', s.content_html,
        'contentPlain', s.content_plain,
        'excerpt', s.excerpt,
        'language', s.language,
        'revisionNumber', s.current_revision_number
      ),
      published_at = COALESCE(s.published_at, now()),
      published_by = auth.uid()
  WHERE s.moderation_status = 'approved'
    AND s.is_deleted = false
    AND (p_page_ids IS NULL OR s.assigned_page_id = ANY(p_page_ids))
    AND s.assigned_page_id IN (SELECT id FROM public.souvenir_pages WHERE edition_id = p_edition_id AND is_published = true);

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO v_next_ver
  FROM public.souvenir_publication_versions
  WHERE edition_id = p_edition_id;

  SELECT jsonb_build_object(
    'pages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'pageNumber', page_number, 'titleBn', title_bn, 'titleEn', title_en,
        'layoutTemplate', layout_template, 'isVisible', is_visible, 'isPublished', is_published, 'displayRank', display_rank
      ) ORDER BY display_rank, page_number)
      FROM public.souvenir_pages WHERE edition_id = p_edition_id
    ), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pageId', page_id, 'submissionId', submission_id, 'positionRank', position_rank
      ) ORDER BY position_rank)
      FROM public.souvenir_page_items WHERE edition_id = p_edition_id
    ), '[]'::jsonb)
  ) INTO v_snapshot;

  UPDATE public.souvenir_publication_versions
  SET is_active_public = false
  WHERE edition_id = p_edition_id;

  INSERT INTO public.souvenir_publication_versions (
    edition_id, version_number, version_label, snapshot_json, is_active_public, published_by, published_by_name
  ) VALUES (
    p_edition_id, v_next_ver, NULLIF(p_version_label, ''), v_snapshot, true, auth.uid(), p_admin_name
  );

  UPDATE public.souvenir_editions
  SET edition_status = 'published',
      version_number = v_next_ver,
      published_at = now(),
      published_by = auth.uid()
  WHERE id = p_edition_id;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'super_admin',
    COALESCE(auth.uid()::text, 'service_role'),
    p_admin_name,
    'PUBLISH_EDITION',
    'souvenir_edition',
    p_edition_id::text,
    jsonb_build_object('versionNumber', v_next_ver)
  );

  RETURN jsonb_build_object('success', true, 'versionNumber', v_next_ver);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_restore_version(
  p_version_id UUID,
  p_admin_name TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ver RECORD;
  v_p   JSONB;
  v_it  JSONB;
BEGIN
  IF NOT public.is_super_admin_caller() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT * INTO v_ver FROM public.souvenir_publication_versions WHERE id = p_version_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publication version not found';
  END IF;

  FOR v_p IN SELECT * FROM jsonb_array_elements(COALESCE(v_ver.snapshot_json->'pages', '[]'::jsonb))
  LOOP
    UPDATE public.souvenir_pages
    SET display_rank = (v_p->>'displayRank')::bigint,
        is_visible = COALESCE((v_p->>'isVisible')::boolean, true),
        is_published = COALESCE((v_p->>'isPublished')::boolean, true)
    WHERE id = (v_p->>'id')::uuid AND edition_id = v_ver.edition_id;
  END LOOP;

  FOR v_it IN SELECT * FROM jsonb_array_elements(COALESCE(v_ver.snapshot_json->'items', '[]'::jsonb))
  LOOP
    INSERT INTO public.souvenir_page_items (edition_id, page_id, submission_id, position_rank, is_draft_only)
    VALUES (
      v_ver.edition_id,
      (v_it->>'pageId')::uuid,
      (v_it->>'submissionId')::uuid,
      (v_it->>'positionRank')::bigint,
      false
    )
    ON CONFLICT (edition_id, submission_id) DO UPDATE
    SET page_id = EXCLUDED.page_id,
        position_rank = EXCLUDED.position_rank,
        is_draft_only = false;

    UPDATE public.souvenir_submissions
    SET assigned_page_id = (v_it->>'pageId')::uuid,
        display_position = (v_it->>'positionRank')::bigint
    WHERE id = (v_it->>'submissionId')::uuid;
  END LOOP;

  UPDATE public.souvenir_publication_versions
  SET is_active_public = (id = p_version_id)
  WHERE edition_id = v_ver.edition_id;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'super_admin',
    COALESCE(auth.uid()::text, 'service_role'),
    p_admin_name,
    'RESTORE_PUBLICATION_VERSION',
    'souvenir_publication_version',
    p_version_id::text,
    jsonb_build_object('versionNumber', v_ver.version_number)
  );

  RETURN jsonb_build_object('success', true, 'restoredVersion', v_ver.version_number);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_dashboard_stats() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_list_submissions(INTEGER, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_moderate_publish(UUID, TEXT, UUID, TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_move_item(UUID, UUID, UUID, BIGINT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_publish_edition(UUID, TEXT, UUID[], TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_restore_version(UUID, TEXT) TO authenticated, service_role;

COMMIT;

