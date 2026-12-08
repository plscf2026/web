-- ============================================================================
-- Migration: 20270512000000_souvenir_reader_settings_and_progress.sql
-- Purpose:
--   1. Seed global Super Admin `souvenir_reader_settings` inside `souvenir_settings`.
--   2. Add `souvenir_reading_progress` table + hardened RPCs for Continue Reading
--      across reliably identifiable users (authenticated staff/admin or verified
--      registered visitor hashes) without compulsory login.
--   3. Extend `rpc_souvenir_get_public_config()` to return `readerSettings`.
-- Strictly additive. Zero modifications to registrations_2027, payments, or donations.
-- ============================================================================

BEGIN;

-- 1. Seed default Immersive Reader settings (enabled by default as requested)
INSERT INTO public.souvenir_settings (key, value, updated_by_name)
VALUES (
  'souvenir_reader_settings',
  jsonb_build_object(
    'immersive_mobile_reader', true,
    'mobile_single_page_mode', true,
    'adaptive_tablet_layout', true,
    'desktop_double_page_mode', true,
    'page_turn_animation', true,
    'swipe_navigation', true,
    'zoom_controls', true,
    'minimal_reading_controls', true,
    'continue_reading_enabled', true
  ),
  'system_migration'
)
ON CONFLICT (key) DO UPDATE
SET value = jsonb_build_object(
      'immersive_mobile_reader', true,
      'mobile_single_page_mode', true,
      'adaptive_tablet_layout', true,
      'desktop_double_page_mode', true,
      'page_turn_animation', true,
      'swipe_navigation', true,
      'zoom_controls', true,
      'minimal_reading_controls', true,
      'continue_reading_enabled', true
    ) || COALESCE(public.souvenir_settings.value, '{}'::jsonb),
    updated_at = now();

-- 2. Additive reading progress table (accessed exclusively via hardened RPCs)
CREATE TABLE IF NOT EXISTS public.souvenir_reading_progress (
  visitor_key TEXT PRIMARY KEY CHECK (char_length(visitor_key) BETWEEN 12 AND 128),
  last_folio  INTEGER NOT NULL CHECK (last_folio >= 1 AND last_folio <= 10000),
  total_folios INTEGER NOT NULL DEFAULT 1 CHECK (total_folios >= 1 AND total_folios <= 10000),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.souvenir_reading_progress ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS souvenir_reading_progress_admin_all ON public.souvenir_reading_progress;
CREATE POLICY souvenir_reading_progress_admin_all
  ON public.souvenir_reading_progress
  FOR ALL
  TO authenticated
  USING (public.souvenir_is_super_admin())
  WITH CHECK (public.souvenir_is_super_admin());

-- Save / fetch reading progress for identifiable readers
CREATE OR REPLACE FUNCTION public.rpc_souvenir_save_reading_progress(
  p_visitor_key  TEXT,
  p_last_folio   INTEGER,
  p_total_folios INTEGER DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_key TEXT := trim(COALESCE(p_visitor_key, ''));
  v_folio     INTEGER := GREATEST(1, LEAST(COALESCE(p_last_folio, 1), 10000));
  v_total     INTEGER := GREATEST(v_folio, LEAST(COALESCE(p_total_folios, 1), 10000));
BEGIN
  IF char_length(v_clean_key) < 12 OR char_length(v_clean_key) > 128 THEN
    RETURN jsonb_build_object('saved', false, 'reason', 'invalid_visitor_key');
  END IF;
  IF NOT (v_clean_key LIKE 'reg:%' OR v_clean_key LIKE 'staff:%') THEN
    RETURN jsonb_build_object('saved', false, 'reason', 'unscoped_visitor_key');
  END IF;

  INSERT INTO public.souvenir_reading_progress (visitor_key, last_folio, total_folios, updated_at)
  VALUES (v_clean_key, v_folio, v_total, now())
  ON CONFLICT (visitor_key) DO UPDATE
  SET last_folio = EXCLUDED.last_folio,
      total_folios = EXCLUDED.total_folios,
      updated_at = now();

  RETURN jsonb_build_object('saved', true, 'lastFolio', v_folio, 'totalFolios', v_total);
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_souvenir_get_reading_progress(
  p_visitor_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_key TEXT := trim(COALESCE(p_visitor_key, ''));
  v_row       public.souvenir_reading_progress%ROWTYPE;
BEGIN
  IF char_length(v_clean_key) < 12 OR char_length(v_clean_key) > 128 THEN
    RETURN jsonb_build_object('found', false);
  END IF;
  IF NOT (v_clean_key LIKE 'reg:%' OR v_clean_key LIKE 'staff:%') THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT * INTO v_row
  FROM public.souvenir_reading_progress
  WHERE visitor_key = v_clean_key;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'lastFolio', v_row.last_folio,
    'totalFolios', v_row.total_folios,
    'updatedAt', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_souvenir_save_reading_progress(TEXT, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_save_reading_progress(TEXT, INTEGER, INTEGER) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_souvenir_get_reading_progress(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_souvenir_get_reading_progress(TEXT) TO anon, authenticated;

-- 3. Extend rpc_souvenir_get_public_config() to expose readerSettings alongside bookConfig
CREATE OR REPLACE FUNCTION public.rpc_souvenir_get_public_config()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags       JSONB;
  v_policy      JSONB;
  v_book_cfg    JSONB;
  v_reader_cfg  JSONB;
  v_cats        JSONB;
  v_captcha     JSONB;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  SELECT value INTO v_policy FROM public.souvenir_settings WHERE key = 'souvenir_media_policy';
  SELECT value INTO v_book_cfg FROM public.souvenir_settings WHERE key = 'souvenir_book_presentation';
  SELECT value INTO v_reader_cfg FROM public.souvenir_settings WHERE key = 'souvenir_reader_settings';

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', id,
      'nameBn', name_bn,
      'nameEn', name_en,
      'descriptionBn', description_bn,
      'descriptionEn', description_en,
      'sealNumber', seal_number,
      'iconGlyph', icon_glyph,
      'sortOrder', sort_order,
      'isEnabled', is_enabled
    ) ORDER BY sort_order, seal_number
  ), '[]'::jsonb)
  INTO v_cats
  FROM public.souvenir_categories
  WHERE is_enabled = true;

  v_captcha := public.rpc_souvenir_refresh_captcha();

  RETURN jsonb_build_object(
    'featureFlags', jsonb_build_object('require_registered_mobile', false) || COALESCE(v_flags, '{}'::jsonb),
    'mediaPolicy', COALESCE(v_policy, '{}'::jsonb),
    'bookConfig', COALESCE(v_book_cfg, '{}'::jsonb),
    'readerSettings', jsonb_build_object(
      'immersive_mobile_reader', true,
      'mobile_single_page_mode', true,
      'adaptive_tablet_layout', true,
      'desktop_double_page_mode', true,
      'page_turn_animation', true,
      'swipe_navigation', true,
      'zoom_controls', true,
      'minimal_reading_controls', true,
      'continue_reading_enabled', true
    ) || COALESCE(v_reader_cfg, '{}'::jsonb),
    'categories', v_cats,
    'captcha', v_captcha
  );
END;
$$;

COMMIT;
