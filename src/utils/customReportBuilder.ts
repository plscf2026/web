/**
 * PLSCF-2027 Grand Reunion — Custom PDF Report Pure Aggregation Engine
 *
 * Guarantees:
 * - Zero invented numbers, statuses, or placeholder estimates.
 * - Reuses existing domain helpers (`getRegistrationYearGroupKey`, `isConfirmedGuardianBooking`,
 *   `isPaidRegistrationWithDonation`, `buildLinkedDonationByRegId`, `addBdt`/`sumBdt`).
 * - Deduplicates records by ID across all sections.
 * - Safe for Node.js unit tests (zero browser or Supabase imports).
 */

import {
  DonationRecord,
  DressDistributionRecord,
  RegistrationRecord,
  getPortalConfigByRole,
  normalizePortalRole,
} from '../types';
import {
  FinanceAdminDashboardSnapshot,
  FinanceExpenseRecord,
} from '../types/centralFinance';
import { IdCardDownloadLog, StudentIdCardRecord } from '../types/idcard';
import { FinancialTransparencySummary } from '../services/financialService';
import {
  buildLinkedDonationByRegId,
  getDhakaDateString,
  getRegistrationYearGroupKey,
  isPaidRegistrationWithDonation,
} from './eventRules';
import {
  GuardianBookingRecord,
  isConfirmedGuardianBooking,
} from './guardianBookingsView';
import { addBdt, sumBdt } from './centralFinanceRules';
import {
  ALL_REPORT_SECTION_IDS,
  BatchYearRegistrationData,
  BatchYearRow,
  DonationReportData,
  DonationTransactionRow,
  ExpenseCategoryRow,
  ExpenseReportData,
  ExpenseTransactionRow,
  FinanceRevenueOverviewData,
  IdCardStatisticsData,
  LabelValueCount,
  PaymentStatusReportData,
  REPORT_SECTIONS,
  RegistrationOverviewData,
  ReportSectionId,
  ReportSectionMeta,
  TShirtDistributionData,
  TShirtSizeRow,
} from '../types/customReport';

const TSHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] as const;

/**
 * RBAC check aligned with existing portal configuration (`reports` tab).
 */
export function canExportCustomReport(role?: string | null): boolean {
  if (!role || typeof role !== 'string') return false;
  const normalized = normalizePortalRole(role);
  if (!normalized) return false;
  const config = getPortalConfigByRole(normalized);
  return Boolean(config?.allowedTabs?.includes('reports'));
}

export function getOrderedSelectedSections(selected: ReportSectionId[]): ReportSectionMeta[] {
  const set = new Set(selected);
  return REPORT_SECTIONS.filter((meta) => set.has(meta.id));
}

export function getReportMode(selected: ReportSectionId[]): 'single' | 'combined' | 'complete' {
  const unique = getOrderedSelectedSections(selected);
  if (unique.length >= ALL_REPORT_SECTION_IDS.length) return 'complete';
  if (unique.length === 1) return 'single';
  return 'combined';
}

export function buildCustomReportTitle(selected: ReportSectionId[], eventYear: number = 2027): string {
  const ordered = getOrderedSelectedSections(selected);
  if (ordered.length === 0) return `PLSCF-${eventYear} Custom Report`;
  if (ordered.length === 1) return `PLSCF-${eventYear} ${ordered[0].title}`;
  if (ordered.length >= ALL_REPORT_SECTION_IDS.length) {
    return `PLSCF-${eventYear} Complete Executive Report`;
  }
  if (ordered.length === 2) {
    return `PLSCF-${eventYear} ${ordered[0].shortTitle} & ${ordered[1].shortTitle} Report`;
  }
  return `PLSCF-${eventYear} Custom Report (${ordered.length} Sections)`;
}

export function buildCustomReportFilename(
  selected: ReportSectionId[],
  dateStr?: string,
  eventYear: number = 2027
): string {
  const ordered = getOrderedSelectedSections(selected);
  const datePart = dateStr || getDhakaDateString();
  if (ordered.length === 0) return `PLSCF_${eventYear}_Custom_Report_${datePart}.pdf`;
  if (ordered.length === 1) {
    return `PLSCF_${eventYear}_${ordered[0].slug}_${datePart}.pdf`;
  }
  if (ordered.length >= ALL_REPORT_SECTION_IDS.length) {
    return `PLSCF_${eventYear}_Complete_Executive_Report_${datePart}.pdf`;
  }
  if (ordered.length === 2) {
    return `PLSCF_${eventYear}_${ordered[0].slug}_and_${ordered[1].slug}_${datePart}.pdf`;
  }
  return `PLSCF_${eventYear}_Custom_Report_${ordered.length}_Sections_${datePart}.pdf`;
}

export function deduplicateById<T extends { id?: string | null }>(rows: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const row of rows || []) {
    if (!row) continue;
    const key = String(row.id || '').trim();
    if (!key) continue;
    const norm = key.toUpperCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    result.push(row);
  }
  return result;
}

function normalizePaymentStatus(raw?: string | null): 'paid' | 'pending' | 'failed' | 'refunded' | 'other' {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'paid' || v === 'completed' || v === 'verified' || v === 'success') return 'paid';
  if (v === 'pending' || v === 'processing' || v === 'initiated') return 'pending';
  if (v === 'failed' || v === 'cancelled' || v === 'canceled') return 'failed';
  if (v === 'refunded') return 'refunded';
  return 'other';
}

