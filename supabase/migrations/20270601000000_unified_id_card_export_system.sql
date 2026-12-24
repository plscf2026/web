-- ============================================================================
-- Migration: 20270601000000_unified_id_card_export_system.sql
-- Purpose:
--   Additive, non-destructive schema enhancement for the Unified Year-wise
--   ID Card Export System, Custom Print Settings, Smart Presets, and Export History.
--
-- Safety Guarantees:
--   - Zero changes to registrations_2027, guardian_registrations_2027,
--     card_serial_counter, card_serial_registry, or payment tables.
--   - Additive only (CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS).
-- ============================================================================

BEGIN;

-- 1. Extend id_card_download_logs to support UNIFIED_PDF & structured metadata
ALTER TABLE public.id_card_download_logs
  DROP CONSTRAINT IF EXISTS id_card_download_logs_download_type_check;

ALTER TABLE public.id_card_download_logs
  ADD CONSTRAINT id_card_download_logs_download_type_check
  CHECK (
    download_type IN (
      'INDIVIDUAL_PDF',
      'BATCH_COMBINED_PDF',
      'BATCH_ZIP',
      'ALL_CARDS_BULK_ZIP',
      'UNIFIED_PDF'
    )
  );

ALTER TABLE public.id_card_download_logs
  ADD COLUMN IF NOT EXISTS selected_years TEXT,
  ADD COLUMN IF NOT EXISTS selected_categories TEXT,
  ADD COLUMN IF NOT EXISTS serial_range TEXT,
  ADD COLUMN IF NOT EXISTS card_size_label TEXT,
  ADD COLUMN IF NOT EXISTS pdf_layout TEXT,
  ADD COLUMN IF NOT EXISTS preset_name TEXT,
  ADD COLUMN IF NOT EXISTS failure_details TEXT;

-- 2. Extend id_card_download_jobs to allow UNIFIED_PDF jobs
ALTER TABLE public.id_card_download_jobs
  DROP CONSTRAINT IF EXISTS id_card_download_jobs_job_type_check;

ALTER TABLE public.id_card_download_jobs
  ADD CONSTRAINT id_card_download_jobs_job_type_check
  CHECK (
    job_type IN (
      'SINGLE_CARD',
      'BATCH_FOLDER',
      'BATCH_COMBINED_PDF',
      'ALL_CARDS_BULK_ZIP',
      'UNIFIED_PDF'
    )
  );

-- 3. Global Export Settings & Reusable Smart Presets (Single authoritative row)
CREATE TABLE IF NOT EXISTS public.id_card_export_settings (
  id TEXT PRIMARY KEY DEFAULT 'DEFAULT',
  active_preset_id TEXT NOT NULL DEFAULT 'preset_pvc_cr80',
  last_used_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  presets JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.id_card_export_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authorized staff can read id card export settings" ON public.id_card_export_settings;
CREATE POLICY "Authorized staff can read id card export settings"
  ON public.id_card_export_settings
  FOR SELECT
  TO authenticated, service_role
  USING (true);

DROP POLICY IF EXISTS "Super Admins can manage id card export settings" ON public.id_card_export_settings;
CREATE POLICY "Super Admins can manage id card export settings"
  ON public.id_card_export_settings
  FOR ALL
  TO authenticated, service_role
  USING (public.current_admin_role() = 'super_admin')
  WITH CHECK (public.current_admin_role() = 'super_admin');

COMMIT;

NOTIFY pgrst, 'reload schema';
