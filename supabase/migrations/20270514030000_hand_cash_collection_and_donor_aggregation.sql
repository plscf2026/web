-- ============================================================================
-- Migration: 20270514030000_hand_cash_collection_and_donor_aggregation.sql
-- Purpose:
--   1. Additive Hand Cash Collection ledger (`finance_hand_cash_collections`)
--      supporting 3 types: CASH_REGISTRATION, CASH_DONATION, CASH_REG_AND_DONATION
--      with 0% gateway fee, Super Admin only confirmation/voiding, and audit logs.
--   2. Extend `finance_cash_transactions` safely to support `CASH_TO_BANK`
--      internal transfer and `hand_cash_collection_id` linkage.
--   3. Update `fn_finance_compute_metrics()` so Hand Cash increases Available Cash
--      Balance and Registration/Donation Collections immediately, NEVER inflates
--      Pending Gateway Settlement, and only moves to Bank when explicitly transferred
--      via CASH_TO_BANK internal transfer.
--   4. Update `rpc_get_financial_transparency_summary()` to aggregate donations per
--      person (Registration ID first when available, otherwise normalized mobile),
--      count Verified Donors as unique people (not transactions), rank Top 10 Donors
--      by cumulative eligible donations, and avoid double counting.
-- ============================================================================

CREATE SEQUENCE IF NOT EXISTS seq_finance_hand_cash_code START 1;

-- 1. Hand Cash Collections Table (Additive)
CREATE TABLE IF NOT EXISTS public.finance_hand_cash_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_code TEXT NOT NULL UNIQUE DEFAULT ('HCS-' || lpad(nextval('seq_finance_hand_cash_code')::text, 5, '0')),
  collection_type TEXT NOT NULL CHECK (collection_type IN ('CASH_REGISTRATION', 'CASH_DONATION', 'CASH_REG_AND_DONATION')),
  payer_name TEXT NOT NULL,
  mobile_number TEXT NOT NULL,
  email TEXT,
  batch_name TEXT,
  registration_id TEXT,
  linked_existing_registration BOOLEAN NOT NULL DEFAULT false,
  marked_registration_paid BOOLEAN NOT NULL DEFAULT false,
  registration_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (registration_amount >= 0),
  donation_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (donation_amount >= 0),
  total_amount NUMERIC(14,2) NOT NULL CHECK (total_amount > 0 AND total_amount = registration_amount + donation_amount),
  gateway_charge NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (gateway_charge = 0),
  donation_id TEXT,
  cash_transaction_id UUID,
  purpose TEXT,
  collection_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  is_anonymous BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (status IN ('VERIFIED', 'VOIDED')),
  void_reason TEXT,
  voided_by TEXT,
  voided_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_finance_hand_cash_reg_id ON public.finance_hand_cash_collections (registration_id);
CREATE INDEX IF NOT EXISTS idx_finance_hand_cash_status_date ON public.finance_hand_cash_collections (status, collection_date DESC);

-- 2. Extend finance_cash_transactions safely (Additive)
ALTER TABLE public.finance_cash_transactions
  ADD COLUMN IF NOT EXISTS hand_cash_collection_id UUID REFERENCES public.finance_hand_cash_collections(id) ON DELETE SET NULL;

ALTER TABLE public.finance_cash_transactions
  DROP CONSTRAINT IF EXISTS finance_cash_transactions_transaction_type_check;

ALTER TABLE public.finance_cash_transactions
  ADD CONSTRAINT finance_cash_transactions_transaction_type_check
  CHECK (
    transaction_type IN (
      'OPENING_BALANCE',
      'CASH_RECEIVED',
      'CASH_EXPENSE',
      'CASH_ADJUSTMENT_ADD',
      'CASH_ADJUSTMENT_DEDUCT',
      'CASH_REIMBURSEMENT',
      'CASH_TO_BANK'
    )
  );

-- 3. RLS & Realtime for finance_hand_cash_collections
ALTER TABLE public.finance_hand_cash_collections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "finance_hand_cash_service_all" ON public.finance_hand_cash_collections;
DROP POLICY IF EXISTS "finance_hand_cash_super_admin_all" ON public.finance_hand_cash_collections;

REVOKE ALL ON public.finance_hand_cash_collections FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.finance_hand_cash_collections TO authenticated;
GRANT ALL ON public.finance_hand_cash_collections TO service_role;

CREATE POLICY "finance_hand_cash_service_all" ON public.finance_hand_cash_collections
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

CREATE POLICY "finance_hand_cash_super_admin_all" ON public.finance_hand_cash_collections
  FOR ALL TO authenticated
  USING (public.finance_is_super_admin())
  WITH CHECK (public.finance_is_super_admin());

ALTER TABLE public.finance_hand_cash_collections REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'finance_hand_cash_collections'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.finance_hand_cash_collections;
    END IF;
  END IF;
END;
$$;

-- Touch updated_at automatically
DROP TRIGGER IF EXISTS trg_finance_hand_cash_touch ON public.finance_hand_cash_collections;
CREATE TRIGGER trg_finance_hand_cash_touch
  BEFORE UPDATE ON public.finance_hand_cash_collections
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_finance_touch_updated_at();

