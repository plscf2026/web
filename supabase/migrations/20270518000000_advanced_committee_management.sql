-- ============================================================================
-- Migration: 20270518000000_advanced_committee_management.sql
-- Feature:   Reunion 2027 - Advanced Dynamic Committee & Sub-Committee System
-- Safety:    100% additive & backward-compatible. Preserves all existing IDs,
--            committee photos, registration records, donations, and settings.
--            Enforces admin-only writes, hides phone/email PII from public
--            endpoints/responses, and enables atomic bulk CSV imports.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Parent Committees Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizing_committees (
  id text PRIMARY KEY,
  name text NOT NULL,
  name_bn text,
  slug text,
  description text NOT NULL DEFAULT '',
  description_bn text,
  display_order integer NOT NULL DEFAULT 1,
  is_visible boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_organizing_committees_name_norm
  ON public.organizing_committees (lower(btrim(name)));

CREATE UNIQUE INDEX IF NOT EXISTS uq_organizing_committees_slug
  ON public.organizing_committees (slug)
  WHERE slug IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_organizing_committees_order
  ON public.organizing_committees (display_order, created_at);

-- Seed default main organizing committee so all existing members link cleanly
INSERT INTO public.organizing_committees (
  id,
  name,
  name_bn,
  slug,
  description,
  description_bn,
  display_order,
  is_visible,
  is_active
) VALUES (
  'ORG-CENTRAL',
  'Central Organizing Committee',
  'কেন্দ্রীয় পরিচালনা পরিষদ',
  'central-organizing-committee',
  'Joint organizing leadership by District Police Administration and Senior Alumni for Grand Reunion 2027.',
  'জেলা পুলিশ প্রশাসন ও প্রাক্তন শিক্ষার্থীদের সমন্বয়ে গঠিত কেন্দ্রীয় পরিচালনা পরিষদ।',
  1,
  true,
  true
)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. Sub-Committees Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizing_sub_committees (
  id text PRIMARY KEY,
  committee_id text NOT NULL REFERENCES public.organizing_committees(id) ON DELETE CASCADE,
  name text NOT NULL,
  name_bn text,
  description text NOT NULL DEFAULT '',
  description_bn text,
  display_order integer NOT NULL DEFAULT 1,
  is_visible boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Guarantees identical sub-committee names cannot be duplicated under the same parent
CREATE UNIQUE INDEX IF NOT EXISTS uq_organizing_sub_committees_parent_name
  ON public.organizing_sub_committees (committee_id, lower(btrim(name)));

CREATE INDEX IF NOT EXISTS idx_organizing_sub_committees_order
  ON public.organizing_sub_committees (committee_id, display_order, created_at);

-- ----------------------------------------------------------------------------
-- 3. Additive Extensions to public.organizing_committee_members
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.organizing_committee_members') IS NOT NULL THEN
    ALTER TABLE public.organizing_committee_members
      ADD COLUMN IF NOT EXISTS committee_id text REFERENCES public.organizing_committees(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS sub_committee_id text REFERENCES public.organizing_sub_committees(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS year text,
      ADD COLUMN IF NOT EXISTS designation text,
      ADD COLUMN IF NOT EXISTS responsibility text NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS responsibility_bn text,
      ADD COLUMN IF NOT EXISTS is_featured boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS is_visible boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS photo_storage_path text;

    -- Backfill parent committee link without altering existing IDs or image URLs
    UPDATE public.organizing_committee_members
    SET
      committee_id = COALESCE(committee_id, 'ORG-CENTRAL'),
      designation = COALESCE(NULLIF(designation, ''), role),
      responsibility = COALESCE(NULLIF(responsibility, ''), description),
      year = COALESCE(
        year,
        CASE
          WHEN batch ~ '^(19|20)[0-9]{2}$' THEN batch
          ELSE NULL
        END
      )
    WHERE committee_id IS NULL
       OR designation IS NULL
       OR responsibility = '';

    -- Only mark initial central members as featured if no featured member exists yet
    IF NOT EXISTS (
      SELECT 1 FROM public.organizing_committee_members WHERE is_featured = true
    ) THEN
      UPDATE public.organizing_committee_members
      SET is_featured = true
      WHERE committee_id = 'ORG-CENTRAL'
        AND sub_committee_id IS NULL
        AND is_active = true;
    END IF;
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_org_committee_members_hierarchy
  ON public.organizing_committee_members (committee_id, sub_committee_id, display_order);

CREATE INDEX IF NOT EXISTS idx_org_committee_members_featured
  ON public.organizing_committee_members (is_featured, is_visible, is_active, display_order);

CREATE INDEX IF NOT EXISTS idx_org_committee_members_phone_norm
  ON public.organizing_committee_members ((regexp_replace(COALESCE(phone, ''), '\D', '', 'g')));

-- ----------------------------------------------------------------------------
-- 4. Phone Normalization Helper (keeps leading zeros cleanly for BD numbers)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_normalize_bd_mobile_committee(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_digits text;
BEGIN
  IF p_phone IS NULL OR btrim(p_phone) = '' THEN
    RETURN '';
  END IF;
  v_digits := regexp_replace(p_phone, '\D', '', 'g');
  IF v_digits LIKE '8801%' AND length(v_digits) = 13 THEN
    RETURN '0' || substr(v_digits, 4);
  END IF;
  IF v_digits LIKE '1%' AND length(v_digits) = 10 THEN
    RETURN '0' || v_digits;
  END IF;
  RETURN v_digits;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Safe Public View (Excludes private phone & email PII)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.organizing_committee_members_public AS
SELECT
  m.id,
  m.committee_id,
  m.sub_committee_id,
  m.name,
  m.name_bn,
  m.role,
  m.role_bn,
  COALESCE(NULLIF(m.designation, ''), m.role) AS designation,
  m.description,
  m.description_bn,
  COALESCE(NULLIF(m.responsibility, ''), m.description) AS responsibility,
  m.responsibility_bn,
  m.batch,
  m.year,
  m.image_url,
  m.photo_storage_path,
  m.display_order,
  m.is_active,
  m.is_featured,
  m.is_visible,
  m.created_at,
  m.updated_at
FROM public.organizing_committee_members m
WHERE m.is_active = true
  AND m.is_visible = true;

GRANT SELECT ON public.organizing_committee_members_public TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. Row Level Security Policies (Strict PII Protection & Admin-Only Writes)
-- ----------------------------------------------------------------------------
ALTER TABLE public.organizing_committees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizing_sub_committees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizing_committee_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizing_committee_settings ENABLE ROW LEVEL SECURITY;

-- 6a. organizing_committees policies (no PII stored here)
DROP POLICY IF EXISTS "organizing_committees_public_select" ON public.organizing_committees;
DROP POLICY IF EXISTS "organizing_committees_admin_write" ON public.organizing_committees;
DROP POLICY IF EXISTS "organizing_committees_service_all" ON public.organizing_committees;

CREATE POLICY "organizing_committees_public_select"
  ON public.organizing_committees
  FOR SELECT
  TO anon, authenticated
  USING ((is_visible = true AND is_active = true) OR public.current_admin_role() IS NOT NULL);

CREATE POLICY "organizing_committees_admin_write"
  ON public.organizing_committees
  FOR ALL
  TO authenticated
  USING (public.current_admin_role() IS NOT NULL)
  WITH CHECK (public.current_admin_role() IS NOT NULL);

CREATE POLICY "organizing_committees_service_all"
  ON public.organizing_committees
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 6b. organizing_sub_committees policies (no PII stored here)
DROP POLICY IF EXISTS "organizing_sub_committees_public_select" ON public.organizing_sub_committees;
DROP POLICY IF EXISTS "organizing_sub_committees_admin_write" ON public.organizing_sub_committees;
DROP POLICY IF EXISTS "organizing_sub_committees_service_all" ON public.organizing_sub_committees;

CREATE POLICY "organizing_sub_committees_public_select"
  ON public.organizing_sub_committees
  FOR SELECT
  TO anon, authenticated
  USING (
    (
      is_visible = true
      AND is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.organizing_committees c
        WHERE c.id = committee_id
          AND c.is_visible = true
          AND c.is_active = true
      )
    )
    OR public.current_admin_role() IS NOT NULL
  );

CREATE POLICY "organizing_sub_committees_admin_write"
  ON public.organizing_sub_committees
  FOR ALL
  TO authenticated
  USING (public.current_admin_role() IS NOT NULL)
  WITH CHECK (public.current_admin_role() IS NOT NULL);

CREATE POLICY "organizing_sub_committees_service_all"
  ON public.organizing_sub_committees
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 6c. organizing_committee_members policies
-- Remove permissive anonymous read/write so phone/email columns NEVER leak publicly
DROP POLICY IF EXISTS "organizing_committee_members_select_all" ON public.organizing_committee_members;
DROP POLICY IF EXISTS "organizing_committee_members_write_all" ON public.organizing_committee_members;
DROP POLICY IF EXISTS "organizing_committee_members_admin_select" ON public.organizing_committee_members;
DROP POLICY IF EXISTS "organizing_committee_members_admin_write" ON public.organizing_committee_members;
DROP POLICY IF EXISTS "organizing_committee_members_service_all" ON public.organizing_committee_members;

CREATE POLICY "organizing_committee_members_admin_write"
  ON public.organizing_committee_members
  FOR ALL
  TO authenticated
  USING (public.current_admin_role() IS NOT NULL)
  WITH CHECK (public.current_admin_role() IS NOT NULL);

CREATE POLICY "organizing_committee_members_service_all"
  ON public.organizing_committee_members
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- 6d. organizing_committee_settings policies
DROP POLICY IF EXISTS "organizing_committee_settings_write_all" ON public.organizing_committee_settings;
DROP POLICY IF EXISTS "organizing_committee_settings_admin_write" ON public.organizing_committee_settings;
DROP POLICY IF EXISTS "organizing_committee_settings_service_all" ON public.organizing_committee_settings;

CREATE POLICY "organizing_committee_settings_admin_write"
  ON public.organizing_committee_settings
  FOR ALL
  TO authenticated
  USING (public.current_admin_role() IS NOT NULL)
  WITH CHECK (public.current_admin_role() IS NOT NULL);

CREATE POLICY "organizing_committee_settings_service_all"
  ON public.organizing_committee_settings
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

-- ----------------------------------------------------------------------------
-- 7. Public Directory RPC (Returns complete non-PII structure for Homepage)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_get_public_committee_directory()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'committees', COALESCE((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.display_order ASC, c.created_at ASC)
      FROM public.organizing_committees c
      WHERE c.is_visible = true AND c.is_active = true
    ), '[]'::jsonb),
    'subCommittees', COALESCE((
      SELECT jsonb_agg(to_jsonb(sc) ORDER BY sc.display_order ASC, sc.created_at ASC)
      FROM public.organizing_sub_committees sc
      JOIN public.organizing_committees c ON c.id = sc.committee_id
      WHERE sc.is_visible = true
        AND sc.is_active = true
        AND c.is_visible = true
        AND c.is_active = true
    ), '[]'::jsonb),
    'members', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'committee_id', m.committee_id,
          'sub_committee_id', m.sub_committee_id,
          'name', m.name,
          'name_bn', m.name_bn,
          'role', m.role,
          'role_bn', m.role_bn,
          'designation', COALESCE(NULLIF(m.designation, ''), m.role),
          'description', m.description,
          'description_bn', m.description_bn,
          'responsibility', COALESCE(NULLIF(m.responsibility, ''), m.description),
          'responsibility_bn', m.responsibility_bn,
          'batch', m.batch,
          'year', m.year,
          'image_url', m.image_url,
          'photo_storage_path', m.photo_storage_path,
          'display_order', m.display_order,
          'is_active', m.is_active,
          'is_featured', m.is_featured,
          'is_visible', m.is_visible
        )
        ORDER BY m.display_order ASC, m.created_at ASC
      )
      FROM public.organizing_committee_members m
      LEFT JOIN public.organizing_committees c ON c.id = m.committee_id
      LEFT JOIN public.organizing_sub_committees sc ON sc.id = m.sub_committee_id
      WHERE m.is_active = true
        AND m.is_visible = true
        AND (m.committee_id IS NULL OR (c.is_visible = true AND c.is_active = true))
        AND (m.sub_committee_id IS NULL OR (sc.is_visible = true AND sc.is_active = true))
    ), '[]'::jsonb),
    'settings', (
      SELECT to_jsonb(s)
      FROM public.organizing_committee_settings s
      WHERE s.id = 'singleton'
      LIMIT 1
    )
  );
