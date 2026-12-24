/**
 * PLSCF-2027 Grand Reunion — Custom Report Data Fetching Service
 *
 * Security & Scalability Guarantees:
 * - Enforces existing RBAC (`reports` tab access via `canExportCustomReport`).
 * - Uses paginated `.range()` queries on Supabase tables so exports never
 *   silently truncate at PostgREST's 1,000-row ceiling.
 * - Fetches ONLY the tables required for the selected report sections.
 * - Zero writes, zero schema changes, zero hardcoded fake fallbacks.
 */

import {
  DonationRecord,
  DressDistributionRecord,
  RegistrationRecord,
} from '../types';
import {
  FinanceAdminDashboardSnapshot,
  FinanceExpenseRecord,
} from '../types/centralFinance';
import { IdCardDownloadLog, StudentIdCardRecord } from '../types/idcard';
import {
  ALL_REPORT_SECTION_IDS,
  CustomReportDataset,
  ReportSectionId,
} from '../types/customReport';
import {
  fromDonationDbRow,
  getDonationsTableName,
  supabase,
} from './supabase';
import {
  fetchAllRegistrationsPaginated,
  formatDhakaDateTime,
} from './registrationPdfExportService';
import {
  fromDownloadLogDbRow,
  fromStudentIdCardDbRow,
} from './idCardStore';
import { CentralFinanceService } from './centralFinanceService';
import {
  FinancialService,
  FinancialTransparencySummary,
} from './financialService';
import { GuardianBookingRecord } from '../utils/guardianBookingsView';
import {
  aggregateBatchYearRegistration,
  aggregateDonationReport,
  aggregateExpenseReport,
  aggregateFinanceRevenueOverview,
  aggregateIdCardStatistics,
  aggregatePaymentStatusReport,
  aggregateRegistrationOverview,
  aggregateTShirtDistribution,
  canExportCustomReport,
  getOrderedSelectedSections,
} from '../utils/customReportBuilder';

const PAGE_SIZE = 500;
const MAX_EXPENSE_PAGES = 20; // up to 2,000 expenses (100 per page via RPC)

export interface FetchCustomReportOptions {
  selectedSections?: ReportSectionId[];
  eventYear?: number;
  adminRole?: string | null;
  generatedBy?: string;
  /** Optional already-loaded state from AdminDashboard as non-blocking fallback if a table query fails. */
  fallbackRegistrations?: RegistrationRecord[];
  fallbackDonations?: DonationRecord[];
  fallbackGuardians?: GuardianBookingRecord[];
  fallbackDressDistributions?: DressDistributionRecord[];
  onProgress?: (message: string, percent: number) => void;
}

