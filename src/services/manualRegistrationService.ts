/**
 * Manual Registration & Super Admin Approval Service
 * Police Lines School & College, Faridpur — Grand Reunion 2027
 *
 * Manages the dedicated Manual Registration Database (`manual_registrations`),
 * staff ownership & field-level financial protection, Super Admin payment
 * verification, and idempotent approval-based synchronization into the
 * Main Registration Database (`registrations_2027`) & Centralized Card System.
 */

import { RegistrationRecord, ManualRegistrationInput, ManualRegistrationCategory } from '../types';
import { AppStore } from './store';
import { supabase, fromRegistrationDbRow } from './supabase';
import { PayStationService } from './paystation';
import { generateUniqueSixCharToken, isValidSixCharToken } from '../utils/tokenGenerator';
import { sanitizeInput } from '../utils/security';
import {
  isValidBangladeshiMobile,
  normalizeBangladeshiMobileNumber,
  isGuardianEligible,
  calculateGatewayCharge,
} from '../utils/rules';
import { FinancialService } from './financialService';
import {
  StudentPhotoStorageService,
  isBase64DataUrl,
  extractStoragePathFromPublicUrl,
} from './studentPhotoStorageService';
import { IdCardStore } from './idCardStore';

export const MANUAL_REG_STORAGE_KEY = 'plscf_manual_registrations_v1';
export const EVENT_MANUAL_REG_SYNC = 'plscf_manual_registrations_synced';

/**
 * Execute an authoritative Supabase RPC and fail closed on any transport, SQL,
 * RLS, or business-rule error so callers never create localStorage-only phantoms.
 */
async function executeAuthoritativeRpc<
  T extends { success?: boolean; error?: string; message?: string } = Record<string, any>
>(
  fnName: string,
  params: Record<string, any>
): Promise<{ ok: true; data: T | null } | { ok: false; error: string }> {
  try {
    const { data, error } = await supabase.rpc(fnName, params);
    if (error) {
      return {
        ok: false,
        error: error.message || `Database RPC "${fnName}" failed.`,
      };
    }
    if (data && typeof data === 'object' && (data as T).success === false) {
      return {
        ok: false,
        error: (data as T).message || (data as T).error || `Server rejected "${fnName}".`,
      };
    }
    return { ok: true, data: (data as T) ?? null };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || `Failed to execute database RPC "${fnName}".`,
    };
  }
}

const PROTECTED_FINANCIAL_OR_APPROVAL_FIELDS = [
  'registrationFee',
  'parentFee',
  'donationAmount',
  'totalPaid',
  'financialAmount',
  'financialApprovalStatus',
  'financialApprovedBy',
  'financialApprovedAt',
  'financialRejectedBy',
  'financialRejectedAt',
  'paymentStatus',
  'registrationApprovalStatus',
  'approvedBy',
  'approvedAt',
  'rejectedBy',
  'rejectedAt',
  'qrToken',
] as const;

export interface ManualRegistrationResult {
  success: boolean;
  registration?: RegistrationRecord;
  error?: string;
}

export interface ManualApprovalResult {
  success: boolean;
  registration?: RegistrationRecord;
  error?: string;
}

export interface ManualDeleteResult {
  success: boolean;
  id?: string;
  deletedMainRows?: number;
  deletedGuardianRows?: number;
  voidedHandCashCollections?: number;
  voidedCashTransactions?: number;
  voidedBankSettlements?: number;
  error?: string;
}

export interface StudentGuardianLookupResult {
  success: boolean;
  source?: 'registrations_2027' | 'manual_registrations';
  isApprovedInMain?: boolean;
  eligible?: boolean;
  alreadyHasGuardian?: boolean;
  existingGuardianId?: string | null;
  existingGuardianApprovalStatus?: string | null;
  existingGuardianPaymentStatus?: string | null;
  student?: {
    id: string;
    fullName: string;
    fullNameBn?: string | null;
    category: 'former' | 'current';
    gender?: 'male' | 'female';
    batchName: string;
    passingYear?: string | null;
    currentClass?: string | null;
    mobileNumber: string;
    studentId?: string | null;
    paymentStatus: string;
    registrationApprovalStatus: string;
    registrationType?: string;
  };
  error?: string;
}

export interface ManualFinancialBreakdown {
  totalApprovedCollection: number;
  totalPendingCollection: number;
  totalRejectedCollection: number;
  totalOnlineCollection: number;
  totalManualCollection: number;
  totalManualCashCollection?: number;
  totalManualElectronicCollection?: number;
}

export interface ManualRegistrationStats {
  total: number;
  pendingReg: number;
  approvedReg: number;
  rejectedReg: number;
  pendingPaymentCount: number;
  pendingPaymentAmount: number;
  approvedPaymentAmount: number;
  rejectedPaymentAmount: number;
}

const memoryManualStore: Record<string, string> = {};
let manualLocalStorageFailed = false;

function readManualStorage(): RegistrationRecord[] {
  // If localStorage previously threw (e.g. origin 5MB quota full from other stores),
  // trust the fresher in-memory snapshot instead of returning stale/empty localStorage data.
  if (manualLocalStorageFailed && memoryManualStore[MANUAL_REG_STORAGE_KEY]) {
    try {
      return JSON.parse(memoryManualStore[MANUAL_REG_STORAGE_KEY]) as RegistrationRecord[];
    } catch {}
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(MANUAL_REG_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw) as RegistrationRecord[];
      }
    }
  } catch {}
  try {
    const raw = memoryManualStore[MANUAL_REG_STORAGE_KEY];
    return raw ? (JSON.parse(raw) as RegistrationRecord[]) : [];
  } catch {}
  return [];
}

function writeManualStorage(records: RegistrationRecord[]): void {
  const json = JSON.stringify(records);
  memoryManualStore[MANUAL_REG_STORAGE_KEY] = json;
  let storedOk = false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(MANUAL_REG_STORAGE_KEY, json);
        storedOk = true;
      } catch {
        // Fallback when inline base64 documentUrl blobs exceed localStorage quota (keeps full copy in memory & Supabase)
        try {
          const slim = records.map((r) =>
            r.documentUrl && r.documentUrl.startsWith('data:') && r.documentUrl.length > 50000
              ? { ...r, documentUrl: undefined }
              : r
          );
          window.localStorage.setItem(MANUAL_REG_STORAGE_KEY, JSON.stringify(slim));
          storedOk = true;
        } catch {
          // Total origin quota is full (from other caches) — drop stale key so reads fall back to memoryManualStore
          try {
            window.localStorage.removeItem(MANUAL_REG_STORAGE_KEY);
          } catch {}
        }
      }
    }
  } catch {}
  manualLocalStorageFailed = !storedOk;
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(EVENT_MANUAL_REG_SYNC, { detail: records }));
    } catch {}
  }
}

function normalizePaymentMethodKey(method?: string): RegistrationRecord['paymentMethod'] {
  const m = (method || 'cash').trim().toLowerCase();
  if (m === 'paystation') return 'paystation';
  if (m === 'bkash' || m === 'direct bkash' || m === 'direct_bkash') return 'bkash';
  if (m === 'nagad') return 'nagad';
  if (m === 'rocket') return 'rocket';
  if (m === 'card' || m === 'amex') return 'card';
  if (m === 'bank transfer' || m === 'bank_transfer' || m === 'bank') return 'bank_transfer';
  return 'cash';
}

function resolveManualGatewayProvider(method?: string, explicitProvider?: string): string {
  const p = (explicitProvider || '').trim().toUpperCase();
  if (p === 'MANUAL_CASH' || p === 'MANUAL_BKASH' || p === 'MANUAL_BANK' || p === 'PAYSTATION') {
    return p;
  }
  const m = (method || 'cash').trim().toLowerCase();
  if (m === 'paystation') return 'PAYSTATION';
  if (m === 'bank transfer' || m === 'bank_transfer' || m === 'bank') return 'MANUAL_BANK';
  if (m === 'bkash' || m === 'direct bkash' || m === 'direct_bkash') return 'MANUAL_BKASH';
  return 'MANUAL_CASH';
}

export class ManualRegistrationService {
  /**
   * Read all manual registrations from dedicated manual storage.
   * Also merges any legacy unmigrated manual rows if present in AppStore.
   */
  static getManualRegistrations(): RegistrationRecord[] {
    const dedicated = readManualStorage();
    const map = new Map<string, RegistrationRecord>();
    for (const r of dedicated) {
      map.set(r.id, r);
    }
    // Merge any legacy manual rows from AppStore that aren't already in dedicated storage
    for (const r of AppStore.getRegistrations()) {
      if (r.isManualRegistration && !map.has(r.id)) {
        map.set(r.id, r);
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.registeredAt || 0).getTime() - new Date(a.registeredAt || 0).getTime()
    );
  }

  static saveManualRegistrations(records: RegistrationRecord[]): void {
    writeManualStorage(records);
  }

  /**
   * Authoritative manual record lookup: checks memory/localStorage cache first,
   * then falls back directly to Supabase `manual_registrations` so actions never
   * fail with "Registration not found" when browser storage is full, stale, or evicted.
   */
  private static async resolveManualRecord(registrationId: string): Promise<RegistrationRecord | undefined> {
    const cleanId = (registrationId || '').trim().toUpperCase();
    if (!cleanId) return undefined;

    const cached = this.getManualRegistrations().find((r) => (r.id || '').toUpperCase() === cleanId);
    if (cached) return cached;

    try {
      const { data, error } = await supabase
        .from('manual_registrations')
        .select('*')
        .eq('id', registrationId.trim())
        .maybeSingle();

      if (!error && data) {
        const mapped: RegistrationRecord = {
          ...fromRegistrationDbRow(data),
          isManualRegistration: true,
        };
        const existingList = readManualStorage();
        if (!existingList.some((r) => (r.id || '').toUpperCase() === cleanId)) {
          writeManualStorage([mapped, ...existingList]);
        }
        return mapped;
      }
    } catch (err) {
      console.warn('[ManualRegistrationService] resolveManualRecord fallback notice:', err);
    }

    return undefined;
  }

