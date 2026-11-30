import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppStore } from '../services/store';
import { IdCardStore } from '../services/idCardStore';
import { StudentIdService } from '../services/studentIdStore';
import { RegistrationRecord } from '../types';

test('1. Registration Deletion: AppStore deletes and tombstones registration', () => {
  const testReg: RegistrationRecord = {
    id: 'PLSCF-2027-TEST-DEL01',
    fullName: 'Test Student Deletion',
    mobileNumber: '01700998877',
    category: 'former',
    paymentStatus: 'paid',
    registrationFee: 1500,
    totalPaid: 1500,
    year: 2027,
    tShirtSize: 'XL',
    address: 'Dhaka',
    batchName: 'SSC 2010',
    qrToken: 'DEL001',
    photoUrl: 'data:image/png;base64,sample',
    donationAmount: 0,
    transactionId: 'TRX_DEL01',
    paymentMethod: 'bkash',
    registeredAt: new Date().toISOString(),
    isTShirtCollected: false,
  };

  // Add registration
  AppStore.addRegistration(testReg, 2027);
  assert.ok(AppStore.getRegistrations().some((r) => r.id === testReg.id));

  // Delete registration
  const success = AppStore.deleteRegistration(testReg.id, 2027);
  assert.equal(success, true);

  // Verify it is tombstoned
  assert.equal(AppStore.isRegistrationDeleted(testReg.id), true);
  assert.ok(AppStore.getDeletedRegistrationIds().has(testReg.id));

  // Verify it no longer appears in getRegistrations()
  assert.equal(AppStore.getRegistrations().some((r) => r.id === testReg.id), false);
});

test('2. Registration Deletion: Tombstoned registration is never resurrected during merge', () => {
  const testId = 'PLSCF-2027-TEST-DEL02';
  AppStore.markRegistrationDeleted(testId);
  assert.equal(AppStore.isRegistrationDeleted(testId), true);

  // Even if an external source attempts to pass it in saveRegistrations
  AppStore.saveRegistrations([
    {
      id: testId,
      fullName: 'Zombie Student',
      mobileNumber: '01800112233',
      category: 'former',
      paymentStatus: 'paid',
      registrationFee: 1500,
      totalPaid: 1500,
      year: 2027,
      tShirtSize: 'M',
      address: 'Dhaka',
      batchName: 'SSC 2012',
      qrToken: 'ZMB001',
      photoUrl: 'data:image/png;base64,sample',
      donationAmount: 0,
      transactionId: 'TRX_ZMB01',
      paymentMethod: 'bkash',
      registeredAt: new Date().toISOString(),
      isTShirtCollected: false,
    },
  ]);

  // It must be rejected and filtered out
  assert.equal(AppStore.getRegistrations().some((r) => r.id === testId), false);
});

test('3. ID Card Cleanup: IdCardStore removes deleted student ID card', () => {
  const regId = 'PLSCF-2027-TEST-CARD01';
  const sampleCard: any = {
    cardId: 'CARD-TEST-001',
    registrationId: regId,
    studentName: 'Card Student',
    batchName: '2020',
    batchYear: '2020',
    idNumber: 'STU-001',
    category: 'former',
    qrToken: 'CRD001',
    photoUrl: 'data:image/png;base64,sample',
    cardStatus: 'GENERATED',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  IdCardStore.saveIdCards([sampleCard]);
  assert.ok(IdCardStore.getIdCards().some((c) => c.registrationId === regId));

  // Remove card by registration ID
  IdCardStore.removeCardByRegistrationId(regId);
  assert.equal(IdCardStore.getIdCards().some((c) => c.registrationId === regId), false);
});

import { supabase } from '../services/supabase';

test('4. Student ID Release: Used Student ID returns to AVAILABLE via Supabase RPC upon deletion', async () => {
  const sId = 'TEST-SID-999';
  const origRpc = supabase.rpc.bind(supabase);
  let releaseCalledWith: any = null;

  try {
    (supabase as any).rpc = async (fnName: string, params: any) => {
      if (fnName === 'rpc_release_student_id_reservation') {
        releaseCalledWith = params;
        return { data: { success: true, status: 'AVAILABLE' }, error: null };
      }
      if (fnName === 'rpc_verify_student_id') {
        return {
          data: {
            success: true,
            status: 'AVAILABLE',
            student_id: sId,
            student_name: 'Current Student Test',
            class_name: 'Class 10',
            academic_year: '2027',
          },
          error: null,
        };
      }
      return { data: null, error: null };
    };

    const released = StudentIdService.releaseReservation(sId);
    assert.equal(released, true);
    assert.equal(releaseCalledWith?.p_student_id, sId);

    const verified = await StudentIdService.verifyStudentIdAsync(sId);
    assert.equal(verified.status, 'AVAILABLE');
  } finally {
    (supabase as any).rpc = origRpc;
  }
});