-- 4. Updated fn_finance_compute_metrics():
--    - Hand Cash registrations & donations feed Collection buckets & Cash Balance
--    - Pending Gateway Settlement strictly tracks Online/Gateway collections - Bank Settlements
--    - CASH_TO_BANK internal transfer moves Cash -> Bank without touching Pending Gateway Settlement
--    - Includes all paid production donations (both registration-linked and standalone) without double-counting
CREATE OR REPLACE FUNCTION public.fn_finance_compute_metrics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sync RECORD;
  v_mode TEXT;
  v_per_metric JSONB;

  -- DB raw collection breakdown
  v_db_gateway_reg_collection NUMERIC(14,2) := 0;
  v_db_cash_reg_collection NUMERIC(14,2) := 0;
  v_db_reg_collection NUMERIC(14,2) := 0;

  v_db_reg_donations NUMERIC(14,2) := 0;
  v_db_gateway_standalone_donations NUMERIC(14,2) := 0;
  v_db_cash_donations NUMERIC(14,2) := 0;
  v_db_gateway_don_collection NUMERIC(14,2) := 0;
  v_db_donation_collection NUMERIC(14,2) := 0;

  v_db_bank_settlement NUMERIC(14,2) := 0;
  v_db_cash_to_bank NUMERIC(14,2) := 0;

  v_db_approved_expenses NUMERIC(14,2) := 0;
  v_db_pending_verification NUMERIC(14,2) := 0;
  v_db_bank_expenses NUMERIC(14,2) := 0;
  v_db_cash_expenses NUMERIC(14,2) := 0;
  v_db_personal_advance_expenses NUMERIC(14,2) := 0;
  v_db_reimbursements_paid NUMERIC(14,2) := 0;
  v_db_reimbursements_bank NUMERIC(14,2) := 0;
  v_db_reimbursements_cash NUMERIC(14,2) := 0;
  v_db_cash_received NUMERIC(14,2) := 0;
  v_db_cash_adj_net NUMERIC(14,2) := 0;
  v_db_cash_ledger_expenses NUMERIC(14,2) := 0;

  -- Approved manual adjustments per metric
  v_adj_reg_add NUMERIC(14,2) := 0;
  v_adj_reg_ded NUMERIC(14,2) := 0;
  v_adj_don_add NUMERIC(14,2) := 0;
  v_adj_don_ded NUMERIC(14,2) := 0;
  v_adj_stl_add NUMERIC(14,2) := 0;
  v_adj_stl_ded NUMERIC(14,2) := 0;
  v_adj_exp_add NUMERIC(14,2) := 0;
  v_adj_exp_ded NUMERIC(14,2) := 0;
  v_adj_bnk_add NUMERIC(14,2) := 0;
  v_adj_bnk_ded NUMERIC(14,2) := 0;
  v_adj_csh_add NUMERIC(14,2) := 0;
  v_adj_csh_ded NUMERIC(14,2) := 0;

  -- Effective resolved metrics
  v_eff_reg NUMERIC(14,2) := 0;
  v_eff_don NUMERIC(14,2) := 0;
  v_eff_stl NUMERIC(14,2) := 0;
  v_eff_exp NUMERIC(14,2) := 0;
  v_eff_gateway_collect NUMERIC(14,2) := 0;
  v_pending_settlement NUMERIC(14,2) := 0;
  v_outstanding_reimbursements NUMERIC(14,2) := 0;
  v_available_bank_balance NUMERIC(14,2) := 0;
  v_available_cash_balance NUMERIC(14,2) := 0;
  v_missing_receipt_count INTEGER := 0;
  v_missing_receipt_amount NUMERIC(14,2) := 0;
  v_pending_approval_count INTEGER := 0;

  v_m_reg TEXT;
  v_m_don TEXT;
  v_m_stl TEXT;
  v_m_exp TEXT;
