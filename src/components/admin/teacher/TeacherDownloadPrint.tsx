import React, { useState } from 'react';
import { Download, Printer, FileArchive, RefreshCw } from 'lucide-react';
import { TeacherCardTemplate, TeacherEnrichedRow } from '../../../types/teacher';
import {
  downloadCombinedTeacherA4Pdf,
  downloadTeacherCardsZip,
} from '../../../utils/teacherCardGenerator';

interface Props {
  rows: TeacherEnrichedRow[];
  selectedIds: string[];
  templates: TeacherCardTemplate[];
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const TeacherDownloadPrint: React.FC<Props> = ({
  rows,
  selectedIds,
  templates,
  onNotify,
}) => {
  const [scope, setScope] = useState<'all' | 'selected'>(selectedIds.length > 0 ? 'selected' : 'all');
  const [includeBack, setIncludeBack] = useState(true);
  const [showCutGuides, setShowCutGuides] = useState(true);
  const [zipFormat, setZipFormat] = useState<'png' | 'svg'>('png');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const targets =
    scope === 'selected' && selectedIds.length > 0
      ? rows.filter((r) => selectedIds.includes(r.teacher.id))
      : rows;

  const runExport = async (kind: 'zip' | 'a4') => {
    if (targets.length === 0) {
      onNotify('error', 'No teacher cards selected for export.');
      return;
    }
    setBusy(true);
    setProgress({ done: 0, total: targets.length });
    try {
      if (kind === 'zip') {
        await downloadTeacherCardsZip(targets, templates, zipFormat, includeBack, (done, total) =>
          setProgress({ done, total })
        );
      } else {
        await downloadCombinedTeacherA4Pdf(targets, templates, {
          includeBack,
          showCutGuides,
          onProgress: (done, total) => setProgress({ done, total }),
        });
      }
      onNotify('success', `Generated export for ${targets.length} teacher card(s).`);
    } catch (e: any) {
      onNotify('error', e?.message || 'Export failed.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-5">
      <div>
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
          <Printer className="w-4 h-4 text-amber-600" /> Download & Print Management
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          All downloads are generated strictly on explicit click. Downloading or printing never resets pass status or meal history.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3 rounded-xl border border-slate-200 space-y-1.5">
          <span className="font-bold text-slate-600 block">Export Scope</span>
          <select value={scope} onChange={(e) => setScope(e.target.value as any)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-semibold">
            <option value="all">All Active Teachers ({rows.length})</option>
            <option value="selected">Selected Only ({selectedIds.length})</option>
          </select>
        </div>

        <div className="p-3 rounded-xl border border-slate-200 space-y-1.5">
          <span className="font-bold text-slate-600 block">ZIP Format</span>
          <select value={zipFormat} onChange={(e) => setZipFormat(e.target.value as any)} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-semibold">
            <option value="png">High-Res PNG</option>
            <option value="svg">Vector SVG</option>
          </select>
        </div>

        <label className="p-3 rounded-xl border border-slate-200 flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={includeBack} onChange={(e) => setIncludeBack(e.target.checked)} />
          Include Back Side (Duplex Aligned)
        </label>

        <label className="p-3 rounded-xl border border-slate-200 flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
          <input type="checkbox" checked={showCutGuides} onChange={(e) => setShowCutGuides(e.target.checked)} />
          Show A4 Cutting Guides
        </label>
      </div>

      {progress && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1.5">
          <div className="font-bold text-amber-900">
            Generating cards: {progress.done} / {progress.total}
          </div>
          <div className="h-2 bg-amber-200 rounded-full overflow-hidden">
            <div className="h-full bg-amber-600" style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={busy || targets.length === 0}
          onClick={() => runExport('a4')}
          className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Combined A4 Print PDF ({targets.length})
        </button>
        <button
          type="button"
          disabled={busy || targets.length === 0}
          onClick={() => runExport('zip')}
          className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <FileArchive className="w-4 h-4" />
          Download All as ZIP ({zipFormat.toUpperCase()})
        </button>
      </div>
    </div>
  );
};