function formatMethodLabel(raw?: string | null): string {
  const m = String(raw || '').trim().toLowerCase();
  if (!m) return 'Unspecified';
  const map: Record<string, string> = {
    paystation: 'PayStation',
    bkash: 'bKash',
    nagad: 'Nagad',
    rocket: 'Rocket',
    upay: 'Upay',
    card: 'Card',
    amex: 'Amex',
    bank: 'Bank Transfer',
    bank_transfer: 'Bank Transfer',
    cash: 'Cash',
    personal_advance: 'Personal Advance',
    cheque: 'Cheque',
    other: 'Other',
  };
  return map[m] || m.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function addPercent(items: LabelValueCount[], total: number): LabelValueCount[] {
  if (total <= 0) return items.map((i) => ({ ...i, percent: 0 }));
  return items.map((i) => ({
    ...i,
    percent: Number(((i.count / total) * 100).toFixed(1)),
  }));
}

function mapToSortedLabelCounts(
  counts: Map<string, { count: number; amount?: number }>,
  totalForPercent: number
): LabelValueCount[] {
  const rows: LabelValueCount[] = Array.from(counts.entries())
    .map(([label, val]) => ({
      label,
      count: val.count,
      ...(val.amount !== undefined ? { amount: val.amount } : {}),
    }))
    .sort((a, b) => {
      if ((b.amount ?? 0) !== (a.amount ?? 0)) return (b.amount ?? 0) - (a.amount ?? 0);
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    });
  return addPercent(rows, totalForPercent);
}

// ==========================================
// 1. REGISTRATION OVERVIEW
// ==========================================
export function aggregateRegistrationOverview(
  rawRegistrations: RegistrationRecord[],
  rawGuardians: GuardianBookingRecord[],
  eventYear: number = 2027
): RegistrationOverviewData {
  const regs = deduplicateById(rawRegistrations);
  const guardians = deduplicateById(rawGuardians).filter(
    (g) => Number(g.year ?? eventYear) === eventYear
  );

  let formerStudents = 0;
  let currentStudents = 0;
  let paidStudents = 0;
  let pendingStudents = 0;
  let failedStudents = 0;
  let refundedStudents = 0;
  let approvalApproved = 0;
  let approvalPending = 0;
  let approvalRejected = 0;

  const channelMap = new Map<string, { count: number }>();
  const genderMap = new Map<string, { count: number }>();
  const bloodMap = new Map<string, { count: number }>();
  const batchSet = new Set<string>();

  for (const r of regs) {
    if (r.category === 'current') currentStudents++;
    else formerStudents++;

    const pay = normalizePaymentStatus(r.paymentStatus);
    if (pay === 'paid') paidStudents++;
    else if (pay === 'pending') pendingStudents++;
    else if (pay === 'failed') failedStudents++;
    else if (pay === 'refunded') refundedStudents++;

    const appr = String(r.registrationApprovalStatus || 'approved').trim().toLowerCase();
    if (appr === 'pending') approvalPending++;
    else if (appr === 'rejected') approvalRejected++;
    else approvalApproved++;

    const channel =
      r.registrationType === 'manual_venue'
        ? 'Venue Desk (Manual)'
        : r.registrationType === 'manual_admin'
        ? 'Admin Manual'
        : r.isManualRegistration
        ? 'Manual Entry'
        : 'Online Portal';
    channelMap.set(channel, { count: (channelMap.get(channel)?.count || 0) + 1 });

    const genderRaw = String(r.gender || '').trim().toLowerCase();
    const genderLabel =
      genderRaw === 'male' ? 'Male' : genderRaw === 'female' ? 'Female' : 'Not Specified';
    genderMap.set(genderLabel, { count: (genderMap.get(genderLabel)?.count || 0) + 1 });

    const bloodRaw = String(r.bloodGroup || '').trim().toUpperCase();
    if (bloodRaw) {
      bloodMap.set(bloodRaw, { count: (bloodMap.get(bloodRaw)?.count || 0) + 1 });
    }

    batchSet.add(getRegistrationYearGroupKey(r));
  }

  const confirmedGuardians = guardians.filter((g) => isConfirmedGuardianBooking(g, eventYear)).length;

  return {
    totalAttendees: regs.length + confirmedGuardians,
    totalStudents: regs.length,
    formerStudents,
    currentStudents,
    confirmedGuardians,
    totalGuardianRows: guardians.length,
    paidStudents,
    pendingStudents,
    failedStudents,
    refundedStudents,
    approvalApproved,
    approvalPending,
    approvalRejected,
    registrationChannels: mapToSortedLabelCounts(channelMap, regs.length),
    genderBreakdown: mapToSortedLabelCounts(genderMap, regs.length),
    bloodGroupBreakdown: mapToSortedLabelCounts(bloodMap, regs.length),
    batchesRepresented: batchSet.size,
  };
}

// ==========================================
// 2. BATCH-WISE & YEAR-WISE REGISTRATION
// ==========================================
export function aggregateBatchYearRegistration(
  rawRegistrations: RegistrationRecord[]
): BatchYearRegistrationData {
  const regs = deduplicateById(rawRegistrations);
  const map = new Map<
    string,
    { total: number; paid: number; pending: number; former: number; current: number; paidAmount: number }
  >();

  for (const r of regs) {
    const key = getRegistrationYearGroupKey(r);
    const cur = map.get(key) || {
      total: 0,
      paid: 0,
      pending: 0,
      former: 0,
      current: 0,
      paidAmount: 0,
    };
    cur.total++;
    if (r.category === 'current') cur.current++;
    else cur.former++;

    const pay = normalizePaymentStatus(r.paymentStatus);
    if (pay === 'paid') {
      cur.paid++;
      cur.paidAmount = addBdt(cur.paidAmount, Number(r.totalPaid || 0));
    } else if (pay === 'pending') {
      cur.pending++;
    }
    map.set(key, cur);
  }

  let alumniGroups = 0;
  let currentGroups = 0;

  const rows: BatchYearRow[] = Array.from(map.entries())
    .map(([groupKey, v]) => {
      const categoryType: BatchYearRow['categoryType'] = groupKey.startsWith('Current (')
        ? 'Current Student'
        : groupKey === 'Other'
        ? 'Other'
        : 'Alumni';
      if (categoryType === 'Alumni') alumniGroups++;
      else if (categoryType === 'Current Student') currentGroups++;

      return {
        groupKey,
        categoryType,
        totalCount: v.total,
        paidCount: v.paid,
        pendingCount: v.pending,
        formerCount: v.former,
        currentCount: v.current,
        sharePercent: regs.length > 0 ? Number(((v.total / regs.length) * 100).toFixed(1)) : 0,
        paidAmount: v.paidAmount,
      };
    })
    .sort((a, b) => {
      if (b.totalCount !== a.totalCount) return b.totalCount - a.totalCount;
      return a.groupKey.localeCompare(b.groupKey, 'en', { numeric: true, sensitivity: 'base' });
    });

  return {
    totalStudents: regs.length,
    totalGroups: rows.length,
    alumniGroups,
    currentGroups,
    rows,
  };
}

// ==========================================
// 3. ID CARD STATISTICS
// ==========================================
export function aggregateIdCardStatistics(
  rawRegistrations: RegistrationRecord[],
  rawGuardians: GuardianBookingRecord[],
  rawIdCards: StudentIdCardRecord[],
  rawDownloadLogs: IdCardDownloadLog[] | null,
  eventYear: number = 2027
): IdCardStatisticsData {
  const regs = deduplicateById(rawRegistrations);
  const guardians = deduplicateById(rawGuardians).filter((g) =>
    isConfirmedGuardianBooking(g, eventYear)
  );

  // Deduplicate student_id_cards by registrationId (most recent/higher version wins)
  const cardByRegId = new Map<string, StudentIdCardRecord>();
  for (const c of rawIdCards || []) {
    if (!c || !c.registrationId) continue;
    const key = c.registrationId.trim().toUpperCase();
    const existing = cardByRegId.get(key);
    if (!existing || Number(c.version || 1) >= Number(existing.version || 1)) {
      cardByRegId.set(key, c);
    }
  }

  // Only paid students (and non-rejected approvals) require an official reunion ID card
  const eligibleStudents = regs.filter((r) => {
    const pay = normalizePaymentStatus(r.paymentStatus);
    const appr = String(r.registrationApprovalStatus || 'approved').trim().toLowerCase();
    return pay === 'paid' && appr !== 'rejected' && appr !== 'pending';
  });

  let generated = 0;
  let regenerated = 0;
  let pending = 0;
  let flaggedReview = 0;
  let photoReadyCount = 0;
  let missingPhotoCount = 0;

  const alumni = { required: 0, generated: 0, pending: 0, flagged: 0 };
  const current = { required: 0, generated: 0, pending: 0, flagged: 0 };

  for (const r of eligibleStudents) {
    const regKey = r.id.trim().toUpperCase();
    const card = cardByRegId.get(regKey);
    const bucket = r.category === 'current' ? current : alumni;
    bucket.required++;

    const hasPhoto = Boolean(
      card?.hasPhoto ||
        (r.photoUrl &&
          r.photoUrl.trim() &&
          !r.photoUrl.includes('via.placeholder.com') &&
          !r.photoUrl.includes('images.unsplash.com'))
    );
    if (hasPhoto) photoReadyCount++;
    else missingPhotoCount++;

    if (!card) {
      pending++;
      bucket.pending++;
      continue;
    }

    if (card.cardStatus === 'GENERATED') {
      generated++;
      bucket.generated++;
    } else if (card.cardStatus === 'REGENERATED') {
      generated++;
      regenerated++;
      bucket.generated++;
    } else if (card.cardStatus === 'FLAGGED_REVIEW') {
      flaggedReview++;
      bucket.flagged++;
    } else {
      pending++;
      bucket.pending++;
    }
  }

  const guardianPassesRequired = guardians.length;
  const guardianWithSerial = guardians.filter(
    (g) => g.card_serial_number != null && Number(g.card_serial_number) > 0
  ).length;
  const guardianPending = Math.max(0, guardianPassesRequired - guardianWithSerial);

  const studentRequired = eligibleStudents.length;
  const totalRequired = studentRequired + guardianPassesRequired;

  const statusBreakdown = addPercent(
    [
      { label: 'Generated (Ready)', count: generated - regenerated },
      { label: 'Regenerated', count: regenerated },
      { label: 'Pending Generation', count: pending },
      { label: 'Flagged for Review', count: flaggedReview },
    ].filter((item) => item.count > 0 || item.label === 'Generated (Ready)' || item.label === 'Pending Generation'),
    studentRequired
  );

  const downloadLogsCount = Array.isArray(rawDownloadLogs) ? rawDownloadLogs.length : null;
  const totalCardsDownloaded = Array.isArray(rawDownloadLogs)
    ? rawDownloadLogs.reduce((sum, l) => sum + (l.status === 'SUCCESS' ? Number(l.cardCount || 0) : 0), 0)
    : null;

  return {
    studentRequired,
    guardianPassesRequired,
    totalRequired,
    generated,
    regenerated,
    pending,
    flaggedReview,
    printedTracked: false,
    printedCount: null,
    printedNote: 'Physical print status is not tracked in the database schema.',
    downloadLogsCount,
    totalCardsDownloaded,
    categoryBreakdown: [
      {
        category: 'Alumni (Former Students)',
        required: alumni.required,
        generated: alumni.generated,
        pending: alumni.pending,
        flagged: alumni.flagged,
        printedTracked: false,
      },
      {
        category: 'Current Students',
        required: current.required,
        generated: current.generated,
        pending: current.pending,
        flagged: current.flagged,
        printedTracked: false,
      },
      {
        category: 'Guardians (Pass Serial Issued)',
        required: guardianPassesRequired,
        generated: guardianWithSerial,
        pending: guardianPending,
        flagged: 0,
        printedTracked: false,
      },
    ],
    statusBreakdown,
    photoReadyCount,
    missingPhotoCount,
  };
}

// ==========================================
// 4. T-SHIRT DISTRIBUTION
// ==========================================
export function aggregateTShirtDistribution(
  rawRegistrations: RegistrationRecord[],
  rawDressDistributions: DressDistributionRecord[]
): TShirtDistributionData {
  const regs = deduplicateById(rawRegistrations);
  const dressList = rawDressDistributions || [];

  // Map latest active RECEIVED record per registrationId
  const receivedRegIds = new Set<string>();
  let returnedRecords = 0;

  for (const d of dressList) {
    if (!d) continue;
    const status = String(d.status || '').toUpperCase();
    if (status === 'RECEIVED' && d.registrationId) {
      receivedRegIds.add(d.registrationId.trim().toUpperCase());
    } else if (status === 'RETURNED') {
      returnedRecords++;
    }
  }

  const sizeMap = new Map<string, TShirtSizeRow>();
  for (const sz of TSHIRT_SIZES) {
    sizeMap.set(sz, {
      size: sz,
      total: 0,
      paidCount: 0,
      alumniCount: 0,
      currentCount: 0,
      collectedCount: 0,
      pendingCount: 0,
    });
  }

  let unspecifiedSizeCount = 0;
  let totalPaidQuantity = 0;
  let totalCollected = 0;
  let alumniTotal = 0;
  let alumniCollected = 0;
  let currentTotal = 0;
  let currentCollected = 0;

  for (const r of regs) {
    const rawSize = String(r.tShirtSize || '').trim().toUpperCase();
    const isCollected = Boolean(
      r.isTShirtCollected ||
        receivedRegIds.has(r.id.trim().toUpperCase()) ||
        (r.studentId && receivedRegIds.has(r.studentId.trim().toUpperCase()))
    );
    const isPaid = normalizePaymentStatus(r.paymentStatus) === 'paid';
    const isCurrent = r.category === 'current';

    if (isPaid) totalPaidQuantity++;
    if (isCollected) totalCollected++;

    if (isCurrent) {
      currentTotal++;
      if (isCollected) currentCollected++;
    } else {
      alumniTotal++;
      if (isCollected) alumniCollected++;
    }

    let bucket = sizeMap.get(rawSize);
    if (!bucket) {
      unspecifiedSizeCount++;
      const label = 'Unspecified';
      bucket = sizeMap.get(label) || {
        size: label,
        total: 0,
        paidCount: 0,
        alumniCount: 0,
        currentCount: 0,
        collectedCount: 0,
        pendingCount: 0,
      };
      sizeMap.set(label, bucket);
    }

    bucket.total++;
    if (isPaid) bucket.paidCount++;
    if (isCurrent) bucket.currentCount++;
    else bucket.alumniCount++;
    if (isCollected) bucket.collectedCount++;
    else bucket.pendingCount++;
  }

  const orderedSizes: TShirtSizeRow[] = [
    ...TSHIRT_SIZES.map((sz) => sizeMap.get(sz)!),
    ...(unspecifiedSizeCount > 0 ? [sizeMap.get('Unspecified')!] : []),
  ];

  const totalQuantity = regs.length;
  const totalRemaining = Math.max(0, totalQuantity - totalCollected);

  return {
    totalQuantity,
    totalPaidQuantity,
    totalCollected,
    totalRemaining,
    returnedRecords,
    distributionTracked: true,
    guardianNote: 'Guardian registrations do not include T-shirt sizes in the database.',
    sizes: orderedSizes,
    categoryBreakdown: [
      {
        category: 'Alumni (Former Students)',
        total: alumniTotal,
        collected: alumniCollected,
        remaining: Math.max(0, alumniTotal - alumniCollected),
      },
      {
        category: 'Current Students',
        total: currentTotal,
        collected: currentCollected,
        remaining: Math.max(0, currentTotal - currentCollected),
      },
    ],
    hasUnspecifiedSize: unspecifiedSizeCount > 0,
    unspecifiedSizeCount,
  };
}

// ==========================================
// 5. FINANCE & REVENUE OVERVIEW
// ==========================================
export function aggregateFinanceRevenueOverview(params: {
  centralSnapshot?: FinanceAdminDashboardSnapshot | null;
  transparencySummary?: FinancialTransparencySummary | null;
  registrations?: RegistrationRecord[];
  donations?: DonationRecord[];
  eventYear?: number;
}): FinanceRevenueOverviewData {
  const { centralSnapshot, transparencySummary, registrations = [], donations = [] } = params;

  if (centralSnapshot?.metrics) {
    const m = centralSnapshot.metrics;
    const registrationIncome = Number(m.totalRegistrationCollection) || 0;
    const donationIncome = Number(m.totalDonationCollection) || 0;
    const totalConfirmedCollection = addBdt(registrationIncome, donationIncome);
    const totalApprovedExpenses = Number(m.totalApprovedExpenses) || 0;
    const availableBankBalance = Number(m.availableBankBalance) || 0;
    const availableCashBalance = Number(m.availableCashBalance) || 0;
    const availableBalance =
      m.totalAvailableBalance != null
        ? Number(m.totalAvailableBalance)
        : addBdt(availableBankBalance, availableCashBalance);
    const categoryBudgetAllocated = (centralSnapshot.categories || [])
      .filter((c) => !c.status || c.status === 'ACTIVE')
      .reduce((sum, c) => addBdt(sum, Number(c.budgetAllocated || 0)), 0);

    return {
      source: 'CENTRAL_FINANCE',
      sourceLabel: 'Central Finance Ledger',
      registrationIncome,
      donationIncome,
      totalConfirmedCollection,
      totalApprovedExpenses,
      availableBalance,
      availableBankBalance,
      availableCashBalance,
      pendingSettlement: m.pendingSettlement != null ? Number(m.pendingSettlement) : null,
      outstandingReimbursements:
        m.outstandingReimbursements != null ? Number(m.outstandingReimbursements) : null,
      gatewayCharges: m.gatewayCharges != null ? Number(m.gatewayCharges) : null,
      totalBankSettlement: m.totalBankSettlement != null ? Number(m.totalBankSettlement) : null,
      cashRegistrationIncome:
        m.cashRegistrationCollection != null ? Number(m.cashRegistrationCollection) : null,
      gatewayRegistrationIncome:
        m.gatewayRegistrationCollection != null ? Number(m.gatewayRegistrationCollection) : null,
      cashDonationIncome:
        m.cashDonationCollection != null ? Number(m.cashDonationCollection) : null,
      gatewayDonationIncome:
        m.gatewayDonationCollection != null ? Number(m.gatewayDonationCollection) : null,
      categoryBudgetAllocated,
      monthlyExpenses: (centralSnapshot.monthlyExpenses || []).map((row) => ({
        month: row.month_key,
        amount: Number(row.total_spent || 0),
        count: Number(row.tx_count || 0),
      })),
      notes: [
        `Operating Mode: ${m.operatingMode}. All figures reconciled from Central Finance Ledger.`,
      ],
    };
  }

  if (transparencySummary) {
    const registrationIncome = Number(transparencySummary.total_registration_fees) || 0;
    const donationIncome = Number(transparencySummary.total_donations) || 0;
    const totalConfirmedCollection = Number(transparencySummary.total_collected) || addBdt(registrationIncome, donationIncome);
    const totalApprovedExpenses = Number(transparencySummary.total_expenses) || 0;
    const availableBalance = Number(transparencySummary.remaining_balance);
    const categoryBudgetAllocated = (transparencySummary.categories || []).reduce(
      (sum, c) => addBdt(sum, Number(c.budget_allocated || 0)),
      0
    );

    return {
      source: 'TRANSPARENCY_SUMMARY',
      sourceLabel: 'Transparency Summary',
      registrationIncome,
      donationIncome,
      totalConfirmedCollection,
      totalApprovedExpenses,
      availableBalance,
      availableBankBalance: null,
      availableCashBalance: null,
      pendingSettlement: null,
      outstandingReimbursements: null,
      gatewayCharges: null,
      totalBankSettlement: null,
      cashRegistrationIncome: null,
      gatewayRegistrationIncome: null,
      cashDonationIncome: null,
      gatewayDonationIncome: null,
      categoryBudgetAllocated,
      monthlyExpenses: [],
      notes: [
        'Bank/Cash split requires Central Finance Ledger access. Figures shown from Financial Transparency Summary.',
      ],
    };
  }

  // Fallback directly from paid registration + paid donation rows (no expenses invented!)
  const regs = deduplicateById(registrations);
  const dons = deduplicateById(donations);
  const registrationIncome = sumBdt(
    regs
      .filter((r) => normalizePaymentStatus(r.paymentStatus) === 'paid')
      .map((r) => addBdt(Number(r.registrationFee || 0), Number(r.parentFee || 0)))
  );
  const donationIncome = sumBdt(
    dons
      .filter((d) => normalizePaymentStatus(d.paymentStatus) === 'paid')
      .map((d) => Number(d.amount || 0))
  );
  const totalConfirmedCollection = addBdt(registrationIncome, donationIncome);

  return {
    source: regs.length > 0 || dons.length > 0 ? 'DIRECT_RECORDS' : 'UNAVAILABLE',
    sourceLabel:
      regs.length > 0 || dons.length > 0 ? 'Direct Table Records (No Expense Ledger)' : 'Unavailable',
    registrationIncome,
    donationIncome,
    totalConfirmedCollection,
    totalApprovedExpenses: 0,
    availableBalance: totalConfirmedCollection,
    availableBankBalance: null,
    availableCashBalance: null,
    pendingSettlement: null,
    outstandingReimbursements: null,
    gatewayCharges: null,
    totalBankSettlement: null,
    cashRegistrationIncome: null,
    gatewayRegistrationIncome: null,
    cashDonationIncome: null,
    gatewayDonationIncome: null,
    categoryBudgetAllocated: null,
    monthlyExpenses: [],
    notes: [
      'Expense ledger RPC was unavailable; expense figures were not inferred. Verify Central Finance permissions.',
    ],
  };
}

// ==========================================
// 6. DONATION REPORT
// ==========================================
export function aggregateDonationReport(
  rawDonations: DonationRecord[],
  tableSource: string = 'donations'
): DonationReportData {
  const donations = deduplicateById(rawDonations);

  let confirmedCount = 0;
  let confirmedAmount = 0;
  let pendingCount = 0;
  let pendingAmount = 0;
  let failedCount = 0;
  let failedAmount = 0;
  let refundedCount = 0;
  let refundedAmount = 0;
  let anonymousCount = 0;

  const purposeMap = new Map<string, { count: number; amount: number }>();
  const methodMap = new Map<string, { count: number; amount: number }>();
  const confirmedRows: DonationTransactionRow[] = [];

  for (const d of donations) {
    const amount = Number(d.amount || 0);
    const status = normalizePaymentStatus(d.paymentStatus);

    if (status === 'paid') {
      confirmedCount++;
      confirmedAmount = addBdt(confirmedAmount, amount);
      if (d.isAnonymous) anonymousCount++;

      const purpose = String(d.purpose || 'General Reunion Fund').trim() || 'General Reunion Fund';
      const pCur = purposeMap.get(purpose) || { count: 0, amount: 0 };
      pCur.count++;
      pCur.amount = addBdt(pCur.amount, amount);
      purposeMap.set(purpose, pCur);

      const method = formatMethodLabel(d.paymentMethod);
      const mCur = methodMap.get(method) || { count: 0, amount: 0 };
      mCur.count++;
      mCur.amount = addBdt(mCur.amount, amount);
      methodMap.set(method, mCur);

      confirmedRows.push({
        id: d.id,
        donorName: d.isAnonymous ? 'Anonymous Donor' : String(d.donorName || 'Donor').trim(),
        purpose,
        paymentMethod: method,
        amount,
        date: d.date || (d.createdAt ? d.createdAt.split('T')[0] : 'N/A'),
        status: 'Paid',
        reference: String(d.transactionId || d.gatewayInvoiceNumber || d.id).trim(),
        isAnonymous: Boolean(d.isAnonymous),
      });
    } else if (status === 'pending') {
      pendingCount++;
      pendingAmount = addBdt(pendingAmount, amount);
    } else if (status === 'failed') {
      failedCount++;
      failedAmount = addBdt(failedAmount, amount);
    } else if (status === 'refunded') {
      refundedCount++;
      refundedAmount = addBdt(refundedAmount, amount);
    }
  }

  const topTransactions = [...confirmedRows]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 15);

  const recentConfirmedTransactions = [...confirmedRows]
    .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
    .slice(0, 20);

  return {
    totalRecords: donations.length,
    confirmedCount,
    confirmedAmount,
    pendingCount,
    pendingAmount,
    failedCount,
    failedAmount,
    refundedCount,
    refundedAmount,
    averageConfirmedDonation:
      confirmedCount > 0 ? Number((confirmedAmount / confirmedCount).toFixed(2)) : 0,
    anonymousCount,
    byPurpose: mapToSortedLabelCounts(purposeMap, confirmedCount),
    byPaymentMethod: mapToSortedLabelCounts(methodMap, confirmedCount),
    topTransactions,
    recentConfirmedTransactions,
    tableSource,
  };
}

