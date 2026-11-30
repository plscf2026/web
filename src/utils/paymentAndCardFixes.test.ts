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

test('2. StudentIdService.verifyStudentIdAsync prioritizes authoritative cloud RPC over stale seed cache', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  try {
    // Cloud reports seed ID PLSC-2026-101 is ALREADY_USED
    (supabase as any).rpc = async (fnName: string) => {
      if (fnName === 'rpc_verify_student_id') {
        return { data: { success: false, status: 'ALREADY_USED' }, error: null };
      }
      return { data: null, error: null };
    };

    const cloudUsed = await StudentIdService.verifyStudentIdAsync('PLSC-2026-101');
    assert.equal(cloudUsed.success, false);
    assert.equal(cloudUsed.status, 'ALREADY_USED');

    // Network/transport failure falls back gracefully to local cache for offline testing
    (supabase as any).rpc = async () => {
      return { data: null, error: { message: 'TypeError: fetch failed' } };
    };
    const offlineSeed = await StudentIdService.verifyStudentIdAsync('PLSC-2026-101');
    assert.equal(offlineSeed.success, true);
    assert.equal(offlineSeed.status, 'AVAILABLE');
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
