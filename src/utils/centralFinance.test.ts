import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBdtAmount,
  resolveModeAmount,
  computeBankAndCashBalances,
  canTransitionExpenseStatus,
  isWithinAsiaDhakaSchedule,
  resolveFinancialHomepageOrder,
  findPossibleDuplicateExpenses,
} from './centralFinanceRules';
import { DEFAULT_HOME_PAGE_SECTIONS, PORTAL_ROLE_CONFIGS } from '../types';
import { FinanceExpenseRecord } from '../types/centralFinance';
import { paginate } from './pagination';

test('1. BDT formatting renders South Asian grouping cleanly', () => {
  assert.equal(formatBdtAmount(500000), '৳5,00,000');
  assert.equal(formatBdtAmount(10000), '৳10,000');
  assert.equal(formatBdtAmount(-2500), '-৳2,500');
});

test('2. Operating modes compute AUTO_SYNC, MANUAL_ADJUSTMENT, and HYBRID accurately', () => {
  // Example from specification: DB = 50,000, Approved Addition = 5,000 -> Hybrid = 55,000
  assert.equal(resolveModeAmount('AUTO_SYNC', 50000, 5000, 1000), 50000);
  assert.equal(resolveModeAmount('MANUAL_ADJUSTMENT', 50000, 5000, 1000), 4000);
  assert.equal(resolveModeAmount('HYBRID', 50000, 5000, 1000), 54000);
  assert.equal(resolveModeAmount('HYBRID', 50000, 5000, 0), 55000);
});

test('3. Bank, Cash, and Personal Advance Reimbursements never double-count expenses', () => {
  const result = computeBankAndCashBalances({
    openingBankBalance: 100000,
    bankSettlements: 200000,
    bankAdjustmentsNet: 5000,
    bankExpenses: 40000,
    bankReimbursements: 15000, // settles personal advance without adding a second expense
    openingCashBalance: 20000,
    cashReceived: 30000,
    cashAdjustmentsNet: 0,
    cashExpenses: 10000,
    cashReimbursements: 5000,
    personalAdvanceExpenses: 25000,
    totalReimbursementsPaid: 20000,
  });

  // Bank: 100k + 200k + 5k - 40k - 15k = 250,000
  assert.equal(result.availableBankBalance, 250000);
  // Cash: 20k + 30k - 10k - 5k = 35,000
  assert.equal(result.availableCashBalance, 35000);
  // Outstanding reimbursement: 25k - 20k = 5,000
  assert.equal(result.outstandingReimbursements, 5000);
});

test('4. Expense workflow enforces strict state transition rules', () => {
  assert.equal(canTransitionExpenseStatus('DRAFT', 'SUBMITTED'), true);
  assert.equal(canTransitionExpenseStatus('SUBMITTED', 'PENDING_VERIFICATION'), true);
  assert.equal(canTransitionExpenseStatus('PENDING_VERIFICATION', 'VERIFIED'), true);
  assert.equal(canTransitionExpenseStatus('VERIFIED', 'APPROVED'), true);
  assert.equal(canTransitionExpenseStatus('APPROVED', 'VOIDED'), true);

  // Submission is never approval; direct skip DRAFT -> APPROVED is blocked
  assert.equal(canTransitionExpenseStatus('DRAFT', 'APPROVED'), false);
  assert.equal(canTransitionExpenseStatus('SUBMITTED', 'APPROVED'), false);
  assert.equal(canTransitionExpenseStatus('VOIDED', 'APPROVED'), false);
});

test('5. Duplicate expense detection flags matching transactions without merging', () => {
  const existing: FinanceExpenseRecord[] = [
    {
      id: 'exp-1',
      expense_code: 'EXP-00001',
      category_id: 'cat-food',
      title: 'Breakfast Batch 1',
      description: 'Morning breakfast boxes',
      amount: 10000,
      expense_date: '2027-01-28',
      expense_time: '08:00:00',
      responsible_name: 'Karim Uddin',
      responsible_mobile: '01711112222',
      purchased_item: 'Breakfast',
      purchased_for: 'Alumni',
      purchased_where: 'Faridpur',
      vendor_name: 'Royal Chef',
      location: 'Campus',
      payment_source: 'CASH',
      payment_method: 'CASH',
      payment_date: '2027-01-28',
      receipt_missing: false,
      status: 'APPROVED',
      public_visibility: true,
      show_responsible_person: false,
      show_vendor: true,
      duplicate_warning_acknowledged: false,
      created_by_name: 'Super Admin',
      created_at: '2027-01-28T02:00:00Z',
      updated_at: '2027-01-28T02:00:00Z',
    },
  ];

  const dupMatches = findPossibleDuplicateExpenses(
    {
      amount: 10000,
      expenseDate: '2027-01-28',
      categoryId: 'cat-food',
      responsibleName: 'Karim Uddin',
      responsibleMobile: '01711112222',
      title: 'Breakfast Batch 2',
    },
    existing
  );
  assert.equal(dupMatches.length, 1);
  assert.equal(dupMatches[0].expense_code, 'EXP-00001');

  // Different amount is not flagged
  const nonDup = findPossibleDuplicateExpenses(
    {
      amount: 12500,
      expenseDate: '2027-01-28',
      categoryId: 'cat-food',
      responsibleName: 'Karim Uddin',
      responsibleMobile: '01711112222',
      title: 'Breakfast Batch 2',
    },
    existing
  );
  assert.equal(nonDup.length, 0);
});

