import { RegistrationRecord } from '../types';
import { getDhakaDateString, getRegistrationYearGroupKey } from './eventRules';

export type DailyAnalyticsDatePreset =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'last_week'
  | 'this_month'
  | 'last_month'
  | 'all'
  | 'custom';

export type DailyAnalyticsModalSort =
  | 'newest'
  | 'oldest'
  | 'name_asc'
  | 'amount_desc'
  | 'serial_asc';

export interface DailyAnalyticsModalTrigger {
  preset: DailyAnalyticsDatePreset;
  title: string;
  subtitle?: string;
  paymentStatusFilter?: 'all' | 'paid' | 'pending' | 'failed' | 'refunded';
  yearGroupFilter?: string;
  customStartDate?: string;
  customEndDate?: string;
}

export interface ResolvedAnalyticsDateRange {
  startDate: string;
  endDate: string;
  label: string;
}

export const DAILY_ANALYTICS_PRESET_LABELS: Record<DailyAnalyticsDatePreset, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This Week',
  last_week: 'Last Week',
  this_month: 'This Month',
  last_month: 'Last Month',
  all: 'All Time',
  custom: 'Custom Range',
};

/**
 * Pure UTC calendar arithmetic on a `YYYY-MM-DD` Asia/Dhaka date string.
 * Guarantees deterministic results regardless of the client browser's local timezone.
 */
export function shiftDhakaDateString(baseDateStr: string, deltaDays: number): string {
  const clean = String(baseDateStr || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  const safeBase = match ? clean : getDhakaDateString();
  const [y, m, d] = safeBase.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().split('T')[0];
}

/**
 * Resolves a date preset (or custom range) into inclusive `YYYY-MM-DD` bounds
 * aligned with Asia/Dhaka Reference Date and `aggregateRegistrationAnalytics`.
 */
export function resolveAnalyticsDateRange(
  preset: DailyAnalyticsDatePreset,
  referenceDateStr: string,
  customStart?: string,
  customEnd?: string
): ResolvedAnalyticsDateRange {
  const ref = /^\d{4}-\d{2}-\d{2}$/.test(String(referenceDateStr || '').trim())
    ? String(referenceDateStr).trim()
    : getDhakaDateString();

  switch (preset) {
    case 'today':
      return { startDate: ref, endDate: ref, label: `Today (${ref})` };
    case 'yesterday': {
      const yest = shiftDhakaDateString(ref, -1);
      return { startDate: yest, endDate: yest, label: `Yesterday (${yest})` };
    }
    case 'this_week': {
      const start = shiftDhakaDateString(ref, -7);
      return { startDate: start, endDate: ref, label: `This Week (${start} → ${ref})` };
    }
    case 'last_week': {
      const start = shiftDhakaDateString(ref, -14);
      const end = shiftDhakaDateString(ref, -8);
      return { startDate: start, endDate: end, label: `Last Week (${start} → ${end})` };
    }
    case 'this_month': {
      const start = shiftDhakaDateString(ref, -30);
      return { startDate: start, endDate: ref, label: `This Month (${start} → ${ref})` };
    }
    case 'last_month': {
      const start = shiftDhakaDateString(ref, -60);
      const end = shiftDhakaDateString(ref, -31);
      return { startDate: start, endDate: end, label: `Last Month (${start} → ${end})` };
    }
    case 'all':
      return { startDate: '', endDate: '', label: 'All Time (Grand Total)' };
    case 'custom': {
      const s = String(customStart || '').trim();
      const e = String(customEnd || '').trim();
      if (s && e) return { startDate: s, endDate: e, label: `${s} → ${e}` };
      if (s) return { startDate: s, endDate: '', label: `From ${s}` };
      if (e) return { startDate: '', endDate: e, label: `Until ${e}` };
      return { startDate: '', endDate: '', label: 'Custom Range (All Dates)' };
    }
  }
}

export function formatDhakaDateTime(isoString?: string): string {
  if (!isoString) return '—';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(parsed);
  } catch {
    return getDhakaDateString(isoString);
  }
}

