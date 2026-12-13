-- ============================================================================
-- MIGRATION: 20270513000000_finance_core_schema.sql
-- PLSCF-2027 CENTRAL FINANCIAL MANAGEMENT, EXPENSE TRACKING & PUBLIC TRANSPARENCY
-- PHASE 3 (STEP 1/3): CORE ADDITIVE SCHEMA, CONSTRAINTS, INDEXES, TRIGGERS & SEEDS
--
-- STRICT LIVE PROTECTION:
--   * 100% additive: introduces new `finance_*` tables only.
--   * Never alters, drops, or renames registrations_2027, donations,
--     donations_2027, payment_transactions, central_budget, staff_allocations,
--     staff_expenses, financial_ledger, expenses, or expense_categories.
-- ============================================================================

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ----------------------------------------------------------------------------
-- 0. SEQUENCES FOR READABLE TRANSACTION & DOCUMENT CODES
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_expense_code START 1;
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_document_code START 1;
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_settlement_code START 1;
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_cash_code START 1;
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_reimbursement_code START 1;
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_adjustment_code START 1;
CREATE SEQUENCE IF NOT EXISTS public.seq_finance_audit_code START 1;

-- ----------------------------------------------------------------------------
-- 1. FINANCE EXPENSE CATEGORIES (HIERARCHICAL ROOT)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT UNIQUE NOT NULL,
  name_en TEXT NOT NULL,
  name_bn TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'Coins',
  color TEXT NOT NULL DEFAULT '#0284C7',
  budget_allocated NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (budget_allocated >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  homepage_visible BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_by_name TEXT NOT NULL DEFAULT 'Super Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_cat_status_order
  ON public.finance_expense_categories (status, sort_order ASC);

-- ----------------------------------------------------------------------------
-- 2. FINANCE EXPENSE SUBCATEGORIES (UNLIMITED PER CATEGORY)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_expense_subcategories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.finance_expense_categories(id) ON DELETE RESTRICT,
  slug TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_bn TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'ARCHIVED')),
  homepage_visible BOOLEAN NOT NULL DEFAULT true,
  created_by UUID,
  created_by_name TEXT NOT NULL DEFAULT 'Super Admin',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_fin_subcat_slug UNIQUE (category_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_fin_subcat_cat_order
  ON public.finance_expense_subcategories (category_id, status, sort_order ASC);

-- ----------------------------------------------------------------------------
-- 3. FINANCE EXPENSES (STRICTLY 1 INDIVIDUAL TRANSACTION PER ROW)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_code TEXT UNIQUE NOT NULL DEFAULT ('EXP-' || lpad(nextval('public.seq_finance_expense_code')::text, 5, '0')),
  category_id UUID NOT NULL REFERENCES public.finance_expense_categories(id) ON DELETE RESTRICT,
  subcategory_id UUID REFERENCES public.finance_expense_subcategories(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  title_bn TEXT,
  description TEXT NOT NULL,
  description_bn TEXT,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL,
  expense_time TIME NOT NULL,

  -- Responsible Person
  responsible_name TEXT NOT NULL,
  responsible_mobile TEXT NOT NULL,
  committee_team TEXT,
  role_responsibility TEXT,

  -- Expense Destination
  purchased_item TEXT NOT NULL,
  purchased_for TEXT NOT NULL,
  purchased_where TEXT NOT NULL,
  vendor_name TEXT NOT NULL,
  location TEXT NOT NULL,

  -- Payment Information
  payment_source TEXT NOT NULL CHECK (payment_source IN ('BANK', 'CASH', 'PERSONAL_ADVANCE')),
  payment_method TEXT NOT NULL CHECK (
    payment_method IN (
      'BANK_TRANSFER',
      'CASH',
      'PERSONAL_ADVANCE',
      'BKASH',
      'NAGAD',
      'ROCKET',
      'CARD',
      'CHEQUE',
      'OTHER'
    )
  ),
  transaction_reference TEXT,
  payment_date DATE NOT NULL,

  -- Supporting & Missing Receipt Metadata
  additional_notes TEXT,
  receipt_missing BOOLEAN NOT NULL DEFAULT false,
  missing_receipt_reason TEXT,
  alternative_evidence TEXT,
  verification_notes TEXT,

  -- Workflow & Visibility
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN (
      'DRAFT',
      'SUBMITTED',
      'PENDING_VERIFICATION',
      'VERIFIED',
      'APPROVED',
      'REJECTED',
      'VOIDED'
    )
  ),
  public_visibility BOOLEAN NOT NULL DEFAULT false,
  show_responsible_person BOOLEAN NOT NULL DEFAULT false,
  show_vendor BOOLEAN NOT NULL DEFAULT true,

  -- Duplicate Review Acknowledgement (never auto-merges)
  duplicate_warning_acknowledged BOOLEAN NOT NULL DEFAULT false,
  duplicate_review_note TEXT,
  duplicate_of_expense_id UUID REFERENCES public.finance_expenses(id) ON DELETE SET NULL,

  -- Audit & Review Stamps
  verified_by UUID,
  verified_by_name TEXT,
  verified_at TIMESTAMPTZ,
  approved_by UUID,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ,
  created_by UUID NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT chk_fin_missing_receipt_reason CHECK (
    receipt_missing = false
    OR (missing_receipt_reason IS NOT NULL AND length(trim(missing_receipt_reason)) >= 5)
  )
);