  static findManualRegistration(identifier: string): RegistrationRecord | undefined {
    const clean = (identifier || '').trim().toUpperCase();
    if (!clean) return undefined;
    const strippedId = clean.replace(/^PAR-/i, '');
    const strippedToken = clean.replace(/^P-/i, '');

    return this.getManualRegistrations().find((r) => {
      const id = (r.id || '').toUpperCase();
      const token = (r.qrToken || '').toUpperCase();
      const mobile = normalizeBangladeshiMobileNumber(r.mobileNumber || '');
      const sid = (r.studentId || '').toUpperCase();
      return (
        id === clean ||
        id === strippedId ||
        token === clean ||
        token === strippedToken ||
        (sid && sid === clean) ||
        (mobile && mobile === normalizeBangladeshiMobileNumber(clean))
      );
    });
  }

  /**
   * Scope manual registrations by logged-in Desk Staff ownership unless Super Admin
   */
  static getRegistrationsForStaff(staffId: string, isSuperAdmin: boolean): RegistrationRecord[] {
    const all = this.getManualRegistrations();
    if (isSuperAdmin) return all;
    return all.filter((r) => (r.createdByAdminId || '') === staffId);
  }

  /**
   * Compute dynamic counters for Staff Dashboard & Super Admin Approval Dashboard
   */
  static getStats(records: RegistrationRecord[]): ManualRegistrationStats {
    let pendingReg = 0;
    let approvedReg = 0;
    let rejectedReg = 0;
    let pendingPaymentCount = 0;
    let pendingPaymentAmount = 0;
    let approvedPaymentAmount = 0;
    let rejectedPaymentAmount = 0;

    for (const r of records) {
      const regStatus = r.registrationApprovalStatus || 'pending';
      if (regStatus === 'approved') approvedReg++;
      else if (regStatus === 'rejected') rejectedReg++;
      else pendingReg++;

      const amt = Number(r.financialAmount) || 0;
      const finStatus = r.financialApprovalStatus || (amt > 0 ? 'pending' : 'none');

      if (finStatus === 'pending' || (regStatus === 'pending' && r.paymentStatus === 'pending' && amt > 0)) {
        pendingPaymentCount++;
        pendingPaymentAmount += amt;
      } else if (finStatus === 'approved') {
        approvedPaymentAmount += Number(r.totalPaid) || amt;
      } else if (finStatus === 'rejected') {
        rejectedPaymentAmount += amt;
      }
    }

    return {
      total: records.length,
      pendingReg,
      approvedReg,
      rejectedReg,
      pendingPaymentCount,
      pendingPaymentAmount,
      approvedPaymentAmount,
      rejectedPaymentAmount,
    };
  }

  /**
   * Sync dedicated manual_registrations table from Supabase
   */
  static async syncFromSupabase(): Promise<RegistrationRecord[]> {
    try {
      const { data, error } = await supabase
        .from('manual_registrations')
        .select('*')
        .order('registered_at', { ascending: false });

      if (!error && Array.isArray(data)) {
        const mapped = data.map((row) => ({
          ...fromRegistrationDbRow(row),
          isManualRegistration: true,
        }));
        writeManualStorage(mapped);
        return mapped;
      }
    } catch (err) {
      console.warn('[ManualRegistrationService] syncFromSupabase notice:', err);
    }
    return this.getManualRegistrations();
  }

  /**
   * Look up an existing Former or Current Student by registration number for Venue Guardian Registration.
   */
  static async lookupStudentForGuardian(studentRegId: string): Promise<StudentGuardianLookupResult> {
    const cleanId = (studentRegId || '').trim().toUpperCase();
    if (!cleanId) {
      return { success: false, error: 'Please enter a Student Registration Number.' };
    }

    try {
      const { data, error } = await supabase.rpc('rpc_lookup_student_for_manual_guardian', {
        p_student_reg_id: cleanId,
      });
      if (!error && data && typeof data === 'object' && 'success' in data) {
        return data as StudentGuardianLookupResult;
      }
    } catch {
      // Fallback to local synchronized state when offline / unit tests
    }

    const mainStudent = AppStore.getRegistrations().find((r) => r.id.toUpperCase() === cleanId);
    const manualRows = this.getManualRegistrations();
    const manualStudent = manualRows.find(
      (r) =>
        r.id.toUpperCase() === cleanId &&
        (r.category === 'former' || r.category === 'current') &&
        r.registrationApprovalStatus !== 'rejected'
    );
    const student = mainStudent || manualStudent;

    if (!student) {
      return {
        success: false,
        error: `No active Former or Current Student registration found for "${cleanId}".`,
      };
    }

    const eligible = isGuardianEligible(
      student.category === 'current' ? 'current' : 'former',
      student.gender,
      student.currentClass
    );

    const existingManualGuardian = manualRows.find(
      (r) =>
        String(r.registrationCategory || r.category).toLowerCase() === 'guardian' &&
        (r.linkedStudentRegId || '').toUpperCase() === cleanId &&
        r.registrationApprovalStatus !== 'rejected' &&
        r.paymentStatus !== 'rejected'
    );
    const alreadyHasGuardian = Boolean(student.hasParent || existingManualGuardian);

    return {
      success: true,
      source: mainStudent ? 'registrations_2027' : 'manual_registrations',
      isApprovedInMain: Boolean(mainStudent),
      eligible,
      alreadyHasGuardian,
      existingGuardianId: existingManualGuardian?.id || student.guardianRegistrationId || (student.hasParent ? `${student.id}-GRD` : null),
      existingGuardianApprovalStatus: existingManualGuardian?.registrationApprovalStatus || (student.hasParent ? 'approved' : null),
      existingGuardianPaymentStatus: existingManualGuardian?.paymentStatus || (student.hasParent ? student.paymentStatus : null),
      student: {
        id: student.id,
        fullName: student.fullName,
        fullNameBn: student.fullNameBn || null,
        category: student.category === 'current' ? 'current' : 'former',
        gender: student.gender,
        batchName: student.batchName,
        passingYear: student.passingYear || null,
        currentClass: student.currentClass || null,
        mobileNumber: student.mobileNumber,
        studentId: student.studentId || null,
        paymentStatus: student.paymentStatus,
        registrationApprovalStatus: student.registrationApprovalStatus || 'approved',
        registrationType: student.registrationType,
      },
    };
  }

  /**
   * Generates a collision-resistant Registration ID checked against both databases
   */
  static generateUniqueManualRegId(category: ManualRegistrationCategory): string {
    const existingIds = new Set([
      ...AppStore.getRegistrations().map((r) => r.id.toUpperCase()),
      ...this.getManualRegistrations().map((r) => r.id.toUpperCase()),
    ]);
    const prefix =
      category === 'current'
        ? 'PLSCF-2027-C'
        : category === 'guardian'
        ? 'PLSCF-2027-G'
        : 'PLSCF-2027-F';

    for (let i = 0; i < 60; i++) {
      const candidate = `${prefix}${Math.floor(1000 + Math.random() * 9000)}`;
      if (!existingIds.has(candidate)) {
        return candidate;
      }
    }
    return `${prefix}${Date.now().toString().slice(-4)}`;
  }

