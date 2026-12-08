-- ============================================================================
-- ROLLBACK MIGRATION: 20270508000000_souvenir_management_rollback.sql
-- PURPOSE:
--   Emergency standalone teardown for the Souvenir module ONLY.
--   Zero impact on registrations_2027, donations*, payments, or existing buckets.
--   NOTE: For soft rollback without data loss, simply toggle
--         souvenir_feature_flags.souvenir_enabled = false in public.souvenir_settings!
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS souvenir_storage_public_read_published ON storage.objects;
DROP POLICY IF EXISTS souvenir_storage_anon_upload ON storage.objects;
DROP POLICY IF EXISTS souvenir_storage_super_admin_select ON storage.objects;
DROP POLICY IF EXISTS souvenir_storage_super_admin_insert ON storage.objects;
DROP POLICY IF EXISTS souvenir_storage_super_admin_update ON storage.objects;
DROP POLICY IF EXISTS souvenir_storage_super_admin_delete ON storage.objects;
DROP FUNCTION IF EXISTS public.souvenir_is_storage_object_public(TEXT, TEXT);

DROP FUNCTION IF EXISTS public.rpc_souvenir_contributor_update(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, UUID[], TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_verify_edit_access(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_track_status(TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_submit_contribution(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN, JSONB, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_get_public_config();
DROP FUNCTION IF EXISTS public.souvenir_random_code(INTEGER);

DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_restore_version(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_publish_edition(UUID, TEXT, UUID[], TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_move_item(UUID, UUID, UUID, BIGINT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_moderate_publish(UUID, TEXT, UUID, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_list_submissions(INTEGER, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, UUID, BOOLEAN, BOOLEAN, BOOLEAN, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_dashboard_stats();
DROP FUNCTION IF EXISTS public.rpc_souvenir_public_catalog(INTEGER, INTEGER, TEXT, TEXT, TEXT, UUID);
DROP FUNCTION IF EXISTS public.souvenir_touch_updated_at() CASCADE;

DROP TABLE IF EXISTS public.souvenir_rate_limits          CASCADE;
DROP TABLE IF EXISTS public.souvenir_processing_jobs      CASCADE;
DROP TABLE IF EXISTS public.souvenir_drafts               CASCADE;
DROP TABLE IF EXISTS public.souvenir_edit_tokens          CASCADE;
DROP TABLE IF EXISTS public.souvenir_storage_metrics      CASCADE;
DROP TABLE IF EXISTS public.souvenir_audit_logs           CASCADE;
DROP TABLE IF EXISTS public.souvenir_settings             CASCADE;
DROP TABLE IF EXISTS public.souvenir_publication_versions CASCADE;
DROP TABLE IF EXISTS public.souvenir_page_items           CASCADE;
DROP TABLE IF EXISTS public.souvenir_attachments          CASCADE;
DROP TABLE IF EXISTS public.souvenir_revisions            CASCADE;
DROP TABLE IF EXISTS public.souvenir_submissions          CASCADE;
DROP TABLE IF EXISTS public.souvenir_pages                CASCADE;
DROP TABLE IF EXISTS public.souvenir_editions             CASCADE;
DROP TABLE IF EXISTS public.souvenir_categories           CASCADE;

COMMIT;
