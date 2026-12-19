-- ============================================================================
-- Migration: 20270521000000_enforce_female_mobile_masking_in_ticket_lookup.sql
-- Purpose:
--   1. Enforce the existing female mobile number masking policy consistently in
--      public.rpc_lookup_ticket (public Find My Ticket API) for both Student
--      registrations and linked Guardian passes without altering any stored rows.
--   2. Include 'gender' in rpc_lookup_ticket student & guardian JSON responses so
--      the frontend ID card preview, print, photo, and PDF pipelines preserve
--      identical masking behavior to the Admin All Bookings view.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.mask_mobile_for_id_card(
  p_mobile TEXT,
  p_gender TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $function$
DECLARE
  v_trimmed TEXT;
BEGIN
  IF p_mobile IS NULL THEN
    RETURN NULL;
  END IF;

  v_trimmed := btrim(p_mobile);
  IF v_trimmed = '' OR v_trimmed IN ('01XXX XXXXXX', '01XXXXXXXXX', 'N/A', 'Verified Pass') THEN
    RETURN v_trimmed;
  END IF;

  IF lower(btrim(COALESCE(p_gender, ''))) = 'female' THEN
    IF char_length(v_trimmed) <= 4 THEN
      RETURN repeat('*', char_length(v_trimmed));
    END IF;
    RETURN repeat('*', char_length(v_trimmed) - 4) || right(v_trimmed, 4);
  END IF;

  RETURN v_trimmed;
END;
$function$;

REVOKE ALL ON FUNCTION public.mask_mobile_for_id_card(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.mask_mobile_for_id_card(TEXT, TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.rpc_lookup_ticket(
  p_identifier TEXT DEFAULT ''::text,
  p_mobile TEXT DEFAULT ''::text
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_clean TEXT := upper(btrim(COALESCE(p_identifier, '')));
  v_clean_mobile TEXT := regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g');
  v_mobile_supplied BOOLEAN := length(regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g')) >= 6;
  v_student_tickets JSONB := '[]'::jsonb;
  v_guardian_tickets JSONB := '[]'::jsonb;
  v_all_tickets JSONB := '[]'::jsonb;
  v_first_ticket JSONB;
  v_donation RECORD;
BEGIN
  IF v_clean = '' AND NOT v_mobile_supplied THEN
    RETURN jsonb_build_object('success', false, 'error', 'Please enter a valid Registration ID, QR Token, or Mobile Number.');
  END IF;

  -- A) Student Registrations Lookup
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'full_name', s.full_name,
        'full_name_bn', s.full_name_bn,
        'gender', s.gender,
        'mobile_number', public.mask_mobile_for_id_card(s.mobile_number, s.gender),
        'photo_url', s.photo_url,
        'photo_storage_path', s.photo_storage_path,
        'category', s.category,
        'student_id', s.student_id,
        'batch_name', s.batch_name,
        'passing_year', s.passing_year,
        'last_class_attended', s.last_class_attended,
        'current_class', s.current_class,
        'group_or_section', s.group_or_section,
        't_shirt_size', s.t_shirt_size,
        'payment_status', s.payment_status,
        'registration_approval_status', COALESCE(s.registration_approval_status, 'approved'),
        'total_paid', s.total_paid,
        'year', s.year,
        'registered_at', s.registered_at,
        'is_tshirt_collected', s.is_tshirt_collected,
        'is_checked_in', s.is_checked_in,
        'qr_token', s.qr_token,
        'card_serial_number', s.card_serial_number,
        'has_parent', COALESCE(s.has_parent, false),
        'parent_name', COALESCE(g.guardian_name, s.parent_name),
        'parent_phone', public.mask_mobile_for_id_card(COALESCE(g.guardian_phone, g.mobile_number, s.parent_phone), s.gender),
        'parent_relation', COALESCE(g.guardian_relation, g.relation, s.parent_relation),
        'parent_photo_url', COALESCE(g.photo_url, s.parent_photo_url),
        'parent_photo_storage_path', COALESCE(g.photo_storage_path, s.parent_photo_storage_path),
        'guardian_registration_id', g.id,
        'guardian_qr_token', g.qr_token,
        'guardian_card_serial_number', COALESCE(g.card_serial_number, s.guardian_card_serial_number)
      )
      ORDER BY (s.payment_status = 'paid') DESC, s.registered_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_student_tickets
  FROM public.registrations_2027 s
  LEFT JOIN LATERAL (
    SELECT g1.id, g1.guardian_name, g1.guardian_phone, g1.mobile_number, g1.guardian_relation,
           g1.relation, g1.photo_url, g1.photo_storage_path, g1.qr_token, g1.card_serial_number
    FROM public.guardian_registrations_2027 g1
    WHERE g1.student_registration_id = s.id
      AND g1.payment_status = 'paid'
    LIMIT 1
  ) g ON true
  WHERE (
    (v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile AND
      (upper(s.id) = v_clean OR upper(s.qr_token) = v_clean) AND
      (regexp_replace(COALESCE(s.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10) OR
       regexp_replace(COALESCE(s.parent_phone, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10))
    )
    OR
    (v_mobile_supplied AND (v_clean = '' OR v_clean = v_clean_mobile) AND
      (regexp_replace(COALESCE(s.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10) OR
       regexp_replace(COALESCE(s.parent_phone, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10))
    )
    OR
    (NOT v_mobile_supplied AND v_clean <> '' AND
      (upper(s.id) = v_clean OR upper(s.qr_token) = v_clean)
    )
  );

  -- B) Guardian Passes Lookup (includes linked_student_name, gender, masked contact & card_serial_number)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', g2.id,
        'participant_type', 'guardian',
        'student_registration_id', g2.student_registration_id,
        'linked_student_name', s2.full_name,
        'gender', s2.gender,
        'full_name', g2.guardian_name,
        'mobile_number', public.mask_mobile_for_id_card(COALESCE(g2.guardian_phone, g2.mobile_number), s2.gender),
        'photo_url', g2.photo_url,
        'photo_storage_path', g2.photo_storage_path,
        'category', COALESCE(s2.category, 'current'),
        'batch_name', COALESCE(s2.batch_name, 'Guardian Pass'),
        'current_class', s2.current_class,
        'passing_year', s2.passing_year,
        'payment_status', g2.payment_status,
        'registration_approval_status', COALESCE(g2.registration_approval_status, 'approved'),
        'total_paid', g2.total_paid,
        'qr_token', g2.qr_token,
        'card_serial_number', g2.card_serial_number,
        'year', g2.year,
        'registered_at', g2.registered_at,
        'is_checked_in', g2.is_checked_in,
        'gate_status', g2.gate_status,
        'has_parent', true,
        'parent_name', g2.guardian_name,
        'parent_phone', public.mask_mobile_for_id_card(COALESCE(g2.guardian_phone, g2.mobile_number), s2.gender),
        'parent_relation', COALESCE(g2.guardian_relation, g2.relation, 'Guardian'),
        'parent_photo_url', g2.photo_url,
        'parent_photo_storage_path', g2.photo_storage_path,
        'guardian_registration_id', g2.id,
        'guardian_qr_token', g2.qr_token,
        'guardian_card_serial_number', g2.card_serial_number
      )
      ORDER BY (g2.payment_status = 'paid') DESC, g2.registered_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_guardian_tickets
  FROM public.guardian_registrations_2027 g2
  LEFT JOIN public.registrations_2027 s2 ON s2.id = g2.student_registration_id
  WHERE (
    (v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile AND
      (upper(g2.id) = v_clean OR upper(COALESCE(g2.registration_id, '')) = v_clean OR upper(g2.qr_token) = v_clean) AND
      regexp_replace(COALESCE(g2.guardian_phone, g2.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    )
    OR
    (v_mobile_supplied AND (v_clean = '' OR v_clean = v_clean_mobile) AND
      regexp_replace(COALESCE(g2.guardian_phone, g2.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    )
    OR
    (NOT v_mobile_supplied AND v_clean <> '' AND
      (upper(g2.id) = v_clean OR upper(COALESCE(g2.registration_id, '')) = v_clean OR upper(g2.qr_token) = v_clean)
    )
  );

  v_all_tickets := v_student_tickets || v_guardian_tickets;

  IF jsonb_array_length(v_all_tickets) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(elem ORDER BY (elem->>'payment_status' = 'paid') DESC, elem->>'registered_at' DESC NULLS LAST),
      '[]'::jsonb
    )
    INTO v_all_tickets
    FROM (
      SELECT DISTINCT ON (elem->>'id') elem
      FROM jsonb_array_elements(v_all_tickets) AS elem
      ORDER BY elem->>'id', (elem->>'payment_status' = 'paid') DESC, elem->>'registered_at' DESC NULLS LAST
    ) sub;
  END IF;

  IF jsonb_array_length(v_all_tickets) > 0 THEN
    v_first_ticket := v_all_tickets->0;
    RETURN jsonb_build_object(
      'success', true,
      'type', 'registration',
      'ticket', v_first_ticket,
      'tickets', v_all_tickets,
      'guardian', CASE
        WHEN (v_first_ticket ? 'guardian_registration_id') AND (v_first_ticket->>'guardian_registration_id') IS NOT NULL THEN
          jsonb_build_object(
            'id', v_first_ticket->>'guardian_registration_id',
            'student_registration_id', v_first_ticket->>'id',
            'guardian_name', v_first_ticket->>'parent_name',
            'guardian_phone', v_first_ticket->>'parent_phone',
            'guardian_relation', v_first_ticket->>'parent_relation',
            'photo_url', v_first_ticket->>'parent_photo_url',
            'photo_storage_path', v_first_ticket->>'parent_photo_storage_path',
            'qr_token', v_first_ticket->>'guardian_qr_token',
            'card_serial_number', NULLIF(v_first_ticket->>'guardian_card_serial_number', '')::INTEGER,
            'payment_status', v_first_ticket->>'payment_status',
            'year', v_first_ticket->>'year'
          )
        ELSE NULL
      END
    );
  END IF;

  -- C) Donation lookup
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
