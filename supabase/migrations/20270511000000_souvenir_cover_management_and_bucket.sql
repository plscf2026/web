-- ============================================================================
-- MIGRATION: 20270511000000_souvenir_cover_management_and_bucket.sql
-- PLSC REUNION 65 — LAYERED HERITAGE COVER STORAGE & CONFIGURABLE PRESENTATION
--   1. Adds dedicated souvenir-cover-assets bucket (public read, strictly Super Admin write)
--   2. Extends souvenir_book_presentation with configurable layered artwork URLs
--   3. Exposes published bookConfig cleanly in rpc_souvenir_get_public_config()
-- STRICT SAFETY: Never alters souvenir_book_presentation_draft/history for anon,
--                and leaves registrations/payments/donations/auth untouched.
-- ============================================================================

BEGIN;

-- 1. Dedicated Souvenir Cover Assets Storage Bucket
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'souvenir-cover-assets',
  'souvenir-cover-assets',
  true,
  15728640,
  ARRAY['image/webp','image/jpeg','image/png']
)
ON CONFLICT (id) DO UPDATE
SET public = true,
    file_size_limit = 15728640,
    allowed_mime_types = ARRAY['image/webp','image/jpeg','image/png'];

DROP POLICY IF EXISTS souvenir_cover_bucket_public_read ON storage.objects;
CREATE POLICY souvenir_cover_bucket_public_read
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'souvenir-cover-assets');

DROP POLICY IF EXISTS souvenir_cover_bucket_admin_write ON storage.objects;
CREATE POLICY souvenir_cover_bucket_admin_write
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'souvenir-cover-assets' AND public.souvenir_is_super_admin());

DROP POLICY IF EXISTS souvenir_cover_bucket_admin_update ON storage.objects;
CREATE POLICY souvenir_cover_bucket_admin_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'souvenir-cover-assets' AND public.souvenir_is_super_admin())
  WITH CHECK (bucket_id = 'souvenir-cover-assets' AND public.souvenir_is_super_admin());

DROP POLICY IF EXISTS souvenir_cover_bucket_admin_delete ON storage.objects;
CREATE POLICY souvenir_cover_bucket_admin_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'souvenir-cover-assets' AND public.souvenir_is_super_admin());

-- 2. Extend published souvenir_book_presentation with default layered cover URLs
UPDATE public.souvenir_settings
SET value = jsonb_build_object(
      'desktopArtworkUrl', '/assets/souvenir/cover/desktop-bg.webp',
      'mobileArtworkUrl', '/assets/souvenir/cover/mobile-bg.webp',
      'schoolLogoUrl', '/assets/school_logo.png',
      'schoolPhotoUrl', '/assets/homepage/hero_panorama.jpg',
      'anniversaryTitleBn', '৬৫ বছর পূর্তি স্মরণিকা',
      'anniversaryTitleEn', '65 Years Souvenir',
      'anniversaryYears', '1962 — 2027',
      'anniversaryEstEn', 'ESTD. 1962'
    )
    || COALESCE(value, '{}'::jsonb)
    || jsonb_build_object(
      'coverTitleBn', 'স্মরণিকা গ্রন্থ',
      'coverTitleEn', 'The Grand Souvenir Book',
      'coverSubtitleBn', 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭',
      'coverSubtitleEn', 'Police Lines School & College, Faridpur'
    ),
    updated_at = now()
WHERE key = 'souvenir_book_presentation';

-- 3. Include published bookConfig inside rpc_souvenir_get_public_config() for instant cover hydration
CREATE OR REPLACE FUNCTION public.rpc_souvenir_get_public_config()
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_flags     JSONB;
  v_policy    JSONB;
  v_book_cfg  JSONB;
  v_cats      JSONB;
  v_captcha   JSONB;
BEGIN
  SELECT value INTO v_flags FROM public.souvenir_settings WHERE key = 'souvenir_feature_flags';
  SELECT value INTO v_policy FROM public.souvenir_settings WHERE key = 'souvenir_media_policy';
  SELECT value INTO v_book_cfg FROM public.souvenir_settings WHERE key = 'souvenir_book_presentation';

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
    'categories', v_cats,
    'captcha', v_captcha
  );
END;
$$;

COMMIT;
