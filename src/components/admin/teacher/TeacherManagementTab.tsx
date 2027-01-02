import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LayoutDashboard,
  UserPlus,
  Users,
  Palette,
  ClipboardCheck,
  Utensils,
  Package,
  Activity,
  BarChart3,
  Download,
  Trash2,
  ScrollText,
  Settings,
  RefreshCw,
  Wifi,
  WifiOff,
  Search,
  User,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Eye,
  RotateCcw,
  Plus,
  X,
  GraduationCap,
} from 'lucide-react';
import { AdminAccount, Language } from '../../../types';
import {
  TeacherEnrichedRow,
  TeacherInventoryTxType,
  TeacherModuleSection,
} from '../../../types/teacher';
import {
  DEFAULT_TEACHER_SETTINGS,
  TeacherCloudSnapshot,
  TeacherService,
  formatDhakaDateTime,
} from '../../../services/teacherService';
import { TeacherProfileDrawer } from './TeacherProfileDrawer';
import { TeacherAddAndImport } from './TeacherAddAndImport';
import { TeacherCardDesigner } from './TeacherCardDesigner';
import { TeacherReportsAndExport } from './TeacherReportsAndExport';
import { TeacherDownloadPrint } from './TeacherDownloadPrint';

interface Props {
  language: Language;
  currentAdmin?: AdminAccount | null;
}

