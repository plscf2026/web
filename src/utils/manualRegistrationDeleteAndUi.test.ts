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
});
