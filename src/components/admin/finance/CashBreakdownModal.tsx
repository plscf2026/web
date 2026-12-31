import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Wallet,
  Building2,
  Receipt,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  Search,
  SlidersHorizontal,
  RotateCcw,
  FileText,
  Printer,
  Download,
  RefreshCw,
  Eye,
  ShieldCheck,
  Info,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import {
  FinanceAdminDashboardSnapshot,
  FinanceExpenseDocument,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import {
  BreakdownReceiptRef,
  BreakdownSection,
  BreakdownTransactionItem,
  buildApprovedCashExpensesBreakdown,
  buildBankBalanceBreakdown,
  buildBreakdownCsv,
  buildCashBalanceBreakdown,
  buildInternalTransfersBreakdown,
  CashDashboardCardType,
  CashDashboardRawDataset,
  ReconciliationResult,
} from '../../../utils/cashDashboardBreakdown';
import { FinanceDocumentViewerModal } from './FinanceDocumentViewerModal';
import { Language } from '../../../types';

interface CashBreakdownModalProps {
  isOpen: boolean;
  cardType: CashDashboardCardType | null;
  snapshot: FinanceAdminDashboardSnapshot;
  language?: Language;
  initialSectionKey?: string | null;
  initialTransferTab?: 'all' | 'c2b' | 'b2c';
  onClose: () => void;
}

const MODAL_META: Record<
  CashDashboardCardType,
  {
    titleEn: string;
    titleBn: string;
    subtitleEn: string;
    subtitleBn: string;
    icon: React.ComponentType<{ className?: string }>;
    headerAccent: string;
    heroBg: string;
  }
> = {
  cash_balance: {
    titleEn: 'Available Cash Balance Breakdown',
    titleBn: 'উপলব্ধ নগদ স্থিতির হিসাব',
    subtitleEn: 'Receipt-style Cash in Hand reconciliation & transaction trail',
    subtitleBn: 'হাতে থাকা নগদ অর্থের পূর্ণাঙ্গ হিসাব ও লেনদেন তালিকা',
    icon: Wallet,
    headerAccent: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
    heroBg: 'bg-emerald-950 text-white border-emerald-800',
  },
  bank_balance: {
    titleEn: 'Available Bank Balance Breakdown',
    titleBn: 'উপলব্ধ ব্যাংক স্থিতির হিসাব',
    subtitleEn: 'Bank statement reconciliation · Pending settlements excluded',
    subtitleBn: 'ব্যাংক স্টেটমেন্ট যাচাই · পেন্ডিং সেটেলমেন্ট বাদে',
    icon: Building2,
    headerAccent: 'bg-sky-500/20 text-sky-300 border-sky-400/30',
    heroBg: 'bg-slate-900 text-white border-slate-700',
  },
  cash_expenses: {
    titleEn: 'Approved Cash Expenses Breakdown',
    titleBn: 'অনুমোদিত নগদ ব্যয়ের হিসাব',
    subtitleEn: 'Grouped by live database expense categories · Approved cash only',
    subtitleBn: 'ডাটাবেস ক্যাটাগরি অনুযায়ী শুধুমাত্র অনুমোদিত নগদ ব্যয়',
    icon: Receipt,
    headerAccent: 'bg-rose-500/20 text-rose-300 border-rose-400/30',
    heroBg: 'bg-rose-950 text-white border-rose-800',
  },
  internal_transfers: {
    titleEn: 'Internal Transfers (Cash ↔ Bank)',
    titleBn: 'অভ্যন্তরীণ ট্রান্সফার (নগদ ↔ ব্যাংক)',
    subtitleEn: 'Neutral liquidity movement · Never counted as income or expense',
    subtitleBn: 'অ্যাকাউন্টের অভ্যন্তরীণ স্থানান্তর · আয় বা ব্যয় হিসেবে গণ্য নয়',
    icon: ArrowLeftRight,
    headerAccent: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/30',
    heroBg: 'bg-indigo-950 text-white border-indigo-800',
  },
};

function formatDateTime(dateStr?: string, ts?: string): string {
  if (ts) {
    try {
      const d = new Date(ts);
      if (!isNaN(d.getTime())) {
        return d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
      }
    } catch {}
  }
  return dateStr || '—';
}

const ReconciliationBanner: React.FC<{
  reconciliation: ReconciliationResult;
  isBn: boolean;
  compact?: boolean;
}> = ({ reconciliation, isBn, compact = false }) => {
  const { status, dashboardAmount, calculatedAmount, difference, reasons, missingDataSources } =
    reconciliation;

  if (status === 'verified') {
    return (
      <div
        className={`rounded-2xl border border-emerald-200 bg-emerald-50 text-emerald-950 ${
          compact ? 'px-3 py-2 text-xs' : 'p-4 text-xs'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="font-black text-emerald-900">
                {isBn ? '✓ ব্যালেন্স যাচাইকৃত' : '✓ Balance Verified'}
              </strong>
              <span className="font-mono font-bold text-emerald-800 tabular-nums">
                {isBn ? 'পার্থক্য:' : 'Diff:'} {formatBdtAmount(0, true)}
              </span>
            </div>
            {!compact && (
              <>
                <p className="text-[11px] text-emerald-800">
                  {isBn
                    ? 'সকল বৈধ লেনদেন প্রদর্শিত ড্যাশবোর্ড ব্যালেন্সের সাথে সম্পূর্ণ মিলেছে।'
                    : 'All contributing eligible transactions match the displayed dashboard balance.'}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-emerald-200/80 font-mono text-[11px] tabular-nums">
                  <div>
                    <span className="text-emerald-700 block font-sans text-[10px] uppercase font-bold">
                      {isBn ? 'ড্যাশবোর্ড ব্যালেন্স' : 'Dashboard Balance'}
                    </span>
                    <strong>{formatBdtAmount(dashboardAmount, true)}</strong>
                  </div>
                  <div>
                    <span className="text-emerald-700 block font-sans text-[10px] uppercase font-bold">
                      {isBn ? 'হিসাবকৃত ব্যালেন্স' : 'Calculated Balance'}
                    </span>
                    <strong>{formatBdtAmount(calculatedAmount, true)}</strong>
                  </div>
                  <div>
                    <span className="text-emerald-700 block font-sans text-[10px] uppercase font-bold">
                      {isBn ? 'পার্থক্য' : 'Difference'}
                    </span>
                    <strong>{formatBdtAmount(difference, true)}</strong>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (status === 'unable_to_verify') {
    return (
      <div
        className={`rounded-2xl border border-amber-300 bg-amber-50 text-amber-950 ${
          compact ? 'px-3 py-2 text-xs' : 'p-4 text-xs'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <HelpCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <strong className="font-black text-amber-900">
              {isBn ? 'যাচাই করা সম্ভব হয়নি' : 'Unable to Verify'}
            </strong>
            {!compact && (
              <p className="text-[11px] text-amber-800">
                {isBn
                  ? `প্রয়োজনীয় ডেটা লোড হয়নি: ${missingDataSources.join(', ')}`
                  : `Required source data unavailable (${missingDataSources.join(', ')}). Balance cannot be confirmed until all ledgers load.`}
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border border-rose-300 bg-rose-50 text-rose-950 ${
        compact ? 'px-3 py-2 text-xs' : 'p-4 text-xs'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="font-black text-rose-900">
              {isBn ? '⚠ ব্যালেন্সে অসামঞ্জস্য পাওয়া গেছে' : '⚠ Balance Mismatch Detected'}
            </strong>
            <span className="font-mono font-black text-rose-700 tabular-nums">
              {isBn ? 'পার্থক্য:' : 'Diff:'} {formatBdtAmount(difference, true)}
            </span>
          </div>
          {!compact && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-rose-200 font-mono text-[11px] tabular-nums">
                <div>
                  <span className="text-rose-700 block font-sans text-[10px] uppercase font-bold">
                    Expected (Dashboard)
                  </span>
                  <strong>{formatBdtAmount(dashboardAmount, true)}</strong>
                </div>
                <div>
                  <span className="text-rose-700 block font-sans text-[10px] uppercase font-bold">
                    Calculated Amount
                  </span>
                  <strong>{formatBdtAmount(calculatedAmount, true)}</strong>
                </div>
                <div>
                  <span className="text-rose-700 block font-sans text-[10px] uppercase font-bold">
                    Exact Difference
                  </span>
                  <strong>{formatBdtAmount(difference, true)}</strong>
                </div>
              </div>
              {reasons.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-rose-900">
                  {reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export const CashBreakdownModal: React.FC<CashBreakdownModalProps> = ({
  isOpen,
  cardType,
  snapshot,
  language = 'en',
  initialSectionKey = null,
  initialTransferTab = 'all',
  onClose,
}) => {
  const isBn = language === 'bn';
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  // Loading & dataset state
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dataset, setDataset] = useState<CashDashboardRawDataset | null>(null);
  const [liveSnapshot, setLiveSnapshot] = useState<FinanceAdminDashboardSnapshot>(snapshot);

  // Progressive disclosure & navigation state (preserved when viewing receipt/detail!)
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [transferTab, setTransferTab] = useState<'all' | 'c2b' | 'b2c'>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [methodFilter, setMethodFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [amountMin, setAmountMin] = useState('');
  const [amountMax, setAmountMax] = useState('');
  const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'>('date_desc');

  // Nested read-only overlays (closing them preserves parent scroll/filters/expanded rows!)
  const [selectedItem, setSelectedItem] = useState<BreakdownTransactionItem | null>(null);
  const [expenseDocsModal, setExpenseDocsModal] = useState<{
    docs: FinanceExpenseDocument[];
    expenseCode: string;
  } | null>(null);
  const [storageReceiptModal, setStorageReceiptModal] = useState<{
    title: string;
    storagePath: string;
    filename: string;
    loading: boolean;
    signedUrl: string;
    error: string;
  } | null>(null);

  // Keep snapshot fresh when parent updates
  useEffect(() => {
    setLiveSnapshot(snapshot);
  }, [snapshot]);

  const fetchBreakdownData = async () => {
    setLoading(true);
    setLoadError(null);
    const res = await CentralFinanceService.loadCashDashboardBreakdownData();
    setDataset(res.dataset);
    if (res.freshSnapshot) {
      setLiveSnapshot(res.freshSnapshot);
    }
    if (res.error && res.dataset.failedSources.length > 0) {
      setLoadError(res.error);
    }
    setLoading(false);
  };

  // Lazy fetch only when modal opens; reset filters on cardType change
  useEffect(() => {
    if (!isOpen || !cardType) return;
    setExpandedSections(initialSectionKey ? { [initialSectionKey]: true } : {});
    setTransferTab(initialTransferTab || 'all');
    setShowExcluded(false);
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setMethodFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
    setAmountMin('');
    setAmountMax('');
    setSortBy('date_desc');
    setSelectedItem(null);
    setExpenseDocsModal(null);
    setStorageReceiptModal(null);
    void fetchBreakdownData();
  }, [isOpen, cardType, initialSectionKey, initialTransferTab]);

  // Escape closes ONLY top-most layer; restore focus on full close
  useEffect(() => {
    if (!isOpen) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (expenseDocsModal) {
          setExpenseDocsModal(null);
        } else if (storageReceiptModal) {
          setStorageReceiptModal(null);
        } else if (selectedItem) {
          setSelectedItem(null);
        } else {
          onClose();
        }
        return;
      }

      if (e.key === 'Tab' && dialogRef.current && !expenseDocsModal && !storageReceiptModal && !selectedItem) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus?.();
    };
  }, [isOpen, onClose, expenseDocsModal, storageReceiptModal, selectedItem]);

  // Computed breakdown models (using complete dataset — NEVER filtered!)
  const metrics = liveSnapshot.metrics;
  const cashBreakdown = useMemo(
    () => (dataset ? buildCashBalanceBreakdown(dataset, metrics) : null),
    [dataset, metrics]
  );
  const bankBreakdown = useMemo(
    () => (dataset ? buildBankBalanceBreakdown(dataset, metrics) : null),
    [dataset, metrics]
  );
  const expensesBreakdown = useMemo(
    () => (dataset ? buildApprovedCashExpensesBreakdown(dataset, metrics) : null),
    [dataset, metrics]
  );
  const transfersBreakdown = useMemo(
    () => (dataset ? buildInternalTransfersBreakdown(dataset, metrics) : null),
    [dataset, metrics]
  );

  // Active model summaries
  const activeSummary = useMemo(() => {
    if (!cardType) return null;
    if (cardType === 'cash_balance') {
      return {
        primaryAmount: metrics.availableCashBalance,
        count: cashBreakdown?.eligibleCount || 0,
        reconciliation: cashBreakdown?.reconciliation || null,
        allEligible: cashBreakdown?.allItems || [],
        excluded: cashBreakdown?.excludedItems || [],
      };
    }
    if (cardType === 'bank_balance') {
      return {
        primaryAmount: metrics.availableBankBalance,
        count: bankBreakdown?.eligibleCount || 0,
        reconciliation: bankBreakdown?.reconciliation || null,
        allEligible: bankBreakdown?.allItems || [],
        excluded: bankBreakdown?.excludedItems || [],
      };
    }
    if (cardType === 'cash_expenses') {
      return {
        primaryAmount: metrics.cashExpenses,
        count: expensesBreakdown?.eligibleCount || 0,
        reconciliation: expensesBreakdown?.reconciliation || null,
        allEligible: expensesBreakdown?.allItems || [],
        excluded: expensesBreakdown?.excludedItems || [],
      };
    }
    return {
      primaryAmount: (metrics.cashToBankTransfers || 0) + (metrics.bankToCashTransfers || 0),
      count: transfersBreakdown?.eligibleCount || 0,
      reconciliation: transfersBreakdown?.reconciliation || null,
      allEligible: transfersBreakdown?.allItems || [],
      excluded: transfersBreakdown?.excludedItems || [],
    };
  }, [cardType, metrics, cashBreakdown, bankBreakdown, expensesBreakdown, transfersBreakdown]);

  // Available filter options from actual loaded items
  const filterOptions = useMemo(() => {
    const base = activeSummary?.allEligible || [];
    const methods = Array.from(new Set(base.map((i) => i.paymentMethod).filter(Boolean))).sort();
    const categories = Array.from(new Set(base.map((i) => i.category).filter(Boolean))).sort();
    const statuses = Array.from(
      new Set([...base, ...(activeSummary?.excluded || [])].map((i) => i.status).filter(Boolean))
    ).sort();
    return { methods, categories, statuses };
  }, [activeSummary]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      dateFrom ||
      dateTo ||
      methodFilter !== 'all' ||
      categoryFilter !== 'all' ||
      statusFilter !== 'all' ||
      amountMin !== '' ||
      amountMax !== ''
  );

  const resetFilters = () => {
    setSearchQuery('');
    setDateFrom('');
    setDateTo('');
    setMethodFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
    setAmountMin('');
    setAmountMax('');
    setSortBy('date_desc');
  };

  // Filtered + sorted flat list for Transaction History section
  const filteredTransactions = useMemo(() => {
    if (!activeSummary) return [];
    let rows = [...activeSummary.allEligible];
    if (cardType === 'internal_transfers') {
      if (transferTab === 'c2b') rows = rows.filter((r) => r.sectionKey === 'cash_to_bank');
      if (transferTab === 'b2c') rows = rows.filter((r) => r.sectionKey === 'bank_to_cash');
    }
    if (showExcluded) {
      rows = [...rows, ...activeSummary.excluded];
    }

    const q = searchQuery.trim().toLowerCase();
    const minVal = amountMin !== '' ? Number(amountMin) : null;
    const maxVal = amountMax !== '' ? Number(amountMax) : null;

    rows = rows.filter((r) => {
      if (q) {
        const hay = [
          r.txCode,
          r.partyName,
          r.description,
          r.referenceNo || '',
          r.category,
          r.gatewayTrxId || '',
          r.bankReference || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (dateFrom && r.date !== 'Opening' && r.date < dateFrom) return false;
      if (dateTo && r.date !== 'Opening' && r.date > dateTo) return false;
      if (methodFilter !== 'all' && r.paymentMethod !== methodFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (minVal !== null && Number.isFinite(minVal) && r.amount < minVal) return false;
      if (maxVal !== null && Number.isFinite(maxVal) && r.amount > maxVal) return false;
      return true;
    });

    rows.sort((a, b) => {
      if (sortBy === 'date_asc') return a.date.localeCompare(b.date);
      if (sortBy === 'amount_desc') return b.amountPaisa - a.amountPaisa;
      if (sortBy === 'amount_asc') return a.amountPaisa - b.amountPaisa;
      return b.date.localeCompare(a.date) || (b.timestamp || '').localeCompare(a.timestamp || '');
    });
    return rows;
  }, [
    activeSummary,
    cardType,
    transferTab,
    showExcluded,
    searchQuery,
    dateFrom,
    dateTo,
    methodFilter,
    categoryFilter,
    statusFilter,
    amountMin,
    amountMax,
    sortBy,
  ]);

  const filteredSubtotal = useMemo(() => {
    const paisa = filteredTransactions.reduce((acc, r) => acc + (r.isEligible ? r.amountPaisa : 0), 0);
    return paisa / 100;
  }, [filteredTransactions]);

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const openReceipt = async (receipt?: BreakdownReceiptRef | null) => {
    if (!receipt) return;
    if (receipt.kind === 'expense_docs' && receipt.documents && receipt.documents.length > 0) {
      setExpenseDocsModal({
        docs: receipt.documents,
        expenseCode: receipt.expenseCode || 'EXPENSE',
      });
      return;
    }
    if (receipt.kind === 'storage_path' && receipt.storagePath) {
      setStorageReceiptModal({
        title: receipt.label,
        storagePath: receipt.storagePath,
        filename: receipt.filename || 'receipt',
        loading: true,
        signedUrl: '',
        error: '',
      });
      const res = await CentralFinanceService.getAdminDocumentSignedUrl(receipt.storagePath);
      setStorageReceiptModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              signedUrl: res.signedUrl || '',
              error: res.error || '',
            }
          : null
      );
    }
  };

  const handleExportCsv = () => {
    if (!cardType || !activeSummary) return;
    const meta = MODAL_META[cardType];
    const csv = buildBreakdownCsv({
      title: meta.titleEn,
      dashboardAmount: activeSummary.reconciliation?.dashboardAmount ?? activeSummary.primaryAmount,
      calculatedAmount: activeSummary.reconciliation?.calculatedAmount ?? activeSummary.primaryAmount,
      difference: activeSummary.reconciliation?.difference ?? 0,
      reconciliationStatus: activeSummary.reconciliation?.status || 'unable_to_verify',
      rows: filteredTransactions,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cardType}_breakdown_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportPdf = () => {
    if (!cardType || !activeSummary) return;
    const meta = MODAL_META[cardType];
    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    doc.setFontSize(15);
    doc.text(meta.titleEn, 40, 46);
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(`As of: ${dataset?.loadedAt ? new Date(dataset.loadedAt).toLocaleString() : new Date().toLocaleString()}`, 40, 62);
    doc.text(
      `Dashboard: BDT ${(activeSummary.reconciliation?.dashboardAmount ?? activeSummary.primaryAmount).toFixed(2)}  |  Calculated: BDT ${(activeSummary.reconciliation?.calculatedAmount ?? activeSummary.primaryAmount).toFixed(2)}  |  Diff: BDT ${(activeSummary.reconciliation?.difference ?? 0).toFixed(2)}  |  Status: ${(activeSummary.reconciliation?.status || 'unable_to_verify').toUpperCase()}`,
      40,
      78
    );

    let y = 104;
    doc.setTextColor(20);
    doc.setFontSize(9);
    doc.text('TX ID', 40, y);
    doc.text('Date', 115, y);
    doc.text('Category / Party', 175, y);
    doc.text('Status', 415, y);
    doc.text('Amount (BDT)', 555, y, { align: 'right' });
    y += 6;
    doc.line(40, y, 555, y);
    y += 14;

    for (const r of filteredTransactions.slice(0, 200)) {
      if (y > 780) {
        doc.addPage();
        y = 46;
      }
      doc.setFontSize(8);
      doc.text((r.txCode || '').slice(0, 14), 40, y);
      doc.text((r.date || '').slice(0, 10), 115, y);
      doc.text(`${r.category} - ${r.partyName}`.slice(0, 44), 175, y);
      doc.text((r.status || '').slice(0, 12), 415, y);
      doc.text(`${r.sign === '-' ? '-' : r.sign === '+' ? '+' : ''}${r.amount.toFixed(2)}`, 555, y, {
        align: 'right',
      });
      y += 14;
    }

    doc.save(`${cardType}_breakdown_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const handlePrint = () => {
    window.print();
  };

  if (!isOpen || !cardType) return null;
  const meta = MODAL_META[cardType];
  const HeaderIcon = meta.icon;

  const renderTransactionRows = (items: BreakdownTransactionItem[]) => {
    if (items.length === 0) {
      return (
        <p className="text-[11px] text-slate-400 py-4 text-center">
          {isBn ? 'কোনো লেনদেন পাওয়া যায়নি।' : 'No transactions match this section.'}
        </p>
      );
    }

    return (
      <>
        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-2 pr-3">ID & Date</th>
                <th className="py-2 pr-3">Category / Party</th>
                <th className="py-2 pr-3">Method & Ref</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3 text-right">Amount</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((item) => (
                <tr key={`${item.sectionKey}-${item.id}`} className={!item.isEligible ? 'opacity-65 bg-slate-50/70' : 'hover:bg-slate-50'}>
                  <td className="py-2.5 pr-3 align-top">
                    <div className="font-mono font-bold text-slate-900">{item.txCode}</div>
                    <div className="text-[10px] text-slate-500 whitespace-nowrap">{formatDateTime(item.date, item.timestamp)}</div>
                  </td>
                  <td className="py-2.5 pr-3 align-top max-w-[260px]">
                    <div className="font-bold text-slate-800">{item.category}</div>
                    <div className="text-[11px] text-slate-600 truncate">{item.partyName}</div>
                    <div className="text-[10px] text-slate-500 truncate">{item.description}</div>
                    {item.grossAmount !== undefined && (
                      <div className="text-[10px] font-mono text-sky-800 mt-0.5 tabular-nums">
                        Gross: {formatBdtAmount(item.grossAmount, true)} · Fee: {formatBdtAmount(item.gatewayFee || 0, true)} · Net: {formatBdtAmount(item.netSettlementAmount ?? item.amount, true)}
                      </div>
                    )}
                    {item.duplicateWarning && (
                      <div className="text-[10px] font-bold text-rose-700 mt-0.5">⚠ {item.duplicateWarning}</div>
                    )}
                    {!item.isEligible && item.excludedReason && (
                      <div className="text-[10px] font-semibold text-amber-800 mt-0.5">Excluded: {item.excludedReason}</div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 align-top">
                    <div className="font-semibold text-slate-700">{item.paymentMethod}</div>
                    <div className="text-[10px] font-mono text-slate-500 truncate max-w-[140px]">
                      {item.referenceNo || '—'}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 align-top">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-black border ${
                        item.status === 'VERIFIED' || item.status === 'APPROVED' || item.status === 'PAID'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : item.status === 'VOIDED' || item.status === 'REJECTED' || item.status === 'DELETED'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                    >
                      {item.status}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 align-top text-right font-mono font-black tabular-nums whitespace-nowrap">
                    <span
                      className={
                        item.sign === '+'
                          ? 'text-emerald-700'
                          : item.sign === '-'
                          ? 'text-rose-700'
                          : 'text-indigo-700'
                      }
                    >
                      {item.sign === '+' ? '+' : item.sign === '-' ? '-' : ''}
                      {formatBdtAmount(item.amount, true)}
                    </span>
                  </td>
                  <td className="py-2.5 align-top text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {item.receipt ? (
                        <button
                          type="button"
                          onClick={() => void openReceipt(item.receipt)}
                          className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FileText className="w-3 h-3" />
                          <span>Receipt</span>
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 px-1">Receipt unavailable</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedItem(item)}
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Eye className="w-3 h-3" />
                        <span>Details</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile Cards */}
        <div className="md:hidden space-y-2.5">
          {items.map((item) => (
            <div
              key={`${item.sectionKey}-${item.id}`}
              className={`rounded-2xl border p-3.5 space-y-2 text-xs ${
                !item.isEligible ? 'bg-slate-50 border-slate-200 opacity-75' : 'bg-white border-slate-200 shadow-2xs'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900">{item.txCode}</div>
                  <div className="text-[11px] font-semibold text-slate-700">{item.category}</div>
                </div>
                <div
                  className={`font-mono font-black text-sm tabular-nums shrink-0 ${
                    item.sign === '+' ? 'text-emerald-700' : item.sign === '-' ? 'text-rose-700' : 'text-indigo-700'
                  }`}
                >
                  {item.sign === '+' ? '+' : item.sign === '-' ? '-' : ''}
                  {formatBdtAmount(item.amount, true)}
                </div>
              </div>
              <div className="text-[11px] text-slate-600 space-y-0.5">
                <div className="font-medium">{item.partyName}</div>
                <div className="text-slate-500">{item.description}</div>
                <div className="text-[10px] font-mono text-slate-500">
                  {formatDateTime(item.date, item.timestamp)} • {item.paymentMethod}
                  {item.referenceNo ? ` • Ref: ${item.referenceNo}` : ''}
                </div>
                {item.grossAmount !== undefined && (
                  <div className="text-[10px] font-mono text-sky-800 bg-sky-50 px-2 py-1 rounded-lg tabular-nums">
                    Gross: {formatBdtAmount(item.grossAmount, true)} | Fee: {formatBdtAmount(item.gatewayFee || 0, true)} | Net: {formatBdtAmount(item.netSettlementAmount ?? item.amount, true)}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span
                  className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-black border ${
                    item.status === 'VERIFIED' || item.status === 'APPROVED' || item.status === 'PAID'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {item.status}
                </span>
                <div className="flex items-center gap-2">
                  {item.receipt ? (
                    <button
                      type="button"
                      onClick={() => void openReceipt(item.receipt)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl bg-sky-50 text-sky-800 border border-sky-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>Receipt</span>
                    </button>
                  ) : (
                    <span className="text-[10px] text-slate-400">Receipt unavailable</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedItem(item)}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-100 text-slate-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Details</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </>
    );
  };

  const renderExpandableSection = (section: BreakdownSection) => {
    const isExpanded = Boolean(expandedSections[section.key]);
    return (
      <div key={section.key} className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => toggleSection(section.key)}
          aria-expanded={isExpanded}
          className="w-full px-4 py-3.5 min-h-[48px] flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={`w-6 h-6 rounded-lg text-[11px] font-black flex items-center justify-center shrink-0 ${
                section.sign === '+'
                  ? 'bg-emerald-100 text-emerald-800'
                  : section.sign === '-'
                  ? 'bg-rose-100 text-rose-800'
                  : 'bg-indigo-100 text-indigo-800'
              }`}
            >
              {section.sign === '+' ? '+' : section.sign === '-' ? '−' : '⇄'}
            </span>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                {section.colorHex && (
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: section.colorHex }}
                  />
                )}
                <span>{isBn ? section.labelBn : section.labelEn}</span>
                <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded-full">
                  {section.count} tx
                </span>
                {section.percentage !== undefined && (
                  <span className="text-[10px] font-mono font-bold text-slate-600">
                    {section.percentage}%
                  </span>
                )}
              </div>
              {section.subtitleEn && (
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {isBn ? section.subtitleBn || section.subtitleEn : section.subtitleEn}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <strong
              className={`font-mono text-xs sm:text-sm font-black tabular-nums ${
                section.sign === '+'
                  ? 'text-emerald-700'
                  : section.sign === '-'
                  ? 'text-rose-700'
                  : 'text-indigo-700'
              }`}
            >
              {formatBdtAmount(section.amount, true)}
            </strong>
            {isExpanded ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </div>
        </button>

        {isExpanded && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-100 bg-slate-50/40">
            {renderTransactionRows(section.items)}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isBn ? meta.titleBn : meta.titleEn}
        className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 motion-safe:animate-in motion-safe:fade-in"
        onClick={onClose}
      >
        <div
          ref={dialogRef}
          className="bg-white w-full h-full sm:h-auto sm:max-h-[90dvh] sm:max-w-[1060px] sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl border border-slate-200"
          onClick={(e) => e.stopPropagation()}
        >
          {/* STICKY HEADER */}
          <div className="px-4 sm:px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0 pt-[max(1rem,env(safe-area-inset-top))]">
            <div className="flex items-center gap-3 min-w-0">
              <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${meta.headerAccent}`}>
                <HeaderIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-black truncate">
                  {isBn ? meta.titleBn : meta.titleEn}
                </h2>
                <p className="text-[11px] text-slate-300 truncate">
                  {isBn ? meta.subtitleBn : meta.subtitleEn}
                  {dataset?.loadedAt ? ` • As of ${new Date(dataset.loadedAt).toLocaleString()}` : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void fetchBreakdownData()}
                disabled={loading}
                aria-label="Refresh financial data"
                className="min-h-[44px] min-w-[44px] rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                aria-label="Close breakdown modal"
                className="min-h-[44px] min-w-[44px] rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* INTERNALLY SCROLLABLE BODY */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50">
            {/* Balance Overview Hero */}
            <div className={`rounded-3xl p-5 border ${meta.heroBg} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
              <div className="space-y-1">
                <span className="text-[10px] font-bold uppercase tracking-wider opacity-75 block">
                  {cardType === 'internal_transfers'
                    ? isBn
                      ? 'মোট অভ্যন্তরীণ লেনদেন (C→B / B→C)'
                      : 'Cash → Bank / Bank → Cash'
                    : isBn
                    ? 'ড্যাশবোর্ড প্রদর্শিত ব্যালেন্স'
                    : 'Current Dashboard Figure'}
                </span>
                {cardType === 'internal_transfers' ? (
                  <div className="text-xl sm:text-2xl font-mono font-black tabular-nums flex flex-wrap items-center gap-2">
                    <span>{formatBdtAmount(metrics.cashToBankTransfers || 0, true)}</span>
                    <span className="opacity-50">/</span>
                    <span>{formatBdtAmount(metrics.bankToCashTransfers || 0, true)}</span>
                  </div>
                ) : (
                  <div className="text-2xl sm:text-3xl font-mono font-black tabular-nums">
                    {formatBdtAmount(activeSummary?.primaryAmount ?? 0, true)}
                  </div>
                )}
                <div className="text-[11px] opacity-80 flex flex-wrap items-center gap-2">
                  <span>{activeSummary?.count || 0} {isBn ? 'টি বৈধ লেনদেন' : 'eligible transactions'}</span>
                  <span>•</span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Read-only audit view
                  </span>
                </div>
              </div>

              {activeSummary?.reconciliation && (
                <div className="sm:max-w-xs w-full">
                  <ReconciliationBanner reconciliation={activeSummary.reconciliation} isBn={isBn} compact />
                </div>
              )}
            </div>

            {loadError && (
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs flex items-center justify-between gap-3">
                <span className="font-semibold">{loadError}</span>
                <button
                  type="button"
                  onClick={() => void fetchBreakdownData()}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {/* Loading Skeleton */}
            {loading && !dataset && (
              <div className="space-y-3" aria-busy="true">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-14 rounded-2xl bg-slate-200/70 animate-pulse" />
                ))}
              </div>
            )}

            {/* Content once loaded */}
            {dataset && (
              <>
                {/* Full Automatic Reconciliation Card */}
                {activeSummary?.reconciliation && (
                  <ReconciliationBanner reconciliation={activeSummary.reconciliation} isBn={isBn} />
                )}

                {/* Pending Settlements Exclusion Notice (Bank Balance Card) */}
                {cardType === 'bank_balance' && bankBreakdown && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        <strong>Pending Gateway Settlements Excluded:</strong>{' '}
                        {formatBdtAmount(bankBreakdown.pendingGatewaySettlement, true)} in unsettled PayStation collections is tracked separately and NOT included in Available Bank Balance.
                        {bankBreakdown.directBkashWalletBalance > 0 &&
                          ` Direct bKash Wallet balance: ${formatBdtAmount(bankBreakdown.directBkashWalletBalance, true)}.`}
                      </span>
                    </div>
                  </div>
                )}

                {/* Receipt-style Calculation Breakdown */}
                {cardType === 'cash_balance' && cashBreakdown && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                      {isBn ? 'হিসাবের বিবরণী (বিস্তারিত দেখতে ক্লিক করুন)' : 'Calculation Breakdown (click any row to inspect)'}
                    </h3>
                    {cashBreakdown.sections.map(renderExpandableSection)}
                    <div className="rounded-2xl bg-emerald-900 text-white px-4 py-3.5 flex items-center justify-between font-mono text-sm sm:text-base font-black tabular-nums">
                      <span className="font-sans text-xs sm:text-sm uppercase tracking-wider">
                        Available Cash Balance
                      </span>
                      <span>{formatBdtAmount(cashBreakdown.calculatedBalance, true)}</span>
                    </div>
                  </div>
                )}

                {cardType === 'bank_balance' && bankBreakdown && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                      {isBn ? 'ব্যাংক স্টেটমেন্ট বিবরণী (বিস্তারিত দেখতে ক্লিক করুন)' : 'Bank Statement Breakdown (click any row to inspect)'}
                    </h3>
                    {bankBreakdown.sections.map(renderExpandableSection)}
                    <div className="rounded-2xl bg-slate-900 text-white px-4 py-3.5 flex items-center justify-between font-mono text-sm sm:text-base font-black tabular-nums">
                      <span className="font-sans text-xs sm:text-sm uppercase tracking-wider">
                        Available Bank Balance
                      </span>
                      <span>{formatBdtAmount(bankBreakdown.calculatedBalance, true)}</span>
                    </div>
                  </div>
                )}

                {cardType === 'cash_expenses' && expensesBreakdown && (
                  <div className="space-y-4">
                    {/* Expense Distribution Chart */}
                    {expensesBreakdown.categories.length > 0 && (
                      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                        <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                          {isBn ? 'ক্যাটাগরি অনুযায়ী ব্যয় বণ্টন' : 'Expense Distribution by Category'}
                        </h3>
                        <div className="space-y-2">
                          {expensesBreakdown.categories.map((cat) => (
                            <div key={cat.key} className="space-y-1">
                              <div className="flex items-center justify-between text-xs gap-2">
                                <span className="font-bold text-slate-800 truncate">
                                  {isBn ? cat.labelBn : cat.labelEn}
                                </span>
                                <span className="font-mono font-bold text-slate-700 tabular-nums shrink-0">
                                  {formatBdtAmount(cat.amount, true)} ({cat.percentage}%)
                                </span>
                              </div>
                              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${Math.max(2, cat.percentage || 0)}%`,
                                    backgroundColor: cat.colorHex || '#0f766e',
                                  }}
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-2.5">
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                        {isBn ? 'ক্যাটাগরি অনুযায়ী অনুমোদিত নগদ ব্যয়' : 'Approved Cash Expenses by Category'}
                      </h3>
                      {expensesBreakdown.categories.length === 0 ? (
                        <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-xs text-slate-400">
                          No approved cash expenses recorded yet.
                        </div>
                      ) : (
                        expensesBreakdown.categories.map(renderExpandableSection)
                      )}
                      <div className="rounded-2xl bg-slate-900 text-white px-4 py-3.5 flex items-center justify-between font-mono text-sm sm:text-base font-black tabular-nums">
                        <span className="font-sans text-xs sm:text-sm uppercase tracking-wider">
                          Total Approved Cash Expenses
                        </span>
                        <span>{formatBdtAmount(expensesBreakdown.totalApprovedCashExpenses, true)}</span>
                      </div>
                    </div>
                  </div>
                )}

                {cardType === 'internal_transfers' && transfersBreakdown && (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="rounded-2xl bg-white border border-indigo-200 p-4">
                        <span className="text-[10px] font-bold uppercase text-indigo-700 block">
                          Cash → Bank Total
                        </span>
                        <strong className="text-lg font-mono font-black text-indigo-950 tabular-nums">
                          {formatBdtAmount(transfersBreakdown.cashToBankTotal, true)}
                        </strong>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          {transfersBreakdown.cashToBank.count} transfer(s)
                        </span>
                      </div>
                      <div className="rounded-2xl bg-white border border-emerald-200 p-4">
                        <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                          Bank → Cash Total
                        </span>
                        <strong className="text-lg font-mono font-black text-emerald-950 tabular-nums">
                          {formatBdtAmount(transfersBreakdown.bankToCashTotal, true)}
                        </strong>
                        <span className="text-[10px] text-slate-500 block mt-0.5">
                          {transfersBreakdown.bankToCash.count} transfer(s)
                        </span>
                      </div>
                      <div className="rounded-2xl bg-slate-900 text-white p-4">
                        <span className="text-[10px] font-bold uppercase text-slate-300 block">
                          Net Movement
                        </span>
                        <strong className="text-lg font-mono font-black text-amber-300 tabular-nums">
                          {formatBdtAmount(transfersBreakdown.netMovement, true)}
                        </strong>
                        <span className="text-[10px] text-slate-300 block mt-0.5">
                          {transfersBreakdown.netDirection === 'BANK_TO_CASH'
                            ? 'Direction: Bank → Cash'
                            : transfersBreakdown.netDirection === 'CASH_TO_BANK'
                            ? 'Direction: Cash → Bank'
                            : 'Balanced (No net shift)'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(
                        [
                          { id: 'all', label: `All (${transfersBreakdown.eligibleCount})` },
                          { id: 'c2b', label: `A. Cash → Bank (${transfersBreakdown.cashToBank.count})` },
                          { id: 'b2c', label: `B. Bank → Cash (${transfersBreakdown.bankToCash.count})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setTransferTab(tab.id)}
                          className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                            transferTab === tab.id
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2.5">
                      {(transferTab === 'all' || transferTab === 'c2b') &&
                        renderExpandableSection(transfersBreakdown.cashToBank)}
                      {(transferTab === 'all' || transferTab === 'b2c') &&
                        renderExpandableSection(transfersBreakdown.bankToCash)}
                    </div>
                  </div>
                )}

                {/* SEARCH, FILTERS & FULL TRANSACTION HISTORY */}
                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
                        {isBn ? 'লেনদেন ইতিহাস' : 'Transaction History'} ({filteredTransactions.length})
                      </h3>
                      {hasActiveFilters && (
                        <p className="text-[11px] font-mono text-indigo-700 font-bold mt-0.5 tabular-nums">
                          Filtered Eligible Subtotal: {formatBdtAmount(filteredSubtotal, true)} (Dashboard:{' '}
                          {formatBdtAmount(activeSummary?.primaryAmount ?? 0, true)})
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowFilters((f) => !f)}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>{isBn ? 'ফিল্টার' : 'Filters'}</span>
                      </button>
                      {(activeSummary?.excluded.length || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowExcluded((v) => !v)}
                          className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                            showExcluded
                              ? 'bg-amber-100 border-amber-300 text-amber-900'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {showExcluded ? 'Hide' : 'Show'} Excluded ({activeSummary?.excluded.length})
                        </button>
                      )}
                      {hasActiveFilters && (
                        <button
                          type="button"
                          onClick={resetFilters}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Primary Search + Sort */}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search TX ID, name, reference, description..."
                        className="w-full pl-9 pr-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as any)}
                      className="px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold"
                    >
                      <option value="date_desc">Date: Newest First</option>
                      <option value="date_asc">Date: Oldest First</option>
                      <option value="amount_desc">Amount: High to Low</option>
                      <option value="amount_asc">Amount: Low to High</option>
                    </select>
                  </div>

                  {/* Collapsible Advanced Filters */}
                  {showFilters && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-slate-100 text-xs">
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">From Date</span>
                        <input
                          type="date"
                          value={dateFrom}
                          onChange={(e) => setDateFrom(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">To Date</span>
                        <input
                          type="date"
                          value={dateTo}
                          onChange={(e) => setDateTo(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Category / Type</span>
                        <select
                          value={categoryFilter}
                          onChange={(e) => setCategoryFilter(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
                        >
                          <option value="all">All Categories</option>
                          {filterOptions.categories.map((c) => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Payment Method</span>
                        <select
                          value={methodFilter}
                          onChange={(e) => setMethodFilter(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
                        >
                          <option value="all">All Methods</option>
                          {filterOptions.methods.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Status</span>
                        <select
                          value={statusFilter}
                          onChange={(e) => setStatusFilter(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50"
                        >
                          <option value="all">All Statuses</option>
                          {filterOptions.statuses.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Min Amount (৳)</span>
                        <input
                          type="number"
                          min="0"
                          value={amountMin}
                          onChange={(e) => setAmountMin(e.target.value)}
                          placeholder="0"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-slate-500">Max Amount (৳)</span>
                        <input
                          type="number"
                          min="0"
                          value={amountMax}
                          onChange={(e) => setAmountMax(e.target.value)}
                          placeholder="Any"
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono"
                        />
                      </label>
                    </div>
                  )}

                  {renderTransactionRows(filteredTransactions)}
                </div>
              </>
            )}
          </div>

          {/* STICKY FOOTER */}
          <div className="px-4 sm:px-6 py-3.5 bg-white border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
            <div className="text-[11px] font-bold flex items-center gap-2 text-slate-600">
              {activeSummary?.reconciliation?.status === 'verified' ? (
                <span className="text-emerald-700 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" />
                  Verified ({formatBdtAmount(0, true)} diff)
                </span>
              ) : activeSummary?.reconciliation?.status === 'mismatch' ? (
                <span className="text-rose-700 inline-flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4" />
                  Mismatch ({formatBdtAmount(activeSummary.reconciliation.difference, true)})
                </span>
              ) : (
                <span className="text-amber-700 inline-flex items-center gap-1">
                  <HelpCircle className="w-4 h-4" />
                  Unable to verify
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={!dataset}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!dataset}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                {isBn ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* NESTED TRANSACTION DETAIL MODAL (Read-only, preserves parent state) */}
      {selectedItem && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[75] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSelectedItem(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-lg max-h-[88dvh] overflow-y-auto p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <span className="font-mono font-bold text-indigo-700 text-xs">{selectedItem.txCode}</span>
                <h3 className="text-base font-black text-slate-900 mt-0.5">{selectedItem.category}</h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Close transaction detail"
                className="min-h-[40px] min-w-[40px] rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-2xl font-mono font-black tabular-nums text-slate-900">
              {selectedItem.sign === '+' ? '+' : selectedItem.sign === '-' ? '-' : ''}
              {formatBdtAmount(selectedItem.amount, true)}
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 rounded-2xl p-4 border border-slate-200">
              <div>
                <dt className="text-[10px] font-bold uppercase text-slate-500">Date & Time</dt>
                <dd className="font-semibold text-slate-800">{formatDateTime(selectedItem.date, selectedItem.timestamp)}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-slate-500">Status</dt>
                <dd className="font-black text-slate-800">{selectedItem.status}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-slate-500">Member / Payer / Vendor</dt>
                <dd className="font-semibold text-slate-800">{selectedItem.partyName}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-slate-500">Payment Method</dt>
                <dd className="font-semibold text-slate-800">{selectedItem.paymentMethod}</dd>
              </div>
              {selectedItem.sourceAccount && (
                <div className="sm:col-span-2 flex items-center gap-2 font-bold text-indigo-900 bg-indigo-50 px-3 py-2 rounded-xl">
                  <span>{selectedItem.sourceAccount}</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                  <span>{selectedItem.destinationAccount}</span>
                </div>
              )}
              <div className="sm:col-span-2">
                <dt className="text-[10px] font-bold uppercase text-slate-500">Purpose / Description</dt>
                <dd className="font-medium text-slate-800">{selectedItem.description}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-slate-500">Processed / Submitted By</dt>
                <dd className="font-semibold text-slate-800">{selectedItem.processedBy}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase text-slate-500">Reference Number</dt>
                <dd className="font-mono font-semibold text-slate-800">{selectedItem.referenceNo || '—'}</dd>
              </div>
              {selectedItem.approvedBy && (
                <div className="sm:col-span-2">
                  <dt className="text-[10px] font-bold uppercase text-slate-500">Approved By</dt>
                  <dd className="font-semibold text-slate-800">
                    {selectedItem.approvedBy}
                    {selectedItem.approvedAt ? ` • ${formatDateTime('', selectedItem.approvedAt)}` : ''}
                  </dd>
                </div>
              )}
              {selectedItem.grossAmount !== undefined && (
                <div className="sm:col-span-2 bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-1 font-mono tabular-nums">
                  <div className="flex justify-between"><span>Gross Settled:</span><strong>{formatBdtAmount(selectedItem.grossAmount, true)}</strong></div>
                  <div className="flex justify-between"><span>Gateway Fee Deducted:</span><strong>{formatBdtAmount(selectedItem.gatewayFee || 0, true)}</strong></div>
                  <div className="flex justify-between"><span>Other Deductions:</span><strong>{formatBdtAmount(selectedItem.otherDeductions || 0, true)}</strong></div>
                  <div className="flex justify-between border-t border-sky-200 pt-1"><span>Net Bank Credit:</span><strong>{formatBdtAmount(selectedItem.netSettlementAmount ?? selectedItem.amount, true)}</strong></div>
                </div>
              )}
            </dl>

            <div className="flex items-center justify-between gap-2 pt-1">
              {selectedItem.receipt ? (
                <button
                  type="button"
                  onClick={() => void openReceipt(selectedItem.receipt)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>View Receipt / Voucher</span>
                </button>
              ) : (
                <span className="text-slate-500 font-medium">Receipt unavailable</span>
              )}
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EXISTING AUTHORIZED EXPENSE DOCUMENT VIEWER (STRICTLY READ-ONLY) */}
      {expenseDocsModal && (
        <FinanceDocumentViewerModal
          isOpen={true}
          onClose={() => setExpenseDocsModal(null)}
          documents={expenseDocsModal.docs}
          expenseCode={expenseDocsModal.expenseCode}
          language={language}
          isAdminMode={true}
          readOnly={true}
        />
      )}

      {/* SIGNED STORAGE RECEIPT / SETTLEMENT STATEMENT VIEWER */}
      {storageReceiptModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[80] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setStorageReceiptModal(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-black truncate">{storageReceiptModal.title}</h4>
                <p className="text-[11px] text-slate-300 truncate">{storageReceiptModal.filename}</p>
              </div>
              <div className="flex items-center gap-2">
                {storageReceiptModal.signedUrl && (
                  <a
                    href={storageReceiptModal.signedUrl}
                    download={storageReceiptModal.filename}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setStorageReceiptModal(null)}
                  className="min-h-[40px] min-w-[40px] rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-900 p-4 overflow-auto flex items-center justify-center min-h-[320px]">
              {storageReceiptModal.loading ? (
                <div className="text-slate-300 text-xs flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Loading secure receipt...</span>
                </div>
              ) : storageReceiptModal.error ? (
                <div className="text-rose-300 text-xs text-center">{storageReceiptModal.error}</div>
              ) : storageReceiptModal.filename.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  src={storageReceiptModal.signedUrl}
                  title={storageReceiptModal.filename}
                  className="w-full h-[65vh] rounded-xl bg-white"
                />
              ) : (
                <img
                  src={storageReceiptModal.signedUrl}
                  alt={storageReceiptModal.filename}
                  className="max-w-full max-h-[65vh] object-contain rounded-xl"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
