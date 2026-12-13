-- ============================================================================
-- MIGRATION: 20270513020000_finance_rpcs_and_calculations.sql
-- PLSCF-2027 CENTRAL FINANCIAL MANAGEMENT, EXPENSE TRACKING & PUBLIC TRANSPARENCY
-- PHASE 3 (STEP 3/3): AUTHORITATIVE SQL CALCULATIONS, SYNC, WORKFLOW, SEARCH,
--                     DUPLICATE DETECTION & PUBLIC PROJECTION RPCS
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. INTERNAL HELPER: WRITE IMMUTABLE FINANCE AUDIT LOG
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_finance_write_audit(
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_action TEXT,
  p_previous_values JSONB,
  p_new_values JSONB,
  p_reason TEXT,
  p_actor_id UUID,
  p_actor_name TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.finance_audit_logs (
    entity_type,
    entity_id,
    action,
    previous_values,
    new_values,
    reason,
    performed_by,
    performed_by_name
  ) VALUES (
    p_entity_type,
    p_entity_id,
    p_action,
    p_previous_values,
    p_new_values,
    COALESCE(NULLIF(trim(p_reason), ''), p_action),
    p_actor_id,
    COALESCE(NULLIF(trim(p_actor_name), ''), 'Super Admin')
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_finance_write_audit(TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, UUID, TEXT) FROM PUBLIC, anon;

-- ----------------------------------------------------------------------------
-- 2. AUTHORITATIVE METRIC COMPUTATION ENGINE (READ-ONLY ON LIVE REG/DONATIONS)
-- ----------------------------------------------------------------------------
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

  -- DB raw totals
  v_db_reg_collection NUMERIC(14,2) := 0;
  v_db_reg_donations NUMERIC(14,2) := 0;
  v_db_standalone_donations NUMERIC(14,2) := 0;
  v_db_donation_collection NUMERIC(14,2) := 0;
  v_db_bank_settlement NUMERIC(14,2) := 0;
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

  -- Read-only verified live registrations (production only)
  SELECT
    COALESCE(SUM(COALESCE(registration_fee, 0)), 0),
    COALESCE(SUM(COALESCE(donation_amount, 0)), 0)
  INTO v_db_reg_collection, v_db_reg_donations
  FROM public.registrations_2027
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
    AND COALESCE(gateway_environment, 'production') = 'production'
    AND (
      COALESCE(is_manual_registration, false) = false
      OR lower(trim(COALESCE(financial_approval_status, 'approved'))) = 'approved'
    );

  -- Read-only verified standalone donations (production only)
  SELECT COALESCE(SUM(COALESCE(amount, 0)), 0)
  INTO v_db_standalone_donations
  FROM public.donations
  WHERE lower(trim(COALESCE(payment_status, ''))) = 'paid'
    AND (registration_id IS NULL OR trim(registration_id) = '')
    AND COALESCE(gateway_environment, 'production') = 'production';

  v_db_donation_collection := v_db_reg_donations + v_db_standalone_donations;

  -- Bank settlements
  SELECT COALESCE(SUM(amount), 0)
  INTO v_db_bank_settlement
  FROM public.finance_bank_settlements
  WHERE status = 'VERIFIED';

  -- Individual expense totals (each row counted exactly once)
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

  -- Linked reimbursements (never counted as a second expense)
  SELECT
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'BANK'), 0),
    COALESCE(SUM(reimbursement_amount) FILTER (WHERE status = 'PAID' AND payment_source = 'CASH'), 0)
  INTO v_db_reimbursements_paid, v_db_reimbursements_bank, v_db_reimbursements_cash
  FROM public.finance_reimbursements;

  -- Cash ledger entries
  SELECT
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type IN ('OPENING_BALANCE', 'CASH_RECEIVED')), 0),
    COALESCE(SUM(CASE WHEN transaction_type = 'CASH_ADJUSTMENT_ADD' THEN amount WHEN transaction_type = 'CASH_ADJUSTMENT_DEDUCT' THEN -amount ELSE 0 END) FILTER (WHERE status = 'VERIFIED'), 0),
    COALESCE(SUM(amount) FILTER (WHERE status = 'VERIFIED' AND transaction_type = 'CASH_EXPENSE'), 0)
  INTO v_db_cash_received, v_db_cash_adj_net, v_db_cash_ledger_expenses
  FROM public.finance_cash_transactions;

  -- Approved manual adjustments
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

  -- Resolve mode formula per metric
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

  v_pending_settlement := (v_eff_reg + v_eff_don) - v_eff_stl;
  v_outstanding_reimbursements := GREATEST(0, v_db_personal_advance_expenses - v_db_reimbursements_paid);

  -- Bank balance: Opening + Verified Bank Settlements + Approved Bank Adjustments - Approved Bank Expenses - Bank Reimbursements
  v_available_bank_balance :=
    COALESCE(v_sync.opening_bank_balance, 0)
    + v_eff_stl
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_bnk_add - v_adj_bnk_ded) END)
    - v_db_bank_expenses
    - v_db_reimbursements_bank;

  -- Cash balance: Opening + Cash Received + Cash Adjustments - Cash Expenses - Cash Reimbursements
  v_available_cash_balance :=
    COALESCE(v_sync.opening_cash_balance, 0)
    + v_db_cash_received
    + v_db_cash_adj_net
    + (CASE WHEN v_mode = 'AUTO_SYNC' THEN 0 ELSE (v_adj_csh_add - v_adj_csh_ded) END)
    - GREATEST(v_db_cash_expenses, v_db_cash_ledger_expenses)
    - v_db_reimbursements_cash;

  RETURN jsonb_build_object(
    'operatingMode', v_mode,
    'perMetricModes', v_per_metric,
    'totalRegistrationCollection', v_eff_reg,
    'totalDonationCollection', v_eff_don,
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

REVOKE ALL ON FUNCTION public.fn_finance_compute_metrics() FROM PUBLIC, anon;

-- ----------------------------------------------------------------------------
-- 3. SYNC NOW & ADMIN DASHBOARD RPC (SUPER ADMIN ONLY)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_sync_now(
  p_trigger_source TEXT DEFAULT 'MANUAL'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_t0 TIMESTAMPTZ := clock_timestamp();
  v_metrics JSONB;
  v_duration INTEGER;
  v_source TEXT := UPPER(COALESCE(NULLIF(trim(p_trigger_source), ''), 'MANUAL'));
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  IF v_source NOT IN ('MANUAL', 'AUTO_REFRESH', 'SYSTEM') THEN
    v_source := 'MANUAL';
  END IF;

  UPDATE public.finance_sync_settings
  SET last_sync_status = 'RUNNING'
  WHERE id = 'default';

  v_metrics := public.fn_finance_compute_metrics();
  v_duration := GREATEST(0, floor(extract(epoch FROM (clock_timestamp() - v_t0)) * 1000)::integer);

  UPDATE public.finance_sync_settings
  SET last_sync_at = NOW(),
      last_sync_status = 'SUCCESS',
      last_sync_error = NULL,
      last_synced_snapshot = v_metrics,
      updated_by = v_actor.admin_id,
      updated_by_name = v_actor.admin_name
  WHERE id = 'default';

  INSERT INTO public.finance_sync_logs (
    trigger_source, status, metrics_snapshot, duration_ms, triggered_by, triggered_by_name
  ) VALUES (
    v_source, 'SUCCESS', v_metrics, v_duration, v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'metrics', v_metrics, 'durationMs', v_duration);
EXCEPTION WHEN OTHERS THEN
  UPDATE public.finance_sync_settings
  SET last_sync_status = 'ERROR',
      last_sync_error = SQLERRM
  WHERE id = 'default';

  INSERT INTO public.finance_sync_logs (
    trigger_source, status, error_details, triggered_by, triggered_by_name
  ) VALUES (
    v_source, 'ERROR', SQLERRM, COALESCE(v_actor.admin_id, auth.uid()), COALESCE(v_actor.admin_name, 'Super Admin')
  );

  RETURN jsonb_build_object('success', false, 'error', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_sync_now(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_sync_now(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_get_admin_dashboard()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_metrics JSONB;
  v_categories JSONB;
  v_weekly_settlements JSONB;
  v_monthly_expenses JSONB;
  v_recent_expenses JSONB;
  v_pending_approvals JSONB;
  v_sync_settings JSONB;
  v_pub_settings JSONB;
  v_layout JSONB;
  v_mode TEXT;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  v_metrics := public.fn_finance_compute_metrics();
  v_mode := COALESCE(v_metrics->>'operatingMode', 'HYBRID');

  -- Category & subcategory breakdown with DB + approved adjustments
  SELECT COALESCE(jsonb_agg(cat_obj ORDER BY (cat_obj->>'sortOrder')::int), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'nameEn', c.name_en,
      'nameBn', c.name_bn,
      'icon', c.icon,
      'color', c.color,
      'budgetAllocated', c.budget_allocated,
      'sortOrder', c.sort_order,
      'status', c.status,
      'homepageVisible', c.homepage_visible,
      'dbSpent', COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0),
      'adjAdd', COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION'), 0),
      'adjDed', COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION'), 0),
      'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0),
      'subcategories', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', s.id,
          'categoryId', s.category_id,
          'slug', s.slug,
          'nameEn', s.name_en,
          'nameBn', s.name_bn,
          'sortOrder', s.sort_order,
          'status', s.status,
          'homepageVisible', s.homepage_visible,
          'dbSpent', COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED'), 0),
          'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED'), 0)
        ) ORDER BY s.sort_order ASC)
        FROM public.finance_expense_subcategories s
        WHERE s.category_id = c.id
      ), '[]'::jsonb)
    ) AS cat_obj
    FROM public.finance_expense_categories c
  ) t;

  -- Weekly bank settlements (last 12 weeks)
  SELECT COALESCE(jsonb_agg(row_to_json(w)), '[]'::jsonb)
  INTO v_weekly_settlements
  FROM (
    SELECT
      to_char(date_trunc('week', settlement_date), 'YYYY-MM-DD') AS week_start,
      COALESCE(SUM(amount), 0) AS total_settled,
      COUNT(*) AS settlement_count
    FROM public.finance_bank_settlements
    WHERE status = 'VERIFIED'
    GROUP BY date_trunc('week', settlement_date)
    ORDER BY date_trunc('week', settlement_date) DESC
    LIMIT 12
  ) w;

  -- Monthly expense trend (last 12 months)
  SELECT COALESCE(jsonb_agg(row_to_json(m)), '[]'::jsonb)
  INTO v_monthly_expenses
  FROM (
    SELECT
      to_char(date_trunc('month', expense_date), 'YYYY-MM') AS month_key,
      COALESCE(SUM(amount), 0) AS total_spent,
      COUNT(*) AS tx_count
    FROM public.finance_expenses
    WHERE status = 'APPROVED'
    GROUP BY date_trunc('month', expense_date)
    ORDER BY date_trunc('month', expense_date) DESC
    LIMIT 12
  ) m;

  -- Recent 10 transactions
  SELECT COALESCE(jsonb_agg(row_to_json(re)), '[]'::jsonb)
  INTO v_recent_expenses
  FROM (
    SELECT
      e.id, e.expense_code, e.title, e.amount, e.expense_date, e.expense_time,
      e.responsible_name, e.payment_source, e.status, e.receipt_missing,
      c.name_en AS category_name_en, c.name_bn AS category_name_bn, c.color AS category_color,
      (SELECT COUNT(*) FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true) AS doc_count
    FROM public.finance_expenses e
    JOIN public.finance_expense_categories c ON c.id = e.category_id
    ORDER BY e.created_at DESC
    LIMIT 10
  ) re;

  -- Pending verification/approval queue
  SELECT COALESCE(jsonb_agg(row_to_json(pa)), '[]'::jsonb)
  INTO v_pending_approvals
  FROM (
    SELECT
      e.id, e.expense_code, e.title, e.amount, e.expense_date, e.responsible_name,
      e.status, e.receipt_missing, c.name_en AS category_name_en,
      (SELECT COUNT(*) FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true) AS doc_count
    FROM public.finance_expenses e
    JOIN public.finance_expense_categories c ON c.id = e.category_id
    WHERE e.status IN ('SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED')
    ORDER BY e.created_at ASC
    LIMIT 20
  ) pa;

  SELECT to_jsonb(s) INTO v_sync_settings FROM public.finance_sync_settings s WHERE s.id = 'default';
  SELECT to_jsonb(p) INTO v_pub_settings FROM public.finance_publication_settings p WHERE p.id = 'default';
  SELECT to_jsonb(l) INTO v_layout FROM public.finance_homepage_layouts l WHERE l.id = 'default';

  RETURN jsonb_build_object(
    'metrics', v_metrics,
    'categories', v_categories,
    'weeklySettlements', v_weekly_settlements,
    'monthlyExpenses', v_monthly_expenses,
    'recentExpenses', v_recent_expenses,
    'pendingApprovals', v_pending_approvals,
    'syncSettings', v_sync_settings,
    'publicationSettings', v_pub_settings,
    'homepageLayout', v_layout
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_get_admin_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_get_admin_dashboard() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. DUPLICATE EXPENSE CHECKER (WARNING ONLY — NEVER AUTO-MERGES)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_check_duplicates(
  p_amount NUMERIC,
  p_expense_date DATE,
  p_category_id UUID,
  p_responsible_name TEXT,
  p_responsible_mobile TEXT,
  p_title TEXT,
  p_exclude_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_matches JSONB;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT COALESCE(jsonb_agg(row_to_json(m)), '[]'::jsonb)
  INTO v_matches
  FROM (
    SELECT
      e.id,
      e.expense_code,
      e.title,
      e.amount,
      e.expense_date,
      e.expense_time,
      e.responsible_name,
      e.responsible_mobile,
      e.vendor_name,
      e.status
    FROM public.finance_expenses e
    WHERE (p_exclude_id IS NULL OR e.id <> p_exclude_id)
      AND e.status NOT IN ('REJECTED', 'VOIDED')
      AND e.amount = p_amount
      AND e.expense_date = p_expense_date
      AND e.category_id = p_category_id
      AND (
        lower(trim(e.responsible_mobile)) = lower(trim(COALESCE(p_responsible_mobile, '')))
        OR lower(trim(e.responsible_name)) = lower(trim(COALESCE(p_responsible_name, '')))
      )
      AND (
        COALESCE(trim(p_title), '') = ''
        OR similarity(lower(e.title), lower(p_title)) >= 0.25
        OR lower(e.title) LIKE '%' || lower(left(trim(p_title), 12)) || '%'
      )
    ORDER BY e.created_at DESC
    LIMIT 5
  ) m;

  RETURN jsonb_build_object('hasPossibleDuplicates', jsonb_array_length(v_matches) > 0, 'matches', v_matches);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_check_duplicates(NUMERIC, DATE, UUID, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_check_duplicates(NUMERIC, DATE, UUID, TEXT, TEXT, TEXT, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. SAVE / CREATE / EDIT INDIVIDUAL EXPENSE & STATUS TRANSITION RPCS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_save_expense(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_id UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_prev RECORD;
  v_saved RECORD;
  v_target_status TEXT := UPPER(COALESCE(NULLIF(trim(p_payload->>'status'), ''), 'SUBMITTED'));
  v_reason TEXT := COALESCE(NULLIF(trim(p_payload->>'auditReason'), ''), 'Expense saved by Super Admin');
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_id IS NULL THEN
    IF v_target_status NOT IN ('DRAFT', 'SUBMITTED') THEN
      v_target_status := 'SUBMITTED';
    END IF;

    INSERT INTO public.finance_expenses (
      category_id, subcategory_id, title, title_bn, description, description_bn,
      amount, expense_date, expense_time,
      responsible_name, responsible_mobile, committee_team, role_responsibility,
      purchased_item, purchased_for, purchased_where, vendor_name, location,
      payment_source, payment_method, transaction_reference, payment_date,
      additional_notes, receipt_missing, missing_receipt_reason, alternative_evidence, verification_notes,
      status, public_visibility, show_responsible_person, show_vendor,
      duplicate_warning_acknowledged, duplicate_review_note, duplicate_of_expense_id,
      created_by, created_by_name
    ) VALUES (
      (p_payload->>'categoryId')::uuid,
      NULLIF(p_payload->>'subcategoryId', '')::uuid,
      trim(p_payload->>'title'),
      NULLIF(trim(p_payload->>'titleBn'), ''),
      trim(p_payload->>'description'),
      NULLIF(trim(p_payload->>'descriptionBn'), ''),
      (p_payload->>'amount')::numeric,
      (p_payload->>'expenseDate')::date,
      (p_payload->>'expenseTime')::time,
      trim(p_payload->>'responsibleName'),
      trim(p_payload->>'responsibleMobile'),
      NULLIF(trim(p_payload->>'committeeTeam'), ''),
      NULLIF(trim(p_payload->>'roleResponsibility'), ''),
      trim(p_payload->>'purchasedItem'),
      trim(p_payload->>'purchasedFor'),
      trim(p_payload->>'purchasedWhere'),
      trim(p_payload->>'vendorName'),
      trim(p_payload->>'location'),
      UPPER(trim(p_payload->>'paymentSource')),
      UPPER(trim(p_payload->>'paymentMethod')),
      NULLIF(trim(p_payload->>'transactionReference'), ''),
      COALESCE(NULLIF(p_payload->>'paymentDate', '')::date, (p_payload->>'expenseDate')::date),
      NULLIF(trim(p_payload->>'additionalNotes'), ''),
      COALESCE((p_payload->>'receiptMissing')::boolean, false),
      NULLIF(trim(p_payload->>'missingReceiptReason'), ''),
      NULLIF(trim(p_payload->>'alternativeEvidence'), ''),
      NULLIF(trim(p_payload->>'verificationNotes'), ''),
      v_target_status,
      COALESCE((p_payload->>'publicVisibility')::boolean, false),
      COALESCE((p_payload->>'showResponsiblePerson')::boolean, false),
      COALESCE((p_payload->>'showVendor')::boolean, true),
      COALESCE((p_payload->>'duplicateWarningAcknowledged')::boolean, false),
      NULLIF(trim(p_payload->>'duplicateReviewNote'), ''),
      NULLIF(p_payload->>'duplicateOfExpenseId', '')::uuid,
      v_actor.admin_id,
      v_actor.admin_name
    )
    RETURNING * INTO v_saved;

    INSERT INTO public.finance_approval_history (
      expense_id, previous_status, new_status, decision, reason, reviewer_id, reviewer_name
    ) VALUES (
      v_saved.id, 'NEW', v_saved.status, 'CREATED', v_reason, v_actor.admin_id, v_actor.admin_name
    );

    PERFORM public.fn_finance_write_audit(
      'EXPENSE', v_saved.id::text, 'EXPENSE_CREATED', NULL, to_jsonb(v_saved), v_reason, v_actor.admin_id, v_actor.admin_name
    );
  ELSE
    SELECT * INTO v_prev FROM public.finance_expenses WHERE id = v_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Expense record not found.' USING ERRCODE = 'P0002';
    END IF;
    IF v_prev.status = 'VOIDED' THEN
      RAISE EXCEPTION 'Voided expenses cannot be edited.' USING ERRCODE = '22023';
    END IF;

    UPDATE public.finance_expenses
    SET
      category_id = COALESCE(NULLIF(p_payload->>'categoryId', '')::uuid, category_id),
      subcategory_id = CASE WHEN p_payload ? 'subcategoryId' THEN NULLIF(p_payload->>'subcategoryId', '')::uuid ELSE subcategory_id END,
      title = COALESCE(NULLIF(trim(p_payload->>'title'), ''), title),
      title_bn = CASE WHEN p_payload ? 'titleBn' THEN NULLIF(trim(p_payload->>'titleBn'), '') ELSE title_bn END,
      description = COALESCE(NULLIF(trim(p_payload->>'description'), ''), description),
      description_bn = CASE WHEN p_payload ? 'descriptionBn' THEN NULLIF(trim(p_payload->>'descriptionBn'), '') ELSE description_bn END,
      amount = COALESCE(NULLIF(p_payload->>'amount', '')::numeric, amount),
      expense_date = COALESCE(NULLIF(p_payload->>'expenseDate', '')::date, expense_date),
      expense_time = COALESCE(NULLIF(p_payload->>'expenseTime', '')::time, expense_time),
      responsible_name = COALESCE(NULLIF(trim(p_payload->>'responsibleName'), ''), responsible_name),
      responsible_mobile = COALESCE(NULLIF(trim(p_payload->>'responsibleMobile'), ''), responsible_mobile),
      committee_team = CASE WHEN p_payload ? 'committeeTeam' THEN NULLIF(trim(p_payload->>'committeeTeam'), '') ELSE committee_team END,
      role_responsibility = CASE WHEN p_payload ? 'roleResponsibility' THEN NULLIF(trim(p_payload->>'roleResponsibility'), '') ELSE role_responsibility END,
      purchased_item = COALESCE(NULLIF(trim(p_payload->>'purchasedItem'), ''), purchased_item),
      purchased_for = COALESCE(NULLIF(trim(p_payload->>'purchasedFor'), ''), purchased_for),
      purchased_where = COALESCE(NULLIF(trim(p_payload->>'purchasedWhere'), ''), purchased_where),
      vendor_name = COALESCE(NULLIF(trim(p_payload->>'vendorName'), ''), vendor_name),
      location = COALESCE(NULLIF(trim(p_payload->>'location'), ''), location),
      payment_source = COALESCE(NULLIF(UPPER(trim(p_payload->>'paymentSource')), ''), payment_source),
      payment_method = COALESCE(NULLIF(UPPER(trim(p_payload->>'paymentMethod')), ''), payment_method),
      transaction_reference = CASE WHEN p_payload ? 'transactionReference' THEN NULLIF(trim(p_payload->>'transactionReference'), '') ELSE transaction_reference END,
      payment_date = COALESCE(NULLIF(p_payload->>'paymentDate', '')::date, payment_date),
      additional_notes = CASE WHEN p_payload ? 'additionalNotes' THEN NULLIF(trim(p_payload->>'additionalNotes'), '') ELSE additional_notes END,
      receipt_missing = COALESCE((p_payload->>'receiptMissing')::boolean, receipt_missing),
      missing_receipt_reason = CASE WHEN p_payload ? 'missingReceiptReason' THEN NULLIF(trim(p_payload->>'missingReceiptReason'), '') ELSE missing_receipt_reason END,
      alternative_evidence = CASE WHEN p_payload ? 'alternativeEvidence' THEN NULLIF(trim(p_payload->>'alternativeEvidence'), '') ELSE alternative_evidence END,
      verification_notes = CASE WHEN p_payload ? 'verificationNotes' THEN NULLIF(trim(p_payload->>'verificationNotes'), '') ELSE verification_notes END,
      public_visibility = COALESCE((p_payload->>'publicVisibility')::boolean, public_visibility),
      show_responsible_person = COALESCE((p_payload->>'showResponsiblePerson')::boolean, show_responsible_person),
      show_vendor = COALESCE((p_payload->>'showVendor')::boolean, show_vendor)
    WHERE id = v_id
    RETURNING * INTO v_saved;

    PERFORM public.fn_finance_write_audit(
      'EXPENSE', v_saved.id::text, 'EXPENSE_EDITED', to_jsonb(v_prev), to_jsonb(v_saved), v_reason, v_actor.admin_id, v_actor.admin_name
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'expense', to_jsonb(v_saved));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_save_expense(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_save_expense(JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_transition_expense(
  p_expense_id UUID,
  p_new_status TEXT,
  p_reason TEXT,
  p_verification_notes TEXT DEFAULT NULL,
  p_public_visibility BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_exp RECORD;
  v_next TEXT := UPPER(trim(COALESCE(p_new_status, '')));
  v_doc_count INTEGER := 0;
  v_allowed BOOLEAN := false;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT * INTO v_exp FROM public.finance_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Expense not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Documented state transition rules
  v_allowed := CASE v_exp.status
    WHEN 'DRAFT' THEN v_next IN ('SUBMITTED', 'VOIDED')
    WHEN 'SUBMITTED' THEN v_next IN ('PENDING_VERIFICATION', 'REJECTED', 'VOIDED')
    WHEN 'PENDING_VERIFICATION' THEN v_next IN ('VERIFIED', 'REJECTED', 'VOIDED')
    WHEN 'VERIFIED' THEN v_next IN ('APPROVED', 'REJECTED', 'VOIDED')
    WHEN 'APPROVED' THEN v_next IN ('VOIDED')
    WHEN 'REJECTED' THEN v_next IN ('DRAFT', 'VOIDED')
    ELSE false
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Invalid status transition from % to %.', v_exp.status, v_next
      USING ERRCODE = '22023';
  END IF;

  IF v_next IN ('REJECTED', 'VOIDED') AND length(trim(COALESCE(p_reason, ''))) < 5 THEN
    RAISE EXCEPTION 'A verifiable reason (at least 5 characters) is mandatory when marking an expense %.', v_next
      USING ERRCODE = '22023';
  END IF;

  SELECT COUNT(*) INTO v_doc_count
  FROM public.finance_expense_documents
  WHERE expense_id = p_expense_id AND is_current = true;

  -- Never treat missing receipt as verified without explicit missing-receipt justification
  IF v_next IN ('VERIFIED', 'APPROVED') AND v_doc_count = 0 AND v_exp.receipt_missing = false THEN
    RAISE EXCEPTION 'Cannot mark expense % without at least one uploaded document or an explicit Missing Receipt declaration.', v_next
      USING ERRCODE = '22023';
  END IF;

  UPDATE public.finance_expenses
  SET
    status = v_next,
    verification_notes = COALESCE(NULLIF(trim(p_verification_notes), ''), verification_notes),
    public_visibility = COALESCE(p_public_visibility, public_visibility),
    verified_by = CASE WHEN v_next = 'VERIFIED' THEN v_actor.admin_id ELSE verified_by END,
    verified_by_name = CASE WHEN v_next = 'VERIFIED' THEN v_actor.admin_name ELSE verified_by_name END,
    verified_at = CASE WHEN v_next = 'VERIFIED' THEN NOW() ELSE verified_at END,
    approved_by = CASE WHEN v_next = 'APPROVED' THEN v_actor.admin_id ELSE approved_by END,
    approved_by_name = CASE WHEN v_next = 'APPROVED' THEN v_actor.admin_name ELSE approved_by_name END,
    approved_at = CASE WHEN v_next = 'APPROVED' THEN NOW() ELSE approved_at END
  WHERE id = p_expense_id;

  -- Sync linked cash ledger on APPROVED or VOIDED of a CASH expense
  IF v_exp.payment_source = 'CASH' AND v_next = 'APPROVED' THEN
    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, linked_expense_id, reference_no, description, created_by, created_by_name
    ) VALUES (
      'CASH_EXPENSE', v_exp.amount, v_exp.payment_date, v_exp.id, v_exp.expense_code,
      'Approved cash expense: ' || v_exp.title, v_actor.admin_id, v_actor.admin_name
    );
  ELSIF v_exp.payment_source = 'CASH' AND v_next = 'VOIDED' AND v_exp.status = 'APPROVED' THEN
    UPDATE public.finance_cash_transactions
    SET status = 'VOIDED'
    WHERE linked_expense_id = v_exp.id AND transaction_type = 'CASH_EXPENSE';
  END IF;

  INSERT INTO public.finance_approval_history (
    expense_id, previous_status, new_status, decision, reason, reviewer_id, reviewer_name
  ) VALUES (
    p_expense_id, v_exp.status, v_next, v_next, COALESCE(NULLIF(trim(p_reason), ''), v_next), v_actor.admin_id, v_actor.admin_name
  );

  PERFORM public.fn_finance_write_audit(
    'EXPENSE',
    p_expense_id::text,
    CASE v_next WHEN 'APPROVED' THEN 'EXPENSE_APPROVED' WHEN 'REJECTED' THEN 'EXPENSE_REJECTED' WHEN 'VOIDED' THEN 'EXPENSE_VOIDED' ELSE 'EXPENSE_STATUS_' || v_next END,
    jsonb_build_object('status', v_exp.status),
    jsonb_build_object('status', v_next, 'verificationNotes', p_verification_notes),
    COALESCE(NULLIF(trim(p_reason), ''), v_next),
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'previousStatus', v_exp.status, 'newStatus', v_next);
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_transition_expense(UUID, TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_transition_expense(UUID, TEXT, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. SERVER-SIDE SEARCH & PAGINATION RPC (OPTIMIZED FOR 10,000+ RECORDS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_search_expenses(
  p_filters JSONB DEFAULT '{}'::jsonb,
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 20
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_page INTEGER := GREATEST(1, COALESCE(p_page, 1));
  v_size INTEGER := LEAST(100, GREATEST(5, COALESCE(p_page_size, 20)));
  v_offset INTEGER := (v_page - 1) * v_size;
  v_q TEXT := NULLIF(trim(COALESCE(p_filters->>'query', '')), '');
  v_cat UUID := NULLIF(p_filters->>'categoryId', '')::uuid;
  v_subcat UUID := NULLIF(p_filters->>'subcategoryId', '')::uuid;
  v_status TEXT := NULLIF(UPPER(trim(COALESCE(p_filters->>'status', ''))), '');
  v_pay_method TEXT := NULLIF(UPPER(trim(COALESCE(p_filters->>'paymentMethod', ''))), '');
  v_pay_source TEXT := NULLIF(UPPER(trim(COALESCE(p_filters->>'paymentSource', ''))), '');
  v_receipt_status TEXT := NULLIF(UPPER(trim(COALESCE(p_filters->>'receiptStatus', ''))), '');
  v_date_from DATE := NULLIF(p_filters->>'dateFrom', '')::date;
  v_date_to DATE := NULLIF(p_filters->>'dateTo', '')::date;
  v_resp_person TEXT := NULLIF(trim(COALESCE(p_filters->>'responsiblePerson', '')), '');
  v_total BIGINT := 0;
  v_items JSONB;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT COUNT(*)
  INTO v_total
  FROM public.finance_expenses e
  JOIN public.finance_expense_categories c ON c.id = e.category_id
  LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
  WHERE (v_cat IS NULL OR e.category_id = v_cat)
    AND (v_subcat IS NULL OR e.subcategory_id = v_subcat)
    AND (v_status IS NULL OR v_status = 'ALL' OR e.status = v_status)
    AND (v_pay_method IS NULL OR v_pay_method = 'ALL' OR e.payment_method = v_pay_method)
    AND (v_pay_source IS NULL OR v_pay_source = 'ALL' OR e.payment_source = v_pay_source)
    AND (v_date_from IS NULL OR e.expense_date >= v_date_from)
    AND (v_date_to IS NULL OR e.expense_date <= v_date_to)
    AND (v_resp_person IS NULL OR e.responsible_name ILIKE '%' || v_resp_person || '%' OR e.responsible_mobile ILIKE '%' || v_resp_person || '%')
    AND (
      v_receipt_status IS NULL OR v_receipt_status = 'ALL'
      OR (v_receipt_status = 'MISSING_RECEIPT' AND e.receipt_missing = true)
      OR (v_receipt_status = 'HAS_RECEIPT' AND e.receipt_missing = false AND EXISTS (SELECT 1 FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true))
      OR (v_receipt_status = 'NO_DOCUMENT' AND e.receipt_missing = false AND NOT EXISTS (SELECT 1 FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true))
    )
    AND (
      v_q IS NULL
      OR e.expense_code ILIKE '%' || v_q || '%'
      OR e.title ILIKE '%' || v_q || '%'
      OR e.description ILIKE '%' || v_q || '%'
      OR e.responsible_name ILIKE '%' || v_q || '%'
      OR e.vendor_name ILIKE '%' || v_q || '%'
      OR COALESCE(e.transaction_reference, '') ILIKE '%' || v_q || '%'
      OR c.name_en ILIKE '%' || v_q || '%'
      OR COALESCE(s.name_en, '') ILIKE '%' || v_q || '%'
      OR e.expense_date::text = v_q
      OR EXISTS (
        SELECT 1 FROM public.finance_expense_documents d
        WHERE d.expense_id = e.id AND d.is_current = true AND COALESCE(d.receipt_number, '') ILIKE '%' || v_q || '%'
      )
    );

  SELECT COALESCE(jsonb_agg(row_to_json(rows)), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      e.*,
      c.name_en AS category_name_en,
      c.name_bn AS category_name_bn,
      c.color AS category_color,
      s.name_en AS subcategory_name_en,
      s.name_bn AS subcategory_name_bn,
      (SELECT COUNT(*) FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true) AS doc_count,
      (SELECT COALESCE(SUM(r.reimbursement_amount), 0) FROM public.finance_reimbursements r WHERE r.expense_id = e.id AND r.status = 'PAID') AS reimbursed_amount
    FROM public.finance_expenses e
    JOIN public.finance_expense_categories c ON c.id = e.category_id
    LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
    WHERE (v_cat IS NULL OR e.category_id = v_cat)
      AND (v_subcat IS NULL OR e.subcategory_id = v_subcat)
      AND (v_status IS NULL OR v_status = 'ALL' OR e.status = v_status)
      AND (v_pay_method IS NULL OR v_pay_method = 'ALL' OR e.payment_method = v_pay_method)
      AND (v_pay_source IS NULL OR v_pay_source = 'ALL' OR e.payment_source = v_pay_source)
      AND (v_date_from IS NULL OR e.expense_date >= v_date_from)
      AND (v_date_to IS NULL OR e.expense_date <= v_date_to)
      AND (v_resp_person IS NULL OR e.responsible_name ILIKE '%' || v_resp_person || '%' OR e.responsible_mobile ILIKE '%' || v_resp_person || '%')
      AND (
        v_receipt_status IS NULL OR v_receipt_status = 'ALL'
        OR (v_receipt_status = 'MISSING_RECEIPT' AND e.receipt_missing = true)
        OR (v_receipt_status = 'HAS_RECEIPT' AND e.receipt_missing = false AND EXISTS (SELECT 1 FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true))
        OR (v_receipt_status = 'NO_DOCUMENT' AND e.receipt_missing = false AND NOT EXISTS (SELECT 1 FROM public.finance_expense_documents d WHERE d.expense_id = e.id AND d.is_current = true))
      )
      AND (
        v_q IS NULL
        OR e.expense_code ILIKE '%' || v_q || '%'
        OR e.title ILIKE '%' || v_q || '%'
        OR e.description ILIKE '%' || v_q || '%'
        OR e.responsible_name ILIKE '%' || v_q || '%'
        OR e.vendor_name ILIKE '%' || v_q || '%'
        OR COALESCE(e.transaction_reference, '') ILIKE '%' || v_q || '%'
        OR c.name_en ILIKE '%' || v_q || '%'
        OR COALESCE(s.name_en, '') ILIKE '%' || v_q || '%'
        OR e.expense_date::text = v_q
        OR EXISTS (
          SELECT 1 FROM public.finance_expense_documents d
          WHERE d.expense_id = e.id AND d.is_current = true AND COALESCE(d.receipt_number, '') ILIKE '%' || v_q || '%'
        )
      )
    ORDER BY e.expense_date DESC, e.created_at DESC
    LIMIT v_size OFFSET v_offset
  ) rows;

  RETURN jsonb_build_object(
    'items', v_items,
    'totalCount', v_total,
    'page', v_page,
    'pageSize', v_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_search_expenses(JSONB, INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_search_expenses(JSONB, INTEGER, INTEGER) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. REIMBURSEMENTS, ADJUSTMENTS, CATEGORIES & GOVERNANCE CONFIG RPCS
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_record_reimbursement(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_reimb RECORD;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  INSERT INTO public.finance_reimbursements (
    expense_id, person_name, person_mobile, reimbursement_amount,
    payment_source, payment_method, transaction_reference, reimbursement_date,
    proof_bucket, proof_storage_path, notes, status, created_by, created_by_name
  ) VALUES (
    (p_payload->>'expenseId')::uuid,
    trim(p_payload->>'personName'),
    NULLIF(trim(p_payload->>'personMobile'), ''),
    (p_payload->>'reimbursementAmount')::numeric,
    UPPER(trim(p_payload->>'paymentSource')),
    UPPER(trim(p_payload->>'paymentMethod')),
    NULLIF(trim(p_payload->>'transactionReference'), ''),
    COALESCE(NULLIF(p_payload->>'reimbursementDate', '')::date, CURRENT_DATE),
    NULLIF(trim(p_payload->>'proofBucket'), ''),
    NULLIF(trim(p_payload->>'proofStoragePath'), ''),
    NULLIF(trim(p_payload->>'notes'), ''),
    'PAID',
    v_actor.admin_id,
    v_actor.admin_name
  )
  RETURNING * INTO v_reimb;

  IF v_reimb.payment_source = 'CASH' THEN
    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, linked_expense_id, linked_reimbursement_id,
      reference_no, description, created_by, created_by_name
    ) VALUES (
      'CASH_REIMBURSEMENT', v_reimb.reimbursement_amount, v_reimb.reimbursement_date,
      v_reimb.expense_id, v_reimb.id, v_reimb.reimbursement_code,
      'Cash reimbursement to ' || v_reimb.person_name, v_actor.admin_id, v_actor.admin_name
    );
  END IF;

  PERFORM public.fn_finance_write_audit(
    'REIMBURSEMENT', v_reimb.id::text, 'REIMBURSEMENT_PAID', NULL, to_jsonb(v_reimb),
    COALESCE(NULLIF(trim(p_payload->>'notes'), ''), 'Personal advance reimbursed'),
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'reimbursement', to_jsonb(v_reimb));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_record_reimbursement(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_record_reimbursement(JSONB) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_finance_update_governance_config(
  p_payload JSONB,
  p_action_type TEXT DEFAULT 'DRAFT_SAVED'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev_pub JSONB;
  v_prev_layout JSONB;
  v_prev_sync JSONB;
  v_new_pub JSONB;
  v_new_layout JSONB;
  v_new_sync JSONB;
  v_pub_status TEXT := UPPER(COALESCE(NULLIF(trim(p_action_type), ''), 'DRAFT_SAVED'));
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF v_pub_status NOT IN ('DRAFT_SAVED', 'PUBLISHED', 'UNPUBLISHED', 'SCHEDULE_UPDATED', 'LAYOUT_UPDATED') THEN
    v_pub_status := 'DRAFT_SAVED';
  END IF;

  SELECT to_jsonb(p) INTO v_prev_pub FROM public.finance_publication_settings p WHERE id = 'default';
  SELECT to_jsonb(l) INTO v_prev_layout FROM public.finance_homepage_layouts l WHERE id = 'default';
  SELECT to_jsonb(s) INTO v_prev_sync FROM public.finance_sync_settings s WHERE id = 'default';

  IF p_payload ? 'syncSettings' THEN
    UPDATE public.finance_sync_settings
    SET
      operating_mode = COALESCE(NULLIF(p_payload->'syncSettings'->>'operatingMode', ''), operating_mode),
      per_metric_modes = COALESCE(p_payload->'syncSettings'->'perMetricModes', per_metric_modes),
      auto_refresh_enabled = COALESCE((p_payload->'syncSettings'->>'autoRefreshEnabled')::boolean, auto_refresh_enabled),
      auto_refresh_interval_sec = COALESCE((p_payload->'syncSettings'->>'autoRefreshIntervalSec')::integer, auto_refresh_interval_sec),
      opening_bank_balance = COALESCE((p_payload->'syncSettings'->>'openingBankBalance')::numeric, opening_bank_balance),
      opening_cash_balance = COALESCE((p_payload->'syncSettings'->>'openingCashBalance')::numeric, opening_cash_balance),
      updated_by = v_actor.admin_id,
      updated_by_name = v_actor.admin_name
    WHERE id = 'default';
  END IF;

  IF p_payload ? 'publicationSettings' THEN
    UPDATE public.finance_publication_settings
    SET
      is_enabled = COALESCE((p_payload->'publicationSettings'->>'isEnabled')::boolean, is_enabled),
      is_published = COALESCE((p_payload->'publicationSettings'->>'isPublished')::boolean, is_published),
      visibility_toggles = COALESCE(p_payload->'publicationSettings'->'visibilityToggles', visibility_toggles),
      homepage_position = COALESCE(NULLIF(p_payload->'publicationSettings'->>'homepagePosition', ''), homepage_position),
      publish_start_at_dhaka = CASE WHEN (p_payload->'publicationSettings') ? 'publishStartAtDhaka' THEN NULLIF(trim(p_payload->'publicationSettings'->>'publishStartAtDhaka'), '') ELSE publish_start_at_dhaka END,
      unpublish_at_dhaka = CASE WHEN (p_payload->'publicationSettings') ? 'unpublishAtDhaka' THEN NULLIF(trim(p_payload->'publicationSettings'->>'unpublishAtDhaka'), '') ELSE unpublish_at_dhaka END,
      published_at = CASE WHEN v_pub_status = 'PUBLISHED' THEN NOW() ELSE published_at END,
      published_by = CASE WHEN v_pub_status = 'PUBLISHED' THEN v_actor.admin_id ELSE published_by END,
      published_by_name = CASE WHEN v_pub_status = 'PUBLISHED' THEN v_actor.admin_name ELSE published_by_name END,
      updated_by = v_actor.admin_id,
      updated_by_name = v_actor.admin_name
    WHERE id = 'default';
  END IF;

  IF p_payload ? 'homepageLayout' THEN
    UPDATE public.finance_homepage_layouts
    SET
      width_mode = COALESCE(NULLIF(p_payload->'homepageLayout'->>'widthMode', ''), width_mode),
      alignment = COALESCE(NULLIF(p_payload->'homepageLayout'->>'alignment', ''), alignment),
      density = COALESCE(NULLIF(p_payload->'homepageLayout'->>'density', ''), density),
      section_order = COALESCE(p_payload->'homepageLayout'->'sectionOrder', section_order),
      component_order = COALESCE(p_payload->'homepageLayout'->'componentOrder', component_order),
      updated_by = v_actor.admin_id,
      updated_by_name = v_actor.admin_name
    WHERE id = 'default';
  END IF;

  SELECT to_jsonb(p) INTO v_new_pub FROM public.finance_publication_settings p WHERE id = 'default';
  SELECT to_jsonb(l) INTO v_new_layout FROM public.finance_homepage_layouts l WHERE id = 'default';
  SELECT to_jsonb(s) INTO v_new_sync FROM public.finance_sync_settings s WHERE id = 'default';

  INSERT INTO public.finance_publication_history (
    previous_config, new_config, publication_status, changed_by, changed_by_name
  ) VALUES (
    jsonb_build_object('publicationSettings', v_prev_pub, 'homepageLayout', v_prev_layout, 'syncSettings', v_prev_sync),
    jsonb_build_object('publicationSettings', v_new_pub, 'homepageLayout', v_new_layout, 'syncSettings', v_new_sync),
    v_pub_status,
    v_actor.admin_id,
    v_actor.admin_name
  );

  PERFORM public.fn_finance_write_audit(
    'GOVERNANCE', 'default', 'FINANCE_' || v_pub_status,
    jsonb_build_object('publicationSettings', v_prev_pub, 'homepageLayout', v_prev_layout, 'syncSettings', v_prev_sync),
    jsonb_build_object('publicationSettings', v_new_pub, 'homepageLayout', v_new_layout, 'syncSettings', v_new_sync),
    'Financial Transparency Governance Control updated: ' || v_pub_status,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'publicationSettings', v_new_pub,
    'homepageLayout', v_new_layout,
    'syncSettings', v_new_sync
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_update_governance_config(JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_update_governance_config(JSONB, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. PUBLIC FINANCIAL TRANSPARENCY PROJECTION RPC (SAFE & SCHEDULE-GATED)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_finance_public_transparency(
  p_category_id UUID DEFAULT NULL,
  p_subcategory_id UUID DEFAULT NULL,
  p_page INTEGER DEFAULT 1,
  p_page_size INTEGER DEFAULT 10,
  p_preview BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_pub RECORD;
  v_layout RECORD;
  v_metrics JSONB;
  v_toggles JSONB;
  v_now_dhaka TIMESTAMP;
  v_start_dhaka TIMESTAMP;
  v_end_dhaka TIMESTAMP;
  v_is_live BOOLEAN := false;
  v_is_preview BOOLEAN := false;
  v_categories JSONB;
  v_transactions JSONB;
  v_tx_total BIGINT := 0;
  v_page INTEGER := GREATEST(1, COALESCE(p_page, 1));
  v_size INTEGER := LEAST(40, GREATEST(5, COALESCE(p_page_size, 10)));
  v_offset INTEGER := (v_page - 1) * v_size;
  v_mode TEXT;
BEGIN
  IF p_preview IS TRUE THEN
    IF NOT public.finance_is_super_admin() THEN
      RAISE EXCEPTION 'Preview mode requires Super Admin authorization.' USING ERRCODE = '42501';
    END IF;
    v_is_preview := true;
  END IF;

  SELECT * INTO v_pub FROM public.finance_publication_settings WHERE id = 'default';
  SELECT * INTO v_layout FROM public.finance_homepage_layouts WHERE id = 'default';
  v_toggles := COALESCE(v_pub.visibility_toggles, '{}'::jsonb);

  -- Evaluate Asia/Dhaka schedule window
  v_now_dhaka := (NOW() AT TIME ZONE 'Asia/Dhaka')::timestamp;
  IF NULLIF(trim(COALESCE(v_pub.publish_start_at_dhaka, '')), '') IS NOT NULL THEN
    BEGIN
      v_start_dhaka := replace(trim(v_pub.publish_start_at_dhaka), 'T', ' ')::timestamp;
    EXCEPTION WHEN OTHERS THEN
      v_start_dhaka := NULL;
    END;
  END IF;
  IF NULLIF(trim(COALESCE(v_pub.unpublish_at_dhaka, '')), '') IS NOT NULL THEN
    BEGIN
      v_end_dhaka := replace(trim(v_pub.unpublish_at_dhaka), 'T', ' ')::timestamp;
    EXCEPTION WHEN OTHERS THEN
      v_end_dhaka := NULL;
    END;
  END IF;

  v_is_live :=
    COALESCE(v_pub.is_enabled, false) = true
    AND COALESCE(v_pub.is_published, false) = true
    AND (v_start_dhaka IS NULL OR v_now_dhaka >= v_start_dhaka)
    AND (v_end_dhaka IS NULL OR v_now_dhaka <= v_end_dhaka);

  IF NOT v_is_live AND NOT v_is_preview THEN
    RETURN jsonb_build_object(
      'visible', false,
      'homepagePosition', COALESCE(v_pub.homepage_position, 'REPLACE_FINANCIALS_SLOT')
    );
  END IF;

  v_metrics := public.fn_finance_compute_metrics();
  v_mode := COALESCE(v_metrics->>'operatingMode', 'HYBRID');

  -- Public category cards (only ACTIVE + homepage_visible, zero private info)
  SELECT COALESCE(jsonb_agg(cat_row ORDER BY (cat_row->>'sortOrder')::int), '[]'::jsonb)
  INTO v_categories
  FROM (
    SELECT jsonb_build_object(
      'id', c.id,
      'slug', c.slug,
      'nameEn', c.name_en,
      'nameBn', c.name_bn,
      'icon', c.icon,
      'color', c.color,
      'sortOrder', c.sort_order,
      'totalSpent', (
        CASE v_mode
          WHEN 'AUTO_SYNC' THEN COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0)
          WHEN 'MANUAL_ADJUSTMENT' THEN (
            COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION'), 0)
            - COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION'), 0)
          )
          ELSE (
            COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED'), 0)
            + COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'ADDITION'), 0)
            - COALESCE((SELECT SUM(a.amount) FROM public.finance_adjustments a WHERE a.category_id = c.id AND a.target_metric = 'CATEGORY_EXPENSE' AND a.approval_status = 'APPROVED' AND a.adjustment_type = 'DEDUCTION'), 0)
          )
        END
      ),
      'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.category_id = c.id AND e.status = 'APPROVED' AND e.public_visibility = true), 0),
      'subcategories', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', s.id,
          'nameEn', s.name_en,
          'nameBn', s.name_bn,
          'sortOrder', s.sort_order,
          'totalSpent', COALESCE((SELECT SUM(e.amount) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED'), 0),
          'expenseCount', COALESCE((SELECT COUNT(*) FROM public.finance_expenses e WHERE e.subcategory_id = s.id AND e.status = 'APPROVED' AND e.public_visibility = true), 0)
        ) ORDER BY s.sort_order ASC)
        FROM public.finance_expense_subcategories s
        WHERE s.category_id = c.id AND s.status = 'ACTIVE' AND s.homepage_visible = true
      ), '[]'::jsonb)
    ) AS cat_row
    FROM public.finance_expense_categories c
    WHERE c.status = 'ACTIVE' AND c.homepage_visible = true
  ) cats;

  -- Approved & explicitly public transactions ONLY (no mobile numbers, no private bucket paths)
  IF COALESCE((v_toggles->>'transactionHistory')::boolean, true) THEN
    SELECT COUNT(*) INTO v_tx_total
    FROM public.finance_expenses e
    WHERE e.status = 'APPROVED'
      AND e.public_visibility = true
      AND (p_category_id IS NULL OR e.category_id = p_category_id)
      AND (p_subcategory_id IS NULL OR e.subcategory_id = p_subcategory_id);

    SELECT COALESCE(jsonb_agg(row_to_json(tx)), '[]'::jsonb)
    INTO v_transactions
    FROM (
      SELECT
        e.id,
        e.expense_code,
        e.category_id,
        c.name_en AS category_name_en,
        c.name_bn AS category_name_bn,
        e.subcategory_id,
        s.name_en AS subcategory_name_en,
        s.name_bn AS subcategory_name_bn,
        e.title,
        e.title_bn,
        e.description,
        e.description_bn,
        e.amount,
        e.expense_date,
        CASE WHEN COALESCE((v_toggles->>'responsiblePersonNames')::boolean, false) AND e.show_responsible_person THEN e.responsible_name ELSE NULL END AS responsible_name,
        CASE WHEN e.show_vendor THEN e.vendor_name ELSE NULL END AS vendor_name,
        e.receipt_missing,
        CASE WHEN COALESCE((v_toggles->>'receiptPreviews')::boolean, false) THEN (
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'id', d.id,
            'documentCode', d.document_code,
            'documentType', d.document_type,
            'fileFormat', d.file_format,
            'publicVisibility', d.public_visibility
          ) ORDER BY d.uploaded_at ASC), '[]'::jsonb)
          FROM public.finance_expense_documents d
          WHERE d.expense_id = e.id
            AND d.is_current = true
            AND d.public_visibility IN ('PUBLIC', 'APPROVED_PUBLIC_PREVIEW')
        ) ELSE '[]'::jsonb END AS approved_documents
      FROM public.finance_expenses e
      JOIN public.finance_expense_categories c ON c.id = e.category_id
      LEFT JOIN public.finance_expense_subcategories s ON s.id = e.subcategory_id
      WHERE e.status = 'APPROVED'
        AND e.public_visibility = true
        AND (p_category_id IS NULL OR e.category_id = p_category_id)
        AND (p_subcategory_id IS NULL OR e.subcategory_id = p_subcategory_id)
      ORDER BY e.expense_date DESC, e.created_at DESC
      LIMIT v_size OFFSET v_offset
    ) tx;
  ELSE
    v_transactions := '[]'::jsonb;
  END IF;

  RETURN jsonb_build_object(
    'visible', true,
    'isPreview', v_is_preview,
    'homepagePosition', COALESCE(v_pub.homepage_position, 'REPLACE_FINANCIALS_SLOT'),
    'visibilityToggles', v_toggles,
    'layout', to_jsonb(v_layout),
    'kpis', jsonb_build_object(
      'registrationCollection', CASE WHEN COALESCE((v_toggles->>'registrationCollection')::boolean, true) THEN (v_metrics->>'totalRegistrationCollection')::numeric ELSE NULL END,
      'donationCollection', CASE WHEN COALESCE((v_toggles->>'donationCollection')::boolean, true) THEN (v_metrics->>'totalDonationCollection')::numeric ELSE NULL END,
      'bankSettlement', CASE WHEN COALESCE((v_toggles->>'bankSettlement')::boolean, true) THEN (v_metrics->>'totalBankSettlement')::numeric ELSE NULL END,
      'totalExpenses', CASE WHEN COALESCE((v_toggles->>'totalExpenses')::boolean, true) THEN (v_metrics->>'totalApprovedExpenses')::numeric ELSE NULL END,
      'availableBankBalance', CASE WHEN COALESCE((v_toggles->>'availableBankBalance')::boolean, true) THEN (v_metrics->>'availableBankBalance')::numeric ELSE NULL END,
      'lastUpdatedAt', CASE WHEN COALESCE((v_toggles->>'lastUpdatedDate')::boolean, true) THEN COALESCE(v_pub.published_at, v_pub.updated_at, NOW()) ELSE NULL END
    ),
    'categories', CASE WHEN COALESCE((v_toggles->>'categoryCards')::boolean, true) THEN v_categories ELSE '[]'::jsonb END,
    'transactions', v_transactions,
    'transactionsTotal', v_tx_total,
    'page', v_page,
    'pageSize', v_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_public_transparency(UUID, UUID, INTEGER, INTEGER, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_finance_public_transparency(UUID, UUID, INTEGER, INTEGER, BOOLEAN) TO anon, authenticated, service_role;

COMMIT;
