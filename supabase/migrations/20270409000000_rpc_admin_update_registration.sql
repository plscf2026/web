-- ============================================================================
-- Migration: 20270409000000_rpc_admin_update_registration.sql
-- Purpose:
--   Provide an authoritative, transactional Super Admin / Admin RPC
--   `public.rpc_admin_update_registration` to edit ALL user-submitted and
--   operational registration fields in `public.registrations_2027` for a single
--   existing attendee record (zero duplicate rows inserted), while syncing any
--   linked `guardian_registrations_2027` and `manual_registrations` rows and
--   recording an audit trail entry in `admin_audit_logs`.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_admin_update_registration(
  p_id text,
  p_updates jsonb,
  p_admin_id text DEFAULT 'SUPER_ADMIN'::text,
  p_admin_name text DEFAULT 'Administrator'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_clean_id       TEXT := trim(COALESCE(p_id, ''));
  v_existing       public.registrations_2027%ROWTYPE;
  v_updated        public.registrations_2027%ROWTYPE;
  v_guard          public.guardian_registrations_2027%ROWTYPE;
  v_full_name      TEXT;
  v_full_name_bn   TEXT;
  v_mobile         TEXT;
  v_email          TEXT;
  v_address        TEXT;
  v_gender         TEXT;
  v_blood_group    TEXT;
  v_category       TEXT;
  v_student_id     TEXT;
  v_passing_year   TEXT;
  v_last_class     TEXT;
  v_current_class  TEXT;
  v_batch_name     TEXT;
  v_group_section  TEXT;
  v_roll_number    TEXT;
  v_tshirt_size    TEXT;
  v_photo_url      TEXT;
  v_photo_path     TEXT;
  v_photo_changed  BOOLEAN := false;
  v_has_parent     BOOLEAN;
  v_parent_name    TEXT;
  v_parent_age     TEXT;
  v_parent_phone   TEXT;
  v_parent_rel     TEXT;
  v_parent_photo   TEXT;
  v_parent_path    TEXT;
  v_parent_fee     NUMERIC;
  v_reg_fee        NUMERIC;
  v_don_amt        NUMERIC;
  v_gateway_charge NUMERIC;
  v_total_paid     NUMERIC;
  v_pay_status     TEXT;
  v_pay_method     TEXT;
  v_trx_id         TEXT;
  v_approval_st    TEXT;
  v_approval_notes TEXT;
  v_notes          TEXT;
  v_tshirt_col     BOOLEAN;
  v_checked_in     BOOLEAN;
  v_gate_status    TEXT;
  v_new_guard_id   TEXT;
  v_new_guard_tok  TEXT;
BEGIN
  IF COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), '') <> 'service_role'
     AND COALESCE(public.current_admin_role(), '') NOT IN ('super_admin', 'admin', 'registration_officer')
     AND NOT (auth.uid() IS NULL AND NULLIF(current_setting('request.jwt.claim.role', true), '') IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'UNAUTHORIZED',
      'message', 'Administrator privileges are required to edit attendee registrations.'
    );
  END IF;

  IF v_clean_id = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_ID', 'message', 'Registration ID is required.');
  END IF;

  IF p_updates IS NULL OR jsonb_typeof(p_updates) <> 'object' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_PAYLOAD', 'message', 'Update payload must be a JSON object.');
  END IF;

  SELECT * INTO v_existing
  FROM public.registrations_2027
  WHERE id = v_clean_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REGISTRATION_NOT_FOUND',
      'message', format('Registration record "%s" was not found.', v_clean_id)
    );
  END IF;

  -- Personal & Contact Fields
  v_full_name := CASE WHEN p_updates ? 'full_name' THEN trim(COALESCE(p_updates->>'full_name', '')) ELSE v_existing.full_name END;
  IF v_full_name IS NULL OR length(v_full_name) < 2 THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Full name must be at least 2 characters.');
  END IF;

  v_full_name_bn := CASE WHEN p_updates ? 'full_name_bn' THEN NULLIF(trim(COALESCE(p_updates->>'full_name_bn', '')), '') ELSE v_existing.full_name_bn END;

  v_mobile := CASE WHEN p_updates ? 'mobile_number' THEN trim(COALESCE(p_updates->>'mobile_number', '')) ELSE v_existing.mobile_number END;
  IF v_mobile IS NULL OR v_mobile = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Mobile number is required.');
  END IF;
  IF public.normalize_mobile_number(v_mobile) ~ '^01[0-9]{9}$' THEN
    v_mobile := public.normalize_mobile_number(v_mobile);
  END IF;

  v_email := CASE WHEN p_updates ? 'email' THEN NULLIF(trim(COALESCE(p_updates->>'email', '')), '') ELSE v_existing.email END;
  v_address := CASE WHEN p_updates ? 'address' THEN COALESCE(NULLIF(trim(COALESCE(p_updates->>'address', '')), ''), '') ELSE v_existing.address END;

  v_gender := CASE WHEN p_updates ? 'gender' THEN NULLIF(lower(trim(COALESCE(p_updates->>'gender', ''))), '') ELSE v_existing.gender END;
  IF v_gender IS NOT NULL AND v_gender NOT IN ('male', 'female') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Gender must be either male or female.');
  END IF;

  v_blood_group := CASE WHEN p_updates ? 'blood_group' THEN NULLIF(trim(COALESCE(p_updates->>'blood_group', '')), '') ELSE v_existing.blood_group END;

  -- Category & Academic Fields
  v_category := CASE WHEN p_updates ? 'category' THEN lower(trim(COALESCE(p_updates->>'category', ''))) ELSE v_existing.category END;
  IF v_category NOT IN ('former', 'current') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Category must be former or current.');
  END IF;

  v_student_id    := CASE WHEN p_updates ? 'student_id' THEN NULLIF(trim(COALESCE(p_updates->>'student_id', '')), '') ELSE v_existing.student_id END;
  v_passing_year  := CASE WHEN p_updates ? 'passing_year' THEN NULLIF(trim(COALESCE(p_updates->>'passing_year', '')), '') ELSE v_existing.passing_year END;
  v_last_class    := CASE WHEN p_updates ? 'last_class_attended' THEN NULLIF(trim(COALESCE(p_updates->>'last_class_attended', '')), '') ELSE v_existing.last_class_attended END;
  v_current_class := CASE WHEN p_updates ? 'current_class' THEN NULLIF(trim(COALESCE(p_updates->>'current_class', '')), '') ELSE v_existing.current_class END;
  v_batch_name    := CASE WHEN p_updates ? 'batch_name' THEN trim(COALESCE(p_updates->>'batch_name', '')) ELSE v_existing.batch_name END;
  IF v_batch_name IS NULL OR v_batch_name = '' THEN
    IF v_category = 'former' AND v_passing_year IS NOT NULL THEN
      v_batch_name := 'SSC ' || v_passing_year;
    ELSIF v_category = 'current' AND v_current_class IS NOT NULL THEN
      v_batch_name := v_current_class;
    ELSE
      RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Batch Name / Class Batch is required.');
    END IF;
  END IF;
  v_group_section := CASE WHEN p_updates ? 'group_or_section' THEN NULLIF(trim(COALESCE(p_updates->>'group_or_section', '')), '') ELSE v_existing.group_or_section END;
  v_roll_number   := CASE WHEN p_updates ? 'roll_number' THEN NULLIF(trim(COALESCE(p_updates->>'roll_number', '')), '') ELSE v_existing.roll_number END;

  -- T-Shirt & Photos
  v_tshirt_size := CASE WHEN p_updates ? 't_shirt_size' THEN trim(COALESCE(p_updates->>'t_shirt_size', '')) ELSE v_existing.t_shirt_size END;
  IF v_tshirt_size NOT IN ('XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', format('Invalid T-shirt size: %s', v_tshirt_size));
  END IF;

  v_photo_url := CASE
    WHEN p_updates ? 'photo_url' AND NULLIF(trim(COALESCE(p_updates->>'photo_url', '')), '') IS NOT NULL
      THEN trim(p_updates->>'photo_url')
    ELSE v_existing.photo_url
  END;
  IF v_photo_url ILIKE '%via.placeholder.com%' OR v_photo_url ~* '^\s*javascript:' THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Invalid student photo URL.');
  END IF;

  v_photo_path := CASE WHEN p_updates ? 'photo_storage_path' THEN NULLIF(trim(COALESCE(p_updates->>'photo_storage_path', '')), '') ELSE v_existing.photo_storage_path END;
  v_photo_changed := (v_photo_url IS DISTINCT FROM v_existing.photo_url) OR (v_photo_path IS DISTINCT FROM v_existing.photo_storage_path);

  -- Guardian Fields
  v_has_parent := CASE WHEN p_updates ? 'has_parent' THEN COALESCE((p_updates->>'has_parent')::boolean, false) ELSE COALESCE(v_existing.has_parent, false) END;
  v_parent_name := CASE WHEN p_updates ? 'parent_name' THEN NULLIF(trim(COALESCE(p_updates->>'parent_name', '')), '') ELSE v_existing.parent_name END;
  v_parent_age := CASE WHEN p_updates ? 'parent_age' THEN NULLIF(trim(COALESCE(p_updates->>'parent_age', '')), '') ELSE v_existing.parent_age END;
  v_parent_phone := CASE WHEN p_updates ? 'parent_phone' THEN NULLIF(trim(COALESCE(p_updates->>'parent_phone', '')), '') ELSE v_existing.parent_phone END;
  IF v_parent_phone IS NOT NULL AND public.normalize_mobile_number(v_parent_phone) ~ '^01[0-9]{9}$' THEN
    v_parent_phone := public.normalize_mobile_number(v_parent_phone);
  END IF;
  v_parent_rel := CASE WHEN p_updates ? 'parent_relation' THEN NULLIF(trim(COALESCE(p_updates->>'parent_relation', '')), '') ELSE v_existing.parent_relation END;
  v_parent_photo := CASE WHEN p_updates ? 'parent_photo_url' THEN NULLIF(trim(COALESCE(p_updates->>'parent_photo_url', '')), '') ELSE v_existing.parent_photo_url END;
  v_parent_path := CASE WHEN p_updates ? 'parent_photo_storage_path' THEN NULLIF(trim(COALESCE(p_updates->>'parent_photo_storage_path', '')), '') ELSE v_existing.parent_photo_storage_path END;

  -- Financial, Payment & Operational Status Fields
  BEGIN
    v_parent_fee     := CASE WHEN p_updates ? 'parent_fee' AND NULLIF(trim(COALESCE(p_updates->>'parent_fee', '')), '') IS NOT NULL THEN (p_updates->>'parent_fee')::numeric ELSE COALESCE(v_existing.parent_fee, 0) END;
    v_reg_fee        := CASE WHEN p_updates ? 'registration_fee' AND NULLIF(trim(COALESCE(p_updates->>'registration_fee', '')), '') IS NOT NULL THEN (p_updates->>'registration_fee')::numeric ELSE v_existing.registration_fee END;
    v_don_amt        := CASE WHEN p_updates ? 'donation_amount' AND NULLIF(trim(COALESCE(p_updates->>'donation_amount', '')), '') IS NOT NULL THEN (p_updates->>'donation_amount')::numeric ELSE v_existing.donation_amount END;
    v_gateway_charge := CASE WHEN p_updates ? 'gateway_charge' AND NULLIF(trim(COALESCE(p_updates->>'gateway_charge', '')), '') IS NOT NULL THEN (p_updates->>'gateway_charge')::numeric ELSE COALESCE(v_existing.gateway_charge, 0) END;
    v_total_paid     := CASE WHEN p_updates ? 'total_paid' AND NULLIF(trim(COALESCE(p_updates->>'total_paid', '')), '') IS NOT NULL THEN (p_updates->>'total_paid')::numeric ELSE v_existing.total_paid END;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Numeric fee/amount fields must contain valid numbers.');
  END;

  IF COALESCE(v_reg_fee, 0) < 0 OR COALESCE(v_don_amt, 0) < 0 OR COALESCE(v_total_paid, 0) < 0 OR COALESCE(v_parent_fee, 0) < 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', 'Fee and payment amounts cannot be negative.');
  END IF;

  v_pay_status := CASE WHEN p_updates ? 'payment_status' THEN lower(trim(COALESCE(p_updates->>'payment_status', ''))) ELSE v_existing.payment_status END;
  IF v_pay_status NOT IN ('paid', 'pending', 'failed', 'refunded', 'paid_duplicate', 'rejected') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', format('Invalid payment status: %s', v_pay_status));
  END IF;

  v_pay_method := CASE
    WHEN p_updates ? 'payment_method' AND NULLIF(trim(COALESCE(p_updates->>'payment_method', '')), '') IS NOT NULL
      THEN public.rpc_normalize_payment_method(p_updates->>'payment_method')
    ELSE v_existing.payment_method
  END;

  v_trx_id := CASE WHEN p_updates ? 'transaction_id' THEN NULLIF(trim(COALESCE(p_updates->>'transaction_id', '')), '') ELSE v_existing.transaction_id END;

  v_approval_st := CASE
    WHEN p_updates ? 'registration_approval_status' AND NULLIF(trim(COALESCE(p_updates->>'registration_approval_status', '')), '') IS NOT NULL
      THEN lower(trim(p_updates->>'registration_approval_status'))
    ELSE v_existing.registration_approval_status
  END;
  IF v_approval_st IS NOT NULL AND v_approval_st NOT IN ('approved', 'pending', 'rejected') THEN
    RETURN jsonb_build_object('success', false, 'error', 'VALIDATION_ERROR', 'message', format('Invalid approval status: %s', v_approval_st));
  END IF;

  v_approval_notes := CASE WHEN p_updates ? 'approval_notes' THEN NULLIF(trim(COALESCE(p_updates->>'approval_notes', '')), '') ELSE v_existing.approval_notes END;
  v_notes          := CASE WHEN p_updates ? 'notes' THEN NULLIF(trim(COALESCE(p_updates->>'notes', '')), '') ELSE v_existing.notes END;
  v_tshirt_col     := CASE WHEN p_updates ? 'is_tshirt_collected' THEN COALESCE((p_updates->>'is_tshirt_collected')::boolean, false) ELSE COALESCE(v_existing.is_tshirt_collected, false) END;
  v_checked_in     := CASE WHEN p_updates ? 'is_checked_in' THEN COALESCE((p_updates->>'is_checked_in')::boolean, false) ELSE COALESCE(v_existing.is_checked_in, false) END;
  v_gate_status    := CASE
    WHEN p_updates ? 'gate_status' AND NULLIF(trim(COALESCE(p_updates->>'gate_status', '')), '') IS NOT NULL
      THEN upper(trim(p_updates->>'gate_status'))
    ELSE v_existing.gate_status
  END;

  BEGIN
    UPDATE public.registrations_2027
    SET full_name                    = v_full_name,
        full_name_bn                 = v_full_name_bn,
        mobile_number                = v_mobile,
        email                        = v_email,
        address                      = v_address,
        gender                       = v_gender,
        blood_group                  = v_blood_group,
        category                     = v_category,
        student_id                   = v_student_id,
        passing_year                 = v_passing_year,
        last_class_attended          = v_last_class,
        current_class                = v_current_class,
        batch_name                   = v_batch_name,
        group_or_section             = v_group_section,
        roll_number                  = v_roll_number,
        t_shirt_size                 = v_tshirt_size,
        photo_url                    = v_photo_url,
        photo_storage_path           = v_photo_path,
        photo_updated_at             = CASE WHEN v_photo_changed THEN NOW() ELSE photo_updated_at END,
        photo_updated_by             = CASE WHEN v_photo_changed THEN COALESCE(NULLIF(trim(p_admin_name), ''), 'Administrator') ELSE photo_updated_by END,
        has_parent                   = v_has_parent,
        parent_name                  = v_parent_name,
        parent_age                   = v_parent_age,
        parent_phone                 = v_parent_phone,
        parent_relation              = v_parent_rel,
        parent_photo_url             = v_parent_photo,
        parent_photo_storage_path    = v_parent_path,
        parent_fee                   = v_parent_fee,
        registration_fee             = v_reg_fee,
        donation_amount              = v_don_amt,
        gateway_charge               = v_gateway_charge,
        total_paid                   = v_total_paid,
        payment_status               = v_pay_status,
        payment_method               = v_pay_method,
        transaction_id               = v_trx_id,
        registration_approval_status = v_approval_st,
        approval_notes               = v_approval_notes,
        notes                        = v_notes,
        is_tshirt_collected          = v_tshirt_col,
        is_checked_in                = v_checked_in,
        gate_status                  = v_gate_status
    WHERE id = v_existing.id
    RETURNING * INTO v_updated;
  EXCEPTION
    WHEN unique_violation THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'DUPLICATE_CONFLICT',
        'message', 'Another paid registration already exists with that Name + Batch + Mobile Number, Student ID, or Transaction ID.'
      );
  END;

  -- Sync linked guardian registration row if present (never create duplicates)
  SELECT * INTO v_guard
  FROM public.guardian_registrations_2027
  WHERE student_registration_id = v_updated.id
  LIMIT 1;

  IF FOUND THEN
    UPDATE public.guardian_registrations_2027
    SET guardian_name      = COALESCE(v_parent_name, guardian_name),
        mobile_number      = COALESCE(v_parent_phone, mobile_number),
        guardian_phone     = COALESCE(v_parent_phone, guardian_phone),
        relation           = COALESCE(v_parent_rel, relation),
        guardian_relation  = COALESCE(v_parent_rel, guardian_relation),
        guardian_age       = COALESCE(v_parent_age, guardian_age),
        photo_url          = COALESCE(v_parent_photo, photo_url),
        photo_storage_path = COALESCE(v_parent_path, photo_storage_path),
        payment_status     = v_pay_status,
        payment_method     = v_pay_method,
        transaction_id     = COALESCE(v_trx_id, transaction_id),
        updated_at         = NOW()
    WHERE id = v_guard.id
    RETURNING * INTO v_guard;
  ELSIF COALESCE(v_updated.has_parent, false) IS TRUE
    AND v_parent_name IS NOT NULL
    AND v_parent_phone IS NOT NULL
  THEN
    v_new_guard_id := public.generate_unique_guardian_reg_id(COALESCE(v_updated.year, 2027));
    v_new_guard_tok := public.generate_unique_participant_qr_token();
    INSERT INTO public.guardian_registrations_2027 (
      id, registration_id, student_registration_id, event_id, year,
      guardian_name, mobile_number, relation, guardian_phone, guardian_relation, guardian_age,
      photo_url, photo_storage_path, qr_token,
      registration_fee, guardian_fee, total_paid, payment_status, registration_approval_status,
      transaction_id, payment_method, gateway_invoice_number, gateway_provider,
      is_checked_in, gate_status, registered_at
    ) VALUES (
      v_new_guard_id,
      v_new_guard_id,
      v_updated.id,
      COALESCE(v_updated.event_id, 'PLSCF-2027'),
      COALESCE(v_updated.year, 2027),
      v_parent_name,
      v_parent_phone,
      COALESCE(v_parent_rel, 'Guardian'),
      v_parent_phone,
      COALESCE(v_parent_rel, 'Guardian'),
      v_parent_age,
      COALESCE(v_parent_photo, ''),
      v_parent_path,
      v_new_guard_tok,
      COALESCE(v_updated.parent_fee, 0),
      COALESCE(v_updated.parent_fee, 0),
      COALESCE(v_updated.parent_fee, 0),
      v_updated.payment_status,
      COALESCE(v_updated.registration_approval_status, 'approved'),
      v_updated.transaction_id,
      v_updated.payment_method,
      v_updated.gateway_invoice_number,
      COALESCE(v_updated.gateway_provider, 'PAYSTATION'),
      false,
      'NOT_ENTERED',
      NOW()
    )
    RETURNING * INTO v_guard;
  END IF;

  -- Sync matching manual_registrations row ONLY if it already exists (never insert)
  IF to_regclass('public.manual_registrations') IS NOT NULL THEN
    BEGIN
      UPDATE public.manual_registrations
      SET full_name                    = v_updated.full_name,
          full_name_bn                 = v_updated.full_name_bn,
          mobile_number                = v_updated.mobile_number,
          email                        = v_updated.email,
          address                      = v_updated.address,
          gender                       = v_updated.gender,
          blood_group                  = v_updated.blood_group,
          category                     = v_updated.category,
          student_id                   = v_updated.student_id,
          passing_year                 = v_updated.passing_year,
          last_class_attended          = v_updated.last_class_attended,
          current_class                = v_updated.current_class,
          batch_name                   = v_updated.batch_name,
          group_or_section             = v_updated.group_or_section,
          roll_number                  = v_updated.roll_number,
          t_shirt_size                 = v_updated.t_shirt_size,
          photo_url                    = v_updated.photo_url,
          photo_storage_path           = v_updated.photo_storage_path,
          has_parent                   = COALESCE(v_updated.has_parent, false),
          parent_name                  = v_updated.parent_name,
          parent_age                   = v_updated.parent_age,
          parent_phone                 = v_updated.parent_phone,
          parent_relation              = v_updated.parent_relation,
          parent_photo_url             = v_updated.parent_photo_url,
          parent_photo_storage_path    = v_updated.parent_photo_storage_path,
          payment_status               = v_updated.payment_status,
          payment_method               = v_updated.payment_method,
          transaction_id               = v_updated.transaction_id,
          registration_fee             = v_updated.registration_fee,
          donation_amount              = v_updated.donation_amount,
          total_paid                   = v_updated.total_paid,
          registration_approval_status = COALESCE(v_updated.registration_approval_status, registration_approval_status),
          notes                        = v_updated.notes,
          updated_at                   = NOW()
      WHERE id = v_updated.id;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- Mark updated current_student_id as USED if applicable
  IF v_updated.category = 'current' AND v_updated.student_id IS NOT NULL AND to_regclass('public.current_student_ids') IS NOT NULL THEN
    BEGIN
      UPDATE public.current_student_ids
      SET verification_status = 'USED',
          used_registration_id = v_updated.id,
          reserved_until = NULL,
          updated_at = NOW()
      WHERE upper(trim(student_id)) = upper(trim(v_updated.student_id));
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  -- Record authoritative audit log
  IF to_regclass('public.admin_audit_logs') IS NOT NULL THEN
    BEGIN
      INSERT INTO public.admin_audit_logs (
        admin_id, admin_username, admin_role, action, target_type, target_id, details, checksum
      ) VALUES (
        COALESCE(public.current_admin_id(), NULLIF(trim(p_admin_id), ''), 'SUPER_ADMIN'),
        COALESCE(NULLIF(trim(p_admin_name), ''), 'Administrator'),
        COALESCE(public.current_admin_role(), 'super_admin'),
        'UPDATE_REGISTRATION',
        'registrations_2027',
        v_updated.id,
        jsonb_build_object(
          'registration_id', v_updated.id,
          'updated_keys', (SELECT COALESCE(jsonb_agg(k), '[]'::jsonb) FROM jsonb_object_keys(p_updates) AS k),
          'updated_by', COALESCE(NULLIF(trim(p_admin_name), ''), 'Administrator')
        )::text,
        md5(v_updated.id || ':' || clock_timestamp()::text)
      );
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'registration', row_to_json(v_updated),
    'guardian', CASE WHEN v_guard.id IS NOT NULL THEN row_to_json(v_guard) ELSE NULL END
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_admin_update_registration(text, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_admin_update_registration(text, jsonb, text, text) TO authenticated, service_role;

COMMIT;
