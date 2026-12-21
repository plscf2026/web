import {
  FinanceExpenseStatus,
  FinanceOperatingMode,
  FinanceExpenseRecord,
  FinanceHomepagePosition,
} from '../types/centralFinance';
import { HomePageSectionSetting } from '../types';

export const FINANCE_DOCUMENT_TYPE_LABELS: Record<
  string,
  { en: string; bn: string }
> = {
  SHOP_RECEIPT: { en: 'Shop Receipt', bn: 'দোকানের রসিদ' },
  CASH_MEMO: { en: 'Cash Memo', bn: 'ক্যাশ মেমো' },
  OFFICIAL_INVOICE: { en: 'Official Invoice', bn: 'অফিসিয়াল ইনভয়েস' },
  BANK_DEPOSIT_SLIP: { en: 'Bank Deposit Slip', bn: 'ব্যাংক জমা স্লিপ' },
  BANK_TRANSFER_SCREENSHOT: { en: 'Bank Transfer Screenshot', bn: 'ব্যাংক ট্রান্সফার স্ক্রিনশট' },
  BKASH_SCREENSHOT: { en: 'bKash Payment Screenshot', bn: 'বিকাশ পেমেন্ট স্ক্রিনশট' },
  NAGAD_SCREENSHOT: { en: 'Nagad Payment Screenshot', bn: 'নগদ পেমেন্ট স্ক্রিনশট' },
  HANDWRITTEN_VOUCHER: { en: 'Handwritten Voucher', bn: 'হাতে লেখা ভাউচার' },
  PURCHASE_PHOTOGRAPH: { en: 'Purchase Photograph', bn: 'ক্রয়ের ছবি' },
  DELIVERY_NOTE: { en: 'Delivery Note', bn: 'ডেলিভারি নোট' },
  PDF_DOCUMENT: { en: 'PDF Document', bn: 'পিডিএফ ডকুমেন্ট' },
  OTHER_EVIDENCE: { en: 'Other Supporting Evidence', bn: 'অন্যান্য প্রমাণপত্র' },
};

export const FINANCE_STATUS_LABELS: Record<
  FinanceExpenseStatus,
  { en: string; bn: string; badgeClass: string }
> = {
  DRAFT: { en: 'Draft', bn: 'খসড়া', badgeClass: 'bg-slate-100 text-slate-700 border-slate-300' },
  SUBMITTED: { en: 'Submitted', bn: 'জমাকৃত', badgeClass: 'bg-sky-100 text-sky-800 border-sky-300' },
  PENDING_VERIFICATION: {
    en: 'Pending Verification',
    bn: 'যাচাইয়ের অপেক্ষায়',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  VERIFIED: {
    en: 'Verified',
    bn: 'যাচাইকৃত',
    badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-300',
  },
  APPROVED: {
    en: 'Approved',
    bn: 'অনুমোদিত',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  },
  REJECTED: {
    en: 'Rejected',
    bn: 'প্রত্যাখ্যাত',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
  },
  VOIDED: {
    en: 'Voided',
    bn: 'বাতিল',
    badgeClass: 'bg-slate-200 text-slate-700 border-slate-400',
  },
  DELETED: {
    en: 'Deleted',
    bn: 'মুছে ফেলা হয়েছে',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
  },
};

export const ALLOWED_EXPENSE_TRANSITIONS: Record<FinanceExpenseStatus, FinanceExpenseStatus[]> = {
  DRAFT: ['SUBMITTED', 'VOIDED'],
  SUBMITTED: ['PENDING_VERIFICATION', 'REJECTED', 'VOIDED'],
  PENDING_VERIFICATION: ['VERIFIED', 'REJECTED', 'VOIDED'],
  VERIFIED: ['APPROVED', 'REJECTED', 'VOIDED'],
  APPROVED: ['VOIDED'],
  REJECTED: ['DRAFT', 'VOIDED'],
  VOIDED: [],
  DELETED: [],
};

export function canTransitionExpenseStatus(
  fromStatus: FinanceExpenseStatus,
  toStatus: FinanceExpenseStatus
): boolean {
  return (ALLOWED_EXPENSE_TRANSITIONS[fromStatus] || []).includes(toStatus);
}

/**
 * Formats Bangladeshi Taka cleanly in Indian/South Asian grouping (e.g. ৳5,00,000).
 */
export function formatBdtAmount(amount: number | null | undefined, showDecimals = false): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return '৳0';
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const hasFraction = Math.round(abs * 100) % 100 !== 0;
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: showDecimals || hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  });
  return `${sign}৳${formatted}`;
}

/**
 * Resolves Hybrid / Auto Sync / Manual Adjustment formula:
 * - AUTO_SYNC: DB amount
 * - MANUAL_ADJUSTMENT: Approved Additions - Approved Deductions
 * - HYBRID: DB amount + Approved Additions - Approved Deductions
 */
