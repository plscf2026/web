import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RegistrationRecord } from '../types';
import {
  aggregatePaymentAnalytics,
  aggregateRegistrationAnalytics,
  getDhakaDateString,
} from './eventRules';
import {
  canDeleteDailyAnalyticsRegistrations,
  canEditDailyAnalyticsRegistrations,
  filterAndSortAnalyticsRegistrations,
  resolveAnalyticsDateRange,
  shiftDhakaDateString,
} from './dailyAnalyticsModal';

function makeReg(overrides: Partial<RegistrationRecord> & { id: string; registeredAt: string }): RegistrationRecord {
  return {
    fullName: 'Test Student',
    photoUrl: '',
    address: '',
    mobileNumber: '01711000000',
    email: 'student@example.com',
    category: 'former',
    passingYear: '2015',
    batchName: 'SSC 2015',
    tShirtSize: 'L',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1500,
    paymentStatus: 'paid',
    paymentMethod: 'bkash',
    transactionId: `TRX-${overrides.id}`,
    qrToken: 'ABC123',
    isTShirtCollected: false,
    year: 2027,
    ...overrides,
  };
}

// Reference Dhaka date: 2026-12-26
const REF_DATE = '2026-12-26';

// Note: 2026-12-25T20:00:00Z is 2026-12-26 02:00 AM Asia/Dhaka (+06:00)!
const DATASET: RegistrationRecord[] = [
  makeReg({
    id: 'REG-TODAY-1',
    fullName: 'Ayesha Siddiqua',
    registeredAt: '2026-12-25T20:00:00.000Z', // 2026-12-26 02:00 Dhaka
    passingYear: '2018',
    batchName: 'SSC 2018',
    paymentStatus: 'paid',
    totalPaid: 1500,
  }),
  makeReg({
    id: 'REG-TODAY-2',
    fullName: 'Tanvir Ahmed',
    registeredAt: '2026-12-26T08:30:00.000Z', // 2026-12-26 14:30 Dhaka
    category: 'current',
    passingYear: undefined,
    currentClass: 'Class 10',
    batchName: 'Current',
    paymentStatus: 'pending',
    registrationApprovalStatus: 'pending',
    totalPaid: 500,
  }),
  makeReg({
    id: 'REG-YEST-1',
    fullName: 'Mehedi Hasan',
    registeredAt: '2026-12-25T10:00:00.000Z', // 2026-12-25 16:00 Dhaka
    passingYear: '2003',
    batchName: 'SSC 2003',
    paymentStatus: 'paid',
    totalPaid: 2000,
  }),
  makeReg({
    id: 'REG-THIS-WEEK',
    fullName: 'Farhana Yasmin',
    registeredAt: '2026-12-20T12:00:00.000Z', // 2026-12-20 18:00 Dhaka
    passingYear: '2010',
    batchName: 'SSC 2010',
    paymentStatus: 'paid',
    totalPaid: 1500,
  }),
  makeReg({
    id: 'REG-LAST-WEEK',
    fullName: 'Kamrul Islam',
    registeredAt: '2026-12-15T12:00:00.000Z', // 2026-12-15 18:00 Dhaka (Last Week: Dec 12..18)
    passingYear: '2003',
    batchName: 'SSC 2003',
    paymentStatus: 'paid',
    totalPaid: 3000,
  }),
  makeReg({
    id: 'REG-THIS-MONTH',
    fullName: 'Nusrat Jahan',
    registeredAt: '2026-11-30T12:00:00.000Z', // 2026-11-30 18:00 Dhaka (Trailing 30d: Nov 26..Dec 26)
    passingYear: '2012',
    batchName: 'SSC 2012',
    paymentStatus: 'failed',
    totalPaid: 1500,
  }),
  makeReg({
    id: 'REG-LAST-MONTH',
    fullName: 'Rafiqul Alam',
    registeredAt: '2026-11-10T12:00:00.000Z', // 2026-11-10 18:00 Dhaka (Last Month: Oct 27..Nov 25)
    passingYear: '1999',
    batchName: 'SSC 1999',
    paymentStatus: 'paid',
    totalPaid: 2500,
  }),
];

