import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SupabaseService, supabase } from '../services/supabase';
import { IdCardStore } from '../services/idCardStore';
import { buildOfficialCardSvg } from './officialCardTemplates';
import { RegistrationRecord } from '../types';

// Mock in-memory localStorage for Node test runner environment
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

test('Flexible Ticket Lookup: Mobile Number is Enough OR Registration ID / Token', async () => {
  const mockRegistration: RegistrationRecord = {
    id: 'PLSCF-2027-TEST01',
    fullName: 'Test Student',
    mobileNumber: '01799887766',
    qrToken: 'TK7766',
    category: 'former',
    paymentStatus: 'paid',
    totalPaid: 1500,
    registrationFee: 1500,
    donationAmount: 0,
    tShirtSize: 'XL',
    year: 2027,
    batchName: 'Batch 2020',
    registeredAt: new Date().toISOString(),
    gender: 'male',
    hasParent: false,
    isCheckedIn: false,
    isTShirtCollected: false,
    photoUrl: '',
    address: 'Faridpur',
    transactionId: 'TX123',
    paymentMethod: 'bkash',
  };

  const storageKey = 'plscf_reunion_registrations_v2';
  localStorage.setItem(storageKey, JSON.stringify([mockRegistration]));

  // 1. Validation: both empty returns friendly error
  const emptyRes = await SupabaseService.lookupVerifiedTicket('', '');
  assert.ok(emptyRes.error, 'Empty lookup should return validation error');

  // 2. Mobile number only is enough
  const mobileOnlyRes = await SupabaseService.lookupVerifiedTicket('', '01799887766');
  assert.ok(!mobileOnlyRes.error, 'Mobile-only lookup should succeed');
  assert.equal(mobileOnlyRes.registration?.id, 'PLSCF-2027-TEST01');
  assert.equal(mobileOnlyRes.registration?.fullName, 'Test Student');

  // 3. Registration ID only is enough
  const idOnlyRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-TEST01', '');
  assert.ok(!idOnlyRes.error, 'ID-only lookup should succeed');
  assert.equal(idOnlyRes.registration?.id, 'PLSCF-2027-TEST01');

  // 4. Token only is enough
  const tokenOnlyRes = await SupabaseService.lookupVerifiedTicket('TK7766', '');
  assert.ok(!tokenOnlyRes.error, 'Token-only lookup should succeed');
  assert.equal(tokenOnlyRes.registration?.id, 'PLSCF-2027-TEST01');

  // 5. Both Mobile and Registration ID work together
  const bothRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-TEST01', '01799887766');
  assert.ok(!bothRes.error, 'Dual lookup should succeed');
  assert.equal(bothRes.registration?.id, 'PLSCF-2027-TEST01');

  localStorage.removeItem(storageKey);
});

test('Registration ID-only cloud RPC lookup invokes rpc_lookup_ticket without requiring mobile number', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  let capturedFn = '';
  let capturedParams: any = null;

  (supabase as any).rpc = async (fnName: string, params: any) => {
    capturedFn = fnName;
    capturedParams = params;
    if (fnName === 'rpc_lookup_ticket' && params?.p_identifier === 'PLSCF-2027-F3000' && params?.p_mobile === '') {
      return {
        data: {
          success: true,
          type: 'registration',
          ticket: {
            id: 'PLSCF-2027-F3000',
            full_name: 'K. S. MAHMUD',
            category: 'former',
            batch_name: 'SSC 2001',
            passing_year: '2001',
            t_shirt_size: 'XL',
            payment_status: 'paid',
            registration_approval_status: 'approved',
            total_paid: 1527,
            qr_token: '64A4RZ',
            year: 2027,
            mobile_number: '01911985125',
            photo_url: 'https://hnthoszbkhvygoowtvau.supabase.co/storage/v1/object/public/student-photos/2001/DRAFT-1795910851176-7052/profile.webp',
            photo_storage_path: '2001/DRAFT-1795910851176-7052/profile.webp',
          },
        },
        error: null,
      };
    }
    return { data: { success: false, error: 'Not found' }, error: null };
  };

  try {
    const res = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-F3000', '');
    assert.equal(capturedFn, 'rpc_lookup_ticket');
    assert.deepEqual(capturedParams, { p_identifier: 'PLSCF-2027-F3000', p_mobile: '' });
    assert.ok(!res.error, 'ID-only cloud lookup should not return error');
    assert.equal(res.registration?.id, 'PLSCF-2027-F3000');
    assert.equal(res.registration?.mobileNumber, '01911985125');
    assert.equal(res.registration?.qrToken, '64A4RZ');
    assert.equal(res.registration?.tShirtSize, 'XL');

    const cardRecord = IdCardStore.getOrBuildCardForRegistration(res.registration!);
    assert.equal(cardRecord.contactNumber, '01911985125');
    const cardSvg = buildOfficialCardSvg({
      cardType: 'alumni',
      name: cardRecord.studentName,
      classOrBatch: cardRecord.batchName,
      yearOrSession: cardRecord.batchYear,
      mobile: cardRecord.contactNumber,
      token: cardRecord.qrToken,
      registrationId: cardRecord.registrationId,
      photoUrl: '',
      qrDataUrl: '',
    });
    assert.ok(cardSvg.includes('01911985125'), 'Generated ID card SVG must show attendee mobile number');
    assert.equal(cardSvg.includes('>N/A<'), false, 'Generated ID card SVG must not display N/A for mobile number');
  } finally {
    (supabase as any).rpc = origRpc;
  }
});

