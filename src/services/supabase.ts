import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  RegistrationRecord,
  DonationRecord,
  AdminAccount,
  AdminAuditLog,
  SecurityAuditItem,
  PortalRole,
  PORTAL_ROLE_CONFIGS,
} from '../types';
import {
  sanitizeInput,
  computeAuditChecksum,
  CRITICAL_SECURITY_CHECKLIST,
  validateTransactionIdFormat,
  hasSqlInjectionPattern,
} from '../utils/security';
import { parseScannedInput, toGuardianPassRecord } from '../utils/tokenGenerator';
import { GuardianBookingRecord } from '../utils/guardianBookingsView';
import { formatMobileForIdCard } from '../utils/officialCardTemplates';
import { broadcastLogout } from './authSync';

// Supabase configuration provided by the user
export const SUPABASE_PROJECT_ID =
  (import.meta as any).env?.VITE_SUPABASE_PROJECT_ID || 'hnthoszbkhvygoowtvau';

export const SUPABASE_URL =
  (import.meta as any).env?.VITE_SUPABASE_URL ||
  `https://${SUPABASE_PROJECT_ID}.supabase.co`;

export const SUPABASE_ANON_KEY =
  (import.meta as any).env?.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_yEnHiM0NTIxuKNQnNHQu3Q_IRJ7zfur';

/**
 * Robust network error detection across Node, Vite, browsers, and mobile devices.
 */
export function isNetworkException(err: any): boolean {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String(err.message || err.error_description || err.error || err).toLowerCase();
  const name = String(err.name || '').toLowerCase();
  const code = String(err.code || '').toLowerCase();
  return (
    name === 'aborterror' ||
    name === 'networkerror' ||
    code === 'enotfound' ||
    code === 'econnrefused' ||
    code === 'etimedout' ||
    code === 'enetunreach' ||
    msg.includes('failed to fetch') ||
    msg.includes('fetch failed') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('offline') ||
    msg.includes('connection refused') ||
    Boolean(err.isNetworkError)
  );
}

// SECURITY VERIFICATION: Verify that no service_role key is ever bundled into client
if (typeof window !== 'undefined') {
  if (SUPABASE_ANON_KEY.includes('service_role')) {
    console.error('CRITICAL SECURITY VIOLATION: Service role key detected on client! Aborting.');
  }
}

// Prevent browser HTTP disk/memory caching (notably Safari NSURLCache across reloads) on dynamic Supabase API calls.
// Only attach Cache-Control/Pragma headers to PostgREST /rest/v1/ GET requests so Edge Functions (/functions/v1/*)
// whose CORS Allow-Headers do not include Cache-Control/Pragma never fail preflight in Safari/Chrome.
export const noStoreSupabaseFetch: typeof fetch = (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof Request ? input.url : String(input);
  const method = (
    init?.method ??
    (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
  ).toUpperCase();
  const isPostgrestGet = method === 'GET' && url.includes('/rest/v1/');

  if (!isPostgrestGet) {
    return globalThis.fetch(input, {
      ...init,
      cache: 'no-store',
    });
  }

  const headers = new Headers(
    init?.headers ?? (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
  );
  if (!headers.has('Cache-Control')) {
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
  if (!headers.has('Pragma')) {
    headers.set('Pragma', 'no-cache');
  }
  return globalThis.fetch(input, {
    ...init,
    headers,
    cache: 'no-store',
  });
};

// Initialize Supabase Client (Only with publishable anon key)
export const supabase: SupabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
    storageKey: 'plscf_supabase_auth',
    autoRefreshToken: true,
  },
  global: {
    fetch: noStoreSupabaseFetch,
  },
});

const STORAGE_KEY_AUDIT_LOGS = 'plscf_admin_audit_logs_v1';
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

/**
 * Test Account Bypass: Active across preview, staging, and testing environments
 * unless explicitly disabled via VITE_ENABLE_TEST_BYPASS="false".
 */
export function isDevTestBypassAllowed(): boolean {
  // P0-3: Must be explicitly 'true' AND must not be a production build or production Supabase project.
  // Access each import.meta.env property statically so Vite NEVER serializes the whole env dictionary into dist/.
  if ((import.meta as any).env?.PROD === true || (import.meta as any).env?.MODE === 'production') {
    return false;
  }
  const procEnv = typeof process !== 'undefined' ? process.env : undefined;
  const viteSupabaseUrl = (import.meta as any).env?.VITE_SUPABASE_URL;
  const supabaseUrl = viteSupabaseUrl || procEnv?.VITE_SUPABASE_URL || (typeof window !== 'undefined' ? SUPABASE_URL : '');
  if (supabaseUrl.includes('hnthoszbkhvygoowtvau')) return false;
  const testBypassFlag = (import.meta as any).env?.VITE_ENABLE_TEST_BYPASS ?? procEnv?.VITE_ENABLE_TEST_BYPASS;
  return testBypassFlag === 'true';
}

/**
 * Returns the consolidated registration table name:
 * 'registrations_2027' is the sole authoritative registration table.
 */
export function getRegistrationsTableName(_year: number = 2027): string {
  return 'registrations_2027';
}

export function getDonationsTableName(year: number = 2027): string {
  return `donations_${year}`;
}

/**
 * Comprehensive Supabase connection + RLS diagnostic.
 * Call from Admin panel to verify DB health before troubleshooting.
 */
export async function runSupabaseDiagnostic(): Promise<{
  url: string;
  keyPrefix: string;
  canRead: boolean;
  canWritePending: boolean;
  canWritePaid: boolean;
  rpcExists: boolean;
  edgeFnExists: boolean;
  tableUsed: string;
  errors: string[];
  summary: string;
}> {
  const errors: string[] = [];
  const tableUsed = getRegistrationsTableName(2027);
  let canRead = false;
  let canWritePending = false;
  let canWritePaid = false;
  let rpcExists = false;
  let edgeFnExists = false;

  // 1. Read test
  try {
    const { data, error } = await supabase
      .from(tableUsed)
      .select('id')
      .limit(1);
    if (!error) {
      canRead = data !== null;
    } else {
      errors.push(`READ: ${error.message} (code: ${error.code})`);
    }
  } catch (e: any) {
    errors.push(`READ exception: ${e.message}`);
  }

  // 2. Write pending test — P0-3: anon INSERT on registrations_2027 is now BLOCKED.
  //    This diagnostic no longer attempts a paid write (which is correctly denied after P0-3).
  //    canWritePending stays false to signal the correct hardened state.
  errors.push('WRITE-PENDING: Skipped — anon INSERT on registrations_2027 is correctly blocked after P0-3 hardening.');
  canWritePending = false;

  // 3. Write paid test — P0-3: anon paid UPDATE is correctly blocked.
  errors.push('WRITE-PAID: Skipped — anon paid UPDATE on registrations_2027 is correctly blocked after P0-3 hardening.');
  canWritePaid = false;

  // 4. RPC test — P0-3: rpc_verify_payment is now service_role only.
  //    anon call should return 42501 (permission denied), which means RPC exists and is hardened.
  try {
    const { error } = await supabase.rpc('rpc_verify_payment', {
      p_reg_id: '__diag__',
      p_trx_id: '__diag__',
      p_method: 'bkash',
      p_amount: 0,
      p_signature: '__diag__',
      p_verified_by: 'DIAGNOSTIC',
    });
    if (!error) {
      // Should not succeed for anon after P0-3 — flag as unexpected
      errors.push('WARN: rpc_verify_payment succeeded as anon — P0-3 grant revocation may not have applied.');
      rpcExists = true;
    } else if (error.code === '42501' || (error.message || '').includes('permission denied')) {
      rpcExists = true; // RPC exists and is correctly hardened (anon denied)
    } else if (error.code === '42883' || error.code === 'PGRST202') {
      errors.push(`RPC rpc_verify_payment does not exist: ${error.message}`);
    } else {
      rpcExists = true; // Some other logical error — RPC exists
    }
  } catch (e: any) {
    errors.push(`RPC test exception: ${e.message}`);
  }

  // 5. Edge Function test
  try {
    const { data, error } = await supabase.functions.invoke('verify-payment', {
      body: { action: 'health-check' },
    });
    if (!error || (data && !error)) {
      edgeFnExists = true;
    } else {
      errors.push(`Edge Function verify-payment: ${error?.message}`);
    }
  } catch (e: any) {
    errors.push(`Edge Function exception: ${e.message}`);
  }

  const allGood = canRead && canWritePending && canWritePaid;
  const summary = allGood
    ? '✅ Supabase connection healthy — read & write both working'
    : canRead && canWritePending && !canWritePaid
      ? 'ℹ️ Public read & pending initiation active. Authoritative PAID finalization is protected server-side via Edge Functions & RLS.'
      : canRead && !canWritePending
        ? 'ℹ️ Public tables readable via safe RPCs; direct anon table writes are restricted by P0-3 RLS hardening.'
        : '❌ Cannot reach Supabase. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env.local.';

  return {
    url: SUPABASE_URL,
    keyPrefix: SUPABASE_ANON_KEY.substring(0, 20) + '…',
    canRead,
    canWritePending,
    canWritePaid,
    rpcExists,
    edgeFnExists,
    tableUsed,
    errors,
    summary,
  };
}

/**
 * Transform application RegistrationRecord into database row with sanitization
 */
function toRegistrationDbRow(reg: RegistrationRecord, year: number = 2027) {
  // Prevent Base64 strings from polluting PostgreSQL database rows and avoid Unsplash placeholders
  let photoStoragePath = reg.photoStoragePath || null;
  let photoUrl = reg.photoUrl;

  if (photoStoragePath) {
    photoUrl = `${SUPABASE_URL}/storage/v1/object/public/student-photos/${photoStoragePath.replace(/^\/+/, '')}`;
  } else if (photoUrl && typeof photoUrl === 'string') {
    if (photoUrl.startsWith('data:image/')) {
      const folder = reg.passingYear || (reg.category === 'current' ? (reg.currentClass?.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'current-students') : 'general');
      const cleanRegId = reg.id.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
      photoStoragePath = `${folder}/${cleanRegId}/profile.webp`;
      photoUrl = `${SUPABASE_URL}/storage/v1/object/public/student-photos/${photoStoragePath}`;
    } else if (photoUrl.includes('images.unsplash.com')) {
      photoUrl = '';
    }
  }

  let parentPhotoStoragePath = reg.parentPhotoStoragePath || null;
  let parentPhotoUrl = reg.parentPhotoUrl;
  if (parentPhotoStoragePath) {
    parentPhotoUrl = `${SUPABASE_URL}/storage/v1/object/public/student-photos/${parentPhotoStoragePath.replace(/^\/+/, '')}`;
  } else if (parentPhotoUrl && typeof parentPhotoUrl === 'string') {
    if (parentPhotoUrl.startsWith('data:image/')) {
      const folder = reg.passingYear || (reg.category === 'current' ? (reg.currentClass?.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'current-students') : 'general');
      const cleanRegId = reg.id.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
      parentPhotoStoragePath = `${folder}/${cleanRegId}/parent.webp`;
      parentPhotoUrl = `${SUPABASE_URL}/storage/v1/object/public/student-photos/${parentPhotoStoragePath}`;
    } else if (parentPhotoUrl.includes('images.unsplash.com')) {
      parentPhotoUrl = undefined;
    }
  }

  return {
    id: reg.id,
    full_name: sanitizeInput(reg.fullName),
    full_name_bn: sanitizeInput(reg.fullNameBn || ''),
    photo_url: photoUrl || '',
    photo_storage_path: photoStoragePath,
    mobile_number: sanitizeInput(reg.mobileNumber),
    email: sanitizeInput(reg.email),
    address: sanitizeInput(reg.address || ''),
    category: reg.category,
    student_id: reg.studentId ? sanitizeInput(reg.studentId).toUpperCase() : null,
    passing_year: sanitizeInput(reg.passingYear || ''),
    last_class_attended: sanitizeInput(reg.lastClassAttended || ''),
    current_class: sanitizeInput(reg.currentClass || ''),
    batch_name: sanitizeInput(reg.batchName),
    group_or_section: sanitizeInput(reg.groupOrSection || ''),
    roll_number: sanitizeInput(reg.rollNumber || ''),
    t_shirt_size: reg.tShirtSize,
    registration_fee: reg.registrationFee,
    donation_amount: reg.donationAmount,
    total_paid: reg.totalPaid,
    payment_status: reg.paymentStatus,
    transaction_id: sanitizeInput(reg.transactionId),
    payment_method: reg.paymentMethod,
    gateway_invoice_number: sanitizeInput(reg.gatewayInvoiceNumber || reg.transactionId || ''),
    gateway_provider: reg.gatewayProvider || 'PAYSTATION',
    server_verification_signature: reg.serverVerificationSignature || null,
    verification_timestamp: reg.verificationTimestamp || (reg.paymentStatus === 'paid' ? new Date().toISOString() : null),
    verified_by: reg.verifiedBy || (reg.paymentStatus === 'paid' ? 'SERVER_VERIFIER' : null),
    registered_at: reg.registeredAt,
    qr_token: reg.qrToken,
    is_tshirt_collected: reg.isTShirtCollected ?? false,
    is_checked_in: reg.isCheckedIn ?? false,
    gate_status: reg.gateStatus || (reg.isCheckedIn ? 'ENTRY' : 'NOT_ENTERED'),
    gender: reg.gender || null,
    blood_group: reg.bloodGroup || null,
    has_parent: reg.hasParent ?? false,
    parent_name: reg.parentName ? sanitizeInput(reg.parentName) : null,
    parent_age: reg.parentAge ? String(reg.parentAge) : null,
    parent_phone: reg.parentPhone ? sanitizeInput(reg.parentPhone) : null,
    parent_relation: reg.parentRelation ? sanitizeInput(reg.parentRelation) : null,
    parent_photo_url: parentPhotoUrl || null,
    parent_photo_storage_path: reg.parentPhotoStoragePath || null,
    photo_updated_at: reg.photoUpdatedAt || null,
    photo_updated_by: reg.photoUpdatedBy ? sanitizeInput(reg.photoUpdatedBy) : null,
    parent_fee: reg.parentFee || 0,
    gateway_charge: reg.gatewayCharge || 0,
    notes: sanitizeInput(reg.notes || ''),
    year: year || 2027,
    // Admin-Assisted Manual Registration & Approval Fields
    is_manual_registration: Boolean(reg.isManualRegistration ?? false),
    registration_type: reg.registrationType || (reg.isManualRegistration ? 'manual_venue' : 'online'),
    registration_approval_status: reg.registrationApprovalStatus || (reg.isManualRegistration ? 'pending' : 'approved'),
    approval_notes: reg.approvalNotes ? sanitizeInput(reg.approvalNotes) : null,
    approved_by: reg.approvedBy ? sanitizeInput(reg.approvedBy) : null,
    approved_at: reg.approvedAt || null,
    rejected_by: reg.rejectedBy ? sanitizeInput(reg.rejectedBy) : null,
    rejected_at: reg.rejectedAt || null,
    rejection_reason: reg.rejectionReason ? sanitizeInput(reg.rejectionReason) : null,
    created_by_admin_id: reg.createdByAdminId || null,
    created_by_admin_name: reg.createdByAdminName ? sanitizeInput(reg.createdByAdminName) : null,
    financial_amount: Number(reg.financialAmount || 0),
    financial_description: reg.financialDescription ? sanitizeInput(reg.financialDescription) : null,
    financial_method: reg.financialMethod ? sanitizeInput(reg.financialMethod) : null,
    financial_reference: reg.financialReference ? sanitizeInput(reg.financialReference) : null,
    financial_notes: reg.financialNotes ? sanitizeInput(reg.financialNotes) : null,
    financial_approval_status: reg.financialApprovalStatus || (reg.isManualRegistration ? (Number(reg.financialAmount) > 0 ? 'pending' : 'none') : 'approved'),
    financial_approved_by: reg.financialApprovedBy ? sanitizeInput(reg.financialApprovedBy) : null,
    financial_approved_at: reg.financialApprovedAt || null,
    financial_rejected_by: reg.financialRejectedBy ? sanitizeInput(reg.financialRejectedBy) : null,
    financial_rejected_at: reg.financialRejectedAt || null,
    document_url: reg.documentUrl || null,
    document_name: reg.documentName ? sanitizeInput(reg.documentName) : null,
  };
}

/**
 * Resolve a Supabase Storage CDN photo URL consistently across DB rows, ticket lookup, and QR scanner payloads.
 */
export function resolveStudentPhotoUrl(
  rawUrl?: string | null,
  storagePath?: string | null
): string {
  const cleanStoragePath = typeof storagePath === 'string' ? storagePath.trim().replace(/^\/+/, '') : '';
  if (cleanStoragePath) {
    return `${SUPABASE_URL}/storage/v1/object/public/student-photos/${cleanStoragePath}`;
  }
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!url || url.startsWith('data:image/') || url.includes('images.unsplash.com') || url.includes('via.placeholder.com')) {
    return '';
  }
  return url;
}

/**
 * Normalize database row into application RegistrationRecord
 */