CREATE INDEX IF NOT EXISTS idx_fin_exp_status_date
  ON public.finance_expenses (status, expense_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fin_exp_cat_subcat_date
  ON public.finance_expenses (category_id, subcategory_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_exp_payment_src_date
  ON public.finance_expenses (payment_source, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_exp_public_vis
  ON public.finance_expenses (status, public_visibility, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_exp_dup_lookup
  ON public.finance_expenses (amount, expense_date, category_id, status);
CREATE INDEX IF NOT EXISTS idx_fin_exp_resp_mobile
  ON public.finance_expenses (responsible_mobile);
CREATE INDEX IF NOT EXISTS idx_fin_exp_trgm_search
  ON public.finance_expenses
  USING GIN (
    (
      COALESCE(expense_code, '') || ' ' ||
      COALESCE(title, '') || ' ' ||
      COALESCE(description, '') || ' ' ||
      COALESCE(responsible_name, '') || ' ' ||
      COALESCE(vendor_name, '') || ' ' ||
      COALESCE(transaction_reference, '')
    ) gin_trgm_ops
  );

-- ----------------------------------------------------------------------------
-- 4. FINANCE EXPENSE DOCUMENTS (MULTIPLE RECEIPTS/VOUCHERS PER EXPENSE)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_expense_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_code TEXT UNIQUE NOT NULL DEFAULT ('DOC-' || lpad(nextval('public.seq_finance_document_code')::text, 6, '0')),
  expense_id UUID NOT NULL REFERENCES public.finance_expenses(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL CHECK (
    document_type IN (
      'SHOP_RECEIPT',
      'CASH_MEMO',
      'OFFICIAL_INVOICE',
      'BANK_DEPOSIT_SLIP',
      'BANK_TRANSFER_SCREENSHOT',
      'BKASH_SCREENSHOT',
      'NAGAD_SCREENSHOT',
      'HANDWRITTEN_VOUCHER',
      'PURCHASE_PHOTOGRAPH',
      'DELIVERY_NOTE',
      'PDF_DOCUMENT',
      'OTHER_EVIDENCE'
    )
  ),
  original_filename TEXT NOT NULL,
  receipt_number TEXT,
  bucket_name TEXT NOT NULL DEFAULT 'finance-documents',
  storage_path TEXT NOT NULL,
  thumbnail_path TEXT,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
  mime_type TEXT NOT NULL,
  file_format TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    verification_status IN ('PENDING', 'VERIFIED', 'REJECTED', 'REPLACED')
  ),
  public_visibility TEXT NOT NULL DEFAULT 'ADMIN_ONLY' CHECK (
    public_visibility IN ('ADMIN_ONLY', 'PUBLIC', 'APPROVED_PUBLIC_PREVIEW')
  ),
  is_current BOOLEAN NOT NULL DEFAULT true,
  replaced_by_document_id UUID REFERENCES public.finance_expense_documents(id) ON DELETE SET NULL,
  notes TEXT,
  uploaded_by UUID NOT NULL,
  uploaded_by_name TEXT NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_doc_expense_current
  ON public.finance_expense_documents (expense_id, is_current, uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_fin_doc_pub_vis
  ON public.finance_expense_documents (public_visibility, verification_status)
  WHERE is_current = true;

-- ----------------------------------------------------------------------------
-- 5. FINANCE BANK SETTLEMENTS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_bank_settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  settlement_code TEXT UNIQUE NOT NULL DEFAULT ('STL-' || lpad(nextval('public.seq_finance_settlement_code')::text, 5, '0')),
  settlement_date DATE NOT NULL,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  bank_reference TEXT NOT NULL,
  transaction_reference TEXT,
  bank_account_label TEXT DEFAULT 'Reunion Treasury Account',
  statement_bucket TEXT,
  statement_storage_path TEXT,
  statement_filename TEXT,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (status IN ('VERIFIED', 'VOIDED')),
  created_by UUID NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_settle_date_status
  ON public.finance_bank_settlements (status, settlement_date DESC);

-- ----------------------------------------------------------------------------
-- 6. FINANCE CASH TRANSACTIONS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_cash_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cash_code TEXT UNIQUE NOT NULL DEFAULT ('CSH-' || lpad(nextval('public.seq_finance_cash_code')::text, 5, '0')),
  transaction_type TEXT NOT NULL CHECK (
    transaction_type IN (
      'OPENING_BALANCE',
      'CASH_RECEIVED',
      'CASH_EXPENSE',
      'CASH_ADJUSTMENT_ADD',
      'CASH_ADJUSTMENT_DEDUCT',
      'CASH_REIMBURSEMENT'
    )
  ),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  transaction_date DATE NOT NULL,
  linked_expense_id UUID REFERENCES public.finance_expenses(id) ON DELETE SET NULL,
  linked_reimbursement_id UUID,
  reference_no TEXT,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (status IN ('VERIFIED', 'VOIDED')),
  created_by UUID NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_cash_date_type
  ON public.finance_cash_transactions (status, transaction_type, transaction_date DESC);

-- ----------------------------------------------------------------------------
-- 7. FINANCE REIMBURSEMENTS (LINKED TO PERSONAL ADVANCE EXPENSES)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_reimbursements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reimbursement_code TEXT UNIQUE NOT NULL DEFAULT ('RMB-' || lpad(nextval('public.seq_finance_reimbursement_code')::text, 5, '0')),
  expense_id UUID NOT NULL REFERENCES public.finance_expenses(id) ON DELETE RESTRICT,
  person_name TEXT NOT NULL,
  person_mobile TEXT,
  reimbursement_amount NUMERIC(14, 2) NOT NULL CHECK (reimbursement_amount > 0),
  payment_source TEXT NOT NULL CHECK (payment_source IN ('BANK', 'CASH')),
  payment_method TEXT NOT NULL,
  transaction_reference TEXT,
  reimbursement_date DATE NOT NULL,
  proof_bucket TEXT,
  proof_storage_path TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'PAID' CHECK (status IN ('PENDING', 'PAID', 'VOIDED')),
  created_by UUID NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_reimb_expense
  ON public.finance_reimbursements (expense_id, status);

-- ----------------------------------------------------------------------------
-- 8. FINANCE ADJUSTMENTS (SEPARATELY TRACEABLE MANUAL ADDITIONS/DEDUCTIONS)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  adjustment_code TEXT UNIQUE NOT NULL DEFAULT ('ADJ-' || lpad(nextval('public.seq_finance_adjustment_code')::text, 5, '0')),
  target_metric TEXT NOT NULL CHECK (
    target_metric IN (
      'REGISTRATION_COLLECTION',
      'DONATION_COLLECTION',
      'BANK_SETTLEMENT',
      'CATEGORY_EXPENSE',
      'BANK_BALANCE',
      'CASH_BALANCE'
    )
  ),
  category_id UUID REFERENCES public.finance_expense_categories(id) ON DELETE RESTRICT,
  subcategory_id UUID REFERENCES public.finance_expense_subcategories(id) ON DELETE RESTRICT,
  adjustment_type TEXT NOT NULL CHECK (adjustment_type IN ('ADDITION', 'DEDUCTION')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  effective_date DATE NOT NULL,
  reason TEXT NOT NULL,
  supporting_bucket TEXT,
  supporting_storage_path TEXT,
  supporting_filename TEXT,
  approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    approval_status IN ('PENDING', 'APPROVED', 'REJECTED', 'VOIDED')
  ),
  approved_by UUID,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ,
  created_by UUID NOT NULL,
  created_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_adj_status_metric
  ON public.finance_adjustments (approval_status, target_metric, effective_date DESC);

-- ----------------------------------------------------------------------------
-- 9. FINANCE APPROVAL HISTORY (APPEND-ONLY)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_approval_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id UUID NOT NULL REFERENCES public.finance_expenses(id) ON DELETE CASCADE,
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  reviewer_id UUID NOT NULL,
  reviewer_name TEXT NOT NULL,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_apphist_exp
  ON public.finance_approval_history (expense_id, reviewed_at DESC);

-- ----------------------------------------------------------------------------
-- 10. FINANCE AUDIT LOGS (APPEND-ONLY, IMMUTABLE)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_code TEXT UNIQUE NOT NULL DEFAULT ('AUD-' || lpad(nextval('public.seq_finance_audit_code')::text, 7, '0')),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL,
  previous_values JSONB,
  new_values JSONB,
  reason TEXT NOT NULL,
  performed_by UUID NOT NULL,
  performed_by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_audit_entity
  ON public.finance_audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fin_audit_created
  ON public.finance_audit_logs (created_at DESC);

-- ----------------------------------------------------------------------------
-- 11. FINANCE SYNC SETTINGS & LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_sync_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  operating_mode TEXT NOT NULL DEFAULT 'HYBRID' CHECK (
    operating_mode IN ('AUTO_SYNC', 'MANUAL_ADJUSTMENT', 'HYBRID')
  ),
  per_metric_modes JSONB NOT NULL DEFAULT '{}'::jsonb,
  auto_refresh_enabled BOOLEAN NOT NULL DEFAULT true,
  auto_refresh_interval_sec INTEGER NOT NULL DEFAULT 60 CHECK (auto_refresh_interval_sec >= 15),
  opening_bank_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  opening_cash_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  last_sync_at TIMESTAMPTZ,
  last_sync_status TEXT NOT NULL DEFAULT 'NEVER' CHECK (
    last_sync_status IN ('SUCCESS', 'ERROR', 'RUNNING', 'NEVER')
  ),
  last_sync_error TEXT,
  last_synced_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID,
  updated_by_name TEXT DEFAULT 'System',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_sync_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_source TEXT NOT NULL CHECK (trigger_source IN ('MANUAL', 'AUTO_REFRESH', 'SYSTEM')),
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'ERROR')),
  metrics_snapshot JSONB,
  error_details TEXT,
  duration_ms INTEGER,
  triggered_by UUID,
  triggered_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_sync_logs_created
  ON public.finance_sync_logs (created_at DESC);

-- ----------------------------------------------------------------------------
-- 12. FINANCE PUBLICATION SETTINGS, HOMEPAGE LAYOUTS & HISTORY
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_publication_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  is_published BOOLEAN NOT NULL DEFAULT false,
  visibility_toggles JSONB NOT NULL DEFAULT '{
    "registrationCollection": true,
    "donationCollection": true,
    "bankSettlement": true,
    "totalExpenses": true,
    "availableBankBalance": true,
    "categoryCards": true,
    "charts": true,
    "transactionHistory": true,
    "receiptPreviews": false,
    "responsiblePersonNames": false,
    "lastUpdatedDate": true
  }'::jsonb,
  homepage_position TEXT NOT NULL DEFAULT 'REPLACE_FINANCIALS_SLOT' CHECK (
    homepage_position IN (
      'REPLACE_FINANCIALS_SLOT',
      'AFTER_HERO',
      'BEFORE_REGISTRATION',
      'AFTER_REGISTRATION',
      'BEFORE_DONATION',
      'AFTER_DONATION',
      'BEFORE_GALLERY',
      'AFTER_GALLERY',
      'BEFORE_FOOTER'
    )
  ),
  publish_start_at_dhaka TEXT,
  unpublish_at_dhaka TEXT,
  published_at TIMESTAMPTZ,
  published_by UUID,
  published_by_name TEXT,
  updated_by UUID,
  updated_by_name TEXT DEFAULT 'System',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_homepage_layouts (
  id TEXT PRIMARY KEY DEFAULT 'default',
  width_mode TEXT NOT NULL DEFAULT 'FULL_WIDTH' CHECK (width_mode IN ('FULL_WIDTH', 'TWO_COLUMNS', 'THREE_COLUMNS')),
  alignment TEXT NOT NULL DEFAULT 'CENTER' CHECK (alignment IN ('LEFT', 'CENTER', 'RIGHT')),
  density TEXT NOT NULL DEFAULT 'EXPANDED' CHECK (density IN ('COMPACT', 'EXPANDED')),
  section_order JSONB NOT NULL DEFAULT '["kpis","charts","categories","transactions","donors"]'::jsonb,
  component_order JSONB NOT NULL DEFAULT '["registrationCollection","donationCollection","bankSettlement","totalExpenses","availableBankBalance"]'::jsonb,
  updated_by UUID,
  updated_by_name TEXT DEFAULT 'System',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.finance_publication_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  previous_config JSONB,
  new_config JSONB NOT NULL,
  publication_status TEXT NOT NULL CHECK (
    publication_status IN (
      'DRAFT_SAVED',
      'PUBLISHED',
      'UNPUBLISHED',
      'SCHEDULE_UPDATED',
      'LAYOUT_UPDATED'
    )
  ),
  changed_by UUID NOT NULL,
  changed_by_name TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_pub_hist_at
  ON public.finance_publication_history (changed_at DESC);

-- ----------------------------------------------------------------------------
-- 13. TRIGGERS: UPDATED_AT, IMMUTABILITY, DELETE PROTECTION & REIMBURSEMENT GUARD
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_finance_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'finance_expense_categories',
    'finance_expense_subcategories',
    'finance_expenses',
    'finance_expense_documents',
    'finance_bank_settlements',
    'finance_cash_transactions',
    'finance_reimbursements',
    'finance_adjustments',
    'finance_sync_settings',
    'finance_publication_settings',
    'finance_homepage_layouts'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_%I ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_touch_%I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.fn_finance_touch_updated_at()',
      tbl,
      tbl
    );
  END LOOP;
END $$;

-- Immutability for append-only tables
CREATE OR REPLACE FUNCTION public.fn_finance_prevent_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Append-only audit/history table % cannot be modified or deleted.', TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_immutable_finance_audit_logs ON public.finance_audit_logs;
CREATE TRIGGER trg_immutable_finance_audit_logs
  BEFORE UPDATE OR DELETE ON public.finance_audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.fn_finance_prevent_mutation();

DROP TRIGGER IF EXISTS trg_immutable_finance_approval_history ON public.finance_approval_history;
CREATE TRIGGER trg_immutable_finance_approval_history
  BEFORE UPDATE OR DELETE ON public.finance_approval_history
  FOR EACH ROW EXECUTE FUNCTION public.fn_finance_prevent_mutation();

DROP TRIGGER IF EXISTS trg_immutable_finance_publication_history ON public.finance_publication_history;
CREATE TRIGGER trg_immutable_finance_publication_history
  BEFORE UPDATE OR DELETE ON public.finance_publication_history
  FOR EACH ROW EXECUTE FUNCTION public.fn_finance_prevent_mutation();

-- Prevent deleting historical categories that have associated expenses or adjustments
CREATE OR REPLACE FUNCTION public.fn_finance_protect_category_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.finance_expenses WHERE category_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.finance_adjustments WHERE category_id = OLD.id) THEN
    RAISE EXCEPTION 'Category has associated financial records and cannot be permanently deleted. Deactivate or archive it instead.'
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_cat_delete ON public.finance_expense_categories;
CREATE TRIGGER trg_protect_cat_delete
  BEFORE DELETE ON public.finance_expense_categories
  FOR EACH ROW EXECUTE FUNCTION public.fn_finance_protect_category_delete();

-- Prevent deleting subcategories that have associated expenses or adjustments
CREATE OR REPLACE FUNCTION public.fn_finance_protect_subcategory_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.finance_expenses WHERE subcategory_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.finance_adjustments WHERE subcategory_id = OLD.id) THEN
    RAISE EXCEPTION 'Subcategory has associated financial records and cannot be permanently deleted. Deactivate or archive it instead.'
      USING ERRCODE = '23503';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_subcat_delete ON public.finance_expense_subcategories;
