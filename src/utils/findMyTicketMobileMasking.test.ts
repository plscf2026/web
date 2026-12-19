import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SupabaseService, supabase } from '../services/supabase';
import { IdCardStore } from '../services/idCardStore';
import {
  buildOfficialCardSvg,
  formatMobileForIdCard,
  prepareSvgForHighResRasterization,
} from './officialCardTemplates';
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

test('1. Migration 20270521000000 enforces female mobile masking & includes gender in rpc_lookup_ticket without mutating DB rows', () => {
  const sql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'supabase/migrations/20270521000000_enforce_female_mobile_masking_in_ticket_lookup.sql'
    ),
    'utf8'
  );

  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.mask_mobile_for_id_card/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_lookup_ticket/);
  assert.match(sql, /'gender',\s*s\.gender/);
  assert.match(sql, /'gender',\s*s2\.gender/);
  assert.match(sql, /'mobile_number',\s*public\.mask_mobile_for_id_card\(s\.mobile_number,\s*s\.gender\)/);
  assert.match(sql, /'parent_phone',\s*public\.mask_mobile_for_id_card\(COALESCE\(g\.guardian_phone,\s*g\.mobile_number,\s*s\.parent_phone\),\s*s\.gender\)/);
  assert.match(sql, /'mobile_number',\s*public\.mask_mobile_for_id_card\(COALESCE\(g2\.guardian_phone,\s*g2\.mobile_number\),\s*s2\.gender\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_lookup_ticket\(TEXT, TEXT\) TO anon, authenticated, service_role;/);
  assert.doesNotMatch(sql, /'email'|'address'|'transaction_id'/);
  assert.doesNotMatch(sql, /\bUPDATE\s+public\.registrations_2027\b|\bDELETE\s+FROM\s+public\.registrations_2027\b/i);
});

test('2. Edge Function secure-ticket-lookup selects gender on all lookup queries and masks female mobile numbers in responses', () => {
  const edgeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/functions/secure-ticket-lookup/index.ts'),
    'utf8'
  );

  assert.match(edgeSrc, /function maskMobileForIdCard\(/);
  // All registrations_2027 select clauses include gender
  const regSelectMatches = edgeSrc.match(/\.from\(targetTable\)\s*\.select\(([\s\S]*?)\)/g) || [];
  assert.ok(regSelectMatches.length >= 5, 'Expected all registrations_2027 select queries to be checked');
  for (const sel of regSelectMatches) {
    assert.ok(sel.includes('gender'), `registrations_2027 select query must include gender: ${sel}`);
  }
  assert.match(edgeSrc, /mobile_number:\s*maskedMobile/);
  assert.match(edgeSrc, /parent_phone:\s*maskedParentPhone/);
  assert.match(edgeSrc, /mobile_number:\s*maskedGuardianMobile/);
  assert.match(edgeSrc, /mobile_number:\s*maskedDirectGuardianPhone/);
});

