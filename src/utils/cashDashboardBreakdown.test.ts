import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildApprovedCashExpensesBreakdown,
  buildBankBalanceBreakdown,
  buildBreakdownCsv,
  buildCashBalanceBreakdown,
  buildInternalTransfersBreakdown,
  CashDashboardRawDataset,
  fromPaisa,
  toPaisa,
} from './cashDashboardBreakdown';
import { FinanceAdminDashboardSnapshot } from '../types/centralFinance';

type FinanceAdminDashboardMetrics = FinanceAdminDashboardSnapshot['metrics'];

function makeBaseMetrics(overrides: Partial<FinanceAdminDashboardMetrics> = {}): FinanceAdminDashboardMetrics {
  return {
    operatingMode: 'AUTO_SYNC',
    perMetricModes: {},
    totalRegistrationCollection: 538501,
    totalDonationCollection: 80001,
    totalOnlineCollection: 545502,
    gatewayCharges: 10807.04,
    totalBankSettlement: 378299.56,
    pendingSettlement: 167202.44,
    totalApprovedExpenses: 74000,
    pendingVerification: 0,
    pendingApprovalCount: 0,
    bankExpenses: 0,
    cashExpenses: 74000,
    personalAdvanceExpenses: 0,
    reimbursementsPaid: 0,
    reimbursementsBank: 0,
    reimbursementsCash: 0,
    outstandingReimbursements: 0,
    availableBankBalance: 352589.56,
    availableCashBalance: 24710,
    totalAvailableBalance: 377299.56,
    missingReceiptCount: 0,
    missingReceiptAmount: 0,
    openingBankBalance: 0,
    openingCashBalance: 0,
    cashToBankTransfers: 2250,
    bankToCashTransfers: 27960,
    breakdown: {
      registrationCollection: { mode: 'AUTO_SYNC', db: 538501, additions: 0, deductions: 0, final: 538501 },
      donationCollection: { mode: 'AUTO_SYNC', db: 80001, additions: 0, deductions: 0, final: 80001 },
      bankSettlement: { mode: 'AUTO_SYNC', db: 378299.56, additions: 0, deductions: 0, final: 378299.56 },
      totalExpenses: { mode: 'AUTO_SYNC', db: 74000, additions: 0, deductions: 0, final: 74000 },
    },
    computedAt: '2026-12-31T08:00:00Z',
    ...overrides,
  };
}

