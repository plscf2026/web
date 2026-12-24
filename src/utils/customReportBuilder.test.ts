import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import {
  aggregateBatchYearRegistration,
  aggregateDonationReport,
  aggregateExpenseReport,
  aggregateFinanceRevenueOverview,
  aggregateIdCardStatistics,
  aggregatePaymentStatusReport,
  aggregateRegistrationOverview,
  aggregateTShirtDistribution,
  buildCustomReportFilename,
  buildCustomReportTitle,
  canExportCustomReport,
  getReportMode,
} from './customReportBuilder';
import { generateCustomReportPdf } from '../services/customReportPdfGenerator';
import {
  ALL_REPORT_SECTION_IDS,
  CustomReportDataset,
  REPORT_SECTIONS,
} from '../types/customReport';
import {
  DonationRecord,
  DressDistributionRecord,
  RegistrationRecord,
} from '../types';
import { GuardianBookingRecord } from './guardianBookingsView';
import { StudentIdCardRecord } from '../types/idcard';
import {
  FinanceAdminDashboardSnapshot,
  FinanceExpenseRecord,
} from '../types/centralFinance';

const SAMPLE_REGISTRATIONS: RegistrationRecord[] = [
  {
    id: 'PLSCF-2027-F1001',
    fullName: 'Tariq Hasan',
    photoUrl: 'https://example.com/p1.jpg',
    mobileNumber: '01711111111',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2003',
    batchName: 'SSC 2003',
    tShirtSize: 'L',
    registrationFee: 1500,
    parentFee: 500,
    donationAmount: 500,
    totalPaid: 2500,
    paymentStatus: 'paid',
    transactionId: 'TRX-1',
    paymentMethod: 'bkash',
    registeredAt: '2026-12-01T10:00:00Z',
    qrToken: 'QR1',
    isTShirtCollected: true,
    gender: 'male',
    bloodGroup: 'O+',
    registrationType: 'online',
    registrationApprovalStatus: 'approved',
  },
  // Duplicate ID should be deduplicated
  {
    id: 'PLSCF-2027-F1001',
    fullName: 'Tariq Hasan Duplicate',
    photoUrl: '',
    mobileNumber: '01711111111',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2003',
    batchName: 'SSC 2003',
    tShirtSize: 'L',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1500,
    paymentStatus: 'paid',
    transactionId: 'TRX-DUP',
    paymentMethod: 'bkash',
    registeredAt: '2026-12-01T10:00:00Z',
    qrToken: 'QR1',
    isTShirtCollected: true,
  },
  {
    id: 'PLSCF-2027-C2001',
    fullName: 'Nusrat Jahan',
    photoUrl: '',
    mobileNumber: '01722222222',
    address: 'Faridpur',
    category: 'current',
    currentClass: '10',
    batchName: 'Class 10',
    tShirtSize: 'M',
    registrationFee: 600,
    donationAmount: 0,
    totalPaid: 600,
    paymentStatus: 'paid',
    transactionId: 'TRX-2',
    paymentMethod: 'paystation',
    registeredAt: '2026-12-02T10:00:00Z',
    qrToken: 'QR2',
    isTShirtCollected: false,
    gender: 'female',
    bloodGroup: 'A+',
    registrationType: 'manual_venue',
    isManualRegistration: true,
    registrationApprovalStatus: 'approved',
    financialApprovalStatus: 'approved',
  },
  {
    id: 'PLSCF-2027-F1002',
    fullName: 'Kamrul Islam',
    photoUrl: '',
    mobileNumber: '01733333333',
    address: 'Dhaka',
    category: 'former',
    passingYear: '2010',
    batchName: 'SSC 2010',
    tShirtSize: 'XL',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1500,
    paymentStatus: 'pending',
    transactionId: 'TRX-3',
    paymentMethod: 'nagad',
    registeredAt: '2026-12-03T10:00:00Z',
    qrToken: 'QR3',
    isTShirtCollected: false,
    gender: 'male',
    registrationType: 'online',
    registrationApprovalStatus: 'pending',
  },
];

const SAMPLE_GUARDIANS: GuardianBookingRecord[] = [
  {
    id: 'G-1',
    student_registration_id: 'PLSCF-2027-F1001',
    year: 2027,
    guardian_name: 'Md. Hasan',
    payment_status: 'paid',
    registration_approval_status: 'approved',
    card_serial_number: 501,
    total_paid: 500,
  },
  {
    id: 'G-2',
    student_registration_id: 'PLSCF-2027-C2001',
    year: 2027,
    guardian_name: 'Unpaid Guardian',
    payment_status: 'pending',
    registration_approval_status: 'approved',
    total_paid: 500,
  },
];

