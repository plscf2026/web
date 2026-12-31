import React, { useEffect, useState } from 'react';
import {
  X,
  ArrowRight,
  ArrowLeftRight,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Upload,
  FileText,
  Info,
} from 'lucide-react';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { formatBdtExact } from '../../../utils/centralFinanceRules';
import { Language } from '../../../types';

interface BankToCashTransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableBankBalance: number;
  availableCashBalance: number;
  language?: Language;
  onSuccess: (txCode?: string) => void;
}

export const BankToCashTransferModal: React.FC<BankToCashTransferModalProps> = ({
  isOpen,
  onClose,
  availableBankBalance,
  availableCashBalance,
  language = 'en',
  onSuccess,
}) => {
  const isBn = language === 'bn';
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [amount, setAmount] = useState('');
  const [sourceBankAccount, setSourceBankAccount] = useState('Reunion Treasury Account');
  const [referenceNo, setReferenceNo] = useState('');
  const [withdrawnBy, setWithdrawnBy] = useState('');
  const [receivedBy, setReceivedBy] = useState('');
  const [remarks, setRemarks] = useState('');
  const [docFile, setDocFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [successCode, setSuccessCode] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setSuccessCode(null);
    setTransferDate(new Date().toISOString().split('T')[0]);
    setAmount('');
    setReferenceNo('');
    setWithdrawnBy('');
    setReceivedBy('');
    setRemarks('');
    setDocFile(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, busy, onClose]);

  if (!isOpen) return null;

  const numericAmt = Math.max(0, Number(amount) || 0);
  const exceedsBank = numericAmt > availableBankBalance;
  const afterBank = availableBankBalance - numericAmt;
  const afterCash = availableCashBalance + numericAmt;
  const combinedTotal = availableBankBalance + availableCashBalance;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');

    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setError(isBn ? 'সঠিক পরিমাণ (০ এর বেশি) লিখুন।' : 'Please enter a valid amount greater than ৳0.00.');
      return;
    }
    if (exceedsBank) {
      setError(
        `Transfer amount (${formatBdtExact(numericAmt)}) exceeds Available Bank Balance (${formatBdtExact(availableBankBalance)}).`
      );
      return;
    }
    if (!sourceBankAccount.trim()) {
      setError(isBn ? 'ব্যাংক অ্যাকাউন্টের নাম লিখুন।' : 'Source Bank Account is required.');
      return;
    }
    if (!withdrawnBy.trim() || !receivedBy.trim()) {
      setError(
        isBn
          ? 'যিনি উত্তোলন করেছেন ও যিনি গ্রহণ করেছেন উভয়ের নাম লিখুন।'
          : 'Both "Withdrawn By" and "Received By" names are required.'
      );
      return;
    }

    setBusy(true);
    try {
      let supportingDocPath: string | null = null;
      let supportingDocFilename: string | null = null;
      if (docFile) {
        const up = await CentralFinanceService.uploadTransferDocument(docFile);
        if (!up.success) {
          setError(up.error || 'Failed to upload supporting document.');
          setBusy(false);
          return;
        }
        supportingDocPath = up.storagePath || null;
        supportingDocFilename = up.filename || docFile.name;
      }

      const descriptionParts = [
        `Bank → Cash withdrawal (${sourceBankAccount.trim()})`,
        `Withdrawn by: ${withdrawnBy.trim()}`,
        `Received by: ${receivedBy.trim()}`,
        remarks.trim() ? `Remarks: ${remarks.trim()}` : '',
      ].filter(Boolean);

      const res = await CentralFinanceService.saveCashTransaction({
        transactionType: 'BANK_TO_CASH',
        transactionDate: transferDate,
        amount: numericAmt,
        referenceNo: referenceNo.trim() || null,
        description: descriptionParts.join(' · '),
        sourceBankAccount: sourceBankAccount.trim(),
        withdrawnBy: withdrawnBy.trim(),
        receivedBy: receivedBy.trim(),
        remarks: remarks.trim() || null,
        supportingDocPath,
        supportingDocFilename,
      });

      if (!res.success) {
        setError(res.error || 'Failed to complete Bank-to-Cash transfer.');
        setBusy(false);
        return;
      }

      const code = res.cashTransaction?.cash_code;
      setSuccessCode(code || 'COMPLETED');
      onSuccess(code);
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err: any) {
      setError(err?.message || 'Unexpected error while saving transfer.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Transfer Bank to Cash"
      className="fixed inset-0 z-[75] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        className="bg-white w-full h-full sm:h-auto sm:max-h-[92dvh] sm:max-w-xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 text-indigo-300 flex items-center justify-center shrink-0">
              <ArrowLeftRight className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black truncate">
                {isBn ? 'ব্যাংক থেকে নগদ ট্রান্সফার' : 'Transfer Bank to Cash'}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {isBn
                  ? 'অভ্যন্তরীণ তহবিল স্থানান্তর — আয় বা ব্যয় হিসেবে গণ্য হয় না'
                  : 'Internal fund transfer — never counted as income or expense'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close transfer modal"
            className="min-h-[42px] min-w-[42px] rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Accounting Rule Banner */}
          <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-950 text-[11px] flex items-start gap-2">
            <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
            <span>
              <strong>Internal Transfer Rule:</strong> Records one linked transfer ID affecting both accounts atomically. Does <strong>not</strong> increase revenue, donations, or actual expenses.
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Transfer Date *</label>
              <input
                type="date"
                required
                value={transferDate}
                onChange={(e) => setTransferDate(e.target.value)}
                className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-slate-300 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Amount (BDT) *{' '}
                <span className="font-mono text-[10px] text-slate-500 font-normal">
                  (Max {formatBdtExact(availableBankBalance)})
                </span>
              </label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 100000.00"
                className={`w-full px-3 py-2.5 min-h-[42px] rounded-xl border font-mono font-black focus:outline-none focus:ring-2 ${
                  exceedsBank
                    ? 'border-rose-400 bg-rose-50 text-rose-900 focus:ring-rose-500'
                    : 'border-slate-300 focus:ring-indigo-500'
                }`}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Source Bank Account *</label>
              <input
                type="text"
                required
                value={sourceBankAccount}
                onChange={(e) => setSourceBankAccount(e.target.value)}
                placeholder="e.g. Southeast Bank Ltd. (0119...)"
                className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-slate-300 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Reference Number (Cheque / Slip)</label>
              <input
                type="text"
                value={referenceNo}
                onChange={(e) => setReferenceNo(e.target.value)}
                placeholder="e.g. CHQ-00142"
                className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-slate-300 font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">Withdrawn By *</label>
              <input
                type="text"
                required
                value={withdrawnBy}
                onChange={(e) => setWithdrawnBy(e.target.value)}
                placeholder="Name of person withdrawing"
                className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-slate-300 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Received By *</label>
              <input
                type="text"
                required
                value={receivedBy}
                onChange={(e) => setReceivedBy(e.target.value)}
                placeholder="Cash custodian name"
                className="w-full px-3 py-2.5 min-h-[42px] rounded-xl border border-slate-300 font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">Remarks / Purpose</label>
            <textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="e.g. Withdrawn for event venue cash payments..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Optional Supporting Document */}
          <div>
            <label className="font-bold text-slate-700 block mb-1">Supporting Document (Optional)</label>
            <label className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer transition-colors">
              <div className="flex items-center gap-2 min-w-0">
                {docFile ? (
                  <FileText className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : (
                  <Upload className="w-4 h-4 text-slate-500 shrink-0" />
                )}
                <span className="truncate font-medium text-slate-700">
                  {docFile ? docFile.name : 'Upload withdrawal slip / cheque photo / PDF'}
                </span>
              </div>
              {docFile && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    setDocFile(null);
                  }}
                  className="text-rose-600 font-bold text-[10px] hover:underline shrink-0"
                >
                  Remove
                </button>
              )}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => setDocFile(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>
          </div>

          {/* Live Before -> After Balance Preview */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3.5 space-y-2 font-mono text-[11px] tabular-nums">
            <div className="font-sans text-[10px] font-black uppercase tracking-wider text-slate-500">
              Live Atomic Impact Preview
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-sans font-semibold text-slate-700">Available Bank:</span>
              <span className="flex items-center gap-1.5">
                <strong>{formatBdtExact(availableBankBalance)}</strong>
                <ArrowRight className="w-3 h-3 text-slate-400" />
                <strong className={exceedsBank ? 'text-rose-700' : 'text-blue-800'}>
                  {formatBdtExact(afterBank)}
                </strong>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-sans font-semibold text-slate-700">Available Cash:</span>
              <span className="flex items-center gap-1.5">
                <strong>{formatBdtExact(availableCashBalance)}</strong>
                <ArrowRight className="w-3 h-3 text-slate-400" />
                <strong className="text-emerald-700">{formatBdtExact(afterCash)}</strong>
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200">
              <span className="font-sans font-semibold text-slate-700">Combined Available Funds:</span>
              <strong className="text-slate-900">
                {formatBdtExact(combinedTotal)} (Unchanged)
              </strong>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 font-semibold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successCode && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Transfer completed atomically! Ref: <strong className="font-mono">{successCode}</strong></span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-slate-700 font-bold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || exceedsBank || numericAmt <= 0 || Boolean(successCode)}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-black inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Processing...</span>
                </>
              ) : (
                <>
                  <ArrowLeftRight className="w-4 h-4" />
                  <span>Confirm Bank → Cash Transfer</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
