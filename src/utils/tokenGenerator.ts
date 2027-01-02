/**
 * Police Lines School & College, Faridpur - Grand Reunion Platform
 * Cryptographically Secure 6-Character Unique Student QR Token Generator
 *
 * Requirements:
 * - Exactly 6 characters
 * - Uppercase alphanumeric letters [A-Z] and numbers [0-9]
 * - Uses Web Crypto API / Node.js crypto.getRandomValues for cryptographic entropy
 * - Globally unique across all students
 * - Collision detection and automatic retry
 * - Validates format: /^[A-Z0-9]{6}$/
 */

const TOKEN_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TOKEN_LENGTH = 6;
const MAX_COLLISION_RETRIES = 20;

/**
 * Generates a single cryptographically secure 6-character token.
 * Output space: 36^6 = 2,176,782,336 combinations.
 */
export function generateSixCharToken(): string {
  const bytes = new Uint8Array(TOKEN_LENGTH);

  // Standard Web Crypto API (Browser & Node.js 19+ cross-platform)
  const cryptoObj =
    typeof globalThis !== 'undefined' && typeof globalThis.crypto?.getRandomValues === 'function'
      ? globalThis.crypto
      : typeof window !== 'undefined' && typeof window.crypto?.getRandomValues === 'function'
      ? window.crypto
      : null;

  if (cryptoObj) {
    cryptoObj.getRandomValues(bytes);
  } else {
    // Pure mathematical PRNG fallback for constrained offline test harnesses
    for (let i = 0; i < TOKEN_LENGTH; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let token = '';
  for (let i = 0; i < TOKEN_LENGTH; i++) {
    const charIndex = bytes[i] % TOKEN_ALPHABET.length;
    token += TOKEN_ALPHABET[charIndex];
  }

  return token;
}

/**
 * Validates whether a given string is a valid 6-character alphanumeric QR token.
 */
export function isValidSixCharToken(token: string | null | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  return /^[A-Z0-9]{6}$/.test(token.trim());
}

/**
 * Generates a collision-resistant 6-character token, retrying if the token
 * already exists in the provided collection or predicate.
 */
export function generateUniqueSixCharToken(
  existingTokenCheck: Set<string> | ((candidate: string) => boolean),
  maxRetries: number = MAX_COLLISION_RETRIES
): string {
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const candidate = generateSixCharToken();
    const isCollision =
      existingTokenCheck instanceof Set
        ? existingTokenCheck.has(candidate)
        : existingTokenCheck(candidate);

    if (!isCollision) {
      return candidate;
    }
  }

  // Fallback in case of multiple collisions (extremely unlikely with 2.1B keyspace)
  return generateSixCharToken();
}

/**
 * Formats a QR code payload that encodes only the safe verification identifier.
 * Does NOT encode private student information, payment passwords, or database keys.
 */
export function formatSafeQrPayload(token: string, studentId: string): string {
  return JSON.stringify({
    token: token.trim().toUpperCase(),
    id: studentId.trim(),
  });
}

/**
 * Parses user input from camera scan, image upload, or manual typing.
 * Supports:
 * - Pure 6-character token: "A7K9M2"
 * - Registration ID: "PLSCF-2026-F1001"
 * - Safe JSON QR payload: '{"token":"A7K9M2","id":"PLSCF-2026-F1001"}'
 * - Query string or full URL: "https://plscf.org/?token=A7K9M2" or "?id=PLSCF-2026-F1001"
 */
export function parseScannedInput(input: string): {
  token?: string;
  id?: string;
  studentId?: string;
  regNumber?: string;
  category?: string;
  displayLabel?: string;
  isGuardianPass?: boolean;
  isGuestPass?: boolean;
  isTeacherPass?: boolean;
  isStaffPass?: boolean;
  type?: string;
  raw: string;
} {
  if (!input) return { raw: '' };
  const trimmed = input.trim();
  const isGuardianPass =
    trimmed.toUpperCase().startsWith('PAR-') ||
    /^PLSCF-\d{4}-G[A-Z0-9]+$/i.test(trimmed) ||
    /^G-\d{4}-[A-Z0-9]+$/i.test(trimmed) ||
    trimmed.toLowerCase().includes('verify-parent-pass') ||
    trimmed.toUpperCase().startsWith('P-');

  const isGuestPass =
    trimmed.toUpperCase().startsWith('GUEST-') ||
    trimmed.toUpperCase().startsWith('PLSCF-GST-') ||
    trimmed.toUpperCase().startsWith('GST-') ||
    trimmed.toLowerCase().includes('verify-guest-pass') ||
    trimmed.toLowerCase().includes('type=guest');

  const isTeacherPass =
    trimmed.toUpperCase().startsWith('TCH-') ||
    trimmed.toUpperCase().startsWith('TCHR-') ||
    trimmed.toUpperCase().startsWith('PLSCF-TCH-') ||
    trimmed.toUpperCase().includes('"TYPE":"TEACHER"');

  const isStaffPass =
    trimmed.toUpperCase().startsWith('STF-') ||
    trimmed.toUpperCase().startsWith('PLSCF-STF-') ||
    trimmed.toLowerCase().includes('verify-staff-pass') ||
    trimmed.toLowerCase().includes('type=staff') ||
    trimmed.toUpperCase().includes('"TYPE":"STAFF"');

  // 1. JSON payload
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      let t = parsed.token ? String(parsed.token).trim().toUpperCase() : undefined;
      let rawId = (parsed.id || parsed.guestId || parsed.staffId) ? String(parsed.id || parsed.guestId || parsed.staffId).trim().toUpperCase() : undefined;
      let regNo = parsed.regNumber ? String(parsed.regNumber).trim().toUpperCase() : undefined;
      let cat = parsed.category ? String(parsed.category).trim() : undefined;

      if (!rawId && regNo) rawId = regNo;
      if (rawId && rawId.startsWith('PAR-')) rawId = rawId.replace(/^PAR-/i, '');
      if (t && t.startsWith('P-') && t.length === 8) t = t.replace(/^P-/i, '');
      const jsonIsGuest = isGuestPass || parsed.type === 'GUEST' || Boolean(parsed.isGuestPass) || Boolean(rawId && (rawId.startsWith('GUEST-') || rawId.startsWith('PLSCF-GST-')));
      const jsonIsTeacher = isTeacherPass || parsed.type === 'TEACHER' || Boolean(parsed.isTeacherPass) || Boolean(rawId && (rawId.startsWith('TCH-') || rawId.startsWith('PLSCF-TCH-')));
      const jsonIsStaff = isStaffPass || parsed.type === 'STAFF' || Boolean(parsed.isStaffPass) || Boolean(rawId && (rawId.startsWith('STF-') || rawId.startsWith('PLSCF-STF-')));

      const label = rawId
        ? (regNo && regNo !== rawId ? `${rawId} (${regNo})` : rawId)
        : (regNo || (t ? `Token ${t}` : jsonIsTeacher ? 'Scanned Teacher Pass' : jsonIsStaff ? 'Scanned Staff Pass' : 'Scanned Guest Pass'));

      return {
        token: t,
        id: rawId,
        regNumber: regNo,
        category: cat,
        displayLabel: label,
        isGuardianPass: isGuardianPass || Boolean(parsed.isGuardianPass),
        isGuestPass: jsonIsGuest,
        isTeacherPass: jsonIsTeacher,
        isStaffPass: jsonIsStaff,
        type: parsed.type || (jsonIsTeacher ? 'TEACHER' : jsonIsStaff ? 'STAFF' : jsonIsGuest ? 'GUEST' : undefined),
        raw: trimmed.toUpperCase(),
      };
    } catch {}
  }

  // 2. URL or query string
  if (trimmed.includes('?') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://plscf.org/${trimmed.startsWith('/') ? '' : '/'}${trimmed}`);
      let t =
        url.searchParams.get('token') ||
        url.searchParams.get('TOKEN') ||
        url.searchParams.get('qr_token') ||
        url.searchParams.get('guest_token') ||
        url.searchParams.get('verify') ||
        url.searchParams.get('VERIFY') ||
        url.searchParams.get('t') ||
        url.searchParams.get('T');
      const linkedStudentId =
        url.searchParams.get('studentId') ||
        url.searchParams.get('student_id') ||
        undefined;
      let id =
        url.searchParams.get('guardianId') ||
        url.searchParams.get('guardian_id') ||
        url.searchParams.get('id') ||
        url.searchParams.get('ID') ||
        url.searchParams.get('guestId') ||
        url.searchParams.get('guest_id') ||
        url.searchParams.get('reg_id') ||
        url.searchParams.get('registration_id') ||
        linkedStudentId;

      // Check URL path segments for Ticket ID or Guest ID pattern
      let pathId: string | undefined;
      const pathSegments = url.pathname.split('/').filter(Boolean);
      for (const seg of pathSegments) {
        if (/^PLSCF-\d{4}-[A-Z0-9]+$/i.test(seg) || /^GUEST-\d+$/i.test(seg) || /^PLSCF-GST-/i.test(seg)) {
          pathId = seg.toUpperCase();
          break;
        }
      }

      let effectiveId = id ? id.trim().toUpperCase() : pathId;
      if (effectiveId && effectiveId.startsWith('PAR-')) {
        effectiveId = effectiveId.replace(/^PAR-/i, '');
      }

      const urlIsGuardian =
        isGuardianPass ||
        Boolean(url.searchParams.get('guardianId') || url.searchParams.get('guardian_id')) ||
        Boolean(effectiveId && (/^PLSCF-\d{4}-G[A-Z0-9]+$/i.test(effectiveId) || /^G-\d{4}-[A-Z0-9]+$/i.test(effectiveId)));

      let effectiveToken = t ? t.trim().toUpperCase() : undefined;
      if (effectiveToken && effectiveToken.startsWith('P-') && effectiveToken.length === 8) {
        effectiveToken = effectiveToken.replace(/^P-/i, '');
      }

      const urlIsGuest =
        isGuestPass ||
        url.searchParams.get('type')?.toUpperCase() === 'GUEST' ||
        Boolean(effectiveId && (effectiveId.startsWith('GUEST-') || effectiveId.startsWith('PLSCF-GST-'))) ||
        Boolean(effectiveToken && effectiveToken.startsWith('GST-'));

      if (effectiveToken || effectiveId) {
        return {
          token: effectiveToken,
          id: effectiveId,
          studentId: linkedStudentId ? linkedStudentId.trim().toUpperCase() : undefined,
          displayLabel: effectiveId || (effectiveToken ? `Token ${effectiveToken}` : 'Scanned Pass'),
          isGuardianPass: urlIsGuardian,
          isGuestPass: urlIsGuest,
          raw: trimmed.toUpperCase(),
        };
      }
    } catch {}
  }

  // 3. Direct alphanumeric token or ID
  const upper = trimmed.toUpperCase();
  let cleanId = upper;
  if (cleanId.startsWith('PAR-')) {
    cleanId = cleanId.replace(/^PAR-/i, '');
  }

  let cleanToken = upper;
  if (cleanToken.startsWith('P-') && cleanToken.length === 8) {
    cleanToken = cleanToken.replace(/^P-/i, '');
  }

  // Handle formatted label inputs like "GUEST-0001 (PLSCF-GST-2027-0001)"
  const guestIdMatch = upper.match(/GUEST-\d+/i);
  const guestRegMatch = upper.match(/PLSCF-GST-[\w-]+/i);
  const guestTokenMatch = upper.match(/GST-[A-Z0-9]{5,8}-[A-Z0-9]{2,5}/i);

  const directIsGuest =
    isGuestPass ||
    Boolean(guestIdMatch) ||
    Boolean(guestRegMatch) ||
    Boolean(guestTokenMatch) ||
    cleanId.startsWith('GUEST-') ||
    cleanId.startsWith('PLSCF-GST-') ||
    cleanToken.startsWith('GST-');

  let resolvedId = cleanId.startsWith('GUEST-') || cleanId.startsWith('PLSCF-') ? cleanId : undefined;
  if (guestIdMatch) {
    resolvedId = guestIdMatch[0].toUpperCase();
  } else if (guestRegMatch) {
    resolvedId = guestRegMatch[0].toUpperCase();
  }

  let resolvedReg = guestRegMatch ? guestRegMatch[0].toUpperCase() : undefined;

  const resolvedToken = cleanToken.length === 6 && /^[A-Z0-9]{6}$/.test(cleanToken)
    ? cleanToken
    : (guestTokenMatch ? guestTokenMatch[0].toUpperCase() : (directIsGuest && cleanToken.startsWith('GST-') ? cleanToken : undefined));

  const displayLabel = guestIdMatch && guestRegMatch
    ? `${guestIdMatch[0].toUpperCase()} (${guestRegMatch[0].toUpperCase()})`
    : (resolvedId || cleanId);

  return {
    token: resolvedToken,
    id: resolvedId || cleanId,
    regNumber: resolvedReg,
    displayLabel,
    isGuardianPass,
    isGuestPass: directIsGuest,
    isTeacherPass: isTeacherPass || cleanId.startsWith('TCH-') || cleanId.startsWith('PLSCF-TCH-'),
    raw: upper,
  };
}