CREATE TRIGGER trg_protect_subcat_delete
  BEFORE DELETE ON public.finance_expense_subcategories
  FOR EACH ROW EXECUTE FUNCTION public.fn_finance_protect_subcategory_delete();

-- Guard reimbursement totals against original personal advance expense
CREATE OR REPLACE FUNCTION public.fn_finance_guard_reimbursement()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_exp RECORD;
  v_paid_so_far NUMERIC(14,2) := 0;
BEGIN
  SELECT id, amount, payment_source, status
  INTO v_exp
  FROM public.finance_expenses
  WHERE id = NEW.expense_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Linked expense not found.' USING ERRCODE = '23503';
  END IF;

  IF v_exp.payment_source <> 'PERSONAL_ADVANCE' THEN
    RAISE EXCEPTION 'Reimbursements may only target expenses paid via PERSONAL_ADVANCE.' USING ERRCODE = '22023';
  END IF;

  IF v_exp.status <> 'APPROVED' THEN
    RAISE EXCEPTION 'Original personal advance expense must be APPROVED before reimbursement.' USING ERRCODE = '22023';
  END IF;

  IF NEW.status = 'PAID' THEN
    SELECT COALESCE(SUM(reimbursement_amount), 0)
    INTO v_paid_so_far
    FROM public.finance_reimbursements
    WHERE expense_id = NEW.expense_id
      AND status = 'PAID'
      AND id <> NEW.id;

    IF (v_paid_so_far + NEW.reimbursement_amount) > v_exp.amount THEN
      RAISE EXCEPTION 'Total reimbursed amount (% + %) exceeds original advance expense (%).',
        v_paid_so_far, NEW.reimbursement_amount, v_exp.amount
        USING ERRCODE = '22023';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_reimbursement ON public.finance_reimbursements;