  /**
   * Desk Staff manual registration submission.
   * Saves ONLY to the dedicated Manual Registration database (`manual_registrations`).
   * Does NOT insert into the main approved registrations database (`registrations_2027`) until Super Admin approves.
   */
  static async createManualRegistration(
    input: ManualRegistrationInput,
    adminUser: { id: string; name: string }
  ): Promise<ManualRegistrationResult> {
    try {
      // 1. Validate core student fields
      const cleanName = sanitizeInput(input.fullName || '').trim();
      if (!cleanName) {
        return { success: false, error: 'Student Full Name is required.' };
      }

      const cleanMobile = (input.mobileNumber || '').trim();
      if (!cleanMobile || !isValidBangladeshiMobile(cleanMobile)) {
        return {
          success: false,
          error: 'Please enter a valid 11-digit Bangladeshi mobile number starting with 01.',
        };
      }
      const normalizedMobile = normalizeBangladeshiMobileNumber(cleanMobile);

      const cleanBatch = sanitizeInput(input.batchName || '').trim();
      if (!cleanBatch) {
        return { success: false, error: 'Batch or Passing Year is required.' };
      }

      const cleanGender = typeof input.gender === 'string' ? input.gender.trim().toLowerCase() : '';
      if (cleanGender !== 'male' && cleanGender !== 'female') {
        return { success: false, error: 'Gender selection (Male or Female) is required.' };
      }

      // 2. Manual payment & custom principal validation (Hand Cash / Direct bKash / Bank Transfer / PayStation)
      const methodLabel = (input.financialMethod || '').trim();
      const rawFinAmountInput = input.financialAmount;
      const hasPaymentEntry =
        Boolean(methodLabel) || rawFinAmountInput !== undefined || input.gatewayProvider === 'PAYSTATION';
      let finAmt = 0;

      if (rawFinAmountInput !== undefined) {
        const parsedAmt = Number(rawFinAmountInput);
        if (!Number.isFinite(parsedAmt) || parsedAmt <= 0 || parsedAmt > 1000000) {
          return {
            success: false,
            error: 'INVALID_AMOUNT: Payment amount must be a valid finite number greater than ৳0.',
          };
        }
        finAmt = Math.round(parsedAmt * 100) / 100;
      } else if (methodLabel) {
        return {
          success: false,
          error: 'INVALID_AMOUNT: Please enter the payment amount (must be greater than ৳0).',
        };
      }

      const cleanRef = sanitizeInput(input.financialReference || '').trim();
      const resolvedProvider = resolveManualGatewayProvider(methodLabel || 'cash', input.gatewayProvider);

      if ((resolvedProvider === 'MANUAL_BKASH' || resolvedProvider === 'MANUAL_BANK') && hasPaymentEntry) {
        if (!cleanRef) {
          return {
            success: false,
            error: `Transaction ID or Payment Token ID is mandatory for ${methodLabel || resolvedProvider} payments.`,
          };
        }
      }

      // 2b. Standalone Guardian category checks
      const isGuardianCategory = input.category === 'guardian';
      let linkedStudentName = input.linkedStudentName ? sanitizeInput(input.linkedStudentName).trim() : undefined;
      let linkedStudentCategory = input.linkedStudentCategory;
      let linkedStudentBatch = input.linkedStudentBatch ? sanitizeInput(input.linkedStudentBatch).trim() : undefined;
      const cleanLinkedStudentRegId = (input.linkedStudentRegId || '').trim().toUpperCase();

      if (isGuardianCategory) {
        if (!cleanLinkedStudentRegId) {
          return {
            success: false,
            error: 'STUDENT_REG_REQUIRED: Linked Student Registration Number is required for Guardian registration.',
          };
        }
        const rel = sanitizeInput(input.parentRelation || '').trim();
        if (!['Father', 'Mother', 'Sister', 'Husband'].includes(rel)) {
          return {
            success: false,
            error: 'Guardian relation must be Father, Mother, Sister, or Husband.',
          };
        }
        if (!(input.parentPhotoUrl || input.photoUrl || '').trim()) {
          return {
            success: false,
            error: 'Guardian portrait photo is required.',
          };
        }
        const lookup = await this.lookupStudentForGuardian(cleanLinkedStudentRegId);
        if (!lookup.success || !lookup.student) {
          return { success: false, error: lookup.error || 'Linked student registration could not be found.' };
        }
        if (!lookup.eligible) {
          return {
            success: false,
            error: 'GUARDIAN_NOT_ELIGIBLE: Linked student is not eligible for a Guardian pass under reunion policy.',
          };
        }
        if (lookup.alreadyHasGuardian) {
          return {
            success: false,
            error: `DUPLICATE_GUARDIAN: Student ${cleanLinkedStudentRegId} already has an existing/pending Guardian (${lookup.existingGuardianId || 'Registered'}). Duplicate guardian fees are blocked.`,
          };
        }
        linkedStudentName = lookup.student.fullName;
        linkedStudentCategory = lookup.student.category;
        linkedStudentBatch = lookup.student.batchName;
      }

      // 3. Duplicate checks across BOTH Main Database (registrations_2027) AND Manual Database (manual_registrations)
      const allMain = AppStore.getRegistrations();
      const allManual = this.getManualRegistrations().filter((r) => r.registrationApprovalStatus !== 'rejected');
      const combined = [...allMain, ...allManual];

      if (input.studentId && input.studentId.trim()) {
        const cleanStudentId = input.studentId.trim().toUpperCase();
        const dupStudentId = combined.find(
          (r) => r.studentId && r.studentId.trim().toUpperCase() === cleanStudentId
        );
        if (dupStudentId) {
          return {
            success: false,
            error: `DUPLICATE_RECORD: Student ID "${cleanStudentId}" is already registered (${dupStudentId.fullName}, ID: ${dupStudentId.id}).`,
          };
        }
      }

      const dupMobile = combined.find(
        (r) =>
          normalizeBangladeshiMobileNumber(r.mobileNumber) === normalizedMobile &&
          r.fullName.trim().toLowerCase() === cleanName.toLowerCase()
      );
      if (dupMobile) {
        return {
          success: false,
          error: `DUPLICATE_RECORD: Student "${cleanName}" with mobile ${cleanMobile} is already registered (ID: ${dupMobile.id}).`,
        };
      }

      // 4. ID and Token Generation (unique across both tables)
      const regId = this.generateUniqueManualRegId(input.category);
      const existingTokens = new Set(
        combined.map((r) => r.qrToken).filter((t) => isValidSixCharToken(t))
      );
      const qrToken = generateUniqueSixCharToken(existingTokens);

      // 5. Financial statuses: NEVER auto-verified! Authoritative custom principal takes precedence.
      const finStatus = finAmt > 0 ? 'pending' : 'none';
      const configuredParentFee = AppStore.getFeeSettings().parentFee ?? 1500;
      const parentFee = isGuardianCategory
        ? finAmt
        : input.hasParent
        ? Number(input.parentFee ?? configuredParentFee)
        : 0;
      const authoritativeRegPrincipal =
        finAmt > 0
          ? isGuardianCategory
            ? finAmt
            : Math.max(0, finAmt - parentFee)
          : Number(input.registrationFee) ||
            (input.category === 'current' ? 500 : isGuardianCategory ? configuredParentFee : 1500);
      const computedGatewayCharge =
        resolvedProvider === 'PAYSTATION' && finAmt > 0
          ? Number(input.gatewayCharge ?? calculateGatewayCharge(finAmt, 'paystation'))
          : 0;

      // 6. Upload photos to Supabase Storage if data URLs
      let photoStoragePath: string | null =
        input.photoStoragePath || extractStoragePathFromPublicUrl(input.photoUrl) || null;
      let finalPhotoUrl =
        input.photoUrl && !input.photoUrl.includes('images.unsplash.com') ? input.photoUrl : '';

      if (input.photoUrl && isBase64DataUrl(input.photoUrl)) {
        try {
          const uploadRes = await StudentPhotoStorageService.uploadStudentPhoto({
            fileOrDataUrl: input.photoUrl,
            registrationId: regId,
            batchYear: input.passingYear,
            category: input.category === 'current' ? 'current' : 'former',
            currentClass: input.currentClass,
            isParent: isGuardianCategory,
          });
          if (uploadRes.success && uploadRes.publicUrl) {
            photoStoragePath = uploadRes.storagePath;
            finalPhotoUrl = uploadRes.publicUrl;
          }
        } catch (uploadErr) {
          console.warn('[ManualRegistration] Student photo upload warning:', uploadErr);
        }
      }

      let parentPhotoStoragePath: string | null =
        input.parentPhotoStoragePath || extractStoragePathFromPublicUrl(input.parentPhotoUrl) || null;
      let finalParentPhotoUrl = input.parentPhotoUrl || '';

      if (input.hasParent && input.parentPhotoUrl && isBase64DataUrl(input.parentPhotoUrl)) {
        try {
          const uploadParentRes = await StudentPhotoStorageService.uploadStudentPhoto({
            fileOrDataUrl: input.parentPhotoUrl,
            registrationId: regId,
            batchYear: input.passingYear,
            category: input.category === 'current' ? 'current' : 'former',
            currentClass: input.currentClass,
            isParent: true,
          });
          if (uploadParentRes.success && uploadParentRes.publicUrl) {
            parentPhotoStoragePath = uploadParentRes.storagePath;
            finalParentPhotoUrl = uploadParentRes.publicUrl;
          }
        } catch (uploadErr) {
          console.warn('[ManualRegistration] Parent photo upload warning:', uploadErr);
        }
      }

      // 7. Build Manual Registration record (Pending Approval & Pending Verification)
      const newRecord: RegistrationRecord = {
        id: regId,
        fullName: cleanName,
        fullNameBn: input.fullNameBn ? sanitizeInput(input.fullNameBn).trim() : undefined,
        photoUrl: isGuardianCategory ? (finalParentPhotoUrl || finalPhotoUrl) : finalPhotoUrl,
        photoStoragePath: photoStoragePath || undefined,
        mobileNumber: normalizedMobile,
        email: input.email ? sanitizeInput(input.email).trim() : null,
        address: sanitizeInput(input.address || 'Faridpur'),
        category: input.category === 'current' ? 'current' : 'former',
        registrationCategory: input.category,
        participantType: isGuardianCategory ? 'guardian' : undefined,
        linkedStudentRegId: isGuardianCategory ? cleanLinkedStudentRegId : undefined,
        linkedStudentName: isGuardianCategory ? linkedStudentName : undefined,
        linkedStudentCategory: isGuardianCategory ? linkedStudentCategory : undefined,
        linkedStudentBatch: isGuardianCategory ? linkedStudentBatch : undefined,
        studentRegistrationId: isGuardianCategory ? cleanLinkedStudentRegId : undefined,
        studentId: input.studentId ? sanitizeInput(input.studentId).trim().toUpperCase() : undefined,
        passingYear: input.passingYear ? sanitizeInput(input.passingYear).trim() : undefined,
        lastClassAttended: input.lastClassAttended ? sanitizeInput(input.lastClassAttended).trim() : undefined,
        currentClass: input.currentClass ? sanitizeInput(input.currentClass).trim() : undefined,
        batchName: isGuardianCategory && !cleanBatch ? `Guardian · ${linkedStudentBatch || cleanLinkedStudentRegId}` : cleanBatch,
        groupOrSection: input.groupOrSection ? sanitizeInput(input.groupOrSection).trim() : undefined,
        rollNumber: input.rollNumber ? sanitizeInput(input.rollNumber).trim() : undefined,
        tShirtSize: isGuardianCategory ? ('N/A' as any) : (input.tShirtSize || 'L'),
        registrationFee: authoritativeRegPrincipal,
        donationAmount: 0,
        gatewayCharge: computedGatewayCharge,
        gatewayProvider: resolvedProvider,
        gatewayInvoiceNumber: input.gatewayInvoiceNumber,
        totalPaid: 0, // Strictly 0 until verified / Super Admin approves
        paymentStatus: 'pending',
        transactionId: cleanRef,
        paymentMethod: normalizePaymentMethodKey(methodLabel || 'Cash'),
        registeredAt: new Date().toISOString(),
        qrToken,
        isTShirtCollected: false,
        isCheckedIn: false,
        gender: cleanGender as 'male' | 'female',
        bloodGroup: input.bloodGroup ? sanitizeInput(input.bloodGroup).trim() : undefined,
        hasParent: isGuardianCategory ? false : Boolean(input.hasParent),
        parentName: isGuardianCategory
          ? cleanName
          : input.hasParent && input.parentName
          ? sanitizeInput(input.parentName).trim()
          : undefined,
        parentAge:
          (isGuardianCategory || input.hasParent) && input.parentAge !== undefined
            ? input.parentAge
            : undefined,
        parentRelation:
          (isGuardianCategory || input.hasParent) && input.parentRelation
            ? sanitizeInput(input.parentRelation).trim()
            : undefined,
        parentPhone: isGuardianCategory
          ? normalizedMobile
          : input.hasParent && input.parentPhone
          ? sanitizeInput(input.parentPhone).trim()
          : undefined,
        parentPhotoUrl: isGuardianCategory
          ? (finalParentPhotoUrl || finalPhotoUrl || undefined)
          : input.hasParent
          ? finalParentPhotoUrl || undefined
          : undefined,
        parentPhotoStoragePath: isGuardianCategory
          ? (parentPhotoStoragePath || photoStoragePath || undefined)
          : input.hasParent
          ? parentPhotoStoragePath || undefined
          : undefined,
        parentFee,
        notes: input.notes ? sanitizeInput(input.notes).trim() : undefined,
        year: 2027,
        isManualRegistration: true,
        registrationType: 'manual_venue',
        registrationApprovalStatus: 'pending',
        createdByAdminId: adminUser.id,
        createdByAdminName: adminUser.name,
        financialAmount: finAmt,
        financialDescription: input.financialDescription ? sanitizeInput(input.financialDescription).trim() : undefined,
        financialMethod: methodLabel ? sanitizeInput(methodLabel).trim() : undefined,
        financialReference: cleanRef || undefined,
        financialNotes: input.financialNotes ? sanitizeInput(input.financialNotes).trim() : undefined,
        financialApprovalStatus: finStatus,
        documentUrl: input.documentUrl || undefined,
        documentName: input.documentName ? sanitizeInput(input.documentName).trim() : undefined,
      };

      // 8. Persist authoritatively to Supabase FIRST — never write localStorage-only phantom rows if DB fails
      const rpcOutcome = await executeAuthoritativeRpc<{
        success?: boolean;
        id?: string;
        qr_token?: string;
        data?: Record<string, any>;
      }>('rpc_create_manual_registration', {
        p_payload: {
          id: newRecord.id,
          qr_token: newRecord.qrToken,
          full_name: newRecord.fullName,
          full_name_bn: newRecord.fullNameBn,
          photo_url: newRecord.photoUrl,
          photo_storage_path: newRecord.photoStoragePath,
          mobile_number: newRecord.mobileNumber,
          email: newRecord.email,
          address: newRecord.address,
          category: newRecord.registrationCategory || newRecord.category,
          student_id: newRecord.studentId,
          passing_year: newRecord.passingYear,
          last_class_attended: newRecord.lastClassAttended,
          current_class: newRecord.currentClass,
          batch_name: newRecord.batchName,
          group_or_section: newRecord.groupOrSection,
          roll_number: newRecord.rollNumber,
          t_shirt_size: newRecord.tShirtSize,
          gender: newRecord.gender,
          blood_group: newRecord.bloodGroup,
          has_parent: newRecord.hasParent,
          parent_name: newRecord.parentName,
          parent_age: newRecord.parentAge ? String(newRecord.parentAge) : null,
          parent_phone: newRecord.parentPhone,
          parent_relation: newRecord.parentRelation,
          parent_photo_url: newRecord.parentPhotoUrl,
          parent_photo_storage_path: newRecord.parentPhotoStoragePath,
          parent_fee: newRecord.parentFee || 0,
          registration_fee: newRecord.registrationFee,
          payment_method: newRecord.paymentMethod,
          gateway_provider: newRecord.gatewayProvider,
          gateway_charge: newRecord.gatewayCharge || 0,
          gateway_invoice_number: newRecord.gatewayInvoiceNumber,
          linked_student_reg_id: newRecord.linkedStudentRegId,
          notes: newRecord.notes,
          registration_type: newRecord.registrationType,
          created_by_admin_id: newRecord.createdByAdminId,
          created_by_admin_name: newRecord.createdByAdminName,
          financial_amount: newRecord.financialAmount,
          financial_description: newRecord.financialDescription,
          financial_method: newRecord.financialMethod || 'Hand Cash',
          financial_reference: newRecord.financialReference || '',
          financial_notes: newRecord.financialNotes,
          document_url: newRecord.documentUrl,
          document_name: newRecord.documentName,
        },
      });

      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      const persistedRecord: RegistrationRecord = {
        ...newRecord,
        ...(rpcOutcome.data?.id ? { id: String(rpcOutcome.data.id) } : {}),
        ...(rpcOutcome.data?.qr_token ? { qrToken: String(rpcOutcome.data.qr_token) } : {}),
      };

      // 9. Update dedicated Manual Registrations cache only after confirmed server persistence
      const currentManualList = readManualStorage();
      writeManualStorage([persistedRecord, ...currentManualList]);

      // 10. Record Audit Log
      await FinancialService.recordAuditLog({
        entity_type: 'expense',
        entity_id: persistedRecord.id,
        action: 'create',
        updated_amount: finAmt,
        reason: `Manual registration created by ${adminUser.name} (${adminUser.id}). Stored in Manual Database with PENDING_APPROVAL. Payment: ${methodLabel || 'N/A'} BDT ${finAmt} (${finStatus}).`,
        performed_by: adminUser.id,
        performed_by_name: adminUser.name,
      });

      return { success: true, registration: persistedRecord };
    } catch (error: any) {
      console.error('[ManualRegistrationService] Error creating registration:', error);
      return { success: false, error: error.message || 'Failed to create manual registration.' };
    }
  }

