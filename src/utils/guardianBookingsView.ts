import { FoodDistributionRecord, GateEventRecord, RegistrationRecord } from '../types';
import { matchesCardSerialSearch } from './cardSerial';

export interface GuardianBookingRecord {
  id: string;
  registration_id?: string | null;
  student_registration_id: string;
  event_id?: string | null;
  year?: number | null;
  guardian_name: string;
  guardian_name_bn?: string | null;
  mobile_number?: string | null;
  guardian_phone?: string | null;
  relation?: string | null;
  guardian_relation?: string | null;
  guardian_age?: string | null;
  photo_url?: string | null;
  photo_storage_path?: string | null;
  qr_token?: string | null;
  card_serial_number?: number | null;
  registration_fee?: number | string | null;
  guardian_fee?: number | string | null;
  total_paid?: number | string | null;
  payment_status?: string | null;
  registration_approval_status?: string | null;
  transaction_id?: string | null;
  payment_method?: string | null;
  gateway_invoice_number?: string | null;
  gateway_provider?: string | null;
  registration_source?: string | null;
  manual_registration_id?: string | null;
  financial_approval_status?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  financial_approved_by?: string | null;
  financial_approved_at?: string | null;
  linked_student_name?: string | null;
  linked_student_category?: string | null;
  is_checked_in?: boolean | null;
  gate_status?: string | null;
  registered_at?: string | null;
}

export type GuardianGateStatus = 'ENTRY' | 'BACK' | 'NOT_ENTERED' | 'UNAVAILABLE';
export type GuardianMealStatus = 'TAKEN' | 'PENDING' | 'UNAVAILABLE';

/**
 * Resolve the guardian's display registration ID, falling back to `id` when `registration_id` is blank.
 */
export function resolveGuardianDisplayId(guardian: GuardianBookingRecord): string {
  const regId = typeof guardian.registration_id === 'string' ? guardian.registration_id.trim() : '';
  return regId || String(guardian.id || '').trim();
}

/**
 * Resolve the guardian's contact number, falling back to `guardian_phone` when `mobile_number` is blank.
 */
export function resolveGuardianContact(guardian: GuardianBookingRecord): string {
  const mob = typeof guardian.mobile_number === 'string' ? guardian.mobile_number.trim() : '';
  if (mob) return mob;
  const gPhone = typeof guardian.guardian_phone === 'string' ? guardian.guardian_phone.trim() : '';
  return gPhone;
}

/**
 * Resolve the guardian's relationship label, preferring a specific relation over generic 'Guardian'.
 */
export function resolveGuardianRelation(guardian: GuardianBookingRecord): string {
  const rel = typeof guardian.relation === 'string' ? guardian.relation.trim() : '';
  const gRel = typeof guardian.guardian_relation === 'string' ? guardian.guardian_relation.trim() : '';
  if (rel && rel.toLowerCase() !== 'guardian') return rel;
  if (gRel && gRel.toLowerCase() !== 'guardian') return gRel;
  return rel || gRel || 'Guardian';
}

const SUPABASE_PUBLIC_STORAGE_URL = 'https://hnthoszbkhvygoowtvau.supabase.co/storage/v1/object/public/student-photos';

/**
 * Resolve the guardian's photo URL, preferring `guardian.photo_url` and falling
 * back to the linked student's `parentPhotoUrl` when present.
 * Supports public Supabase storage paths, full HTTPS URLs, and base64 data URIs.
 */