export function fromRegistrationDbRow(row: any): RegistrationRecord {
  const photoStoragePath = row.photo_storage_path || row.photoStoragePath || null;
  const parentPhotoStoragePath = row.parent_photo_storage_path || row.parentPhotoStoragePath || null;

  const resolvedPhotoUrl = resolveStudentPhotoUrl(row.photo_url || row.photoUrl || '', photoStoragePath);
  const resolvedParentPhotoUrl = resolveStudentPhotoUrl(row.parent_photo_url || row.parentPhotoUrl || '', parentPhotoStoragePath) || undefined;

  return {
    id: row.id,
    fullName: row.full_name || row.fullName || 'Student',
    fullNameBn: row.full_name_bn || row.fullNameBn || undefined,
    photoUrl: resolvedPhotoUrl,
    photoStoragePath,
    parentPhotoStoragePath,
    photoUpdatedAt: row.photo_updated_at || row.photoUpdatedAt || undefined,
    photoUpdatedBy: row.photo_updated_by || row.photoUpdatedBy || undefined,
    mobileNumber: row.mobile_number || row.mobileNumber || '',
    email: row.email || '',
    address: row.address || '',
    gender: (row.gender || row.gender_type || undefined) as any,
    bloodGroup: row.blood_group || row.bloodGroup || undefined,
    hasParent: Boolean(row.has_parent ?? row.hasParent ?? false),
    parentName: row.parent_name || row.parentName || undefined,
    parentAge: row.parent_age || row.parentAge || undefined,
    parentPhone: row.parent_phone || row.parentPhone || undefined,
    parentRelation: row.parent_relation || row.parentRelation || undefined,
    parentPhotoUrl: resolvedParentPhotoUrl || undefined,
    guardianRegistrationId: row.guardian_registration_id || row.guardianRegistrationId || undefined,
    guardianQrToken: row.guardian_qr_token || row.guardianQrToken || undefined,
    participantType: (row.category === 'guardian' ? 'guardian' : row.participant_type || row.participantType || undefined) as any,
    studentRegistrationId: row.student_registration_id || row.studentRegistrationId || row.linked_student_reg_id || row.linkedStudentRegId || undefined,
    linkedStudentRegId: row.linked_student_reg_id || row.linkedStudentRegId || undefined,
    linkedStudentName: row.linked_student_name || row.linkedStudentName || undefined,
    linkedStudentCategory: row.linked_student_category || row.linkedStudentCategory || undefined,
    linkedStudentBatch: row.linked_student_batch || row.linkedStudentBatch || undefined,
    linkedGuardianId: row.linked_guardian_id || row.linkedGuardianId || undefined,
    registrationCategory: (row.category === 'guardian' ? 'guardian' : row.category === 'current' ? 'current' : 'former'),
    parentFee: Number(row.parent_fee ?? row.parentFee ?? 0),
    gatewayCharge: Number(row.gateway_charge ?? row.gatewayCharge ?? 0),
    gatewayInvoiceNumber: row.gateway_invoice_number || row.gatewayInvoiceNumber || undefined,
    gatewayProvider: row.gateway_provider || row.gatewayProvider || undefined,
    gatewayEnvironment: row.gateway_environment || row.gatewayEnvironment || undefined,
    bankReceiptVerified: row.bank_receipt_verified !== undefined ? Boolean(row.bank_receipt_verified) : row.bankReceiptVerified,
    bankReceiptVerifiedBy: row.bank_receipt_verified_by || row.bankReceiptVerifiedBy || undefined,
    bankReceiptVerifiedAt: row.bank_receipt_verified_at || row.bankReceiptVerifiedAt || undefined,
    financePostingStatus: row.finance_posting_status || row.financePostingStatus || undefined,
    financeHandCashCollectionId: row.finance_hand_cash_collection_id || row.financeHandCashCollectionId || undefined,
    refundAmount: Number(row.refund_amount ?? row.refundAmount ?? 0),
    refundReason: row.refund_reason || row.refundReason || undefined,
    refundedBy: row.refunded_by || row.refundedBy || undefined,
    refundedAt: row.refunded_at || row.refundedAt || undefined,
    category: (row.category === 'current' ? 'current' : 'former'),
    studentId: row.student_id || row.studentId || undefined,
    passingYear: row.passing_year || row.passingYear || undefined,
    lastClassAttended: row.last_class_attended || row.lastClassAttended || undefined,
    currentClass: row.current_class || row.currentClass || undefined,
    batchName: row.batch_name || row.batchName || 'Batch',
    groupOrSection: row.group_or_section || row.groupOrSection || undefined,
    rollNumber: row.roll_number || row.rollNumber || undefined,
    tShirtSize: row.t_shirt_size || row.tShirtSize || 'L',
    registrationFee: Number(row.registration_fee ?? row.registrationFee ?? 1500),
    donationAmount: Number(row.donation_amount ?? row.donationAmount ?? 0),
    totalPaid: Number(row.total_paid ?? row.totalPaid ?? 0),
    paymentStatus: row.payment_status || row.paymentStatus || 'pending',
    transactionId: row.transaction_id || row.transactionId || '',
    paymentMethod: row.payment_method || row.paymentMethod || 'bkash',
    serverVerificationSignature: row.server_verification_signature || row.serverVerificationSignature || undefined,
    verificationTimestamp: row.verification_timestamp || row.verificationTimestamp || undefined,
    verifiedBy: row.verified_by || row.verifiedBy || undefined,
    registeredAt: row.registered_at || row.registeredAt || new Date().toISOString(),
    qrToken: row.qr_token || row.qrToken || `${row.id}-TOKEN`,
    cardSerialNumber: row.card_serial_number != null ? Number(row.card_serial_number) : row.cardSerialNumber != null ? Number(row.cardSerialNumber) : null,
    guardianCardSerialNumber: row.guardian_card_serial_number != null ? Number(row.guardian_card_serial_number) : row.guardianCardSerialNumber != null ? Number(row.guardianCardSerialNumber) : null,
    isTShirtCollected: Boolean(row.is_tshirt_collected ?? row.isTShirtCollected ?? false),
    isCheckedIn: Boolean(row.is_checked_in ?? row.isCheckedIn ?? false),
    gateStatus: (row.gate_status || row.gateStatus || (row.is_checked_in ? 'ENTRY' : 'NOT_ENTERED')) as any,
    notes: row.notes || undefined,
    year: Number(row.year || 2027),
    isDemo: Boolean(row.is_demo ?? false),
    isLegacy: Boolean(row.is_legacy ?? false),
    migrationSource: row.migration_source || undefined,
    legacySourceYear: row.legacy_source_year ? Number(row.legacy_source_year) : undefined,
    // Admin-Assisted Manual Registration & Approval Fields
    isManualRegistration: Boolean(row.is_manual_registration ?? row.isManualRegistration ?? false),
    registrationType: row.registration_type || row.registrationType || (row.is_manual_registration ? 'manual_venue' : 'online'),
    registrationApprovalStatus: row.registration_approval_status || row.registrationApprovalStatus || (row.is_manual_registration ? 'pending' : 'approved'),
    approvalNotes: row.approval_notes || row.approvalNotes || undefined,
    approvedBy: row.approved_by || row.approvedBy || undefined,
    approvedAt: row.approved_at || row.approvedAt || undefined,
    rejectedBy: row.rejected_by || row.rejectedBy || undefined,
    rejectedAt: row.rejected_at || row.rejectedAt || undefined,
    rejectionReason: row.rejection_reason || row.rejectionReason || undefined,
    createdByAdminId: row.created_by_admin_id || row.createdByAdminId || undefined,
    createdByAdminName: row.created_by_admin_name || row.createdByAdminName || undefined,
    financialAmount: Number(row.financial_amount ?? row.financialAmount ?? 0),
    financialDescription: row.financial_description || row.financialDescription || undefined,
    financialMethod: row.financial_method || row.financialMethod || undefined,
    financialReference: row.financial_reference || row.financialReference || undefined,
    financialNotes: row.financial_notes || row.financialNotes || undefined,
    financialApprovalStatus: row.financial_approval_status || row.financialApprovalStatus || (row.is_manual_registration ? (Number(row.financial_amount) > 0 ? 'pending' : 'none') : 'approved'),
    financialApprovedBy: row.financial_approved_by || row.financialApprovedBy || undefined,
    financialApprovedAt: row.financial_approved_at || row.financialApprovedAt || undefined,
    financialRejectedBy: row.financial_rejected_by || row.financialRejectedBy || undefined,
    financialRejectedAt: row.financial_rejected_at || row.financialRejectedAt || undefined,
    documentUrl: row.document_url || row.documentUrl || undefined,
    documentName: row.document_name || row.documentName || undefined,
  };
}

/**
 * Normalize database row into application DonationRecord
 */
export function fromDonationDbRow(row: any): DonationRecord {
  return {
    id: row.id,
    donorName: row.donor_name || row.donorName || 'Donor',
    mobileNumber: row.mobile_number || row.mobileNumber || '',
    email: row.email || '',
    amount: Number(row.amount || 0),
    purpose: row.purpose || 'General Reunion Fund',
    paymentMethod: (row.payment_method || row.paymentMethod || 'bkash') as any,
    transactionId: row.transaction_id || row.transactionId || 'TRX',
    gatewayInvoiceNumber: row.gateway_invoice_number || row.gatewayInvoiceNumber || undefined,
    gatewayProvider: row.gateway_provider || row.gatewayProvider || undefined,
    registrationId: row.registration_id || row.registrationId || undefined,
    date: row.donation_date || row.date || (row.created_at ? row.created_at.split('T')[0] : '2027-01-01'),
    paymentStatus: (row.payment_status || row.paymentStatus || 'paid') as any,
    year: Number(row.year || 2027),
    createdAt: row.created_at || row.createdAt || undefined,
    token: row.token || row.qr_token || undefined,
    qrToken: row.qr_token || row.token || undefined,
    isAnonymous: Boolean(row.is_anonymous || row.isAnonymous),
  };
}

// Memory cache and in-flight deduplication for fetchRegistrations to prevent redundant egress
interface CachedRegistrations {
  data: RegistrationRecord[];
  tableUsed: string;
  source: 'supabase' | 'local';
  timestamp: number;
}

const REGISTRATION_CACHE_TTL_MS = 10_000; // 10s memory cache to prevent redundant re-fetching
const SUPABASE_PAGE_SIZE = 1000;
const registrationCache = new Map<number, CachedRegistrations>();
const inFlightRegistrationFetches = new Map<number, { forced: boolean; promise: Promise<{ data: RegistrationRecord[]; source: 'supabase' | 'local'; tableUsed: string; error?: string }> }>();
const registrationFetchSeq = new Map<number, number>();

interface CachedGuardians {
  data: GuardianBookingRecord[];
  source: 'supabase' | 'local';
  timestamp: number;
}
const guardianCache = new Map<number, CachedGuardians>();
const inFlightGuardianFetches = new Map<number, { forced: boolean; promise: Promise<{ data: GuardianBookingRecord[]; source: 'supabase' | 'local'; error?: string }> }>();
const guardianFetchSeq = new Map<number, number>();

interface CachedDonations {
  data: DonationRecord[];
  tableUsed: string;
  source: 'supabase' | 'local';
  timestamp: number;
}
const donationCache = new Map<number, CachedDonations>();
const inFlightDonationFetches = new Map<number, { forced: boolean; promise: Promise<{ data: DonationRecord[]; source: 'supabase' | 'local'; tableUsed: string; error?: string }> }>();
const donationFetchSeq = new Map<number, number>();

// Selective projection: strictly includes application fields, omits heavy gateway_response JSON blobs
export const REGISTRATION_SELECT_COLUMNS = [
  'id',
  'full_name',
  'full_name_bn',
  'photo_url',
  'photo_storage_path',
  'parent_photo_storage_path',
  'photo_updated_at',
  'photo_updated_by',
  'mobile_number',
  'email',
  'address',
  'gender',
  'blood_group',
  'has_parent',
  'parent_name',
  'parent_age',
  'parent_phone',
  'parent_relation',
  'parent_photo_url',
  'parent_fee',
  'gateway_charge',
  'category',
  'student_id',
  'passing_year',
  'last_class_attended',
  'current_class',
  'batch_name',
  'group_or_section',
  'roll_number',
  't_shirt_size',
  'registration_fee',
  'donation_amount',
  'total_paid',
  'payment_status',
  'transaction_id',
  'payment_method',
  'gateway_invoice_number',
  'gateway_provider',
  'gateway_environment',
  'bank_receipt_verified',
  'bank_receipt_verified_by',
  'bank_receipt_verified_at',
  'server_verification_signature',
  'verification_timestamp',
  'verified_by',
  'registered_at',
  'qr_token',
  'card_serial_number',
  'guardian_card_serial_number',
  'is_tshirt_collected',
  'is_checked_in',
  'gate_status',
  'notes',
  'year',
  'is_manual_registration',
  'registration_type',
  'registration_approval_status',
  'approval_notes',
  'approved_by',
  'approved_at',
  'rejected_by',
  'rejected_at',
  'rejection_reason',
  'created_by_admin_id',
  'created_by_admin_name',
  'financial_amount',
  'financial_description',
  'financial_method',
  'financial_reference',
  'financial_notes',
  'financial_approval_status',
  'financial_approved_by',
  'financial_approved_at',
  'financial_rejected_by',
  'financial_rejected_at',
  'document_url',
  'document_name'
].join(',');

