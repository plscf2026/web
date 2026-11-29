import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SupabaseService, supabase } from '../services/supabase';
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
    assert.equal(res.registration?.qrToken, '64A4RZ');
    assert.equal(res.registration?.tShirtSize, 'XL');
  } finally {
    (supabase as any).rpc = origRpc;
  }
});

test('20270407000000 migration enables Registration/Guardian/Donation ID lookup without mobile while preserving zero PII', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20270407000000_fix_rpc_lookup_ticket_id_only_lookup.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.match(sql, /WHERE\s+upper\(id\)\s*=\s*v_clean\s+OR\s+upper\(qr_token\)\s*=\s*v_clean/);
  assert.match(sql, /WHERE\s+upper\(g\.id\)\s*=\s*v_clean\s+OR\s+upper\(COALESCE\(g\.registration_id,\s*''\)\)\s*=\s*v_clean\s+OR\s+upper\(g\.qr_token\)\s*=\s*v_clean/);
  assert.match(sql, /WHERE\s+upper\(id\)\s*=\s*v_clean\s+OR\s+upper\(COALESCE\(token,\s*''\)\)\s*=\s*v_clean\s+OR\s+upper\(COALESCE\(qr_token,\s*''\)\)\s*=\s*v_clean/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_lookup_ticket\(TEXT, TEXT\) TO anon, authenticated, service_role;/);
  assert.doesNotMatch(sql, /'mobile_number'|'email'|'address'|'transaction_id'/);
});