function makeBaseDataset(overrides: Partial<CashDashboardRawDataset> = {}): CashDashboardRawDataset {
  return {
    handCashCollections: [
      {
        id: 'hc-1',
        receipt_code: 'HCS-00001',
        collection_type: 'CASH_DONATION',
        payer_name: 'Donor One',
        mobile_number: '01700000001',
        linked_existing_registration: false,
        marked_registration_paid: false,
        registration_amount: 0,
        donation_amount: 71500,
        total_amount: 71500,
        gateway_charge: 0,
        collection_date: '2026-12-10',
        is_anonymous: false,
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-10T10:00:00Z',
      },
      {
        id: 'hc-2',
        receipt_code: 'HCS-00002',
        collection_type: 'CASH_REGISTRATION',
        payer_name: 'Student One',
        mobile_number: '01700000002',
        registration_id: 'PLSCF-2027-F1129',
        linked_existing_registration: false,
        marked_registration_paid: true,
        registration_amount: 1500,
        donation_amount: 0,
        total_amount: 1500,
        gateway_charge: 0,
        collection_date: '2026-12-31',
        is_anonymous: false,
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-31T05:00:00Z',
      },
      {
        id: 'hc-void',
        receipt_code: 'HCS-00022',
        collection_type: 'CASH_REGISTRATION',
        payer_name: 'Voided Entry',
        mobile_number: '01711172897',
        linked_existing_registration: false,
        marked_registration_paid: true,
        registration_amount: 1.5,
        donation_amount: 0,
        total_amount: 1.5,
        gateway_charge: 0,
        collection_date: '2026-12-30',
        is_anonymous: false,
        status: 'VOIDED',
        void_reason: 'Deleted manual registration',
        created_by_name: 'Super Admin',
        created_at: '2026-12-30T15:59:00Z',
      },
    ],
    cashTransactions: [
      {
        id: 'ctx-1',
        cash_code: 'CSH-00001',
        transaction_type: 'CASH_RECEIVED',
        amount: 71500,
        transaction_date: '2026-12-10',
        hand_cash_collection_id: 'hc-1',
        description: 'Hand cash donation',
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-10T10:00:00Z',
      },
      {
        id: 'ctx-2',
        cash_code: 'CSH-00002',
        transaction_type: 'CASH_RECEIVED',
        amount: 1500,
        transaction_date: '2026-12-31',
        hand_cash_collection_id: 'hc-2',
        description: 'Hand cash reg',
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-31T05:00:00Z',
      },
      {
        id: 'ctx-3',
        cash_code: 'CSH-00003',
        transaction_type: 'BANK_TO_CASH',
        amount: 27960,
        transaction_date: '2026-12-12',
        reference_no: 'CHQ-101',
        description: 'Bank withdrawal for venue cash',
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-12T10:00:00Z',
      },
      {
        id: 'ctx-4',
        cash_code: 'CSH-00004',
        transaction_type: 'CASH_TO_BANK',
        amount: 2250,
        transaction_date: '2026-12-15',
        reference_no: 'DEP-201',
        description: 'Cash deposit to bank',
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-15T10:00:00Z',
      },
      {
        id: 'ctx-5',
        cash_code: 'CSH-00005',
        transaction_type: 'CASH_EXPENSE',
        amount: 74000,
        transaction_date: '2026-12-20',
        linked_expense_id: 'exp-1',
        description: 'Venue advance cash',
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-20T10:00:00Z',
      },
      {
        id: 'ctx-void',
        cash_code: 'CSH-00006',
        transaction_type: 'CASH_EXPENSE',
        amount: 51500,
        transaction_date: '2026-12-18',
        description: 'Voided cash expense',
        status: 'VOIDED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-18T10:00:00Z',
      },
    ],
    bankSettlements: [
      {
        id: 'stl-1',
        settlement_code: 'STL-00001',
        settlement_date: '2026-12-15',
        amount: 378299.56,
        bank_reference: 'BNK-9901',
        transaction_reference: 'PS-BATCH-1',
        description: 'PayStation batch settlement (net)',
        status: 'VERIFIED',
        created_by_name: 'Super Admin',
        created_at: '2026-12-15T12:00:00Z',
        gateway_settled_amount: 386000,
        gateway_fee_deducted: 7700.44,
        bank_statement_credit: 378299.56,
      } as any,
    ],
    categories: [
      { id: 'cat-food', name_en: 'Food & Catering', name_bn: 'খাবার ও ক্যাটারিং', color: '#0f766e' },
      { id: 'cat-venue', name_en: 'Venue Expenses', name_bn: 'ভেন্যু খরচ', color: '#1d4ed8' },
    ],
    expenses: [
      {
        id: 'exp-1',
        expense_code: 'EXP-00001',
        category_id: 'cat-venue',
        title: 'Venue Hall Booking',
        description: 'Advance paid in cash',
        amount: 50000,
        expense_date: '2026-12-20',
        expense_time: '12:00',
        responsible_name: 'Admin',
        responsible_mobile: '01700000000',
        purchased_item: 'Hall',
        purchased_for: 'Reunion',
        purchased_where: 'Faridpur',
        vendor_name: 'Town Hall',
        location: 'Faridpur',
        payment_source: 'CASH',
        payment_method: 'CASH',
        payment_date: '2026-12-20',
        receipt_missing: false,
        status: 'APPROVED',
        public_visibility: true,
        show_responsible_person: false,
        show_vendor: true,
        duplicate_warning_acknowledged: false,
        created_by_name: 'Super Admin',
        approved_by_name: 'Super Admin',
        created_at: '2026-12-20T10:00:00Z',
        updated_at: '2026-12-20T10:00:00Z',
      },
      {
        id: 'exp-2',
        expense_code: 'EXP-00002',
        category_id: 'cat-food',
        title: 'Catering Advance',
        description: 'Approved food cash expense',
        amount: 24000,
        expense_date: '2026-12-21',
        expense_time: '12:00',
        responsible_name: 'Admin',
        responsible_mobile: '01700000000',
        purchased_item: 'Food',
        purchased_for: 'Reunion',
        purchased_where: 'Faridpur',
        vendor_name: 'Caterer',
        location: 'Faridpur',
        payment_source: 'CASH',
        payment_method: 'CASH',
        payment_date: '2026-12-21',
        receipt_missing: false,
        status: 'APPROVED',
        public_visibility: true,
        show_responsible_person: false,
        show_vendor: true,
        duplicate_warning_acknowledged: false,
        created_by_name: 'Super Admin',
        approved_by_name: 'Super Admin',
        created_at: '2026-12-21T10:00:00Z',
        updated_at: '2026-12-21T10:00:00Z',
      },
      {
        id: 'exp-excluded-pending',
        expense_code: 'EXP-00003',
        category_id: 'cat-food',
        title: 'Pending Catering Quote',
        description: 'Must be excluded',
        amount: 12000,
        expense_date: '2026-12-22',
        expense_time: '12:00',
        responsible_name: 'Admin',
        responsible_mobile: '01700000000',
        purchased_item: 'Food',
        purchased_for: 'Reunion',
        purchased_where: 'Faridpur',
        vendor_name: 'Caterer',
        location: 'Faridpur',
        payment_source: 'CASH',
        payment_method: 'CASH',
        payment_date: '2026-12-22',
        receipt_missing: false,
        status: 'PENDING_VERIFICATION',
        public_visibility: false,
        show_responsible_person: false,
        show_vendor: true,
        duplicate_warning_acknowledged: false,
        created_by_name: 'Super Admin',
        created_at: '2026-12-22T10:00:00Z',
        updated_at: '2026-12-22T10:00:00Z',
      },
      {
        id: 'exp-excluded-bank',
        expense_code: 'EXP-00004',
        category_id: 'cat-venue',
        title: 'Bank Paid Banner',
        description: 'Must be excluded from cash expenses',
        amount: 5000,
        expense_date: '2026-12-22',
        expense_time: '12:00',
        responsible_name: 'Admin',
        responsible_mobile: '01700000000',
        purchased_item: 'Banner',
        purchased_for: 'Reunion',
        purchased_where: 'Faridpur',
        vendor_name: 'Press',
        location: 'Faridpur',
        payment_source: 'BANK',
        payment_method: 'BANK_TRANSFER',
        payment_date: '2026-12-22',
        receipt_missing: false,
        status: 'APPROVED',
        public_visibility: true,
        show_responsible_person: false,
        show_vendor: true,
        duplicate_warning_acknowledged: false,
        created_by_name: 'Super Admin',
        created_at: '2026-12-22T10:00:00Z',
        updated_at: '2026-12-22T10:00:00Z',
      },
    ],
    reimbursements: [],
    adjustments: [],
    directBankCollections: [],
    failedSources: [],
    loadedAt: '2026-12-31T08:00:00Z',
    ...overrides,
  };
}