BEGIN
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default';
  v_mode := COALESCE(v_sync.operating_mode, 'HYBRID');
  v_per_metric := COALESCE(v_sync.per_metric_modes, '{}'::jsonb);

  v_m_reg := COALESCE(v_per_metric->>'REGISTRATION_COLLECTION', v_mode);
  v_m_don := COALESCE(v_per_metric->>'DONATION_COLLECTION', v_mode);
  v_m_stl := COALESCE(v_per_metric->>'BANK_SETTLEMENT', v_mode);
  v_m_exp := COALESCE(v_per_metric->>'CATEGORY_EXPENSE', v_mode);

  -- 1. Gateway/Online Registration Collection (exclude rows settled via Hand Cash so no double counting)
  SELECT
    COALESCE(SUM(COALESCE(r.registration_fee, 0)) FILTER (
      WHERE COALESCE(r.gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
        AND lower(trim(COALESCE(r.payment_method, ''))) <> 'cash'
        AND NOT EXISTS (
          SELECT 1 FROM public.finance_hand_cash_collections hc
          WHERE hc.registration_id = r.id
            AND hc.status = 'VERIFIED'
            AND hc.registration_amount > 0
            AND hc.marked_registration_paid = true
        )
    ), 0),
    COALESCE(SUM(COALESCE(r.donation_amount, 0)) FILTER (
      WHERE COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id
            AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
    ), 0)
  INTO v_db_gateway_reg_collection, v_db_reg_donations
  FROM public.registrations_2027 r
  WHERE lower(trim(COALESCE(r.payment_status, ''))) = 'paid'
    AND COALESCE(r.gateway_environment, 'production') = 'production'
    AND (
      COALESCE(r.is_manual_registration, false) = false
      OR lower(trim(COALESCE(r.financial_approval_status, 'approved'))) = 'approved'
    );

  -- 2. Verified Hand Cash Registration Collection
  SELECT COALESCE(SUM(registration_amount), 0)
  INTO v_db_cash_reg_collection
  FROM public.finance_hand_cash_collections
  WHERE status = 'VERIFIED'
    AND registration_amount > 0;

  v_db_reg_collection := v_db_gateway_reg_collection + v_db_cash_reg_collection;

  -- 3. Paid Production Donations split cleanly between Gateway vs Hand Cash
  SELECT
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_method, ''))) <> 'cash'
        AND COALESCE(gateway_provider, 'PAYSTATION') <> 'HAND_CASH'
    ), 0),
    COALESCE(SUM(COALESCE(amount, 0)) FILTER (
      WHERE lower(trim(COALESCE(payment_method, ''))) = 'cash'
         OR COALESCE(gateway_provider, '') = 'HAND_CASH'
    ), 0)
  INTO v_db_gateway_standalone_donations, v_db_cash_donations
  FROM public.donations
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
    AND COALESCE(gateway_environment, 'production') = 'production';

  v_db_gateway_don_collection := v_db_reg_donations + v_db_gateway_standalone_donations;
  v_db_donation_collection := v_db_gateway_don_collection + v_db_cash_donations;

  -- 4. Verified Bank Settlements (gateway/bank deposits from PayStation settlements)
  SELECT COALESCE(SUM(amount), 0)
  INTO v_db_bank_settlement
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED';

  -- 5. Individual expense totals
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status IN ('SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED')), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'CASH'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'APPROVED' AND payment_source = 'PERSONAL_ADVANCE'), 0),
    COUNT(*) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED')),
    COALESCE(SUM(amount) FILTER (WHERE receipt_missing = true AND status NOT IN ('REJECTED', 'VOIDED')), 0),
    COUNT(*) FILTER (WHERE status IN ('SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED'))
  INTO
    v_db_approved_expenses,
    v_db_pending_verification,
    v_db_bank_expenses,
    v_db_cash_expenses,
    v_db_personal_advance_expenses,
    v_missing_receipt_count,
    v_missing_receipt_amount,
    v_pending_approval_count
  FROM public.finance_expenses;

  -- 6. Linked reimbursements
  SELECT
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'CASH'), 0)
  INTO v_db_reimbursements_paid, v_db_reimbursements_bank, v_db_reimbursements_cash
  FROM public.finance_reimbursements;

  -- 7. Cash ledger entries (CASH_RECEIVED includes verified Hand Cash; CASH_TO_BANK is internal transfer to bank)
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED')), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'CASH_ADJUSTMENT_ADD' THEN amount WHEN transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN -amount ELSE 0 END) FILTER (WHERE status = 'VERIFIED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_EXPENSE'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_TO_BANK'), 0)
  INTO v_db_cash_received, v_db_cash_adj_net, v_db_cash_ledger_expenses, v_db_cash_to_bank
  FROM public.finance_cash_transactions;

  -- 8. Approved manual adjustments
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'REGISTRATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'DONATION_COLLECTION' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_SETTLEMENT' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_SETTLEMENT' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CATEGORY_EXPENSE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CATEGORY_EXPENSE' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_BALANCE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'BANK_BALANCE' AND adjustment_type = 'DEDUCTION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CASH_BALANCE' AND adjustment_type = 'ADDITION'), 0),
    COALESCE(SUM(amount) FILTER (WHERE target_metric = 'CASH_BALANCE' AND adjustment_type = 'DEDUCTION'), 0)
  INTO
    v_adj_reg_add, v_adj_reg_ded,
    v_adj_don_add, v_adj_don_ded,
    v_adj_stl_add, v_adj_stl_ded,
    v_adj_exp_add, v_adj_exp_ded,
    v_adj_bnk_add, v_adj_bnk_ded,
    v_adj_csh_add, v_adj_csh_ded
  FROM public.finance_adjustments
  WHERE approval_status = 'APPROVED';

  -- 9. Resolve operating mode formula per metric
  v_eff_reg := CASE v_m_reg
    WHEN 'AUTO_SYNC' THEN v_db_reg_collection
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
    ELSE (v_db_reg_collection + v_adj_reg_add - v_adj_reg_ded)
  END;

  v_eff_don := CASE v_m_don
    WHEN 'AUTO_SYNC' THEN v_db_donation_collection
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
    ELSE (v_db_donation_collection + v_adj_don_add - v_adj_don_ded)
  END;

  v_eff_stl := CASE v_m_stl
    WHEN 'AUTO_SYNC' THEN v_db_bank_settlement
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_stl_add - v_adj_stl_ded)
    ELSE (v_db_bank_settlement + v_adj_stl_add - v_adj_stl_ded)
  END;

  v_eff_exp := CASE v_m_exp
    WHEN 'AUTO_SYNC' THEN v_db_approved_expenses
    WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_exp_add - v_adj_exp_ded)
    ELSE (v_db_approved_expenses + v_adj_exp_add - v_adj_exp_ded)
  END;

  -- Pending Gateway Settlement strictly tracks Online/Gateway collections minus Bank Settlements
  -- (Hand Cash NEVER inflates Pending Gateway Settlement)
  v_eff_gateway_collect :=
    (CASE v_m_reg
      WHEN 'AUTO_SYNC' THEN v_db_gateway_reg_collection
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_reg_add - v_adj_reg_ded)
      ELSE (v_db_gateway_reg_collection + v_adj_reg_add - v_adj_reg_ded)
    END)
    +
    (CASE v_m_don
      WHEN 'AUTO_SYNC' THEN v_db_gateway_don_collection
      WHEN 'MANUAL_ADJUSTMENT' THEN (v_adj_don_add - v_adj_don_ded)
      ELSE (v_db_gateway_don_collection + v_adj_don_add - v_adj_don_ded)
    END);

  v_pending_settlement := v_eff_gateway_collect - v_eff_stl;
  v_outstanding_reimbursements := GREATEST(0, v_db_personal_advance_expenses - v_db_reimbursements_paid);

  -- Bank balance: Opening + Verified Bank Settlements + Internal Cash-to-Bank Transfers + Bank Adj - Bank Expenses - Bank Reimb
  v_available_bank_balance :=
    COALESCE(v_sync.opening_bank_balance, 0)
    + v_eff_stl
    + v_db_cash_to_bank
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_db_bank_expenses
    - v_db_reimbursements_bank;

  -- Cash balance: Opening + Cash Received (incl. Hand Cash) + Cash Adj - Cash-to-Bank Transfers - Cash Expenses - Cash Reimb
  v_available_cash_balance :=
    COALESCE(v_sync.opening_cash_balance, 0)
    + v_db_cash_received
    + v_db_cash_adj_net
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_csh_add - v_adj_csh_ded) END)
    - v_db_cash_to_bank
    - GREATEST(v_db_cash_expenses, v_db_cash_ledger_expenses)
    - v_db_reimbursements_cash;

  RETURN jsonb_build_object(
    'operatingMode', v_mode,
    'perMetricModes', v_per_metric,
    'totalRegistrationCollection', v_eff_reg,
    'totalDonationCollection', v_eff_don,
    'gatewayRegistrationCollection', v_db_gateway_reg_collection,
    'cashRegistrationCollection', v_db_cash_reg_collection,
    'gatewayDonationCollection', v_db_gateway_don_collection,
    'cashDonationCollection', v_db_cash_donations,
    'cashToBankTransfers', v_db_cash_to_bank,
    'totalBankSettlement', v_eff_stl,
    'pendingSettlement', v_pending_settlement,
    'totalApprovedExpenses', v_eff_exp,
    'pendingVerification', v_db_pending_verification,
    'pendingApprovalCount', v_pending_approval_count,
    'bankExpenses', v_db_bank_expenses,
    'cashExpenses', v_db_cash_expenses,
    'personalAdvanceExpenses', v_db_personal_advance_expenses,
    'reimbursementsPaid', v_db_reimbursements_paid,
    'outstandingReimbursements', v_outstanding_reimbursements,
    'availableBankBalance', v_available_bank_balance,
    'availableCashBalance', v_available_cash_balance,
    'missingReceiptCount', v_missing_receipt_count,
    'missingReceiptAmount', v_missing_receipt_amount,
    'breakdown', jsonb_build_object(
      'registrationCollection', jsonb_build_object('mode', v_m_reg, 'db', v_db_reg_collection, 'additions', v_adj_reg_add, 'deductions', v_adj_reg_ded, 'final', v_eff_reg),
      'donationCollection', jsonb_build_object('mode', v_m_don, 'db', v_db_donation_collection, 'additions', v_adj_don_add, 'deductions', v_adj_don_ded, 'final', v_eff_don),
      'bankSettlement', jsonb_build_object('mode', v_m_stl, 'db', v_db_bank_settlement, 'additions', v_adj_stl_add, 'deductions', v_adj_stl_ded, 'final', v_eff_stl),
      'totalExpenses', jsonb_build_object('mode', v_m_exp, 'db', v_db_approved_expenses, 'additions', v_adj_exp_add, 'deductions', v_adj_exp_ded, 'final', v_eff_exp)
    ),
    'computedAt', NOW()
  );
END;
$$;

