import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateRegistrationData, RegistrationFormData } from './rules';
import { StudentIdService } from '../services/studentIdStore';
import { AppStore } from '../services/store';
import { PayStationService } from '../services/paystation';
import { IdCardStore } from '../services/idCardStore';
import { SupabaseService, supabase } from '../services/supabase';
import { parseScannedInput, toGuardianPassRecord } from './tokenGenerator';
import { resolveRouteFromLocation } from './navigation';
import { RegistrationRecord } from '../types';

const mockStorage: Record<string, string> = {};
if (typeof globalThis.localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (key: string) => mockStorage[key] || null,
    setItem: (key: string, val: string) => {
      mockStorage[key] = String(val);
    },
    removeItem: (key: string) => {
      delete mockStorage[key];
    },
    clear: () => {
      for (const k in mockStorage) delete mockStorage[k];
    },
  };
}

test('1. Registration validation requires valid address (>= 2 chars) matching server payment gate', () => {
  const baseValid: RegistrationFormData = {
    fullName: 'Tariqul Islam',
    photoUrl: 'data:image/jpeg;base64,sample',
    mobileNumber: '01712345678',
    address: 'Faridpur Sadar',
    gender: 'male',
    bloodGroup: 'B+',
    category: 'former',
    passingYear: '2018',
    lastClassAttended: 'SSC',
    batchName: 'SSC 2018',
    tShirtSize: 'L',
    donationAmount: 0,
    termsAccepted: true,
  };

  assert.equal(validateRegistrationData(baseValid).isValid, true);

  const emptyAddress = validateRegistrationData({ ...baseValid, address: '' });
  assert.equal(emptyAddress.isValid, false);
  assert.ok(emptyAddress.errors.address);

  const shortAddress = validateRegistrationData({ ...baseValid, address: 'A' });
  assert.equal(shortAddress.isValid, false);
  assert.ok(shortAddress.errors.address);
});

test('2. StudentIdService.verifyStudentIdAsync relies exclusively on authoritative Supabase RPC with zero offline seed fallback', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  try {
    // Cloud reports ID PLSC-2026-101 is ALREADY_USED
    (supabase as any).rpc = async (fnName: string) => {
      if (fnName === 'rpc_verify_student_id') {
        return { data: { success: false, status: 'ALREADY_USED' }, error: null };
      }
      return { data: null, error: null };
    };

    const cloudUsed = await StudentIdService.verifyStudentIdAsync('PLSC-2026-101');
    assert.equal(cloudUsed.success, false);
    assert.equal(cloudUsed.status, 'ALREADY_USED');

    // Network/transport failure must NOT fall back to localStorage or hardcoded seed data
    (supabase as any).rpc = async () => {
      return { data: null, error: { message: 'TypeError: fetch failed' } };
    };
    const networkFailure = await StudentIdService.verifyStudentIdAsync('PLSC-2026-101');
    assert.equal(networkFailure.success, false);
    assert.equal(networkFailure.isNetworkError, true);
  } finally {
    (supabase as any).rpc = origRpc;
  }
});

