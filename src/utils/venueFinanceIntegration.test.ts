import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Mock localStorage/window before importing store modules
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => (key in store ? store[key] : null),
    setItem: (key: string, value: string) => {
      store[key] = String(value);
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
})();

if (!(globalThis as any).localStorage) {
  (globalThis as any).localStorage = localStorageMock;
}

import { ManualRegistrationService } from '../services/manualRegistrationService';
import { AppStore, INITIAL_FEE_SETTINGS } from '../services/store';
import { supabase } from '../services/supabase';
import {
  calculateFinancialSummary,
  calculateTotalFee,
} from './rules';
import {
  mergeManualPendingGuardiansForAllBookings,
  countConfirmedGuardianBookings,
  groupGuardiansByStudent,
  matchesStudentOrGuardianSearch,
} from './guardianBookingsView';
import { computeAuthoritativeOrderAmount } from '../../supabase/functions/verify-payment/feeValidation';
import { executeInitiatePayment } from '../../supabase/functions/verify-payment/initiationHandler';

const VALID_PHOTO = 'https://example.supabase.co/storage/v1/object/public/student-photos/sample.jpg';

const superAdmin = { id: 'ADM-SUPER-001', name: 'Root Super Admin', role: 'super_admin' };
const regularAdmin = { id: 'ADM-ADMIN-002', name: 'Operations Admin', role: 'admin' };
const financeMgr = { id: 'ADM-FIN-003', name: 'Finance Manager', role: 'finance_manager' };
const deskStaff = { id: 'ADM-STAFF-004', name: 'Registration Officer', role: 'registration_officer' };

const DEFAULT_TEST_FEE_SETTINGS = {
  ...INITIAL_FEE_SETTINGS,
  formerStudentFee: 1500,
  currentStudentFee: 500,
  parentFee: 1500,
  minDonation: 200,
  maxDonation: 500000,
  maxTotalPayable: 550000,
  paymentEnabled: true,
  gatewayChargeRates: {
    paystation: 0.02,
    bkash: 0.02,
    nagad: 0.02,
    rocket: 0.02,
    card: 0.02,
    amex: 0.02,
  },
};

function resetStores() {
  localStorageMock.clear();
  AppStore.saveRegistrations([]);
  AppStore.saveFeeSettings({ ...DEFAULT_TEST_FEE_SETTINGS });
}

