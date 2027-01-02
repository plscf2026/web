import { useState, useEffect, useRef } from 'react';
import {
  Users,
  CreditCard,
  Download,
  FileDown,
  Eye,
  Filter,
  Clock,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  ArrowUpRight,
  CalendarRange,
} from 'lucide-react';
import { RegistrationRecord, Language } from '../../types';
import { AppStore } from '../../services/store';
import {
  aggregateRegistrationAnalytics,
  aggregatePaymentAnalytics,
  getDhakaDateString,
} from '../../utils/eventRules';
import { formatCsvRow } from '../../utils/security';
import { GlobalPagination } from '../common/GlobalPagination';
import { paginate } from '../../utils/pagination';
import {
  canExportRegistrationPdf,
  exportBatchRegistrationPdf,
  exportCompleteRegistrationPdf,
  PdfExportProgress,
} from '../../services/registrationPdfExportService';
import { DailyAnalyticsModalTrigger } from '../../utils/dailyAnalyticsModal';
import { DailyAnalyticsRegistrationsModal } from './DailyAnalyticsRegistrationsModal';
import {
  DailyAnalyticsPreviewModal,
  DailyAnalyticsPreviewData,
} from './DailyAnalyticsPreviewModal';

interface DailyAnalyticsTabProps {
  language?: Language;
  registrations?: RegistrationRecord[];
  currentAdminRole?: string | null;
  selectedYear?: number;
  adminUser?: { id?: string; fullName?: string; username?: string; role?: string };
  tshirtSizes?: readonly string[];
  isRefreshingDashboard?: boolean;
  onRefreshDashboard?: () => Promise<void> | void;
  onRegistrationUpdated?: (updated: RegistrationRecord) => void;
  onSelectTicket?: (reg: RegistrationRecord) => void;
  onManagePhoto?: (reg: RegistrationRecord) => void;
  onRequestDelete?: (reg: RegistrationRecord) => void;
  onToggleTShirt?: (regId: string, current: boolean) => Promise<void> | void;
  onToggleGate?: (reg: RegistrationRecord, currentGateStatus: 'NOT_ENTERED' | 'ENTRY' | 'BACK') => Promise<void> | void;
  onToggleFood?: (reg: RegistrationRecord, mealType: 'breakfast' | 'lunch' | 'dinner') => Promise<void> | void;
  isTShirtGiven?: (reg: RegistrationRecord) => boolean;
  getStudentGateStatus?: (reg: RegistrationRecord) => 'NOT_ENTERED' | 'ENTRY' | 'BACK';
  isMealCollected?: (reg: RegistrationRecord, mealType: 'breakfast' | 'lunch' | 'dinner') => boolean;
}

