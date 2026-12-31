import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildApprovedCashExpensesBreakdown,
  buildBankBalanceBreakdown,
  buildCashBalanceBreakdown,
  buildInternalTransfersBreakdown,
  CashDashboardRawDataset,
  fromPaisa,
  toPaisa,
} from './cashDashboardBreakdown';
import { FinanceAdminDashboardSnapshot } from '../types/centralFinance';

type FinanceMetrics = FinanceAdminDashboardSnapshot['metrics'];

test('Section 7 Accounting Validation Example & Bank-to-Cash Transfer Migration', async (t) => {
  await t.test('1. Exact prompt example: Opening 500k/20k, Bank Exp 50k, Transfer 100k, Cash Exp 30k', () => {
    const metrics: FinanceMetrics = {
      operatingMode: 'AUTO_SYNC',
      perMetricModes: {},
      totalRegistrationCollection: 0,
      totalDonationCollection: 0,
      totalOnlineCollection: 0,
      gatewayCharges: 0,
      totalBankSettlement: 0,
      pendingSettlement: 0,
      totalApprovedExpenses: 80000,
      pendingVerification: 0,
      pendingApprovalCount: 0,
      bankExpenses: 50000,
      cashExpenses: 30000,
      personalAdvanceExpenses: 0,
      reimbursementsPaid: 0,
      reimbursementsBank: 0,
      reimbursementsCash: 0,
      outstandingReimbursements: 0,
      openingBankBalance: 500000,
      openingCashBalance: 20000,
      cashToBankTransfers: 0,
      bankToCashTransfers: 100000,
      availableBankBalance: 350000,
      availableCashBalance: 90000,
      totalAvailableBalance: 440000,
      missingReceiptCount: 0,
      missingReceiptAmount: 0,
      breakdown: {
        registrationCollection: { mode: 'AUTO_SYNC', db: 0, additions: 0, deductions: 0, final: 0 },
        donationCollection: { mode: 'AUTO_SYNC', db: 0, additions: 0, deductions: 0, final: 0 },
        bankSettlement: { mode: 'AUTO_SYNC', db: 0, additions: 0, deductions: 0, final: 0 },
        totalExpenses: { mode: 'AUTO_SYNC', db: 80000, additions: 0, deductions: 0, final: 80000 },
      },
      computedAt: '2026-12-31T08:00:00Z',
    };

    const dataset: CashDashboardRawDataset = {
      cashTransactions: [
        {
          id: 'tx-b2c-1',
          cash_code: 'CSH-10001',
          transaction_type: 'BANK_TO_CASH',
          amount: 100000,
          transaction_date: '2026-12-31',
          reference_no: 'CHQ-100',
          source_bank_account: 'Southeast Bank Ltd.',
          withdrawn_by: 'Treasurer',
          received_by: 'Cashier',
          remarks: 'Venue cash float',
          description: 'Bank → Cash withdrawal',
          status: 'VERIFIED',
          created_by_name: 'Super Admin',
          created_at: '2026-12-31T06:00:00Z',
        },
        {
          id: 'tx-cexp-1',
          cash_code: 'CSH-10002',
          transaction_type: 'CASH_EXPENSE',
          amount: 30000,
          transaction_date: '2026-12-31',
          linked_expense_id: 'exp-cash-1',
          description: 'Cash catering advance',
          status: 'VERIFIED',
          created_by_name: 'Super Admin',
          created_at: '2026-12-31T07:00:00Z',
        },
      ],
      handCashCollections: [],
      bankSettlements: [],
      categories: [
        { id: 'cat-1', name_en: 'Venue', name_bn: 'ভেন্যু', color: '#1d4ed8' },
        { id: 'cat-2', name_en: 'Catering', name_bn: 'ক্যাটারিং', color: '#0f766e' },
      ],
      expenses: [
        {
          id: 'exp-bank-1',
          expense_code: 'EXP-B1',
          category_id: 'cat-1',
          title: 'Stage Booking (Bank)',
          description: 'Paid directly from bank',
          amount: 50000,
          expense_date: '2026-12-31',
          expense_time: '10:00',
          responsible_name: 'Admin',
          responsible_mobile: '01700000000',
          purchased_item: 'Stage',
          purchased_for: 'Reunion',
          purchased_where: 'Faridpur',
          vendor_name: 'Event Co',
          location: 'Faridpur',
          payment_source: 'BANK',
          payment_method: 'BANK_TRANSFER',
          payment_date: '2026-12-31',
          receipt_missing: false,
          status: 'APPROVED',
          public_visibility: true,
          show_responsible_person: false,
          show_vendor: true,
          duplicate_warning_acknowledged: false,
          created_by_name: 'Super Admin',
          created_at: '2026-12-31T05:00:00Z',
          updated_at: '2026-12-31T05:00:00Z',
        },
        {
          id: 'exp-cash-1',
          expense_code: 'EXP-C1',
          category_id: 'cat-2',
          title: 'Catering Deposit (Cash)',
          description: 'Paid from cash in hand',
          amount: 30000,
          expense_date: '2026-12-31',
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
          payment_date: '2026-12-31',
          receipt_missing: false,
          status: 'APPROVED',
          public_visibility: true,
          show_responsible_person: false,
          show_vendor: true,
          duplicate_warning_acknowledged: false,
          created_by_name: 'Super Admin',
          created_at: '2026-12-31T07:00:00Z',
          updated_at: '2026-12-31T07:00:00Z',
        },
      ],
      reimbursements: [],
      adjustments: [],
      directBankCollections: [],
      failedSources: [],
      loadedAt: '2026-12-31T08:00:00Z',
    };

    const bankRes = buildBankBalanceBreakdown(dataset, metrics);
    const cashRes = buildCashBalanceBreakdown(dataset, metrics);
    const expRes = buildApprovedCashExpensesBreakdown(dataset, metrics);
    const xferRes = buildInternalTransfersBreakdown(dataset, metrics);

    assert.equal(bankRes.calculatedBalance, 350000);
    assert.equal(bankRes.reconciliation.status, 'verified');

    assert.equal(cashRes.calculatedBalance, 90000);
    assert.equal(cashRes.reconciliation.status, 'verified');

    assert.equal(expRes.totalApprovedCashExpenses, 30000);
    assert.equal(expRes.reconciliation.status, 'verified');

    const totalActualExpenses = fromPaisa(toPaisa(metrics.bankExpenses) + toPaisa(expRes.totalApprovedCashExpenses));
    assert.equal(totalActualExpenses, 80000);

    const totalAvailableFunds = fromPaisa(toPaisa(bankRes.calculatedBalance) + toPaisa(cashRes.calculatedBalance));
    assert.equal(totalAvailableFunds, 440000);

    assert.equal(xferRes.bankToCashTotal, 100000);
    assert.equal(xferRes.cashToBankTotal, 0);
    assert.equal(xferRes.combinedImpact, 0);
    assert.equal(xferRes.bankToCash.items[0].sourceAccount, 'Southeast Bank Ltd.');
  });

  await t.test('2. Migration 20270610000000 adds transfer metadata columns & duplicate/balance guards', () => {
    const sqlPath = path.resolve('supabase/migrations/20270610000000_bank_to_cash_transfer_metadata.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    assert.match(sql, /source_bank_account/);
    assert.match(sql, /withdrawn_by/);
    assert.match(sql, /received_by/);
    assert.match(sql, /supporting_doc_path/);
    assert.match(sql, /exceeds Available Bank Balance/);
    assert.match(sql, /Duplicate transfer detected/);
  });
});