test('3. Find My Ticket (RPC path): female Alumni & Guardian ID cards mask mobile to last 4 digits while male keeps full number', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  const origFunctionsDesc =
    Object.getOwnPropertyDescriptor(supabase, 'functions') ||
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(supabase), 'functions');

  // Force RPC path by making Edge Function unavailable
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    get: () => ({
      invoke: async () => ({ data: null, error: { message: 'unavailable' } }),
    }),
  });

  (supabase as any).rpc = async (fnName: string, params: any) => {
    if (fnName !== 'rpc_lookup_ticket') return { data: null, error: null };

    if (params?.p_identifier === 'PLSCF-2027-F35447') {
      return {
        data: {
          success: true,
          type: 'registration',
          ticket: {
            id: 'PLSCF-2027-F35447',
            full_name: 'Anika Ahmed',
            gender: 'female',
            mobile_number: '*******2075',
            category: 'former',
            batch_name: 'SSC 2013',
            passing_year: '2013',
            last_class_attended: 'SSC',
            payment_status: 'paid',
            registration_approval_status: 'approved',
            total_paid: 1530,
            qr_token: 'ANK737',
            card_serial_number: 737,
            has_parent: true,
            parent_name: 'Mrs. Nasrin Ahmed',
            parent_relation: 'Mother',
            parent_phone: '*******9988',
            guardian_registration_id: 'PLSCF-2027-G0737',
            guardian_qr_token: 'GRD737',
            guardian_card_serial_number: 738,
            year: 2027,
          },
          tickets: [
            {
              id: 'PLSCF-2027-F35447',
              full_name: 'Anika Ahmed',
              gender: 'female',
              mobile_number: '*******2075',
              category: 'former',
              batch_name: 'SSC 2013',
              passing_year: '2013',
              last_class_attended: 'SSC',
              payment_status: 'paid',
              registration_approval_status: 'approved',
              total_paid: 1530,
              qr_token: 'ANK737',
              card_serial_number: 737,
              has_parent: true,
              parent_name: 'Mrs. Nasrin Ahmed',
              parent_relation: 'Mother',
              parent_phone: '*******9988',
              guardian_registration_id: 'PLSCF-2027-G0737',
              guardian_qr_token: 'GRD737',
              guardian_card_serial_number: 738,
              year: 2027,
            },
            {
              id: 'PLSCF-2027-G0737',
              participant_type: 'guardian',
              student_registration_id: 'PLSCF-2027-F35447',
              linked_student_name: 'Anika Ahmed',
              gender: 'female',
              full_name: 'Mrs. Nasrin Ahmed',
              mobile_number: '*******9988',
              parent_phone: '*******9988',
              parent_relation: 'Mother',
              category: 'former',
              batch_name: 'SSC 2013',
              payment_status: 'paid',
              registration_approval_status: 'approved',
              qr_token: 'GRD737',
              card_serial_number: 738,
              year: 2027,
            },
          ],
          guardian: {
            id: 'PLSCF-2027-G0737',
            guardian_name: 'Mrs. Nasrin Ahmed',
            guardian_phone: '*******9988',
            guardian_relation: 'Mother',
            qr_token: 'GRD737',
            card_serial_number: 738,
          },
        },
        error: null,
      };
    }

    if (params?.p_identifier === 'PLSCF-2027-M1001') {
      return {
        data: {
          success: true,
          type: 'registration',
          ticket: {
            id: 'PLSCF-2027-M1001',
            full_name: 'Tariqul Islam',
            gender: 'male',
            mobile_number: '01712345678',
            category: 'former',
            batch_name: 'SSC 2012',
            passing_year: '2012',
            last_class_attended: 'SSC',
            payment_status: 'paid',
            registration_approval_status: 'approved',
            total_paid: 1530,
            qr_token: 'TRQ101',
            card_serial_number: 501,
            year: 2027,
          },
        },
        error: null,
      };
    }

    return { data: { success: false, error: 'Not found' }, error: null };
  };

  try {
    // Female alumni + linked guardian pass
    const femaleRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-F35447', '');
    assert.ok(!femaleRes.error);
    assert.equal(femaleRes.registrations?.length, 2);

    const femaleStudent = femaleRes.registrations![0];
    assert.equal(femaleStudent.gender, 'female');
    assert.equal(femaleStudent.mobileNumber, '*******2075');
    assert.equal(femaleStudent.parentPhone, '*******9988');

    const femaleCard = IdCardStore.getOrBuildCardForRegistration(femaleStudent);
    assert.equal(femaleCard.gender, 'female');
    const femaleSvg = buildOfficialCardSvg({
      cardType: 'alumni',
      name: femaleCard.studentName,
      classOrBatch: femaleCard.passingYear,
      yearOrSession: femaleCard.lastClassAttended,
      mobile: femaleCard.contactNumber,
      gender: femaleCard.gender,
      token: femaleCard.qrToken,
      cardSerialNumber: femaleCard.cardSerialNumber,
      registrationId: femaleCard.registrationId,
      uniqueId: 'female_find_ticket_1',
    });
    assert.ok(femaleSvg.includes('*******2075'), 'Female alumni ID card must display masked mobile');
    assert.equal(femaleSvg.includes('01339792075'), false, 'Female alumni ID card must not expose full mobile');

    const rasterizedSvg = prepareSvgForHighResRasterization(femaleSvg);
    assert.ok(rasterizedSvg.includes('*******2075'), 'High-res Print/Photo/PDF SVG must preserve masked mobile');
    assert.equal(rasterizedSvg.includes('01339792075'), false);

    // Linked guardian pass from Find My Ticket
    const femaleGuardian = femaleRes.registrations![1];
    assert.equal(femaleGuardian.gender, 'female');
    assert.equal(femaleGuardian.mobileNumber, '*******9988');
    const parentCard = IdCardStore.getOrBuildCardForRegistration(femaleGuardian);
    const parentSvg = buildOfficialCardSvg({
      cardType: 'parent',
      name: parentCard.parentName || parentCard.studentName,
      classOrBatch: parentCard.linkedStudentName,
      yearOrSession: parentCard.parentRelation,
      mobile: parentCard.parentPhone || parentCard.contactNumber,
      gender: parentCard.gender,
      token: parentCard.guardianQrToken || parentCard.qrToken,
      cardSerialNumber: parentCard.guardianCardSerialNumber,
      registrationId: parentCard.guardianRegistrationId,
      uniqueId: 'female_parent_find_ticket_1',
    });
    assert.ok(parentSvg.includes('*******9988'), 'Guardian pass of female student must display masked phone');
    assert.equal(parentSvg.includes('01811229988'), false);

    // Male alumni keeps full mobile number
    const maleRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-M1001', '');
    assert.ok(!maleRes.error);
    assert.equal(maleRes.registration?.gender, 'male');
    assert.equal(maleRes.registration?.mobileNumber, '01712345678');
    const maleCard = IdCardStore.getOrBuildCardForRegistration(maleRes.registration!);
    const maleSvg = buildOfficialCardSvg({
      cardType: 'alumni',
      name: maleCard.studentName,
      classOrBatch: maleCard.passingYear,
      yearOrSession: maleCard.lastClassAttended,
      mobile: maleCard.contactNumber,
      gender: maleCard.gender,
      token: maleCard.qrToken,
      cardSerialNumber: maleCard.cardSerialNumber,
      registrationId: maleCard.registrationId,
      uniqueId: 'male_find_ticket_1',
    });
    assert.ok(maleSvg.includes('01712345678'), 'Male alumni ID card must display full mobile number');
  } finally {
    (supabase as any).rpc = origRpc;
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    }
  }
});

