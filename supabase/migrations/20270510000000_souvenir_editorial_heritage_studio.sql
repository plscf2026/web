-- ============================================================================
-- MIGRATION: 20270510000000_souvenir_editorial_heritage_studio.sql
-- PLSC REUNION 65 — PREMIUM DIGITAL HERITAGE SOUVENIR EDITORIAL STUDIO
--   1. Expands souvenir_pages.layout_template to 25 editorial templates
--   2. Adds souvenir_chapters with visual themes, cover artwork & intro copy
--   3. Extends souvenir_pages & souvenir_page_items for chapters, double spreads,
--      and natural multi-page story continuation (2,000-5,000+ submissions)
--   4. Adds souvenir_layout_revisions for draft/manual/hybrid undo & restore
--   5. Adds configurable souvenir_book_presentation (cover, welcome, editorial note)
--   6. Adds atomic draft-only batch plan save RPC + lightweight scalable TOC RPC
-- STRICT PROTECTION: Zero edits to registrations_2027, payment_transactions,
--                    donations_2027, auth, or existing staff permissions.
-- ============================================================================

BEGIN;

-- ── 1. EXPAND PAGE TEMPLATE CONSTRAINT (25 TEMPLATES, BACKWARD-COMPATIBLE) ───
ALTER TABLE public.souvenir_pages
  DROP CONSTRAINT IF EXISTS souvenir_pages_layout_template_check;

ALTER TABLE public.souvenir_pages
  ADD CONSTRAINT souvenir_pages_layout_template_check
  CHECK (layout_template IN (
    -- Legacy 5 preserved
    'classic_list',
    'featured_spread',
    'photo_showcase',
    'poem_columns',
    'single_article',
    -- 20 Premium Editorial Heritage Templates
    'featured_story',
    'classic_multi_story',
    'double_page_spread',
    'full_page_photography',
    'photo_collage',
    'quote_page',
    'chapter_divider',
    'historical_timeline',
    'poetry_layout',
    'then_and_now',
    'teachers_message',
    'alumni_memory',
    'batch_divider',
    'class_reunion_gallery',
    'school_heritage',
    'event_highlights',
    'editorial_interview',
    'minimalist_story',
    'mixed_editorial_grid',
    'closing_tribute'
  ));

