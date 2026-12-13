-- ============================================================================
-- ROLLBACK: 20270513000000_finance_system_rollback.sql
-- Cleanly removes ONLY the additive PLSCF-2027 Central Financial System
-- migrations (20270513000000 .. 20270513030000).
-- Preserves 100% of existing registrations, donations, payments, auth,
-- central_budget, staff_expenses, expenses, and expense_categories.
-- ============================================================================

BEGIN;

-- 1. Drop RPCs & Helper Functions
DROP FUNCTION IF EXISTS public.rpc_finance_manage_adjustment(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_save_cash_transaction(JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_save_bank_settlement(JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_manage_document(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_manage_category(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_public_transparency(UUID, UUID, INTEGER, INTEGER, BOOLEAN);
DROP FUNCTION IF EXISTS public.rpc_finance_update_governance_config(JSONB, TEXT);
DROP FUNCTION IF EXISTS public.rpc_finance_record_reimbursement(JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_search_expenses(JSONB, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS public.rpc_finance_transition_expense(UUID, TEXT, TEXT, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.rpc_finance_save_expense(JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_check_duplicates(NUMERIC, DATE, UUID, TEXT, TEXT, TEXT, UUID);
DROP FUNCTION IF EXISTS public.rpc_finance_get_admin_dashboard();
DROP FUNCTION IF EXISTS public.rpc_finance_sync_now(TEXT);
DROP FUNCTION IF EXISTS public.fn_finance_compute_metrics();
DROP FUNCTION IF EXISTS public.fn_finance_write_audit(TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, TEXT);

-- 2. Drop Storage Policies (if permitted)
DO $$
BEGIN
  DROP POLICY IF EXISTS finance_docs_super_admin_select ON storage.objects;
  DROP POLICY IF EXISTS finance_docs_super_admin_insert ON storage.objects;
  DROP POLICY IF EXISTS finance_docs_super_admin_update ON storage.objects;
  DROP POLICY IF EXISTS finance_docs_super_admin_delete ON storage.objects;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Skipped storage.objects policy drop; remove manually via Storage Dashboard if needed.';
END $$;

-- 3. Drop Additive Finance Tables (reverse dependency order)
DROP TABLE IF EXISTS public.finance_publication_history CASCADE;
DROP TABLE IF EXISTS public.finance_homepage_layouts CASCADE;
DROP TABLE IF EXISTS public.finance_publication_settings CASCADE;
DROP TABLE IF EXISTS public.finance_sync_logs CASCADE;
DROP TABLE IF EXISTS public.finance_sync_settings CASCADE;
DROP TABLE IF EXISTS public.finance_audit_logs CASCADE;
DROP TABLE IF EXISTS public.finance_approval_history CASCADE;
DROP TABLE IF EXISTS public.finance_adjustments CASCADE;
DROP TABLE IF EXISTS public.finance_reimbursements CASCADE;
DROP TABLE IF EXISTS public.finance_cash_transactions CASCADE;
DROP TABLE IF EXISTS public.finance_bank_settlements CASCADE;
DROP TABLE IF EXISTS public.finance_expense_documents CASCADE;
DROP TABLE IF EXISTS public.finance_expenses CASCADE;
DROP TABLE IF EXISTS public.finance_expense_subcategories CASCADE;
DROP TABLE IF EXISTS public.finance_expense_categories CASCADE;

-- 4. Drop Trigger Functions & Auth Helpers
DROP FUNCTION IF EXISTS public.fn_finance_guard_reimbursement();
DROP FUNCTION IF EXISTS public.fn_finance_protect_subcategory_delete();
DROP FUNCTION IF EXISTS public.fn_finance_protect_category_delete();
DROP FUNCTION IF EXISTS public.fn_finance_prevent_mutation();
DROP FUNCTION IF EXISTS public.fn_finance_touch_updated_at();
DROP FUNCTION IF EXISTS public.finance_require_super_admin();
DROP FUNCTION IF EXISTS public.finance_is_super_admin();

-- 5. Drop Sequences
DROP SEQUENCE IF EXISTS public.seq_finance_audit_code;
DROP SEQUENCE IF EXISTS public.seq_finance_adjustment_code;
DROP SEQUENCE IF EXISTS public.seq_finance_reimbursement_code;
DROP SEQUENCE IF EXISTS public.seq_finance_cash_code;
DROP SEQUENCE IF EXISTS public.seq_finance_settlement_code;
DROP SEQUENCE IF EXISTS public.seq_finance_document_code;
DROP SEQUENCE IF EXISTS public.seq_finance_expense_code;

COMMIT;
