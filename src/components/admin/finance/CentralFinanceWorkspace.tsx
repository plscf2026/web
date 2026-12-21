import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Receipt,
  Layers,
  Building2,
  Wallet,
  HandCoins,
  FileText,
  Sliders,
  BarChart3,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import {
  FinanceAdminDashboardSnapshot,
  FinanceExpenseRecord,
  FinanceRevenueBreakdown,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { FinanceOverviewView } from './FinanceOverviewView';
import { FinanceExpensesView } from './FinanceExpensesView';
import { FinanceCategoriesView } from './FinanceCategoriesView';
import {
  FinanceAdjustmentsAndSyncView,
  FinanceAuditTrailView,
  FinanceBankSettlementsView,
  FinanceCashManagementView,
  FinanceDocumentsVaultView,
  FinanceReimbursementsView,
  FinanceReportsCenterView,
} from './FinanceTreasuryViews';
import { FinanceExpenseEntryModal } from './FinanceExpenseEntryModal';
import { FinanceHandCashModal } from './FinanceHandCashModal';
import { FinancialTransparencyControlPanel } from './FinancialTransparencyControlPanel';
import { Language } from '../../../types';

export type CentralFinanceSection =
  | 'overview'
  | 'expenses'
  | 'categories'
  | 'settlements'
  | 'cash'
  | 'reimbursements'
  | 'documents'
  | 'adjustments'
  | 'reports'
  | 'audit'
  | 'governance';

interface CentralFinanceWorkspaceProps {
  language?: Language;
  isSuperAdmin: boolean;
  initialSection?: CentralFinanceSection;
  sectionRequestKey?: number;
}

export const CentralFinanceWorkspace: React.FC<CentralFinanceWorkspaceProps> = ({
  language = 'en',
  isSuperAdmin,
  initialSection = 'overview',
  sectionRequestKey,
}) => {
  const isBn = language === 'bn';
  const [section, setSection] = useState<CentralFinanceSection>(initialSection);
  const [snapshot, setSnapshot] = useState<FinanceAdminDashboardSnapshot | null>(null);
  const [revenueBreakdown, setRevenueBreakdown] = useState<FinanceRevenueBreakdown | null>(null);
  const [revenueLoading, setRevenueLoading] = useState(true);
  const [revenueError, setRevenueError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailableError, setUnavailableError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Sync section whenever parent explicitly requests a navigation jump
  useEffect(() => {
    if (sectionRequestKey !== undefined && sectionRequestKey > 0) {
      setSection(initialSection);
    }
  }, [sectionRequestKey, initialSection]);

  // Expense & Hand Cash Entry Modals
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FinanceExpenseRecord | null>(null);
  const [handCashModalOpen, setHandCashModalOpen] = useState(false);

  const loadSnapshot = async () => {
    setRevenueLoading(true);
    const [res, revRes] = await Promise.all([
      CentralFinanceService.getAdminDashboard(),
      CentralFinanceService.getRevenueBreakdown(),
    ]);
    if (res.data) {
      setSnapshot(res.data);
      setUnavailableError(null);
    } else {
      setUnavailableError(res.error || 'Supabase financial service unavailable.');
    }
    if (revRes.data) {
      setRevenueBreakdown(revRes.data);
      setRevenueError(null);
    } else {
      setRevenueError(revRes.error || 'Unable to load revenue breakdown.');
    }
    setRevenueLoading(false);
    setLoading(false);
  };

  useEffect(() => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    void loadSnapshot();
    const cleanupRt = CentralFinanceService.subscribeRealtime(() => {
      void loadSnapshot();
      setRefreshSignal((s) => s + 1);
    });
    return cleanupRt;
  }, [isSuperAdmin]);

  // Auto-refresh interval when configured
  useEffect(() => {
    if (!isSuperAdmin || !snapshot?.syncSettings?.auto_refresh_enabled) return;
    const sec = Math.max(15, snapshot.syncSettings.auto_refresh_interval_sec || 60);
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadSnapshot();
      }
    }, sec * 1000);
    return () => clearInterval(timer);
  }, [isSuperAdmin, snapshot?.syncSettings?.auto_refresh_enabled, snapshot?.syncSettings?.auto_refresh_interval_sec]);

  const handleSyncNow = async () => {
    setIsSyncing(true);
    const res = await CentralFinanceService.syncNow('MANUAL');
    setIsSyncing(false);
    if (!res.success && res.error) {
      setUnavailableError(res.error);
    } else {
      await loadSnapshot();
      setRefreshSignal((s) => s + 1);
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="p-8 bg-rose-50 border border-rose-300 rounded-3xl text-center text-xs font-bold text-rose-900">
        Access Denied: Only an authenticated Super Admin may access the Central Financial Management System.
      </div>
    );
  }

  const navItems: Array<{ id: CentralFinanceSection; labelEn: string; labelBn: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'overview', labelEn: 'Overview', labelBn: 'ওভারভিউ', icon: LayoutDashboard },
    { id: 'expenses', labelEn: 'Expenses', labelBn: 'ব্যয় লেনদেন', icon: Receipt },
    { id: 'categories', labelEn: 'Categories', labelBn: 'ক্যাটাগরি', icon: Layers },
    { id: 'settlements', labelEn: 'Bank Settlements', labelBn: 'ব্যাংক সেটেলমেন্ট', icon: Building2 },
    { id: 'cash', labelEn: 'Cash Management', labelBn: 'নগদ ব্যবস্থাপনা', icon: Wallet },
    { id: 'reimbursements', labelEn: 'Reimbursements', labelBn: 'পুনর্ভরণ', icon: HandCoins },
    { id: 'documents', labelEn: 'Receipts & Docs', labelBn: 'রসিদ ও নথি', icon: FileText },
    { id: 'adjustments', labelEn: 'Sync & Adjustments', labelBn: 'সিঙ্ক ও সমন্বয়', icon: RefreshCw },
    { id: 'reports', labelEn: 'Reports (16)', labelBn: 'রিপোর্টস', icon: BarChart3 },
    { id: 'audit', labelEn: 'Audit Trail', labelBn: 'অডিট ইতিহাস', icon: ShieldCheck },
    { id: 'governance', labelEn: 'Governance Settings', labelBn: 'স্বচ্ছতা সেটিংস', icon: Sliders },
  ];

  return (
    <div className="space-y-4">
      {/* Supabase Unavailability Guard (Part 19: disable mutations, never save locally, allow retry) */}
      {unavailableError && (
        <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-300 text-rose-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <strong className="block font-black">Supabase Financial Connection Issue</strong>
              <span>{unavailableError}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Connection</span>
          </button>
        </div>
      )}

      {/* Mobile Horizontal Pill Navigation (< 1024px) */}
      <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto pb-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 min-h-[42px] cursor-pointer border ${
                active
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{isBn ? item.labelBn : item.labelEn}</span>
            </button>
          );
        })}
      </div>

      {/* Desktop Split Layout: Left Sidebar + Main Workspace */}
      <div className="flex flex-col lg:flex-row gap-5 items-start">
        <aside className="hidden lg:block w-60 shrink-0 bg-white rounded-3xl border border-slate-200 p-3 space-y-1 shadow-xs sticky top-20">
          <div className="px-3 py-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
            Central Finance 2027
          </div>
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full px-3 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 text-left transition cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{isBn ? item.labelBn : item.labelEn}</span>
              </button>
            );
          })}
        </aside>

        <div className="flex-1 min-w-0 w-full">
          {loading ? (
            <div className="bg-white rounded-3xl p-10 border border-slate-200 text-center text-xs text-slate-500">
              Loading Central Financial Management Console from Supabase...
            </div>
          ) : !snapshot ? (
            <div className="bg-white rounded-3xl p-10 border border-slate-200 text-center text-xs text-slate-500 space-y-3">
              <p>Unable to load Central Finance snapshot. Ensure Phase 3 migrations are applied to Supabase.</p>
              <button
                type="button"
                onClick={() => void loadSnapshot()}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <FinanceOverviewView
                  snapshot={snapshot}
                  revenueBreakdown={revenueBreakdown}
                  revenueLoading={revenueLoading}
                  revenueError={revenueError}
                  onRefreshRevenue={() => void loadSnapshot()}
                  language={language}
                  onSyncNow={() => void handleSyncNow()}
                  isSyncing={isSyncing}
                  onOpenNewExpense={() => {
                    setEditingExpense(null);
                    setEntryModalOpen(true);
                  }}
                  onOpenHandCash={() => setHandCashModalOpen(true)}
                  onNavigateSection={(s) => setSection(s as CentralFinanceSection)}
                  onDataChanged={() => {
                    void loadSnapshot();
                    setRefreshSignal((s) => s + 1);
                  }}
                />
              )}

              {section === 'expenses' && (
                <FinanceExpensesView
                  categories={snapshot.categories}
                  language={language}
                  onOpenNewExpense={() => {
                    setEditingExpense(null);
                    setEntryModalOpen(true);
                  }}
                  onEditExpense={(exp) => {
                    setEditingExpense(exp);
                    setEntryModalOpen(true);
                  }}
                  refreshSignal={refreshSignal}
                  onDataChanged={() => void loadSnapshot()}
                />
              )}

              {section === 'categories' && (
                <FinanceCategoriesView
                  categories={snapshot.categories}
                  language={language}
                  onChanged={() => {
                    void loadSnapshot();
                    setRefreshSignal((s) => s + 1);
                  }}
                />
              )}

              {section === 'settlements' && (
                <FinanceBankSettlementsView
                  snapshot={snapshot}
                  onChanged={() => void loadSnapshot()}
                />
              )}

              {section === 'cash' && (
                <FinanceCashManagementView
                  snapshot={snapshot}
                  language={language}
                  onOpenHandCash={() => setHandCashModalOpen(true)}
                  onChanged={() => void loadSnapshot()}
                />
              )}

              {section === 'reimbursements' && (
                <FinanceReimbursementsView
                  snapshot={snapshot}
                  onChanged={() => void loadSnapshot()}
                />
              )}

              {section === 'documents' && (
                <FinanceDocumentsVaultView
                  language={language}
                  onChanged={() => void loadSnapshot()}
                />
              )}

              {section === 'adjustments' && (
                <FinanceAdjustmentsAndSyncView
                  snapshot={snapshot}
                  onSyncNow={() => void handleSyncNow()}
                  isSyncing={isSyncing}
                  onChanged={() => void loadSnapshot()}
                />
              )}

              {section === 'reports' && (
                <FinanceReportsCenterView snapshot={snapshot} language={language} />
              )}

              {section === 'audit' && <FinanceAuditTrailView language={language} />}

              {section === 'governance' && (
                <FinancialTransparencyControlPanel
                  language={language}
                  isSuperAdmin={isSuperAdmin}
                  onNavigateCentralFinance={(s) =>
                    setSection((s as CentralFinanceSection) || 'overview')
                  }
                />
              )}
            </>
          )}
        </div>
      </div>

      {snapshot && entryModalOpen && (
        <FinanceExpenseEntryModal
          isOpen={entryModalOpen}
          onClose={() => {
            setEntryModalOpen(false);
            setEditingExpense(null);
          }}
          categories={snapshot.categories}
          metrics={snapshot.metrics}
          editingExpense={editingExpense}
          language={language}
          onSaved={() => {
            void loadSnapshot();
            setRefreshSignal((s) => s + 1);
          }}
        />
      )}

      {snapshot && handCashModalOpen && (
        <FinanceHandCashModal
          isOpen={handCashModalOpen}
          onClose={() => setHandCashModalOpen(false)}
          metrics={snapshot.metrics}
          language={language}
          onSaved={() => {
            void loadSnapshot();
            setRefreshSignal((s) => s + 1);
          }}
        />
      )}
    </div>
  );
};
