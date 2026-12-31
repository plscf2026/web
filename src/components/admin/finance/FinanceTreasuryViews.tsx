import React, { useEffect, useState } from 'react';
import {
  PlusCircle,
  RefreshCw,
  Download,
  Printer,
  FileText,
  Eye,
  Banknote,
  Pencil,
  Trash2,
  ArrowUpRight,
  ArrowLeftRight,
} from 'lucide-react';
import {
  FinanceAdjustment,
  FinanceAdminDashboardSnapshot,
  FinanceAuditLogRecord,
  FinanceBankSettlement,
  FinanceCashTransaction,
  FinanceExpenseDocument,
  FinanceExpenseRecord,
  FinanceHandCashCollection,
  FinanceOperatingMode,
  FinanceReimbursement,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import {
  CentralFinanceReportService,
  FINANCE_REPORT_DEFINITIONS,
  FinanceReportType,
} from '../../../services/centralFinanceReportService';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import { GlobalPagination } from '../../common/GlobalPagination';
import { FinanceDocumentViewerModal } from './FinanceDocumentViewerModal';
import { FinanceHandCashModal } from './FinanceHandCashModal';
import { CashBreakdownModal } from './CashBreakdownModal';
import { BankToCashTransferModal } from './BankToCashTransferModal';
import { CashDashboardCardType } from '../../../utils/cashDashboardBreakdown';
import { Language } from '../../../types';

/* ── 1. BANK SETTLEMENTS VIEW (WITH WEEKLY/MONTHLY REPORTS) ── */
export const FinanceBankSettlementsView: React.FC<{
  snapshot: FinanceAdminDashboardSnapshot;
  onChanged: () => void;
}> = ({ snapshot, onChanged }) => {
  const [items, setItems] = useState<FinanceBankSettlement[]>([]);
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [amount, setAmount] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [trxRef, setTrxRef] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    const res = await CentralFinanceService.listBankSettlements();
    setItems(res.items);
    if (res.error) setError(res.error);
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number(amount) || Number(amount) <= 0 || !bankRef.trim() || !description.trim()) return;
    setBusy(true);
    setError('');
    const res = await CentralFinanceService.saveBankSettlement({
      settlementDate: date,
      amount: Number(amount),
      bankReference: bankRef.trim(),
      transactionReference: trxRef.trim() || null,
      description: description.trim(),
    });
    setBusy(false);
    if (!res.success) setError(res.error || 'Failed to record settlement.');
    else {
      setAmount('');
      setBankRef('');
      setTrxRef('');
      setDescription('');
      await load();
      onChanged();
    }
  };

  const handleVoid = async (id: string) => {
    const reason = prompt('Enter reason to void this settlement:');
    if (!reason || reason.trim().length < 3) return;
    await CentralFinanceService.saveBankSettlement({ voidId: id, reason: reason.trim() });
    await load();
    onChanged();
  };

  // Monthly settlement grouping
  const monthlySummary = items
    .filter((i) => i.status === 'VERIFIED')
    .reduce<Record<string, number>>((acc, s) => {
      const m = s.settlement_date.slice(0, 7);
      acc[m] = (acc[m] || 0) + Number(s.amount);
      return acc;
    }, {});

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
          <span className="text-[10px] font-bold uppercase text-emerald-800 block">Total Bank Settlement</span>
          <strong className="text-xl font-mono font-black text-emerald-950">{formatBdtAmount(snapshot.metrics.totalBankSettlement)}</strong>
        </div>
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200">
          <span className="text-[10px] font-bold uppercase text-amber-800 block">Pending Settlement</span>
          <strong className="text-xl font-mono font-black text-amber-950">{formatBdtAmount(snapshot.metrics.pendingSettlement)}</strong>
        </div>
        <div className="p-4 rounded-2xl bg-slate-900 text-white">
          <span className="text-[10px] font-bold uppercase text-slate-400 block">Available Bank Balance</span>
          <strong className="text-xl font-mono font-black text-amber-300">{formatBdtAmount(snapshot.metrics.availableBankBalance)}</strong>
        </div>
      </div>

      <form onSubmit={handleSave} className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3 text-xs">
        <h3 className="text-sm font-black text-slate-900">Record Bank Settlement</h3>
        {error && <p className="text-rose-700 font-bold">{error}</p>}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="px-3 py-2 rounded-xl border border-slate-300 font-mono" />
          <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount (BDT) *" required className="px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold" />
          <input type="text" value={bankRef} onChange={(e) => setBankRef(e.target.value)} placeholder="Bank Reference *" required className="px-3 py-2 rounded-xl border border-slate-300" />
          <input type="text" value={trxRef} onChange={(e) => setTrxRef(e.target.value)} placeholder="Gateway Trx Ref" className="px-3 py-2 rounded-xl border border-slate-300" />
          <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description *" required className="px-3 py-2 rounded-xl border border-slate-300" />
        </div>
        <button type="submit" disabled={busy} className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold flex items-center gap-1.5 cursor-pointer">
          <PlusCircle className="w-4 h-4" />
          <span>{busy ? 'Saving...' : 'Save Verified Bank Settlement'}</span>
        </button>
      </form>

      {/* Weekly & Monthly Settlement Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-2 text-xs">
          <h4 className="font-black uppercase tracking-wider text-slate-800">Weekly Settlement Report</h4>
          {snapshot.weeklySettlements.length === 0 ? (
            <p className="text-slate-400">No weekly settlements yet.</p>
          ) : (
            snapshot.weeklySettlements.map((w) => (
              <div key={w.week_start} className="flex justify-between py-1 border-b border-slate-100">
                <span className="font-mono">{w.week_start} ({w.settlement_count} tx)</span>
                <strong className="font-mono">{formatBdtAmount(w.total_settled)}</strong>
              </div>
            ))
          )}
        </div>
        <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-2 text-xs">
          <h4 className="font-black uppercase tracking-wider text-slate-800">Monthly Settlement Report</h4>
          {Object.keys(monthlySummary).length === 0 ? (
            <p className="text-slate-400">No monthly settlements yet.</p>
          ) : (
            Object.entries(monthlySummary).map(([m, amt]) => (
              <div key={m} className="flex justify-between py-1 border-b border-slate-100">
                <span className="font-mono">{m}</span>
                <strong className="font-mono">{formatBdtAmount(amt)}</strong>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Settlements Ledger */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-3 text-xs">
        <h4 className="font-black uppercase tracking-wider text-slate-800">Settlement Transactions ({items.length})</h4>
        {loading ? (
          <p className="text-slate-400">Loading...</p>
        ) : (
          <div className="space-y-2">
            {items.map((s) => (
              <div key={s.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">
                    <span className="font-mono">{s.settlement_code}</span> • {s.description}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    {s.settlement_date} • Bank Ref: {s.bank_reference} • {s.status}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <strong className="text-sm font-mono font-black">{formatBdtAmount(s.amount)}</strong>
                  {s.status === 'VERIFIED' && (
                    <button type="button" onClick={() => void handleVoid(s.id)} className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer">
                      Void
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

/* ── 2. CASH MANAGEMENT & HAND CASH COLLECTIONS VIEW ── */
export const FinanceCashManagementView: React.FC<{
  snapshot: FinanceAdminDashboardSnapshot;
  language?: Language;
  onOpenHandCash?: () => void;
  onChanged: () => void;
}> = ({ snapshot, language = 'en', onOpenHandCash, onChanged }) => {
  const isBn = language === 'bn';
  const [items, setItems] = useState<FinanceCashTransaction[]>([]);
  const [handCashItems, setHandCashItems] = useState<FinanceHandCashCollection[]>([]);
  const [editingHandCash, setEditingHandCash] = useState<FinanceHandCashCollection | null>(null);
  const [deletingHandCash, setDeletingHandCash] = useState<FinanceHandCashCollection | null>(null);
  const [deleteReason, setDeleteReason] = useState('Deleted by Super Admin');
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [activeBreakdownCard, setActiveBreakdownCard] = useState<CashDashboardCardType | null>(null);
  const [bankToCashModalOpen, setBankToCashModalOpen] = useState(false);
  const [txType, setTxType] = useState<
    | 'CASH_RECEIVED'
    | 'CASH_TO_BANK'
    | 'BANK_TO_CASH'
    | 'OPENING_BALANCE'
    | 'CASH_ADJUSTMENT_ADD'
    | 'CASH_ADJUSTMENT_DEDUCT'
  >('CASH_TO_BANK');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [refNo, setRefNo] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [txRes, hcRes] = await Promise.all([
      CentralFinanceService.listCashTransactions(),
      CentralFinanceService.listHandCashCollections(),
    ]);
    setItems(txRes.items);
    setHandCashItems(hcRes.items);
  };

  useEffect(() => {
    void load();
  }, [snapshot.metrics.availableCashBalance]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !Number(amount) || Number(amount) <= 0 || !description.trim()) return;
    if (txType === 'CASH_TO_BANK' && Number(amount) > snapshot.metrics.availableCashBalance) {
      setError(
        `Transfer amount (${formatBdtAmount(Number(amount))}) exceeds Available Cash Balance (${formatBdtAmount(snapshot.metrics.availableCashBalance)}).`
      );
      return;
    }
    if (txType === 'BANK_TO_CASH' && Number(amount) > snapshot.metrics.availableBankBalance) {
      setError(
        `Transfer amount (${formatBdtAmount(Number(amount))}) exceeds Available Bank Balance (${formatBdtAmount(snapshot.metrics.availableBankBalance)}).`
      );
      return;
    }
    setError('');
    setBusy(true);
    const res = await CentralFinanceService.saveCashTransaction({
      transactionType: txType,
      amount: Number(amount),
      transactionDate: date,
      referenceNo: refNo.trim() || null,
      description: description.trim(),
    });
    setBusy(false);
    if (!res.success) {
      setError(res.error || 'Failed to save cash entry.');
      return;
    }
    setAmount('');
    setRefNo('');
    setDescription('');
    await load();
    onChanged();
  };

  const handleVoidHandCash = async (hc: FinanceHandCashCollection) => {
    const reason = prompt(`Enter reason (min 5 chars) to void ${hc.receipt_code}:`);
    if (!reason || reason.trim().length < 5) return;
    setError('');
    const res = await CentralFinanceService.voidHandCashCollection(hc.id, reason.trim());
    if (!res.success) {
      setError(res.error || 'Failed to void hand cash collection.');
      return;
    }
    await load();
    onChanged();
  };

  const handleConfirmDeleteHandCash = async () => {
    if (!deletingHandCash) return;
    setError('');
    setDeletingBusy(true);
    const res = await CentralFinanceService.deleteHandCashCollection(
      deletingHandCash.id,
      deleteReason.trim() || 'Deleted by Super Admin'
    );
    setDeletingBusy(false);
    if (!res.success) {
      setError(res.error || 'Failed to delete hand cash collection.');
      return;
    }
    setDeletingHandCash(null);
    await load();
    onChanged();
  };

  const numericAmt = Math.max(0, Number(amount) || 0);

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm sm:text-base font-black text-slate-900">
            {isBn ? 'নগদ (হ্যান্ড ক্যাশ) ও ক্যাশ-টু-ব্যাংক ব্যবস্থাপনা' : 'Cash Management & Hand Cash Collections'}
          </h3>
          <p className="text-[11px] text-slate-500">
            {isBn
              ? 'নগদ সংগ্রহ সরাসরি নগদ স্থিতি ও কালেকশন বাকেটে যোগ হয় এবং খরচ বা অভ্যন্তরীণ ব্যাংক ট্রান্সফারের আগে ব্যাংক ব্যালেন্সে যায় না।'
              : 'Hand Cash increases Available Cash Balance directly (0% fee), never creates Pending Gateway Settlement, and only enters Bank via Cash-to-Bank transfer.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setBankToCashModalOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[42px] shrink-0 shadow-xs"
          >
            <ArrowLeftRight className="w-4 h-4" />
            <span>{isBn ? 'ব্যাংক → নগদ' : 'Transfer Bank to Cash'}</span>
          </button>
          {onOpenHandCash && (
            <button
              type="button"
              onClick={onOpenHandCash}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[42px] shrink-0 shadow-xs"
            >
              <Banknote className="w-4 h-4" />
              <span>{isBn ? '+ হ্যান্ড ক্যাশ সংগ্রহ' : '+ Record Hand Cash Collection'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setActiveBreakdownCard('cash_balance')}
          aria-label="View Available Cash Balance breakdown and reconciliation"
          className="group text-left p-4 rounded-2xl bg-emerald-900 text-white cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:bg-emerald-800/95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 flex flex-col justify-between min-h-[112px] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        >
          <div className="w-full flex items-start justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-200">
              Available Cash Balance
            </span>
            <ArrowUpRight className="w-4 h-4 text-emerald-300 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
          </div>
          <strong className="text-xl sm:text-2xl font-mono font-black tabular-nums break-words mt-2">
            {formatBdtAmount(snapshot.metrics.availableCashBalance)}
          </strong>
          <span className="text-[10px] font-semibold text-emerald-200/90 mt-2 inline-flex items-center gap-1">
            {isBn ? 'বিস্তারিত হিসাব দেখুন' : 'View Details & Verify'} →
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveBreakdownCard('bank_balance')}
          aria-label="View Available Bank Balance breakdown and reconciliation"
          className="group text-left p-4 rounded-2xl bg-slate-900 text-white cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 flex flex-col justify-between min-h-[112px] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        >
          <div className="w-full flex items-start justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wide text-slate-300">
              Available Bank Balance
            </span>
            <ArrowUpRight className="w-4 h-4 text-sky-300 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
          </div>
          <strong className="text-xl sm:text-2xl font-mono font-black tabular-nums break-words mt-2">
            {formatBdtAmount(snapshot.metrics.availableBankBalance)}
          </strong>
          <span className="text-[10px] font-semibold text-slate-300/90 mt-2 inline-flex items-center gap-1">
            {isBn ? 'ব্যাংক স্টেটমেন্ট দেখুন' : 'View Details & Verify'} →
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveBreakdownCard('cash_expenses')}
          aria-label="View Approved Cash Expenses breakdown by category"
          className="group text-left p-4 rounded-2xl bg-white border border-slate-200 text-slate-900 cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-rose-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 flex flex-col justify-between min-h-[112px] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        >
          <div className="w-full flex items-start justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
              Approved Cash Expenses
            </span>
            <ArrowUpRight className="w-4 h-4 text-rose-500 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
          </div>
          <strong className="text-xl sm:text-2xl font-mono font-black text-slate-900 tabular-nums break-words mt-2">
            {formatBdtAmount(snapshot.metrics.cashExpenses)}
          </strong>
          <span className="text-[10px] font-semibold text-rose-700 mt-2 inline-flex items-center gap-1">
            {isBn ? 'ক্যাটাগরি অনুযায়ী দেখুন' : 'View by Category'} →
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveBreakdownCard('internal_transfers')}
          aria-label="View Internal Transfers Cash to Bank and Bank to Cash breakdown"
          className="group text-left p-4 rounded-2xl bg-white border border-slate-200 text-slate-900 cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2 flex flex-col justify-between min-h-[112px] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
        >
          <div className="w-full flex items-start justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
              Internal Transfers (C→B / B→C)
            </span>
            <ArrowUpRight className="w-4 h-4 text-indigo-500 opacity-70 group-hover:opacity-100 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
          </div>
          <strong className="text-base sm:text-lg font-mono font-black text-indigo-700 tabular-nums break-words mt-2">
            {formatBdtAmount(snapshot.metrics.cashToBankTransfers || 0)} /{' '}
            {formatBdtAmount(snapshot.metrics.bankToCashTransfers || 0)}
          </strong>
          <span className="text-[10px] font-semibold text-indigo-700 mt-2 inline-flex items-center gap-1">
            {isBn ? 'ট্রান্সফার তালিকা দেখুন' : 'View Transfers'} →
          </span>
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Internal Transfers (Cash <-> Bank) & Cash Adjustments */}
      <form onSubmit={(e) => void handleSave(e)} className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3 text-xs">
        <h3 className="text-sm font-black text-slate-900">
          {isBn
            ? 'অভ্যন্তরীণ ট্রান্সফার (ক্যাশ ↔ ব্যাংক) ও নগদ সমন্বয়'
            : 'Internal Transfers (Cash ↔ Bank) & Cash Adjustments'}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select value={txType} onChange={(e) => { setTxType(e.target.value as any); setError(''); }} className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold">
            <option value="CASH_TO_BANK">Cash-to-Bank Internal Transfer</option>
            <option value="BANK_TO_CASH">Bank-to-Cash Internal Transfer</option>
            <option value="CASH_RECEIVED">Other Cash Received</option>
            <option value="OPENING_BALANCE">Opening Cash Balance</option>
            <option value="CASH_ADJUSTMENT_ADD">Cash Adjustment (+)</option>
            <option value="CASH_ADJUSTMENT_DEDUCT">Cash Adjustment (-)</option>
          </select>
          <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount (BDT) *" required className="px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold" />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required className="px-3 py-2 rounded-xl border border-slate-300 font-mono" />
          <input
            type="text"
            value={refNo}
            onChange={(e) => setRefNo(e.target.value)}
            placeholder={
              txType === 'BANK_TO_CASH'
                ? 'Cheque / Withdrawal Ref No.'
                : 'Deposit Slip / Ref No.'
            }
            className="px-3 py-2 rounded-xl border border-slate-300"
          />
          <input type="text" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description *" required className="px-3 py-2 rounded-xl border border-slate-300" />
        </div>

        {txType === 'CASH_TO_BANK' && numericAmt > 0 && (
          <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] flex flex-wrap gap-4 text-indigo-950 font-semibold">
            <span>Source: <strong>Cash in Hand</strong> → Destination: <strong>Bank</strong></span>
            <span>
              Available Cash: <strong className="font-mono">{formatBdtAmount(snapshot.metrics.availableCashBalance)} → {formatBdtAmount(snapshot.metrics.availableCashBalance - numericAmt)}</strong>
            </span>
            <span>
              Available Bank: <strong className="font-mono">{formatBdtAmount(snapshot.metrics.availableBankBalance)} → {formatBdtAmount(snapshot.metrics.availableBankBalance + numericAmt)}</strong>
            </span>
            <span>Total Available Balance: <strong className="font-mono">Unchanged ({formatBdtAmount(snapshot.metrics.availableCashBalance + snapshot.metrics.availableBankBalance)})</strong></span>
          </div>
        )}

        {txType === 'BANK_TO_CASH' && numericAmt > 0 && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] flex flex-wrap gap-4 text-emerald-950 font-semibold">
            <span>Source: <strong>Bank</strong> → Destination: <strong>Cash in Hand</strong></span>
            <span>
              Available Bank: <strong className="font-mono">{formatBdtAmount(snapshot.metrics.availableBankBalance)} → {formatBdtAmount(snapshot.metrics.availableBankBalance - numericAmt)}</strong>
            </span>
            <span>
              Available Cash: <strong className="font-mono">{formatBdtAmount(snapshot.metrics.availableCashBalance)} → {formatBdtAmount(snapshot.metrics.availableCashBalance + numericAmt)}</strong>
            </span>
            <span>Total Available Balance: <strong className="font-mono">Unchanged ({formatBdtAmount(snapshot.metrics.availableCashBalance + snapshot.metrics.availableBankBalance)})</strong></span>
          </div>
        )}

        <button type="submit" disabled={busy} className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-bold cursor-pointer">
          {busy
            ? 'Saving...'
            : txType === 'CASH_TO_BANK'
            ? 'Confirm Cash-to-Bank Transfer'
            : txType === 'BANK_TO_CASH'
            ? 'Confirm Bank-to-Cash Transfer'
            : 'Save Cash Entry'}
        </button>
      </form>

      {/* Hand Cash Collections List */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-2.5 text-xs">
        <div className="flex items-center justify-between">
          <h4 className="font-black uppercase tracking-wider text-slate-800">
            Hand Cash Collections ({handCashItems.length})
          </h4>
          {onOpenHandCash && (
            <button type="button" onClick={onOpenHandCash} className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer">
              + New Hand Cash
            </button>
          )}
        </div>
        {handCashItems.length === 0 ? (
          <p className="text-slate-400 py-4 text-center">No Hand Cash Collections recorded yet.</p>
        ) : (
          handCashItems.map((hc) => (
            <div key={hc.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono px-2 py-0.5 rounded bg-emerald-100 text-emerald-900">{hc.receipt_code}</span>
                  <span>{hc.payer_name}</span>
                  <span className="text-[10px] font-mono text-slate-500">({hc.mobile_number})</span>
                  {hc.registration_id && (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-sky-100 text-sky-900">
                      {hc.registration_id}
                    </span>
                  )}
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${hc.status === 'VERIFIED' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                    {hc.status}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500">
                  {hc.collection_date} • {hc.collection_type.replace(/_/g, ' ')}
                  {hc.registration_amount > 0 ? ` • Reg: ${formatBdtAmount(hc.registration_amount)}` : ''}
                  {hc.donation_amount > 0 ? ` • Don: ${formatBdtAmount(hc.donation_amount)}` : ''}
                  {hc.donation_id ? ` • Receipt: ${hc.donation_id}` : ''}
                  {' '}• By {hc.created_by_name}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <strong className="font-mono font-black text-slate-900 text-sm mr-1">
                  {formatBdtAmount(hc.total_amount)}
                </strong>
                {hc.status === 'VERIFIED' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setEditingHandCash(hc)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[11px] font-bold text-sky-800 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{isBn ? 'এডিট' : 'Edit'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleVoidHandCash(hc)}
                      className="px-2 py-1.5 rounded-lg text-[11px] font-bold text-amber-700 hover:bg-amber-50 cursor-pointer"
                    >
                      {isBn ? 'বাতিল' : 'Void'}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDeleteReason('Deleted by Super Admin');
                    setDeletingHandCash(hc);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-[11px] font-bold text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{isBn ? 'ডিলিট' : 'Delete'}</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-2 text-xs">
        <h4 className="font-black uppercase tracking-wider text-slate-800">Cash Ledger Entries ({items.length})</h4>
        {items.map((c) => (
          <div key={c.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
            <div>
              <div className="font-bold text-slate-900">
                <span className="font-mono">{c.cash_code}</span> • {c.transaction_type} •{' '}
                <span className={c.status === 'VERIFIED' ? 'text-emerald-700' : 'text-rose-700'}>{c.status}</span>
              </div>
              <div className="text-[11px] text-slate-500">{c.transaction_date} • {c.description}</div>
            </div>
            <strong className="font-mono font-black text-slate-900">{formatBdtAmount(c.amount)}</strong>
          </div>
        ))}
      </div>

      {/* Edit Hand Cash Modal (100% DB-backed via rpc_finance_update_hand_cash) */}
      <FinanceHandCashModal
        isOpen={Boolean(editingHandCash)}
        onClose={() => setEditingHandCash(null)}
        metrics={snapshot.metrics}
        language={language}
        editingCollection={editingHandCash}
        onSaved={() => {
          void load();
          onChanged();
        }}
      />

      {/* Interactive Read-Only Financial Breakdown & Reconciliation Modal */}
      <CashBreakdownModal
        isOpen={Boolean(activeBreakdownCard)}
        cardType={activeBreakdownCard}
        snapshot={snapshot}
        language={language}
        onClose={() => setActiveBreakdownCard(null)}
      />

      {/* Dedicated Bank-to-Cash Transfer Modal */}
      <BankToCashTransferModal
        isOpen={bankToCashModalOpen}
        onClose={() => setBankToCashModalOpen(false)}
        availableBankBalance={snapshot.metrics.availableBankBalance}
        availableCashBalance={snapshot.metrics.availableCashBalance}
        language={language}
        onSuccess={() => {
          void load();
          onChanged();
        }}
      />

      {/* Delete Hand Cash Confirmation Modal (100% DB-backed via rpc_finance_delete_hand_cash) */}
      {deletingHandCash && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setDeletingHandCash(null)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-md p-6 border border-slate-200 shadow-2xl space-y-4 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 text-rose-700">
              <div className="w-9 h-9 rounded-xl bg-rose-100 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900">
                  {isBn
                    ? `হ্যান্ড ক্যাশ ডিলিট (${deletingHandCash.receipt_code})`
                    : `Delete Hand Cash (${deletingHandCash.receipt_code})?`}
                </h4>
                <p className="text-[11px] text-slate-500">
                  {deletingHandCash.payer_name} • {formatBdtAmount(deletingHandCash.total_amount)}
                </p>
              </div>
            </div>

            <p className="text-[11px] text-slate-600 leading-relaxed bg-rose-50/70 border border-rose-200 rounded-xl p-3">
              {isBn
                ? 'এই রসিদটি ডাটাবেস থেকে স্থায়ীভাবে মুছে ফেলা হবে, নগদ ব্যালেন্স ও লিংক করা অনুদান সমন্বয় হবে এবং অডিট লগে রেকর্ড সংরক্ষিত থাকবে।'
                : 'This permanently deletes the Hand Cash collection, reverses its cash ledger & linked donation receipt in Supabase, and saves a full snapshot in the immutable audit trail.'}
            </p>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                {isBn ? 'ডিলিটের কারণ *' : 'Delete Reason (Audit Log) *'}
              </label>
              <input
                type="text"
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="Reason for deleting..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingHandCash(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold cursor-pointer"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={deletingBusy || deleteReason.trim().length < 3}
                onClick={() => void handleConfirmDeleteHandCash()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-black cursor-pointer"
              >
                {deletingBusy
                  ? isBn
                    ? 'ডিলিট হচ্ছে...'
                    : 'Deleting...'
                  : isBn
                  ? 'ডাটাবেস থেকে ডিলিট করুন'
                  : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* ── 3. PERSONAL ADVANCE & REIMBURSEMENTS VIEW (NO DOUBLE COUNTING) ── */
export const FinanceReimbursementsView: React.FC<{
  snapshot: FinanceAdminDashboardSnapshot;
  onChanged: () => void;
}> = ({ snapshot, onChanged }) => {
  const [advances, setAdvances] = useState<FinanceExpenseRecord[]>([]);
  const [reimbursements, setReimbursements] = useState<FinanceReimbursement[]>([]);
  const [selectedAdvance, setSelectedAdvance] = useState<FinanceExpenseRecord | null>(null);
  const [reimbAmount, setReimbAmount] = useState('');
  const [paySource, setPaySource] = useState<'BANK' | 'CASH'>('BANK');
  const [payMethod, setPayMethod] = useState('BANK_TRANSFER');
  const [trxRef, setTrxRef] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const res = await CentralFinanceService.listPersonalAdvanceExpensesAndReimbursements();
    setAdvances(res.advances);
    setReimbursements(res.reimbursements);
  };

  useEffect(() => {
    void load();
  }, []);

  const paidByExpense = reimbursements
    .filter((r) => r.status === 'PAID')
    .reduce<Record<string, number>>((acc, r) => {
      acc[r.expense_id] = (acc[r.expense_id] || 0) + Number(r.reimbursement_amount);
      return acc;
    }, {});

  const handlePayReimbursement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdvance) return;
    setBusy(true);
    setError('');
    const res = await CentralFinanceService.recordReimbursement({
      expenseId: selectedAdvance.id,
      personName: selectedAdvance.responsible_name,
      personMobile: selectedAdvance.responsible_mobile,
      reimbursementAmount: Number(reimbAmount),
      paymentSource: paySource,
      paymentMethod: payMethod,
      transactionReference: trxRef.trim() || null,
      notes: notes.trim() || `Settled advance ${selectedAdvance.expense_code}`,
    });
    setBusy(false);
    if (!res.success) setError(res.error || 'Failed to record reimbursement.');
    else {
      setSelectedAdvance(null);
      setReimbAmount('');
      setTrxRef('');
      setNotes('');
      await load();
      onChanged();
    }
  };

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-2xl bg-purple-50 border border-purple-200 text-xs text-purple-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <span>
          <strong>Zero Double-Counting Guarantee:</strong> Reimbursing a Personal Advance settles the liability from Bank or Cash without creating a second expense.
        </span>
        <strong className="font-mono text-sm">
          Outstanding: {formatBdtAmount(snapshot.metrics.outstandingReimbursements)}
        </strong>
      </div>

      {selectedAdvance && (
        <form onSubmit={handlePayReimbursement} className="bg-white rounded-3xl p-5 border-2 border-purple-400 space-y-3 text-xs">
          <h4 className="font-black text-purple-950">
            Record Linked Reimbursement for {selectedAdvance.expense_code} ({selectedAdvance.responsible_name})
          </h4>
          {error && <p className="text-rose-700 font-bold">{error}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input type="number" min="1" step="0.01" value={reimbAmount} onChange={(e) => setReimbAmount(e.target.value)} placeholder="Amount (BDT) *" required className="px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold" />
            <select value={paySource} onChange={(e) => setPaySource(e.target.value as any)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold">
              <option value="BANK">Pay from Bank</option>
              <option value="CASH">Pay from Cash</option>
            </select>
            <input type="text" value={payMethod} onChange={(e) => setPayMethod(e.target.value)} placeholder="Method (BKASH/BANK_TRANSFER)" className="px-3 py-2 rounded-xl border border-slate-300" />
            <input type="text" value={trxRef} onChange={(e) => setTrxRef(e.target.value)} placeholder="Reference No." className="px-3 py-2 rounded-xl border border-slate-300" />
          </div>
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes..." className="w-full px-3 py-2 rounded-xl border border-slate-300" />
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-purple-700 text-white font-bold cursor-pointer">
              {busy ? 'Recording...' : 'Confirm Reimbursement'}
            </button>
            <button type="button" onClick={() => setSelectedAdvance(null)} className="px-4 py-2 rounded-xl border border-slate-300 font-bold cursor-pointer">
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-3 text-xs">
        <h4 className="font-black uppercase tracking-wider text-slate-800">Approved Personal Advance Expenses ({advances.length})</h4>
        {advances.map((adv) => {
          const paid = paidByExpense[adv.id] || 0;
          const remaining = Math.max(0, Number(adv.amount) - paid);
          return (
            <div key={adv.id} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="font-bold text-slate-900">
                  <span className="font-mono">{adv.expense_code}</span> • {adv.title}
                </div>
                <div className="text-[11px] text-slate-600">
                  {adv.responsible_name} ({adv.responsible_mobile}) • Date: {adv.expense_date}
                </div>
                <div className="text-[11px] font-mono text-slate-700 mt-0.5">
                  Advance: {formatBdtAmount(adv.amount)} • Reimbursed: {formatBdtAmount(paid)} • Outstanding: <strong>{formatBdtAmount(remaining)}</strong>
                </div>
              </div>
              {remaining > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAdvance(adv);
                    setReimbAmount(String(remaining));
                    setError('');
                  }}
                  className="px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold cursor-pointer shrink-0"
                >
                  Reimburse {formatBdtAmount(remaining)}
                </button>
              ) : (
                <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                  FULLY REIMBURSED
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/* ── 4. ADJUSTMENTS & AUTO SYNC / HYBRID MODE VIEW ── */
export const FinanceAdjustmentsAndSyncView: React.FC<{
  snapshot: FinanceAdminDashboardSnapshot;
  onSyncNow: () => void;
  isSyncing: boolean;
  onChanged: () => void;
}> = ({ snapshot, onSyncNow, isSyncing, onChanged }) => {
  const [adjustments, setAdjustments] = useState<FinanceAdjustment[]>([]);
  const [syncLogs, setSyncLogs] = useState<any[]>([]);
  const [mode, setMode] = useState<FinanceOperatingMode>(snapshot.syncSettings.operating_mode);
  const [autoRefresh, setAutoRefresh] = useState(snapshot.syncSettings.auto_refresh_enabled);

  // New adjustment form
  const [targetMetric, setTargetMetric] = useState<FinanceAdjustment['target_metric']>('CATEGORY_EXPENSE');
  const [categoryId, setCategoryId] = useState('');
  const [adjType, setAdjType] = useState<'ADDITION' | 'DEDUCTION'>('ADDITION');
  const [amount, setAmount] = useState('');
  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [reason, setReason] = useState('');
  const [autoApprove, setAutoApprove] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [adjRes, logs] = await Promise.all([
      CentralFinanceService.listAdjustments(),
      CentralFinanceService.listSyncLogs(),
    ]);
    setAdjustments(adjRes.items);
    setSyncLogs(logs);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleSaveMode = async (nextMode: FinanceOperatingMode, nextAuto: boolean) => {
    setBusy(true);
    await CentralFinanceService.updateGovernanceConfig(
      { syncSettings: { operatingMode: nextMode, autoRefreshEnabled: nextAuto } },
      'DRAFT_SAVED'
    );
    setBusy(false);
    onChanged();
  };

  const handleCreateAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number(amount) || Number(amount) <= 0 || !reason.trim()) return;
    setBusy(true);
    await CentralFinanceService.manageAdjustment('CREATE', {
      targetMetric,
      categoryId: targetMetric === 'CATEGORY_EXPENSE' && categoryId ? categoryId : null,
      adjustmentType: adjType,
      amount: Number(amount),
      effectiveDate,
      reason: reason.trim(),
      autoApprove,
    });
    setBusy(false);
    setAmount('');
    setReason('');
    await load();
    onChanged();
  };

  const bd = snapshot.metrics.breakdown;

  return (
    <div className="space-y-5">
      {/* Operating Mode & Sync Status */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">Data Source Control & Auto Sync</h3>
            <p className="text-xs text-slate-500">
              Last Sync: {snapshot.syncSettings.last_sync_at ? new Date(snapshot.syncSettings.last_sync_at).toLocaleString() : 'Never'} • Status: <strong>{snapshot.syncSettings.last_sync_status}</strong>
            </p>
            {snapshot.syncSettings.last_sync_error && (
              <p className="text-xs font-bold text-rose-700 mt-1">Error: {snapshot.syncSettings.last_sync_error}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => {
                  setAutoRefresh(e.target.checked);
                  void handleSaveMode(mode, e.target.checked);
                }}
              />
              <span>Auto Refresh</span>
            </label>
            <button
              type="button"
              onClick={onSyncNow}
              disabled={isSyncing}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{snapshot.syncSettings.last_sync_status === 'ERROR' ? 'Retry Synchronization' : 'Sync Now'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          {(
            [
              { id: 'AUTO_SYNC', title: 'Auto Sync Mode', desc: 'Uses verified Supabase DB totals only.' },
              { id: 'MANUAL_ADJUSTMENT', title: 'Manual Adjustment Mode', desc: 'Uses traceable adjustment records without altering original DB records.' },
              { id: 'HYBRID', title: 'Hybrid Mode', desc: 'Final = DB Amount + Approved Additions - Approved Deductions.' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={busy}
              onClick={() => {
                setMode(opt.id);
                void handleSaveMode(opt.id, autoRefresh);
              }}
              className={`p-3.5 rounded-2xl border text-left cursor-pointer ${
                mode === opt.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 border-slate-200 text-slate-800'
              }`}
            >
              <div className="font-black">{opt.title}</div>
              <div className="text-[11px] opacity-80 mt-0.5">{opt.desc}</div>
            </button>
          ))}
        </div>

        {/* Hybrid Formula Complete Breakdown */}
        <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
          <h4 className="font-black uppercase tracking-wider text-slate-700">Live Calculation Breakdown</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-[10px] uppercase">
                  <th className="py-1.5">Metric</th>
                  <th className="py-1.5 text-right">Database Amount</th>
                  <th className="py-1.5 text-right">+ Approved Additions</th>
                  <th className="py-1.5 text-right">- Approved Deductions</th>
                  <th className="py-1.5 text-right">= Final Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono">
                {[
                  { label: 'Registration Collection', item: bd.registrationCollection },
                  { label: 'Donation Collection', item: bd.donationCollection },
                  { label: 'Bank Settlement', item: bd.bankSettlement },
                  { label: 'Approved Expenses', item: bd.totalExpenses },
                ].map((r) => (
                  <tr key={r.label}>
                    <td className="py-2 font-sans font-bold text-slate-800">{r.label}</td>
                    <td className="py-2 text-right">{formatBdtAmount(r.item.db)}</td>
                    <td className="py-2 text-right text-emerald-700">+{formatBdtAmount(r.item.additions)}</td>
                    <td className="py-2 text-right text-rose-700">-{formatBdtAmount(r.item.deductions)}</td>
                    <td className="py-2 text-right font-black text-slate-900">{formatBdtAmount(r.item.final)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Create Traceable Manual Adjustment */}
      <form onSubmit={handleCreateAdjustment} className="bg-white rounded-3xl p-5 border border-slate-200 space-y-3 text-xs">
        <h3 className="text-sm font-black text-slate-900">Create Separate Financial Adjustment Record</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <select value={targetMetric} onChange={(e) => setTargetMetric(e.target.value as any)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold">
            <option value="CATEGORY_EXPENSE">Category Expense</option>
            <option value="REGISTRATION_COLLECTION">Registration Collection</option>
            <option value="DONATION_COLLECTION">Donation Collection</option>
            <option value="BANK_SETTLEMENT">Bank Settlement</option>
            <option value="BANK_BALANCE">Bank Balance</option>
            <option value="CASH_BALANCE">Cash Balance</option>
          </select>
          {targetMetric === 'CATEGORY_EXPENSE' && (
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white">
              <option value="">-- Any / All Categories --</option>
              {snapshot.categories.map((c) => (
                <option key={c.id} value={c.id}>{c.nameEn}</option>
              ))}
            </select>
          )}
          <select value={adjType} onChange={(e) => setAdjType(e.target.value as any)} className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold">
            <option value="ADDITION">Addition (+)</option>
            <option value="DEDUCTION">Deduction (-)</option>
          </select>
          <input type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Amount (BDT) *" required className="px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold" />
          <input type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} required className="px-3 py-2 rounded-xl border border-slate-300 font-mono" />
        </div>
        <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Mandatory audit reason for adjustment *" required className="w-full px-3 py-2 rounded-xl border border-slate-300" />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={autoApprove} onChange={(e) => setAutoApprove(e.target.checked)} />
            <span>Approve adjustment immediately</span>
          </label>
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer">
            Save Adjustment
          </button>
        </div>
      </form>

      {/* Adjustments List & Sync Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
        <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-2">
          <h4 className="font-black uppercase tracking-wider text-slate-800">Manual Adjustment Records ({adjustments.length})</h4>
          {adjustments.map((a) => (
            <div key={a.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
              <div>
                <div className="font-bold text-slate-900">
                  <span className="font-mono">{a.adjustment_code}</span> • {a.target_metric} ({a.adjustment_type})
                </div>
                <div className="text-[11px] text-slate-600">{a.effective_date} • {a.reason}</div>
              </div>
              <div className="text-right shrink-0">
                <strong className="font-mono block">{formatBdtAmount(a.amount)}</strong>
                <span className="text-[10px] font-bold">{a.approval_status}</span>
                {a.approval_status === 'PENDING' && (
                  <div className="flex gap-1 mt-1">
                    <button type="button" onClick={async () => { await CentralFinanceService.manageAdjustment('APPROVE', { id: a.id }); await load(); onChanged(); }} className="text-emerald-700 font-bold cursor-pointer">Approve</button>
                    <button type="button" onClick={async () => { await CentralFinanceService.manageAdjustment('REJECT', { id: a.id }); await load(); onChanged(); }} className="text-rose-700 font-bold cursor-pointer">Reject</button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-2">
          <h4 className="font-black uppercase tracking-wider text-slate-800">Recent Sync Logs ({syncLogs.length})</h4>
          {syncLogs.map((l) => (
            <div key={l.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between">
              <div>
                <strong className={l.status === 'SUCCESS' ? 'text-emerald-700' : 'text-rose-700'}>{l.status}</strong> ({l.trigger_source})
                {l.error_details && <p className="text-rose-700">{l.error_details}</p>}
              </div>
              <span className="font-mono text-[10px] text-slate-500">{new Date(l.created_at).toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

/* ── 5. RECEIPTS & DOCUMENTS VAULT VIEW ── */
export const FinanceDocumentsVaultView: React.FC<{ language?: Language; onChanged: () => void }> = ({
  language = 'en',
  onChanged,
}) => {
  const [docs, setDocs] = useState<Array<FinanceExpenseDocument & { finance_expenses?: any }>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [viewerDoc, setViewerDoc] = useState<FinanceExpenseDocument | null>(null);

  const load = async () => {
    const res = await CentralFinanceService.listAllDocuments(page, 12);
    setDocs(res.items);
    setTotal(res.totalCount);
  };

  useEffect(() => {
    void load();
  }, [page]);

  return (
    <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
      <h3 className="text-sm font-black text-slate-900">Receipts & Supporting Documents Vault ({total})</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        {docs.map((d) => (
          <div key={d.id} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="font-mono font-bold text-slate-900">{d.document_code}</div>
                <div className="font-semibold text-slate-700 truncate">{d.original_filename}</div>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200">
                {d.file_format}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              Expense: <strong>{d.finance_expenses?.expense_code}</strong> • {d.verification_status} • {d.public_visibility}
            </div>
            <button
              type="button"
              onClick={() => setViewerDoc(d)}
              className="w-full py-2 rounded-xl bg-slate-900 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Open Viewer</span>
            </button>
          </div>
        ))}
      </div>

      <GlobalPagination
        currentPage={page}
        totalRecords={total}
        pageSize={12}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
        language={language}
      />

      {viewerDoc && (
        <FinanceDocumentViewerModal
          isOpen={Boolean(viewerDoc)}
          onClose={() => setViewerDoc(null)}
          documents={[viewerDoc]}
          initialDocumentId={viewerDoc.id}
          expenseCode={(viewerDoc as any).finance_expenses?.expense_code || ''}
          language={language}
          isAdminMode={true}
          onUpdated={() => {
            void load();
            onChanged();
          }}
        />
      )}
    </div>
  );
};

/* ── 6. REPORTS CENTER (ALL 16 REPORTS: CSV, PDF & PRINT) ── */
export const FinanceReportsCenterView: React.FC<{
  snapshot: FinanceAdminDashboardSnapshot;
  language?: Language;
}> = ({ snapshot, language = 'en' }) => {
  const isBn = language === 'bn';
  const [busyType, setBusyType] = useState<FinanceReportType | null>(null);

  const runExport = async (type: FinanceReportType, format: 'csv' | 'pdf' | 'print') => {
    setBusyType(type);
    try {
      const ds = await CentralFinanceReportService.buildReportDataset(type, snapshot);
      const prefix = `PLSCF_2027_${type}`;
      if (format === 'csv') CentralFinanceReportService.exportDatasetAsCsv(ds, prefix);
      if (format === 'pdf') CentralFinanceReportService.exportDatasetAsPdf(ds, prefix);
      if (format === 'print') CentralFinanceReportService.printDataset(ds);
    } finally {
      setBusyType(null);
    }
  };

  return (
    <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
      <div>
        <h3 className="text-sm font-black text-slate-900">Verified Financial Reports & Exports (16 Reports)</h3>
        <p className="text-xs text-slate-500">All exports use live verified Supabase records and respect CSV injection sanitization.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        {FINANCE_REPORT_DEFINITIONS.map((rep, idx) => (
          <div key={rep.type} className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col justify-between gap-3">
            <div>
              <div className="font-black text-slate-900">
                {idx + 1}. {isBn ? rep.titleBn : rep.titleEn}
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5">{rep.descriptionEn}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyType === rep.type}
                onClick={() => void runExport(rep.type, 'csv')}
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={busyType === rep.type}
                onClick={() => void runExport(rep.type, 'pdf')}
                className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-bold flex items-center gap-1 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                disabled={busyType === rep.type}
                onClick={() => void runExport(rep.type, 'print')}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 font-bold flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

/* ── 7. IMMUTABLE AUDIT TRAIL VIEW ── */
export const FinanceAuditTrailView: React.FC<{ language?: Language }> = ({ language = 'en' }) => {
  const [logs, setLogs] = useState<FinanceAuditLogRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  useEffect(() => {
    CentralFinanceService.listAuditLogs(page, 20).then((res) => {
      setLogs(res.items);
      setTotal(res.totalCount);
    });
  }, [page]);

  return (
    <div className="bg-white rounded-3xl p-5 border border-slate-200 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-black text-slate-900">Immutable Financial Audit History ({total})</h3>
          <p className="text-xs text-slate-500">Append-only database log. Historical records cannot be edited or deleted.</p>
        </div>
      </div>

      <div className="space-y-2 text-xs">
        {logs.map((l) => (
          <div key={l.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="font-bold text-slate-900">
                <span className="font-mono text-indigo-700">{l.audit_code}</span> • {l.action} ({l.entity_type})
              </div>
              <p className="text-slate-600 mt-0.5">{l.reason}</p>
            </div>
            <div className="text-[11px] text-slate-500 font-mono text-right shrink-0">
              <div>{l.performed_by_name}</div>
              <div>{new Date(l.created_at).toLocaleString()}</div>
            </div>
          </div>
        ))}
      </div>

      <GlobalPagination
        currentPage={page}
        totalRecords={total}
        pageSize={20}
        onPageChange={setPage}
        onPageSizeChange={() => {}}
        language={language}
      />
    </div>
  );
};