test('Cash Management Interactive Breakdown & Reconciliation Engine', async (t) => {
  await t.test('1. Integer minor-unit (paisa) arithmetic eliminates float drift', () => {
    assert.equal(fromPaisa(toPaisa(0.1) + toPaisa(0.2)), 0.3);
    assert.equal(fromPaisa(toPaisa(378299.56) + toPaisa(2250) - toPaisa(27960)), 352589.56);
  });

  await t.test('2. Available Cash Balance reconciles to exact ৳24,710.00 (excludes voided rows)', () => {
    const res = buildCashBalanceBreakdown(makeBaseDataset(), makeBaseMetrics());
    assert.equal(res.calculatedBalance, 24710);
    assert.equal(res.totalInflows, 100960); // 73000 + 27960
    assert.equal(res.totalOutflows, 76250); // 74000 + 2250
    assert.equal(res.reconciliation.status, 'verified');
    assert.equal(res.reconciliation.difference, 0);
    assert.ok(res.excludedItems.length >= 2, 'Voided hand cash and voided cash expense must be tracked as excluded');
  });

  await t.test('3. Available Bank Balance reconciles exactly (excludes pending settlements, deducts approved bank expense, no double fee)', () => {
    const res = buildBankBalanceBreakdown(
      makeBaseDataset(),
      makeBaseMetrics({ bankExpenses: 5000, availableBankBalance: 347589.56 })
    );
    assert.equal(res.calculatedBalance, 347589.56); // 378299.56 + 2250 - 27960 - 5000
    assert.equal(res.pendingGatewaySettlement, 167202.44);
    assert.equal(res.reconciliation.status, 'verified');
    assert.equal(res.reconciliation.difference, 0);
    const settled = res.sections.find((s) => s.key === 'settled_gateway_payments');
    assert.equal(settled?.amount, 378299.56);
    assert.equal(settled?.items[0].grossAmount, 386000);
    assert.equal(settled?.items[0].gatewayFee, 7700.44);
    assert.equal(settled?.items[0].netSettlementAmount, 378299.56);
    const bankExp = res.sections.find((s) => s.key === 'bank_expenses');
    assert.equal(bankExp?.amount, 5000);

    // Live-shaped scenario with 0 bank expenses reconciles to exact ৳3,52,589.56
    const liveDs = makeBaseDataset();
    liveDs.expenses = liveDs.expenses.filter((e) => e.id !== 'exp-excluded-bank');
    const liveRes = buildBankBalanceBreakdown(liveDs, makeBaseMetrics());
    assert.equal(liveRes.calculatedBalance, 352589.56);
    assert.equal(liveRes.reconciliation.status, 'verified');
  });

  await t.test('4. Approved Cash Expenses groups by real DB categories & excludes pending/bank expenses', () => {
    const res = buildApprovedCashExpensesBreakdown(makeBaseDataset(), makeBaseMetrics());
    assert.equal(res.totalApprovedCashExpenses, 74000);
    assert.equal(res.categories.length, 2);
    assert.equal(res.categories[0].labelEn, 'Venue Expenses');
    assert.equal(res.categories[0].amount, 50000);
    assert.equal(res.categories[1].labelEn, 'Food & Catering');
    assert.equal(res.categories[1].amount, 24000);
    assert.equal(res.excludedItems.length, 2);
    assert.equal(res.reconciliation.status, 'verified');
  });

  await t.test('5. Internal Transfers separate C→B and B→C cleanly with neutral combined impact', () => {
    const res = buildInternalTransfersBreakdown(makeBaseDataset(), makeBaseMetrics());
    assert.equal(res.cashToBankTotal, 2250);
    assert.equal(res.bankToCashTotal, 27960);
    assert.equal(res.netMovement, 25710);
    assert.equal(res.netDirection, 'BANK_TO_CASH');
    assert.equal(res.combinedImpact, 0);
    assert.equal(res.reconciliation.status, 'verified');
  });

  await t.test('6. Mismatch and Unable-to-Verify statuses never falsely report verified', () => {
    const mismatch = buildCashBalanceBreakdown(makeBaseDataset(), makeBaseMetrics({ availableCashBalance: 25000 }));
    assert.equal(mismatch.reconciliation.status, 'mismatch');
    assert.equal(mismatch.reconciliation.difference, 290);

    const unable = buildBankBalanceBreakdown(
      makeBaseDataset({ failedSources: ['bank_settlements'] }),
      makeBaseMetrics()
    );
    assert.equal(unable.reconciliation.status, 'unable_to_verify');
    assert.deepEqual(unable.reconciliation.missingDataSources, ['bank_settlements']);
  });

  await t.test('7. Duplicate ledger code triggers warning instead of false verified status', () => {
    const ds = makeBaseDataset();
    ds.cashTransactions.push({ ...ds.cashTransactions[2], id: 'ctx-dup' });
    const res = buildInternalTransfersBreakdown(ds, makeBaseMetrics());
    assert.equal(res.reconciliation.status, 'mismatch');
    assert.ok(res.reconciliation.duplicateRefs.some((d) => d.includes('CSH-00003')));
  });

  await t.test('8. CSV export escapes commas/quotes and reflects exact totals', () => {
    const res = buildApprovedCashExpensesBreakdown(makeBaseDataset(), makeBaseMetrics());
    const csv = buildBreakdownCsv({
      title: 'Approved Cash Expenses',
      dashboardAmount: 74000,
      calculatedAmount: 74000,
      difference: 0,
      reconciliationStatus: 'verified',
      rows: [
        {
          ...res.allItems[0],
          description: 'Venue, "Main Hall"',
        },
      ],
    });
    assert.match(csv, /Dashboard Balance \(BDT\),74000\.00/);
    assert.match(csv, /"Venue, ""Main Hall"""/);
  });
});