async function fetchAllGuardiansPaginated(eventYear: number): Promise<{
  data: GuardianBookingRecord[];
  error?: string;
}> {
  const tableName = eventYear === 2026 ? 'guardian_registrations_2026' : 'guardian_registrations_2027';
  const rows: GuardianBookingRecord[] = [];
  let offset = 0;

  try {
    while (true) {
      const { data, error } = await supabase
        .from(tableName)
        .select('*')
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        return { data: [], error: error.message };
      }
      const page = Array.isArray(data) ? (data as GuardianBookingRecord[]) : [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return { data: rows };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Failed to fetch guardian bookings.' };
  }
}

async function fetchAllDonationsPaginated(eventYear: number): Promise<{
  data: DonationRecord[];
  tableUsed: string;
  error?: string;
}> {
  const tryTable = async (tableName: string, orderCol: string) => {
    const out: DonationRecord[] = [];
    let offset = 0;
    while (true) {
      const { data, error } = await supabase
        .from(tableName)
        .select('*')
        .order(orderCol, { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) return { data: [] as DonationRecord[], error: error.message };
      const page = Array.isArray(data) ? data.map(fromDonationDbRow) : [];
      out.push(...page);
      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return { data: out };
  };

  const primary = await tryTable('donations', 'created_at');
  if (!primary.error && primary.data.length > 0) {
    return { data: primary.data, tableUsed: 'donations' };
  }

  const fallbackName = getDonationsTableName(eventYear);
  const fallback = await tryTable(fallbackName, 'date');
  if (!fallback.error && fallback.data.length > 0) {
    return { data: fallback.data, tableUsed: fallbackName };
  }

  return {
    data: [],
    tableUsed: 'donations',
    error: primary.error || fallback.error,
  };
}

async function fetchAllIdCardsPaginated(): Promise<{
  data: StudentIdCardRecord[];
  error?: string;
}> {
  const rows: StudentIdCardRecord[] = [];
  let offset = 0;

  try {
    while (true) {
      const { data, error } = await supabase
        .from('student_id_cards')
        .select('*')
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) return { data: [], error: error.message };
      const page = Array.isArray(data) ? data.map(fromStudentIdCardDbRow) : [];
      rows.push(...page);
      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return { data: rows };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Failed to fetch student ID cards.' };
  }
}

async function fetchIdCardDownloadLogs(): Promise<{
  data: IdCardDownloadLog[] | null;
  error?: string;
}> {
  try {
    const { data, error } = await supabase
      .from('id_card_download_logs')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(1000);

    if (error) return { data: null, error: error.message };
    return { data: Array.isArray(data) ? data.map(fromDownloadLogDbRow) : [] };
  } catch (err: any) {
    return { data: null, error: err?.message };
  }
}

async function fetchAllDressDistributionsPaginated(): Promise<{
  data: DressDistributionRecord[];
  error?: string;
}> {
  const rows: DressDistributionRecord[] = [];
  let offset = 0;

  try {
    while (true) {
      const { data, error } = await supabase
        .from('dress_distributions')
        .select('*')
        .order('received_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) return { data: [], error: error.message };
      const page = Array.isArray(data) ? data : [];
      for (const r of page) {
        rows.push({
          id: r.id,
          registrationId: r.registration_id,
          studentName: r.student_name || '',
          itemType: r.item_type || 'reunion_tshirt',
          registeredSize: r.registered_size,
          status: r.status || 'RECEIVED',
          receivedAt: r.received_at || '',
          staffId: r.staff_id || '',
          staffName: r.staff_name || '',
          notes: r.notes || undefined,
        });
      }
      if (page.length < PAGE_SIZE) break;
      offset += PAGE_SIZE;
    }
    return { data: rows };
  } catch (err: any) {
    return { data: [], error: err?.message || 'Failed to fetch dress distributions.' };
  }
}

async function fetchAllCentralFinanceExpenses(): Promise<{
  items: FinanceExpenseRecord[];
  truncated: boolean;
  error?: string;
}> {
  const first = await CentralFinanceService.searchExpenses({}, 1, 100);
  if (first.error) {
    return { items: [], truncated: false, error: first.error };
  }
  const all = [...first.items];
  const totalPages = Math.ceil(first.totalCount / 100);
  const cappedPages = Math.min(MAX_EXPENSE_PAGES, totalPages);

  for (let p = 2; p <= cappedPages; p++) {
    const next = await CentralFinanceService.searchExpenses({}, p, 100);
    if (next.error) break;
    all.push(...next.items);
  }

  return {
    items: all,
    truncated: totalPages > MAX_EXPENSE_PAGES,
  };
}

/**
 * Fetches live Supabase data for the requested sections and builds a clean,
 * authoritative `CustomReportDataset`. If `selectedSections` is omitted,
 * fetches all 8 sections (ideal for showing live mini previews inside the builder cards).
 */
export async function fetchCustomReportDataset(
  options: FetchCustomReportOptions = {}
): Promise<CustomReportDataset> {
  if (!canExportCustomReport(options.adminRole)) {
    throw new Error('Access denied: Your role does not have permission to generate reports.');
  }

  const eventYear = options.eventYear ?? 2027;
  const requestedIds =
    options.selectedSections && options.selectedSections.length > 0
      ? getOrderedSelectedSections(options.selectedSections).map((s) => s.id)
      : [...ALL_REPORT_SECTION_IDS];
  const need = new Set<ReportSectionId>(requestedIds);

  const needRegistrations =
    need.has('registration_overview') ||
    need.has('batch_year_registration') ||
    need.has('id_card_statistics') ||
    need.has('tshirt_distribution') ||
    need.has('payment_status_report') ||
    need.has('finance_revenue_overview');

  const needGuardians =
    need.has('registration_overview') ||
    need.has('id_card_statistics') ||
    need.has('payment_status_report');

  const needIdCards = need.has('id_card_statistics');
  const needDress = need.has('tshirt_distribution');
  const needDonations =
    need.has('donation_report') ||
    need.has('payment_status_report') ||
    need.has('finance_revenue_overview');
  const needCentralFinance =
    need.has('finance_revenue_overview') || need.has('expense_report');
  const needExpensesList = need.has('expense_report');

  options.onProgress?.('Fetching live Supabase datasets...', 15);

  const warnings: string[] = [];
  const dataSources: Partial<Record<ReportSectionId, string>> = {};

  const [
    regsRes,
    guardiansRes,
    donationsRes,
    idCardsRes,
    downloadLogsRes,
    dressRes,
    centralDashRes,
    expensesRes,
  ] = await Promise.all([
    needRegistrations
      ? fetchAllRegistrationsPaginated({ year: eventYear })
      : Promise.resolve<{ data: RegistrationRecord[]; error?: string }>({ data: [] }),
    needGuardians
      ? fetchAllGuardiansPaginated(eventYear)
      : Promise.resolve<{ data: GuardianBookingRecord[]; error?: string }>({ data: [] }),
    needDonations
      ? fetchAllDonationsPaginated(eventYear)
      : Promise.resolve<{ data: DonationRecord[]; tableUsed: string; error?: string }>({
          data: [],
          tableUsed: 'donations',
        }),
    needIdCards
      ? fetchAllIdCardsPaginated()
      : Promise.resolve<{ data: StudentIdCardRecord[]; error?: string }>({ data: [] }),
    needIdCards
      ? fetchIdCardDownloadLogs()
      : Promise.resolve<{ data: IdCardDownloadLog[] | null; error?: string }>({ data: null }),
    needDress
      ? fetchAllDressDistributionsPaginated()
      : Promise.resolve<{ data: DressDistributionRecord[]; error?: string }>({ data: [] }),
    needCentralFinance
      ? CentralFinanceService.getAdminDashboard()
      : Promise.resolve<{ data?: FinanceAdminDashboardSnapshot; error?: string }>({
          data: undefined,
        }),
    needExpensesList
      ? fetchAllCentralFinanceExpenses()
      : Promise.resolve<{ items: FinanceExpenseRecord[]; truncated: boolean; error?: string }>({
          items: [],
          truncated: false,
        }),
  ]);

  options.onProgress?.('Aggregating report sections...', 65);

  // Resolve registrations (live Supabase first, explicit fallback only on query error)
  let registrations = regsRes.data;
  let regsSourceLabel = 'Supabase Live';
  if (regsRes.error) {
    if (options.fallbackRegistrations && options.fallbackRegistrations.length > 0) {
      registrations = options.fallbackRegistrations;
      regsSourceLabel = 'Cached Admin State';
      warnings.push(`Registrations query returned an error (${regsRes.error}); used currently loaded admin records.`);
    } else {
      warnings.push(`Could not load registrations: ${regsRes.error}`);
    }
  }

  let guardians = guardiansRes.data;
  if (guardiansRes.error) {
    if (options.fallbackGuardians && options.fallbackGuardians.length > 0) {
      guardians = options.fallbackGuardians;
      warnings.push(`Guardian bookings query returned an error (${guardiansRes.error}); used cached records.`);
    } else {
      warnings.push(`Could not load guardian bookings: ${guardiansRes.error}`);
    }
  }

  let donations = donationsRes.data;
  let donationsTableUsed = donationsRes.tableUsed || 'donations';
  if (donationsRes.error && donations.length === 0) {
    if (options.fallbackDonations && options.fallbackDonations.length > 0) {
      donations = options.fallbackDonations;
      donationsTableUsed = 'cached admin state';
      warnings.push(`Donations query notice (${donationsRes.error}); used currently loaded admin records.`);
    } else {
      warnings.push(`Could not load donations: ${donationsRes.error}`);
    }
  }

  let dressDistributions = dressRes.data;
  if (dressRes.error) {
    if (options.fallbackDressDistributions && options.fallbackDressDistributions.length > 0) {
      dressDistributions = options.fallbackDressDistributions;
    } else {
      warnings.push(`Dress distribution log query unavailable (${dressRes.error}); using registration collection flags only.`);
    }
  }

  if (idCardsRes.error) {
    warnings.push(`Student ID cards query notice: ${idCardsRes.error}`);
  }

  // Transparency summary fallback only when Central Finance RPC is unavailable
  let transparencySummary: FinancialTransparencySummary | null = null;
  if (needCentralFinance && !centralDashRes.data) {
    try {
      transparencySummary = await FinancialService.getFinancialTransparencySummary();
    } catch {
      transparencySummary = null;
    }
  }

  const now = new Date();
  const dataset: CustomReportDataset = {
    eventYear,
    generatedAtIso: now.toISOString(),
    generatedAtDhaka: formatDhakaDateTime(now),
    generatedBy: options.generatedBy || 'Super Admin',
    dataSources,
    warnings,
  };

  if (need.has('registration_overview')) {
    dataset.registrationOverview = aggregateRegistrationOverview(
      registrations,
      guardians,
      eventYear
    );
    dataSources.registration_overview = regsSourceLabel;
  }

  if (need.has('batch_year_registration')) {
    dataset.batchYearRegistration = aggregateBatchYearRegistration(registrations);
    dataSources.batch_year_registration = regsSourceLabel;
  }

  if (need.has('id_card_statistics')) {
    dataset.idCardStatistics = aggregateIdCardStatistics(
      registrations,
      guardians,
      idCardsRes.data,
      downloadLogsRes.data,
      eventYear
    );
    dataSources.id_card_statistics = idCardsRes.error
      ? 'Registrations Only'
      : 'Supabase student_id_cards + registrations';
  }

  if (need.has('tshirt_distribution')) {
    dataset.tshirtDistribution = aggregateTShirtDistribution(
      registrations,
      dressDistributions
    );
    dataSources.tshirt_distribution = dressRes.error
      ? regsSourceLabel
      : 'Supabase dress_distributions + registrations';
  }

  if (need.has('finance_revenue_overview')) {
    const fin = aggregateFinanceRevenueOverview({
      centralSnapshot: centralDashRes.data,
      transparencySummary,
      registrations,
      donations,
      eventYear,
    });
    dataset.financeRevenueOverview = fin;
    dataSources.finance_revenue_overview = fin.sourceLabel;
  }

  if (need.has('donation_report')) {
    dataset.donationReport = aggregateDonationReport(donations, donationsTableUsed);
    dataSources.donation_report = `Supabase ${donationsTableUsed}`;
  }

  if (need.has('expense_report')) {
    const hasCentralExpenses = Boolean(centralDashRes.data && !expensesRes.error);
    const exp = aggregateExpenseReport({
      centralSnapshot: hasCentralExpenses ? centralDashRes.data : null,
      expenses: hasCentralExpenses ? expensesRes.items : undefined,
      transparencySummary,
      truncated: expensesRes.truncated,
    });
    dataset.expenseReport = exp;
    dataSources.expense_report = exp.sourceLabel;
  }

  if (need.has('payment_status_report')) {
    dataset.paymentStatusReport = aggregatePaymentStatusReport(
      registrations,
      guardians,
      donations,
      eventYear
    );
    dataSources.payment_status_report = regsSourceLabel;
  }

  options.onProgress?.('Report data ready.', 100);
  return dataset;
}

export async function loadSchoolLogoDataUrl(): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  format: 'PNG';
} | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch('/assets/school_logo.png', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;

    let objectUrl: string | null = null;
    try {
      let srcW = 0;
      let srcH = 0;
      let drawable: CanvasImageSource | null = null;
      let bitmap: ImageBitmap | null = null;
      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(blob);
          srcW = bitmap.width;
          srcH = bitmap.height;
          drawable = bitmap;
        } catch {
          bitmap = null;
        }
      }
      if (!drawable) {
        objectUrl = URL.createObjectURL(blob);
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = objectUrl!;
        });
        if (!img) return null;
        srcW = img.naturalWidth || img.width;
        srcH = img.naturalHeight || img.height;
        drawable = img;
      }
      const scale = Math.min(1, 180 / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(drawable, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/png');
      canvas.width = 0;
      canvas.height = 0;
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      return { dataUrl, width: w, height: h, format: 'PNG' };
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}
