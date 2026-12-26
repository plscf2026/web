import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  RefreshCw,
  Save,
  Globe,
  Layout,
  CalendarClock,
  History,
  GripVertical,
  ArrowUpRight,
  CheckCircle2,
  AlertCircle,
  X,
} from 'lucide-react';
import {
  FinanceAdminDashboardSnapshot,
  FinanceHomepagePosition,
  FinanceLayoutAlignment,
  FinanceLayoutDensity,
  FinanceLayoutWidth,
  FinanceOperatingMode,
  FinanceVisibilityToggles,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { PublicFinancialTransparencySection } from '../../financials/PublicFinancialTransparencySection';
import { Language } from '../../../types';

interface FinancialTransparencyControlPanelProps {
  language?: Language;
  isSuperAdmin?: boolean;
  onNavigateCentralFinance?: (section?: string) => void;
}

const POSITION_OPTIONS: Array<{ value: FinanceHomepagePosition; label: string }> = [
  { value: 'REPLACE_FINANCIALS_SLOT', label: 'Default Homepage Financials Position' },
  { value: 'AFTER_HERO', label: 'After Hero Banner' },
  { value: 'BEFORE_REGISTRATION', label: 'Before Registration Fees' },
  { value: 'AFTER_REGISTRATION', label: 'After Registration Fees' },
  { value: 'BEFORE_DONATION', label: 'Before Donation Section' },
  { value: 'AFTER_DONATION', label: 'After Donation Section' },
  { value: 'BEFORE_GALLERY', label: 'Before Gallery Archive' },
  { value: 'AFTER_GALLERY', label: 'After Gallery Archive' },
  { value: 'BEFORE_FOOTER', label: 'Before Footer' },
];

const DEFAULT_VISIBILITY_TOGGLES: FinanceVisibilityToggles = {
  registrationCollection: true,
  donationCollection: true,
  bankSettlement: true,
  totalExpenses: true,
  availableBankBalance: true,
  categoryCards: true,
  charts: true,
  transactionHistory: true,
  popupTransactionHistory: true,
  receiptPreviews: false,
  responsiblePersonNames: false,
  lastUpdatedDate: true,
};

export const FinancialTransparencyControlPanel: React.FC<FinancialTransparencyControlPanelProps> = ({
  language = 'en',
  isSuperAdmin = false,
  onNavigateCentralFinance,
}) => {
  const isBn = language === 'bn';

  const [snapshot, setSnapshot] = useState<FinanceAdminDashboardSnapshot | null>(null);
  const [pubHistory, setPubHistory] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; msg: string } | null>(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);

  // Editable draft states
  const [operatingMode, setOperatingMode] = useState<FinanceOperatingMode>('HYBRID');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [isEnabled, setIsEnabled] = useState(false);
  const [isPublished, setIsPublished] = useState(false);
  const [homepagePosition, setHomepagePosition] = useState<FinanceHomepagePosition>('REPLACE_FINANCIALS_SLOT');
  const [publishStartDhaka, setPublishStartDhaka] = useState('');
  const [unpublishDhaka, setUnpublishDhaka] = useState('');
  const [toggles, setToggles] = useState<FinanceVisibilityToggles>(DEFAULT_VISIBILITY_TOGGLES);
  const [widthMode, setWidthMode] = useState<FinanceLayoutWidth>('FULL_WIDTH');
  const [alignment, setAlignment] = useState<FinanceLayoutAlignment>('CENTER');
  const [density, setDensity] = useState<FinanceLayoutDensity>('EXPANDED');
  const [sectionOrder, setSectionOrder] = useState<string[]>(['kpis', 'charts', 'categories', 'transactions', 'donors']);
  const [componentOrder, setComponentOrder] = useState<string[]>([
    'registrationCollection',
    'donationCollection',
    'bankSettlement',
    'totalExpenses',
    'availableBankBalance',
  ]);
  const [dragSection, setDragSection] = useState<string | null>(null);
  const [dragKpi, setDragKpi] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    const [dashRes, hist] = await Promise.all([
      CentralFinanceService.getAdminDashboard(),
      CentralFinanceService.listPublicationHistory(),
    ]);
    if (dashRes.data) {
      const d = dashRes.data;
      setSnapshot(d);
      setOperatingMode(d.syncSettings.operating_mode);
      setAutoRefresh(d.syncSettings.auto_refresh_enabled);
      setIsEnabled(d.publicationSettings.is_enabled);
      setIsPublished(d.publicationSettings.is_published);
      setHomepagePosition(d.publicationSettings.homepage_position);
      setPublishStartDhaka(d.publicationSettings.publish_start_at_dhaka || '');
      setUnpublishDhaka(d.publicationSettings.unpublish_at_dhaka || '');
      if (d.publicationSettings.visibility_toggles) {
        setToggles({
          ...DEFAULT_VISIBILITY_TOGGLES,
          ...d.publicationSettings.visibility_toggles,
          popupTransactionHistory:
            d.publicationSettings.visibility_toggles.popupTransactionHistory ?? true,
        });
      }
      setWidthMode(d.homepageLayout.width_mode);
      setAlignment(d.homepageLayout.alignment);
      setDensity(d.homepageLayout.density);
      if (Array.isArray(d.homepageLayout.section_order)) setSectionOrder(d.homepageLayout.section_order);
      if (Array.isArray(d.homepageLayout.component_order)) setComponentOrder(d.homepageLayout.component_order);
    } else if (dashRes.error) {
      setFeedback({ type: 'error', msg: dashRes.error });
    }
    setPubHistory(hist);
    setLoading(false);
  };

  useEffect(() => {
    if (isSuperAdmin) {
      void loadData();
    } else {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  const handleSaveConfig = async (
    actionType: 'DRAFT_SAVED' | 'PUBLISHED' | 'UNPUBLISHED' | 'SCHEDULE_UPDATED' | 'LAYOUT_UPDATED',
    overridePublish?: { isEnabled?: boolean; isPublished?: boolean }
  ) => {
    setSaving(true);
    setFeedback(null);
    const nextEnabled = overridePublish?.isEnabled ?? isEnabled;
    const nextPublished = overridePublish?.isPublished ?? isPublished;

    const res = await CentralFinanceService.updateGovernanceConfig(
      {
        syncSettings: {
          operatingMode,
          autoRefreshEnabled: autoRefresh,
        },
        publicationSettings: {
          isEnabled: nextEnabled,
          isPublished: nextPublished,
          visibilityToggles: toggles,
          homepagePosition,
          publishStartAtDhaka: publishStartDhaka || null,
          unpublishAtDhaka: unpublishDhaka || null,
        },
        homepageLayout: {
          widthMode,
          alignment,
          density,
          sectionOrder,
          componentOrder,
        },
      },
      actionType
    );
    setSaving(false);

    if (!res.success) {
      setFeedback({ type: 'error', msg: res.error || 'Failed to save Financial Transparency settings.' });
      return;
    }

    setIsEnabled(nextEnabled);
    setIsPublished(nextPublished);
    setFeedback({
      type: 'success',
      msg: `Financial Transparency settings saved (${actionType}) in Supabase.`,
    });
    void loadData();
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    const res = await CentralFinanceService.syncNow('MANUAL');
    setSyncing(false);
    if (!res.success) setFeedback({ type: 'error', msg: res.error || 'Sync failed.' });
    else {
      setFeedback({ type: 'success', msg: 'Live financial figures synchronized from Supabase.' });
      void loadData();
    }
  };

  const handleReorderList = (
    list: string[],
    setList: React.Dispatch<React.SetStateAction<string[]>>,
    fromItem: string | null,
    toItem: string
  ) => {
    if (!fromItem || fromItem === toItem) return;
    const next = [...list];
    const fromIdx = next.indexOf(fromItem);
    const toIdx = next.indexOf(toItem);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    setList(next);
  };

  if (!isSuperAdmin) {
    return null;
  }

  return (
    <div className="mt-6 rounded-3xl border-2 border-indigo-200 bg-white overflow-hidden shadow-xs">
      {/* Header */}
      <div className="px-6 py-4 bg-gradient-to-r from-indigo-950 via-slate-900 to-sky-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-[10px] font-black uppercase">
              Subsection 6
            </span>
            <h3 className="text-base font-black tracking-tight">
              {isBn ? 'আর্থিক স্বচ্ছতা নিয়ন্ত্রণ (Financial Transparency Control)' : 'Financial Transparency Control'}
            </h3>
          </div>
          <p className="text-xs text-slate-300 mt-0.5">
            {isBn
              ? 'ডাটা সোর্স, অটো সিঙ্ক, ম্যানুয়াল সমন্বয়, ক্যাটাগরি, হোমপেজ অবস্থান, লেআউট, সময়সূচি ও পাবলিশ নিয়ন্ত্রণ।'
              : 'Authoritative Supabase control for Financial Data Source, Homepage Visibility, Position, Layout, Scheduling, Preview & Publication.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPreviewModal(true)}
            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Preview Homepage</span>
          </button>

          {onNavigateCentralFinance && (
            <button
              type="button"
              onClick={() => onNavigateCentralFinance('overview')}
              className="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer"
            >
              <span>Open Central Finance Console</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          className={`mx-6 mt-4 p-3 rounded-xl text-xs font-bold flex items-center gap-2 border ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          {feedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{feedback.msg}</span>
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-xs text-slate-500">Loading Financial Transparency Control...</div>
      ) : (
        <div className="p-6 space-y-6 text-xs">
          {/* Master Enable & Publish/Unpublish Controls */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="font-black text-sm text-slate-900 flex items-center gap-2">
                <Globe className="w-4 h-4 text-sky-600" />
                <span>Public Homepage Visibility & Publication</span>
              </div>
              <p className="text-slate-600">
                Status: <strong>{isEnabled && isPublished ? 'PUBLISHED LIVE' : isEnabled ? 'ENABLED (UNPUBLISHED)' : 'DISABLED'}</strong>. Unpublishing hides the section without deleting any underlying records.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIsEnabled((v) => !v)}
                className={`px-3.5 py-2 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer ${
                  isEnabled ? 'bg-emerald-100 text-emerald-900 border border-emerald-300' : 'bg-slate-200 text-slate-700'
                }`}
              >
                {isEnabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>{isEnabled ? 'Enabled' : 'Disabled'}</span>
              </button>

              {isPublished ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveConfig('UNPUBLISHED', { isPublished: false })}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                >
                  Unpublish
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveConfig('PUBLISHED', { isEnabled: true, isPublished: true })}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                >
                  Publish Live
                </button>
              )}
            </div>
          </div>

          {/* 1-4: Financial Data Source, Auto Sync, Manual Adjustment & Hybrid Breakdown */}
          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="font-black uppercase tracking-wider text-slate-800">
                  Data Source Mode (Auto Sync / Manual Adjustment / Hybrid)
                </h4>
                <p className="text-[11px] text-slate-500">
                  Last Sync: {snapshot?.syncSettings?.last_sync_at ? new Date(snapshot.syncSettings.last_sync_at).toLocaleString() : 'Never'} ({snapshot?.syncSettings?.last_sync_status || 'NEVER'})
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 font-semibold cursor-pointer">
                  <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
                  <span>Auto Refresh</span>
                </label>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void handleSyncNow()}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                  <span>Sync Now</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(['AUTO_SYNC', 'MANUAL_ADJUSTMENT', 'HYBRID'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setOperatingMode(m)}
                  className={`p-3 rounded-xl border text-left cursor-pointer ${
                    operatingMode === m ? 'bg-slate-900 text-white border-slate-900' : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <strong className="block">{m.replace('_', ' ')}</strong>
                  <span className="text-[10px] opacity-80">
                    {m === 'AUTO_SYNC'
                      ? 'Verified Supabase DB figures only'
                      : m === 'MANUAL_ADJUSTMENT'
                      ? 'Separate adjustment records only'
                      : 'DB + Approved Additions - Approved Deductions'}
                  </span>
                </button>
              ))}
            </div>

            {onNavigateCentralFinance && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={() => onNavigateCentralFinance('adjustments')} className="text-sky-700 font-bold hover:underline cursor-pointer">
                  Manage Manual Adjustments →
                </button>
                <button type="button" onClick={() => onNavigateCentralFinance('categories')} className="text-sky-700 font-bold hover:underline cursor-pointer">
                  Manage Categories & Colors →
                </button>
                <button type="button" onClick={() => onNavigateCentralFinance('reports')} className="text-sky-700 font-bold hover:underline cursor-pointer">
                  Open 16 Financial Reports →
                </button>
              </div>
            )}
          </div>

          {/* 6-8: Individual Visibility, Expense Display & Receipt Visibility Toggles */}
          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <h4 className="font-black uppercase tracking-wider text-slate-800">
              Individual Public Visibility & Receipt Controls
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {(
                [
                  { key: 'registrationCollection', label: 'Registration Collection' },
                  { key: 'donationCollection', label: 'Donation Collection' },
                  { key: 'bankSettlement', label: 'Bank Settlement' },
                  { key: 'totalExpenses', label: 'Total Expenses' },
                  { key: 'availableBankBalance', label: 'Available Bank Balance' },
                  { key: 'categoryCards', label: 'Category Cards & Drilldown' },
                  { key: 'charts', label: 'Distribution Charts' },
                  { key: 'transactionHistory', label: 'Approved Individual Expense Ledger' },
                  { key: 'popupTransactionHistory', label: 'Popup Approved Individual Expense Ledger' },
                  { key: 'receiptPreviews', label: 'Approved Receipt Previews' },
                  { key: 'responsiblePersonNames', label: 'Responsible Person Names' },
                  { key: 'lastUpdatedDate', label: 'Last Updated Date' },
                ] as Array<{ key: keyof FinanceVisibilityToggles; label: string }>
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(toggles[item.key])}
                    onChange={(e) =>
                      setToggles((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded"
                  />
                  <span className="font-semibold text-slate-800">{item.label}</span>
                </label>
              ))}
            </div>
          </div>

          {/* 9-11: Homepage Position, Layout & Drag-and-Drop Ordering */}
          <div className="p-4 rounded-2xl border border-slate-200 space-y-4">
            <h4 className="font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <Layout className="w-4 h-4 text-indigo-600" />
              <span>Homepage Position, Layout & Drag-and-Drop Ordering</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Homepage Position</label>
                <select
                  value={homepagePosition}
                  onChange={(e) => setHomepagePosition(e.target.value as FinanceHomepagePosition)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  {POSITION_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Width Layout</label>
                <select
                  value={widthMode}
                  onChange={(e) => setWidthMode(e.target.value as FinanceLayoutWidth)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  <option value="FULL_WIDTH">Full Width</option>
                  <option value="TWO_COLUMNS">Two Columns</option>
                  <option value="THREE_COLUMNS">Three Columns</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Alignment</label>
                <select
                  value={alignment}
                  onChange={(e) => setAlignment(e.target.value as FinanceLayoutAlignment)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  <option value="LEFT">Left Alignment</option>
                  <option value="CENTER">Center Alignment</option>
                  <option value="RIGHT">Right Alignment</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Density</label>
                <select
                  value={density}
                  onChange={(e) => setDensity(e.target.value as FinanceLayoutDensity)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
                >
                  <option value="EXPANDED">Expanded Layout</option>
                  <option value="COMPACT">Compact Layout</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-bold text-slate-700">Drag to Reorder Homepage Sections</div>
                {sectionOrder.map((sec) => (
                  <div
                    key={sec}
                    draggable
                    onDragStart={() => setDragSection(sec)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      handleReorderList(sectionOrder, setSectionOrder, dragSection, sec);
                      setDragSection(null);
                    }}
                    className="p-2 rounded-lg bg-white border border-slate-200 flex items-center gap-2 cursor-grab font-semibold"
                  >
                    <GripVertical className="w-4 h-4 text-slate-400" />
                    <span className="uppercase text-[11px]">{sec}</span>
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-bold text-slate-700">Drag to Reorder KPI Components</div>
                {componentOrder.map((comp) => (
                  <div
                    key={comp}
                    draggable
                    onDragStart={() => setDragKpi(comp)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      handleReorderList(componentOrder, setComponentOrder, dragKpi, comp);
                      setDragKpi(null);
                    }}
                    className="p-2 rounded-lg bg-white border border-slate-200 flex items-center gap-2 cursor-grab font-semibold"
                  >
                    <GripVertical className="w-4 h-4 text-slate-400" />
                    <span className="text-[11px]">{comp}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* 12: Publication Scheduling (Asia/Dhaka) */}
          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <h4 className="font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-sky-600" />
              <span>Publication Scheduling (Asia/Dhaka UTC+6)</span>
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Publish Start Date & Time (Dhaka)</label>
                <input
                  type="datetime-local"
                  value={publishStartDhaka}
                  onChange={(e) => setPublishStartDhaka(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Auto Unpublish Date & Time (Dhaka)</label>
                <input
                  type="datetime-local"
                  value={unpublishDhaka}
                  onChange={(e) => setUnpublishDhaka(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Save Configuration */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveConfig('LAYOUT_UPDATED')}
              className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4 text-amber-400" />
              <span>{saving ? 'Saving...' : 'Save Transparency Configuration'}</span>
            </button>
          </div>

          {/* 16: Publication History */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <h4 className="font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <History className="w-4 h-4" />
              <span>Publication History ({pubHistory.length})</span>
            </h4>
            {pubHistory.length === 0 ? (
              <p className="text-slate-400">No publication changes recorded yet.</p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {pubHistory.map((h) => (
                  <div key={h.id} className="p-2.5 rounded-xl bg-white border border-slate-200 flex justify-between gap-2">
                    <span>
                      <strong>{h.publication_status}</strong> by {h.changed_by_name}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {new Date(h.changed_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Preview Homepage Modal */}
      {showPreviewModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6"
          onClick={() => setShowPreviewModal(false)}
        >
          <div
            className="bg-white rounded-3xl w-full max-w-6xl max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
              <span className="text-xs font-black uppercase tracking-wider">
                Live Preview: Public Financial Transparency Section ({homepagePosition})
              </span>
              <button type="button" onClick={() => setShowPreviewModal(false)} className="p-1.5 text-slate-300 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <PublicFinancialTransparencySection language={language} previewMode={true} />
          </div>
        </div>
      )}
    </div>
  );
};