test('Venue Desk & Central Finance Integration Suite', async (t) => {
  let rpcBehavior: (fn: string, params?: Record<string, any>) => Promise<{ data: any; error: any }> = async (
    fn: string
  ) =>
    fn === 'rpc_lookup_student_for_manual_guardian' || !fn.includes('manual')
      ? { data: null, error: { message: 'offline test fallback' } }
      : { data: { success: true }, error: null };
  mock.method(supabase, 'rpc', (fn: string, params?: Record<string, any>) => rpcBehavior(fn, params));
  t.after(() => mock.restoreAll());

  await t.test('1. Fully customizable registration principal without category default override', async () => {
    resetStores();

    // Invalid / zero / negative / NaN rejected strictly without silent fallback
    for (const badAmt of [0, -500, Number.NaN, Number.POSITIVE_INFINITY]) {
      const badRes = await ManualRegistrationService.createManualRegistration(
        {
          fullName: 'Bad Amount Tester',
          mobileNumber: '01711000001',
          category: 'former',
          gender: 'male',
          batchName: 'SSC 2010',
          tShirtSize: 'L',
          financialAmount: badAmt,
          financialMethod: 'Cash',
        },
        deskStaff
      );
      assert.equal(badRes.success, false, `Must reject invalid amount ${String(badAmt)}`);
      assert.match(badRes.error || '', /INVALID_AMOUNT/i);
    }

    // Former student below default (1200 < 1500)
    const fLow = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Kamal Custom Low',
        mobileNumber: '01711000002',
        category: 'former',
        gender: 'male',
        batchName: 'SSC 2011',
        tShirtSize: 'L',
        photoUrl: VALID_PHOTO,
        financialAmount: 1200,
        financialMethod: 'Cash',
      },
      deskStaff
    );
    assert.equal(fLow.success, true);
    assert.equal(fLow.registration?.registrationFee, 1200);
    assert.equal(fLow.registration?.financialAmount, 1200);

    // Current student custom principal (350 < 500)
    const cLow = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Rafi Current Custom',
        mobileNumber: '01711000003',
        category: 'current',
        gender: 'male',
        studentId: 'PLSC-CUS-350',
        currentClass: 'Class 8',
        batchName: 'Class 8 (2026)',
        tShirtSize: 'M',
        photoUrl: VALID_PHOTO,
        financialAmount: 350,
        financialMethod: 'bKash',
        financialReference: 'BK-REF-350',
      },
      deskStaff
    );
    assert.equal(cLow.success, true);
    assert.equal(cLow.registration?.registrationFee, 350);
    assert.equal(cLow.registration?.gatewayProvider, 'MANUAL_BKASH');
    assert.equal(cLow.registration?.gatewayCharge, 0);

    // Former student above default (2000 > 1500)
    const fHigh = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Tariq Custom High',
        mobileNumber: '01711000004',
        category: 'former',
        gender: 'male',
        batchName: 'SSC 2005',
        tShirtSize: 'XL',
        photoUrl: VALID_PHOTO,
        financialAmount: 2000,
        financialMethod: 'Bank Transfer',
        financialReference: 'BNK-2000',
      },
      deskStaff
    );
    assert.equal(fHigh.success, true);
    assert.equal(fHigh.registration?.registrationFee, 2000);
    assert.equal(fHigh.registration?.gatewayProvider, 'MANUAL_BANK');
  });

  await t.test('2. Online public Registration fee rules remain strictly enforced', () => {
    const onlineFormer = calculateTotalFee('former', DEFAULT_TEST_FEE_SETTINGS, 0, false);
    const onlineCurrent = calculateTotalFee('current', DEFAULT_TEST_FEE_SETTINGS, 0, true);
    assert.equal(onlineFormer.registrationFee, 1500);
    assert.equal(onlineCurrent.registrationFee, 500);
    assert.equal(onlineCurrent.parentFee, 1500);

    const serverPublicTamper = computeAuthoritativeOrderAmount(DEFAULT_TEST_FEE_SETTINGS, {
      orderType: 'registration',
      category: 'former',
      paymentMethod: 'paystation',
      clientPaymentAmount: 1200,
    });
    assert.equal(serverPublicTamper.valid, false);
    assert.equal(serverPublicTamper.error, 'AMOUNT_MISMATCH');
  });

  await t.test('3. Venue PayStation Edge Function accepts custom principal + separate gateway charge', async () => {
    const evalOk = computeAuthoritativeOrderAmount(DEFAULT_TEST_FEE_SETTINGS, {
      orderType: 'manual_venue',
      category: 'guardian',
      paymentMethod: 'paystation',
      customPrincipal: 800,
      clientPaymentAmount: 816,
    });
    assert.equal(evalOk.valid, true);
    assert.equal(evalOk.registrationFee, 800);
    assert.equal(evalOk.gatewayCharge, 16);
    assert.equal(evalOk.expectedTotal, 816);

    const evalInvalidZero = computeAuthoritativeOrderAmount(DEFAULT_TEST_FEE_SETTINGS, {
      orderType: 'manual_venue',
      category: 'former',
      paymentMethod: 'paystation',
      customPrincipal: 0,
    });
    assert.equal(evalInvalidZero.valid, false);
    assert.equal(evalInvalidZero.error, 'INVALID_CUSTOM_PRINCIPAL');

    let persistedRow: Record<string, unknown> | null = null;
    const initRes = await executeInitiatePayment(
      {
        invoice_number: 'MANPS-TEST-001',
        order_type: 'manual_venue',
        manual_registration_id: 'PLSCF-2027-MG1234',
        category: 'guardian',
        custom_principal_amount: 800,
        payment_amount: 816,
        payment_method: 'paystation',
        cust_name: 'Salma Begum',
        cust_phone: '01712345678',
        return_origin: 'https://www.plscf65.online',
      },
      {
        loadSettings: async () => ({ value: DEFAULT_TEST_FEE_SETTINGS }),
        upsertPendingOrder: async (row) => {
          persistedRow = row;
          return {};
        },
        fetchGateway: async () => ({
          status: 200,
          text: JSON.stringify({
            status_code: '200',
            status: 'success',
            payment_url: 'https://sandbox.paystation.com.bd/checkout/MANPS-TEST-001',
            invoice_number: 'MANPS-TEST-001',
          }),
        }),
        config: {
          paystationEnv: 'sandbox',
          paystationBaseUrl: 'https://sandbox.paystation.com.bd',
          merchantId: 'TEST_MERCHANT',
          password: 'TEST_PASSWORD',
          allowedOriginsRaw: 'https://www.plscf65.online',
          allowPaymentFinalization: false,
        },
      }
    );

    assert.equal(initRes.status, 200);
    assert.equal(initRes.body.success, true);
    assert.ok(persistedRow, 'Pending venue order must be persisted');
    assert.equal((persistedRow as any).order_type, 'manual_venue');
    assert.equal((persistedRow as any).is_manual_registration, true);
    assert.equal((persistedRow as any).custom_principal_amount, 800);
    assert.equal((persistedRow as any).fees.gatewayCharge, 16);
  });

  await t.test('4. Guardian category lookup, duplicate block, and All Bookings staging view', async () => {
    resetStores();

    // Seed an eligible female student in AppStore & an ineligible adult male student
    AppStore.saveRegistrations([
      {
        id: 'PLSCF-2027-C9001',
        fullName: 'Nadia Islam',
        photoUrl: VALID_PHOTO,
        mobileNumber: '01711111111',
        address: 'Faridpur',
        category: 'current',
        studentId: 'PLSC-FEM-9001',
        currentClass: 'Class 10',
        batchName: 'Class 10',
        tShirtSize: 'M',
        gender: 'female',
        registrationFee: 500,
        donationAmount: 0,
        totalPaid: 500,
        paymentStatus: 'paid',
        transactionId: 'TRX-FEM-1',
        paymentMethod: 'bkash',
        registeredAt: new Date().toISOString(),
        qrToken: 'FEM901',
        isTShirtCollected: false,
      },
      {
        id: 'PLSCF-2027-F9002',
        fullName: 'Male Alumni Blocked',
        photoUrl: VALID_PHOTO,
        mobileNumber: '01722222222',
        address: 'Faridpur',
        category: 'former',
        passingYear: '2012',
        batchName: 'SSC 2012',
        tShirtSize: 'L',
        gender: 'male',
        registrationFee: 1500,
        donationAmount: 0,
        totalPaid: 1500,
        paymentStatus: 'paid',
        transactionId: 'TRX-MALE-2',
        paymentMethod: 'bkash',
        registeredAt: new Date().toISOString(),
        qrToken: 'MAL902',
        isTShirtCollected: false,
      },
    ]);

    // Ineligible student rejected for Guardian
    const ineligGuard = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Guardian For Ineligible',
        mobileNumber: '01800000010',
        category: 'guardian',
        linkedStudentRegId: 'PLSCF-2027-F9002',
        gender: 'female',
        batchName: 'Guardian',
        tShirtSize: 'L',
        parentRelation: 'Mother',
        parentAge: 52,
        parentPhotoUrl: VALID_PHOTO,
        financialAmount: 800,
        financialMethod: 'Cash',
      },
      deskStaff
    );
    assert.equal(ineligGuard.success, false);
    assert.match(ineligGuard.error || '', /GUARDIAN_NOT_ELIGIBLE/i);

    // Valid Guardian with custom BDT 800 Cash fee succeeds & stays pending
    const guardOk = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Hasina Begum',
        mobileNumber: '01800000011',
        category: 'guardian',
        linkedStudentRegId: 'PLSCF-2027-C9001',
        gender: 'female',
        batchName: 'Guardian',
        tShirtSize: 'L',
        parentRelation: 'Mother',
        parentAge: 46,
        parentPhotoUrl: VALID_PHOTO,
        photoUrl: VALID_PHOTO,
        financialAmount: 800,
        financialMethod: 'Cash',
      },
      deskStaff
    );
    assert.equal(guardOk.success, true);
    assert.equal(guardOk.registration?.registrationCategory, 'guardian');
    assert.equal(guardOk.registration?.linkedStudentRegId, 'PLSCF-2027-C9001');
    assert.equal(guardOk.registration?.registrationFee, 800);

    // Second Guardian for same student is blocked cleanly (no double guardian fee)
    const guardDup = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Abdul Karim',
        mobileNumber: '01800000012',
        category: 'guardian',
        linkedStudentRegId: 'PLSCF-2027-C9001',
        gender: 'male',
        batchName: 'Guardian',
        tShirtSize: 'L',
        parentRelation: 'Father',
        parentAge: 51,
        parentPhotoUrl: VALID_PHOTO,
        photoUrl: VALID_PHOTO,
        financialAmount: 800,
        financialMethod: 'Cash',
      },
      deskStaff
    );
    assert.equal(guardDup.success, false);
    assert.match(guardDup.error || '', /DUPLICATE_GUARDIAN/i);

    // Pending Guardian appears in All Bookings staging merge cleanly without being counted as confirmed!
    const allMain = AppStore.getRegistrations();
    const byId = new Map(allMain.map((r) => [r.id.toUpperCase(), r]));
    const mergedGuardians = mergeManualPendingGuardiansForAllBookings(
      [],
      ManualRegistrationService.getManualRegistrations(),
      byId
    );
    assert.equal(mergedGuardians.length, 1);
    assert.equal(mergedGuardians[0].registration_approval_status, 'pending');
    assert.equal(countConfirmedGuardianBookings(mergedGuardians, 2027), 0);

    const grouped = groupGuardiansByStudent(mergedGuardians, 2027);
    const linked = grouped.get('PLSCF-2027-C9001') || [];
    assert.equal(linked.length, 1);
    assert.equal(matchesStudentOrGuardianSearch(allMain[0], linked, 'PLSCF-2027-C9001'), true);
    assert.equal(matchesStudentOrGuardianSearch(allMain[0], linked, 'Hasina Begum'), true);
  });

  await t.test('5. Approval orders, RBAC guards, PayStation guard & Cash separation', async () => {
    resetStores();

    // Create Cash venue registration (BDT 2,000), Direct bKash (BDT 800), PayStation (BDT 1,200)
    const cashReg = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Cash Venue Student',
        mobileNumber: '01730000001',
        category: 'former',
        gender: 'male',
        batchName: 'SSC 2013',
        tShirtSize: 'L',
        photoUrl: VALID_PHOTO,
        financialAmount: 2000,
        financialMethod: 'Cash',
      },
      deskStaff
    );
    const bkashReg = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Direct bKash Student',
        mobileNumber: '01730000002',
        category: 'former',
        gender: 'male',
        batchName: 'SSC 2014',
        tShirtSize: 'M',
        photoUrl: VALID_PHOTO,
        financialAmount: 800,
        financialMethod: 'bKash',
        financialReference: 'TX-BKASH-800',
      },
      deskStaff
    );
    const psReg = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'PayStation Venue Student',
        mobileNumber: '01730000003',
        category: 'former',
        gender: 'female',
        batchName: 'SSC 2015',
        tShirtSize: 'S',
        photoUrl: VALID_PHOTO,
        financialAmount: 1200,
        financialMethod: 'PayStation',
        gatewayProvider: 'PAYSTATION',
      },
      deskStaff
    );

    assert.ok(cashReg.registration && bkashReg.registration && psReg.registration);

    // Non-super-admin ('admin') must NOT execute combined verify+approve or financial approval
    const adminCombinedFail = await ManualRegistrationService.verifyPaymentAndApproveRegistration(
      cashReg.registration.id,
      regularAdmin
    );
    assert.equal(adminCombinedFail.success, false);
    assert.match(adminCombinedFail.error || '', /UNAUTHORIZED/i);

    const adminFinFail = await ManualRegistrationService.approveFinancial(
      cashReg.registration.id,
      regularAdmin
    );
    assert.equal(adminFinFail.success, false);
    assert.match(adminFinFail.error || '', /UNAUTHORIZED/i);

    // Unverified PayStation cannot be manually financial-approved
    const psManualFail = await ManualRegistrationService.approveFinancial(
      psReg.registration.id,
      superAdmin
    );
    assert.equal(psManualFail.success, false);
    assert.match(psManualFail.error || '', /PAYSTATION_UNVERIFIED/i);

    // Registration approval BEFORE financial approval must keep paymentStatus = 'pending'
    const regFirst = await ManualRegistrationService.approveRegistration(
      cashReg.registration.id,
      regularAdmin
    );
    assert.equal(regFirst.success, true);
    assert.equal(regFirst.registration?.registrationApprovalStatus, 'approved');
    assert.equal(regFirst.registration?.paymentStatus, 'pending', 'Must NOT mark pending payment as paid');
    assert.equal(regFirst.registration?.totalPaid, 0);

    // Finance Manager approves Cash financial amount (repeated call stays idempotent)
    const finFirst = await ManualRegistrationService.approveFinancial(
      cashReg.registration.id,
      financeMgr
    );
    assert.equal(finFirst.success, true);
    assert.equal(finFirst.registration?.paymentStatus, 'paid');
    assert.equal(finFirst.registration?.totalPaid, 2000);

    const finRepeat = await ManualRegistrationService.approveFinancial(
      cashReg.registration.id,
      superAdmin
    );
    assert.equal(finRepeat.success, true);

    // Super Admin approves Direct bKash registration + payment combined
    const bkApprove = await ManualRegistrationService.verifyPaymentAndApproveRegistration(
      bkashReg.registration.id,
      superAdmin
    );
    assert.equal(bkApprove.success, true);
    assert.equal(bkApprove.registration?.totalPaid, 800);

    // Check Central Finance cash separation in ManualRegistrationService & calculateFinancialSummary
    const breakdown = ManualRegistrationService.getFinancialBreakdown();
    assert.equal(breakdown.totalManualCashCollection, 2000, 'Cash tracked separately');
    assert.equal(breakdown.totalManualElectronicCollection, 800, 'Direct bKash tracked electronically');
    assert.equal(breakdown.totalOnlineCollection, 800, 'Main/online excludes Cash (2000)');
    assert.equal(breakdown.totalApprovedCollection, 2800, 'Combined grand total = 800 + 2000');

    const finSummary = calculateFinancialSummary(AppStore.getRegistrations(), [], []);
    assert.equal(finSummary.manualCashRegistrationRevenue, 2000);
    assert.equal(finSummary.electronicRegistrationRevenue, 800);

    // Rejecting registration AFTER financial approval preserves historical payment receipt!
    const rejAfterFin = await ManualRegistrationService.rejectRegistration(
      bkashReg.registration.id,
      superAdmin,
      'Duplicate check'
    );
    assert.equal(rejAfterFin.success, true);
    assert.equal(rejAfterFin.registration?.registrationApprovalStatus, 'rejected');
    assert.equal(rejAfterFin.registration?.paymentStatus, 'paid', 'Preserves financial receipt until explicit refund');
  });

  await t.test('6. SQL migrations and rollback cover all required guards, locks, and separations', () => {
    const mig1 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20270603000000_venue_desk_guardian_paystation_finance_integration.sql'),
      'utf8'
    );
    const mig2 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20270603010000_central_finance_venue_metrics_and_drilldown.sql'),
      'utf8'
    );
    const mig3 = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20270604000000_reconcile_venue_desk_historical_finances.sql'),
      'utf8'
    );
    const rollback = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/rollback/20270603000000_rollback.sql'),
      'utf8'
    );

    assert.match(mig1, /fn_post_manual_financial_to_central_finance/);
    assert.match(mig1, /finance_sync_settings[\s\S]*FOR UPDATE/);
    assert.match(mig1, /UNAUTHORIZED_FINANCIAL_APPROVAL/);
    assert.match(mig1, /rpc_lookup_student_for_manual_guardian/);
    assert.match(mig1, /v_order_type = 'manual_venue'/);
    assert.match(mig1, /'CASH_RECEIVED'/);

    assert.match(mig2, /manualRegistrationCollection/);
    assert.match(mig2, /directBkashWalletBalance/);
    assert.match(mig2, /rpc_finance_get_registration_collection_details/);
    assert.match(mig2, /resolved_provider = 'PAYSTATION'/);

    assert.match(mig3, /rpc_finance_preview_manual_reconciliation/);
    assert.match(mig3, /rpc_finance_apply_manual_reconciliation/);
    assert.match(rollback, /DROP FUNCTION IF EXISTS public\.rpc_finance_get_registration_collection_details/);
  });

  await t.test('7. Phase 2 Fail-Closed Persistence (Zero Phantom Local Rows) + BDT 1 Custom Cash + Hotfix SQL Invariants', async () => {
    resetStores();
    const initialManualCount = ManualRegistrationService.getManualRegistrations().length;

    // Force DB RPC failure -> must return { success: false } and NEVER write localStorage phantoms
    rpcBehavior = async () => ({
      data: null,
      error: { message: 'column "manual_registration_id" of relation "manual_registration_audit_logs" does not exist' },
    });

    const createFail = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Phantom Guard Tester',
        mobileNumber: '01755667788',
        category: 'former',
        gender: 'male',
        batchName: 'SSC 2009',
        tShirtSize: 'L',
        financialAmount: 1,
        financialMethod: 'Hand Cash',
      },
      deskStaff
    );
    assert.equal(createFail.success, false);
    assert.match(createFail.error || '', /manual_registration_audit_logs/);
    assert.equal(
      ManualRegistrationService.getManualRegistrations().length,
      initialManualCount,
      'Must leave zero localStorage phantoms on DB failure'
    );
    assert.equal(
      ManualRegistrationService.getManualRegistrations().some((r) => r.fullName === 'Phantom Guard Tester'),
      false
    );

    // Switch back to healthy DB RPC and verify BDT 1 Hand Cash lifecycle
    rpcBehavior = async (fn: string) =>
      fn === 'rpc_lookup_student_for_manual_guardian'
        ? { data: null, error: { message: 'offline test fallback' } }
        : { data: { success: true }, error: null };
    const createOne = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'One Taka Verified Cash',
        mobileNumber: '01755667789',
        category: 'former',
        gender: 'male',
        batchName: 'SSC 2009',
        tShirtSize: 'L',
        financialAmount: 1,
        financialMethod: 'Hand Cash',
      },
      deskStaff
    );
    assert.equal(createOne.success, true);
    const idOne = createOne.registration!.id;

    // Simulate RPC error during approval, financial approval, rejection, bank verify, refund, staff edit
    rpcBehavior = async () => ({ data: null, error: { message: 'simulated db constraint failure' } });
    assert.equal((await ManualRegistrationService.approveRegistration(idOne, superAdmin)).success, false);
    assert.equal((await ManualRegistrationService.approveFinancial(idOne, superAdmin)).success, false);
    assert.equal((await ManualRegistrationService.verifyPaymentAndApproveRegistration(idOne, superAdmin)).success, false);
    assert.equal((await ManualRegistrationService.rejectRegistration(idOne, superAdmin, 'Test reason')).success, false);
    assert.equal((await ManualRegistrationService.rejectFinancial(idOne, superAdmin, 'Test reason')).success, false);
    assert.equal((await ManualRegistrationService.verifyBankReceipt(idOne, true, superAdmin)).success, false);
    assert.equal((await ManualRegistrationService.recordManualRefund(idOne, 1, 'Test refund', superAdmin)).success, false);
    assert.equal(
      (await ManualRegistrationService.staffUpdateStudentDetails(idOne, { fullName: 'Edited Name' }, superAdmin)).success,
      false
    );
    assert.equal(
      ManualRegistrationService.getManualRegistrations().find((r) => r.id === idOne)?.registrationApprovalStatus,
      'pending',
      'Local status must remain untouched after failed RPC'
    );

    // Restore healthy RPC and approve BDT 1 Hand Cash
    rpcBehavior = async () => ({ data: { success: true }, error: null });
    const okOne = await ManualRegistrationService.verifyPaymentAndApproveRegistration(idOne, superAdmin);
    assert.equal(okOne.success, true);
    assert.equal(okOne.registration?.totalPaid, 1);

    const b = ManualRegistrationService.getFinancialBreakdown();
    const manualCash = b.totalManualCashCollection ?? 0;
    assert.ok(manualCash >= 1);
    assert.equal(
      b.totalApprovedCollection,
      b.totalOnlineCollection + manualCash,
      'Cash stays strictly separate from totalOnlineCollection and is counted once in totalApprovedCollection'
    );

    // Verify hotfix migration SQL structure & absence of broken audit column names
    const hotfixSql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20270605000000_hotfix_audit_columns_reporting_and_guardian_rls.sql'),
      'utf8'
    );
    const hotfixRollback = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/rollback/20270605000000_rollback.sql'),
      'utf8'
    );

    assert.equal(/\bafter_data\b/.test(hotfixSql), false, 'Hotfix must not reference nonexistent after_data column');
    assert.equal(/\baction_type\b/.test(hotfixSql), false, 'Hotfix must not reference nonexistent action_type column');
    assert.equal(/INSERT INTO public\.manual_registration_audit_logs\s*\(\s*manual_registration_id/.test(hotfixSql), false);
    assert.match(hotfixSql, /INSERT INTO public\.manual_registration_audit_logs \(\s*registration_id, actor_id, actor_name, actor_role, action, details, previous_data, new_data/s);
    assert.match(hotfixSql, /INSERT INTO public\.finance_audit_logs \(\s*entity_type, entity_id, action, previous_values, new_values, reason, performed_by, performed_by_name/s);
    assert.match(hotfixSql, /CREATE OR REPLACE FUNCTION public\.rpc_finance_get_official_report_data[\s\S]*v_finance_authoritative_reg_collections/);
    assert.match(hotfixSql, /CREATE OR REPLACE FUNCTION public\.rpc_finance_get_revenue_source_details[\s\S]*v_finance_authoritative_reg_collections/);
    assert.match(hotfixSql, /CREATE OR REPLACE FUNCTION public\.rpc_finance_get_account_history[\s\S]*v_finance_authoritative_reg_collections/);
    assert.match(hotfixSql, /DROP POLICY IF EXISTS "guardian_reg_anon_all" ON public\.guardian_registrations_2027/);
    assert.match(hotfixRollback, /BEGIN;/);
  });
});
