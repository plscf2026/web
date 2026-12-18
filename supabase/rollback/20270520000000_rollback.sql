-- Rollback for 20270520000000_guest_batch_edit_delete_rpcs.sql
DROP FUNCTION IF EXISTS public.rpc_update_guest_card_batch(TEXT, TEXT, TEXT, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.rpc_delete_guest_card_batch(TEXT, TEXT, TEXT, TEXT);
