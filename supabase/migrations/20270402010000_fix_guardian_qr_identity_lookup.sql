-- ============================================================================
-- Migration: 20270402010000_fix_guardian_qr_identity_lookup.sql
-- Purpose:
--   Ensure rpc_verify_student_qr matches guardian registration_id in addition
--   to id/qr_token and returns guardian photoUrl for scanner verification cards.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_verify_student_qr(p_identifier text, p_token text DEFAULT NULL::text, p_staff_id text DEFAULT 'SCANNER_DESK'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_raw_id        TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_raw_tok       TEXT := upper(trim(COALESCE(p_token, '')));
  v_student       RECORD;
  v_guardian      RECORD;
  v_last_gate     TEXT;
  v_gate_status   TEXT;
  v_token_matched BOOLEAN := false;
BEGIN
  IF v_raw_id = '' AND v_raw_tok = '' THEN
    RETURN jsonb_build_object('success', false, 'status', 'INVALID_INPUT', 'error', 'Registration ID or QR token is required.');
  END IF;

  -- 1. Check Guardian table first for exact independent Guardian ID or Guardian QR Token
  SELECT g.*, s.category AS student_category, s.batch_name, s.passing_year, s.current_class, s.full_name AS student_name
  INTO v_guardian
  FROM public.guardian_registrations_2027 g
  JOIN public.registrations_2027 s ON s.id = g.student_registration_id
  WHERE upper(g.id) = v_raw_id
     OR upper(COALESCE(g.registration_id, '')) = v_raw_id
     OR upper(g.qr_token) = v_raw_id
     OR (v_raw_tok <> '' AND upper(g.qr_token) = v_raw_tok)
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
      IF upper(v_guardian.qr_token) <> v_raw_tok AND upper(v_guardian.id) <> v_raw_tok AND upper(COALESCE(v_guardian.registration_id, '')) <> v_raw_tok THEN
        RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
      END IF;
      v_token_matched := true;
    ELSIF upper(v_guardian.qr_token) = v_raw_id THEN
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
        'category', v_guardian.student_category,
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

  -- 2. Student lookup in registrations_2027
  SELECT
    id, full_name, full_name_bn, category, batch_name, passing_year, current_class,
    payment_status, registration_approval_status, COALESCE(is_manual_registration, false) AS is_manual_registration,
    qr_token, has_parent, is_checked_in
  INTO v_student
  FROM public.registrations_2027
  WHERE upper(id) = v_raw_id
     OR upper(qr_token) = v_raw_id
     OR (v_raw_tok <> '' AND upper(qr_token) = v_raw_tok)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'status', 'NOT_FOUND', 'error', 'Registration record not found.');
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

  IF v_raw_tok <> '' THEN
    IF upper(v_student.qr_token) <> v_raw_tok AND upper(v_student.id) <> v_raw_tok THEN
      RETURN jsonb_build_object('success', false, 'status', 'TOKEN_MISMATCH', 'error', 'Cryptographic QR token mismatch.');
    END IF;
    v_token_matched := true;
  ELSIF upper(v_student.qr_token) = v_raw_id THEN
    v_token_matched := true;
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
      'hasParent', COALESCE(v_student.has_parent, false),
      'isGuardianPass', false,
      'qrToken', CASE WHEN v_token_matched THEN v_student.qr_token ELSE NULL END,
      'verifiedAt', NOW()
    )
  );
END;
$function$
;

COMMIT;