export function resolveGuardianPhotoUrl(
  guardian: GuardianBookingRecord,
  student?: Pick<RegistrationRecord, 'parentPhotoUrl'> | null
): string {
  const gStorage = typeof guardian?.photo_storage_path === 'string' ? guardian.photo_storage_path.trim().replace(/^\/+/, '') : '';
  const gUrl = typeof guardian?.photo_url === 'string' ? guardian.photo_url.trim() : '';

  if (gUrl && (gUrl.startsWith('http://') || gUrl.startsWith('https://') || gUrl.startsWith('data:image/'))) {
    if (!gUrl.includes('via.placeholder.com')) return gUrl;
  }
  if (gStorage) {
    return `${SUPABASE_PUBLIC_STORAGE_URL}/${gStorage}`;
  }
  if (gUrl && !gUrl.includes('via.placeholder.com')) {
    const clean = gUrl.replace(/^\/+/, '');
    return `${SUPABASE_PUBLIC_STORAGE_URL}/${clean}`;
  }

  const fallbackUrl = typeof student?.parentPhotoUrl === 'string' ? student.parentPhotoUrl.trim() : '';
  const fallbackStorage = typeof (student as any)?.parentPhotoStoragePath === 'string'
    ? (student as any).parentPhotoStoragePath.trim().replace(/^\/+/, '')
    : '';

  if (fallbackUrl && (fallbackUrl.startsWith('http://') || fallbackUrl.startsWith('https://') || fallbackUrl.startsWith('data:image/'))) {
    if (!fallbackUrl.includes('via.placeholder.com')) return fallbackUrl;
  }
  if (fallbackStorage) {
    return `${SUPABASE_PUBLIC_STORAGE_URL}/${fallbackStorage}`;
  }
  if (fallbackUrl && !fallbackUrl.includes('via.placeholder.com')) {
    const clean = fallbackUrl.replace(/^\/+/, '');
    return `${SUPABASE_PUBLIC_STORAGE_URL}/${clean}`;
  }

  return '';
}

/**
 * App confirmation rules for guardian bookings:
 * - payment_status must be 'paid'
 * - registration_approval_status must not be 'pending' or 'rejected'
 * - year must match selectedYear (defaults to 2027 if omitted on row)
 */
export function isConfirmedGuardianBooking(
  guardian: GuardianBookingRecord,
  selectedYear?: number
): boolean {
  if (!guardian || !String(guardian.id || '').trim()) return false;
  if (selectedYear !== undefined && Number(guardian.year ?? 2027) !== selectedYear) {
    return false;
  }
  const paymentStatus = String(guardian.payment_status ?? '').trim().toLowerCase();
  if (paymentStatus !== 'paid') return false;

  const approvalStatus = String(guardian.registration_approval_status ?? 'approved')
    .trim()
    .toLowerCase();
  if (approvalStatus === 'pending' || approvalStatus === 'rejected') {
    return false;
  }
  return true;
}

/**
 * Count unique confirmed guardian bookings for the selected event year.
 * Deduplicates by unique guardian record `id` so retries or joined rows never inflate the total.
 */
export function countConfirmedGuardianBookings(
  guardians: GuardianBookingRecord[],
  selectedYear: number
): number {
  const uniqueIds = new Set<string>();
  for (const g of guardians) {
    if (!isConfirmedGuardianBooking(g, selectedYear)) continue;
    const key = String(g.id).trim().toUpperCase();
    if (key) uniqueIds.add(key);
  }
  return uniqueIds.size;
}

/**
 * Group guardians by their verified `student_registration_id` foreign key for the selected event year.
 * Deduplicates each guardian by unique record `id`.
 */
export function groupGuardiansByStudent(
  guardians: GuardianBookingRecord[],
  selectedYear: number
): Map<string, GuardianBookingRecord[]> {
  const grouped = new Map<string, GuardianBookingRecord[]>();
  const seenGuardianIds = new Set<string>();

  for (const g of guardians) {
    if (!g || !String(g.id || '').trim()) continue;
    if (Number(g.year ?? 2027) !== selectedYear) continue;

    const studentFk = String(g.student_registration_id || '').trim().toUpperCase();
    if (!studentFk) continue;

    const gKey = String(g.id).trim().toUpperCase();
    if (seenGuardianIds.has(gKey)) continue;
    seenGuardianIds.add(gKey);

    const bucket = grouped.get(studentFk);
    if (bucket) {
      bucket.push(g);
    } else {
      grouped.set(studentFk, [g]);
    }
  }

  return grouped;
}