const SAMPLE_ID_CARDS: StudentIdCardRecord[] = [
  {
    id: 'IDC-1',
    registrationId: 'PLSCF-2027-F1001',
    eventYear: 2027,
    studentName: 'Tariq Hasan',
    batchYear: '2003',
    batchName: 'SSC 2003',
    idNumber: 'PLSCF-2027-F1001',
    contactNumber: '01711111111',
    hasPhoto: true,
    qrToken: 'QR1',
    verificationUrl: 'https://www.plscf65.online/v/1',
    cardStatus: 'GENERATED',
    cardDimensions: '54x86mm',
    version: 1,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  },
  // C2001 has no card yet -> counts as Pending
];

const SAMPLE_DRESS: DressDistributionRecord[] = [
  {
    id: 'DRS-1',
    registrationId: 'PLSCF-2027-F1001',
    studentName: 'Tariq Hasan',
    itemType: 'reunion_tshirt',
    registeredSize: 'L',
    status: 'RECEIVED',
    receivedAt: '2026-12-04T10:00:00Z',
    staffId: 'STF-1',
    staffName: 'Volunteer A',
  },
];

const SAMPLE_DONATIONS: DonationRecord[] = [
  {
    id: 'DON-PLSCF-2027-F1001',
    donorName: 'Tariq Hasan',
    mobileNumber: '01711111111',
    email: '',
    amount: 500,
    purpose: 'Reunion Fund',
    paymentMethod: 'bkash',
    transactionId: 'DTRX-1',
    date: '2026-12-01',
    paymentStatus: 'paid',
    isAnonymous: false,
  },
  {
    id: 'DON-ANON-1',
    donorName: 'Secret Patron',
    mobileNumber: '01799999999',
    email: '',
    amount: 2000,
    purpose: 'Scholarship Fund',
    paymentMethod: 'paystation',
    transactionId: 'DTRX-2',
    date: '2026-12-05',
    paymentStatus: 'paid',
    isAnonymous: true,
  },
  {
    id: 'DON-PEND-1',
    donorName: 'Pending Donor',
    mobileNumber: '01788888888',
    email: '',
    amount: 5000,
    purpose: 'Reunion Fund',
    paymentMethod: 'nagad',
    transactionId: 'DTRX-3',
    date: '2026-12-06',
    paymentStatus: 'pending',
    isAnonymous: false,
  },
];

const SAMPLE_CENTRAL_SNAPSHOT = {
  metrics: {
    operatingMode: 'HYBRID',
    perMetricModes: {},
    totalRegistrationCollection: 2600,
    totalDonationCollection: 2500,
    gatewayRegistrationCollection: 2000,
    cashRegistrationCollection: 600,
    gatewayDonationCollection: 2500,
    cashDonationCollection: 0,
    totalBankSettlement: 3000,
    pendingSettlement: 1500,
    totalApprovedExpenses: 1200,
    pendingVerification: 0,
    pendingApprovalCount: 1,
    bankExpenses: 1000,
    cashExpenses: 200,
    personalAdvanceExpenses: 0,
    reimbursementsPaid: 0,
    outstandingReimbursements: 0,
    availableBankBalance: 2000,
    availableCashBalance: 400,
    totalAvailableBalance: 2400,
    gatewayCharges: 50,
    missingReceiptCount: 1,
    missingReceiptAmount: 200,
    breakdown: {
      registrationCollection: { mode: 'HYBRID', db: 2600, additions: 0, deductions: 0, final: 2600 },
      donationCollection: { mode: 'HYBRID', db: 2500, additions: 0, deductions: 0, final: 2500 },
      bankSettlement: { mode: 'HYBRID', db: 3000, additions: 0, deductions: 0, final: 3000 },
      totalExpenses: { mode: 'HYBRID', db: 1200, additions: 0, deductions: 0, final: 1200 },
    },
    computedAt: '2026-12-20T00:00:00Z',
  },
  categories: [
    {
      id: 'cat-food',
      slug: 'food',
      nameEn: 'Food & Catering',
      nameBn: 'খাবার',
      icon: 'Utensils',
      color: '#EA580C',
      budgetAllocated: 50000,
      sortOrder: 1,
      status: 'ACTIVE',
      homepageVisible: true,
      dbSpent: 1200,
      adjAdd: 0,
      adjDed: 0,
      expenseCount: 2,
      subcategories: [],
    },
  ],
  weeklySettlements: [],
  monthlyExpenses: [{ month_key: '2026-12', total_spent: 1200, tx_count: 2 }],
  recentExpenses: [],
  pendingApprovals: [],
  syncSettings: {} as any,
  publicationSettings: {} as any,
  homepageLayout: {} as any,
} as FinanceAdminDashboardSnapshot;