test('20270407000000 and 20270408000000 migrations enable ID-only lookup and card mobile display without leaking non-card PII', () => {
  const migration07 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20270407000000_fix_rpc_lookup_ticket_id_only_lookup.sql'),
    'utf8'
  );
  const migration08 = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20270408000000_include_mobile_in_rpc_lookup_ticket_for_id_card.sql'),
    'utf8'
  );

  for (const sql of [migration07, migration08]) {
    assert.match(sql, /WHERE\s+upper\(id\)\s*=\s*v_clean\s+OR\s+upper\(qr_token\)\s*=\s*v_clean/);
    assert.match(sql, /WHERE\s+upper\(g\.id\)\s*=\s*v_clean\s+OR\s+upper\(COALESCE\(g\.registration_id,\s*''\)\)\s*=\s*v_clean\s+OR\s+upper\(g\.qr_token\)\s*=\s*v_clean/);
    assert.match(sql, /WHERE\s+upper\(id\)\s*=\s*v_clean\s+OR\s+upper\(COALESCE\(token,\s*''\)\)\s*=\s*v_clean\s+OR\s+upper\(COALESCE\(qr_token,\s*''\)\)\s*=\s*v_clean/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_lookup_ticket\(TEXT, TEXT\) TO anon, authenticated, service_role;/);
    assert.doesNotMatch(sql, /'email'|'address'|'transaction_id'/);
  }

  assert.match(migration08, /'mobile_number',\s*v_student\.mobile_number/);
  assert.match(migration08, /'parent_phone',\s*COALESCE\(v_guardian\.guardian_phone,\s*v_guardian\.mobile_number,\s*v_student\.parent_phone\)/);
  assert.match(migration08, /'guardian_phone',\s*COALESCE\(v_guardian\.guardian_phone,\s*v_guardian\.mobile_number\)/);
  // Ensure donation branch stays PII-free (no mobile_number key inside Section C jsonb_build_object)
  const donationSection = migration08.split('-- C) Donation lookup')[1] || '';
  assert.doesNotMatch(donationSection, /'mobile_number'/);
});

test('20270415000000 migration supports multi-student/attendee mobile lookup with deduplication and zero PII leak', () => {
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20270415000000_multi_student_mobile_lookup.sql'),
    'utf8'
  );

  // Verifies multi-ticket return and deduplication
  assert.match(sql, /'tickets',\s*v_all_tickets/);
  assert.match(sql, /'ticket',\s*v_first_ticket/);
  assert.match(sql, /v_all_tickets\s*:=\s*v_student_tickets\s*\|\|\s*v_guardian_tickets;/);
  assert.match(sql, /SELECT\s+DISTINCT\s+ON\s*\(elem->>'id'\)\s*elem/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_lookup_ticket\(TEXT, TEXT\) TO anon, authenticated, service_role;/);
  assert.doesNotMatch(sql, /'email'|'address'|'transaction_id'/);
});

