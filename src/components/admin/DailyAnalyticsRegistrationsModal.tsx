import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Search,
  RefreshCw,
  Download,
  Eye,
  Edit2,
  Trash2,
  Camera,
  Ticket,
  Calendar,
  CheckCircle2,
  AlertCircle,
  RotateCcw,
  Users,
  CreditCard,
  Clock,
  ArrowUpDown,
  Phone,
  Mail,
  MapPin,
  Droplets,
  UserCheck,
  ShieldCheck,
  Loader2,
} from 'lucide-react';
import { Language, RegistrationRecord } from '../../types';
import { SupabaseService } from '../../services/supabase';
import { AppStore } from '../../services/store';
import { IdCardStore } from '../../services/idCardStore';
import { getDhakaDateString, getRegistrationYearGroupKey } from '../../utils/eventRules';
import { formatCsvRow } from '../../utils/security';
import { paginate } from '../../utils/pagination';
import { GlobalPagination } from '../common/GlobalPagination';
import { AdminEditAttendeeModal } from './AdminEditAttendeeModal';
import {
  DailyAnalyticsPreviewModal,
  DailyAnalyticsPreviewData,
} from './DailyAnalyticsPreviewModal';
import {
  DAILY_ANALYTICS_PRESET_LABELS,
  DailyAnalyticsDatePreset,
  DailyAnalyticsModalSort,
  DailyAnalyticsModalTrigger,
  canDeleteDailyAnalyticsRegistrations,
  canEditDailyAnalyticsRegistrations,
  filterAndSortAnalyticsRegistrations,
  formatDhakaDateTime,
  resolveAnalyticsDateRange,
} from '../../utils/dailyAnalyticsModal';

interface DailyAnalyticsRegistrationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  trigger: DailyAnalyticsModalTrigger | null;
  referenceDate: string;
  registrations: RegistrationRecord[];
  language?: Language;
  selectedYear?: number;
  currentAdminRole?: string | null;
  adminUser?: { id?: string; fullName?: string; username?: string; role?: string };
  tshirtSizes?: readonly string[];
  isRefreshing?: boolean;
  onRefreshData?: () => Promise<void> | void;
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

const DEFAULT_TSHIRT_SIZES = ['S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50'] as const;

const PRESET_ORDER: DailyAnalyticsDatePreset[] = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'all',
  'custom',
];