  /**
   * Restricted Desk Staff Update:
   * Enforces role & registration ownership. Desk staff may edit ONLY Student Name & Mobile Number.
   * Rejects any attempt to modify financial fields, approval status, or QR state.
   */
  static async staffUpdateStudentDetails(
    registrationId: string,
    updates: Record<string, any>,
    actor: { id: string; name: string; role?: string }
  ): Promise<ManualApprovalResult> {
    try {
      const cleanId = registrationId.trim().toUpperCase();
      const isSuperAdmin = (actor.role || '').toLowerCase() === 'super_admin';
      const existing = await this.resolveManualRecord(registrationId);

      if (!existing) {
        return { success: false, error: `Manual registration "${cleanId}" not found.` };
      }

      // 1. Ownership check
      if (!isSuperAdmin && (existing.createdByAdminId || '') !== actor.id) {
        return {
          success: false,
          error: 'UNAUTHORIZED_OWNERSHIP: You can only view and edit registrations you personally created.',
        };
      }

      // 2. Reject any attempt by non-Super-Admin to modify financial / approval / QR fields
      if (!isSuperAdmin) {
        for (const forbiddenKey of PROTECTED_FINANCIAL_OR_APPROVAL_FIELDS) {
          if (forbiddenKey in updates && updates[forbiddenKey] !== undefined) {
            return {
              success: false,
              error: `FORBIDDEN_FINANCIAL_EDIT: Registration Desk Staff are not authorized to modify "${forbiddenKey}".`,
            };
          }
        }
      }

      const cleanName = sanitizeInput(updates.fullName ?? existing.fullName).trim();
      const cleanNameBn =
        updates.fullNameBn !== undefined
          ? sanitizeInput(updates.fullNameBn || '').trim() || undefined
          : existing.fullNameBn;
      const rawMobile = (updates.mobileNumber ?? existing.mobileNumber).trim();

      if (!cleanName || cleanName.length < 2) {
        return { success: false, error: 'Student full name must be at least 2 characters.' };
      }
      if (!isValidBangladeshiMobile(rawMobile)) {
        return { success: false, error: 'Please enter a valid 11-digit Bangladeshi mobile number starting with 01.' };
      }
      const normalizedMobile = normalizeBangladeshiMobileNumber(rawMobile);

      // Check duplicate mobile across other records
      const duplicateMobile = [...AppStore.getRegistrations(), ...this.getManualRegistrations()].find(
        (r) =>
          r.id.toUpperCase() !== cleanId &&
          r.registrationApprovalStatus !== 'rejected' &&
          normalizeBangladeshiMobileNumber(r.mobileNumber) === normalizedMobile
      );
      if (duplicateMobile) {
        return {
          success: false,
          error: `Mobile number ${normalizedMobile} is already used by ${duplicateMobile.fullName} (${duplicateMobile.id}).`,
        };
      }

      const nextRecord: RegistrationRecord = {
        ...existing,
        fullName: cleanName,
        fullNameBn: cleanNameBn,
        mobileNumber: normalizedMobile,
      };

      // Persist via authoritative backend RPC first (fail closed on RPC error)
      const rpcOutcome = await executeAuthoritativeRpc('rpc_staff_update_manual_registration', {
        p_registration_id: existing.id,
        p_staff_id: actor.id,
        p_staff_role: actor.role || 'registration_officer',
        p_full_name: cleanName,
        p_mobile_number: normalizedMobile,
        p_full_name_bn: cleanNameBn || null,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      // Update dedicated manual storage only after confirmed server write
      const list = this.getManualRegistrations().map((r) =>
        r.id.toUpperCase() === cleanId ? nextRecord : r
      );
      writeManualStorage(list);

      // Sync AppStore if already transferred/approved
      if (AppStore.getRegistrations().some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.updateRegistration(existing.id, { fullName: cleanName, fullNameBn: cleanNameBn, mobileNumber: normalizedMobile }, 2027);
        IdCardStore.syncWithRegistrations();
      }

      await FinancialService.recordAuditLog({
        entity_type: 'category',
        entity_id: existing.id,
        action: 'update',
        reason: `Contact details updated by ${actor.name} (${actor.role || 'staff'}): Name="${cleanName}", Mobile="${normalizedMobile}". Financial fields protected.`,
        performed_by: actor.id,
        performed_by_name: actor.name,
      });

      return { success: true, registration: nextRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to update registration contact details.' };
    }
  }

  /**
   * Unified Super Admin Verification & Approval:
   * Verifies manual payment + approves registration + activates QR + transfers idempotently
   * into Main Registration Database (`registrations_2027`) + syncs Centralized Card Management.
   */
  static async verifyPaymentAndApproveRegistration(
    registrationId: string,
    superAdminUser: { id: string; name: string; role?: string },
    notes: string = 'Payment verified & registration approved by Super Admin'
  ): Promise<ManualApprovalResult> {
    try {
      if (superAdminUser.role && superAdminUser.role.toLowerCase() !== 'super_admin') {
        return {
          success: false,
          error: 'UNAUTHORIZED: Only Super Admin may approve combined registration and payment.',
        };
      }

      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const provider = resolveManualGatewayProvider(existing.paymentMethod, existing.gatewayProvider);
      if (provider === 'PAYSTATION' && existing.paymentStatus !== 'paid') {
        return {
          success: false,
          error: 'PAYSTATION_UNVERIFIED: PayStation checkouts can only be verified via server-side PayStation verification.',
        };
      }

      const principal =
        Number(existing.financialAmount) > 0
          ? Number(existing.financialAmount)
          : Number(existing.registrationFee) || 0;
      const verifiedTotal = Math.max(0, principal + Number(existing.gatewayCharge || 0));

      const nowIso = new Date().toISOString();
      const approvedRecord: RegistrationRecord = {
        ...existing,
        registrationApprovalStatus: 'approved',
        paymentStatus: 'paid',
        totalPaid: verifiedTotal,
        financialApprovalStatus: 'approved',
        financialApprovedBy: existing.financialApprovedBy || superAdminUser.name,
        financialApprovedAt: existing.financialApprovedAt || nowIso,
        approvedBy: existing.approvedBy || superAdminUser.name,
        approvedAt: existing.approvedAt || nowIso,
        approvalNotes: sanitizeInput(notes),
        gatewayProvider: provider,
        transactionId:
          existing.financialReference ||
          existing.transactionId ||
          `MANUAL-${existing.id}`,
      };

      // 1. Authoritative Supabase RPC transaction first (fail closed on RPC error)
      const rpcOutcome = await executeAuthoritativeRpc<{
        success?: boolean;
        guardian_id?: string;
        card_serial_number?: number;
      }>('rpc_approve_manual_registration', {
        p_id: existing.id,
        p_admin_id: superAdminUser.id,
        p_notes: notes,
        p_approve_payment: true,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }
      if (rpcOutcome.data?.guardian_id) {
        approvedRecord.linkedGuardianId = rpcOutcome.data.guardian_id;
      }
      if (typeof rpcOutcome.data?.card_serial_number === 'number') {
        approvedRecord.cardSerialNumber = rpcOutcome.data.card_serial_number;
      }

      // 2. Update dedicated manual database record (retains history & ownership)
      const nextManual = this.getManualRegistrations().map((r) =>
        r.id.toUpperCase() === cleanId ? approvedRecord : r
      );
      writeManualStorage(nextManual);

      // 3. Idempotently transfer/synchronize into Main Registration Store (AppStore -> registrations_2027)
      this.syncApprovedRecordToMainAndCards(approvedRecord);

      try {
        await FinancialService.recordAuditLog({
          entity_type: 'budget',
          entity_id: existing.id,
          action: 'update',
          updated_amount: verifiedTotal,
          reason: `Payment verified (BDT ${verifiedTotal}) & Registration "${existing.id}" APPROVED by Super Admin ${superAdminUser.name}. Synced to Main Database & Centralized Card Management; QR activated.`,
          performed_by: superAdminUser.id,
          performed_by_name: superAdminUser.name,
        });
      } catch (auditErr) {
        console.warn('[ManualRegistrationService] Non-fatal audit log warning:', auditErr);
      }

      return { success: true, registration: approvedRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to verify payment and approve registration.' };
    }
  }

  /**
   * Helper: Idempotently upsert approved manual registration into AppStore & IdCardStore
   * Standalone Guardian category (`registrationCategory === 'guardian'`) stays distinct and
   * never inflates student Former/Current counts in AppStore.
   */
  private static syncApprovedRecordToMainAndCards(approvedRecord: RegistrationRecord): void {
    const isStandaloneGuardian =
      String(approvedRecord.registrationCategory || '').toLowerCase() === 'guardian' ||
      approvedRecord.participantType === 'guardian';
    if (isStandaloneGuardian) {
      IdCardStore.syncWithRegistrations();
      return;
    }

    const mainList = AppStore.getRegistrations();
    const existsInMain = mainList.some(
      (r) => r.id.toUpperCase() === approvedRecord.id.toUpperCase()
    );
    if (existsInMain) {
      AppStore.updateRegistration(approvedRecord.id, approvedRecord, 2027);
    } else {
      AppStore.saveRegistrations([approvedRecord, ...mainList]);
    }
    IdCardStore.syncWithRegistrations();
  }

  /**
   * Approves student/guardian registration identity ONLY (does NOT automatically mark unverified payment as paid!).
   * Preserves existing paymentStatus & totalPaid so independent Financial Approval remains authoritative.
   */
  static async approveRegistration(
    registrationId: string,
    superAdminUser: { id: string; name: string; role?: string },
    notes: string = 'Approved by Super Admin'
  ): Promise<ManualApprovalResult> {
    try {
      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const isAlreadyFinApproved =
        existing.financialApprovalStatus === 'approved' && existing.paymentStatus === 'paid';

      const updates: Partial<RegistrationRecord> = {
        registrationApprovalStatus: 'approved',
        // Preserve authoritative financial state — never mark unpaid/pending/rejected payment as 'paid'!
        paymentStatus: isAlreadyFinApproved ? 'paid' : existing.paymentStatus || 'pending',
        totalPaid: isAlreadyFinApproved ? existing.totalPaid : 0,
        approvedBy: superAdminUser.name,
        approvedAt: new Date().toISOString(),
        approvalNotes: sanitizeInput(notes),
      };

      const updatedRecord: RegistrationRecord = { ...existing, ...updates };

      // 1. Cloud RPC first (fail closed on RPC error)
      const rpcOutcome = await executeAuthoritativeRpc<{
        success?: boolean;
        guardian_id?: string;
        card_serial_number?: number;
      }>('rpc_approve_manual_registration', {
        p_id: existing.id,
        p_admin_id: superAdminUser.id,
        p_notes: notes,
        p_approve_payment: false,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }
      if (rpcOutcome.data?.guardian_id) {
        updatedRecord.linkedGuardianId = rpcOutcome.data.guardian_id;
      }
      if (typeof rpcOutcome.data?.card_serial_number === 'number') {
        updatedRecord.cardSerialNumber = rpcOutcome.data.card_serial_number;
      }

      // 2. Update dedicated manual storage
      writeManualStorage(
        this.getManualRegistrations().map((r) => (r.id.toUpperCase() === cleanId ? updatedRecord : r))
      );

      // 3. Transfer into Main Registration Store + Centralized Card Store
      this.syncApprovedRecordToMainAndCards(updatedRecord);

      await FinancialService.recordAuditLog({
        entity_type: 'category',
        entity_id: existing.id,
        action: 'update',
        reason: `Registration "${existing.id}" APPROVED by ${superAdminUser.name} (Payment status preserved as "${updatedRecord.paymentStatus}"). Synced & QR code activated.`,
        performed_by: superAdminUser.id,
        performed_by_name: superAdminUser.name,
      });

      return { success: true, registration: updatedRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to approve registration.' };
    }
  }

  /**
   * Super Admin rejects student registration.
   * Keeps record out of Main Registration DB and permanently deactivates QR code.
   */
  static async rejectRegistration(
    registrationId: string,
    superAdminUser: { id: string; name: string; role?: string },
    reason: string
  ): Promise<ManualApprovalResult> {
    try {
      const cleanId = registrationId.trim().toUpperCase();
      const cleanReason = sanitizeInput(reason || '').trim();
      if (!cleanReason) {
        return { success: false, error: 'A rejection reason is mandatory for audit integrity.' };
      }

      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const preservePaid =
        existing.financialApprovalStatus === 'approved' && existing.paymentStatus === 'paid';

      const updates: Partial<RegistrationRecord> = {
        registrationApprovalStatus: 'rejected',
        paymentStatus: preservePaid ? 'paid' : ('rejected' as any),
        rejectedBy: superAdminUser.name,
        rejectedAt: new Date().toISOString(),
        rejectionReason: cleanReason,
        totalPaid: preservePaid ? existing.totalPaid : 0,
      };

      const updatedRecord: RegistrationRecord = { ...existing, ...updates };

      const rpcOutcome = await executeAuthoritativeRpc('rpc_reject_manual_registration', {
        p_id: existing.id,
        p_admin_id: superAdminUser.id,
        p_reason: cleanReason,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      writeManualStorage(
        this.getManualRegistrations().map((r) => (r.id.toUpperCase() === cleanId ? updatedRecord : r))
      );

      // Ensure rejected registration is removed from Main AppStore & Centralized Cards if ever present
      const mainList = AppStore.getRegistrations();
      if (mainList.some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.saveRegistrations(
          mainList.filter((r) => r.id.toUpperCase() !== cleanId)
        );
        IdCardStore.syncWithRegistrations();
      }

      await FinancialService.recordAuditLog({
        entity_type: 'category',
        entity_id: existing.id,
        action: 'void',
        reason: `Registration "${existing.id}" REJECTED by Super Admin ${superAdminUser.name}. Reason: ${cleanReason}`,
        performed_by: superAdminUser.id,
        performed_by_name: superAdminUser.name,
      });

      return { success: true, registration: updatedRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to reject registration.' };
    }
  }

  /**
   * Super Admin permanently deletes a manual registration (pending/unapproved, approved, or rejected).
   * Atomically voids any linked Central Finance hand cash / bank postings and deletes any synced
   * Main DB / Guardian DB rows via `rpc_delete_manual_registration`.
   */
  static async deleteManualRegistration(
    registrationId: string,
    reason: string,
    superAdminUser: { id: string; name: string; role?: string }
  ): Promise<ManualDeleteResult> {
    try {
      if (superAdminUser.role && superAdminUser.role.toLowerCase() !== 'super_admin') {
        return {
          success: false,
          error: 'UNAUTHORIZED: Only Super Admin may permanently delete manual registrations.',
        };
      }

      const cleanId = (registrationId || '').trim().toUpperCase();
      const cleanReason = sanitizeInput(reason || '').trim();
      if (!cleanId) {
        return { success: false, error: 'Registration ID is required.' };
      }
      if (!cleanReason) {
        return { success: false, error: 'A deletion reason is mandatory for audit integrity.' };
      }

      const existing = this.getManualRegistrations().find((r) => r.id.toUpperCase() === cleanId);
      const targetId = existing?.id || registrationId.trim();

      // 1. Authoritative backend RPC first (fail closed on any DB/RLS/permission error)
      const rpcOutcome = await executeAuthoritativeRpc<{
        success?: boolean;
        id?: string;
        deleted_main_rows?: number;
        deleted_guardian_rows?: number;
        voided_hand_cash_collections?: number;
        voided_cash_transactions?: number;
        voided_bank_settlements?: number;
      }>('rpc_delete_manual_registration', {
        p_id: targetId,
        p_reason: cleanReason,
        p_admin_id: superAdminUser.id,
        p_admin_name: superAdminUser.name,
      });

      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      // 2. Remove from dedicated manual cache (memory + localStorage) and broadcast sync event
      const remainingManual = this.getManualRegistrations().filter(
        (r) => r.id.toUpperCase() !== cleanId
      );
      writeManualStorage(remainingManual);

      // 3. Remove from Main AppStore & ID Card cache if synced (server deletion already done atomically by RPC)
      const mainList = AppStore.getRegistrations();
      if (mainList.some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.markRegistrationDeleted(targetId);
        AppStore.saveRegistrations(mainList.filter((r) => r.id.toUpperCase() !== cleanId));
      }
      try {
        IdCardStore.removeCardByRegistrationId(targetId);
      } catch {}

      return {
        success: true,
        id: targetId,
        deletedMainRows: Number(rpcOutcome.data?.deleted_main_rows || 0),
        deletedGuardianRows: Number(rpcOutcome.data?.deleted_guardian_rows || 0),
        voidedHandCashCollections: Number(rpcOutcome.data?.voided_hand_cash_collections || 0),
        voidedCashTransactions: Number(rpcOutcome.data?.voided_cash_transactions || 0),
        voidedBankSettlements: Number(rpcOutcome.data?.voided_bank_settlements || 0),
      };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to delete manual registration.' };
    }
  }

  /**
   * Super Admin approves submitted manual payment amount independently.
   * Immediately adds the amount to official treasury collection (idempotent).
   */
  static async approveFinancial(
    registrationId: string,
    superAdminUser: { id: string; name: string; role?: string },
    notes: string = 'Financial amount approved'
  ): Promise<ManualApprovalResult> {
    try {
      if (
        superAdminUser.role &&
        !['super_admin', 'finance_manager'].includes(superAdminUser.role.toLowerCase())
      ) {
        return {
          success: false,
          error: 'UNAUTHORIZED: Only Super Admin or Finance Manager can approve financial amounts.',
        };
      }

      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const provider = resolveManualGatewayProvider(existing.paymentMethod, existing.gatewayProvider);
      if (provider === 'PAYSTATION' && existing.paymentStatus !== 'paid') {
        return {
          success: false,
          error: 'PAYSTATION_UNVERIFIED: PayStation payments must be verified via PayStation server verification.',
        };
      }

      const amount = Number(existing.financialAmount) || Number(existing.registrationFee) || 0;
      if (amount <= 0) {
        return { success: false, error: 'No financial amount registered on this record.' };
      }

      if (existing.financialApprovalStatus === 'approved' && existing.paymentStatus === 'paid') {
        return { success: true, registration: existing }; // Idempotent
      }

      const totalPaid = amount + Number(existing.gatewayCharge || 0);
      const updates: Partial<RegistrationRecord> = {
        financialApprovalStatus: 'approved',
        financialApprovedBy: superAdminUser.name,
        financialApprovedAt: new Date().toISOString(),
        paymentStatus: 'paid',
        totalPaid,
        gatewayProvider: provider,
        transactionId: existing.financialReference || existing.transactionId || `FIN-${existing.id}`,
      };

      const updatedRecord: RegistrationRecord = { ...existing, ...updates };

      const rpcOutcome = await executeAuthoritativeRpc('rpc_approve_manual_financial', {
        p_id: existing.id,
        p_fin_id: superAdminUser.id,
        p_notes: notes,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      writeManualStorage(
        this.getManualRegistrations().map((r) => (r.id.toUpperCase() === cleanId ? updatedRecord : r))
      );

      if (AppStore.getRegistrations().some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.updateRegistration(existing.id, updates, 2027);
        IdCardStore.syncWithRegistrations();
      }

      await FinancialService.recordAuditLog({
        entity_type: 'budget',
        entity_id: existing.id,
        action: 'update',
        updated_amount: amount,
        reason: `Financial amount of BDT ${amount} APPROVED by Super Admin ${superAdminUser.name} for ${existing.id}. Added to official collection.`,
        performed_by: superAdminUser.id,
        performed_by_name: superAdminUser.name,
      });

      return { success: true, registration: updatedRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to approve financial amount.' };
    }
  }

  /**
   * Super Admin rejects financial amount independently (excluded from official treasury).
   */
  static async rejectFinancial(
    registrationId: string,
    superAdminUser: { id: string; name: string; role?: string },
    reason: string = 'Rejected by Super Admin'
  ): Promise<ManualApprovalResult> {
    try {
      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const updates: Partial<RegistrationRecord> = {
        financialApprovalStatus: 'rejected',
        financialRejectedBy: superAdminUser.name,
        financialRejectedAt: new Date().toISOString(),
        totalPaid: 0,
      };

      const updatedRecord: RegistrationRecord = { ...existing, ...updates };

      const rpcOutcome = await executeAuthoritativeRpc('rpc_reject_manual_financial', {
        p_id: existing.id,
        p_fin_id: superAdminUser.id,
        p_reason: reason,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      writeManualStorage(
        this.getManualRegistrations().map((r) => (r.id.toUpperCase() === cleanId ? updatedRecord : r))
      );

      if (AppStore.getRegistrations().some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.updateRegistration(existing.id, updates, 2027);
      }

      await FinancialService.recordAuditLog({
        entity_type: 'budget',
        entity_id: existing.id,
        action: 'void',
        reason: `Financial amount for "${existing.id}" REJECTED by Super Admin ${superAdminUser.name}. Reason: ${reason}`,
        performed_by: superAdminUser.id,
        performed_by_name: superAdminUser.name,
      });

      return { success: true, registration: updatedRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to reject financial amount.' };
    }
  }

  /**
   * Super Admin full edit (protected from non-super-admin roles via role check)
   */
  static async updateRegistrationDetails(
    registrationId: string,
    updates: Partial<RegistrationRecord>,
    adminUser: { id: string; name: string; role?: string }
  ): Promise<ManualApprovalResult> {
    try {
      // Enforce staff restriction if caller is explicitly non-super-admin
      if (adminUser.role && adminUser.role.toLowerCase() !== 'super_admin') {
        return this.staffUpdateStudentDetails(registrationId, updates, adminUser);
      }

      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const cleanFullName = sanitizeInput(
        updates.fullName !== undefined ? updates.fullName : existing.fullName
      ).trim();
      if (!cleanFullName) {
        return { success: false, error: 'Student Full Name is required.' };
      }

      const rawMobile =
        updates.mobileNumber !== undefined ? String(updates.mobileNumber).trim() : existing.mobileNumber;
      const cleanMobile = rawMobile ? normalizeBangladeshiMobileNumber(rawMobile) : existing.mobileNumber;

      const resolvedCategory: ManualRegistrationCategory =
        (updates.registrationCategory || updates.category || existing.registrationCategory || existing.category || 'former') as ManualRegistrationCategory;
      const isGuardianCategory = resolvedCategory === 'guardian';

      const methodInput =
        updates.financialMethod !== undefined
          ? updates.financialMethod
          : updates.paymentMethod !== undefined
          ? updates.paymentMethod
          : existing.financialMethod || existing.paymentMethod || 'Cash';
      const normalizedMethod = normalizePaymentMethodKey(methodInput);
      const methodLabelMap: Record<string, string> = {
        cash: 'Cash',
        bkash: 'bKash',
        nagad: 'Nagad',
        rocket: 'Rocket',
        card: 'Card',
        bank_transfer: 'Bank Transfer',
        paystation: 'PayStation',
      };
      const resolvedFinMethod =
        updates.financialMethod !== undefined
          ? sanitizeInput(updates.financialMethod).trim() || methodLabelMap[normalizedMethod] || 'Cash'
          : updates.paymentMethod !== undefined
          ? methodLabelMap[normalizedMethod] || 'Cash'
          : existing.financialMethod || methodLabelMap[normalizedMethod] || 'Cash';

      const resolvedGatewayProvider = resolveManualGatewayProvider(
        resolvedFinMethod,
        updates.gatewayProvider ?? (updates.paymentMethod !== undefined || updates.financialMethod !== undefined ? undefined : existing.gatewayProvider)
      );

      const nextFinAmount =
        updates.financialAmount !== undefined
          ? Math.max(0, Math.round((Number(updates.financialAmount) || 0) * 100) / 100)
          : Number(existing.financialAmount) || 0;
      const nextRegFee =
        updates.registrationFee !== undefined
          ? Math.max(0, Math.round((Number(updates.registrationFee) || 0) * 100) / 100)
          : Number(existing.registrationFee) || 0;
      const nextParentFee =
        updates.parentFee !== undefined
          ? Math.max(0, Math.round((Number(updates.parentFee) || 0) * 100) / 100)
          : Number(existing.parentFee) || 0;

      const nextFinRef =
        updates.financialReference !== undefined
          ? sanitizeInput(updates.financialReference || '').trim()
          : updates.transactionId !== undefined
          ? sanitizeInput(updates.transactionId || '').trim()
          : existing.financialReference || '';
      const nextTrxId =
        updates.transactionId !== undefined
          ? sanitizeInput(updates.transactionId || '').trim()
          : updates.financialReference !== undefined
          ? sanitizeInput(updates.financialReference || '').trim()
          : existing.transactionId || '';

      const nextHasParent = isGuardianCategory
        ? false
        : updates.hasParent !== undefined
        ? Boolean(updates.hasParent)
        : Boolean(existing.hasParent);

      const nextFinStatus =
        updates.financialApprovalStatus !== undefined
          ? updates.financialApprovalStatus
          : existing.financialApprovalStatus === 'none' && nextFinAmount > 0
          ? 'pending'
          : existing.financialApprovalStatus || (nextFinAmount > 0 ? 'pending' : 'none');

      const nextTotalPaid =
        existing.paymentStatus === 'paid' && updates.totalPaid === undefined
          ? nextFinAmount > 0
            ? nextFinAmount + Number(existing.gatewayCharge || 0)
            : Number(existing.totalPaid) || 0
          : updates.totalPaid !== undefined
          ? Math.max(0, Number(updates.totalPaid) || 0)
          : Number(existing.totalPaid) || 0;

      const updatedRecord: RegistrationRecord = {
        ...existing,
        ...updates,
        fullName: cleanFullName,
        fullNameBn:
          updates.fullNameBn !== undefined
            ? sanitizeInput(updates.fullNameBn || '').trim() || undefined
            : existing.fullNameBn,
        mobileNumber: cleanMobile,
        email:
          updates.email !== undefined
            ? sanitizeInput(updates.email || '').trim() || null
            : existing.email,
        address:
          updates.address !== undefined
            ? sanitizeInput(updates.address || '').trim()
            : existing.address,
        gender:
          updates.gender !== undefined
            ? (updates.gender ? (String(updates.gender).toLowerCase() as 'male' | 'female') : undefined)
            : existing.gender,
        bloodGroup:
          updates.bloodGroup !== undefined
            ? sanitizeInput(updates.bloodGroup || '').trim() || undefined
            : existing.bloodGroup,
        category: resolvedCategory === 'current' ? 'current' : 'former',
        registrationCategory: resolvedCategory,
        participantType: isGuardianCategory ? 'guardian' : undefined,
        batchName:
          updates.batchName !== undefined
            ? sanitizeInput(updates.batchName || '').trim()
            : existing.batchName,
        passingYear:
          updates.passingYear !== undefined
            ? sanitizeInput(updates.passingYear || '').trim() || undefined
            : existing.passingYear,
        lastClassAttended:
          updates.lastClassAttended !== undefined
            ? sanitizeInput(updates.lastClassAttended || '').trim() || undefined
            : existing.lastClassAttended,
        currentClass:
          updates.currentClass !== undefined
            ? sanitizeInput(updates.currentClass || '').trim() || undefined
            : existing.currentClass,
        groupOrSection:
          updates.groupOrSection !== undefined
            ? sanitizeInput(updates.groupOrSection || '').trim() || undefined
            : existing.groupOrSection,
        rollNumber:
          updates.rollNumber !== undefined
            ? sanitizeInput(updates.rollNumber || '').trim() || undefined
            : existing.rollNumber,
        studentId:
          updates.studentId !== undefined
            ? sanitizeInput(updates.studentId || '').trim().toUpperCase() || undefined
            : existing.studentId,
        tShirtSize: (updates.tShirtSize !== undefined ? updates.tShirtSize : existing.tShirtSize) as any,
        hasParent: nextHasParent,
        parentName: nextHasParent || isGuardianCategory
          ? (updates.parentName !== undefined ? sanitizeInput(updates.parentName || '').trim() || undefined : existing.parentName)
          : undefined,
        parentRelation: nextHasParent || isGuardianCategory
          ? (updates.parentRelation !== undefined ? sanitizeInput(updates.parentRelation || '').trim() || undefined : existing.parentRelation)
          : undefined,
        parentAge: nextHasParent || isGuardianCategory
          ? (updates.parentAge !== undefined ? (updates.parentAge === '' ? undefined : updates.parentAge) : existing.parentAge)
          : undefined,
        parentPhone: nextHasParent || isGuardianCategory
          ? (updates.parentPhone !== undefined ? sanitizeInput(updates.parentPhone || '').trim() || undefined : existing.parentPhone)
          : undefined,
        parentFee: nextHasParent || isGuardianCategory ? nextParentFee : 0,
        linkedStudentRegId: isGuardianCategory
          ? (updates.linkedStudentRegId !== undefined
              ? sanitizeInput(updates.linkedStudentRegId || '').trim().toUpperCase() || undefined
              : existing.linkedStudentRegId)
          : existing.linkedStudentRegId,
        registrationFee: nextRegFee,
        financialAmount: nextFinAmount,
        financialMethod: resolvedFinMethod,
        paymentMethod: normalizedMethod,
        gatewayProvider: resolvedGatewayProvider,
        financialReference: nextFinRef || undefined,
        transactionId: nextTrxId,
        financialDescription:
          updates.financialDescription !== undefined
            ? sanitizeInput(updates.financialDescription || '').trim() || undefined
            : existing.financialDescription,
        financialNotes:
          updates.financialNotes !== undefined
            ? sanitizeInput(updates.financialNotes || '').trim() || undefined
            : existing.financialNotes,
        financialApprovalStatus: nextFinStatus,
        totalPaid: nextTotalPaid,
        notes:
          updates.notes !== undefined
            ? sanitizeInput(updates.notes || '').trim() || undefined
            : existing.notes,
      };

      const dbPayload: Record<string, any> = {
        full_name: updatedRecord.fullName,
        full_name_bn: updatedRecord.fullNameBn || null,
        mobile_number: updatedRecord.mobileNumber,
        email: updatedRecord.email || null,
        address: updatedRecord.address || null,
        gender: updatedRecord.gender || null,
        blood_group: updatedRecord.bloodGroup || null,
        category: resolvedCategory,
        batch_name: updatedRecord.batchName || null,
        passing_year: updatedRecord.passingYear || null,
        last_class_attended: updatedRecord.lastClassAttended || null,
        current_class: updatedRecord.currentClass || null,
        group_or_section: updatedRecord.groupOrSection || null,
        roll_number: updatedRecord.rollNumber || null,
        student_id: updatedRecord.studentId || null,
        t_shirt_size: updatedRecord.tShirtSize || null,
        has_parent: updatedRecord.hasParent,
        parent_name: updatedRecord.parentName || null,
        parent_relation: updatedRecord.parentRelation || null,
        parent_age: updatedRecord.parentAge != null && String(updatedRecord.parentAge).trim() !== '' ? String(updatedRecord.parentAge).trim() : null,
        parent_phone: updatedRecord.parentPhone || null,
        parent_fee: updatedRecord.parentFee || 0,
        linked_student_reg_id: updatedRecord.linkedStudentRegId || null,
        registration_fee: updatedRecord.registrationFee,
        financial_amount: updatedRecord.financialAmount,
        financial_method: updatedRecord.financialMethod || null,
        payment_method: updatedRecord.paymentMethod,
        gateway_provider: updatedRecord.gatewayProvider || null,
        financial_reference: updatedRecord.financialReference || null,
        transaction_id: updatedRecord.transactionId || null,
        financial_description: updatedRecord.financialDescription || null,
        financial_notes: updatedRecord.financialNotes || null,
        financial_approval_status: updatedRecord.financialApprovalStatus,
        total_paid: updatedRecord.totalPaid,
        notes: updatedRecord.notes || null,
        updated_at: new Date().toISOString(),
      };

      const { error: updateErr } = await supabase
        .from('manual_registrations')
        .update(dbPayload)
        .eq('id', existing.id);

      if (updateErr) {
        return { success: false, error: updateErr.message || 'Failed to update registration in database.' };
      }

      // Keep synced main DB row updated if already approved & present in registrations_2027
      if (!isGuardianCategory && existing.registrationApprovalStatus === 'approved') {
        try {
          await supabase
            .from('registrations_2027')
            .update({
              full_name: updatedRecord.fullName,
              full_name_bn: updatedRecord.fullNameBn || null,
              mobile_number: updatedRecord.mobileNumber,
              email: updatedRecord.email || null,
              address: updatedRecord.address || null,
              gender: updatedRecord.gender || null,
              blood_group: updatedRecord.bloodGroup || null,
              category: resolvedCategory,
              batch_name: updatedRecord.batchName || null,
              passing_year: updatedRecord.passingYear || null,
              last_class_attended: updatedRecord.lastClassAttended || null,
              current_class: updatedRecord.currentClass || null,
              group_or_section: updatedRecord.groupOrSection || null,
              roll_number: updatedRecord.rollNumber || null,
              student_id: updatedRecord.studentId || null,
              t_shirt_size: updatedRecord.tShirtSize || null,
              has_parent: updatedRecord.hasParent,
              parent_name: updatedRecord.parentName || null,
              parent_relation: updatedRecord.parentRelation || null,
              parent_age: updatedRecord.parentAge != null && String(updatedRecord.parentAge).trim() !== '' ? String(updatedRecord.parentAge).trim() : null,
              parent_phone: updatedRecord.parentPhone || null,
              parent_fee: updatedRecord.parentFee || 0,
              registration_fee: updatedRecord.registrationFee,
              payment_method: updatedRecord.paymentMethod,
              gateway_provider: updatedRecord.gatewayProvider || null,
              transaction_id: updatedRecord.transactionId || null,
              total_paid: updatedRecord.totalPaid,
              notes: updatedRecord.notes || null,
            })
            .eq('id', existing.id);
        } catch (syncErr) {
          console.warn('[ManualRegistrationService] Main DB sync warning during full edit:', syncErr);
        }
      }

      const currentList = this.getManualRegistrations();
      const replaced = currentList.some((r) => r.id.toUpperCase() === cleanId)
        ? currentList.map((r) => (r.id.toUpperCase() === cleanId ? updatedRecord : r))
        : [updatedRecord, ...currentList];
      writeManualStorage(replaced);

      if (AppStore.getRegistrations().some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.updateRegistration(existing.id, updatedRecord, 2027);
        IdCardStore.syncWithRegistrations();
      }

      try {
        await FinancialService.recordAuditLog({
          entity_type: 'category',
          entity_id: existing.id,
          action: 'update',
          updated_amount: updatedRecord.financialAmount,
          reason: `Full registration details updated by Super Admin ${adminUser.name}`,
          performed_by: adminUser.id,
          performed_by_name: adminUser.name,
        });
      } catch (auditErr) {
        console.warn('[ManualRegistrationService] Non-fatal edit audit log warning:', auditErr);
      }

      return { success: true, registration: updatedRecord };
    } catch (error: any) {
      return { success: false, error: error.message || 'Failed to update registration.' };
    }
  }

  /**
   * Initiate server-side PayStation checkout for a persistent pending manual registration.
   * Reuses the existing secure `verify-payment` Edge Function without duplicate gateway logic.
   */
  static async initiateVenuePayStationCheckout(params: {
    manualRecord: RegistrationRecord;
    autoApproveRegistration?: boolean;
  }): Promise<{ success: boolean; paymentUrl?: string; invoiceNumber?: string; gatewayCharge?: number; totalPayable?: number; error?: string }> {
    const rec = params.manualRecord;
    const principal = Number(rec.financialAmount) || Number(rec.registrationFee) || 0;
    if (!Number.isFinite(principal) || principal <= 0) {
      return { success: false, error: 'Custom registration principal must be greater than zero for PayStation checkout.' };
    }
    const gwCharge = calculateGatewayCharge(principal, 'paystation');
    const totalPayable = Math.round((principal + gwCharge) * 100) / 100;
    const invoiceNumber = `MANPS-${rec.id.replace(/[^A-Z0-9]/gi, '')}-${Date.now().toString(36).toUpperCase()}`;

    PayStationService.savePendingSession({
      type: 'registration',
      invoiceNumber,
      registrationId: rec.id,
      amount: totalPayable,
      formData: {
        ...rec,
        manualRegistrationId: rec.id,
        category: rec.category,
        registrationCategory: rec.registrationCategory || rec.category,
        autoApproveRegistration: Boolean(params.autoApproveRegistration),
      } as any,
      fees: {
        registrationFee: principal,
        parentFee: rec.registrationCategory === 'guardian' ? principal : 0,
        donationAmount: 0,
        gatewayCharge: gwCharge,
        totalPayable,
      },
      createdAt: new Date().toISOString(),
    });

    const returnOrigin = typeof window !== 'undefined' ? window.location.origin : undefined;
    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: {
          action: 'initiate-payment',
          order: {
            invoice_number: invoiceNumber,
            order_type: 'manual_venue',
            manual_registration_id: rec.id,
            category: rec.registrationCategory || rec.category,
            custom_principal_amount: principal,
            registration_fee: principal,
            gateway_charge: gwCharge,
            payment_amount: totalPayable,
            currency: 'BDT',
            payment_method: 'paystation',
            cust_name: rec.fullName,
            cust_phone: rec.mobileNumber,
            cust_email: rec.email || undefined,
            cust_address: rec.address || 'Faridpur',
            return_origin: returnOrigin,
            reference: `Venue Desk ${rec.id}`,
            form_data: {
              manualRegistrationId: rec.id,
              fullName: rec.fullName,
              mobileNumber: rec.mobileNumber,
              category: rec.registrationCategory || rec.category,
              autoApproveRegistration: Boolean(params.autoApproveRegistration),
            },
          },
        },
      });
      if (error || !data?.success || !data?.paymentUrl) {
        return {
          success: false,
          error: data?.message || error?.message || 'Failed to initiate PayStation checkout.',
        };
      }

      const nextList = this.getManualRegistrations().map((r) =>
        r.id.toUpperCase() === rec.id.toUpperCase()
          ? {
              ...r,
              paymentMethod: 'paystation' as const,
              gatewayProvider: 'PAYSTATION',
              gatewayInvoiceNumber: data.invoiceNumber || invoiceNumber,
              gatewayCharge: gwCharge,
            }
          : r
      );
      writeManualStorage(nextList);

      return {
        success: true,
        paymentUrl: data.paymentUrl,
        invoiceNumber: data.invoiceNumber || invoiceNumber,
        gatewayCharge: gwCharge,
        totalPayable,
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unable to contact PayStation Edge Function.',
      };
    }
  }

  static async verifyBankReceipt(
    registrationId: string,
    verified: boolean,
    actor: { id: string; name: string },
    notes?: string
  ): Promise<ManualApprovalResult> {
    try {
      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const rpcOutcome = await executeAuthoritativeRpc('rpc_manual_verify_bank_receipt', {
        p_id: existing.id,
        p_verified: verified,
        p_notes: notes || null,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      const updates: Partial<RegistrationRecord> = {
        bankReceiptVerified: verified,
        bankReceiptVerifiedBy: verified ? actor.name : undefined,
        bankReceiptVerifiedAt: verified ? new Date().toISOString() : undefined,
      };
      const updated = { ...existing, ...updates };
      writeManualStorage(this.getManualRegistrations().map((r) => (r.id.toUpperCase() === cleanId ? updated : r)));
      if (AppStore.getRegistrations().some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.updateRegistration(existing.id, updates, 2027);
      }
      return { success: true, registration: updated };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to update bank receipt verification.' };
    }
  }

  static async recordManualRefund(
    registrationId: string,
    refundAmount: number,
    reason: string,
    actor: { id: string; name: string },
    refundSource?: 'CASH' | 'BANK'
  ): Promise<ManualApprovalResult> {
    try {
      const cleanId = registrationId.trim().toUpperCase();
      const existing = await this.resolveManualRecord(registrationId);
      if (!existing) {
        return { success: false, error: `Registration "${cleanId}" not found.` };
      }

      const rpcOutcome = await executeAuthoritativeRpc<{
        success?: boolean;
        payment_status?: string;
      }>('rpc_manual_record_refund', {
        p_id: existing.id,
        p_refund_amount: refundAmount,
        p_reason: reason,
        p_refund_source: refundSource || null,
      });
      if (!rpcOutcome.ok) {
        return { success: false, error: rpcOutcome.error };
      }

      const nextRefund = (existing.refundAmount || 0) + refundAmount;
      const updates: Partial<RegistrationRecord> = {
        refundAmount: nextRefund,
        refundReason: reason,
        refundedBy: actor.name,
        refundedAt: new Date().toISOString(),
        paymentStatus: (rpcOutcome.data?.payment_status || (nextRefund >= (existing.financialAmount || existing.registrationFee) ? 'refunded' : 'partially_refunded')) as any,
      };
      const updated = { ...existing, ...updates };
      writeManualStorage(this.getManualRegistrations().map((r) => (r.id.toUpperCase() === cleanId ? updated : r)));
      if (AppStore.getRegistrations().some((r) => r.id.toUpperCase() === cleanId)) {
        AppStore.updateRegistration(existing.id, updates, 2027);
      }
      return { success: true, registration: updated };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed to record refund.' };
    }
  }

  /**
   * Calculate financial breakdown cleanly across online & manual databases (zero double counting)
   * Keeps Hand Cash strictly separate from Online / Electronic Registration Payment total.
   */
  static getFinancialBreakdown(): ManualFinancialBreakdown {
    const mainRegistrations = AppStore.getRegistrations();
    const manualRegistrations = this.getManualRegistrations();

    let onlineCollection = 0;
    for (const r of mainRegistrations) {
      if (!r.isManualRegistration && r.paymentStatus === 'paid') {
        onlineCollection += Math.max(0, (Number(r.registrationFee) || 0) + (Number(r.parentFee) || 0)) || Number(r.totalPaid) || 0;
      }
    }

    let manualApprovedCollection = 0;
    let manualCashCollection = 0;
    let manualElectronicCollection = 0;
    let manualPendingCollection = 0;
    let manualRejectedCollection = 0;

    for (const r of manualRegistrations) {
      const principal = Number(r.financialAmount) || Number(r.registrationFee) || 0;
      const isCash = String(r.paymentMethod || '').toLowerCase() === 'cash';
      if (r.financialApprovalStatus === 'approved' && r.paymentStatus === 'paid') {
        const netCollected = Math.max(0, principal - Number(r.refundAmount || 0));
        manualApprovedCollection += netCollected;
        if (isCash) {
          manualCashCollection += netCollected;
        } else {
          manualElectronicCollection += netCollected;
        }
      } else if (r.financialApprovalStatus === 'pending') {
        manualPendingCollection += principal;
      } else if (r.financialApprovalStatus === 'rejected') {
        manualRejectedCollection += principal;
      }
    }

    return {
      totalApprovedCollection: onlineCollection + manualApprovedCollection,
      totalPendingCollection: manualPendingCollection,
      totalRejectedCollection: manualRejectedCollection,
      totalOnlineCollection: onlineCollection + manualElectronicCollection,
      totalManualCollection: manualApprovedCollection,
      totalManualCashCollection: manualCashCollection,
      totalManualElectronicCollection: manualElectronicCollection,
    };
  }
}

AppStore.registerManualLookup((id) => ManualRegistrationService.findManualRegistration(id));
AppStore.registerManualListProvider(() => ManualRegistrationService.getManualRegistrations());