// ==========================================
// 7. EXPENSE REPORT
// ==========================================
export function aggregateExpenseReport(params: {
  centralSnapshot?: FinanceAdminDashboardSnapshot | null;
  expenses?: FinanceExpenseRecord[];
  transparencySummary?: FinancialTransparencySummary | null;
  truncated?: boolean;
}): ExpenseReportData {
  const { centralSnapshot, expenses, transparencySummary, truncated } = params;

  if (centralSnapshot && Array.isArray(expenses)) {
    const uniqueExpenses = deduplicateById(expenses);

    let approvedCount = 0;
    let approvedAmount = 0;
    let pendingCount = 0;
    let pendingAmount = 0;
    let rejectedOrVoidedCount = 0;
    let missingReceiptCount = 0;
    let missingReceiptAmount = 0;
    let hasReceiptCount = 0;

    const statusMap = new Map<string, { count: number; amount: number }>();
    const sourceMap = new Map<string, { count: number; amount: number }>();

    for (const e of uniqueExpenses) {
      const amount = Number(e.amount || 0);
      const status = String(e.status || 'DRAFT').toUpperCase();

      const stCur = statusMap.get(status) || { count: 0, amount: 0 };
      stCur.count++;
      stCur.amount = addBdt(stCur.amount, amount);
      statusMap.set(status, stCur);

      if (status === 'APPROVED') {
        approvedCount++;
        approvedAmount = addBdt(approvedAmount, amount);

        const srcLabel = formatMethodLabel(e.payment_source || 'OTHER');
        const srCur = sourceMap.get(srcLabel) || { count: 0, amount: 0 };
        srCur.count++;
        srCur.amount = addBdt(srCur.amount, amount);
        sourceMap.set(srcLabel, srCur);
      } else if (
        status === 'DRAFT' ||
        status === 'SUBMITTED' ||
        status === 'PENDING_VERIFICATION' ||
        status === 'VERIFIED'
      ) {
        pendingCount++;
        pendingAmount = addBdt(pendingAmount, amount);
      } else if (status === 'REJECTED' || status === 'VOIDED' || status === 'DELETED') {
        rejectedOrVoidedCount++;
      }

      if (status !== 'REJECTED' && status !== 'VOIDED' && status !== 'DELETED') {
        if (e.receipt_missing) {
          missingReceiptCount++;
          missingReceiptAmount = addBdt(missingReceiptAmount, amount);
        } else if ((e.doc_count ?? 0) > 0) {
          hasReceiptCount++;
        }
      }
    }

    const categoryBreakdown: ExpenseCategoryRow[] = (centralSnapshot.categories || []).map((c) => ({
      categoryName: c.nameEn,
      status: c.status,
      budgetAllocated: Number(c.budgetAllocated || 0),
      approvedSpent: Number(c.dbSpent || 0),
      adjustmentsNet: addBdt(Number(c.adjAdd || 0), -Number(c.adjDed || 0)),
      finalSpent: addBdt(Number(c.dbSpent || 0), addBdt(Number(c.adjAdd || 0), -Number(c.adjDed || 0))),
      txCount: Number(c.expenseCount || 0),
    }));

    const recentTransactions: ExpenseTransactionRow[] = [...uniqueExpenses]
      .sort((a, b) => String(b.expense_date || '').localeCompare(String(a.expense_date || '')))
      .slice(0, 25)
      .map((e) => ({
        code: e.expense_code || e.id,
        date: e.expense_date || 'N/A',
        title: e.title || 'Untitled Expense',
        category: e.category_name_en || 'General',
        vendor: e.vendor_name || 'N/A',
        responsiblePerson: e.responsible_name || 'N/A',
        paymentSource: formatMethodLabel(e.payment_source),
        paymentMethod: formatMethodLabel(e.payment_method),
        amount: Number(e.amount || 0),
        status: e.status,
        receiptStatus: e.receipt_missing
          ? 'Missing Receipt'
          : (e.doc_count ?? 0) > 0
          ? 'Has Receipt'
          : 'Not Recorded',
      }));

    return {
      source: 'CENTRAL_FINANCE',
      sourceLabel: 'Central Finance Ledger',
      totalRecords: uniqueExpenses.length,
      approvedCount,
      approvedAmount,
      pendingCount,
      pendingAmount,
      rejectedOrVoidedCount,
      missingReceiptCount,
      missingReceiptAmount,
      hasReceiptCount,
      statusBreakdown: mapToSortedLabelCounts(statusMap, uniqueExpenses.length),
      paymentSourceBreakdown: mapToSortedLabelCounts(sourceMap, approvedCount),
      categoryBreakdown: categoryBreakdown.sort((a, b) => b.finalSpent - a.finalSpent),
      recentTransactions,
      truncatedNote: truncated
        ? 'Transaction list capped at first 2,000 records; category totals come from authoritative Central Finance snapshot.'
        : undefined,
    };
  }

  if (transparencySummary) {
    const recent = transparencySummary.recent_expenses || [];
    const categoryBreakdown: ExpenseCategoryRow[] = (transparencySummary.categories || []).map(
      (c) => ({
        categoryName: c.name_en,
        status: 'ACTIVE',
        budgetAllocated: Number(c.budget_allocated || 0),
        approvedSpent: Number(c.total_spent || 0),
        adjustmentsNet: 0,
        finalSpent: Number(c.total_spent || 0),
        txCount: Number(c.expense_count || 0),
      })
    );

    const recentTransactions: ExpenseTransactionRow[] = recent.slice(0, 25).map((e) => ({
      code: e.voucher_number || e.id,
      date: e.expense_date || 'N/A',
      title: e.description || 'Expense',
      category: e.category || 'General',
      vendor: e.vendor_name || 'N/A',
      responsiblePerson: e.responsible_person || 'N/A',
      paymentSource: 'Not Tracked',
      paymentMethod: formatMethodLabel(e.payment_method),
      amount: Number(e.amount || 0),
      status: String(e.status || 'approved').toUpperCase(),
      receiptStatus: e.receipt_url ? 'Has Receipt' : 'Not Recorded',
    }));

    return {
      source: 'TRANSPARENCY_SUMMARY',
      sourceLabel: 'Transparency Summary',
      totalRecords: recent.length,
      approvedCount: recent.filter((e) => e.status === 'approved').length,
      approvedAmount: Number(transparencySummary.total_expenses || 0),
      pendingCount: recent.filter((e) => e.status === 'pending').length,
      pendingAmount: sumBdt(
        recent.filter((e) => e.status === 'pending').map((e) => Number(e.amount || 0))
      ),
      rejectedOrVoidedCount: recent.filter((e) => e.status === 'void').length,
      missingReceiptCount: 0,
      missingReceiptAmount: 0,
      hasReceiptCount: recent.filter((e) => Boolean(e.receipt_url)).length,
      statusBreakdown: [
        {
          label: 'APPROVED',
          count: recent.filter((e) => e.status === 'approved').length,
          amount: Number(transparencySummary.total_expenses || 0),
          percent: 100,
        },
      ],
      paymentSourceBreakdown: [],
      categoryBreakdown: categoryBreakdown.sort((a, b) => b.finalSpent - a.finalSpent),
      recentTransactions,
      truncatedNote:
        'Shown from Financial Transparency Summary (recent expenses only). Full ledger requires Central Finance access.',
    };
  }

  return {
    source: 'UNAVAILABLE',
    sourceLabel: 'Unavailable',
    totalRecords: 0,
    approvedCount: 0,
    approvedAmount: 0,
    pendingCount: 0,
    pendingAmount: 0,
    rejectedOrVoidedCount: 0,
    missingReceiptCount: 0,
    missingReceiptAmount: 0,
    hasReceiptCount: 0,
    statusBreakdown: [],
    paymentSourceBreakdown: [],
    categoryBreakdown: [],
    recentTransactions: [],
  };
}