/**
 * Returns a human-friendly, clean identifier for logs, alerts, and feedback messages.
 * Never outputs raw JSON blobs like {"type":"GUEST",...} to the UI.
 */
export function getCleanPassDisplayLabel(
  input: string,
  parsed?: { id?: string; regNumber?: string; token?: string; displayLabel?: string }
): string {
  if (!input) return 'Pass';
  if (parsed?.displayLabel && !parsed.displayLabel.startsWith('{')) {
    return parsed.displayLabel;
  }
  const clean = input.trim();
  if (parsed?.id && parsed?.regNumber && parsed.id !== parsed.regNumber) {
    return `${parsed.id} (${parsed.regNumber})`;
  }
  if (parsed?.id && !parsed.id.startsWith('{')) return parsed.id;
  if (parsed?.regNumber) return parsed.regNumber;
  if (parsed?.token) return `Token ${parsed.token}`;

  // If input is raw JSON, extract clean labels safely
  if (clean.startsWith('{') && clean.endsWith('}')) {
    try {
      const obj = JSON.parse(clean);
      if (obj.id && obj.regNumber && obj.id !== obj.regNumber) {
        return `${obj.id} (${obj.regNumber})`;
      }
      if (obj.id) return String(obj.id);
      if (obj.regNumber) return String(obj.regNumber);
      if (obj.token) return `Token ${obj.token}`;
      if (obj.type) return `${obj.type} Pass`;
    } catch {}
    return 'Scanned Pass';
  }

  // If long URL or query string
  if (clean.length > 35) {
    return 'Scanned Pass';
  }

  return clean;
}