CREATE TRIGGER trg_guard_reimbursement
  BEFORE INSERT OR UPDATE ON public.finance_reimbursements
  FOR EACH ROW EXECUTE FUNCTION public.fn_finance_guard_reimbursement();

-- ----------------------------------------------------------------------------
-- 14. INITIAL SEEDS (10 DYNAMIC CATEGORIES, SUBCATEGORIES, DEFAULT CONFIGS)
-- ----------------------------------------------------------------------------
INSERT INTO public.finance_expense_categories
  (slug, name_en, name_bn, icon, color, budget_allocated, sort_order, status, homepage_visible, created_by_name)
VALUES
  ('food-catering', 'Food & Catering', 'খাবার ও ক্যাটারিং', 'Utensils', '#EA580C', 0, 1, 'ACTIVE', true, 'System Seed'),
  ('stage-cultural', 'Stage & Cultural Program', 'মঞ্চ ও সাংস্কৃতিক অনুষ্ঠান', 'Speaker', '#7C3AED', 0, 2, 'ACTIVE', true, 'System Seed'),
  ('decoration-branding', 'Decoration & Branding', 'সাজসজ্জা ও ব্র্যান্ডিং', 'Sparkles', '#4F46E5', 0, 3, 'ACTIVE', true, 'System Seed'),
  ('management-operations', 'Management & Operations', 'ব্যবস্থাপনা ও পরিচালনা', 'ShieldCheck', '#0284C7', 0, 4, 'ACTIVE', true, 'System Seed'),
  ('media-documentation', 'Media & Documentation', 'মিডিয়া ও ডকুমেন্টেশন', 'Camera', '#0D9488', 0, 5, 'ACTIVE', true, 'System Seed'),
  ('it-technology', 'IT & Technology', 'আইটি ও প্রযুক্তি', 'Cpu', '#2563EB', 0, 6, 'ACTIVE', true, 'System Seed'),
  ('promotion-publicity', 'Promotion & Publicity', 'প্রচার ও প্রচারণা', 'Megaphone', '#DB2777', 0, 7, 'ACTIVE', true, 'System Seed'),
  ('transportation-logistics', 'Transportation & Logistics', 'পরিবহন ও লজিস্টিকস', 'Truck', '#D97706', 0, 8, 'ACTIVE', true, 'System Seed'),
  ('venue-infrastructure', 'Venue & Infrastructure', 'ভেন্যু ও অবকাঠামো', 'Building2', '#059669', 0, 9, 'ACTIVE', true, 'System Seed'),
  ('miscellaneous', 'Miscellaneous Expenses', 'বিবিধ খরচ', 'Coins', '#64748B', 0, 10, 'ACTIVE', true, 'System Seed')
