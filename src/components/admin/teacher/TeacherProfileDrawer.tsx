import React, { useEffect, useState } from 'react';
import {
  X,
  User,
  Camera,
  CheckCircle2,
  XCircle,
  Clock,
  Utensils,
  RefreshCw,
  Trash2,
  RotateCcw,
  Download,
  Shield,
  History,
  Upload,
  AlertTriangle,
  Sparkles,
  RotateCw,
} from 'lucide-react';
import {
  TeacherCardTemplate,
  TeacherEnrichedRow,
  TeacherMealSession,
  TeacherPhotoTransform,
  TeacherScanLog,
  TeacherAuditLog,
} from '../../../types/teacher';
import { TeacherService, formatDhakaDateTime } from '../../../services/teacherService';
import {
  downloadTeacherCardPdf,
  downloadTeacherCardPng,
  downloadTeacherCardSvg,
  generateTeacherCardSvg,
} from '../../../utils/teacherCardGenerator';

interface Props {
  row: TeacherEnrichedRow;
  templates: TeacherCardTemplate[];
  sessions: TeacherMealSession[];
  scanLogs: TeacherScanLog[];
  auditLogs: TeacherAuditLog[];
  actorId: string;
  actorName: string;
  isOnline: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onOpenCustomize: (row: TeacherEnrichedRow) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const TeacherProfileDrawer: React.FC<Props> = ({
  row,
  templates,
  sessions,
  scanLogs,
  auditLogs,
  actorId,
  actorName,
  isOnline,
  onClose,
  onRefresh,
  onOpenCustomize,
  onNotify,
}) => {
  const [tab, setTab] = useState<'profile' | 'card' | 'photo' | 'timeline'>('profile');
  const [cardSide, setCardSide] = useState<'front' | 'back'>('front');
  const [cardSvg, setCardSvg] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Edit info state
  const [editing, setEditing] = useState(false);
  const [fullName, setFullName] = useState(row.teacher.fullName);
  const [designation, setDesignation] = useState(row.teacher.designation || '');
  const [department, setDepartment] = useState(row.teacher.department || '');
  const [category, setCategory] = useState(row.teacher.category || 'Current Teacher');
  const [mobileNumber, setMobileNumber] = useState(row.teacher.mobileNumber || '');
  const [bloodGroup, setBloodGroup] = useState(row.teacher.bloodGroup || '');
  const [notes, setNotes] = useState(row.teacher.notes || '');

  // Photo transform state
  const [transform, setTransform] = useState<TeacherPhotoTransform>(row.teacher.photoTransform);

  // Manual action reason modal state
  const [actionPrompt, setActionPrompt] = useState<{
    kind: 'MANUAL_ENTRY' | 'MANUAL_MEAL' | 'REVERSE_ATT' | 'REVERSE_MEAL' | 'REISSUE' | 'DELETE';
    sessionKey?: string;
    recordId?: string;
    title: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');

  useEffect(() => {
    setFullName(row.teacher.fullName);
    setDesignation(row.teacher.designation || '');
    setDepartment(row.teacher.department || '');
    setCategory(row.teacher.category || 'Current Teacher');
    setMobileNumber(row.teacher.mobileNumber || '');
    setBloodGroup(row.teacher.bloodGroup || '');
    setNotes(row.teacher.notes || '');
    setTransform(row.teacher.photoTransform);
  }, [row]);

  useEffect(() => {
    let active = true;
    generateTeacherCardSvg(row, templates, cardSide).then((svg) => {
      if (active) setCardSvg(svg);
    });
    return () => {
      active = false;
    };
  }, [row, templates, cardSide]);

  const teacherTimeline = [
    ...scanLogs
      .filter((l) => l.teacherId === row.teacher.id || (row.pass && l.passId === row.pass.passId))
      .map((l) => ({
        id: `scan-${l.id}`,
        title: l.activityType.replace(/_/g, ' '),
        subtitle: `${l.message || l.resultCode} ${l.gateOrCounter ? `• ${l.gateOrCounter}` : ''}`,
        actor: l.operatorName || 'System',
        time: l.createdAt,
        ok: l.isSuccess,
      })),
    ...auditLogs
      .filter((a) => a.teacherId === row.teacher.id || (row.pass && a.passId === row.pass.passId))
      .map((a) => ({
        id: `audit-${a.id}`,
        title: a.actionType.replace(/_/g, ' '),
        subtitle: a.reason || 'Administrative change',
        actor: a.actorName,
        time: a.createdAt,
        ok: true,
      })),
  ].sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());

  const run = async (fn: () => Promise<void>, successMsg: string) => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED: Cannot perform cloud modifications while offline.');
      return;
    }
    setBusy(true);
    try {
      await fn();
      await onRefresh();
      onNotify('success', successMsg);
    } catch (e: any) {
      onNotify('error', e?.message || 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInfo = () =>
    run(async () => {
      if (!fullName.trim()) throw new Error('Full name is required.');
      await TeacherService.updateTeacher(
        row.teacher.id,
        { fullName, designation, department, category, mobileNumber, bloodGroup, notes },
        actorId,
        actorName
      );
      setEditing(false);
    }, 'Teacher record updated in cloud.');

  const handlePhotoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    run(async () => {
      await TeacherService.uploadTeacherPhoto(
        row.teacher.id,
        row.pass?.passId,
        file,
        transform,
        actorId,
        actorName
      );
    }, 'Photograph uploaded to private cloud storage.');
    e.target.value = '';
  };

  const handleExecutePrompt = async () => {
    if (!actionPrompt) return;
    if (!actionReason.trim()) {
      onNotify('error', 'A reason is mandatory for this action.');
      return;
    }
    const p = actionPrompt;
    setActionPrompt(null);
    await run(async () => {
      if (p.kind === 'MANUAL_ENTRY' && row.pass) {
        const res = await TeacherService.checkInTeacher({
          code: row.pass.passId,
          gateId: 'Admin Manual Desk',
          operatorId: actorId,
          operatorName: actorName,
          method: 'MANUAL',
          reason: actionReason.trim(),
        });
        if (!res?.success) throw new Error(res?.message || 'Manual entry rejected.');
      } else if (p.kind === 'MANUAL_MEAL' && row.pass && p.sessionKey) {
        const res = await TeacherService.redeemMeal({
          code: row.pass.passId,
          sessionKey: p.sessionKey,
          counterId: 'Admin Manual Desk',
          operatorId: actorId,
          operatorName: actorName,
          method: 'MANUAL',
          reason: actionReason.trim(),
        });
        if (!res?.success) throw new Error(res?.message || 'Manual meal verification rejected.');
      } else if (p.kind === 'REVERSE_ATT' && p.recordId) {
        await TeacherService.reverseTransaction('ATTENDANCE', p.recordId, actionReason.trim(), actorId, actorName);
      } else if (p.kind === 'REVERSE_MEAL' && p.recordId) {
        await TeacherService.reverseTransaction('MEAL', p.recordId, actionReason.trim(), actorId, actorName);
      } else if (p.kind === 'REISSUE') {
        await TeacherService.reissuePass(row.teacher.id, actionReason.trim(), actorId, actorName);
      } else if (p.kind === 'DELETE') {
        await TeacherService.softDeleteTeacher(row.teacher.id, actionReason.trim(), actorId, actorName);
        onClose();
      }
      setActionReason('');
    }, `${p.title} completed.`);
  };

  const passStatusColor =
    row.pass?.status === 'ACTIVE' || row.pass?.status === 'APPROVED'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : row.pass?.status === 'PENDING_APPROVAL' || row.pass?.status === 'DRAFT'
      ? 'bg-amber-100 text-amber-800 border-amber-300'
      : row.pass?.status === 'REVOKED' || row.pass?.status === 'SUSPENDED' || row.pass?.status === 'DELETED'
      ? 'bg-rose-100 text-rose-800 border-rose-300'
      : 'bg-slate-100 text-slate-700 border-slate-300';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs">
      <div className="w-full max-w-2xl bg-white h-full shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 bg-gradient-to-r from-amber-950 via-slate-900 to-amber-900 text-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-xl bg-amber-100/20 border border-amber-400/50 overflow-hidden shrink-0 flex items-center justify-center">
              {row.teacher.signedPhotoUrl ? (
                <img src={row.teacher.signedPhotoUrl} alt={row.teacher.fullName} className="w-full h-full object-cover" />
              ) : (
                <User className="w-7 h-7 text-amber-300" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-black truncate">{row.teacher.fullName}</h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-400 text-slate-950">TEACHER</span>
              </div>
              <p className="text-xs text-amber-200 font-mono">
                {row.pass?.passId || 'No Active Pass'} • {row.teacher.teacherCode}
              </p>
              <div className="flex items-center gap-2 mt-1">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${passStatusColor}`}>
                  {row.pass?.status || 'NONE'}
                </span>
                <span className="text-[11px] text-slate-300">{row.teacher.designation || 'Faculty'}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub Tabs */}
        <div className="flex border-b border-slate-200 px-4 bg-slate-50 shrink-0 overflow-x-auto">
          {[
            { id: 'profile', label: 'Profile & Tracking', icon: User },
            { id: 'card', label: 'ID Card', icon: Shield },
            { id: 'photo', label: 'Photo Editor', icon: Camera },
            { id: 'timeline', label: 'Activity History', icon: History },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as any)}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-xs font-bold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  tab === t.id
                    ? 'border-amber-600 text-amber-800 bg-white'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {tab === 'profile' && (
            <>
              {/* Personal Info */}
              <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">Personal Information</h4>
                  <button
                    type="button"
                    onClick={() => setEditing((v) => !v)}
                    className="text-xs font-bold text-amber-700 hover:underline cursor-pointer"
                  >
                    {editing ? 'Cancel' : 'Edit Details'}
                  </button>
                </div>

                {editing ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="sm:col-span-2">
                      <label className="font-bold text-slate-600 block mb-1">Full Name *</label>
                      <input value={fullName} onChange={(e) => setFullName(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-600 block mb-1">Designation</label>
                      <input value={designation} onChange={(e) => setDesignation(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-600 block mb-1">Department</label>
                      <input value={department} onChange={(e) => setDepartment(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-600 block mb-1">Category</label>
                      <input value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-600 block mb-1">Mobile Number</label>
                      <input value={mobileNumber} onChange={(e) => setMobileNumber(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div>
                      <label className="font-bold text-slate-600 block mb-1">Blood Group</label>
                      <input value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="font-bold text-slate-600 block mb-1">Notes</label>
                      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    </div>
                    <div className="sm:col-span-2 flex justify-end">
                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={handleSaveInfo}
                        className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                      >
                        Save Changes to Cloud
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    {[
                      ['Designation', row.teacher.designation || '—'],
                      ['Department', row.teacher.department || '—'],
                      ['Category', row.teacher.category || '—'],
                      ['Mobile', row.teacher.mobileNumber || '—'],
                      ['Blood Group', row.teacher.bloodGroup || '—'],
                      ['Pass ID', row.pass?.passId || '—'],
                    ].map(([k, v]) => (
                      <div key={k}>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">{k}</span>
                        <span className="font-bold text-slate-800">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Attendance Tracking */}
              <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">Attendance Status</h4>
                  {row.attendance ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Checked In
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[11px] font-bold">
                      <XCircle className="w-3.5 h-3.5" /> Not Checked In
                    </span>
                  )}
                </div>

                {row.attendance ? (
                  <div className="grid grid-cols-2 gap-2 text-xs bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                    <div>
                      <span className="text-[10px] text-emerald-700 font-bold block">Time (Asia/Dhaka)</span>
                      <span className="font-semibold text-emerald-950">{formatDhakaDateTime(row.attendance.checkedInAt)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-emerald-700 font-bold block">Gate / Method</span>
                      <span className="font-semibold text-emerald-950">{row.attendance.gateId} ({row.attendance.verificationMethod})</span>
                    </div>
                    <div>
                      <span className="text-[10px] text-emerald-700 font-bold block">Operator</span>
                      <span className="font-semibold text-emerald-950">{row.attendance.operatorName}</span>
                    </div>
                    <div className="flex items-end justify-end">
                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={() =>
                          setActionPrompt({
                            kind: 'REVERSE_ATT',
                            recordId: row.attendance!.id,
                            title: 'Reverse Attendance Entry',
                          })
                        }
                        className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 text-[11px] font-bold cursor-pointer"
                      >
                        Reverse Entry
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy || !isOnline || row.pass?.status !== 'ACTIVE'}
                    onClick={() => setActionPrompt({ kind: 'MANUAL_ENTRY', title: 'Manual Entry Confirmation' })}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    Record Manual Entry Check-In
                  </button>
                )}
              </div>

              {/* Meal Eligibility & Collections */}
              <div className="rounded-2xl border border-slate-200 p-4 space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5 text-amber-600" /> Meal Eligibility & Redemptions
                </h4>
                <div className="space-y-2">
                  {sessions.map((s) => {
                    const eligible = Boolean(row.mealEntitlements[s.sessionKey]);
                    const red = row.mealRedemptions[s.sessionKey];
                    return (
                      <div key={s.sessionKey} className="rounded-xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <div>
                          <div className="flex items-center gap-2 font-bold text-slate-800">
                            <span>{s.displayNameEn}</span>
                            {!s.isEnabled && <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">Disabled</span>}
                            {eligible ? (
                              red ? (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px]">Collected</span>
                              ) : row.attendance ? (
                                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px]">Present • Not Served</span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px]">Not Collected</span>
                              )
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px]">Not Eligible</span>
                            )}
                          </div>
                          {red && (
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {formatDhakaDateTime(red.collectedAt)} • {red.counterId} • {red.operatorName}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy || !isOnline}
                            onClick={() =>
                              run(
                                () => TeacherService.setTeacherMealEligibility([row.teacher.id], s.sessionKey, !eligible, actorId, actorName),
                                `${s.displayNameEn} eligibility updated.`
                              )
                            }
                            className="px-2.5 py-1 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-[11px] font-bold cursor-pointer"
                          >
                            {eligible ? 'Set Ineligible' : 'Set Eligible'}
                          </button>
                          {red ? (
                            <button
                              type="button"
                              disabled={busy || !isOnline}
                              onClick={() =>
                                setActionPrompt({
                                  kind: 'REVERSE_MEAL',
                                  recordId: red.id,
                                  title: `Reverse ${s.displayNameEn}`,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 text-[11px] font-bold cursor-pointer"
                            >
                              Reverse
                            </button>
                          ) : (
                            eligible &&
                            s.isEnabled && (
                              <button
                                type="button"
                                disabled={busy || !isOnline || row.pass?.status !== 'ACTIVE'}
                                onClick={() =>
                                  setActionPrompt({
                                    kind: 'MANUAL_MEAL',
                                    sessionKey: s.sessionKey,
                                    title: `Manual ${s.displayNameEn} Confirmation`,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Confirm Meal
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Lifecycle Controls */}
              {row.pass && (
                <div className="rounded-2xl border border-slate-200 p-4 space-y-2">
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">Pass Lifecycle Actions</h4>
                  <div className="flex flex-wrap gap-2">
                    {row.pass.status !== 'ACTIVE' && !row.teacher.isDeleted && (
                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={() =>
                          run(
                            () => TeacherService.updatePassStatus(row.pass!.id, row.teacher.id, row.pass!.passId, 'ACTIVE', actorId, actorName, 'Activated by Super Admin'),
                            'Teacher pass activated.'
                          )
                        }
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                      >
                        Activate Pass
                      </button>
                    )}
                    {row.pass.status === 'ACTIVE' && (
                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={() =>
                          run(
                            () => TeacherService.updatePassStatus(row.pass!.id, row.teacher.id, row.pass!.passId, 'INACTIVE', actorId, actorName, 'Deactivated by Super Admin'),
                            'Teacher pass deactivated.'
                          )
                        }
                        className="px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold cursor-pointer"
                      >
                        Deactivate
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy || !isOnline}
                      onClick={() => setActionPrompt({ kind: 'REISSUE', title: 'Replace Lost Card / Reissue Pass' })}
                      className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Replace Lost Card
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCustomize(row)}
                      className="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" /> Customize Card
                    </button>
                    {!row.teacher.isDeleted && (
                      <button
                        type="button"
                        disabled={busy || !isOnline}
                        onClick={() => setActionPrompt({ kind: 'DELETE', title: 'Delete Pass (Move to Recycle Bin)' })}
                        className="px-3 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete Pass
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'card' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden">
                  {(['front', 'back'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setCardSide(s)}
                      className={`px-4 py-1.5 text-xs font-bold uppercase cursor-pointer ${
                        cardSide === s ? 'bg-amber-600 text-white' : 'bg-white text-slate-600'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => downloadTeacherCardSvg(row, templates, cardSide)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" /> SVG
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTeacherCardPng(row, templates, cardSide)}
                    className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50"
                  >
                    <Download className="w-3.5 h-3.5" /> PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadTeacherCardPdf(row, templates, true)}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF (Front+Back)
                  </button>
                </div>
              </div>
              <div className="flex justify-center bg-slate-100 rounded-2xl p-4 border border-slate-200">
                {cardSvg ? (
                  <div
                    className="max-w-[340px] w-full shadow-xl rounded-2xl overflow-hidden"
                    dangerouslySetInnerHTML={{ __html: cardSvg }}
                  />
                ) : (
                  <RefreshCw className="w-6 h-6 animate-spin text-amber-600 my-16" />
                )}
              </div>
            </div>
          )}

