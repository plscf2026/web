import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  FileDown,
  Globe,
  Loader2,
  Printer,
  RefreshCw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { OfficialFinancialReportData } from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import {
  ReportLanguage,
  buildOfficialFinancialReportHtml,
  buildOfficialReportFilename,
} from '../../../utils/officialFinancialReport';

interface OfficialFinancialReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultLanguage?: ReportLanguage;
}

async function loadLogoAsDataUrl(): Promise<string | null> {
  try {
    const resp = await fetch('/assets/school_logo.png', { cache: 'force-cache' });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export const OfficialFinancialReportModal: React.FC<OfficialFinancialReportModalProps> = ({
  isOpen,
  onClose,
  defaultLanguage = 'bn',
}) => {
  const [step, setStep] = useState<'configure' | 'preview'>('configure');
  const [reportLang, setReportLang] = useState<ReportLanguage>(defaultLanguage);
  const [periodMode, setPeriodMode] = useState<'ALL_TIME' | 'CUSTOM'>('ALL_TIME');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [includeWatermark, setIncludeWatermark] = useState(true);
  const [zoom, setZoom] = useState(100);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reportData, setReportData] = useState<OfficialFinancialReportData | null>(null);
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [auditCode, setAuditCode] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setStep('configure');
    setError(null);
    void loadLogoAsDataUrl().then((url) => setLogoDataUrl(url));
  }, [isOpen]);

  const handleGenerate = useCallback(async () => {
    if (periodMode === 'CUSTOM' && dateFrom && dateTo && dateFrom > dateTo) {
      setError('Start date cannot be after end date.');
      return;
    }

    setLoading(true);
    setError(null);
    const res = await CentralFinanceService.getOfficialReportData({
      dateFrom: periodMode === 'CUSTOM' ? dateFrom || null : null,
      dateTo: periodMode === 'CUSTOM' ? dateTo || null : null,
    });

    if (!res.data) {
      setError(res.error || 'Unable to generate Official Financial Report from database.');
      setLoading(false);
      return;
    }

    setReportData(res.data);
    setStep('preview');
    setLoading(false);

    // Non-blocking audit trail record (never modifies financial balances)
    void CentralFinanceService.logReportGeneration({
      reportRef: res.data.meta.reportRef,
      language: reportLang,
      isAllTime: res.data.meta.isAllTime,
      dateFrom: res.data.meta.dateFrom,
      dateTo: res.data.meta.dateTo,
      eventYear: res.data.meta.eventYear,
      netRevenue: res.data.income.netRevenue,
      totalExpenditure: res.data.expenditure.approvedTotal,
      totalAvailableBalance: res.data.reconciliation.totalAvailableBalance,
      isReconciled: res.data.reconciliation.isReconciled,
    }).then((logRes) => {
      if (logRes.success && logRes.auditCode) {
        setAuditCode(logRes.auditCode);
      }
    });
  }, [periodMode, dateFrom, dateTo, reportLang]);

  const reportHtml = useMemo(() => {
    if (!reportData) return '';
    return buildOfficialFinancialReportHtml(reportData, reportLang, {
      logoDataUrl,
      includeWatermark,
    });
  }, [reportData, reportLang, logoDataUrl, includeWatermark]);

  const filename = useMemo(() => {
    if (!reportData) return 'PLSCF_Official_Financial_Report.pdf';
    return buildOfficialReportFilename(
      reportData.meta.eventYear,
      reportData.meta.dateTo || reportData.meta.generatedAtDhaka.slice(0, 10)
    );
  }, [reportData]);

  const triggerPrintOrPdf = () => {
    const iframe = iframeRef.current;
    if (!iframe || !reportHtml) return;
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.document.title = filename.replace(/\.pdf$/i, '');
        win.focus();
        win.print();
        return;
      }
    } catch {
      // Fallback below
    }
    const blob = new Blob([reportHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (popup) {
      popup.addEventListener('load', () => {
        popup.print();
      });
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Official Financial Report PDF"
    >
      <div
        className={`bg-white rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden w-full ${
          step === 'preview' ? 'max-w-6xl h-[94vh]' : 'max-w-xl'
        }`}
      >
        {/* Modal Header */}
        <div className="px-5 py-4 bg-[#0F2744] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <FileDown className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black truncate">
                Official Financial Report PDF
              </h3>
              <p className="text-[11px] text-slate-300 truncate">
                Police Lines School &amp; College, Faridpur • Database-Authoritative Statement
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl hover:bg-white/10 text-slate-200 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* STEP 1: CONFIGURATION (MANDATORY LANGUAGE CHOICE + PERIOD) */}
        {step === 'configure' && (
          <div className="p-5 sm:p-6 space-y-5 text-xs">
            {/* Language Selection */}
            <div className="space-y-2">
              <label className="font-black text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-[#0F2744]" />
                <span>Select Report Language (রিপোর্টের ভাষা নির্বাচন করুন)</span>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setReportLang('en')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition cursor-pointer ${
                    reportLang === 'en'
                      ? 'border-[#0F2744] bg-slate-50 shadow-xs'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-black text-sm text-slate-900">English</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Full institutional English statement
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setReportLang('bn')}
                  className={`p-3.5 rounded-2xl border-2 text-left transition cursor-pointer ${
                    reportLang === 'bn'
                      ? 'border-[#0F2744] bg-slate-50 shadow-xs'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="font-black text-sm text-slate-900">বাংলা (Bangla)</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    সম্পূর্ণ প্রাতিষ্ঠানিক বাংলা প্রতিবেদন
                  </div>
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                All headings, executive narrative, table labels, notes, and signature labels will match your chosen language while keeping all amounts and dates identical.
              </p>
            </div>

            {/* Period Selection */}
            <div className="space-y-2">
              <label className="font-black text-slate-800 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#0F2744]" />
                <span>Reporting Period (প্রতিবেদন সময়কাল)</span>
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setPeriodMode('ALL_TIME')}
                  className={`px-3 py-2.5 rounded-xl border-2 font-bold cursor-pointer ${
                    periodMode === 'ALL_TIME'
                      ? 'border-[#0D6E52] bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  All Time (সর্বকালীন)
                </button>
                <button
                  type="button"
                  onClick={() => setPeriodMode('CUSTOM')}
                  className={`px-3 py-2.5 rounded-xl border-2 font-bold cursor-pointer ${
                    periodMode === 'CUSTOM'
                      ? 'border-[#0D6E52] bg-emerald-50 text-emerald-950'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Custom Date Range
                </button>
              </div>

              {periodMode === 'CUSTOM' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div>
                    <span className="text-[10px] font-bold text-slate-500 block mb-1">From Date</span>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-500 block mb-1">To Date</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Watermark Option */}
            <label className="flex items-center gap-2.5 cursor-pointer text-slate-700 font-semibold">
              <input
                type="checkbox"
                checked={includeWatermark}
                onChange={(e) => setIncludeWatermark(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Include subtle institutional logo watermark on pages</span>
            </label>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={loading}
                className="px-5 py-2.5 rounded-xl bg-[#881337] hover:bg-[#9F1239] disabled:opacity-60 text-white font-black flex items-center gap-2 cursor-pointer"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Generating Snapshot...</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-4 h-4" />
                    <span>Generate Official Report</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: FULL A4 PREVIEW + DOWNLOAD PDF + PRINT */}
        {step === 'preview' && reportData && (
          <>
            {/* Preview Toolbar */}
            <div className="px-4 py-2.5 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStep('configure')}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 font-bold text-slate-700 cursor-pointer"
                >
                  ← Options
                </button>

                {/* Instant language toggle inside preview */}
                <div className="inline-flex rounded-lg border border-slate-300 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setReportLang('en')}
                    className={`px-2.5 py-1.5 font-bold cursor-pointer ${
                      reportLang === 'en' ? 'bg-[#0F2744] text-white' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    EN
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportLang('bn')}
                    className={`px-2.5 py-1.5 font-bold cursor-pointer ${
                      reportLang === 'bn' ? 'bg-[#0F2744] text-white' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    বাংলা
                  </button>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black border flex items-center gap-1 ${
                    reportData.reconciliation.isReconciled
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-rose-50 text-rose-800 border-rose-200'
                  }`}
                >
                  {reportData.reconciliation.isReconciled ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : (
                    <AlertTriangle className="w-3 h-3" />
                  )}
                  <span>
                    {reportData.reconciliation.isReconciled ? 'Reconciled' : 'Review Needed'}
                  </span>
                </span>

                {auditCode && (
                  <span className="hidden xl:inline text-[10px] font-mono text-slate-500">
                    Audit: {auditCode}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="hidden sm:inline-flex items-center gap-1 bg-white border border-slate-300 rounded-lg px-1.5 py-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(60, z - 10))}
                    className="p-0.5 hover:bg-slate-100 rounded cursor-pointer"
                    aria-label="Zoom out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="font-mono font-bold w-10 text-center text-[11px]">{zoom}%</span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(130, z + 10))}
                    className="p-0.5 hover:bg-slate-100 rounded cursor-pointer"
                    aria-label="Zoom in"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={loading}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
                  title="Refresh snapshot from database"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>

                <button
                  type="button"
                  onClick={triggerPrintOrPdf}
                  className="px-3 py-1.5 rounded-lg bg-[#0F2744] hover:bg-[#1E3A5F] text-white font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>

                <button
                  type="button"
                  onClick={triggerPrintOrPdf}
                  className="px-3.5 py-1.5 rounded-lg bg-[#881337] hover:bg-[#9F1239] text-white font-black flex items-center gap-1.5 cursor-pointer"
                  title={`Save as PDF: ${filename}`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
              </div>
            </div>

            {/* Filename & Save-as-PDF helper strip */}
            <div className="px-4 py-1.5 bg-amber-50 border-b border-amber-200 text-[10px] text-amber-950 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <span>
                In the print dialog, select <strong>Destination: Save as PDF</strong> for razor-sharp vector English &amp; বাংলা shaping.
              </span>
              <span className="font-mono font-bold truncate max-w-full">{filename}</span>
            </div>

            {/* A4 Preview Iframe */}
            <div className="flex-1 bg-slate-200 overflow-auto">
              <div
                style={{
                  transform: `scale(${zoom / 100})`,
                  transformOrigin: 'top center',
                  width: `${10000 / zoom}%`,
                  height: '100%',
                }}
              >
                <iframe
                  ref={iframeRef}
                  title="Official Financial Report Preview"
                  srcDoc={reportHtml}
                  className="w-full h-full min-h-[700px] border-0 bg-slate-200"
                />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
