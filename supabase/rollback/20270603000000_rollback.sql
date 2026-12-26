-- ============================================================================
-- Non-Destructive Rollback Script for Venue Desk, Guardian, PayStation & Central Finance
-- Target Migrations:
--   - 20270603000000_venue_desk_guardian_paystation_finance_integration.sql
--   - 20270603010000_central_finance_venue_metrics_and_drilldown.sql
--   - 20270604000000_reconcile_venue_desk_historical_finances.sql
--
-- SAFETY RULE:
--   Never drops additive tables/columns or deletes live registrations, payments,
--   guardian links, or financial receipts created after release. Reverts ONLY
--   the new RPCs/views if emergency rollback is required, while keeping collected
--   records intact.
-- ============================================================================

BEGIN;

-- 1. Drop newly added helper/drilldown/reconciliation RPCs & view
DROP FUNCTION IF EXISTS public.rpc_finance_apply_manual_reconciliation(BOOLEAN, BOOLEAN);
DROP FUNCTION IF EXISTS public.rpc_finance_preview_manual_reconciliation();
DROP FUNCTION IF EXISTS public.rpc_finance_get_registration_collection_details(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_manual_record_refund(TEXT, NUMERIC, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_manual_verify_bank_receipt(TEXT, BOOLEAN, TEXT);
DROP FUNCTION IF EXISTS public.rpc_lookup_student_for_manual_guardian(TEXT);
DROP FUNCTION IF EXISTS public.fn_post_manual_financial_to_central_finance(TEXT, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.fn_normalize_manual_payment_method(TEXT);
DROP FUNCTION IF EXISTS public.fn_resolve_manual_gateway_provider(TEXT, TEXT);
DROP VIEW IF EXISTS public.v_finance_authoritative_reg_collections;

-- 2. NOTE: Re-apply prior definitions from git commit 0570c18 in emergency
--      (run DROP FUNCTION IF EXISTS on the new parameter signatures first before
--      re-creating prior signatures with legacy parameter names p_data / p_registration_id):
--      - supabase/migrations/20270503000000_remove_default_male_gender.sql
--          (rpc_create_manual_registration, rpc_approve_manual_registration)
--      - supabase/migrations/20270322000000_security_rpc_and_rls_hardening.sql
--          (rpc_approve_manual_financial, rpc_reject_manual_registration, rpc_reject_manual_financial)
--      - supabase/migrations/20270406000000_fix_promote_pending_order_fee_rpc_call.sql
--          (rpc_promote_pending_order_to_registration)
--      - supabase/migrations/20270515040000_bank_to_cash_internal_transfer.sql
--          (fn_finance_compute_metrics)
--      - supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql
--          (rpc_finance_get_revenue_breakdown)
--      - supabase/migrations/20270515010000_unified_donor_search_and_identity_link.sql
--          (rpc_get_financial_transparency_summary)
--
--    Because all column additions use ADD COLUMN IF NOT EXISTS and unique indexes
--    have NULL guards, keeping the added columns in place guarantees zero data loss
--    for registrations, Guardians, PayStation transactions, and financial logs
--    created while the feature was active.

COMMIT;