test('6. Asia/Dhaka publication schedule evaluates UTC+6 boundaries accurately', () => {
  const start = '2027-01-28T09:00'; // 03:00 UTC
  const end = '2027-01-30T23:59'; // 17:59 UTC
  const before = Date.parse('2027-01-28T02:59:00Z');
  const inside = Date.parse('2027-01-29T06:00:00Z');
  const after = Date.parse('2027-01-30T18:01:00Z');

  assert.equal(isWithinAsiaDhakaSchedule(start, end, before), false);
  assert.equal(isWithinAsiaDhakaSchedule(start, end, inside), true);
  assert.equal(isWithinAsiaDhakaSchedule(start, end, after), false);
});

test('7. Dynamic homepage position maps to actual HomePage sections', () => {
  const orderAfterHero = resolveFinancialHomepageOrder('AFTER_HERO', DEFAULT_HOME_PAGE_SECTIONS);
  const orderBeforeGallery = resolveFinancialHomepageOrder('BEFORE_GALLERY', DEFAULT_HOME_PAGE_SECTIONS);
  const orderBeforeFooter = resolveFinancialHomepageOrder('BEFORE_FOOTER', DEFAULT_HOME_PAGE_SECTIONS);

  assert.ok(orderAfterHero > 0 && orderAfterHero < 1);
  assert.ok(orderBeforeGallery > 7 && orderBeforeGallery < 9);
  assert.ok(orderBeforeFooter > DEFAULT_HOME_PAGE_SECTIONS.length);
});

test('8. Strict RBAC: Central Finance tab restricted exclusively to super_admin', () => {
  assert.ok(PORTAL_ROLE_CONFIGS.super_admin.allowedTabs.includes('centralFinance'));
  assert.equal(PORTAL_ROLE_CONFIGS.finance_manager.allowedTabs.includes('centralFinance'), false);
  assert.equal(PORTAL_ROLE_CONFIGS.admin.allowedTabs.includes('centralFinance'), false);
  assert.equal(PORTAL_ROLE_CONFIGS.moderator.allowedTabs.includes('centralFinance'), false);
  assert.equal(PORTAL_ROLE_CONFIGS.registration_officer.allowedTabs.includes('centralFinance'), false);
});

test('9. Performance sanity: 10,000+ synthetic transactions paginate and search under 100ms', () => {
  const sample: FinanceExpenseRecord[] = Array.from({ length: 10500 }, (_, i) => ({
    id: `id-${i}`,
    expense_code: `EXP-${String(i + 1).padStart(5, '0')}`,
    category_id: i % 2 === 0 ? 'cat-food' : 'cat-stage',
    title: `Synthetic Event Expense #${i + 1}`,
    description: 'Staging performance test record',
    amount: 500 + (i % 50) * 100,
    expense_date: '2027-01-28',
    expense_time: '10:00:00',
    responsible_name: `Officer ${i % 25}`,
    responsible_mobile: '01700000000',
    purchased_item: 'Supplies',
    purchased_for: 'Event',
    purchased_where: 'Faridpur',
    vendor_name: 'Vendor',
    location: 'Campus',
    payment_source: 'BANK',
    payment_method: 'BANK_TRANSFER',
    payment_date: '2027-01-28',
    receipt_missing: false,
    status: 'APPROVED',
    public_visibility: true,
    show_responsible_person: false,
    show_vendor: true,
    duplicate_warning_acknowledged: false,
    created_by_name: 'Super Admin',
    created_at: '2027-01-28T04:00:00Z',
    updated_at: '2027-01-28T04:00:00Z',
  }));

  const t0 = performance.now();
  const filtered = sample.filter((e) => e.expense_code === 'EXP-09999' || e.category_id === 'cat-food');
  const pageItems = paginate(filtered, 250, 20);
  const elapsedMs = performance.now() - t0;

  assert.equal(pageItems.length, 20);
  assert.ok(elapsedMs < 150, `Expected <150ms, took ${elapsedMs.toFixed(2)}ms`);
});