export function resolveModeAmount(
  mode: FinanceOperatingMode,
  dbAmount: number,
  approvedAdditions: number,
  approvedDeductions: number
): number {
  const db = Number(dbAmount) || 0;
  const add = Number(approvedAdditions) || 0;
  const ded = Number(approvedDeductions) || 0;

  if (mode === 'AUTO_SYNC') return db;
  if (mode === 'MANUAL_ADJUSTMENT') return add - ded;
  return db + add - ded;
}

/**
 * Computes Bank and Cash balances independently without double-counting reimbursements.
 */
export function computeBankAndCashBalances(input: {
  openingBankBalance: number;
  bankSettlements: number;
  bankAdjustmentsNet: number;
  bankExpenses: number;
  bankReimbursements: number;
  openingCashBalance: number;
  cashReceived: number;
  cashAdjustmentsNet: number;
  cashExpenses: number;
  cashReimbursements: number;
  personalAdvanceExpenses: number;
  totalReimbursementsPaid: number;
  cashToBankTransfers?: number;
  bankToCashTransfers?: number;
}) {
  const cashToBank = Number(input.cashToBankTransfers) || 0;
  const bankToCash = Number(input.bankToCashTransfers) || 0;

  const availableBankBalance =
    (Number(input.openingBankBalance) || 0) +
    (Number(input.bankSettlements) || 0) +
    cashToBank -
    bankToCash +
    (Number(input.bankAdjustmentsNet) || 0) -
    (Number(input.bankExpenses) || 0) -
    (Number(input.bankReimbursements) || 0);

  const availableCashBalance =
    (Number(input.openingCashBalance) || 0) +
    (Number(input.cashReceived) || 0) +
    bankToCash -
    cashToBank +
    (Number(input.cashAdjustmentsNet) || 0) -
    (Number(input.cashExpenses) || 0) -
    (Number(input.cashReimbursements) || 0);

  const outstandingReimbursements = Math.max(
    0,
    (Number(input.personalAdvanceExpenses) || 0) - (Number(input.totalReimbursementsPaid) || 0)
  );

  return {
    availableBankBalance,
    availableCashBalance,
    totalAvailableBalance: availableBankBalance + availableCashBalance,
    outstandingReimbursements,
  };
}

/**
 * Evaluates Asia/Dhaka (UTC+6) publication schedule window.
 */
