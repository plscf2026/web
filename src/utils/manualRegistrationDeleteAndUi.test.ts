import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ManualRegistrationService } from '../services/manualRegistrationService';
import { AppStore } from '../services/store';
import { supabase } from '../services/supabase';

test('Manual Registration Delete & Approval Fixes', async (t) => {
  const superAdmin = { id: 'ADM-SUPER-ROOT-001', name: 'Super Administrator', role: 'super_admin' };
  const officer = { id: 'ADM-DESK-001', name: 'Desk Officer', role: 'registration_officer' };

  const samplePending = {
    id: 'PLSCF-2027-DELTEST1',
    fullName: 'Delete Test Pending',
    photoUrl: '',
    mobileNumber: '01700000111',
    email: null,
    address: 'Faridpur',
    category: 'former' as const,
    batchName: 'SSC 2010',
    tShirtSize: 'L' as const,
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 0,
    paymentStatus: 'pending' as const,
    paymentMethod: 'cash' as const,
    transactionId: '',
    registeredAt: new Date().toISOString(),
    qrToken: 'DLTST1',
    isTShirtCollected: false,
    isCheckedIn: false,
    year: 2027,
    isManualRegistration: true,
    registrationApprovalStatus: 'pending' as const,
    financialAmount: 1500,
    financialApprovalStatus: 'pending' as const,
    financialMethod: 'Cash',
  };

  const sampleApproved = {
    ...samplePending,
    id: 'PLSCF-2027-DELTEST2',
    fullName: 'Delete Test Approved',
    mobileNumber: '01700000222',
    qrToken: 'DLTST2',
    registrationApprovalStatus: 'approved' as const,
    financialApprovalStatus: 'approved' as const,
    paymentStatus: 'paid' as const,
    totalPaid: 1500,
  };

  t.after(() => mock.restoreAll());

  await t.test('1. Rejects non-super-admin and empty reason', async () => {
    const nonSuper = await ManualRegistrationService.deleteManualRegistration(
      samplePending.id,
      'Duplicate entry',
      officer
    );
    assert.equal(nonSuper.success, false);
    assert.match(nonSuper.error || '', /UNAUTHORIZED/i);

    const noReason = await ManualRegistrationService.deleteManualRegistration(
      samplePending.id,
      '   ',
      superAdmin
    );
    assert.equal(noReason.success, false);
    assert.match(noReason.error || '', /reason/i);
  });

  await t.test('2. Fails closed when RPC returns an error (keeps local record intact)', async () => {
    ManualRegistrationService.saveManualRegistrations([samplePending]);
    const rpcMock = mock.method(supabase, 'rpc', async () => ({
      data: { success: false, message: 'DB failure' },
      error: null,
    }));

    const res = await ManualRegistrationService.deleteManualRegistration(
      samplePending.id,
      'Cleanup',
      superAdmin
    );
    assert.equal(res.success, false);
    assert.match(res.error || '', /DB failure/);
    assert.ok(
      ManualRegistrationService.getManualRegistrations().some((r) => r.id === samplePending.id),
      'Local record must remain if server RPC fails'
    );
    rpcMock.mock.restore();
  });

  await t.test('3. Deletes pending and approved manual records and removes from AppStore', async () => {
    ManualRegistrationService.saveManualRegistrations([samplePending, sampleApproved]);
    AppStore.saveRegistrations([sampleApproved, ...AppStore.getRegistrations().filter((r) => r.id !== sampleApproved.id)]);

    const rpcMock = mock.method(supabase, 'rpc', async (fn: string, params: any) => {
      assert.equal(fn, 'rpc_delete_manual_registration');
      if (params.p_id === sampleApproved.id) {
        return {
          data: {
            success: true,
            deleted: true,
            id: sampleApproved.id,
            deleted_main_rows: 1,
            voided_hand_cash_collections: 1,
            voided_cash_transactions: 1,
            voided_bank_settlements: 0,
          },
          error: null,
        };
      }
      return {
        data: { success: true, deleted: true, id: params.p_id },
        error: null,
      };
    });

    const delPending = await ManualRegistrationService.deleteManualRegistration(
      samplePending.id,
      'Test pending removal',
      superAdmin
    );
    assert.equal(delPending.success, true);
    assert.equal(
      ManualRegistrationService.getManualRegistrations().some((r) => r.id === samplePending.id),
      false
    );

    const delApproved = await ManualRegistrationService.deleteManualRegistration(
      sampleApproved.id,
      'Wrong amount 1.5 instead of 1500',
      superAdmin
    );
    assert.equal(delApproved.success, true);
    assert.equal(delApproved.voidedHandCashCollections, 1);
    assert.equal(delApproved.voidedCashTransactions, 1);
    assert.equal(
      ManualRegistrationService.getManualRegistrations().some((r) => r.id === sampleApproved.id),
      false
    );
    assert.equal(
      AppStore.getRegistrations().some((r) => r.id === sampleApproved.id),
      false
    );

    rpcMock.mock.restore();
  });

  await t.test('4. syncFromSupabase replaces stale cache instead of resurrecting deleted rows', async () => {
    ManualRegistrationService.saveManualRegistrations([samplePending]);
    const fromMock = mock.method(supabase, 'from', () => ({
      select: () => ({
        order: async () => ({
          data: [],
          error: null,
        }),
      }),
    }));

    const synced = await ManualRegistrationService.syncFromSupabase();
    assert.equal(synced.length, 0);
    assert.equal(ManualRegistrationService.getManualRegistrations().length, 0);
    fromMock.mock.restore();
  });

  await t.test('5. Migration 20270609000000 includes delete RPC, finance voiding, and auth.role() fix', () => {
    const sqlPath = path.resolve('supabase/migrations/20270609000000_manual_registration_delete_and_role_fix.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_delete_manual_registration/);
    assert.match(sql, /finance_hand_cash_collections/);
    assert.match(sql, /finance_cash_transactions/);
    assert.match(sql, /finance_bank_settlements/);
    assert.match(sql, /status = 'VOIDED'/);
    assert.match(sql, /auth\.role\(\)/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.rpc_delete_manual_registration.*FROM PUBLIC, anon/);
  });

  await t.test('6. Falls back to memory & Supabase when localStorage is full/empty (no false "not found")', async () => {
    const origWindow = (globalThis as any).window;
    const quotaSample = { ...samplePending, id: 'PLSCF-2027-DELTEST6', qrToken: 'DLTST6' };
    const fallbackSample = { ...samplePending, id: 'PLSCF-2027-DELTEST6B', qrToken: 'DLTS6B' };
    const quotaStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    (globalThis as any).window = {
      localStorage: quotaStorage,
      dispatchEvent: () => true,
      CustomEvent: class CustomEvent {
        constructor(public type: string, public init?: any) {}
      },
    };

    try {
      ManualRegistrationService.saveManualRegistrations([quotaSample]);
      const rpcMock = mock.method(supabase, 'rpc', async () => ({
        data: { success: true, id: quotaSample.id },
        error: null,
      }));
      const approveRes = await ManualRegistrationService.verifyPaymentAndApproveRegistration(
        quotaSample.id,
        superAdmin,
        'Verified with full localStorage'
      );
      assert.equal(approveRes.success, true, approveRes.error);
      assert.equal(approveRes.registration?.registrationApprovalStatus, 'approved');
      rpcMock.mock.restore();

      // Now clear local cache completely and verify Supabase fallback resolves a brand-new row
      ManualRegistrationService.saveManualRegistrations([]);
      const fromMock = mock.method(supabase, 'from', (tbl: string) => {
        if (tbl === 'manual_registrations') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: fallbackSample.id,
                    full_name: fallbackSample.fullName,
                    mobile_number: fallbackSample.mobileNumber,
                    category: 'former',
                    batch_name: 'SSC 2010',
                    t_shirt_size: 'L',
                    registration_fee: 1500,
                    financial_amount: 1500,
                    financial_method: 'Cash',
                    payment_method: 'cash',
                    payment_status: 'pending',
                    registration_approval_status: 'pending',
                    financial_approval_status: 'pending',
                    qr_token: fallbackSample.qrToken,
                  },
                  error: null,
                }),
              }),
            }),
          };
        }
        return { insert: async () => ({ error: null }) };
      });
      const rpcMock2 = mock.method(supabase, 'rpc', async () => ({
        data: { success: true, id: fallbackSample.id },
        error: null,
      }));
      const fallbackApprove = await ManualRegistrationService.approveRegistration(
        fallbackSample.id,
        superAdmin,
        'Fallback DB lookup'
      );
      assert.equal(fallbackApprove.success, true, fallbackApprove.error);
      fromMock.mock.restore();
      rpcMock2.mock.restore();
    } finally {
      (globalThis as any).window = origWindow;
    }
  });

  await t.test('7. updateRegistrationDetails persists all fields including financial, academic & parent', async () => {
    const editSample = { ...samplePending, id: 'PLSCF-2027-DELTEST7', qrToken: 'DLTST7' };
    ManualRegistrationService.saveManualRegistrations([editSample]);
    let capturedPayload: Record<string, any> | null = null;
    const fromMock = mock.method(supabase, 'from', (tbl: string) => ({
      update: (payload: Record<string, any>) => {
        if (tbl === 'manual_registrations') {
          capturedPayload = payload;
        }
        return {
          eq: async () => ({ error: null }),
        };
      },
      insert: async () => ({ error: null }),
    }));

    const res = await ManualRegistrationService.updateRegistrationDetails(
      editSample.id,
      {
        fullName: 'Updated Student Name',
        fullNameBn: 'আপডেটেড নাম',
        mobileNumber: '01711112222',
        email: 'updated@example.com',
        address: 'Dhaka',
        gender: 'female',
        bloodGroup: 'A+',
        registrationCategory: 'former',
        batchName: 'SSC 2012',
        passingYear: '2012',
        lastClassAttended: 'SSC',
        tShirtSize: 'XL',
        groupOrSection: 'Science',
        rollNumber: '12',
        studentId: 'SID-99',
        hasParent: true,
        parentName: 'Guardian Name',
        parentRelation: 'Father',
        parentAge: '55',
        parentPhone: '01811112222',
        parentFee: 1500,
        financialAmount: 3000,
        registrationFee: 1500,
        paymentMethod: 'bkash',
        financialMethod: 'bKash',
        financialReference: 'TRX-ABC-123',
        financialNotes: 'Edited by Super Admin',
        notes: 'Full edit note',
      },
      superAdmin
    );

    assert.equal(res.success, true, res.error);
    assert.ok(capturedPayload);
    assert.equal(capturedPayload!['full_name'], 'Updated Student Name');
    assert.equal(capturedPayload!['full_name_bn'], 'আপডেটেড নাম');
    assert.equal(capturedPayload!['email'], 'updated@example.com');
    assert.equal(capturedPayload!['gender'], 'female');
    assert.equal(capturedPayload!['blood_group'], 'A+');
    assert.equal(capturedPayload!['has_parent'], true);
    assert.equal(capturedPayload!['parent_name'], 'Guardian Name');
    assert.equal(capturedPayload!['financial_amount'], 3000);
    assert.equal(capturedPayload!['payment_method'], 'bkash');
    assert.equal(capturedPayload!['gateway_provider'], 'MANUAL_BKASH');
    assert.equal(capturedPayload!['financial_reference'], 'TRX-ABC-123');
    assert.equal(capturedPayload!['notes'], 'Full edit note');
    fromMock.mock.restore();
  });
});
