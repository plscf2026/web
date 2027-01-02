import React, { useState } from 'react';
import { BarChart3, Download, FileText } from 'lucide-react';
import { jsPDF } from 'jspdf';
import {
  TeacherAuditLog,
  TeacherEnrichedRow,
  TeacherInventorySummary,
  TeacherMealSession,
  TeacherScanLog,
} from '../../../types/teacher';
import { formatDhakaDateTime } from '../../../services/teacherService';
import { triggerBlobDownload } from '../../../utils/officialCardTemplates';

interface Props {
  rows: TeacherEnrichedRow[];
  deletedRows: TeacherEnrichedRow[];
  sessions: TeacherMealSession[];
  inventorySummaries: TeacherInventorySummary[];
  scanLogs: TeacherScanLog[];
  auditLogs: TeacherAuditLog[];
}

export const TeacherReportsAndExport: React.FC<Props> = ({
  rows,
  deletedRows,
  sessions,
  inventorySummaries,
  scanLogs,
  auditLogs,
}) => {
  const [reportType, setReportType] = useState<'all' | 'checked_in' | 'not_checked_in' | 'missing_photo' | 'deleted' | 'duplicates'>('all');

  const eligibleTotal = rows.filter((r) => r.pass?.status === 'ACTIVE').length;
  const checkedInCount = rows.filter((r) => r.pass?.status === 'ACTIVE' && Boolean(r.attendance)).length;
  const attendancePct = eligibleTotal > 0 ? Math.round((checkedInCount / eligibleTotal) * 100) : 0;

  const filtered = (() => {
    if (reportType === 'checked_in') return rows.filter((r) => Boolean(r.attendance));
    if (reportType === 'not_checked_in') return rows.filter((r) => r.pass?.status === 'ACTIVE' && !r.attendance);
    if (reportType === 'missing_photo') return rows.filter((r) => !r.teacher.currentPhotoPath);
    if (reportType === 'deleted') return deletedRows;
    return rows;
  })();

  const exportCsv = () => {
    const header = [
      'Pass ID',
      'Teacher Code',
      'Full Name',
      'Designation',
      'Department',
      'Category',
      'Mobile',
      'Pass Status',
      'Entry Status',
      'Entry Time (Asia/Dhaka)',
      ...sessions.map((s) => `${s.displayNameEn} Status`),
    ];
    const lines = filtered.map((r) => [
      r.pass?.passId || '',
      r.teacher.teacherCode,
      `"${(r.teacher.fullName || '').replace(/"/g, '""')}"`,
      `"${(r.teacher.designation || '').replace(/"/g, '""')}"`,
      `"${(r.teacher.department || '').replace(/"/g, '""')}"`,
      r.teacher.category || '',
      r.teacher.mobileNumber || '',
      r.pass?.status || '',
      r.attendance ? 'Checked In' : 'Not Checked In',
      r.attendance ? formatDhakaDateTime(r.attendance.checkedInAt) : '',
      ...sessions.map((s) => {
        if (!r.mealEntitlements[s.sessionKey]) return 'Not Eligible';
        return r.mealRedemptions[s.sessionKey] ? 'Collected' : 'Not Collected';
      }),
    ]);
    const csv = `\uFEFF${[header.join(','), ...lines.map((l) => l.join(','))].join('\n')}`;
    triggerBlobDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `PLSCF-2027-Teacher-Report-${reportType}.csv`);
  };

  const exportFinalEventPdf = () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFontSize(16);
    doc.text('PLSCF Grand Reunion 2027 - Teacher Final Event Report', 14, 18);
    doc.setFontSize(10);
    doc.text(`Generated: ${formatDhakaDateTime(new Date().toISOString())} (Asia/Dhaka)`, 14, 25);
    doc.text(`Total Teachers: ${rows.length} | Active Passes: ${eligibleTotal} | Deleted: ${deletedRows.length}`, 14, 33);
    doc.text(`Attendance: ${checkedInCount}/${eligibleTotal} (${attendancePct}%)`, 14, 40);

    let y = 52;
    doc.setFontSize(12);
    doc.text('Meal & Food Inventory Summary', 14, y);
    y += 8;
    doc.setFontSize(9);
    inventorySummaries.forEach((s) => {
      const pct = s.eligibleTotal > 0 ? Math.round((s.distributed / s.eligibleTotal) * 100) : 0;
      doc.text(
        `${s.displayNameEn}: Collected ${s.distributed}/${s.eligibleTotal} (${pct}%) | Present Not Served: ${s.presentNotServed} | Stock Remaining: ${s.remainingInventory}`,
        14,
        y
      );
      y += 7;
    });

    y += 6;
    doc.setFontSize(12);
    doc.text(`Audit Logs Recorded: ${auditLogs.length} | Scan Attempts: ${scanLogs.length}`, 14, y);
    doc.save('PLSCF-2027-Teacher-Final-Event-Report.pdf');
  };

  return (
    <div className="space-y-5">
      {/* Analytics Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-slate-500">Attendance Rate</div>
          <div className="text-2xl font-black text-emerald-700 mt-1">{attendancePct}%</div>
          <div className="text-xs text-slate-500">{checkedInCount} / {eligibleTotal} eligible teachers</div>
          <div className="h-2 bg-slate-100 rounded-full mt-2 overflow-hidden">
            <div className="h-full bg-emerald-600" style={{ width: `${attendancePct}%` }} />
          </div>
        </div>
        {inventorySummaries.filter((s) => s.isEnabled).map((s) => {
          const pct = s.eligibleTotal > 0 ? Math.round((s.distributed / s.eligibleTotal) * 100) : 0;
          return (
            <div key={s.sessionKey} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <div className="text-[11px] font-bold uppercase text-slate-500">{s.displayNameEn} Collection</div>
              <div className="text-2xl font-black text-amber-700 mt-1">{pct}%</div>
              <div className="text-xs text-slate-500">{s.distributed} / {s.eligibleTotal} served • {s.presentNotServed} present unserved</div>
              <div className="h-2 bg-slate-100 rounded-full mt-2 overflow-hidden">
                <div className="h-full bg-amber-600" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      {/* Export Controls */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            ['all', 'Complete Teacher List'],
            ['checked_in', 'Checked-In Teachers'],
            ['not_checked_in', 'Not Checked-In'],
            ['missing_photo', 'Missing Photos'],
            ['deleted', 'Deleted Passes'],
            ['duplicates', 'Duplicate Scan Report'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setReportType(id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                reportType === id ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV / Excel
          </button>
          <button
            type="button"
            onClick={exportFinalEventPdf}
            className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5" /> Final Event Report (PDF)
          </button>
        </div>
      </div>

      {/* Supporting Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center gap-2 text-xs font-black text-slate-800">
          <BarChart3 className="w-4 h-4 text-amber-600" />
          {reportType === 'duplicates'
            ? `Duplicate / Invalid Scan Attempts (${scanLogs.filter((l) => !l.isSuccess).length})`
            : `Report Preview (${filtered.length} records)`}
        </div>
        <div className="overflow-x-auto max-h-[420px]">
          {reportType === 'duplicates' ? (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 sticky top-0 text-[11px] uppercase text-slate-600">
                <tr>
                  <th className="p-3">Time</th>
                  <th className="p-3">Pass ID</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Result</th>
                  <th className="p-3">Gate/Counter</th>
                  <th className="p-3">Operator</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scanLogs.filter((l) => !l.isSuccess).map((l) => (
                  <tr key={l.id}>
                    <td className="p-3 whitespace-nowrap">{formatDhakaDateTime(l.createdAt)}</td>
                    <td className="p-3 font-mono font-bold">{l.passId || '—'}</td>
                    <td className="p-3">{l.activityType}</td>
                    <td className="p-3 text-rose-700 font-bold">{l.resultCode}</td>
                    <td className="p-3">{l.gateOrCounter || '—'}</td>
                    <td className="p-3">{l.operatorName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 sticky top-0 text-[11px] uppercase text-slate-600">
                <tr>
                  <th className="p-3">Pass ID</th>
                  <th className="p-3">Teacher Name</th>
                  <th className="p-3">Designation</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Entry</th>
                  {sessions.filter((s) => s.isEnabled).map((s) => (
                    <th key={s.sessionKey} className="p-3">{s.displayNameEn}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => (
                  <tr key={r.teacher.id}>
                    <td className="p-3 font-mono font-bold">{r.pass?.passId || '—'}</td>
                    <td className="p-3 font-semibold">{r.teacher.fullName}</td>
                    <td className="p-3">{r.teacher.designation || '—'}</td>
                    <td className="p-3 font-bold">{r.pass?.status || '—'}</td>
                    <td className="p-3">
                      {r.attendance ? (
                        <span className="text-emerald-700 font-bold">Checked In</span>
                      ) : (
                        <span className="text-rose-600 font-bold">Not Checked In</span>
                      )}
                    </td>
                    {sessions.filter((s) => s.isEnabled).map((s) => (
                      <td key={s.sessionKey} className="p-3">
                        {!r.mealEntitlements[s.sessionKey] ? (
                          <span className="text-slate-400">N/A</span>
                        ) : r.mealRedemptions[s.sessionKey] ? (
                          <span className="text-emerald-700 font-bold">Collected</span>
                        ) : (
                          <span className="text-rose-600 font-bold">Not Collected</span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
