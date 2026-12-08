-- ============================================================================
-- ROLLBACK: 20270510000000_souvenir_editorial_heritage_studio_rollback.sql
-- Reverts strictly the Phase 4 Heritage Editorial Studio schema additions.
-- Never alters existing registrations_2027, donations_2027, or submissions rows.
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.rpc_souvenir_public_toc(TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_restore_layout_revision(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_apply_editorial_plan(UUID, JSONB, JSONB, TEXT, TEXT, TEXT);

DROP POLICY IF EXISTS souvenir_layout_revs_admin_only ON public.souvenir_layout_revisions;
DROP TABLE IF EXISTS public.souvenir_layout_revisions;

ALTER TABLE public.souvenir_page_items
  DROP COLUMN IF EXISTS is_featured_on_page,
  DROP COLUMN IF EXISTS char_offset_end,
  DROP COLUMN IF EXISTS char_offset_start,
  DROP COLUMN IF EXISTS part_total,
  DROP COLUMN IF EXISTS part_index;

ALTER TABLE public.souvenir_pages
  DROP COLUMN IF EXISTS is_auto_generated,
  DROP COLUMN IF EXISTS layout_metadata,
  DROP COLUMN IF EXISTS page_kind,
  DROP COLUMN IF EXISTS visual_theme,
  DROP COLUMN IF EXISTS spread_group_id,
  DROP COLUMN IF EXISTS chapter_id;

DROP POLICY IF EXISTS souvenir_chapters_admin_write ON public.souvenir_chapters;
DROP POLICY IF EXISTS souvenir_chapters_public_read ON public.souvenir_chapters;
DROP TABLE IF EXISTS public.souvenir_chapters;

DELETE FROM public.souvenir_settings WHERE key = 'souvenir_book_presentation';

COMMIT;
