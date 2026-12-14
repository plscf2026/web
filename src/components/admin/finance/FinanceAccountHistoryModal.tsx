import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  RefreshCw,
  Download,
  Printer,
  FileText,
  Search,
  RotateCcw,
  MoreVertical,
  Eye,
  Edit2,
  XCircle,
  Trash2,
  ShieldCheck,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
  SlidersHorizontal,
  Wallet,
  Landmark,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import {
  FinanceAccountBucket,
  FinanceAccountHistoryFilter,
  FinanceAccountHistoryItem,
  FinanceAccountHistorySummary,
  FinanceCategory,
  FinanceExpenseDocument,
  FinanceExpenseRecord,
  FinanceHandCashCollection,
  FinanceKpiMetrics,
  FinanceQuickDatePreset,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { CentralFinanceReportService } from '../../../services/centralFinanceReportService';
import {
  formatBdtAmount,
  getAsiaDhakaQuickDateRange,
} from '../../../utils/centralFinanceRules';
import { GlobalPagination } from '../../common/GlobalPagination';
import { FinanceDocumentViewerModal } from './FinanceDocumentViewerModal';
import { FinanceHandCashModal } from './FinanceHandCashModal';
import { FinanceExpenseEntryModal } from './FinanceExpenseEntryModal';
import {
  FinanceTxDetailAndAuditModal,
  FinanceTxEditModal,
  FinanceTxVoidDeleteModal,
} from './FinanceTxActionDialogs';
import { Language } from '../../../types';

interface FinanceAccountHistoryModalProps {
  isOpen: boolean;
  bucket: FinanceAccountBucket | null;
  onClose: () => void;
  metrics: FinanceKpiMetrics;
  categories: FinanceCategory[];
  language?: Language;
  onDataChanged: () => void;
}

const EMPTY_SUMMARY: FinanceAccountHistorySummary = {
  openingBalance: 0,
  totalCredits: 0,
  totalDebits: 0,
  closingBalance: 0,
  unallocatedSettlementAmount: 0,
  onlineGrossCollection: 0,
  onlineGatewayCharges: 0,
  onlineNetCollection: 0,
  activeCount: 0,
  voidedCount: 0,
  deletedCount: 0,
  correctedCount: 0,
};

export const FinanceAccountHistoryModal: React.FC<FinanceAccountHistoryModalProps> = ({
  isOpen,
  bucket,
  onClose,
  metrics,
  categories,
  language = 'en',
  onDataChanged,
}) => {
  const isBn = language === 'bn';
  const defaultMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  const [quickPreset, setQuickPreset] = useState<FinanceQuickDatePreset>('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState<FinanceAccountHistoryFilter>({
    search: '',
    dateFrom: '',
    dateTo: '',
    txType: 'ALL',
    flowType: 'ALL',
    paymentStatus: 'ALL',
    lifecycleState: 'ALL',
    minAmount: '',
    maxAmount: '',
    sortOrder: 'DESC',
    page: 1,
    pageSize: defaultMobile ? 10 : 20,
  });
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);
  const [summary, setSummary] = useState<FinanceAccountHistorySummary>(EMPTY_SUMMARY);
  const [items, setItems] = useState<FinanceAccountHistoryItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);

  // Action menus & expanded mobile cards
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [expandedCardKeys, setExpandedCardKeys] = useState<Record<string, boolean>>({});

  // Sub-modals
  const [detailTarget, setDetailTarget] = useState<{
    item: FinanceAccountHistoryItem;
    tab: 'DETAILS' | 'AUDIT';
  } | null>(null);
  const [voidDeleteTarget, setVoidDeleteTarget] = useState<{
    item: FinanceAccountHistoryItem;
    mode: 'VOID' | 'DELETE' | 'AUTHORIZED_REFUND';
  } | null>(null);
  const [editTreasuryItem, setEditTreasuryItem] = useState<FinanceAccountHistoryItem | null>(null);
  const [editingExpense, setEditingExpense] = useState<FinanceExpenseRecord | null>(null);
  const [editingHandCash, setEditingHandCash] = useState<FinanceHandCashCollection | null>(null);
  const [docViewerState, setDocViewerState] = useState<{
    docs: FinanceExpenseDocument[];
    expenseCode: string;
    initialDocId?: string;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  // Close three-dot dropdown on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuKey(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Reset filters whenever bucket switches
  useEffect(() => {
    if (!isOpen || !bucket) return;
    setQuickPreset('ALL');
    setSearchInput('');
    setOpenMenuKey(null);
    setFilters({
      search: '',
      dateFrom: '',
      dateTo: '',
      txType: 'ALL',
      flowType: 'ALL',
      paymentStatus: 'ALL',
      lifecycleState: 'ALL',
      minAmount: '',
      maxAmount: '',
      sortOrder: 'DESC',
      page: 1,
      pageSize: defaultMobile ? 10 : 20,
    });
  }, [isOpen, bucket]);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((prev) =>
        prev.search === searchInput ? prev : { ...prev, search: searchInput, page: 1 }
      );
    }, 260);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadHistory = useCallback(async () => {
    if (!isOpen || !bucket) return;
    setLoading(true);
    setError('');
    const res = await CentralFinanceService.getAccountHistory(bucket, filters);
    if (!res.success) {
      setError(res.error || 'Failed to load transaction history.');
      setItems([]);
      setTotalCount(0);
    } else {
      setSummary(res.summary);
      setItems(res.items);
      setTotalCount(res.totalCount);
    }
    setLoading(false);
  }, [isOpen, bucket, filters]);

  // Reload whenever filters or parent metrics recompute (Realtime sync)
  useEffect(() => {
    void loadHistory();
  }, [loadHistory, metrics.computedAt]);

  if (!isOpen || !bucket) return null;

  const notifyAndRefresh = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 4000);
    void loadHistory();
    onDataChanged();
  };

  const applyQuickPreset = (preset: FinanceQuickDatePreset) => {
    setQuickPreset(preset);
    if (preset === 'CUSTOM') return;
    const range = getAsiaDhakaQuickDateRange(preset);
    setFilters((prev) => ({
      ...prev,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      page: 1,
    }));
  };

  const resetAllFilters = () => {
    setQuickPreset('ALL');
    setSearchInput('');
    setFilters({
      search: '',
      dateFrom: '',
      dateTo: '',
      txType: 'ALL',
      flowType: 'ALL',
      paymentStatus: 'ALL',
      lifecycleState: 'ALL',
      minAmount: '',
      maxAmount: '',
      sortOrder: 'DESC',
      page: 1,
      pageSize: filters.pageSize || (defaultMobile ? 10 : 20),
    });
  };

  const handleExport = async (format: 'csv' | 'pdf' | 'print') => {
    setExporting(format);
    try {
      const ds = await CentralFinanceReportService.buildAccountHistoryDataset(bucket, filters, summary);
      const prefix = `PLSCF_2027_${bucket}_HISTORY`;
      if (format === 'csv') CentralFinanceReportService.exportDatasetAsCsv(ds, prefix);
      if (format === 'pdf') CentralFinanceReportService.exportDatasetAsPdf(ds, prefix);
      if (format === 'print') CentralFinanceReportService.printDataset(ds);
    } finally {
      setExporting(null);
    }
  };

  const handleOpenReceipt = async (item: FinanceAccountHistoryItem) => {
    setOpenMenuKey(null);
    if (item.entity_kind === 'EXPENSE') {
      const res = await CentralFinanceService.getExpenseDocumentsAndHistory(item.entity_id);
      if (res.documents.length > 0) {
        setDocViewerState({
          docs: res.documents,
          expenseCode: item.tx_code,
          initialDocId: item.primary_doc_id || res.documents[0].id,
        });
      } else {
        setDetailTarget({ item, tab: 'DETAILS' });
      }
      return;
    }
    setDetailTarget({ item, tab: 'DETAILS' });
  };

  const handleOpenEdit = (item: FinanceAccountHistoryItem) => {
    setOpenMenuKey(null);
    const raw = item.raw_payload || {};
    if (item.entity_kind === 'EXPENSE') {
      setEditingExpense(raw as FinanceExpenseRecord);
      return;
    }
    if (item.entity_kind === 'HAND_CASH') {
      setEditingHandCash(raw as FinanceHandCashCollection);
      return;
    }
    if (
      item.entity_kind === 'CASH_LEDGER' ||
      item.entity_kind === 'BANK_SETTLEMENT' ||
      item.entity_kind === 'ONLINE_REGISTRATION' ||
      item.entity_kind === 'ONLINE_DONATION'
    ) {
      setEditTreasuryItem(item);
      return;
    }
    setDetailTarget({ item, tab: 'DETAILS' });
  };

  const headerTheme =
    bucket === 'CASH'
      ? {
          bg: 'bg-emerald-950',
          accent: 'text-emerald-300',
          titleEn: 'Available Cash — Transaction History',
          titleBn: 'হাতে থাকা নগদ — লেনদেনের ইতিহাস',
          subEn: 'Physical Hand Cash ledger, inflows, transfers & cash expenses',
          Icon: Wallet,
        }
      : bucket === 'BANK'
      ? {
          bg: 'bg-slate-900',
          accent: 'text-sky-300',
          titleEn: 'Available Bank Balance — Transaction History',
          titleBn: 'ব্যাংক ব্যালেন্স — লেনদেনের ইতিহাস',
          subEn: 'Verified gateway bank settlements, Cash ↔ Bank deposits & bank expenses',
          Icon: Landmark,
        }
      : {
          bg: 'bg-amber-950',
          accent: 'text-amber-300',
          titleEn: 'Pending Gateway Settlement — Transaction History',
          titleBn: 'বকেয়া গেটওয়ে সেটেলমেন্ট — লেনদেনের ইতিহাস',
          subEn: 'Verified online registrations & donations vs PayStation bank settlements',
          Icon: Clock,
        };

  const HeaderIcon = headerTheme.Icon;

  const txTypeOptions =
    bucket === 'CASH'
      ? [
          { value: 'ALL', label: 'All Types' },
          { value: 'OPENING_BALANCE', label: 'Opening Cash Balance' },
          { value: 'CASH_REGISTRATION', label: 'Hand Cash Registration' },
          { value: 'CASH_DONATION', label: 'Hand Cash Donation' },
          { value: 'CASH_REG_AND_DONATION', label: 'Combined Reg + Donation' },
          { value: 'CASH_RECEIVED', label: 'Other Cash Received' },
          { value: 'BANK_TO_CASH', label: 'Bank-to-Cash Transfer' },
          { value: 'CASH_TO_BANK', label: 'Cash-to-Bank Transfer' },
          { value: 'CASH_EXPENSE', label: 'Cash Expense' },
          { value: 'CASH_REIMBURSEMENT', label: 'Cash Reimbursement' },
          { value: 'CASH_ADJUSTMENT_ADD', label: 'Cash Adjustment (+)' },
          { value: 'CASH_ADJUSTMENT_DEDUCT', label: 'Cash Adjustment (-)' },
          { value: 'CASH_MANUAL_ADJUSTMENT', label: 'Manual Cash Adjustment' },
          { value: 'DELETED_RECORD', label: 'Deleted Records' },
        ]
      : bucket === 'BANK'
      ? [
          { value: 'ALL', label: 'All Types' },
          { value: 'OPENING_BALANCE', label: 'Opening Bank Balance' },
          { value: 'BANK_SETTLEMENT', label: 'Verified Bank Settlement' },
          { value: 'CASH_TO_BANK', label: 'Cash-to-Bank Deposit' },
          { value: 'BANK_TO_CASH', label: 'Bank-to-Cash Withdrawal' },
          { value: 'BANK_EXPENSE', label: 'Bank Expense' },
          { value: 'BANK_REIMBURSEMENT', label: 'Bank Reimbursement' },
          { value: 'BANK_MANUAL_ADJUSTMENT', label: 'Manual Bank Adjustment' },
          { value: 'DELETED_RECORD', label: 'Deleted Records' },
        ]
      : [
          { value: 'ALL', label: 'All Types' },
          { value: 'ONLINE_REGISTRATION', label: 'Online Registration' },
          { value: 'ONLINE_DONATION', label: 'Online Donation' },
          { value: 'AGGREGATE_SETTLEMENT', label: 'Bank Settlement Batch' },
        ];

  const getRowMenuActions = (item: FinanceAccountHistoryItem) => {
    const isVoided = item.lifecycle_state === 'VOIDED' || item.payment_status === 'VOIDED' || item.payment_status === 'REFUNDED';
    const isDeleted = item.lifecycle_state === 'DELETED' || item.entity_kind === 'AUDIT_DELETED';
    const isOpening = item.entity_kind === 'OPENING_SETTING';
    const isOnline = item.entity_kind === 'ONLINE_REGISTRATION' || item.entity_kind === 'ONLINE_DONATION';

    const canEdit =
      !isVoided &&
      !isDeleted &&
      !isOpening &&
      ['EXPENSE', 'HAND_CASH', 'CASH_LEDGER', 'BANK_SETTLEMENT'].includes(item.entity_kind);

    const canVoid =
      !isVoided &&
      !isDeleted &&
      !isOpening &&
      !isOnline &&
      ['EXPENSE', 'HAND_CASH', 'CASH_LEDGER', 'BANK_SETTLEMENT', 'REIMBURSEMENT', 'ADJUSTMENT'].includes(item.entity_kind);

    const canDelete =
      !isDeleted &&
      !isOpening &&
      !isOnline &&
      ['EXPENSE', 'HAND_CASH', 'CASH_LEDGER', 'BANK_SETTLEMENT'].includes(item.entity_kind);

    const canOnlineRefund = isOnline && !isVoided && !isDeleted;

    return { canEdit, canVoid, canDelete, canOnlineRefund, isOnline, isDeleted, isVoided };
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={headerTheme.titleEn}
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-slate-50 w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-7xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* STICKY TOP SUMMARY HEADER */}
        <div className="shrink-0 bg-white border-b border-slate-200">
          <div className={`${headerTheme.bg} text-white px-4 sm:px-6 py-4 flex items-start sm:items-center justify-between gap-3`}>
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center shrink-0">
                <HeaderIcon className={`w-5 h-5 ${headerTheme.accent}`} />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-lg font-black truncate">
                  {isBn ? headerTheme.titleBn : headerTheme.titleEn}
                </h2>
                <p className="text-[11px] text-slate-300 truncate">{headerTheme.subEn}</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
              <button
                type="button"
                disabled={Boolean(exporting)}
                onClick={() => void handleExport('csv')}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                title="Export filtered CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">CSV</span>
              </button>
              <button
                type="button"
                disabled={Boolean(exporting)}
                onClick={() => void handleExport('pdf')}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                title="Export filtered PDF"
              >
                <FileText className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">PDF</span>
              </button>
              <button
                type="button"
                disabled={Boolean(exporting)}
                onClick={() => void handleExport('print')}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                title="Print statement"
              >
                <Printer className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Print</span>
              </button>
              <button
                type="button"
                onClick={() => void loadHistory()}
                disabled={loading}
                className="px-2.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                aria-label="Refresh transaction history"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span className="hidden md:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[38px] min-w-[38px] rounded-xl bg-white/10 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                aria-label="Close transaction history modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Account Breakdown Summary Strip */}
          <div className="px-4 sm:px-6 py-3 bg-slate-50 grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs border-b border-slate-200">
            {bucket === 'CASH' && (
              <>
                <div className="p-2.5 rounded-2xl bg-white border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Opening Balance</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-slate-900">
                    {formatBdtAmount(summary.openingBalance)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] font-bold uppercase text-emerald-800 block">Total Cash Inflow</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-emerald-950">
                    +{formatBdtAmount(summary.totalCredits)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-rose-50 border border-rose-200">
                  <span className="text-[10px] font-bold uppercase text-rose-800 block">Total Cash Outflow</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-rose-950">
                    -{formatBdtAmount(summary.totalDebits)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-emerald-700 text-white">
                  <span className="text-[10px] font-bold uppercase text-emerald-100 block">Current Available Cash</span>
                  <strong className="text-sm sm:text-base font-mono font-black">
                    {formatBdtAmount(summary.closingBalance)}
                  </strong>
                </div>
              </>
            )}

            {bucket === 'BANK' && (
              <>
                <div className="p-2.5 rounded-2xl bg-white border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Opening Bank Balance</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-slate-900">
                    {formatBdtAmount(summary.openingBalance)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
                  <span className="text-[10px] font-bold uppercase text-blue-800 block">Total Bank Credits</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-blue-950">
                    +{formatBdtAmount(summary.totalCredits)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-rose-50 border border-rose-200">
                  <span className="text-[10px] font-bold uppercase text-rose-800 block">Total Bank Debits</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-rose-950">
                    -{formatBdtAmount(summary.totalDebits)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-blue-700 text-white">
                  <span className="text-[10px] font-bold uppercase text-blue-100 block">Current Bank Balance</span>
                  <strong className="text-sm sm:text-base font-mono font-black">
                    {formatBdtAmount(summary.closingBalance)}
                  </strong>
                </div>
              </>
            )}

            {bucket === 'PENDING_GATEWAY' && (
              <>
                <div className="p-2.5 rounded-2xl bg-white border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">
                    Gross Online ({formatBdtAmount(summary.onlineGatewayCharges)} Charge)
                  </span>
                  <strong className="text-sm sm:text-base font-mono font-black text-slate-900">
                    {formatBdtAmount(summary.onlineGrossCollection)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-sky-50 border border-sky-200">
                  <span className="text-[10px] font-bold uppercase text-blue-800 block">Eligible Net Online</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-blue-950">
                    {formatBdtAmount(summary.onlineNetCollection)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] font-bold uppercase text-emerald-800 block">Settled to Bank</span>
                  <strong className="text-sm sm:text-base font-mono font-black text-emerald-950">
                    -{formatBdtAmount(summary.totalDebits)}
                  </strong>
                </div>
                <div className="p-2.5 rounded-2xl bg-amber-600 text-white">
                  <span className="text-[10px] font-bold uppercase text-amber-100 block">Pending Settlement</span>
                  <strong className="text-sm sm:text-base font-mono font-black">
                    {formatBdtAmount(summary.closingBalance)}
                  </strong>
                </div>
              </>
            )}
          </div>

          {bucket === 'PENDING_GATEWAY' && summary.unallocatedSettlementAmount > 0 && (
            <div className="px-4 sm:px-6 py-2 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-950 flex items-center gap-2 flex-wrap">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>Unallocated Aggregate Bank Settlements:</strong>{' '}
                <strong className="font-mono">{formatBdtAmount(summary.unallocatedSettlementAmount)}</strong> was settled as batch bank payout(s) without per-transaction ID mapping. Transaction-level relationships are never fabricated; aggregate Pending Settlement strictly equals Net Online Collection minus Total Verified Bank Settlements.
              </span>
            </div>
          )}

          {toastMsg && (
            <div className="px-4 sm:px-6 py-2 bg-emerald-50 border-b border-emerald-200 text-xs font-bold text-emerald-900 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{toastMsg}</span>
            </div>
          )}
        </div>

        {/* SCROLLABLE BODY: FILTERS + TABLE/CARDS + PAGINATION */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {/* Quick Presets + Search + Filters */}
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200 space-y-3 text-xs">
            {/* Pending Gateway Settlement Status Tabs + Quick Date Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: 'All Time' },
                    { id: 'TODAY', label: 'Today' },
                    { id: 'YESTERDAY', label: 'Yesterday' },
                    { id: 'LAST_7_DAYS', label: 'Last 7 Days' },
                    { id: 'THIS_MONTH', label: 'This Month' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyQuickPreset(p.id)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer border transition ${
                      quickPreset === p.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {bucket === 'PENDING_GATEWAY' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: 'All Records' },
                      { id: 'PENDING', label: 'Pending' },
                      { id: 'PARTIALLY_SETTLED', label: 'Partially Settled' },
                      { id: 'SETTLED', label: 'Settled' },
                      { id: 'REFUNDED', label: 'Refunded' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() =>
                        setFilters((prev) => ({ ...prev, paymentStatus: st.id, page: 1 }))
                      }
                      className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer border transition ${
                        (filters.paymentStatus || 'ALL') === st.id
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-amber-50/70 text-amber-900 border-amber-200 hover:bg-amber-100'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Smart Search Row */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Smart search by name, mobile, transaction ID, receipt code, bank/gateway ref..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-slate-50 focus:bg-white text-xs"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowAdvancedFilters((s) => !s)}
                  className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[38px] ${
                    showAdvancedFilters
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Filters</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      sortOrder: prev.sortOrder === 'DESC' ? 'ASC' : 'DESC',
                      page: 1,
                    }))
                  }
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer min-h-[38px]"
                >
                  {filters.sortOrder === 'ASC' ? 'Oldest First ↑' : 'Newest First ↓'}
                </button>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer min-h-[38px]"
                  title="Reset Filters"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Reset</span>
                </button>
              </div>
            </div>

            {showAdvancedFilters && (
              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Date From (Dhaka)</label>
                  <input
                    type="date"
                    value={filters.dateFrom || ''}
                    onChange={(e) => {
                      setQuickPreset('CUSTOM');
                      setFilters((p) => ({ ...p, dateFrom: e.target.value, page: 1 }));
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Date To (Dhaka)</label>
                  <input
                    type="date"
                    value={filters.dateTo || ''}
                    onChange={(e) => {
                      setQuickPreset('CUSTOM');
                      setFilters((p) => ({ ...p, dateTo: e.target.value, page: 1 }));
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Transaction Type</label>
                  <select
                    value={filters.txType || 'ALL'}
                    onChange={(e) => setFilters((p) => ({ ...p, txType: e.target.value, page: 1 }))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    {txTypeOptions.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Credit / Debit Flow</label>
                  <select
                    value={filters.flowType || 'ALL'}
                    onChange={(e) => setFilters((p) => ({ ...p, flowType: e.target.value as any, page: 1 }))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    <option value="ALL">All Flows (Credit & Debit)</option>
                    <option value="CREDIT">Credits / Inflows Only</option>
                    <option value="DEBIT">Debits / Outflows Only</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Active / Voided / Deleted</label>
                  <select
                    value={filters.lifecycleState || 'ALL'}
                    onChange={(e) => setFilters((p) => ({ ...p, lifecycleState: e.target.value as any, page: 1 }))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    <option value="ALL">All States ({summary.activeCount + summary.voidedCount + summary.deletedCount})</option>
                    <option value="ACTIVE">Active ({summary.activeCount})</option>
                    <option value="CORRECTED">Corrected ({summary.correctedCount})</option>
                    <option value="VOIDED">Voided / Refunded ({summary.voidedCount})</option>
                    <option value="DELETED">Deleted ({summary.deletedCount})</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Payment Status</label>
                  <select
                    value={filters.paymentStatus || 'ALL'}
                    onChange={(e) => setFilters((p) => ({ ...p, paymentStatus: e.target.value, page: 1 }))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                  >
                    <option value="ALL">All Statuses</option>
                    <option value="VERIFIED">Verified</option>
                    <option value="APPROVED">Approved</option>
                    <option value="PAID">Paid</option>
                    <option value="SETTLED">Settled</option>
                    <option value="PENDING">Pending</option>
                    <option value="PARTIALLY_SETTLED">Partially Settled</option>
                    <option value="REFUNDED">Refunded</option>
                    <option value="VOIDED">Voided</option>
                    <option value="DELETED">Deleted</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Min Amount (BDT)</label>
                  <input
                    type="number"
                    min="0"
                    value={filters.minAmount || ''}
                    onChange={(e) => setFilters((p) => ({ ...p, minAmount: e.target.value, page: 1 }))}
                    placeholder="0"
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 block mb-0.5">Max Amount (BDT)</label>
                  <input
                    type="number"
                    min="0"
                    value={filters.maxAmount || ''}
                    onChange={(e) => setFilters((p) => ({ ...p, maxAmount: e.target.value, page: 1 }))}
                    placeholder="Any"
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-center justify-between gap-2">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadHistory()}
                className="px-3 py-1.5 rounded-xl bg-rose-600 text-white cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* TRANSACTIONS TABLE (DESKTOP) & CARDS (MOBILE) */}
          <div ref={menuContainerRef} className="bg-white rounded-2xl border border-slate-200 shadow-xs">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Loading authoritative {bucket.replace(/_/g, ' ')} ledger from Supabase...
              </div>
            ) : items.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                No transactions match the selected filters.
              </div>
            ) : (
              <>
                {/* Desktop Clean Ledger Table */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                        <th className="py-3 px-3">Transaction / Date</th>
                        <th className="py-3 px-3">Party & Description</th>
                        <th className="py-3 px-3">Source / Ref</th>
                        {bucket === 'PENDING_GATEWAY' ? (
                          <>
                            <th className="py-3 px-3 text-right">Gross / Charge</th>
                            <th className="py-3 px-3 text-right">Net / Settled</th>
                            <th className="py-3 px-3 text-right">Outstanding</th>
                          </>
                        ) : (
                          <>
                            <th className="py-3 px-3 text-right text-emerald-700">Credit (+)</th>
                            <th className="py-3 px-3 text-right text-rose-700">Debit (-)</th>
                          </>
                        )}
                        <th className="py-3 px-3 text-right">Running Bal.</th>
                        <th className="py-3 px-3 text-center">Status / Audit</th>
                        <th className="py-3 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((item, idx) => {
                        const rowKey = `${item.entity_kind}-${item.entity_id}-${item.tx_code}-${idx}`;
                        const { canEdit, canVoid, canDelete, canOnlineRefund, isDeleted, isVoided } =
                          getRowMenuActions(item);

                        return (
                          <tr
                            key={rowKey}
                            className={`hover:bg-slate-50/90 transition ${
                              isDeleted ? 'opacity-65 bg-rose-50/20' : isVoided ? 'opacity-70 bg-amber-50/20' : ''
                            }`}
                          >
                            <td className="py-3 px-3 whitespace-nowrap align-top">
                              <div className="flex items-center gap-1.5">
                                {item.credit_amount > 0 ? (
                                  <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                ) : item.debit_amount > 0 ? (
                                  <ArrowUpRight className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                ) : null}
                                <span className="font-mono font-black text-slate-900">{item.tx_code}</span>
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                {item.tx_date} • {item.tx_at ? new Date(item.tx_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                              </div>
                              <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-[9px] font-bold text-slate-700">
                                {item.transaction_type.replace(/_/g, ' ')}
                              </span>
                            </td>

                            <td className="py-3 px-3 max-w-xs align-top">
                              {item.party_name && (
                                <div className="font-bold text-slate-900 truncate">
                                  {item.party_name}
                                  {item.party_mobile ? (
                                    <span className="font-mono text-[10px] text-slate-500 ml-1">({item.party_mobile})</span>
                                  ) : null}
                                </div>
                              )}
                              <p className="text-[11px] text-slate-600 line-clamp-2">{item.description}</p>
                              {item.linked_bank_settlement_ref && (
                                <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[9px] font-mono font-bold text-amber-900">
                                  {item.linked_bank_settlement_ref}
                                </span>
                              )}
                            </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <div className="text-[11px] font-semibold text-slate-800">{item.payment_source}</div>
                              <div className="text-[10px] text-slate-500">{item.payment_method}</div>
                              {item.reference_no && (
                                <div className="text-[10px] font-mono text-slate-500 truncate max-w-[140px]" title={item.reference_no}>
                                  Ref: {item.reference_no}
                                </div>
                              )}
                            </td>

                            {bucket === 'PENDING_GATEWAY' ? (
                              <>
                                <td className="py-3 px-3 text-right font-mono align-top whitespace-nowrap">
                                  <div className="font-bold text-slate-900">
                                    {formatBdtAmount(item.gross_amount ?? item.credit_amount)}
                                  </div>
                                  {Number(item.gateway_charge || 0) > 0 && (
                                    <div className="text-[10px] text-slate-500">
                                      Fee: {formatBdtAmount(item.gateway_charge)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-mono align-top whitespace-nowrap">
                                  <div className="font-bold text-blue-900">
                                    {item.credit_amount > 0
                                      ? formatBdtAmount(item.net_settlement_amount ?? item.credit_amount)
                                      : '-'}
                                  </div>
                                  {Number(item.settled_amount || 0) > 0 && (
                                    <div className="text-[10px] font-bold text-emerald-700">
                                      Settled: {formatBdtAmount(item.settled_amount)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-mono font-bold align-top whitespace-nowrap text-amber-800">
                                  {item.entity_kind === 'BANK_SETTLEMENT'
                                    ? `-${formatBdtAmount(item.debit_amount)}`
                                    : formatBdtAmount(item.outstanding_amount ?? 0)}
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="py-3 px-3 text-right font-mono font-black text-emerald-700 align-top whitespace-nowrap tabular-nums">
                                  {item.credit_amount > 0 ? `+${formatBdtAmount(item.credit_amount)}` : '—'}
                                </td>
                                <td className="py-3 px-3 text-right font-mono font-black text-rose-700 align-top whitespace-nowrap tabular-nums">
                                  {item.debit_amount > 0 ? `-${formatBdtAmount(item.debit_amount)}` : '—'}
                                </td>
                              </>
                            )}

                            <td className="py-3 px-3 text-right font-mono font-black text-slate-900 align-top whitespace-nowrap tabular-nums">
                              {formatBdtAmount(item.running_balance)}
                              {(isVoided || isDeleted) && item.original_amount ? (
                                <div className="text-[9px] font-normal text-slate-400 line-through">
                                  Orig: {formatBdtAmount(item.original_amount)}
                                </div>
                              ) : null}
                            </td>

                            <td className="py-3 px-3 text-center align-top whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[9px] font-black border ${
                                  isDeleted
                                    ? 'bg-rose-100 text-rose-800 border-rose-200'
                                    : isVoided
                                    ? 'bg-slate-200 text-slate-700 border-slate-300'
                                    : item.payment_status === 'PENDING' || item.payment_status === 'PARTIALLY_SETTLED'
                                    ? 'bg-amber-100 text-amber-900 border-amber-200'
                                    : 'bg-emerald-100 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                {item.payment_status}
                              </span>
                              {item.is_corrected && (
                                <span className="ml-1 inline-block px-1.5 py-0.5 rounded-full text-[9px] font-black bg-sky-100 text-sky-800">
                                  CORRECTED
                                </span>
                              )}
                              <div className="text-[9px] text-slate-500 mt-1 truncate max-w-[125px] mx-auto" title={`Created: ${item.created_by_name} • Modified: ${item.last_modified_by || item.created_by_name}`}>
                                By {item.last_modified_by || item.created_by_name}
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right align-top relative">
                              <button
                                type="button"
                                onClick={() => setOpenMenuKey(openMenuKey === rowKey ? null : rowKey)}
                                className="p-2 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                                aria-label={`Actions for ${item.tx_code}`}
                              >
                                <MoreVertical className="w-4 h-4" />
                              </button>

                              {openMenuKey === rowKey && (
                                <div className="absolute right-3 top-11 z-40 w-52 bg-white rounded-2xl shadow-xl border border-slate-200 py-1.5 text-left text-xs">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      setDetailTarget({ item, tab: 'DETAILS' });
                                    }}
                                    className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 font-semibold text-slate-800 cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-slate-500" />
                                    <span>View Full Details</span>
                                  </button>

                                  {(item.receipt_count > 0 || item.entity_kind === 'HAND_CASH') && (
                                    <button
                                      type="button"
                                      onClick={() => void handleOpenReceipt(item)}
                                      className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 font-semibold text-slate-800 cursor-pointer"
                                    >
                                      <FileText className="w-3.5 h-3.5 text-indigo-600" />
                                      <span>View Receipt</span>
                                    </button>
                                  )}

                                  {canEdit && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEdit(item)}
                                        className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 font-semibold text-sky-800 cursor-pointer"
                                      >
                                        <Edit2 className="w-3.5 h-3.5 text-sky-600" />
                                        <span>Edit / Modify</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEdit(item)}
                                        className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 font-semibold text-sky-800 cursor-pointer"
                                      >
                                        <Edit2 className="w-3.5 h-3.5 text-sky-600" />
                                        <span>Correct Transaction</span>
                                      </button>
                                    </>
                                  )}

                                  {(item.entity_kind === 'ONLINE_REGISTRATION' || item.entity_kind === 'ONLINE_DONATION') && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEdit(item)}
                                      className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 font-semibold text-sky-800 cursor-pointer"
                                    >
                                      <Edit2 className="w-3.5 h-3.5 text-sky-600" />
                                      <span>Create Adjustment</span>
                                    </button>
                                  )}

                                  {canVoid && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenMenuKey(null);
                                        setVoidDeleteTarget({ item, mode: 'VOID' });
                                      }}
                                      className="w-full px-3.5 py-2 hover:bg-amber-50 flex items-center gap-2 font-semibold text-amber-800 cursor-pointer"
                                    >
                                      <XCircle className="w-3.5 h-3.5 text-amber-600" />
                                      <span>Void Transaction</span>
                                    </button>
                                  )}

                                  {canOnlineRefund && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenMenuKey(null);
                                        setVoidDeleteTarget({ item, mode: 'AUTHORIZED_REFUND' });
                                      }}
                                      className="w-full px-3.5 py-2 hover:bg-amber-50 flex items-center gap-2 font-semibold text-amber-800 cursor-pointer"
                                    >
                                      <XCircle className="w-3.5 h-3.5 text-amber-600" />
                                      <span>Authorized Refund</span>
                                    </button>
                                  )}

                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenMenuKey(null);
                                        setVoidDeleteTarget({ item, mode: 'DELETE' });
                                      }}
                                      className="w-full px-3.5 py-2 hover:bg-rose-50 flex items-center gap-2 font-semibold text-rose-700 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                                      <span>Delete Transaction</span>
                                    </button>
                                  )}

                                  <div className="my-1 border-t border-slate-100" />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenMenuKey(null);
                                      setDetailTarget({ item, tab: 'AUDIT' });
                                    }}
                                    className="w-full px-3.5 py-2 hover:bg-slate-50 flex items-center gap-2 font-semibold text-slate-700 cursor-pointer"
                                  >
                                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                                    <span>View Audit History</span>
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Compact Cards (Zero Horizontal Overflow) */}
                <div className="lg:hidden divide-y divide-slate-200">
                  {items.map((item, idx) => {
                    const rowKey = `mob-${item.entity_kind}-${item.entity_id}-${item.tx_code}-${idx}`;
                    const expanded = Boolean(expandedCardKeys[rowKey]);
                    const { canEdit, canVoid, canDelete, canOnlineRefund, isDeleted, isVoided } =
                      getRowMenuActions(item);

                    return (
                      <div key={rowKey} className="p-4 space-y-2.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono font-black text-slate-900">{item.tx_code}</span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[9px] font-bold text-slate-700">
                                {item.transaction_type.replace(/_/g, ' ')}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[9px] font-black ${
                                  isDeleted
                                    ? 'bg-rose-100 text-rose-800'
                                    : isVoided
                                    ? 'bg-slate-200 text-slate-700'
                                    : 'bg-emerald-100 text-emerald-800'
                                }`}
                              >
                                {item.payment_status}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">{item.tx_date}</div>
                          </div>

                          <div className="text-right shrink-0">
                            {item.credit_amount > 0 ? (
                              <strong className="font-mono font-black text-sm text-emerald-700 block">
                                +{formatBdtAmount(item.credit_amount)}
                              </strong>
                            ) : item.debit_amount > 0 ? (
                              <strong className="font-mono font-black text-sm text-rose-700 block">
                                -{formatBdtAmount(item.debit_amount)}
                              </strong>
                            ) : (
                              <strong className="font-mono font-bold text-sm text-slate-400 block">৳0</strong>
                            )}
                            <span className="text-[10px] font-mono text-slate-500">
                              Bal: <strong className="text-slate-900">{formatBdtAmount(item.running_balance)}</strong>
                            </span>
                          </div>
                        </div>

                        <div>
                          {item.party_name && (
                            <div className="font-bold text-slate-900">{item.party_name}</div>
                          )}
                          <p className="text-slate-600 line-clamp-2">{item.description}</p>
                        </div>

                        {expanded && (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1 text-[11px] text-slate-600">
                            <p><strong>Source:</strong> {item.payment_source} ({item.payment_method})</p>
                            {item.reference_no && <p><strong>Reference:</strong> <span className="font-mono">{item.reference_no}</span></p>}
                            {item.linked_bank_settlement_ref && <p><strong>Settlement Ref:</strong> <span className="font-mono">{item.linked_bank_settlement_ref}</span></p>}
                            <p><strong>Created By:</strong> {item.created_by_name}</p>
                            {item.last_modified_by && <p><strong>Modified By:</strong> {item.last_modified_by}</p>}
                          </div>
                        )}

                        {/* Mobile Easy Action Strip */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCardKeys((p) => ({ ...p, [rowKey]: !expanded }))
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                            <span>{expanded ? 'Less' : 'More'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailTarget({ item, tab: 'DETAILS' })}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Details</span>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => handleOpenEdit(item)}
                              className="px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          )}
                          {canVoid && (
                            <button
                              type="button"
                              onClick={() => setVoidDeleteTarget({ item, mode: 'VOID' })}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Void</span>
                            </button>
                          )}
                          {canOnlineRefund && (
                            <button
                              type="button"
                              onClick={() => setVoidDeleteTarget({ item, mode: 'AUTHORIZED_REFUND' })}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" />
                              <span>Refund</span>
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setVoidDeleteTarget({ item, mode: 'DELETE' })}
                              className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDetailTarget({ item, tab: 'AUDIT' })}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-700 font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <ShieldCheck className="w-3 h-3 text-indigo-600" />
                            <span>Audit</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="p-3 sm:p-4 border-t border-slate-200">
              <GlobalPagination
                currentPage={filters.page || 1}
                totalRecords={totalCount}
                pageSize={filters.pageSize || 20}
                onPageChange={(p) => setFilters((prev) => ({ ...prev, page: p }))}
                onPageSizeChange={(sz) => setFilters((prev) => ({ ...prev, pageSize: sz, page: 1 }))}
                language={language}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Sub-modals launched directly over Account History without closing Overview */}
      <FinanceTxDetailAndAuditModal
        item={detailTarget?.item || null}
        initialTab={detailTarget?.tab || 'DETAILS'}
        onClose={() => setDetailTarget(null)}
        onViewReceipt={(it) => void handleOpenReceipt(it)}
        language={language}
      />

      <FinanceTxVoidDeleteModal
        item={voidDeleteTarget?.item || null}
        mode={voidDeleteTarget?.mode || null}
        onClose={() => setVoidDeleteTarget(null)}
        onCompleted={() => notifyAndRefresh('Transaction reversed and all balances synchronized in Supabase.')}
        language={language}
      />

      <FinanceTxEditModal
        item={editTreasuryItem}
        onClose={() => setEditTreasuryItem(null)}
        onSaved={() => notifyAndRefresh('Transaction correction saved atomically to Supabase.')}
        language={language}
      />

      {editingExpense && (
        <FinanceExpenseEntryModal
          isOpen={Boolean(editingExpense)}
          onClose={() => setEditingExpense(null)}
          categories={categories}
          metrics={metrics}
          editingExpense={editingExpense}
          language={language}
          onSaved={() => notifyAndRefresh('Expense correction saved and account balances updated.')}
        />
      )}

      {editingHandCash && (
        <FinanceHandCashModal
          isOpen={Boolean(editingHandCash)}
          onClose={() => setEditingHandCash(null)}
          metrics={metrics}
          language={language}
          editingCollection={editingHandCash}
          onSaved={() => notifyAndRefresh('Hand Cash receipt updated and synced across ledgers.')}
        />
      )}

      {docViewerState && (
        <FinanceDocumentViewerModal
          isOpen={Boolean(docViewerState)}
          onClose={() => setDocViewerState(null)}
          documents={docViewerState.docs}
          initialDocumentId={docViewerState.initialDocId}
          expenseCode={docViewerState.expenseCode}
          language={language}
          isAdminMode={true}
          onUpdated={() => {
            void loadHistory();
            onDataChanged();
          }}
        />
      )}
    </div>
  );
};