test('3. AppStore skipCloudSync prevents duplicate DB sync & deduplicates donations', async () => {
  const origSaveDonation = SupabaseService.saveDonation;
  const origSaveRegistration = SupabaseService.saveRegistration;
  let saveDonCalls = 0;
  let saveRegCalls = 0;

  SupabaseService.saveDonation = async (don) => {
    saveDonCalls++;
    return { success: true, table: 'donations', donation: don };
  };
  SupabaseService.saveRegistration = async () => {
    saveRegCalls++;
    return { success: true, table: 'registrations_2027' };
  };

  try {
    AppStore.saveDonations([]);
    const don = await PayStationService.completeDonationAfterPayment(
      {
        donorName: 'Patron Test',
        mobileNumber: '01711112222',
        amount: 500,
        purpose: 'Reunion Fund',
      },
      {
        status: 'Success',
        trxId: 'TRX-DON-UNIQ-1',
        amount: 510,
        method: 'bkash',
        invoiceNumber: 'INV-DON-UNIQ-1',
        timestamp: new Date().toISOString(),
      }
    );

    // completeDonationAfterPayment should store principal 500 and save once without duplicate background call
    assert.equal(don.amount, 500);
    assert.equal(saveDonCalls, 1);

    // Deduplication prevents adding duplicate local donation with same invoice/trxId
    AppStore.addDonation(don, 2027, { skipCloudSync: true });
    assert.equal(AppStore.getDonations().filter((d) => d.gatewayInvoiceNumber === 'INV-DON-UNIQ-1').length, 1);

    AppStore.addRegistration(
      {
        id: 'PLSCF-2027-F9001',
        fullName: 'Reg Skip Sync',
        photoUrl: '',
        mobileNumber: '01711112222',
        address: 'Faridpur',
        category: 'former',
        batchName: 'SSC 2015',
        tShirtSize: 'L',
        registrationFee: 1500,
        donationAmount: 0,
        totalPaid: 1530,
        paymentStatus: 'paid',
        transactionId: 'TRX-REG-SKIP-1',
        paymentMethod: 'bkash',
        registeredAt: new Date().toISOString(),
        qrToken: 'SKP901',
        isTShirtCollected: false,
      },
      2027,
      { skipCloudSync: true }
    );
    assert.equal(saveRegCalls, 0);
  } finally {
    SupabaseService.saveDonation = origSaveDonation;
    SupabaseService.saveRegistration = origSaveRegistration;
    AppStore.saveDonations([]);
  }
});

