import React, { useMemo, useState } from 'react';
import {
  Database,
  Calendar,
  RefreshCw,
  Download,
  Users,
  CheckCircle2,
  Clock,
  Search,
  RotateCcw,
  DoorOpen,
  Utensils,
  Camera,
  Edit2,
  Trash2,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
} from 'lucide-react';
import {
  TeacherEnrichedRow,
  TeacherInventorySummary,
  TeacherMealSession,
} from '../../../types/teacher';
import { TeacherService, formatDhakaDateTime } from '../../../services/teacherService';
import { triggerCsvTextDownload, triggerExcelDownload } from '../../../utils/cardSerial';

interface TeacherOverviewPortalProps {
  rows: TeacherEnrichedRow[];
  deletedRows: TeacherEnrichedRow[];
  sessions: TeacherMealSession[];
  inventorySummaries: TeacherInventorySummary[];
  loading: boolean;
  isOnline: boolean;
  actorId: string;
  actorName: string;
  onRefresh: () => Promise<void> | void;
  onViewTeacher: (row: TeacherEnrichedRow) => void;
  onCustomizeTeacher: (row: TeacherEnrichedRow) => void;
  onRestoreTeacher?: (row: TeacherEnrichedRow) => Promise<void> | void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

type SubView = 'all' | 'active' | 'checked_in' | 'pending' | 'deleted';

const PAGE_SIZE = 25;

function getSessionShortLabel(sessionKey: string, fallback: string): { code: string; bn: string } {
  const k = sessionKey.toLowerCase();
  if (k === 'breakfast' || k.startsWith('break')) return { code: 'B', bn: 'সকাল' };
  if (k === 'lunch') return { code: 'L', bn: 'দুপুর' };
  if (k === 'dinner') return { code: 'D', bn: 'রাত' };
  if (k.includes('snack')) return { code: 'S', bn: 'নাস্তা' };
  return { code: (fallback || sessionKey).charAt(0).toUpperCase(), bn: fallback || sessionKey };
}

function getMealBadge(rows: TeacherEnrichedRow[], sessionKey: string): number {
  return rows.filter((r) => Boolean(r.mealRedemptions[sessionKey])).length;
}

export const TeacherOverviewPortal: React.FC<TeacherOverviewPortalProps> = ({
  rows,
  deletedRows,
  sessions,
  inventorySummaries,
  loading,
  isOnline,
  actorId,
  actorName,
  onRefresh,
  onViewTeacher,
  onCustomizeTeacher,
  onRestoreTeacher,
  onNotify,
}) => {
  const [subView, setSubView] = useState<SubView>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [gateFilter, setGateFilter] = useState<'all' | 'entry' | 'not_entered'>('all');
  const [foodFilter, setFoodFilter] = useState('all');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'has_photo' | 'missing'>('all');
  const [sortBy, setSortBy] = useState<'default' | 'name_asc' | 'pass_asc' | 'pass_desc'>('default');
  const [page, setPage] = useState(1);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const enabledSessions = useMemo(
    () => sessions.filter((s) => s.isEnabled),
    [sessions]
  );

  // Use B / L / D ordering if present, followed by any custom sessions
  const displaySessions = useMemo(() => {
    const order = ['breakfast', 'lunch', 'dinner'];
    return [...enabledSessions].sort((a, b) => {
      const ia = order.indexOf(a.sessionKey.toLowerCase());
      const ib = order.indexOf(b.sessionKey.toLowerCase());
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.sortOrder - b.sortOrder;
    });
  }, [enabledSessions]);

  const activeRows = useMemo(
    () => rows.filter((r) => r.pass?.status === 'ACTIVE' || r.pass?.status === 'APPROVED'),
    [rows]
  );
  const checkedInRows = useMemo(() => rows.filter((r) => Boolean(r.attendance)), [rows]);
  const pendingRows = useMemo(
    () =>
      rows.filter(
        (r) => r.pass?.status === 'PENDING_APPROVAL' || r.pass?.status === 'DRAFT'
      ),
    [rows]
  );
  const missingPhotoRows = useMemo(
    () => rows.filter((r) => !r.teacher.currentPhotoPath),
    [rows]
  );

  const attendancePct = useMemo(() => {
    const denom = activeRows.length || rows.length;
    if (!denom) return 0;
    return Math.round((checkedInRows.length / denom) * 100);
  }, [activeRows.length, rows.length, checkedInRows.length]);

  const totalMealsServed = useMemo(() => {
    return displaySessions.reduce((sum, s) => sum + getMealBadge(rows, s.sessionKey), 0);
  }, [rows, displaySessions]);

  const mealBreakdownLabel = useMemo(() => {
    if (displaySessions.length === 0) return 'No active meal sessions';
    return displaySessions
      .map((s) => {
        const short = getSessionShortLabel(s.sessionKey, s.displayNameEn);
        return `${short.code}: ${getMealBadge(rows, s.sessionKey)}`;
      })
      .join(' · ');
  }, [rows, displaySessions]);

  const totalRemainingInventory = useMemo(
    () => inventorySummaries.reduce((sum, inv) => sum + (inv.remainingInventory || 0), 0),
    [inventorySummaries]
  );

  const uniqueCategories = useMemo(
    () =>
      Array.from(
        new Set(rows.map((r) => r.teacher.category).filter((v): v is string => Boolean(v)))
      ).sort(),
    [rows]
  );

  const uniqueDepartments = useMemo(
    () =>
      Array.from(
        new Set(rows.map((r) => r.teacher.department).filter((v): v is string => Boolean(v)))
      ).sort(),
    [rows]
  );

  // Base dataset according to top sub-view tab
  const baseRows = useMemo(() => {
    if (subView === 'active') return activeRows;
    if (subView === 'checked_in') return checkedInRows;
    if (subView === 'pending') return pendingRows;
    if (subView === 'deleted') return deletedRows;
    return rows;
  }, [subView, rows, activeRows, checkedInRows, pendingRows, deletedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = baseRows.filter((r) => {
      if (q) {
        const hay = `${r.teacher.fullName} ${r.pass?.passId || ''} ${r.teacher.teacherCode} ${
          r.teacher.mobileNumber || ''
        } ${r.teacher.designation || ''} ${r.teacher.department || ''} ${
          r.teacher.category || ''
        }`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      if (categoryFilter !== 'all' && (r.teacher.category || '') !== categoryFilter) {
        return false;
      }

      if (statusFilter !== 'all' && (r.pass?.status || 'NONE') !== statusFilter) {
        return false;
      }

      if (gateFilter === 'entry' && !r.attendance) return false;
      if (gateFilter === 'not_entered' && r.attendance) return false;

      if (departmentFilter !== 'all' && (r.teacher.department || '') !== departmentFilter) {
        return false;
      }

      if (photoFilter === 'has_photo' && !r.teacher.currentPhotoPath) return false;
      if (photoFilter === 'missing' && r.teacher.currentPhotoPath) return false;

      if (foodFilter !== 'all') {
        const eligibleKeys = displaySessions
          .map((s) => s.sessionKey)
          .filter((k) => Boolean(r.mealEntitlements[k]));
        const takenCount = eligibleKeys.filter((k) => Boolean(r.mealRedemptions[k])).length;

        if (foodFilter === 'all_taken') {
          if (eligibleKeys.length === 0 || takenCount !== eligibleKeys.length) return false;
        } else if (foodFilter === 'any_taken') {
          if (takenCount === 0) return false;
        } else if (foodFilter === 'none_taken') {
          if (takenCount > 0) return false;
        } else if (foodFilter.endsWith('_taken')) {
          const key = foodFilter.replace(/_taken$/, '');
          if (!r.mealRedemptions[key]) return false;
        } else if (foodFilter.endsWith('_pending')) {
          const key = foodFilter.replace(/_pending$/, '');
          if (!r.mealEntitlements[key] || r.mealRedemptions[key]) return false;
        }
      }

      return true;
    });

    if (sortBy === 'name_asc') {
      return [...list].sort((a, b) => a.teacher.fullName.localeCompare(b.teacher.fullName));
    }
    if (sortBy === 'pass_asc') {
      return [...list].sort((a, b) =>
        (a.pass?.passId || '').localeCompare(b.pass?.passId || '')
      );
    }
    if (sortBy === 'pass_desc') {
      return [...list].sort((a, b) =>
        (b.pass?.passId || '').localeCompare(a.pass?.passId || '')
      );
    }
    return list;
  }, [
    baseRows,
    searchTerm,
    categoryFilter,
    statusFilter,
    gateFilter,
    foodFilter,
    departmentFilter,
    photoFilter,
    sortBy,
    displaySessions,
  ]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (searchTerm.trim()) n++;
    if (categoryFilter !== 'all') n++;
    if (statusFilter !== 'all') n++;
    if (gateFilter !== 'all') n++;
    if (foodFilter !== 'all') n++;
    if (departmentFilter !== 'all') n++;
    if (photoFilter !== 'all') n++;
    if (sortBy !== 'default') n++;
    return n;
  }, [
    searchTerm,
    categoryFilter,
    statusFilter,
    gateFilter,
    foodFilter,
    departmentFilter,
    photoFilter,
    sortBy,
  ]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, safePage]);

