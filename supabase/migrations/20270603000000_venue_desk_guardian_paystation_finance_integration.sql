-- ============================================================================
-- Migration: 20270603000000_venue_desk_guardian_paystation_finance_integration.sql
-- Purpose:
--   Production-safe, additive, backward-compatible integration across:
--     1. Venue Registration Desk (customizable principal, Guardian category,
--        Hand Cash / Direct bKash / PayStation / Bank Transfer routing)
--     2. Guardian Registration lookup, uniqueness & All Bookings integration
--     3. Central Finance authoritative ledger posting (atomic locking,
--        idempotency, strict separation of Manual Registration Hand Cash from
--        Main/Online Registration Payment total, Direct bKash wallet tracking,
--        Bank Transfer receipt verification, PayStation settlement separation)
--     4. Clickable drill-down RPCs, Official Report, Overview & Transparency sync
--     5. Strict RBAC enforcement (only super_admin may approve payment in
--        combined approval RPC; finance_manager or super_admin in financial RPC)
-- Safety:
--   - Additive schema changes only; NO destructive truncates, deletes, or
--     rewrites of existing IDs, QR tokens, card serials, or balances.
--   - Prepared on isolated feature branch for staging validation first.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. ADDITIVE SCHEMA EXTENSIONS
-- ============================================================================

-- 1a. manual_registrations: allow 'guardian' category, student links,
--     gateway tracking, bank verification, idempotent finance posting & refunds
ALTER TABLE public.manual_registrations
  DROP CONSTRAINT IF EXISTS manual_registrations_category_check;

ALTER TABLE public.manual_registrations
  ADD CONSTRAINT manual_registrations_category_check
  CHECK (category IN ('former', 'current', 'guardian'));

ALTER TABLE public.manual_registrations
  DROP CONSTRAINT IF EXISTS manual_registrations_payment_status_check;

ALTER TABLE public.manual_registrations
  ADD CONSTRAINT manual_registrations_payment_status_check
  CHECK (payment_status IN ('pending', 'paid', 'rejected', 'failed', 'refunded', 'partially_refunded'));

ALTER TABLE public.manual_registrations
  ADD COLUMN IF NOT EXISTS linked_student_reg_id TEXT,
  ADD COLUMN IF NOT EXISTS linked_student_name TEXT,
  ADD COLUMN IF NOT EXISTS linked_student_category TEXT,
  ADD COLUMN IF NOT EXISTS linked_student_batch TEXT,
  ADD COLUMN IF NOT EXISTS linked_guardian_id TEXT,
  ADD COLUMN IF NOT EXISTS gateway_charge NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_invoice_number TEXT,
  ADD COLUMN IF NOT EXISTS gateway_provider TEXT DEFAULT 'MANUAL_CASH',
  ADD COLUMN IF NOT EXISTS gateway_environment TEXT DEFAULT 'production',
  ADD COLUMN IF NOT EXISTS bank_receipt_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bank_receipt_verified_by TEXT,
  ADD COLUMN IF NOT EXISTS bank_receipt_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finance_posting_key TEXT,
  ADD COLUMN IF NOT EXISTS finance_posted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finance_hand_cash_collection_id UUID,
  ADD COLUMN IF NOT EXISTS finance_cash_transaction_id UUID,
  ADD COLUMN IF NOT EXISTS finance_posting_status TEXT NOT NULL DEFAULT 'UNPOSTED',
  ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refund_reason TEXT,
  ADD COLUMN IF NOT EXISTS refunded_by TEXT,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_manual_reg_finance_posting_key
  ON public.manual_registrations (finance_posting_key)
  WHERE finance_posting_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_manual_reg_linked_student
  ON public.manual_registrations (upper(linked_student_reg_id))
  WHERE linked_student_reg_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_manual_reg_gateway_invoice
  ON public.manual_registrations (gateway_invoice_number)
  WHERE gateway_invoice_number IS NOT NULL;

-- 1b. registrations_2027: bank receipt verification & posting traceability
ALTER TABLE public.registrations_2027
  ADD COLUMN IF NOT EXISTS bank_receipt_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bank_receipt_verified_by TEXT,
  ADD COLUMN IF NOT EXISTS bank_receipt_verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS finance_posting_key TEXT;

-- 1c. guardian_registrations_2027: registration source, manual link & financial status
ALTER TABLE public.guardian_registrations_2027
  ADD COLUMN IF NOT EXISTS registration_source TEXT NOT NULL DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS manual_registration_id TEXT,
  ADD COLUMN IF NOT EXISTS financial_approval_status TEXT DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS approved_by TEXT,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS financial_approved_by TEXT,
  ADD COLUMN IF NOT EXISTS financial_approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gateway_charge NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS gateway_environment TEXT DEFAULT 'production';

CREATE UNIQUE INDEX IF NOT EXISTS uq_guardian_reg_manual_id
  ON public.guardian_registrations_2027 (manual_registration_id)
  WHERE manual_registration_id IS NOT NULL;

-- 1d. finance_hand_cash_collections & finance_cash_transactions & finance_bank_settlements
ALTER TABLE public.finance_hand_cash_collections
  ADD COLUMN IF NOT EXISTS registration_source TEXT NOT NULL DEFAULT 'hand_cash_modal',
  ADD COLUMN IF NOT EXISTS manual_registration_id TEXT,
  ADD COLUMN IF NOT EXISTS finance_posting_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_hcs_manual_reg
  ON public.finance_hand_cash_collections (manual_registration_id)
  WHERE manual_registration_id IS NOT NULL AND status = 'VERIFIED';

CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_hcs_posting_key
  ON public.finance_hand_cash_collections (finance_posting_key)
  WHERE finance_posting_key IS NOT NULL;

ALTER TABLE public.finance_cash_transactions
  ADD COLUMN IF NOT EXISTS manual_registration_id TEXT,
  ADD COLUMN IF NOT EXISTS finance_posting_key TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_finance_cash_tx_posting_key
  ON public.finance_cash_transactions (finance_posting_key)
  WHERE finance_posting_key IS NOT NULL;

ALTER TABLE public.finance_bank_settlements
  ADD COLUMN IF NOT EXISTS settlement_source TEXT NOT NULL DEFAULT 'PAYSTATION_GATEWAY',
  ADD COLUMN IF NOT EXISTS manual_registration_id TEXT,
  ADD COLUMN IF NOT EXISTS finance_posting_key TEXT;

-- 1e. pending_orders: support manual_venue PayStation orders with custom principal
ALTER TABLE public.pending_orders
  DROP CONSTRAINT IF EXISTS pending_orders_order_type_check;

ALTER TABLE public.pending_orders
  ADD COLUMN IF NOT EXISTS is_manual_registration BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS manual_registration_id TEXT,
  ADD COLUMN IF NOT EXISTS custom_principal_amount NUMERIC(14,2);

CREATE INDEX IF NOT EXISTS idx_pending_orders_manual_reg_id
  ON public.pending_orders (manual_registration_id)
  WHERE manual_registration_id IS NOT NULL;

