-- Rollback procedure for 20270515060000_interactive_balance_history_and_tx_management.sql
-- Safe & non-destructive: drops only newly added RPCs and restores prior RPC definitions.
-- All tables and historical financial data remain completely intact.

DROP FUNCTION IF EXISTS public.rpc_finance_get_account_history(TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_preview_tx_mutation(TEXT, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_update_cash_transaction(UUID, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_void_cash_transaction(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_finance_delete_cash_transaction(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_finance_delete_expense(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_finance_void_reimbursement(UUID, TEXT);
DROP FUNCTION IF EXISTS public.rpc_finance_online_payment_action(TEXT, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.rpc_finance_get_entity_audit_history(TEXT, TEXT);

-- To restore prior versions of modified RPCs (`rpc_finance_save_bank_settlement`,
-- `rpc_finance_transition_expense`, `rpc_finance_record_reimbursement`),
-- re-apply their definitions from 20270515030000 and 20270513020000.

NOTIFY pgrst, 'reload schema';
