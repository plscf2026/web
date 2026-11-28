import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SupabaseService, supabase, resolveStudentPhotoUrl } from '../services/supabase';
import { AppStore } from '../services/store';
import { IdCardStore } from '../services/idCardStore';
import { RegistrationRecord } from '../types';

const SAMPLE_STORAGE_PATH = 'general/DRAFT-1795883351561-7590/profile.webp';
const EXPECTED_CDN_URL = resolveStudentPhotoUrl('', SAMPLE_STORAGE_PATH);

test('1. resolveStudentPhotoUrl consistently resolves storage paths and blocks placeholders/Base64', () => {
  assert.ok(
    EXPECTED_CDN_URL.endsWith(`/storage/v1/object/public/student-photos/${SAMPLE_STORAGE_PATH}`),
    'Storage path must resolve to public student-photos CDN URL'
  );
  assert.equal(
    resolveStudentPhotoUrl('https://example.com/photo.jpg', SAMPLE_STORAGE_PATH),
    EXPECTED_CDN_URL,
    'Authoritative storagePath takes precedence over fallback URL'
  );
  assert.equal(
    resolveStudentPhotoUrl('data:image/png;base64,ABC', null),
    '',
    'Base64 data URIs must not leak through DB row mappers when storagePath is absent'
  );
  assert.equal(
    resolveStudentPhotoUrl('https://images.unsplash.com/photo-123', null),
    '',
    'Stock Unsplash placeholder URLs must be rejected'
  );
});

test('2. Path 2 (Mobile Verification) & Path 3 (QR Scanner) read identical photoUrl and tShirtSize from verified DB record', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  const origFunctionsDesc =
    Object.getOwnPropertyDescriptor(supabase, 'functions') ||
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(supabase), 'functions');

  // Clear local cache to simulate fresh cross-device lookup & scanner
  const prevRegs = AppStore.getRegistrations();
  AppStore.saveRegistrations([]);

  // Simulate Edge Function returning non-429 error/unavailable so rpc_lookup_ticket mobile-only path is exercised
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    get: () => ({
      invoke: async (fnName: string) => {
        if (fnName === 'secure-ticket-lookup') {
          return {
            data: {
              success: true,
              ticket: {
                id: 'PLSCF-2027-F3205',
                full_name: 'Showurav Biswas Suvo',
                photo_url: EXPECTED_CDN_URL,
                photo_storage_path: SAMPLE_STORAGE_PATH,
                category: 'former',
                batch_name: 'SSC 2013',
                passing_year: '2013',
                t_shirt_size: 'XXXL',
                payment_status: 'paid',
                registration_approval_status: 'approved',
                total_paid: 1527,
                qr_token: 'W10QVM',
                year: 2027,
              },
            },
            error: null,
          };
        }
        return { data: null, error: { message: 'unavailable' } };
      },
    }),
  });

  (supabase as any).rpc = async (fnName: string, params: any) => {
    if (fnName === 'rpc_lookup_ticket') {
      assert.equal(params.p_mobile, '01711223344');
      return {
        data: {
          success: true,
          type: 'registration',
          ticket: {
            id: 'PLSCF-2027-F3205',
            full_name: 'Showurav Biswas Suvo',
            photo_url: EXPECTED_CDN_URL,
            photo_storage_path: SAMPLE_STORAGE_PATH,
            category: 'former',
            batch_name: 'SSC 2013',
            passing_year: '2013',
            t_shirt_size: 'XXXL',
            payment_status: 'paid',
            registration_approval_status: 'approved',
            total_paid: 1527,
            qr_token: 'W10QVM',
            year: 2027,
            is_tshirt_collected: false,
            is_checked_in: false,
          },
          guardian: null,
        },
        error: null,
      };
    }

    if (fnName === 'rpc_verify_student_qr') {
      return {
        data: {
          success: true,
          status: 'VERIFIED',
          participantType: 'student',
          student: {
            id: 'PLSCF-2027-F3205',
            participantType: 'student',
            fullName: 'Showurav Biswas Suvo',
            photoUrl: EXPECTED_CDN_URL,
            photoStoragePath: SAMPLE_STORAGE_PATH,
            category: 'former',
            batchName: 'SSC 2013',
            passingYear: '2013',
            tShirtSize: 'XXXL',
            isTShirtCollected: false,
            paymentStatus: 'paid',
            registrationApprovalStatus: 'approved',
            isCheckedIn: false,
            isInside: false,
            gateStatus: 'NOT_ENTERED',
            hasParent: false,
            isGuardianPass: false,
            qrToken: 'W10QVM',
          },
        },
        error: null,
      };
    }

    return { data: null, error: null };
  };

  try {
    // Path 2a: Mobile-only verification (uses rpc_lookup_ticket)
    const mobileLookup = await SupabaseService.lookupVerifiedTicket('', '01711223344');
    assert.equal(mobileLookup.registration?.id, 'PLSCF-2027-F3205');
    assert.equal(mobileLookup.registration?.photoUrl, EXPECTED_CDN_URL);
    assert.equal(mobileLookup.registration?.tShirtSize, 'XXXL');

    const cardFromMobile = IdCardStore.getOrBuildCardForRegistration(mobileLookup.registration!);
    assert.equal(cardFromMobile.photoUrl, EXPECTED_CDN_URL);
    assert.equal(cardFromMobile.hasPhoto, true);

    // Path 2b: ID + Mobile verification (uses secure-ticket-lookup)
    const dualLookup = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-F3205', '01711223344');
    assert.equal(dualLookup.registration?.photoUrl, EXPECTED_CDN_URL);
    assert.equal(dualLookup.registration?.tShirtSize, 'XXXL');

    // Path 3: QR Scanner verification (uses rpc_verify_student_qr -> verifyStudentTicket)
    const qrScan = await AppStore.verifyStudentTicketAsync('PLSCF-2027-F3205', 'W10QVM', 'DRESS_STAFF');
    assert.equal(qrScan.verified, true);
    assert.equal(qrScan.student?.photoUrl, EXPECTED_CDN_URL);
    assert.equal(qrScan.student?.tShirtSize, 'XXXL');
    // Still enforces zero PII on scanner response
    assert.equal(qrScan.student?.mobileNumber, '');
    assert.equal(qrScan.student?.totalPaid, 0);

    // Also ensure stale cached entry missing photoUrl self-heals via cloud verification
    const staleEntry: RegistrationRecord = {
      ...qrScan.student!,
      photoUrl: '',
      tShirtSize: 'L',
    };
    AppStore.saveRegistrations([staleEntry]);
    const healedScan = await AppStore.verifyStudentTicketAsync('PLSCF-2027-F3205', 'W10QVM', 'GATE_STAFF');
    assert.equal(healedScan.verified, true);
    assert.equal(healedScan.student?.photoUrl, EXPECTED_CDN_URL);
    assert.equal(healedScan.student?.tShirtSize, 'XXXL');
  } finally {
    (supabase as any).rpc = origRpc;
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    }
    AppStore.saveRegistrations(prevRegs);
  }
});