  const handleResetFilters = () => {
    setSearchTerm('');
    setCategoryFilter('all');
    setStatusFilter('all');
    setGateFilter('all');
    setFoodFilter('all');
    setDepartmentFilter('all');
    setPhotoFilter('all');
    setSortBy('default');
    setPage(1);
  };

  const buildExportRows = () =>
    filteredRows.map((r) => {
      const mealCols: Record<string, string> = {};
      displaySessions.forEach((s) => {
        const eligible = r.mealEntitlements[s.sessionKey];
        const red = r.mealRedemptions[s.sessionKey];
        mealCols[s.displayNameEn] = !eligible
          ? 'N/A'
          : red
          ? `Collected (${formatDhakaDateTime(red.collectedAt)})`
          : 'Not Collected';
      });
      return {
        'Pass ID': r.pass?.passId || '',
        'Teacher Code': r.teacher.teacherCode,
        'Full Name': r.teacher.fullName,
        Category: r.teacher.category || '',
        Designation: r.teacher.designation || '',
        Department: r.teacher.department || '',
        Mobile: r.teacher.mobileNumber || '',
        'Blood Group': r.teacher.bloodGroup || '',
        'Pass Status': r.pass?.status || 'NONE',
        'Gate Entry': r.attendance ? 'ENTRY' : 'NOT ENTERED',
        'Checked In At': r.attendance ? formatDhakaDateTime(r.attendance.checkedInAt) : '',
        ...mealCols,
      };
    });

