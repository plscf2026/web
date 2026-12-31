import React from 'react';
import {
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  Building2,
  Clock,
  Landmark,
  Receipt,
  Wallet,
} from 'lucide-react';
import { FinanceAccountBucket, FinanceAdminDashboardSnapshot } from '../../../types/centralFinance';
import { formatBdtExact } from '../../../utils/centralFinanceRules';
import { CashDashboardCardType, fromPaisa, toPaisa } from '../../../utils/cashDashboardBreakdown';
import { Language } from '../../../types';

interface BankCashSeparatedSectionsProps {
  snapshot: FinanceAdminDashboardSnapshot;
  language?: Language;
  onOpenBankToCashTransfer: () => void;
  onOpenBreakdown: (
    cardType: CashDashboardCardType,
    opts?: { sectionKey?: string | null; transferTab?: 'all' | 'c2b' | 'b2c' }
  ) => void;
  onOpenHistoryBucket: (bucket: FinanceAccountBucket) => void;
  onNavigateSection: (section: string) => void;
}

export const BankCashSeparatedSections: React.FC<BankCashSeparatedSectionsProps> = ({
  snapshot,
  language = 'en',
  onOpenBankToCashTransfer,
  onOpenBreakdown,
  onOpenHistoryBucket,
  onNavigateSection,
}) => {
  const isBn = language === 'bn';
  const m = snapshot.metrics;

  // Bank Account calculations (exact integer paisa math)
  const openingBankP = toPaisa(m.openingBankBalance ?? 0);
  const directBankExpP = toPaisa(m.bankExpenses ?? 0) + toPaisa(m.reimbursementsBank ?? 0);
  const bankToCashP = toPaisa(m.bankToCashTransfers ?? 0);
  const cashToBankP = toPaisa(m.cashToBankTransfers ?? 0);
  const totalBankOutflowP = directBankExpP + bankToCashP;
  const availableBankP = toPaisa(m.availableBankBalance ?? 0);
  // Authoritative total bank receipts (settled gateway + direct verified bank + cash->bank + approved bank adj net)
  const bankReceiptsP = Math.max(0, availableBankP + totalBankOutflowP - openingBankP);

  // Cash Management calculations (exact integer paisa math)
  const openingCashP = toPaisa(m.openingCashBalance ?? 0);
  const manualRegCashP = toPaisa(m.cashRegistrationCollection ?? 0);
  const offlineDonP = toPaisa(m.cashDonationCollection ?? 0);
  const otherCashP = toPaisa(m.otherCashReceipts ?? 0);
  const totalCashBeforeExpP =
    openingCashP + manualRegCashP + offlineDonP + otherCashP + bankToCashP;
  const totalCashExpP = toPaisa(m.cashExpenses ?? 0) + toPaisa(m.reimbursementsCash ?? 0);
  const availableCashP = toPaisa(m.availableCashBalance ?? 0);

  // Consolidated Totals
  const totalActualExpP = directBankExpP + totalCashExpP;
  const combinedAvailableP = availableBankP + availableCashP;
  const pendingSettlement = Number(m.pendingSettlement ?? 0);

  return (
    <div className="space-y-6">
      {/* SECTION A — BANK ACCOUNT MANAGEMENT */}
      <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4" aria-label="Bank Account Management">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-sky-300 flex items-center justify-center shrink-0">
              <Landmark className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide">
                {isBn ? 'ক. ব্যাংক অ্যাকাউন্ট ব্যবস্থাপনা' : 'Section A — Bank Account Management'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Available Bank = Opening + Receipts − Direct Bank Expenses − Bank-to-Cash Transfers
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenBankToCashTransfer}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>{isBn ? 'ব্যাংক → নগদ ট্রান্সফার' : 'Transfer Bank to Cash'}</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenHistoryBucket('BANK')}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-blue-800 border border-sky-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Full Bank Ledger</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 text-xs">
          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance', { sectionKey: 'opening_bank' })}
            className="text-left p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-slate-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-slate-500">Opening Bank Balance</span>
            <strong className="text-sm sm:text-base font-mono font-black text-slate-900 tabular-nums break-words">
              {formatBdtExact(fromPaisa(openingBankP))}
            </strong>
            <span className="text-[10px] text-slate-500 inline-flex items-center gap-0.5">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance', { sectionKey: 'settled_gateway_payments' })}
            className="text-left p-3.5 rounded-2xl bg-sky-50 border border-sky-200 hover:border-sky-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-sky-800">Total Bank Receipts</span>
            <strong className="text-sm sm:text-base font-mono font-black text-sky-950 tabular-nums break-words">
              +{formatBdtExact(fromPaisa(bankReceiptsP))}
            </strong>
            <span className="text-[10px] text-sky-700 inline-flex items-center gap-0.5">
              Settlements + C→B <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance', { sectionKey: 'bank_expenses' })}
            className="text-left p-3.5 rounded-2xl bg-rose-50 border border-rose-200 hover:border-rose-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-rose-800">Direct Bank Expenses</span>
            <strong className="text-sm sm:text-base font-mono font-black text-rose-900 tabular-nums break-words">
              −{formatBdtExact(fromPaisa(directBankExpP))}
            </strong>
            <span className="text-[10px] text-rose-700 inline-flex items-center gap-0.5">
              Paid from Bank <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('internal_transfers', { transferTab: 'b2c', sectionKey: 'bank_to_cash' })}
            className="text-left p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 hover:border-indigo-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-indigo-800">Bank-to-Cash Transfers</span>
            <strong className="text-sm sm:text-base font-mono font-black text-indigo-900 tabular-nums break-words">
              −{formatBdtExact(fromPaisa(bankToCashP))}
            </strong>
            <span className="text-[10px] text-indigo-700 inline-flex items-center gap-0.5">
              Internal (not exp.) <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance')}
            className="text-left p-3.5 rounded-2xl bg-amber-50 border border-amber-200 hover:border-amber-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-amber-800">Total Bank Outflow</span>
            <strong className="text-sm sm:text-base font-mono font-black text-amber-950 tabular-nums break-words">
              −{formatBdtExact(fromPaisa(totalBankOutflowP))}
            </strong>
            <span className="text-[10px] text-amber-800 inline-flex items-center gap-0.5">
              Exp. + B→C <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance')}
            className="text-left p-3.5 rounded-2xl bg-slate-900 text-white hover:bg-slate-800 hover:shadow-md transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-sky-300">Available Bank Balance</span>
            <strong className="text-sm sm:text-base font-mono font-black tabular-nums break-words">
              {formatBdtExact(fromPaisa(availableBankP))}
            </strong>
            <span className="text-[10px] text-slate-300 inline-flex items-center gap-0.5">
              Verify &amp; Breakdown <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>
        </div>

        {/* Pending Gateway Settlement Banner (kept clearly separate & NOT spendable) */}
        <button
          type="button"
          onClick={() => onOpenHistoryBucket('PENDING_GATEWAY')}
          className="w-full text-left p-3 rounded-2xl bg-amber-50/80 border border-amber-200 hover:border-amber-400 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs cursor-pointer"
        >
          <div className="flex items-center gap-2 text-amber-950">
            <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Pending Gateway Settlement (Excluded from Bank Balance):</strong>{' '}
              <span className="font-mono font-black tabular-nums">{formatBdtExact(pendingSettlement)}</span>{' '}
              not yet settled by PayStation.
            </span>
          </div>
          <span className="text-[11px] font-bold text-amber-800 inline-flex items-center gap-1 shrink-0">
            Inspect <ArrowUpRight className="w-3.5 h-3.5" />
          </span>
        </button>
      </section>

      {/* SECTION B — CASH MANAGEMENT (CASH IN HAND) */}
      <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4" aria-label="Cash Management Cash in Hand">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-900 text-emerald-200 flex items-center justify-center shrink-0">
              <Wallet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900 uppercase tracking-wide">
                {isBn ? 'খ. নগদ ব্যবস্থাপনা (হাতে থাকা নগদ)' : 'Section B — Cash Management (Cash in Hand)'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Available Cash = Opening + Manual Reg + Offline Don + Other Cash + Bank→Cash − Cash Expenses{cashToBankP > 0 ? ' − Cash→Bank' : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onOpenHistoryBucket('CASH')}
            className="min-h-[40px] px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer self-start sm:self-auto"
          >
            <span>Full Cash Ledger</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance', { sectionKey: 'opening_cash' })}
            className="text-left p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-slate-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-slate-500">Opening Cash Balance</span>
            <strong className="text-base font-mono font-black text-slate-900 tabular-nums break-words">
              {formatBdtExact(fromPaisa(openingCashP))}
            </strong>
            <span className="text-[10px] text-slate-500 inline-flex items-center gap-0.5">
              Inspect <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance', { sectionKey: 'hand_cash_collections' })}
            className="text-left p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-emerald-800">Manual Registration Collections</span>
            <strong className="text-base font-mono font-black text-emerald-950 tabular-nums break-words">
              +{formatBdtExact(fromPaisa(manualRegCashP))}
            </strong>
            <span className="text-[10px] text-emerald-700 inline-flex items-center gap-0.5">
              Hand Cash (0% fee) <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance', { sectionKey: 'hand_cash_collections' })}
            className="text-left p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-emerald-800">Offline Donations</span>
            <strong className="text-base font-mono font-black text-emerald-950 tabular-nums break-words">
              +{formatBdtExact(fromPaisa(offlineDonP))}
            </strong>
            <span className="text-[10px] text-emerald-700 inline-flex items-center gap-0.5">
              Hand Cash receipts <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance', { sectionKey: 'other_cash_inflows' })}
            className="text-left p-3.5 rounded-2xl bg-teal-50 border border-teal-200 hover:border-teal-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-teal-800">Other Cash Receipts</span>
            <strong className="text-base font-mono font-black text-teal-950 tabular-nums break-words">
              +{formatBdtExact(fromPaisa(otherCashP))}
            </strong>
            <span className="text-[10px] text-teal-700 inline-flex items-center gap-0.5">
              Non-HC cash inflows <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('internal_transfers', { transferTab: 'b2c', sectionKey: 'bank_to_cash' })}
            className="text-left p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 hover:border-indigo-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-indigo-800">Cash Received from Bank</span>
            <strong className="text-base font-mono font-black text-indigo-950 tabular-nums break-words">
              +{formatBdtExact(fromPaisa(bankToCashP))}
            </strong>
            <span className="text-[10px] text-indigo-700 inline-flex items-center gap-0.5">
              Internal B→C <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance')}
            className="text-left p-3.5 rounded-2xl bg-slate-100 border border-slate-300 hover:border-slate-500 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-slate-700">Total Cash Before Expenses</span>
            <strong className="text-base font-mono font-black text-slate-900 tabular-nums break-words">
              {formatBdtExact(fromPaisa(totalCashBeforeExpP))}
            </strong>
            <span className="text-[10px] text-slate-600 inline-flex items-center gap-0.5">
              All cash inflows <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_expenses')}
            className="text-left p-3.5 rounded-2xl bg-rose-50 border border-rose-200 hover:border-rose-400 hover:shadow-xs transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-rose-800">Total Cash Expenses</span>
            <strong className="text-base font-mono font-black text-rose-900 tabular-nums break-words">
              −{formatBdtExact(fromPaisa(totalCashExpP))}
            </strong>
            <span className="text-[10px] text-rose-700 inline-flex items-center gap-0.5">
              By Category <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance')}
            className="text-left p-3.5 rounded-2xl bg-emerald-900 text-white hover:bg-emerald-800 hover:shadow-md transition cursor-pointer flex flex-col justify-between gap-1.5"
          >
            <span className="text-[10px] font-bold uppercase text-emerald-200">Remaining Cash in Hand</span>
            <strong className="text-base font-mono font-black tabular-nums break-words">
              {formatBdtExact(fromPaisa(availableCashP))}
            </strong>
            <span className="text-[10px] text-emerald-200 inline-flex items-center gap-0.5">
              {cashToBankP > 0 ? `Incl. −${formatBdtExact(fromPaisa(cashToBankP))} C→B` : 'Verify & Breakdown'}{' '}
              <ArrowUpRight className="w-3 h-3" />
            </span>
          </button>
        </div>
      </section>

      {/* CONSOLIDATED EXPENSE & FUND SUMMARY */}
      <section className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-4" aria-label="Consolidated Expense Summary">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
              <Receipt className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">
                {isBn ? 'সমন্বিত ব্যয় ও তহবিল সারসংক্ষেপ' : 'Consolidated Expense & Fund Summary'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Total Actual Expenses = Direct Bank Expenses + Cash Expenses · Internal transfers shown separately
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('expenses')}
            className="text-xs font-bold text-rose-700 hover:underline cursor-pointer self-start sm:self-auto"
          >
            Manage Expenses →
          </button>
        </div>

        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3 text-xs">
          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance', { sectionKey: 'bank_expenses' })}
            className="text-left p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-rose-300 transition cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase text-slate-500 block">Direct Bank Expenses</span>
            <strong className="text-sm font-mono font-black text-slate-900 tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(directBankExpP))}
            </strong>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_expenses')}
            className="text-left p-3.5 rounded-2xl bg-slate-50 border border-slate-200 hover:border-rose-300 transition cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase text-slate-500 block">Total Cash Expenses</span>
            <strong className="text-sm font-mono font-black text-slate-900 tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(totalCashExpP))}
            </strong>
          </button>

          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200">
            <span className="text-[10px] font-bold uppercase text-rose-800 block">Total Actual Expenses</span>
            <strong className="text-sm font-mono font-black text-rose-950 tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(totalActualExpP))}
            </strong>
            <span className="text-[9px] text-rose-700">Bank + Cash only</span>
          </div>

          <button
            type="button"
            onClick={() => onOpenBreakdown('internal_transfers', { transferTab: 'b2c', sectionKey: 'bank_to_cash' })}
            className="text-left p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200 hover:border-indigo-400 transition cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase text-indigo-800 block">Bank-to-Cash Transfers</span>
            <strong className="text-sm font-mono font-black text-indigo-950 tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(bankToCashP))}
            </strong>
            <span className="text-[9px] text-indigo-700">Not an expense</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('bank_balance')}
            className="text-left p-3.5 rounded-2xl bg-sky-50 border border-sky-200 hover:border-sky-400 transition cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase text-sky-800 flex items-center gap-1">
              <Building2 className="w-3 h-3" /> Bank Balance
            </span>
            <strong className="text-sm font-mono font-black text-sky-950 tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(availableBankP))}
            </strong>
          </button>

          <button
            type="button"
            onClick={() => onOpenBreakdown('cash_balance')}
            className="text-left p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 hover:border-emerald-400 transition cursor-pointer"
          >
            <span className="text-[10px] font-bold uppercase text-emerald-800 flex items-center gap-1">
              <Banknote className="w-3 h-3" /> Cash Balance
            </span>
            <strong className="text-sm font-mono font-black text-emerald-950 tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(availableCashP))}
            </strong>
          </button>

          <div className="p-3.5 rounded-2xl bg-emerald-700 text-white">
            <span className="text-[10px] font-bold uppercase text-emerald-100 block">Combined Available</span>
            <strong className="text-sm font-mono font-black tabular-nums mt-1 block">
              {formatBdtExact(fromPaisa(combinedAvailableP))}
            </strong>
            <span className="text-[9px] text-emerald-100">Bank + Cash</span>
          </div>
        </div>
      </section>
    </div>
  );
};
