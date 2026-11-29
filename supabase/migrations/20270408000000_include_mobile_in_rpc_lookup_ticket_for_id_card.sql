-- ============================================================================
-- Migration: 20270408000000_include_mobile_in_rpc_lookup_ticket_for_id_card.sql
-- Purpose:
--   Include registered mobile_number (and guardian phone for Parent/Guardian
--   passes) in rpc_lookup_ticket registration/guardian responses so ID cards
--   and passes downloaded from "Check Registration Status & Ticket" display
--   the attendee's Mobile Number instead of "N/A".
--   Keeps email, address, student_id, transaction_id, and donor phone private.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.rpc_lookup_ticket(
  p_identifier text DEFAULT ''::text,
  p_mobile text DEFAULT ''::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions'
AS $function$
DECLARE
  v_clean           TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_clean_mobile    TEXT := regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g');
  v_mobile_supplied BOOLEAN := false;
  v_student         RECORD;
  v_guardian        RECORD;
  v_donation        RECORD;
BEGIN
  IF v_clean_mobile LIKE '880%' AND length(v_clean_mobile) >= 13 THEN
    v_clean_mobile := '0' || substr(v_clean_mobile, 4);
  END IF;
  IF v_clean_mobile = '' AND v_clean ~ '^(\+?88)?01[0-9]{9}$' THEN
    v_clean_mobile := regexp_replace(v_clean, '[^0-9]', '', 'g');
    IF v_clean_mobile LIKE '880%' AND length(v_clean_mobile) >= 13 THEN
      v_clean_mobile := '0' || substr(v_clean_mobile, 4);
    END IF;
  END IF;

  v_mobile_supplied := length(v_clean_mobile) >= 10;

  IF v_clean = '' AND NOT v_mobile_supplied THEN
    RETURN jsonb_build_object('success', false, 'error', 'Registration identifier or registered mobile is required.');
  END IF;

  -- A) Student Lookup
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT id, full_name, full_name_bn, mobile_number, photo_url, photo_storage_path, category, batch_name,
           passing_year, current_class, t_shirt_size, payment_status, registration_approval_status,
           qr_token, total_paid, year, registered_at, is_tshirt_collected, is_checked_in,
           has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path
    INTO v_student
    FROM public.registrations_2027
    WHERE (upper(id) = v_clean OR upper(qr_token) = v_clean)
      AND regexp_replace(mobile_number, '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT id, full_name, full_name_bn, mobile_number, photo_url, photo_storage_path, category, batch_name,
           passing_year, current_class, t_shirt_size, payment_status, registration_approval_status,
           qr_token, total_paid, year, registered_at, is_tshirt_collected, is_checked_in,
           has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path
    INTO v_student
    FROM public.registrations_2027
    WHERE regexp_replace(mobile_number, '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY (payment_status = 'paid') DESC, registered_at DESC
    LIMIT 1;
  ELSE
    SELECT id, full_name, full_name_bn, mobile_number, photo_url, photo_storage_path, category, batch_name,
           passing_year, current_class, t_shirt_size, payment_status, registration_approval_status,
           qr_token, total_paid, year, registered_at, is_tshirt_collected, is_checked_in,
           has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path
    INTO v_student
    FROM public.registrations_2027
    WHERE upper(id) = v_clean
       OR upper(qr_token) = v_clean
    ORDER BY (payment_status = 'paid') DESC, registered_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    SELECT g.id, g.student_registration_id, g.guardian_name, g.guardian_phone, g.mobile_number,
           g.guardian_relation, g.photo_url, g.photo_storage_path, g.qr_token, g.payment_status,
           g.is_checked_in, g.gate_status, g.year
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    WHERE g.student_registration_id = v_student.id
      AND g.payment_status = 'paid'
    LIMIT 1;

    RETURN jsonb_build_object(
      'success', true,
      'type', 'registration',
      'ticket', jsonb_build_object(
        'id', v_student.id,
        'full_name', v_student.full_name,
        'full_name_bn', v_student.full_name_bn,
        'mobile_number', v_student.mobile_number,
        'photo_url', v_student.photo_url,
        'photo_storage_path', v_student.photo_storage_path,
        'category', v_student.category,
        'batch_name', v_student.batch_name,
        'passing_year', v_student.passing_year,
        'current_class', v_student.current_class,
        't_shirt_size', v_student.t_shirt_size,
        'payment_status', v_student.payment_status,
        'registration_approval_status', COALESCE(v_student.registration_approval_status, 'approved'),
        'total_paid', v_student.total_paid,
        'year', v_student.year,
        'registered_at', v_student.registered_at,
        'is_tshirt_collected', v_student.is_tshirt_collected,
        'is_checked_in', v_student.is_checked_in,
        'qr_token', v_student.qr_token,
        'has_parent', COALESCE(v_student.has_parent, false),
        'parent_name', COALESCE(v_guardian.guardian_name, v_student.parent_name),
        'parent_phone', COALESCE(v_guardian.guardian_phone, v_guardian.mobile_number, v_student.parent_phone),
        'parent_relation', COALESCE(v_guardian.guardian_relation, v_student.parent_relation),
        'parent_photo_url', COALESCE(v_guardian.photo_url, v_student.parent_photo_url),
        'parent_photo_storage_path', COALESCE(v_guardian.photo_storage_path, v_student.parent_photo_storage_path),
        'guardian_registration_id', v_guardian.id,
        'guardian_qr_token', v_guardian.qr_token
      ),
      'guardian', CASE WHEN v_guardian.id IS NOT NULL THEN jsonb_build_object(
        'id', v_guardian.id,
        'student_registration_id', v_guardian.student_registration_id,
        'guardian_name', v_guardian.guardian_name,
        'guardian_phone', COALESCE(v_guardian.guardian_phone, v_guardian.mobile_number),
        'guardian_relation', v_guardian.guardian_relation,
        'photo_url', COALESCE(v_guardian.photo_url, v_student.parent_photo_url),
        'photo_storage_path', COALESCE(v_guardian.photo_storage_path, v_student.parent_photo_storage_path),
        'qr_token', v_guardian.qr_token,
        'payment_status', v_guardian.payment_status,
        'is_checked_in', v_guardian.is_checked_in,
        'gate_status', v_guardian.gate_status,
        'year', v_guardian.year
      ) ELSE NULL END
    );
  END IF;

  -- B) Direct Guardian Lookup by Guardian ID / Guardian QR Token / Guardian Phone
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT g.*, s.batch_name, s.current_class, s.passing_year, s.category, s.full_name AS student_name
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    JOIN public.registrations_2027 s ON s.id = g.student_registration_id
    WHERE (upper(g.id) = v_clean OR upper(COALESCE(g.registration_id, '')) = v_clean OR upper(g.qr_token) = v_clean)
      AND regexp_replace(COALESCE(g.guardian_phone, g.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT g.*, s.batch_name, s.current_class, s.passing_year, s.category, s.full_name AS student_name
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    JOIN public.registrations_2027 s ON s.id = g.student_registration_id
    WHERE regexp_replace(COALESCE(g.guardian_phone, g.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY (g.payment_status = 'paid') DESC, g.registered_at DESC
    LIMIT 1;
  ELSE
    SELECT g.*, s.batch_name, s.current_class, s.passing_year, s.category, s.full_name AS student_name
    INTO v_guardian
    FROM public.guardian_registrations_2027 g
    JOIN public.registrations_2027 s ON s.id = g.student_registration_id
    WHERE upper(g.id) = v_clean
       OR upper(COALESCE(g.registration_id, '')) = v_clean
       OR upper(g.qr_token) = v_clean
    ORDER BY (g.payment_status = 'paid') DESC, g.registered_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'type', 'guardian',
      'ticket', jsonb_build_object(
        'id', v_guardian.id,
        'participant_type', 'guardian',
        'student_registration_id', v_guardian.student_registration_id,
        'full_name', v_guardian.guardian_name,
        'mobile_number', COALESCE(v_guardian.guardian_phone, v_guardian.mobile_number),
        'photo_url', v_guardian.photo_url,
        'photo_storage_path', v_guardian.photo_storage_path,
        'category', COALESCE(v_guardian.category, 'current'),
        'batch_name', COALESCE(v_guardian.batch_name, 'Guardian Pass'),
        'current_class', v_guardian.current_class,
        'passing_year', v_guardian.passing_year,
        'payment_status', v_guardian.payment_status,
        'registration_approval_status', COALESCE(v_guardian.registration_approval_status, 'approved'),
        'total_paid', v_guardian.total_paid,
        'qr_token', v_guardian.qr_token,
        'year', v_guardian.year,
        'registered_at', v_guardian.registered_at,
        'is_checked_in', v_guardian.is_checked_in,
        'gate_status', v_guardian.gate_status,
        'has_parent', true,
        'parent_name', v_guardian.guardian_name,
        'parent_phone', COALESCE(v_guardian.guardian_phone, v_guardian.mobile_number),
        'parent_relation', v_guardian.guardian_relation,
        'parent_photo_url', v_guardian.photo_url,
        'parent_photo_storage_path', v_guardian.photo_storage_path,
        'guardian_registration_id', v_guardian.id,
        'guardian_qr_token', v_guardian.qr_token
      ),
      'guardian', jsonb_build_object(
        'id', v_guardian.id,
        'student_registration_id', v_guardian.student_registration_id,
        'student_name', v_guardian.student_name,
        'batch_name', v_guardian.batch_name,
        'current_class', v_guardian.current_class,
        'guardian_name', v_guardian.guardian_name,
        'guardian_phone', COALESCE(v_guardian.guardian_phone, v_guardian.mobile_number),
        'guardian_relation', v_guardian.guardian_relation,
        'photo_url', v_guardian.photo_url,
        'photo_storage_path', v_guardian.photo_storage_path,
        'qr_token', v_guardian.qr_token,
        'payment_status', v_guardian.payment_status,
        'is_checked_in', v_guardian.is_checked_in,
        'gate_status', v_guardian.gate_status,
        'year', v_guardian.year
      )
    );
  END IF;

  -- C) Donation lookup (ID, Token, QR Token, or Mobile - keeps donor mobile private)
  IF v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile THEN
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE (upper(id) = v_clean OR upper(COALESCE(token, '')) = v_clean OR upper(COALESCE(qr_token, '')) = v_clean)
      AND regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY created_at DESC
    LIMIT 1;
  ELSIF v_mobile_supplied THEN
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE regexp_replace(COALESCE(mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    ORDER BY created_at DESC
    LIMIT 1;
  ELSE
    SELECT id, donor_name, amount, purpose, payment_status, token, qr_token, year, donation_date
    INTO v_donation
    FROM public.donations
    WHERE upper(id) = v_clean
       OR upper(COALESCE(token, '')) = v_clean
       OR upper(COALESCE(qr_token, '')) = v_clean
    ORDER BY (payment_status = 'paid') DESC, created_at DESC
    LIMIT 1;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', true,
      'type', 'donation',
      'donation', jsonb_build_object(
        'id', v_donation.id,
        'donor_name', v_donation.donor_name,
        'amount', v_donation.amount,
        'purpose', v_donation.purpose,
        'payment_status', v_donation.payment_status,
        'year', v_donation.year,
        'donation_date', v_donation.donation_date,
        'token', COALESCE(v_donation.token, v_donation.qr_token)
      )
    );
  END IF;

  RETURN jsonb_build_object('success', false, 'error', 'No verified ticket or donation matched those details.');
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_lookup_ticket(TEXT, TEXT) TO anon, authenticated, service_role;

COMMIT;