test('Multi-student mobile lookup: returns all matching students and parents sharing the same mobile number', async () => {
  const student1: RegistrationRecord = {
    id: 'PLSCF-2027-STU01',
    fullName: 'Rahim Ahmed',
    mobileNumber: '01711223344',
    category: 'former',
    batchName: 'Batch 2010',
    paymentStatus: 'paid',
    totalPaid: 1530,
    registrationFee: 1500,
    donationAmount: 0,
    tShirtSize: 'L',
    year: 2027,
    registeredAt: '2026-01-10T10:00:00Z',
    gender: 'male',
    hasParent: false,
    isCheckedIn: false,
    isTShirtCollected: false,
    photoUrl: '',
    address: 'Faridpur',
    transactionId: 'TX01',
    paymentMethod: 'bkash',
    qrToken: 'TK001',
  };

  const student2: RegistrationRecord = {
    id: 'PLSCF-2027-STU02',
    fullName: 'Karim Ahmed',
    mobileNumber: '01711223344',
    category: 'current',
    batchName: 'Class 10',
    paymentStatus: 'paid',
    totalPaid: 510,
    registrationFee: 500,
    donationAmount: 0,
    tShirtSize: 'M',
    year: 2027,
    registeredAt: '2026-01-11T12:00:00Z',
    gender: 'male',
    hasParent: false,
    isCheckedIn: false,
    isTShirtCollected: false,
    photoUrl: '',
    address: 'Faridpur',
    transactionId: 'TX02',
    paymentMethod: 'bkash',
    qrToken: 'TK002',
  };

  const storageKey = 'plscf_reunion_registrations_v2';
  localStorage.setItem(storageKey, JSON.stringify([student1, student2]));

  try {
    const res = await SupabaseService.lookupVerifiedTicket('', '01711223344');
    assert.ok(!res.error, 'Lookup should succeed');
    assert.equal(res.type, 'registration');
    assert.ok(Array.isArray(res.registrations), 'registrations should be an array');
    assert.equal(res.registrations!.length, 2, 'Both registered students should be returned');
    assert.equal(res.registrations![0].id, 'PLSCF-2027-STU01');
    assert.equal(res.registrations![0].fullName, 'Rahim Ahmed');
    assert.equal(res.registrations![1].id, 'PLSCF-2027-STU02');
    assert.equal(res.registrations![1].fullName, 'Karim Ahmed');
  } finally {
    localStorage.removeItem(storageKey);
  }
});

test('RPC cloud multi-attendee lookup: parses tickets array and maps both student and guardian passes', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  (supabase as any).rpc = async (fnName: string, params: any) => {
    if (fnName === 'rpc_lookup_ticket' && params?.p_mobile === '01309026240') {
      return {
        data: {
          success: true,
          type: 'registration',
          ticket: {
            id: 'PLSCF-2027-F48535',
            full_name: 'Puja Saha',
            category: 'former',
            batch_name: 'SSC 2009',
            mobile_number: '01752262009',
            parent_phone: '01309026240',
            payment_status: 'paid',
            total_paid: 1530,
            qr_token: 'E62NQZ',
            has_parent: true,
            parent_name: 'Sagar',
            guardian_registration_id: 'PLSCF-2027-G6079',
          },
          tickets: [
            {
              id: 'PLSCF-2027-F48535',
              full_name: 'Puja Saha',
              category: 'former',
              batch_name: 'SSC 2009',
              mobile_number: '01752262009',
              parent_phone: '01309026240',
              payment_status: 'paid',
              total_paid: 1530,
              qr_token: 'E62NQZ',
              has_parent: true,
              parent_name: 'Sagar',
              guardian_registration_id: 'PLSCF-2027-G6079',
            },
            {
              id: 'PLSCF-2027-G6079',
              participant_type: 'guardian',
              full_name: 'Sagar',
              mobile_number: '01309026240',
              payment_status: 'paid',
              total_paid: 510,
              qr_token: 'YQY3HB',
              student_registration_id: 'PLSCF-2027-F48535',
              batch_name: 'Guardian Pass',
              parent_relation: 'Husband',
            },
          ],
        },
        error: null,
      };
    }
    return { data: { success: false, error: 'Not found' }, error: null };
  };

  try {
    const res = await SupabaseService.lookupVerifiedTicket('', '01309026240');
    assert.ok(!res.error);
    assert.equal(res.type, 'registration');
    assert.ok(Array.isArray(res.registrations));
    assert.equal(res.registrations!.length, 2, 'Both student and guardian pass must be returned');

    const student = res.registrations![0];
    const guardian = res.registrations![1];
    assert.equal(student.id, 'PLSCF-2027-F48535');
    assert.equal(student.fullName, 'Puja Saha');
    assert.equal(student.category, 'former');

    assert.equal(guardian.id, 'PLSCF-2027-G6079');
    assert.equal(guardian.fullName, 'Sagar');
    assert.equal(guardian.participantType, 'guardian');
    assert.equal(guardian.parentRelation, 'Husband');
  } finally {
    (supabase as any).rpc = origRpc;
  }
});
