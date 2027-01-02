import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Download,
  ExternalLink,
  FileText,
  Table2,
  Search,
  Printer,
} from 'lucide-react';

export interface DailyAnalyticsPdfPreviewData {
  kind: 'pdf';
  title: string;
  filename: string;
  blob: Blob;
  totalStudents: number;
  totalBatches: number;
  photosLoaded: number;
  pagesCount: number;
}

export interface DailyAnalyticsCsvPreviewData {
  kind: 'csv';
  title: string;
  filename: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
  totalRows: number;
  onDownload: () => void;
}

export type DailyAnalyticsPreviewData =
  | DailyAnalyticsPdfPreviewData
  | DailyAnalyticsCsvPreviewData;

interface DailyAnalyticsPreviewModalProps {
  preview: DailyAnalyticsPreviewData | null;
  onClose: () => void;
}

const MAX_CSV_PREVIEW_ROWS = 200;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export const DailyAnalyticsPreviewModal: React.FC<DailyAnalyticsPreviewModalProps> = ({
  preview,
  onClose,
}) => {
  const [pdfObjectUrl, setPdfObjectUrl] = useState<string | null>(null);
  const [csvQuery, setCsvQuery] = useState('');

  useEffect(() => {
    if (!preview || preview.kind !== 'pdf') {
      setPdfObjectUrl(null);
      return;
    }
    const pdfBlob =
      preview.blob.type === 'application/pdf'
        ? preview.blob
        : new Blob([preview.blob], { type: 'application/pdf' });
    const url = URL.createObjectURL(pdfBlob);
    setPdfObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [preview]);

  useEffect(() => {
    if (preview) {
      setCsvQuery('');
    }
  }, [preview]);

  useEffect(() => {
    if (!preview) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [preview, onClose]);

  const filteredCsvRows = useMemo(() => {
    if (!preview || preview.kind !== 'csv') return [];
    const q = csvQuery.trim().toLowerCase();
    if (!q) return preview.rows;
    return preview.rows.filter((row) =>
      row.some((cell) => String(cell ?? '').toLowerCase().includes(q))
    );
  }, [preview, csvQuery]);

  if (!preview) return null;

  const handleDownloadPdf = () => {
    if (preview.kind !== 'pdf' || !pdfObjectUrl) return;
    const link = document.createElement('a');
    link.href = pdfObjectUrl;
    link.download = preview.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenPdfNewTab = () => {
    if (preview.kind !== 'pdf' || !pdfObjectUrl) return;
    window.open(pdfObjectUrl, '_blank', 'noopener,noreferrer');
  };

  const visibleCsvRows =
    preview.kind === 'csv' ? filteredCsvRows.slice(0, MAX_CSV_PREVIEW_ROWS) : [];

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/80 backdrop-blur-xs flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${preview.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top Toolbar */}
      <div className="bg-slate-900 text-white border-b border-slate-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              preview.kind === 'pdf'
                ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/30'
                : 'bg-teal-600/20 text-teal-400 border border-teal-500/30'
            }`}
          >
            {preview.kind === 'pdf' ? (
              <FileText className="w-4 h-4" />
            ) : (
              <Table2 className="w-4 h-4" />
            )}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-black truncate">{preview.title}</h2>
            <p className="text-[11px] text-slate-400 truncate">
              {preview.kind === 'pdf' ? (
                <>
                  {preview.totalStudents.toLocaleString()} students
                  {preview.totalBatches > 1 ? ` • ${preview.totalBatches} batches` : ''}
                  {` • ${preview.photosLoaded.toLocaleString()} photos • ${preview.pagesCount} page${
                    preview.pagesCount === 1 ? '' : 's'
                  } • ${formatBytes(preview.blob.size)}`}
                </>
              ) : (
                <>
                  {preview.totalRows.toLocaleString()} rows • {preview.headers.length} columns •{' '}
                  {preview.filename}
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {preview.kind === 'pdf' ? (
            <>
              <button
                type="button"
                onClick={handleOpenPdfNewTab}
                disabled={!pdfObjectUrl}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-bold text-slate-100 transition-colors cursor-pointer"
                title="Open PDF in a new browser tab"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Open in Tab</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={!pdfObjectUrl}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-bold text-white shadow-xs transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={preview.onDownload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white shadow-xs transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download CSV</span>
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Preview Body */}
      <div
        className={`flex-1 p-3 sm:p-5 bg-slate-200/85 ${
          preview.kind === 'pdf' ? 'overflow-hidden flex flex-col' : 'overflow-y-auto'
        }`}
      >
        {preview.kind === 'pdf' ? (
          <div className="max-w-6xl w-full mx-auto flex-1 min-h-0 bg-white rounded-2xl shadow-xl border border-slate-300 overflow-hidden flex flex-col">
            <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
              <span className="inline-flex items-center gap-1.5 font-semibold truncate">
                <Printer className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="truncate">{preview.filename}</span>
              </span>
              <span className="text-slate-500">
                Use Open in Tab or Download PDF if your browser blocks inline PDFs
              </span>
            </div>
            {pdfObjectUrl ? (
              <iframe
                src={pdfObjectUrl}
                title={preview.title}
                className="w-full flex-1 min-h-0 border-0 bg-slate-100"
              />
            ) : (
              <div className="flex-1 flex items-center justify-center p-10 text-sm font-semibold text-slate-500">
                Preparing PDF preview...
              </div>
            )}
          </div>
        ) : (
          <div className="max-w-6xl mx-auto bg-white rounded-2xl shadow-xl border border-slate-300 overflow-hidden flex flex-col max-h-[84vh]">
            {/* Search & Truncation Info Bar */}
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={csvQuery}
                  onChange={(e) => setCsvQuery(e.target.value)}
                  placeholder="Filter preview rows..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <span className="text-[11px] font-semibold text-slate-600 font-mono">
                Showing {visibleCsvRows.length.toLocaleString()} of{' '}
                {filteredCsvRows.length.toLocaleString()} matching rows
                {filteredCsvRows.length > MAX_CSV_PREVIEW_ROWS &&
                  ' (download CSV for complete data)'}
              </span>
            </div>

            {/* Table Preview */}
            <div className="flex-1 overflow-auto">
              {visibleCsvRows.length === 0 ? (
                <div className="p-12 text-center text-sm text-slate-500 font-medium">
                  No rows match your filter.
                </div>
              ) : (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700 z-10">
                    <tr>
                      <th className="py-2 px-3 border-b border-slate-200 font-bold text-[10px] uppercase tracking-wider text-slate-400 w-10">
                        #
                      </th>
                      {preview.headers.map((header) => (
                        <th
                          key={header}
                          className="py-2 px-3 border-b border-slate-200 font-bold text-[10px] uppercase tracking-wider whitespace-nowrap"
                        >
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleCsvRows.map((row, rowIdx) => (
                      <tr key={rowIdx} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-400 tabular-nums">
                          {rowIdx + 1}
                        </td>
                        {row.map((cell, cellIdx) => (
                          <td
                            key={cellIdx}
                            className="py-2 px-3 text-slate-800 whitespace-nowrap font-mono text-[11px]"
                          >
                            {cell === '' || cell === null || cell === undefined ? '—' : String(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