-- 5. Update rpc_finance_save_cash_transaction to validate CASH_TO_BANK transfers cleanly
CREATE OR REPLACE FUNCTION public.rpc_finance_save_cash_transaction(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_saved RECORD;
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'transactionType', '')));
  v_amount NUMERIC := (p_payload->>'amount')::numeric;
  v_metrics JSONB;
  v_avail_cash NUMERIC;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF COALESCE(v_amount, 0) <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than zero.' USING ERRCODE = '22023';
  END IF;

  IF v_type = 'CASH_TO_BANK' THEN
    v_metrics := public.fn_finance_compute_metrics();
    v_avail_cash := COALESCE((v_metrics->>'availableCashBalance')::numeric, 0);
    IF v_amount > v_avail_cash THEN
      RAISE EXCEPTION 'Transfer amount (BDT %) exceeds Available Cash Balance (BDT %).', v_amount, v_avail_cash
        USING ERRCODE = '22023';
    END IF;
  END IF;

  INSERT INTO public.finance_cash_transactions (
    transaction_type, amount, transaction_date, reference_no, description, status, created_by, created_by_name
  ) VALUES (
    v_type,
    v_amount,
    COALESCE(NULLIF(p_payload->>'transactionDate', '')::date, CURRENT_DATE),
    NULLIF(trim(p_payload->>'referenceNo'), ''),
    trim(COALESCE(p_payload->>'description', CASE WHEN v_type = 'CASH_TO_BANK' THEN 'Internal Cash-to-Bank deposit' ELSE '' END)),
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  PERFORM public.fn_finance_write_audit(
    'CASH',
    v_saved.id::text,
    CASE WHEN v_type = 'CASH_TO_BANK' THEN 'CASH_TO_BANK_TRANSFER' ELSE 'CASH_TRANSACTION_CREATED' END,
    NULL,
    to_jsonb(v_saved),
    v_saved.description,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'cashTransaction', to_jsonb(v_saved));
END;
$$;

-- 6. RPC: Search registrations for Hand Cash linking (Super Admin only)
CREATE OR REPLACE FUNCTION public.rpc_finance_search_registrations_for_cash(p_query TEXT DEFAULT '')
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_q TEXT := trim(COALESCE(p_query, ''));
  v_items JSONB;
BEGIN
  PERFORM public.finance_require_super_admin();

  SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      id,
      full_name,
      mobile_number,
      email,
      batch_name,
      category,
      COALESCE(registration_fee, 0) AS registration_fee,
      COALESCE(parent_fee, 0) AS parent_fee,
      COALESCE(donation_amount, 0) AS donation_amount,
      COALESCE(total_paid, 0) AS total_paid,
      COALESCE(payment_status, 'pending') AS payment_status,
      payment_method,
      gateway_provider,
      registered_at
    FROM public.registrations_2027
    WHERE v_q = ''
       OR id ILIKE ('%' || v_q || '%')
       OR full_name ILIKE ('%' || v_q || '%')
       OR mobile_number ILIKE ('%' || regexp_replace(v_q, '\D', '', 'g') || '%')
       OR mobile_number ILIKE ('%' || v_q || '%')
    ORDER BY
      CASE WHEN lower(COALESCE(payment_status, 'pending')) <> 'paid' THEN 0 ELSE 1 END,
      registered_at DESC
    LIMIT 15
  ) r;

  RETURN jsonb_build_object('success', true, 'items', v_items);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_search_registrations_for_cash(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_search_registrations_for_cash(TEXT) TO authenticated, service_role;

-- 7. RPC: Atomic Hand Cash Preview (before/after balance & registration status preview)
CREATE OR REPLACE FUNCTION public.rpc_finance_preview_hand_cash(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'collectionType', 'CASH_DONATION')));
  v_reg_amt NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(NULLIF(p_payload->>'registrationAmount', '')::numeric, 0)), 2);
  v_don_amt NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(NULLIF(p_payload->>'donationAmount', '')::numeric, 0)), 2);
  v_reg_id TEXT := NULLIF(upper(trim(COALESCE(p_payload->>'registrationId', ''))), '');
  v_before JSONB;
  v_reg RECORD;
  v_reg_preview JSONB := NULL;
  v_required_fee NUMERIC(14,2) := 0;
  v_existing_paid NUMERIC(14,2) := 0;
  v_projected_paid NUMERIC(14,2) := 0;
  v_will_mark_paid BOOLEAN := false;