const NAV_ITEMS: Array<{ id: TeacherModuleSection; label: string; icon: React.ComponentType<any> }> = [
  { id: 'overview', label: 'Overview Dashboard', icon: LayoutDashboard },
  { id: 'add', label: 'Add Teachers', icon: UserPlus },
  { id: 'manage', label: 'Manage Teachers', icon: Users },
  { id: 'designer', label: 'ID Card Designer', icon: Palette },
  { id: 'attendance', label: 'Attendance Tracking', icon: ClipboardCheck },
  { id: 'meals', label: 'Meal Management', icon: Utensils },
  { id: 'inventory', label: 'Food Inventory', icon: Package },
  { id: 'activity', label: 'Live Activity', icon: Activity },
  { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
  { id: 'download', label: 'Download & Print', icon: Download },
  { id: 'deleted', label: 'Deleted Passes', icon: Trash2 },
  { id: 'audit', label: 'Activity & Audit Logs', icon: ScrollText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const TeacherManagementTab: React.FC<Props> = ({ currentAdmin }) => {
  const actorId = currentAdmin?.id || 'SUPER_ADMIN';
  const actorName = currentAdmin?.fullName || 'Super Admin';

  const [section, setSection] = useState<TeacherModuleSection>('overview');
  const [snapshot, setSnapshot] = useState<TeacherCloudSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Interactive UI states (strictly temporary in-memory)
  const [drilldown, setDrilldown] = useState<{ title: string; rows: TeacherEnrichedRow[] } | null>(null);
  const [profileRowId, setProfileRowId] = useState<string | null>(null);
  const [customizeTarget, setCustomizeTarget] = useState<TeacherEnrichedRow | null>(null);

  // Manage Teachers filters & views
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [entryFilter, setEntryFilter] = useState('ALL');
  const [viewMode, setViewMode] = useState<'table' | 'grid' | 'photo'>('table');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Inventory adjustment form
  const [invSessionKey, setInvSessionKey] = useState('lunch');
  const [invTxType, setInvTxType] = useState<TeacherInventoryTxType>('ADDITIONAL');
  const [invQty, setInvQty] = useState<number>(0);
  const [invReason, setInvReason] = useState('');

  // Custom meal session form
  const [newSessionKey, setNewSessionKey] = useState('');
  const [newSessionLabel, setNewSessionLabel] = useState('');

  // Live Activity filter
  const [activityFilter, setActivityFilter] = useState<'ALL' | 'SUCCESS' | 'FAILED'>('ALL');

  // Settings local editors
  const [newCategory, setNewCategory] = useState('');
  const [newDesignation, setNewDesignation] = useState('');

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setNotice({ type, message });
    window.setTimeout(() => setNotice((prev) => (prev?.message === message ? null : prev)), 4500);
  }, []);

  const refresh = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setIsOnline(false);
      setError('INTERNET_CONNECTION_REQUIRED: Active internet connection is required to load cloud data.');
      setLoading(false);
      return;
    }
    setIsOnline(true);
    setLoading(true);
    try {
      const data = await TeacherService.fetchSnapshot();
      setSnapshot(data);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Unable to connect to Supabase cloud database.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const unsub = TeacherService.subscribeRealtime(() => {
      refresh();
    });

    const onOnline = () => {
      setIsOnline(true);
      refresh();
    };
    const onOffline = () => {
      setIsOnline(false);
      setError('INTERNET_CONNECTION_REQUIRED: Connection lost. Modifications and scans are disabled.');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      unsub();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refresh]);

  const rows = snapshot?.rows || [];
  const deletedRows = snapshot?.deletedRows || [];
  const sessions = snapshot?.sessions || [];
  const enabledSessions = useMemo(() => sessions.filter((s) => s.isEnabled), [sessions]);
  const templates = snapshot?.templates || [];
  const settings = snapshot?.settings || DEFAULT_TEACHER_SETTINGS;
  const inventorySummaries = snapshot?.inventorySummaries || [];
  const scanLogs = snapshot?.scanLogs || [];
  const auditLogs = snapshot?.auditLogs || [];

  const profileRow = useMemo(
    () => [...rows, ...deletedRows].find((r) => r.teacher.id === profileRowId) || null,
    [rows, deletedRows, profileRowId]
  );

  // Overview KPIs
  const kpis = useMemo(() => {
    const active = rows.filter((r) => r.pass?.status === 'ACTIVE');
    const inactive = rows.filter((r) => r.pass?.status === 'INACTIVE');
    const draft = rows.filter((r) => r.pass?.status === 'DRAFT');
    const pending = rows.filter((r) => r.pass?.status === 'PENDING_APPROVAL');
    const missingPhotos = rows.filter((r) => !r.teacher.currentPhotoPath);
    const reissued = rows.filter((r) => Boolean(r.pass?.replacedPassId));
    const checkedIn = active.filter((r) => Boolean(r.attendance));
    const notCheckedIn = active.filter((r) => !r.attendance);
    const pct = active.length > 0 ? Math.round((checkedIn.length / active.length) * 100) : 0;

    return { active, inactive, draft, pending, missingPhotos, reissued, checkedIn, notCheckedIn, pct };
  }, [rows]);

  // Filtered Manage Teachers list
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (q) {
        const hay = `${r.teacher.fullName} ${r.pass?.passId || ''} ${r.teacher.teacherCode} ${r.teacher.designation || ''} ${r.teacher.department || ''} ${r.teacher.mobileNumber || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== 'ALL' && r.pass?.status !== statusFilter) return false;
      if (entryFilter === 'CHECKED_IN' && !r.attendance) return false;
      if (entryFilter === 'NOT_CHECKED_IN' && r.attendance) return false;
      return true;
    });
  }, [rows, search, statusFilter, entryFilter]);

  const toggleSelect = (id: string) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleBulkStatus = async (status: 'ACTIVE' | 'INACTIVE') => {
    if (!isOnline || selectedIds.length === 0) return;
    const targets = rows.filter((r) => selectedIds.includes(r.teacher.id) && r.pass);
    for (const r of targets) {
      await TeacherService.updatePassStatus(r.pass!.id, r.teacher.id, r.pass!.passId, status, actorId, actorName, `Bulk set ${status}`);
    }
    setSelectedIds([]);
    await refresh();
    notify('success', `Updated ${targets.length} pass(es) to ${status}.`);
  };

  const handleRecordInventory = async () => {
    if (!isOnline) {
      notify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    if (!invReason.trim()) {
      notify('error', 'Please enter a reason for this stock transaction.');
      return;
    }
    const isOut = invTxType === 'WASTAGE' || invTxType === 'TRANSFER_OUT' || invTxType === 'OTHER_DISTRIBUTION';
    const signedQty = isOut ? -Math.abs(invQty) : invTxType === 'ADJUSTMENT' ? invQty : Math.abs(invQty);
    try {
      await TeacherService.recordInventoryTx({
        sessionKey: invSessionKey,
        txType: invTxType,
        quantity: signedQty,
        reason: invReason,
        actorId,
        actorName,
      });
      setInvQty(0);
      setInvReason('');
      await refresh();
      notify('success', 'Inventory transaction saved to cloud ledger.');
    } catch (e: any) {
      notify('error', e?.message || 'Failed to record inventory.');
    }
  };

  const renderCard = (label: string, value: string | number, tone: 'amber' | 'emerald' | 'rose' | 'slate' | 'sky', onClick?: () => void) => {
    const toneMap = {
      amber: 'border-amber-200 bg-amber-50/70 text-amber-900',
      emerald: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
      rose: 'border-rose-200 bg-rose-50/70 text-rose-900',
      slate: 'border-slate-200 bg-slate-50 text-slate-800',
      sky: 'border-sky-200 bg-sky-50/70 text-sky-900',
    };
    return (
      <button
        key={label}
        type="button"
        onClick={onClick}
        className={`text-left rounded-2xl border p-4 transition-all hover:shadow-md cursor-pointer ${toneMap[tone]}`}
      >
        <div className="text-[11px] font-bold uppercase tracking-wide opacity-80">{label}</div>
        <div className="text-2xl font-black mt-1 tabular-nums">{value}</div>
      </button>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-amber-950 via-slate-900 to-amber-900 text-white p-5 sm:p-6 shadow-lg border border-amber-500/30">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-400/50 flex items-center justify-center shrink-0">
              <GraduationCap className="w-6 h-6 text-amber-300" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg sm:text-xl font-black">Teacher’s Guest Pass & Meals</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-950 uppercase">
                  Cloud-Only • Live
                </span>
              </div>
              <p className="text-xs text-amber-100/90 mt-0.5">
                Teacher ID Cards & Passes Management System • Police Lines School & College, Faridpur – Grand Reunion 2027
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-bold ${
                isOnline ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/40' : 'bg-rose-500/30 text-rose-100 border border-rose-400'
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {isOnline ? 'Cloud Live' : 'Offline — Read Disabled'}
            </span>
            {snapshot?.fetchedAt && (
              <span className="px-3 py-1.5 rounded-full bg-white/10 text-slate-200 font-medium">
                Updated: {formatDhakaDateTime(snapshot.fetchedAt)}
              </span>
            )}
            <button
              type="button"
              onClick={refresh}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Offline / Error / Notice Banners */}
      {!isOnline && (
        <div className="p-4 rounded-2xl bg-rose-50 border-2 border-rose-400 text-rose-900 text-xs font-bold flex items-center gap-2">
          <WifiOff className="w-5 h-5 shrink-0" />
          INTERNET CONNECTION REQUIRED — All scan approvals, pass generation, and database edits are disabled until reconnected. No data is queued locally.
        </div>
      )}
      {error && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
          <div>
            <div>{error}</div>
            <div className="text-[11px] text-amber-800 mt-1">
              Ensure migration <code className="font-mono bg-amber-100 px-1 rounded">20270611000000_teacher_id_cards_and_passes_system.sql</code> has been applied in Supabase.
            </div>
          </div>
        </div>
      )}
      {notice && (
        <div
          className={`p-3.5 rounded-2xl text-xs font-bold border flex items-center justify-between ${
            notice.type === 'success' ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <span>{notice.message}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
      )}

      {/* 13-Section Module Navigation */}
      <div className="bg-white rounded-2xl border border-slate-200 p-2 shadow-xs overflow-x-auto">
        <div className="flex gap-1.5 min-w-max">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-amber-50 hover:text-amber-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 1: OVERVIEW DASHBOARD */}
      {section === 'overview' && (
        <div className="space-y-6">
          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-600 mb-3">Teacher Overview</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {renderCard('Total Teachers', rows.length, 'amber', () => setDrilldown({ title: 'All Teachers', rows }))}
              {renderCard('Generated Passes', rows.filter((r) => Boolean(r.pass)).length, 'sky', () => setDrilldown({ title: 'Generated Passes', rows: rows.filter((r) => Boolean(r.pass)) }))}
              {renderCard('Active Passes', kpis.active.length, 'emerald', () => setDrilldown({ title: 'Active Passes', rows: kpis.active }))}
              {renderCard('Inactive Passes', kpis.inactive.length, 'slate', () => setDrilldown({ title: 'Inactive Passes', rows: kpis.inactive }))}
              {renderCard('Draft Passes', kpis.draft.length, 'slate', () => setDrilldown({ title: 'Draft Passes', rows: kpis.draft }))}
              {renderCard('Pending Approval', kpis.pending.length, 'amber', () => setDrilldown({ title: 'Pending Approval', rows: kpis.pending }))}
              {renderCard('Missing Photos', kpis.missingPhotos.length, 'rose', () => setDrilldown({ title: 'Missing Photographs', rows: kpis.missingPhotos }))}
              {renderCard('Deleted Passes', deletedRows.length, 'rose', () => setDrilldown({ title: 'Deleted Passes', rows: deletedRows }))}
              {renderCard('Reissued Passes', kpis.reissued.length, 'sky', () => setDrilldown({ title: 'Reissued Passes', rows: kpis.reissued }))}
            </div>
          </div>

          <div>
            <h3 className="text-xs font-black uppercase tracking-wider text-slate-600 mb-3">Attendance Overview</h3>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {renderCard('Total Eligible', kpis.active.length, 'slate', () => setDrilldown({ title: 'Eligible Teachers', rows: kpis.active }))}
              {renderCard('Total Checked In', kpis.checkedIn.length, 'emerald', () => setDrilldown({ title: 'Checked-In Teachers', rows: kpis.checkedIn }))}
              {renderCard('Not Checked In', kpis.notCheckedIn.length, 'rose', () => setDrilldown({ title: 'Not Checked In', rows: kpis.notCheckedIn }))}
              {renderCard('Attendance %', `${kpis.pct}%`, 'amber')}
            </div>
          </div>

          {enabledSessions.map((s) => {
            const eligible = rows.filter((r) => r.mealEntitlements[s.sessionKey]);
            const collected = eligible.filter((r) => Boolean(r.mealRedemptions[s.sessionKey]));
            const notCollected = eligible.filter((r) => !r.mealRedemptions[s.sessionKey]);
            const presentNotServed = eligible.filter((r) => Boolean(r.attendance) && !r.mealRedemptions[s.sessionKey]);
            const inv = inventorySummaries.find((i) => i.sessionKey === s.sessionKey);
            return (
              <div key={s.sessionKey}>
                <h3 className="text-xs font-black uppercase tracking-wider text-slate-600 mb-3">{s.displayNameEn} Overview</h3>
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  {renderCard('Total Eligible', eligible.length, 'slate', () => setDrilldown({ title: `${s.displayNameEn} Eligible`, rows: eligible }))}
                  {renderCard(`${s.displayNameEn} Collected`, collected.length, 'emerald', () => setDrilldown({ title: `${s.displayNameEn} Collected`, rows: collected }))}
                  {renderCard(`${s.displayNameEn} Not Collected`, notCollected.length, 'rose', () => setDrilldown({ title: `${s.displayNameEn} Not Collected`, rows: notCollected }))}
                  {renderCard('Present Not Served', presentNotServed.length, 'amber', () => setDrilldown({ title: `${s.displayNameEn} — Present Not Served`, rows: presentNotServed }))}
                  {renderCard('Remaining Inventory', inv?.remainingInventory ?? 0, inv?.isLowStock ? 'rose' : 'sky')}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* SECTION 2: ADD TEACHERS */}
      {section === 'add' && (
        <TeacherAddAndImport
          existingRows={rows}
          templates={templates}
          settings={settings}
          actorId={actorId}
          actorName={actorName}
          isOnline={isOnline}
          onRefresh={refresh}
          onNotify={notify}
        />
      )}

      {/* SECTION 3: MANAGE TEACHERS */}
      {section === 'manage' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, Pass ID, department, mobile..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold">
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
                <option value="DRAFT">Draft</option>
                <option value="PENDING_APPROVAL">Pending Approval</option>
                <option value="SUSPENDED">Suspended</option>
                <option value="REVOKED">Revoked</option>
              </select>
              <select value={entryFilter} onChange={(e) => setEntryFilter(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold">
                <option value="ALL">All Attendance</option>
                <option value="CHECKED_IN">Checked In</option>
                <option value="NOT_CHECKED_IN">Not Checked In</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              {(['table', 'grid', 'photo'] as const).map((vm) => (
                <button
                  key={vm}
                  type="button"
                  onClick={() => setViewMode(vm)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                    viewMode === vm ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {vm}
                </button>
              ))}
            </div>
          </div>

          {selectedIds.length > 0 && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-amber-900">{selectedIds.length} teacher(s) selected</span>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => handleBulkStatus('ACTIVE')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer">Activate Selected</button>
                <button type="button" onClick={() => handleBulkStatus('INACTIVE')} className="px-3 py-1.5 rounded-lg bg-slate-700 text-white font-bold cursor-pointer">Deactivate Selected</button>
                <button type="button" onClick={() => setSection('download')} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold cursor-pointer">Download / Print Selected</button>
                <button type="button" onClick={() => setSelectedIds([])} className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-900 font-bold cursor-pointer">Clear</button>
              </div>
            </div>
          )}

          {viewMode === 'table' ? (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600 sticky top-0">
                    <tr>
                      <th className="p-3"><input type="checkbox" checked={filteredRows.length > 0 && selectedIds.length === filteredRows.length} onChange={(e) => setSelectedIds(e.target.checked ? filteredRows.map((r) => r.teacher.id) : [])} /></th>
                      <th className="p-3">Photo</th>
                      <th className="p-3">Teacher Name</th>
                      <th className="p-3">Pass ID</th>
                      <th className="p-3">Designation</th>
                      <th className="p-3">Pass Status</th>
                      <th className="p-3">Entry Status</th>
                      {enabledSessions.map((s) => <th key={s.sessionKey} className="p-3">{s.displayNameEn}</th>)}
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.length === 0 ? (
                      <tr><td colSpan={8 + enabledSessions.length} className="p-10 text-center text-slate-400">No teachers found. Add or import teachers to get started.</td></tr>
                    ) : (
                      filteredRows.map((r) => (
                        <tr key={r.teacher.id} className="hover:bg-amber-50/30">
                          <td className="p-3"><input type="checkbox" checked={selectedIds.includes(r.teacher.id)} onChange={() => toggleSelect(r.teacher.id)} /></td>
                          <td className="p-3">
                            <button type="button" onClick={() => setProfileRowId(r.teacher.id)} className="w-9 h-9 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center cursor-pointer">
                              {r.teacher.signedPhotoUrl ? <img src={r.teacher.signedPhotoUrl} alt="" className="w-full h-full object-cover" /> : <User className="w-4 h-4 text-slate-400" />}
                            </button>
                          </td>
                          <td className="p-3">
                            <button type="button" onClick={() => setProfileRowId(r.teacher.id)} className="font-bold text-slate-900 hover:text-amber-700 text-left cursor-pointer">
                              {r.teacher.fullName}
                            </button>
                            <div className="text-[11px] text-slate-500">{r.teacher.department || r.teacher.category || ''}</div>
                          </td>
                          <td className="p-3 font-mono font-bold text-amber-800">{r.pass?.passId || '—'}</td>
                          <td className="p-3">{r.teacher.designation || '—'}</td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                              r.pass?.status === 'ACTIVE' || r.pass?.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800'
                              : r.pass?.status === 'PENDING_APPROVAL' || r.pass?.status === 'DRAFT' ? 'bg-amber-100 text-amber-800'
                              : r.pass?.status === 'REVOKED' || r.pass?.status === 'SUSPENDED' ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-600'
                            }`}>{r.pass?.status || 'NONE'}</span>
                          </td>
                          <td className="p-3">
                            {r.attendance ? (
                              <div>
                                <span className="inline-flex items-center gap-1 text-emerald-700 font-bold"><CheckCircle2 className="w-3.5 h-3.5" /> Checked In</span>
                                <div className="text-[10px] text-slate-400">{formatDhakaDateTime(r.attendance.checkedInAt)}</div>
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-rose-600 font-bold"><XCircle className="w-3.5 h-3.5" /> Not Checked In</span>
                            )}
                          </td>
                          {enabledSessions.map((s) => {
                            const elig = r.mealEntitlements[s.sessionKey];
                            const red = r.mealRedemptions[s.sessionKey];
                            return (
                              <td key={s.sessionKey} className="p-3">
                                {!elig ? (
                                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">N/A</span>
                                ) : red ? (
                                  <div>
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">Collected</span>
                                    <div className="text-[10px] text-slate-400">{formatDhakaDateTime(red.collectedAt)}</div>
                                  </div>
                                ) : r.attendance ? (
                                  <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">Present • Pending</span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-bold">Not Collected</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="p-3 text-right">
                            <button
                              type="button"
                              onClick={() => setProfileRowId(r.teacher.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" /> View
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className={`grid gap-4 ${viewMode === 'photo' ? 'grid-cols-2 sm:grid-cols-4 lg:grid-cols-6' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'}`}>
              {filteredRows.map((r) => (
                <button
                  key={r.teacher.id}
                  type="button"
                  onClick={() => setProfileRowId(r.teacher.id)}
                  className="bg-white rounded-2xl border border-slate-200 p-4 text-left hover:shadow-md transition-all cursor-pointer space-y-2"
                >
                  <div className="w-full h-36 rounded-xl bg-slate-100 overflow-hidden flex items-center justify-center">
                    {r.teacher.signedPhotoUrl ? <img src={r.teacher.signedPhotoUrl} alt="" className="w-full h-full object-cover" /> : <User className="w-10 h-10 text-slate-300" />}
                  </div>
                  <div className="font-bold text-slate-900 text-sm truncate">{r.teacher.fullName}</div>
                  <div className="text-[11px] font-mono text-amber-700 font-bold">{r.pass?.passId}</div>
                  {viewMode === 'grid' && (
                    <div className="text-xs text-slate-500">{r.teacher.designation || 'Faculty'} • {r.attendance ? 'Checked In' : 'Not Checked In'}</div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 4: ID CARD DESIGNER */}
      {section === 'designer' && (
        <TeacherCardDesigner
          templates={templates}
          rows={rows}
          customizeTarget={customizeTarget}
          actorId={actorId}
          actorName={actorName}
          isOnline={isOnline}
          onClearTarget={() => setCustomizeTarget(null)}
          onRefresh={refresh}
          onNotify={notify}
        />
      )}

      {/* SECTION 5: ATTENDANCE TRACKING */}
      {section === 'attendance' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
            <h3 className="text-sm font-black text-emerald-800">Checked-In Teachers ({kpis.checkedIn.length})</h3>
            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
              {kpis.checkedIn.map((r) => (
                <button key={r.teacher.id} type="button" onClick={() => setProfileRowId(r.teacher.id)} className="w-full py-2.5 flex justify-between items-center text-xs text-left hover:bg-emerald-50/50 px-2 rounded-lg cursor-pointer">
                  <div>
                    <div className="font-bold text-slate-900">{r.teacher.fullName}</div>
                    <div className="text-[11px] font-mono text-slate-500">{r.pass?.passId} • {r.attendance?.gateId}</div>
                  </div>
                  <div className="text-[11px] text-emerald-700 font-semibold">{formatDhakaDateTime(r.attendance?.checkedInAt)}</div>
                </button>
              ))}
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
            <h3 className="text-sm font-black text-rose-700">Not Checked In ({kpis.notCheckedIn.length})</h3>
            <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
              {kpis.notCheckedIn.map((r) => (
                <button key={r.teacher.id} type="button" onClick={() => setProfileRowId(r.teacher.id)} className="w-full py-2.5 flex justify-between items-center text-xs text-left hover:bg-rose-50/50 px-2 rounded-lg cursor-pointer">
                  <div>
                    <div className="font-bold text-slate-900">{r.teacher.fullName}</div>
                    <div className="text-[11px] font-mono text-slate-500">{r.pass?.passId}</div>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[10px]">Pending Entry</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 6: MEAL MANAGEMENT */}
      {section === 'meals' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {sessions.map((s) => (
              <div key={s.sessionKey} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="font-black text-sm text-slate-900">{s.displayNameEn}</h4>
                    <span className="text-slate-500">{s.displayNameBn}</span>
                  </div>
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={async () => {
                      await TeacherService.saveMealSession({ ...s, isEnabled: !s.isEnabled }, actorName);
                      await refresh();
                      notify('success', `${s.displayNameEn} ${s.isEnabled ? 'disabled' : 'enabled'}.`);
                    }}
                    className={`px-3 py-1 rounded-full font-bold cursor-pointer ${s.isEnabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}
                  >
                    {s.isEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-[10px] font-bold text-slate-500">Start Time</span>
                    <div className="font-mono font-bold">{s.startTime || '—'}</div>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-500">End Time</span>
                    <div className="font-mono font-bold">{s.endTime || '—'}</div>
                  </div>
                </div>
                <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={s.requireEntryBeforeMeal}
                    onChange={async (e) => {
                      await TeacherService.saveMealSession({ ...s, requireEntryBeforeMeal: e.target.checked }, actorName);
                      await refresh();
                    }}
                  />
                  Require Entry Check-In Before Meal
                </label>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-end gap-3 text-xs">
            <div>
              <label className="font-bold text-slate-600 block mb-1">Custom Session Key</label>
              <input value={newSessionKey} onChange={(e) => setNewSessionKey(e.target.value)} placeholder="e.g. evening_snacks" className="px-3 py-2 border border-slate-300 rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Display Label</label>
              <input value={newSessionLabel} onChange={(e) => setNewSessionLabel(e.target.value)} placeholder="e.g. Evening Snacks" className="px-3 py-2 border border-slate-300 rounded-xl" />
            </div>
            <button
              type="button"
              disabled={!isOnline || !newSessionKey.trim() || !newSessionLabel.trim()}
              onClick={async () => {
                await TeacherService.saveMealSession({
                  sessionKey: newSessionKey,
                  displayNameEn: newSessionLabel,
                  displayNameBn: newSessionLabel,
                  isEnabled: true,
                  isCustom: true,
                  defaultEligible: true,
                }, actorName);
                setNewSessionKey('');
                setNewSessionLabel('');
                await refresh();
                notify('success', 'Custom meal session added.');
              }}
              className="px-4 py-2 rounded-xl bg-amber-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" /> Add Meal Session
            </button>
          </div>
        </div>
      )}

      {/* SECTION 7: FOOD INVENTORY */}
      {section === 'inventory' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {inventorySummaries.map((inv) => (
              <div key={inv.sessionKey} className={`bg-white rounded-2xl border p-4 shadow-xs space-y-2 text-xs ${inv.isLowStock ? 'border-rose-400 ring-1 ring-rose-200' : 'border-slate-200'}`}>
                <div className="flex items-center justify-between">
                  <h4 className="font-black text-sm text-slate-900">{inv.displayNameEn}</h4>
                  {inv.isLowStock && <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 font-bold text-[10px]">LOW STOCK</span>}
                </div>
                <div className="text-2xl font-black text-amber-700">{inv.remainingInventory} remaining</div>
                <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600">
                  <span>Opening: <strong>{inv.openingStock}</strong></span>
                  <span>Additional: <strong>{inv.additionalStock}</strong></span>
                  <span>Distributed: <strong>{inv.distributed}</strong></span>
                  <span>Wastage: <strong>{inv.wastage}</strong></span>
                  <span>Eligible Left: <strong>{inv.eligibleRemaining}</strong></span>
                  <span>Surplus/Short: <strong className={inv.shortageOrSurplus < 0 ? 'text-rose-600' : 'text-emerald-700'}>{inv.shortageOrSurplus}</strong></span>
                </div>
              </div>
            ))}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs grid grid-cols-1 sm:grid-cols-5 gap-3 items-end text-xs">
            <div>
              <label className="font-bold text-slate-600 block mb-1">Meal Session</label>
              <select value={invSessionKey} onChange={(e) => setInvSessionKey(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl">
                {sessions.map((s) => <option key={s.sessionKey} value={s.sessionKey}>{s.displayNameEn}</option>)}
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Transaction Type</label>
              <select value={invTxType} onChange={(e) => setInvTxType(e.target.value as any)} className="w-full px-3 py-2 border border-slate-300 rounded-xl">
                <option value="OPENING">Opening Stock (+)</option>
                <option value="ADDITIONAL">Additional Received (+)</option>
                <option value="TRANSFER_IN">Transfer In (+)</option>
                <option value="TRANSFER_OUT">Transfer Out (-)</option>
                <option value="WASTAGE">Damaged / Wasted (-)</option>
                <option value="OTHER_DISTRIBUTION">Other Distribution (-)</option>
                <option value="ADJUSTMENT">Signed Adjustment (+/-)</option>
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Quantity</label>
              <input type="number" value={invQty} onChange={(e) => setInvQty(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Reason *</label>
              <input value={invReason} onChange={(e) => setInvReason(e.target.value)} placeholder="Mandatory reason..." className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
            </div>
            <button type="button" disabled={!isOnline} onClick={handleRecordInventory} className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50">
              Record Transaction
            </button>
          </div>
        </div>
      )}

      {/* SECTION 8: LIVE ACTIVITY */}
      {section === 'activity' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900">Real-Time Activity Feed</h3>
            <div className="flex gap-1.5 text-xs">
              {(['ALL', 'SUCCESS', 'FAILED'] as const).map((f) => (
                <button key={f} type="button" onClick={() => setActivityFilter(f)} className={`px-3 py-1 rounded-lg font-bold cursor-pointer ${activityFilter === f ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{f}</button>
              ))}
            </div>
          </div>
          <div className="divide-y divide-slate-100 max-h-[500px] overflow-y-auto">
            {scanLogs
              .filter((l) => activityFilter === 'ALL' || (activityFilter === 'SUCCESS' ? l.isSuccess : !l.isSuccess))
              .map((l) => (
                <div key={l.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-3">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${l.isSuccess ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    <div>
                      <div className="font-bold text-slate-900">{l.activityType.replace(/_/g, ' ')} — {l.message || l.resultCode}</div>
                      <div className="text-[11px] text-slate-500">
                        Pass: <span className="font-mono font-bold">{l.passId || '—'}</span> • {l.gateOrCounter || 'System'} • {l.operatorName || 'System'}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-400 whitespace-nowrap">{formatDhakaDateTime(l.createdAt)}</div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* SECTION 9: REPORTS & ANALYTICS */}
      {section === 'reports' && (
        <TeacherReportsAndExport
          rows={rows}
          deletedRows={deletedRows}
          sessions={sessions}
          inventorySummaries={inventorySummaries}
          scanLogs={scanLogs}
          auditLogs={auditLogs}
        />
      )}

      {/* SECTION 10: DOWNLOAD & PRINT */}
      {section === 'download' && (
        <TeacherDownloadPrint
          rows={rows}
          selectedIds={selectedIds}
          templates={templates}
          onNotify={notify}
        />
      )}

      {/* SECTION 11: DELETED PASSES */}
      {section === 'deleted' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="p-4 border-b border-slate-100 text-xs text-slate-600">
            Restoring a record moves the teacher back to the active directory with the pass set to <strong>INACTIVE</strong> so revoked QR credentials are never silently reactivated.
          </div>
          <div className="divide-y divide-slate-100">
            {deletedRows.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-400">Recycle Bin is empty.</div>
            ) : (
              deletedRows.map((r) => (
                <div key={r.teacher.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-bold text-slate-900">{r.teacher.fullName} ({r.pass?.passId})</div>
                    <div className="text-slate-500">Deleted by {r.teacher.deletedBy || 'Admin'} • {formatDhakaDateTime(r.teacher.deletedAt)} • Reason: {r.teacher.deletionReason || '—'}</div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={async () => {
                        await TeacherService.restoreTeacher(r.teacher.id, 'Restored by Super Admin', actorId, actorName);
                        await refresh();
                        notify('success', 'Teacher restored (pass kept INACTIVE for safety).');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restore Record
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SECTION 12: ACTIVITY & AUDIT LOGS */}
      {section === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 sticky top-0 text-[11px] uppercase text-slate-600">
                <tr>
                  <th className="p-3">Time (Asia/Dhaka)</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Pass ID</th>
                  <th className="p-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="p-3 whitespace-nowrap">{formatDhakaDateTime(a.createdAt)}</td>
                    <td className="p-3 font-bold text-slate-800">{a.actionType}</td>
                    <td className="p-3">{a.actorName}</td>
                    <td className="p-3 font-mono">{a.passId || '—'}</td>
                    <td className="p-3 text-slate-600">{a.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SECTION 13: SETTINGS */}
      {section === 'settings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 text-xs">
            <h3 className="text-sm font-black text-slate-900">Workflow & Cloud Settings</h3>
            <label className="flex items-center justify-between p-3 rounded-xl border border-slate-200 cursor-pointer">
              <div>
                <div className="font-bold text-slate-800">Optional Approval Workflow</div>
                <div className="text-[11px] text-slate-500">When enabled, new passes start as Pending Approval instead of Active.</div>
              </div>
              <input
                type="checkbox"
                checked={settings.approval_mode_enabled}
                onChange={async (e) => {
                  await TeacherService.saveSetting('approval_mode_enabled', e.target.checked, actorId, actorName);
                  await refresh();
                  notify('success', 'Approval workflow setting saved.');
                }}
              />
            </label>
            <div className="p-3 rounded-xl border border-slate-200 space-y-1.5">
              <div className="font-bold text-slate-800">Inventory Mode</div>
              <select
                value={settings.inventory_mode}
                onChange={async (e) => {
                  await TeacherService.saveSetting('inventory_mode', e.target.value, actorId, actorName);
                  await refresh();
                  notify('success', 'Inventory mode saved.');
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-xl font-semibold"
              >
                <option value="independent">Independent Teacher Inventory</option>
                <option value="shared">Unified Shared Event Ledger</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4 text-xs">
            <h3 className="text-sm font-black text-slate-900">Custom Categories & Designations</h3>
            <div className="flex gap-2">
              <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="Add category..." className="flex-1 px-3 py-2 border border-slate-300 rounded-xl" />
              <button
                type="button"
                onClick={async () => {
                  if (!newCategory.trim()) return;
                  await TeacherService.saveSetting('categories', Array.from(new Set([...settings.categories, newCategory.trim()])), actorId, actorName);
                  setNewCategory('');
                  await refresh();
                }}
                className="px-4 py-2 rounded-xl bg-amber-600 text-white font-bold cursor-pointer"
              >
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {settings.categories.map((c) => <span key={c} className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">{c}</span>)}
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-100">
              <input value={newDesignation} onChange={(e) => setNewDesignation(e.target.value)} placeholder="Add designation..." className="flex-1 px-3 py-2 border border-slate-300 rounded-xl" />
              <button
                type="button"
                onClick={async () => {
                  if (!newDesignation.trim()) return;
                  await TeacherService.saveSetting('designations', Array.from(new Set([...settings.designations, newDesignation.trim()])), actorId, actorName);
                  setNewDesignation('');
                  await refresh();
                }}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {settings.designations.map((d) => <span key={d} className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-900 border border-amber-200 font-semibold">{d}</span>)}
            </div>
          </div>
        </div>
      )}

      {/* Drilldown Popup for Interactive Summary Cards */}
      {drilldown && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[82vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900">{drilldown.title} ({drilldown.rows.length})</h3>
              <button type="button" onClick={() => setDrilldown(null)} className="p-1 rounded-lg hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {drilldown.rows.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-400">No matching teachers.</div>
              ) : (
                drilldown.rows.map((r) => (
                  <button
                    key={r.teacher.id}
                    type="button"
                    onClick={() => {
                      setDrilldown(null);
                      setProfileRowId(r.teacher.id);
                    }}
                    className="w-full px-5 py-3 flex items-center justify-between text-left hover:bg-amber-50/50 cursor-pointer text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900">{r.teacher.fullName}</div>
                      <div className="text-slate-500">{r.teacher.designation || 'Faculty'} • {r.pass?.passId || 'No Pass'}</div>
                    </div>
                    <span className="font-mono font-bold text-amber-700">{r.attendance ? 'Checked In' : 'Not Checked In'}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Teacher Detailed Profile Side Drawer */}
      {profileRow && (
        <TeacherProfileDrawer
          row={profileRow}
          templates={templates}
          sessions={sessions}
          scanLogs={scanLogs}
          auditLogs={auditLogs}
          actorId={actorId}
          actorName={actorName}
          isOnline={isOnline}
          onClose={() => setProfileRowId(null)}
          onRefresh={refresh}
          onOpenCustomize={(r) => {
            setProfileRowId(null);
            setCustomizeTarget(r);
            setSection('designer');
          }}
          onNotify={notify}
        />
      )}
    </div>
  );
};