-- ============================================================================
-- 2. AUTHORITATIVE HELPER FUNCTIONS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_resolve_manual_gateway_provider(
  p_payment_method TEXT,
  p_gateway_provider TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_m TEXT := lower(trim(COALESCE(p_payment_method, 'cash')));
  v_p TEXT := upper(trim(COALESCE(p_gateway_provider, '')));
BEGIN
  IF v_p IN ('MANUAL_CASH', 'MANUAL_BKASH', 'MANUAL_BANK', 'PAYSTATION') THEN
    RETURN v_p;
  END IF;
  IF v_m = 'paystation' OR v_p = 'PAYSTATION' THEN
    RETURN 'PAYSTATION';
  ELSIF v_m IN ('bank_transfer', 'bank transfer', 'bank') THEN
    RETURN 'MANUAL_BANK';
  ELSIF v_m = 'bkash' THEN
    RETURN 'MANUAL_BKASH';
  ELSE
    RETURN 'MANUAL_CASH';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_normalize_manual_payment_method(
  p_payment_method TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_m TEXT := lower(trim(COALESCE(p_payment_method, 'cash')));
BEGIN
  IF v_m IN ('cash', 'hand cash', 'hand_cash') THEN
    RETURN 'cash';
  ELSIF v_m IN ('bkash', 'direct bkash', 'direct_bkash') THEN
    RETURN 'bkash';
  ELSIF v_m IN ('bank_transfer', 'bank transfer', 'bank') THEN
    RETURN 'bank_transfer';
  ELSIF v_m = 'paystation' THEN
    RETURN 'paystation';
  ELSE
    RETURN v_m;
  END IF;
END;
$$;

-- ============================================================================
-- 3. AUTHORITATIVE STUDENT LOOKUP FOR VENUE DESK GUARDIAN REGISTRATION
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_lookup_student_for_manual_guardian(
  p_student_reg_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_clean_id   TEXT := upper(trim(COALESCE(p_student_reg_id, '')));
  v_reg        RECORD;
  v_man        RECORD;
  v_guard      RECORD;
  v_man_guard  RECORD;
  v_eligible   BOOLEAN := false;
  v_has_existing BOOLEAN := false;
  v_existing_id TEXT := NULL;
  v_existing_status TEXT := NULL;
  v_existing_pay_status TEXT := NULL;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND v_actor_role NOT IN ('super_admin', 'admin', 'registration_officer', 'finance_manager', 'moderator')
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Admin authentication required.');
  END IF;

  IF v_clean_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_STUDENT_REG_ID', 'message', 'Student registration number is required.');
  END IF;

  -- Check promoted authoritative registrations first
  SELECT
    id, full_name, full_name_bn, category, gender, batch_name, passing_year,
    current_class, mobile_number, student_id, payment_status,
    registration_approval_status, has_parent, parent_name, registration_type,
    gateway_environment
  INTO v_reg
  FROM public.registrations_2027
  WHERE upper(id) = v_clean_id
    AND COALESCE(gateway_environment, 'production') = 'production'
  LIMIT 1;

  IF FOUND THEN
    IF COALESCE(v_reg.registration_approval_status, 'approved') = 'rejected'
       OR lower(COALESCE(v_reg.payment_status, '')) = 'rejected'
    THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'STUDENT_REJECTED',
        'message', format('Registration %s is rejected and cannot host a Guardian pass.', v_reg.id)
      );
    END IF;

    v_eligible := public.is_guardian_eligible(v_reg.category, v_reg.gender, v_reg.current_class);

    -- Check existing guardian in guardian_registrations_2027 or manual staging
    SELECT id, registration_approval_status, payment_status
    INTO v_guard
    FROM public.guardian_registrations_2027
    WHERE upper(student_registration_id) = v_clean_id
      AND COALESCE(registration_approval_status, 'approved') <> 'rejected'
    LIMIT 1;

    IF FOUND THEN
      v_has_existing := true;
      v_existing_id := v_guard.id;
      v_existing_status := v_guard.registration_approval_status;
      v_existing_pay_status := v_guard.payment_status;
    ELSIF COALESCE(v_reg.has_parent, false) IS TRUE THEN
      v_has_existing := true;
      v_existing_id := COALESCE(v_reg.id || '-GRD', v_reg.id);
      v_existing_status := COALESCE(v_reg.registration_approval_status, 'approved');
      v_existing_pay_status := v_reg.payment_status;
    END IF;

    IF NOT v_has_existing THEN
      SELECT id, registration_approval_status, payment_status
      INTO v_man_guard
      FROM public.manual_registrations
      WHERE upper(COALESCE(linked_student_reg_id, '')) = v_clean_id
        AND category = 'guardian'
        AND registration_approval_status <> 'rejected'
        AND payment_status <> 'rejected'
      LIMIT 1;

      IF FOUND THEN
        v_has_existing := true;
        v_existing_id := v_man_guard.id;
        v_existing_status := v_man_guard.registration_approval_status;
        v_existing_pay_status := v_man_guard.payment_status;
      END IF;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'source', 'registrations_2027',
      'isApprovedInMain', true,
      'eligible', v_eligible,
      'alreadyHasGuardian', v_has_existing,
      'existingGuardianId', v_existing_id,
      'existingGuardianApprovalStatus', v_existing_status,
      'existingGuardianPaymentStatus', v_existing_pay_status,
      'student', jsonb_build_object(
        'id', v_reg.id,
        'fullName', v_reg.full_name,
        'fullNameBn', v_reg.full_name_bn,
        'category', v_reg.category,
        'gender', v_reg.gender,
        'batchName', v_reg.batch_name,
        'passingYear', v_reg.passing_year,
        'currentClass', v_reg.current_class,
        'mobileNumber', v_reg.mobile_number,
        'studentId', v_reg.student_id,
        'paymentStatus', v_reg.payment_status,
        'registrationApprovalStatus', COALESCE(v_reg.registration_approval_status, 'approved'),
        'registrationType', COALESCE(v_reg.registration_type, 'online')
      )
    );
  END IF;

  -- Fallback: check non-rejected manual_registrations staging table
  SELECT
    id, full_name, full_name_bn, category, gender, batch_name, passing_year,
    current_class, mobile_number, student_id, payment_status,
    registration_approval_status, has_parent, registration_type
  INTO v_man
  FROM public.manual_registrations
  WHERE upper(id) = v_clean_id
    AND category IN ('former', 'current')
    AND registration_approval_status <> 'rejected'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'STUDENT_NOT_FOUND',
      'message', format('No active Former or Current Student registration found for "%s".', v_clean_id)
    );
  END IF;

  v_eligible := public.is_guardian_eligible(v_man.category, v_man.gender, v_man.current_class);

  SELECT id, registration_approval_status, payment_status
  INTO v_man_guard
  FROM public.manual_registrations
  WHERE upper(COALESCE(linked_student_reg_id, '')) = v_clean_id
    AND category = 'guardian'
    AND registration_approval_status <> 'rejected'
    AND payment_status <> 'rejected'
  LIMIT 1;

  IF FOUND THEN
    v_has_existing := true;
    v_existing_id := v_man_guard.id;
    v_existing_status := v_man_guard.registration_approval_status;
    v_existing_pay_status := v_man_guard.payment_status;
  ELSIF COALESCE(v_man.has_parent, false) IS TRUE THEN
    v_has_existing := true;
    v_existing_id := v_man.id || '-GRD';
    v_existing_status := v_man.registration_approval_status;
    v_existing_pay_status := v_man.payment_status;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'source', 'manual_registrations',
    'isApprovedInMain', false,
    'eligible', v_eligible,
    'alreadyHasGuardian', v_has_existing,
    'existingGuardianId', v_existing_id,
    'existingGuardianApprovalStatus', v_existing_status,
    'existingGuardianPaymentStatus', v_existing_pay_status,
    'student', jsonb_build_object(
      'id', v_man.id,
      'fullName', v_man.full_name,
      'fullNameBn', v_man.full_name_bn,
      'category', v_man.category,
      'gender', v_man.gender,
      'batchName', v_man.batch_name,
      'passingYear', v_man.passing_year,
      'currentClass', v_man.current_class,
      'mobileNumber', v_man.mobile_number,
      'studentId', v_man.student_id,
      'paymentStatus', v_man.payment_status,
      'registrationApprovalStatus', v_man.registration_approval_status,
      'registrationType', COALESCE(v_man.registration_type, 'manual_venue')
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_lookup_student_for_manual_guardian(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_lookup_student_for_manual_guardian(TEXT) TO authenticated, service_role;

-- ============================================================================
-- 4. CENTRALIZED TRANSACTIONAL FINANCIAL POSTING HELPER (IDEMPOTENT)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.fn_post_manual_financial_to_central_finance(
  p_manual_id TEXT,
  p_actor_id TEXT,
  p_actor_name TEXT,
  p_verify_bank_receipt BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_sync            public.finance_sync_settings%ROWTYPE;
  v_rec             public.manual_registrations%ROWTYPE;
  v_provider        TEXT;
  v_principal       NUMERIC(14,2);
  v_posting_key     TEXT;
  v_existing_hcs    public.finance_hand_cash_collections%ROWTYPE;
  v_hcs_id          UUID;
  v_receipt_code    TEXT;
  v_cash_tx_id      UUID;
  v_target_reg_id   TEXT;
  v_col_date        DATE;
  v_bank_verified   BOOLEAN;
BEGIN
  -- Strict global lock order: finance_sync_settings -> manual_registrations -> collections
  SELECT * INTO v_sync
  FROM public.finance_sync_settings
  WHERE id = 'default'
  FOR UPDATE;

  SELECT * INTO v_rec
  FROM public.manual_registrations
  WHERE id = p_manual_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found for financial posting.');
  END IF;

  IF COALESCE(v_rec.financial_approval_status, 'pending') <> 'approved' OR COALESCE(v_rec.payment_status, 'pending') <> 'paid' THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FINANCIALLY_APPROVED', 'message', 'Manual financial approval is required before posting to Central Finance.');
  END IF;

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_principal := ROUND(
    CASE
      WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount
      ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0)
    END,
    2
  );

  IF v_principal <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Authoritative registration principal must be greater than zero.');
  END IF;

  v_posting_key := 'MANREG:' || v_rec.id || ':' || v_provider;
  v_col_date := COALESCE((v_rec.financial_approved_at AT TIME ZONE 'Asia/Dhaka')::date, (NOW() AT TIME ZONE 'Asia/Dhaka')::date);
  v_target_reg_id := CASE
    WHEN v_rec.category = 'guardian' THEN COALESCE(NULLIF(trim(v_rec.linked_guardian_id), ''), v_rec.id)
    ELSE v_rec.id
  END;

  -- Idempotency short-circuit
  IF v_rec.finance_posting_status IN ('POSTED', 'RECONCILED_EXISTING')
     AND v_rec.finance_posting_key = v_posting_key
  THEN
    IF v_provider = 'MANUAL_BANK' AND p_verify_bank_receipt IS TRUE AND COALESCE(v_rec.bank_receipt_verified, false) IS FALSE THEN
      UPDATE public.manual_registrations
      SET bank_receipt_verified = true,
          bank_receipt_verified_by = COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id),
          bank_receipt_verified_at = NOW(),
          updated_at = NOW()
      WHERE id = v_rec.id;

      UPDATE public.registrations_2027
      SET bank_receipt_verified = true,
          bank_receipt_verified_by = COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id),
          bank_receipt_verified_at = NOW()
      WHERE id = v_rec.id;
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', true,
      'provider', v_provider,
      'postingKey', v_posting_key,
      'handCashCollectionId', v_rec.finance_hand_cash_collection_id,
      'cashTransactionId', v_rec.finance_cash_transaction_id
    );
  END IF;

  -- Branch 1: Hand Cash -> finance_hand_cash_collections + finance_cash_transactions (CASH_RECEIVED)
  IF v_provider = 'MANUAL_CASH' THEN
    SELECT * INTO v_existing_hcs
    FROM public.finance_hand_cash_collections
    WHERE status = 'VERIFIED'
      AND (
        manual_registration_id = v_rec.id
        OR finance_posting_key = v_posting_key
        OR upper(COALESCE(registration_id, '')) = upper(v_target_reg_id)
      )
    LIMIT 1
    FOR UPDATE;

    IF FOUND THEN
      UPDATE public.manual_registrations
      SET gateway_provider = 'MANUAL_CASH',
          finance_posting_key = v_posting_key,
          finance_posted_at = COALESCE(finance_posted_at, NOW()),
          finance_hand_cash_collection_id = v_existing_hcs.id,
          finance_cash_transaction_id = v_existing_hcs.cash_transaction_id,
          finance_posting_status = 'POSTED',
          updated_at = NOW()
      WHERE id = v_rec.id;

      RETURN jsonb_build_object(
        'success', true,
        'alreadyPosted', true,
        'provider', 'MANUAL_CASH',
        'postingKey', v_posting_key,
        'handCashCollectionId', v_existing_hcs.id,
        'cashTransactionId', v_existing_hcs.cash_transaction_id
      );
    END IF;

    v_hcs_id := gen_random_uuid();
    v_receipt_code := 'HCS-' || lpad(nextval('seq_finance_hand_cash_code')::text, 5, '0');

    INSERT INTO public.finance_hand_cash_collections (
      id, receipt_code, collection_type, payer_name, mobile_number, email, batch_name,
      registration_id, linked_existing_registration, marked_registration_paid,
      registration_amount, donation_amount, total_amount, gateway_charge,
      purpose, collection_date, notes, is_anonymous, status,
      registration_source, manual_registration_id, finance_posting_key,
      created_by, created_by_name
    ) VALUES (
      v_hcs_id,
      v_receipt_code,
      'CASH_REGISTRATION',
      v_rec.full_name,
      v_rec.mobile_number,
      v_rec.email,
      v_rec.batch_name,
      v_target_reg_id,
      false,
      true,
      v_principal,
      0,
      v_principal,
      0,
      format('Venue Desk Hand Cash Registration (%s)%s',
        initcap(v_rec.category),
        CASE WHEN v_rec.category = 'guardian' AND v_rec.linked_student_reg_id IS NOT NULL
          THEN ' [Student: ' || v_rec.linked_student_reg_id || ']'
          ELSE '' END
      ),
      v_col_date,
      COALESCE(v_rec.financial_notes, v_rec.notes, 'Auto-posted from Venue Registration Desk financial approval'),
      false,
      'VERIFIED',
      'manual_venue',
      v_rec.id,
      v_posting_key,
      p_actor_id,
      COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id)
    );

    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, reference_no, description,
      status, hand_cash_collection_id, manual_registration_id, finance_posting_key,
      created_by, created_by_name
    ) VALUES (
      'CASH_RECEIVED',
      v_principal,
      v_col_date,
      v_receipt_code,
      format('Venue Hand Cash Reg (%s): %s [%s]', initcap(v_rec.category), v_rec.full_name, v_rec.id),
      'VERIFIED',
      v_hcs_id,
      v_rec.id,
      v_posting_key,
      p_actor_id,
      COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id)
    )
    RETURNING id INTO v_cash_tx_id;

    UPDATE public.finance_hand_cash_collections
    SET cash_transaction_id = v_cash_tx_id
    WHERE id = v_hcs_id;

    UPDATE public.manual_registrations
    SET gateway_provider = 'MANUAL_CASH',
        finance_posting_key = v_posting_key,
        finance_posted_at = NOW(),
        finance_hand_cash_collection_id = v_hcs_id,
        finance_cash_transaction_id = v_cash_tx_id,
        finance_posting_status = 'POSTED',
        updated_at = NOW()
    WHERE id = v_rec.id;

    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, after_data, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION_CASH', v_rec.id, 'MANUAL_CASH_POSTED',
      jsonb_build_object(
        'manualId', v_rec.id,
        'receiptCode', v_receipt_code,
        'handCashCollectionId', v_hcs_id,
        'cashTransactionId', v_cash_tx_id,
        'amount', v_principal,
        'postingKey', v_posting_key
      ),
      p_actor_id,
      COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id)
    );

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', false,
      'provider', 'MANUAL_CASH',
      'receiptCode', v_receipt_code,
      'postingKey', v_posting_key,
      'handCashCollectionId', v_hcs_id,
      'cashTransactionId', v_cash_tx_id
    );
  END IF;

  -- Branch 2: Direct bKash -> electronic Registration Payment (non-PayStation wallet until transferred)
  IF v_provider = 'MANUAL_BKASH' THEN
    UPDATE public.manual_registrations
    SET gateway_provider = 'MANUAL_BKASH',
        finance_posting_key = v_posting_key,
        finance_posted_at = NOW(),
        finance_posting_status = 'POSTED',
        updated_at = NOW()
    WHERE id = v_rec.id;

    UPDATE public.registrations_2027
    SET gateway_provider = 'MANUAL_BKASH',
        finance_posting_key = v_posting_key
    WHERE id = v_rec.id;

    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, after_data, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION_BKASH', v_rec.id, 'MANUAL_DIRECT_BKASH_VERIFIED',
      jsonb_build_object(
        'manualId', v_rec.id,
        'reference', COALESCE(v_rec.financial_reference, v_rec.transaction_id),
        'amount', v_principal,
        'postingKey', v_posting_key
      ),
      p_actor_id,
      COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id)
    );

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', false,
      'provider', 'MANUAL_BKASH',
      'postingKey', v_posting_key
    );
  END IF;

  -- Branch 3: Direct Bank Transfer -> verified receipt increases Available Bank Balance
  IF v_provider = 'MANUAL_BANK' THEN
    v_bank_verified := COALESCE(p_verify_bank_receipt, v_rec.bank_receipt_verified, true);

    UPDATE public.manual_registrations
    SET gateway_provider = 'MANUAL_BANK',
        bank_receipt_verified = v_bank_verified,
        bank_receipt_verified_by = CASE WHEN v_bank_verified THEN COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id) ELSE bank_receipt_verified_by END,
        bank_receipt_verified_at = CASE WHEN v_bank_verified THEN COALESCE(bank_receipt_verified_at, NOW()) ELSE bank_receipt_verified_at END,
        finance_posting_key = v_posting_key,
        finance_posted_at = NOW(),
        finance_posting_status = 'POSTED',
        updated_at = NOW()
    WHERE id = v_rec.id;

    UPDATE public.registrations_2027
    SET gateway_provider = 'MANUAL_BANK',
        bank_receipt_verified = v_bank_verified,
        bank_receipt_verified_by = CASE WHEN v_bank_verified THEN COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id) ELSE bank_receipt_verified_by END,
        bank_receipt_verified_at = CASE WHEN v_bank_verified THEN COALESCE(bank_receipt_verified_at, NOW()) ELSE bank_receipt_verified_at END,
        finance_posting_key = v_posting_key
    WHERE id = v_rec.id;

    INSERT INTO public.finance_audit_logs (
      entity_type, entity_id, action, after_data, performed_by, performed_by_name
    ) VALUES (
      'MANUAL_REGISTRATION_BANK', v_rec.id, 'MANUAL_BANK_TRANSFER_POSTED',
      jsonb_build_object(
        'manualId', v_rec.id,
        'reference', COALESCE(v_rec.financial_reference, v_rec.transaction_id),
        'amount', v_principal,
        'bankReceiptVerified', v_bank_verified,
        'postingKey', v_posting_key
      ),
      p_actor_id,
      COALESCE(NULLIF(trim(p_actor_name), ''), p_actor_id)
    );

    RETURN jsonb_build_object(
      'success', true,
      'alreadyPosted', false,
      'provider', 'MANUAL_BANK',
      'bankReceiptVerified', v_bank_verified,
      'postingKey', v_posting_key
    );
  END IF;

  -- Branch 4: PAYSTATION (must already be server-verified)
  UPDATE public.manual_registrations
  SET gateway_provider = 'PAYSTATION',
      finance_posting_key = v_posting_key,
      finance_posted_at = COALESCE(finance_posted_at, NOW()),
      finance_posting_status = 'POSTED',
      updated_at = NOW()
  WHERE id = v_rec.id;

  RETURN jsonb_build_object(
    'success', true,
    'alreadyPosted', false,
    'provider', 'PAYSTATION',
    'postingKey', v_posting_key
  );
