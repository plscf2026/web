/**
 * PLSCF-2027 Grand Reunion — Custom PDF Report Builder Types
 * Defines the 8 independent, selectable report modules and their
 * real, non-invented database aggregate shapes.
 */

export type ReportSectionId =
  | 'registration_overview'
  | 'batch_year_registration'
  | 'id_card_statistics'
  | 'tshirt_distribution'
  | 'finance_revenue_overview'
  | 'donation_report'
  | 'expense_report'
  | 'payment_status_report';

export interface ReportSectionMeta {
  id: ReportSectionId;
  order: number;
  title: string;
  shortTitle: string;
  description: string;
  slug: string;
  accentHex: string;
  accentRgb: [number, number, number];
}

export const REPORT_SECTIONS: ReportSectionMeta[] = [
  {
    id: 'registration_overview',
    order: 1,
    title: 'Registration Overview',
    shortTitle: 'Registrations',
    description: 'Total attendees, alumni, current students, guardians, approval status, and demographics.',
    slug: 'Registration_Overview',
    accentHex: '#0284C7',
    accentRgb: [2, 132, 199],
  },
  {
    id: 'batch_year_registration',
    order: 2,
    title: 'Batch-wise & Year-wise Registration',
    shortTitle: 'Batches & Years',
    description: 'Distribution across passing years, alumni batches, and current student classes.',
    slug: 'Batch_Year_Registration',
    accentHex: '#4F46E5',
    accentRgb: [79, 70, 229],
  },
  {
    id: 'id_card_statistics',
    order: 3,
    title: 'ID Card Statistics',
    shortTitle: 'ID Cards',
    description: 'Required, generated, pending, flagged cards, download logs, and category breakdown.',
    slug: 'ID_Card_Statistics',
    accentHex: '#0D9488',
    accentRgb: [13, 148, 136],
  },
  {
    id: 'tshirt_distribution',
    order: 4,
    title: 'T-Shirt Distribution',
    shortTitle: 'T-Shirts',
    description: 'Total quantities, size-wise stock counts, category splits, and distribution status.',
    slug: 'TShirt_Distribution',
    accentHex: '#9333EA',
    accentRgb: [147, 51, 234],
  },
  {
    id: 'finance_revenue_overview',
    order: 5,
    title: 'Finance & Revenue Overview',
    shortTitle: 'Finance Overview',
    description: 'Registration income, donation income, confirmed collection, expenses, and balance.',
    slug: 'Finance_Revenue_Overview',
    accentHex: '#059669',
    accentRgb: [5, 150, 105],
  },
  {
    id: 'donation_report',
    order: 6,
    title: 'Donation Report',
    shortTitle: 'Donations',
    description: 'Confirmed patron donations, purposes, payment methods, and transaction ledger.',
    slug: 'Donation_Report',
    accentHex: '#E11D48',
    accentRgb: [225, 29, 72],
  },
  {
    id: 'expense_report',
    order: 7,
    title: 'Expense Report',
    shortTitle: 'Expenses',
    description: 'Approved expenses, category spend, payment sources, receipt status, and vouchers.',
    slug: 'Expense_Report',
    accentHex: '#D97706',
    accentRgb: [217, 119, 6],
  },
  {
    id: 'payment_status_report',
    order: 8,
    title: 'Payment Status Report',
    shortTitle: 'Payment Status',
    description: 'Paid vs pending/failed/refunded breakdowns, gateways, and verification status.',
    slug: 'Payment_Status_Report',
    accentHex: '#0F172A',
    accentRgb: [15, 23, 42],
  },
];

export const ALL_REPORT_SECTION_IDS: ReportSectionId[] = REPORT_SECTIONS.map((s) => s.id);

export type DataSourceLabel =
  | 'Supabase Live'
  | 'Central Finance Ledger'
  | 'Transparency Summary'
  | 'Partial / Mixed'
  | 'Unavailable';

export interface LabelValueCount {
  label: string;
  count: number;
  amount?: number;
  percent?: number;
}

export interface RegistrationOverviewData {
  totalAttendees: number; // totalStudents + confirmedGuardians
  totalStudents: number;
  formerStudents: number;
  currentStudents: number;
  confirmedGuardians: number;
  totalGuardianRows: number;
  paidStudents: number;
  pendingStudents: number;
  failedStudents: number;
  refundedStudents: number;
  approvalApproved: number;
  approvalPending: number;
  approvalRejected: number;
  registrationChannels: LabelValueCount[];
  genderBreakdown: LabelValueCount[];
  bloodGroupBreakdown: LabelValueCount[];
  batchesRepresented: number;
}

export interface BatchYearRow {
  groupKey: string;
  categoryType: 'Alumni' | 'Current Student' | 'Other';
  totalCount: number;
  paidCount: number;
  pendingCount: number;
  formerCount: number;
  currentCount: number;
  sharePercent: number;
  paidAmount: number;
}

export interface BatchYearRegistrationData {
  totalStudents: number;
  totalGroups: number;
  alumniGroups: number;
  currentGroups: number;
  rows: BatchYearRow[];
}

export interface IdCardCategoryBreakdown {
  category: string;
  required: number;
  generated: number;
  pending: number;
  flagged: number;
  printedTracked: boolean;
}

export interface IdCardStatisticsData {
  studentRequired: number;
  guardianPassesRequired: number;
  totalRequired: number;
  generated: number; // GENERATED + REGENERATED
  regenerated: number;
  pending: number; // ELIGIBLE or paid student with no card row yet
  flaggedReview: number;
  printedTracked: false; // Schema has no printed/print_status column
  printedCount: null;
  printedNote: string;
  downloadLogsCount: number | null;
  totalCardsDownloaded: number | null;
  categoryBreakdown: IdCardCategoryBreakdown[];
  statusBreakdown: LabelValueCount[];
  photoReadyCount: number;
  missingPhotoCount: number;
}

