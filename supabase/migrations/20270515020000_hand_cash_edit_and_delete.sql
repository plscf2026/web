-- ============================================================================
-- Migration: 20270515020000_hand_cash_edit_and_delete.sql
-- Purpose:
--   1. Add `rpc_finance_update_hand_cash(p_collection_id, p_payload)` (Super Admin only):
--      Atomically updates a VERIFIED Hand Cash collection in Supabase and keeps
--      `finance_cash_transactions`, `donations`, `donations_2027`, `registrations_2027`,
--      and `finance_audit_logs` 100% synchronized.
--   2. Add `rpc_finance_delete_hand_cash(p_collection_id, p_reason)` (Super Admin only):
--      Atomically reverses linked registration payments/status, deletes linked
--      donation & cash ledger rows, deletes the `finance_hand_cash_collections` row,
--      and writes an immutable `HAND_CASH_DELETED` audit snapshot before deletion.
-- ============================================================================

-- 1. RPC: Edit / Update Hand Cash Collection (Super Admin Only, DB-Authoritative)
CREATE OR REPLACE FUNCTION public.rpc_finance_update_hand_cash(
  p_collection_id UUID,
  p_payload JSONB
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
  v_reg RECORD;
  v_type TEXT;
  v_payer_name TEXT;
  v_raw_mobile TEXT;
  v_mobile TEXT;
  v_email TEXT;
  v_batch TEXT;
  v_reg_amt NUMERIC(14,2);
  v_don_amt NUMERIC(14,2);
  v_total NUMERIC(14,2);
  v_purpose TEXT;
  v_col_date DATE;
  v_notes TEXT;
  v_is_anon BOOLEAN;
  v_reason TEXT;

  v_required_fee NUMERIC(14,2) := 0;
  v_base_paid NUMERIC(14,2) := 0;
  v_marked_reg_paid BOOLEAN := false;
  v_donation_id TEXT := NULL;
  v_token TEXT;
  v_donor_display_name TEXT;
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  SELECT * INTO v_prev
  FROM public.finance_hand_cash_collections
  WHERE id = p_collection_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hand Cash collection record not found.' USING ERRCODE = 'P0002';
  END IF;

  IF v_prev.status <> 'VERIFIED' THEN
    RAISE EXCEPTION 'Only VERIFIED Hand Cash collections can be edited (this record is %).', v_prev.status
      USING ERRCODE = '22023';
  END IF;

  v_type := UPPER(trim(COALESCE(p_payload->>'collectionType', v_prev.collection_type)));
  v_payer_name := trim(COALESCE(p_payload->>'payerName', v_prev.payer_name));
  v_raw_mobile := trim(COALESCE(p_payload->>'mobileNumber', v_prev.mobile_number));
  v_mobile := COALESCE(public.fn_finance_normalize_bd_mobile(v_raw_mobile), v_raw_mobile);
  v_email := NULLIF(trim(COALESCE(p_payload->>'email', COALESCE(v_prev.email, ''))), '');
  v_batch := NULLIF(trim(COALESCE(p_payload->>'batchName', COALESCE(v_prev.batch_name, ''))), '');
  v_reg_amt := ROUND(COALESCE(NULLIF(p_payload->>'registrationAmount', '')::numeric, v_prev.registration_amount), 2);
  v_don_amt := ROUND(COALESCE(NULLIF(p_payload->>'donationAmount', '')::numeric, v_prev.donation_amount), 2);
  v_purpose := COALESCE(NULLIF(trim(COALESCE(p_payload->>'purpose', COALESCE(v_prev.purpose, ''))), ''), 'Reunion Patronage & Welfare Fund');
  v_col_date := COALESCE(NULLIF(p_payload->>'collectionDate', '')::date, v_prev.collection_date);
  v_notes := NULLIF(trim(COALESCE(p_payload->>'notes', COALESCE(v_prev.notes, ''))), '');
  v_is_anon := COALESCE((p_payload->>'isAnonymous')::boolean, v_prev.is_anonymous);
  v_reason := COALESCE(NULLIF(trim(COALESCE(p_payload->>'reason', '')), ''), 'Super Admin edit of Hand Cash collection');

  IF v_type NOT IN ('CASH_REGISTRATION', 'CASH_DONATION', 'CASH_REG_AND_DONATION') THEN
    RAISE EXCEPTION 'Invalid collectionType: %', v_type USING ERRCODE = '22023';
  END IF;

  IF length(v_payer_name) < 2 THEN
    RAISE EXCEPTION 'Payer / donor name is required.' USING ERRCODE = '22023';
  END IF;

  IF length(regexp_replace(v_mobile, '[^0-9]', '', 'g')) < 10 THEN
    RAISE EXCEPTION 'A valid mobile number (at least 10 digits) is required.' USING ERRCODE = '22023';
  END IF;

  IF v_reg_amt < 0 OR v_don_amt < 0 THEN
    RAISE EXCEPTION 'Amounts cannot be negative.' USING ERRCODE = '22023';
  END IF;

  IF v_type = 'CASH_REGISTRATION' THEN
    IF v_reg_amt <= 0 OR v_don_amt <> 0 THEN
      RAISE EXCEPTION 'CASH_REGISTRATION requires registrationAmount > 0 and donationAmount = 0.' USING ERRCODE = '22023';
    END IF;
  ELSIF v_type = 'CASH_DONATION' THEN
    IF v_don_amt <= 0 OR v_reg_amt <> 0 THEN
      RAISE EXCEPTION 'CASH_DONATION requires donationAmount > 0 and registrationAmount = 0.' USING ERRCODE = '22023';
    END IF;
  ELSIF v_type = 'CASH_REG_AND_DONATION' THEN
    IF v_reg_amt <= 0 OR v_don_amt <= 0 THEN
      RAISE EXCEPTION 'CASH_REG_AND_DONATION requires both registrationAmount > 0 and donationAmount > 0.' USING ERRCODE = '22023';
    END IF;
  END IF;

  v_total := v_reg_amt + v_don_amt;
  v_marked_reg_paid := COALESCE(v_prev.marked_registration_paid, false);
  v_donation_id := v_prev.donation_id;

  -- 1. Reconcile linked registration if any registration_amount exists or existed
  IF v_prev.linked_existing_registration AND v_prev.registration_id IS NOT NULL THEN
    SELECT * INTO v_reg
    FROM public.registrations_2027
    WHERE id = v_prev.registration_id
    FOR UPDATE;

    IF FOUND AND (v_reg_amt <> COALESCE(v_prev.registration_amount, 0)) THEN
      v_required_fee := COALESCE(v_reg.registration_fee, 0) + COALESCE(v_reg.parent_fee, 0);
      v_base_paid := GREATEST(0, COALESCE(v_reg.total_paid, 0) - COALESCE(v_prev.registration_amount, 0));

      IF v_reg_amt > 0 THEN
        -- Prevent accidentally applying registration fee against an already online-paid registration
        IF COALESCE(v_prev.registration_amount, 0) = 0
           AND lower(COALESCE(v_reg.payment_status, 'pending')) = 'paid' THEN
          RAISE EXCEPTION 'Registration "%" is already marked PAID. Keep registrationAmount = 0 to avoid double payment.', v_reg.id
            USING ERRCODE = '22023';
        END IF;

        IF (v_base_paid + v_reg_amt) >= v_required_fee THEN
          v_marked_reg_paid := true;
          UPDATE public.registrations_2027
          SET
            total_paid = v_base_paid + v_reg_amt,
            payment_status = 'paid',
            payment_method = CASE WHEN COALESCE(gateway_provider, 'HAND_CASH') = 'HAND_CASH' THEN 'cash' ELSE payment_method END,
            gateway_provider = COALESCE(NULLIF(gateway_provider, ''), 'HAND_CASH'),
            verified_by = v_actor.admin_id,
            verification_timestamp = NOW()
          WHERE id = v_reg.id;
        ELSE
          v_marked_reg_paid := false;
          UPDATE public.registrations_2027
          SET
            total_paid = v_base_paid + v_reg_amt,
            payment_status = CASE
              WHEN COALESCE(gateway_provider, '') = 'HAND_CASH' THEN 'pending'
              ELSE payment_status
            END
          WHERE id = v_reg.id;
        END IF;
      ELSE
        -- Registration amount removed via edit
        v_marked_reg_paid := false;
        UPDATE public.registrations_2027
        SET
          total_paid = v_base_paid,
          payment_status = CASE
            WHEN v_prev.marked_registration_paid AND COALESCE(gateway_provider, '') = 'HAND_CASH' THEN 'pending'
            ELSE payment_status
          END
        WHERE id = v_reg.id;
      END IF;
    END IF;
  ELSIF v_reg_amt > 0 AND v_prev.collection_type = 'CASH_DONATION' AND NOT COALESCE(v_prev.linked_existing_registration, false) THEN
    -- Walk-in registration + donation without existing reg row is permitted cleanly
    v_marked_reg_paid := false;
  END IF;

  -- 2. Reconcile linked donation rows (`donations` & `donations_2027`)
  v_donor_display_name := CASE
    WHEN v_is_anon THEN regexp_replace(v_payer_name, '\s*\[Anonymous\]\s*$', '', 'i') || ' [Anonymous]'
    WHEN v_batch IS NOT NULL THEN v_payer_name || ' (' || v_batch || ')'
    ELSE v_payer_name
  END;

  IF v_don_amt > 0 THEN
    IF v_donation_id IS NOT NULL THEN
      UPDATE public.donations
      SET
        donor_name = v_donor_display_name,
        mobile_number = v_mobile,
        email = COALESCE(v_email, email, ''),
        batch_name = COALESCE(v_batch, batch_name),
        amount = v_don_amt,
        purpose = v_purpose,
        donation_date = v_col_date,
        date = v_col_date,
        is_anonymous = v_is_anon
      WHERE id = v_donation_id;

      IF to_regclass('public.donations_2027') IS NOT NULL THEN
        UPDATE public.donations_2027
        SET
          donor_name = v_donor_display_name,
          mobile_number = v_mobile,
          email = COALESCE(v_email, email, ''),
          amount = v_don_amt,
          purpose = v_purpose,
          donation_date = v_col_date,
          date = v_col_date
        WHERE id = v_donation_id;
      END IF;
    ELSE
      v_donation_id := 'DON-HC-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 5));
      v_token := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));

      INSERT INTO public.donations (
        id, registration_id, donor_name, mobile_number, email, batch_name,
        amount, purpose, payment_method, transaction_id, gateway_invoice_number,
        payment_status, donation_date, is_anonymous, created_at, date, year,
        token, qr_token, gateway_provider, gateway_environment
      ) VALUES (
        v_donation_id,
        v_prev.registration_id,
        v_donor_display_name,
        v_mobile,
        COALESCE(v_email, ''),
        v_batch,
        v_don_amt,
        v_purpose,
        'cash',
        v_prev.receipt_code,
        v_prev.receipt_code,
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
          v_prev.registration_id,
          v_donor_display_name,
          v_mobile,
          COALESCE(v_email, ''),
          v_don_amt,
          v_purpose,
          'cash',
          v_prev.receipt_code,
          v_prev.receipt_code,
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
  ELSIF v_donation_id IS NOT NULL THEN
    -- Switched to CASH_REGISTRATION only: remove linked donation row cleanly
    DELETE FROM public.donations WHERE id = v_donation_id;
    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      DELETE FROM public.donations_2027 WHERE id = v_donation_id;
    END IF;
    v_donation_id := NULL;
  END IF;

  -- 3. Update Cash Ledger entry (`finance_cash_transactions`)
  UPDATE public.finance_cash_transactions
  SET
    amount = v_total,
    transaction_date = v_col_date,
    description = format('Hand Cash (%s) from %s%s',
      replace(v_type, '_', ' '),
      v_payer_name,
      CASE WHEN v_prev.registration_id IS NOT NULL THEN ' [' || v_prev.registration_id || ']' ELSE '' END
    )
  WHERE hand_cash_collection_id = p_collection_id
     OR (v_prev.cash_transaction_id IS NOT NULL AND id = v_prev.cash_transaction_id);

  -- 4. Update `finance_hand_cash_collections`
  UPDATE public.finance_hand_cash_collections
  SET
    collection_type = v_type,
    payer_name = v_payer_name,
    mobile_number = v_mobile,
    email = v_email,
    batch_name = v_batch,
    marked_registration_paid = v_marked_reg_paid,
    registration_amount = v_reg_amt,
    donation_amount = v_don_amt,
    total_amount = v_total,
    donation_id = v_donation_id,
    purpose = v_purpose,
    collection_date = v_col_date,
    notes = v_notes,
    is_anonymous = v_is_anon,
    updated_at = NOW()
  WHERE id = p_collection_id
  RETURNING * INTO v_saved;

  -- 5. Append immutable audit log
  PERFORM public.fn_finance_write_audit(
    'CASH',
    p_collection_id::text,
    'HAND_CASH_EDITED',
    to_jsonb(v_prev),
    to_jsonb(v_saved),
    v_reason,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'collection', to_jsonb(v_saved)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_update_hand_cash(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_update_hand_cash(UUID, JSONB) TO authenticated, service_role;

-- 2. RPC: Permanently Delete Hand Cash Collection (Super Admin Only, DB-Authoritative + Audit Logged)
CREATE OR REPLACE FUNCTION public.rpc_finance_delete_hand_cash(
  p_collection_id UUID,
  p_reason TEXT DEFAULT 'Deleted by Super Admin'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor RECORD;
  v_prev RECORD;
  v_reason TEXT := COALESCE(NULLIF(trim(COALESCE(p_reason, '')), ''), 'Deleted by Super Admin');
BEGIN
  SELECT * INTO v_actor FROM public.finance_require_super_admin();

  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'Delete reason must be at least 3 characters.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_prev
  FROM public.finance_hand_cash_collections
  WHERE id = p_collection_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hand Cash collection record not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Reverse registration / donation / cash impacts ONLY if the record was still VERIFIED
  -- (if it was already VOIDED, balances/statuses were already reversed during Void)
  IF v_prev.status = 'VERIFIED' THEN
    IF v_prev.linked_existing_registration
       AND v_prev.registration_id IS NOT NULL
       AND COALESCE(v_prev.registration_amount, 0) > 0 THEN
      UPDATE public.registrations_2027
      SET
        total_paid = GREATEST(0, COALESCE(total_paid, 0) - v_prev.registration_amount),
        payment_status = CASE
          WHEN v_prev.marked_registration_paid AND COALESCE(gateway_provider, '') = 'HAND_CASH' THEN 'pending'
          ELSE payment_status
        END
      WHERE id = v_prev.registration_id;
    END IF;
  END IF;

  -- Remove linked standalone donation receipt row(s) cleanly
  IF v_prev.donation_id IS NOT NULL THEN
    DELETE FROM public.donations WHERE id = v_prev.donation_id;
    IF to_regclass('public.donations_2027') IS NOT NULL THEN
      DELETE FROM public.donations_2027 WHERE id = v_prev.donation_id;
    END IF;
  END IF;

  -- Remove linked cash ledger entry BEFORE deleting parent collection so FK SET NULL doesn't orphan rows
  DELETE FROM public.finance_cash_transactions
  WHERE hand_cash_collection_id = p_collection_id
     OR (v_prev.cash_transaction_id IS NOT NULL AND id = v_prev.cash_transaction_id);

  DELETE FROM public.finance_hand_cash_collections
  WHERE id = p_collection_id;

  -- Write immutable audit snapshot before returning
  PERFORM public.fn_finance_write_audit(
    'CASH',
    p_collection_id::text,
    'HAND_CASH_DELETED',
    to_jsonb(v_prev),
    NULL,
    v_reason,
    v_actor.admin_id,
    v_actor.admin_name
  );

  RETURN jsonb_build_object(
    'success', true,
    'deletedId', p_collection_id,
    'receiptCode', v_prev.receipt_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rpc_finance_delete_hand_cash(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_finance_delete_hand_cash(UUID, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
