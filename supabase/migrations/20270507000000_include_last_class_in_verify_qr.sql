-- ============================================================================
-- Migration: 20270507000000_include_last_class_in_verify_qr.sql
-- Purpose:
--   Ensure rpc_verify_student_qr includes last_class_attended -> lastClassAttended
--   in its verified student payload so scanned Alumni ID cards display the real
--   Last Class Attended value instead of falling back to N/A.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_verify_student_qr(
  p_identifier text,
  p_token text DEFAULT NULL::text,
  p_staff_id text DEFAULT 'SCANNER_DESK'::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_raw_id        TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_raw_tok       TEXT := upper(trim(COALESCE(p_token, '')));
  v_is_guardian   BOOLEAN := (v_raw_id ~* '^PAR-')
                          OR (v_raw_tok ~* '^P-')
                          OR (v_raw_id ~* '^PLSCF-\d{4}-G[A-Z0-9]+$')
                          OR (v_raw_id ~* '^G-\d{4}-[A-Z0-9]+$');
  v_clean_id      TEXT := regexp_replace(v_raw_id, '^PAR-', '', 'i');
  v_clean_tok     TEXT := regexp_replace(v_raw_tok, '^P-', '', 'i');
  v_student       RECORD;
  v_guardian      RECORD;
  v_last_gate     TEXT;
  v_gate_status   TEXT;
  v_token_matched BOOLEAN := false;
BEGIN
  IF v_clean_id = '' AND v_clean_tok = '' THEN
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_INPUT', 'error', 'Registration ID or QR token is required.');
  END IF;

  -- 1. Check Guardian table first for independent Guardian ID / Guardian QR Token,
  --    or linked student_registration_id when a legacy PAR-/P- parent pass is scanned.
  SELECT
    g.*,
    s.category AS student_category,
    s.batch_name,
    s.passing_year,
    s.current_class,
    s.full_name AS student_name,
    s.qr_token AS student_qr_token
  INTO v_guardian
  FROM public.guardian_registrations_2027 g
  LEFT JOIN public.registrations_2027 s ON s.id = g.student_registration_id
  WHERE upper(g.id) = v_raw_id
     OR upper(COALESCE(g.registration_id, '')) = v_raw_id
     OR upper(g.qr_token) = v_raw_id
     OR (v_raw_tok <> '' AND upper(g.qr_token) = v_raw_tok)
     OR (v_clean_tok <> '' AND upper(g.qr_token) = v_clean_tok)
     OR (v_is_guardian AND v_clean_id <> '' AND upper(g.student_registration_id) = v_clean_id)
  LIMIT 1;

  IF FOUND THEN
    IF v_guardian.registration_approval_status = 'pending' THEN
      RETURN jsonb_build_object('success', false, 'status', 'PENDING_APPROVAL', 'error', 'Guardian Pass Not Approved by Admin.');
    END IF;
    IF v_guardian.registration_approval_status = 'rejected' THEN
      RETURN jsonb_build_object('success', false, 'status', 'REGISTRATION_REJECTED', 'error', 'Guardian Pass Rejected by Admin.');
    END IF;
    IF v_guardian.payment_status <> 'paid' THEN
      RETURN jsonb_build_object('success', false, 'status', 'UNPAID', 'error', 'Payment Pending: Guardian pass is unpaid.');
    END IF;

    IF v_raw_tok <> '' THEN
      IF upper(v_guardian.qr_token) <> v_raw_tok
         AND upper(v_guardian.qr_token) <> v_clean_tok
         AND upper(v_guardian.id) <> v_raw_tok
         AND upper(COALESCE(v_guardian.registration_id, '')) <> v_raw_tok
         AND NOT (v_is_guardian AND upper(COALESCE(v_guardian.student_qr_token, '')) = v_clean_tok)
      THEN
        RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
      END IF;
      v_token_matched := true;
    ELSIF upper(v_guardian.qr_token) = v_raw_id OR upper(v_guardian.qr_token) = v_clean_id THEN
      v_token_matched := true;
    END IF;

    SELECT event_type INTO v_last_gate
    FROM public.gate_events
    WHERE registration_id = v_guardian.id AND status = 'APPROVED'
    ORDER BY timestamp DESC
    LIMIT 1;

    IF v_last_gate IS NOT NULL THEN
      v_gate_status := v_last_gate;
    ELSIF v_guardian.is_checked_in IS TRUE THEN
      v_gate_status := 'ENTRY';
    ELSE
      v_gate_status := COALESCE(v_guardian.gate_status, 'NOT_ENTERED');
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'VERIFIED',
      'participantType', 'guardian',
      'student', jsonb_build_object(
        'id', v_guardian.id,
        'participantType', 'guardian',
        'studentRegistrationId', v_guardian.student_registration_id,
        'fullName', v_guardian.guardian_name,
        'photoUrl', v_guardian.photo_url,
        'photoStoragePath', v_guardian.photo_storage_path,
        'parentName', v_guardian.guardian_name,
        'parentPhotoUrl', v_guardian.photo_url,
        'parentPhotoStoragePath', v_guardian.photo_storage_path,
        'hasParent', true,
        'category', COALESCE(v_guardian.student_category, 'current'),
        'batchName', COALESCE(v_guardian.batch_name, 'Guardian Pass'),
        'currentClass', v_guardian.current_class,
        'guardianRelation', v_guardian.guardian_relation,
        'paymentStatus', v_guardian.payment_status,
        'registrationApprovalStatus', COALESCE(v_guardian.registration_approval_status, 'approved'),
        'isCheckedIn', (v_gate_status = 'ENTRY'),
        'isInside', (v_gate_status = 'ENTRY'),
        'gateStatus', v_gate_status,
        'isGuardianPass', true,
        'qrToken', CASE WHEN v_token_matched THEN v_guardian.qr_token ELSE NULL END,
        'verifiedAt', NOW()
      )
    );
  END IF;

  -- 2. Student lookup in registrations_2027 (zero PII: excludes phone, email, address, trx_id, amounts)
  SELECT
    id, full_name, full_name_bn, photo_url, photo_storage_path,
    category, batch_name, passing_year, last_class_attended, current_class,
    t_shirt_size, COALESCE(is_tshirt_collected, false) AS is_tshirt_collected,
    payment_status, registration_approval_status, COALESCE(is_manual_registration, false) AS is_manual_registration,
    qr_token, has_parent, parent_name, parent_relation, parent_photo_url, parent_photo_storage_path,
    is_checked_in
  INTO v_student
  FROM public.registrations_2027
  WHERE upper(id) = v_clean_id
     OR upper(id) = v_raw_id
     OR upper(qr_token) = v_clean_id
     OR (v_clean_tok <> '' AND upper(qr_token) = v_clean_tok)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'NOT_FOUND', 'error', 'Registration record not found.');
  END IF;

  IF v_is_guardian AND COALESCE(v_student.has_parent, false) IS NOT TRUE THEN
    RETURN jsonb_build_object('success', false, 'status', 'GUARDIAN_NOT_REGISTERED', 'error', 'Parent/Guardian pass not registered.');
  END IF;

  IF v_student.registration_approval_status = 'pending' THEN
    RETURN jsonb_build_object('success', false, 'status', 'PENDING_APPROVAL', 'error', 'ID Card Not Approved by Admin: Pending approval.');
  END IF;
  IF v_student.registration_approval_status = 'rejected' THEN
    RETURN jsonb_build_object('success', false, 'status', 'REGISTRATION_REJECTED', 'error', 'ID Card Rejected by Admin.');
  END IF;
  IF v_student.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('success', false, 'status', 'UNPAID', 'error', 'Payment Pending: Registration is unpaid.');
  END IF;

  IF v_clean_tok <> '' THEN
    IF upper(v_student.qr_token) <> v_clean_tok AND upper(v_student.id) <> v_clean_tok THEN
      RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
    END IF;
    v_token_matched := true;
  ELSIF upper(v_student.qr_token) = v_clean_id THEN
    v_token_matched := true;
  END IF;

  IF v_is_guardian THEN
    SELECT event_type INTO v_last_gate
    FROM public.gate_events
    WHERE registration_id = ('PAR-' || v_student.id) AND status = 'APPROVED'
    ORDER BY timestamp DESC
    LIMIT 1;

    IF v_last_gate IS NOT NULL THEN
      v_gate_status := v_last_gate;
    ELSE
      v_gate_status := 'NOT_ENTERED';
    END IF;

    RETURN jsonb_build_object(
      'success', true,
      'status', 'VERIFIED',
      'participantType', 'guardian',
      'student', jsonb_build_object(
        'id', 'PAR-' || v_student.id,
        'participantType', 'guardian',
        'studentRegistrationId', v_student.id,
        'fullName', COALESCE(NULLIF(trim(v_student.parent_name), ''), 'Parent / Guardian'),
        'photoUrl', v_student.parent_photo_url,
        'photoStoragePath', v_student.parent_photo_storage_path,
        'parentName', COALESCE(NULLIF(trim(v_student.parent_name), ''), 'Parent / Guardian'),
        'parentRelation', COALESCE(NULLIF(trim(v_student.parent_relation), ''), 'Guardian'),
        'parentPhotoUrl', v_student.parent_photo_url,
        'parentPhotoStoragePath', v_student.parent_photo_storage_path,
        'category', v_student.category,
        'batchName', v_student.batch_name,
        'passingYear', v_student.passing_year,
        'currentClass', v_student.current_class,
        'paymentStatus', v_student.payment_status,
        'registrationApprovalStatus', COALESCE(v_student.registration_approval_status, 'approved'),
        'isManualRegistration', v_student.is_manual_registration,
        'isCheckedIn', (v_gate_status = 'ENTRY'),
        'isInside', (v_gate_status = 'ENTRY'),
        'gateStatus', v_gate_status,
        'hasParent', true,
        'isGuardianPass', true,
        'qrToken', CASE WHEN v_token_matched THEN ('P-' || v_student.qr_token) ELSE NULL END,
        'verifiedAt', NOW()
      )
    );
  END IF;

  SELECT event_type INTO v_last_gate
  FROM public.gate_events
  WHERE registration_id = v_student.id AND status = 'APPROVED'
  ORDER BY timestamp DESC
  LIMIT 1;

  IF v_last_gate IS NOT NULL THEN
    v_gate_status := v_last_gate;
  ELSIF v_student.is_checked_in IS TRUE THEN
    v_gate_status := 'ENTRY';
  ELSE
    v_gate_status := 'NOT_ENTERED';
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'status', 'VERIFIED',
    'participantType', 'student',
    'student', jsonb_build_object(
      'id', v_student.id,
      'participantType', 'student',
      'fullName', v_student.full_name,
      'fullNameBn', v_student.full_name_bn,
      'photoUrl', v_student.photo_url,
      'photoStoragePath', v_student.photo_storage_path,
      'category', v_student.category,
      'batchName', v_student.batch_name,
      'passingYear', v_student.passing_year,
      'lastClassAttended', v_student.last_class_attended,
      'currentClass', v_student.current_class,
      'tShirtSize', v_student.t_shirt_size,
      'isTShirtCollected', v_student.is_tshirt_collected,
      'paymentStatus', v_student.payment_status,
      'registrationApprovalStatus', COALESCE(v_student.registration_approval_status, 'approved'),
      'isManualRegistration', v_student.is_manual_registration,
      'isCheckedIn', (v_gate_status = 'ENTRY'),
      'isInside', (v_gate_status = 'ENTRY'),
      'gateStatus', v_gate_status,
      'hasParent', COALESCE(v_student.has_parent, false),
      'parentName', v_student.parent_name,
      'parentRelation', v_student.parent_relation,
      'parentPhotoUrl', v_student.parent_photo_url,
      'parentPhotoStoragePath', v_student.parent_photo_storage_path,
      'isGuardianPass', false,
      'qrToken', CASE WHEN v_token_matched THEN v_student.qr_token ELSE NULL END,
      'verifiedAt', NOW()
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_verify_student_qr(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_verify_student_qr(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