/**
 * Check whether a guardian's tracking ID matches an activity row's `registrationId`.
 */
function matchesGuardianActivityId(guardian: GuardianBookingRecord, activityRegId?: string | null): boolean {
  const target = String(activityRegId || '').trim().toUpperCase();
  if (!target) return false;
  const primaryId = String(guardian.id || '').trim().toUpperCase();
  const displayRegId = String(guardian.registration_id || '').trim().toUpperCase();
  return target === primaryId || (Boolean(displayRegId) && target === displayRegId);
}

/**
 * Resolve guardian gate status using the guardian's own identity from `gate_events`
 * or the guardian row's `gate_status` / `is_checked_in` fields.
 */
export function getGuardianGateStatus(
  guardian: GuardianBookingRecord,
  gateEvents: GateEventRecord[]
): GuardianGateStatus {
  const matchingEvents = gateEvents.filter(
    (e) => e.status === 'APPROVED' && matchesGuardianActivityId(guardian, e.registrationId)
  );
  if (matchingEvents.length > 0) {
    const latest = matchingEvents[0].eventType;
    if (latest === 'ENTRY') return 'ENTRY';
    if (latest === 'BACK' || latest === 'EXIT') return 'BACK';
  }

  const rawStatus = String(guardian.gate_status ?? '').trim().toUpperCase();
  if (rawStatus === 'ENTRY') return 'ENTRY';
  if (rawStatus === 'BACK' || rawStatus === 'EXIT') return 'BACK';
  if (rawStatus === 'NOT_ENTERED') return 'NOT_ENTERED';
  if (guardian.is_checked_in === true) return 'ENTRY';
  if (guardian.is_checked_in === false) return 'NOT_ENTERED';

  return 'UNAVAILABLE';
}

/**
 * Resolve guardian meal usage (breakfast / lunch / dinner) from `food_distributions`
 * using the guardian's own identity.
 */
export function getGuardianMealStatus(
  guardian: GuardianBookingRecord,
  mealType: 'breakfast' | 'lunch' | 'dinner',
  foodDistributions: FoodDistributionRecord[],
  isTrackingAvailable: boolean = true
): GuardianMealStatus {
  const collected = foodDistributions.some(
    (d) =>
      matchesGuardianActivityId(guardian, d.registrationId) &&
      d.mealType === mealType &&
      d.status === 'COLLECTED'
  );
  if (collected) return 'TAKEN';
  if (!isTrackingAvailable) return 'UNAVAILABLE';
  return 'PENDING';
}

/**
 * Match a student row against searchTerm, including any of their linked guardians'
 * name, registration ID, or contact number so guardians remain grouped with their student.
 */
export function matchesStudentOrGuardianSearch(
  reg: RegistrationRecord,
  linkedGuardians: GuardianBookingRecord[],
  searchTerm: string
): boolean {
  const q = searchTerm.trim().toLowerCase();
  if (!q) return true;

  const studentMatch =
    reg.fullName.toLowerCase().includes(q) ||
    reg.id.toLowerCase().includes(q) ||
    (reg.transactionId || '').toLowerCase().includes(q) ||
    (reg.gatewayInvoiceNumber || '').toLowerCase().includes(q) ||
    (reg.qrToken || '').toLowerCase().includes(q) ||
    (reg.mobileNumber || '').includes(searchTerm.trim()) ||
    Boolean(reg.email?.toLowerCase().includes(q)) ||
    (reg.batchName || '').toLowerCase().includes(q) ||
    matchesCardSerialSearch(reg.cardSerialNumber, searchTerm) ||
    matchesCardSerialSearch(reg.guardianCardSerialNumber, searchTerm);

  if (studentMatch) return true;

  return linkedGuardians.some((g) => {
    const gName = (g.guardian_name || '').toLowerCase();
    const gId = resolveGuardianDisplayId(g).toLowerCase();
    const gAltId = (g.id || '').toLowerCase();
    const gContact = resolveGuardianContact(g);
    const gRel = resolveGuardianRelation(g).toLowerCase();
    return (
      gName.includes(q) ||
      gId.includes(q) ||
      gAltId.includes(q) ||
      gContact.includes(searchTerm.trim()) ||
      gRel.includes(q) ||
      matchesCardSerialSearch(g.card_serial_number, searchTerm)
    );
  });
}

