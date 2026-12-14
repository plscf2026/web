import React, { useState } from 'react';
import {
  Info,
  AlertTriangle,
  Receipt,
  CheckCircle2,
  PlusCircle,
  RefreshCw,
  Banknote,
} from 'lucide-react';
import { FinanceAdminDashboardSnapshot } from '../../../types/centralFinance';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import { Language } from '../../../types';

interface FinanceOverviewViewProps {
  snapshot: FinanceAdminDashboardSnapshot;
  language?: Language;
  onSyncNow: () => void;
  isSyncing: boolean;
  onOpenNewExpense: () => void;
  onOpenHandCash?: () => void;
  onNavigateSection: (section: string) => void;
}

export const FinanceOverviewView: React.FC<FinanceOverviewViewProps> = ({
  snapshot,
  language = 'en',
  onSyncNow,
  isSyncing,
  onOpenNewExpense,
  onOpenHandCash,
  onNavigateSection,
}) => {
  const isBn = language === 'bn';
  const m = snapshot.metrics;
  const [activeFormulaKey, setActiveFormulaKey] = useState<string | null>(null);

  const kpiCards = [
    {
      key: 'regCollection',
      label: isBn ? '১. মোট নিবন্ধন সংগ্রহ' : '1. Total Registration Collection',
      value: formatBdtAmount(m.totalRegistrationCollection),
      formula: `Mode: ${m.breakdown.registrationCollection.mode} | DB: ${formatBdtAmount(m.breakdown.registrationCollection.db)} + Adj(${formatBdtAmount(m.breakdown.registrationCollection.additions)}) - Ded(${formatBdtAmount(m.breakdown.registrationCollection.deductions)})`,
      tone: 'bg-sky-50 border-sky-200 text-sky-950',
    },
    {
      key: 'donCollection',
      label: isBn ? '২. মোট অনুদান সংগ্রহ' : '2. Total Donation Collection',
      value: formatBdtAmount(m.totalDonationCollection),
      formula: `Mode: ${m.breakdown.donationCollection.mode} | DB (Reg + Standalone): ${formatBdtAmount(m.breakdown.donationCollection.db)} + Adj(${formatBdtAmount(m.breakdown.donationCollection.additions)}) - Ded(${formatBdtAmount(m.breakdown.donationCollection.deductions)})`,
      tone: 'bg-indigo-50 border-indigo-200 text-indigo-950',
    },
    {
      key: 'bankSettlement',
      label: isBn ? '৩. মোট ব্যাংক সেটেলমেন্ট' : '3. Total Bank Settlement',
      value: formatBdtAmount(m.totalBankSettlement),
      formula: `Mode: ${m.breakdown.bankSettlement.mode} | Verified Bank Deposits: ${formatBdtAmount(m.breakdown.bankSettlement.db)} + Net Adj(${formatBdtAmount(m.breakdown.bankSettlement.additions - m.breakdown.bankSettlement.deductions)})`,
      tone: 'bg-emerald-50 border-emerald-200 text-emerald-950',
    },
    {
      key: 'pendingSettlement',
      label: isBn ? '৪. বকেয়া গেটওয়ে সেটেলমেন্ট' : '4. Pending Gateway Settlement',
      value: formatBdtAmount(m.pendingSettlement),
      formula: 'Formula: (Online/Gateway Reg + Online/Gateway Don) - Total Bank Settlement (Hand Cash excluded)',
      tone: 'bg-amber-50 border-amber-200 text-amber-950',
    },
    {
      key: 'approvedExpenses',
      label: isBn ? '৫. অনুমোদিত ব্যয়' : '5. Total Approved Expenses',
      value: formatBdtAmount(m.totalApprovedExpenses),
      formula: `Mode: ${m.breakdown.totalExpenses.mode} | Approved Transactions: ${formatBdtAmount(m.breakdown.totalExpenses.db)} + Net Adj(${formatBdtAmount(m.breakdown.totalExpenses.additions - m.breakdown.totalExpenses.deductions)})`,
      tone: 'bg-rose-50 border-rose-200 text-rose-950',
    },
    {
      key: 'missingReceipts',
      label: isBn ? '৬. রসিদহীন / বাকি রসিদ' : '6. Missing Receipt Expenses',
      value: formatBdtAmount(m.missingReceiptAmount),
      formula: `${m.missingReceiptCount} active expense(s) declared missing receipt or awaiting voucher upload`,
      tone: 'bg-orange-50 border-orange-200 text-orange-950',
    },
    {
      key: 'bankExpenses',
      label: isBn ? '৭. ব্যাংক ব্যয়' : '7. Bank Expenses',
      value: formatBdtAmount(m.bankExpenses),
      formula: 'Sum of APPROVED expenses funded from BANK',
      tone: 'bg-slate-50 border-slate-200 text-slate-900',
    },
    {
      key: 'cashExpenses',
      label: isBn ? '৮. নগদ ব্যয়' : '8. Cash Expenses',
      value: formatBdtAmount(m.cashExpenses),
      formula: 'Sum of APPROVED expenses funded from CASH',
      tone: 'bg-slate-50 border-slate-200 text-slate-900',
    },
    {
      key: 'outstandingReimb',
      label: isBn ? '৯. বকেয়া পুনর্ভরণ' : '9. Outstanding Reimbursements',
      value: formatBdtAmount(m.outstandingReimbursements),
      formula: `Approved Personal Advances (${formatBdtAmount(m.personalAdvanceExpenses)}) - Linked Reimbursements Paid (${formatBdtAmount(m.reimbursementsPaid)})`,
      tone: 'bg-purple-50 border-purple-200 text-purple-950',
    },
    {
      key: 'availableBank',
      label: isBn ? '১০. ব্যাংক স্থিতি' : '10. Available Bank Balance',
      value: formatBdtAmount(m.availableBankBalance),
      formula: 'Opening Bank + Bank Settlements + Cash-to-Bank Transfers + Bank Adj - Bank Expenses - Bank Reimbursements',
      tone: 'bg-slate-900 border-slate-800 text-white',
    },
    {
      key: 'availableCash',
      label: isBn ? '১১. নগদ স্থিতি (হ্যান্ড ক্যাশ)' : '11. Available Cash Balance',
      value: formatBdtAmount(m.availableCashBalance),
      formula: 'Opening Cash + Hand Cash & Cash Received + Cash Adj - Cash-to-Bank - Cash Expenses - Cash Reimbursements',
      tone: 'bg-emerald-900 border-emerald-800 text-white',
    },
  ];

  const categories = snapshot.categories.filter((c) => c.status !== 'ARCHIVED');
  const maxCatSpend = Math.max(1, ...categories.map((c) => c.dbSpent + c.adjAdd - c.adjDed));
  const totalCatSpend = Math.max(1, categories.reduce((s, c) => s + Math.max(0, c.dbSpent + c.adjAdd - c.adjDed), 0));

  const totalCollection = Math.max(1, m.totalRegistrationCollection + m.totalDonationCollection);
  const settlementPct = Math.min(100, Math.round((m.totalBankSettlement / totalCollection) * 100));
  const maxWeekly = Math.max(1, ...snapshot.weeklySettlements.map((w) => Number(w.total_settled) || 0));
  const maxMonthly = Math.max(1, ...snapshot.monthlyExpenses.map((mo) => Number(mo.total_spent) || 0));

  return (
    <div className="space-y-6">
      {/* Header & Quick Actions */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg sm:text-xl font-black text-slate-900">
              {isBn ? 'কেন্দ্রীয় আর্থিক ওভারভিউ' : 'Central Financial Overview'}
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase bg-slate-900 text-amber-300">
              {m.operatingMode.replace('_', ' ')}
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {isBn ? 'সর্বশেষ সিঙ্ক:' : 'Last Sync:'}{' '}
            {snapshot.syncSettings?.last_sync_at
              ? new Date(snapshot.syncSettings.last_sync_at).toLocaleString()
              : 'Not synced yet'}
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
            <span>{isBn ? 'এখনই সিঙ্ক করুন' : 'Sync Now'}</span>
          </button>
          {onOpenHandCash && (
            <button
              type="button"
              onClick={onOpenHandCash}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[42px] shadow-xs"
            >
              <Banknote className="w-4 h-4" />
              <span>{isBn ? '+ হ্যান্ড ক্যাশ সংগ্রহ' : '+ Hand Cash'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewExpense}
            className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[42px]"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{isBn ? 'নতুন ব্যয় যোগ করুন' : 'Add Expense'}</span>
          </button>
        </div>
      </div>

      {/* 11 KPI Cards with Explicit Formula Explanation */}
      <div className="grid grid-cols-1 min-[440px]:grid-cols-2 lg:grid-cols-4 gap-3">
        {kpiCards.map((card) => {
          const isOpenFormula = activeFormulaKey === card.key;
          return (
            <div key={card.key} className={`p-4 rounded-2xl border shadow-2xs space-y-1.5 ${card.tone}`}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide opacity-80 leading-snug">
                  {card.label}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveFormulaKey(isOpenFormula ? null : card.key)}
                  className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                  title={card.formula}
                  aria-label={`Explain calculation for ${card.label}`}
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="text-xl sm:text-2xl font-black font-mono tabular-nums tracking-tight">
                {card.value}
              </div>
              {isOpenFormula && (
                <p className="text-[10px] opacity-85 pt-1.5 border-t border-current/15 leading-relaxed">
                  {card.formula}
                </p>
              )}
            </div>
          );
        })}
      </div>

      {/* Missing Receipt Summary Alert */}
      {m.missingReceiptCount > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs font-black text-amber-950">
                Missing Receipt Summary: {m.missingReceiptCount} Transaction(s) totaling {formatBdtAmount(m.missingReceiptAmount)}
              </h4>
              <p className="text-[11px] text-amber-900">
                These expenses are explicitly flagged as Missing Receipt and excluded from receipt-verified counts.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateSection('expenses')}
            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 cursor-pointer"
          >
            Inspect Missing Receipts
          </button>
        </div>
      )}

      {/* 5 Verified-Data Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Chart 1 & 2: Category Comparison & Expense Distribution */}
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
            Category Comparison & Expense Distribution
          </h3>
          {categories.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No categories configured.</p>
          ) : (
            <div className="space-y-2.5">
              {categories.map((cat) => {
                const net = Math.max(0, cat.dbSpent + cat.adjAdd - cat.adjDed);
                const widthPct = Math.round((net / maxCatSpend) * 100);
                const sharePct = Math.round((net / totalCatSpend) * 100);
                return (
                  <div key={cat.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 truncate">
                        {isBn ? cat.nameBn : cat.nameEn}
                      </span>
                      <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatBdtAmount(net)} ({sharePct}%)
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{ width: `${widthPct}%`, backgroundColor: cat.color || '#0284C7' }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Chart 3, 4, 5: Collection vs Settlement, Weekly Settlement & Monthly Trend */}
        <div className="space-y-4">
          {/* Collection vs Settlement */}
          <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800">
              Collection vs Bank Settlement
            </h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Verified Collection (Reg + Donation)</span>
                <strong className="font-mono">{formatBdtAmount(m.totalRegistrationCollection + m.totalDonationCollection)}</strong>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Verified Bank Settlement</span>
                <strong className="font-mono text-emerald-700">{formatBdtAmount(m.totalBankSettlement)} ({settlementPct}%)</strong>
              </div>
              <div className="h-3 rounded-full bg-amber-100 overflow-hidden">
                <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${settlementPct}%` }} />
              </div>
              <div className="flex justify-between text-[11px] text-amber-800 font-bold">
                <span>Pending Settlement Gap</span>
                <span className="font-mono">{formatBdtAmount(m.pendingSettlement)}</span>
              </div>
            </div>
          </div>

          {/* Weekly Settlement + Monthly Expense Trend */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white rounded-3xl p-4 border border-slate-200 shadow-xs space-y-2.5">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                Weekly Settlements
              </h4>
              {snapshot.weeklySettlements.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-4 text-center">No settlements recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {snapshot.weeklySettlements.slice(0, 5).map((w) => (
                    <div key={w.week_start} className="space-y-0.5 text-[11px]">
                      <div className="flex justify-between">
                        <span className="font-mono text-slate-600">{w.week_start}</span>
                        <strong className="font-mono">{formatBdtAmount(w.total_settled)}</strong>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 rounded-full"
                          style={{ width: `${Math.round((Number(w.total_settled) / maxWeekly) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-3xl p-4 border border-slate-200 shadow-xs space-y-2.5">
              <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                Monthly Expense Trend
              </h4>
              {snapshot.monthlyExpenses.length === 0 ? (
                <p className="text-[11px] text-slate-400 py-4 text-center">No approved monthly expenses yet.</p>
              ) : (
                <div className="space-y-2">
                  {snapshot.monthlyExpenses.slice(0, 5).map((mo) => (
                    <div key={mo.month_key} className="space-y-0.5 text-[11px]">
                      <div className="flex justify-between">
                        <span className="font-mono text-slate-600">{mo.month_key}</span>
                        <strong className="font-mono">{formatBdtAmount(mo.total_spent)}</strong>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-rose-500 rounded-full"
                          style={{ width: `${Math.round((Number(mo.total_spent) / maxMonthly) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Recent Transactions & Receipt Verification Follow-up */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Receipt className="w-4 h-4 text-sky-600" />
              <span>Recent Transactions</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigateSection('expenses')}
              className="text-xs font-bold text-sky-700 hover:underline cursor-pointer"
            >
              View All →
            </button>
          </div>
          {snapshot.recentExpenses.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No expense transactions recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {snapshot.recentExpenses.slice(0, 5).map((exp) => (
                <div key={exp.id} className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{exp.title}</div>
                    <div className="text-[11px] text-slate-500 font-mono truncate">
                      {exp.expense_code} • {exp.expense_date} • {exp.receipt_missing ? 'Missing Receipt' : 'Receipt Checked'}
                    </div>
                    {(exp.created_by_name || exp.created_at) && (
                      <div className="text-[10px] text-slate-400 truncate">
                        {exp.created_by_name ? `By ${exp.created_by_name}` : ''}
                        {exp.created_at ? ` • ${new Date(exp.created_at).toLocaleString()}` : ''}
                      </div>
                    )}
                  </div>
                  <strong className="font-mono font-black text-slate-900 shrink-0">
                    {formatBdtAmount(exp.amount)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <span>Missing / Unverified Receipts ({snapshot.pendingApprovals.length})</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigateSection('expenses')}
              className="text-xs font-bold text-amber-700 hover:underline cursor-pointer"
            >
              Inspect Expenses →
            </button>
          </div>
          {snapshot.pendingApprovals.length === 0 ? (
            <div className="py-6 text-center text-xs text-emerald-700 font-semibold flex items-center justify-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              <span>All active expenses have supporting receipts attached.</span>
            </div>
          ) : (
            <div className="space-y-2">
              {snapshot.pendingApprovals.slice(0, 5).map((mr) => (
                <div key={mr.id} className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{mr.title}</div>
                    <div className="text-[11px] text-amber-900 font-mono truncate">
                      {mr.expense_code} • {mr.responsible_name} •{' '}
                      {mr.receipt_missing ? 'Missing Receipt' : 'No Receipt File'}
                    </div>
                  </div>
                  <strong className="font-mono font-black text-amber-950 shrink-0">
                    {formatBdtAmount(mr.amount)}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