test('4. Find My Ticket (Edge Function + RPC enrichment + localStorage fallback) enforces masking without altering stored records', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  const origFunctionsDesc =
    Object.getOwnPropertyDescriptor(supabase, 'functions') ||
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(supabase), 'functions');

  // Case A: Edge Function returns gender + raw mobile (defensive client masking ensures public output is still masked)
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    get: () => ({
      invoke: async (fnName: string) => {
        if (fnName === 'secure-ticket-lookup') {
          return {
            data: {
              success: true,
              ticket: {
                id: 'PLSCF-2027-F35447',
                full_name: 'Anika Ahmed',
                gender: 'Female',
                mobile_number: '01339792075',
                category: 'former',
                batch_name: 'SSC 2013',
                passing_year: '2013',
                last_class_attended: 'SSC',
                payment_status: 'paid',
                registration_approval_status: 'approved',
                total_paid: 1530,
                qr_token: 'ANK737',
                card_serial_number: 737,
                has_parent: true,
                parent_name: 'Mrs. Nasrin Ahmed',
                parent_phone: '01811229988',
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

  (supabase as any).rpc = async () => ({ data: null, error: { message: 'offline' } });

  try {
    const edgeRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-F35447', '01339792075');
    assert.ok(!edgeRes.error);
    assert.equal(edgeRes.registration?.mobileNumber, '*******2075');
    assert.equal(edgeRes.registration?.parentPhone, '*******9988');

    // Case B: Edge Function omits gender -> enrichment from rpc_lookup_ticket supplies gender and triggers masking
    Object.defineProperty(supabase, 'functions', {
      configurable: true,
      get: () => ({
        invoke: async () => ({
          data: {
            success: true,
            ticket: {
              id: 'PLSCF-2027-F9999',
              full_name: 'Nadia Rahman',
              mobile_number: '01755443322',
              category: 'former',
              batch_name: 'SSC 2015',
              passing_year: '2015',
              payment_status: 'paid',
              qr_token: 'NAD999',
              year: 2027,
            },
          },
          error: null,
        }),
      }),
    });
    (supabase as any).rpc = async (fnName: string) => {
      if (fnName === 'rpc_lookup_ticket') {
        return {
          data: {
            success: true,
            tickets: [
              {
                id: 'PLSCF-2027-F9999',
                gender: 'female',
                last_class_attended: 'SSC',
                mobile_number: '*******3322',
              },
            ],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    };

    const enrichedRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-F9999', '01755443322');
    assert.ok(!enrichedRes.error);
    assert.equal(enrichedRes.registration?.gender, 'female');
    assert.equal(enrichedRes.registration?.mobileNumber, '*******3322');

    // Case C: LocalStorage fallback masks female output while preserving raw localStorage record intact
    Object.defineProperty(supabase, 'functions', {
      configurable: true,
      get: () => ({
        invoke: async () => ({ data: null, error: { message: 'offline' } }),
      }),
    });
    (supabase as any).rpc = async () => ({ data: null, error: { message: 'offline' } });

    const existingReg: RegistrationRecord = {
      id: 'PLSCF-2027-F35447',
      fullName: 'Anika Ahmed',
      photoUrl: '',
      address: 'Faridpur',
      category: 'former',
      passingYear: '2013',
      lastClassAttended: 'SSC',
      mobileNumber: '01339792075',
      gender: 'female',
      tShirtSize: 'M',
      batchName: 'SSC 2013',
      registrationFee: 1500,
      donationAmount: 0,
      totalPaid: 1530,
      paymentStatus: 'paid',
      transactionId: 'TXN-35447',
      paymentMethod: 'bkash',
      registeredAt: '2026-11-01T10:00:00Z',
      isTShirtCollected: false,
      qrToken: 'ANK737',
      hasParent: true,
      parentName: 'Mrs. Nasrin Ahmed',
      parentPhone: '01811229988',
      parentRelation: 'Mother',
      year: 2027,
    };

    const storageKey = 'plscf_reunion_registrations_v1';
    localStorage.setItem(storageKey, JSON.stringify([existingReg]));

    const localRes = await SupabaseService.lookupVerifiedTicket('PLSCF-2027-F35447', '');
    assert.ok(!localRes.error);
    assert.equal(localRes.registration?.mobileNumber, '*******2075');
    assert.equal(localRes.registration?.parentPhone, '*******9988');

    // Stored record remains untouched (unmasked)
    const rawStored = JSON.parse(localStorage.getItem(storageKey) || '[]');
    assert.equal(rawStored[0].mobileNumber, '01339792075');
    assert.equal(rawStored[0].parentPhone, '01811229988');
    localStorage.removeItem(storageKey);
  } finally {
    (supabase as any).rpc = origRpc;
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    }
  }
});

test('5. OfficialCardBadge & TicketView share identical masking across Preview, Print, Download Photo, and Download PDF', () => {
  const badgeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/idcard/OfficialCardBadge.tsx'),
    'utf8'
  );
  const templatesSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/officialCardTemplates.ts'),
    'utf8'
  );
  const ticketViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TicketView.tsx'),
    'utf8'
  );

  // OfficialCardBadge passes single cardData (with gender) to Preview, Print, Photo, and PDF
  assert.ok(badgeSrc.includes('gender: isPreviewCard ? undefined : student.gender'));
  assert.ok(badgeSrc.includes('const svgContent = buildOfficialCardSvg(cardData);'));
  assert.ok(badgeSrc.includes('printOfficialCard(\n        cardData,'));
  assert.ok(badgeSrc.includes('generateOfficialCardImage(cardData)'));
  assert.ok(badgeSrc.includes('generateOfficialCardPdf(cardData)'));

  // All raster exports (Photo, PDF, Print) build from buildOfficialCardSvg(readyData) -> formatMobileForIdCard
  assert.ok(templatesSrc.includes('const readyData = await preloadCardAssets(data);'));
  assert.ok(templatesSrc.includes('const svgString = buildOfficialCardSvg(readyData);'));
  assert.ok(templatesSrc.includes('formatMobileForIdCard(rawInputMobile, data.gender)'));

  // TicketView formats parent pass contact phone via formatMobileForIdCard
  assert.ok(
    ticketViewSrc.includes(
      'formatMobileForIdCard(registration.parentPhone || registration.mobileNumber, registration.gender)'
    )
  );
  assert.equal(formatMobileForIdCard('*******2075', 'female'), '*******2075');
});
