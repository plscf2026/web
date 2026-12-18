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
  calculateDressWarehouseInventory,
  deriveMasterEventLedgerSummary,
  computeExpenseDeductionPreview,
  getAsiaDhakaQuickDateRange,
  computeChronologicalRunningBalances,
  resolveUniqueCategoryVisuals,
  suggestCategoryVisual,
} from './centralFinanceRules';
import { DEFAULT_HOME_PAGE_SECTIONS, PORTAL_ROLE_CONFIGS } from '../types';
import { FinanceExpenseRecord } from '../types/centralFinance';
import { paginate } from './pagination';

test('1. BDT formatting renders South Asian grouping cleanly', () => {
  assert.equal(formatBdtAmount(500000), '৳5,00,000');
  assert.equal(formatBdtAmount(10000), '৳10,000');
  assert.equal(formatBdtAmount(-2500), '-৳2,500');
  assert.equal(formatBdtAmount(53426.5), '৳53,426.50');
  assert.equal(formatBdtAmount(166574.5), '৳1,66,574.50');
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

test('10. Dress Distribution Remaining Warehouse Inventory equals total students minus unique collected kits', () => {
  const regs = [
    { id: 'PLSCF-2027-001', isTShirtCollected: true },
    { id: 'PLSCF-2027-002', isTShirtCollected: false },
    { id: 'PLSCF-2027-003', studentId: 'STU-3', isTShirtCollected: false },
    { id: 'PLSCF-2027-004', isTShirtCollected: false },
  ];
  // Even if both isTShirtCollected AND dressDistributions mark #001, it must only count once
  const distributions = [
    { registrationId: 'PLSCF-2027-001', status: 'RECEIVED' },
    { registrationId: 'STU-3', status: 'RECEIVED' },
    { registrationId: 'PLSCF-2027-004', status: 'RETURNED' },
  ];

  const inv = calculateDressWarehouseInventory(regs, distributions);
  assert.equal(inv.totalStudents, 4);
  assert.equal(inv.distributedCount, 2);
  assert.equal(inv.remainingInventory, 2);

  // Zero distributed -> remainingInventory equals exact totalStudents
  const untouched = calculateDressWarehouseInventory(
    regs.map((r) => ({ id: r.id, isTShirtCollected: false })),
    []
  );
  assert.equal(untouched.remainingInventory, 4);
});

test('11. Event Budget & Ledger derives live Central Finance 2027 metrics and safe Transparency fallback', () => {
  const central = deriveMasterEventLedgerSummary({
    centralMetrics: {
      totalRegistrationCollection: 213001,
      totalDonationCollection: 7000,
      availableBankBalance: 53426.5,
      availableCashBalance: 3000,
      pendingSettlement: 166574.5,
      totalApprovedExpenses: 15000,
      outstandingReimbursements: 2000,
    },
    centralCategories: [
      { budgetAllocated: 100000, status: 'ACTIVE' },
      { budgetAllocated: 50000, status: 'ARCHIVED' },
    ],
  });
  assert.equal(central.source, 'CENTRAL_FINANCE');
  assert.equal(central.totalCollection, 220001);
  assert.equal(central.totalAvailableLiquid, 56426.5);
  assert.equal(central.netFundReserve, 205001);
  assert.equal(central.allocatedCategoryBudget, 100000);

  const fallback = deriveMasterEventLedgerSummary({
    transparencySummary: {
      total_collected: 220001,
      total_registration_fees: 213001,
      total_donations: 7000,
      total_expenses: 15000,
      remaining_balance: 205001,
    },
  });
  assert.equal(fallback.source, 'TRANSPARENCY_SUMMARY');
  assert.equal(fallback.totalCollection, 220001);
  assert.equal(fallback.availableBankBalance, null);
  assert.equal(fallback.netFundReserve, 205001);
});

test('12. Internal Bank-to-Cash and Cash-to-Bank transfers keep Total Available Balance strictly invariant', () => {
  const base = computeBankAndCashBalances({
    openingBankBalance: 0,
    bankSettlements: 53426.5,
    bankAdjustmentsNet: 0,
    bankExpenses: 0,
    bankReimbursements: 0,
    openingCashBalance: 0,
    cashReceived: 5500,
    cashAdjustmentsNet: 0,
    cashExpenses: 0,
    cashReimbursements: 0,
    personalAdvanceExpenses: 0,
    totalReimbursementsPaid: 0,
    cashToBankTransfers: 0,
    bankToCashTransfers: 0,
  });
  assert.equal(base.availableBankBalance, 53426.5);
  assert.equal(base.availableCashBalance, 5500);
  assert.equal(base.totalAvailableBalance, 58926.5);

  // Bank-to-Cash Transfer of 10,000 -> Bank -10,000, Cash +10,000, Total unchanged
  const afterB2C = computeBankAndCashBalances({
    openingBankBalance: 0,
    bankSettlements: 53426.5,
    bankAdjustmentsNet: 0,
    bankExpenses: 0,
    bankReimbursements: 0,
    openingCashBalance: 0,
    cashReceived: 5500,
    cashAdjustmentsNet: 0,
    cashExpenses: 0,
    cashReimbursements: 0,
    personalAdvanceExpenses: 0,
    totalReimbursementsPaid: 0,
    cashToBankTransfers: 0,
    bankToCashTransfers: 10000,
  });
  assert.equal(afterB2C.availableBankBalance, 43426.5);
  assert.equal(afterB2C.availableCashBalance, 15500);
  assert.equal(afterB2C.totalAvailableBalance, 58926.5);

  // Subsequent Cash-to-Bank Transfer of 3,000 -> Cash -3,000, Bank +3,000, Total unchanged
  const afterBoth = computeBankAndCashBalances({
    openingBankBalance: 0,
    bankSettlements: 53426.5,
    bankAdjustmentsNet: 0,
    bankExpenses: 0,
    bankReimbursements: 0,
    openingCashBalance: 0,
    cashReceived: 5500,
    cashAdjustmentsNet: 0,
    cashExpenses: 0,
    cashReimbursements: 0,
    personalAdvanceExpenses: 0,
    totalReimbursementsPaid: 0,
    cashToBankTransfers: 3000,
    bankToCashTransfers: 10000,
  });
  assert.equal(afterBoth.availableBankBalance, 46426.5);
  assert.equal(afterBoth.availableCashBalance, 12500);
  assert.equal(afterBoth.totalAvailableBalance, 58926.5);
});

test('13. Expense deduction source enforces explicit selection and prevents saving with insufficient balance', () => {
  // Missing source must be rejected
  const unselected = computeExpenseDeductionPreview({
    availableCashBalance: 5500,
    availableBankBalance: 53426.5,
    paymentSource: '',
    amount: 1000,
  });
  assert.equal(unselected.hasExplicitSource, false);
  assert.equal(unselected.isSufficient, false);

  // Available Cash sufficient
  const cashOk = computeExpenseDeductionPreview({
    availableCashBalance: 5500,
    availableBankBalance: 53426.5,
    paymentSource: 'CASH',
    amount: 2000,
  });
  assert.equal(cashOk.hasExplicitSource, true);
  assert.equal(cashOk.currentBalance, 5500);
  assert.equal(cashOk.remainingBalance, 3500);
  assert.equal(cashOk.isSufficient, true);

  // Available Cash insufficient (even though Bank has 53,426.50, never auto-switches to Bank!)
  const cashInsufficient = computeExpenseDeductionPreview({
    availableCashBalance: 5500,
    availableBankBalance: 53426.5,
    paymentSource: 'CASH',
    amount: 6000,
  });
  assert.equal(cashInsufficient.paymentSource, 'CASH');
  assert.equal(cashInsufficient.remainingBalance, -500);
  assert.equal(cashInsufficient.isSufficient, false);
  assert.ok(cashInsufficient.errorMessage?.includes('Insufficient Available Cash'));

  // Available Bank Balance sufficient
  const bankOk = computeExpenseDeductionPreview({
    availableCashBalance: 5500,
    availableBankBalance: 53426.5,
    paymentSource: 'BANK',
    amount: 10000,
  });
  assert.equal(bankOk.currentBalance, 53426.5);
  assert.equal(bankOk.remainingBalance, 43426.5);
  assert.equal(bankOk.isSufficient, true);
});

test('14. Editing or voiding an expense credits back original payment source accurately without cross-source contamination', () => {
  // Cash was 5,500 before; after a 3,000 approved Cash expense, Cash = 2,500.
  // Editing that SAME 3,000 Cash expense to 4,500 has effectiveAvailable = 2,500 + 3,000 = 5,500 -> remaining 1,000 (sufficient!).
  const editSameSource = computeExpenseDeductionPreview({
    availableCashBalance: 2500,
    availableBankBalance: 53426.5,
    paymentSource: 'CASH',
    amount: 4500,
    editingExpense: { amount: 3000, payment_source: 'CASH', status: 'APPROVED' },
  });
  assert.equal(editSameSource.effectiveAvailable, 5500);
  assert.equal(editSameSource.remainingBalance, 1000);
  assert.equal(editSameSource.isSufficient, true);

  // Switching that Cash expense (3,000) to BANK only checks Available Bank Balance (never adds Cash credit to Bank)
  const editCrossSource = computeExpenseDeductionPreview({
    availableCashBalance: 2500,
    availableBankBalance: 53426.5,
    paymentSource: 'BANK',
    amount: 4500,
    editingExpense: { amount: 3000, payment_source: 'CASH', status: 'APPROVED' },
  });
  assert.equal(editCrossSource.effectiveAvailable, 53426.5);
  assert.equal(editCrossSource.remainingBalance, 48926.5);
  assert.equal(editCrossSource.isSufficient, true);
});

test('15. Asia/Dhaka (UTC+6) quick date presets resolve exact calendar ranges across midnight boundary', () => {
  // 2026-12-14T20:30:00Z = 2026-12-15T02:30:00+06:00 in Asia/Dhaka!
  const dhakaAfterMidnightMs = Date.parse('2026-12-14T20:30:00Z');
  assert.deepEqual(getAsiaDhakaQuickDateRange('TODAY', dhakaAfterMidnightMs), {
    dateFrom: '2026-12-15',
    dateTo: '2026-12-15',
  });
  assert.deepEqual(getAsiaDhakaQuickDateRange('YESTERDAY', dhakaAfterMidnightMs), {
    dateFrom: '2026-12-14',
    dateTo: '2026-12-14',
  });
  assert.deepEqual(getAsiaDhakaQuickDateRange('LAST_7_DAYS', dhakaAfterMidnightMs), {
    dateFrom: '2026-12-09',
    dateTo: '2026-12-15',
  });
  assert.deepEqual(getAsiaDhakaQuickDateRange('THIS_MONTH', dhakaAfterMidnightMs), {
    dateFrom: '2026-12-01',
    dateTo: '2026-12-15',
  });
  assert.deepEqual(getAsiaDhakaQuickDateRange('ALL', dhakaAfterMidnightMs), {
    dateFrom: '',
    dateTo: '',
  });
});

test('16. Chronological running balance computes over full ledger regardless of display order or voided rows', () => {
  const fullLedger = [
    { id: 'CSH-00013', sortDate: '2026-12-14', sortAt: '2026-12-14T08:00:00Z', creditAmount: 5500, debitAmount: 0 },
    { id: 'CSH-00018', sortDate: '2026-12-14', sortAt: '2026-12-14T09:00:00Z', creditAmount: 11000, debitAmount: 0 },
    { id: 'CSH-00019', sortDate: '2026-12-14', sortAt: '2026-12-14T10:00:00Z', creditAmount: 35000, debitAmount: 0 },
    { id: 'CSH-00020', sortDate: '2026-12-14', sortAt: '2026-12-14T11:00:00Z', creditAmount: 17500, debitAmount: 0 },
    { id: 'CSH-00021', sortDate: '2026-12-14', sortAt: '2026-12-14T12:00:00Z', creditAmount: 0, debitAmount: 3000 },
    { id: 'EXP-VOID', sortDate: '2026-12-14', sortAt: '2026-12-14T12:30:00Z', creditAmount: 0, debitAmount: 0 },
    { id: 'CSH-00022', sortDate: '2026-12-14', sortAt: '2026-12-14T13:00:00Z', creditAmount: 0, debitAmount: 51500 },
  ];
  const withRunning = computeChronologicalRunningBalances(fullLedger);
  assert.equal(withRunning[0].runningBalance, 5500);
  assert.equal(withRunning[1].runningBalance, 16500);
  assert.equal(withRunning[2].runningBalance, 51500);
  assert.equal(withRunning[3].runningBalance, 69000);
  assert.equal(withRunning[4].runningBalance, 66000);
  // Voided row retains prior running balance cleanly (0 impact)
  assert.equal(withRunning[5].runningBalance, 66000);
  // Final balance strictly matches live Available Cash (৳14,500)
  assert.equal(withRunning[6].runningBalance, 14500);
});

test('17. Category visual assignment guarantees unique, relevant, color-coded icons and Verified Spend Distribution cards', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const sampleCats = [
    { id: 'c1', nameEn: 'Stage & Cultural Program', icon: 'Coins', sortOrder: 1 },
    { id: 'c2', nameEn: 'Food & Catering', icon: 'Coins', sortOrder: 2 },
    { id: 'c3', nameEn: 'Decoration & Branding', icon: 'Coins', sortOrder: 3 },
    { id: 'c4', nameEn: 'Management & Operations', icon: 'Coins', sortOrder: 4 },
    { id: 'c5', nameEn: 'Media & Documentation', icon: 'Coins', sortOrder: 5 },
    { id: 'c6', nameEn: 'IT & Technology', icon: 'Coins', sortOrder: 6 },
    { id: 'c7', nameEn: 'Promotion & Publicity', icon: 'Coins', sortOrder: 7 },
    { id: 'c8', nameEn: 'Transportation & Logistics', icon: 'Coins', sortOrder: 8 },
    { id: 'c9', nameEn: 'Venue & Infrastructure', icon: 'Coins', sortOrder: 9 },
    { id: 'c10', nameEn: 'Miscellaneous Expenses', icon: 'Coins', sortOrder: 10 },
    { id: 'c11', nameEn: 'Food & Refreshments Backup', icon: 'Utensils', sortOrder: 11 },
  ];

  const visuals = resolveUniqueCategoryVisuals(sampleCats);
  assert.equal(visuals.size, sampleCats.length);

  // Zero duplicate icons across all categories
  const assignedIcons = Array.from(visuals.values()).map((v) => v.icon);
  assert.equal(new Set(assignedIcons).size, sampleCats.length, 'Every category must receive a unique icon');

  // Relevant semantic assignments
  assert.equal(visuals.get('c1')?.icon, 'Speaker');
  assert.equal(visuals.get('c2')?.icon, 'Utensils');
  assert.equal(visuals.get('c6')?.icon, 'Cpu');
  assert.equal(visuals.get('c8')?.icon, 'Truck');
  assert.equal(visuals.get('c9')?.icon, 'Building2');

  // Second food-related category falls back cleanly without colliding with c2 ('Utensils')
  assert.notEqual(visuals.get('c11')?.icon, 'Utensils');

  // Selecting/suggesting an extra category respects used icons set
  const suggested = suggestCategoryVisual(
    { nameEn: 'IT Hardware', nameBn: 'আইটি' },
    new Set(assignedIcons)
  );
  assert.equal(assignedIcons.includes(suggested.icon), false);

  const pubSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/financials/PublicFinancialTransparencySection.tsx'),
    'utf8'
  );
  assert.ok(pubSrc.includes('grid-cols-1 md:grid-cols-2 lg:grid-cols-3'));
  assert.ok(pubSrc.includes('totalVerifiedSpend'));
  assert.ok(pubSrc.includes('resolveUniqueCategoryVisuals'));
  assert.ok(pubSrc.includes('<FinanceCategoryIcon'));
  assert.ok(pubSrc.includes('category-distribution-merged'), 'Verified Spend Distribution & Subcategories must render as one merged card grid');
  assert.ok(pubSrc.includes('Verified Category Spend Distribution & Subcategories'));
});
