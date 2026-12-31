-- ============================================================================
-- Migration: 20270610000000_bank_to_cash_transfer_metadata.sql
-- Purpose:
--   Add additive metadata columns on public.finance_cash_transactions so the
--   dedicated "Transfer Bank to Cash" workflow records structured details
--   (source bank account, withdrawn by, received by, remarks, optional
--   supporting document) under a single linked transfer code (CSH-XXXXX).
--   Fully backward-compatible with all existing rows and RPC callers.
-- ============================================================================

BEGIN;

ALTER TABLE public.finance_cash_transactions
  ADD COLUMN IF NOT EXISTS source_bank_account TEXT,
  ADD COLUMN IF NOT EXISTS withdrawn_by TEXT,
  ADD COLUMN IF NOT EXISTS received_by TEXT,
  ADD COLUMN IF NOT EXISTS remarks TEXT,
  ADD COLUMN IF NOT EXISTS supporting_doc_path TEXT,
  ADD COLUMN IF NOT EXISTS supporting_doc_filename TEXT;

CREATE OR REPLACE FUNCTION public.rpc_finance_save_cash_transaction(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_actor RECORD;
  v_saved RECORD;
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'transactionType', '')));
  v_amount NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'amount', '')::numeric, 0), 2);
  v_tx_date DATE := COALESCE(NULLIF(p_payload->>'transactionDate', '')::date, CURRENT_DATE);
  v_ref_no TEXT := NULLIF(trim(COALESCE(p_payload->>'referenceNo', '')), '');
  v_desc TEXT := trim(COALESCE(p_payload->>'description', ''));
  v_source_bank TEXT := NULLIF(trim(COALESCE(p_payload->>'sourceBankAccount', '')), '');
  v_withdrawn_by TEXT := NULLIF(trim(COALESCE(p_payload->>'withdrawnBy', '')), '');
  v_received_by TEXT := NULLIF(trim(COALESCE(p_payload->>'receivedBy', '')), '');
  v_remarks TEXT := NULLIF(trim(COALESCE(p_payload->>'remarks', '')), '');
  v_doc_path TEXT := NULLIF(trim(COALESCE(p_payload->>'supportingDocPath', '')), '');
  v_doc_name TEXT := NULLIF(trim(COALESCE(p_payload->>'supportingDocFilename', '')), '');
  v_metrics JSONB;
  v_avail_cash NUMERIC(14,2);
  v_avail_bank NUMERIC(14,2);
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_type NOT IN (
    'OPENING_BALANCE',
    'CASH_RECEIVED',
    'CASH_ADJUSTMENT_ADD',
    'CASH_ADJUSTMENT_DEDUCT',
    'CASH_TO_BANK',
    'BANK_TO_CASH'
  ) THEN
    RAISE EXCEPTION 'Unsupported cash transaction type: %', v_type USING ERRCODE = '22023';
  END IF;

  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  IF v_desc = '' THEN
    v_desc := CASE
      WHEN v_type = 'CASH_TO_BANK' THEN 'Internal Cash-to-Bank deposit'
      WHEN v_type = 'BANK_TO_CASH' THEN COALESCE(
        'Bank-to-Cash withdrawal' ||
          CASE WHEN v_withdrawn_by IS NOT NULL THEN ' (Withdrawn by ' || v_withdrawn_by || ')' ELSE '' END,
        'Internal Bank-to-Cash withdrawal'
      )
      ELSE ''
    END;
  END IF;

  IF length(v_desc) < 2 THEN
    RAISE EXCEPTION 'Description is required.' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent transfer writes on sync settings lock
  PERFORM 1 FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;

  -- Duplicate-submission guard:
  --  1) Identical transfer within 10s (double-click protection)
  --  2) Same explicit reference number + type + date + amount (prevents duplicate slip posting)
  IF EXISTS (
    SELECT 1
    FROM public.finance_cash_transactions t
    WHERE t.status = 'VERIFIED'
      AND t.transaction_type = v_type
      AND t.amount = v_amount
      AND t.transaction_date = v_tx_date
      AND (
        (v_ref_no IS NOT NULL AND upper(COALESCE(t.reference_no, '')) = upper(v_ref_no))
        OR (
          COALESCE(t.reference_no, '') = COALESCE(v_ref_no, '')
          AND trim(t.description) = v_desc
          AND t.created_at >= (NOW() - INTERVAL '10 seconds')
        )
      )
  ) THEN
    RAISE EXCEPTION 'Duplicate transfer detected. This transfer (matching reference/details) is already recorded.'
      USING ERRCODE = '22023';
  END IF;

  IF v_type IN ('CASH_TO_BANK', 'BANK_TO_CASH') THEN
    v_metrics := public.fn_finance_compute_metrics();
    IF v_type = 'CASH_TO_BANK' THEN
      v_avail_cash := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);
      IF v_amount > v_avail_cash THEN
        RAISE EXCEPTION 'Transfer amount (BDT %) exceeds Available Cash Balance (BDT %).', v_amount, v_avail_cash
          USING ERRCODE = '22023';
      END IF;
    ELSE
      v_avail_bank := COALESCE((v_metrics->>'availableBankBalance')::numeric, 0);
      IF v_amount > v_avail_bank THEN
        RAISE EXCEPTION 'Transfer amount (BDT %) exceeds Available Bank Balance (BDT %).', v_amount, v_avail_bank
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.finance_cash_transactions (
    transaction_type, amount, transaction_date, reference_no, description,
    source_bank_account, withdrawn_by, received_by, remarks,
    supporting_doc_path, supporting_doc_filename,
    status, created_by, created_by_name
  ) VALUES (
    v_type,
    v_amount,
    v_tx_date,
    v_ref_no,
    v_desc,
    v_source_bank,
    v_withdrawn_by,
    v_received_by,
    v_remarks,
    v_doc_path,
    v_doc_name,
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit(
    'CASH',
    v_saved.id::text,
    CASE
      WHEN v_type = 'CASH_TO_BANK' THEN 'CASH_TO_BANK_TRANSFER'
      WHEN v_type = 'BANK_TO_CASH' THEN 'BANK_TO_CASH_TRANSFER'
      ELSE 'CASH_TRANSACTION_CREATED'
    END,
    NULL,
    to_jsonb(v_saved),
    v_saved.description,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'cashTransaction', to_jsonb(v_saved));
END;
$function$;

COMMIT;
