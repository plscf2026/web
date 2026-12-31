import React, { useEffect, useState } from 'react';
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Download,
  RefreshCw,
  FileText,
  Eye,
  Lock,
  CheckCircle2,
  XCircle,
  Upload,
  History,
} from 'lucide-react';
import {
  FinanceDocumentPublicVisibility,
  FinanceDocumentType,
  FinanceExpenseDocument,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { FINANCE_DOCUMENT_TYPE_LABELS } from '../../../utils/centralFinanceRules';
import { Language } from '../../../types';

interface FinanceDocumentViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  documents: FinanceExpenseDocument[];
  initialDocumentId?: string;
  expenseCode: string;
  language?: Language;
  isAdminMode?: boolean;
  readOnly?: boolean;
  onUpdated?: () => void;
}

export const FinanceDocumentViewerModal: React.FC<FinanceDocumentViewerModalProps> = ({
  isOpen,
  onClose,
  documents,
  initialDocumentId,
  expenseCode,
  language = 'en',
  isAdminMode = true,
  readOnly = false,
  onUpdated,
}) => {
  const isBn = language === 'bn';
  const currentDocs = documents.filter((d) => d.is_current);
  const historyDocs = documents.filter((d) => !d.is_current);

  const [selectedId, setSelectedId] = useState<string>(() => initialDocumentId || currentDocs[0]?.id || '');
  const [signedUrl, setSignedUrl] = useState<string>('');
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [urlError, setUrlError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showHistory, setShowHistory] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [replaceReason, setReplaceReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const activeDoc =
    documents.find((d) => d.id === selectedId) || currentDocs[0] || documents[0] || null;

  useEffect(() => {
    if (isOpen) {
      setSelectedId(initialDocumentId || currentDocs[0]?.id || documents[0]?.id || '');
      setZoom(1);
    }
  }, [isOpen, initialDocumentId]);

  useEffect(() => {
    if (!isOpen || !activeDoc) return;
    let cancelled = false;
    setLoadingUrl(true);
    setUrlError('');
    setSignedUrl('');

    const loader = isAdminMode
      ? CentralFinanceService.getAdminDocumentSignedUrl(activeDoc.storage_path)
      : CentralFinanceService.getPublicDocumentSignedUrl(activeDoc.id);

    loader.then((res) => {
      if (cancelled) return;
      if (res.signedUrl) {
        setSignedUrl(res.signedUrl);
      } else {
        setUrlError(res.error || 'Unable to load signed document URL.');
      }
      setLoadingUrl(false);
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeDoc?.id, activeDoc?.storage_path, isAdminMode]);

  if (!isOpen || !activeDoc) return null;

  const isPdf = activeDoc.mime_type === 'application/pdf' || activeDoc.file_format === 'PDF';

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isAdminMode) return;
    setActionBusy(true);
    const res = await CentralFinanceService.uploadAndAttachDocument({
      expenseId: activeDoc.expense_id,
      expenseCode,
      file,
      documentType: activeDoc.document_type as FinanceDocumentType,
      receiptNumber: activeDoc.receipt_number || undefined,
      publicVisibility: activeDoc.public_visibility,
      replaceDocumentId: activeDoc.id,
      replaceReason: replaceReason.trim() || 'Updated supporting document',
    });
    setActionBusy(false);
    setReplacing(false);
    setReplaceReason('');
    if (res.success && res.document) {
      setSelectedId(res.document.id);
      onUpdated?.();
    } else if (res.error) {
      setUrlError(res.error);
    }
  };

  const handlePolicyChange = async (updates: {
    verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED';
    publicVisibility?: FinanceDocumentPublicVisibility;
  }) => {
    setActionBusy(true);
    await CentralFinanceService.updateDocumentPolicy(activeDoc.id, {
      ...updates,
      reason: 'Updated via document viewer',
    });
    setActionBusy(false);
    onUpdated?.();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[80] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-sky-500/20 text-sky-300">
                {activeDoc.document_code}
              </span>
              <span className="text-xs sm:text-sm font-bold truncate">
                {FINANCE_DOCUMENT_TYPE_LABELS[activeDoc.document_type]?.[isBn ? 'bn' : 'en'] ||
                  activeDoc.document_type}
              </span>
              {!activeDoc.is_current && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                  REPLACED HISTORY
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-300 truncate mt-0.5">
              {expenseCode} • {activeDoc.original_filename} ({Math.max(1, Math.round(activeDoc.file_size_bytes / 1024))} KB)
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            aria-label="Close document viewer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50">
          {/* Thumbnail / Attachment Switcher */}
          {currentDocs.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {currentDocs.map((doc) => (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(doc.id);
                    setZoom(1);
                  }}
                  className={`px-3 py-2 rounded-xl border text-left shrink-0 transition cursor-pointer min-h-[44px] ${
                    activeDoc.id === doc.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-[11px] font-bold flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {FINANCE_DOCUMENT_TYPE_LABELS[doc.document_type]?.[isBn ? 'bn' : 'en'] || doc.document_type}
                    </span>
                  </div>
                  <div className="text-[10px] opacity-75 font-mono">
                    {doc.document_code} • {doc.public_visibility}
                  </div>
                </button>
              ))}
            </div>
          )}

          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white p-3 rounded-2xl border border-slate-200">
            <div className="flex items-center gap-1.5">
              {!isPdf && (
                <>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer min-h-[38px]"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ছোট' : 'Zoom Out'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer min-h-[38px]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{Math.round(zoom * 100)}%</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(3, z + 0.25))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1 cursor-pointer min-h-[38px]"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                    <span>{isBn ? 'বড়' : 'Zoom In'}</span>
                  </button>
                </>
              )}
              {signedUrl && (
                <a
                  href={signedUrl}
                  download={activeDoc.original_filename}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-bold flex items-center gap-1.5 hover:bg-slate-800 min-h-[38px]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isBn ? 'ডাউনলোড' : 'Download'}</span>
                </a>
              )}
            </div>

            {isAdminMode && !readOnly && (
              <div className="flex flex-wrap items-center gap-2">
                {activeDoc.is_current && (
                  <button
                    type="button"
                    onClick={() => setReplacing((r) => !r)}
                    className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[38px]"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ডকুমেন্ট পরিবর্তন' : 'Replace Document'}</span>
                  </button>
                )}
                {historyDocs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowHistory((h) => !h)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[38px]"
                  >
                    <History className="w-3.5 h-3.5" />
                    <span>
                      {isBn ? `ইতিহাস (${historyDocs.length})` : `History (${historyDocs.length})`}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Replace Document Drawer */}
          {isAdminMode && !readOnly && replacing && (
            <div className="bg-amber-50 border border-amber-300 rounded-2xl p-4 space-y-3">
              <p className="text-xs font-bold text-amber-950">
                {isBn
                  ? 'নতুন ডকুমেন্ট আপলোড করলে পূর্বেরটি ইতিহাসে সংরক্ষিত থাকবে।'
                  : 'Replacing preserves the previous version in Document History.'}
              </p>
              <input
                type="text"
                value={replaceReason}
                onChange={(e) => setReplaceReason(e.target.value)}
                placeholder={isBn ? 'পরিবর্তনের কারণ লিখুন...' : 'Reason for replacing document...'}
                className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
              />
              <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>{actionBusy ? 'Uploading...' : 'Select Replacement File (Image/PDF)'}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={handleReplaceFile}
                  disabled={actionBusy}
                  className="hidden"
                />
              </label>
            </div>
          )}

          {/* Admin Document Verification & Public Visibility Controls */}
          {isAdminMode && !readOnly && activeDoc.is_current && (
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-700">Verification:</span>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handlePolicyChange({ verificationStatus: 'VERIFIED' })}
                  className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 cursor-pointer border ${
                    activeDoc.verification_status === 'VERIFIED'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Verified</span>
                </button>
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => handlePolicyChange({ verificationStatus: 'REJECTED' })}
                  className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1 cursor-pointer border ${
                    activeDoc.verification_status === 'REJECTED'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Rejected</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-700 flex items-center gap-1">
                  {activeDoc.public_visibility === 'ADMIN_ONLY' ? (
                    <Lock className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <Eye className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  <span>Public Visibility:</span>
                </span>
                <select
                  value={activeDoc.public_visibility}
                  disabled={actionBusy}
                  onChange={(e) =>
                    handlePolicyChange({
                      publicVisibility: e.target.value as FinanceDocumentPublicVisibility,
                    })
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
                >
                  <option value="ADMIN_ONLY">Admin Only (Private)</option>
                  <option value="APPROVED_PUBLIC_PREVIEW">Approved Public Preview</option>
                  <option value="PUBLIC">Public</option>
                </select>
              </div>
            </div>
          )}

          {/* Main Viewer Area */}
          <div className="bg-slate-900 rounded-2xl border border-slate-800 min-h-[340px] max-h-[60vh] overflow-auto flex items-center justify-center p-4">
            {loadingUrl ? (
              <div className="text-slate-300 text-xs flex items-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" />
                <span>{isBn ? 'সুরক্ষিত লিংক তৈরি হচ্ছে...' : 'Generating secure signed preview...'}</span>
              </div>
            ) : urlError ? (
              <div className="text-rose-300 text-xs text-center max-w-md space-y-1">
                <p className="font-bold">{isBn ? 'ডকুমেন্ট প্রিভিউ লোড করা যায়নি' : 'Unable to preview document'}</p>
                <p className="text-slate-400">{urlError}</p>
              </div>
            ) : isPdf ? (
              <iframe
                src={signedUrl}
                title={activeDoc.original_filename}
                className="w-full h-[55vh] rounded-xl bg-white"
              />
            ) : (
              <img
                src={signedUrl}
                alt={activeDoc.original_filename}
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                className="max-w-full max-h-[54vh] object-contain rounded-lg transition-transform duration-150"
              />
            )}
          </div>

          {/* Replaced Document History */}
          {showHistory && historyDocs.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
              <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                {isBn ? 'পূর্ববর্তী ডকুমেন্ট ইতিহাস' : 'Previous Document Versions'}
              </h4>
              <div className="space-y-2">
                {historyDocs.map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => setSelectedId(h.id)}
                    className="w-full text-left p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 flex items-center justify-between text-xs cursor-pointer"
                  >
                    <span>
                      <strong className="font-mono">{h.document_code}</strong> • {h.original_filename}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {new Date(h.uploaded_at).toLocaleString()}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
