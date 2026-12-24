import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  Loader2,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import {
  UnifiedExportCardItem,
  UnifiedExportProgress,
  UnifiedExportSettings,
  UnifiedExportValidationSummary,
  UnifiedPdfExportResult,
} from '../../../types/unifiedIdCardExport';
import {
  computeExpectedPageCount,
  computeSerialRangeLabel,
  formatCardSizeLabel,
} from '../../../utils/unifiedIdCardExport';

interface UnifiedExportValidationModalProps {
  isOpen: boolean;
  title: string;
  selectedCards: UnifiedExportCardItem[];
  validation: UnifiedExportValidationSummary;
  settings: UnifiedExportSettings;
  isExporting: boolean;
  progress: UnifiedExportProgress | null;
  exportResult: UnifiedPdfExportResult | null;
  onClose: () => void;
  onCancelExport: () => void;
  onStartExport: (excludeProblematic: boolean) => void;
  onTriggerReadyDownload: () => void;
}

export const UnifiedExportValidationModal: React.FC<UnifiedExportValidationModalProps> = ({
  isOpen,
  title,
  selectedCards,
  validation,
  settings,
  isExporting,
  progress,
  exportResult,
  onClose,
  onCancelExport,
  onStartExport,
  onTriggerReadyDownload,
}) => {
  if (!isOpen) return null;

  const readyCardsCount = validation.readyToExport;
  const serialRange = computeSerialRangeLabel(selectedCards);
  const expectedAllPages = computeExpectedPageCount(selectedCards.length, settings);
  const expectedReadyPages = computeExpectedPageCount(readyCardsCount, settings);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pre-Export Validation & PDF Generation"
    >
      <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              Pre-Export Validation &amp; Unified PDF Engine
            </div>
            <h3 className="text-base font-black">{title}</h3>
          </div>
          {!isExporting && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {/* Summary KPI Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-bold uppercase text-slate-500">Selected</div>
              <div className="text-lg font-black text-slate-900 tabular-nums">
                {validation.totalSelected}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div className="text-[10px] font-bold uppercase text-emerald-700">Ready</div>
              <div className="text-lg font-black text-emerald-800 tabular-nums">
                {validation.readyToExport}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="text-[10px] font-bold uppercase text-amber-700">Issues</div>
              <div className="text-lg font-black text-amber-800 tabular-nums">
                {validation.missingInfoCount}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
              <div className="text-[10px] font-bold uppercase text-rose-700">Dup. Serials</div>
              <div className="text-lg font-black text-rose-800 tabular-nums">
                {validation.duplicateSerialCount}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-bold uppercase text-slate-500">Missing Serial</div>
              <div className="text-lg font-black text-slate-900 tabular-nums">
                {validation.missingSerialCount}
              </div>
            </div>
          </div>

          {/* Export Configuration Summary */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block text-[10px] font-bold uppercase">
                Card Serial Range
              </span>
              <span className="font-mono font-black text-slate-900">{serialRange}</span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px] font-bold uppercase">
                Card Size &amp; Mode
              </span>
              <span className="font-bold text-slate-900">
                {formatCardSizeLabel(settings)} •{' '}
                {settings.layoutMode === 'print_sheet'
                  ? `${settings.paperSize} Sheet`
                  : 'Individual Page'}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block text-[10px] font-bold uppercase">
                Estimated PDF Pages
              </span>
              <span className="font-bold text-slate-900">
                {expectedAllPages} page(s) ({settings.sideLayout === 'front_and_back' ? 'Front+Back' : 'Front Only'})
              </span>
            </div>
          </div>

          {/* Validation Status Banner & Issue List */}
          {validation.canExportCleanly ? (
            <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <div className="font-bold">All {validation.totalSelected} selected cards passed validation.</div>
                <div className="text-emerald-700">
                  Unique Card Serial Nos verified, photos &amp; QR tokens present, sorted strictly in global Card Serial No order.
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-4 space-y-3">
              <div className="flex items-start gap-2.5 text-xs text-amber-950">
                <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-black">
                    {validation.missingInfoCount} card(s) have missing info, missing/duplicate serial numbers, or review flags.
                  </div>
                  <p className="text-amber-800 mt-0.5">
                    Incomplete cards are never silently dropped or auto-renumbered. Choose to export only clean cards or include all selected cards in one PDF.
                  </p>
                </div>
              </div>

              {validation.duplicateSerials.length > 0 && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <XCircle className="w-4 h-4 text-rose-600" />
                    Duplicate Serial Numbers Detected:
                  </div>
                  {validation.duplicateSerials.slice(0, 10).map((d) => (
                    <div key={d.serialFormatted} className="font-mono text-[11px]">
                      Serial #{d.serialFormatted} → {d.registrationIds.join(', ')}
                    </div>
                  ))}
                </div>
              )}

              <div className="max-h-44 overflow-y-auto bg-white rounded-xl border border-amber-200 divide-y divide-slate-100">
                {validation.issues.slice(0, 50).map((issue, idx) => (
                  <div
                    key={`${issue.cardKey}-${issue.code}-${idx}`}
                    className="px-3 py-2 text-[11px] flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <span className="font-bold text-slate-900">{issue.participantName}</span>{' '}
                      <span className="font-mono text-slate-500">({issue.registrationId})</span>
                      <p className="text-slate-600">{issue.message}</p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        issue.severity === 'error'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      #{issue.cardSerialFormatted}
                    </span>
                  </div>
                ))}
                {validation.issues.length > 50 && (
                  <div className="px-3 py-2 text-[11px] text-slate-500 bg-slate-50">
                    Showing first 50 of {validation.issues.length} validation notices.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Live Background Export Progress */}
          {(isExporting || progress) && (
            <div className="rounded-2xl bg-slate-900 text-white p-4 space-y-2.5 border border-slate-800">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="flex items-center gap-2">
                  {isExporting ? (
                    <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                  ) : progress?.phase === 'ready' ? (
                    <FileCheck2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-400" />
                  )}
                  <span>{progress?.message}</span>
                </span>
                <span className="font-mono text-emerald-400">{progress?.percent ?? 0}%</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    progress?.phase === 'error' ? 'bg-rose-500' : 'bg-emerald-500'
                  }`}
                  style={{ width: `${progress?.percent ?? 0}%` }}
                />
              </div>
            </div>
          )}

          {/* Export Ready Result Banner */}
          {exportResult && exportResult.success && exportResult.blob && (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-emerald-950">
                <div className="font-black text-sm flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>PDF Verified &amp; Download Ready</span>
                </div>
                <p className="text-emerald-800 mt-0.5 font-mono">
                  {exportResult.filename} • {exportResult.totalCardsExported} cards •{' '}
                  {exportResult.totalPages} pages •{' '}
                  {(exportResult.blob.size / (1024 * 1024)).toFixed(2)} MB
                </p>
              </div>
              <button
                type="button"
                onClick={onTriggerReadyDownload}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer shrink-0"
              >
                <Download className="w-4 h-4" />
                <span>Download Again</span>
              </button>
            </div>
          )}

          {exportResult && !exportResult.success && !exportResult.cancelled && (
            <div className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-900">
              <div className="font-bold">Export Failed: {exportResult.error}</div>
              <p className="mt-1 text-rose-700">
                No cards or serial numbers were altered. You can safely retry below.
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          {isExporting ? (
            <button
              type="button"
              onClick={onCancelExport}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Cancel Export
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          )}

          {!isExporting && (
            <div className="flex flex-wrap items-center gap-2">
              {!validation.canExportCleanly && readyCardsCount > 0 && (
                <button
                  type="button"
                  onClick={() => onStartExport(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    Export Ready Only ({readyCardsCount} cards, {expectedReadyPages}p)
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onStartExport(false)}
                disabled={selectedCards.length === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold shadow-sm cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>
                  {validation.canExportCleanly
                    ? `Generate One PDF (${selectedCards.length} cards)`
                    : `Include All Selected (${selectedCards.length} cards)`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