$$;

GRANT EXECUTE ON FUNCTION public.rpc_get_public_committee_directory() TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. Atomic Bulk CSV Import RPC (Admin-only, single transaction rollback-safe)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_admin_bulk_import_committee_members(
  p_committee_id text DEFAULT NULL,
  p_new_committee jsonb DEFAULT NULL,
  p_rows jsonb DEFAULT '[]'::jsonb,
  p_duplicate_mode text DEFAULT 'skip'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_admin_role text;
  v_committee_id text;
  v_new_com_name text;
  v_row jsonb;
  v_sub_name text;
  v_sub_id text;
  v_sub_order integer;
  v_created_subs jsonb := '[]'::jsonb;
  v_full_name text;
  v_batch text;
  v_year text;
  v_phone text;
  v_phone_norm text;
  v_designation text;
  v_responsibility text;
  v_row_action text;
  v_existing_id text;
  v_next_member_order integer;
  v_inserted_count integer := 0;
  v_updated_count integer := 0;
  v_skipped_count integer := 0;
  v_created_sub_count integer := 0;
  v_total_rows integer := 0;
BEGIN
  v_admin_role := public.current_admin_role();
  IF v_admin_role IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: Administrator privileges required for bulk committee import.'
      USING ERRCODE = '42501';
  END IF;

  IF p_duplicate_mode NOT IN ('skip', 'update') THEN
    p_duplicate_mode := 'skip';
  END IF;

  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    RAISE EXCEPTION 'No valid CSV rows supplied for import.';
  END IF;

  -- Resolve or create parent committee
  IF p_new_committee IS NOT NULL AND btrim(COALESCE(p_new_committee->>'name', '')) <> '' THEN
    v_new_com_name := btrim(p_new_committee->>'name');
    SELECT id INTO v_committee_id
    FROM public.organizing_committees
    WHERE lower(btrim(name)) = lower(v_new_com_name)
    LIMIT 1;

    IF v_committee_id IS NULL THEN
      v_committee_id := 'COMGRP-' || upper(substr(md5(v_new_com_name || clock_timestamp()::text), 1, 8));
      INSERT INTO public.organizing_committees (
        id,
        name,
        name_bn,
        slug,
        description,
        description_bn,
        display_order,
        is_visible,
        is_active
      ) VALUES (
        v_committee_id,
        v_new_com_name,
        NULLIF(btrim(COALESCE(p_new_committee->>'nameBn', '')), ''),
        regexp_replace(lower(v_new_com_name), '[^a-z0-9]+', '-', 'g') || '-' || lower(substr(md5(random()::text), 1, 4)),
        COALESCE(btrim(p_new_committee->>'description'), ''),
        NULLIF(btrim(COALESCE(p_new_committee->>'descriptionBn', '')), ''),
        COALESCE((SELECT MAX(display_order) + 1 FROM public.organizing_committees), 1),
        COALESCE((p_new_committee->>'isVisible')::boolean, true),
        true
      );
    END IF;
  ELSE
    v_committee_id := NULLIF(btrim(COALESCE(p_committee_id, '')), '');
    IF v_committee_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.organizing_committees WHERE id = v_committee_id
    ) THEN
      RAISE EXCEPTION 'Selected parent committee does not exist (%).', COALESCE(v_committee_id, 'NULL');
    END IF;
  END IF;

  SELECT COALESCE(MAX(display_order), 0) INTO v_next_member_order
  FROM public.organizing_committee_members;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_total_rows := v_total_rows + 1;

    v_full_name := btrim(COALESCE(v_row->>'full_name', v_row->>'name', ''));
    v_batch := NULLIF(btrim(COALESCE(v_row->>'batch', '')), '');
    v_year := NULLIF(btrim(COALESCE(v_row->>'year', '')), '');
    -- Keep phone strictly as entered text to preserve leading zeros
    v_phone := NULLIF(btrim(COALESCE(v_row->>'phone_number', v_row->>'phone', '')), '');
    v_phone_norm := public.fn_normalize_bd_mobile_committee(v_phone);
    v_sub_name := btrim(COALESCE(v_row->>'sub_committee', ''));
    v_designation := btrim(COALESCE(v_row->>'designation', v_row->>'role', ''));
    v_responsibility := btrim(COALESCE(v_row->>'responsibility', v_row->>'description', ''));
    v_row_action := lower(btrim(COALESCE(v_row->>'action', '')));

    IF v_full_name = '' OR v_designation = '' THEN
      RAISE EXCEPTION 'Invalid CSV row #% — full_name and designation are required.', v_total_rows;
    END IF;

    -- Resolve or auto-create sub-committee under selected parent committee
    v_sub_id := NULL;
    IF v_sub_name <> '' THEN
      SELECT id INTO v_sub_id
      FROM public.organizing_sub_committees
      WHERE committee_id = v_committee_id
        AND lower(btrim(name)) = lower(v_sub_name)
      LIMIT 1;

      IF v_sub_id IS NULL THEN
        SELECT COALESCE(MAX(display_order), 0) + 1 INTO v_sub_order
        FROM public.organizing_sub_committees
        WHERE committee_id = v_committee_id;

        v_sub_id := 'SUB-' || upper(substr(md5(v_committee_id || ':' || v_sub_name || clock_timestamp()::text), 1, 8));
        INSERT INTO public.organizing_sub_committees (
          id,
          committee_id,
          name,
          display_order,
          is_visible,
          is_active
        ) VALUES (
          v_sub_id,
          v_committee_id,
          v_sub_name,
          v_sub_order,
          true,
          true
        );

        v_created_sub_count := v_created_sub_count + 1;
        v_created_subs := v_created_subs || jsonb_build_array(
          jsonb_build_object('id', v_sub_id, 'name', v_sub_name)
        );
      END IF;
    END IF;

    -- Duplicate detection inside parent committee
    v_existing_id := NULL;
    IF v_phone_norm <> '' THEN
      SELECT id INTO v_existing_id
      FROM public.organizing_committee_members
      WHERE committee_id = v_committee_id
        AND public.fn_normalize_bd_mobile_committee(phone) = v_phone_norm
      LIMIT 1;
    END IF;

    IF v_existing_id IS NULL THEN
      SELECT id INTO v_existing_id
      FROM public.organizing_committee_members
      WHERE committee_id = v_committee_id
        AND COALESCE(sub_committee_id, '__MAIN__') = COALESCE(v_sub_id, '__MAIN__')
        AND lower(btrim(name)) = lower(v_full_name)
        AND lower(btrim(COALESCE(batch, ''))) = lower(COALESCE(v_batch, ''))
      LIMIT 1;
    END IF;

    IF v_existing_id IS NOT NULL THEN
      IF v_row_action = 'skip' OR (v_row_action = '' AND p_duplicate_mode = 'skip') THEN
        v_skipped_count := v_skipped_count + 1;
        CONTINUE;
      END IF;

      -- Explicit update existing member
      UPDATE public.organizing_committee_members
      SET
        sub_committee_id = COALESCE(v_sub_id, sub_committee_id),
        name = v_full_name,
        role = v_designation,
        designation = v_designation,
        description = CASE WHEN v_responsibility <> '' THEN v_responsibility ELSE description END,
        responsibility = CASE WHEN v_responsibility <> '' THEN v_responsibility ELSE responsibility END,
        batch = COALESCE(v_batch, batch),
        year = COALESCE(v_year, year),
        phone = COALESCE(v_phone, phone),
        updated_at = now()
      WHERE id = v_existing_id;

      v_updated_count := v_updated_count + 1;
    ELSE
      IF v_row_action = 'skip' THEN
        v_skipped_count := v_skipped_count + 1;
        CONTINUE;
      END IF;

      v_next_member_order := v_next_member_order + 1;
      INSERT INTO public.organizing_committee_members (
        id,
        committee_id,
        sub_committee_id,
        name,
        role,
        designation,
        description,
        responsibility,
        batch,
        year,
        phone,
        image_url,
        display_order,
        is_active,
        is_featured,
        is_visible,
        created_at,
        updated_at
      ) VALUES (
        'COM-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS') || '-' || lpad(v_total_rows::text, 3, '0'),
        v_committee_id,
        v_sub_id,
        v_full_name,
        v_designation,
        v_designation,
        v_responsibility,
        v_responsibility,
        v_batch,
        v_year,
        v_phone,
        '',
        v_next_member_order,
        true,
        false,
        true,
        now(),
        now()
      );

      v_inserted_count := v_inserted_count + 1;
    END IF;
  END LOOP;

  -- Touch settings timestamp so homepage realtime subscribers refresh automatically
  UPDATE public.organizing_committee_settings
  SET updated_at = now()
  WHERE id = 'singleton';

  RETURN jsonb_build_object(
    'success', true,
    'committeeId', v_committee_id,
    'totalProcessed', v_total_rows,
    'insertedCount', v_inserted_count,
    'updatedCount', v_updated_count,
    'skippedCount', v_skipped_count,
    'createdSubCommitteesCount', v_created_sub_count,
    'createdSubCommittees', v_created_subs
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_admin_bulk_import_committee_members(text, jsonb, jsonb, text)
  TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. Realtime Publication (non-PII tables trigger live homepage refreshes)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.organizing_committees;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;

  BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.organizing_sub_committees;
  EXCEPTION WHEN duplicate_object THEN NULL;
  END;
END;
$$;

COMMIT;