export interface TShirtSizeRow {
  size: string;
  total: number;
  paidCount: number;
  alumniCount: number;
  currentCount: number;
  collectedCount: number;
  pendingCount: number;
}

export interface TShirtDistributionData {
  totalQuantity: number; // All registered students with recorded size (or all students)
  totalPaidQuantity: number;
  totalCollected: number;
  totalRemaining: number;
  returnedRecords: number;
  distributionTracked: boolean;
  guardianNote: string;
  sizes: TShirtSizeRow[];
  categoryBreakdown: Array<{
    category: string;
    total: number;
    collected: number;
    remaining: number;
  }>;
  hasUnspecifiedSize: boolean;
  unspecifiedSizeCount: number;
}

export interface FinanceRevenueOverviewData {
  source: 'CENTRAL_FINANCE' | 'TRANSPARENCY_SUMMARY' | 'DIRECT_RECORDS' | 'UNAVAILABLE';
  sourceLabel: string;
  registrationIncome: number;
  donationIncome: number;
  totalConfirmedCollection: number;
  totalApprovedExpenses: number;
  availableBalance: number;
  availableBankBalance: number | null;
  availableCashBalance: number | null;
  pendingSettlement: number | null;
  outstandingReimbursements: number | null;
  gatewayCharges: number | null;
  totalBankSettlement: number | null;
  cashRegistrationIncome: number | null;
  gatewayRegistrationIncome: number | null;
  cashDonationIncome: number | null;
  gatewayDonationIncome: number | null;
  categoryBudgetAllocated: number | null;
  monthlyExpenses: Array<{ month: string; amount: number; count: number }>;
  notes: string[];
}

export interface DonationTransactionRow {
  id: string;
  donorName: string;
  purpose: string;
  paymentMethod: string;
  amount: number;
  date: string;
  status: string;
  reference: string;
  isAnonymous: boolean;
}

export interface DonationReportData {
  totalRecords: number;
  confirmedCount: number;
  confirmedAmount: number;
  pendingCount: number;
  pendingAmount: number;
  failedCount: number;
  failedAmount: number;
  refundedCount: number;
  refundedAmount: number;
  averageConfirmedDonation: number;
  anonymousCount: number;
  byPurpose: LabelValueCount[];
  byPaymentMethod: LabelValueCount[];
  topTransactions: DonationTransactionRow[];
  recentConfirmedTransactions: DonationTransactionRow[];
  tableSource: string;
}

export interface ExpenseCategoryRow {
  categoryName: string;
  status: string;
  budgetAllocated: number;
  approvedSpent: number;
  adjustmentsNet: number;
  finalSpent: number;
  txCount: number;
}

export interface ExpenseTransactionRow {
  code: string;
  date: string;
  title: string;
  category: string;
  vendor: string;
  responsiblePerson: string;
  paymentSource: string;
  paymentMethod: string;
  amount: number;
  status: string;
  receiptStatus: 'Has Receipt' | 'Missing Receipt' | 'Not Recorded';
}

export interface ExpenseReportData {
  source: 'CENTRAL_FINANCE' | 'TRANSPARENCY_SUMMARY' | 'UNAVAILABLE';
  sourceLabel: string;
  totalRecords: number;
  approvedCount: number;
  approvedAmount: number;
  pendingCount: number;
  pendingAmount: number;
  rejectedOrVoidedCount: number;
  missingReceiptCount: number;
  missingReceiptAmount: number;
  hasReceiptCount: number;
  statusBreakdown: LabelValueCount[];
  paymentSourceBreakdown: LabelValueCount[];
  categoryBreakdown: ExpenseCategoryRow[];
  recentTransactions: ExpenseTransactionRow[];
  truncatedNote?: string;
}

export interface PaymentStatusReportData {
  totalRegistrations: number;
  statusBreakdown: LabelValueCount[];
  paidStudentAmount: number;
  registrationFeePaidAmount: number;
  parentFeePaidAmount: number;
  regLinkedDonationPaidAmount: number;
  paidWithDonationCount: number;
  paymentMethods: LabelValueCount[];
  approvalBreakdown: LabelValueCount[];
  manualVsOnline: LabelValueCount[];
  guardianTotalRows: number;
  guardianPaidCount: number;
  guardianPendingCount: number;
  guardianOtherCount: number;
  guardianPaidAmount: number;
  donationStatusBreakdown: LabelValueCount[];
  topBatchesByRevenue: Array<{ batch: string; paidCount: number; amount: number }>;
}

export interface CustomReportDataset {
  eventYear: number;
  generatedAtIso: string;
  generatedAtDhaka: string;
  generatedBy: string;
  dataSources: Partial<Record<ReportSectionId, string>>;
  warnings: string[];
  registrationOverview?: RegistrationOverviewData;
  batchYearRegistration?: BatchYearRegistrationData;
  idCardStatistics?: IdCardStatisticsData;
  tshirtDistribution?: TShirtDistributionData;
  financeRevenueOverview?: FinanceRevenueOverviewData;
  donationReport?: DonationReportData;
  expenseReport?: ExpenseReportData;
  paymentStatusReport?: PaymentStatusReportData;
}

export interface GeneratedCustomReportPdf {
  blob: Blob;
  filename: string;
  reportTitle: string;
  reportMode: 'single' | 'combined' | 'complete';
  selectedSections: ReportSectionId[];
  pageCount: number;
  sectionPages: Partial<Record<ReportSectionId, number>>;
}
