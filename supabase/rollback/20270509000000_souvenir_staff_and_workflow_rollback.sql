-- ============================================================================
-- ROLLBACK: 20270509000000_souvenir_staff_and_workflow_rollback.sql
-- Reverses strictly ONLY Phase 2 Souvenir Staff / Notifications / Waiting Queue objects.
-- Zero impact on core registration/payment tables or base souvenir submissions.
-- ============================================================================

BEGIN;

DROP POLICY IF EXISTS souvenir_storage_staff_upload ON storage.objects;
DROP POLICY IF EXISTS souvenir_storage_staff_read ON storage.objects;

DROP TRIGGER IF EXISTS trg_souvenir_notify_new_sub ON public.souvenir_submissions;
DROP FUNCTION IF EXISTS public.souvenir_notify_on_submission();

DROP TRIGGER IF EXISTS trg_souvenir_staff_act_immutable ON public.souvenir_staff_activity;
DROP TRIGGER IF EXISTS trg_souvenir_audit_immutable ON public.souvenir_audit_logs;
DROP FUNCTION IF EXISTS public.souvenir_prevent_log_mutation();

DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_permanent_delete(UUID, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_staff_activity(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_list_roles_and_permissions();
DROP FUNCTION IF EXISTS public.rpc_souvenir_mark_notifications_read(UUID);
DROP FUNCTION IF EXISTS public.rpc_souvenir_list_notifications(INTEGER);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_update_staff_permissions(UUID, TEXT, TEXT[], TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_staff_directory(TEXT, TEXT, TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_assign_staff(UUID, UUID[], TEXT, TIMESTAMPTZ, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_bulk_publish_waiting(UUID[], UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_souvenir_admin_waiting_queue(INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.rpc_souvenir_staff_review_action(UUID, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_souvenir_staff_get_submission(UUID);
DROP FUNCTION IF EXISTS public.rpc_souvenir_staff_list_submissions(INTEGER, INTEGER, TEXT, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.rpc_souvenir_staff_dashboard_stats();
DROP FUNCTION IF EXISTS public.rpc_souvenir_staff_my_profile();

DROP FUNCTION IF EXISTS public.souvenir_is_super_admin();
DROP FUNCTION IF EXISTS public.souvenir_is_storage_object_staff_readable(TEXT, TEXT);
DROP FUNCTION IF EXISTS public.souvenir_staff_can_access_submission(UUID, UUID);
DROP FUNCTION IF EXISTS public.souvenir_staff_has_permission(TEXT);
DROP FUNCTION IF EXISTS public.souvenir_staff_effective_permissions(UUID);
DROP FUNCTION IF EXISTS public.souvenir_is_active_staff();
DROP FUNCTION IF EXISTS public.souvenir_current_staff_row();

DROP TABLE IF EXISTS public.souvenir_notifications       CASCADE;
DROP TABLE IF EXISTS public.souvenir_staff_activity      CASCADE;
DROP TABLE IF EXISTS public.souvenir_staff_assignments   CASCADE;
DROP TABLE IF EXISTS public.souvenir_staff_permissions   CASCADE;
DROP TABLE IF EXISTS public.souvenir_staff               CASCADE;
DROP TABLE IF EXISTS public.souvenir_role_permissions    CASCADE;
DROP TABLE IF EXISTS public.souvenir_permissions         CASCADE;
DROP TABLE IF EXISTS public.souvenir_roles               CASCADE;

COMMIT;