export function isWithinAsiaDhakaSchedule(
  startDhaka?: string | null,
  endDhaka?: string | null,
  nowMs: number = Date.now()
): boolean {
  const parseDhakaIso = (raw?: string | null): number | null => {
    if (!raw || !raw.trim()) return null;
    const clean = raw.trim().replace(' ', 'T');
    // Support YYYY-MM-DDTHH:mm or YYYY-MM-DDTHH:mm:ss
    const withSec = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(clean) ? `${clean}:00` : clean;
    const parsed = Date.parse(`${withSec}+06:00`);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const startMs = parseDhakaIso(startDhaka);
  const endMs = parseDhakaIso(endDhaka);

  if (startMs !== null && nowMs < startMs) return false;
  if (endMs !== null && nowMs > endMs) return false;
  return true;
}

/**
 * Computes the CSS Flexbox order for the Homepage Financial Transparency section
 * relative to the actual `HomePage.tsx` section ordering.
 */
export function resolveFinancialHomepageOrder(
  position: FinanceHomepagePosition | undefined,
  homePageSections: HomePageSectionSetting[]
): number {
  const idxOf = (id: string, fallback: number) => {
    const idx = homePageSections.findIndex((s) => s.id === id);
    return idx >= 0 ? idx : fallback;
  };

  switch (position) {
    case 'AFTER_HERO':
      return idxOf('hero', 0) + 0.5;
    case 'BEFORE_REGISTRATION':
    case 'BEFORE_DONATION':
      return idxOf('fees', 5) - 0.5;
    case 'AFTER_REGISTRATION':
    case 'AFTER_DONATION':
      return idxOf('fees', 5) + 0.5;
    case 'BEFORE_GALLERY':
      return idxOf('gallery', 8) - 0.5;
    case 'AFTER_GALLERY':
      return idxOf('gallery', 8) + 0.5;
    case 'BEFORE_FOOTER':
      return homePageSections.length + 1;
    case 'REPLACE_FINANCIALS_SLOT':
    default:
      return idxOf('individualPublicVisibility', idxOf('financials', 6));
  }
}

/**
 * Client-side duplicate similarity helper (mirrors server SQL logic for fast feedback & unit tests).
 */
export function findPossibleDuplicateExpenses(
  candidate: {
    id?: string;
    amount: number;
    expenseDate: string;
    categoryId: string;
    responsibleName: string;
    responsibleMobile: string;
    title: string;
  },
  existing: FinanceExpenseRecord[]
): FinanceExpenseRecord[] {
  const norm = (s?: string | null) => String(s || '').trim().toLowerCase();
  const candTitle = norm(candidate.title);
  const candName = norm(candidate.responsibleName);
  const candMobile = norm(candidate.responsibleMobile).replace(/\D/g, '');

  const tokenize = (str: string) =>
    new Set(str.split(/\s+/).filter((w) => w.length >= 3));
  const candTokens = tokenize(candTitle);

  return existing.filter((exp) => {
    if (candidate.id && exp.id === candidate.id) return false;
    if (exp.status === 'REJECTED' || exp.status === 'VOIDED') return false;
    if (Number(exp.amount) !== Number(candidate.amount)) return false;
    if (exp.expense_date !== candidate.expenseDate) return false;
    if (exp.category_id !== candidate.categoryId) return false;

    const expMobile = norm(exp.responsible_mobile).replace(/\D/g, '');
    const samePerson =
      (candMobile && expMobile && candMobile === expMobile) ||
      (candName && norm(exp.responsible_name) === candName);
    if (!samePerson) return false;

    if (!candTitle) return true;
    const expTitle = norm(exp.title);
    if (expTitle.includes(candTitle.slice(0, 12)) || candTitle.includes(expTitle.slice(0, 12))) {
      return true;
    }

    const expTokens = tokenize(expTitle);
    if (candTokens.size === 0 || expTokens.size === 0) return true;
    let overlap = 0;
    candTokens.forEach((t) => {
      if (expTokens.has(t)) overlap++;
    });
    return overlap / Math.max(candTokens.size, expTokens.size) >= 0.25;
  });
}

/**
 * Validates expense upload files (JPEG, PNG, WebP, PDF up to 10 MB) using magic bytes.
 */
export async function validateFinanceDocumentFile(file: File): Promise<{
  valid: boolean;
  error?: string;
  mimeType: string;
  fileFormat: string;
}> {
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
  if (!file || file.size === 0) {
    return { valid: false, error: 'Selected file is empty.', mimeType: '', fileFormat: '' };
  }
  if (file.size > 10 * 1024 * 1024) {
    return { valid: false, error: 'File exceeds the 10 MB limit.', mimeType: file.type, fileFormat: '' };
  }
  if (!allowed.has(file.type)) {
    return {
      valid: false,
      error: 'Unsupported format. Please upload JPEG, PNG, WebP, or PDF.',
      mimeType: file.type,
      fileFormat: '',
    };
  }

  try {
    const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isWebp =
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF

    if (
      (file.type === 'image/jpeg' && !isJpeg) ||
      (file.type === 'image/png' && !isPng) ||
      (file.type === 'image/webp' && !isWebp) ||
      (file.type === 'application/pdf' && !isPdf)
    ) {
      return {
        valid: false,
        error: 'File content does not match its declared type.',
        mimeType: file.type,
        fileFormat: '',
      };
    }
  } catch {
    return { valid: false, error: 'Unable to inspect file bytes.', mimeType: file.type, fileFormat: '' };
  }

  const formatMap: Record<string, string> = {
    'image/jpeg': 'JPG',
    'image/png': 'PNG',
    'image/webp': 'WEBP',
    'application/pdf': 'PDF',
  };

  return {
    valid: true,
    mimeType: file.type,
    fileFormat: formatMap[file.type] || 'FILE',
  };
}

export interface DressWarehouseInventorySummary {
  totalStudents: number;
  distributedCount: number;
  remainingInventory: number;
}

/**
 * Calculates Dress Distribution warehouse inventory directly from registered students:
 * Total warehouse target equals total registered students, so remaining stock is
 * totalStudents - unique distributed count.
 */
export function calculateDressWarehouseInventory(
  registrations: Array<{ id: string; studentId?: string | null; isTShirtCollected?: boolean }>,
  dressDistributions: Array<{ registrationId: string; status: string }>
): DressWarehouseInventorySummary {
  const totalStudents = registrations.length;
  const distributedRegIds = new Set<string>();

  for (const r of registrations) {
    if (r.isTShirtCollected) {
      distributedRegIds.add(r.id);
      continue;
    }
    const matched = dressDistributions.some(
      (d) =>
        d.status === 'RECEIVED' &&
        (d.registrationId === r.id || (r.studentId && d.registrationId === r.studentId))
    );
    if (matched) {
      distributedRegIds.add(r.id);
    }
  }

  const distributedCount = distributedRegIds.size;
  const remainingInventory = Math.max(0, totalStudents - distributedCount);

  return {
    totalStudents,
    distributedCount,
    remainingInventory,
  };
}

export interface MasterEventLedgerSummary {
  source: 'CENTRAL_FINANCE' | 'TRANSPARENCY_SUMMARY' | 'NONE';
  totalCollection: number;
  registrationCollection: number;
  donationCollection: number;
  availableBankBalance: number | null;
  availableCashBalance: number | null;
  totalAvailableLiquid: number | null;
  pendingSettlement: number | null;
  totalApprovedExpenses: number;
  netFundReserve: number;
  allocatedCategoryBudget: number;
  outstandingReimbursements: number | null;
}

/**
 * Derives authoritative Event Budget & Ledger figures for MasterEventOverview
 * from Central Finance 2027 (Super Admin) or Transparency Summary fallback.
 */
export function deriveMasterEventLedgerSummary(params: {
  centralMetrics?: {
    totalRegistrationCollection: number;
    totalDonationCollection: number;
    availableBankBalance: number;
    availableCashBalance: number;
    pendingSettlement: number;
    totalApprovedExpenses: number;
    outstandingReimbursements: number;
  } | null;
  centralCategories?: Array<{ budgetAllocated?: number; status?: string }>;
  transparencySummary?: {
    total_collected: number;
    total_registration_fees: number;
    total_donations: number;
    total_expenses: number;
    remaining_balance: number;
    categories?: Array<{ budget_allocated?: number }>;
  } | null;
}): MasterEventLedgerSummary {
  const { centralMetrics, centralCategories, transparencySummary } = params;

  if (centralMetrics) {
    const registrationCollection = Number(centralMetrics.totalRegistrationCollection) || 0;
    const donationCollection = Number(centralMetrics.totalDonationCollection) || 0;
    const totalCollection = registrationCollection + donationCollection;
    const availableBankBalance = Number(centralMetrics.availableBankBalance) || 0;
    const availableCashBalance = Number(centralMetrics.availableCashBalance) || 0;
    const pendingSettlement = Number(centralMetrics.pendingSettlement) || 0;
    const totalApprovedExpenses = Number(centralMetrics.totalApprovedExpenses) || 0;
    const allocatedCategoryBudget = (centralCategories || [])
      .filter((c) => !c.status || c.status === 'ACTIVE')
      .reduce((sum, c) => sum + (Number(c.budgetAllocated) || 0), 0);

    return {
      source: 'CENTRAL_FINANCE',
      totalCollection,
      registrationCollection,
      donationCollection,
      availableBankBalance,
      availableCashBalance,
      totalAvailableLiquid: availableBankBalance + availableCashBalance,
      pendingSettlement,
      totalApprovedExpenses,
      netFundReserve: totalCollection - totalApprovedExpenses,
      allocatedCategoryBudget,
      outstandingReimbursements: Number(centralMetrics.outstandingReimbursements) || 0,
    };
  }

  if (transparencySummary) {
    const totalCollection = Number(transparencySummary.total_collected) || 0;
    const totalApprovedExpenses = Number(transparencySummary.total_expenses) || 0;
    const allocatedCategoryBudget = (transparencySummary.categories || []).reduce(
      (sum, c) => sum + (Number(c.budget_allocated) || 0),
      0
    );

    return {
      source: 'TRANSPARENCY_SUMMARY',
      totalCollection,
      registrationCollection: Number(transparencySummary.total_registration_fees) || 0,
      donationCollection: Number(transparencySummary.total_donations) || 0,
      availableBankBalance: null,
      availableCashBalance: null,
      totalAvailableLiquid: Number(transparencySummary.remaining_balance) || 0,
      pendingSettlement: null,
      totalApprovedExpenses,
      netFundReserve: Number(transparencySummary.remaining_balance) || 0,
      allocatedCategoryBudget,
      outstandingReimbursements: null,
    };
  }

  return {
    source: 'NONE',
    totalCollection: 0,
    registrationCollection: 0,
    donationCollection: 0,
    availableBankBalance: null,
    availableCashBalance: null,
    totalAvailableLiquid: null,
    pendingSettlement: null,
    totalApprovedExpenses: 0,
    netFundReserve: 0,
    allocatedCategoryBudget: 0,
    outstandingReimbursements: null,
  };
}

export interface ExpenseDeductionPreview {
  hasExplicitSource: boolean;
  paymentSource: 'CASH' | 'BANK' | 'PERSONAL_ADVANCE' | '';
  sourceLabel: string;
  currentBalance: number;
  effectiveAvailable: number;
  expenseAmount: number;
  remainingBalance: number;
  isSufficient: boolean;
  errorMessage: string | null;
}

/**
 * Computes live Before -> After balance preview & sufficiency guard for a new or
 * edited expense without automatically switching the selected payment source.
 */
export function computeExpenseDeductionPreview(params: {
  availableCashBalance: number;
  availableBankBalance: number;
  paymentSource: 'CASH' | 'BANK' | 'PERSONAL_ADVANCE' | '';
  amount: number;
  editingExpense?: {
    amount: number;
    payment_source: 'CASH' | 'BANK' | 'PERSONAL_ADVANCE';
    status: string;
  } | null;
}): ExpenseDeductionPreview {
  const cashBal = Number(params.availableCashBalance) || 0;
  const bankBal = Number(params.availableBankBalance) || 0;
  const expAmt = Math.max(0, Number(params.amount) || 0);
  const src = params.paymentSource;

  if (!src) {
    return {
      hasExplicitSource: false,
      paymentSource: '',
      sourceLabel: 'Select Payment Source',
      currentBalance: 0,
      effectiveAvailable: 0,
      expenseAmount: expAmt,
      remainingBalance: 0,
      isSufficient: false,
      errorMessage: 'Please select whether to deduct from Available Cash or Available Bank Balance.',
    };
  }

  if (src === 'PERSONAL_ADVANCE') {
    return {
      hasExplicitSource: true,
      paymentSource: 'PERSONAL_ADVANCE',
      sourceLabel: 'Personal Advance (Reimbursement Liability)',
      currentBalance: cashBal + bankBal,
      effectiveAvailable: cashBal + bankBal,
      expenseAmount: expAmt,
      remainingBalance: cashBal + bankBal,
      isSufficient: expAmt > 0,
      errorMessage: expAmt <= 0 ? 'Please enter a valid positive amount.' : null,
    };
  }

  const rawCurrent = src === 'CASH' ? cashBal : bankBal;
  const sourceLabel = src === 'CASH' ? 'Available Cash (Hand Cash)' : 'Available Bank Balance';
  const sameSourceEditCredit =
    params.editingExpense &&
    params.editingExpense.status === 'APPROVED' &&
    params.editingExpense.payment_source === src
      ? Number(params.editingExpense.amount) || 0
      : 0;

  const effectiveAvailable = rawCurrent + sameSourceEditCredit;
  const remainingBalance = effectiveAvailable - expAmt;
  const isSufficient = expAmt > 0 && remainingBalance >= 0;

  return {
    hasExplicitSource: true,
    paymentSource: src,
    sourceLabel,
    currentBalance: effectiveAvailable,
    effectiveAvailable,
    expenseAmount: expAmt,
    remainingBalance,
    isSufficient,
    errorMessage:
      expAmt <= 0
        ? null
        : remainingBalance < 0
        ? `Insufficient ${sourceLabel}. Available: ${formatBdtAmount(effectiveAvailable)}, Required: ${formatBdtAmount(expAmt)}.`
        : null,
  };
}

/**
 * Returns Asia/Dhaka (UTC+6) calendar date ranges for quick presets
 * ('TODAY', 'YESTERDAY', 'LAST_7_DAYS', 'THIS_MONTH', 'ALL').
 */
export function getAsiaDhakaQuickDateRange(
  preset: 'ALL' | 'TODAY' | 'YESTERDAY' | 'LAST_7_DAYS' | 'THIS_MONTH',
  nowMs: number = Date.now()
): { dateFrom: string; dateTo: string } {
  if (preset === 'ALL') return { dateFrom: '', dateTo: '' };

  // Shift UTC ms by +06:00 so UTC getters represent Asia/Dhaka wall-clock date
  const dhakaOffsetMs = 6 * 60 * 60 * 1000;
  const dhakaNow = new Date(nowMs + dhakaOffsetMs);
  const fmt = (d: Date) => {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const todayStr = fmt(dhakaNow);

  if (preset === 'TODAY') {
    return { dateFrom: todayStr, dateTo: todayStr };
  }
  if (preset === 'YESTERDAY') {
    const yest = new Date(dhakaNow.getTime() - 24 * 60 * 60 * 1000);
    const yestStr = fmt(yest);
    return { dateFrom: yestStr, dateTo: yestStr };
  }
  if (preset === 'LAST_7_DAYS') {
    const start = new Date(dhakaNow.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { dateFrom: fmt(start), dateTo: todayStr };
  }
  // THIS_MONTH
  const firstOfMonth = new Date(Date.UTC(dhakaNow.getUTCFullYear(), dhakaNow.getUTCMonth(), 1));
  return { dateFrom: fmt(firstOfMonth), dateTo: todayStr };
}

/**
 * Computes chronological running balances across a full ledger snapshot so filtered/paged views
 * preserve the true ledger running balance at each transaction point.
 */
export function computeChronologicalRunningBalances<
  T extends { id: string; sortDate: string; sortAt?: string; creditAmount: number; debitAmount: number }
>(items: T[]): Array<T & { runningBalance: number }> {
  const sorted = [...items].sort((a, b) => {
    const dCmp = a.sortDate.localeCompare(b.sortDate);
    if (dCmp !== 0) return dCmp;
    const tCmp = String(a.sortAt || '').localeCompare(String(b.sortAt || ''));
    if (tCmp !== 0) return tCmp;
    return a.id.localeCompare(b.id);
  });

  let bal = 0;
  return sorted.map((item) => {
    bal = Math.round((bal + (Number(item.creditAmount) || 0) - (Number(item.debitAmount) || 0)) * 100) / 100;
    return { ...item, runningBalance: bal };
  });
}

export const CATEGORY_ICON_POOL = [
  'Speaker',
  'Utensils',
  'Sparkles',
  'ShieldCheck',
  'Camera',
  'Cpu',
  'Megaphone',
  'Truck',
  'Building2',
  'Coins',
  'BookOpen',
  'Shirt',
  'Trophy',
  'Layers',
  'Briefcase',
  'Package',
  'Palette',
  'Compass',
  'Ticket',
  'Award',
  'HeartPulse',
  'Landmark',
  'Music',
] as const;

export type FinanceCategoryIconName = (typeof CATEGORY_ICON_POOL)[number];

export interface CategoryVisualSpec {
  icon: FinanceCategoryIconName;
  color: string;
}

const CATEGORY_SEMANTIC_RULES: Array<{
  keywords: RegExp;
  icon: FinanceCategoryIconName;
  fallbacks: FinanceCategoryIconName[];
  color: string;
}> = [
  {
    keywords: /stage|cultural|music|sound|audio|মঞ্চ|সাংস্কৃতিক/i,
    icon: 'Speaker',
    fallbacks: ['Music', 'Sparkles'],
    color: '#7C3AED',
  },
  {
    keywords: /food|cater|meal|breakfast|lunch|dinner|খাবার|ক্যাটারিং/i,
    icon: 'Utensils',
    fallbacks: ['Package', 'Coins'],
    color: '#EA580C',
  },
  {
    keywords: /decor|brand|flower|light|সাজসজ্জা|ব্র্যান্ডিং/i,
    icon: 'Sparkles',
    fallbacks: ['Palette', 'Award'],
    color: '#4F46E5',
  },
  {
    keywords: /manage|operat|admin|security|volunteer|ব্যবস্থাপনা|পরিচালনা/i,
    icon: 'ShieldCheck',
    fallbacks: ['Briefcase', 'Layers'],
    color: '#0284C7',
  },
  {
    keywords: /media|doc|photo|video|live|মিডিয়া|ডকুমেন্টেশন/i,
    icon: 'Camera',
    fallbacks: ['BookOpen', 'Ticket'],
    color: '#0D9488',
  },
  {
    keywords: /\bit\b|tech|software|cloud|digital|qr|আইটি|প্রযুক্তি/i,
    icon: 'Cpu',
    fallbacks: ['Compass', 'Layers'],
    color: '#2563EB',
  },
  {
    keywords: /promo|publicit|market|campaign|প্রচার/i,
    icon: 'Megaphone',
    fallbacks: ['Ticket', 'Award'],
    color: '#DB2777',
  },
  {
    keywords: /transport|logistic|vehicle|travel|পরিবহন|লজিস্টিক/i,
    icon: 'Truck',
    fallbacks: ['Package', 'Compass'],
    color: '#D97706',
  },
  {
    keywords: /venue|infra|hall|tent|building|ground|ভেন্যু|অবকাঠামো/i,
    icon: 'Building2',
    fallbacks: ['Landmark', 'Layers'],
    color: '#059669',
  },
  {
    keywords: /print|book|souvenir|publication|magazine|সরণিকা|বই/i,
    icon: 'BookOpen',
    fallbacks: ['Layers', 'Award'],
    color: '#0891B2',
  },
  {
    keywords: /dress|shirt|apparel|kit|uniform|পোশাক|টিশার্ট/i,
    icon: 'Shirt',
    fallbacks: ['Package', 'Ticket'],
    color: '#9333EA',
  },
  {
    keywords: /award|prize|crest|gift|honor|পুরস্কার|সম্মাননা/i,
    icon: 'Trophy',
    fallbacks: ['Award', 'Sparkles'],
    color: '#B45309',
  },
  {
    keywords: /health|medical|aid|doctor|স্বাস্থ্য|চিকিৎসা/i,
    icon: 'HeartPulse',
    fallbacks: ['ShieldCheck', 'Briefcase'],
    color: '#E11D48',
  },
  {
    keywords: /misc|general|other|contingen|বিবিধ/i,
    icon: 'Coins',
    fallbacks: ['Briefcase', 'Package'],
    color: '#64748B',
  },
];

function isValidHexColor(val?: string | null): val is string {
  return Boolean(val && /^#[0-9a-fA-F]{3,8}$/.test(val.trim()));
}

function normalizePoolIcon(icon?: string | null): FinanceCategoryIconName | null {
  if (!icon) return null;
  const trimmed = icon.trim();
  const match = CATEGORY_ICON_POOL.find((item) => item.toLowerCase() === trimmed.toLowerCase());
  return match || null;
}

/**
 * Automatically suggests a relevant, color-coded unique icon for a category name/slug
 * while avoiding collisions with any icons already assigned in `usedIcons`.
 */
export function suggestCategoryVisual(
  input: { nameEn?: string | null; nameBn?: string | null; slug?: string | null; icon?: string | null; color?: string | null },
  usedIcons: Set<string> = new Set()
): CategoryVisualSpec {
  const combined = `${input.slug || ''} ${input.nameEn || ''} ${input.nameBn || ''}`;
  const semanticRule = CATEGORY_SEMANTIC_RULES.find((r) => r.keywords.test(combined));
  const explicitIcon = normalizePoolIcon(input.icon);

  const candidates: FinanceCategoryIconName[] = [];
  if (semanticRule) {
    candidates.push(semanticRule.icon, ...semanticRule.fallbacks);
  }
  if (explicitIcon && explicitIcon !== 'Coins' && !candidates.includes(explicitIcon)) {
    candidates.unshift(explicitIcon);
  }
  for (const fallback of CATEGORY_ICON_POOL) {
    if (!candidates.includes(fallback)) candidates.push(fallback);
  }

  // Prefer relevant semantic icon over generic 'Coins' default; respect custom non-default icons if still unique
  let chosen: FinanceCategoryIconName = candidates[0];
  if (
    explicitIcon &&
    explicitIcon !== 'Coins' &&
    (!semanticRule || explicitIcon === semanticRule.icon) &&
    !usedIcons.has(explicitIcon)
  ) {
    chosen = explicitIcon;
  } else {
    const firstUnused = candidates.find((c) => !usedIcons.has(c));
    chosen = firstUnused || candidates[0];
  }

  const color = isValidHexColor(input.color)
    ? input.color.trim()
    : semanticRule?.color || '#0284C7';

  return { icon: chosen, color };
}

/**
 * Resolves a deterministic map of categoryId -> unique, relevant, color-coded icon + color
 * so every category displays a distinct icon with zero duplicates across all UI views.
 */
export function resolveUniqueCategoryVisuals<
  T extends { id: string; slug?: string | null; nameEn?: string | null; name_en?: string | null; nameBn?: string | null; name_bn?: string | null; icon?: string | null; color?: string | null; sortOrder?: number | null; sort_order?: number | null }
>(categories: T[]): Map<string, CategoryVisualSpec> {
  const sorted = [...categories].sort((a, b) => {
    const orderA = Number(a.sortOrder ?? a.sort_order ?? 999);
    const orderB = Number(b.sortOrder ?? b.sort_order ?? 999);
    if (orderA !== orderB) return orderA - orderB;
    return a.id.localeCompare(b.id);
  });

  const usedIcons = new Set<string>();
  const result = new Map<string, CategoryVisualSpec>();

  for (const cat of sorted) {
    const spec = suggestCategoryVisual(
      {
        nameEn: cat.nameEn ?? cat.name_en,
        nameBn: cat.nameBn ?? cat.name_bn,
        slug: cat.slug,
        icon: cat.icon,
        color: cat.color,
      },
      usedIcons
    );
    usedIcons.add(spec.icon);
    result.set(cat.id, spec);
  }

  return result;
}

/**
 * Exact integer-poisa arithmetic helpers (prevents IEEE-754 float drift on BDT amounts).
 */
export function toPoisa(amount: number | string | null | undefined): number {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPoisa(poisa: number): number {
  return poisa / 100;
}

export function addBdt(a: number | string | null | undefined, b: number | string | null | undefined): number {
  return fromPoisa(toPoisa(a) + toPoisa(b));
}

export function subtractBdt(a: number | string | null | undefined, b: number | string | null | undefined): number {
  return fromPoisa(toPoisa(a) - toPoisa(b));
}

export function sumBdt(values: Array<number | string | null | undefined>): number {
  let total = 0;
  for (const v of values) {
    total += toPoisa(v);
  }
  return fromPoisa(total);
}

/**
 * Consistent exact 2-decimal BDT formatter (e.g. ৳4,04,502.00 / ৳3,39,089.04)
 * for authoritative reconciliation displays.
 */
export function formatBdtExact(amount: number | null | undefined): string {
  return formatBdtAmount(amount, true);
}

export interface RevenueReconciliationInput {
  onlineRegBase: number;
  onlineRegParent: number;
  offlineReg: number;
  onlineDonRegLinked: number;
  onlineDonStandalone: number;
  offlineDon: number;
  otherVerifiedIncome: number;
  gatewayChargesOnRegistrations: number;
  gatewayChargesOnSettlements?: number;
  approvedRegAdditions?: number;
  approvedRegDeductions?: number;
  approvedDonAdditions?: number;
  approvedDonDeductions?: number;
  operatingMode?: FinanceOperatingMode;
  legacyRegPortalTotalPaid: number;
  legacyHandCashRegTotal?: number;
}

export interface RevenueReconciliationResult {
  onlineRegistrationNet: number;
  onlineDonationNet: number;
  grossBeforeGateway: number;
  grossInclGateway: number;
  totalDeductions: number;
  netAdjustments: number;
  netVerifiedRevenue: number;
  differenceFromLegacy: number;
  explainedDifference: number;
  unresolvedDifference: number;
  isFullyReconciled: boolean;
}

/**
 * Pure exact-decimal reconciliation helper verifying Total Revenue against
 * source components and legacy Payment Management scope (SUM(total_paid)).
 * Never hides or forces unresolved differences to zero.
 */
export function computeRevenueReconciliationSummary(
  input: RevenueReconciliationInput
): RevenueReconciliationResult {
  const mode = input.operatingMode || 'HYBRID';
  const onlineRegistrationNet = addBdt(input.onlineRegBase, input.onlineRegParent);
  const onlineDonationNet = addBdt(input.onlineDonRegLinked, input.onlineDonStandalone);

  const regAdd = toPoisa(input.approvedRegAdditions);
  const regDed = toPoisa(input.approvedRegDeductions);
  const donAdd = toPoisa(input.approvedDonAdditions);
  const donDed = toPoisa(input.approvedDonDeductions);
  const adjAddPoisa = regAdd + donAdd;
  const adjDedPoisa = regDed + donDed;

  const dbRegPoisa = toPoisa(onlineRegistrationNet) + toPoisa(input.offlineReg);
  const dbDonPoisa = toPoisa(onlineDonationNet) + toPoisa(input.offlineDon);

  const effRegPoisa =
    mode === 'AUTO_SYNC'
      ? dbRegPoisa
      : mode === 'MANUAL_ADJUSTMENT'
      ? regAdd - regDed
      : dbRegPoisa + regAdd - regDed;

  const effDonPoisa =
    mode === 'AUTO_SYNC'
      ? dbDonPoisa
      : mode === 'MANUAL_ADJUSTMENT'
      ? donAdd - donDed
      : dbDonPoisa + donAdd - donDed;

  const otherPoisa = toPoisa(input.otherVerifiedIncome);
  const gwRegPoisa = toPoisa(input.gatewayChargesOnRegistrations);

  const grossBeforeGatewayPoisa =
    dbRegPoisa + dbDonPoisa + otherPoisa + (mode === 'AUTO_SYNC' ? 0 : adjAddPoisa);
  const grossInclGatewayPoisa = grossBeforeGatewayPoisa + gwRegPoisa;
  const totalDeductionsPoisa = gwRegPoisa + (mode === 'AUTO_SYNC' ? 0 : adjDedPoisa);
  void input.gatewayChargesOnSettlements;

  const netVerifiedRevenuePoisa = effRegPoisa + effDonPoisa + otherPoisa;
  const legacyPoisa = toPoisa(input.legacyRegPortalTotalPaid);
  const diffFromLegacyPoisa = netVerifiedRevenuePoisa - legacyPoisa;

  const modeDiffPoisa = (effRegPoisa - dbRegPoisa) + (effDonPoisa - dbDonPoisa);
  const explainedPoisa =
    toPoisa(input.onlineDonStandalone) +
    toPoisa(input.offlineDon) +
    (toPoisa(input.offlineReg) - toPoisa(input.legacyHandCashRegTotal)) +
    otherPoisa -
    gwRegPoisa +
    modeDiffPoisa;

  const unresolvedPoisa = diffFromLegacyPoisa - explainedPoisa;

  return {
    onlineRegistrationNet,
    onlineDonationNet,
    grossBeforeGateway: fromPoisa(grossBeforeGatewayPoisa),
    grossInclGateway: fromPoisa(grossInclGatewayPoisa),
    totalDeductions: fromPoisa(totalDeductionsPoisa),
    netAdjustments: fromPoisa(adjAddPoisa - adjDedPoisa),
    netVerifiedRevenue: fromPoisa(netVerifiedRevenuePoisa),
    differenceFromLegacy: fromPoisa(diffFromLegacyPoisa),
    explainedDifference: fromPoisa(explainedPoisa),
    unresolvedDifference: fromPoisa(unresolvedPoisa),
    isFullyReconciled: unresolvedPoisa === 0,
  };
}