          {tab === 'photo' && (
            <div className="space-y-4">
              <div className="flex flex-col items-center gap-4 bg-slate-50 rounded-2xl p-5 border border-slate-200">
                <div className="w-48 h-52 rounded-2xl overflow-hidden border-4 border-amber-500 bg-white shadow-md flex items-center justify-center">
                  {row.teacher.signedPhotoUrl ? (
                    <img
                      src={row.teacher.signedPhotoUrl}
                      alt={row.teacher.fullName}
                      className="w-full h-full object-cover"
                      style={{
                        transform: `translate(${transform.offsetX}px, ${transform.offsetY}px) rotate(${transform.rotation}deg) scale(${transform.zoom})`,
                      }}
                    />
                  ) : (
                    <div className="text-center text-slate-400 p-4">
                      <Camera className="w-10 h-10 mx-auto mb-2" />
                      <span className="text-xs font-bold">No Photo Uploaded</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 justify-center">
                  <label className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    {row.teacher.signedPhotoUrl ? 'Replace Photograph' : 'Upload Photograph'}
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handlePhotoFile} />
                  </label>
                  {row.teacher.signedPhotoUrl && (
                    <button
                      type="button"
                      disabled={busy || !isOnline}
                      onClick={() =>
                        run(
                          () => TeacherService.removeTeacherPhoto(row.teacher.id, row.pass?.passId, actorId, actorName),
                          'Photograph removed from active card.'
                        )
                      }
                      className="px-3 py-2 rounded-xl bg-rose-100 hover:bg-rose-200 text-rose-800 text-xs font-bold cursor-pointer"
                    >
                      Remove Photo
                    </button>
                  )}
                </div>

                <div className="w-full grid grid-cols-2 gap-3 text-xs pt-2">
                  <div>
                    <label className="font-bold text-slate-600 block">Zoom ({transform.zoom.toFixed(2)}x)</label>
                    <input
                      type="range"
                      min={0.5}
                      max={2.5}
                      step={0.05}
                      value={transform.zoom}
                      onChange={(e) => setTransform((p) => ({ ...p, zoom: Number(e.target.value) }))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 block flex items-center gap-1">
                      <RotateCw className="w-3 h-3" /> Rotate ({transform.rotation}°)
                    </label>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={5}
                      value={transform.rotation}
                      onChange={(e) => setTransform((p) => ({ ...p, rotation: Number(e.target.value) }))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 block">Offset X ({transform.offsetX}px)</label>
                    <input
                      type="range"
                      min={-80}
                      max={80}
                      step={2}
                      value={transform.offsetX}
                      onChange={(e) => setTransform((p) => ({ ...p, offsetX: Number(e.target.value) }))}
                      className="w-full"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600 block">Offset Y ({transform.offsetY}px)</label>
                    <input
                      type="range"
                      min={-80}
                      max={80}
                      step={2}
                      value={transform.offsetY}
                      onChange={(e) => setTransform((p) => ({ ...p, offsetY: Number(e.target.value) }))}
                      className="w-full"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || !isOnline}
                  onClick={() =>
                    run(
                      () => TeacherService.updatePhotoTransform(row.teacher.id, transform, actorId),
                      'Photograph alignment saved to cloud.'
                    )
                  }
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                >
                  Save Position to Cloud
                </button>
              </div>
            </div>
          )}

          {tab === 'timeline' && (
            <div className="space-y-2.5">
              {teacherTimeline.length === 0 ? (
                <div className="text-center py-10 text-slate-400 text-xs">
                  <Clock className="w-8 h-8 mx-auto mb-2" />
                  No activity recorded yet for this teacher.
                </div>
              ) : (
                teacherTimeline.map((item) => (
                  <div key={item.id} className="rounded-xl border border-slate-200 p-3 flex items-start gap-3 text-xs">
                    <span className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${item.ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-800">{item.title}</div>
                      <div className="text-slate-600">{item.subtitle}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {formatDhakaDateTime(item.time)} • By {item.actor}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mandatory Reason Prompt Dialog */}
      {actionPrompt && (
        <div className="fixed inset-0 z-[60] bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-3">
            <div className="flex items-center gap-2 text-amber-700 font-black text-sm">
              <AlertTriangle className="w-5 h-5" />
              <span>{actionPrompt.title}</span>
            </div>
            <p className="text-xs text-slate-600">
              Enter a clear administrative reason. This action will be permanently recorded in the cloud audit log.
            </p>
            <textarea
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              rows={3}
              placeholder="Reason..."
              className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setActionPrompt(null);
                  setActionReason('');
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecutePrompt}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
              >
                Confirm Action
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
