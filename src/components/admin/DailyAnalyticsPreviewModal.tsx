import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Download,
  ExternalLink,
  FileText,
  Table2,
  Search,
  Printer,
  Eye,
  User,
  Phone,
  Droplets,
  Shirt,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { RegistrationBatchGroup, formatDirectorySerial } from '../../services/registrationPdfExportService';
import { formatCardSerialNumber } from '../../utils/cardSerial';

export interface DailyAnalyticsPdfPreviewData {
  kind: 'pdf';
  title: string;
  filename: string;
  blob: Blob;
  totalStudents: number;
  totalBatches: number;
  photosLoaded: number;
  pagesCount: number;
  previewGroups?: RegistrationBatchGroup[];
  previewPhotos?: Record<string, string | null>;
  generatedAt?: string;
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
const DIRECTORY_PAGE_SIZE = 24;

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
  const [pdfViewMode, setPdfViewMode] = useState<'directory' | 'pdf'>('directory');
  const [csvQuery, setCsvQuery] = useState('');
  const [dirQuery, setDirQuery] = useState('');
  const [selectedBatchKey, setSelectedBatchKey] = useState<string>('ALL');
  const [dirPage, setDirPage] = useState(1);

  const hasDirectoryData =
    preview?.kind === 'pdf' &&
    Array.isArray(preview.previewGroups) &&
    preview.previewGroups.length > 0;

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
    if (!preview) return;
    setCsvQuery('');
    setDirQuery('');
    setSelectedBatchKey('ALL');
    setDirPage(1);
    if (preview.kind === 'pdf') {
      const hasGroups =
        Array.isArray(preview.previewGroups) && preview.previewGroups.length > 0;
      setPdfViewMode(hasGroups ? 'directory' : 'pdf');
    }
  }, [preview]);

  useEffect(() => {
    setDirPage(1);
  }, [dirQuery, selectedBatchKey]);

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

  const flattenedDirectoryItems = useMemo(() => {
    if (!preview || preview.kind !== 'pdf' || !preview.previewGroups) return [];
    const q = dirQuery.trim().toLowerCase();
    const items: Array<{
      batchKey: string;
      serialNo: number;
      student: RegistrationBatchGroup['students'][number];
    }> = [];

    for (const group of preview.previewGroups) {
      if (selectedBatchKey !== 'ALL' && group.batchKey !== selectedBatchKey) continue;
      group.students.forEach((student, idx) => {
        if (q) {
          const hay = [
            student.fullName,
            student.id,
            student.mobileNumber,
            student.batchName,
            student.passingYear,
            student.currentClass,
            student.studentId,
            student.bloodGroup,
            formatCardSerialNumber(student.cardSerialNumber),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return;
        }
        items.push({ batchKey: group.batchKey, serialNo: idx + 1, student });
      });
    }
    return items;
  }, [preview, dirQuery, selectedBatchKey]);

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

  const totalDirPages = Math.max(1, Math.ceil(flattenedDirectoryItems.length / DIRECTORY_PAGE_SIZE));
  const safeDirPage = Math.min(dirPage, totalDirPages);
  const visibleDirItems = flattenedDirectoryItems.slice(
    (safeDirPage - 1) * DIRECTORY_PAGE_SIZE,
    safeDirPage * DIRECTORY_PAGE_SIZE
  );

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
              {hasDirectoryData && (
                <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
                  <button
                    type="button"
                    onClick={() => setPdfViewMode('directory')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                      pdfViewMode === 'directory'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Directory</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfViewMode('pdf')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                      pdfViewMode === 'pdf'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Actual PDF</span>
                  </button>
                </div>
              )}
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
          preview.kind === 'pdf' && pdfViewMode === 'pdf'
            ? 'overflow-hidden flex flex-col'
            : 'overflow-y-auto'
        }`}
      >
        {preview.kind === 'pdf' ? (
          pdfViewMode === 'directory' && hasDirectoryData ? (
            /* In-app A4 Directory Sheet Preview (works identically on all browsers & devices) */
            <div className="max-w-4xl mx-auto bg-white rounded-2xl shadow-xl border border-slate-300 overflow-hidden">
              {/* Branded Navy Header matching exported PDF */}
              <div className="bg-[#0F172A] text-white px-5 py-4 border-b-4 border-amber-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-white p-1 shrink-0 flex items-center justify-center">
                    <img
                      src="/assets/school_logo.png"
                      alt="PLSCF Logo"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold tracking-wider text-amber-400 uppercase">
                      Police Lines School &amp; College, Faridpur • PLSCF-2027
                    </div>
                    <h3 className="text-base font-black leading-tight truncate">
                      {preview.title.replace(/ Preview$/, '')}
                    </h3>
                    <p className="text-[11px] text-slate-300 mt-0.5 truncate">
                      {preview.generatedAt ? `Generated: ${preview.generatedAt} (Asia/Dhaka) • ` : ''}
                      {preview.filename}
                    </p>
                  </div>
                </div>
                <div className="bg-emerald-600 rounded-xl px-3.5 py-1.5 text-center self-start sm:self-center shrink-0">
                  <div className="text-xs font-black">
                    {preview.totalStudents.toLocaleString()} Students
                  </div>
                  <div className="text-[10px] text-emerald-100">
                    {preview.photosLoaded.toLocaleString()} photos • {preview.pagesCount}p PDF
                  </div>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={dirQuery}
                      onChange={(e) => setDirQuery(e.target.value)}
                      placeholder="Search name, ID, mobile, card #..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  {preview.previewGroups && preview.previewGroups.length > 1 && (
                    <select
                      value={selectedBatchKey}
                      onChange={(e) => setSelectedBatchKey(e.target.value)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-700"
                    >
                      <option value="ALL">
                        All Batches ({preview.previewGroups.length})
                      </option>
                      {preview.previewGroups.map((g) => (
                        <option key={g.batchKey} value={g.batchKey}>
                          {g.batchKey} ({g.count})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <span className="text-[11px] font-semibold text-slate-600 font-mono whitespace-nowrap">
                  Showing {visibleDirItems.length} of {flattenedDirectoryItems.length}
                </span>
              </div>

              {/* Student Directory Cards */}
              <div className="p-4 sm:p-5 space-y-3 bg-slate-50/60">
                {visibleDirItems.length === 0 ? (
                  <div className="py-12 text-center text-sm text-slate-500 font-medium bg-white rounded-xl border border-slate-200">
                    No students match your search filter.
                  </div>
                ) : (
                  visibleDirItems.map(({ batchKey, serialNo, student }, idx) => {
                    const prevBatch = idx > 0 ? visibleDirItems[idx - 1].batchKey : null;
                    const showBatchBanner =
                      prevBatch !== batchKey &&
                      (preview.previewGroups?.length || 0) > 0;
                    const photoSrc =
                      preview.previewPhotos?.[student.id] || student.photoUrl || null;
                    const cardSerial = formatCardSerialNumber(student.cardSerialNumber);
                    const status = String(student.paymentStatus || 'pending').toUpperCase();
                    const statusCls =
                      status === 'PAID'
                        ? 'bg-emerald-100 text-emerald-800'
                        : status === 'PENDING'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-rose-100 text-rose-800';
                    const yearDisplay =
                      student.passingYear ||
                      (student.category === 'current'
                        ? `Current (${student.currentClass || 'Enrolled'})`
                        : batchKey);

                    return (
                      <React.Fragment key={`${batchKey}-${student.id}`}>
                        {showBatchBanner && (
                          <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-900 text-white border-l-4 border-amber-400">
                            <span className="text-xs font-black tracking-wide uppercase">
                              Batch: {batchKey}
                            </span>
                            <span className="text-[11px] font-mono text-amber-300 font-bold">
                              {preview.previewGroups?.find((g) => g.batchKey === batchKey)?.count ?? 0}{' '}
                              students
                            </span>
                          </div>
                        )}
                        <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden flex border-l-4 border-l-emerald-600">
                          {/* Photo Column */}
                          <div className="relative w-20 sm:w-24 shrink-0 bg-slate-100 border-r border-slate-200 flex items-center justify-center p-1.5">
                            <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold leading-none">
                              #{formatDirectorySerial(serialNo)}
                            </span>
                            {photoSrc ? (
                              <img
                                src={photoSrc}
                                alt={student.fullName}
                                loading="lazy"
                                className="w-full h-24 sm:h-28 object-contain rounded bg-white"
                              />
                            ) : (
                              <div className="w-full h-24 sm:h-28 flex flex-col items-center justify-center text-slate-400 gap-1">
                                <User className="w-7 h-7" />
                                <span className="text-[9px] font-bold uppercase">No Photo</span>
                              </div>
                            )}
                          </div>

                          {/* Details Column */}
                          <div className="flex-1 min-w-0 p-3 space-y-2">
                            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2">
                              <h4 className="text-sm font-black text-slate-900 leading-tight break-words">
                                {student.fullName || 'Student'}
                              </h4>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-[10px] font-bold text-slate-800">
                                  {student.id}
                                  {cardSerial ? ` • Card #${cardSerial}` : ''}
                                </span>
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${statusCls}`}>
                                  {status}
                                </span>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-[11px]">
                              <div className="space-y-0.5 min-w-0">
                                <div className="truncate">
                                  <span className="text-slate-400 font-bold">Year: </span>
                                  <span className="text-slate-800 font-semibold">{yearDisplay}</span>
                                </div>
                                {student.batchName && (
                                  <div className="truncate">
                                    <span className="text-slate-400 font-bold">Batch/Class: </span>
                                    <span className="text-slate-800">{student.batchName}</span>
                                  </div>
                                )}
                                {(student.groupOrSection || student.rollNumber) && (
                                  <div className="truncate">
                                    <span className="text-slate-400 font-bold">Info: </span>
                                    <span className="text-slate-700">
                                      {[
                                        student.groupOrSection ? `Sec: ${student.groupOrSection}` : '',
                                        student.rollNumber ? `Roll: ${student.rollNumber}` : '',
                                      ]
                                        .filter(Boolean)
                                        .join(', ')}
                                    </span>
                                  </div>
                                )}
                              </div>

                              <div className="space-y-0.5 min-w-0">
                                <div className="flex items-center gap-1 truncate font-mono">
                                  <Phone className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span className="font-bold text-slate-900">
                                    {student.mobileNumber || '—'}
                                  </span>
                                </div>
                                {student.email && (
                                  <div className="truncate text-slate-600">{student.email}</div>
                                )}
                                {student.address && (
                                  <div className="truncate text-slate-500">
                                    {student.address}
                                  </div>
                                )}
                              </div>

                              <div className="space-y-0.5 min-w-0">
                                <div className="flex items-center gap-3 flex-wrap">
                                  <span className="inline-flex items-center gap-1 text-slate-700 font-semibold">
                                    <Shirt className="w-3 h-3 text-slate-400" />
                                    {student.tShirtSize || '—'}
                                  </span>
                                  {student.bloodGroup && (
                                    <span className="inline-flex items-center gap-1 text-rose-700 font-bold">
                                      <Droplets className="w-3 h-3 text-rose-500" />
                                      {student.bloodGroup}
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono font-bold text-slate-800">
                                  BDT {Number(student.totalPaid ?? 0).toLocaleString()}
                                  {student.paymentMethod ? ` • ${String(student.paymentMethod).toUpperCase()}` : ''}
                                </div>
                                <div className="truncate text-slate-500">
                                  {student.category === 'current' ? 'Current Student' : 'Alumni / Former'}
                                  {student.gender ? ` • ${student.gender}` : ''}
                                </div>
                                {student.transactionId && (
                                  <div className="truncate font-mono text-[10px] text-slate-400">
                                    Txn: {student.transactionId}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>

              {/* Directory Pagination Footer */}
              {totalDirPages > 1 && (
                <div className="px-4 py-3 bg-white border-t border-slate-200 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDirPage((p) => Math.max(1, p - 1))}
                    disabled={safeDirPage <= 1}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <span className="text-xs font-mono font-bold text-slate-600">
                    Page {safeDirPage} of {totalDirPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDirPage((p) => Math.min(totalDirPages, p + 1))}
                    disabled={safeDirPage >= totalDirPages}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Embedded PDF Viewer */
            <div className="max-w-6xl w-full mx-auto flex-1 min-h-0 bg-white rounded-2xl shadow-xl border border-slate-300 overflow-hidden flex flex-col">
              <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 shrink-0">
                <span className="inline-flex items-center gap-1.5 font-semibold truncate">
                  <Printer className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{preview.filename}</span>
                </span>
                <span className="text-slate-500">
                  Use Directory view, Open in Tab, or Download PDF if your browser blocks inline PDFs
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
          )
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