export interface AnalyticsFilterOptions {
  startDate?: string;
  endDate?: string;
  searchTerm?: string;
  categoryFilter?: 'all' | 'former' | 'current';
  paymentStatusFilter?: 'all' | 'paid' | 'pending' | 'failed' | 'refunded';
  approvalStatusFilter?: 'all' | 'approved' | 'pending' | 'rejected';
  yearGroupFilter?: string;
  sortBy?: DailyAnalyticsModalSort;
}

function parseSerialValue(serial?: number | string | null): number {
  if (serial === null || serial === undefined || serial === '') return Number.MAX_SAFE_INTEGER;
  const num = Number(serial);
  return Number.isFinite(num) ? num : Number.MAX_SAFE_INTEGER;
}

/**
 * Filters and sorts registrations for the interactive Daily Analytics modal.
 * Uses Asia/Dhaka date conversion matching `aggregateRegistrationAnalytics`.
 */
export function filterAndSortAnalyticsRegistrations(
  registrations: RegistrationRecord[],
  options: AnalyticsFilterOptions
): RegistrationRecord[] {
  const {
    startDate = '',
    endDate = '',
    searchTerm = '',
    categoryFilter = 'all',
    paymentStatusFilter = 'all',
    approvalStatusFilter = 'all',
    yearGroupFilter = 'ALL',
    sortBy = 'newest',
  } = options;

  const q = searchTerm.trim().toLowerCase();

  const filtered = (Array.isArray(registrations) ? registrations : []).filter((r) => {
    const rDate = getDhakaDateString(r.registeredAt);
    if (startDate && rDate < startDate) return false;
    if (endDate && rDate > endDate) return false;

    if (categoryFilter !== 'all' && r.category !== categoryFilter) {
      return false;
    }

    if (paymentStatusFilter !== 'all') {
      const pStatus = String(r.paymentStatus || '').trim().toLowerCase();
      if (pStatus !== paymentStatusFilter) return false;
    }

    if (approvalStatusFilter !== 'all') {
      const appr = String(
        r.registrationApprovalStatus || (r.isManualRegistration ? 'pending' : 'approved')
      )
        .trim()
        .toLowerCase();
      if (appr !== approvalStatusFilter) return false;
    }

    if (yearGroupFilter && yearGroupFilter !== 'ALL') {
      const groupKey = getRegistrationYearGroupKey(r);
      const paymentGroupKey = r.passingYear || (r.category === 'current' ? 'Current' : 'Other');
      if (groupKey !== yearGroupFilter && paymentGroupKey !== yearGroupFilter) {
        return false;
      }
    }

    if (q) {
      const haystack = [
        r.id,
        r.studentId,
        r.fullName,
        r.fullNameBn,
        r.mobileNumber,
        r.email,
        r.batchName,
        r.passingYear,
        r.currentClass,
        r.transactionId,
        r.gatewayInvoiceNumber,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (sortBy) {
      case 'oldest':
        return new Date(a.registeredAt || 0).getTime() - new Date(b.registeredAt || 0).getTime();
      case 'name_asc':
        return (a.fullName || '').localeCompare(b.fullName || '');
      case 'amount_desc':
        return Number(b.totalPaid || 0) - Number(a.totalPaid || 0);
      case 'serial_asc':
        return parseSerialValue(a.cardSerialNumber) - parseSerialValue(b.cardSerialNumber);
      case 'newest':
      default:
        return new Date(b.registeredAt || 0).getTime() - new Date(a.registeredAt || 0).getTime();
    }
  });

  return sorted;
}

export function canEditDailyAnalyticsRegistrations(role?: string | null): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'super_admin' || normalized === 'admin' || normalized === 'registration_officer';
}

export function canDeleteDailyAnalyticsRegistrations(role?: string | null): boolean {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'super_admin' || normalized === 'admin';
}