const SAMPLE_EXPENSES: FinanceExpenseRecord[] = [
  {
    id: 'EXP-1',
    expense_code: 'EX-001',
    category_id: 'cat-food',
    category_name_en: 'Food & Catering',
    title: 'Lunch Advance',
    description: 'Initial deposit',
    amount: 1000,
    expense_date: '2026-12-10',
    expense_time: '12:00',
    responsible_name: 'Treasurer A',
    responsible_mobile: '01700000000',
    purchased_item: 'Catering',
    purchased_for: 'Reunion',
    purchased_where: 'Faridpur',
    vendor_name: 'Royal Caterers',
    location: 'Faridpur',
    payment_source: 'BANK',
    payment_method: 'BANK_TRANSFER',
    payment_date: '2026-12-10',
    receipt_missing: false,
    status: 'APPROVED',
    public_visibility: true,
    show_responsible_person: false,
    show_vendor: true,
    duplicate_warning_acknowledged: false,
    created_by_name: 'Super Admin',
    created_at: '2026-12-10T12:00:00Z',
    updated_at: '2026-12-10T12:00:00Z',
    doc_count: 1,
  },
  {
    id: 'EXP-2',
    expense_code: 'EX-002',
    category_id: 'cat-food',
    category_name_en: 'Food & Catering',
    title: 'Tea Snacks',
    description: 'Committee meeting',
    amount: 200,
    expense_date: '2026-12-11',
    expense_time: '15:00',
    responsible_name: 'Treasurer B',
    responsible_mobile: '01700000001',
    purchased_item: 'Snacks',
    purchased_for: 'Meeting',
    purchased_where: 'Campus',
    vendor_name: 'Local Stall',
    location: 'Campus',
    payment_source: 'CASH',
    payment_method: 'CASH',
    payment_date: '2026-12-11',
    receipt_missing: true,
    status: 'APPROVED',
    public_visibility: false,
    show_responsible_person: false,
    show_vendor: false,
    duplicate_warning_acknowledged: false,
    created_by_name: 'Super Admin',
    created_at: '2026-12-11T15:00:00Z',
    updated_at: '2026-12-11T15:00:00Z',
    doc_count: 0,
  },
];

function buildFullDataset(): CustomReportDataset {
  return {
    eventYear: 2027,
    generatedAtIso: '2026-12-24T07:00:00Z',
    generatedAtDhaka: '2026-12-24 13:00',
    generatedBy: 'Super Admin',
    dataSources: {
      registration_overview: 'Supabase Live',
      batch_year_registration: 'Supabase Live',
      id_card_statistics: 'Supabase student_id_cards + registrations',
      tshirt_distribution: 'Supabase dress_distributions + registrations',
      finance_revenue_overview: 'Central Finance Ledger',
      donation_report: 'Supabase donations',
      expense_report: 'Central Finance Ledger',
      payment_status_report: 'Supabase Live',
    },
    warnings: [],
    registrationOverview: aggregateRegistrationOverview(SAMPLE_REGISTRATIONS, SAMPLE_GUARDIANS, 2027),
    batchYearRegistration: aggregateBatchYearRegistration(SAMPLE_REGISTRATIONS),
    idCardStatistics: aggregateIdCardStatistics(
      SAMPLE_REGISTRATIONS,
      SAMPLE_GUARDIANS,
      SAMPLE_ID_CARDS,
      [],
      2027
    ),
    tshirtDistribution: aggregateTShirtDistribution(SAMPLE_REGISTRATIONS, SAMPLE_DRESS),
    financeRevenueOverview: aggregateFinanceRevenueOverview({
      centralSnapshot: SAMPLE_CENTRAL_SNAPSHOT,
    }),
    donationReport: aggregateDonationReport(SAMPLE_DONATIONS),
    expenseReport: aggregateExpenseReport({
      centralSnapshot: SAMPLE_CENTRAL_SNAPSHOT,
      expenses: SAMPLE_EXPENSES,
    }),
    paymentStatusReport: aggregatePaymentStatusReport(
      SAMPLE_REGISTRATIONS,
      SAMPLE_GUARDIANS,
      SAMPLE_DONATIONS,
      2027
    ),
  };
}

