// @ts-nocheck
/// <reference path="../deno-ambient.d.ts" />
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const allowedOrigins = (Deno.env.get('APP_ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

function normalizeMobile(value: string): string {
  const digits = value.replace(/\D/g, '');
  return digits.startsWith('880') ? `0${digits.slice(3)}` : digits;
}

const MOBILE_PLACEHOLDERS = new Set(['01XXX XXXXXX', '01XXXXXXXXX', 'N/A', 'Verified Pass']);

function maskMobileForIdCard(mobile: unknown, gender: unknown): string {
  if (mobile === undefined || mobile === null) return '';
  const trimmed = String(mobile).trim();
  if (!trimmed || MOBILE_PLACEHOLDERS.has(trimmed)) return trimmed;
  const normalizedGender = typeof gender === 'string' ? gender.trim().toLowerCase() : '';
  if (normalizedGender === 'female') {
    if (trimmed.length <= 4) return '*'.repeat(trimmed.length);
    return '*'.repeat(trimmed.length - 4) + trimmed.slice(-4);
  }
  return trimmed;
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

serve(async (req) => {
  const origin = req.headers.get('origin');
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };

  if (origin) {
    if (allowedOrigins.includes(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
    } else {
      return jsonResponse({ error: 'Origin not allowed' }, 403, headers);
    }
  }
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, headers);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const rateLimitSecret = Deno.env.get('RATE_LIMIT_HMAC_SECRET');
  if (!supabaseUrl || !serviceRoleKey || !rateLimitSecret || rateLimitSecret.length < 32) {
    console.error('Ticket lookup function is missing required server secrets.');
    return jsonResponse({ error: 'Ticket lookup is not configured.' }, 503, headers);
  }

  try {
    const requestBody = await req.text();
    if (new TextEncoder().encode(requestBody).length > 4096) {
      return jsonResponse({ error: 'Request is too large.' }, 413, headers);
    }
    const body = JSON.parse(requestBody);
    const registrationId = typeof body.registrationId === 'string' ? body.registrationId.trim() : '';
    const mobileNumber = typeof body.mobileNumber === 'string' ? normalizeMobile(body.mobileNumber) : '';
    // Authoritative reunion year is 2027 (registrations_2026 was consolidated into registrations_2027)
    const rawYear = body.year !== undefined && body.year !== null ? Number(body.year) : 2027;
    const year = Number.isInteger(rawYear) && rawYear >= 2027 && rawYear <= 2030 ? rawYear : 2027;
    const targetTable = 'registrations_2027';

    if (
      !/^[A-Za-z0-9-]{3,60}$/.test(registrationId) ||
      !/^0\d{10}$/.test(mobileNumber)
    ) {
      return jsonResponse(
        { success: false, error: 'Enter a valid registration ID and mobile number.' },
        400,
        headers
      );
    }

    const rawCfIp = req.headers.get('cf-connecting-ip')?.trim();
    const rawRealIp = req.headers.get('x-real-ip')?.trim();
    const rawFwd = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim();
    const clientIpCandidate = rawCfIp || rawRealIp || rawFwd || 'unavailable';
    const clientIp = /^[0-9a-fA-F:.]{3,64}$/.test(clientIpCandidate)
      ? clientIpCandidate
      : 'unavailable';
    const [ipHash, subjectHash] = await Promise.all([
      hmacHex(rateLimitSecret, `ip|${clientIp}`),
      hmacHex(rateLimitSecret, `ticket|${clientIp}|${registrationId}`),
    ]);

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const rateLimitResults = await Promise.all([
      supabase.rpc('consume_ticket_lookup_rate_limit', {
        p_subject_hash: ipHash,
        p_max_attempts: 20,
        p_window_seconds: 60,
      }),
      supabase.rpc('consume_ticket_lookup_rate_limit', {
        p_subject_hash: subjectHash,
        p_max_attempts: 5,
        p_window_seconds: 60,
      }),
    ]);
    const rateLimitError = rateLimitResults.find((result) => result.error)?.error;
    if (rateLimitError) {
      console.error('Ticket lookup rate limiter failed:', rateLimitError.message);
      return jsonResponse({ error: 'Ticket lookup is temporarily unavailable.' }, 503, headers);
    }
    if (rateLimitResults.some((result) => !result.data)) {
      return jsonResponse(
        { success: false, error: 'Too many attempts. Please wait one minute and try again.' },
        429,
        headers
      );
    }

    const resolveSafePhoto = (rawUrl: unknown, storagePath: unknown): string => {
      const storage = typeof storagePath === 'string' ? storagePath.trim().replace(/^\/+/, '') : '';
      if (storage) {
        return `${supabaseUrl}/storage/v1/object/public/student-photos/${storage}`;
      }
      const url = String(rawUrl ?? '').trim();
      if (/^https:\/\//i.test(url) || /^data:image\/(?:jpeg|jpg|png|webp);base64,/i.test(url)) {
        return url;
      }
      return '';
    };

    const upperRegId = registrationId.toUpperCase();
    const isExplicitParentLookup =
      /^PAR-/i.test(upperRegId) ||
      /^P-[A-Z0-9]{4,}$/i.test(upperRegId) ||
      /^PLSCF-\d{4}-G[A-Z0-9]+$/i.test(upperRegId) ||
      /^G-\d{4}-[A-Z0-9]+$/i.test(upperRegId);
    const cleanLookupId = upperRegId.replace(/^PAR-/i, '').replace(/^P-/i, '').trim();

    if (isExplicitParentLookup && cleanLookupId) {
      let gMatch: any = null;
      for (const [col, val] of [
        ['id', cleanLookupId],
        ['registration_id', cleanLookupId],
        ['qr_token', cleanLookupId],
        ['qr_token', upperRegId],
        ['student_registration_id', cleanLookupId],
      ] as const) {
        const gRes = await supabase
          .from('guardian_registrations_2027')
          .select('id, student_registration_id, guardian_name, guardian_phone, mobile_number, guardian_relation, photo_url, photo_storage_path, qr_token, card_serial_number, payment_status, registration_approval_status, is_checked_in, gate_status, year, registered_at')
          .eq(col, val)
          .eq('year', year)
          .maybeSingle();
        if (gRes.data) {
          gMatch = gRes.data;
          break;
        }
      }

      if (gMatch) {
        const { data: linkedStudent } = await supabase
          .from(targetTable)
          .select('id, full_name, mobile_number, gender, category, batch_name, current_class, passing_year, qr_token')
          .eq('id', gMatch.student_registration_id)
          .maybeSingle();

        const phoneMatches =
          normalizeMobile(String(gMatch.guardian_phone ?? gMatch.mobile_number ?? '')) === mobileNumber ||
          normalizeMobile(String(linkedStudent?.mobile_number ?? '')) === mobileNumber;

        if (
          phoneMatches &&
          gMatch.payment_status === 'paid' &&
          gMatch.registration_approval_status !== 'pending' &&
          gMatch.registration_approval_status !== 'rejected' &&
          gMatch.qr_token
        ) {
          const safeGPhoto = resolveSafePhoto(gMatch.photo_url, gMatch.photo_storage_path);
          const rawGuardianMobile = gMatch.guardian_phone || gMatch.mobile_number || linkedStudent?.mobile_number || '';
          const maskedGuardianMobile = maskMobileForIdCard(rawGuardianMobile, linkedStudent?.gender);
          return jsonResponse(
            {
              success: true,
              type: 'guardian',
              ticket: {
                id: gMatch.id,
                participant_type: 'guardian',
                student_registration_id: gMatch.student_registration_id,
                linked_student_name: linkedStudent?.full_name || null,
                gender: linkedStudent?.gender || null,
                full_name: gMatch.guardian_name,
                photo_url: safeGPhoto,
                photo_storage_path: gMatch.photo_storage_path || null,
                mobile_number: maskedGuardianMobile,
                category: linkedStudent?.category || 'current',
                batch_name: linkedStudent?.batch_name || 'Guardian Pass',
                current_class: linkedStudent?.current_class || null,
                passing_year: linkedStudent?.passing_year || null,
                payment_status: gMatch.payment_status,
                qr_token: gMatch.qr_token,
                year: gMatch.year,
                registered_at: gMatch.registered_at,
                has_parent: true,
                parent_name: gMatch.guardian_name,
                parent_phone: maskedGuardianMobile,
                parent_relation: gMatch.guardian_relation,
                parent_photo_url: safeGPhoto,
                parent_photo_storage_path: gMatch.photo_storage_path || null,
                guardian_registration_id: gMatch.id,
                guardian_qr_token: gMatch.qr_token,
                card_serial_number: gMatch.card_serial_number ?? null,
              },
              guardian: {
                ...gMatch,
                gender: linkedStudent?.gender || null,
                guardian_phone: gMatch.guardian_phone
                  ? maskMobileForIdCard(gMatch.guardian_phone, linkedStudent?.gender)
                  : null,
                mobile_number: gMatch.mobile_number
                  ? maskMobileForIdCard(gMatch.mobile_number, linkedStudent?.gender)
                  : null,
                photo_url: safeGPhoto,
                photo_storage_path: gMatch.photo_storage_path || null,
              },
            },
            200,
            headers
          );
        }
      }

      // Fallback to registrations_2027 only if has_parent is true and project as guardian
      let legacyParentReg: any = null;
      for (const col of ['id', 'qr_token'] as const) {
        const legRes = await supabase
          .from(targetTable)
          .select('id, full_name, mobile_number, gender, category, passing_year, current_class, batch_name, payment_status, registration_approval_status, registered_at, qr_token, card_serial_number, guardian_card_serial_number, year, has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path')
          .eq(col, cleanLookupId)
          .eq('year', year)
          .maybeSingle();
        if (legRes.data) {
          legacyParentReg = legRes.data;
          break;
        }
      }

      if (legacyParentReg) {
        const phoneMatches =
          normalizeMobile(String(legacyParentReg.parent_phone ?? '')) === mobileNumber ||
          normalizeMobile(String(legacyParentReg.mobile_number ?? '')) === mobileNumber;
        if (
          legacyParentReg.has_parent &&
          phoneMatches &&
          legacyParentReg.payment_status === 'paid' &&
          legacyParentReg.registration_approval_status !== 'pending' &&
          legacyParentReg.registration_approval_status !== 'rejected' &&
          legacyParentReg.qr_token
        ) {
          const safeLegacyGPhoto = resolveSafePhoto(
            legacyParentReg.parent_photo_url,
            legacyParentReg.parent_photo_storage_path
          );
          const rawLegacyPhone = legacyParentReg.parent_phone || legacyParentReg.mobile_number || '';
          const maskedLegacyPhone = maskMobileForIdCard(rawLegacyPhone, legacyParentReg.gender);
          return jsonResponse(
            {
              success: true,
              type: 'guardian',
              ticket: {
                id: `PAR-${legacyParentReg.id}`,
                participant_type: 'guardian',
                student_registration_id: legacyParentReg.id,
                gender: legacyParentReg.gender || null,
                full_name: legacyParentReg.parent_name || 'Parent / Guardian',
                photo_url: safeLegacyGPhoto,
                photo_storage_path: legacyParentReg.parent_photo_storage_path || null,
                mobile_number: maskedLegacyPhone,
                category: legacyParentReg.category || 'current',
                batch_name: legacyParentReg.batch_name || 'Guardian Pass',
                current_class: legacyParentReg.current_class || null,
                passing_year: legacyParentReg.passing_year || null,
                payment_status: legacyParentReg.payment_status,
                qr_token: `P-${legacyParentReg.qr_token}`,
                year: legacyParentReg.year,
                registered_at: legacyParentReg.registered_at,
                has_parent: true,
                parent_name: legacyParentReg.parent_name || 'Parent / Guardian',
                parent_phone: maskedLegacyPhone,
                parent_relation: legacyParentReg.parent_relation || 'Guardian',
                parent_photo_url: safeLegacyGPhoto,
                parent_photo_storage_path: legacyParentReg.parent_photo_storage_path || null,
                card_serial_number: legacyParentReg.guardian_card_serial_number ?? null,
              },
              guardian: null,
            },
            200,
            headers
          );
        }
      }

      return jsonResponse(
        { success: false, error: 'No verified guardian ticket matched those details.' },
        404,
        headers
      );
    }

    let { data: registration, error } = await supabase
      .from(targetTable)
      .select(
        'id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, gender, category, student_id, passing_year, last_class_attended, current_class, group_or_section, batch_name, t_shirt_size, registration_fee, donation_amount, total_paid, payment_status, registration_approval_status, transaction_id, payment_method, registered_at, qr_token, card_serial_number, guardian_card_serial_number, year, has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path'
      )
      .eq('id', registrationId)
      .eq('year', year)
      .maybeSingle();

    if (!registration && !error) {
      const byTokenRes = await supabase
        .from(targetTable)
        .select(
          'id, full_name, full_name_bn, photo_url, photo_storage_path, mobile_number, gender, category, student_id, passing_year, last_class_attended, current_class, group_or_section, batch_name, t_shirt_size, registration_fee, donation_amount, total_paid, payment_status, registration_approval_status, transaction_id, payment_method, registered_at, qr_token, card_serial_number, guardian_card_serial_number, year, has_parent, parent_name, parent_phone, parent_relation, parent_photo_url, parent_photo_storage_path'
        )
        .eq('qr_token', registrationId.toUpperCase())
        .eq('year', year)
        .maybeSingle();
      registration = byTokenRes.data;
      error = byTokenRes.error;
    }

    if (error) {
      console.error('Ticket lookup query failed:', error.message);
      return jsonResponse({ error: 'Ticket lookup is temporarily unavailable.' }, 503, headers);
    }

    if (registration) {
      if (
        normalizeMobile(String(registration.mobile_number ?? '')) !== mobileNumber ||
        registration.payment_status !== 'paid' ||
        registration.registration_approval_status === 'pending' ||
        registration.registration_approval_status === 'rejected' ||
        !registration.qr_token
      ) {
        return jsonResponse(
          { success: false, error: 'No verified ticket matched those details.' },
          404,
          headers
        );
      }

      const safePhotoUrl = resolveSafePhoto(registration.photo_url, registration.photo_storage_path);

      const { data: guardianRow } = await supabase
        .from('guardian_registrations_2027')
        .select('id, student_registration_id, guardian_name, guardian_phone, guardian_relation, photo_url, photo_storage_path, qr_token, card_serial_number, payment_status, registration_approval_status, is_checked_in, gate_status, year')
        .eq('student_registration_id', registration.id)
        .eq('payment_status', 'paid')
        .maybeSingle();

      const safeParentPhotoUrl = resolveSafePhoto(
        guardianRow?.photo_url ?? registration.parent_photo_url,
        guardianRow?.photo_storage_path ?? registration.parent_photo_storage_path
      );
      const resolvedParentPhotoPath =
        guardianRow?.photo_storage_path || registration.parent_photo_storage_path || null;

      const rawParentPhone = guardianRow?.guardian_phone ?? registration.parent_phone;
      const maskedMobile = maskMobileForIdCard(registration.mobile_number, registration.gender);
      const maskedParentPhone = rawParentPhone
        ? maskMobileForIdCard(rawParentPhone, registration.gender)
        : null;

      return jsonResponse(
        {
          success: true,
          ticket: {
            ...registration,
            mobile_number: maskedMobile,
            parent_phone: maskedParentPhone,
            photo_url: safePhotoUrl,
            photo_storage_path: registration.photo_storage_path || null,
            parent_photo_url: safeParentPhotoUrl || null,
            parent_photo_storage_path: resolvedParentPhotoPath,
            guardian_registration_id: guardianRow?.id || null,
            guardian_qr_token: guardianRow?.qr_token || null,
            card_serial_number: registration.card_serial_number ?? null,
            guardian_card_serial_number: guardianRow?.card_serial_number ?? registration.guardian_card_serial_number ?? null,
            email: null,
            address: '',
            student_id: null,
            roll_number: null,
            group_or_section: null,
            is_tshirt_collected: false,
          },
          guardian: guardianRow
            ? {
                ...guardianRow,
                gender: registration.gender || null,
                guardian_phone: guardianRow.guardian_phone
                  ? maskMobileForIdCard(guardianRow.guardian_phone, registration.gender)
                  : null,
                photo_url: safeParentPhotoUrl || null,
                photo_storage_path: resolvedParentPhotoPath,
              }
            : null,
        },
        200,
        headers
      );
    }

    // Fallback: Direct Guardian lookup by Guardian ID or Guardian QR Token + Guardian Mobile
    let { data: guardianDirect } = await supabase
      .from('guardian_registrations_2027')
      .select('id, student_registration_id, guardian_name, guardian_phone, mobile_number, guardian_relation, photo_url, photo_storage_path, qr_token, card_serial_number, payment_status, registration_approval_status, is_checked_in, gate_status, year, registered_at')
      .eq('id', registrationId)
      .eq('year', year)
      .maybeSingle();

    if (!guardianDirect) {
      const byGuardianTokenRes = await supabase
        .from('guardian_registrations_2027')
        .select('id, student_registration_id, guardian_name, guardian_phone, mobile_number, guardian_relation, photo_url, photo_storage_path, qr_token, card_serial_number, payment_status, registration_approval_status, is_checked_in, gate_status, year, registered_at')
        .eq('qr_token', registrationId.toUpperCase())
        .eq('year', year)
        .maybeSingle();
      guardianDirect = byGuardianTokenRes.data;
    }

    if (
      !guardianDirect ||
      normalizeMobile(String(guardianDirect.guardian_phone ?? guardianDirect.mobile_number ?? '')) !== mobileNumber ||
      guardianDirect.payment_status !== 'paid' ||
      guardianDirect.registration_approval_status === 'pending' ||
      guardianDirect.registration_approval_status === 'rejected' ||
      !guardianDirect.qr_token
    ) {
      return jsonResponse(
        { success: false, error: 'No verified ticket matched those details.' },
        404,
        headers
      );
    }

    const { data: linkedStudent } = await supabase
      .from(targetTable)
      .select('id, full_name, gender, category, batch_name, current_class, passing_year')
      .eq('id', guardianDirect.student_registration_id)
      .maybeSingle();

    const safeGPhoto = resolveSafePhoto(guardianDirect.photo_url, guardianDirect.photo_storage_path);
    const maskedDirectGuardianPhone = maskMobileForIdCard(
      guardianDirect.guardian_phone || guardianDirect.mobile_number,
      linkedStudent?.gender
    );

    return jsonResponse(
      {
        success: true,
        type: 'guardian',
        ticket: {
          id: guardianDirect.id,
          participant_type: 'guardian',
          student_registration_id: guardianDirect.student_registration_id,
          linked_student_name: linkedStudent?.full_name || null,
          gender: linkedStudent?.gender || null,
          full_name: guardianDirect.guardian_name,
          photo_url: safeGPhoto,
          photo_storage_path: guardianDirect.photo_storage_path || null,
          mobile_number: maskedDirectGuardianPhone,
          category: linkedStudent?.category || 'current',
          batch_name: linkedStudent?.batch_name || 'Guardian Pass',
          current_class: linkedStudent?.current_class || null,
          passing_year: linkedStudent?.passing_year || null,
          payment_status: guardianDirect.payment_status,
          qr_token: guardianDirect.qr_token,
          year: guardianDirect.year,
          registered_at: guardianDirect.registered_at,
          has_parent: true,
          parent_name: guardianDirect.guardian_name,
          parent_phone: maskedDirectGuardianPhone,
          parent_relation: guardianDirect.guardian_relation,
          parent_photo_url: safeGPhoto,
          parent_photo_storage_path: guardianDirect.photo_storage_path || null,
          guardian_registration_id: guardianDirect.id,
          guardian_qr_token: guardianDirect.qr_token,
          card_serial_number: guardianDirect.card_serial_number ?? null,
        },
        guardian: {
          ...guardianDirect,
          gender: linkedStudent?.gender || null,
          guardian_phone: guardianDirect.guardian_phone
            ? maskMobileForIdCard(guardianDirect.guardian_phone, linkedStudent?.gender)
            : null,
          mobile_number: guardianDirect.mobile_number
            ? maskMobileForIdCard(guardianDirect.mobile_number, linkedStudent?.gender)
            : null,
          photo_url: safeGPhoto,
          photo_storage_path: guardianDirect.photo_storage_path || null,
        },
      },
      200,
      headers
    );
  } catch (error) {
    console.error('Ticket lookup request failed:', error);
    return jsonResponse({ error: 'Unable to process ticket lookup.' }, 400, headers);
  }
});