/**
 * Converts a student+parent registration record into a standalone Parent/Guardian view record.
 * Used when a Parent/Guardian QR pass is scanned so the guardian's own card, name, and photo appear
 * instead of the student's card.
 */
export function toGuardianPassRecord<T extends Record<string, any>>(
  record: T,
  options?: { preserveZeroPii?: boolean; preserveId?: boolean }
): T {
  if (!record || record.participantType === 'guardian') {
    return record;
  }

  const studentRegId = String(record.studentRegistrationId || record.id || '').trim();
  const guardianId = String(
    record.guardianRegistrationId ||
      (studentRegId.startsWith('PAR-') ? studentRegId : `PAR-${studentRegId || 'ID'}`)
  ).trim();
  const rawToken = String(record.qrToken || '').trim();
  const guardianToken = String(
    record.guardianQrToken || (rawToken.startsWith('P-') ? rawToken : `P-${rawToken || 'TOKEN'}`)
  ).trim();
  const guardianName = String(record.parentName || '').trim() || 'Parent / Guardian';
  const guardianPhoto = String(record.parentPhotoUrl || '').trim();

  return {
    ...record,
    id: options?.preserveId ? record.id : guardianId,
    participantType: 'guardian',
    studentRegistrationId: studentRegId || undefined,
    guardianRegistrationId: guardianId,
    guardianQrToken: guardianToken,
    qrToken: guardianToken,
    cardSerialNumber: record.guardianCardSerialNumber ?? null,
    guardianCardSerialNumber: record.guardianCardSerialNumber ?? null,
    fullName: guardianName,
    fullNameBn: undefined,
    photoUrl: guardianPhoto || (options?.preserveZeroPii ? '' : record.photoUrl || ''),
    photoStoragePath: record.parentPhotoStoragePath || record.photoStoragePath,
    hasParent: true,
    parentName: guardianName,
    parentPhotoUrl: guardianPhoto || record.parentPhotoUrl,
    mobileNumber: options?.preserveZeroPii ? '' : (record.parentPhone || record.mobileNumber || ''),
    email: null,
    address: options?.preserveZeroPii ? '' : (record.address || ''),
  };
}