  const handleToggleGate = async (row: TeacherEnrichedRow) => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    const code = row.pass?.passId || row.teacher.teacherCode;
    const key = `gate:${row.teacher.id}`;
    setBusyKey(key);
    try {
      if (row.attendance) {
        await TeacherService.reverseTransaction(
          'ATTENDANCE',
          row.attendance.id,
          'Toggled from Teacher Overview Portal',
          actorId,
          actorName
        );
        onNotify('success', `${row.teacher.fullName} marked as NOT ENTERED.`);
      } else {
        const res = await TeacherService.checkInTeacher({
          code,
          token: row.pass?.token,
          gateId: 'Main Gate',
          operatorId: actorId,
          operatorName: actorName,
          method: 'MANUAL',
          reason: 'Checked in from Teacher Overview Portal',
        });
        if (res && res.success === false) {
          onNotify('error', res.message || res.code || 'Unable to check in teacher.');
          return;
        }
        onNotify('success', `${row.teacher.fullName} checked in (ENTRY).`);
      }
      await onRefresh();
    } catch (e: any) {
      onNotify('error', e?.message || 'Failed to update gate attendance.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleMeal = async (row: TeacherEnrichedRow, session: TeacherMealSession) => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    const eligible = Boolean(row.mealEntitlements[session.sessionKey]);
    if (!eligible) {
      onNotify('error', `${row.teacher.fullName} is not marked eligible for ${session.displayNameEn}.`);
      return;
    }
    const existing = row.mealRedemptions[session.sessionKey];
    const key = `meal:${row.teacher.id}:${session.sessionKey}`;
    setBusyKey(key);
    try {
      if (existing) {
        await TeacherService.reverseTransaction(
          'MEAL',
          existing.id,
          `Toggled ${session.displayNameEn} from Teacher Overview Portal`,
          actorId,
          actorName
        );
        onNotify('success', `${session.displayNameEn} reset to pending for ${row.teacher.fullName}.`);
      } else {
        const res = await TeacherService.redeemMeal({
          code: row.pass?.passId || row.teacher.teacherCode,
          sessionKey: session.sessionKey,
          token: row.pass?.token,
          counterId: 'Teacher Counter',
          operatorId: actorId,
          operatorName: actorName,
          method: 'MANUAL',
          reason: `Served from Teacher Overview Portal`,
        });
        if (res && res.success === false) {
          onNotify('error', res.message || res.code || `Unable to mark ${session.displayNameEn}.`);
          return;
        }
        onNotify('success', `${session.displayNameEn} marked as taken for ${row.teacher.fullName}.`);
      }
      await onRefresh();
    } catch (e: any) {
      onNotify('error', e?.message || `Failed to update ${session.displayNameEn}.`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteTeacher = async (row: TeacherEnrichedRow) => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    const confirmed = window.confirm(
      `Move "${row.teacher.fullName}" (${row.pass?.passId || row.teacher.teacherCode}) to Deleted Passes?`
    );
    if (!confirmed) return;
    setBusyKey(`del:${row.teacher.id}`);
    try {
      await TeacherService.softDeleteTeacher(
        row.teacher.id,
        'Deleted from Teacher Overview Portal',
        actorId,
        actorName
      );
      onNotify('success', `${row.teacher.fullName} moved to Deleted Passes.`);
      await onRefresh();
    } catch (e: any) {
      onNotify('error', e?.message || 'Failed to delete teacher pass.');
    } finally {
      setBusyKey(null);
    }
  };

  const passStatusPillClass = (status?: string | null) => {
    if (status === 'ACTIVE' || status === 'APPROVED') {
      return 'bg-emerald-100 text-emerald-800';
    }
    if (status === 'PENDING_APPROVAL' || status === 'DRAFT') {
      return 'bg-amber-100 text-amber-800';
    }
    if (status === 'REVOKED' || status === 'SUSPENDED' || status === 'DELETED') {
      return 'bg-rose-100 text-rose-800';
    }
    return 'bg-slate-100 text-slate-600';
  };

  return (
    <div className="bg-white rounded-2xl p-6 border border-slate-200 shadow-xs space-y-6">
      {/* Header Bar (matching All Student Bookings & Registrations) */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-100 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-emerald-600" />
            <h2 className="text-lg font-black text-slate-900">
              Teacher’s Guest Pass & Meals
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Target Supabase Backend Tables: teachers, teacher_passes • Live Cloud Sync
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-emerald-800 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200">
            <Calendar className="w-3.5 h-3.5 text-emerald-600" />
            <span>
              Consolidated Table:{' '}
              <code className="font-mono font-bold text-[11px] text-emerald-900">
                teacher_passes
              </code>
            </span>
          </span>

          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={loading}
            className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-bold cursor-pointer transition-colors"
            title="Fetch latest teacher passes directly from Supabase"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{loading ? 'Syncing...' : 'Fetch from Supabase'}</span>
          </button>

          <button
            type="button"
            onClick={() => triggerCsvTextDownload(buildExportRows(), 'PLSCF_Teacher_Passes_2027')}
            disabled={filteredRows.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() =>
              triggerExcelDownload(
                buildExportRows(),
                'PLSCF_Teacher_Passes_2027',
                'Teacher_Passes_2027',
                ['Pass ID', 'Teacher Code', 'Mobile']
              )
            }
            disabled={filteredRows.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            title="Export Excel (.xls)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      {/* View Switcher Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-4">
        <button
          type="button"
          onClick={() => {
            setSubView('all');
            setStatusFilter('all');
            setPage(1);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            subView === 'all'
              ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>All Teachers</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              subView === 'all' ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {rows.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('active');
            setStatusFilter('all');
            setPage(1);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            subView === 'active'
              ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
              : 'bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          <span>Active Passes</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              subView === 'active'
                ? 'bg-white/20 text-white'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {activeRows.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('checked_in');
            setStatusFilter('all');
            setPage(1);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            subView === 'checked_in'
              ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
              : 'bg-white text-teal-800 border-teal-200 hover:bg-teal-50'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          <span>Checked In</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
              subView === 'checked_in'
                ? 'bg-white/20 text-white'
                : 'bg-teal-100 text-teal-800'
            }`}
          >
            {checkedInRows.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSubView('pending');
            setStatusFilter('all');
            setPage(1);
          }}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
            subView === 'pending'
              ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
              : 'bg-amber-50/70 text-amber-900 border-amber-300 hover:bg-amber-100'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Pending / Draft ({pendingRows.length})</span>
        </button>

        {deletedRows.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSubView('deleted');
              setStatusFilter('all');
              setPage(1);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
              subView === 'deleted'
                ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Deleted ({deletedRows.length})</span>
          </button>
        )}
      </div>

      {/* 5-Column Statistics Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
          <span className="text-[11px] text-slate-500 font-bold uppercase block">
            Total Teachers
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block tabular-nums">
            {rows.length}
          </span>
          <span className="text-[10px] text-emerald-600 font-medium">
            In Table: teacher_passes
          </span>
        </div>

        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
          <span className="text-[11px] text-slate-500 font-bold uppercase block">
            Active Passes
          </span>
          <span className="text-2xl font-black text-emerald-700 mt-1 block tabular-nums">
            {activeRows.length}
          </span>
          <span className="text-[10px] text-slate-400">
            Ready for Gate & Meals
          </span>
        </div>

        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
          <span className="text-[11px] text-slate-500 font-bold uppercase block">
            Checked In
          </span>
          <span className="text-2xl font-black text-teal-700 mt-1 block tabular-nums">
            {checkedInRows.length}
          </span>
          <span className="text-[10px] text-slate-400">
            Attendance Rate: {attendancePct}%
          </span>
        </div>

        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
          <span className="text-[11px] text-slate-500 font-bold uppercase block">
            Meals Served / খাবার বিতরণ
          </span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block tabular-nums">
            {totalMealsServed}
          </span>
          <span className="text-[10px] text-slate-400">{mealBreakdownLabel}</span>
        </div>

        <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
          <span className="text-[11px] text-slate-500 font-bold uppercase block">
            Remaining Meal Stock
          </span>
          <span className="text-2xl font-black text-amber-700 mt-1 block tabular-nums">
            {totalRemainingInventory}
          </span>
          <span className="text-[10px] text-slate-400">
            Missing Photos: {missingPhotoRows.length}
          </span>
        </div>
      </div>

      {/* Enhanced Search & Column Filters Toolbar */}
      <div className="space-y-2.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Search by teacher name, Pass ID, mobile..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              className="w-full pl-9 pr-4 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs font-medium text-slate-700"
          >
            <option value="all">All Teacher Categories (সকল ক্যাটাগরি)</option>
            {uniqueCategories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs font-medium text-slate-700"
          >
            <option value="all">All Pass Statuses (সকল পাস স্ট্যাটাস)</option>
            <option value="ACTIVE">ACTIVE</option>
            <option value="APPROVED">APPROVED</option>
            <option value="PENDING_APPROVAL">PENDING APPROVAL</option>
            <option value="DRAFT">DRAFT</option>
            <option value="INACTIVE">INACTIVE</option>
            <option value="SUSPENDED">SUSPENDED</option>
            <option value="REVOKED">REVOKED</option>
          </select>

          <select
            value={gateFilter}
            onChange={(e) => {
              setGateFilter(e.target.value as any);
              setPage(1);
            }}
            className={`px-3 py-2.5 rounded-xl border text-xs focus:outline-hidden font-bold shadow-2xs ${
              gateFilter === 'entry'
                ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                : gateFilter === 'not_entered'
                ? 'border-slate-400 bg-slate-100 text-slate-700'
                : 'border-slate-300 bg-white text-slate-700 focus:border-emerald-500'
            }`}
          >
            <option value="all">All Gate Statuses (সকল গেইট স্ট্যাটাস)</option>
            <option value="entry">Gate: ENTRY (উপস্থিত - সবুজ)</option>
            <option value="not_entered">Gate: NOT ENTERED (প্রবেশ করেনি)</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <select
            value={foodFilter}
            onChange={(e) => {
              setFoodFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs font-medium text-slate-700"
          >
            <option value="all">Food: All Statuses (সকল খাবার স্ট্যাটাস)</option>
            <option value="all_taken">All Meals Taken (সকল খাবার গৃহীত)</option>
            <option value="any_taken">Any Meal Taken (যে কোনো খাবার গৃহীত)</option>
            <option value="none_taken">No Meals Taken (কোনো খাবার নেয়নি)</option>
            {displaySessions.map((s) => (
              <React.Fragment key={s.sessionKey}>
                <option value={`${s.sessionKey}_taken`}>{s.displayNameEn} Taken</option>
                <option value={`${s.sessionKey}_pending`}>{s.displayNameEn} Pending</option>
              </React.Fragment>
            ))}
          </select>

          <select
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs font-medium text-slate-700"
          >
            <option value="all">All Departments (সকল বিভাগ)</option>
            {uniqueDepartments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={photoFilter}
            onChange={(e) => {
              setPhotoFilter(e.target.value as any);
              setPage(1);
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs font-medium text-slate-700"
          >
            <option value="all">Photo: All (সকল ছবি স্ট্যাটাস)</option>
            <option value="has_photo">Has Photo (ছবি আছে)</option>
            <option value="missing">Missing Photo (ছবি নেই)</option>
          </select>

          <div className="flex items-center gap-2">
            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as any);
                setPage(1);
              }}
              className="flex-1 px-2.5 py-2.5 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white shadow-2xs font-bold text-slate-700 min-w-0"
            >
              <option value="default">Sort: Latest</option>
              <option value="name_asc">Name A→Z</option>
              <option value="pass_asc">Pass ID ↑</option>
              <option value="pass_desc">Pass ID ↓</option>
            </select>

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shrink-0 border border-slate-200 shadow-2xs"
                title="Reset all filters to default"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
                <span>Reset ({activeFilterCount})</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Filter Indicator Bar */}
        <div className="flex items-center justify-between flex-wrap gap-2 pt-1 pb-1 text-xs text-slate-500">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-slate-700">
              Showing <strong className="text-slate-900 font-black">{filteredRows.length}</strong>{' '}
              of <strong className="text-slate-900 font-bold">{baseRows.length}</strong> teachers
            </span>
            {gateFilter !== 'all' && (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-bold text-slate-700 border border-slate-200">
                Gate: {gateFilter.toUpperCase()}
              </span>
            )}
            {foodFilter !== 'all' && (
              <span className="px-2 py-0.5 rounded-md bg-amber-50 text-[11px] font-bold text-amber-800 border border-amber-200">
                Food: {foodFilter}
              </span>
            )}
            {categoryFilter !== 'all' && (
              <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-[11px] font-bold text-indigo-800 border border-indigo-200">
                Category: {categoryFilter}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-[11px] font-bold">
            <span className="flex items-center gap-1 text-emerald-700">
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" />
              IN Campus: {checkedInRows.length}
            </span>
            <span className="flex items-center gap-1 text-rose-600">
              <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
              OUT: {Math.max(0, rows.length - checkedInRows.length)}
            </span>
          </div>
        </div>
      </div>

      {/* Desktop Data Table (matching All Student Bookings & Registrations) */}
      <div className="hidden sm:block overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[11px]">
              <th className="py-3 px-3">Teacher</th>
              <th className="py-3 px-3">Category & Designation</th>
              <th className="py-3 px-3">Contact</th>
              <th className="py-3 px-3">Pass Status</th>
              <th className="py-3 px-3 text-center min-w-[95px]">
                <div className="flex items-center justify-center gap-1">
                  <DoorOpen className="w-3.5 h-3.5 text-slate-500" />
                  <span>Gate</span>
                </div>
              </th>
              <th className="py-3 px-3 text-center min-w-[130px]">
                <div className="flex items-center justify-center gap-1">
                  <Utensils className="w-3.5 h-3.5 text-slate-500" />
                  <span>Food</span>
                </div>
              </th>
              <th className="py-3 px-3">Meals</th>
              <th className="py-3 px-3">Pass / Code</th>
              <th className="py-3 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {paginatedRows.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-slate-400">
                  {loading
                    ? 'Loading teachers from Supabase...'
                    : 'No teachers found matching your criteria.'}
                </td>
              </tr>
            ) : (
              paginatedRows.map((row) => {
                const isDeleted = subView === 'deleted' || row.teacher.isDeleted;
                const gateBusy = busyKey === `gate:${row.teacher.id}`;
                const eligibleSessions = displaySessions.filter((s) =>
                  Boolean(row.mealEntitlements[s.sessionKey])
                );
                const collectedCount = eligibleSessions.filter((s) =>
                  Boolean(row.mealRedemptions[s.sessionKey])
                ).length;

                return (
                  <tr key={row.teacher.id} className="hover:bg-slate-50/80 transition-colors">
                    {/* TEACHER */}
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-3">
                        <div
                          onClick={() => onViewTeacher(row)}
                          className="relative group cursor-pointer shrink-0"
                          title="Click to view teacher profile & manage photo"
                        >
                          {row.teacher.signedPhotoUrl ? (
                            <img
                              src={row.teacher.signedPhotoUrl}
                              alt={row.teacher.fullName}
                              className="w-10 h-10 rounded-xl object-cover border border-slate-200 group-hover:ring-2 group-hover:ring-emerald-500 transition-all shadow-xs"
                            />
                          ) : (
                            <div
                              aria-label={row.teacher.fullName}
                              className="w-10 h-10 rounded-xl border border-slate-200 bg-sky-50 text-sky-700 font-black text-xs flex items-center justify-center uppercase shadow-xs"
                            >
                              {(row.teacher.fullName || 'T').trim().charAt(0)}
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/40 rounded-xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-[10px]">
                            <Camera className="w-3.5 h-3.5" />
                          </div>
                        </div>
                        <div>
                          <button
                            type="button"
                            onClick={() => onViewTeacher(row)}
                            className="font-bold text-slate-900 hover:text-emerald-700 block text-left cursor-pointer"
                          >
                            {row.teacher.fullName}
                          </button>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[10px] text-emerald-700 font-bold">
                              {row.pass?.passId || row.teacher.teacherCode}
                            </span>
                            {row.pass?.replacedPassId && (
                              <span className="px-1.5 py-0.2 bg-amber-50 text-amber-900 border border-amber-300 text-[9px] font-mono font-black rounded">
                                REISSUED
                              </span>
                            )}
                            {!row.teacher.currentPhotoPath && (
                              <span className="px-1.5 py-0.2 bg-rose-50 text-rose-700 border border-rose-200 text-[9px] font-bold rounded">
                                NO PHOTO
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* CATEGORY & DESIGNATION */}
                    <td className="py-3 px-3">
                      <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-emerald-100 text-emerald-800">
                        {row.teacher.category || 'Faculty'}
                      </span>
                      <span className="block text-slate-700 font-medium mt-1">
                        {row.teacher.designation || 'Teacher'}
                      </span>
                      {row.teacher.department && (
                        <span className="block text-[10px] text-slate-400">
                          {row.teacher.department}
                        </span>
                      )}
                    </td>

                    {/* CONTACT */}
                    <td className="py-3 px-3 text-slate-600">
                      <div className="font-mono">{row.teacher.mobileNumber || '—'}</div>
                      {row.teacher.bloodGroup && (
                        <div className="text-[10px] text-rose-600 font-bold">
                          Blood: {row.teacher.bloodGroup}
                        </div>
                      )}
                    </td>

                    {/* PASS STATUS */}
                    <td className="py-3 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${passStatusPillClass(
                          row.pass?.status
                        )}`}
                      >
                        {row.pass?.status || 'NONE'}
                      </span>
                    </td>

                    {/* GATE */}
                    <td className="py-3 px-3 text-center">
                      {isDeleted ? (
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-400 text-[10px] font-bold">
                          DELETED
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={gateBusy || !isOnline}
                          onClick={() => void handleToggleGate(row)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer transition-all transform active:scale-95 shadow-xs whitespace-nowrap min-w-[78px] disabled:opacity-60 ${
                            row.attendance
                              ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-400/50'
                              : 'bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-300'
                          }`}
                          title={
                            row.attendance
                              ? `Checked In at ${formatDhakaDateTime(
                                  row.attendance.checkedInAt
                                )}. Click to reset to NOT ENTERED.`
                              : 'Not Entered. Click to record ENTRY.'
                          }
                        >
                          {gateBusy ? '...' : row.attendance ? 'ENTRY' : 'NOT ENTERED'}
                        </button>
                      )}
                      {row.attendance && (
                        <div className="text-[9px] text-slate-400 mt-1">
                          {formatDhakaDateTime(row.attendance.checkedInAt)}
                        </div>
                      )}
                    </td>

                    {/* FOOD (B / L / D Square Pills) */}
                    <td className="py-3 px-3">
                      {displaySessions.length === 0 ? (
                        <div className="text-center text-slate-400 text-[10px]">No sessions</div>
                      ) : (
                        <>
                          <div className="flex items-center justify-center gap-1.5">
                            {displaySessions.map((s) => {
                              const short = getSessionShortLabel(s.sessionKey, s.displayNameEn);
                              const eligible = Boolean(row.mealEntitlements[s.sessionKey]);
                              const taken = Boolean(row.mealRedemptions[s.sessionKey]);
                              const mBusy = busyKey === `meal:${row.teacher.id}:${s.sessionKey}`;
                              return (
                                <button
                                  key={s.sessionKey}
                                  type="button"
                                  disabled={isDeleted || mBusy || !isOnline}
                                  onClick={() => void handleToggleMeal(row, s)}
                                  className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center text-xs font-black transition-all transform active:scale-95 cursor-pointer shadow-xs disabled:opacity-50 ${
                                    !eligible
                                      ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                                      : taken
                                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white ring-2 ring-emerald-400/50'
                                      : 'bg-rose-500 hover:bg-rose-600 text-white ring-1 ring-rose-400'
                                  }`}
                                  title={`${s.displayNameEn} (${short.bn}): ${
                                    !eligible
                                      ? 'Not Eligible'
                                      : taken
                                      ? 'Taken (Green - Click to undo)'
                                      : 'Not Taken (Red - Click to mark taken)'
                                  }`}
                                >
                                  {mBusy ? '·' : short.code}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-center gap-1.5 text-[9px] text-slate-400 font-semibold mt-1">
                            {displaySessions.map((s, idx) => {
                              const short = getSessionShortLabel(s.sessionKey, s.displayNameEn);
                              return (
                                <React.Fragment key={s.sessionKey}>
                                  {idx > 0 && <span>•</span>}
                                  <span>
                                    {short.code}: {short.bn}
                                  </span>
                                </React.Fragment>
                              );
                            })}
                          </div>
                        </>
                      )}
                    </td>

                    {/* MEALS COUNT */}
                    <td className="py-3 px-3">
                      <div className="font-black text-slate-900 whitespace-nowrap tabular-nums">
                        {collectedCount}/{eligibleSessions.length}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {eligibleSessions.length === 0
                          ? 'N/A'
                          : collectedCount === eligibleSessions.length
                          ? 'All Taken'
                          : 'Pending'}
                      </div>
                    </td>

                    {/* PASS / CODE */}
                    <td className="py-3 px-3 text-[11px] text-slate-600">
                      <span className="font-mono font-bold block">
                        {row.pass?.passId || 'No Pass'}
                      </span>
                      <span className="font-mono text-[9px] text-slate-500 block">
                        {row.teacher.teacherCode}
                      </span>
                      <span className="text-[10px] text-slate-400 uppercase flex items-center gap-1">
                        <GraduationCap className="w-3 h-3" /> Guest Pass
                      </span>
                    </td>

                    {/* ACTIONS */}
                    <td className="py-3 px-3 text-right space-x-1 whitespace-nowrap">
                      {isDeleted ? (
                        onRestoreTeacher && (
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => void onRestoreTeacher(row)}
                            className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" /> Restore
                          </button>
                        )
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onViewTeacher(row)}
                            className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg text-[11px] font-bold cursor-pointer transition-colors"
                            title="View Teacher Pass & Details"
                          >
                            View Ticket
                          </button>

                          <button
                            type="button"
                            onClick={() => onViewTeacher(row)}
                            className="p-1.5 text-emerald-600 hover:text-emerald-800 rounded hover:bg-emerald-50 cursor-pointer"
                            title="Manage Teacher Photo"
                          >
                            <Camera className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => onCustomizeTeacher(row)}
                            className="p-1.5 text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                            title="Edit Teacher Info"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={busyKey === `del:${row.teacher.id}` || !isOnline}
                            onClick={() => void handleDeleteTeacher(row)}
                            className="p-1.5 text-rose-500 hover:text-rose-700 rounded hover:bg-rose-50 cursor-pointer disabled:opacity-50"
                            title="Move to Deleted Passes"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View (< 640px) */}
      <div className="sm:hidden space-y-3">
        {paginatedRows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            No teachers found matching your criteria.
          </div>
        ) : (
          paginatedRows.map((row) => (
            <div
              key={row.teacher.id}
              className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white shadow-2xs"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  {row.teacher.signedPhotoUrl ? (
                    <img
                      src={row.teacher.signedPhotoUrl}
                      alt={row.teacher.fullName}
                      className="w-11 h-11 rounded-xl object-cover border border-slate-200"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-sky-50 text-sky-700 font-black flex items-center justify-center border border-slate-200">
                      {(row.teacher.fullName || 'T').charAt(0)}
                    </div>
                  )}
                  <div>
                    <div className="font-bold text-sm text-slate-900">{row.teacher.fullName}</div>
                    <div className="font-mono text-[11px] font-bold text-emerald-700">
                      {row.pass?.passId || row.teacher.teacherCode}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {row.teacher.designation || 'Faculty'}
                    </div>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${passStatusPillClass(
                    row.pass?.status
                  )}`}
                >
                  {row.pass?.status || 'NONE'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={!isOnline || row.teacher.isDeleted}
                  onClick={() => void handleToggleGate(row)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-black ${
                    row.attendance
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-600 border border-slate-300'
                  }`}
                >
                  {row.attendance ? 'ENTRY' : 'NOT ENTERED'}
                </button>

                <div className="flex items-center gap-1.5">
                  {displaySessions.map((s) => {
                    const short = getSessionShortLabel(s.sessionKey, s.displayNameEn);
                    const eligible = Boolean(row.mealEntitlements[s.sessionKey]);
                    const taken = Boolean(row.mealRedemptions[s.sessionKey]);
                    return (
                      <button
                        key={s.sessionKey}
                        type="button"
                        disabled={!isOnline || !eligible || row.teacher.isDeleted}
                        onClick={() => void handleToggleMeal(row, s)}
                        className={`w-8 h-8 rounded-lg text-xs font-black ${
                          !eligible
                            ? 'bg-slate-200 text-slate-400'
                            : taken
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-500 text-white'
                        }`}
                      >
                        {short.code}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => onViewTeacher(row)}
                  className="px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold"
                >
                  View Ticket
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pagination Bar */}
      {filteredRows.length > PAGE_SIZE && (
        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-600">
          <span>
            Page <strong>{safePage}</strong> of <strong>{totalPages}</strong> (
            {filteredRows.length} total)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1 font-semibold"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 cursor-pointer inline-flex items-center gap-1 font-semibold"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