/** Extracts readable ASCII text from a jsPDF Blob (decompressing FlateDecode streams). */
async function extractTextFromPdfBlob(blob: Blob): Promise<string> {
  const buf = Buffer.from(await blob.arrayBuffer());
  const raw = buf.toString('latin1');
  const chunks: string[] = [raw];

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const compressed = Buffer.from(match[1], 'latin1');
      const inflated = inflateSync(compressed).toString('latin1');
      chunks.push(inflated);
    } catch {
      // Non-Flate stream (e.g. raw or metadata); ignore
    }
  }
  return chunks.join('\n');
}

test('RBAC allows authorized report roles and denies unauthorized roles', () => {
  assert.equal(canExportCustomReport('super_admin'), true);
  assert.equal(canExportCustomReport('admin'), true);
  assert.equal(canExportCustomReport('finance_manager'), true);
  assert.equal(canExportCustomReport('moderator'), false);
  assert.equal(canExportCustomReport('scanner_staff'), false);
  assert.equal(canExportCustomReport(null), false);
});

test('all 8 section aggregators compute accurate non-invented stats and deduplicate', () => {
  const ds = buildFullDataset();

  // 1. Registration Overview (3 unique students + 1 confirmed guardian)
  assert.equal(ds.registrationOverview?.totalStudents, 3);
  assert.equal(ds.registrationOverview?.formerStudents, 2);
  assert.equal(ds.registrationOverview?.currentStudents, 1);
  assert.equal(ds.registrationOverview?.confirmedGuardians, 1);
  assert.equal(ds.registrationOverview?.totalAttendees, 4);
  assert.equal(ds.registrationOverview?.paidStudents, 2);
  assert.equal(ds.registrationOverview?.pendingStudents, 1);

  // 2. Batch-wise & Year-wise
  assert.equal(ds.batchYearRegistration?.totalGroups, 3);
  assert.equal(ds.batchYearRegistration?.alumniGroups, 2);
  assert.equal(ds.batchYearRegistration?.currentGroups, 1);

  // 3. ID Card Statistics (never invents printed count)
  assert.equal(ds.idCardStatistics?.studentRequired, 2);
  assert.equal(ds.idCardStatistics?.guardianPassesRequired, 1);
  assert.equal(ds.idCardStatistics?.totalRequired, 3);
  assert.equal(ds.idCardStatistics?.generated, 1);
  assert.equal(ds.idCardStatistics?.pending, 1);
  assert.equal(ds.idCardStatistics?.printedTracked, false);
  assert.equal(ds.idCardStatistics?.printedCount, null);

  // 4. T-Shirt Distribution
  assert.equal(ds.tshirtDistribution?.totalQuantity, 3);
  assert.equal(ds.tshirtDistribution?.totalPaidQuantity, 2);
  assert.equal(ds.tshirtDistribution?.totalCollected, 1);
  assert.equal(ds.tshirtDistribution?.totalRemaining, 2);

  // 5. Finance & Revenue Overview
  assert.equal(ds.financeRevenueOverview?.source, 'CENTRAL_FINANCE');
  assert.equal(ds.financeRevenueOverview?.totalConfirmedCollection, 5100);
  assert.equal(ds.financeRevenueOverview?.totalApprovedExpenses, 1200);
  assert.equal(ds.financeRevenueOverview?.availableBalance, 2400);

  // 6. Donation Report (excludes pending 5000 from confirmed amount, masks anonymous)
  assert.equal(ds.donationReport?.confirmedCount, 2);
  assert.equal(ds.donationReport?.confirmedAmount, 2500);
  assert.equal(ds.donationReport?.pendingAmount, 5000);
  assert.equal(ds.donationReport?.anonymousCount, 1);
  assert.ok(
    ds.donationReport?.recentConfirmedTransactions.some((t) => t.donorName === 'Anonymous Donor')
  );
  assert.ok(
    !ds.donationReport?.recentConfirmedTransactions.some((t) => t.donorName === 'Secret Patron')
  );

  // 7. Expense Report
  assert.equal(ds.expenseReport?.approvedCount, 2);
  assert.equal(ds.expenseReport?.approvedAmount, 1200);
  assert.equal(ds.expenseReport?.missingReceiptCount, 1);

  // 8. Payment Status Report
  assert.equal(ds.paymentStatusReport?.paidWithDonationCount, 1);
  assert.equal(ds.paymentStatusReport?.guardianPaidCount, 1);
  assert.equal(ds.paymentStatusReport?.guardianPendingCount, 1);
});