// ==========================================
// 8. PAYMENT STATUS REPORT
// ==========================================
export function aggregatePaymentStatusReport(
  rawRegistrations: RegistrationRecord[],
  rawGuardians: GuardianBookingRecord[],
  rawDonations: DonationRecord[],
  eventYear: number = 2027
): PaymentStatusReportData {
  const regs = deduplicateById(rawRegistrations);
  const guardians = deduplicateById(rawGuardians).filter(
    (g) => Number(g.year ?? eventYear) === eventYear
  );
  const donations = deduplicateById(rawDonations);
  const linkedDonations = buildLinkedDonationByRegId(donations);

  const statusCounts = new Map<string, { count: number; amount: number }>();
  const methodCounts = new Map<string, { count: number; amount: number }>();
  const approvalCounts = new Map<string, { count: number }>();
  const channelCounts = new Map<string, { count: number; amount: number }>();
  const batchRevMap = new Map<string, { paidCount: number; amount: number }>();

  let paidStudentAmount = 0;
  let registrationFeePaidAmount = 0;
  let parentFeePaidAmount = 0;
  let regLinkedDonationPaidAmount = 0;
  let paidWithDonationCount = 0;

  for (const r of regs) {
    const pay = normalizePaymentStatus(r.paymentStatus);
    const statusLabel =
      pay === 'paid'
        ? 'Paid'
        : pay === 'pending'
        ? 'Pending'
        : pay === 'failed'
        ? 'Failed'
        : pay === 'refunded'
        ? 'Refunded'
        : 'Other';
    const amt = Number(r.totalPaid || 0);
    const sc = statusCounts.get(statusLabel) || { count: 0, amount: 0 };
    sc.count++;
    sc.amount = addBdt(sc.amount, amt);
    statusCounts.set(statusLabel, sc);

    const appr = String(r.registrationApprovalStatus || 'approved').trim().toLowerCase();
    const apprLabel =
      appr === 'pending'
        ? 'Pending Approval'
        : appr === 'rejected'
        ? 'Rejected'
        : 'Approved';
    approvalCounts.set(apprLabel, { count: (approvalCounts.get(apprLabel)?.count || 0) + 1 });

    const isManual =
      Boolean(r.isManualRegistration) ||
      r.registrationType === 'manual_venue' ||
      r.registrationType === 'manual_admin';
    const channelLabel = isManual ? 'Manual (Venue / Admin)' : 'Online Checkout';
    const ch = channelCounts.get(channelLabel) || { count: 0, amount: 0 };
    ch.count++;
    if (pay === 'paid') ch.amount = addBdt(ch.amount, amt);
    channelCounts.set(channelLabel, ch);

    if (pay === 'paid') {
      paidStudentAmount = addBdt(paidStudentAmount, amt);
      registrationFeePaidAmount = addBdt(registrationFeePaidAmount, Number(r.registrationFee || 0));
      parentFeePaidAmount = addBdt(parentFeePaidAmount, Number(r.parentFee || 0));
      regLinkedDonationPaidAmount = addBdt(
        regLinkedDonationPaidAmount,
        Number(r.donationAmount || 0)
      );

      if (isPaidRegistrationWithDonation(r, linkedDonations)) {
        paidWithDonationCount++;
      }

      const methodLabel = formatMethodLabel(r.paymentMethod || r.gatewayProvider);
      const mc = methodCounts.get(methodLabel) || { count: 0, amount: 0 };
      mc.count++;
      mc.amount = addBdt(mc.amount, amt);
      methodCounts.set(methodLabel, mc);

      const batchKey = getRegistrationYearGroupKey(r);
      const br = batchRevMap.get(batchKey) || { paidCount: 0, amount: 0 };
      br.paidCount++;
      br.amount = addBdt(br.amount, amt);
      batchRevMap.set(batchKey, br);
    }
  }

  let guardianPaidCount = 0;
  let guardianPendingCount = 0;
  let guardianOtherCount = 0;
  let guardianPaidAmount = 0;

  for (const g of guardians) {
    const pay = normalizePaymentStatus(g.payment_status);
    if (pay === 'paid') {
      guardianPaidCount++;
      guardianPaidAmount = addBdt(
        guardianPaidAmount,
        Number(g.total_paid ?? g.guardian_fee ?? g.registration_fee ?? 0)
      );
    } else if (pay === 'pending') {
      guardianPendingCount++;
    } else {
      guardianOtherCount++;
    }
  }

  const donStatusCounts = new Map<string, { count: number; amount: number }>();
  for (const d of donations) {
    const pay = normalizePaymentStatus(d.paymentStatus);
    const label =
      pay === 'paid'
        ? 'Paid'
        : pay === 'pending'
        ? 'Pending'
        : pay === 'failed'
        ? 'Failed'
        : pay === 'refunded'
        ? 'Refunded'
        : 'Other';
    const cur = donStatusCounts.get(label) || { count: 0, amount: 0 };
    cur.count++;
    cur.amount = addBdt(cur.amount, Number(d.amount || 0));
    donStatusCounts.set(label, cur);
  }

  const paidStudentCount = statusCounts.get('Paid')?.count || 0;

  const topBatchesByRevenue = Array.from(batchRevMap.entries())
    .map(([batch, v]) => ({ batch, paidCount: v.paidCount, amount: v.amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 12);

  return {
    totalRegistrations: regs.length,
    statusBreakdown: mapToSortedLabelCounts(statusCounts, regs.length),
    paidStudentAmount,
    registrationFeePaidAmount,
    parentFeePaidAmount,
    regLinkedDonationPaidAmount,
    paidWithDonationCount,
    paymentMethods: mapToSortedLabelCounts(methodCounts, paidStudentCount),
    approvalBreakdown: mapToSortedLabelCounts(approvalCounts, regs.length),
    manualVsOnline: mapToSortedLabelCounts(channelCounts, regs.length),
    guardianTotalRows: guardians.length,
    guardianPaidCount,
    guardianPendingCount,
    guardianOtherCount,
    guardianPaidAmount,
    donationStatusBreakdown: mapToSortedLabelCounts(donStatusCounts, donations.length),
    topBatchesByRevenue,
  };
}