-- ── 2. CREATE HERITAGE CHAPTERS TABLE ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.souvenir_chapters (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id      UUID NOT NULL REFERENCES public.souvenir_editions(id) ON DELETE CASCADE,
  slug            TEXT NOT NULL,
  title_bn        TEXT NOT NULL,
  title_en        TEXT NOT NULL,
  subtitle_bn     TEXT NOT NULL DEFAULT '',
  subtitle_en     TEXT NOT NULL DEFAULT '',
  intro_text_bn   TEXT NOT NULL DEFAULT '',
  intro_text_en   TEXT NOT NULL DEFAULT '',
  cover_image_url TEXT NOT NULL DEFAULT '',
  visual_theme    TEXT NOT NULL DEFAULT 'heritage_ivory'
                    CHECK (visual_theme IN (
                      'heritage_ivory','warm_parchment','walnut_classic',
                      'burnished_gold','archival_sepia','sage_courtyard','midnight_ink'
                    )),
  display_order   INTEGER NOT NULL DEFAULT 1,
  is_visible      BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (edition_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_souvenir_chapters_order
  ON public.souvenir_chapters(edition_id, display_order);

ALTER TABLE public.souvenir_chapters ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_souvenir_chapters_touch ON public.souvenir_chapters;
CREATE TRIGGER trg_souvenir_chapters_touch
  BEFORE UPDATE ON public.souvenir_chapters
  FOR EACH ROW EXECUTE FUNCTION public.souvenir_touch_updated_at();

DROP POLICY IF EXISTS souvenir_chapters_public_read ON public.souvenir_chapters;
CREATE POLICY souvenir_chapters_public_read
  ON public.souvenir_chapters
  FOR SELECT
  TO anon, authenticated
  USING (
    public.souvenir_is_super_admin()
    OR (
      is_visible = true
      AND EXISTS (
        SELECT 1 FROM public.souvenir_editions e
        WHERE e.id = edition_id AND e.edition_status = 'published'
      )
    )
  );

DROP POLICY IF EXISTS souvenir_chapters_admin_write ON public.souvenir_chapters;
CREATE POLICY souvenir_chapters_admin_write
  ON public.souvenir_chapters
  FOR ALL
  TO authenticated
  USING (public.souvenir_is_super_admin())
  WITH CHECK (public.souvenir_is_super_admin());

-- ── 3. EXTEND souvenir_pages & souvenir_page_items ADDITIVELY ─────────────────
ALTER TABLE public.souvenir_pages
  ADD COLUMN IF NOT EXISTS chapter_id UUID REFERENCES public.souvenir_chapters(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS spread_group_id TEXT,
  ADD COLUMN IF NOT EXISTS visual_theme TEXT NOT NULL DEFAULT 'heritage_ivory',
  ADD COLUMN IF NOT EXISTS page_kind TEXT NOT NULL DEFAULT 'editorial',
  ADD COLUMN IF NOT EXISTS layout_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS is_auto_generated BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_souvenir_pages_chapter
  ON public.souvenir_pages(edition_id, chapter_id, display_rank, page_number);

-- Enable multi-page story continuation cleanly (same submission can span Part 1 & Part 2)
ALTER TABLE public.souvenir_page_items
  DROP CONSTRAINT IF EXISTS souvenir_page_items_edition_id_submission_id_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.souvenir_page_items'::regclass
      AND conname = 'souvenir_page_items_edition_page_sub_key'
  ) THEN
    ALTER TABLE public.souvenir_page_items
      ADD CONSTRAINT souvenir_page_items_edition_page_sub_key
      UNIQUE (edition_id, page_id, submission_id);
  END IF;
END $$;

ALTER TABLE public.souvenir_page_items
  ADD COLUMN IF NOT EXISTS part_index INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS part_total INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS char_offset_start INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS char_offset_end INTEGER,
  ADD COLUMN IF NOT EXISTS is_featured_on_page BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_souvenir_page_items_lookup
  ON public.souvenir_page_items(edition_id, page_id, position_rank);

-- ── 4. LAYOUT REVISION HISTORY (DRAFT / AUTO / MANUAL / HYBRID) ───────────────
CREATE TABLE IF NOT EXISTS public.souvenir_layout_revisions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  edition_id      UUID NOT NULL REFERENCES public.souvenir_editions(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  mode            TEXT NOT NULL DEFAULT 'manual'
                    CHECK (mode IN ('auto','manual','hybrid','publish','restore')),
  note            TEXT NOT NULL DEFAULT '',
  snapshot_json   JSONB NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT 'Super Admin',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (edition_id, revision_number)
);

CREATE INDEX IF NOT EXISTS idx_souvenir_layout_revs_ed
  ON public.souvenir_layout_revisions(edition_id, revision_number DESC);

ALTER TABLE public.souvenir_layout_revisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS souvenir_layout_revs_admin_only ON public.souvenir_layout_revisions;
CREATE POLICY souvenir_layout_revs_admin_only
  ON public.souvenir_layout_revisions
  FOR ALL
  TO authenticated
  USING (public.souvenir_is_super_admin())
  WITH CHECK (public.souvenir_is_super_admin());

-- ── 5. SEED COVER, OPENING EXPERIENCE & SUGGESTED HERITAGE CHAPTERS ───────────
INSERT INTO public.souvenir_settings (key, value)
VALUES (
  'souvenir_book_presentation',
  jsonb_build_object(
    'coverTitleBn', 'হীরক-পাঁচশ্রী • ৬৫ বছর পূর্তি স্মরণিকা',
    'coverTitleEn', 'PLSC Reunion 65 • Digital Heritage Souvenir',
    'coverSubtitleBn', 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭',
    'coverSubtitleEn', 'Police Lines School & College, Faridpur • Est. 1962 — 65th Grand Reunion',
    'reunionYear', '1962 — 2027',
    'emblemBadgeText', '65 YEARS OF HERITAGE • EST. 1962',
    'mottoBn', 'ঐতিহ্যের সোপানে প্রাণের মিলন',
    'mottoEn', 'Vintage Soul. Modern Expression. Timeless Brotherhood.',
    'welcomeHeadingBn', 'প্রাণের বিদ্যাপীঠে স্বাগতম',
    'welcomeHeadingEn', 'Welcome Home to Our Alma Mater',
    'welcomeMessageBn', 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুরের ৬৫ বছর পূর্তি মহামিলনমেলার এই ঐতিহ্যবাহী স্মরণিকা গ্রন্থে প্রাক্তন শিক্ষার্থী, বর্তমান ছাত্র-ছাত্রী, শ্রদ্ধেয় শিক্ষক ও অভিভাবকদের অমূল্য স্মৃতি, গল্প, কবিতা ও ছবির সংকলন চিরস্থায়ীভাবে গ্রন্থিত হলো।',
    'welcomeMessageEn', 'This commemorative 65th-anniversary heritage yearbook gathers cherished memories, stories, verses, portraits, and reflections from alumni, students, revered teachers, and guardians of Police Lines School & College, Faridpur.',
    'editorialNoteHeadingBn', 'সম্পাদকীয় কথা',
    'editorialNoteHeadingEn', 'Editorial Foreword',
    'editorialNoteAuthorBn', 'স্মরণিকা সম্পাদনা পরিষদ • ৬৫ বছর পূর্তি উদযাপন কমিটি',
    'editorialNoteAuthorEn', 'Editorial Board • PLSC 65 Years Reunion Committee',
    'editorialNoteBodyBn', 'প্রতিটি ব্যাচের গল্প, শ্রেণিকক্ষের হাসি-কান্না, প্রিয় শিক্ষকদের স্নেহ ও প্রাঙ্গণের ঐতিহাসিক মুহূর্তগুলোকে আধুনিক ও নস্টালজিক ছন্দে সাজিয়ে তোলাই এই ডিজিটাল হেরিটেজ গ্রন্থের মূল লক্ষ্য।',
    'editorialNoteBodyEn', 'Curated to pair editorial clarity with timeless archival warmth, every chapter celebrates the generations that shaped our beloved institution across six and a half decades.'
  )
)
ON CONFLICT (key) DO NOTHING;

-- Seed the 10 suggested Heritage Chapters cleanly on the latest edition if none exist yet
DO $$
DECLARE
  v_ed_id UUID;
BEGIN
  SELECT id INTO v_ed_id
  FROM public.souvenir_editions
  ORDER BY version_number DESC
  LIMIT 1;

  IF v_ed_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.souvenir_chapters WHERE edition_id = v_ed_id
  ) THEN
    INSERT INTO public.souvenir_chapters (edition_id, slug, title_bn, title_en, subtitle_bn, subtitle_en, intro_text_bn, intro_text_en, visual_theme, display_order)
    VALUES
      (v_ed_id, 'opening-welcome', 'সূচনা ও শুভেচ্ছা বার্তা', 'Opening and Welcome', 'মিলনমেলার প্রারম্ভিক কথা', 'Welcome & Editorial Notes', 'মহামিলনমেলার উদ্বোধনী বার্তা ও সম্পাদনা পরিষদের কথা।', 'Opening messages from organizers and editorial stewards.', 'burnished_gold', 1),
      (v_ed_id, 'school-heritage', 'প্রতিষ্ঠানের ঐতিহ্য ও ইতিহাস', 'School Heritage and History', '১৯৬২ থেকে ২০২৭ — সময়রেখা', 'Milestones Since 1962', 'আমাদের প্রিয় বিদ্যাপীঠের ঐতিহাসিক যাত্রা ও গৌরবময় মাইলফলক।', 'Sixty-five years of academic distinction, discipline, and heritage.', 'walnut_classic', 2),
      (v_ed_id, 'teachers-mentors', 'শ্রদ্ধেয় শিক্ষক ও পথপ্রদর্শক', 'Teachers and Mentors', 'জ্ঞানদাতাদের স্মৃতি ও আশীর্বাণী', 'Tributes & Messages from Faculty', 'আমাদের গড়ে তোলা শ্রদ্ধেয় শিক্ষকদের বাণী ও স্মৃতিকথা।', 'Honoring the mentors who illuminated generations of learners.', 'archival_sepia', 3),
      (v_ed_id, 'alumni-memories', 'প্রাক্তন শিক্ষার্থীদের স্মৃতিকথা', 'Alumni Memories', 'হারানো দিনের গল্প ও আড্ডা', 'Stories Across Generations', 'প্রাক্তন শিক্ষার্থীদের ক্যাম্পাস জীবনের অমলিন স্মৃতি।', 'Personal chronicles and unforgettable campus chapters from alumni.', 'heritage_ivory', 4),
      (v_ed_id, 'batch-memories', 'ব্যাচভিত্তিক স্মৃতি ও আড্ডা', 'Batch Memories', 'এসএসসি ব্যাচের গল্প ও ছবি', 'Generational Batch Chronicles', 'প্রতিটি ব্যাচের নিজস্ব পরিচিতি ও দলগত স্মৃতিচারণ।', 'Dedicated folios celebrating individual SSC batches.', 'warm_parchment', 5),
      (v_ed_id, 'student-contributions', 'বর্তমান শিক্ষার্থীদের রচনা', 'Student Contributions', 'নতুন প্রজন্মের চোখে ক্যাম্পাস', 'Voices of Today’s Campus', 'বর্তমান প্রজন্মের শিক্ষার্থীদের ভাবনা, স্বপ্ন ও লেখা।', 'Contemporary reflections from our current students.', 'sage_courtyard', 6),
      (v_ed_id, 'poetry-literature', 'কবিতা ও সাহিত্য আসর', 'Poetry and Literature', 'ছন্দ, পদ্য ও সাহিত্যিক রচনা', 'Verse & Literary Folios', 'স্মরণিকায় স্থান পাওয়া নির্বাচিত কবিতা ও সাহিত্য।', 'Selected Bangla and English verse composed for the 65th reunion.', 'heritage_ivory', 7),
      (v_ed_id, 'photographic-memories', 'ফটোগ্রাফিক স্মৃতির অ্যালবাম', 'Photographic Memories', 'তখন এবং এখন — দুর্লভ ছবি', 'Then & Now Visual Archive', 'দুর্লভ দলগত ছবি ও সময়ের কোলাজ।', 'Curated historical portraits paired with contemporary reunion moments.', 'archival_sepia', 8),
      (v_ed_id, 'reunion-highlights', '৬৫ বছর পূর্তি মহামিলন উৎসব', 'Reunion Highlights', 'অনুষ্ঠানমালা ও উৎসবের ঝলক', 'Grand Reunion Moments', 'পুনর্মিলনী উৎসবের প্রধান আকর্ষণ ও স্মরণীয় মুহূর্ত।', 'Captured highlights from the landmark 65th anniversary celebrations.', 'burnished_gold', 9),
      (v_ed_id, 'closing-tribute', 'সমাপনী শ্রদ্ধাঞ্জলি ও কৃতজ্ঞতা', 'Closing Tribute', 'চিরন্তন বন্ধনের সমাপনী পাতা', 'Forever Connected', 'বিদ্যাপীঠের প্রতি চিরন্তন কৃতজ্ঞতা ও স্মরণীয় সমাপ্তি।', 'A closing salute to 65 years of enduring friendship and pride.', 'midnight_ink', 10);
  END IF;
END $$;

-- ── 6. UPDATE rpc_souvenir_admin_move_item FOR MULTI-PART COMPATIBILITY ─────────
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
  IF NOT public.souvenir_is_super_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT page_id, position_rank INTO v_prev_page, v_prev_rank
  FROM public.souvenir_page_items
  WHERE edition_id = p_edition_id AND submission_id = p_submission_id
  ORDER BY part_index ASC
  LIMIT 1;

  -- Clean up any multi-page slices for single manual move so submission occupies clean target slot
  DELETE FROM public.souvenir_page_items
  WHERE edition_id = p_edition_id
    AND submission_id = p_submission_id
    AND page_id IS DISTINCT FROM p_target_page_id;

  INSERT INTO public.souvenir_page_items (
    edition_id, page_id, submission_id, position_rank, is_draft_only, part_index, part_total, char_offset_start, char_offset_end
  )
  VALUES (p_edition_id, p_target_page_id, p_submission_id, p_new_position_rank, true, 1, 1, 0, NULL)
  ON CONFLICT (edition_id, page_id, submission_id) DO UPDATE
  SET position_rank = EXCLUDED.position_rank,
      part_index = 1,
      part_total = 1,
      char_offset_start = 0,
      char_offset_end = NULL;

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

-- ── 7. ATOMIC DRAFT EDITORIAL STUDIO PLAN APPLY RPC ───────────────────────────
-- Saves an entire Auto / Manual / Hybrid layout arrangement (chapters, pages,
-- templates, and multi-page item slices) as a DRAFT cleanly — never auto-publishes.
CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_apply_editorial_plan(
  p_edition_id  UUID,
  p_pages       JSONB,
  p_assignments JSONB,
  p_mode        TEXT DEFAULT 'hybrid',
  p_note        TEXT DEFAULT '',
  p_admin_name  TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode        TEXT := CASE WHEN p_mode IN ('auto','manual','hybrid') THEN p_mode ELSE 'hybrid' END;
  v_page_item   JSONB;
  v_assign      JSONB;
  v_page_id     UUID;
  v_next_rev    INTEGER;
  v_snapshot    JSONB;
  v_keep_page_ids UUID[] := '{}';
BEGIN
  IF NOT public.souvenir_is_super_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  -- 1. Upsert ordered pages cleanly
  FOR v_page_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_pages, '[]'::jsonb))
  LOOP
    v_page_id := NULLIF(btrim(COALESCE(v_page_item->>'id', '')), '')::uuid;

    IF v_page_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.souvenir_pages WHERE id = v_page_id AND edition_id = p_edition_id
    ) THEN
      UPDATE public.souvenir_pages
      SET page_number       = GREATEST(1, COALESCE((v_page_item->>'pageNumber')::int, page_number)),
          title_bn          = COALESCE(v_page_item->>'titleBn', title_bn),
          title_en          = COALESCE(v_page_item->>'titleEn', title_en),
          subtitle_bn       = COALESCE(v_page_item->>'subtitleBn', subtitle_bn),
          subtitle_en       = COALESCE(v_page_item->>'subtitleEn', subtitle_en),
          layout_template   = COALESCE(NULLIF(v_page_item->>'layoutTemplate', ''), layout_template),
          chapter_id        = NULLIF(btrim(COALESCE(v_page_item->>'chapterId', '')), '')::uuid,
          spread_group_id   = NULLIF(btrim(COALESCE(v_page_item->>'spreadGroupId', '')), ''),
          visual_theme      = COALESCE(NULLIF(v_page_item->>'visualTheme', ''), 'heritage_ivory'),
          page_kind         = COALESCE(NULLIF(v_page_item->>'pageKind', ''), 'editorial'),
          layout_metadata   = COALESCE(v_page_item->'layoutMetadata', '{}'::jsonb),
          is_visible        = COALESCE((v_page_item->>'isVisible')::boolean, true),
          is_auto_generated = COALESCE((v_page_item->>'isAutoGenerated')::boolean, false),
          display_rank      = COALESCE((v_page_item->>'displayRank')::int, page_number * 1000)
      WHERE id = v_page_id;
    ELSE
      -- Temporarily shift any colliding page_number before insert to avoid unique collision
      UPDATE public.souvenir_pages
      SET page_number = page_number + 50000
      WHERE edition_id = p_edition_id
        AND page_number = GREATEST(1, COALESCE((v_page_item->>'pageNumber')::int, 1));

      INSERT INTO public.souvenir_pages (
        edition_id, page_number, title_bn, title_en, subtitle_bn, subtitle_en,
        layout_template, chapter_id, spread_group_id, visual_theme, page_kind,
        layout_metadata, is_visible, is_published, is_auto_generated, display_rank
      ) VALUES (
        p_edition_id,
        GREATEST(1, COALESCE((v_page_item->>'pageNumber')::int, 1)),
        COALESCE(NULLIF(v_page_item->>'titleBn', ''), 'নতুন পৃষ্ঠা'),
        COALESCE(NULLIF(v_page_item->>'titleEn', ''), 'Editorial Page'),
        COALESCE(v_page_item->>'subtitleBn', ''),
        COALESCE(v_page_item->>'subtitleEn', ''),
        COALESCE(NULLIF(v_page_item->>'layoutTemplate', ''), 'classic_multi_story'),
        NULLIF(btrim(COALESCE(v_page_item->>'chapterId', '')), '')::uuid,
        NULLIF(btrim(COALESCE(v_page_item->>'spreadGroupId', '')), ''),
        COALESCE(NULLIF(v_page_item->>'visualTheme', ''), 'heritage_ivory'),
        COALESCE(NULLIF(v_page_item->>'pageKind', ''), 'editorial'),
        COALESCE(v_page_item->'layoutMetadata', '{}'::jsonb),
        COALESCE((v_page_item->>'isVisible')::boolean, true),
        false, -- Draft only! Never auto-publish!
        COALESCE((v_page_item->>'isAutoGenerated')::boolean, false),
        COALESCE((v_page_item->>'displayRank')::int, 1000)
      )
      RETURNING id INTO v_page_id;
    END IF;

    v_keep_page_ids := array_append(v_keep_page_ids, v_page_id);
  END LOOP;

  -- 2. Replace item assignments cleanly in draft mode (preserves unmentioned submissions safely)
  DELETE FROM public.souvenir_page_items WHERE edition_id = p_edition_id;

  FOR v_assign IN SELECT * FROM jsonb_array_elements(COALESCE(p_assignments, '[]'::jsonb))
  LOOP
    INSERT INTO public.souvenir_page_items (
      edition_id, page_id, submission_id, position_rank, is_draft_only,
      part_index, part_total, char_offset_start, char_offset_end, is_featured_on_page
    ) VALUES (
      p_edition_id,
      (v_assign->>'pageId')::uuid,
      (v_assign->>'submissionId')::uuid,
      COALESCE((v_assign->>'positionRank')::bigint, 1000),
      true,
      GREATEST(1, COALESCE((v_assign->>'partIndex')::int, 1)),
      GREATEST(1, COALESCE((v_assign->>'partTotal')::int, 1)),
      GREATEST(0, COALESCE((v_assign->>'charOffsetStart')::int, 0)),
      NULLIF(btrim(COALESCE(v_assign->>'charOffsetEnd', '')), '')::int,
      COALESCE((v_assign->>'isFeaturedOnPage')::boolean, false)
    )
    ON CONFLICT (edition_id, page_id, submission_id) DO UPDATE
    SET position_rank = EXCLUDED.position_rank,
        part_index = EXCLUDED.part_index,
        part_total = EXCLUDED.part_total,
        char_offset_start = EXCLUDED.char_offset_start,
        char_offset_end = EXCLUDED.char_offset_end,
        is_featured_on_page = EXCLUDED.is_featured_on_page,
        is_draft_only = true;

    -- Keep primary page reference synced on souvenir_submissions
    IF GREATEST(1, COALESCE((v_assign->>'partIndex')::int, 1)) = 1 THEN
      UPDATE public.souvenir_submissions
      SET assigned_page_id = (v_assign->>'pageId')::uuid,
          display_position = COALESCE((v_assign->>'positionRank')::bigint, 1000)
      WHERE id = (v_assign->>'submissionId')::uuid;
    END IF;
  END LOOP;

  -- Remove obsolete auto-generated empty draft pages that were replaced in this plan
  DELETE FROM public.souvenir_pages p
  WHERE p.edition_id = p_edition_id
    AND p.is_published = false
    AND p.is_auto_generated = true
    AND NOT (p.id = ANY(v_keep_page_ids));

  -- 3. Record Layout Revision snapshot
  SELECT COALESCE(MAX(revision_number), 0) + 1 INTO v_next_rev
  FROM public.souvenir_layout_revisions
  WHERE edition_id = p_edition_id;

  SELECT jsonb_build_object(
    'pages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'pageNumber', page_number, 'titleBn', title_bn, 'titleEn', title_en,
        'subtitleBn', subtitle_bn, 'subtitleEn', subtitle_en,
        'layoutTemplate', layout_template, 'chapterId', chapter_id,
        'spreadGroupId', spread_group_id, 'visualTheme', visual_theme,
        'pageKind', page_kind, 'layoutMetadata', layout_metadata,
        'isVisible', is_visible, 'isPublished', is_published, 'displayRank', display_rank
      ) ORDER BY display_rank, page_number)
      FROM public.souvenir_pages WHERE edition_id = p_edition_id
    ), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pageId', page_id, 'submissionId', submission_id, 'positionRank', position_rank,
        'partIndex', part_index, 'partTotal', part_total,
        'charOffsetStart', char_offset_start, 'charOffsetEnd', char_offset_end,
        'isFeaturedOnPage', is_featured_on_page
      ) ORDER BY position_rank)
      FROM public.souvenir_page_items WHERE edition_id = p_edition_id
    ), '[]'::jsonb)
  ) INTO v_snapshot;

  INSERT INTO public.souvenir_layout_revisions (
    edition_id, revision_number, mode, note, snapshot_json, created_by_name
  ) VALUES (
    p_edition_id, v_next_rev, v_mode, left(btrim(COALESCE(p_note, '')), 300), v_snapshot, p_admin_name
  );

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'super_admin', COALESCE(auth.uid()::text, 'service_role'), p_admin_name,
    'SAVE_DRAFT_LAYOUT_' || upper(v_mode), 'souvenir_edition', p_edition_id::text,
    jsonb_build_object('revisionNumber', v_next_rev, 'pageCount', array_length(v_keep_page_ids, 1))
  );

  RETURN jsonb_build_object('success', true, 'revisionNumber', v_next_rev, 'pageIds', v_keep_page_ids);
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_apply_editorial_plan(UUID, JSONB, JSONB, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ── 8. RESTORE DRAFT LAYOUT REVISION RPC ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rpc_souvenir_admin_restore_layout_revision(
  p_revision_id UUID,
  p_admin_name  TEXT DEFAULT 'Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rev RECORD;
BEGIN
  IF NOT public.souvenir_is_super_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT * INTO v_rev FROM public.souvenir_layout_revisions WHERE id = p_revision_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Layout revision not found.';
  END IF;

  RETURN public.rpc_souvenir_admin_apply_editorial_plan(
    v_rev.edition_id,
    COALESCE(v_rev.snapshot_json->'pages', '[]'::jsonb),
    COALESCE(v_rev.snapshot_json->'items', '[]'::jsonb),
    'manual',
    'Restored revision #' || v_rev.revision_number,
    p_admin_name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_admin_restore_layout_revision(UUID, TEXT) TO authenticated, service_role;

-- ── 9. UPGRADE PUBLISH EDITION & RESTORE VERSION FOR NEW METADATA + CONFLICTS ──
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
  v_next_rev INTEGER;
BEGIN
  IF NOT public.souvenir_is_super_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  UPDATE public.souvenir_pages
  SET is_published = true
  WHERE edition_id = p_edition_id
    AND is_visible = true
    AND (p_page_ids IS NULL OR id = ANY(p_page_ids));

  UPDATE public.souvenir_page_items pi
  SET is_draft_only = false
  FROM public.souvenir_pages p
  WHERE pi.page_id = p.id
    AND p.edition_id = p_edition_id
    AND p.is_published = true;

  -- Publish approved items linked directly via souvenir_page_items OR assigned_page_id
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
    AND (
      EXISTS (
        SELECT 1 FROM public.souvenir_page_items pi
        JOIN public.souvenir_pages p ON p.id = pi.page_id
        WHERE pi.submission_id = s.id
          AND p.edition_id = p_edition_id
          AND p.is_published = true
          AND (p_page_ids IS NULL OR p.id = ANY(p_page_ids))
      )
      OR (
        (p_page_ids IS NULL OR s.assigned_page_id = ANY(p_page_ids))
        AND s.assigned_page_id IN (SELECT id FROM public.souvenir_pages WHERE edition_id = p_edition_id AND is_published = true)
      )
    );

  SELECT COALESCE(MAX(version_number), 0) + 1 INTO v_next_ver
  FROM public.souvenir_publication_versions
  WHERE edition_id = p_edition_id;

  SELECT jsonb_build_object(
    'pages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'pageNumber', page_number, 'titleBn', title_bn, 'titleEn', title_en,
        'subtitleBn', subtitle_bn, 'subtitleEn', subtitle_en,
        'layoutTemplate', layout_template, 'chapterId', chapter_id,
        'spreadGroupId', spread_group_id, 'visualTheme', visual_theme,
        'pageKind', page_kind, 'layoutMetadata', layout_metadata,
        'isVisible', is_visible, 'isPublished', is_published, 'displayRank', display_rank
      ) ORDER BY display_rank, page_number)
      FROM public.souvenir_pages WHERE edition_id = p_edition_id
    ), '[]'::jsonb),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'pageId', page_id, 'submissionId', submission_id, 'positionRank', position_rank,
        'partIndex', part_index, 'partTotal', part_total,
        'charOffsetStart', char_offset_start, 'charOffsetEnd', char_offset_end,
        'isFeaturedOnPage', is_featured_on_page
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

  SELECT COALESCE(MAX(revision_number), 0) + 1 INTO v_next_rev
  FROM public.souvenir_layout_revisions WHERE edition_id = p_edition_id;

  INSERT INTO public.souvenir_layout_revisions (
    edition_id, revision_number, mode, note, snapshot_json, created_by_name
  ) VALUES (
    p_edition_id, v_next_rev, 'publish',
    COALESCE(NULLIF(p_version_label, ''), 'Published Edition v' || v_next_ver),
    v_snapshot, p_admin_name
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
    'super_admin', COALESCE(auth.uid()::text, 'service_role'), p_admin_name,
    'PUBLISH_EDITION', 'souvenir_edition', p_edition_id::text,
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
  IF NOT public.souvenir_is_super_admin() THEN
    RAISE EXCEPTION 'Unauthorized: Super Admin access required';
  END IF;

  SELECT * INTO v_ver FROM public.souvenir_publication_versions WHERE id = p_version_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Publication version not found';
  END IF;

  FOR v_p IN SELECT * FROM jsonb_array_elements(COALESCE(v_ver.snapshot_json->'pages', '[]'::jsonb))
  LOOP
    UPDATE public.souvenir_pages
    SET display_rank    = (v_p->>'displayRank')::bigint,
        layout_template = COALESCE(NULLIF(v_p->>'layoutTemplate', ''), layout_template),
        chapter_id      = COALESCE(NULLIF(btrim(COALESCE(v_p->>'chapterId', '')), '')::uuid, chapter_id),
        visual_theme    = COALESCE(NULLIF(v_p->>'visualTheme', ''), visual_theme),
        page_kind       = COALESCE(NULLIF(v_p->>'pageKind', ''), page_kind),
        layout_metadata = COALESCE(v_p->'layoutMetadata', layout_metadata),
        is_visible      = COALESCE((v_p->>'isVisible')::boolean, true),
        is_published    = COALESCE((v_p->>'isPublished')::boolean, true)
    WHERE id = (v_p->>'id')::uuid AND edition_id = v_ver.edition_id;
  END LOOP;

  DELETE FROM public.souvenir_page_items WHERE edition_id = v_ver.edition_id;

  FOR v_it IN SELECT * FROM jsonb_array_elements(COALESCE(v_ver.snapshot_json->'items', '[]'::jsonb))
  LOOP
    INSERT INTO public.souvenir_page_items (
      edition_id, page_id, submission_id, position_rank, is_draft_only,
      part_index, part_total, char_offset_start, char_offset_end, is_featured_on_page
    ) VALUES (
      v_ver.edition_id,
      (v_it->>'pageId')::uuid,
      (v_it->>'submissionId')::uuid,
      (v_it->>'positionRank')::bigint,
      false,
      GREATEST(1, COALESCE((v_it->>'partIndex')::int, 1)),
      GREATEST(1, COALESCE((v_it->>'partTotal')::int, 1)),
      GREATEST(0, COALESCE((v_it->>'charOffsetStart')::int, 0)),
      NULLIF(btrim(COALESCE(v_it->>'charOffsetEnd', '')), '')::int,
      COALESCE((v_it->>'isFeaturedOnPage')::boolean, false)
    )
    ON CONFLICT (edition_id, page_id, submission_id) DO UPDATE
    SET position_rank = EXCLUDED.position_rank,
        part_index = EXCLUDED.part_index,
        part_total = EXCLUDED.part_total,
        char_offset_start = EXCLUDED.char_offset_start,
        char_offset_end = EXCLUDED.char_offset_end,
        is_featured_on_page = EXCLUDED.is_featured_on_page,
        is_draft_only = false;

    IF GREATEST(1, COALESCE((v_it->>'partIndex')::int, 1)) = 1 THEN
      UPDATE public.souvenir_submissions
      SET assigned_page_id = (v_it->>'pageId')::uuid,
          display_position = (v_it->>'positionRank')::bigint
      WHERE id = (v_it->>'submissionId')::uuid;
    END IF;
  END LOOP;

  UPDATE public.souvenir_publication_versions
  SET is_active_public = (id = p_version_id)
  WHERE edition_id = v_ver.edition_id;

  INSERT INTO public.souvenir_audit_logs (
    actor_type, actor_id, actor_name, action, resource_type, resource_id, new_state
  ) VALUES (
    'super_admin', COALESCE(auth.uid()::text, 'service_role'), p_admin_name,
    'RESTORE_PUBLICATION_VERSION', 'souvenir_publication_version', p_version_id::text,
    jsonb_build_object('versionNumber', v_ver.version_number)
  );

  RETURN jsonb_build_object('success', true, 'restoredVersion', v_ver.version_number);
END;
$$;

-- ── 10. UPGRADE PUBLIC CATALOG & ADD SCALABLE TABLE OF CONTENTS RPC ───────────
-- Preserves exact 6-arg signature while adding chapters, bookConfig, page visual
-- metadata, and multi-page slice assignments (pageAssignments).
CREATE OR REPLACE FUNCTION public.rpc_souvenir_public_catalog(
  p_page        INTEGER DEFAULT 1,
  p_page_size   INTEGER DEFAULT 100,
  p_category_id TEXT DEFAULT NULL,
  p_batch       TEXT DEFAULT NULL,
  p_search      TEXT DEFAULT NULL,
  p_page_id     UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags       JSONB;
  v_book_cfg    JSONB;
  v_edition     RECORD;
  v_chapters    JSONB := '[]'::jsonb;
  v_pages       JSONB := '[]'::jsonb;
  v_assignments JSONB := '[]'::jsonb;
  v_items       JSONB := '[]'::jsonb;
  v_total       BIGINT := 0;
  v_offset      INTEGER;
  v_limit       INTEGER;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  SELECT value INTO v_book_cfg FROM public.souvenir_settings WHERE key = 'souvenir_book_presentation';

  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_reading_enabled')::boolean, true) IS FALSE THEN
    RETURN jsonb_build_object(
      'enabled', false,
      'edition', NULL,
      'bookConfig', COALESCE(v_book_cfg, '{}'::jsonb),
      'chapters', '[]'::jsonb,
      'pages', '[]'::jsonb,
      'pageAssignments', '[]'::jsonb,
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
        'id', c.id,
        'editionId', c.edition_id,
        'slug', c.slug,
        'titleBn', c.title_bn,
        'titleEn', c.title_en,
        'subtitleBn', c.subtitle_bn,
        'subtitleEn', c.subtitle_en,
        'introTextBn', c.intro_text_bn,
        'introTextEn', c.intro_text_en,
        'coverImageUrl', c.cover_image_url,
        'visualTheme', c.visual_theme,
        'displayOrder', c.display_order,
        'isVisible', c.is_visible
      ) ORDER BY c.display_order ASC
    ), '[]'::jsonb)
    INTO v_chapters
    FROM public.souvenir_chapters c
    WHERE c.edition_id = v_edition.id AND c.is_visible = true;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'editionId', p.edition_id,
        'pageNumber', p.page_number,
        'titleBn', p.title_bn,
        'titleEn', p.title_en,
        'subtitleBn', p.subtitle_bn,
        'subtitleEn', p.subtitle_en,
        'layoutTemplate', p.layout_template,
        'chapterId', p.chapter_id,
        'spreadGroupId', p.spread_group_id,
        'visualTheme', p.visual_theme,
        'pageKind', p.page_kind,
        'layoutMetadata', p.layout_metadata,
        'isVisible', p.is_visible,
        'isPublished', p.is_published,
        'displayRank', p.display_rank
      ) ORDER BY p.display_rank, p.page_number
    ), '[]'::jsonb)
    INTO v_pages
    FROM public.souvenir_pages p
    WHERE p.edition_id = v_edition.id
      AND p.is_visible = true
      AND p.is_published = true;

    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'pageId', pi.page_id,
        'submissionId', pi.submission_id,
        'positionRank', pi.position_rank,
        'partIndex', pi.part_index,
        'partTotal', pi.part_total,
        'charOffsetStart', pi.char_offset_start,
        'charOffsetEnd', pi.char_offset_end,
        'isFeaturedOnPage', pi.is_featured_on_page
      ) ORDER BY pi.position_rank ASC, pi.part_index ASC
    ), '[]'::jsonb)
    INTO v_assignments
    FROM public.souvenir_page_items pi
    JOIN public.souvenir_pages p ON p.id = pi.page_id
    WHERE pi.edition_id = v_edition.id
      AND p.is_visible = true
      AND p.is_published = true
      AND (p_page_id IS NULL OR pi.page_id = p_page_id);
  END IF;

  v_limit := LEAST(250, GREATEST(1, COALESCE(p_page_size, 100)));
  v_offset := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * v_limit);

  SELECT COUNT(*) INTO v_total
  FROM public.souvenir_submissions s
  WHERE s.publication_status = 'published'
    AND (
      s.moderation_status = 'approved'
      OR (s.moderation_status = 'pending' AND s.approved_content_snapshot IS NOT NULL)
    )
    AND s.is_deleted = false
    AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
    AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
    AND (
      p_page_id IS NULL
      OR s.assigned_page_id = p_page_id
      OR EXISTS (
        SELECT 1 FROM public.souvenir_page_items pi
        WHERE pi.submission_id = s.id AND pi.page_id = p_page_id
      )
    )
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
        'displayPosition', COALESCE(s.display_position, 0),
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
    WHERE s.publication_status = 'published'
      AND (
        s.moderation_status = 'approved'
        OR (s.moderation_status = 'pending' AND s.approved_content_snapshot IS NOT NULL)
      )
      AND s.is_deleted = false
      AND (p_category_id IS NULL OR p_category_id = '' OR s.category_id = p_category_id)
      AND (p_batch IS NULL OR p_batch = '' OR s.ssc_batch = p_batch)
      AND (
        p_page_id IS NULL
        OR s.assigned_page_id = p_page_id
        OR EXISTS (
          SELECT 1 FROM public.souvenir_page_items pi
          WHERE pi.submission_id = s.id AND pi.page_id = p_page_id
        )
      )
      AND (
        p_search IS NULL OR btrim(p_search) = ''
        OR COALESCE(s.approved_content_snapshot->>'title', s.title) ILIKE '%' || btrim(p_search) || '%'
        OR COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name) ILIKE '%' || btrim(p_search) || '%'
        OR COALESCE(s.approved_content_snapshot->>'contentPlain', s.content_plain) ILIKE '%' || btrim(p_search) || '%'
        OR s.ssc_batch ILIKE '%' || btrim(p_search) || '%'
      )
    ORDER BY s.is_featured DESC, s.display_position ASC, s.published_at ASC NULLS LAST
    LIMIT v_limit
    OFFSET v_offset
  ) t;

  RETURN jsonb_build_object(
    'enabled', true,
    'edition', CASE
      WHEN v_edition.id IS NOT NULL THEN jsonb_build_object(
        'id', v_edition.id,
        'slug', v_edition.slug,
        'titleBn', v_edition.title_bn,
        'titleEn', v_edition.title_en,
        'subtitleBn', v_edition.subtitle_bn,
        'subtitleEn', v_edition.subtitle_en,
        'versionNumber', v_edition.version_number,
        'publishedAt', v_edition.published_at
      )
      ELSE NULL
    END,
    'bookConfig', COALESCE(v_book_cfg, '{}'::jsonb),
    'chapters', v_chapters,
    'pages', v_pages,
    'pageAssignments', v_assignments,
    'items', v_items,
    'total', v_total
  );