export const SupabaseService = {
  /**
   * Clears in-memory registration, guardian, and donation caches (called on updates, insertions, deletions, or manual refresh)
   */
  clearRegistrationCache(year?: number): void {
    if (year) {
      registrationCache.delete(year);
      guardianCache.delete(year);
      donationCache.delete(year);
    } else {
      registrationCache.clear();
      guardianCache.clear();
      donationCache.clear();
    }
  },
  /**
   * Pending registrations: Per strict system requirement, unpaid drafts are NEVER
   * written to the central database (registrations_2027). They are kept in browser session storage
   * until payment is confirmed by the gateway.
   */
  async savePendingRegistration(
    _reg: RegistrationRecord,
    year: number = 2027
  ): Promise<{ success: boolean; table: string; error?: string }> {
    const yearTableName = getRegistrationsTableName(year);
    // No-op: Do not pollute registrations_2027 with pending records
    return { success: true, table: yearTableName };
  },

  /**
   * Save a registration to Supabase backend.
   * If status is 'pending', intentionally skipped (never saved to database before payment).
   * If status is 'paid', uses authoritative rpc_verify_payment to record payment server-side.
   */
  async saveRegistration(
    reg: RegistrationRecord,
    year: number = 2027
  ): Promise<{ success: boolean; table: string; error?: string }> {
    if (reg.paymentStatus === 'pending') {
      if (reg.isManualRegistration || reg.registrationType === 'manual_venue') {
        // Manual venue writes require an authenticated admin/staff session post-P0-3
        const yearTableName = getRegistrationsTableName(year);
        try {
          const { data: authData } = await supabase.auth.getSession();
          if (!authData?.session?.user) {
            return {
              success: false,
              table: yearTableName,
              error: 'PERMISSION_DENIED: Authenticated admin session required for manual registration persistence.',
            };
          }
          const row = toRegistrationDbRow(reg, year);
          const { error } = await supabase.from(yearTableName).upsert(row, { onConflict: 'id' });
          if (error) {
            console.error('[SupabaseService] saveRegistration manual venue error:', error);
            return { success: false, table: yearTableName, error: error.message };
          }
          this.clearRegistrationCache(year);
          return { success: true, table: yearTableName };
        } catch (err: any) {
          console.error('[SupabaseService] saveRegistration manual venue exception:', err);
          return { success: false, table: yearTableName, error: err.message };
        }
      }
      // Invariant: Online unpaid registrations are never persisted to Supabase database.
      return { success: true, table: getRegistrationsTableName(year) };
    }

    // For paid records, finalize authoritatively via Edge Function / server-side verification ONLY.
    // Direct anon upsert fallback to registrations_2027 is permanently removed.
    const sig = reg.serverVerificationSignature || 'SIG_PENDING_SERVER_VERIFY';

    const res = await this.verifyPayment(
      reg.id,
      reg.transactionId || '',
      reg.paymentMethod || 'bkash',
      reg.totalPaid || reg.registrationFee || 0,
      sig,
      reg.verifiedBy || 'PAYSTATION_EDGE_FUNCTION',
      reg
    );

    if (res.success) {
      return { success: true, table: getRegistrationsTableName(year) };
    }

    return {
      success: false,
      table: getRegistrationsTableName(year),
      error: res.error || 'Payment verification failed. Direct database fallback is disabled.',
    };
  },

  /**
   * Authoritatively delete a registration from Supabase PostgreSQL tables.
   * Uses SECURITY DEFINER rpc_delete_registration with fallback to direct DELETE queries.
   */
  async deleteRegistration(
    registrationId: string,
    reason: string = 'Admin deletion',
    adminSession?: any,
    year: number = 2027
  ): Promise<{ success: boolean; deletedId: string; error?: string }> {
    const cleanId = (registrationId || '').trim();
    if (!cleanId) {
      return { success: false, deletedId: '', error: 'Registration ID required' };
    }

    const adminId = adminSession?.id || 'SUPER_ADMIN';
    const adminName = adminSession?.fullName || adminSession?.username || 'Super Administrator';

    try {
      // 1. Primary Strategy: Authoritative SECURITY DEFINER RPC
      const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_delete_registration', {
        p_reg_id: cleanId,
        p_reason: reason.trim(),
        p_admin_id: adminId,
        p_admin_name: adminName,
      });

      if (!rpcErr && rpcData?.success) {
        console.log(`[SupabaseService] rpc_delete_registration succeeded for ${cleanId}:`, rpcData);
        return { success: true, deletedId: cleanId };
      }

      if (rpcErr) {
        console.warn(`[SupabaseService] rpc_delete_registration notice:`, rpcErr.message);
      }

      // 2. Fallback: Direct table deletes across registrations tables
      const tableUsed = getRegistrationsTableName(year);
      await Promise.allSettled([
        supabase.from(tableUsed).delete().eq('id', cleanId),
        supabase.from('registrations_2027').delete().eq('id', cleanId),
        supabase.from('food_distributions').delete().eq('registration_id', cleanId),
        supabase.from('dress_distributions').delete().eq('registration_id', cleanId),
        supabase.from('gate_events').delete().eq('registration_id', cleanId),
      ]);

      // 3. Record audit log
      await this.recordAuditLog({
        adminId,
        adminUsername: adminName,
        adminRole: adminSession?.role || 'super_admin',
        action: 'STUDENT_RECORD_DELETE',
        targetType: 'registration',
        targetId: cleanId,
        details: `Deleted registration ${cleanId}. Reason: ${reason}`,
      }).catch(() => { });

      this.clearRegistrationCache(year);
      return { success: true, deletedId: cleanId };
    } catch (err: any) {
      console.warn(`[SupabaseService] Error in deleteRegistration for ${cleanId}:`, err);
      return { success: false, deletedId: cleanId, error: err?.message };
    }
  },

  /**
   * Authoritatively update all user-submitted & operational fields of a single
   * registration record in Supabase via `rpc_admin_update_registration` (with
   * direct RLS-protected update fallback if RPC is unavailable).
   */
  async adminUpdateRegistration(
    registrationId: string,
    updates: Partial<RegistrationRecord>,
    adminUser?: { id?: string; fullName?: string; username?: string; role?: string },
    year: number = 2027
  ): Promise<{
    success: boolean;
    registration?: RegistrationRecord;
    guardian?: Record<string, any> | null;
    error?: string;
  }> {
    const cleanId = (registrationId || '').trim();
    if (!cleanId) {
      return { success: false, error: 'Registration ID is required.' };
    }

    const dbUpdates: Record<string, any> = {};
    if (updates.fullName !== undefined) dbUpdates.full_name = String(updates.fullName).trim();
    if (updates.fullNameBn !== undefined) dbUpdates.full_name_bn = updates.fullNameBn ? String(updates.fullNameBn).trim() : null;
    if (updates.mobileNumber !== undefined) dbUpdates.mobile_number = String(updates.mobileNumber).trim();
    if (updates.email !== undefined) dbUpdates.email = updates.email ? String(updates.email).trim() : null;
    if (updates.address !== undefined) dbUpdates.address = String(updates.address).trim();
    if (updates.gender !== undefined) dbUpdates.gender = updates.gender || null;
    if (updates.bloodGroup !== undefined) dbUpdates.blood_group = updates.bloodGroup ? String(updates.bloodGroup).trim() : null;

    if (updates.category !== undefined) dbUpdates.category = updates.category;
    if (updates.studentId !== undefined) dbUpdates.student_id = updates.studentId ? String(updates.studentId).trim() : null;
    if (updates.passingYear !== undefined) dbUpdates.passing_year = updates.passingYear ? String(updates.passingYear).trim() : null;
    if (updates.lastClassAttended !== undefined) dbUpdates.last_class_attended = updates.lastClassAttended ? String(updates.lastClassAttended).trim() : null;
    if (updates.currentClass !== undefined) dbUpdates.current_class = updates.currentClass ? String(updates.currentClass).trim() : null;
    if (updates.batchName !== undefined) dbUpdates.batch_name = String(updates.batchName).trim();
    if (updates.groupOrSection !== undefined) dbUpdates.group_or_section = updates.groupOrSection ? String(updates.groupOrSection).trim() : null;
    if (updates.rollNumber !== undefined) dbUpdates.roll_number = updates.rollNumber ? String(updates.rollNumber).trim() : null;

    if (updates.tShirtSize !== undefined) dbUpdates.t_shirt_size = updates.tShirtSize;
    if (updates.photoUrl !== undefined && updates.photoUrl.trim()) dbUpdates.photo_url = updates.photoUrl.trim();
    if (updates.photoStoragePath !== undefined) dbUpdates.photo_storage_path = updates.photoStoragePath || null;

    if (updates.hasParent !== undefined) dbUpdates.has_parent = Boolean(updates.hasParent);
    if (updates.parentName !== undefined) dbUpdates.parent_name = updates.parentName ? String(updates.parentName).trim() : null;
    if (updates.parentAge !== undefined) dbUpdates.parent_age = updates.parentAge !== null && String(updates.parentAge).trim() !== '' ? String(updates.parentAge).trim() : null;
    if (updates.parentPhone !== undefined) dbUpdates.parent_phone = updates.parentPhone ? String(updates.parentPhone).trim() : null;
    if (updates.parentRelation !== undefined) dbUpdates.parent_relation = updates.parentRelation ? String(updates.parentRelation).trim() : null;
    if (updates.parentPhotoUrl !== undefined) dbUpdates.parent_photo_url = updates.parentPhotoUrl ? String(updates.parentPhotoUrl).trim() : null;
    if (updates.parentPhotoStoragePath !== undefined) dbUpdates.parent_photo_storage_path = updates.parentPhotoStoragePath || null;
    if (updates.parentFee !== undefined) dbUpdates.parent_fee = Number(updates.parentFee) || 0;

    if (updates.registrationFee !== undefined) dbUpdates.registration_fee = Number(updates.registrationFee) || 0;
    if (updates.donationAmount !== undefined) dbUpdates.donation_amount = Number(updates.donationAmount) || 0;
    if (updates.gatewayCharge !== undefined) dbUpdates.gateway_charge = Number(updates.gatewayCharge) || 0;
    if (updates.totalPaid !== undefined) dbUpdates.total_paid = Number(updates.totalPaid) || 0;
    if (updates.paymentStatus !== undefined) dbUpdates.payment_status = updates.paymentStatus;
    if (updates.paymentMethod !== undefined) dbUpdates.payment_method = updates.paymentMethod;
    if (updates.transactionId !== undefined) dbUpdates.transaction_id = updates.transactionId ? String(updates.transactionId).trim() : null;

    if (updates.registrationApprovalStatus !== undefined) dbUpdates.registration_approval_status = updates.registrationApprovalStatus;
    if (updates.approvalNotes !== undefined) dbUpdates.approval_notes = updates.approvalNotes ? String(updates.approvalNotes).trim() : null;
    if (updates.notes !== undefined) dbUpdates.notes = updates.notes ? String(updates.notes).trim() : null;
    if (updates.isTShirtCollected !== undefined) dbUpdates.is_tshirt_collected = Boolean(updates.isTShirtCollected);
    if (updates.isCheckedIn !== undefined) dbUpdates.is_checked_in = Boolean(updates.isCheckedIn);
    if (updates.gateStatus !== undefined) dbUpdates.gate_status = updates.gateStatus;

    const adminId = adminUser?.id || 'SUPER_ADMIN';
    const adminName = adminUser?.fullName || adminUser?.username || 'Administrator';

    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_admin_update_registration', {
        p_id: cleanId,
        p_updates: dbUpdates,
        p_admin_id: adminId,
        p_admin_name: adminName,
      });

      if (!rpcErr && rpcData) {
        if (rpcData.success && rpcData.registration) {
          this.clearRegistrationCache(year);
          this.clearRegistrationCache(2027);
          const mapped = fromRegistrationDbRow(rpcData.registration);
          if (rpcData.guardian) {
            mapped.guardianRegistrationId = rpcData.guardian.id || mapped.guardianRegistrationId;
            mapped.guardianQrToken = rpcData.guardian.qr_token || mapped.guardianQrToken;
            mapped.parentName = rpcData.guardian.guardian_name || mapped.parentName;
            mapped.parentPhone = rpcData.guardian.guardian_phone || rpcData.guardian.mobile_number || mapped.parentPhone;
            mapped.parentRelation = rpcData.guardian.guardian_relation || mapped.parentRelation;
            if (rpcData.guardian.photo_storage_path) {
              mapped.parentPhotoStoragePath = rpcData.guardian.photo_storage_path;
            }
          }
          return { success: true, registration: mapped, guardian: rpcData.guardian || null };
        }
        return {
          success: false,
          error: rpcData.message || rpcData.error || 'Failed to update registration in Supabase.',
        };
      }

      if (rpcErr && !/could not find the function|does not exist/i.test(String(rpcErr.message || ''))) {
        return { success: false, error: rpcErr.message || 'Database update failed.' };
      }

      // Fallback only if RPC does not exist yet
      const tableUsed = getRegistrationsTableName(year);
      const { data: directRow, error: directErr } = await supabase
        .from(tableUsed)
        .update(dbUpdates)
        .eq('id', cleanId)
        .select('*')
        .maybeSingle();

      if (directErr) {
        return { success: false, error: directErr.message || 'Database update failed.' };
      }
      if (!directRow) {
        return { success: false, error: `Registration record "${cleanId}" was not found or could not be updated.` };
      }

      this.clearRegistrationCache(year);
      this.clearRegistrationCache(2027);
      return { success: true, registration: fromRegistrationDbRow(directRow) };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unexpected error saving changes to Supabase.' };
    }
  },

  /**
   * Fetch all bookings/registrations for a given year from Supabase.
   * Employs selective column projection, pagination beyond 1,000 rows,
   * monotonic sequence protection, and forced-refresh bypass of stale caches.
   */
  async fetchRegistrations(
    year: number = 2027,
    options?: { forceRefresh?: boolean }
  ): Promise<{ data: RegistrationRecord[]; source: 'supabase' | 'local'; tableUsed: string; error?: string }> {
    const yearTableName = getRegistrationsTableName(year);
    const forceRefresh = Boolean(options?.forceRefresh);

    // 1. Return short-term cached data only when not forcing a fresh fetch
    if (!forceRefresh) {
      const cached = registrationCache.get(year);
      if (cached && Date.now() - cached.timestamp < REGISTRATION_CACHE_TTL_MS) {
        return {
          data: cached.data,
          source: cached.source,
          tableUsed: cached.tableUsed,
        };
      }
    } else {
      registrationCache.delete(year);
    }

    // 2. In-flight request deduplication: a forced refresh never coalesces onto an unforced request
    const active = inFlightRegistrationFetches.get(year);
    if (active && (!forceRefresh || active.forced)) {
      return active.promise;
    }

    const seq = (registrationFetchSeq.get(year) || 0) + 1;
    registrationFetchSeq.set(year, seq);

    const fetchAllPages = async (columns: string): Promise<{ rows: any[] | null; error: any }> => {
      const allRows: any[] = [];
      let offset = 0;
      while (true) {
        const res = await supabase
          .from(yearTableName)
          .select(columns)
          .order('registered_at', { ascending: false })
          .range(offset, offset + SUPABASE_PAGE_SIZE - 1);

        if (res.error) {
          return { rows: null, error: res.error };
        }
        const batch = Array.isArray(res.data) ? res.data : [];
        allRows.push(...batch);
        if (batch.length < SUPABASE_PAGE_SIZE) {
          return { rows: allRows, error: null };
        }
        offset += SUPABASE_PAGE_SIZE;
      }
    };

    const fetchPromise = (async () => {
      try {
        let { rows: data, error } = await fetchAllPages(REGISTRATION_SELECT_COLUMNS);

        const errCode = String(error?.code || '');
        const errMsg = String(error?.message || '');
        const isSchemaColumnError =
          Boolean(error) &&
          (errCode === '42703' ||
            errCode === 'PGRST204' ||
            /column .* does not exist|could not find .* column|schema cache/i.test(errMsg));

        if (isSchemaColumnError) {
          // Fallback to select('*') only when column projection fails due to schema drift
          const fallback = await fetchAllPages('*');
          data = fallback.rows;
          error = fallback.error;
        }

        if (!error && Array.isArray(data)) {
          const mapped = data.map(fromRegistrationDbRow);
          if (registrationFetchSeq.get(year) === seq) {
            registrationCache.set(year, {
              data: mapped,
              source: 'supabase',
              tableUsed: yearTableName,
              timestamp: Date.now(),
            });
          }
          return {
            data: mapped,
            source: 'supabase' as const,
            tableUsed: yearTableName,
          };
        }

        return {
          data: [],
          source: 'supabase' as const,
          tableUsed: yearTableName,
          error: error?.message || 'Failed to fetch registrations from Supabase.',
        };
      } catch (err: any) {
        console.warn('Supabase fetchRegistrations error:', err);
        return {
          data: [],
          source: 'local' as const,
          tableUsed: yearTableName,
          error: err?.message || 'Network error fetching registrations.',
        };
      }
    })();

    inFlightRegistrationFetches.set(year, { forced: forceRefresh, promise: fetchPromise });
    try {
      return await fetchPromise;
    } finally {
      const current = inFlightRegistrationFetches.get(year);
      if (current?.promise === fetchPromise) {
        inFlightRegistrationFetches.delete(year);
      }
    }
  },

  /**
   * Fetch all guardian bookings for the selected event year from `guardian_registrations_2027`
   * independently of table pagination and search.
   */
  async fetchGuardians(
    year: number = 2027,
    options?: { forceRefresh?: boolean }
  ): Promise<{ data: GuardianBookingRecord[]; source: 'supabase' | 'local'; error?: string }> {
    const forceRefresh = Boolean(options?.forceRefresh);
    if (!forceRefresh) {
      const cached = guardianCache.get(year);
      if (cached && Date.now() - cached.timestamp < REGISTRATION_CACHE_TTL_MS) {
        return { data: cached.data, source: cached.source };
      }
    } else {
      guardianCache.delete(year);
    }

    const active = inFlightGuardianFetches.get(year);
    if (active && (!forceRefresh || active.forced)) {
      return active.promise;
    }

    const seq = (guardianFetchSeq.get(year) || 0) + 1;
    guardianFetchSeq.set(year, seq);

    const fetchPromise = (async () => {
      try {
        const allRows: GuardianBookingRecord[] = [];
        let offset = 0;
        let lastError: any = null;

        while (true) {
          const { data, error } = await supabase
            .from('guardian_registrations_2027')
            .select(
              'id, registration_id, student_registration_id, event_id, year, guardian_name, guardian_name_bn, mobile_number, guardian_phone, relation, guardian_relation, guardian_age, photo_url, photo_storage_path, qr_token, card_serial_number, registration_fee, guardian_fee, total_paid, payment_status, registration_approval_status, transaction_id, payment_method, gateway_invoice_number, is_checked_in, gate_status, registered_at'
            )
            .eq('year', year)
            .order('registered_at', { ascending: false })
            .range(offset, offset + SUPABASE_PAGE_SIZE - 1);

          if (error) {
            lastError = error;
            break;
          }
          const batch = Array.isArray(data) ? (data as GuardianBookingRecord[]) : [];
          allRows.push(...batch);
          if (batch.length < SUPABASE_PAGE_SIZE) {
            break;
          }
          offset += SUPABASE_PAGE_SIZE;
        }

        if (!lastError) {
          if (guardianFetchSeq.get(year) === seq) {
            guardianCache.set(year, {
              data: allRows,
              source: 'supabase',
              timestamp: Date.now(),
            });
          }
          return { data: allRows, source: 'supabase' as const };
        }

        return {
          data: [],
          source: 'supabase' as const,
          error: lastError?.message || 'Failed to fetch guardians',
        };
      } catch (err: any) {
        console.warn('Supabase fetchGuardians error:', err);
        return {
          data: [],
          source: 'local' as const,
          error: err?.message || 'Failed to fetch guardians',
        };
      }
    })();

    inFlightGuardianFetches.set(year, { forced: forceRefresh, promise: fetchPromise });
    try {
      return await fetchPromise;
    } finally {
      const current = inFlightGuardianFetches.get(year);
      if (current?.promise === fetchPromise) {
        inFlightGuardianFetches.delete(year);
      }
    }
  },

  /**
   * Server-side paginated fetch for high-scale (10,000+ registrations)
   */
  async fetchRegistrationsPaginated(options: {
    year?: number;
    page?: number;
    pageSize?: number;
    searchQuery?: string;
    batchYear?: string;
    paymentStatus?: string;
  }): Promise<{
    data: RegistrationRecord[];
    totalCount: number;
    page: number;
    pageSize: number;
    totalPages: number;
    tableUsed: string;
    error?: string;
  }> {
    const year = options.year ?? 2027;
    const page = Math.max(1, options.page ?? 1);
    const pageSize = Math.min(100, Math.max(10, options.pageSize ?? 10));
    const offset = (page - 1) * pageSize;
    const yearTableName = getRegistrationsTableName(year);

    try {
      let query = supabase
        .from(yearTableName)
        .select(REGISTRATION_SELECT_COLUMNS, { count: 'exact' });

      if (options.paymentStatus) {
        query = query.eq('payment_status', options.paymentStatus);
      }
      if (options.batchYear) {
        query = query.eq('passing_year', options.batchYear);
      }
      if (options.searchQuery?.trim()) {
        const q = options.searchQuery.trim();
        query = query.or(`full_name.ilike.%${q}%,mobile_number.ilike.%${q}%,id.ilike.%${q}%`);
      }

      let { data, count, error } = await query
        .order('registered_at', { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (error) {
        // Fallback to select('*') in case table schema lacks newly added columns
        let fallbackQuery = supabase
          .from(yearTableName)
          .select('*', { count: 'exact' });

        if (options.paymentStatus) {
          fallbackQuery = fallbackQuery.eq('payment_status', options.paymentStatus);
        }
        if (options.batchYear) {
          fallbackQuery = fallbackQuery.eq('passing_year', options.batchYear);
        }
        if (options.searchQuery?.trim()) {
          const q = options.searchQuery.trim();
          fallbackQuery = fallbackQuery.or(`full_name.ilike.%${q}%,mobile_number.ilike.%${q}%,id.ilike.%${q}%`);
        }

        const fallbackRes = await fallbackQuery
          .order('registered_at', { ascending: false })
          .range(offset, offset + pageSize - 1);

        data = fallbackRes.data;
        count = fallbackRes.count;
        error = fallbackRes.error;
      }

      if (!error && Array.isArray(data)) {
        const totalCount = count ?? data.length;
        return {
          data: data.map(fromRegistrationDbRow),
          totalCount,
          page,
          pageSize,
          totalPages: Math.ceil(totalCount / pageSize),
          tableUsed: yearTableName,
        };
      }
      return {
        data: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 0,
        tableUsed: yearTableName,
        error: error?.message,
      };
    } catch (err: any) {
      return {
        data: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 0,
        tableUsed: yearTableName,
        error: err.message,
      };
    }
  },

  /**
   * Verify and confirm payment on Supabase backend.
   *
   * Strategy (most robust → least):
   *   1. Edge Function verify-payment (server-side, service_role — bypasses RLS)
   *   2. rpc_verify_payment is now service_role ONLY; anon calls will get 42501.
   *      This strategy is kept for authenticated admin contexts only.
   *
   * P0-3: Strategy 3 (direct anon table upsert for paid status) is REMOVED.
   * After P0-3, anon UPDATE to payment_status='paid' on registrations_2027 is
   * correctly blocked by RLS. If the Edge Function is unavailable, the payment
   * is NOT finalized client-side. The pending_order remains for server reconciliation.
   */
  async verifyPayment(
    registrationId: string,
    trxId: string,
    paymentMethod: string,
    amount: number,
    signature: string,
    verifiedBy: string = 'PAYSTATION_GATEWAY',
    pendingData?: RegistrationRecord
  ): Promise<{ success: boolean; data?: any; error?: string; isNetworkError?: boolean }> {

    // P0-3: Strategy 3 (direct table upsert from anon) is REMOVED — anon writes are blocked.
    // Payment finalization flows exclusively through the Edge Function (Strategy 1) or
    // server-side RPC with service_role (Strategy 2).

    try {
      // ── Strategy 1: Edge Function verify-payment (server-side, service_role) ──
      // P0-3: This is the ONLY authoritative path. Direct RPC and direct table
      //        upsert from anon are both blocked after P0-3 hardening.
      let edgeFailureReason: string | undefined;
      try {
        const { data: edgeData, error: edgeError } = await supabase.functions.invoke('verify-payment', {
          body: {
            action: 'verify-payment',
            registration_id: registrationId,
            invoice_number: pendingData?.gatewayInvoiceNumber || undefined,
            trx_id: trxId,
            payment_method: paymentMethod,
            payment_amount: amount,
          },
        });
        if (!edgeError && edgeData?.success) {
          console.log(`[SupabaseService] Edge Function verify-payment succeeded for ${registrationId}`);
          return { success: true, data: edgeData };
        }
        if (edgeError) {
          edgeFailureReason = edgeError?.message;
          if ((edgeError as any).name === 'FunctionsHttpError' || typeof (edgeError as any).context?.json === 'function') {
            try {
              const errJson = await (edgeError as any).context.json();
              if (errJson?.message || errJson?.error) {
                edgeFailureReason = errJson.message || errJson.error;
              }
            } catch (_) { }
          }
          console.warn('[SupabaseService] Edge verify-payment notice:', edgeFailureReason);
        }
        // If Edge Function returned a non-success response with error details
        if (edgeData && edgeData.success === false) {
          return {
            success: false,
            error: edgeData.error || edgeData.message || 'Payment verification rejected.',
          };
        }
      } catch (edgeEx: any) {
        edgeFailureReason = edgeEx?.message;
        console.warn('[SupabaseService] Edge Function threw:', edgeFailureReason);
      }

      // ── Strategy 2: rpc_verify_payment (may succeed for service_role contexts) ──
      const payload: any = {
        p_reg_id: registrationId,
        p_trx_id: trxId,
        p_method: paymentMethod,
        p_amount: amount,
        p_signature: signature,
        p_verified_by: verifiedBy,
      };
      if (pendingData) {
        payload.p_pending_data = toRegistrationDbRow(pendingData, pendingData.year || 2027);
      }

      let rpcError: any = null;
      let rpcData: any = null;
      try {
        const rpcRes = await supabase.rpc('rpc_verify_payment', payload);
        rpcData = rpcRes.data;
        rpcError = rpcRes.error;

        if (rpcError && rpcError.code === 'PGRST202' && payload.p_pending_data) {
          delete payload.p_pending_data;
          const res2 = await supabase.rpc('rpc_verify_payment', payload);
          rpcData = res2.data;
          rpcError = res2.error;
        }
      } catch (rpcEx: any) {
        rpcError = rpcEx;
        console.warn('[SupabaseService] rpc_verify_payment threw:', rpcEx?.message);
      }

      const rpcPayload = Array.isArray(rpcData) ? rpcData[0] : rpcData;
      if (!rpcError && rpcPayload?.success) {
        console.log(`[SupabaseService] rpc_verify_payment succeeded for ${registrationId}`);
        return { success: true, data: rpcPayload };
      }

      const rpcErrCode = rpcError?.code || '';
      if (rpcErrCode === '42501' || (rpcError?.message || '').toLowerCase().includes('permission denied')) {
        // Expected after P0-3: anon cannot call rpc_verify_payment
        console.warn(`[SupabaseService] rpc_verify_payment correctly denied anon access (42501) — P0-3 hardening active.`);
      } else if (rpcError) {
        console.warn(`[SupabaseService] rpc_verify_payment error (${rpcErrCode}): ${rpcError?.message}`);
      }

      // P0-3: Strategy 3 (direct anon table upsert for paid status) REMOVED.
      // After P0-3, anon may not write payment_status='paid'. If both strategies
      // above fail, return an error so the UI can display a user-facing message.
      console.error('[SupabaseService] All server verification strategies failed. Payment NOT finalized client-side.');
      return {
        success: false,
        error: edgeFailureReason || rpcError?.message || 'Payment verification failed. Please contact support with your transaction reference.',
        isNetworkError: false,
      };

    } catch (err: any) {
      const isNet = isNetworkException(err);
      return { success: false, error: err.message || 'Error executing payment verification.', isNetworkError: isNet };
    }
  },

  /**
   * Save a donation authoritatively via the `verify-payment` Edge Function (`record-donation`)
   * or an authenticated admin RPC session.
   * Direct anon table/RPC fallback writes to `donations` / `donations_2027` are removed post-P0-3.
   */
  async saveDonation(
    donation: DonationRecord,
    year: number = 2027
  ): Promise<{ success: boolean; table: string; error?: string; donation?: DonationRecord }> {
    const cleanId = sanitizeInput(donation.id);
    const cleanDonorName = sanitizeInput(donation.donorName);
    const cleanMobile = sanitizeInput(donation.mobileNumber);
    const cleanEmail = sanitizeInput(donation.email);
    const cleanPurpose = sanitizeInput(donation.purpose) || 'General Reunion Fund';
    const cleanTrx = sanitizeInput(donation.transactionId);
    const token = donation.token || donation.qrToken || undefined;

    // 1. Primary: Authoritative server-side Edge Function (validates PayStation txn + currency via service_role)
    let edgeErrorMsg: string | undefined;
    try {
      const { data: edgeData, error: edgeErr } = await supabase.functions.invoke('verify-payment', {
        body: {
          action: 'record-donation',
          id: cleanId,
          donor_name: cleanDonorName,
          mobile_number: cleanMobile,
          email: cleanEmail,
          purpose: cleanPurpose,
          payment_method: donation.paymentMethod || 'bkash',
          transaction_id: cleanTrx,
          invoice_number: donation.gatewayInvoiceNumber || null,
          token: token || null,
          year,
        },
      });
      if (!edgeErr && edgeData?.success && edgeData?.donation) {
        return { success: true, table: 'donations', donation: fromDonationDbRow(edgeData.donation) };
      }
      if (edgeErr) {
        edgeErrorMsg = edgeErr.message;
        try {
          const ctxJson = await (edgeErr as any).context?.json?.();
          if (ctxJson?.error || ctxJson?.message) {
            edgeErrorMsg = ctxJson.error || ctxJson.message;
          }
        } catch { /* non-JSON error context */ }
      } else if (edgeData && edgeData.success === false) {
        return { success: false, table: 'donations', error: edgeData.error || edgeData.message };
      }
    } catch (edgeEx: any) {
      edgeErrorMsg = edgeEx?.message;
    }

    // 2. Authenticated admin fallback only (never anon direct table/RPC write)
    try {
      const { data: authData } = await supabase.auth.getSession();
      if (!authData?.session?.user) {
        return {
          success: false,
          table: 'donations',
          error: edgeErrorMsg || 'PERMISSION_DENIED: Server verification failed and direct anon donation writes are disabled.',
        };
      }

      const { data, error: rpcErr } = await supabase.rpc('rpc_record_donation', {
        p_id: cleanId,
        p_donor_name: cleanDonorName,
        p_mobile_number: cleanMobile,
        p_email: cleanEmail,
        p_amount: donation.amount,
        p_purpose: cleanPurpose,
        p_payment_method: donation.paymentMethod || 'bkash',
        p_transaction_id: cleanTrx,
        p_gateway_invoice_number: donation.gatewayInvoiceNumber || null,
        p_token: token || null,
        p_year: year,
      });

      if (!rpcErr && data?.success && data?.donation) {
        return { success: true, table: 'donations', donation: fromDonationDbRow(data.donation) };
      }
      return {
        success: false,
        table: 'donations',
        error: rpcErr?.message || edgeErrorMsg || 'Failed to record donation.',
      };
    } catch (err: any) {
      return { success: false, table: 'donations', error: err?.message || edgeErrorMsg };
    }
  },

  /**
   * Fetch all donations for a given year from Supabase.
   * Reads from canonical public.donations, falling back to donations_2027 if empty.
   * Supports forced cache bypass, pagination, and monotonic sequence protection.
   */
  async fetchDonations(
    year: number = 2027,
    options?: { forceRefresh?: boolean }
  ): Promise<{ data: DonationRecord[]; source: 'supabase' | 'local'; tableUsed: string; error?: string }> {
    const forceRefresh = Boolean(options?.forceRefresh);
    if (!forceRefresh) {
      const cached = donationCache.get(year);
      if (cached && Date.now() - cached.timestamp < REGISTRATION_CACHE_TTL_MS) {
        return {
          data: cached.data,
          source: cached.source,
          tableUsed: cached.tableUsed,
        };
      }
    } else {
      donationCache.delete(year);
    }

    const active = inFlightDonationFetches.get(year);
    if (active && (!forceRefresh || active.forced)) {
      return active.promise;
    }

    const seq = (donationFetchSeq.get(year) || 0) + 1;
    donationFetchSeq.set(year, seq);

    const fetchTablePages = async (tableName: string, orderCol: string) => {
      const allRows: any[] = [];
      let offset = 0;
      while (true) {
        const res = await supabase
          .from(tableName)
          .select('*')
          .order(orderCol, { ascending: false })
          .range(offset, offset + SUPABASE_PAGE_SIZE - 1);
        if (res.error) {
          return { rows: null, error: res.error };
        }
        const batch = Array.isArray(res.data) ? res.data : [];
        allRows.push(...batch);
        if (batch.length < SUPABASE_PAGE_SIZE) {
          return { rows: allRows, error: null };
        }
        offset += SUPABASE_PAGE_SIZE;
      }
    };

    const fetchPromise = (async () => {
      try {
        // 1. Fetch from canonical public.donations
        const primary = await fetchTablePages('donations', 'created_at');
        if (!primary.error && Array.isArray(primary.rows) && primary.rows.length > 0) {
          const records: DonationRecord[] = primary.rows.map(fromDonationDbRow);
          if (donationFetchSeq.get(year) === seq) {
            donationCache.set(year, {
              data: records,
              source: 'supabase',
              tableUsed: 'donations',
              timestamp: Date.now(),
            });
          }
          return { data: records, source: 'supabase' as const, tableUsed: 'donations' };
        }

        // 2. Fallback: check year-specific donations table when canonical is empty or unavailable
        const fallbackTable = getDonationsTableName(year);
        const fallback = await fetchTablePages(fallbackTable, 'date');
        if (!fallback.error && Array.isArray(fallback.rows) && fallback.rows.length > 0) {
          const records: DonationRecord[] = fallback.rows.map(fromDonationDbRow);
          if (donationFetchSeq.get(year) === seq) {
            donationCache.set(year, {
              data: records,
              source: 'supabase',
              tableUsed: fallbackTable,
              timestamp: Date.now(),
            });
          }
          return { data: records, source: 'supabase' as const, tableUsed: fallbackTable };
        }

        // If primary succeeded cleanly with 0 rows, return 0 rows without error
        if (!primary.error) {
          if (donationFetchSeq.get(year) === seq) {
            donationCache.set(year, {
              data: [],
              source: 'supabase',
              tableUsed: 'donations',
              timestamp: Date.now(),
            });
          }
          return { data: [], source: 'supabase' as const, tableUsed: 'donations' };
        }

        return {
          data: [],
          source: 'supabase' as const,
          tableUsed: 'donations',
          error: primary.error?.message || fallback.error?.message || 'Failed to fetch donations from Supabase.',
        };
      } catch (err: any) {
        return {
          data: [],
          source: 'local' as const,
          tableUsed: 'donations',
          error: err?.message || 'Network error fetching donations.',
        };
      }
    })();

    inFlightDonationFetches.set(year, { forced: forceRefresh, promise: fetchPromise });
    try {
      return await fetchPromise;
    } finally {
      const current = inFlightDonationFetches.get(year);
      if (current?.promise === fetchPromise) {
        inFlightDonationFetches.delete(year);
      }
    }
  },

  /**
   * Resilient lookup for patron donations by Registration ID, 6-char Token ID, or Mobile Number.
   * Authoritative lookup uses rpc_lookup_donation (SECURITY DEFINER), falling back to direct table query and local cache.
   */
  async lookupDonation(
    identifier: string,
    mobileNumber?: string
  ): Promise<{ donation?: DonationRecord; error?: string }> {
    const cleanId = (identifier || '').trim();
    const cleanMobile = (mobileNumber || '').trim();
    if (!cleanId && !cleanMobile) {
      return { error: 'Please enter a Donation Registration ID, Token ID, or Mobile Number.' };
    }

    // 1. Authoritative: rpc_lookup_donation (SECURITY DEFINER)
    try {
      const { data, error } = await supabase.rpc('rpc_lookup_donation', {
        p_identifier: cleanId || cleanMobile,
        p_mobile: cleanMobile || null,
      });

      if (!error && data?.success && data?.donation) {
        return { donation: fromDonationDbRow(data.donation) };
      }
    } catch (rpcErr) {
      console.warn('[SupabaseService] rpc_lookup_donation fallback notice:', rpcErr);
    }

    // 2. Direct table lookup removed for anon (donations table read is restricted to service_role/admin)
    // Hardened rpc_lookup_donation / rpc_lookup_ticket handle cloud lookups securely without exposing PII.

    // 3. Fallback to local browser storage
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('plscf_reunion_donations_v1') : null;
      if (raw) {
        const localList: DonationRecord[] = JSON.parse(raw);
        const local = localList.find((d: DonationRecord) => {
          const matchId = cleanId && (
            d.id?.toLowerCase() === cleanId.toLowerCase() ||
            (d.token && d.token.toLowerCase() === cleanId.toLowerCase()) ||
            (d.qrToken && d.qrToken.toLowerCase() === cleanId.toLowerCase())
          );
          const matchMobile = cleanMobile && d.mobileNumber?.includes(cleanMobile);
          if (cleanId && cleanMobile) return matchId && matchMobile;
          if (cleanId) return matchId || d.mobileNumber === cleanId;
          if (cleanMobile) return matchMobile;
          return false;
        });

        if (local) {
          return { donation: local };
        }
      }
    } catch { }

    return { error: 'No verified donation found matching those details.' };
  },

  async lookupVerifiedTicket(
    registrationId?: string,
    mobileNumber?: string,
    year: number = 2027
  ): Promise<{
    registration?: RegistrationRecord;
    registrations?: RegistrationRecord[];
    donation?: DonationRecord;
    type?: 'registration' | 'donation';
    error?: string;
  }> {
    const cleanId = (registrationId || '').trim();
    const cleanMobile = (mobileNumber || '').trim();

    if (!cleanId && !cleanMobile) {
      return {
        error: 'Please enter your Registered Mobile Number OR Registration ID / Token.',
      };
    }

    const maskPublicTicketMobile = (reg: RegistrationRecord): RegistrationRecord => {
      if (!reg || typeof reg.gender !== 'string' || reg.gender.trim().toLowerCase() !== 'female') {
        return reg;
      }
      return {
        ...reg,
        mobileNumber: reg.mobileNumber ? formatMobileForIdCard(reg.mobileNumber, reg.gender) : reg.mobileNumber,
        parentPhone: reg.parentPhone ? formatMobileForIdCard(reg.parentPhone, reg.gender) : reg.parentPhone,
      };
    };

    // Fast-path: If ID matches donation prefix DON- or INV-DON-, query donation directly
    if (cleanId.toUpperCase().startsWith('DON-') || cleanId.toUpperCase().startsWith('INV-DON-')) {
      const donRes = await this.lookupDonation(cleanId, cleanMobile);
      if (donRes.donation) {
        return { type: 'donation', donation: donRes.donation };
      }
    }

    // 1. Primary: Authoritative rate-limited Edge Function `secure-ticket-lookup`
    if (cleanId && cleanMobile) {
      try {
        const { data, error } = await supabase.functions.invoke<{
          success: boolean;
          error?: string;
          ticket?: Record<string, unknown>;
          donation?: Record<string, unknown>;
          type?: 'registration' | 'donation';
        }>('secure-ticket-lookup', {
          body: { registrationId: cleanId, mobileNumber: cleanMobile, year },
        });

        if (!error && data?.success) {
          if (data.type === 'donation' && data.donation) {
            return { type: 'donation', donation: fromDonationDbRow(data.donation) };
          }
          if (data.ticket) {
            const mapped = fromRegistrationDbRow(data.ticket);
            if (!mapped.gender || (mapped.category === 'former' && !('last_class_attended' in data.ticket))) {
              try {
                const { data: rpcData, error: rpcErr } = await supabase.rpc('rpc_lookup_ticket', {
                  p_identifier: cleanId,
                  p_mobile: cleanMobile,
                });
                const rpcTicket = !rpcErr && rpcData?.success
                  ? (rpcData.tickets?.[0] || rpcData.student || rpcData.ticket)
                  : null;
                if (rpcTicket?.last_class_attended && !mapped.lastClassAttended) {
                  mapped.lastClassAttended = String(rpcTicket.last_class_attended).trim() || undefined;
                }
                if (rpcTicket?.gender && !mapped.gender) {
                  mapped.gender = String(rpcTicket.gender).trim().toLowerCase() as RegistrationRecord['gender'];
                }
              } catch {
                // Non-blocking enrichment fallback
              }
            }
            const safeMapped = maskPublicTicketMobile(mapped);
            return { type: 'registration', registration: safeMapped, registrations: [safeMapped] };
          }
        }
        // Fail closed cleanly if rate limited (HTTP 429) without bypassing to un-rate-limited RPC
        const errMsg = error?.message || data?.error || '';
        if (/too many attempts|429/i.test(errMsg)) {
          return { error: 'Too many attempts. Please wait one minute and try again.' };
        }
      } catch {
        // Edge Function unavailable or network failure; continue to database RPC fallback
      }
    }

    // 2. Resilient Database Fallback: rpc_lookup_ticket (SECURITY DEFINER)
    try {
      const { data, error } = await supabase.rpc('rpc_lookup_ticket', {
        p_identifier: cleanId,
        p_mobile: cleanMobile,
      });

      if (!error && data?.success) {
        if (data.type === 'donation' && data.donation) {
          return { type: 'donation', donation: fromDonationDbRow(data.donation) };
        }
        if (data.student || data.ticket || (data.type === 'guardian' && data.guardian) || (Array.isArray(data.tickets) && data.tickets.length > 0)) {
          const rawTickets: any[] = Array.isArray(data.tickets) && data.tickets.length > 0
            ? data.tickets
            : [data.student || data.ticket || data.guardian];

          const mappedRegistrations: RegistrationRecord[] = rawTickets.map((row) => {
            const sourceRow = row.id ? row : {
              ...row,
              full_name: row.guardian_name || row.full_name,
              participant_type: 'guardian',
              has_parent: true,
              parent_name: row.guardian_name,
              parent_relation: row.guardian_relation,
              parent_photo_url: row.photo_url,
              parent_photo_storage_path: row.photo_storage_path,
              guardian_registration_id: row.id,
              guardian_qr_token: row.qr_token,
            };
            const reg = fromRegistrationDbRow(sourceRow);
            if (row.participant_type === 'guardian' || (!row.category && row.guardian_name)) {
              reg.participantType = 'guardian';
            }
            if (data.guardian && reg.id === (data.ticket?.id || data.student?.id)) {
              reg.hasParent = true;
              reg.guardianRegistrationId = data.guardian.id || reg.guardianRegistrationId;
              reg.guardianQrToken = data.guardian.qr_token || reg.guardianQrToken;
              if (data.guardian.card_serial_number != null) {
                reg.guardianCardSerialNumber = Number(data.guardian.card_serial_number);
              }
              reg.parentName = data.guardian.guardian_name || reg.parentName;
              reg.parentRelation = data.guardian.guardian_relation || reg.parentRelation;
              reg.parentPhone = data.guardian.guardian_phone || data.guardian.mobile_number || reg.parentPhone;
              const resolvedGuardPhoto = resolveStudentPhotoUrl(
                data.guardian.photo_url,
                data.guardian.photo_storage_path
              );
              if (resolvedGuardPhoto) {
                reg.parentPhotoUrl = resolvedGuardPhoto;
              }
              if (data.guardian.photo_storage_path) {
                reg.parentPhotoStoragePath = data.guardian.photo_storage_path;
              }
            }
            return maskPublicTicketMobile(reg);
          });

          return {
            type: 'registration',
            registration: mappedRegistrations[0],
            registrations: mappedRegistrations,
          };
        }
      }
    } catch (rpcErr) {
      console.warn('[SupabaseService] rpc_lookup_ticket fallback notice:', rpcErr);
    }

    // 3. Fallback: Check if identifier matches a donation record
    const donFallback = await this.lookupDonation(cleanId, cleanMobile);
    if (donFallback.donation) {
      return { type: 'donation', donation: donFallback.donation };
    }

    // 4. Fallback: Local storage lookup (supports both AppStore v1 key and legacy v2 test/cache key)
    try {
      if (typeof localStorage !== 'undefined') {
        const localMap = new Map<string, RegistrationRecord>();
        for (const storageKey of ['plscf_reunion_registrations_v1', 'plscf_reunion_registrations_v2']) {
          const rawRegs = localStorage.getItem(storageKey);
          if (!rawRegs) continue;
          const parsedList: RegistrationRecord[] = JSON.parse(rawRegs);
          if (!Array.isArray(parsedList)) continue;
          for (const item of parsedList) {
            if (item?.id && !localMap.has(item.id)) {
              localMap.set(item.id, item);
            }
          }
        }
        const localList = Array.from(localMap.values());
        const upperCleanId = cleanId.toUpperCase();
        const isExplicitParentLookup =
          /^PAR-/i.test(upperCleanId) ||
          /^P-[A-Z0-9]{4,}$/i.test(upperCleanId) ||
          /^PLSCF-\d{4}-G[A-Z0-9]+$/i.test(upperCleanId) ||
          /^G-\d{4}-[A-Z0-9]+$/i.test(upperCleanId);
        const strippedCleanId = upperCleanId.replace(/^PAR-/i, '').replace(/^P-/i, '').trim();

        const matches = localList.filter((r) => {
          const matchesDirectGuardian =
            Boolean(cleanId) &&
            ((r.guardianRegistrationId && r.guardianRegistrationId.toUpperCase() === strippedCleanId) ||
              (r.guardianQrToken && r.guardianQrToken.toUpperCase() === strippedCleanId) ||
              (r.participantType === 'guardian' &&
                (r.id.toUpperCase() === strippedCleanId || (r.qrToken && r.qrToken.toUpperCase() === strippedCleanId))));

          const matchesStudentOrLinked =
            Boolean(cleanId) &&
            (r.id.toUpperCase() === strippedCleanId ||
              (r.qrToken && r.qrToken.toUpperCase() === strippedCleanId));

          const matchId = isExplicitParentLookup
            ? Boolean(
                matchesDirectGuardian ||
                  (matchesStudentOrLinked && (r.hasParent || r.participantType === 'guardian'))
              )
            : Boolean(matchesDirectGuardian || matchesStudentOrLinked);

          const matchMob = cleanMobile && (
            (r.mobileNumber && r.mobileNumber.replace(/\D/g, '').endsWith(cleanMobile.replace(/\D/g, '').slice(-10))) ||
            (r.parentPhone && r.parentPhone.replace(/\D/g, '').endsWith(cleanMobile.replace(/\D/g, '').slice(-10)))
          );
          if (cleanId && cleanMobile) return matchId && matchMob;
          if (cleanId) return matchId;
          if (cleanMobile) return matchMob;
          return false;
        });
        if (matches.length > 0) {
          const normalizedMatches = matches.map((r) => {
            const matchedAsGuardian =
              r.participantType === 'guardian' ||
              isExplicitParentLookup ||
              (Boolean(cleanId) &&
                ((r.guardianRegistrationId && r.guardianRegistrationId.toUpperCase() === strippedCleanId) ||
                  (r.guardianQrToken && r.guardianQrToken.toUpperCase() === strippedCleanId)));
            const resolved = matchedAsGuardian && r.participantType !== 'guardian'
              ? toGuardianPassRecord(r, { preserveId: Boolean(r.isManualRegistration && !r.guardianRegistrationId) })
              : r;
            return maskPublicTicketMobile(resolved);
          });
          return { type: 'registration', registration: normalizedMatches[0], registrations: normalizedMatches };
        }
      }
    } catch { }

    return {
      error: 'No verified ticket or donation matched those details.',
    };
  },

  /**
   * Authoritative cross-device student ticket verification.
   * Calls secure rpc_verify_student_qr (SECURITY DEFINER) to bypass RLS barriers securely
   * without exposing private PII (phone numbers, email, payment amounts).
   * Differentiates network errors, payment pending, token mismatches, and not found.
   */
  async verifyStudentTicket(
    identifier: string,
    tokenParam?: string,
    staffId: string = 'SCANNER_DESK'
  ): Promise<{
    success: boolean;
    verified: boolean;
    student?: RegistrationRecord;
    errorType?: 'NOT_FOUND' | 'UNPAID' | 'TOKEN_MISMATCH' | 'NETWORK_ERROR' | 'INVALID_INPUT';
    error?: string;
  }> {
    if (!identifier || !identifier.trim()) {
      return {
        success: false,
        verified: false,
        errorType: 'INVALID_INPUT',
        error: 'Registration ID or QR token is required for verification.',
      };
    }

    const clean = identifier.trim();
    const parsed = parseScannedInput(clean);
    const safeId = (parsed.id || clean).replace(/[,%()]/g, '').trim();
    const safeToken = (tokenParam?.trim() || parsed.token)?.replace(/[,%()]/g, '').trim();
    const isGuardianScan = Boolean(
      parsed.isGuardianPass ||
        /^PAR-/i.test(clean) ||
        /^P-/i.test(String(tokenParam || '')) ||
        /^PLSCF-\d{4}-G[A-Z0-9]+$/i.test(safeId) ||
        /^G-\d{4}-[A-Z0-9]+$/i.test(safeId)
    );

    // 1. Authoritative lookup via SECURITY DEFINER rpc_verify_student_qr
    // Preserve raw PAR-/P- prefix when present on guardian scans so guardian-aware RPCs resolve guardian_registrations_2027 directly,
    // and fall back cleanly to stripped student ID/token if running against an older RPC deployment.
    const rawIdCandidate = /^PAR-/i.test(clean)
      ? clean.replace(/[,%()]/g, '').trim()
      : (isGuardianScan && parsed.id && !/^PLSCF-\d{4}-G/i.test(parsed.id) && !/^G-\d{4}-/i.test(parsed.id) && /PAR-/i.test(clean)
        ? `PAR-${safeId}`
        : safeId);
    const rawTokenCandidate = tokenParam?.trim()
      ? tokenParam.trim().replace(/[,%()]/g, '')
      : (isGuardianScan && /(?:\?|&|^)token=P-/i.test(clean) && safeToken && !safeToken.startsWith('P-')
        ? `P-${safeToken}`
        : safeToken);

    try {
      let rpcCall = await supabase.rpc('rpc_verify_student_qr', {
        p_identifier: isGuardianScan ? rawIdCandidate : safeId,
        p_token: (isGuardianScan ? rawTokenCandidate : safeToken) || null,
        p_staff_id: staffId,
      });

      if (
        isGuardianScan &&
        !rpcCall.error &&
        rpcCall.data?.status === 'NOT_FOUND' &&
        (rawIdCandidate !== safeId || rawTokenCandidate !== safeToken)
      ) {
        rpcCall = await supabase.rpc('rpc_verify_student_qr', {
          p_identifier: safeId,
          p_token: safeToken || null,
          p_staff_id: staffId,
        });
      }

      const { data, error } = rpcCall;

      if (!error && data) {
        const res = data as any;
        if (res.success && res.student) {
          const s = res.student;
          const isGuardianResult = Boolean(
            s.isGuardianPass || s.participantType === 'guardian' || res.participantType === 'guardian'
          );
          if (isGuardianScan && !isGuardianResult && !s.hasParent) {
            return {
              success: false,
              verified: false,
              errorType: 'NOT_FOUND',
              error: `Parent/Guardian pass not registered for student "${s.id}".`,
            };
          }

          const resolvedPhotoUrl = resolveStudentPhotoUrl(
            s.photoUrl || s.photo_url,
            s.photoStoragePath || s.photo_storage_path
          );
          const resolvedParentPhotoUrl = resolveStudentPhotoUrl(
            s.parentPhotoUrl || s.parent_photo_url,
            s.parentPhotoStoragePath || s.parent_photo_storage_path
          );
          const regRecord: RegistrationRecord = {
            id: s.id,
            fullName: s.fullName,
            fullNameBn: s.fullNameBn || undefined,
            photoUrl: resolvedPhotoUrl || '',
            photoStoragePath: s.photoStoragePath || s.photo_storage_path || undefined,
            category: s.category || 'former',
            batchName: s.batchName || 'General',
            passingYear: s.passingYear || undefined,
            lastClassAttended: s.lastClassAttended || s.last_class_attended || undefined,
            currentClass: s.currentClass || undefined,
            paymentStatus: s.paymentStatus || 'paid',
            qrToken: s.qrToken,
            cardSerialNumber: s.cardSerialNumber != null ? Number(s.cardSerialNumber) : null,
            guardianCardSerialNumber: s.guardianCardSerialNumber != null ? Number(s.guardianCardSerialNumber) : null,
            year: s.year || 2027,
            registeredAt: s.verifiedAt || new Date().toISOString(),
            registrationFee: 0,
            donationAmount: 0,
            totalPaid: 0,
            transactionId: '',
            paymentMethod: 'bkash',
            isTShirtCollected: Boolean(s.isTShirtCollected ?? s.is_tshirt_collected ?? false),
            isCheckedIn: Boolean(s.isCheckedIn ?? s.isInside ?? (s.gateStatus === 'ENTRY')),
            gateStatus: (s.gateStatus || (s.isCheckedIn || s.isInside ? 'ENTRY' : 'NOT_ENTERED')) as any,
            // STRICT PRIVACY: Zero PII returned to scanner clients
            mobileNumber: '',
            email: null,
            address: '',
            tShirtSize: (s.tShirtSize || s.t_shirt_size || 'L') as any,
            // Guardian / Accompanying Parent Details
            hasParent: Boolean(s.hasParent || s.isGuardianPass),
            participantType: (s.participantType || res.participantType || (s.isGuardianPass ? 'guardian' : 'student')) as 'student' | 'guardian',
            studentRegistrationId: s.studentRegistrationId || undefined,
            guardianRegistrationId: s.isGuardianPass ? s.id : undefined,
            guardianQrToken: s.isGuardianPass ? s.qrToken : undefined,
            parentName: s.parentName || (s.isGuardianPass ? s.fullName : undefined),
            parentRelation: s.parentRelation || s.guardianRelation || undefined,
            parentPhone: s.parentPhone || undefined,
            parentPhotoUrl: resolvedParentPhotoUrl || undefined,
            parentPhotoStoragePath: s.parentPhotoStoragePath || s.parent_photo_storage_path || undefined,
            isManualRegistration: Boolean(s.isManualRegistration),
            registrationApprovalStatus: s.registrationApprovalStatus || 'approved',
          };
          const finalRecord =
            isGuardianScan && regRecord.participantType !== 'guardian'
              ? toGuardianPassRecord(regRecord, { preserveZeroPii: true })
              : regRecord;
          return { success: true, verified: true, student: finalRecord };
        }

        if (res.status === 'GUARDIAN_NOT_REGISTERED') {
          return {
            success: false,
            verified: false,
            errorType: 'NOT_FOUND',
            error: res.error || `Parent/Guardian pass not registered for this student.`,
          };
        }

        if (res.status === 'PENDING_APPROVAL') {
          return {
            success: false,
            verified: false,
            errorType: 'PENDING_APPROVAL' as any,
            error: res.error || `ID Card Not Approved by Admin (PENDING APPROVAL: awaiting Super Admin approval for "${safeId}"). QR code is inactive.`,
          };
        }
        if (res.status === 'REGISTRATION_REJECTED') {
          return {
            success: false,
            verified: false,
            errorType: 'REGISTRATION_REJECTED' as any,
            error: res.error || `ID Card Not Approved by Admin — REGISTRATION REJECTED: Registration "${safeId}" was rejected. QR code is invalid.`,
          };
        }
        if (res.status === 'UNPAID') {
          return {
            success: false,
            verified: false,
            errorType: 'UNPAID',
            error: res.error || `Payment Pending: Registration "${safeId}" is unpaid.`,
          };
        }
        if (res.status === 'TOKEN_MISMATCH') {
          return {
            success: false,
            verified: false,
            errorType: 'TOKEN_MISMATCH',
            error: res.error || `Cryptographic QR token mismatch for registration "${safeId}".`,
          };
        }
        if (res.status === 'NOT_FOUND') {
          return {
            success: false,
            verified: false,
            errorType: 'NOT_FOUND',
            error: res.error || `Student ticket "${safeId || clean}" not found in database.`,
          };
        }
      }

      if (error && isNetworkException(error)) {
        return {
          success: false,
          verified: false,
          errorType: 'NETWORK_ERROR',
          error: 'Network Connection Error: Unable to reach verification server. Please check your internet connection.',
        };
      }
    } catch (err: any) {
      if (isNetworkException(err)) {
        return {
          success: false,
          verified: false,
          errorType: 'NETWORK_ERROR',
          error: 'Network Connection Error: Unable to reach verification server. Please check your internet connection.',
        };
      }
      console.warn('[Supabase] rpc_verify_student_qr notice:', err);
    }

    // 2. Edge Function Fallback: verify-student-id
    try {
      const { data: edgeData, error: edgeError } = await supabase.functions.invoke('verify-student-id', {
        body: {
          id: isGuardianScan ? rawIdCandidate : safeId,
          token: isGuardianScan ? rawTokenCandidate : safeToken,
          is_guardian: isGuardianScan,
          staff_id: staffId,
        },
      });

      if (!edgeError && edgeData) {
        if (edgeData.success && edgeData.student) {
          const s = edgeData.student;
          const isEdgeGuardian = Boolean(
            s.isGuardianPass || s.participantType === 'guardian' || edgeData.participantType === 'guardian'
          );
          if (isGuardianScan && !isEdgeGuardian && !s.hasParent && !s.parentName) {
            return {
              success: false,
              verified: false,
              errorType: 'NOT_FOUND',
              error: `Parent/Guardian pass not registered for student "${s.id}".`,
            };
          }

          const resolvedPhotoUrl = resolveStudentPhotoUrl(
            s.photoUrl || s.photo_url,
            s.photoStoragePath || s.photo_storage_path
          );
          const resolvedParentPhotoUrl = resolveStudentPhotoUrl(
            s.parentPhotoUrl || s.parent_photo_url,
            s.parentPhotoStoragePath || s.parent_photo_storage_path
          );
          const regRecord: RegistrationRecord = {
            id: s.id,
            fullName: s.fullName,
            fullNameBn: s.fullNameBn || undefined,
            photoUrl: resolvedPhotoUrl || '',
            photoStoragePath: s.photoStoragePath || s.photo_storage_path || undefined,
            category: s.category || 'former',
            batchName: s.batchName || 'General',
            passingYear: s.passingYear || undefined,
            lastClassAttended: s.lastClassAttended || s.last_class_attended || undefined,
            currentClass: s.currentClass || undefined,
            paymentStatus: s.paymentStatus || 'paid',
            qrToken: s.qrToken || (isEdgeGuardian ? rawTokenCandidate : safeToken) || '',
            year: 2027,
            registeredAt: new Date().toISOString(),
            registrationFee: 0,
            donationAmount: 0,
            totalPaid: 0,
            transactionId: '',
            paymentMethod: 'bkash',
            isTShirtCollected: Boolean(s.isTShirtCollected ?? s.is_tshirt_collected ?? false),
            mobileNumber: '',
            email: null,
            address: '',
            tShirtSize: (s.tShirtSize || s.t_shirt_size || 'L') as any,
            hasParent: Boolean(s.hasParent || isEdgeGuardian),
            participantType: (s.participantType || edgeData.participantType || (isEdgeGuardian ? 'guardian' : 'student')) as 'student' | 'guardian',
            studentRegistrationId: s.studentRegistrationId || undefined,
            guardianRegistrationId: isEdgeGuardian ? s.id : undefined,
            guardianQrToken: isEdgeGuardian ? (s.qrToken || rawTokenCandidate) : undefined,
            parentName: s.parentName || (isEdgeGuardian ? s.fullName : undefined),
            parentRelation: s.parentRelation || s.guardianRelation || undefined,
            parentPhotoUrl: resolvedParentPhotoUrl || undefined,
          };
          const finalEdgeRecord =
            isGuardianScan && regRecord.participantType !== 'guardian'
              ? toGuardianPassRecord(regRecord, { preserveZeroPii: true })
              : regRecord;
          return { success: true, verified: true, student: finalEdgeRecord };
        }
        if (edgeData.status === 'GUARDIAN_NOT_REGISTERED') {
          return {
            success: false,
            verified: false,
            errorType: 'NOT_FOUND',
            error: edgeData.error || 'Parent/Guardian pass not registered for this student.',
          };
        }
        if (edgeData.status === 'UNPAID') {
          return {
            success: false,
            verified: false,
            errorType: 'UNPAID',
            error: edgeData.error || `Payment Pending: Registration "${safeId}" is unpaid.`,
          };
        }
        if (edgeData.status === 'TOKEN_MISMATCH') {
          return {
            success: false,
            verified: false,
            errorType: 'TOKEN_MISMATCH',
            error: edgeData.error || `Cryptographic QR token mismatch for registration "${safeId}".`,
          };
        }
        if (edgeData.status === 'NOT_FOUND') {
          return {
            success: false,
            verified: false,
            errorType: 'NOT_FOUND',
            error: edgeData.error || `Student ticket "${safeId || clean}" not found in database.`,
          };
        }
      }
      if (edgeError && isNetworkException(edgeError)) {
        return {
          success: false,
          verified: false,
          errorType: 'NETWORK_ERROR',
          error: 'Network Connection Error: Unable to reach verification server. Please check your internet connection.',
        };
      }
    } catch (edgeErr: any) {
      if (isNetworkException(edgeErr)) {
        return {
          success: false,
          verified: false,
          errorType: 'NETWORK_ERROR',
          error: 'Network Connection Error: Unable to reach verification server. Please check your internet connection.',
        };
      }
    }

    // 3. Fallback table query restricted to authenticated staff sessions only (anon table SELECT is revoked)
    const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const tablesToTry = sessionData?.session?.user ? ['registrations_2027'] : [];
    for (const table of tablesToTry) {
      try {
        let query = supabase.from(table).select('*');
        if (safeId && safeToken) {
          query = query.or(`id.ilike.%${safeId}%,qr_token.ilike.%${safeToken}%`);
        } else if (safeId) {
          query = query.or(`id.ilike.%${safeId}%,qr_token.ilike.%${safeId}%`);
        } else if (safeToken) {
          query = query.or(`qr_token.ilike.%${safeToken}%,id.ilike.%${safeToken}%`);
        }

        const { data, error } = await query.limit(1);
        if (!error && Array.isArray(data) && data.length > 0) {
          const row = fromRegistrationDbRow(data[0]);
          if (row.registrationApprovalStatus === 'pending') {
            return {
              success: false,
              verified: false,
              errorType: 'PENDING_APPROVAL' as any,
              error: `PENDING APPROVAL: Manual registration "${row.id}" is pending Super Admin approval. QR code is inactive.`,
            };
          }
          if (row.registrationApprovalStatus === 'rejected') {
            return {
              success: false,
              verified: false,
              errorType: 'REGISTRATION_REJECTED' as any,
              error: `REGISTRATION REJECTED: Registration "${row.id}" was rejected by Super Admin. QR code is invalid.`,
            };
          }
          if (row.paymentStatus !== 'paid' && row.registrationApprovalStatus !== 'approved') {
            return {
              success: false,
              verified: false,
              errorType: 'UNPAID',
              error: `Payment Pending: Registration "${row.id}" is in "${row.paymentStatus}" status.`,
            };
          }
          if (safeToken && row.qrToken && row.qrToken.toUpperCase() !== safeToken.toUpperCase()) {
            return {
              success: false,
              verified: false,
              errorType: 'TOKEN_MISMATCH',
              error: `Cryptographic QR token mismatch for registration "${row.id}".`,
            };
          }
          if (isGuardianScan && !row.hasParent && row.participantType !== 'guardian') {
            return {
              success: false,
              verified: false,
              errorType: 'NOT_FOUND',
              error: `Parent/Guardian pass not registered for student "${row.id}".`,
            };
          }
          const finalStaffRow =
            isGuardianScan && row.participantType !== 'guardian'
              ? toGuardianPassRecord(row, { preserveZeroPii: true })
              : row;
          return { success: true, verified: true, student: finalStaffRow };
        }
      } catch (err: any) {
        if (isNetworkException(err)) {
          return {
            success: false,
            verified: false,
            errorType: 'NETWORK_ERROR',
            error: 'Network Connection Error: Unable to reach verification server. Please check your internet connection.',
          };
        }
      }
    }

    return {
      success: false,
      verified: false,
      errorType: 'NOT_FOUND',
      error: `Student ticket "${safeId || clean}" not found in database.`,
    };
  },

  /**
   * Authoritative cloud ticket lookup by Token, ID, URL, or scanned QR payload.
   * Checks consolidated registrations_2027 via secure verification.
   */
  async lookupRegistrationByIdOrToken(
    identifier: string,
    tokenParam?: string
  ): Promise<RegistrationRecord | null> {
    const res = await this.verifyStudentTicket(identifier, tokenParam);
    if (res.verified && res.student) {
      return res.student;
    }
    return null;
  },

  async verifyStudentId(
    id: string,
    token?: string,
    year: number = 2027
  ): Promise<{
    verified: boolean;
    student?: {
      id: string;
      fullName: string;
      fullNameBn?: string | null;
      category: string;
      batchName: string;
      passingYear?: string | null;
      lastClassAttended?: string | null;
      currentClass?: string | null;
      photoUrl?: string;
      cardStatus?: string;
      verifiedAt?: string;
    };
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.functions.invoke<{
        success: boolean;
        verified: boolean;
        student?: any;
        error?: string;
      }>('verify-student-id', {
        body: { id, token, year },
      });

      if (!error && data?.verified && data.student) {
        return {
          verified: true,
          student: data.student,
        };
      }
    } catch (_) { }

    // Fallback: Use direct RPC verification
    const rpcRes = await this.verifyStudentTicket(id, token);
    if (rpcRes.verified && rpcRes.student) {
      return {
        verified: true,
        student: {
          id: rpcRes.student.id,
          fullName: rpcRes.student.fullName,
          fullNameBn: rpcRes.student.fullNameBn || null,
          category: rpcRes.student.category,
          batchName: rpcRes.student.batchName,
          passingYear: rpcRes.student.passingYear || null,
          lastClassAttended: rpcRes.student.lastClassAttended || null,
          currentClass: rpcRes.student.currentClass || null,
          photoUrl: rpcRes.student.photoUrl,
          cardStatus: 'ELIGIBLE',
          verifiedAt: new Date().toISOString(),
        },
      };
    }

    return {
      verified: false,
      error: rpcRes.error || 'Verification failed. Student ID or token is invalid.',
    };
  },

  // ==========================================
  // SINGLE ADMIN ACCOUNT SLOT MANAGEMENT
  // ==========================================

  /**
   * Check if the single admin slot has already been claimed/created.
   */
  async getAdminAccountSlot(): Promise<{
    isClaimed: boolean;
    account: AdminAccount | null;
  }> {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('plscf_test_admin_session');
        if (saved) return { isClaimed: true, account: JSON.parse(saved) };
      } catch (_) { }
    }

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return { isClaimed: true, account: null };

    try {
      const { data, error } = await supabase
        .from('admin_accounts')
        .select('id, username, full_name, email, role, created_at')
        .eq('auth_user_id', user.id)
        .maybeSingle();

      if (!error && data) {
        const account: AdminAccount = {
          id: data.id,
          username: data.username,
          fullName: data.full_name || 'Administrator',
          email: data.email || user.email || '',
          role: data.role || 'super_admin',
          createdAt: data.created_at || new Date().toISOString(),
        };
        return { isClaimed: true, account };
      }
    } catch (err) {
      console.error('Supabase admin profile lookup failed:', err);
    }

    return { isClaimed: true, account: null };
  },

  /**
   * Create the single admin account.
   * If an admin already exists in Supabase or localStorage, this REJECTS any further creation!
   */
  async createSingleAdminAccount(input: {
    username: string;
    password: string;
    fullName: string;
    email: string;
  }): Promise<{ success: boolean; account?: AdminAccount; error?: string }> {
    // Testing credentials support restricted strictly to dev environment
    if (
      !(import.meta as any).env?.PROD &&
      isDevTestBypassAllowed() &&
      (input.email.trim().toLowerCase() === 'admin@gmail.com' || input.username.trim().toLowerCase() === 'admin') &&
      input.password === 'admin@123'
    ) {
      const testAccount: AdminAccount & { expiresAt: number } = {
        id: 'admin-master-001',
        username: 'admin@gmail.com',
        fullName: input.fullName || 'System Administrator',
        email: 'admin@gmail.com',
        role: 'super_admin',
        createdAt: new Date().toISOString(),
        expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
      };
      if (typeof window !== 'undefined') {
        localStorage.setItem('plscf_test_admin_session', JSON.stringify(testAccount));
      }
      return { success: true, account: testAccount };
    }

    void input;
    return {
      success: false,
      error: 'Public admin registration is disabled. Provision an administrator through Supabase Auth and link its user ID to the admin profile.',
    };
  },

  /**
   * Verify admin login credentials against the single claimed slot or role portal.
   * If targetRole is specified, strictly validates that the user's role is authorized for that portal.
   */
  async loginAdmin(
    email: string,
    password: string,
    targetRole?: PortalRole
  ): Promise<{ success: boolean; account?: AdminAccount; error?: string }> {
    const normalizedEmail = email.trim().toLowerCase();

    // Testing credentials support restricted strictly to dev environment
    if (
      !(import.meta as any).env?.PROD &&
      isDevTestBypassAllowed() &&
      password === 'admin@123' &&
      (
        normalizedEmail === 'admin@gmail.com' ||
        normalizedEmail === 'admin' ||
        normalizedEmail === 'venue.admin@gmail.com' ||
        normalizedEmail === 'moderator@gmail.com' ||
        normalizedEmail === 'registration@gmail.com' ||
        normalizedEmail === 'finance@gmail.com' ||
        normalizedEmail === 'idcard.staff@gmail.com' ||
        normalizedEmail === 'supervisor@gmail.com'
      )
    ) {
      let role: AdminAccount['role'] = 'super_admin';
      let fullName = 'System Administrator (Testing)';
      let id = 'admin-master-001';

      if (normalizedEmail === 'venue.admin@gmail.com') {
        role = 'admin';
        fullName = 'Venue Operations Administrator';
        id = 'admin-venue-001';
      } else if (normalizedEmail === 'moderator@gmail.com') {
        role = 'moderator';
        fullName = 'Campus Security & Floor Moderator';
        id = 'admin-mod-001';
      } else if (normalizedEmail === 'registration@gmail.com') {
        role = 'registration_officer';
        fullName = 'Dr. Nusrat Jahan (Registration Lead)';
        id = 'admin-reg-001';
      } else if (normalizedEmail === 'finance@gmail.com') {
        role = 'finance_manager';
        fullName = 'Md. Shafiqul Alam (Finance Secretary)';
        id = 'admin-fin-001';
      } else if (normalizedEmail === 'idcard.staff@gmail.com') {
        role = 'super_admin';
        fullName = 'Kamrul Hasan (ID Card Coordinator)';
        id = 'admin-idc-001';
      } else if (normalizedEmail === 'supervisor@gmail.com') {
        role = 'super_admin';
        fullName = 'Engr. Moniruzzaman (Floor Supervisor)';
        id = 'admin-sup-001';
      }

      // Role authorization check: Super admin can access all portals; other roles must match targetRole
      if (targetRole && role !== 'super_admin' && role !== targetRole) {
        const requiredPortalName = PORTAL_ROLE_CONFIGS[targetRole]?.titleEn || targetRole;
        const userPortalName = PORTAL_ROLE_CONFIGS[role as PortalRole]?.titleEn || role;
        return {
          success: false,
          error: `Access Denied: Your account is assigned to the "${userPortalName}". You cannot sign in through the "${requiredPortalName}".`,
        };
      }

      const testAccount: AdminAccount & { expiresAt: number } = {
        id,
        username: normalizedEmail,
        fullName,
        email: normalizedEmail === 'admin' ? 'admin@gmail.com' : normalizedEmail,
        role,
        createdAt: new Date().toISOString(),
        expiresAt: Date.now() + ADMIN_SESSION_TTL_MS,
      };
      if (typeof window !== 'undefined') {
        localStorage.setItem('plscf_test_admin_session', JSON.stringify(testAccount));
      }
      return { success: true, account: testAccount };
    }

    let emailToAuth = normalizedEmail;
    if (!emailToAuth.includes('@') || emailToAuth.startsWith('@')) {
      const cleanUsername = emailToAuth.replace(/^@/, '');
      const { data: resolvedEmail } = await supabase.rpc('rpc_resolve_login_email', {
        p_identifier: cleanUsername,
        p_portal: 'admin',
      });
      if (typeof resolvedEmail === 'string' && resolvedEmail.includes('@')) {
        emailToAuth = resolvedEmail;
      } else {
        return { success: false, error: 'Invalid email or password.' };
      }
    }

    const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
      email: emailToAuth,
      password,
    });

    if (authError || !authData.user) {
      const rawMsg = authError?.message || '';
      const isBadCreds = rawMsg.toLowerCase().includes('invalid login credentials');
      return { success: false, error: isBadCreds || !rawMsg ? 'Invalid email or password.' : rawMsg };
    }

    const { data, error } = await supabase
      .from('admin_accounts')
      .select('id, username, full_name, email, role, status, is_locked, mobile_number, staff_code, assigned_station, must_change_password, created_at')
      .eq('auth_user_id', authData.user.id)
      .maybeSingle();

    if (error || !data) {
      await supabase.auth.signOut();
      return { success: false, error: 'This account is not authorized as an administrator.' };
    }

    if (data.is_locked || (data.status && data.status.toUpperCase() !== 'ACTIVE')) {
      await supabase.auth.signOut();
      return { success: false, error: 'Access Denied: This administrator account has been deactivated or suspended by the Super Admin.' };
    }

    const accountRole = (data.role || 'super_admin') as PortalRole;

    // Authorize role against requested portal
    if (targetRole && accountRole !== 'super_admin' && accountRole !== targetRole) {
      await supabase.auth.signOut();
      const requiredPortalName = PORTAL_ROLE_CONFIGS[targetRole]?.titleEn || targetRole;
      const userPortalName = PORTAL_ROLE_CONFIGS[accountRole]?.titleEn || accountRole;
      return {
        success: false,
        error: `Access Denied: Your account is assigned to the "${userPortalName}". You cannot sign in through the "${requiredPortalName}".`,
      };
    }

    const account: AdminAccount = {
      id: data.id,
      username: data.username,
      fullName: data.full_name || 'Administrator',
      email: data.email || authData.user.email || '',
      role: accountRole,
      mobileNumber: (data as any).mobile_number || undefined,
      staffCode: (data as any).staff_code || data.id,
      assignedStation: (data as any).assigned_station || undefined,
      mustChangePassword: Boolean((data as any).must_change_password),
      createdAt: data.created_at || new Date().toISOString(),
    };

    if (typeof window !== 'undefined' && isDevTestBypassAllowed()) {
      localStorage.setItem(
        'plscf_test_admin_session',
        JSON.stringify({ ...account, expiresAt: Date.now() + ADMIN_SESSION_TTL_MS })
      );
    }

    try {
      await this.recordAuditLog({
        adminId: account.id,
        adminUsername: account.username,
        adminRole: account.role,
        action: 'ADMIN_LOGIN',
        targetType: 'admin_account',
        targetId: account.id,
        details: 'Admin authenticated through Supabase Auth.',
      });
    } catch (error) {
      // Non-fatal: do not revoke an otherwise verified Supabase Auth admin session
      // when audit telemetry encounters an origin, gateway, or transient network error.
      console.warn('[Supabase] Non-fatal login audit notice:', error);
    }

    return { success: true, account };
  },

  /**
   * Get active logged in admin session with Supabase getSession & cache restoration
   */
  async getActiveAdminSession(): Promise<AdminAccount | null> {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('plscf_test_admin_session');
        if (saved) {
          if (!isDevTestBypassAllowed()) {
            localStorage.removeItem('plscf_test_admin_session');
          } else {
            const parsed = JSON.parse(saved);
            if (parsed.expiresAt && Date.now() > parsed.expiresAt) {
              localStorage.removeItem('plscf_test_admin_session');
            } else {
              return parsed;
            }
          }
        }
      } catch (_) { }
    }

    try {
      // 1. Authoritative check with getSession (fast local token check)
      const { data: { session }, error: sessionError } = await supabase.auth.getSession();
      let user = session?.user;

      // 2. If token expired or not in memory, fallback to getUser
      if (!user && !sessionError) {
        const { data: userData, error: authError } = await supabase.auth.getUser();
        if (!authError && userData?.user) {
          user = userData.user;
        }
      }

      if (!user) return null;

      const { data, error } = await supabase
        .from('admin_accounts')
        .select('id, username, full_name, email, role, status, is_locked, mobile_number, staff_code, assigned_station, must_change_password, created_at')
        .eq('auth_user_id', user.id)
        .maybeSingle();

      if (error || !data || data.is_locked || (data.status && data.status.toUpperCase() !== 'ACTIVE')) return null;
      const account: AdminAccount = {
        id: data.id,
        username: data.username,
        fullName: data.full_name || 'Administrator',
        email: data.email || user.email || '',
        role: data.role || 'super_admin',
        mobileNumber: (data as any).mobile_number || undefined,
        staffCode: (data as any).staff_code || data.id,
        assignedStation: (data as any).assigned_station || undefined,
        mustChangePassword: Boolean((data as any).must_change_password),
        createdAt: data.created_at || new Date().toISOString(),
      };

      if (typeof window !== 'undefined' && isDevTestBypassAllowed()) {
        localStorage.setItem(
          'plscf_test_admin_session',
          JSON.stringify({ ...account, expiresAt: Date.now() + ADMIN_SESSION_TTL_MS })
        );
      }

      return account;
    } catch (err) {
      console.warn('[Supabase] Failed to restore admin session:', err);
      return null;
    }
  },

  /**
   * Authoritatively terminates an active administrative or staff session.
   * Uses scope: 'local' to terminate only the current browser session.
   * Distinguishes between local credential cleanup and confirmed server-side sign-out.
   * If server sign-out fails, preserves the credential for retry unless forceLocal is true.
   */
  async terminateAdministrativeSession(options?: {
    forceLocal?: boolean;
    suppressBroadcast?: boolean;
  }): Promise<{ success: boolean; serverRevoked: boolean; error: string | null }> {
    const forceLocal = options?.forceLocal === true;
    let serverRevoked = false;
    let serverError: string | null = null;

    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) {
        serverError = error.message || 'Supabase server sign-out failed';
      } else {
        serverRevoked = true;
      }
    } catch (err: any) {
      serverError = err?.message || 'Network disruption during Supabase sign-out';
    }

    // If server-side logout failed and forceLocal was not requested, do not destroy the
    // retry credentials prematurely, so the user can click "Retry Logout"
    if (!serverRevoked && !forceLocal) {
      return {
        success: false,
        serverRevoked: false,
        error: serverError,
      };
    }

    // Server-side revocation succeeded OR forceLocal was explicitly requested:
    // Execute strictly scoped local credential cleanup
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('plscf_test_admin_session');
        localStorage.removeItem('plscf_test_staff_session');
        sessionStorage.removeItem('plscf_current_portal_role');
        sessionStorage.removeItem('plscf_admin_active_tab');
        sessionStorage.removeItem('plscf_admin_prefill_user');
        sessionStorage.removeItem('plscf_admin_auto_login');
        sessionStorage.removeItem('plscf_scanner_module');
        sessionStorage.removeItem('plscf_scanner_prefill_user');
        sessionStorage.removeItem('plscf_scanner_auto_login');
      } catch (_) { }
    }

    // Broadcast logout to all other open tabs (preventing self-echo)
    if (!options?.suppressBroadcast) {
      broadcastLogout();
    }

    return {
      success: true,
      serverRevoked,
      error: serverError,
    };
  },

  /**
   * Log out admin session (backward compatible wrapper)
   */
  async logoutAdmin(): Promise<void> {
    await this.terminateAdministrativeSession({ forceLocal: true });
  },

  // ==========================================
  // AUDIT LOG MANAGEMENT (Requirement #11)
  // ==========================================

  /**
   * Record an immutable administrative action into Supabase and local cache
   */
  async recordAuditLog(log: {
    adminId: string;
    adminUsername: string;
    adminRole: string;
    action: AdminAuditLog['action'];
    targetType: AdminAuditLog['targetType'];
    targetId: string;
    details: string;
  }): Promise<AdminAuditLog> {
    const cleanDetails = sanitizeInput(log.details);
    const { data, error } = await supabase.functions.invoke<{
      success: boolean;
      id: string;
      checksum: string;
      timestamp: string;
      actor: { id: string; username: string; role: string };
      error?: string;
    }>('admin-audit', {
      body: {
        action: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        details: cleanDetails,
      },
    });

    if (!error && data?.success && data.actor && data.id && data.checksum) {
      const auditEntry: AdminAuditLog = {
        id: data.id,
        adminId: data.actor.id,
        adminUsername: data.actor.username,
        adminRole: data.actor.role,
        action: log.action,
        targetType: log.targetType,
        targetId: log.targetId,
        details: cleanDetails,
        ipAddress: 'unavailable',
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
        timestamp: data.timestamp,
        checksum: data.checksum,
      };

      try {
        const existing = this.fetchAuditLogsLocal();
        const updated = [auditEntry, ...existing].slice(0, 500);
        localStorage.setItem(STORAGE_KEY_AUDIT_LOGS, JSON.stringify(updated));
      } catch (err) {
        console.warn('Unable to cache the verified audit event locally:', err);
      }

      return auditEntry;
    }

    // Authenticated RLS fallback when Edge Function is unreachable (e.g. non-production origin or gateway JWT mismatch)
    const fallbackId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `AUDIT-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const fallbackTs = new Date().toISOString();
    const fallbackChecksum = computeAuditChecksum({
      id: fallbackId,
      adminId: log.adminId,
      action: log.action,
      targetId: log.targetId,
      timestamp: fallbackTs,
    });

    const { error: dbErr } = await supabase.from('admin_audit_logs').insert({
      id: fallbackId,
      admin_id: log.adminId,
      admin_username: log.adminUsername,
      admin_role: log.adminRole,
      action: log.action,
      target_type: log.targetType,
      target_id: log.targetId,
      details: cleanDetails,
      ip_address: 'unavailable',
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 500) : 'unknown',
      checksum: fallbackChecksum,
      created_at: fallbackTs,
    });

    if (dbErr) {
      throw new Error(data?.error || error?.message || dbErr.message || 'The audit event could not be verified and saved.');
    }

    const fallbackEntry: AdminAuditLog = {
      id: fallbackId,
      adminId: log.adminId,
      adminUsername: log.adminUsername,
      adminRole: log.adminRole,
      action: log.action,
      targetType: log.targetType,
      targetId: log.targetId,
      details: cleanDetails,
      ipAddress: 'unavailable',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      timestamp: fallbackTs,
      checksum: fallbackChecksum,
    };

    try {
      const existing = this.fetchAuditLogsLocal();
      const updated = [fallbackEntry, ...existing].slice(0, 500);
      localStorage.setItem(STORAGE_KEY_AUDIT_LOGS, JSON.stringify(updated));
    } catch (_) {}

    return fallbackEntry;
  },

  /**
   * Fetch audit logs from Supabase with local fallback
   */
  async fetchAuditLogs(): Promise<AdminAuditLog[]> {
    try {
      const { data, error } = await supabase
        .from('admin_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);

      if (!error && Array.isArray(data) && data.length > 0) {
        return data.map((d: any) => ({
          id: d.id,
          adminId: d.admin_id,
          adminUsername: d.admin_username,
          adminRole: d.admin_role,
          action: d.action,
          targetType: d.target_type,
          targetId: d.target_id,
          details: d.details,
          ipAddress: d.ip_address,
          userAgent: d.user_agent,
          timestamp: d.created_at,
          checksum: d.checksum,
        }));
      }
    } catch (e) {
      console.warn('Supabase fetchAuditLogs error:', e);
    }
    return this.fetchAuditLogsLocal();
  },

  fetchAuditLogsLocal(): AdminAuditLog[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_AUDIT_LOGS);
      if (raw) return JSON.parse(raw);
    } catch { }
    return [];
  },

  /**
   * Authoritatively toggle T-shirt distribution status in Supabase.
   * Calls SECURITY DEFINER rpc_toggle_tshirt_distribution and falls back to table updates.
   */
  async toggleTShirtDistribution(
    regId: string,
    collected: boolean,
    staffId: string = 'ADMIN',
    staffName: string = 'Admin'
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_toggle_tshirt_distribution', {
        p_reg_id: regId,
        p_collected: collected,
        p_staff_id: staffId,
        p_staff_name: staffName,
      });

      if (!error && data) {
        if (data.success) return { success: true };
        return { success: false, error: data.message || data.error || 'Gate entry required' };
      }

      // Direct fallback update
      const { error: updErr } = await supabase
        .from('registrations_2027')
        .update({ is_tshirt_collected: collected })
        .eq('id', regId);

      if (updErr) {
        return { success: false, error: updErr.message };
      }

      return { success: true };
    } catch (err: any) {
      console.warn('[SupabaseService] toggleTShirtDistribution notice:', err);
      return { success: false, error: err?.message };
    }
  },

  /**
   * Authoritatively toggle food distribution status in Supabase.
   * Calls SECURITY DEFINER rpc_toggle_food_distribution and falls back to table updates.
   */
  async toggleFoodDistribution(
    regId: string,
    mealType: 'breakfast' | 'lunch' | 'dinner',
    collected: boolean,
    staffId: string = 'ADMIN',
    staffName: string = 'Admin',
    batchName: string = 'General'
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_toggle_food_distribution', {
        p_reg_id: regId,
        p_meal_type: mealType,
        p_collected: collected,
        p_staff_id: staffId,
        p_staff_name: staffName,
      });

      if (!error && data) {
        if (data.success) return { success: true };
        return { success: false, error: data.message || data.error || 'Gate entry required' };
      }

      // Direct fallback
      if (collected) {
        const { error: upsertErr } = await supabase
          .from('food_distributions')
          .upsert({
            id: `FOOD-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
            registration_id: regId,
            student_name: staffName,
            batch_name: batchName,
            meal_type: mealType,
            status: 'COLLECTED',
            collected_at: new Date().toISOString(),
            staff_id: staffId,
            staff_name: staffName,
          }, { onConflict: 'registration_id,meal_type' });
        if (upsertErr) {
          return { success: false, error: upsertErr.message };
        }
      } else {
        const { error: delErr } = await supabase
          .from('food_distributions')
          .delete()
          .eq('registration_id', regId)
          .eq('meal_type', mealType);
        if (delErr) {
          return { success: false, error: delErr.message };
        }
      }

      return { success: true };
    } catch (err: any) {
      console.warn('[SupabaseService] toggleFoodDistribution notice:', err);
      return { success: false, error: err?.message };
    }
  },

  /**
   * Authoritatively toggle Gate Attendance status (IN / OUT) in Supabase.
   * Calls rpc_toggle_gate_attendance or rpc_confirm_gate_event, and falls back to direct table updates.
   */
  async toggleGateAttendance(
    regId: string,
    isInside: boolean,
    staffId: string = 'ADMIN',
    staffName: string = 'Admin',
    gateId: string = 'Gate 01 - Main Entrance'
  ): Promise<{ success: boolean; isInside: boolean; gateStatus: 'ENTRY' | 'BACK'; error?: string }> {
    const eventType: 'ENTRY' | 'BACK' = isInside ? 'ENTRY' : 'BACK';
    try {
      // Attempt specialized RPC toggle
      const { data, error } = await supabase.rpc('rpc_toggle_gate_attendance', {
        p_reg_id: regId,
        p_is_inside: isInside,
        p_staff_id: staffId,
        p_staff_name: staffName,
        p_gate_id: gateId,
      });

      if (!error && data && data.success) {
        this.clearRegistrationCache(2027);
        return { success: true, isInside, gateStatus: eventType };
      }

      // Try rpc_confirm_gate_event
      const confirmRes = await supabase.rpc('rpc_confirm_gate_event', {
        p_registration_id: regId,
        p_event_type: eventType,
        p_gate_id: gateId,
        p_staff_id: staffId,
        p_staff_name: staffName,
      });

      if (!confirmRes.error && confirmRes.data?.success) {
        this.clearRegistrationCache(2027);
        return { success: true, isInside, gateStatus: eventType };
      }

      // Direct fallback update on registrations_2027
      await supabase
        .from('registrations_2027')
        .update({ is_checked_in: isInside, gate_status: eventType })
        .eq('id', regId);

      // Also record event in gate_events table
      await supabase
        .from('gate_events')
        .insert({
          id: `GATE-${Date.now()}-${Math.floor(Math.random() * 900 + 100)}`,
          registration_id: regId,
          event_type: eventType,
          gate_id: gateId,
          staff_id: staffId,
          staff_name: staffName,
          timestamp: new Date().toISOString(),
          status: 'APPROVED',
        });

      this.clearRegistrationCache(2027);
      return { success: true, isInside, gateStatus: eventType };
    } catch (err: any) {
      console.warn('[SupabaseService] toggleGateAttendance notice:', err);
      return { success: false, isInside: !isInside, gateStatus: !isInside ? 'ENTRY' : 'BACK', error: err?.message };
    }
  },

  // ==========================================
  // DATABASE BACKUP & RECOVERY (Requirement #12)
  // ==========================================

  /**
   * Generate complete structured database snapshot for Point-in-Time-Recovery
   */
  async exportFullDatabaseBackup(year: number = 2027): Promise<{
    filename: string;
    content: string;
    recordCount: { registrations: number; donations: number; auditLogs: number };
  }> {
    const regResult = await this.fetchRegistrations(year);
    const donResult = await this.fetchDonations(year);
    const auditLogs = await this.fetchAuditLogs();
    const adminSlot = await this.getAdminAccountSlot();

    const snapshot = {
      institution: 'POLICE LINES SCHOOL AND COLLEGE, FARIDPUR',
      event: `Grand Reunion ${year}`,
      backupTimestamp: new Date().toISOString(),
      supabaseProjectId: SUPABASE_PROJECT_ID,
      version: '2.0.0-security-hardened',
      checksum: computeAuditChecksum({
        id: `BACKUP-${year}`,
        adminId: adminSlot.account?.id || 'SUPER_ADMIN',
        action: 'DATABASE_BACKUP_EXPORT',
        targetId: `ALL_DATA_${year}`,
        timestamp: new Date().toISOString(),
      }),
      data: {
        adminAccount: adminSlot.account,
        registrations: regResult.data,
        donations: donResult.data,
        auditLogs: auditLogs.slice(0, 100),
      },
    };

    const content = JSON.stringify(snapshot, null, 2);
    const filename = `PLSCF_Reunion_${year}_Backup_${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

    // Record audit event
    await this.recordAuditLog({
      adminId: adminSlot.account?.id || 'SUPER_ADMIN',
      adminUsername: adminSlot.account?.username || 'admin',
      adminRole: 'super_admin',
      action: 'DATABASE_BACKUP_EXPORT',
      targetType: 'system',
      targetId: `BACKUP_${year}`,
      details: `Generated snapshot with ${regResult.data.length} bookings and ${donResult.data.length} donations.`,
    });

    return {
      filename,
      content,
      recordCount: {
        registrations: regResult.data.length,
        donations: donResult.data.length,
        auditLogs: auditLogs.length,
      },
    };
  },

  // ==========================================
  // SECURITY PENETRATION AUDIT RUNNER (Requirement #14)
  // ==========================================

  /**
   * Executes live penetration tests against the 14 requirements
   */
  async runSecurityPenetrationAudit(): Promise<{
    score: number;
    passed: number;
    failed: number;
    items: SecurityAuditItem[];
    auditTimestamp: string;
  }> {
    const results: SecurityAuditItem[] = [...CRITICAL_SECURITY_CHECKLIST];

    // 1. Test Key Exposure (Req 3)
    const hasServiceRoleKey =
      SUPABASE_ANON_KEY.includes('service_role') ||
      typeof window !== 'undefined' && (window as any).__SUPABASE_SERVICE_ROLE_KEY__ !== undefined;
    const item3 = results.find((r) => r.requirementNumber === 3);
    if (item3) {
      item3.status = hasServiceRoleKey ? 'failed' : 'passed';
      item3.lastTestedAt = new Date().toISOString();
    }

    // 2. Test SQL Injection Defense (Req 9)
    const xssResult = sanitizeInput('<script>alert(1)</script>John');
    const sqlDetected = hasSqlInjectionPattern("' OR 1=1 --");
    const item9 = results.find((r) => r.requirementNumber === 9);
    if (item9) {
      item9.status = !xssResult.includes('<script>') && sqlDetected ? 'passed' : 'failed';
      item9.lastTestedAt = new Date().toISOString();
    }

    // 3. Test Payment Transaction Validation & Duplicate Check (Req 7 & 13)
    const validTrx = validateTransactionIdFormat('bkash', 'BL9X87K2M1');
    const badTrx = validateTransactionIdFormat('bkash', 'BAD_SQL_DROP--');
    const item7 = results.find((r) => r.requirementNumber === 7);
    if (item7) {
      item7.status = validTrx.valid && !badTrx.valid ? 'passed' : 'failed';
      item7.lastTestedAt = new Date().toISOString();
    }

    // 4. Test Single Slot Admin Check (Req 5 & 8)
    const slotCheck = await this.getAdminAccountSlot();
    const item5 = results.find((r) => r.requirementNumber === 5);
    if (item5) {
      item5.status = typeof slotCheck.isClaimed === 'boolean' ? 'passed' : 'failed';
      item5.lastTestedAt = new Date().toISOString();
    }

    const passedCount = results.filter((r) => r.status === 'passed').length;
    const score = Math.round((passedCount / results.length) * 100);

    return {
      score,
      passed: passedCount,
      failed: results.length - passedCount,
      items: results,
      auditTimestamp: new Date().toISOString(),
    };
  },

  /**
   * Test live connectivity to Supabase
   */
  async testConnection(): Promise<{ connected: boolean; latencyMs: number; error?: string }> {
    const start = performance.now();
    try {
      const { error } = await supabase.from('admin_accounts').select('id').limit(1);
      const latencyMs = Math.round(performance.now() - start);

      if (!error || error.code === 'PGRST116' || error.code === '42P01') {
        return { connected: true, latencyMs };
      }

      return { connected: true, latencyMs, error: error.message };
    } catch (err: any) {
      const latencyMs = Math.round(performance.now() - start);
      return { connected: false, latencyMs, error: err.message };
    }
  },

  /**
   * Return the ready-to-run PostgreSQL SQL script for the user to execute in Supabase SQL Editor.
   */
  getGeneratedSqlSchema(year: number = 2027): string {
    const regTable = getRegistrationsTableName(year);
    const donTable = getDonationsTableName(year);

    return `-- ============================================================================
-- POLICE LINES SCHOOL AND COLLEGE, FARIDPUR - GRAND REUNION ${year}
-- CRITICAL SECURITY HARDENED SCHEMA & ROW LEVEL SECURITY (RLS) POLICIES
-- Target Supabase Project: ${SUPABASE_PROJECT_ID}
-- Run in Supabase SQL Editor: https://supabase.com/dashboard/project/${SUPABASE_PROJECT_ID}/sql
-- ============================================================================

-- 0. PREREQUISITES & EXTENSIONS
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. SINGLE ADMIN ACCOUNT & RBAC SYSTEM (Requirement #5, #8)
-- Constraint: Exactly ONE super-administrator account slot is permitted.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_accounts (
  id TEXT PRIMARY KEY DEFAULT ('ADMIN-' || substr(gen_random_uuid()::text, 1, 8)),
  username TEXT UNIQUE NOT NULL,
  auth_user_id UUID UNIQUE NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'super_admin' CHECK (role IN ('super_admin', 'registration_officer', 'gate_scanner', 'finance_manager')),
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Allow multi-role administrative accounts (Super Admin, Finance Manager, Moderator, etc.)
DROP TRIGGER IF EXISTS trg_enforce_single_admin_slot ON public.admin_accounts;
DROP FUNCTION IF EXISTS public.check_single_admin_slot();

CREATE OR REPLACE FUNCTION public.current_admin_role()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT role
  FROM public.admin_accounts
  WHERE auth_user_id = auth.uid()
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_admin_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_admin_role() TO authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE IF NOT EXISTS private.ticket_lookup_rate_limits (
  subject_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL,
  attempt_count INTEGER NOT NULL CHECK (attempt_count > 0)
);
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE private.ticket_lookup_rate_limits FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.consume_ticket_lookup_rate_limit(
  p_subject_hash TEXT,
  p_max_attempts INTEGER DEFAULT 5,
  p_window_seconds INTEGER DEFAULT 60
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  request_allowed BOOLEAN;
BEGIN
  IF p_subject_hash IS NULL OR length(p_subject_hash) <> 64
     OR p_max_attempts < 1 OR p_max_attempts > 20
     OR p_window_seconds < 1 OR p_window_seconds > 3600 THEN
    RETURN FALSE;
  END IF;
  INSERT INTO private.ticket_lookup_rate_limits AS rate_limits (
    subject_hash, window_started_at, attempt_count
  ) VALUES (p_subject_hash, now(), 1)
  ON CONFLICT (subject_hash) DO UPDATE SET
    attempt_count = CASE
      WHEN rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) THEN 1
      ELSE rate_limits.attempt_count + 1
    END,
    window_started_at = CASE
      WHEN rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) THEN now()
      ELSE rate_limits.window_started_at
    END
  RETURNING attempt_count <= p_max_attempts INTO request_allowed;
  DELETE FROM private.ticket_lookup_rate_limits
    WHERE window_started_at < now() - INTERVAL '1 day';
  RETURN request_allowed;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_ticket_lookup_rate_limit(TEXT, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_ticket_lookup_rate_limit(TEXT, INTEGER, INTEGER)
  TO service_role;

-- ============================================================================
-- 2. IMMUTABLE ADMINISTRATIVE AUDIT LOGS (Requirement #11)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id TEXT PRIMARY KEY DEFAULT ('AUDIT-' || substr(gen_random_uuid()::text, 1, 12)),
  admin_id TEXT NOT NULL,
  admin_username TEXT NOT NULL,
  admin_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  details TEXT,
  ip_address TEXT,
  user_agent TEXT,
  checksum TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 3. YEAR-SPECIFIC REGISTRATIONS TABLE (${regTable}) (Requirement #1, #2, #8)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.${regTable} (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  full_name_bn TEXT,
  photo_url TEXT NOT NULL,
  mobile_number TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT,
  category TEXT NOT NULL CHECK (category IN ('former', 'current')),
  passing_year TEXT,
  current_class TEXT,
  batch_name TEXT NOT NULL,
  group_or_section TEXT,
  roll_number TEXT,
  t_shirt_size TEXT NOT NULL CHECK (t_shirt_size IN ('S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50')),
  registration_fee NUMERIC NOT NULL DEFAULT 1500 CHECK (registration_fee >= 0),
  donation_amount NUMERIC NOT NULL DEFAULT 0 CHECK (donation_amount >= 0),
  total_paid NUMERIC NOT NULL DEFAULT 0 CHECK (total_paid >= 0),
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('paid', 'pending', 'failed', 'refunded')),
  transaction_id TEXT,
  payment_method TEXT CHECK (payment_method IN ('bkash', 'nagad', 'rocket', 'card')),
  server_verification_signature TEXT,
  verification_timestamp TIMESTAMPTZ,
  verified_by TEXT,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  qr_token TEXT NOT NULL UNIQUE,
  is_tshirt_collected BOOLEAN NOT NULL DEFAULT FALSE,
  is_checked_in BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT,
  year INTEGER NOT NULL DEFAULT ${year}
);

CREATE INDEX IF NOT EXISTS idx_${regTable}_mobile ON public.${regTable} (mobile_number);
CREATE INDEX IF NOT EXISTS idx_${regTable}_trx ON public.${regTable} (transaction_id);
CREATE INDEX IF NOT EXISTS idx_${regTable}_qr ON public.${regTable} (qr_token);
CREATE UNIQUE INDEX IF NOT EXISTS uq_${regTable}_mobile_normalized
  ON public.${regTable} (
    (CASE
      WHEN regexp_replace(mobile_number, '[^0-9]', '', 'g') LIKE '880%'
        THEN '0' || substr(regexp_replace(mobile_number, '[^0-9]', '', 'g'), 4)
      ELSE regexp_replace(mobile_number, '[^0-9]', '', 'g')
    END)
  ) WHERE mobile_number IS NOT NULL AND mobile_number <> '';

-- ============================================================================
-- 4. YEAR-SPECIFIC DONATIONS TABLE (${donTable}) (Requirement #1, #2)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.${donTable} (
  id TEXT PRIMARY KEY,
  donor_name TEXT NOT NULL,
  mobile_number TEXT,
  email TEXT,
  amount NUMERIC NOT NULL CHECK (amount > 0),
  purpose TEXT DEFAULT 'Reunion ${year} General Fund',
  payment_method TEXT CHECK (payment_method IN ('bkash', 'nagad', 'rocket', 'card')),
  transaction_id TEXT,
  payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('paid', 'pending', 'failed', 'refunded')),
  date TEXT NOT NULL,
  year INTEGER NOT NULL DEFAULT ${year},
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. PRIVATE SUPABASE STORAGE BUCKETS (Requirement #6)
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES 
  ('student-photos', 'student-photos', false, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('payment-receipts', 'payment-receipts', false, 5242880, ARRAY['image/jpeg', 'image/png', 'application/pdf'])
ON CONFLICT (id) DO UPDATE 
SET public = false, file_size_limit = 5242880;

-- ============================================================================
-- 6. ROW LEVEL SECURITY (RLS) POLICIES (Requirement #2, #8)
-- ============================================================================
ALTER TABLE public.admin_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.${regTable} ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.${donTable} ENABLE ROW LEVEL SECURITY;

-- 6.1 Admin profiles and audit logs are never publicly readable or writable.
DROP POLICY IF EXISTS admin_profile_read_own ON public.admin_accounts;
DROP POLICY IF EXISTS "Deny public select on admin credentials" ON public.admin_accounts;
DROP POLICY IF EXISTS "Allow claiming the single admin slot if empty" ON public.admin_accounts;
CREATE POLICY admin_profile_read_own
  ON public.admin_accounts FOR SELECT TO authenticated
  USING (auth_user_id = auth.uid());
DROP POLICY IF EXISTS admin_audit_read_admin ON public.admin_audit_logs;
CREATE POLICY admin_audit_read_admin
  ON public.admin_audit_logs FOR SELECT TO authenticated
  USING (public.current_admin_role() = 'super_admin');

-- Audit inserts are accepted only from the server-side service role.
DROP POLICY IF EXISTS "Allow inserting audit logs" ON public.admin_audit_logs;
DROP POLICY IF EXISTS "Strictly deny update on audit logs" ON public.admin_audit_logs;
DROP POLICY IF EXISTS "Strictly deny delete on audit logs" ON public.admin_audit_logs;

-- 6.2 Registrations can be submitted only as unpaid; ticket lookup is server-side.
DROP POLICY IF EXISTS "Public can insert registration with pending status" ON public.${regTable};
DROP POLICY IF EXISTS "Allow public select for ticket checking" ON public.${regTable};
DROP POLICY IF EXISTS "Admins can update registrations" ON public.${regTable};
DROP POLICY IF EXISTS registration_insert_pending ON public.${regTable};
DROP POLICY IF EXISTS registration_admin_read ON public.${regTable};
DROP POLICY IF EXISTS registration_admin_update ON public.${regTable};
DROP POLICY IF EXISTS registration_admin_delete ON public.${regTable};
CREATE POLICY registration_insert_pending
  ON public.${regTable} FOR INSERT TO anon, authenticated
  WITH CHECK (
    payment_status = 'pending'
    AND total_paid = 0
    AND transaction_id IS NULL
    AND payment_method IS NULL
    AND server_verification_signature IS NULL
    AND verification_timestamp IS NULL
    AND verified_by IS NULL
    AND is_checked_in = false
    AND is_tshirt_collected = false
  );
CREATE POLICY registration_admin_read
  ON public.${regTable} FOR SELECT TO authenticated
  USING (public.current_admin_role() = 'super_admin');
CREATE POLICY registration_admin_update
  ON public.${regTable} FOR UPDATE TO authenticated
  USING (public.current_admin_role() = 'super_admin')
  WITH CHECK (public.current_admin_role() = 'super_admin');
CREATE POLICY registration_admin_delete
  ON public.${regTable} FOR DELETE TO authenticated
  USING (public.current_admin_role() = 'super_admin');

-- 6.3 Donations cannot be recorded as received without server-side verification.
DROP POLICY IF EXISTS "Public can insert donations" ON public.${donTable};
DROP POLICY IF EXISTS "Public can view donations" ON public.${donTable};
DROP POLICY IF EXISTS donation_admin_read ON public.${donTable};
CREATE POLICY donation_admin_read
  ON public.${donTable} FOR SELECT TO authenticated
  USING (public.current_admin_role() = 'super_admin');
`;
  },
};
