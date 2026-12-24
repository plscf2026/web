import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  Eye,
  AlertCircle,
  Loader2,
  Printer,
} from 'lucide-react';
import {
  CustomReportDataset,
  GeneratedCustomReportPdf,
  ReportSectionId,
  ReportSectionMeta,
} from '../../../types/customReport';
import {
  buildCustomReportTitle,
  getOrderedSelectedSections,
  getReportMode,
} from '../../../utils/customReportBuilder';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';

interface CustomReportPreviewModalProps {
  isOpen: boolean;
  dataset: CustomReportDataset;
  selectedSections: ReportSectionId[];
  previewPdf: GeneratedCustomReportPdf | null;
  isGeneratingPdf: boolean;
  onBack: () => void;
  onDownload: () => void;
}

const fmtInt = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString('en-IN');

const MiniBarChart: React.FC<{
  items: Array<{ label: string; value: number; displayValue: string; colorHex: string }>;
  maxItems?: number;
}> = ({ items, maxItems = 10 }) => {
  const visible = items.slice(0, maxItems);
  const maxVal = Math.max(...visible.map((i) => Math.max(0, i.value)), 1);
  if (visible.length === 0) {
    return (
      <p className="text-xs text-slate-500 italic bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
        No records available for this chart.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {visible.map((item) => {
        const pct = Math.max(item.value > 0 ? 3 : 0, (Math.max(0, item.value) / maxVal) * 100);
        return (
          <div key={item.label} className="grid grid-cols-[minmax(110px,170px)_1fr_auto] items-center gap-3 text-xs">
            <span className="text-slate-700 truncate font-medium">{item.label}</span>
            <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${pct}%`, backgroundColor: item.colorHex }}
              />
            </div>
            <span className="font-bold text-slate-900 tabular-nums whitespace-nowrap">
              {item.displayValue}
            </span>
          </div>
        );
      })}
    </div>
  );
};

const StackedRatioBar: React.FC<{
  segments: Array<{ label: string; value: number; colorHex: string }>;
}> = ({ segments }) => {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  if (total <= 0) return null;
  return (
    <div className="space-y-2">
      <div className="h-3.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
        {segments.map((seg) =>
          seg.value > 0 ? (
            <div
              key={seg.label}
              className="h-full"
              style={{ width: `${(seg.value / total) * 100}%`, backgroundColor: seg.colorHex }}
              title={`${seg.label}: ${fmtInt(seg.value)}`}
            />
          ) : null
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
        {segments.map((seg) => (
          <span key={seg.label} className="inline-flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-full inline-block"
              style={{ backgroundColor: seg.colorHex }}
            />
            <span className="font-medium text-slate-700">{seg.label}:</span>
            <span className="font-bold text-slate-900 tabular-nums">
              {fmtInt(seg.value)} ({((seg.value / total) * 100).toFixed(1)}%)
            </span>
          </span>
        ))}
      </div>
    </div>
  );
};

const KpiGrid: React.FC<{
  items: Array<{ label: string; value: string; sub?: string; accentHex?: string }>;
}> = ({ items }) => (
  <div className={`grid gap-3 grid-cols-2 ${items.length >= 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
    {items.map((item) => (
      <div
        key={item.label}
        className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xs"
      >
        <div
          className="h-1 w-full"
          style={{ backgroundColor: item.accentHex || '#0F172A' }}
        />
        <div className="p-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
            {item.label}
          </div>
          <div className="text-lg font-black text-slate-900 mt-1 tabular-nums truncate">
            {item.value}
          </div>
          {item.sub && (
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">{item.sub}</div>
          )}
        </div>
      </div>
    ))}
  </div>
);

const SectionHeader: React.FC<{
  index: number;
  meta: ReportSectionMeta;
  source?: string;
  pageNumber?: number;
}> = ({ index, meta, source, pageNumber }) => (
  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 relative overflow-hidden">
    <div
      className="absolute left-0 top-0 bottom-0 w-1.5"
      style={{ backgroundColor: meta.accentHex }}
    />
    <div className="pl-1.5">
      <div
        className="text-[10px] font-extrabold uppercase tracking-wider"
        style={{ color: meta.accentHex }}
      >
        Section {index}
        {pageNumber ? ` • PDF Page ${pageNumber}` : ''}
      </div>
      <h3 className="text-base font-black text-slate-900 leading-tight">{meta.title}</h3>
    </div>
    {source && (
      <span className="text-[11px] text-slate-500 bg-white border border-slate-200 rounded-full px-2.5 py-0.5 self-start sm:self-center">
        Source: {source}
      </span>
    )}
  </div>
);

export const CustomReportPreviewModal: React.FC<CustomReportPreviewModalProps> = ({
  isOpen,
  dataset,
  selectedSections,
  previewPdf,
  isGeneratingPdf,
  onBack,
  onDownload,
}) => {
  const [viewMode, setViewMode] = useState<'structured' | 'pdf'>('structured');
  const [pdfObjectUrl, setPdfObjectUrl] = useState<string | null>(null);

  const ordered = useMemo(
    () => getOrderedSelectedSections(selectedSections),
    [selectedSections]
  );
  const reportMode = useMemo(() => getReportMode(selectedSections), [selectedSections]);
  const reportTitle = useMemo(
    () => buildCustomReportTitle(selectedSections, dataset.eventYear),
    [selectedSections, dataset.eventYear]
  );

  useEffect(() => {
    if (!isOpen || !previewPdf?.blob) {
      setPdfObjectUrl(null);
      return;
    }
    const url = URL.createObjectURL(previewPdf.blob);
    setPdfObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [isOpen, previewPdf]);

  useEffect(() => {
    if (isOpen) {
      setViewMode('structured');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label="Custom PDF Report Preview"
    >
      {/* Top Preview Toolbar */}
      <div className="bg-slate-900 text-white border-b border-slate-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Selection</span>
          </button>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-black truncate">{reportTitle}</div>
            <div className="text-[11px] text-slate-400">
              {ordered.length} section{ordered.length === 1 ? '' : 's'} selected
              {previewPdf ? ` • ${previewPdf.pageCount} PDF page${previewPdf.pageCount === 1 ? '' : 's'}` : ''}
              {previewPdf ? ` • ${(previewPdf.blob.size / 1024).toFixed(0)} KB` : ''}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Toggle Preview Mode */}
          <div className="inline-flex rounded-lg bg-slate-800 p-0.5 border border-slate-700">
            <button
              type="button"
              onClick={() => setViewMode('structured')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                viewMode === 'structured'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Report Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('pdf')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                viewMode === 'pdf'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Actual PDF</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onDownload}
            disabled={isGeneratingPdf}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-md transition-colors cursor-pointer"
          >
            {isGeneratingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Download PDF</span>
          </button>
        </div>
      </div>

      {/* Preview Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-200/80">
        {viewMode === 'pdf' ? (
          <div className="max-w-5xl mx-auto h-full min-h-[70vh] bg-white rounded-2xl shadow-xl border border-slate-300 overflow-hidden flex flex-col">
            {pdfObjectUrl ? (
              <>
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Printer className="w-3.5 h-3.5 text-slate-500" />
                    {previewPdf?.filename}
                  </span>
                  <span>Embedded PDF preview (use Download PDF if your browser blocks inline PDFs)</span>
                </div>
                <iframe
                  src={pdfObjectUrl}
                  title="Actual Generated PDF Preview"
                  className="w-full flex-1 min-h-[68vh] border-0"
                />
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-10 text-slate-500 gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
                <p className="text-sm font-semibold">Rendering PDF preview...</p>
              </div>
            )}
          </div>
        ) : (
          /* Print-friendly A4 Document Sheet */
          <div className="max-w-4xl mx-auto bg-white rounded-2xl shadow-xl border border-slate-300 overflow-hidden">
            {/* Branded Report Header */}
            <div className="bg-[#0F172A] text-white px-6 py-5 border-b-4 border-amber-400 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-white p-1 shrink-0 flex items-center justify-center">
                  <img
                    src="/assets/school_logo.png"
                    alt="PLSCF Logo"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <div className="text-[10px] font-bold tracking-wider text-amber-400 uppercase">
                    Police Lines School &amp; College, Faridpur • PLSCF-{dataset.eventYear}
                  </div>
                  <h2 className="text-lg sm:text-xl font-black leading-tight mt-0.5">
                    {reportTitle}
                  </h2>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Generated: {dataset.generatedAtDhaka} (Asia/Dhaka) • By: {dataset.generatedBy}
                  </p>
                </div>
              </div>
              <div className="bg-emerald-600 rounded-xl px-4 py-2 text-center self-start sm:self-center shrink-0">
                <div className="text-[10px] font-black tracking-wider uppercase">
                  {reportMode === 'complete'
                    ? 'Complete Report'
                    : reportMode === 'single'
                    ? 'Dedicated Report'
                    : `${ordered.length} Sections`}
                </div>
                <div className="text-[10px] text-emerald-100">
                  {previewPdf
                    ? `${previewPdf.pageCount} Page${previewPdf.pageCount === 1 ? '' : 's'}`
                    : 'Dynamic Layout'}
                </div>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-8">
              {/* Included Sections Strip for Multi-Section Reports */}
              {ordered.length > 1 && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 mb-2">
                    Included Sections ({ordered.length} Selected)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ordered.map((meta, i) => (
                      <span
                        key={meta.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-xs font-semibold text-slate-700"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: meta.accentHex }}
                        />
                        {i + 1}. {meta.shortTitle}
                        {previewPdf?.sectionPages[meta.id] ? (
                          <span className="text-[10px] text-slate-400">
                            p.{previewPdf.sectionPages[meta.id]}
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Dynamically Render ONLY Selected Sections */}
              {ordered.map((meta, idx) => {
                const sectionNum = idx + 1;
                const pageNum = previewPdf?.sectionPages[meta.id];

                if (meta.id === 'registration_overview' && dataset.registrationOverview) {
                  const d = dataset.registrationOverview;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={dataset.dataSources.registration_overview}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Total Attendees', value: fmtInt(d.totalAttendees), sub: 'Students + Guardians', accentHex: '#0F172A' },
                          { label: 'Alumni (Former)', value: fmtInt(d.formerStudents), sub: `${d.batchesRepresented} groups`, accentHex: '#0284C7' },
                          { label: 'Current Students', value: fmtInt(d.currentStudents), sub: 'Enrolled classes', accentHex: '#4F46E5' },
                          { label: 'Confirmed Guardians', value: fmtInt(d.confirmedGuardians), sub: `${fmtInt(d.totalGuardianRows)} total rows`, accentHex: '#059669' },
                        ]}
                      />
                      <StackedRatioBar
                        segments={[
                          { label: 'Alumni', value: d.formerStudents, colorHex: '#0284C7' },
                          { label: 'Current Students', value: d.currentStudents, colorHex: '#4F46E5' },
                          { label: 'Guardians', value: d.confirmedGuardians, colorHex: '#059669' },
                        ]}
                      />
                      <MiniBarChart
                        items={d.registrationChannels.map((c) => ({
                          label: c.label,
                          value: c.count,
                          displayValue: `${fmtInt(c.count)} (${(c.percent ?? 0).toFixed(1)}%)`,
                          colorHex: '#0284C7',
                        }))}
                      />
                    </section>
                  );
                }

                if (meta.id === 'batch_year_registration' && dataset.batchYearRegistration) {
                  const d = dataset.batchYearRegistration;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={dataset.dataSources.batch_year_registration}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Total Students', value: fmtInt(d.totalStudents), accentHex: '#4F46E5' },
                          { label: 'Total Groups', value: fmtInt(d.totalGroups), accentHex: '#0F172A' },
                          { label: 'Alumni Batches', value: fmtInt(d.alumniGroups), accentHex: '#0284C7' },
                          { label: 'Current Classes', value: fmtInt(d.currentGroups), accentHex: '#0D9488' },
                        ]}
                      />
                      <MiniBarChart
                        maxItems={10}
                        items={d.rows.map((r) => ({
                          label: r.groupKey,
                          value: r.totalCount,
                          displayValue: `${fmtInt(r.totalCount)} (${r.sharePercent.toFixed(1)}%)`,
                          colorHex: r.categoryType === 'Current Student' ? '#0D9488' : '#4F46E5',
                        }))}
                      />
                      {d.rows.length > 0 && (
                        <div className="overflow-x-auto border border-slate-200 rounded-xl">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-900 text-white text-[10px] uppercase">
                              <tr>
                                <th className="text-left px-3 py-2">Batch / Class</th>
                                <th className="text-left px-3 py-2">Category</th>
                                <th className="text-right px-3 py-2">Total</th>
                                <th className="text-right px-3 py-2">Paid</th>
                                <th className="text-right px-3 py-2">Pending</th>
                                <th className="text-right px-3 py-2">Paid Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {d.rows.slice(0, 15).map((r) => (
                                <tr key={r.groupKey} className="hover:bg-slate-50">
                                  <td className="px-3 py-1.5 font-semibold text-slate-900">{r.groupKey}</td>
                                  <td className="px-3 py-1.5 text-slate-600">{r.categoryType}</td>
                                  <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(r.totalCount)}</td>
                                  <td className="px-3 py-1.5 text-right tabular-nums text-emerald-700 font-semibold">{fmtInt(r.paidCount)}</td>
                                  <td className="px-3 py-1.5 text-right tabular-nums text-amber-700">{fmtInt(r.pendingCount)}</td>
                                  <td className="px-3 py-1.5 text-right tabular-nums font-bold">{formatBdtAmount(r.paidAmount)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {d.rows.length > 15 && (
                            <div className="px-3 py-1.5 bg-slate-50 text-[11px] text-slate-500 border-t border-slate-200">
                              Showing top 15 of {d.rows.length} groups in preview — all {d.rows.length} groups appear in the downloaded PDF.
                            </div>
                          )}
                        </div>
                      )}
                    </section>
                  );
                }

                if (meta.id === 'id_card_statistics' && dataset.idCardStatistics) {
                  const d = dataset.idCardStatistics;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={dataset.dataSources.id_card_statistics}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Total Required', value: fmtInt(d.totalRequired), sub: `${fmtInt(d.studentRequired)} students + ${fmtInt(d.guardianPassesRequired)} guardians`, accentHex: '#0F172A' },
                          { label: 'Generated', value: fmtInt(d.generated), sub: `${fmtInt(d.regenerated)} regenerated`, accentHex: '#059669' },
                          { label: 'Pending', value: fmtInt(d.pending), sub: `${fmtInt(d.flaggedReview)} flagged review`, accentHex: '#D97706' },
                          { label: 'Printed', value: 'Not Tracked', sub: 'No print column in DB', accentHex: '#64748B' },
                        ]}
                      />
                      <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                        <span>
                          {d.printedNote}
                          {d.downloadLogsCount != null
                            ? ` Download log records found: ${fmtInt(d.downloadLogsCount)} (${fmtInt(d.totalCardsDownloaded)} card exports — NOT counted as printed).`
                            : ''}
                        </span>
                      </div>
                      <StackedRatioBar
                        segments={[
                          { label: 'Generated', value: Math.max(0, d.generated - d.regenerated), colorHex: '#059669' },
                          { label: 'Regenerated', value: d.regenerated, colorHex: '#0D9488' },
                          { label: 'Pending', value: d.pending, colorHex: '#D97706' },
                          { label: 'Flagged Review', value: d.flaggedReview, colorHex: '#E11D48' },
                        ]}
                      />
                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-900 text-white text-[10px] uppercase">
                            <tr>
                              <th className="text-left px-3 py-2">Category</th>
                              <th className="text-right px-3 py-2">Required</th>
                              <th className="text-right px-3 py-2">Generated / Issued</th>
                              <th className="text-right px-3 py-2">Pending</th>
                              <th className="text-right px-3 py-2">Flagged</th>
                              <th className="text-center px-3 py-2">Printed</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {d.categoryBreakdown.map((c) => (
                              <tr key={c.category}>
                                <td className="px-3 py-1.5 font-semibold text-slate-900">{c.category}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(c.required)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-emerald-700 font-semibold">{fmtInt(c.generated)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-amber-700">{fmtInt(c.pending)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-rose-700">{fmtInt(c.flagged)}</td>
                                <td className="px-3 py-1.5 text-center text-slate-500">Not Tracked</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  );
                }

                if (meta.id === 'tshirt_distribution' && dataset.tshirtDistribution) {
                  const d = dataset.tshirtDistribution;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={dataset.dataSources.tshirt_distribution}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Total Quantity', value: fmtInt(d.totalQuantity), sub: 'All registered students', accentHex: '#9333EA' },
                          { label: 'Paid Orders', value: fmtInt(d.totalPaidQuantity), sub: 'Payment confirmed', accentHex: '#0F172A' },
                          { label: 'Collected', value: fmtInt(d.totalCollected), sub: 'Distributed', accentHex: '#059669' },
                          { label: 'Remaining', value: fmtInt(d.totalRemaining), sub: `${fmtInt(d.returnedRecords)} returned logs`, accentHex: '#D97706' },
                        ]}
                      />
                      <MiniBarChart
                        items={d.sizes.map((s) => ({
                          label: `Size ${s.size}`,
                          value: s.total,
                          displayValue: `${fmtInt(s.total)} (Paid: ${fmtInt(s.paidCount)})`,
                          colorHex: '#9333EA',
                        }))}
                      />
                      <div className="overflow-x-auto border border-slate-200 rounded-xl">
                        <table className="w-full text-xs">
                          <thead className="bg-slate-900 text-white text-[10px] uppercase">
                            <tr>
                              <th className="text-left px-3 py-2">Size</th>
                              <th className="text-right px-3 py-2">Total</th>
                              <th className="text-right px-3 py-2">Paid</th>
                              <th className="text-right px-3 py-2">Alumni</th>
                              <th className="text-right px-3 py-2">Current</th>
                              <th className="text-right px-3 py-2">Collected</th>
                              <th className="text-right px-3 py-2">Remaining</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {d.sizes.map((s) => (
                              <tr key={s.size}>
                                <td className="px-3 py-1.5 font-bold text-slate-900">{s.size}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums font-semibold">{fmtInt(s.total)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(s.paidCount)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(s.alumniCount)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums">{fmtInt(s.currentCount)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-emerald-700 font-semibold">{fmtInt(s.collectedCount)}</td>
                                <td className="px-3 py-1.5 text-right tabular-nums text-amber-700">{fmtInt(s.pendingCount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                        {d.guardianNote}
                      </p>
                    </section>
                  );
                }

                if (meta.id === 'finance_revenue_overview' && dataset.financeRevenueOverview) {
                  const d = dataset.financeRevenueOverview;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={d.sourceLabel}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Registration Income', value: formatBdtAmount(d.registrationIncome), accentHex: '#0284C7' },
                          { label: 'Donation Income', value: formatBdtAmount(d.donationIncome), accentHex: '#E11D48' },
                          { label: 'Confirmed Collection', value: formatBdtAmount(d.totalConfirmedCollection), accentHex: '#059669' },
                          { label: 'Approved Expenses', value: formatBdtAmount(d.totalApprovedExpenses), accentHex: '#D97706' },
                        ]}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Available Balance', value: formatBdtAmount(d.availableBalance), sub: d.availableBankBalance != null ? 'Bank + Cash' : 'Collection - Expenses', accentHex: '#0F172A' },
                          { label: 'Bank Balance', value: d.availableBankBalance != null ? formatBdtAmount(d.availableBankBalance) : 'Not Tracked', accentHex: '#0284C7' },
                          { label: 'Cash Balance', value: d.availableCashBalance != null ? formatBdtAmount(d.availableCashBalance) : 'Not Tracked', accentHex: '#059669' },
                        ]}
                      />
                      <MiniBarChart
                        items={[
                          { label: 'Registration Income', value: d.registrationIncome, displayValue: formatBdtAmount(d.registrationIncome), colorHex: '#0284C7' },
                          { label: 'Donation Income', value: d.donationIncome, displayValue: formatBdtAmount(d.donationIncome), colorHex: '#E11D48' },
                          { label: 'Total Confirmed', value: d.totalConfirmedCollection, displayValue: formatBdtAmount(d.totalConfirmedCollection), colorHex: '#059669' },
                          { label: 'Approved Expenses', value: d.totalApprovedExpenses, displayValue: formatBdtAmount(d.totalApprovedExpenses), colorHex: '#D97706' },
                          { label: 'Available Balance', value: Math.max(0, d.availableBalance), displayValue: formatBdtAmount(d.availableBalance), colorHex: '#0F172A' },
                        ]}
                      />
                    </section>
                  );
                }

                if (meta.id === 'donation_report' && dataset.donationReport) {
                  const d = dataset.donationReport;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={dataset.dataSources.donation_report}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Confirmed Amount', value: formatBdtAmount(d.confirmedAmount), sub: `${fmtInt(d.confirmedCount)} paid donations`, accentHex: '#059669' },
                          { label: 'Average Donation', value: formatBdtAmount(d.averageConfirmedDonation), sub: `${fmtInt(d.anonymousCount)} anonymous`, accentHex: '#E11D48' },
                          { label: 'Pending Amount', value: formatBdtAmount(d.pendingAmount), sub: `${fmtInt(d.pendingCount)} pending`, accentHex: '#D97706' },
                          { label: 'Failed / Refunded', value: fmtInt(d.failedCount + d.refundedCount), sub: formatBdtAmount(d.failedAmount + d.refundedAmount), accentHex: '#64748B' },
                        ]}
                      />
                      <MiniBarChart
                        items={d.byPurpose.map((p) => ({
                          label: p.label,
                          value: p.amount ?? p.count,
                          displayValue: `${formatBdtAmount(p.amount)} (${fmtInt(p.count)})`,
                          colorHex: '#E11D48',
                        }))}
                      />
                    </section>
                  );
                }

                if (meta.id === 'expense_report' && dataset.expenseReport) {
                  const d = dataset.expenseReport;
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={d.sourceLabel}
                        pageNumber={pageNum}
                      />
                      {d.source === 'UNAVAILABLE' ? (
                        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900">
                          Expense data is currently unavailable from Supabase for this account.
                        </div>
                      ) : (
                        <>
                          <KpiGrid
                            items={[
                              { label: 'Approved Spend', value: formatBdtAmount(d.approvedAmount), sub: `${fmtInt(d.approvedCount)} approved tx`, accentHex: '#059669' },
                              { label: 'In Pipeline', value: formatBdtAmount(d.pendingAmount), sub: `${fmtInt(d.pendingCount)} draft/pending`, accentHex: '#D97706' },
                              { label: 'Rejected / Voided', value: fmtInt(d.rejectedOrVoidedCount), accentHex: '#64748B' },
                              { label: 'Missing Receipts', value: fmtInt(d.missingReceiptCount), sub: formatBdtAmount(d.missingReceiptAmount), accentHex: '#E11D48' },
                            ]}
                          />
                          <MiniBarChart
                            items={d.categoryBreakdown
                              .filter((c) => c.finalSpent > 0)
                              .map((c) => ({
                                label: c.categoryName,
                                value: c.finalSpent,
                                displayValue: `${formatBdtAmount(c.finalSpent)} (${c.txCount} tx)`,
                                colorHex: '#D97706',
                              }))}
                          />
                        </>
                      )}
                    </section>
                  );
                }

                if (meta.id === 'payment_status_report' && dataset.paymentStatusReport) {
                  const d = dataset.paymentStatusReport;
                  const paid = d.statusBreakdown.find((s) => s.label === 'Paid');
                  const pending = d.statusBreakdown.find((s) => s.label === 'Pending');
                  return (
                    <section key={meta.id} className="space-y-4">
                      <SectionHeader
                        index={sectionNum}
                        meta={meta}
                        source={dataset.dataSources.payment_status_report}
                        pageNumber={pageNum}
                      />
                      <KpiGrid
                        items={[
                          { label: 'Paid Registrations', value: fmtInt(paid?.count || 0), sub: formatBdtAmount(d.paidStudentAmount), accentHex: '#059669' },
                          { label: 'Pending Payments', value: fmtInt(pending?.count || 0), sub: formatBdtAmount(pending?.amount || 0), accentHex: '#D97706' },
                          { label: 'Paid w/ Donation', value: fmtInt(d.paidWithDonationCount), sub: formatBdtAmount(d.regLinkedDonationPaidAmount), accentHex: '#E11D48' },
                          { label: 'Guardians Paid', value: fmtInt(d.guardianPaidCount), sub: formatBdtAmount(d.guardianPaidAmount), accentHex: '#0284C7' },
                        ]}
                      />
                      <StackedRatioBar
                        segments={d.statusBreakdown.map((s) => ({
                          label: s.label,
                          value: s.count,
                          colorHex:
                            s.label === 'Paid'
                              ? '#059669'
                              : s.label === 'Pending'
                              ? '#D97706'
                              : s.label === 'Failed'
                              ? '#E11D48'
                              : '#64748B',
                        }))}
                      />
                      <MiniBarChart
                        items={d.paymentMethods.map((m) => ({
                          label: m.label,
                          value: m.amount ?? m.count,
                          displayValue: `${formatBdtAmount(m.amount)} (${fmtInt(m.count)})`,
                          colorHex: '#059669',
                        }))}
                      />
                    </section>
                  );
                }

                return null;
              })}

              {/* Footer note */}
              <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>PLSCF-{dataset.eventYear} Grand Reunion • Confidential Administrative Report</span>
                <span>
                  {previewPdf
                    ? `${previewPdf.pageCount} page${previewPdf.pageCount === 1 ? '' : 's'} ready to download`
                    : 'Only selected sections are included'}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