test('dynamic titles, modes, and filenames adapt cleanly to selection', () => {
  assert.equal(getReportMode(['id_card_statistics']), 'single');
  assert.equal(
    buildCustomReportTitle(['id_card_statistics'], 2027),
    'PLSCF-2027 ID Card Statistics'
  );
  assert.equal(
    buildCustomReportFilename(['id_card_statistics'], '2026-12-24', 2027),
    'PLSCF_2027_ID_Card_Statistics_2026-12-24.pdf'
  );

  assert.equal(getReportMode(['finance_revenue_overview', 'id_card_statistics']), 'combined');
  assert.equal(
    buildCustomReportFilename(['finance_revenue_overview', 'id_card_statistics'], '2026-12-24', 2027),
    'PLSCF_2027_ID_Card_Statistics_and_Finance_Revenue_Overview_2026-12-24.pdf'
  );

  assert.equal(getReportMode(ALL_REPORT_SECTION_IDS), 'complete');
  assert.equal(
    buildCustomReportTitle(ALL_REPORT_SECTION_IDS, 2027),
    'PLSCF-2027 Complete Executive Report'
  );
});

test('PDF generator rejects empty selection', () => {
  const ds = buildFullDataset();
  assert.throws(() =>
    generateCustomReportPdf(ds, { selectedSections: [], triggerDownload: false })
  );
});

test('Example A-E generate valid PDFs containing ONLY selected section headings', async () => {
  const ds = buildFullDataset();

  const scenarios: Array<{
    name: string;
    selected: typeof ALL_REPORT_SECTION_IDS;
    expectedMode: 'single' | 'combined' | 'complete';
  }> = [
    { name: 'Example A: ID Card Only', selected: ['id_card_statistics'], expectedMode: 'single' },
    { name: 'Example B: Finance Only', selected: ['finance_revenue_overview'], expectedMode: 'single' },
    { name: 'Example C: T-Shirt Only', selected: ['tshirt_distribution'], expectedMode: 'single' },
    {
      name: 'Example D: Finance + ID Card',
      selected: ['finance_revenue_overview', 'id_card_statistics'],
      expectedMode: 'combined',
    },
    { name: 'Example E: Complete Report', selected: ALL_REPORT_SECTION_IDS, expectedMode: 'complete' },
  ];

  for (const sc of scenarios) {
    const res = generateCustomReportPdf(ds, {
      selectedSections: sc.selected,
      triggerDownload: false,
      dateStr: '2026-12-24',
    });

    assert.equal(res.reportMode, sc.expectedMode, sc.name);
    assert.ok(res.pageCount >= 1, `${sc.name} must have at least 1 page`);
    assert.ok(res.blob.size > 1000, `${sc.name} blob must be non-trivial`);

    const pdfText = await extractTextFromPdfBlob(res.blob);
    assert.ok(pdfText.startsWith('%PDF-'), `${sc.name} must start with %PDF- header`);

    for (const meta of REPORT_SECTIONS) {
      const isSelected = sc.selected.includes(meta.id);
      if (isSelected) {
        assert.ok(
          res.sectionPages[meta.id] != null && res.sectionPages[meta.id]! >= 1,
          `${sc.name}: missing page mapping for selected section ${meta.id}`
        );
        assert.ok(
          pdfText.includes(meta.title),
          `${sc.name}: expected heading "${meta.title}" in PDF`
        );
      } else {
        assert.equal(
          res.sectionPages[meta.id],
          undefined,
          `${sc.name}: unselected section ${meta.id} must not be mapped`
        );
        assert.ok(
          !pdfText.includes(meta.title),
          `${sc.name}: unselected heading "${meta.title}" leaked into PDF`
        );
      }
    }
  }
});
