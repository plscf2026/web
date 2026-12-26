-- ============================================================================
-- Non-Destructive Rollback Script for Hotfix 20270605000000
-- ============================================================================

BEGIN;

-- Note:
--   1. financial_rejection_reason column is additive and safe to leave in place.
--   2. In emergency rollback, restore previous RPC definitions from git commit 23f5a27:
--      - supabase/migrations/20270603000000_venue_desk_guardian_paystation_finance_integration.sql
--      - supabase/migrations/20270604000000_reconcile_venue_desk_historical_finances.sql
--      - supabase/migrations/20270524000000_official_financial_report_rpc.sql
--      - supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql
--      - supabase/migrations/20270515060000_interactive_balance_history_and_tx_management.sql
--   3. Do NOT re-create guardian_reg_anon_all unless an emergency anonymous direct-table path requires it;
--      all legitimate public guardian flows route through verify-payment / secure-ticket-lookup / SECURITY DEFINER RPCs.

COMMIT;