END;
$$;

REVOKE ALL ON FUNCTION public.fn_post_manual_financial_to_central_finance(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_post_manual_financial_to_central_finance(TEXT, TEXT, TEXT, BOOLEAN) TO service_role;

-- ============================================================================
-- 5. VENUE REGISTRATION CREATION & APPROVAL RPCs (CUSTOM AMOUNT + GUARDIAN + RBAC)
-- ============================================================================

DROP FUNCTION IF EXISTS public.rpc_create_manual_registration(jsonb);

CREATE OR REPLACE FUNCTION public.rpc_create_manual_registration(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role     TEXT := COALESCE(public.current_admin_role(), '');
  v_id             TEXT;
  v_qr_token       TEXT;
  v_category       TEXT;
  v_full_name      TEXT;
  v_mobile         TEXT;
  v_batch          TEXT;
  v_tshirt         TEXT;
  v_gender         TEXT;
  v_student_id     TEXT;
  v_created_by_id  TEXT;
  v_created_by_nm  TEXT;
  v_reg_fee        NUMERIC(14,2);
  v_parent_fee     NUMERIC(14,2) := 0;
  v_fin_amount     NUMERIC(14,2);
  v_gateway_charge NUMERIC(14,2) := 0;
  v_pay_method     TEXT;
  v_gw_provider    TEXT;
  v_fin_method     TEXT;
  v_fin_ref        TEXT;
  v_linked_stu_id  TEXT;
  v_linked_stu_nm  TEXT;
  v_linked_stu_cat TEXT;
  v_linked_stu_bat TEXT;
  v_parent_rel     TEXT;
  v_parent_age     TEXT;
  v_parent_photo   TEXT;
  v_lookup         JSONB;
  v_inserted       public.manual_registrations%ROWTYPE;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND v_actor_role NOT IN ('super_admin', 'admin', 'registration_officer')
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Only Registration Officer, Admin, or Super Admin can create manual registrations.');
  END IF;

  v_category  := lower(trim(COALESCE(p_payload->>'category', 'former')));
  v_full_name := trim(COALESCE(p_payload->>'full_name', ''));
  v_mobile    := trim(COALESCE(p_payload->>'mobile_number', ''));
  v_batch     := trim(COALESCE(p_payload->>'batch_name', ''));
  v_tshirt    := COALESCE(NULLIF(trim(COALESCE(p_payload->>'t_shirt_size', '')), ''), CASE WHEN v_category = 'guardian' THEN 'N/A' ELSE 'L' END);
  v_gender    := NULLIF(lower(trim(COALESCE(p_payload->>'gender', ''))), '');
  v_student_id := NULLIF(trim(COALESCE(p_payload->>'student_id', '')), '');
  v_created_by_id := COALESCE(NULLIF(trim(COALESCE(p_payload->>'created_by_admin_id', '')), ''), 'STAFF');
  v_created_by_nm := COALESCE(NULLIF(trim(COALESCE(p_payload->>'created_by_admin_name', '')), ''), 'Registration Officer');

  IF v_category NOT IN ('former', 'current', 'guardian') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Category must be former, current, or guardian.');
  END IF;

  IF v_gender IS NOT NULL AND v_gender NOT IN ('male', 'female') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Gender must be male or female.');
  END IF;

  IF length(v_full_name) < 2 THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Full name must be at least 2 characters.');
  END IF;

  IF v_mobile = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Mobile number is required.');
  END IF;

  -- Strictly validate operator-entered amount (NO category fee override or silent fallback!)
  BEGIN
    v_fin_amount := ROUND(COALESCE(
      NULLIF(p_payload->>'financial_amount', '')::numeric,
      NULLIF(p_payload->>'registration_fee', '')::numeric
    ), 2);
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be a valid finite number.');
  END;

  IF v_fin_amount IS NULL OR v_fin_amount <= 0 OR v_fin_amount > 1000000 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Authoritative custom payment amount must be strictly greater than zero.');
  END IF;

  v_reg_fee := COALESCE(ROUND(NULLIF(p_payload->>'registration_fee', '')::numeric, 2), v_fin_amount);
  IF v_reg_fee <= 0 THEN
    v_reg_fee := v_fin_amount;
  END IF;

  -- Standalone Guardian vs Accompanying Parent pass
  IF v_category = 'guardian' THEN
    v_linked_stu_id := upper(trim(COALESCE(p_payload->>'linked_student_reg_id', '')));
    v_parent_rel    := NULLIF(trim(COALESCE(p_payload->>'parent_relation', p_payload->>'guardian_relation', '')), '');
    v_parent_age    := NULLIF(trim(COALESCE(p_payload->>'parent_age', p_payload->>'guardian_age', '')), '');
    v_parent_photo  := NULLIF(trim(COALESCE(p_payload->>'parent_photo_url', p_payload->>'photo_url', '')), '');

    IF v_linked_stu_id = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'STUDENT_REG_REQUIRED', 'message', 'Linked Student Registration Number is required for Guardian registration.');
    END IF;

    IF v_parent_rel IS NULL OR lower(v_parent_rel) NOT IN ('father', 'mother', 'sister', 'husband') THEN
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Guardian relation must be Father, Mother, Sister, or Husband.');
    END IF;

    IF v_parent_photo IS NULL OR v_parent_photo = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Guardian portrait photo is required.');
    END IF;

    v_lookup := public.rpc_lookup_student_for_manual_guardian(v_linked_stu_id);
    IF COALESCE((v_lookup->>'success')::boolean, false) IS NOT TRUE THEN
      RETURN v_lookup;
    END IF;

    IF COALESCE((v_lookup->>'eligible')::boolean, false) IS NOT TRUE THEN
      RETURN jsonb_build_object('success', false, 'error', 'GUARDIAN_NOT_ELIGIBLE', 'message', 'Linked student is not eligible for a Guardian pass under reunion policy.');
    END IF;

    IF COALESCE((v_lookup->>'alreadyHasGuardian')::boolean, false) IS TRUE THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_GUARDIAN',
        'message', format('Student %s already has a registered/pending Guardian (%s). Duplicate guardian fee is not allowed.', v_linked_stu_id, COALESCE(v_lookup->>'existingGuardianId', 'Existing'))
      );
    END IF;

    v_linked_stu_nm  := v_lookup->'student'->>'fullName';
    v_linked_stu_cat := v_lookup->'student'->>'category';
    v_linked_stu_bat := v_lookup->'student'->>'batchName';
    IF v_batch = '' THEN
      v_batch := COALESCE('Guardian · ' || COALESCE(v_linked_stu_bat, v_linked_stu_id), 'Guardian');
    END IF;
    v_parent_fee := v_fin_amount;
    v_reg_fee    := v_fin_amount;
  ELSE
    IF v_batch = '' THEN
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Batch or Class is required.');
    END IF;

    IF COALESCE((p_payload->>'has_parent')::boolean, false) IS TRUE THEN
      v_parent_fee := COALESCE(ROUND(NULLIF(p_payload->>'parent_fee', '')::numeric, 2), 0);
      v_reg_fee := GREATEST(0, v_fin_amount - v_parent_fee);
    END IF;
  END IF;

  v_pay_method  := public.fn_normalize_manual_payment_method(COALESCE(p_payload->>'payment_method', p_payload->>'financial_method', 'cash'));
  v_gw_provider := public.fn_resolve_manual_gateway_provider(v_pay_method, p_payload->>'gateway_provider');
  v_fin_method  := COALESCE(
    NULLIF(trim(COALESCE(p_payload->>'financial_method', '')), ''),
    CASE v_gw_provider
      WHEN 'MANUAL_CASH' THEN 'Hand Cash'
      WHEN 'MANUAL_BKASH' THEN 'Direct bKash'
      WHEN 'MANUAL_BANK' THEN 'Bank Transfer'
      ELSE 'PayStation'
    END
  );
  v_fin_ref := NULLIF(trim(COALESCE(p_payload->>'financial_reference', p_payload->>'transaction_id', '')), '');

  IF v_gw_provider IN ('MANUAL_BKASH', 'MANUAL_BANK') AND v_fin_ref IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REFERENCE_REQUIRED',
      'message', format('%s requires a valid transaction or slip reference.', v_fin_method)
    );
  END IF;

  IF v_gw_provider = 'PAYSTATION' THEN
    v_gateway_charge := GREATEST(0, COALESCE(ROUND(NULLIF(p_payload->>'gateway_charge', '')::numeric, 2), 0));
  ELSE
    -- Cash, Direct bKash & Bank Transfer NEVER carry a PayStation gateway surcharge
    v_gateway_charge := 0;
  END IF;

  IF v_category = 'current' AND v_student_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(student_id) = upper(v_student_id))
       OR EXISTS (
         SELECT 1 FROM public.manual_registrations
         WHERE upper(student_id) = upper(v_student_id)
           AND registration_approval_status <> 'rejected'
           AND payment_status <> 'rejected'
       )
    THEN
      RETURN jsonb_build_object('success', false, 'error', 'DUPLICATE_STUDENT_ID', 'message', format('Student ID %s is already registered.', v_student_id));
    END IF;
  END IF;

  v_id := NULLIF(trim(COALESCE(p_payload->>'id', '')), '');
  IF v_id IS NULL OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE id = v_id) THEN
    v_id := 'PLSCF-2027-' ||
      CASE v_category
        WHEN 'current' THEN 'MC'
        WHEN 'guardian' THEN 'MG'
        ELSE 'MF'
      END || lpad(floor(1000 + random() * 9000)::int::text, 4, '0');
  END IF;

  v_qr_token := NULLIF(upper(trim(COALESCE(p_payload->>'qr_token', ''))), '');
  IF v_qr_token IS NULL
     OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE qr_token = v_qr_token)
     OR EXISTS (SELECT 1 FROM public.registrations_2027 WHERE qr_token = v_qr_token)
     OR EXISTS (SELECT 1 FROM public.guardian_registrations_2027 WHERE qr_token = v_qr_token)
  THEN
    v_qr_token := public.generate_unique_participant_qr_token();
  END IF;

  INSERT INTO public.manual_registrations (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number,
    email, address, category, student_id, passing_year, last_class_attended,
    current_class, batch_name, group_or_section, roll_number, t_shirt_size,
    gender, blood_group, has_parent, parent_name, parent_age, parent_phone,
    parent_relation, parent_photo_url, parent_photo_storage_path, parent_fee,
    registration_fee, donation_amount, total_paid, payment_status, payment_method,
    transaction_id, qr_token, notes, year, is_manual_registration,
    registration_type, registration_approval_status, created_by_admin_id,
    created_by_admin_name, financial_amount, financial_description,
    financial_method, financial_reference, financial_notes, financial_approval_status,
    linked_student_reg_id, linked_student_name, linked_student_category, linked_student_batch,
    gateway_charge, gateway_invoice_number, gateway_provider, gateway_environment
  ) VALUES (
    v_id,
    v_full_name,
    NULLIF(trim(COALESCE(p_payload->>'full_name_bn', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'photo_url', '')), ''), v_parent_photo, ''),
    NULLIF(trim(COALESCE(p_payload->>'photo_storage_path', '')), ''),
    v_mobile,
    NULLIF(trim(COALESCE(p_payload->>'email', '')), ''),
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'address', '')), ''), 'Faridpur'),
    v_category,
    v_student_id,
    NULLIF(trim(COALESCE(p_payload->>'passing_year', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'last_class_attended', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'current_class', '')), ''),
    v_batch,
    NULLIF(trim(COALESCE(p_payload->>'group_or_section', '')), ''),
    NULLIF(trim(COALESCE(p_payload->>'roll_number', '')), ''),
    v_tshirt,
    v_gender,
    NULLIF(trim(COALESCE(p_payload->>'blood_group', '')), ''),
    CASE WHEN v_category = 'guardian' THEN false ELSE COALESCE((p_payload->>'has_parent')::boolean, false) END,
    CASE WHEN v_category = 'guardian' THEN v_full_name ELSE NULLIF(trim(COALESCE(p_payload->>'parent_name', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_parent_age ELSE NULLIF(trim(COALESCE(p_payload->>'parent_age', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_mobile ELSE NULLIF(trim(COALESCE(p_payload->>'parent_phone', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_parent_rel ELSE NULLIF(trim(COALESCE(p_payload->>'parent_relation', '')), '') END,
    CASE WHEN v_category = 'guardian' THEN v_parent_photo ELSE NULLIF(trim(COALESCE(p_payload->>'parent_photo_url', '')), '') END,
    NULLIF(trim(COALESCE(p_payload->>'parent_photo_storage_path', '')), ''),
    v_parent_fee,
    v_reg_fee,
    0,
    0,
    'pending',
    v_pay_method,
    v_fin_ref,
    v_qr_token,
    NULLIF(trim(COALESCE(p_payload->>'notes', '')), ''),
    COALESCE((p_payload->>'year')::int, 2027),
    true,
    'manual_venue',
    'pending',
    v_created_by_id,
    v_created_by_nm,
    v_fin_amount,
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'financial_description', '')), ''), 'Venue Desk Registration (' || initcap(v_category) || ')'),
    v_fin_method,
    v_fin_ref,
    NULLIF(trim(COALESCE(p_payload->>'financial_notes', '')), ''),
    'pending',
    v_linked_stu_id,
    v_linked_stu_nm,
    v_linked_stu_cat,
    v_linked_stu_bat,
    v_gateway_charge,
    NULLIF(trim(COALESCE(p_payload->>'gateway_invoice_number', '')), ''),
    v_gw_provider,
    COALESCE(NULLIF(trim(COALESCE(p_payload->>'gateway_environment', '')), ''), 'production')
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.manual_registration_audit_logs (
    manual_registration_id, action_type, actor_id, actor_name, after_data
  ) VALUES (
    v_id, 'CREATE_MANUAL_REGISTRATION', v_created_by_id, v_created_by_nm, to_jsonb(v_inserted)
  );

  RETURN jsonb_build_object(
    'success', true,
    'data', to_jsonb(v_inserted),
    'id', v_inserted.id,
    'qr_token', v_inserted.qr_token
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_create_manual_registration(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_manual_registration(jsonb) TO authenticated, service_role;

-- Approve registration (strict RBAC: only super_admin may pass p_approve_payment=true)
DROP FUNCTION IF EXISTS public.rpc_approve_manual_registration(text, text, text);
DROP FUNCTION IF EXISTS public.rpc_approve_manual_registration(text, text, text, boolean);

CREATE OR REPLACE FUNCTION public.rpc_approve_manual_registration(
  p_id text,
  p_admin_id text,
  p_notes text DEFAULT NULL::text,
  p_approve_payment boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role     TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service     BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console     BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_rec            public.manual_registrations%ROWTYPE;
  v_admin_name     TEXT;
  v_provider       TEXT;
  v_pay_method     TEXT;
  v_principal      NUMERIC(14,2);
  v_new_pay_status TEXT;
  v_new_total_paid NUMERIC(14,2);
  v_new_fin_status TEXT;
  v_card_serial    INTEGER;
  v_guard_id       TEXT;
  v_guard_serial   INTEGER;
  v_stu_reg        RECORD;
  v_post_res       JSONB;
  v_fin_ref        TEXT;
BEGIN
  IF NOT v_is_service AND NOT v_is_console THEN
    IF p_approve_payment IS TRUE THEN
      IF v_actor_role <> 'super_admin' THEN
        RETURN jsonb_build_object(
          'success', false,
          'error', 'UNAUTHORIZED_FINANCIAL_APPROVAL',
          'message', 'Only Super Admin may execute combined registration + payment verification approval.'
        );
      END IF;
    ELSIF v_actor_role NOT IN ('super_admin', 'admin') THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'UNAUTHORIZED',
        'message', 'Only Super Admin or Admin can approve registrations.'
      );
    END IF;
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF v_rec.registration_approval_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'error', 'ALREADY_REJECTED', 'message', 'Registration was already rejected.');
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, p_admin_id)
  INTO v_admin_name
  FROM public.admin_accounts
  WHERE id = p_admin_id OR auth_user_id = auth.uid()
  LIMIT 1;
  v_admin_name := COALESCE(v_admin_name, p_admin_id, 'Super Admin');

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_pay_method := public.fn_normalize_manual_payment_method(v_rec.payment_method);
  v_principal := ROUND(CASE WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0) END, 2);

  -- Never allow manual payment mark-as-paid for an unverified PayStation checkout
  IF p_approve_payment IS TRUE AND v_provider = 'PAYSTATION' AND COALESCE(v_rec.payment_status, 'pending') <> 'paid' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pending_orders po
      WHERE (po.invoice_number = v_rec.gateway_invoice_number OR po.manual_registration_id = v_rec.id)
        AND po.status = 'paid'
    ) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'PAYSTATION_UNVERIFIED',
        'message', 'PayStation payments can only be verified via server-side PayStation verification/IPN, never manually.'
      );
    END IF;
  END IF;

  IF p_approve_payment IS TRUE THEN
    v_new_fin_status := 'approved';
    v_new_pay_status := 'paid';
    v_new_total_paid := v_principal + COALESCE(v_rec.gateway_charge, 0);
  ELSE
    v_new_fin_status := v_rec.financial_approval_status;
    v_new_pay_status := v_rec.payment_status;
    v_new_total_paid := v_rec.total_paid;
  END IF;

  v_fin_ref := COALESCE(NULLIF(trim(v_rec.transaction_id), ''), NULLIF(trim(v_rec.financial_reference), ''), 'MAN-' || v_rec.id);

  -- Branch A: Standalone Guardian Registration (linked to an existing approved student)
  IF v_rec.category = 'guardian' THEN
    SELECT id, full_name, category, gender, current_class, has_parent
    INTO v_stu_reg
    FROM public.registrations_2027
    WHERE upper(id) = upper(COALESCE(v_rec.linked_student_reg_id, ''))
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'LINKED_STUDENT_NOT_APPROVED',
        'message', format('Linked student %s must be approved in main registrations before approving the Guardian registration.', COALESCE(v_rec.linked_student_reg_id, ''))
      );
    END IF;

    v_guard_id := COALESCE(
      NULLIF(trim(v_rec.linked_guardian_id), ''),
      (SELECT id FROM public.guardian_registrations_2027 WHERE manual_registration_id = v_rec.id LIMIT 1),
      public.generate_unique_guardian_reg_id(COALESCE(v_rec.year, 2027))
    );

    -- Update manual_registrations first
    UPDATE public.manual_registrations
    SET registration_approval_status = 'approved',
        approved_by = v_admin_name,
        approved_at = COALESCE(approved_at, NOW()),
        approval_notes = COALESCE(p_notes, approval_notes),
        financial_approval_status = v_new_fin_status,
        financial_approved_by = CASE WHEN p_approve_payment THEN v_admin_name ELSE financial_approved_by END,
        financial_approved_at = CASE WHEN p_approve_payment THEN COALESCE(financial_approved_at, NOW()) ELSE financial_approved_at END,
        payment_status = v_new_pay_status,
        total_paid = v_new_total_paid,
        gateway_provider = v_provider,
        linked_guardian_id = v_guard_id,
        transaction_id = COALESCE(NULLIF(trim(transaction_id), ''), v_fin_ref),
        updated_at = NOW()
    WHERE id = v_rec.id;

    IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
      INSERT INTO public.guardian_registrations_2027 (
        id, registration_id, student_registration_id, event_id, year,
        guardian_name, guardian_name_bn, mobile_number, relation,
        guardian_phone, guardian_relation, guardian_age,
        photo_url, photo_storage_path, qr_token,
        registration_fee, guardian_fee, gateway_charge, total_paid,
        payment_status, registration_approval_status, financial_approval_status,
        transaction_id, payment_method, gateway_invoice_number, gateway_provider,
        gateway_environment, is_manual_registration, registration_source,
        manual_registration_id, approved_by, approved_at,
        financial_approved_by, financial_approved_at, registered_at
      ) VALUES (
        v_guard_id,
        v_guard_id,
        v_stu_reg.id,
        'PLSCF-2027',
        COALESCE(v_rec.year, 2027),
        v_rec.full_name,
        v_rec.full_name_bn,
        v_rec.mobile_number,
        COALESCE(v_rec.parent_relation, 'Guardian'),
        v_rec.mobile_number,
        COALESCE(v_rec.parent_relation, 'Guardian'),
        v_rec.parent_age,
        COALESCE(v_rec.parent_photo_url, v_rec.photo_url, ''),
        COALESCE(v_rec.parent_photo_storage_path, v_rec.photo_storage_path),
        v_rec.qr_token,
        v_principal,
        v_principal,
        COALESCE(v_rec.gateway_charge, 0),
        v_new_total_paid,
        v_new_pay_status,
        'approved',
        v_new_fin_status,
        v_fin_ref,
        v_pay_method,
        v_rec.gateway_invoice_number,
        v_provider,
        COALESCE(v_rec.gateway_environment, 'production'),
        true,
        'manual_venue',
        v_rec.id,
        v_admin_name,
        NOW(),
        CASE WHEN v_new_fin_status = 'approved' THEN v_admin_name ELSE NULL END,
        CASE WHEN v_new_fin_status = 'approved' THEN NOW() ELSE NULL END,
        COALESCE(v_rec.registered_at, v_rec.updated_at, NOW())
      )
      ON CONFLICT (id) DO UPDATE SET
        payment_status = EXCLUDED.payment_status,
        financial_approval_status = EXCLUDED.financial_approval_status,
        total_paid = EXCLUDED.total_paid,
        gateway_provider = EXCLUDED.gateway_provider,
        registration_approval_status = 'approved',
        approved_by = COALESCE(public.guardian_registrations_2027.approved_by, EXCLUDED.approved_by),
        approved_at = COALESCE(public.guardian_registrations_2027.approved_at, EXCLUDED.approved_at),
        financial_approved_by = COALESCE(EXCLUDED.financial_approved_by, public.guardian_registrations_2027.financial_approved_by),
        financial_approved_at = COALESCE(EXCLUDED.financial_approved_at, public.guardian_registrations_2027.financial_approved_at),
        updated_at = NOW();

      -- Card serial is assigned automatically on INSERT by trg_assign_and_protect_guardian_card_serial
      SELECT card_serial_number INTO v_guard_serial
      FROM public.guardian_registrations_2027
      WHERE id = v_guard_id;
    END IF;

    -- Idempotently post to Central Finance if financially approved
    IF v_new_fin_status = 'approved' AND v_new_pay_status = 'paid' THEN
      v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, p_admin_id, v_admin_name, NULL);
    END IF;

    INSERT INTO public.manual_registration_audit_logs (
      manual_registration_id, action_type, actor_id, actor_name, after_data
    ) VALUES (
      v_rec.id,
      CASE WHEN p_approve_payment THEN 'APPROVE_GUARDIAN_AND_PAYMENT' ELSE 'APPROVE_GUARDIAN_REGISTRATION' END,
      p_admin_id,
      v_admin_name,
      jsonb_build_object('guardianId', v_guard_id, 'studentId', v_stu_reg.id, 'paymentStatus', v_new_pay_status, 'centralFinance', v_post_res)
    );

    RETURN jsonb_build_object(
      'success', true,
      'id', v_rec.id,
      'guardian_id', v_guard_id,
      'student_registration_id', v_stu_reg.id,
      'payment_status', v_new_pay_status,
      'financial_approval_status', v_new_fin_status,
      'central_finance', v_post_res
    );
  END IF;

  -- Branch B: Former / Current Student Registration -> sync into registrations_2027
  UPDATE public.manual_registrations
  SET registration_approval_status = 'approved',
      approved_by = v_admin_name,
      approved_at = COALESCE(approved_at, NOW()),
      approval_notes = COALESCE(p_notes, approval_notes),
      financial_approval_status = v_new_fin_status,
      financial_approved_by = CASE WHEN p_approve_payment THEN v_admin_name ELSE financial_approved_by END,
      financial_approved_at = CASE WHEN p_approve_payment THEN COALESCE(financial_approved_at, NOW()) ELSE financial_approved_at END,
      payment_status = v_new_pay_status,
      total_paid = v_new_total_paid,
      gateway_provider = v_provider,
      transaction_id = COALESCE(NULLIF(trim(transaction_id), ''), v_fin_ref),
      updated_at = NOW()
  WHERE id = v_rec.id;

  INSERT INTO public.registrations_2027 (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
    category, student_id, passing_year, last_class_attended, current_class, batch_name,
    group_or_section, roll_number, t_shirt_size, gender, blood_group,
    has_parent, parent_name, parent_age, parent_phone, parent_relation,
    parent_photo_url, parent_photo_storage_path, parent_fee,
    registration_fee, donation_amount, gateway_charge, total_paid,
    payment_status, payment_method, transaction_id, qr_token, notes, year, event_id,
    is_manual_registration, registration_type, registration_approval_status,
    approval_notes, approved_by, approved_at, gateway_invoice_number,
    gateway_provider, gateway_environment, registered_at
  ) VALUES (
    v_rec.id, v_rec.full_name, v_rec.full_name_bn, v_rec.photo_url, v_rec.photo_storage_path,
    v_rec.mobile_number, v_rec.email, v_rec.address, v_rec.category, v_rec.student_id,
    v_rec.passing_year, v_rec.last_class_attended, v_rec.current_class, v_rec.batch_name,
    v_rec.group_or_section, v_rec.roll_number, v_rec.t_shirt_size, v_rec.gender, v_rec.blood_group,
    v_rec.has_parent, v_rec.parent_name, v_rec.parent_age, v_rec.parent_phone, v_rec.parent_relation,
    v_rec.parent_photo_url, v_rec.parent_photo_storage_path, COALESCE(v_rec.parent_fee, 0),
    GREATEST(0, v_principal - COALESCE(v_rec.parent_fee, 0)),
    COALESCE(v_rec.donation_amount, 0), COALESCE(v_rec.gateway_charge, 0), v_new_total_paid,
    v_new_pay_status, v_pay_method, v_fin_ref, v_rec.qr_token, v_rec.notes, v_rec.year, 'PLSCF-2027',
    true, 'manual_venue', 'approved', p_notes, v_admin_name, NOW(), v_rec.gateway_invoice_number,
    v_provider, COALESCE(v_rec.gateway_environment, 'production'), COALESCE(v_rec.registered_at, v_rec.updated_at, NOW())
  )
  ON CONFLICT (id) DO UPDATE SET
    payment_status = EXCLUDED.payment_status,
    payment_method = EXCLUDED.payment_method,
    total_paid = EXCLUDED.total_paid,
    registration_fee = EXCLUDED.registration_fee,
    parent_fee = EXCLUDED.parent_fee,
    gateway_charge = EXCLUDED.gateway_charge,
    gateway_provider = EXCLUDED.gateway_provider,
    registration_approval_status = 'approved',
    approval_notes = COALESCE(EXCLUDED.approval_notes, public.registrations_2027.approval_notes),
    approved_by = COALESCE(public.registrations_2027.approved_by, EXCLUDED.approved_by),
    approved_at = COALESCE(public.registrations_2027.approved_at, EXCLUDED.approved_at);

  -- Card serial is assigned automatically on INSERT by trg_assign_and_protect_registration_card_serial
  SELECT card_serial_number INTO v_card_serial
  FROM public.registrations_2027
  WHERE id = v_rec.id;

  IF v_new_fin_status = 'approved' AND v_new_pay_status = 'paid' THEN
    v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, p_admin_id, v_admin_name, NULL);
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    manual_registration_id, action_type, actor_id, actor_name, after_data
  ) VALUES (
    v_rec.id,
    CASE WHEN p_approve_payment THEN 'APPROVE_REG_AND_PAYMENT' ELSE 'APPROVE_REGISTRATION' END,
    p_admin_id,
    v_admin_name,
    jsonb_build_object('paymentStatus', v_new_pay_status, 'financialStatus', v_new_fin_status, 'centralFinance', v_post_res)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'payment_status', v_new_pay_status,
    'financial_approval_status', v_new_fin_status,
    'card_serial_number', v_card_serial,
    'central_finance', v_post_res
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_approve_manual_registration(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_manual_registration(text, text, text, boolean) TO authenticated, service_role;

-- Financial Approval RPC (idempotent + immediate Central Finance posting even if reg is pending)
DROP FUNCTION IF EXISTS public.rpc_approve_manual_financial(text, text, text);

CREATE OR REPLACE FUNCTION public.rpc_approve_manual_financial(
  p_id text,
  p_fin_id text,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_is_service BOOLEAN := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role';
  v_is_console BOOLEAN := (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'));
  v_rec        public.manual_registrations%ROWTYPE;
  v_actor_name TEXT;
  v_provider   TEXT;
  v_pay_method TEXT;
  v_principal  NUMERIC(14,2);
  v_total_paid NUMERIC(14,2);
  v_fin_ref    TEXT;
  v_post_res   JSONB;
BEGIN
  IF NOT v_is_service AND NOT v_is_console AND v_actor_role NOT IN ('super_admin', 'finance_manager') THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNAUTHORIZED',
      'message', 'Only Super Admin or Finance Manager can approve manual registration financials.'
    );
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, p_fin_id)
  INTO v_actor_name
  FROM public.admin_accounts
  WHERE id = p_fin_id OR auth_user_id = auth.uid()
  LIMIT 1;
  v_actor_name := COALESCE(v_actor_name, p_fin_id, 'Finance Approver');

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_pay_method := public.fn_normalize_manual_payment_method(v_rec.payment_method);
  v_principal := ROUND(CASE WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0) END, 2);

  IF v_provider = 'PAYSTATION' AND COALESCE(v_rec.payment_status, 'pending') <> 'paid' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.pending_orders po
      WHERE (po.invoice_number = v_rec.gateway_invoice_number OR po.manual_registration_id = v_rec.id)
        AND po.status = 'paid'
    ) THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'PAYSTATION_UNVERIFIED',
        'message', 'PayStation transactions cannot be manually marked paid; complete server-side PayStation verification instead.'
      );
    END IF;
  END IF;

  IF v_rec.financial_approval_status = 'approved' AND v_rec.payment_status = 'paid' THEN
    -- Ensure Central Finance posting is idempotently synced if missing
    v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, p_fin_id, v_actor_name, NULL);
    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_APPROVED',
      'id', v_rec.id,
      'payment_status', 'paid',
      'central_finance', v_post_res
    );
  END IF;

  v_total_paid := v_principal + COALESCE(v_rec.gateway_charge, 0);
  v_fin_ref := COALESCE(NULLIF(trim(v_rec.transaction_id), ''), NULLIF(trim(v_rec.financial_reference), ''), 'FIN-' || v_rec.id);

  UPDATE public.manual_registrations
  SET financial_approval_status = 'approved',
      financial_approved_by = v_actor_name,
      financial_approved_at = NOW(),
      financial_notes = COALESCE(p_notes, financial_notes),
      payment_status = 'paid',
      total_paid = v_total_paid,
      gateway_provider = v_provider,
      payment_method = v_pay_method,
      transaction_id = v_fin_ref,
      updated_at = NOW()
  WHERE id = v_rec.id;

  -- Sync promoted registration if already approved in registrations_2027 / guardian_registrations_2027
  UPDATE public.registrations_2027
  SET payment_status = 'paid',
      total_paid = v_total_paid,
      payment_method = v_pay_method,
      gateway_provider = v_provider,
      transaction_id = COALESCE(NULLIF(trim(transaction_id), ''), v_fin_ref),
      verified_by = v_actor_name,
      verification_timestamp = NOW()
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET payment_status = 'paid',
        financial_approval_status = 'approved',
        financial_approved_by = v_actor_name,
        financial_approved_at = NOW(),
        total_paid = v_total_paid,
        gateway_provider = v_provider,
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  v_post_res := public.fn_post_manual_financial_to_central_finance(v_rec.id, p_fin_id, v_actor_name, NULL);

  INSERT INTO public.manual_registration_audit_logs (
    manual_registration_id, action_type, actor_id, actor_name, after_data
  ) VALUES (
    v_rec.id, 'APPROVE_MANUAL_FINANCIAL', p_fin_id, v_actor_name,
    jsonb_build_object('amount', v_principal, 'provider', v_provider, 'centralFinance', v_post_res)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'payment_status', 'paid',
    'financial_approval_status', 'approved',
    'central_finance', v_post_res
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_approve_manual_financial(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_approve_manual_financial(text, text, text) TO authenticated, service_role;

-- Reject manual registration: preserves financial receipt if money was already received!
DROP FUNCTION IF EXISTS public.rpc_reject_manual_registration(text, text, text);

CREATE OR REPLACE FUNCTION public.rpc_reject_manual_registration(
  p_id text,
  p_admin_id text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_rec        public.manual_registrations%ROWTYPE;
  v_admin_name TEXT;
  v_keep_paid  BOOLEAN;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND v_actor_role NOT IN ('super_admin', 'admin')
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Admin or Super Admin privileges required.');
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, p_admin_id)
  INTO v_admin_name FROM public.admin_accounts WHERE id = p_admin_id OR auth_user_id = auth.uid() LIMIT 1;
  v_admin_name := COALESCE(v_admin_name, p_admin_id, 'Admin');

  v_keep_paid := (v_rec.financial_approval_status = 'approved' AND v_rec.payment_status = 'paid');

  UPDATE public.manual_registrations
  SET registration_approval_status = 'rejected',
      rejected_by = v_admin_name,
      rejected_at = NOW(),
      rejection_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Rejected during verification'),
      -- Preserve financial receipt if payment was already approved; require explicit refund otherwise
      financial_approval_status = CASE WHEN v_keep_paid THEN 'approved' ELSE 'rejected' END,
      payment_status = CASE WHEN v_keep_paid THEN 'paid' ELSE 'rejected' END,
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET registration_approval_status = 'rejected',
      payment_status = CASE WHEN v_keep_paid THEN payment_status ELSE 'rejected' END
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET registration_approval_status = 'rejected',
        payment_status = CASE WHEN v_keep_paid THEN payment_status ELSE 'rejected' END,
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    manual_registration_id, action_type, actor_id, actor_name, after_data
  ) VALUES (
    v_rec.id, 'REJECT_MANUAL_REGISTRATION', p_admin_id, v_admin_name,
    jsonb_build_object('reason', p_reason, 'preservedPaidFinancialReceipt', v_keep_paid)
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'registration_approval_status', 'rejected',
    'financial_preserved', v_keep_paid
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_reject_manual_registration(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reject_manual_registration(text, text, text) TO authenticated, service_role;

-- Reject manual financial: never silently deletes already posted money without audit/reversal
DROP FUNCTION IF EXISTS public.rpc_reject_manual_financial(text, text, text);

CREATE OR REPLACE FUNCTION public.rpc_reject_manual_financial(
  p_id text,
  p_fin_id text,
  p_reason text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $function$
DECLARE
  v_actor_role TEXT := COALESCE(public.current_admin_role(), '');
  v_rec        public.manual_registrations%ROWTYPE;
  v_actor_name TEXT;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND v_actor_role NOT IN ('super_admin', 'finance_manager')
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'UNAUTHORIZED', 'message', 'Super Admin or Finance Manager privileges required.');
  END IF;

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF v_rec.financial_approval_status = 'approved' AND v_rec.finance_posting_status = 'POSTED' THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'ALREADY_POSTED_USE_REFUND',
      'message', 'Verified payments already posted to Central Finance cannot be silently rejected. Use authorized refund/reversal instead.'
    );
  END IF;

  SELECT COALESCE(NULLIF(trim(full_name), ''), username, p_fin_id)
  INTO v_actor_name FROM public.admin_accounts WHERE id = p_fin_id OR auth_user_id = auth.uid() LIMIT 1;
  v_actor_name := COALESCE(v_actor_name, p_fin_id, 'Finance');

  UPDATE public.manual_registrations
  SET financial_approval_status = 'rejected',
      financial_rejected_by = v_actor_name,
      financial_rejected_at = NOW(),
      financial_rejection_reason = COALESCE(NULLIF(trim(p_reason), ''), 'Payment verification failed'),
      payment_status = 'rejected',
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET payment_status = 'rejected'
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET payment_status = 'rejected',
        financial_approval_status = 'rejected',
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  INSERT INTO public.manual_registration_audit_logs (
    manual_registration_id, action_type, actor_id, actor_name, after_data
  ) VALUES (
    v_rec.id, 'REJECT_MANUAL_FINANCIAL', p_fin_id, v_actor_name,
    jsonb_build_object('reason', p_reason)
  );

  RETURN jsonb_build_object('success', true, 'id', v_rec.id, 'financial_approval_status', 'rejected');
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_reject_manual_financial(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_reject_manual_financial(text, text, text) TO authenticated, service_role;

-- Bank Transfer receipt verification & Manual Refund / Reversal RPCs
CREATE OR REPLACE FUNCTION public.rpc_manual_verify_bank_receipt(
  p_id TEXT,
  p_verified BOOLEAN DEFAULT true,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_rec   public.manual_registrations%ROWTYPE;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider) <> 'MANUAL_BANK' THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_BANK_TRANSFER', 'message', 'Record is not a Direct Bank Transfer registration.');
  END IF;

  UPDATE public.manual_registrations
  SET bank_receipt_verified = COALESCE(p_verified, true),
      bank_receipt_verified_by = CASE WHEN COALESCE(p_verified, true) THEN v_actor.admin_name ELSE NULL END,
      bank_receipt_verified_at = CASE WHEN COALESCE(p_verified, true) THEN NOW() ELSE NULL END,
      financial_notes = COALESCE(NULLIF(trim(p_notes), ''), financial_notes),
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET bank_receipt_verified = COALESCE(p_verified, true),
      bank_receipt_verified_by = CASE WHEN COALESCE(p_verified, true) THEN v_actor.admin_name ELSE NULL END,
      bank_receipt_verified_at = CASE WHEN COALESCE(p_verified, true) THEN NOW() ELSE NULL END
  WHERE id = v_rec.id;

  INSERT INTO public.finance_audit_logs (
    entity_type, entity_id, action, after_data, performed_by, performed_by_name
  ) VALUES (
    'MANUAL_REGISTRATION_BANK', v_rec.id, 'BANK_RECEIPT_VERIFICATION_UPDATED',
    jsonb_build_object('verified', COALESCE(p_verified, true), 'notes', p_notes),
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object('success', true, 'id', v_rec.id, 'bank_receipt_verified', COALESCE(p_verified, true));
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_manual_verify_bank_receipt(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_manual_verify_bank_receipt(TEXT, BOOLEAN, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_manual_record_refund(
  p_id TEXT,
  p_refund_amount NUMERIC,
  p_reason TEXT,
  p_refund_source TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor      RECORD;
  v_sync       public.finance_sync_settings%ROWTYPE;
  v_rec        public.manual_registrations%ROWTYPE;
  v_principal  NUMERIC(14,2);
  v_amt        NUMERIC(14,2);
  v_source     TEXT;
  v_provider   TEXT;
  v_next_pay_st TEXT;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();
  SELECT * INTO v_sync FROM public.finance_sync_settings WHERE id = 'default' FOR UPDATE;
  SELECT * INTO v_rec FROM public.manual_registrations WHERE id = p_id FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Manual registration not found.');
  END IF;

  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RETURN jsonb_build_object('success', false, 'error', 'REASON_REQUIRED', 'message', 'Refund reason (at least 3 chars) is mandatory.');
  END IF;

  v_principal := ROUND(CASE WHEN COALESCE(v_rec.financial_amount, 0) > 0 THEN v_rec.financial_amount ELSE COALESCE(v_rec.registration_fee, 0) + COALESCE(v_rec.parent_fee, 0) END, 2);
  v_amt := ROUND(COALESCE(p_refund_amount, 0), 2);
  IF v_amt <= 0 OR (COALESCE(v_rec.refund_amount, 0) + v_amt) > v_principal THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_REFUND_AMOUNT', 'message', 'Refund amount must be positive and cannot exceed remaining paid principal.');
  END IF;

  v_provider := public.fn_resolve_manual_gateway_provider(v_rec.payment_method, v_rec.gateway_provider);
  v_source := upper(COALESCE(NULLIF(trim(p_refund_source), ''), CASE WHEN v_provider = 'MANUAL_CASH' THEN 'CASH' ELSE 'BANK' END));
  v_next_pay_st := CASE WHEN (COALESCE(v_rec.refund_amount, 0) + v_amt) >= v_principal THEN 'refunded' ELSE 'partially_refunded' END;

  -- Deduct from Cash Ledger if refunded from CASH
  IF v_source = 'CASH' THEN
    INSERT INTO public.finance_cash_transactions (
      transaction_type, amount, transaction_date, reference_no, description,
      status, manual_registration_id, created_by, created_by_name
    ) VALUES (
      'CASH_ADJUSTMENT_DEDUCT',
      v_amt,
      (NOW() AT TIME ZONE 'Asia/Dhaka')::date,
      'REF-' || v_rec.id,
      format('Manual Registration Cash Refund (%s): %s', v_rec.id, trim(p_reason)),
      'VERIFIED',
      v_rec.id,
      v_actor.admin_id,
      v_actor.admin_name
    );
  END IF;

  UPDATE public.manual_registrations
  SET refund_amount = COALESCE(refund_amount, 0) + v_amt,
      refund_reason = trim(p_reason),
      refunded_by = v_actor.admin_name,
      refunded_at = NOW(),
      payment_status = v_next_pay_st,
      updated_at = NOW()
  WHERE id = v_rec.id;

  UPDATE public.registrations_2027
  SET payment_status = CASE WHEN v_next_pay_st = 'refunded' THEN 'refunded' ELSE payment_status END,
      notes = trim(COALESCE(notes, '') || ' | Refund BDT ' || v_amt || ': ' || trim(p_reason))
  WHERE id = v_rec.id;

  IF to_regclass('public.guardian_registrations_2027') IS NOT NULL THEN
    UPDATE public.guardian_registrations_2027
    SET payment_status = CASE WHEN v_next_pay_st = 'refunded' THEN 'refunded' ELSE payment_status END,
        updated_at = NOW()
    WHERE manual_registration_id = v_rec.id;
  END IF;

  INSERT INTO public.finance_audit_logs (
    entity_type, entity_id, action, after_data, performed_by, performed_by_name
  ) VALUES (
    'MANUAL_REGISTRATION_REFUND', v_rec.id, 'MANUAL_REGISTRATION_REFUNDED',
    jsonb_build_object('refundAmount', v_amt, 'totalRefunded', COALESCE(v_rec.refund_amount, 0) + v_amt, 'source', v_source, 'reason', trim(p_reason)),
    v_actor.admin_id, v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'id', v_rec.id,
    'refund_amount', COALESCE(v_rec.refund_amount, 0) + v_amt,
    'payment_status', v_next_pay_st
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_manual_record_refund(TEXT, NUMERIC, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_manual_record_refund(TEXT, NUMERIC, TEXT, TEXT) TO authenticated, service_role;

-- ============================================================================
-- 6. PAYSTATION PROMOTION SUPPORT FOR 'manual_venue' CUSTOM PRINCIPAL ORDERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.rpc_promote_pending_order_to_registration(
  p_invoice_number text,
  p_trx_id text,
  p_amount numeric,
  p_method text,
  p_verified_by text DEFAULT 'PAYSTATION_GATEWAY'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $function$
DECLARE
  v_invoice           TEXT := trim(COALESCE(p_invoice_number, ''));
  v_trx_id            TEXT := trim(COALESCE(p_trx_id, ''));
  v_order             RECORD;
  v_existing_reg      RECORD;
  v_existing_guard    RECORD;
  v_existing_don      RECORD;
  v_manual_rec        public.manual_registrations%ROWTYPE;
  v_fee_eval          JSONB;
  v_expected_amt      NUMERIC;
  v_order_type        TEXT;
  v_gateway_env       TEXT;
  v_category          TEXT;
  v_gender            TEXT;
  v_current_class     TEXT;
  v_has_parent        BOOLEAN;
  v_don_amt           NUMERIC;
  v_pay_with_chg      INTEGER;
  v_norm_method       TEXT;
  v_don_norm_method   TEXT;
  v_reg_id            TEXT;
  v_qr_token          TEXT;
  v_guard_id          TEXT;
  v_guard_token       TEXT;
  v_year              INTEGER;
  v_signature         TEXT;
  v_full_name         TEXT;
  v_mobile_number     TEXT;
  v_email             TEXT;
  v_photo_url         TEXT;
  v_photo_path        TEXT;
  v_address           TEXT;
  v_batch_name        TEXT;
  v_tshirt_size       TEXT;
  v_student_id        TEXT;
  v_parent_name       TEXT;
  v_parent_phone      TEXT;
  v_parent_rel        TEXT;
  v_parent_age        TEXT;
  v_parent_photo      TEXT;
  v_parent_photo_path TEXT;
  v_purpose           TEXT;
  v_is_anon           BOOLEAN;
  v_attempts          INTEGER := 0;
  v_custom_principal  NUMERIC(14,2);
  v_custom_gw_charge  NUMERIC(14,2);
  v_manual_id         TEXT;
  v_auto_approve_reg  BOOLEAN := false;
BEGIN
  IF v_invoice = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_INVOICE', 'message', 'Invoice number is required.');
  END IF;

  IF v_trx_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TRX_ID', 'message', 'Transaction ID is required.');
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'Payment amount must be greater than zero.');
  END IF;

  SELECT * INTO v_order
  FROM public.pending_orders
  WHERE invoice_number = v_invoice
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_NOT_FOUND', 'message', format('Pending order "%s" not found.', v_invoice));
  END IF;

  v_order_type  := COALESCE(NULLIF(trim(v_order.order_type), ''), 'registration');
  v_gateway_env := COALESCE(NULLIF(trim(v_order.gateway_environment), ''), 'production');

  IF v_order_type NOT IN ('registration', 'donation', 'manual_venue') THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDER_TYPE_MISMATCH', 'message', format('Unsupported pending order type: %s', v_order_type));
  END IF;

  -- Idempotency if already promoted
  IF v_order.status = 'paid' AND v_order.promoted_registration_id IS NOT NULL THEN
    IF v_order_type = 'donation' THEN
      SELECT id, qr_token, token, donor_name, amount, gateway_environment
      INTO v_existing_don FROM public.donations WHERE id = v_order.promoted_registration_id LIMIT 1;

      RETURN jsonb_build_object(
        'success', true,
        'status', 'ALREADY_PAID',
        'order_type', 'donation',
        'registration_id', COALESCE(v_existing_don.id, v_order.promoted_registration_id),
        'donation_id', COALESCE(v_existing_don.id, v_order.promoted_registration_id),
        'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
        'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
        'message', 'Donation order already promoted idempotently.'
      );
    END IF;

    IF v_order_type = 'manual_venue' THEN
      SELECT * INTO v_manual_rec FROM public.manual_registrations WHERE id = COALESCE(v_order.manual_registration_id, v_order.promoted_registration_id) LIMIT 1;
      RETURN jsonb_build_object(
        'success', true,
        'status', 'ALREADY_PAID',
        'order_type', 'manual_venue',
        'registration_id', COALESCE(v_manual_rec.id, v_order.promoted_registration_id),
        'manual_registration_id', v_manual_rec.id,
        'qr_token', v_manual_rec.qr_token,
        'guardian_id', v_manual_rec.linked_guardian_id,
        'gateway_environment', v_gateway_env,
        'message', 'Manual venue PayStation order already finalized idempotently.'
      );
    END IF;

    SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
           t_shirt_size, batch_name, passing_year, current_class,
           parent_photo_url, parent_photo_storage_path, gateway_environment
    INTO v_existing_reg FROM public.registrations_2027 WHERE id = v_order.promoted_registration_id LIMIT 1;

    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027 WHERE student_registration_id = v_order.promoted_registration_id LIMIT 1;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'ALREADY_PAID',
      'registration_id', COALESCE(v_existing_reg.id, v_order.promoted_registration_id),
      'qr_token', v_existing_reg.qr_token,
      'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn,
      'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path,
      't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name,
      'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id,
      'guardian_qr_token', v_existing_guard.qr_token,
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Order already promoted idempotently.'
    );
  END IF;

  -- Branch 0: Venue Desk PayStation custom-principal order
  IF v_order_type = 'manual_venue' THEN
    v_manual_id := COALESCE(NULLIF(trim(v_order.manual_registration_id), ''), NULLIF(trim(v_order.form_data->>'manualRegistrationId'), ''));
    IF v_manual_id IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'MANUAL_ID_MISSING', 'message', 'manualRegistrationId is required for manual_venue PayStation orders.');
    END IF;

    SELECT * INTO v_manual_rec FROM public.manual_registrations WHERE id = v_manual_id FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'MANUAL_RECORD_NOT_FOUND', 'message', format('Manual registration "%s" not found.', v_manual_id));
    END IF;

    v_custom_principal := ROUND(COALESCE(v_order.custom_principal_amount, (v_order.fees->>'registrationFee')::numeric, v_manual_rec.financial_amount), 2);
    v_custom_gw_charge := ROUND(COALESCE((v_order.fees->>'gatewayCharge')::numeric, v_order.amount - v_custom_principal, 0), 2);

    IF v_custom_principal IS NULL OR v_custom_principal <= 0 OR ABS((v_custom_principal + v_custom_gw_charge) - v_order.amount) > 0.01 THEN
      RETURN jsonb_build_object('success', false, 'error', 'AMOUNT_MISMATCH', 'message', 'Pending venue order fees do not reconcile.');
    END IF;

    IF ABS(p_amount - v_order.amount) > 0.01 THEN
      RETURN jsonb_build_object('success', false, 'error', 'AMOUNT_MISMATCH', 'message', format('Gateway paid amount %s does not match expected %s.', p_amount, v_order.amount));
    END IF;

    -- Anti-replay on transaction_id
    IF EXISTS (SELECT 1 FROM public.registrations_2027 WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id) AND gateway_invoice_number IS DISTINCT FROM v_invoice)
       OR EXISTS (SELECT 1 FROM public.manual_registrations WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id) AND id <> v_manual_id)
    THEN
      RETURN jsonb_build_object('success', false, 'error', 'DUPLICATE_TRANSACTION', 'message', 'Transaction ID already committed on another order.');
    END IF;

    v_norm_method := public.rpc_normalize_payment_method(p_method);
    v_auto_approve_reg := COALESCE((v_order.form_data->>'autoApproveRegistration')::boolean, false);

    UPDATE public.manual_registrations
    SET payment_status = 'paid',
        financial_approval_status = 'approved',
        financial_approved_by = COALESCE(NULLIF(trim(p_verified_by), ''), 'PAYSTATION_GATEWAY'),
        financial_approved_at = NOW(),
        payment_method = COALESCE(NULLIF(v_norm_method, ''), 'paystation'),
        gateway_provider = 'PAYSTATION',
        gateway_invoice_number = v_invoice,
        gateway_environment = v_gateway_env,
        gateway_charge = v_custom_gw_charge,
        financial_amount = v_custom_principal,
        total_paid = p_amount,
        transaction_id = v_trx_id,
        financial_reference = v_trx_id,
        updated_at = NOW()
    WHERE id = v_manual_id;

    UPDATE public.pending_orders
    SET status = 'paid',
        promoted_registration_id = v_manual_id,
        transaction_id = v_trx_id,
        reconciled_at = NOW(),
        updated_at = NOW()
    WHERE invoice_number = v_invoice;

    IF v_auto_approve_reg OR v_manual_rec.registration_approval_status = 'approved' THEN
      PERFORM public.rpc_approve_manual_registration(v_manual_id, COALESCE(v_manual_rec.created_by_admin_id, 'PAYSTATION'), 'Auto-synced after verified PayStation payment', true);
    ELSE
      PERFORM public.fn_post_manual_financial_to_central_finance(v_manual_id, 'PAYSTATION_GATEWAY', COALESCE(p_verified_by, 'PayStation Gateway'), NULL);
    END IF;

    SELECT * INTO v_manual_rec FROM public.manual_registrations WHERE id = v_manual_id;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'PROMOTED',
      'order_type', 'manual_venue',
      'registration_id', v_manual_id,
      'manual_registration_id', v_manual_id,
      'qr_token', v_manual_rec.qr_token,
      'guardian_id', v_manual_rec.linked_guardian_id,
      'gateway_environment', v_gateway_env
    );
  END IF;

  -- Top-level transaction_id anti-replay and same-invoice idempotency across registrations_2027 (Public Online flows)
  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path, gateway_invoice_number, gateway_environment
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id)
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_reg.gateway_invoice_number IS DISTINCT FROM v_invoice THEN
      RETURN jsonb_build_object('success', false, 'error', 'DUPLICATE_TRANSACTION', 'message', 'Transaction ID already committed on a different invoice.');
    END IF;

    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027 WHERE student_registration_id = v_existing_reg.id LIMIT 1;

    UPDATE public.pending_orders
    SET status = 'paid', promoted_registration_id = v_existing_reg.id, promoted_guardian_id = v_existing_guard.id,
        transaction_id = v_trx_id, reconciled_at = NOW(), updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true, 'status', 'ALREADY_PAID', 'registration_id', v_existing_reg.id,
      'qr_token', v_existing_reg.qr_token, 'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn, 'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path, 't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name, 'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id, 'guardian_qr_token', v_existing_guard.qr_token,
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Transaction already verified.'
    );
  END IF;

  SELECT id, qr_token, full_name, full_name_bn, photo_url, photo_storage_path,
         t_shirt_size, batch_name, passing_year, current_class,
         parent_photo_url, parent_photo_storage_path, gateway_environment
  INTO v_existing_reg
  FROM public.registrations_2027
  WHERE gateway_invoice_number = v_invoice
  LIMIT 1;

  IF FOUND THEN
    SELECT id, qr_token, photo_url, photo_storage_path INTO v_existing_guard
    FROM public.guardian_registrations_2027 WHERE student_registration_id = v_existing_reg.id LIMIT 1;

    UPDATE public.pending_orders
    SET status = 'paid', promoted_registration_id = v_existing_reg.id, promoted_guardian_id = v_existing_guard.id,
        transaction_id = COALESCE(transaction_id, v_trx_id), reconciled_at = NOW(), updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true, 'status', 'ALREADY_PAID', 'registration_id', v_existing_reg.id,
      'qr_token', v_existing_reg.qr_token, 'full_name', v_existing_reg.full_name,
      'full_name_bn', v_existing_reg.full_name_bn, 'photo_url', v_existing_reg.photo_url,
      'photo_storage_path', v_existing_reg.photo_storage_path, 't_shirt_size', v_existing_reg.t_shirt_size,
      'batch_name', v_existing_reg.batch_name, 'passing_year', v_existing_reg.passing_year,
      'current_class', v_existing_reg.current_class,
      'parent_photo_url', COALESCE(v_existing_guard.photo_url, v_existing_reg.parent_photo_url),
      'parent_photo_storage_path', COALESCE(v_existing_guard.photo_storage_path, v_existing_reg.parent_photo_storage_path),
      'guardian_id', v_existing_guard.id, 'guardian_qr_token', v_existing_guard.qr_token,
      'gateway_environment', COALESCE(v_existing_reg.gateway_environment, v_gateway_env),
      'message', 'Invoice already verified.'
    );
  END IF;

  SELECT id, qr_token, token, gateway_invoice_number, gateway_environment
  INTO v_existing_don FROM public.donations
  WHERE upper(trim(COALESCE(transaction_id, ''))) = upper(v_trx_id) OR gateway_invoice_number = v_invoice
  LIMIT 1;

  IF FOUND THEN
    IF upper(trim(COALESCE(v_existing_don.gateway_invoice_number, ''))) <> upper(v_invoice) THEN
      RETURN jsonb_build_object('success', false, 'error', 'DUPLICATE_TRANSACTION', 'message', 'Transaction ID already committed on a different donation invoice.');
    END IF;
    UPDATE public.pending_orders
    SET status = 'paid', promoted_registration_id = v_existing_don.id, transaction_id = v_trx_id, reconciled_at = NOW(), updated_at = NOW()
    WHERE invoice_number = v_invoice;
    RETURN jsonb_build_object(
      'success', true, 'status', 'ALREADY_PAID', 'order_type', 'donation',
      'registration_id', v_existing_don.id, 'donation_id', v_existing_don.id,
      'qr_token', COALESCE(v_existing_don.qr_token, v_existing_don.token),
      'gateway_environment', COALESCE(v_existing_don.gateway_environment, v_gateway_env),
      'message', 'Donation already verified.'
    );
  END IF;

  -- Authoritative fee computation using exact 6-argument signature for online orders
  v_category := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'category', '')), ''), 'former');
  v_gender := COALESCE(NULLIF(lower(trim(v_order.form_data->>'gender')), ''), 'male');
  v_current_class := NULLIF(trim(COALESCE(v_order.form_data->>'currentClass', '')), '');
  v_has_parent := COALESCE((v_order.form_data->>'hasParent')::boolean, false);
  v_don_amt := COALESCE((v_order.fees->>'donationAmount')::numeric, 0);
  v_pay_with_chg := CASE
    WHEN COALESCE((v_order.fees->>'gatewayCharge')::numeric, 0) > 0
      OR COALESCE((v_order.form_data->>'payWithCharge')::integer, 0) = 1 THEN 1
    ELSE 0
  END;
  v_norm_method := public.rpc_normalize_payment_method(p_method);

  IF v_order_type = 'registration' AND v_has_parent THEN
    IF NOT public.is_guardian_eligible(v_category, v_gender, v_current_class) THEN
      RETURN jsonb_build_object('success', false, 'error', 'GUARDIAN_NOT_ELIGIBLE', 'message', 'Selected student is not eligible for Guardian Pass.');
    END IF;
  END IF;

  v_fee_eval := public.rpc_compute_expected_order_amount(v_order_type, v_category, v_has_parent, v_don_amt, p_method, v_pay_with_chg);
  IF COALESCE((v_fee_eval->>'valid')::boolean, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'error', COALESCE(v_fee_eval->>'error', 'FEE_VALIDATION_FAILED'), 'message', COALESCE(v_fee_eval->>'message', 'Unable to validate authoritative payment fees.'));
  END IF;

  v_expected_amt := (v_fee_eval->>'expected_total')::numeric;
  IF ABS(v_order.amount - v_expected_amt) > 0.01 OR p_amount < v_order.amount - 0.01 OR p_amount > v_order.amount + 0.01 THEN
    RETURN jsonb_build_object('success', false, 'error', 'AMOUNT_MISMATCH', 'message', 'Order amount mismatch.');
  END IF;

  IF v_order_type = 'donation' THEN
    v_year := COALESCE(NULLIF(v_order.form_data->>'year', '')::int, 2027);
    v_full_name := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'donorName', v_order.form_data->>'fullName', v_order.customer_name, '')), ''), 'Anonymous Donor');
    v_mobile_number := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), ''), '');
    v_email := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'email', v_order.customer_email, '')), ''), '');
    v_purpose := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'purpose', '')), ''), 'General Reunion Fund');
    v_is_anon := COALESCE((v_order.form_data->>'isAnonymous')::boolean, false);
    v_don_norm_method := CASE WHEN v_norm_method IN ('bkash', 'nagad', 'rocket', 'card', 'bank_transfer', 'cash') THEN v_norm_method ELSE 'card' END;
    v_reg_id := COALESCE(NULLIF(trim(v_order.form_data->>'donationId'), ''), NULLIF(trim(v_order.form_data->>'registrationId'), ''));
    v_attempts := 0;
    WHILE v_reg_id IS NULL OR EXISTS (SELECT 1 FROM public.donations WHERE id = v_reg_id)
          OR (to_regclass('public.donations_2027') IS NOT NULL AND EXISTS (SELECT 1 FROM public.donations_2027 WHERE id = v_reg_id))
    LOOP
      v_attempts := v_attempts + 1;
      v_reg_id := 'DON-' || v_year || '-' || floor(1000 + random() * 9000)::int::text;
      IF v_attempts > 40 THEN
        v_reg_id := 'DON-' || v_year || '-' || upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6));
        EXIT;
      END IF;
    END LOOP;
    v_qr_token := COALESCE(NULLIF(trim(v_order.form_data->>'qrToken'), ''), upper(substring(replace(gen_random_uuid()::text, '-', '') from 1 for 6)));

    INSERT INTO public.donations (
      id, donor_name, donor_name_bn, mobile_number, email, batch_name, passing_year,
      amount, purpose, payment_method, transaction_id, gateway_invoice_number,
      payment_status, donation_date, date, year, is_anonymous, token, qr_token,
      gateway_provider, gateway_environment
    ) VALUES (
      v_reg_id, v_full_name, v_order.form_data->>'donorNameBn', v_mobile_number, v_email,
      NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), ''),
      NULLIF(trim(COALESCE(v_order.form_data->>'passingYear', '')), ''),
      (v_fee_eval->>'donation_amount')::numeric, v_purpose, v_don_norm_method, v_trx_id, v_invoice,
      'paid', CURRENT_DATE, CURRENT_DATE, v_year, v_is_anon, v_qr_token, v_qr_token, 'PAYSTATION', v_gateway_env
    );

    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      INSERT INTO public.donations_2027 (
        id, donor_name, mobile_number, email, amount, purpose, payment_method, transaction_id,
        date, donation_date, year, payment_status, gateway_invoice_number, gateway_provider,
        token, qr_token, gateway_environment
      ) VALUES (
        v_reg_id, v_full_name, v_mobile_number, v_email, (v_fee_eval->>'donation_amount')::numeric, v_purpose,
        v_don_norm_method, v_trx_id, CURRENT_DATE, CURRENT_DATE, v_year, 'paid', v_invoice, 'PAYSTATION',
        v_qr_token, v_qr_token, v_gateway_env
      ) ON CONFLICT (id) DO NOTHING;
    END IF;

    UPDATE public.pending_orders
    SET status = 'paid', promoted_registration_id = v_reg_id, transaction_id = v_trx_id, reconciled_at = NOW(), updated_at = NOW()
    WHERE invoice_number = v_invoice;

    RETURN jsonb_build_object(
      'success', true, 'status', 'PROMOTED', 'order_type', 'donation',
      'registration_id', v_reg_id, 'donation_id', v_reg_id, 'qr_token', v_qr_token, 'gateway_environment', v_gateway_env
    );
  END IF;

  -- Online registration promotion (unchanged online rules)
  v_full_name     := NULLIF(trim(COALESCE(v_order.form_data->>'fullName', v_order.customer_name, '')), '');
  v_mobile_number := NULLIF(trim(COALESCE(v_order.form_data->>'mobileNumber', v_order.customer_phone, '')), '');
  v_photo_url     := NULLIF(trim(COALESCE(v_order.form_data->>'photoUrl', '')), '');
  v_photo_path    := NULLIF(trim(COALESCE(v_order.form_data->>'photoStoragePath', '')), '');
  v_address       := NULLIF(trim(COALESCE(v_order.form_data->>'address', '')), '');
  v_batch_name    := NULLIF(trim(COALESCE(v_order.form_data->>'batchName', '')), '');
  v_tshirt_size   := NULLIF(trim(COALESCE(v_order.form_data->>'tShirtSize', '')), '');
  v_student_id    := NULLIF(trim(COALESCE(v_order.form_data->>'studentId', '')), '');

  IF v_full_name IS NULL OR v_mobile_number IS NULL OR v_photo_url IS NULL OR v_address IS NULL OR v_batch_name IS NULL OR v_tshirt_size IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'MISSING_REGISTRATION_DATA', 'message', 'Incomplete pending registration fields.');
  END IF;

  IF v_has_parent THEN
    v_parent_name       := NULLIF(trim(COALESCE(v_order.form_data->>'parentName', '')), '');
    v_parent_phone      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhone', '')), '');
    v_parent_rel        := COALESCE(NULLIF(trim(COALESCE(v_order.form_data->>'parentRelation', '')), ''), 'Guardian');
    v_parent_age        := NULLIF(trim(COALESCE(v_order.form_data->>'parentAge', '')), '');
    v_parent_photo      := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoUrl', '')), '');
    v_parent_photo_path := NULLIF(trim(COALESCE(v_order.form_data->>'parentPhotoStoragePath', '')), '');
  END IF;

  v_year := COALESCE(NULLIF(v_order.form_data->>'year', '')::int, 2027);
  v_reg_id := COALESCE(NULLIF(trim(v_order.form_data->>'registrationId'), ''), 'PLSCF-' || v_year || '-' || (CASE WHEN v_category = 'current' THEN 'C' ELSE 'F' END) || floor(1000 + random() * 9000)::int::text);
  v_qr_token := COALESCE(NULLIF(trim(v_order.form_data->>'qrToken'), ''), public.generate_unique_participant_qr_token());
  v_signature := 'SIG-PAY-' || encode(sha256((v_reg_id || ':' || v_trx_id || ':' || p_amount)::bytea), 'hex');

  INSERT INTO public.registrations_2027 (
    id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, email, address,
    gender, blood_group, has_parent, parent_name, parent_age,
    parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path,
    parent_fee, gateway_charge, category, student_id, passing_year,
    last_class_attended, current_class, batch_name, group_or_section,
    roll_number, t_shirt_size, registration_fee, donation_amount,
    total_paid, payment_status, transaction_id, payment_method,
    gateway_invoice_number, gateway_provider, gateway_environment, registered_at,
    qr_token, is_tshirt_collected, is_manual_registration, registration_type,
    registration_approval_status, year, event_id,
    server_verification_signature, verification_timestamp, verified_by
  ) VALUES (
    v_reg_id, v_full_name, v_order.form_data->>'fullNameBn', v_photo_url, v_photo_path,
    v_mobile_number, COALESCE(NULLIF(trim(v_order.form_data->>'email'), ''), v_order.customer_email),
    v_address, v_gender, v_order.form_data->>'bloodGroup',
    v_has_parent, v_parent_name, v_parent_age, v_parent_phone, v_parent_rel, v_parent_photo, v_parent_photo_path,
    (v_fee_eval->>'parent_fee')::numeric, (v_fee_eval->>'gateway_charge')::numeric,
    v_category, v_student_id, v_order.form_data->>'passingYear', v_order.form_data->>'lastClassAttended',
    v_current_class, v_batch_name, v_order.form_data->>'groupOrSection', v_order.form_data->>'rollNumber',
    v_tshirt_size, (v_fee_eval->>'registration_fee')::numeric, (v_fee_eval->>'donation_amount')::numeric,
    p_amount, 'paid', v_trx_id, v_norm_method, v_invoice, 'PAYSTATION', v_gateway_env, NOW(),
    v_qr_token, false, false, 'online', 'approved', v_year, 'PLSCF-2027', v_signature, NOW(), p_verified_by
  );

  IF v_has_parent THEN
    v_guard_id := public.generate_unique_guardian_reg_id(v_year);
    v_guard_token := public.generate_unique_participant_qr_token();
    INSERT INTO public.guardian_registrations_2027 (
      id, registration_id, student_registration_id, event_id, year,
      guardian_name, mobile_number, relation, guardian_phone, guardian_relation, guardian_age,
      photo_url, photo_storage_path, qr_token, registration_fee, guardian_fee, total_paid,
      payment_status, registration_approval_status, transaction_id, payment_method,
      gateway_invoice_number, gateway_provider, is_manual_registration, registration_source,
      is_checked_in, gate_status, registered_at
    ) VALUES (
      v_guard_id, v_guard_id, v_reg_id, 'PLSCF-2027', v_year,
      v_parent_name, v_parent_phone, v_parent_rel, v_parent_phone, v_parent_rel, v_parent_age,
      v_parent_photo, v_parent_photo_path, v_guard_token,
      (v_fee_eval->>'parent_fee')::numeric, (v_fee_eval->>'parent_fee')::numeric, (v_fee_eval->>'parent_fee')::numeric,
      'paid', 'approved', v_trx_id, v_norm_method, v_invoice, 'PAYSTATION', false, 'online',
      false, 'NOT_ENTERED', NOW()
    );
  END IF;

  UPDATE public.pending_orders
  SET status = 'paid', promoted_registration_id = v_reg_id, promoted_guardian_id = v_guard_id,
      transaction_id = v_trx_id, reconciled_at = NOW(), updated_at = NOW()
  WHERE invoice_number = v_invoice;

  IF v_student_id IS NOT NULL AND to_regclass('public.current_student_ids') IS NOT NULL THEN
    BEGIN
      UPDATE public.current_student_ids
      SET verification_status = 'USED', used_registration_id = v_reg_id, reserved_until = NULL, updated_at = NOW()
      WHERE upper(trim(student_id)) = upper(trim(v_student_id));
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true, 'status', 'PROMOTED', 'registration_id', v_reg_id, 'qr_token', v_qr_token,
    'full_name', v_full_name, 'full_name_bn', v_order.form_data->>'fullNameBn',
    'photo_url', v_photo_url, 'photo_storage_path', v_photo_path, 't_shirt_size', v_tshirt_size,
    'batch_name', v_batch_name, 'passing_year', v_order.form_data->>'passingYear', 'current_class', v_current_class,
    'parent_photo_url', v_parent_photo, 'parent_photo_storage_path', v_parent_photo_path,
    'guardian_id', v_guard_id, 'guardian_qr_token', v_guard_token, 'gateway_environment', v_gateway_env
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_promote_pending_order_to_registration(text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_promote_pending_order_to_registration(text, text, numeric, text, text) TO service_role;

COMMIT;
