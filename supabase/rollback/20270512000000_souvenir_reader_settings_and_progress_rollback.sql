-- Rollback for 20270512000000_souvenir_reader_settings_and_progress.sql
BEGIN;

DROP FUNCTION IF EXISTS public.rpc_souvenir_save_reading_progress(TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.rpc_souvenir_get_reading_progress(TEXT);
DROP TABLE IF EXISTS public.souvenir_reading_progress;
DELETE FROM public.souvenir_settings WHERE key = 'souvenir_reader_settings';

COMMIT;
