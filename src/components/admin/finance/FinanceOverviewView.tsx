import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  FileDown,
  HeartHandshake,
  Info,
  Landmark,
  PlusCircle,
  Receipt,
  RefreshCw,
  Search,
  UserCheck,
  Wallet,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from 'lucide-react';
import {
  FinanceAccountBucket,
  FinanceAdminDashboardSnapshot,
  FinanceOverviewTransactionFilter,
  FinanceOverviewTransactionItem,
  FinanceRegistrationCollectionBucket,
  FinanceRevenueBreakdown,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import { FinanceAccountHistoryModal } from './FinanceAccountHistoryModal';
import { RevenueCollectionBreakdown } from './RevenueCollectionBreakdown';
import { RegistrationCollectionDrilldownModal } from './RegistrationCollectionDrilldownModal';
import { OfficialFinancialReportModal } from './OfficialFinancialReportModal';
import { Language } from '../../../types';

interface FinanceOverviewViewProps {
  snapshot: FinanceAdminDashboardSnapshot;
  revenueBreakdown?: FinanceRevenueBreakdown | null;
  revenueLoading?: boolean;
  revenueError?: string | null;
  onRefreshRevenue?: () => void;
  language?: Language;
  onSyncNow: () => void;
  isSyncing: boolean;
  onOpenNewExpense: () => void;
  onOpenHandCash?: () => void;
  onNavigateSection: (section: string) => void;
  onDataChanged?: () => void;
}

const DEFAULT_FILTERS: FinanceOverviewTransactionFilter = {
  dateFrom: '',
  dateTo: '',
  channel: 'ALL',
  source: 'ALL',
  account: 'ALL',
  settlementStatus: 'ALL',
  approvalStatus: 'ALL',
  search: '',
  limit: 15,
  offset: 0,
};

export const FinanceOverviewView: React.FC<FinanceOverviewViewProps> = ({
  snapshot,
  revenueBreakdown = null,
  revenueLoading = false,
  revenueError = null,
  onRefreshRevenue,
  language = 'en',
  onSyncNow,
  isSyncing,
  onOpenNewExpense,
  onOpenHandCash,
  onNavigateSection,
  onDataChanged,
}) => {
  const isBn = language === 'bn';
  const m = snapshot.metrics;

  const [showFormulaDetail, setShowFormulaDetail] = useState<string | null>(null);
  const [showCategoryBreakdown, setShowCategoryBreakdown] = useState(false);
  const [historyBucket, setHistoryBucket] = useState<FinanceAccountBucket | null>(null);
  const [drilldownModal, setDrilldownModal] = useState<{
    bucket: FinanceRegistrationCollectionBucket;
    title: string;
    subtitle: string;
  } | null>(null);
  const [reportModalOpen, setReportModalOpen] = useState(false);

  // Database-driven Financial Transaction History state
  const [filters, setFilters] = useState<FinanceOverviewTransactionFilter>(DEFAULT_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [txLoading, setTxLoading] = useState(true);
  const [txError, setTxError] = useState('');
  const [txItems, setTxItems] = useState<FinanceOverviewTransactionItem[]>([]);
  const [txTotalCount, setTxTotalCount] = useState(0);
  const [txInflow, setTxInflow] = useState(0);
  const [txOutflow, setTxOutflow] = useState(0);

  // Computed metrics (authoritative backend values with safe fallbacks)
  const availableCash = m.availableCashBalance ?? 0;
  const availableBank = m.availableBankBalance ?? 0;
  const totalAvailableBalance = m.totalAvailableBalance ?? availableCash + availableBank;
  const pendingSettlement = m.pendingSettlement ?? 0;

  const onlineReg = m.gatewayRegistrationCollection ?? m.totalRegistrationCollection;
  const offlineReg = m.cashRegistrationCollection ?? 0;
  const totalReg = m.totalRegistrationCollection ?? onlineReg + offlineReg;

  const onlineDon = m.gatewayDonationCollection ?? m.totalDonationCollection;
  const offlineDon = m.cashDonationCollection ?? 0;
  const totalDon = m.totalDonationCollection ?? onlineDon + offlineDon;

  const totalOnlineCollection = m.totalOnlineCollection ?? onlineReg + onlineDon;
  const totalBankSettlement = m.totalBankSettlement ?? 0;
  const gatewayCharges = m.gatewayCharges ?? 0;
  const actualBankCredits = m.actualBankCredits ?? totalBankSettlement + (m.cashToBankTransfers ?? 0);
  const discrepancyCount = m.settlementDiscrepancyCount ?? 0;
  const discrepancyAmount = m.settlementDiscrepancyAmount ?? 0;

  // Debounce search text cleanly into filters
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((prev) =>
        prev.search === searchInput ? prev : { ...prev, search: searchInput, offset: 0 }
      );
    }, 280);
    return () => clearTimeout(t);
  }, [searchInput]);

  const loadTransactions = useCallback(async () => {
    setTxLoading(true);
    setTxError('');
    const res = await CentralFinanceService.getOverviewTransactions(filters);
    if (!res.success) {
      setTxError(res.error || 'Failed to load database transaction history.');
      setTxItems([]);
      setTxTotalCount(0);
      setTxInflow(0);
      setTxOutflow(0);
    } else {
      setTxItems(res.items);
      setTxTotalCount(res.totalCount);
      setTxInflow(res.filteredInflow);
      setTxOutflow(res.filteredOutflow);
    }
    setTxLoading(false);
  }, [filters]);

  // Reload from database whenever filters change or metrics recompute
  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions, m.computedAt]);

  const updateFilter = <K extends keyof FinanceOverviewTransactionFilter>(
    key: K,
    val: FinanceOverviewTransactionFilter[K]
  ) => {
    setFilters((prev) => ({ ...prev, [key]: val, offset: 0 }));
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setFilters(DEFAULT_FILTERS);
  };

  const pageSize = filters.limit || 15;
  const currentOffset = filters.offset || 0;
  const currentPage = Math.floor(currentOffset / pageSize) + 1;
  const totalPages = Math.max(1, Math.ceil(txTotalCount / pageSize));

  const activeCategories = snapshot.categories.filter((c) => c.status !== 'ARCHIVED');
  const maxCatSpend = Math.max(
    1,
    ...activeCategories.map((c) => c.dbSpent + c.adjAdd - c.adjDed)
  );

  return (
    <div className="space-y-6">
      {/* Header & Primary Actions */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              {isBn ? 'কেন্দ্রীয় আর্থিক ওভারভিউ' : 'Central Financial Overview'}
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-100 text-slate-700 border border-slate-300">
              {m.operatingMode.replace('_', ' ')}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {isBn
              ? 'সকল হিসাব সরাসরি ডাটাবেস থেকে পরিচালিত • সর্বশেষ সিঙ্ক:'
              : 'Database-authoritative financial ledger • Last Sync:'}{' '}
            <span className="font-mono font-semibold text-slate-700">
              {snapshot.syncSettings?.last_sync_at
                ? new Date(snapshot.syncSettings.last_sync_at).toLocaleString()
                : new Date(m.computedAt).toLocaleString()}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSyncNow}
            disabled={isSyncing}
            className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[42px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'সিঙ্ক করুন' : 'Sync Now'}</span>
          </button>
          {onOpenHandCash && (
            <button
              type="button"
              onClick={onOpenHandCash}
              className="px-4 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[42px]"
            >
              <Banknote className="w-4 h-4 text-emerald-700" />
              <span>{isBn ? '+ হ্যান্ড ক্যাশ' : '+ Hand Cash'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewExpense}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[42px]"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{isBn ? 'খরচ যোগ করুন' : 'Add Expense'}</span>
          </button>
          <button
            type="button"
            onClick={() => setReportModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-[#881337] hover:bg-[#9F1239] text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[42px] shadow-xs"
            title="Preview, Download PDF, or Print Official Financial Report"
          >
            <FileDown className="w-4 h-4" />
            <span>{isBn ? 'আর্থিক প্রতিবেদন PDF' : 'Financial Report PDF'}</span>
          </button>
        </div>
      </div>

      {/* TOTAL REVENUE & COLLECTION BREAKDOWN (TOP OF OVERVIEW, BEFORE AVAILABLE BALANCE) */}
      <RevenueCollectionBreakdown
        data={revenueBreakdown}
        loading={revenueLoading}
        error={revenueError}
        language={language}
        onRefresh={() => (onRefreshRevenue ? onRefreshRevenue() : onSyncNow())}
        isRefreshing={isSyncing || revenueLoading}
      />

      {/* SECTION A: AVAILABLE BALANCE (STRICTLY SEPARATE FROM REVENUE & PENDING FUNDS) */}
      <section className="space-y-3" aria-label="Available Balance Summary">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-1">
          <div>
            <h3 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-800">
              {isBn ? '১. বর্তমান তহবিল স্থিতি' : 'A. Available Balance'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isBn
                ? 'মোট ব্যবহারযোগ্য তহবিল = হাতে থাকা নগদ + ব্যাংক ব্যালেন্স (গেটওয়ে বকেয়া ব্যালেন্সে যুক্ত হয় না)'
                : 'Total Available Balance = Available Cash + Available Bank Balance (Pending gateway funds are kept strictly separate)'}
            </p>
          </div>
          <div className="px-4 py-2 rounded-2xl bg-emerald-700 text-white flex items-center gap-2.5 shadow-xs self-start sm:self-auto">
            <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-100">
              Total Available Balance:
            </span>
            <strong className="text-base sm:text-lg font-mono font-black tabular-nums">
              {formatBdtAmount(totalAvailableBalance)}
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* 1. Available Cash (Green) — Clickable Card + Eye Icon */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setHistoryBucket('CASH')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setHistoryBucket('CASH');
              }
            }}
            className="rounded-3xl p-5 bg-emerald-50 border-2 border-emerald-200 hover:border-emerald-400 hover:shadow-md transition text-emerald-950 space-y-3 shadow-xs cursor-pointer group focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
            aria-label="Available Cash — click to inspect complete Cash transaction history"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-black uppercase tracking-wide text-emerald-900 block">
                    Available Cash
                  </span>
                  <span className="text-[11px] text-emerald-700">Physical Hand Cash on Hand</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHistoryBucket('CASH');
                  }}
                  className="p-1.5 rounded-lg bg-emerald-100/80 text-emerald-800 hover:bg-emerald-200 cursor-pointer"
                  aria-label="View Available Cash transaction history"
                  title="View Cash Transaction History"
                >
                  <Eye className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowFormulaDetail(showFormulaDetail === 'cash' ? null : 'cash');
                  }}
                  className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
                  aria-label="Explain Available Cash formula"
                  title="Formula details"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-emerald-900">
              {formatBdtAmount(availableCash)}
            </div>

            <div className="pt-2 border-t border-emerald-200/80 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-emerald-800">
              <span>Offline Reg + Don:</span>
              <span className="text-right font-mono font-bold">
                {formatBdtAmount(offlineReg + offlineDon)}
              </span>
              <span>Other Cash / Bank→Cash:</span>
              <span className="text-right font-mono font-bold">
                {formatBdtAmount((m.openingCashBalance ?? 0) + (m.otherCashReceipts ?? 0) + (m.bankToCashTransfers ?? 0))}
              </span>
              <span>Less Cash Expenses:</span>
              <span className="text-right font-mono font-bold text-rose-700">
                -{formatBdtAmount(m.cashExpenses + (m.reimbursementsCash ?? 0))}
              </span>
              <span>Less Cash-to-Bank:</span>
              <span className="text-right font-mono font-bold text-blue-700">
                -{formatBdtAmount(m.cashToBankTransfers ?? 0)}
              </span>
            </div>

            {showFormulaDetail === 'cash' && (
              <p
                onClick={(e) => e.stopPropagation()}
                className="text-[10px] bg-white/80 rounded-xl p-2 border border-emerald-200 text-emerald-900"
              >
                Available Cash = Opening Cash + Offline Registration + Offline Donation + Other Cash Receipts + Bank-to-Cash Transfers - Cash Expenses - Cash Deposits to Bank.
              </p>
            )}
          </div>

          {/* 2. Available Bank Balance (Blue) — Clickable Card + Eye Icon */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setHistoryBucket('BANK')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setHistoryBucket('BANK');
              }
            }}
            className="rounded-3xl p-5 bg-sky-50 border-2 border-sky-200 hover:border-blue-400 hover:shadow-md transition text-sky-950 space-y-3 shadow-xs cursor-pointer group focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            aria-label="Available Bank Balance — click to inspect complete Bank transaction history"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Landmark className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-black uppercase tracking-wide text-blue-950 block">
                    Available Bank Balance
                  </span>
                  <span className="text-[11px] text-blue-700">Reconciled Bank Funds</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHistoryBucket('BANK');
                  }}
                  className="p-1.5 rounded-lg bg-sky-100 text-blue-800 hover:bg-sky-200 cursor-pointer"
                  aria-label="View Available Bank transaction history"
                  title="View Bank Transaction History"
                >
                  <Eye className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowFormulaDetail(showFormulaDetail === 'bank' ? null : 'bank');
                  }}
                  className="p-1.5 rounded-lg text-blue-700 hover:bg-sky-100 cursor-pointer"
                  aria-label="Explain Available Bank Balance formula"
                  title="Formula details"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-blue-950">
              {formatBdtAmount(availableBank)}
            </div>

            <div className="pt-2 border-t border-sky-200/80 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-blue-900">
              <span>Settled Online Credits:</span>
              <span className="text-right font-mono font-bold">
                {formatBdtAmount(totalBankSettlement)}
              </span>
              <span>Cash Deposited + Opening:</span>
              <span className="text-right font-mono font-bold">
                {formatBdtAmount((m.openingBankBalance ?? 0) + (m.cashToBankTransfers ?? 0))}
              </span>
              <span>Less Bank Expenses / B→C:</span>
              <span className="text-right font-mono font-bold text-rose-700">
                -{formatBdtAmount(m.bankExpenses + (m.reimbursementsBank ?? 0) + (m.bankToCashTransfers ?? 0))}
              </span>
              <span>Bank Ready for Spend:</span>
              <span className="text-right font-mono font-bold text-emerald-800">
                {formatBdtAmount(availableBank)}
              </span>
            </div>

            {showFormulaDetail === 'bank' && (
              <p
                onClick={(e) => e.stopPropagation()}
                className="text-[10px] bg-white/80 rounded-xl p-2 border border-sky-200 text-blue-950"
              >
                Available Bank Balance = Opening Bank + Verified Gateway Settlements + Cash-to-Bank Transfers - Bank-to-Cash Transfers + Bank Adjustments - Bank Expenses - Bank Reimbursements.
              </p>
            )}
          </div>

          {/* 3. Pending Gateway Settlement (Orange) — Clickable Card + Eye Icon */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => setHistoryBucket('PENDING_GATEWAY')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setHistoryBucket('PENDING_GATEWAY');
              }
            }}
            className="rounded-3xl p-5 bg-amber-50 border-2 border-amber-200 hover:border-amber-400 hover:shadow-md transition text-amber-950 space-y-3 shadow-xs cursor-pointer group focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            aria-label="Pending Gateway Settlement — click to inspect complete Online Payment and Settlement history"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <span className="text-xs font-black uppercase tracking-wide text-amber-950 block">
                    Pending Gateway Settlement
                  </span>
                  <span className="text-[11px] text-amber-800">Not Yet Settled into Bank</span>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setHistoryBucket('PENDING_GATEWAY');
                  }}
                  className="p-1.5 rounded-lg bg-amber-100 text-amber-900 hover:bg-amber-200 cursor-pointer"
                  aria-label="View Pending Gateway Settlement history"
                  title="View Gateway Settlement History"
                >
                  <Eye className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowFormulaDetail(showFormulaDetail === 'pending' ? null : 'pending');
                  }}
                  className="p-1.5 rounded-lg text-amber-800 hover:bg-amber-100 cursor-pointer"
                  aria-label="Explain Pending Settlement formula"
                  title="Formula details"
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="text-2xl sm:text-3xl font-black font-mono tabular-nums text-amber-950">
              {formatBdtAmount(pendingSettlement)}
            </div>

            <div className="pt-2 border-t border-amber-200/80 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-amber-900">
              <span>Total Online Collection:</span>
              <span className="text-right font-mono font-bold">
                {formatBdtAmount(totalOnlineCollection)}
              </span>
              <span>Already Settled to Bank:</span>
              <span className="text-right font-mono font-bold text-emerald-800">
                -{formatBdtAmount(totalBankSettlement)}
              </span>
              <span className="col-span-2 text-[10px] text-amber-800 font-semibold pt-1">
                Not included in Available Cash or Bank Balance.
              </span>
            </div>

            {showFormulaDetail === 'pending' && (
              <p
                onClick={(e) => e.stopPropagation()}
                className="text-[10px] bg-white/80 rounded-xl p-2 border border-amber-200 text-amber-950"
              >
                Pending Gateway Settlement = Eligible Online Collections (Online Reg + Online Donations) - Verified Gateway Settlements.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* SECTION B: REGISTRATION & DONATION COLLECTIONS (STRICTLY SEPARATE) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Registration Collection */}
        <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center">
                <UserCheck className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">Total Registration Collection</h3>
                <p className="text-[11px] text-slate-500">
                  Formula: Registration Payment + Manual Registration Collection (Cash kept separate)
                </p>
              </div>
            </div>
            <strong className="text-xl font-mono font-black text-slate-900 tabular-nums">
              {formatBdtAmount(totalReg)}
            </strong>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <button
              type="button"
              onClick={() =>
                setDrilldownModal({
                  bucket: 'REGISTRATION_PAYMENT',
                  title: 'Registration Payment (Online & Electronic)',
                  subtitle: 'Public Online + Venue PayStation + Direct bKash + Verified Bank Transfer',
                })
              }
              className="text-left p-3 rounded-2xl bg-sky-50 border border-sky-200 hover:border-sky-400 transition cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase text-blue-800 block">
                Registration Payment
              </span>
              <strong className="text-base font-mono font-black text-blue-950 mt-0.5 block">
                {formatBdtAmount(onlineReg)}
              </strong>
              <span className="text-[10px] text-blue-700 underline">
                Click to inspect Electronic &amp; Bank
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                setDrilldownModal({
                  bucket: 'MANUAL_REGISTRATION',
                  title: '+ Manual Registration Collection (Hand Cash)',
                  subtitle: 'Venue Desk Hand Cash only — separate from main/online total',
                })
              }
              className="text-left p-3 rounded-2xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 transition cursor-pointer"
            >
              <span className="text-[10px] font-bold uppercase text-emerald-800 block">
                + Manual Registration Collection
              </span>
              <strong className="text-base font-mono font-black text-emerald-950 mt-0.5 block">
                +{formatBdtAmount(offlineReg)}
              </strong>
              <span className="text-[10px] text-emerald-700 underline">
                Click to inspect Hand Cash receipts
              </span>
            </button>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-bold uppercase text-slate-600 block">
                Total Registration
              </span>
              <strong className="text-base font-mono font-black text-slate-900 mt-0.5 block">
                {formatBdtAmount(totalReg)}
              </strong>
              <span className="text-[10px] text-slate-500">
                Adj: {formatBdtAmount(m.breakdown.registrationCollection.additions - m.breakdown.registrationCollection.deductions)}
                {(m.directBkashWalletBalance ?? 0) > 0 ? ` • bKash Wallet: ${formatBdtAmount(m.directBkashWalletBalance!)}` : ''}
              </span>
            </div>
          </div>

          <RegistrationCollectionDrilldownModal
            isOpen={Boolean(drilldownModal)}
            bucket={drilldownModal?.bucket ?? null}
            title={drilldownModal?.title ?? ''}
            subtitle={drilldownModal?.subtitle}
            onClose={() => setDrilldownModal(null)}
          />
        </section>

        {/* Donation Collection */}
        <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center">
                <HeartHandshake className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">Total Donation Collection</h3>
                <p className="text-[11px] text-slate-500">
                  Formula: Online Donation + Offline Donation
                </p>
              </div>
            </div>
            <strong className="text-xl font-mono font-black text-slate-900 tabular-nums">
              {formatBdtAmount(totalDon)}
            </strong>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200">
              <span className="text-[10px] font-bold uppercase text-blue-800 block">
                Online Donation
              </span>
              <strong className="text-base font-mono font-black text-blue-950 mt-0.5 block">
                {formatBdtAmount(onlineDon)}
              </strong>
              <span className="text-[10px] text-blue-700">Separate + reg-linked online</span>
            </div>

            <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
              <span className="text-[10px] font-bold uppercase text-emerald-800 block">
                Offline Donation
              </span>
              <strong className="text-base font-mono font-black text-emerald-950 mt-0.5 block">
                {formatBdtAmount(offlineDon)}
              </strong>
              <span className="text-[10px] text-emerald-700">Verified Hand Cash receipts</span>
            </div>

            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-[10px] font-bold uppercase text-slate-600 block">
                Total Donation
              </span>
              <strong className="text-base font-mono font-black text-slate-900 mt-0.5 block">
                {formatBdtAmount(totalDon)}
              </strong>
              <span className="text-[10px] text-slate-500">
                Adj: {formatBdtAmount(m.breakdown.donationCollection.additions - m.breakdown.donationCollection.deductions)}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* SECTION C: BANK & GATEWAY SETTLEMENT OVERVIEW */}
      <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-sky-100 text-blue-800 flex items-center justify-center">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                Bank &amp; Gateway Settlement Overview
              </h3>
              <p className="text-[11px] text-slate-500">
                Tracks online gateway payouts, recorded gateway charges, and actual verified bank credits
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('settlements')}
            className="text-xs font-bold text-blue-700 hover:underline self-start sm:self-auto cursor-pointer"
          >
            Manage Settlements →
          </button>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200">
            <span className="text-[10px] font-bold uppercase text-blue-800 block">
              1. Total Online Collection
            </span>
            <strong className="text-lg font-mono font-black text-blue-950 mt-1 block">
              {formatBdtAmount(totalOnlineCollection)}
            </strong>
            <span className="text-[10px] text-blue-700">Online Reg + Online Don</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
            <span className="text-[10px] font-bold uppercase text-emerald-800 block">
              2. Total Bank Settlement
            </span>
            <strong className="text-lg font-mono font-black text-emerald-950 mt-1 block">
              {formatBdtAmount(totalBankSettlement)}
            </strong>
            <span className="text-[10px] text-emerald-700">Gateway payouts settled</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
            <span className="text-[10px] font-bold uppercase text-amber-800 block">
              3. Pending Gateway Settlement
            </span>
            <strong className="text-lg font-mono font-black text-amber-950 mt-1 block">
              {formatBdtAmount(pendingSettlement)}
            </strong>
            <span className="text-[10px] text-amber-800">Unsettled at PayStation</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-600 block">
              4. Gateway Charges
            </span>
            <strong className="text-lg font-mono font-black text-slate-900 mt-1 block">
              {formatBdtAmount(gatewayCharges)}
            </strong>
            <span className="text-[10px] text-slate-500">Recorded PayStation fees</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200">
            <span className="text-[10px] font-bold uppercase text-blue-800 block">
              5. Actual Bank Credits
            </span>
            <strong className="text-lg font-mono font-black text-blue-950 mt-1 block">
              {formatBdtAmount(actualBankCredits)}
            </strong>
            <span className="text-[10px] text-blue-700">
              Bank statement + Cash deposits
            </span>
          </div>
        </div>

        {discrepancyCount > 0 || Math.abs(discrepancyAmount) > 0.01 ? (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 flex items-center justify-between gap-3 flex-wrap text-xs">
            <div className="flex items-center gap-2 text-rose-900">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                <strong>Settlement Mismatch Detected:</strong> {discrepancyCount} settlement record(s) show a net difference of{' '}
                <strong className="font-mono">{formatBdtAmount(discrepancyAmount)}</strong> between gateway settlement and bank statement credits.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('settlements')}
              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold cursor-pointer"
            >
              Reconcile Mismatch
            </button>
          </div>
        ) : (
          <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-center gap-2 text-[11px] text-emerald-900 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Bank Reconciliation Verified: Gateway settlement amounts match verified bank statement credits ({snapshot.weeklySettlements.length} settlement period(s)).
            </span>
          </div>
        )}
      </section>

      {/* SECTION D: EXPENSE OVERVIEW */}
      <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">Expense Overview</h3>
              <p className="text-[11px] text-slate-500">
                Only approved expenses deduct from their corresponding Cash or Bank balance
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowCategoryBreakdown((v) => !v)}
              className="text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              {showCategoryBreakdown ? 'Hide Categories' : 'Category Breakdown'}
            </button>
            <button
              type="button"
              onClick={() => onNavigateSection('expenses')}
              className="text-xs font-bold text-rose-700 hover:underline cursor-pointer"
            >
              Manage Expenses →
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200">
            <span className="text-[10px] font-bold uppercase text-rose-800 block">
              Total Approved Expenses
            </span>
            <strong className="text-lg font-mono font-black text-rose-950 mt-1 block">
              {formatBdtAmount(m.totalApprovedExpenses)}
            </strong>
            <span className="text-[10px] text-rose-700">Deducted from balances</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-600 block">
              Cash Expenses
            </span>
            <strong className="text-lg font-mono font-black text-slate-900 mt-1 block">
              {formatBdtAmount(m.cashExpenses)}
            </strong>
            <span className="text-[10px] text-slate-500">Paid from Hand Cash</span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-600 block">
              Bank Expenses
            </span>
            <strong className="text-lg font-mono font-black text-slate-900 mt-1 block">
              {formatBdtAmount(m.bankExpenses)}
            </strong>
            <span className="text-[10px] text-slate-500">Paid from Bank account</span>
          </div>

          <div
            className={`p-3.5 rounded-2xl border ${
              m.missingReceiptCount > 0
                ? 'bg-rose-50 border-rose-300'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <span
              className={`text-[10px] font-bold uppercase block ${
                m.missingReceiptCount > 0 ? 'text-rose-800' : 'text-slate-600'
              }`}
            >
              Missing Receipts
            </span>
            <strong
              className={`text-lg font-mono font-black mt-1 block ${
                m.missingReceiptCount > 0 ? 'text-rose-900' : 'text-slate-900'
              }`}
            >
              {formatBdtAmount(m.missingReceiptAmount)}
            </strong>
            <span className="text-[10px] text-slate-500">
              {m.missingReceiptCount} transaction(s)
            </span>
          </div>

          <div
            className={`p-3.5 rounded-2xl border ${
              m.pendingApprovalCount > 0
                ? 'bg-amber-50 border-amber-300'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <span
              className={`text-[10px] font-bold uppercase block ${
                m.pendingApprovalCount > 0 ? 'text-amber-800' : 'text-slate-600'
              }`}
            >
              Pending Approvals
            </span>
            <strong
              className={`text-lg font-mono font-black mt-1 block ${
                m.pendingApprovalCount > 0 ? 'text-amber-950' : 'text-slate-900'
              }`}
            >
              {formatBdtAmount(m.pendingVerification)}
            </strong>
            <span className="text-[10px] text-slate-500">
              {m.pendingApprovalCount} awaiting approval
            </span>
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <span className="text-[10px] font-bold uppercase text-slate-600 block">
              Outstanding Reimb.
            </span>
            <strong className="text-lg font-mono font-black text-slate-900 mt-1 block">
              {formatBdtAmount(m.outstandingReimbursements)}
            </strong>
            <span className="text-[10px] text-slate-500">Personal advance unpaid</span>
          </div>
        </div>

        {m.missingReceiptCount > 0 && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 flex items-center justify-between gap-3 flex-wrap text-xs">
            <div className="flex items-center gap-2 text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                <strong>{m.missingReceiptCount} expense(s)</strong> totaling{' '}
                <strong className="font-mono">{formatBdtAmount(m.missingReceiptAmount)}</strong> are flagged with missing receipts.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigateSection('expenses')}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
            >
              Inspect Receipts
            </button>
          </div>
        )}

        {showCategoryBreakdown && (
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-600">
              Category Expense Breakdown
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activeCategories.map((cat) => {
                const net = Math.max(0, cat.dbSpent + cat.adjAdd - cat.adjDed);
                const widthPct = Math.round((net / maxCatSpend) * 100);
                return (
                  <div key={cat.id} className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="font-semibold text-slate-700">
                        {isBn ? cat.nameBn : cat.nameEn}
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatBdtAmount(net)} ({cat.expenseCount} tx)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${widthPct}%`, backgroundColor: cat.color || '#0284C7' }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* SECTION E: FINANCIAL TRANSACTION HISTORY (DATABASE-BACKED + ALL FILTERS) */}
      <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-slate-700" />
              <span>Financial Transaction History</span>
            </h3>
            <p className="text-[11px] text-slate-500">
              Live unified audit-safe ledger directly from Supabase (zero duplicate counting)
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-bold">
              Records: {txTotalCount.toLocaleString()}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono font-bold">
              Inflow: {formatBdtAmount(txInflow)}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-rose-50 text-rose-800 border border-rose-200 font-mono font-bold">
              Outflow: {formatBdtAmount(txOutflow)}
            </span>
          </div>
        </div>

        {/* Multi-criteria DB Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-2 text-xs">
          <div className="relative xl:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search ID, description, method..."
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
            />
          </div>

          <input
            type="date"
            aria-label="Date From"
            value={filters.dateFrom || ''}
            onChange={(e) => updateFilter('dateFrom', e.target.value)}
            className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
          />

          <input
            type="date"
            aria-label="Date To"
            value={filters.dateTo || ''}
            onChange={(e) => updateFilter('dateTo', e.target.value)}
            className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-mono text-xs"
          />

          <select
            aria-label="Filter Online or Offline"
            value={filters.channel || 'ALL'}
            onChange={(e) => updateFilter('channel', e.target.value as any)}
            className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-xs"
          >
            <option value="ALL">Channel: All</option>
            <option value="ONLINE">Online</option>
            <option value="OFFLINE">Offline</option>
          </select>

          <select
            aria-label="Filter Source"
            value={filters.source || 'ALL'}
            onChange={(e) => updateFilter('source', e.target.value as any)}
            className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-xs"
          >
            <option value="ALL">Source: All</option>
            <option value="REGISTRATION">Registration</option>
            <option value="DONATION">Donation</option>
            <option value="SETTLEMENT">Settlement</option>
            <option value="EXPENSE">Expense</option>
            <option value="OTHER">Other / Transfer</option>
          </select>

          <select
            aria-label="Filter Account"
            value={filters.account || 'ALL'}
            onChange={(e) => updateFilter('account', e.target.value as any)}
            className="px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-xs"
          >
            <option value="ALL">Account: All</option>
            <option value="CASH">Cash</option>
            <option value="BANK">Bank / Gateway</option>
          </select>

          <div className="flex gap-1.5">
            <select
              aria-label="Filter Settlement or Approval Status"
              value={
                filters.approvalStatus === 'PENDING_APPROVAL'
                  ? 'PENDING_APPROVAL'
                  : filters.settlementStatus || 'ALL'
              }
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'PENDING_APPROVAL') {
                  setFilters((prev) => ({
                    ...prev,
                    settlementStatus: 'ALL',
                    approvalStatus: 'PENDING_APPROVAL',
                    offset: 0,
                  }));
                } else {
                  setFilters((prev) => ({
                    ...prev,
                    settlementStatus: v as any,
                    approvalStatus: 'ALL',
                    offset: 0,
                  }));
                }
              }}
              className="flex-1 px-2.5 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-xs"
            >
              <option value="ALL">Status: All</option>
              <option value="SETTLED">Settled</option>
              <option value="PENDING">Pending Settlement</option>
              <option value="PENDING_APPROVAL">Pending Approval</option>
            </select>

            <button
              type="button"
              onClick={handleResetFilters}
              title="Reset Filters"
              className="px-2.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-100 text-slate-700 cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Loading / Error / Empty / Results */}
        {txError ? (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-center justify-between gap-2">
            <span>{txError}</span>
            <button
              type="button"
              onClick={() => void loadTransactions()}
              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : txLoading ? (
          <div className="py-10 text-center text-xs text-slate-500 font-medium">
            Loading financial transactions from Supabase...
          </div>
        ) : txItems.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">
            No transactions match the selected filters.
          </div>
        ) : (
          <>
            {/* Desktop Data Table */}
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px]">
                    <th className="py-3 px-3">Date</th>
                    <th className="py-3 px-3">Transaction ID</th>
                    <th className="py-3 px-3">Description</th>
                    <th className="py-3 px-3">Transaction Type</th>
                    <th className="py-3 px-3">Source</th>
                    <th className="py-3 px-3">Payment Method</th>
                    <th className="py-3 px-3 text-right">Amount</th>
                    <th className="py-3 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {txItems.map((tx) => {
                    const isOutflow = tx.direction === 'OUTFLOW';
                    const badgeClass =
                      tx.settlement_status === 'DISCREPANCY'
                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                        : tx.approval_status === 'PENDING_APPROVAL'
                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                        : tx.settlement_status === 'SETTLED'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : 'bg-sky-100 text-blue-800 border-sky-200';
                    const statusLabel =
                      tx.settlement_status === 'DISCREPANCY'
                        ? 'Discrepancy'
                        : tx.approval_status === 'PENDING_APPROVAL'
                        ? 'Pending Approval'
                        : tx.settlement_status === 'SETTLED'
                        ? 'Settled'
                        : 'Pending Stl';

                    return (
                      <tr key={`${tx.tx_id}-${tx.transaction_type}`} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {tx.tx_date}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {tx.tx_id}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 max-w-xs truncate" title={tx.description}>
                          {tx.description}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] font-semibold text-slate-600 whitespace-nowrap">
                          {tx.transaction_type.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                            {tx.source}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-600 whitespace-nowrap">
                          {tx.payment_method}{' '}
                          <span className="text-[10px] text-slate-400">({tx.channel})</span>
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-black whitespace-nowrap ${
                            isOutflow ? 'text-rose-700' : 'text-slate-900'
                          }`}
                        >
                          {isOutflow ? '-' : ''}
                          {formatBdtAmount(tx.amount)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${badgeClass}`}
                          >
                            {statusLabel}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Transaction Cards */}
            <div className="md:hidden space-y-2.5">
              {txItems.map((tx) => {
                const isOutflow = tx.direction === 'OUTFLOW';
                const statusLabel =
                  tx.settlement_status === 'DISCREPANCY'
                    ? 'Discrepancy'
                    : tx.approval_status === 'PENDING_APPROVAL'
                    ? 'Pending Approval'
                    : tx.settlement_status === 'SETTLED'
                    ? 'Settled'
                    : 'Pending Stl';
                return (
                  <div
                    key={`mob-${tx.tx_id}-${tx.transaction_type}`}
                    className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="font-mono font-bold text-slate-900 block truncate">
                          {tx.tx_id}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">{tx.tx_date}</span>
                      </div>
                      <strong
                        className={`font-mono font-black text-sm shrink-0 ${
                          isOutflow ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {isOutflow ? '-' : ''}
                        {formatBdtAmount(tx.amount)}
                      </strong>
                    </div>
                    <p className="text-slate-800 font-medium line-clamp-2">{tx.description}</p>
                    <div className="flex items-center justify-between gap-2 pt-1 text-[10px] text-slate-500">
                      <span>
                        {tx.source} • {tx.payment_method} ({tx.channel})
                      </span>
                      <span className="font-bold text-slate-800">{statusLabel}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Server-side Pagination */}
            <div className="flex items-center justify-between gap-2 pt-2 text-xs text-slate-600">
              <span>
                Showing {currentOffset + 1}–{Math.min(currentOffset + pageSize, txTotalCount)} of{' '}
                <strong>{txTotalCount}</strong> database records
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentOffset === 0}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      offset: Math.max(0, (prev.offset || 0) - pageSize),
                    }))
                  }
                  className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white disabled:opacity-40 cursor-pointer flex items-center gap-1 font-bold"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Prev</span>
                </button>
                <span className="px-2 font-mono font-bold">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentOffset + pageSize >= txTotalCount}
                  onClick={() =>
                    setFilters((prev) => ({
                      ...prev,
                      offset: (prev.offset || 0) + pageSize,
                    }))
                  }
                  className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white disabled:opacity-40 cursor-pointer flex items-center gap-1 font-bold"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Interactive Balance History & Transaction Management Popup */}
      <FinanceAccountHistoryModal
        isOpen={Boolean(historyBucket)}
        bucket={historyBucket}
        onClose={() => setHistoryBucket(null)}
        metrics={m}
        categories={snapshot.categories}
        language={language}
        onDataChanged={() => {
          void loadTransactions();
          onDataChanged?.();
        }}
      />

      {/* Official Bilingual Financial Report PDF Preview / Download / Print Modal */}
      <OfficialFinancialReportModal
        isOpen={reportModalOpen}
        onClose={() => setReportModalOpen(false)}
        defaultLanguage={language === 'bn' ? 'bn' : 'en'}
      />
    </div>
  );
};