test('4. recoverOrderByInvoice falls back to v2 status and supports donation recovery', async () => {
  const origFunctionsDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const invokedActions: string[] = [];

  try {
    Object.defineProperty(supabase, 'functions', {
      configurable: true,
      value: {
        invoke: async (_fnName: string, options: { body?: any }) => {
          const action = options?.body?.action;
          invokedActions.push(action);
          if (action === 'transaction-status-v1') {
            return { data: { status_code: '404', status: 'failed' }, error: null };
          }
          if (action === 'transaction-status-v2') {
            return {
              data: {
                status_code: '200',
                status: 'success',
                data: {
                  trx_id: 'TRX-DON-V2',
                  trx_status: 'successful',
                  payment_amount: '1020.00',
                  payment_method: 'Nagad',
                },
              },
              error: null,
            };
          }
          if (action === 'verify-payment') {
            return {
              data: {
                success: true,
                verified: true,
                trx_id: 'TRX-DON-V2',
                amount: 1020,
                method: 'nagad',
                rpc_result: {
                  status: 'PROMOTED',
                  order_type: 'donation',
                  registration_id: 'DON-2027-4455',
                  donation_id: 'DON-2027-4455',
                  qr_token: 'DN4455',
                },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
      },
    });

    const rec = await PayStationService.recoverOrderByInvoice('INV-DON-RECOVER-01', 'TRX-DON-V2');
    assert.equal(rec.recovered, true);
    assert.equal(rec.orderType, 'donation');
    assert.equal(rec.donationId, 'DON-2027-4455');
    assert.equal(rec.qrToken, 'DN4455');
    assert.equal(rec.amount, 1020);
    assert.deepEqual(invokedActions, ['transaction-status-v1', 'transaction-status-v2', 'verify-payment']);
  } finally {
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    } else {
      delete (supabase as any).functions;
    }
  }
});

test('5. Guardian Pass TicketView/IdCardStore mapping and lookup storage key & Edge token search', async () => {
  const guardianReg: RegistrationRecord = {
    id: 'G-2027-8888',
    participantType: 'guardian',
    studentRegistrationId: 'PLSCF-2027-C8888',
    guardianRegistrationId: 'G-2027-8888',
    guardianQrToken: 'GRD888',
    fullName: 'Mrs. Ayesha Begum',
    photoUrl: 'https://example.com/parent.webp',
    mobileNumber: '01755667788',
    address: 'Faridpur',
    category: 'current',
    batchName: 'Class 8',
    tShirtSize: 'L',
    registrationFee: 500,
    donationAmount: 0,
    totalPaid: 1000,
    paymentStatus: 'paid',
    transactionId: 'TRX888',
    paymentMethod: 'bkash',
    registeredAt: new Date().toISOString(),
    qrToken: 'GRD888',
    isTShirtCollected: false,
    hasParent: true,
    parentName: 'Mrs. Ayesha Begum',
    parentRelation: 'Mother',
    parentPhone: '01755667788',
    parentPhotoUrl: 'https://example.com/parent.webp',
  };

  const card = IdCardStore.getOrBuildCardForRegistration(guardianReg);
  assert.equal(card.idNumber, 'PLSCF-2027-C8888');
  assert.equal(card.guardianRegistrationId, 'G-2027-8888');
  assert.equal(card.guardianQrToken, 'GRD888');
  assert.equal(card.parentName, 'Mrs. Ayesha Begum');
  assert.ok(card.verificationUrl.includes('/verify-parent-pass'));

  // Local fallback lookup works when records are stored in AppStore v1 key (plscf_reunion_registrations_v1)
  const origRpc = supabase.rpc.bind(supabase);
  (supabase as any).rpc = async () => ({ data: null, error: { message: 'offline' } });
  try {
    localStorage.setItem('plscf_reunion_registrations_v1', JSON.stringify([guardianReg]));
    const v1Lookup = await SupabaseService.lookupVerifiedTicket('GRD888', '');
    assert.ok(!v1Lookup.error);
    assert.equal(v1Lookup.registration?.id, 'G-2027-8888');
  } finally {
    localStorage.removeItem('plscf_reunion_registrations_v1');
    (supabase as any).rpc = origRpc;
  }

  // Structural verification of fixed source guards
  const ticketViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TicketView.tsx'), 'utf8');
  const badgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/idcard/OfficialCardBadge.tsx'), 'utf8');
  const lookupEdgeSrc = fs.readFileSync(path.resolve(process.cwd(), 'supabase/functions/secure-ticket-lookup/index.ts'), 'utf8');

  assert.match(ticketViewSrc, /!isGuardianPass/);
  assert.match(ticketViewSrc, /registration\.hasParent \|\| isGuardianPass/);
  assert.match(badgeSrc, /'Verified Pass'/);
  assert.match(lookupEdgeSrc, /\.eq\('qr_token',\s*registrationId\.toUpperCase\(\)\)/);
});

test('6. Scanning Parent ID card QR (legacy PAR-/P- or independent -G URL) resolves Guardian pass, never Student card', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  const studentWithParent: RegistrationRecord = {
    id: 'PLSCF-2027-C5555',
    fullName: 'Nadia Islam (Student)',
    photoUrl: 'https://example.com/student.webp',
    mobileNumber: '01722334455',
    address: 'Faridpur',
    gender: 'female',
    category: 'current',
    currentClass: 'Class 8',
    batchName: 'Class 8',
    tShirtSize: 'M',
    registrationFee: 500,
    donationAmount: 0,
    totalPaid: 2040,
    paymentStatus: 'paid',
    registrationApprovalStatus: 'approved',
    transactionId: 'TRX-P5555',
    paymentMethod: 'bkash',
    registeredAt: new Date().toISOString(),
    qrToken: 'STU555',
    isTShirtCollected: false,
    hasParent: true,
    parentName: 'Mrs. Salma Khatun (Parent)',
    parentRelation: 'Mother',
    parentPhone: '01799001122',
    parentPhotoUrl: 'https://example.com/mother.webp',
  };

  try {
    // 1. Even if rpc_verify_student_qr is on pre-20270416 (matches student row for stripped PAR-/P- scan),
    // client verifyStudentTicket must convert it into Guardian identity (parent name, parent photo, guardian type)
    (supabase as any).rpc = async (fnName: string) => {
      if (fnName === 'rpc_verify_student_qr') {
        return {
          data: {
            success: true,
            status: 'VERIFIED',
            participantType: 'student',
            student: {
              id: 'PLSCF-2027-C5555',
              participantType: 'student',
              fullName: 'Nadia Islam (Student)',
              photoUrl: 'https://example.com/student.webp',
              category: 'current',
              batchName: 'Class 8',
              paymentStatus: 'paid',
              registrationApprovalStatus: 'approved',
              tShirtSize: 'M',
              qrToken: 'STU555',
              hasParent: true,
              parentName: 'Mrs. Salma Khatun (Parent)',
              parentRelation: 'Mother',
              parentPhotoUrl: 'https://example.com/mother.webp',
              isGuardianPass: false,
            },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    };

    const parentUrl = 'https://www.plscf65.online/verify-parent-pass?id=PAR-PLSCF-2027-C5555&studentId=PLSCF-2027-C5555&token=P-STU555';
    const cloudVerify = await SupabaseService.verifyStudentTicket(parentUrl, undefined, 'GATE_01');
    assert.equal(cloudVerify.verified, true);
    assert.equal(cloudVerify.student?.participantType, 'guardian');
    assert.equal(cloudVerify.student?.fullName, 'Mrs. Salma Khatun (Parent)');
    assert.equal(cloudVerify.student?.photoUrl, 'https://example.com/mother.webp');
    assert.equal(cloudVerify.student?.id, 'PAR-PLSCF-2027-C5555');
    assert.equal(cloudVerify.student?.mobileNumber, '');

    // 2. Local AppStore scan (online cached student without guardianRegistrationId) skips student cache in favor of guardian identity
    AppStore.saveRegistrations([studentWithParent]);
    const scannerRes = await AppStore.verifyStudentTicketAsync(parentUrl, undefined, 'GATE_01');
    assert.equal(scannerRes.verified, true);
    assert.equal(scannerRes.student?.participantType, 'guardian');
    assert.equal(scannerRes.student?.fullName, 'Mrs. Salma Khatun (Parent)');

    // 3. Direct student QR scan still resolves Student (never confused with guardian)
    const studentUrl = 'https://www.plscf65.online/verify-student-id?id=PLSCF-2027-C5555&token=STU555';
    const studentScan = await AppStore.verifyStudentTicketAsync(studentUrl, undefined, 'GATE_01');
    assert.equal(studentScan.verified, true);
    assert.notEqual(studentScan.student?.participantType, 'guardian');
    assert.equal(studentScan.student?.fullName, 'Nadia Islam (Student)');

    // 4. toGuardianPassRecord & IdCardStore.syncWithRegistrations preserve guardian metadata cleanly
    const projected = toGuardianPassRecord({
      ...studentWithParent,
      guardianRegistrationId: 'PLSCF-2027-G5555',
      guardianQrToken: 'GRD555',
    });
    assert.equal(projected.participantType, 'guardian');
    assert.equal(projected.id, 'PLSCF-2027-G5555');
    assert.equal(projected.qrToken, 'GRD555');
    assert.equal(projected.fullName, 'Mrs. Salma Khatun (Parent)');

    const syncedCards = IdCardStore.syncWithRegistrations([
      {
        ...studentWithParent,
        guardianRegistrationId: 'PLSCF-2027-G5555',
        guardianQrToken: 'GRD555',
      },
    ]);
    assert.equal(syncedCards[0]?.hasParent, true);
    assert.equal(syncedCards[0]?.guardianRegistrationId, 'PLSCF-2027-G5555');
    assert.equal(syncedCards[0]?.guardianQrToken, 'GRD555');
  } finally {
    (supabase as any).rpc = origRpc;
    AppStore.saveRegistrations([]);
  }
});

test('7. Parent vs Student QR parity across deep-link router, verify-student-id Edge Function path, and migration', async () => {
  // 1. parseScannedInput distinguishes Parent QRs vs Student QRs cleanly
  const parentLegacyParsed = parseScannedInput(
    'https://www.plscf65.online/verify-parent-pass?id=PAR-PLSCF-2027-C5555&studentId=PLSCF-2027-C5555&token=P-STU555'
  );
  assert.equal(parentLegacyParsed.id, 'PLSCF-2027-C5555');
  assert.equal(parentLegacyParsed.token, 'STU555');
  assert.equal(parentLegacyParsed.isGuardianPass, true);

  const parentIndepParsed = parseScannedInput(
    'https://www.plscf65.online/verify-parent-pass?id=G-2027-8888&token=GRD888'
  );
  assert.equal(parentIndepParsed.id, 'G-2027-8888');
  assert.equal(parentIndepParsed.token, 'GRD888');
  assert.equal(parentIndepParsed.isGuardianPass, true);

  const studentParsed = parseScannedInput(
    'https://www.plscf65.online/verify-student-id?id=PLSCF-2027-C5555&token=STU555'
  );
  assert.equal(studentParsed.id, 'PLSCF-2027-C5555');
  assert.equal(studentParsed.token, 'STU555');
  assert.equal(studentParsed.isGuardianPass, false);

  // 2. resolveRouteFromLocation marks /verify-parent-pass & guardian IDs as isGuardianPass: true, student links false
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  try {
    const setMockLoc = (pathname: string, search: string) => {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: {
          location: { pathname, search, hash: '', href: `https://www.plscf65.online${pathname}${search}` },
        },
      });
    };

    setMockLoc('/verify-parent-pass', '?id=PAR-PLSCF-2027-C5555&studentId=PLSCF-2027-C5555&token=P-STU555');
    const parentRoute = resolveRouteFromLocation();
    assert.equal(parentRoute.view, 'ticket');
    assert.equal(parentRoute.isGuardianPass, true);
    assert.equal(parentRoute.ticketQuery, 'PAR-PLSCF-2027-C5555');

    setMockLoc('/verify-parent-pass', '?id=G-2027-8888&token=GRD888');
    const indepRoute = resolveRouteFromLocation();
    assert.equal(indepRoute.view, 'ticket');
    assert.equal(indepRoute.isGuardianPass, true);
    assert.equal(indepRoute.ticketQuery, 'G-2027-8888');

    setMockLoc('/verify-student-id', '?id=PLSCF-2027-C5555&token=STU555');
    const studentRoute = resolveRouteFromLocation();
    assert.equal(studentRoute.view, 'ticket');
    assert.equal(studentRoute.isGuardianPass, false);
    assert.equal(studentRoute.ticketQuery, 'PLSCF-2027-C5555');
  } finally {
    if (origWindowDesc) {
      Object.defineProperty(globalThis, 'window', origWindowDesc);
    } else {
      delete (globalThis as any).window;
    }
  }

  // 3. Edge Function fallback path (verify-student-id): parent QR -> guardian, student QR -> student
  const origRpc = supabase.rpc.bind(supabase);
  const origFunctionsDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const capturedInvokes: any[] = [];

  try {
    (supabase as any).rpc = async () => ({
      data: null,
      error: { code: 'PGRST202', message: 'rpc unavailable' },
    });

    Object.defineProperty(supabase, 'functions', {
      configurable: true,
      value: {
        invoke: async (fnName: string, options: { body?: any }) => {
          capturedInvokes.push({ fnName, body: options?.body });
          const reqId = String(options?.body?.id || '');
          const isGuardianReq = Boolean(options?.body?.is_guardian);

          if (isGuardianReq && reqId.includes('UNREG')) {
            return {
              data: {
                success: false,
                status: 'GUARDIAN_NOT_REGISTERED',
                error: 'Parent/Guardian pass not registered for this student.',
              },
              error: null,
            };
          }

          if (isGuardianReq) {
            return {
              data: {
                success: true,
                status: 'VERIFIED',
                participantType: 'guardian',
                student: {
                  id: 'PAR-PLSCF-2027-C5555',
                  studentRegistrationId: 'PLSCF-2027-C5555',
                  participantType: 'guardian',
                  isGuardianPass: true,
                  fullName: 'Mrs. Salma Khatun',
                  parentName: 'Mrs. Salma Khatun',
                  parentRelation: 'Mother',
                  category: 'current',
                  batchName: 'Class 8',
                  paymentStatus: 'paid',
                  qrToken: 'P-STU555',
                  hasParent: true,
                },
              },
              error: null,
            };
          }

          return {
            data: {
              success: true,
              status: 'VERIFIED',
              participantType: 'student',
              student: {
                id: 'PLSCF-2027-C5555',
                participantType: 'student',
                isGuardianPass: false,
                fullName: 'Nadia Islam',
                category: 'current',
                batchName: 'Class 8',
                paymentStatus: 'paid',
                qrToken: 'STU555',
                hasParent: true,
                parentName: 'Mrs. Salma Khatun',
              },
            },
            error: null,
          };
        },
      },
    });

    const parentEdgeRes = await SupabaseService.verifyStudentTicket(
      'https://www.plscf65.online/verify-parent-pass?id=PAR-PLSCF-2027-C5555&studentId=PLSCF-2027-C5555&token=P-STU555',
      undefined,
      'GATE_01'
    );
    assert.equal(parentEdgeRes.verified, true);
    assert.equal(parentEdgeRes.student?.participantType, 'guardian');
    assert.equal(parentEdgeRes.student?.fullName, 'Mrs. Salma Khatun');
    assert.equal(parentEdgeRes.student?.mobileNumber, '');
    assert.equal(parentEdgeRes.student?.email, null);
    assert.equal(parentEdgeRes.student?.address, '');
    assert.equal(capturedInvokes[0]?.fnName, 'verify-student-id');
    assert.equal(capturedInvokes[0]?.body?.id, 'PAR-PLSCF-2027-C5555');
    assert.equal(capturedInvokes[0]?.body?.token, 'P-STU555');
    assert.equal(capturedInvokes[0]?.body?.is_guardian, true);

    const unregisteredEdgeRes = await SupabaseService.verifyStudentTicket(
      'https://www.plscf65.online/verify-parent-pass?id=PAR-UNREG-01&token=P-UNREG',
      undefined,
      'GATE_01'
    );
    assert.equal(unregisteredEdgeRes.verified, false);
    assert.equal(unregisteredEdgeRes.errorType, 'NOT_FOUND');

    const studentEdgeRes = await SupabaseService.verifyStudentTicket(
      'https://www.plscf65.online/verify-student-id?id=PLSCF-2027-C5555&token=STU555',
      undefined,
      'GATE_01'
    );
    assert.equal(studentEdgeRes.verified, true);
    assert.equal(studentEdgeRes.student?.participantType, 'student');
    assert.equal(studentEdgeRes.student?.fullName, 'Nadia Islam');
    assert.equal(capturedInvokes[2]?.body?.id, 'PLSCF-2027-C5555');
    assert.equal(capturedInvokes[2]?.body?.token, 'STU555');
    assert.equal(capturedInvokes[2]?.body?.is_guardian, false);
  } finally {
    (supabase as any).rpc = origRpc;
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    } else {
      delete (supabase as any).functions;
    }
  }

  // 4. Verify verify-student-id Edge Function and migration source invariants
  const verifyEdgeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/functions/verify-student-id/index.ts'),
    'utf8'
  );
  assert.match(verifyEdgeSrc, /isParentPassUrl/);
  assert.match(verifyEdgeSrc, /guardian_registrations_2027/);
  assert.match(verifyEdgeSrc, /GUARDIAN_NOT_REGISTERED/);
  assert.match(verifyEdgeSrc, /participantType:\s*'guardian'/);
  assert.match(verifyEdgeSrc, /participantType:\s*'student'/);
  assert.ok(!verifyEdgeSrc.includes('photoUrl: safePhotoUrl'), 'Edge function must keep photoUrl stripped for zero-PII contract');

  const lookupEdgeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/functions/secure-ticket-lookup/index.ts'),
    'utf8'
  );
  assert.match(lookupEdgeSrc, /isExplicitParentLookup/);
  assert.match(lookupEdgeSrc, /participant_type:\s*'guardian'/);

  const migrationSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20270416000000_fix_parent_pass_qr_verification.sql'),
    'utf8'
  );
  assert.match(migrationSrc, /CREATE OR REPLACE FUNCTION public\.rpc_verify_student_qr/);
  assert.match(migrationSrc, /guardian_registrations_2027/);
  assert.match(migrationSrc, /GUARDIAN_NOT_REGISTERED/);
});
