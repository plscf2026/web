-- ============================================================================
-- Migration: 20270415000000_multi_student_mobile_lookup.sql
-- Purpose:
--   Support returning ALL students and parents registered under the same
--   mobile number in "Check Registration Status & Ticket".
--   When two or more attendees share a mobile number (e.g., siblings, parent pass),
--   the lookup returns `tickets: [...]` containing every matched attendee
--   while preserving `ticket: {...}` as the primary result for backwards compatibility.
--   Zero PII leak: preserves phone/ticket display while keeping email/address private.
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
  v_clean            TEXT := upper(trim(COALESCE(p_identifier, '')));
  v_clean_mobile     TEXT := regexp_replace(COALESCE(p_mobile, ''), '[^0-9]', '', 'g');
  v_mobile_supplied  BOOLEAN := false;
  v_student_tickets  JSONB := '[]'::jsonb;
  v_guardian_tickets JSONB := '[]'::jsonb;
  v_all_tickets      JSONB := '[]'::jsonb;
  v_first_ticket     JSONB := NULL;
  v_donation         RECORD;
BEGIN
  -- Normalize mobile number (handle 880 prefix)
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

  -- --------------------------------------------------------------------------
  -- A) Student Registrations Lookup (matches mobile_number OR parent_phone)
  -- --------------------------------------------------------------------------
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'full_name', s.full_name,
        'full_name_bn', s.full_name_bn,
        'mobile_number', s.mobile_number,
        'photo_url', s.photo_url,
        'photo_storage_path', s.photo_storage_path,
        'category', s.category,
        'batch_name', s.batch_name,
        'passing_year', s.passing_year,
        'current_class', s.current_class,
        't_shirt_size', s.t_shirt_size,
        'payment_status', s.payment_status,
        'registration_approval_status', COALESCE(s.registration_approval_status, 'approved'),
        'total_paid', s.total_paid,
        'year', s.year,
        'registered_at', s.registered_at,
        'is_tshirt_collected', s.is_tshirt_collected,
        'is_checked_in', s.is_checked_in,
        'qr_token', s.qr_token,
        'has_parent', COALESCE(s.has_parent, false),
        'parent_name', COALESCE(g.guardian_name, s.parent_name),
        'parent_phone', COALESCE(g.guardian_phone, g.mobile_number, s.parent_phone),
        'parent_relation', COALESCE(g.guardian_relation, g.relation, s.parent_relation),
        'parent_photo_url', COALESCE(g.photo_url, s.parent_photo_url),
        'parent_photo_storage_path', COALESCE(g.photo_storage_path, s.parent_photo_storage_path),
        'guardian_registration_id', g.id,
        'guardian_qr_token', g.qr_token
      )
      ORDER BY (s.payment_status = 'paid') DESC, s.registered_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_student_tickets
  FROM public.registrations_2027 s
  LEFT JOIN LATERAL (
    SELECT g1.id, g1.guardian_name, g1.guardian_phone, g1.mobile_number, g1.guardian_relation,
           g1.relation, g1.photo_url, g1.photo_storage_path, g1.qr_token
    FROM public.guardian_registrations_2027 g1
    WHERE g1.student_registration_id = s.id
      AND g1.payment_status = 'paid'
    LIMIT 1
  ) g ON true
  WHERE (
    -- 1. Both identifier and mobile supplied
    (v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile AND
      (upper(s.id) = v_clean OR upper(s.qr_token) = v_clean) AND
      (regexp_replace(COALESCE(s.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10) OR
       regexp_replace(COALESCE(s.parent_phone, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10))
    )
    OR
    -- 2. Only mobile supplied
    (v_mobile_supplied AND (v_clean = '' OR v_clean = v_clean_mobile) AND
      (regexp_replace(COALESCE(s.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10) OR
       regexp_replace(COALESCE(s.parent_phone, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10))
    )
    OR
    -- 3. Only identifier supplied
    (NOT v_mobile_supplied AND v_clean <> '' AND
      (upper(s.id) = v_clean OR upper(s.qr_token) = v_clean)
    )
  );

  -- --------------------------------------------------------------------------
  -- B) Guardian Passes Lookup (matches guardian_phone OR mobile_number)
  -- --------------------------------------------------------------------------
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', g2.id,
        'participant_type', 'guardian',
        'student_registration_id', g2.student_registration_id,
        'full_name', g2.guardian_name,
        'mobile_number', COALESCE(g2.guardian_phone, g2.mobile_number),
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
        'year', g2.year,
        'registered_at', g2.registered_at,
        'is_checked_in', g2.is_checked_in,
        'gate_status', g2.gate_status,
        'has_parent', true,
        'parent_name', g2.guardian_name,
        'parent_phone', COALESCE(g2.guardian_phone, g2.mobile_number),
        'parent_relation', COALESCE(g2.guardian_relation, g2.relation, 'Guardian'),
        'parent_photo_url', g2.photo_url,
        'parent_photo_storage_path', g2.photo_storage_path,
        'guardian_registration_id', g2.id,
        'guardian_qr_token', g2.qr_token
      )
      ORDER BY (g2.payment_status = 'paid') DESC, g2.registered_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_guardian_tickets
  FROM public.guardian_registrations_2027 g2
  LEFT JOIN public.registrations_2027 s2 ON s2.id = g2.student_registration_id
  WHERE (
    -- 1. Both identifier and mobile supplied
    (v_clean <> '' AND v_mobile_supplied AND v_clean <> v_clean_mobile AND
      (upper(g2.id) = v_clean OR upper(COALESCE(g2.registration_id, '')) = v_clean OR upper(g2.qr_token) = v_clean) AND
      regexp_replace(COALESCE(g2.guardian_phone, g2.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    )
    OR
    -- 2. Only mobile supplied
    (v_mobile_supplied AND (v_clean = '' OR v_clean = v_clean_mobile) AND
      regexp_replace(COALESCE(g2.guardian_phone, g2.mobile_number, ''), '[^0-9]', '', 'g') LIKE '%' || right(v_clean_mobile, 10)
    )
    OR
    -- 3. Only identifier supplied
    (NOT v_mobile_supplied AND v_clean <> '' AND
      (upper(g2.id) = v_clean OR upper(COALESCE(g2.registration_id, '')) = v_clean OR upper(g2.qr_token) = v_clean)
    )
  );

  -- Merge student tickets and guardian passes
  v_all_tickets := v_student_tickets || v_guardian_tickets;

  -- Deduplicate by unique id while prioritizing paid and newest tickets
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
            'payment_status', v_first_ticket->>'payment_status',
            'year', v_first_ticket->>'year'
          )
        ELSE NULL
      END
    );
  END IF;

  -- --------------------------------------------------------------------------
  -- C) Donation lookup (ID, Token, QR Token, or Mobile)
  -- --------------------------------------------------------------------------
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