test('1. shiftDhakaDateString and resolveAnalyticsDateRange compute accurate Asia/Dhaka date bounds', () => {
  assert.equal(getDhakaDateString('2026-12-25T20:00:00.000Z'), '2026-12-26');
  assert.equal(shiftDhakaDateString(REF_DATE, -1), '2026-12-25');

  assert.deepEqual(resolveAnalyticsDateRange('today', REF_DATE), {
    startDate: '2026-12-26',
    endDate: '2026-12-26',
    label: 'Today (2026-12-26)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('yesterday', REF_DATE), {
    startDate: '2026-12-25',
    endDate: '2026-12-25',
    label: 'Yesterday (2026-12-25)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('this_week', REF_DATE), {
    startDate: '2026-12-19',
    endDate: '2026-12-26',
    label: 'This Week (2026-12-19 → 2026-12-26)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('last_week', REF_DATE), {
    startDate: '2026-12-12',
    endDate: '2026-12-18',
    label: 'Last Week (2026-12-12 → 2026-12-18)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('this_month', REF_DATE), {
    startDate: '2026-11-26',
    endDate: '2026-12-26',
    label: 'This Month (2026-11-26 → 2026-12-26)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('last_month', REF_DATE), {
    startDate: '2026-10-27',
    endDate: '2026-11-25',
    label: 'Last Month (2026-10-27 → 2026-11-25)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('all', REF_DATE), {
    startDate: '',
    endDate: '',
    label: 'All Time (Grand Total)',
  });
  assert.deepEqual(resolveAnalyticsDateRange('custom', REF_DATE, '2026-12-15', '2026-12-25'), {
    startDate: '2026-12-15',
    endDate: '2026-12-25',
    label: '2026-12-15 → 2026-12-25',
  });
});

test('2. Modal record counts match Daily Registration & Payment KPI card counts 1-for-1 across all presets', () => {
  const regStats = aggregateRegistrationAnalytics(DATASET, REF_DATE);
  const payStats = aggregatePaymentAnalytics(DATASET, REF_DATE);

  const todayRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('today', REF_DATE));
  const yesterdayRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('yesterday', REF_DATE));
  const weekRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('this_week', REF_DATE));
  const lastWeekRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('last_week', REF_DATE));
  const monthRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('this_month', REF_DATE));
  const lastMonthRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('last_month', REF_DATE));
  const allRows = filterAndSortAnalyticsRegistrations(DATASET, resolveAnalyticsDateRange('all', REF_DATE));

  assert.equal(todayRows.length, regStats.todayCount);
  assert.equal(yesterdayRows.length, regStats.yesterdayCount);
  assert.equal(weekRows.length, regStats.weekCount);
  assert.equal(monthRows.length, regStats.monthCount);
  assert.equal(allRows.length, regStats.totalCount);

  assert.deepEqual(lastWeekRows.map((r) => r.id), ['REG-LAST-WEEK']);
  assert.deepEqual(lastMonthRows.map((r) => r.id), ['REG-LAST-MONTH']);

  const paidToday = filterAndSortAnalyticsRegistrations(DATASET, {
    ...resolveAnalyticsDateRange('today', REF_DATE),
    paymentStatusFilter: 'paid',
  });
  const paidYesterday = filterAndSortAnalyticsRegistrations(DATASET, {
    ...resolveAnalyticsDateRange('yesterday', REF_DATE),
    paymentStatusFilter: 'paid',
  });
  const paidWeek = filterAndSortAnalyticsRegistrations(DATASET, {
    ...resolveAnalyticsDateRange('this_week', REF_DATE),
    paymentStatusFilter: 'paid',
  });
  const paidAll = filterAndSortAnalyticsRegistrations(DATASET, {
    ...resolveAnalyticsDateRange('all', REF_DATE),
    paymentStatusFilter: 'paid',
  });

  assert.equal(paidToday.length, payStats.todayPaymentsCount);
  assert.equal(paidYesterday.length, payStats.yesterdayPaymentsCount);
  assert.equal(paidWeek.length, payStats.weekPaymentsCount);
  assert.equal(paidAll.length, payStats.totalSuccessfulPayments);
});