BEGIN
  PERFORM public.finance_require_super_admin();

  v_before := public.fn_finance_compute_metrics();

  IF v_reg_id IS NOT NULL THEN
    SELECT id, full_name, registration_fee, parent_fee, total_paid, payment_status
    INTO v_reg
    FROM public.registrations_2027
    WHERE upper(id) = v_reg_id
    LIMIT 1;
    IF FOUND THEN
      v_required_fee := COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0);
      v_existing_paid := COALESCE(v_reg.total_paid, 0);
      v_projected_paid := v_existing_paid + v_reg_amt;
      v_will_mark_paid := (
        v_type IN ('CASH_REGISTRATION', 'CASH_REG_AND_DONATION')
        AND v_reg_amt > 0
        AND lower(COALESCE(v_reg.payment_status, 'pending')) <> 'paid'
        AND v_projected_paid >= v_required_fee
      );
      v_reg_preview := jsonb_build_object(
        'id', v_reg.id,
        'fullName', v_reg.full_name,
        'currentStatus', v_reg.payment_status,
        'requiredFee', v_required_fee,
        'currentPaid', v_existing_paid,
        'projectedPaid', v_projected_paid,
        'willMarkPaid', v_will_mark_paid,
        'projectedStatus', CASE WHEN v_will_mark_paid THEN 'paid' ELSE v_reg.payment_status END
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'collectionType', v_type,
    'gatewayCharge', 0,
    'totalCashInflow', v_reg_amt + v_don_amt,
    'before', jsonb_build_object(
      'availableCashBalance', (v_before->>'availableCashBalance')::numeric,
      'availableBankBalance', (v_before->>'availableBankBalance')::numeric,
      'totalRegistrationCollection', (v_before->>'totalRegistrationCollection')::numeric,
      'totalDonationCollection', (v_before->>'totalDonationCollection')::numeric,
      'pendingGatewaySettlement', (v_before->>'pendingSettlement')::numeric
    ),
    'after', jsonb_build_object(
      'availableCashBalance', (v_before->>'availableCashBalance')::numeric + v_reg_amt + v_don_amt,
      'availableBankBalance', (v_before->>'availableBankBalance')::numeric,
      'totalRegistrationCollection', (v_before->>'totalRegistrationCollection')::numeric + v_reg_amt,
      'totalDonationCollection', (v_before->>'totalDonationCollection')::numeric + v_don_amt,
      'pendingGatewaySettlement', (v_before->>'pendingSettlement')::numeric
    ),
    'registrationPreview', v_reg_preview
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_preview_hand_cash(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_preview_hand_cash(JSONB) TO authenticated, service_role;

-- 8. RPC: Atomic Hand Cash Collection (Super Admin Only)
CREATE OR REPLACE FUNCTION public.rpc_finance_record_hand_cash(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
DECLARE
  v_actor RECORD;
  v_type TEXT := UPPER(trim(COALESCE(p_payload->>'collectionType', '')));
  v_payer_name TEXT := trim(COALESCE(p_payload->>'payerName', ''));
  v_raw_mobile TEXT := trim(COALESCE(p_payload->>'mobileNumber', ''));
  v_digits TEXT := regexp_replace(COALESCE(p_payload->>'mobileNumber', ''), '\D', '', 'g');
  v_mobile TEXT;
  v_email TEXT := NULLIF(trim(COALESCE(p_payload->>'email', '')), '');
  v_batch TEXT := NULLIF(trim(COALESCE(p_payload->>'batchName', '')), '');
  v_reg_id TEXT := NULLIF(upper(trim(COALESCE(p_payload->>'registrationId', ''))), '');
  v_reg_amt NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'registrationAmount', '')::numeric, 0), 2);
  v_don_amt NUMERIC(14,2) := ROUND(COALESCE(NULLIF(p_payload->>'donationAmount', '')::numeric, 0), 2);
  v_total NUMERIC(14,2);
  v_purpose TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'purpose', '')), ''), 'Reunion Patronage & Welfare Fund');
  v_col_date DATE := COALESCE(NULLIF(p_payload->>'collectionDate', '')::date, CURRENT_DATE);
  v_notes TEXT := NULLIF(trim(COALESCE(p_payload->>'notes', '')), '');
  v_is_anon BOOLEAN := COALESCE((p_payload->>'isAnonymous')::boolean, false);

  v_reg RECORD;
  v_linked_existing_reg BOOLEAN := false;
  v_linked_reg_id TEXT := NULL;
  v_reg_email TEXT := NULL;
  v_reg_batch_name TEXT := NULL;
  v_marked_reg_paid BOOLEAN := false;
  v_required_fee NUMERIC(14,2) := 0;

  v_collection_id UUID := gen_random_uuid();
  v_receipt_code TEXT;
  v_cash_tx RECORD;
  v_donation_id TEXT := NULL;
  v_token TEXT;
  v_donor_display_name TEXT;
  v_saved RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_type NOT IN ('CASH_REGISTRATION', 'CASH_DONATION', 'CASH_REG_AND_DONATION') THEN
    RAISE EXCEPTION 'Invalid collectionType: %', v_type USING ERRCODE = '22023';
  END IF;

  IF length(v_payer_name) < 2 THEN
    RAISE EXCEPTION 'Payer / donor name is required.' USING ERRCODE = '22023';
  END IF;

  -- Normalize Bangladeshi mobile format cleanly (+8801XXXXXXXXX / 1XXXXXXXXX -> 01XXXXXXXXX)
  IF length(v_digits) >= 10 AND right(v_digits, 10) LIKE '1%' THEN
    v_mobile := '0' || right(v_digits, 10);
  ELSE
    v_mobile := v_raw_mobile;
  END IF;

  IF length(regexp_replace(COALESCE(v_mobile, ''), '\D', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'Valid 11-digit mobile number is required for per-person verification.' USING ERRCODE = '22023';
  END IF;

  IF v_type = 'CASH_REGISTRATION' THEN
    IF v_reg_amt <= 0 OR v_don_amt <> 0 THEN
      RAISE EXCEPTION 'Cash Registration requires positive registrationAmount and zero donationAmount.' USING ERRCODE = '22023';
    END IF;
  ELSIF v_type = 'CASH_DONATION' THEN
    IF v_don_amt <= 0 OR v_reg_amt <> 0 THEN
      RAISE EXCEPTION 'Cash Donation requires positive donationAmount and zero registrationAmount.' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_reg_amt <= 0 OR v_don_amt <= 0 THEN
      RAISE EXCEPTION 'Cash Registration + Donation requires positive amounts for both Registration and Donation.' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_total := v_reg_amt + v_don_amt;
  v_receipt_code := 'HCS-' || lpad(nextval('seq_finance_hand_cash_code')::text, 5, '0');

  -- 1. Handle optional Registration link / status update to Paid (without creating any gateway settlement)
  IF v_reg_id IS NOT NULL THEN
    SELECT * INTO v_reg
    FROM public.registrations_2027
    WHERE upper(id) = v_reg_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Registration ID "%" not found in registrations_2027.', v_reg_id USING ERRCODE = 'P0002';
    END IF;

    v_linked_existing_reg := true;
    v_linked_reg_id := v_reg.id;
    v_reg_email := v_reg.email;
    v_reg_batch_name := v_reg.batch_name;
    v_required_fee := COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0);

    IF v_reg_amt > 0 THEN
      IF lower(COALESCE(v_reg.payment_status, 'pending')) = 'paid' THEN
        RAISE EXCEPTION 'Registration "%" is already marked PAID. Use Cash Donation instead to avoid double payment.', v_reg.id
          USING ERRCODE = '22023';
      END IF;

      -- Update registration paid status if Hand Cash makes it fully paid (no 2% charge, no gateway settlement)
      IF (COALESCE(v_reg.total_paid, 0) + v_reg_amt) >= v_required_fee THEN
        v_marked_reg_paid := true;
        UPDATE public.registrations_2027
        SET
          payment_status = 'paid',
          payment_method = 'cash',
          gateway_provider = 'HAND_CASH',
          transaction_id = COALESCE(NULLIF(transaction_id, ''), v_receipt_code),
          total_paid = COALESCE(total_paid, 0) + v_reg_amt,
          gateway_charge = COALESCE(gateway_charge, 0),
          verified_by = v_actor.admin_id,
          verification_timestamp = NOW(),
          notes = CASE
            WHEN COALESCE(notes, '') = '' THEN 'Hand Cash confirmed: ' || v_receipt_code
            ELSE notes || ' | Hand Cash confirmed: ' || v_receipt_code
          END
        WHERE id = v_reg.id;
      ELSE
        -- Partial cash payment recorded on total_paid without prematurely marking paid
        UPDATE public.registrations_2027
        SET
          total_paid = COALESCE(total_paid, 0) + v_reg_amt,
          notes = CASE
            WHEN COALESCE(notes, '') = '' THEN 'Partial Hand Cash (' || v_receipt_code || '): BDT ' || v_reg_amt
            ELSE notes || ' | Partial Hand Cash (' || v_receipt_code || '): BDT ' || v_reg_amt
          END
        WHERE id = v_reg.id;
      END IF;
    END IF;
  END IF;

  -- 2. Create individual verified Donation & separate receipt if donation_amount > 0
  IF v_don_amt > 0 THEN
    v_donation_id := 'DON-HC-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
    v_token := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
    v_donor_display_name := CASE
      WHEN v_is_anon THEN v_payer_name || ' [Anonymous]'
      WHEN v_batch IS NOT NULL THEN v_payer_name || ' (' || v_batch || ')'
      ELSE v_payer_name
    END;

    INSERT INTO public.donations (
      id, registration_id, donor_name, mobile_number, email, batch_name,
      amount, purpose, payment_method, transaction_id, gateway_invoice_number,
      payment_status, donation_date, is_anonymous, created_at, date, year,
      token, qr_token, gateway_provider, gateway_environment
    ) VALUES (
      v_donation_id,
      v_linked_reg_id,
      v_donor_display_name,
      v_mobile,
      COALESCE(v_email, COALESCE(v_reg_email, '')),
      COALESCE(v_batch, v_reg_batch_name),
      v_don_amt,
      v_purpose,
      'cash',
      v_receipt_code,
      v_receipt_code,
      'paid',
      v_col_date,
      v_is_anon,
      NOW(),
      v_col_date,
      2027,
      v_token,
      v_token,
      'HAND_CASH',
      'production'
    );

    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      INSERT INTO public.donations_2027 (
        id, registration_id, donor_name, mobile_number, email, amount, purpose,
        payment_method, transaction_id, gateway_invoice_number,
        token, qr_token, date, donation_date, year, payment_status, gateway_provider, gateway_environment, created_at
      ) VALUES (
        v_donation_id,
        v_linked_reg_id,
        v_donor_display_name,
        v_mobile,
        COALESCE(v_email, COALESCE(v_reg_email, '')),
        v_don_amt,
        v_purpose,
        'cash',
        v_receipt_code,
        v_receipt_code,
        v_token,
        v_token,
        v_col_date,
        v_col_date,
        2027,
        'paid',
        'HAND_CASH',
        'production',
        NOW()
      )
      ON CONFLICT (id) DO NOTHING;
    END IF;
  END IF;

  -- 3. Insert verified Hand Cash Collection record first (FK target)
  INSERT INTO public.finance_hand_cash_collections (
    id, receipt_code, collection_type, payer_name, mobile_number, email, batch_name,
    registration_id, linked_existing_registration, marked_registration_paid,
    registration_amount, donation_amount, total_amount, gateway_charge,
    donation_id, purpose, collection_date, notes, is_anonymous, status,
    created_by, created_by_name
  ) VALUES (
    v_collection_id, v_receipt_code, v_type, v_payer_name, v_mobile, v_email, v_batch,
    v_linked_reg_id,
    v_linked_existing_reg, v_marked_reg_paid,
    v_reg_amt, v_don_amt, v_total, 0,
    v_donation_id, v_purpose, v_col_date, v_notes, v_is_anon, 'VERIFIED',
    v_actor.admin_id, v_actor.admin_name
  )
  RETURNING * INTO v_saved;

  -- 4. Immediately increase Available Cash Balance via verified CASH_RECEIVED ledger entry
  INSERT INTO public.finance_cash_transactions (
    transaction_type, amount, transaction_date, hand_cash_collection_id,
    reference_no, description, status, created_by, created_by_name
  ) VALUES (
    'CASH_RECEIVED',
    v_total,
    v_col_date,
    v_collection_id,
    v_receipt_code,
    format('Hand Cash (%s) from %s%s',
      replace(v_type, '_', ' '),
      v_payer_name,
      CASE WHEN v_linked_reg_id IS NOT NULL THEN ' [' || v_linked_reg_id || ']' ELSE '' END
    ),
    'VERIFIED',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_cash_tx;

  UPDATE public.finance_hand_cash_collections
  SET cash_transaction_id = v_cash_tx.id
  WHERE id = v_collection_id
  RETURNING * INTO v_saved;

  -- 5. Append immutable audit log
  PERFORM public.fn_finance_write_audit(
    'CASH',
    v_collection_id::text,
    'HAND_CASH_RECORDED',
    NULL,
    to_jsonb(v_saved),
    COALESCE(v_notes, v_type || ' recorded without gateway charge'),
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'collection', to_jsonb(v_saved),
    'cashTransaction', to_jsonb(v_cash_tx),
    'donationId', v_donation_id,
    'donationToken', v_token,
    'markedRegistrationPaid', v_marked_reg_paid
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_record_hand_cash(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_record_hand_cash(JSONB) TO authenticated, service_role;

-- 9. RPC: Void a Hand Cash Collection cleanly (Super Admin only, audit-tracked)
CREATE OR REPLACE FUNCTION public.rpc_finance_void_hand_cash(
  p_collection_id UUID,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_saved RECORD;
  v_reason TEXT := trim(COALESCE(p_reason, ''));
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF length(v_reason) < 5 THEN
    RAISE EXCEPTION 'Void reason (minimum 5 characters) is mandatory.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prev
  FROM public.finance_hand_cash_collections
  WHERE id = p_collection_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hand Cash collection record not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_prev.status = 'VOIDED' THEN
    RAISE EXCEPTION 'Hand Cash collection is already voided.' USING ERRCODE = '22023';
  END IF;

  UPDATE public.finance_hand_cash_collections
  SET status = 'VOIDED',
      void_reason = v_reason,
      voided_by = v_actor.admin_name,
      voided_at = NOW()
  WHERE id = p_collection_id
  RETURNING * INTO v_saved;

  -- Reverse Cash Balance impact cleanly
  UPDATE public.finance_cash_transactions
  SET status = 'VOIDED',
      description = description || ' [VOIDED: ' || v_reason || ']'
  WHERE hand_cash_collection_id = p_collection_id
     OR (v_prev.cash_transaction_id IS NOT NULL AND id = v_prev.cash_transaction_id);

  -- Reverse linked standalone donation record cleanly
  IF v_prev.donation_id IS NOT NULL THEN
    UPDATE public.donations
    SET payment_status = 'refunded'
    WHERE id = v_prev.donation_id;

    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      UPDATE public.donations_2027
      SET payment_status = 'refunded'
      WHERE id = v_prev.donation_id;
    END IF;
  END IF;

  -- If this Hand Cash collection marked an existing registration as paid, restore pending cleanly
  IF v_prev.linked_existing_registration AND v_prev.registration_id IS NOT NULL AND v_prev.registration_amount > 0 THEN
    UPDATE public.registrations_2027
    SET
      total_paid = GREATEST(0, COALESCE(total_paid, 0) - v_prev.registration_amount),
      payment_status = CASE
        WHEN v_prev.marked_registration_paid AND COALESCE(gateway_provider, '') = 'HAND_CASH' THEN 'pending'
        ELSE payment_status
      END
    WHERE id = v_prev.registration_id;
  END IF;

  PERFORM public.fn_finance_write_audit(
    'CASH',
    p_collection_id::text,
    'HAND_CASH_VOIDED',
    to_jsonb(v_prev),
    to_jsonb(v_saved),
    v_reason,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'collection', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_void_hand_cash(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_void_hand_cash(UUID, TEXT) TO authenticated, service_role;

-- 10. Update rpc_get_financial_transparency_summary():
--     - Counts ALL verified production donations (Online, Hand Cash, Reg-linked) without double counting
--     - Computes per-person donor totals using registration_id FIRST when available, else normalized mobile
--     - Returns donor_count = count of unique people (NOT transaction count)
--     - Ranks recent_donations (Top 10 Leaderboard) by aggregated cumulative per-person amount
CREATE OR REPLACE FUNCTION public.rpc_get_financial_transparency_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_total_reg_fee numeric := 0;
    v_total_reg_donations numeric := 0;
    v_total_standalone_donations numeric := 0;
    v_total_donations numeric := 0;
    v_total_collected numeric := 0;
    v_total_direct_expenses numeric := 0;
    v_total_staff_approved_expenses numeric := 0;
    v_total_expenses numeric := 0;
    v_remaining_balance numeric := 0;
    v_paid_student_count integer := 0;
    v_donor_count integer := 0;
    v_categories jsonb := '[]'::jsonb;
    v_recent_expenses jsonb := '[]'::jsonb;
    v_recent_donations jsonb := '[]'::jsonb;
BEGIN
    -- 1. Verified paid registrations (production only) + walk-in Hand Cash registrations
    SELECT
        COALESCE(SUM(r.registration_fee), 0),
        COALESCE(SUM(r.donation_amount) FILTER (
          WHERE COALESCE(r.donation_amount, 0) > 0
            AND NOT EXISTS (
              SELECT 1 FROM public.donations d
              WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
            )
        ), 0),
        COUNT(*)
    INTO
        v_total_reg_fee,
        v_total_reg_donations,
        v_paid_student_count
    FROM public.registrations_2027 r
    WHERE r.payment_status = 'paid'
      AND COALESCE(r.gateway_environment, 'production') = 'production';

    -- Include standalone Hand Cash registrations not yet linked to a registrations_2027 row
    v_total_reg_fee := v_total_reg_fee + COALESCE((
      SELECT SUM(hc.registration_amount)
      FROM public.finance_hand_cash_collections hc
      WHERE hc.status = 'VERIFIED'
        AND hc.registration_amount > 0
        AND hc.linked_existing_registration = false
    ), 0);

    -- 2. ALL paid production donations (both registration-linked & standalone, online & Hand Cash)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_standalone_donations
    FROM public.donations
    WHERE payment_status = 'paid'
      AND COALESCE(gateway_environment, 'production') = 'production';

    v_total_donations := v_total_reg_donations + v_total_standalone_donations;
    v_total_collected := v_total_reg_fee + v_total_donations;

    -- 3. Per-person aggregated verified donors:
    --    Priority 1: registration_id (when available)
    --    Priority 2: normalized mobile (last 10 digits)
    --    Priority 3: donor_name fallback
    WITH eligible_donations AS (
      SELECT
        'DON-REG-' || r.id AS source_id,
        r.id AS raw_registration_id,
        r.full_name AS donor_name,
        r.mobile_number AS raw_mobile,
        r.batch_name,
        r.passing_year,
        r.donation_amount AS amount,
        'Reunion Registration Donation'::text AS purpose,
        COALESCE(r.payment_method, 'bkash') AS payment_method,
        COALESCE(r.registered_at::date, CURRENT_DATE) AS donation_date,
        false AS is_anonymous,
        r.registered_at AS created_at
      FROM public.registrations_2027 r
      WHERE r.payment_status = 'paid'
        AND COALESCE(r.gateway_environment, 'production') = 'production'
        AND COALESCE(r.donation_amount, 0) > 0
        AND NOT EXISTS (
          SELECT 1 FROM public.donations d
          WHERE d.id = 'DON-' || r.id AND lower(trim(COALESCE(d.payment_status, ''))) = 'paid'
        )
      UNION ALL
      SELECT
        d.id AS source_id,
        NULLIF(upper(trim(d.registration_id)), '') AS raw_registration_id,
        d.donor_name,
        d.mobile_number AS raw_mobile,
        d.batch_name,
        d.passing_year,
        d.amount,
        COALESCE(d.purpose, 'Reunion Patronage & Welfare Fund') AS purpose,
        COALESCE(d.payment_method, 'bkash') AS payment_method,
        COALESCE(d.donation_date, d.date, d.created_at::date, CURRENT_DATE) AS donation_date,
        COALESCE(d.is_anonymous, false) OR d.donor_name ILIKE '%Anonymous%' AS is_anonymous,
        d.created_at
      FROM public.donations d
      WHERE d.payment_status = 'paid'
        AND COALESCE(d.gateway_environment, 'production') = 'production'
        AND d.amount > 0
    ),
    keyed_donations AS (
      SELECT
        *,
        CASE
          WHEN raw_registration_id IS NOT NULL AND trim(raw_registration_id) <> ''
            THEN 'reg:' || upper(trim(raw_registration_id))
          WHEN length(regexp_replace(COALESCE(raw_mobile, ''), '\D', '', 'g')) >= 10
            THEN 'phone:' || right(regexp_replace(raw_mobile, '\D', '', 'g'), 10)
          ELSE 'name:' || lower(trim(COALESCE(donor_name, 'anonymous'))) || '_' || lower(trim(COALESCE(batch_name, '')))
        END AS person_key
      FROM eligible_donations
    ),
    aggregated_people AS (
      SELECT
        person_key,
        MIN(source_id) AS id,
        MAX(CASE WHEN NOT is_anonymous AND donor_name NOT ILIKE '%Anonymous%' THEN donor_name ELSE NULL END) AS clean_name,
        MAX(donor_name) AS fallback_name,
        BOOL_AND(is_anonymous) AS all_anonymous,
        MAX(raw_registration_id) AS reg_id,
        MAX(raw_mobile) AS any_mobile,
        MAX(batch_name) AS batch_name,
        MAX(passing_year) AS passing_year,
        SUM(amount) AS total_amount,
        COUNT(*)::int AS donation_count,
        MAX(purpose) AS purpose,
        MAX(payment_method) AS payment_method,
        MAX(donation_date)::text AS donation_date,
        MAX(created_at) AS created_at
      FROM keyed_donations
      GROUP BY person_key
    )
    SELECT
      COUNT(*)::int,
      COALESCE(
        (
          SELECT jsonb_agg(row_to_json(top_row))
          FROM (
            SELECT
              ap.id,
              CASE
                WHEN ap.all_anonymous THEN 'Anonymous Well-Wisher'
                ELSE COALESCE(ap.clean_name, ap.fallback_name)
              END AS donor_name,
              CASE
                WHEN ap.reg_id IS NOT NULL AND length(ap.reg_id) > 6
                  THEN substr(ap.reg_id, 1, length(ap.reg_id) - 4) || '****'
                ELSE ap.reg_id
              END AS masked_registration_id,
              CASE
                WHEN length(regexp_replace(COALESCE(ap.any_mobile, ''), '\D', '', 'g')) >= 10
                  THEN substr('0' || right(regexp_replace(ap.any_mobile, '\D', '', 'g'), 10), 1, 3) || '****' || right(regexp_replace(ap.any_mobile, '\D', '', 'g'), 4)
                ELSE NULL
              END AS masked_mobile,
              ap.batch_name,
              ap.passing_year,
              ap.total_amount AS amount,
              ap.donation_count,
              ap.purpose,
              ap.payment_method,
              ap.donation_date,
              ap.all_anonymous AS is_anonymous,
              ap.created_at
            FROM aggregated_people ap
            ORDER BY ap.total_amount DESC, ap.created_at ASC
            LIMIT 20
          ) top_row
        ),
        '[]'::jsonb
      )
    INTO v_donor_count, v_recent_donations
    FROM aggregated_people;

    -- 4. Expenses (preserved from existing transparency summary)
    SELECT COALESCE(SUM(amount), 0)
    INTO v_total_direct_expenses
    FROM public.expenses
    WHERE status = 'approved';

    SELECT COALESCE(SUM(se.amount), 0)
    INTO v_total_staff_approved_expenses
    FROM public.staff_expenses se
    WHERE se.status = 'APPROVED'
      AND NOT EXISTS (SELECT 1 FROM public.expenses e WHERE e.id = se.id);

    v_total_expenses := v_total_direct_expenses + v_total_staff_approved_expenses;
    v_remaining_balance := v_total_collected - v_total_expenses;

    SELECT COALESCE(jsonb_agg(cat_row), '[]'::jsonb)
    INTO v_categories
    FROM (
        SELECT
            c.id, c.name_en, c.name_bn, c.icon, c.color, c.budget_allocated,
            COALESCE((
                SELECT SUM(amount) FROM (
                    SELECT e.amount FROM public.expenses e WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                    UNION ALL
                    SELECT se.amount FROM public.staff_expenses se
                    WHERE se.status = 'APPROVED'
                      AND (
                        se.category ILIKE '%' || c.name_en || '%'
                        OR (c.id = 'cat-food' AND se.category ILIKE '%Food%')
                        OR (c.id = 'cat-stage' AND (se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%'))
                        OR (c.id = 'cat-souvenir' AND (se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%'))
                        OR (c.id = 'cat-security' AND (se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%'))
                        OR (c.id = 'cat-tshirt' AND se.category ILIKE '%Uniform%')
                        OR (c.id = 'cat-other' AND se.category ILIKE '%Supplies%')
                      )
                      AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
                ) combined_exp
            ), 0) AS total_spent,
            COALESCE((
                SELECT COUNT(*) FROM (
                    SELECT e.id FROM public.expenses e WHERE e.status = 'approved' AND (e.category_id = c.id OR e.category = c.name_en)
                    UNION ALL
                    SELECT se.id FROM public.staff_expenses se
                    WHERE se.status = 'APPROVED'
                      AND (
                        se.category ILIKE '%' || c.name_en || '%'
                        OR (c.id = 'cat-food' AND se.category ILIKE '%Food%')
                        OR (c.id = 'cat-stage' AND (se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%'))
                        OR (c.id = 'cat-souvenir' AND (se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%'))
                        OR (c.id = 'cat-security' AND (se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%'))
                        OR (c.id = 'cat-tshirt' AND se.category ILIKE '%Uniform%')
                        OR (c.id = 'cat-other' AND se.category ILIKE '%Supplies%')
                      )
                      AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
                ) combined_cnt
            ), 0) AS expense_count
        FROM public.expense_categories c
        ORDER BY c.display_order ASC
    ) cat_row;

    SELECT COALESCE(jsonb_agg(exp_row), '[]'::jsonb)
    INTO v_recent_expenses
    FROM (
        SELECT * FROM (
            SELECT e.id, e.category_id, e.category, e.amount, e.expense_date::text AS expense_date,
                   e.description, e.description_bn, e.vendor_name, e.responsible_person,
                   e.voucher_number, e.receipt_url, e.receipt_filename, e.status, e.created_at
            FROM public.expenses e WHERE e.status = 'approved'
            UNION ALL
            SELECT se.id,
                   CASE
                     WHEN se.category ILIKE '%Food%' THEN 'cat-food'
                     WHEN se.category ILIKE '%Stage%' OR se.category ILIKE '%Logistics%' THEN 'cat-stage'
                     WHEN se.category ILIKE '%Sound%' THEN 'cat-sound'
                     WHEN se.category ILIKE '%Photo%' THEN 'cat-photo'
                     WHEN se.category ILIKE '%Marketing%' THEN 'cat-marketing'
                     WHEN se.category ILIKE '%Sanitation%' OR se.category ILIKE '%Medical%' THEN 'cat-security'
                     WHEN se.category ILIKE '%Printing%' OR se.category ILIKE '%Souvenir%' THEN 'cat-souvenir'
                     WHEN se.category ILIKE '%Uniform%' THEN 'cat-tshirt'
                     ELSE 'cat-other'
                   END AS category_id,
                   se.category, se.amount, se.expense_date::text AS expense_date, se.description,
                   NULL::text AS description_bn, se.vendor_name, se.staff_name AS responsible_person,
                   se.id AS voucher_number, se.receipt_url, NULL::text AS receipt_filename,
                   'approved'::text AS status, se.created_at
            FROM public.staff_expenses se
            WHERE se.status = 'APPROVED'
              AND NOT EXISTS (SELECT 1 FROM public.expenses ex WHERE ex.id = se.id)
        ) all_exp
        ORDER BY created_at DESC
        LIMIT 15
    ) exp_row;

    RETURN jsonb_build_object(
        'total_collected', v_total_collected,
        'total_registration_fees', v_total_reg_fee,
        'total_donations', v_total_donations,
        'total_expenses', v_total_expenses,
        'remaining_balance', v_remaining_balance,
        'paid_student_count', v_paid_student_count,
        'donor_count', v_donor_count,
        'categories', v_categories,
        'recent_expenses', v_recent_expenses,
        'recent_donations', v_recent_donations,
        'updated_at', now()
    );
END;
$$;

NOTIFY pgrst, 'reload schema';