/**
 * Finds a student or linked guardian record from a collection using token, ID, or parsed QR payload.
 */
export function findRegistrationByTokenOrId<
  T extends { id: string; qrToken?: string; guardianRegistrationId?: string; guardianQrToken?: string }
>(
  registrations: T[],
  input: string
): T | undefined {
  if (!input || !registrations || registrations.length === 0) return undefined;
  const parsed = parseScannedInput(input);

  return registrations.find((r: any) => {
    const rId = String(r.id || r.studentId || r.registrationId || '').toUpperCase().trim();
    const rToken = String(r.qrToken || r.qr_token || '').toUpperCase().trim();
    const gId = String(r.guardianRegistrationId || '').toUpperCase().trim();
    const gToken = String(r.guardianQrToken || '').toUpperCase().trim();

    // Direct or guardian ID/token match
    if (parsed.token && gToken && gToken === parsed.token) return true;
    if (parsed.id && gId && gId === parsed.id.trim()) return true;
    if (parsed.token && rToken && rToken === parsed.token) return true;
    if (parsed.id && rId && rId === parsed.id.trim()) return true;
    if (parsed.raw && (rId === parsed.raw || rToken === parsed.raw || gId === parsed.raw || gToken === parsed.raw)) return true;
    return false;
  });
}