test('3. Search, category, payment status, approval status, year group filtering, and sorting work accurately', () => {
  const bySearch = filterAndSortAnalyticsRegistrations(DATASET, { searchTerm: 'mehedi' });
  assert.deepEqual(bySearch.map((r) => r.id), ['REG-YEST-1']);

  const byCategory = filterAndSortAnalyticsRegistrations(DATASET, { categoryFilter: 'current' });
  assert.deepEqual(byCategory.map((r) => r.id), ['REG-TODAY-2']);

  const byApproval = filterAndSortAnalyticsRegistrations(DATASET, { approvalStatusFilter: 'pending' });
  assert.deepEqual(byApproval.map((r) => r.id), ['REG-TODAY-2']);

  const byBatch = filterAndSortAnalyticsRegistrations(DATASET, { yearGroupFilter: '2003' });
  assert.deepEqual(byBatch.map((r) => r.id), ['REG-YEST-1', 'REG-LAST-WEEK']);

  const byCurrentBatch = filterAndSortAnalyticsRegistrations(DATASET, { yearGroupFilter: 'Current (Class 10)' });
  assert.deepEqual(byCurrentBatch.map((r) => r.id), ['REG-TODAY-2']);

  const byAmountDesc = filterAndSortAnalyticsRegistrations(DATASET, { sortBy: 'amount_desc' });
  assert.equal(byAmountDesc[0].id, 'REG-LAST-WEEK');

  const byNameAsc = filterAndSortAnalyticsRegistrations(DATASET, { sortBy: 'name_asc' });
  assert.equal(byNameAsc[0].fullName, 'Ayesha Siddiqua');
});

test('4. Role permissions allow authorized editors/deleters and protect read-only finance roles', () => {
  assert.equal(canEditDailyAnalyticsRegistrations('super_admin'), true);
  assert.equal(canEditDailyAnalyticsRegistrations('admin'), true);
  assert.equal(canEditDailyAnalyticsRegistrations('registration_officer'), true);
  assert.equal(canEditDailyAnalyticsRegistrations('finance_manager'), false);
  assert.equal(canEditDailyAnalyticsRegistrations('moderator'), false);

  assert.equal(canDeleteDailyAnalyticsRegistrations('super_admin'), true);
  assert.equal(canDeleteDailyAnalyticsRegistrations('admin'), true);
  assert.equal(canDeleteDailyAnalyticsRegistrations('registration_officer'), false);
  assert.equal(canDeleteDailyAnalyticsRegistrations('finance_manager'), false);
});

test('5. DailyAnalyticsTab, DailyAnalyticsRegistrationsModal, and AdminDashboard wire clickable cards and live sync', () => {
  const tabSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/DailyAnalyticsTab.tsx'),
    'utf8'
  );
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/admin/DailyAnalyticsRegistrationsModal.tsx'),
    'utf8'
  );
  const adminSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AdminDashboard.tsx'),
    'utf8'
  );

  // All 5 Registration KPI cards + Payment KPI cards are interactive buttons
  for (const testId of [
    'daily-card-today',
    'daily-card-yesterday',
    'daily-card-week',
    'daily-card-month',
    'daily-card-total',
    'payment-card-today',
    'payment-card-yesterday',
    'payment-card-week',
    'payment-card-total-count',
    'payment-card-total-amount',
  ]) {
    assert.ok(tabSrc.includes(`data-testid="${testId}"`), `Missing clickable card ${testId}`);
  }

  // Reuses existing authoritative edit modal & RPC + dispatches live sync
  assert.ok(modalSrc.includes('AdminEditAttendeeModal'), 'Modal reuses AdminEditAttendeeModal');
  assert.ok(modalSrc.includes('SupabaseService.adminUpdateRegistration'), 'Modal persists status changes via authoritative RPC');
  assert.ok(modalSrc.includes('onRegistrationUpdated'), 'Modal notifies parent dashboard immediately');
  assert.ok(adminSrc.includes('onRegistrationUpdated={(updatedReg) =>'), 'AdminDashboard updates registrations state and refreshes live');
});