END;
$$;

-- Lightweight Table of Contents index RPC for 2,000-5,000+ submissions
CREATE OR REPLACE FUNCTION public.rpc_souvenir_public_toc(
  p_search TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags JSONB;
  v_rows  JSONB := '[]'::jsonb;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  IF COALESCE((v_flags->>'souvenir_enabled')::boolean, true) IS FALSE
     OR COALESCE((v_flags->>'public_reading_enabled')::boolean, true) IS FALSE THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'trackingId', s.tracking_id,
      'title', COALESCE(s.approved_content_snapshot->>'title', s.title),
      'contributorName', COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name),
      'contributorType', COALESCE(s.approved_content_snapshot->>'contributorType', s.contributor_type),
      'sscBatch', COALESCE(s.approved_content_snapshot->>'sscBatch', s.ssc_batch),
      'categoryId', COALESCE(s.approved_content_snapshot->>'categoryId', s.category_id),
      'assignedPageId', s.assigned_page_id,
      'isFeatured', s.is_featured,
      'hasAudio', EXISTS (
        SELECT 1 FROM public.souvenir_attachments a
        WHERE a.submission_id = s.id AND a.attachment_role = 'audio' AND a.is_deleted = false AND a.is_approved = true
      )
    ) ORDER BY s.is_featured DESC, s.display_position ASC, s.published_at ASC NULLS LAST
  ), '[]'::jsonb)
  INTO v_rows
  FROM public.souvenir_submissions s
  WHERE s.publication_status = 'published'
    AND (
      s.moderation_status = 'approved'
      OR (s.moderation_status = 'pending' AND s.approved_content_snapshot IS NOT NULL)
    )
    AND s.is_deleted = false
    AND (
      p_search IS NULL OR btrim(p_search) = ''
      OR COALESCE(s.approved_content_snapshot->>'title', s.title) ILIKE '%' || btrim(p_search) || '%'
      OR COALESCE(s.approved_content_snapshot->>'contributorName', s.contributor_name) ILIKE '%' || btrim(p_search) || '%'
      OR s.ssc_batch ILIKE '%' || btrim(p_search) || '%'
    );

  RETURN v_rows;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_souvenir_public_toc(TEXT) TO anon, authenticated, service_role;

COMMIT;