export const DailyAnalyticsRegistrationsModal: React.FC<DailyAnalyticsRegistrationsModalProps> = ({
  isOpen,
  onClose,
  trigger,
  referenceDate,
  registrations,
  language = 'en',
  selectedYear = 2027,
  currentAdminRole = null,
  adminUser,
  tshirtSizes = DEFAULT_TSHIRT_SIZES,
  isRefreshing = false,
  onRefreshData,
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
  const [preset, setPreset] = useState<DailyAnalyticsDatePreset>('today');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'former' | 'current'>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | 'paid' | 'pending' | 'failed' | 'refunded'>('all');
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<'all' | 'approved' | 'pending' | 'rejected'>('all');
  const [yearGroupFilter, setYearGroupFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<DailyAnalyticsModalSort>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [detailRegId, setDetailRegId] = useState<string | null>(null);
  const [editingReg, setEditingReg] = useState<RegistrationRecord | null>(null);
  const [csvPreview, setCsvPreview] = useState<DailyAnalyticsPreviewData | null>(null);
  const [updatingStatusKey, setUpdatingStatusKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const canEdit = canEditDailyAnalyticsRegistrations(currentAdminRole || adminUser?.role);
  const canDelete = canDeleteDailyAnalyticsRegistrations(currentAdminRole || adminUser?.role);

  useEffect(() => {
    if (!isOpen || !trigger) return;
    setPreset(trigger.preset);
    setCustomStartDate(trigger.customStartDate || referenceDate);
    setCustomEndDate(trigger.customEndDate || referenceDate);
    setPaymentStatusFilter(trigger.paymentStatusFilter || 'all');
    setYearGroupFilter(trigger.yearGroupFilter || 'ALL');
    setCategoryFilter('all');
    setApprovalStatusFilter('all');
    setSearchTerm('');
    setSortBy('newest');
    setCurrentPage(1);
    setDetailRegId(null);
    setEditingReg(null);
    setNotice(null);
  }, [isOpen, trigger, referenceDate]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    preset,
    customStartDate,
    customEndDate,
    searchTerm,
    categoryFilter,
    paymentStatusFilter,
    approvalStatusFilter,
    yearGroupFilter,
    sortBy,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editingReg) {
        setEditingReg(null);
      } else if (detailRegId) {
        setDetailRegId(null);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, editingReg, detailRegId, onClose]);

  const resolvedRange = useMemo(
    () => resolveAnalyticsDateRange(preset, referenceDate, customStartDate, customEndDate),
    [preset, referenceDate, customStartDate, customEndDate]
  );

  const availableYearGroups = useMemo(() => {
    const keys = new Set<string>();
    registrations.forEach((r) => {
      keys.add(getRegistrationYearGroupKey(r));
    });
    return Array.from(keys).sort();
  }, [registrations]);

  const filteredRecords = useMemo(
    () =>
      filterAndSortAnalyticsRegistrations(registrations, {
        startDate: resolvedRange.startDate,
        endDate: resolvedRange.endDate,
        searchTerm,
        categoryFilter,
        paymentStatusFilter,
        approvalStatusFilter,
        yearGroupFilter,
        sortBy,
      }),
    [
      registrations,
      resolvedRange.startDate,
      resolvedRange.endDate,
      searchTerm,
      categoryFilter,
      paymentStatusFilter,
      approvalStatusFilter,
      yearGroupFilter,
      sortBy,
    ]
  );

  const pagedRecords = useMemo(
    () => paginate(filteredRecords, currentPage, pageSize),
    [filteredRecords, currentPage, pageSize]
  );

  const summaryStats = useMemo(() => {
    let paidCount = 0;
    let totalAmount = 0;
    filteredRecords.forEach((r) => {
      if (String(r.paymentStatus || '').toLowerCase() === 'paid') {
        paidCount += 1;
        totalAmount += Number(r.totalPaid || 0);
      }
    });
    return {
      total: filteredRecords.length,
      paidCount,
      otherCount: filteredRecords.length - paidCount,
      totalAmount,
    };
  }, [filteredRecords]);

  const detailReg = useMemo(
    () => (detailRegId ? registrations.find((r) => r.id === detailRegId) || null : null),
    [detailRegId, registrations]
  );

  if (!isOpen || !trigger) return null;

  const actor = {
    id: adminUser?.id || 'ADMIN',
    fullName: adminUser?.fullName || adminUser?.username || 'Administrator',
  };

  const handleQuickStatusUpdate = async (
    reg: RegistrationRecord,
    updates: Partial<Pick<RegistrationRecord, 'paymentStatus' | 'registrationApprovalStatus'>>,
    label: string
  ) => {
    if (!canEdit) {
      setNotice({
        type: 'error',
        message: 'Your role has read-only analytics access and cannot modify registration status.',
      });
      return;
    }

    const opKey = `${reg.id}-${label}`;
    setUpdatingStatusKey(opKey);
    setNotice(null);

    try {
      const res = await SupabaseService.adminUpdateRegistration(
        reg.id,
        {
          paymentStatus: updates.paymentStatus ?? reg.paymentStatus,
          registrationApprovalStatus:
            updates.registrationApprovalStatus ?? reg.registrationApprovalStatus ?? 'approved',
        },
        adminUser || actor,
        selectedYear
      );

      if (!res.success || !res.registration) {
        setNotice({
          type: 'error',
          message: res.error || `Failed to update ${label} for ${reg.fullName}.`,
        });
        return;
      }

      const updated = AppStore.applyUpdatedRegistration(res.registration, selectedYear);
      IdCardStore.syncWithRegistrations();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('plscf_registration_updated', { detail: updated }));
      }
      onRegistrationUpdated?.(updated);
      setNotice({
        type: 'success',
        message: `Updated ${label} for ${updated.fullName} (${updated.id}).`,
      });
    } catch (err: any) {
      setNotice({
        type: 'error',
        message: err?.message || `Error updating ${label} for ${reg.fullName}.`,
      });
    } finally {
      setUpdatingStatusKey(null);
    }
  };

  const buildSelectionCsvData = () => {
    const headers = [
      'Registration ID',
      'Full Name',
      'Category',
      'Graduation/Class',
      'Batch',
      'Mobile',
      'Email',
      'T-Shirt Size',
      'Registered Date (Dhaka)',
      'Payment Status',
      'Approval Status',
      'Total Paid (BDT)',
      'Transaction ID',
    ];
    const rows = filteredRecords.map((r) => [
      r.id,
      r.fullName,
      r.category,
      getRegistrationYearGroupKey(r),
      r.batchName,
      r.mobileNumber,
      r.email,
      r.tShirtSize,
      getDhakaDateString(r.registeredAt),
      r.paymentStatus,
      r.registrationApprovalStatus || (r.isManualRegistration ? 'pending' : 'approved'),
      r.totalPaid,
      r.transactionId || '',
    ]);
    return {
      headers,
      rows,
      filename: `PLSCF_Analytics_${preset}_${resolvedRange.startDate || 'All'}.csv`,
    };
  };

  const handleExportSelectionCSV = () => {
    const { headers, rows, filename } = buildSelectionCsvData();
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [formatCsvRow(headers), ...rows.map((row) => formatCsvRow(row))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePreviewSelectionCSV = () => {
    const { headers, rows, filename } = buildSelectionCsvData();
    setCsvPreview({
      kind: 'csv',
      title: 'Filtered Analytics CSV Preview',
      filename,
      headers,
      rows,
      totalRows: rows.length,
      onDownload: handleExportSelectionCSV,
    });
  };

  const handleResetModalFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setPaymentStatusFilter('all');
    setApprovalStatusFilter('all');
    setYearGroupFilter('ALL');
    setSortBy('newest');
  };

  const resolveApproval = (r: RegistrationRecord) =>
    (r.registrationApprovalStatus || (r.isManualRegistration ? 'pending' : 'approved')) as
      | 'approved'
      | 'pending'
      | 'rejected';

  const getTShirtStatus = (r: RegistrationRecord) =>
    isTShirtGiven ? isTShirtGiven(r) : Boolean(r.isTShirtCollected);

  const getGateStatus = (r: RegistrationRecord): 'NOT_ENTERED' | 'ENTRY' | 'BACK' =>
    getStudentGateStatus
      ? getStudentGateStatus(r)
      : r.gateStatus === 'BACK'
      ? 'BACK'
      : r.gateStatus === 'ENTRY' || r.isCheckedIn
      ? 'ENTRY'
      : 'NOT_ENTERED';

  return (
    <>
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-analytics-modal-title"
      data-testid="daily-analytics-registrations-modal"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-4 lg:p-6"
      onClick={onClose}
    >
      <div
        className="bg-white w-full h-[100dvh] sm:h-auto sm:max-h-[92vh] sm:max-w-7xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl border-0 sm:border sm:border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header */}
        <div className="shrink-0 bg-white border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-black uppercase tracking-wider">
                  <Clock className="w-3 h-3" />
                  <span>Asia/Dhaka • {resolvedRange.label}</span>
                </span>
                {yearGroupFilter !== 'ALL' && (
                  <span className="px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-bold">
                    Batch: {yearGroupFilter}
                  </span>
                )}
              </div>
              <h2
                id="daily-analytics-modal-title"
                className="text-lg sm:text-xl font-black text-slate-900 tracking-tight truncate"
              >
                {trigger.title} — Registration Management
              </h2>
              {trigger.subtitle && (
                <p className="text-xs text-slate-500">{trigger.subtitle}</p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onRefreshData && (
                <button
                  type="button"
                  onClick={() => void onRefreshData()}
                  disabled={isRefreshing}
                  aria-label="Refresh analytics data"
                  className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              )}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePreviewSelectionCSV}
                  disabled={filteredRecords.length === 0}
                  aria-label="Preview CSV"
                  title="Preview CSV before downloading"
                  className="px-2.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 disabled:bg-slate-100 border border-emerald-200 disabled:border-slate-200 text-emerald-700 disabled:text-slate-400 text-xs font-bold flex items-center justify-center cursor-pointer disabled:cursor-not-allowed"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleExportSelectionCSV}
                  disabled={filteredRecords.length === 0}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Export CSV</span>
                </button>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close analytics modal"
                className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-500">Matching</span>
              <strong data-testid="modal-matching-count" className="text-sm font-black font-mono text-slate-900">
                {summaryStats.total}
              </strong>
            </div>
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
              <span className="text-[11px] font-bold text-emerald-700">Paid</span>
              <strong className="text-sm font-black font-mono text-emerald-900">
                {summaryStats.paidCount}
              </strong>
            </div>
            <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 flex items-center justify-between">
              <span className="text-[11px] font-bold text-amber-700">Pending / Other</span>
              <strong className="text-sm font-black font-mono text-amber-900">
                {summaryStats.otherCount}
              </strong>
            </div>
            <div className="px-3 py-2 rounded-xl bg-slate-900 text-white flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-300">Collected</span>
              <strong className="text-sm font-black font-mono text-amber-400">
                ৳{summaryStats.totalAmount.toLocaleString()}
              </strong>
            </div>
          </div>

          {/* Date Preset Selector Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_ORDER.map((p) => {
              const active = preset === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPreset(p)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer border ${
                    active
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {DAILY_ANALYTICS_PRESET_LABELS[p]}
                </button>
              );
            })}
          </div>

          {/* Custom Date Range Inputs */}
          {preset === 'custom' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <div>
                <label
                  htmlFor="analytics-modal-from-date"
                  className="block text-[10px] font-bold uppercase text-slate-500 mb-1"
                >
                  From Date (Asia/Dhaka)
                </label>
                <input
                  id="analytics-modal-from-date"
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                />
              </div>
              <div>
                <label
                  htmlFor="analytics-modal-to-date"
                  className="block text-[10px] font-bold uppercase text-slate-500 mb-1"
                >
                  To Date (Asia/Dhaka)
                </label>
                <input
                  id="analytics-modal-to-date"
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                />
              </div>
            </div>
          )}

          {/* Search, Filter & Sort Toolbar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search name, ID, mobile, batch, TxID..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden"
              />
            </div>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
            >
              <option value="all">All Categories</option>
              <option value="former">Alumni / Former</option>
              <option value="current">Current Student</option>
            </select>

            <select
              aria-label="Filter by payment status"
              value={paymentStatusFilter}
              onChange={(e) => setPaymentStatusFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
            >
              <option value="all">All Payment Statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="refunded">Refunded</option>
            </select>

            <select
              aria-label="Filter by approval status"
              value={approvalStatusFilter}
              onChange={(e) => setApprovalStatusFilter(e.target.value as any)}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
            >
              <option value="all">All Approval Statuses</option>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  aria-label="Sort registrations"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as DailyAnalyticsModalSort)}
                  className="w-full pl-7 pr-2 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700"
                >
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First</option>
                  <option value="name_asc">Name (A–Z)</option>
                  <option value="amount_desc">Amount (High–Low)</option>
                  <option value="serial_asc">Card Serial ↑</option>
                </select>
              </div>

              {(searchTerm ||
                categoryFilter !== 'all' ||
                paymentStatusFilter !== 'all' ||
                approvalStatusFilter !== 'all' ||
                yearGroupFilter !== 'ALL' ||
                sortBy !== 'newest') && (
                <button
                  type="button"
                  onClick={handleResetModalFilters}
                  title="Reset modal filters"
                  className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {availableYearGroups.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500 shrink-0">Batch / Year:</span>
              <select
                aria-label="Filter by graduation batch"
                value={yearGroupFilter}
                onChange={(e) => setYearGroupFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 max-w-xs"
              >
                <option value="ALL">All Batches & Classes</option>
                {availableYearGroups.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/70">
          {/* Status / Action Feedback Notification */}
          {notice && (
            <div
              role={notice.type === 'error' ? 'alert' : 'status'}
              className={`p-3 rounded-2xl border flex items-center justify-between gap-3 text-xs font-bold ${
                notice.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2">
                {notice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                )}
                <span>{notice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {isRefreshing && filteredRecords.length === 0 ? (
            <div className="py-16 text-center space-y-3" role="status">
              <Loader2 className="w-8 h-8 animate-spin text-emerald-600 mx-auto" />
              <p className="text-xs font-semibold text-slate-500">
                Synchronizing registration records...
              </p>
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="p-10 rounded-2xl bg-white border border-slate-200 text-center space-y-3">
              <Users className="w-9 h-9 text-slate-300 mx-auto" />
              <h3 className="text-sm font-black text-slate-800">
                No registrations found for this period
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                No registration records matched {resolvedRange.label} with the active filters.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleResetModalFilters}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Clear Filters
                </button>
                {preset !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setPreset('all')}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Show All Time
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Desktop Table View */}
              <div className="hidden md:block bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-2xs">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                      <th className="py-3 px-3">Student & ID</th>
                      <th className="py-3 px-3">Batch / Contact</th>
                      <th className="py-3 px-3">Registered (Dhaka)</th>
                      <th className="py-3 px-3">Payment</th>
                      <th className="py-3 px-3">Approval</th>
                      <th className="py-3 px-3">Ops (Kit / Gate / Food)</th>
                      <th className="py-3 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedRecords.map((reg) => {
                      const approval = resolveApproval(reg);
                      const tshirtDone = getTShirtStatus(reg);
                      const gateStatus = getGateStatus(reg);
                      const isPayBusy = updatingStatusKey === `${reg.id}-Payment Status`;
                      const isApprBusy = updatingStatusKey === `${reg.id}-Approval Status`;

                      return (
                        <tr key={reg.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3 px-3 align-top">
                            <div className="flex items-start gap-2.5">
                              {reg.photoUrl ? (
                                <img
                                  src={reg.photoUrl}
                                  alt={reg.fullName}
                                  className="w-9 h-9 rounded-xl object-cover border border-slate-200 shrink-0"
                                />
                              ) : (
                                <div className="w-9 h-9 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 font-black text-xs flex items-center justify-center shrink-0">
                                  {(reg.fullName || 'S').trim().charAt(0)}
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate max-w-[180px]">
                                  {reg.fullName}
                                </div>
                                <div className="font-mono text-[11px] font-bold text-emerald-700">
                                  {reg.id}
                                </div>
                                {reg.cardSerialNumber && (
                                  <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded bg-amber-50 border border-amber-200 text-amber-900 font-mono text-[9px] font-black">
                                    Serial #{reg.cardSerialNumber}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 align-top">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                reg.category === 'former'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-teal-100 text-teal-800'
                              }`}
                            >
                              {reg.category === 'former' ? 'Alumni' : 'Current'}
                            </span>
                            <div className="font-semibold text-slate-800 mt-1">
                              {getRegistrationYearGroupKey(reg)}
                            </div>
                            <div className="font-mono text-[11px] text-slate-600">{reg.mobileNumber}</div>
                          </td>

                          <td className="py-3 px-3 align-top whitespace-nowrap font-mono text-[11px] text-slate-600">
                            <div>{getDhakaDateString(reg.registeredAt)}</div>
                            <div className="text-[10px] text-slate-400">
                              {formatDhakaDateTime(reg.registeredAt)}
                            </div>
                          </td>

                          <td className="py-3 px-3 align-top space-y-1">
                            <div className="font-mono font-black text-slate-900">
                              ৳{Number(reg.totalPaid || 0).toLocaleString()}
                            </div>
                            {canEdit ? (
                              <select
                                aria-label={`Payment status for ${reg.fullName}`}
                                value={reg.paymentStatus}
                                disabled={isPayBusy}
                                onChange={(e) =>
                                  void handleQuickStatusUpdate(
                                    reg,
                                    { paymentStatus: e.target.value as RegistrationRecord['paymentStatus'] },
                                    'Payment Status'
                                  )
                                }
                                className={`px-2 py-1 rounded-lg border text-[10px] font-black uppercase cursor-pointer ${
                                  reg.paymentStatus === 'paid'
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                    : reg.paymentStatus === 'pending'
                                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                                    : 'bg-rose-50 border-rose-300 text-rose-800'
                                }`}
                              >
                                <option value="paid">paid</option>
                                <option value="pending">pending</option>
                                <option value="failed">failed</option>
                                <option value="refunded">refunded</option>
                              </select>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-100 text-slate-700">
                                {reg.paymentStatus}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top">
                            {canEdit ? (
                              <select
                                aria-label={`Approval status for ${reg.fullName}`}
                                value={approval}
                                disabled={isApprBusy}
                                onChange={(e) =>
                                  void handleQuickStatusUpdate(
                                    reg,
                                    {
                                      registrationApprovalStatus: e.target.value as
                                        | 'approved'
                                        | 'pending'
                                        | 'rejected',
                                    },
                                    'Approval Status'
                                  )
                                }
                                className={`px-2 py-1 rounded-lg border text-[10px] font-black uppercase cursor-pointer ${
                                  approval === 'approved'
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                    : approval === 'pending'
                                    ? 'bg-amber-50 border-amber-300 text-amber-800'
                                    : 'bg-rose-50 border-rose-300 text-rose-800'
                                }`}
                              >
                                <option value="approved">approved</option>
                                <option value="pending">pending</option>
                                <option value="rejected">rejected</option>
                              </select>
                            ) : (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-100 text-slate-700">
                                {approval}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 align-top">
                            <div className="flex flex-wrap items-center gap-1">
                              {onToggleTShirt && canEdit ? (
                                <button
                                  type="button"
                                  onClick={() => void onToggleTShirt(reg.id, tshirtDone)}
                                  className={`px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${
                                    tshirtDone
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-amber-100 text-amber-900 border border-amber-300'
                                  }`}
                                  title="Toggle T-Shirt collection status"
                                >
                                  {reg.tShirtSize} • {tshirtDone ? 'Given' : 'Pending'}
                                </button>
                              ) : (
                                <span className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-100 text-slate-700">
                                  {reg.tShirtSize}
                                </span>
                              )}

                              {onToggleGate && canEdit ? (
                                <button
                                  type="button"
                                  onClick={() => void onToggleGate(reg, gateStatus)}
                                  className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                                    gateStatus === 'ENTRY'
                                      ? 'bg-emerald-600 text-white'
                                      : gateStatus === 'BACK'
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-slate-100 text-slate-700 border border-slate-300'
                                  }`}
                                  title="Toggle Gate attendance status"
                                >
                                  {gateStatus}
                                </button>
                              ) : null}

                              {onToggleFood && canEdit && (
                                <div className="flex items-center gap-0.5">
                                  {(['breakfast', 'lunch', 'dinner'] as const).map((meal) => {
                                    const collected = isMealCollected
                                      ? isMealCollected(reg, meal)
                                      : false;
                                    return (
                                      <button
                                        key={meal}
                                        type="button"
                                        onClick={() => void onToggleFood(reg, meal)}
                                        title={`Toggle ${meal}`}
                                        className={`w-6 h-6 rounded text-[10px] font-black text-white cursor-pointer ${
                                          collected ? 'bg-emerald-600' : 'bg-rose-500'
                                        }`}
                                      >
                                        {meal[0].toUpperCase()}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setDetailRegId(reg.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                title="View complete registration details"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>View</span>
                              </button>
                              {onSelectTicket && (
                                <button
                                  type="button"
                                  onClick={() => onSelectTicket(reg)}
                                  className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                                  title="View Digital Ticket"
                                >
                                  <Ticket className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onManagePhoto && canEdit && (
                                <button
                                  type="button"
                                  onClick={() => onManagePhoto(reg)}
                                  className="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 cursor-pointer"
                                  title="Manage Student Photo"
                                >
                                  <Camera className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => setEditingReg(reg)}
                                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                  title="Edit Registration"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {onRequestDelete && canDelete && (
                                <button
                                  type="button"
                                  onClick={() => onRequestDelete(reg)}
                                  className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                                  title="Delete Registration"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card List View */}
              <div className="md:hidden space-y-2.5">
                {pagedRecords.map((reg) => {
                  const approval = resolveApproval(reg);
                  return (
                    <div
                      key={`mobile-modal-${reg.id}`}
                      className="p-4 rounded-2xl bg-white border border-slate-200 shadow-2xs space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] font-bold text-emerald-700 block">
                            {reg.id} • {getDhakaDateString(reg.registeredAt)}
                          </span>
                          <h4 className="font-black text-sm text-slate-900 truncate">
                            {reg.fullName}
                          </h4>
                          <p className="text-xs text-slate-500">
                            {getRegistrationYearGroupKey(reg)} • {reg.mobileNumber}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-mono font-black text-sm text-slate-900 block">
                            ৳{Number(reg.totalPaid || 0).toLocaleString()}
                          </span>
                          <span
                            className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                              reg.paymentStatus === 'paid'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {reg.paymentStatus}
                          </span>
                        </div>
                      </div>

                      {canEdit && (
                        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                          <div>
                            <span className="text-[10px] font-bold text-slate-400 uppercase block mb-0.5">
                              Payment Status
                            </span>
                            <select
                              aria-label={`Mobile payment status for ${reg.fullName}`}
                              value={reg.paymentStatus}
                              onChange={(e) =>
                                void handleQuickStatusUpdate(
                                  reg,
                                  { paymentStatus: e.target.value as RegistrationRecord['paymentStatus'] },
                                  'Payment Status'
                                )
                              }
                              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                            >
                              <option value="paid">paid</option>
                              <option value="pending">pending</option>
                              <option value="failed">failed</option>
                              <option value="refunded">refunded</option>
                            </select>
                          </div>
                          <div>
                            <span className="text-[10px] font-bold text-slate-400 uppercase block mb-0.5">
                              Approval
                            </span>
                            <select
                              aria-label={`Mobile approval status for ${reg.fullName}`}
                              value={approval}
                              onChange={(e) =>
                                void handleQuickStatusUpdate(
                                  reg,
                                  {
                                    registrationApprovalStatus: e.target.value as
                                      | 'approved'
                                      | 'pending'
                                      | 'rejected',
                                  },
                                  'Approval Status'
                                )
                              }
                              className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                            >
                              <option value="approved">approved</option>
                              <option value="pending">pending</option>
                              <option value="rejected">rejected</option>
                            </select>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => setDetailRegId(reg.id)}
                          className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Details</span>
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setEditingReg(reg)}
                            className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                        {onSelectTicket && (
                          <button
                            type="button"
                            onClick={() => onSelectTicket(reg)}
                            className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Ticket className="w-3.5 h-3.5" />
                            <span>Ticket</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <GlobalPagination
                currentPage={currentPage}
                totalRecords={filteredRecords.length}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={setPageSize}
                language={language}
              />
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 bg-white border-t border-slate-200 px-4 py-3 sm:px-6 flex items-center justify-between gap-2 text-xs text-slate-500">
          <span>
            Showing {pagedRecords.length} of {filteredRecords.length} matching records
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>

      {/* Stacked Complete Registration Detail Modal */}
      {detailReg && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="analytics-reg-detail-title"
          data-testid="daily-analytics-detail-modal"
          className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setDetailRegId(null)}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50">
              <div className="flex items-center gap-3 min-w-0">
                {detailReg.photoUrl ? (
                  <img
                    src={detailReg.photoUrl}
                    alt={detailReg.fullName}
                    className="w-12 h-12 rounded-2xl object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-2xl bg-sky-100 text-sky-800 font-black text-base flex items-center justify-center shrink-0">
                    {(detailReg.fullName || 'S').trim().charAt(0)}
                  </div>
                )}
                <div className="min-w-0">
                  <span className="font-mono text-xs font-bold text-emerald-700 block">
                    {detailReg.id}
                    {detailReg.cardSerialNumber ? ` • Serial #${detailReg.cardSerialNumber}` : ''}
                  </span>
                  <h3 id="analytics-reg-detail-title" className="text-base font-black text-slate-900 truncate">
                    {detailReg.fullName}
                  </h3>
                  {detailReg.fullNameBn && (
                    <span className="text-xs text-slate-500 block">{detailReg.fullNameBn}</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailRegId(null)}
                aria-label="Close registration details"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-black uppercase tracking-wider text-[10px] text-slate-500 flex items-center gap-1">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Identity & Academic</span>
                  </div>
                  <p><strong>Category:</strong> {detailReg.category === 'former' ? 'Alumni / Former' : 'Current Student'}</p>
                  <p><strong>Batch / Group:</strong> {getRegistrationYearGroupKey(detailReg)} ({detailReg.batchName})</p>
                  {detailReg.passingYear && <p><strong>Passing Year:</strong> {detailReg.passingYear}</p>}
                  {detailReg.currentClass && <p><strong>Current Class:</strong> {detailReg.currentClass}</p>}
                  {detailReg.lastClassAttended && <p><strong>Last Class:</strong> {detailReg.lastClassAttended}</p>}
                  {detailReg.studentId && <p><strong>Student ID:</strong> <span className="font-mono">{detailReg.studentId}</span></p>}
                  {detailReg.bloodGroup && (
                    <p className="flex items-center gap-1">
                      <Droplets className="w-3.5 h-3.5 text-rose-500" />
                      <strong>Blood Group:</strong> {detailReg.bloodGroup}
                    </p>
                  )}
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="font-black uppercase tracking-wider text-[10px] text-slate-500 flex items-center gap-1">
                    <Phone className="w-3.5 h-3.5 text-sky-600" />
                    <span>Contact & Registration</span>
                  </div>
                  <p className="flex items-center gap-1">
                    <Phone className="w-3 h-3 text-slate-400" />
                    <span className="font-mono">{detailReg.mobileNumber}</span>
                  </p>
                  {detailReg.email && (
                    <p className="flex items-center gap-1 break-all">
                      <Mail className="w-3 h-3 text-slate-400 shrink-0" />
                      <span>{detailReg.email}</span>
                    </p>
                  )}
                  {detailReg.address && (
                    <p className="flex items-start gap-1">
                      <MapPin className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                      <span>{detailReg.address}</span>
                    </p>
                  )}
                  <p className="flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    <span>{formatDhakaDateTime(detailReg.registeredAt)} (Asia/Dhaka)</span>
                  </p>
                  <p><strong>T-Shirt:</strong> {detailReg.tShirtSize} ({getTShirtStatus(detailReg) ? 'Given' : 'Pending'})</p>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-1.5">
                <div className="font-black uppercase tracking-wider text-[10px] text-emerald-800 flex items-center gap-1">
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Payment & Verification</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div><span className="text-slate-500 block text-[10px]">Reg Fee</span><strong>৳{detailReg.registrationFee}</strong></div>
                  <div><span className="text-slate-500 block text-[10px]">Donation</span><strong>৳{detailReg.donationAmount}</strong></div>
                  <div><span className="text-slate-500 block text-[10px]">Total Paid</span><strong className="font-mono text-emerald-900">৳{detailReg.totalPaid}</strong></div>
                  <div><span className="text-slate-500 block text-[10px]">Method</span><strong className="uppercase">{detailReg.paymentMethod}</strong></div>
                </div>
                <p><strong>Payment Status:</strong> <span className="uppercase font-bold">{detailReg.paymentStatus}</span> • <strong>Approval:</strong> <span className="uppercase font-bold">{resolveApproval(detailReg)}</span></p>
                {detailReg.transactionId && <p><strong>Transaction ID:</strong> <span className="font-mono">{detailReg.transactionId}</span></p>}
                {detailReg.gatewayInvoiceNumber && <p><strong>Invoice:</strong> <span className="font-mono">{detailReg.gatewayInvoiceNumber}</span></p>}
              </div>

              {detailReg.hasParent && (
                <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-1">
                  <div className="font-black uppercase tracking-wider text-[10px] text-amber-800 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Accompanying Guardian</span>
                  </div>
                  <p><strong>Name:</strong> {detailReg.parentName || '—'} ({detailReg.parentRelation || 'Guardian'})</p>
                  {detailReg.parentPhone && <p><strong>Mobile:</strong> <span className="font-mono">{detailReg.parentPhone}</span></p>}
                </div>
              )}

              {detailReg.notes && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <strong className="block text-[10px] uppercase text-slate-500 mb-0.5">Admin Notes</strong>
                  <p className="text-slate-700">{detailReg.notes}</p>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setEditingReg(detailReg)}
                    className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Edit Registration</span>
                  </button>
                )}
                {onSelectTicket && (
                  <button
                    type="button"
                    onClick={() => onSelectTicket(detailReg)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ticket className="w-3.5 h-3.5" />
                    <span>View Ticket</span>
                  </button>
                )}
                {onManagePhoto && canEdit && (
                  <button
                    type="button"
                    onClick={() => onManagePhoto(detailReg)}
                    className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Photo</span>
                  </button>
                )}
                {onRequestDelete && canDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailRegId(null);
                      onRequestDelete(detailReg);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setDetailRegId(null)}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer ml-auto"
              >
                Back to List
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reused Authoritative Edit Modal */}
      {editingReg && (
        <div className="relative z-[70]">
          <AdminEditAttendeeModal
            key={editingReg.id}
            registration={editingReg}
            language={language}
            selectedYear={selectedYear}
            adminUser={adminUser || { id: actor.id, fullName: actor.fullName, role: currentAdminRole || undefined }}
            tshirtSizes={tshirtSizes}
            onClose={() => setEditingReg(null)}
            onSaved={(updatedReg) => {
              setEditingReg(null);
              if (typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent('plscf_registration_updated', { detail: updatedReg }));
              }
              onRegistrationUpdated?.(updatedReg);
              setNotice({
                type: 'success',
                message: `Saved changes for ${updatedReg.fullName} (${updatedReg.id}).`,
              });
            }}
          />
        </div>
      )}

      {/* CSV Preview Modal */}
      <DailyAnalyticsPreviewModal
        preview={csvPreview}
        onClose={() => setCsvPreview(null)}
      />
    </>
  );
};