export const DailyAnalyticsTab: React.FC<DailyAnalyticsTabProps> = ({
  language = 'en',
  registrations: passedRegistrations,
  currentAdminRole = null,
  selectedYear = 2027,
  adminUser,
  tshirtSizes,
  isRefreshingDashboard = false,
  onRefreshDashboard,
  onRegistrationUpdated,
  onSelectTicket,
  onManagePhoto,
  onRequestDelete,
  onToggleTShirt,
  onToggleGate,
  onToggleFood,
  isTShirtGiven,
  getStudentGateStatus,
  isMealCollected,
}) => {
  const [standaloneRegistrations, setStandaloneRegistrations] = useState<RegistrationRecord[]>(() =>
    AppStore.getRegistrations()
  );

  useEffect(() => {
    if (passedRegistrations) return;
    const syncFromStore = () => setStandaloneRegistrations(AppStore.getRegistrations());
    window.addEventListener('plscf_registration_updated', syncFromStore);
    return () => window.removeEventListener('plscf_registration_updated', syncFromStore);
  }, [passedRegistrations]);

  const registrations = passedRegistrations || standaloneRegistrations;
  const [activeSubTab, setActiveSubTab] = useState<'registrations' | 'payments'>('registrations');
  const [targetDate, setTargetDate] = useState<string>(() => getDhakaDateString());
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [graduationYearFilter, setGraduationYearFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [modalTrigger, setModalTrigger] = useState<DailyAnalyticsModalTrigger | null>(null);

  // PDF Export State (Batch-wise & Complete Directory)
  const [isExportingPdf, setIsExportingPdf] = useState<boolean>(false);
  const [activeExportKey, setActiveExportKey] = useState<string | null>(null); // 'ALL' or batch key
  const [activeExportMode, setActiveExportMode] = useState<'download' | 'preview' | null>(null);
  const [pdfProgress, setPdfProgress] = useState<PdfExportProgress | null>(null);
  const [pdfNotice, setPdfNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [previewData, setPreviewData] = useState<DailyAnalyticsPreviewData | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const isAuthorizedForPdfExport = canExportRegistrationPdf(currentAdminRole);

  // Cancel any in-flight PDF export if component unmounts
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Global Pagination State (Default 10, supports 10, 20, 30, 40)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Reset to page 1 on filter/search change
  useEffect(() => {
    setCurrentPage(1);
  }, [targetDate, startDate, endDate, graduationYearFilter, searchTerm]);

  // Calculations for current selected date in Asia/Dhaka Timezone
  const regAnalytics = aggregateRegistrationAnalytics(registrations, targetDate);
  const payAnalytics = aggregatePaymentAnalytics(registrations, targetDate);

  // Filter registrations for table
  const filteredRegistrations = registrations.filter((r) => {
    const rDate = getDhakaDateString(r.registeredAt);

    // Date range filter
    if (startDate && rDate < startDate) return false;
    if (endDate && rDate > endDate) return false;

    // Graduation year filter
    if (graduationYearFilter !== 'ALL') {
      const y = r.passingYear || (r.category === 'current' ? 'Current' : 'Other');
      if (y !== graduationYearFilter) return false;
    }

    // Search query
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      const match =
        r.fullName.toLowerCase().includes(q) ||
        r.id.toLowerCase().includes(q) ||
        r.mobileNumber.includes(q) ||
        (r.passingYear && r.passingYear.includes(q)) ||
        r.batchName.toLowerCase().includes(q);
      if (!match) return false;
    }

    return true;
  });

  // Unique graduation years present
  const availableYears = Array.from(
    new Set(
      registrations
        .map((r) => r.passingYear || (r.category === 'current' ? 'Current' : 'Other'))
        .filter(Boolean)
    )
  ).sort();

  const buildRegistrationCsvData = () => {
    const headers = [
      'Registration ID',
      'Student Name',
      'Category',
      'Graduation/Passing Year',
      'Batch Name',
      'T-Shirt Size',
      'Registered Date (Dhaka Time)',
      'Payment Status',
      'Fee (BDT)',
      'Total Paid (BDT)',
    ];

    const rows = filteredRegistrations.map((r) => [
      r.id,
      r.fullName,
      r.category,
      r.passingYear || 'Current Enrolled',
      r.batchName,
      r.tShirtSize,
      getDhakaDateString(r.registeredAt),
      r.paymentStatus,
      r.registrationFee,
      r.totalPaid,
    ]);

    return {
      headers,
      rows,
      filename: `PLSCF_Daily_Registration_Analytics_${targetDate || 'All'}.csv`,
    };
  };

  // Export Daily Registration Analytics CSV with formula injection defense
  const handleExportRegistrationCSV = () => {
    const { headers, rows, filename } = buildRegistrationCsvData();
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [formatCsvRow(headers), ...rows.map((e) => formatCsvRow(e))].join('\n');
    const encoded = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encoded);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePreviewRegistrationCSV = () => {
    const { headers, rows, filename } = buildRegistrationCsvData();
    setPreviewData({
      kind: 'csv',
      title: 'Registration Analytics CSV Preview',
      filename,
      headers,
      rows,
      totalRows: rows.length,
      onDownload: handleExportRegistrationCSV,
    });
  };

  // Export or Preview Batch-wise Registration PDF (photo-based, authorized Supabase fetch)
  const handleExportBatchPDF = async (
    batchKey: string,
    mode: 'download' | 'preview' = 'download'
  ) => {
    if (isExportingPdf) return;
    if (!isAuthorizedForPdfExport) {
      setPdfNotice({
        type: 'error',
        message: 'Access denied: Your role does not have permission to export registration PDFs.',
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setPdfNotice(null);
    setIsExportingPdf(true);
    setActiveExportKey(batchKey);
    setActiveExportMode(mode);
    setPdfProgress({
      phase: 'fetching',
      message: `Preparing ${batchKey} PDF ${mode === 'preview' ? 'preview' : 'export'}...`,
      processed: 0,
      total: 0,
      currentBatch: batchKey,
      percent: 2,
    });

    try {
      const result = await exportBatchRegistrationPdf(batchKey, {
        year: selectedYear,
        adminRole: currentAdminRole,
        signal: controller.signal,
        triggerDownload: mode === 'download',
        includePreviewData: mode === 'preview',
        onProgress: (prog) => setPdfProgress(prog),
      });

      if (result.cancelled) {
        setPdfNotice({
          type: 'error',
          message: `PDF ${mode === 'preview' ? 'preview' : 'export'} for "${batchKey}" was cancelled.`,
        });
      } else if (result.success) {
        if (mode === 'preview' && result.pdfBlob) {
          setPreviewData({
            kind: 'pdf',
            title: `Batch "${batchKey}" Registration PDF Preview`,
            filename: result.filename || `PLSCF_Batch_${batchKey}.pdf`,
            blob: result.pdfBlob,
            totalStudents: result.totalStudents,
            totalBatches: result.totalBatches,
            photosLoaded: result.photosLoaded,
            pagesCount: result.pagesCount,
            previewGroups: result.previewGroups,
            previewPhotos: result.previewPhotos,
            generatedAt: result.generatedAt,
          });
        } else {
          setPdfNotice({
            type: 'success',
            message: `Batch "${batchKey}" PDF downloaded (${result.totalStudents} students, ${result.photosLoaded} photos embedded, ${result.pagesCount} pages).`,
          });
        }
      } else {
        setPdfNotice({
          type: 'error',
          message: result.error || `Failed to generate PDF for batch "${batchKey}".`,
        });
      }
    } catch (err: any) {
      setPdfNotice({
        type: 'error',
        message: err?.message || `Unexpected error generating PDF for batch "${batchKey}".`,
      });
    } finally {
      abortControllerRef.current = null;
      setIsExportingPdf(false);
      setActiveExportKey(null);
      setActiveExportMode(null);
      setPdfProgress(null);
    }
  };

  // Export or Preview Complete Registration PDF grouped by Graduation / Passing Year
  const handleExportCompletePDF = async (mode: 'download' | 'preview' = 'download') => {
    if (isExportingPdf) return;
    if (!isAuthorizedForPdfExport) {
      setPdfNotice({
        type: 'error',
        message: 'Access denied: Your role does not have permission to export registration PDFs.',
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setPdfNotice(null);
    setIsExportingPdf(true);
    setActiveExportKey('ALL');
    setActiveExportMode(mode);
    setPdfProgress({
      phase: 'fetching',
      message: `Preparing complete registration directory PDF${mode === 'preview' ? ' preview' : ''}...`,
      processed: 0,
      total: regAnalytics.totalCount,
      percent: 2,
    });

    try {
      const result = await exportCompleteRegistrationPdf({
        year: selectedYear,
        adminRole: currentAdminRole,
        signal: controller.signal,
        triggerDownload: mode === 'download',
        includePreviewData: mode === 'preview',
        onProgress: (prog) => setPdfProgress(prog),
      });

      if (result.cancelled) {
        setPdfNotice({
          type: 'error',
          message: `Complete registration PDF ${mode === 'preview' ? 'preview' : 'export'} was cancelled.`,
        });
      } else if (result.success) {
        if (mode === 'preview' && result.pdfBlob) {
          setPreviewData({
            kind: 'pdf',
            title: 'Complete Registration Directory PDF Preview',
            filename: result.filename || 'PLSCF_Complete_Registration_Directory.pdf',
            blob: result.pdfBlob,
            totalStudents: result.totalStudents,
            totalBatches: result.totalBatches,
            photosLoaded: result.photosLoaded,
            pagesCount: result.pagesCount,
            previewGroups: result.previewGroups,
            previewPhotos: result.previewPhotos,
            generatedAt: result.generatedAt,
          });
        } else {
          setPdfNotice({
            type: 'success',
            message: `Complete PDF downloaded (${result.totalStudents.toLocaleString()} students across ${result.totalBatches} batches, ${result.photosLoaded.toLocaleString()} photos embedded, ${result.pagesCount} pages).`,
          });
        }
      } else {
        setPdfNotice({
          type: 'error',
          message: result.error || 'Failed to generate complete registration PDF.',
        });
      }
    } catch (err: any) {
      setPdfNotice({
        type: 'error',
        message: err?.message || 'Unexpected error generating complete registration PDF.',
      });
    } finally {
      abortControllerRef.current = null;
      setIsExportingPdf(false);
      setActiveExportKey(null);
      setActiveExportMode(null);
      setPdfProgress(null);
    }
  };

  const handleCancelPdfExport = () => {
    abortControllerRef.current?.abort();
  };

  const buildPaymentCsvData = () => {
    const paidRows = filteredRegistrations.filter((r) => r.paymentStatus === 'paid');
    const headers = [
      'Registration ID',
      'Student Name',
      'Graduation Year',
      'Payment Date (Dhaka)',
      'Payment Method',
      'Gateway Transaction ID',
      'Fee (BDT)',
      'Donation (BDT)',
      'Total Amount (BDT)',
      'Server Signature',
    ];

    const rows = paidRows.map((r) => [
      r.id,
      r.fullName,
      r.passingYear || 'Current',
      getDhakaDateString(r.registeredAt),
      r.paymentMethod,
      r.transactionId,
      r.registrationFee,
      r.donationAmount,
      r.totalPaid,
      r.serverVerificationSignature || 'VERIFIED_GATEWAY',
    ]);

    return {
      headers,
      rows,
      filename: `PLSCF_Daily_Payment_Analytics_${targetDate || 'All'}.csv`,
    };
  };

  // Export Daily Payment Analytics CSV with formula injection defense
  const handleExportPaymentCSV = () => {
    const { headers, rows, filename } = buildPaymentCsvData();
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [formatCsvRow(headers), ...rows.map((e) => formatCsvRow(e))].join('\n');
    const encoded = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encoded);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePreviewPaymentCSV = () => {
    const { headers, rows, filename } = buildPaymentCsvData();
    setPreviewData({
      kind: 'csv',
      title: 'Payment Analytics CSV Preview',
      filename,
      headers,
      rows,
      totalRows: rows.length,
      onDownload: handleExportPaymentCSV,
    });
  };

  return (
    <div className="space-y-6">
      {/* Sub-tab Navigation */}
      <div className="bg-white rounded-3xl p-4 sm:p-6 border border-slate-200 shadow-xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-2xl border border-slate-200 text-xs font-bold">
          <button
            onClick={() => setActiveSubTab('registrations')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeSubTab === 'registrations'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Daily Registration Analytics (Part 6)</span>
          </button>

          <button
            onClick={() => setActiveSubTab('payments')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl transition-all cursor-pointer ${
              activeSubTab === 'payments'
                ? 'bg-teal-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>Daily Payment Analytics (Part 7)</span>
          </button>
        </div>

        {/* Date Selector for Asia/Dhaka reference (Requirements 6 & 7) */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-slate-600 flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-emerald-600" />
            <span>Asia/Dhaka Reference Date:</span>
          </span>
          <input
            type="date"
            value={targetDate}
            onChange={(e) => setTargetDate(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 font-mono text-xs font-bold"
          />
          <button
            type="button"
            onClick={() =>
              setModalTrigger({
                preset: 'custom',
                title: 'Custom Date Range Analytics',
                subtitle: 'Filter and manage registrations across any Asia/Dhaka date range',
                customStartDate: startDate || targetDate,
                customEndDate: endDate || targetDate,
              })
            }
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <CalendarRange className="w-3.5 h-3.5 text-amber-400" />
            <span>Date Range Explorer</span>
          </button>
        </div>
      </div>

      {/* 1. DAILY REGISTRATION ANALYTICS SUBTAB (Part 6) */}
      {activeSubTab === 'registrations' && (
        <div className="space-y-6">
          {/* 5 Top KPI Cards — Clickable to open interactive registration manager */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <button
              type="button"
              data-testid="daily-card-today"
              onClick={() =>
                setModalTrigger({
                  preset: 'today',
                  title: "Today's Registrations",
                  subtitle: `Registrations recorded on ${targetDate} (Asia/Dhaka)`,
                })
              }
              className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-emerald-800 tracking-wider">
                  TODAY'S REGISTRATIONS
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-emerald-600 opacity-60 group-hover:opacity-100 transition-opacity shrink-0" />
              </div>
              <div className="text-2xl font-black text-emerald-950 font-mono">
                {regAnalytics.todayCount}
              </div>
              <span className="text-[10px] text-emerald-700 block">{targetDate} • Click to manage</span>
            </button>

            <button
              type="button"
              data-testid="daily-card-yesterday"
              onClick={() =>
                setModalTrigger({
                  preset: 'yesterday',
                  title: "Yesterday's Registrations",
                  subtitle: 'Previous day registrations (Asia/Dhaka)',
                })
              }
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-emerald-400 hover:bg-white hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                  YESTERDAY'S
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-600 transition-colors shrink-0" />
              </div>
              <div className="text-2xl font-black text-slate-900 font-mono">
                {regAnalytics.yesterdayCount}
              </div>
              <span className="text-[10px] text-slate-400 group-hover:text-emerald-700 block transition-colors">
                Previous day • Click to manage
              </span>
            </button>

            <button
              type="button"
              data-testid="daily-card-week"
              onClick={() =>
                setModalTrigger({
                  preset: 'this_week',
                  title: "This Week's Registrations",
                  subtitle: 'Trailing 7 days registrations (Asia/Dhaka)',
                })
              }
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-emerald-400 hover:bg-white hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                  THIS WEEK'S
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-600 transition-colors shrink-0" />
              </div>
              <div className="text-2xl font-black text-slate-900 font-mono">
                {regAnalytics.weekCount}
              </div>
              <span className="text-[10px] text-slate-400 group-hover:text-emerald-700 block transition-colors">
                Trailing 7 days • Click to manage
              </span>
            </button>

            <button
              type="button"
              data-testid="daily-card-month"
              onClick={() =>
                setModalTrigger({
                  preset: 'this_month',
                  title: "This Month's Registrations",
                  subtitle: 'Trailing 30 days registrations (Asia/Dhaka)',
                })
              }
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-emerald-400 hover:bg-white hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-emerald-500 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                  THIS MONTH'S
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-emerald-600 transition-colors shrink-0" />
              </div>
              <div className="text-2xl font-black text-slate-900 font-mono">
                {regAnalytics.monthCount}
              </div>
              <span className="text-[10px] text-slate-400 group-hover:text-emerald-700 block transition-colors">
                Trailing 30 days • Click to manage
              </span>
            </button>

            <button
              type="button"
              data-testid="daily-card-total"
              onClick={() =>
                setModalTrigger({
                  preset: 'all',
                  title: 'Total Registrations',
                  subtitle: 'Complete registration directory across all dates',
                })
              }
              className="p-4 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-900 hover:border-amber-400 hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 transition-all text-left text-white space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  TOTAL REGISTRATIONS
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-amber-400 opacity-75 group-hover:opacity-100 transition-opacity shrink-0" />
              </div>
              <div className="text-2xl font-black text-amber-400 font-mono">
                {regAnalytics.totalCount.toLocaleString()}
              </div>
              <span className="text-[10px] text-slate-400 group-hover:text-amber-300 block transition-colors">
                Grand Total • Click to manage
              </span>
            </button>
          </div>

          {/* Breakdown Table Grouped by Graduation Year (Requirement 6) */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                  Registration Counts Grouped by Graduation / Passing Year
                </h3>
                <p className="text-xs text-slate-500">
                  Actual database counts grouped by batch year (Target Audience: 10,000+ students).
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePreviewRegistrationCSV}
                    aria-label="Preview Registration CSV"
                    title="Preview Registration CSV before downloading"
                    className="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-xs font-bold flex items-center justify-center transition-colors cursor-pointer shrink-0"
                  >
                    <Eye className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={handleExportRegistrationCSV}
                    className="flex-1 sm:flex-initial px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>Export Registration CSV</span>
                  </button>
                </div>

                {isAuthorizedForPdfExport && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleExportCompletePDF('preview')}
                      disabled={isExportingPdf}
                      aria-label="Preview complete Registration PDF"
                      title="Preview complete photo-based student registration directory PDF before downloading"
                      className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-50 border border-slate-300 text-slate-800 text-xs font-bold flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                    >
                      {isExportingPdf && activeExportKey === 'ALL' && activeExportMode === 'preview' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => void handleExportCompletePDF('download')}
                      disabled={isExportingPdf}
                      title="Export complete photo-based student registration directory PDF grouped by batch"
                      className="flex-1 sm:flex-initial px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {isExportingPdf && activeExportKey === 'ALL' && activeExportMode === 'download' ? (
                        <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {isExportingPdf && activeExportKey === 'ALL' && activeExportMode === 'download'
                          ? 'Generating PDF...'
                          : 'Export Registration PDF'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Live PDF Export Progress Indicator */}
            {isExportingPdf && pdfProgress && (
              <div
                className="p-4 rounded-2xl bg-slate-900 text-white border border-slate-700 space-y-2.5"
                role="status"
                aria-live="polite"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0" />
                    <span className="text-xs font-bold truncate">{pdfProgress.message}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono font-bold text-amber-400">
                      {pdfProgress.percent}%
                      {pdfProgress.total > 0 && (
                        <span className="text-slate-400 ml-1.5">
                          ({pdfProgress.processed.toLocaleString()}/{pdfProgress.total.toLocaleString()})
                        </span>
                      )}
                    </span>
                    <button
                      onClick={handleCancelPdfExport}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-600/80 text-[11px] font-bold text-slate-200 transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-700 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-200"
                    style={{ width: `${Math.max(4, Math.min(100, pdfProgress.percent))}%` }}
                  />
                </div>
              </div>
            )}

            {/* Export Success / Error Notice */}
            {pdfNotice && !isExportingPdf && (
              <div
                role={pdfNotice.type === 'error' ? 'alert' : 'status'}
                className={`p-3.5 rounded-2xl border flex items-start justify-between gap-3 text-xs font-semibold ${
                  pdfNotice.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-900'
                }`}
              >
                <div className="flex items-start gap-2">
                  {pdfNotice.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <span>{pdfNotice.message}</span>
                </div>
                <button
                  onClick={() => setPdfNotice(null)}
                  className="text-slate-400 hover:text-slate-700 shrink-0 cursor-pointer"
                  aria-label="Dismiss message"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {regAnalytics.yearBreakdown.map((item) => {
                const isCardExporting =
                  isExportingPdf &&
                  activeExportKey === item.year &&
                  activeExportMode === 'download';
                const isCardPreviewing =
                  isExportingPdf &&
                  activeExportKey === item.year &&
                  activeExportMode === 'preview';
                return (
                  <div
                    key={item.year}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      setModalTrigger({
                        preset: 'all',
                        title: `Batch ${item.year} Registrations`,
                        subtitle: `All registrations grouped under ${item.year}`,
                        yearGroupFilter: item.year,
                      })
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setModalTrigger({
                          preset: 'all',
                          title: `Batch ${item.year} Registrations`,
                          subtitle: `All registrations grouped under ${item.year}`,
                          yearGroupFilter: item.year,
                        });
                      }
                    }}
                    className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-2.5 hover:border-emerald-400 hover:bg-white hover:shadow-md transition-all cursor-pointer"
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">Graduation Year</span>
                        <strong className="text-sm font-mono text-slate-900 break-words leading-snug block">
                          {item.year}
                        </strong>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-lg font-black text-emerald-700 font-mono leading-none block">
                          {item.count}
                        </span>
                        <span className="text-[10px] text-slate-400 block mt-0.5">students</span>
                      </div>
                    </div>

                    {isAuthorizedForPdfExport && (
                      <div className="pt-2 border-t border-slate-200/70 flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleExportBatchPDF(item.year, 'preview');
                          }}
                          disabled={isExportingPdf}
                          aria-label={`Preview PDF for ${item.year}`}
                          title={`Preview photo-based PDF directory for ${item.year} (${item.count} students)`}
                          className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-400 text-slate-600 hover:text-emerald-700 text-[11px] font-bold flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                        >
                          {isCardPreviewing ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <Eye className="w-3 h-3 shrink-0" />
                          )}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleExportBatchPDF(item.year, 'download');
                          }}
                          disabled={isExportingPdf}
                          aria-label={`Download PDF for ${item.year}`}
                          title={`Download photo-based PDF directory for ${item.year} (${item.count} students)`}
                          className="flex-1 sm:flex-initial px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-900 hover:text-white border border-slate-200 hover:border-slate-900 text-slate-700 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isCardExporting ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <FileDown className="w-3 h-3 shrink-0" />
                          )}
                          <span>{isCardExporting ? 'Exporting...' : 'Download PDF'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 2. DAILY PAYMENT ANALYTICS SUBTAB (Part 7) */}
      {activeSubTab === 'payments' && (
        <div className="space-y-6">
          {/* Top Payment KPI Cards — Clickable to open paid registrations for that period */}
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
            <button
              type="button"
              data-testid="payment-card-today"
              onClick={() =>
                setModalTrigger({
                  preset: 'today',
                  title: "Today's Verified Payments",
                  subtitle: `Paid registrations on ${targetDate} (Asia/Dhaka)`,
                  paymentStatusFilter: 'paid',
                })
              }
              className="p-4 rounded-2xl bg-teal-50 border border-teal-200 hover:border-teal-400 hover:shadow-md hover:-translate-y-0.5 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-teal-800 tracking-wider">
                  TODAY'S SUCCESSFUL
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-teal-600 opacity-60 group-hover:opacity-100 shrink-0" />
              </div>
              <div className="text-2xl font-black text-teal-950 font-mono">
                {payAnalytics.todayPaymentsCount}
              </div>
              <span className="text-[10px] text-teal-700 block">Verified Payments</span>
            </button>

            <button
              type="button"
              data-testid="payment-card-yesterday"
              onClick={() =>
                setModalTrigger({
                  preset: 'yesterday',
                  title: "Yesterday's Verified Payments",
                  subtitle: 'Previous day paid registrations (Asia/Dhaka)',
                  paymentStatusFilter: 'paid',
                })
              }
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-teal-400 hover:bg-white hover:shadow-md hover:-translate-y-0.5 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                  YESTERDAY'S
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-teal-600 shrink-0" />
              </div>
              <div className="text-2xl font-black text-slate-900 font-mono">
                {payAnalytics.yesterdayPaymentsCount}
              </div>
              <span className="text-[10px] text-slate-400 block">Previous Day</span>
            </button>

            <button
              type="button"
              data-testid="payment-card-week"
              onClick={() =>
                setModalTrigger({
                  preset: 'this_week',
                  title: "This Week's Verified Payments",
                  subtitle: 'Trailing 7 days paid registrations (Asia/Dhaka)',
                  paymentStatusFilter: 'paid',
                })
              }
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-teal-400 hover:bg-white hover:shadow-md hover:-translate-y-0.5 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                  THIS WEEK'S
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-teal-600 shrink-0" />
              </div>
              <div className="text-2xl font-black text-slate-900 font-mono">
                {payAnalytics.weekPaymentsCount}
              </div>
              <span className="text-[10px] text-slate-400 block">Trailing 7 days</span>
            </button>

            <button
              type="button"
              data-testid="payment-card-total-count"
              onClick={() =>
                setModalTrigger({
                  preset: 'all',
                  title: 'All Successful Payments',
                  subtitle: 'Gateway verified paid registrations across all dates',
                  paymentStatusFilter: 'paid',
                })
              }
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-teal-400 hover:bg-white hover:shadow-md hover:-translate-y-0.5 transition-all text-left space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">
                  TOTAL SUCCESSFUL
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-teal-600 shrink-0" />
              </div>
              <div className="text-2xl font-black text-teal-800 font-mono">
                {payAnalytics.totalSuccessfulPayments}
              </div>
              <span className="text-[10px] text-teal-700 block">Gateway Verified</span>
            </button>

            <button
              type="button"
              data-testid="payment-card-total-amount"
              onClick={() =>
                setModalTrigger({
                  preset: 'all',
                  title: 'Total Revenue — Paid Registrations',
                  subtitle: 'All gateway-verified paid registrations contributing to revenue',
                  paymentStatusFilter: 'paid',
                })
              }
              className="p-4 rounded-2xl bg-slate-900 hover:bg-slate-800 border border-slate-900 hover:border-amber-400 hover:shadow-md hover:-translate-y-0.5 transition-all text-left text-white space-y-1 cursor-pointer group"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                  TOTAL AMOUNT COLLECTED
                </span>
                <ArrowUpRight className="w-3.5 h-3.5 text-amber-400 opacity-75 group-hover:opacity-100 shrink-0" />
              </div>
              <div className="text-2xl font-black text-amber-400 font-mono">
                BDT {payAnalytics.totalAmountCollected.toLocaleString()}
              </div>
              <span className="text-[10px] text-slate-400 block">Authoritative Total</span>
            </button>
          </div>

          {/* Payment Breakdown by Graduation Year (Requirement 7) */}
          <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
                  Payment Revenue Breakdown by Graduation Year
                </h3>
                <p className="text-xs text-slate-500">
                  Strictly counts gateway-verified transactions (server-side verified).
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePreviewPaymentCSV}
                  aria-label="Preview Payment CSV"
                  title="Preview Payment CSV before downloading"
                  className="px-2.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-700 text-xs font-bold flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={handleExportPaymentCSV}
                  className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export Payment CSV</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {payAnalytics.paymentByYear.map((item) => (
                <button
                  key={item.year}
                  type="button"
                  onClick={() =>
                    setModalTrigger({
                      preset: 'all',
                      title: `Paid Registrations — ${item.year}`,
                      subtitle: `Verified payments for graduation batch ${item.year}`,
                      paymentStatusFilter: 'paid',
                      yearGroupFilter: item.year,
                    })
                  }
                  className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-teal-400 hover:bg-white hover:shadow-md transition-all flex justify-between items-center text-left cursor-pointer"
                >
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">Graduation Batch</span>
                    <strong className="text-sm font-mono text-slate-900">{item.year}</strong>
                    <span className="text-[10px] text-slate-500 block">{item.count} students paid</span>
                  </div>
                  <div className="text-right">
                    <span className="text-sm font-black text-teal-700 font-mono">
                      BDT {item.amount.toLocaleString()}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* FILTER & DETAILED DATA TABLE */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2">
            <Filter className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              Filtered Records & Date Range Explorer
            </h3>
          </div>

          <span className="text-xs text-slate-500 font-mono font-bold">
            Showing {filteredRegistrations.length} of {registrations.length} records
          </span>
        </div>

        {/* Filters Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-500 mb-1">Search Keyword</label>
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Name, ID, Mobile..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:outline-hidden"
            />
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-500 mb-1">Graduation Year</label>
            <select
              value={graduationYearFilter}
              onChange={(e) => setGraduationYearFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold"
            >
              <option value="ALL">All Graduation Years</option>
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>{yr}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-500 mb-1">From Date (Dhaka)</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-[10px] uppercase font-bold text-slate-500 mb-1">To Date (Dhaka)</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-mono"
            />
          </div>
        </div>

        {/* Desktop Table View (>= 640px) */}
        <div className="hidden sm:block overflow-x-auto pt-2">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                <th className="py-2.5 px-3">Student ID</th>
                <th className="py-2.5 px-3">Full Name</th>
                <th className="py-2.5 px-3">Graduation Year</th>
                <th className="py-2.5 px-3">Registered Date</th>
                <th className="py-2.5 px-3">T-Shirt</th>
                <th className="py-2.5 px-3 text-right">Fee (BDT)</th>
                <th className="py-2.5 px-3 text-center">Payment Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginate(filteredRegistrations, currentPage, pageSize).map((r) => (
                <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                  <td className="py-2 px-3 font-mono font-bold text-slate-900">{r.id}</td>
                  <td className="py-2 px-3 font-semibold text-slate-800">{r.fullName}</td>
                  <td className="py-2 px-3 text-slate-600 font-mono">
                    {r.passingYear || (r.category === 'current' ? 'Current Enrolled' : '—')}
                  </td>
                  <td className="py-2 px-3 text-slate-500 font-mono text-[11px]">
                    {getDhakaDateString(r.registeredAt)}
                  </td>
                  <td className="py-2 px-3 font-mono font-bold text-slate-700">{r.tShirtSize}</td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums">
                    BDT {r.totalPaid.toLocaleString()}
                  </td>
                  <td className="py-2 px-3 text-center">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        r.paymentStatus === 'paid'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {r.paymentStatus}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile Responsive Cards (< 640px) */}
        <div className="sm:hidden space-y-3 pt-2">
          {paginate(filteredRegistrations, currentPage, pageSize).map((r) => (
            <div key={`mobile-daily-${r.id}`} className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-bold text-slate-900 block text-sm truncate">{r.fullName}</span>
                  <span className="font-mono text-xs text-slate-500 font-semibold">{r.id}</span>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                    r.paymentStatus === 'paid'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {r.paymentStatus}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Year / Class</span>
                  <span className="font-medium text-slate-700">
                    {r.passingYear || (r.category === 'current' ? 'Current Enrolled' : '—')}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">T-Shirt</span>
                  <span className="font-mono font-bold text-slate-800">Size {r.tShirtSize}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Registration Date</span>
                  <span className="font-mono text-slate-500 text-[11px]">{getDhakaDateString(r.registeredAt)}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Fee Paid</span>
                  <span className="font-mono font-black text-slate-900 text-sm whitespace-nowrap inline-block tabular-nums">
                    BDT {r.totalPaid.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Global Pagination */}
        <GlobalPagination
          currentPage={currentPage}
          totalRecords={filteredRegistrations.length}
          pageSize={pageSize}
          onPageChange={setCurrentPage}
          onPageSizeChange={setPageSize}
        />
      </div>

      {/* Interactive Registration Management Modal */}
      <DailyAnalyticsRegistrationsModal
        isOpen={Boolean(modalTrigger)}
        onClose={() => setModalTrigger(null)}
        trigger={modalTrigger}
        referenceDate={targetDate}
        registrations={registrations}
        language={language}
        selectedYear={selectedYear}
        currentAdminRole={currentAdminRole}
        adminUser={adminUser}
        tshirtSizes={tshirtSizes}
        isRefreshing={isRefreshingDashboard}
        onRefreshData={onRefreshDashboard}
        onRegistrationUpdated={(updatedReg) => {
          if (!passedRegistrations) {
            setStandaloneRegistrations((prev) =>
              prev.map((r) => (r.id === updatedReg.id ? updatedReg : r))
            );
          }
          onRegistrationUpdated?.(updatedReg);
        }}
        onSelectTicket={onSelectTicket}
        onManagePhoto={onManagePhoto}
        onRequestDelete={onRequestDelete}
        onToggleTShirt={onToggleTShirt}
        onToggleGate={onToggleGate}
        onToggleFood={onToggleFood}
        isTShirtGiven={isTShirtGiven}
        getStudentGateStatus={getStudentGateStatus}
        isMealCollected={isMealCollected}
      />

      {/* Preview Modal for CSV & PDF Downloads */}
      <DailyAnalyticsPreviewModal
        preview={previewData}
        onClose={() => setPreviewData(null)}
      />
    </div>
  );
};
