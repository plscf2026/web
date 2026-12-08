-- ============================================================================
-- ROLLBACK: 20270511000000_souvenir_cover_management_and_bucket_rollback.sql
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS souvenir_cover_bucket_admin_delete ON storage.objects;
DROP POLICY IF EXISTS souvenir_cover_bucket_admin_update ON storage.objects;
DROP POLICY IF EXISTS souvenir_cover_bucket_admin_write ON storage.objects;
DROP POLICY IF EXISTS souvenir_cover_bucket_public_read ON storage.objects;

UPDATE public.souvenir_settings
SET value = COALESCE(value, '{}'::jsonb)
  - 'desktopArtworkUrl'
  - 'mobileArtworkUrl'
  - 'schoolLogoUrl'
  - 'schoolPhotoUrl'
  - 'anniversaryTitleBn'
  - 'anniversaryTitleEn'
  - 'anniversaryEstEn',
  updated_at = now()
WHERE key = 'souvenir_book_presentation';

COMMIT;