ON CONFLICT (slug) DO NOTHING;

-- Initial hierarchical subcategories
INSERT INTO public.finance_expense_subcategories (category_id, slug, name_en, name_bn, sort_order, created_by_name)
SELECT c.id, s.slug, s.name_en, s.name_bn, s.sort_order, 'System Seed'
FROM public.finance_expense_categories c
JOIN (
  VALUES
    ('food-catering', 'breakfast', 'Breakfast', 'সকালের নাস্তা', 1),
    ('food-catering', 'lunch', 'Lunch', 'মধ্যাহ্নভোজ', 2),
    ('food-catering', 'dinner', 'Dinner', 'রাতের খাবার', 3),
    ('food-catering', 'snacks', 'Snacks', 'স্ন্যাকস', 4),
    ('food-catering', 'drinking-water', 'Drinking Water', 'পানীয় জল', 5),
    ('food-catering', 'evening-refreshments', 'Evening Refreshments', 'বিকেলের আপ্যায়ন', 6),
    ('stage-cultural', 'stage-construction', 'Stage Construction', 'মঞ্চ নির্মাণ', 1),
    ('stage-cultural', 'sound-system', 'Sound System', 'সাউন্ড সিস্টেম', 2),
    ('stage-cultural', 'lighting', 'Lighting', 'আলোকসজ্জা', 3),
    ('stage-cultural', 'artist-payment', 'Artist Payment', 'শিল্পী সম্মানী', 4),
    ('stage-cultural', 'cultural-performances', 'Cultural Performances', 'সাংস্কৃতিক পরিবেশনা', 5),
    ('decoration-branding', 'banners-gates', 'Banners & Welcome Gates', 'ব্যানার ও তোরণ', 1),
    ('decoration-branding', 'souvenir-kits', 'Souvenir & Gift Kits', 'স্মরণিকা ও উপহার সামগ্রী', 2),
    ('management-operations', 'security-volunteers', 'Security & Volunteers', 'নিরাপত্তা ও স্বেচ্ছাসেবক', 1),
    ('management-operations', 'secretariat-supplies', 'Secretariat & Stationery', 'সচিবালয় ও স্টেশনারি', 2),
    ('media-documentation', 'photography', 'Photography', 'ফটোগ্রাফি', 1),
    ('media-documentation', 'videography-live', 'Videography & Live Stream', 'ভিডিওগ্রাফি ও লাইভ', 2),
    ('it-technology', 'software-cloud', 'Software, QR & Cloud Hosting', 'সফটওয়্যার ও ক্লাউড হোস্টিং', 1),
    ('promotion-publicity', 'digital-outreach', 'Digital & Print Outreach', 'ডিজিটাল ও প্রিন্ট প্রচার', 1),
    ('transportation-logistics', 'transport-freight', 'Vehicle & Freight Transport', 'যানবাহন ও পরিবহন', 1),
    ('venue-infrastructure', 'tent-seating-power', 'Tent, Seating & Generator', 'প্যান্ডেল, আসন ও জেনারেটর', 1),
    ('miscellaneous', 'general-misc', 'General & Contingency', 'সাধারণ ও জরুরি ব্যয়', 1)
) AS s(cat_slug, slug, name_en, name_bn, sort_order)
  ON c.slug = s.cat_slug
ON CONFLICT (category_id, slug) DO NOTHING;

INSERT INTO public.finance_sync_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.finance_publication_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;
INSERT INTO public.finance_homepage_layouts (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

COMMIT;
