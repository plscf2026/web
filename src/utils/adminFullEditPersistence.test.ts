import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SupabaseService, supabase } from '../services/supabase';
import { AppStore } from '../services/store';
import { RegistrationRecord } from '../types';

const mockStorage: Record<string, string> = {};
if (typeof globalThis.localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (key: string) => (key in mockStorage ? mockStorage[key] : null),
    setItem: (key: string, val: string) => {
      mockStorage[key] = String(val);
    },
    removeItem: (key: string) => {
      delete mockStorage[key];
    },
    clear: () => {
      for (const k of Object.keys(mockStorage)) delete mockStorage[k];
    },
  };
}

function makeSampleRecord(): RegistrationRecord {
  return {
    id: 'PLSCF-2027-F1310',
    fullName: 'Md. Hasibul Haque',
    fullNameBn: 'মো: হাসিবুল হক',
    photoUrl: 'https://hnthoszbkhvygoowtvau.supabase.co/storage/v1/object/public/student-photos/general/sample/profile.webp',
    photoStoragePath: 'general/sample/profile.webp',
    mobileNumber: '01748858182',
    email: 'hasibhaque43@gmail.com',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2005',
    lastClassAttended: 'Class 10',
    batchName: 'SSC 2005',
    tShirtSize: 'L',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1527,
    paymentStatus: 'paid',
    transactionId: 'DKT95E0XK7',
    paymentMethod: 'bkash',
    registeredAt: '2026-11-29T04:11:29Z',
    qrToken: '7QG61F',
    isTShirtCollected: false,
    isCheckedIn: false,
    gender: 'male',
    bloodGroup: 'O+',
    hasParent: false,
    year: 2027,
  };
}

test('SupabaseService.adminUpdateRegistration sends all submitted fields to rpc_admin_update_registration and returns updated row cleanly', async () => {
  const origRpc = supabase.rpc.bind(supabase);
  const origRegs = AppStore.getRegistrations();
  AppStore.saveRegistrations([makeSampleRecord()]);

  let capturedRpcName = '';
  let capturedArgs: any = null;

  (supabase as any).rpc = async (fnName: string, args: any) => {
    capturedRpcName = fnName;
    capturedArgs = args;
    if (args?.p_updates?.transaction_id === 'DUPLICATE_TRX') {
      return {
        data: {
          success: false,
          error: 'DUPLICATE_CONFLICT',
          message: 'Another paid registration already exists with that Transaction ID.',
        },
        error: null,
      };
    }
    return {
      data: {
        success: true,
        registration: {
          id: args.p_id,
          ...args.p_updates,
          qr_token: '7QG61F',
          registered_at: '2026-11-29T04:11:29Z',
          year: 2027,
        },
        guardian: null,
      },
      error: null,
    };
  };

  try {
    const res = await SupabaseService.adminUpdateRegistration(
      'PLSCF-2027-F1310',
      {
        fullName: 'Md. Hasibul Haque (Hasib)',
        fullNameBn: 'মো: হাসিবুল হক (হাসিব)',
        mobileNumber: '01748858182',
        email: 'updated@example.com',
        address: 'Kamalapur, Kotwali, Faridpur',
        gender: 'male',
        bloodGroup: 'AB+',
        category: 'former',
        passingYear: '2003',
        lastClassAttended: 'SSC',
        batchName: 'SSC 2003',
        tShirtSize: 'XL',
        donationAmount: 500,
        totalPaid: 2036,
        notes: 'Verified SSC 2003 batch',
      },
      { id: 'ADM-01', fullName: 'Super Admin', role: 'super_admin' },
      2027
    );

    assert.equal(capturedRpcName, 'rpc_admin_update_registration');
    assert.equal(capturedArgs.p_id, 'PLSCF-2027-F1310');
    assert.equal(capturedArgs.p_updates.full_name, 'Md. Hasibul Haque (Hasib)');
    assert.equal(capturedArgs.p_updates.full_name_bn, 'মো: হাসিবুল হক (হাসিব)');
    assert.equal(capturedArgs.p_updates.blood_group, 'AB+');
    assert.equal(capturedArgs.p_updates.passing_year, '2003');
    assert.equal(capturedArgs.p_updates.last_class_attended, 'SSC');
    assert.equal(capturedArgs.p_updates.batch_name, 'SSC 2003');
    assert.equal(capturedArgs.p_updates.t_shirt_size, 'XL');
    assert.equal(capturedArgs.p_updates.donation_amount, 500);
    assert.equal(capturedArgs.p_updates.notes, 'Verified SSC 2003 batch');

    assert.equal(res.success, true);
    assert.ok(res.registration);
    assert.equal(res.registration?.batchName, 'SSC 2003');
    assert.equal(res.registration?.passingYear, '2003');
    assert.equal(res.registration?.bloodGroup, 'AB+');

    const saved = AppStore.applyUpdatedRegistration(res.registration!, 2027);
    assert.equal(saved.batchName, 'SSC 2003');
    assert.equal(AppStore.getRegistrations().length, 1, 'Applying update must NEVER create duplicate local records');

    const conflictRes = await SupabaseService.adminUpdateRegistration(
      'PLSCF-2027-F1310',
      { transactionId: 'DUPLICATE_TRX' },
      { id: 'ADM-01', fullName: 'Super Admin', role: 'super_admin' },
      2027
    );
    assert.equal(conflictRes.success, false);
    assert.match(conflictRes.error || '', /Duplicate|already exists/i);
  } finally {
    (supabase as any).rpc = origRpc;
    AppStore.saveRegistrations(origRegs);
  }
});

test('20270409000000 migration enforces admin role authorization, single-row update (no inserts into registrations_2027), guardian sync, and conflict protection', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20270409000000_rpc_admin_update_registration.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_admin_update_registration/);
  assert.match(sql, /public\.current_admin_role\(\)/);
  assert.match(sql, /UPDATE public\.registrations_2027/);
  assert.doesNotMatch(sql, /INSERT INTO public\.registrations_2027/i);
  assert.match(sql, /UPDATE public\.guardian_registrations_2027/);
  assert.match(sql, /WHEN unique_violation THEN/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.rpc_admin_update_registration\(text, jsonb, text, text\) FROM PUBLIC, anon;/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_admin_update_registration\(text, jsonb, text, text\) TO authenticated, service_role;/);
});

test('AdminEditAttendeeModal exposes full user-submitted registration fields and wires authoritative persistence', () => {
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/AdminEditAttendeeModal.tsx'),
    'utf8'
  );

  const requiredLabels = [
    'Full Name (English)',
    'Full Name (Bengali',
    'Gender',
    'Blood Group',
    'Mobile Number',
    'Email Address',
    'Present / Permanent Address',
    'Student Category',
    'Batch Name',
    'Passing / Graduation Year',
    'Last Class Attended',
    'Student ID',
    'Current Class',
    'Group / Section',
    'Roll Number',
    'Include Guardian',
    'Parent / Guardian Name',
    'Guardian Mobile Number',
    'T-Shirt Size',
    'Payment Status',
    'Approval Status',
    'Registration Fee',
    'Donation Amount',
    'Total Paid',
    'Payment Method',
    'Transaction ID',
    'Save Changes (Supabase & Local)',
  ];

  for (const label of requiredLabels) {
    assert.ok(modalSrc.includes(label), `AdminEditAttendeeModal must expose "${label}"`);
  }
  assert.ok(modalSrc.includes('SupabaseService.adminUpdateRegistration('));
  assert.ok(modalSrc.includes('AppStore.applyUpdatedRegistration('));
});