/**
 * Merge promoted `guardian_registrations_2027` rows with pending/unpromoted Venue Desk
 * manual Guardian records (`category === 'guardian'`) without duplicating records that
 * already share the same `manual_registration_id` or `id`.
 */
export function mergeManualPendingGuardiansForAllBookings(
  guardians: GuardianBookingRecord[],
  manualRegistrations: RegistrationRecord[],
  studentsById?: Map<string, RegistrationRecord>
): GuardianBookingRecord[] {
  const merged = new Map<string, GuardianBookingRecord>();
  const coveredManualIds = new Set<string>();

  for (const g of guardians) {
    if (!g || !String(g.id || '').trim()) continue;
    merged.set(String(g.id).trim().toUpperCase(), g);
    if (g.manual_registration_id) {
      coveredManualIds.add(String(g.manual_registration_id).trim().toUpperCase());
    }
  }

  for (const m of manualRegistrations) {
    const cat = String(m.registrationCategory || m.category || '').toLowerCase();
    if (cat !== 'guardian') continue;
    if (String(m.registrationApprovalStatus || 'pending').toLowerCase() === 'rejected') continue;
    const mKey = String(m.id || '').trim().toUpperCase();
    if (!mKey || coveredManualIds.has(mKey)) continue;
    if (m.linkedGuardianId && merged.has(String(m.linkedGuardianId).trim().toUpperCase())) continue;

    const studentKey = String(m.linkedStudentRegId || '').trim().toUpperCase();
    const linkedStudent = studentKey && studentsById ? studentsById.get(studentKey) : undefined;
    const displayId = m.linkedGuardianId || m.id;

    merged.set(displayId.toUpperCase(), {
      id: displayId,
      registration_id: displayId,
      student_registration_id: m.linkedStudentRegId || '',
      event_id: 'PLSCF-2027',
      year: m.year ?? 2027,
      guardian_name: m.parentName || m.fullName,
      guardian_name_bn: m.fullNameBn || null,
      mobile_number: m.mobileNumber,
      guardian_phone: m.parentPhone || m.mobileNumber,
      relation: m.parentRelation || 'Guardian',
      guardian_relation: m.parentRelation || 'Guardian',
      guardian_age: m.parentAge ? String(m.parentAge) : null,
      photo_url: m.parentPhotoUrl || m.photoUrl || null,
      photo_storage_path: m.parentPhotoStoragePath || m.photoStoragePath || null,
      qr_token: m.qrToken,
      card_serial_number: m.guardianCardSerialNumber ?? m.cardSerialNumber ?? null,
      registration_fee: m.financialAmount || m.registrationFee || 0,
      guardian_fee: m.financialAmount || m.parentFee || m.registrationFee || 0,
      total_paid: m.totalPaid || 0,
      payment_status: m.paymentStatus || 'pending',
      registration_approval_status: m.registrationApprovalStatus || 'pending',
      financial_approval_status: m.financialApprovalStatus || 'pending',
      transaction_id: m.financialReference || m.transactionId || null,
      payment_method: m.paymentMethod,
      gateway_invoice_number: m.gatewayInvoiceNumber || null,
      gateway_provider: m.gatewayProvider || null,
      registration_source: 'manual_venue',
      manual_registration_id: m.id,
      linked_student_name: m.linkedStudentName || linkedStudent?.fullName || null,
      linked_student_category: m.linkedStudentCategory || linkedStudent?.category || null,
      is_checked_in: Boolean(m.isCheckedIn),
      gate_status: m.gateStatus || 'NOT_ENTERED',
      registered_at: m.registeredAt,
    });
  }

  return Array.from(merged.values());
}