test('3. SQL migration and verifyStudentTicket do not hardcode T-shirt size "L" or omit photo fields', () => {
  const root = process.cwd();
  const migrationSrc = fs.readFileSync(
    path.join(root, 'supabase/migrations/20270405000000_sync_photo_and_tshirt_across_all_lookup_and_qr_rpcs.sql'),
    'utf8'
  );
  const supabaseTsSrc = fs.readFileSync(path.join(root, 'src/services/supabase.ts'), 'utf8');
  const ticketLookupFnSrc = fs.readFileSync(
    path.join(root, 'supabase/functions/secure-ticket-lookup/index.ts'),
    'utf8'
  );

  // Migration invariants
  assert.ok(migrationSrc.includes("'photo_url', v_student.photo_url"));
  assert.ok(migrationSrc.includes("'t_shirt_size', v_student.t_shirt_size"));
  assert.ok(migrationSrc.includes("'photoUrl', v_student.photo_url"));
  assert.ok(migrationSrc.includes("'tShirtSize', v_student.t_shirt_size"));

  // verifyStudentTicket must read s.tShirtSize || s.t_shirt_size instead of hardcoded 'L'
  assert.ok(supabaseTsSrc.includes("s.tShirtSize || s.t_shirt_size || 'L'"));

  // Edge Function selects photo_storage_path & parent_photo_storage_path
  assert.ok(ticketLookupFnSrc.includes('photo_storage_path'));
  assert.ok(ticketLookupFnSrc.includes('parent_photo_storage_path'));
});
