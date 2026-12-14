import React, { useEffect, useState } from 'react';
import {
  X,
  AlertTriangle,
  ShieldCheck,
  Trash2,
  XCircle,
  Edit2,
  ArrowRight,
  FileText,
  Info,
} from 'lucide-react';
import {
  FinanceAccountHistoryItem,
  FinanceApprovalHistoryItem,
  FinanceAuditLogRecord,
  FinanceMutationImpactPreview,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import { Language } from '../../../types';

/* ── 1. SHARED 7-METRIC DATABASE-AUTHORITATIVE BEFORE -> AFTER PREVIEW ── */
export const FinancialImpactPreviewCard: React.FC<{
  preview: FinanceMutationImpactPreview | null;
  loading?: boolean;
  isBn?: boolean;
}> = ({ preview, loading, isBn = false }) => {
  if (loading) {
    return (
      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
        {isBn ? 'ডাটাবেস থেকে আর্থিক প্রভাব যাচাই হচ্ছে...' : 'Computing database-authoritative Before → After financial impact...'}
      </div>
    );
  }
  if (!preview) return null;

  const rows = [
    { label: 'Available Cash', b: preview.before.availableCashBalance, a: preview.after.availableCashBalance },
    { label: 'Available Bank Balance', b: preview.before.availableBankBalance, a: preview.after.availableBankBalance },
    { label: 'Pending Gateway Settlement', b: preview.before.pendingSettlement, a: preview.after.pendingSettlement },
    { label: 'Total Available Balance', b: preview.before.totalAvailableBalance, a: preview.after.totalAvailableBalance },
    { label: 'Total Expenses', b: preview.before.totalApprovedExpenses, a: preview.after.totalApprovedExpenses },
    { label: 'Registration Collection', b: preview.before.totalRegistrationCollection, a: preview.after.totalRegistrationCollection },
    { label: 'Donation Collection', b: preview.before.totalDonationCollection, a: preview.after.totalDonationCollection },
  ];

  const changedRows = rows.filter((r) => Math.abs((r.a ?? 0) - (r.b ?? 0)) > 0.005);
  const unchangedRows = rows.filter((r) => Math.abs((r.a ?? 0) - (r.b ?? 0)) <= 0.005);

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-black uppercase tracking-wider text-slate-700">
          {isBn ? 'আর্থিক প্রভাব পূর্বরূপ (ডাটাবেস)' : 'Database-Authoritative Financial Impact (Before → After)'}
        </span>
        {preview.allowed ? (
          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
            Safe to Apply
          </span>
        ) : (
          <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
            Blocked
          </span>
        )}
      </div>

      {!preview.allowed && preview.blockedReason && (
        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 font-bold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{preview.blockedReason}</span>
        </div>
      )}

      {changedRows.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {changedRows.map((r) => {
            const diff = r.a - r.b;
            return (
              <div
                key={r.label}
                className="p-2.5 rounded-xl bg-white border-2 border-sky-300 shadow-2xs space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase text-slate-700">{r.label}</span>
                  <span
                    className={`text-[10px] font-mono font-black ${
                      diff > 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {diff > 0 ? '+' : ''}
                    {formatBdtAmount(diff)}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-slate-900 flex-wrap">
                  <span className="text-slate-500">{formatBdtAmount(r.b)}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="text-sky-900 font-black">{formatBdtAmount(r.a)}</span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] text-slate-500 italic">
          No aggregate balance delta detected for the current parameters.
        </p>
      )}

      {unchangedRows.length > 0 && (
        <div className="pt-1.5 border-t border-slate-200/80 flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
          <span className="font-bold text-slate-600">Unchanged:</span>
          {unchangedRows.map((r) => (
            <span key={r.label}>
              {r.label}: <strong className="font-mono text-slate-700">{formatBdtAmount(r.b)}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
};

/* ── 2. FULL DETAILS & ENTITY AUDIT HISTORY MODAL ── */
export const FinanceTxDetailAndAuditModal: React.FC<{
  item: FinanceAccountHistoryItem | null;
  initialTab?: 'DETAILS' | 'AUDIT';
  onClose: () => void;
  onViewReceipt?: (item: FinanceAccountHistoryItem) => void;
  language?: Language;
}> = ({ item, initialTab = 'DETAILS', onClose, onViewReceipt, language = 'en' }) => {
  const [tab, setTab] = useState<'DETAILS' | 'AUDIT'>(initialTab);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditLogs, setAuditLogs] = useState<FinanceAuditLogRecord[]>([]);
  const [approvalHistory, setApprovalHistory] = useState<FinanceApprovalHistoryItem[]>([]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, item?.entity_id]);

  useEffect(() => {
    if (!item) return;
    let active = true;
    setLoadingAudit(true);
    const secondary =
      item.entity_kind === 'AUDIT_DELETED'
        ? item.raw_payload?.deleted_entity_id
        : item.raw_payload?.cash_transaction_id || item.raw_payload?.donation_id || null;
    CentralFinanceService.getEntityAuditHistory(item.entity_id, secondary).then((res) => {
      if (!active) return;
      setAuditLogs(res.auditLogs);
      setApprovalHistory(res.approvalHistory);
      setLoadingAudit(false);
    });
    return () => {
      active = false;
    };
  }, [item?.entity_id, item?.entity_kind]);

  if (!item) return null;
  const isBn = language === 'bn';

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                {item.tx_code}
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-200">
                {item.transaction_type.replace(/_/g, ' ')}
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-200">
                {item.payment_status}
              </span>
            </div>
            <h3 className="text-sm sm:text-base font-black mt-1 truncate">{item.description}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-300 hover:text-white cursor-pointer"
            aria-label="Close transaction details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Subtabs */}
        <div className="px-5 pt-3 bg-slate-50 border-b border-slate-200 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('DETAILS')}
            className={`px-3.5 py-2 rounded-t-xl text-xs font-black cursor-pointer border-b-2 ${
              tab === 'DETAILS'
                ? 'border-slate-900 text-slate-900 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {isBn ? 'বিস্তারিত তথ্য' : 'Transaction Details'}
          </button>
          <button
            type="button"
            onClick={() => setTab('AUDIT')}
            className={`px-3.5 py-2 rounded-t-xl text-xs font-black cursor-pointer border-b-2 flex items-center gap-1.5 ${
              tab === 'AUDIT'
                ? 'border-slate-900 text-slate-900 bg-white'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>
              {isBn ? 'অডিট ইতিহাস' : 'Audit History'} ({auditLogs.length + approvalHistory.length})
            </span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {tab === 'DETAILS' ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] font-bold uppercase text-emerald-700 block">Credit</span>
                  <strong className="text-base font-mono font-black text-emerald-950">
                    {formatBdtAmount(item.credit_amount)}
                  </strong>
                </div>
                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200">
                  <span className="text-[10px] font-bold uppercase text-rose-700 block">Debit</span>
                  <strong className="text-base font-mono font-black text-rose-950">
                    {formatBdtAmount(item.debit_amount)}
                  </strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-900 text-white col-span-2 sm:col-span-1">
                  <span className="text-[10px] font-bold uppercase text-slate-300 block">Running Balance</span>
                  <strong className="text-base font-mono font-black text-amber-300">
                    {formatBdtAmount(item.running_balance)}
                  </strong>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <p>
                    <strong className="text-slate-600">Date & Time:</strong>{' '}
                    <span className="font-mono">{item.tx_date}</span>{' '}
                    {item.tx_at ? `(${new Date(item.tx_at).toLocaleTimeString()})` : ''}
                  </p>
                  <p>
                    <strong className="text-slate-600">Lifecycle State:</strong>{' '}
                    <span className="font-bold">{item.lifecycle_state}</span>
                  </p>
                  {item.party_name && (
                    <p>
                      <strong className="text-slate-600">Party / Person:</strong> {item.party_name}{' '}
                      {item.party_mobile ? `(${item.party_mobile})` : ''}
                    </p>
                  )}
                  <p>
                    <strong className="text-slate-600">Source / Method:</strong> {item.payment_source} •{' '}
                    {item.payment_method}
                  </p>
                  {item.reference_no && (
                    <p>
                      <strong className="text-slate-600">Reference:</strong>{' '}
                      <span className="font-mono">{item.reference_no}</span>
                    </p>
                  )}
                  {item.linked_bank_settlement_ref && (
                    <p>
                      <strong className="text-slate-600">Linked Settlement Ref:</strong>{' '}
                      <span className="font-mono">{item.linked_bank_settlement_ref}</span>
                    </p>
                  )}
                  <p>
                    <strong className="text-slate-600">Created By:</strong> {item.created_by_name} (
                    {new Date(item.created_at).toLocaleString()})
                  </p>
                  {item.last_modified_by && (
                    <p>
                      <strong className="text-slate-600">Last Modified:</strong> {item.last_modified_by}{' '}
                      {item.last_modified_at ? `(${new Date(item.last_modified_at).toLocaleString()})` : ''}
                    </p>
                  )}
                </div>

                {(item.gross_amount !== null && item.gross_amount !== undefined) && (
                  <div className="pt-2 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div>
                      <span className="text-slate-500 block">Gross Collection</span>
                      <strong className="font-mono">{formatBdtAmount(item.gross_amount)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Gateway Charge</span>
                      <strong className="font-mono">{formatBdtAmount(item.gateway_charge ?? 0)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Settled Amount</span>
                      <strong className="font-mono text-emerald-700">{formatBdtAmount(item.settled_amount ?? 0)}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Outstanding</span>
                      <strong className="font-mono text-amber-800">{formatBdtAmount(item.outstanding_amount ?? 0)}</strong>
                    </div>
                  </div>
                )}

                {item.receipt_count > 0 && onViewReceipt && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => onViewReceipt(item)}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>View Attached Receipt ({item.receipt_count})</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : loadingAudit ? (
            <p className="text-center py-6 text-slate-400">Loading immutable audit trail...</p>
          ) : auditLogs.length === 0 && approvalHistory.length === 0 ? (
            <p className="text-center py-6 text-slate-400">
              No modification or audit events recorded for this transaction yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {auditLogs.map((log) => (
                <div key={log.id} className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-bold text-slate-900">
                      <span className="font-mono text-indigo-700">{log.audit_code}</span> • {log.action}
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">
                      {log.performed_by_name} • {new Date(log.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-slate-700">
                    <strong>Reason:</strong> {log.reason}
                  </p>
                </div>
              ))}
              {approvalHistory.map((h) => (
                <div key={h.id} className="p-3 rounded-2xl bg-indigo-50/50 border border-indigo-200 flex justify-between gap-2">
                  <div>
                    <strong className="text-indigo-950">
                      {h.decision}: {h.previous_status} → {h.new_status}
                    </strong>
                    {h.reason && <p className="text-slate-600">{h.reason}</p>}
                  </div>
                  <div className="text-right text-[10px] text-slate-500 font-mono">
                    <div>{h.reviewer_name}</div>
                    <div>{new Date(h.reviewed_at).toLocaleString()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ── 3. VOID / DELETE / AUTHORIZED REFUND CONFIRMATION DIALOG ── */
export const FinanceTxVoidDeleteModal: React.FC<{
  item: FinanceAccountHistoryItem | null;
  mode: 'VOID' | 'DELETE' | 'AUTHORIZED_REFUND' | null;
  onClose: () => void;
  onCompleted: () => void;
  language?: Language;
}> = ({ item, mode, onClose, onCompleted, language = 'en' }) => {
  const isBn = language === 'bn';
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<FinanceMutationImpactPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!item || !mode) return;
    setReason('');
    setError('');
    setLoadingPreview(true);
    CentralFinanceService.previewTxMutation(item.entity_kind, mode, item.entity_id, {}).then((res) => {
      setPreview(res);
      setLoadingPreview(false);
    });
  }, [item?.entity_id, item?.entity_kind, mode]);

  if (!item || !mode) return null;

  const isDelete = mode === 'DELETE';
  const isRefund = mode === 'AUTHORIZED_REFUND';

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 5) {
      setError('Please enter a verifiable reason (at least 5 characters).');
      return;
    }
    if (preview && !preview.allowed) {
      setError(preview.blockedReason || 'Operation blocked by financial integrity check.');
      return;
    }
    setSubmitting(true);
    setError('');

    let res: { success: boolean; error?: string } = { success: false, error: 'Unsupported action.' };
    if (item.entity_kind === 'HAND_CASH') {
      res = isDelete
        ? await CentralFinanceService.deleteHandCashCollection(item.entity_id, reason)
        : await CentralFinanceService.voidHandCashCollection(item.entity_id, reason);
    } else if (item.entity_kind === 'EXPENSE') {
      res = isDelete
        ? await CentralFinanceService.deleteExpense(item.entity_id, reason)
        : await CentralFinanceService.transitionExpense(item.entity_id, 'VOIDED', reason, undefined, false);
    } else if (item.entity_kind === 'CASH_LEDGER') {
      res = isDelete
        ? await CentralFinanceService.deleteCashTransaction(item.entity_id, reason)
        : await CentralFinanceService.voidCashTransaction(item.entity_id, reason);
    } else if (item.entity_kind === 'BANK_SETTLEMENT') {
      res = await CentralFinanceService.saveBankSettlement(
        isDelete ? { deleteId: item.entity_id, reason: reason.trim() } : { voidId: item.entity_id, reason: reason.trim() }
      );
    } else if (item.entity_kind === 'REIMBURSEMENT') {
      res = await CentralFinanceService.voidReimbursement(item.entity_id, reason);
    } else if (item.entity_kind === 'ADJUSTMENT') {
      res = await CentralFinanceService.manageAdjustment('VOID', { id: item.entity_id, reason: reason.trim() });
    } else if (item.entity_kind === 'ONLINE_REGISTRATION' || item.entity_kind === 'ONLINE_DONATION') {
      res = await CentralFinanceService.performOnlinePaymentAction(
        item.entity_kind,
        item.entity_id,
        'AUTHORIZED_REFUND',
        { reason: reason.trim() }
      );
    }

    setSubmitting(false);
    if (!res.success) {
      setError(res.error || 'Operation failed.');
      return;
    }
    onCompleted();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[75] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleConfirm}
        className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 sm:p-6 border border-slate-200 shadow-2xl space-y-4 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
              isDelete ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
            }`}>
              {isDelete ? <Trash2 className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
            </div>
            <div>
              <h4 className="text-sm font-black text-slate-900">
                {isDelete
                  ? `Delete Transaction (${item.tx_code})`
                  : isRefund
                  ? `Authorized Refund (${item.tx_code})`
                  : `Void Transaction (${item.tx_code})`}
              </h4>
              <p className="text-[11px] text-slate-500">
                {isDelete
                  ? 'Reverses active balance impact and preserves immutable snapshot in Audit Trail.'
                  : isRefund
                  ? 'Marks verified payment as refunded while preserving PayStation gateway record & audit history.'
                  : 'Logically reverses financial balance while keeping transaction visible as VOIDED.'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Original Transaction Summary */}
        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-1">
          <div className="flex justify-between font-bold text-slate-900">
            <span>{item.party_name || item.transaction_type}</span>
            <span className="font-mono">
              {formatBdtAmount(item.original_amount ?? Math.max(item.credit_amount, item.debit_amount))}
            </span>
          </div>
          <p className="text-[11px] text-slate-600">{item.description}</p>
          <p className="text-[10px] font-mono text-slate-500">
            Date: {item.tx_date} • Status: {item.payment_status}
          </p>
        </div>

        {/* DB-Authoritative 7-Metric Impact Preview */}
        <FinancialImpactPreviewCard preview={preview} loading={loadingPreview} isBn={isBn} />

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 font-bold">
            {error}
          </div>
        )}

        <div>
          <label className="text-[11px] font-black text-slate-800 block mb-1">
            Mandatory Audit Reason (min 5 characters) *
          </label>
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this transaction is being voided / deleted / refunded..."
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
            required
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || loadingPreview || reason.trim().length < 5 || (preview ? !preview.allowed : false)}
            className={`px-4 py-2.5 rounded-xl text-white font-black cursor-pointer disabled:opacity-50 ${
              isDelete ? 'bg-rose-600 hover:bg-rose-700' : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {submitting
              ? 'Processing...'
              : isDelete
              ? 'Confirm Delete & Audit Log'
              : isRefund
              ? 'Confirm Authorized Refund'
              : 'Confirm Void Transaction'}
          </button>
        </div>
      </form>
    </div>
  );
};

/* ── 4. INLINE EDIT / CORRECTION MODAL FOR TREASURY, SETTLEMENTS & ONLINE ADJUSTMENTS ── */
export const FinanceTxEditModal: React.FC<{
  item: FinanceAccountHistoryItem | null;
  onClose: () => void;
  onSaved: () => void;
  language?: Language;
}> = ({ item, onClose, onSaved, language = 'en' }) => {
  const isBn = language === 'bn';

  const [txType, setTxType] = useState('CASH_TO_BANK');
  const [amount, setAmount] = useState('');
  const [txDate, setTxDate] = useState('');
  const [refNo, setRefNo] = useState('');
  const [description, setDescription] = useState('');

  // Bank Settlement fields
  const [bankRef, setBankRef] = useState('');
  const [gwSettled, setGwSettled] = useState('');
  const [bankCredit, setBankCredit] = useState('');
  const [gwFee, setGwFee] = useState('');
  const [bankAccountLabel, setBankAccountLabel] = useState('');

  // Online Adjustment fields
  const [adjType, setAdjType] = useState<'ADDITION' | 'DEDUCTION'>('DEDUCTION');

  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<FinanceMutationImpactPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!item) return;
    setError('');
    setReason('');
    const raw = item.raw_payload || {};
    if (item.entity_kind === 'CASH_LEDGER') {
      setTxType(raw.transaction_type || item.transaction_type || 'CASH_RECEIVED');
      setAmount(String(raw.amount ?? Math.max(item.credit_amount, item.debit_amount)));
      setTxDate(raw.transaction_date || item.tx_date);
      setRefNo(raw.reference_no || item.reference_no || '');
      setDescription(raw.description || item.description);
    } else if (item.entity_kind === 'BANK_SETTLEMENT') {
      setAmount(String(raw.amount ?? item.credit_amount));
      setTxDate(raw.settlement_date || item.tx_date);
      setBankRef(raw.bank_reference || '');
      setRefNo(raw.transaction_reference || '');
      setGwSettled(String(raw.gateway_settled_amount ?? raw.amount ?? ''));
      setBankCredit(String(raw.bank_statement_credit ?? raw.amount ?? ''));
      setGwFee(String(raw.gateway_fee_deducted ?? 0));
      setBankAccountLabel(raw.bank_account_label || 'Reunion Treasury Account');
      setDescription(raw.description || item.description);
    } else if (item.entity_kind === 'ONLINE_REGISTRATION' || item.entity_kind === 'ONLINE_DONATION') {
      setAmount('0');
      setTxDate(new Date().toISOString().split('T')[0]);
      setAdjType('DEDUCTION');
    }
  }, [item]);

  // Live DB-authoritative preview while editing
  useEffect(() => {
    if (!item || !['CASH_LEDGER', 'BANK_SETTLEMENT'].includes(item.entity_kind)) {
      setPreview(null);
      return;
    }
    const numAmt = Number(amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0) return;

    let active = true;
    setLoadingPreview(true);
    const t = setTimeout(async () => {
      const res = await CentralFinanceService.previewTxMutation(
        item.entity_kind,
        'CORRECT',
        item.entity_id,
        item.entity_kind === 'CASH_LEDGER'
          ? { transactionType: txType, amount: numAmt }
          : { amount: numAmt }
      );
      if (active) {
        setPreview(res);
        setLoadingPreview(false);
      }
    }, 200);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [item?.entity_id, item?.entity_kind, txType, amount]);

  if (!item) return null;

  const isCashLedger = item.entity_kind === 'CASH_LEDGER';
  const isSettlement = item.entity_kind === 'BANK_SETTLEMENT';
  const isOnline = item.entity_kind === 'ONLINE_REGISTRATION' || item.entity_kind === 'ONLINE_DONATION';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (reason.trim().length < 5) {
      setError('Mandatory correction reason (min 5 characters) is required.');
      return;
    }
    if (preview && !preview.allowed) {
      setError(preview.blockedReason || 'Blocked by balance guard.');
      return;
    }
    const numAmt = Number(amount);
    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setError('Please enter a valid positive amount.');
      return;
    }

    setSubmitting(true);
    let res: { success: boolean; error?: string } = { success: false };
    if (isCashLedger) {
      res = await CentralFinanceService.updateCashTransaction(item.entity_id, {
        transactionType: txType,
        amount: numAmt,
        transactionDate: txDate,
        referenceNo: refNo.trim() || null,
        description: description.trim(),
        reason: reason.trim(),
      });
    } else if (isSettlement) {
      res = await CentralFinanceService.saveBankSettlement({
        id: item.entity_id,
        settlementDate: txDate,
        amount: numAmt,
        gatewaySettledAmount: gwSettled ? Number(gwSettled) : numAmt,
        bankStatementCredit: bankCredit ? Number(bankCredit) : numAmt,
        gatewayFeeDeducted: gwFee ? Number(gwFee) : 0,
        bankReference: bankRef.trim(),
        transactionReference: refNo.trim() || null,
        bankAccountLabel: bankAccountLabel.trim() || 'Reunion Treasury Account',
        description: description.trim(),
        reason: reason.trim(),
      });
    } else if (isOnline) {
      res = await CentralFinanceService.performOnlinePaymentAction(
        item.entity_kind as 'ONLINE_REGISTRATION' | 'ONLINE_DONATION',
        item.entity_id,
        'CREATE_ADJUSTMENT',
        {
          adjustmentType: adjType,
          amount: numAmt,
          effectiveDate: txDate,
          reason: reason.trim(),
        }
      );
    }

    setSubmitting(false);
    if (!res.success) {
      setError(res.error || 'Failed to save transaction correction.');
      return;
    }
    onSaved();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[75] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSave}
        className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 border border-slate-200 shadow-2xl space-y-4 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-sky-100 text-sky-900">
                {item.tx_code}
              </span>
              <span className="text-[11px] font-bold text-slate-500">
                {isOnline ? 'Traceable Online Adjustment' : 'Atomic Transaction Correction'}
              </span>
            </div>
            <h4 className="text-sm sm:text-base font-black text-slate-900 mt-1">
              {isCashLedger
                ? 'Correct Cash Ledger / Internal Transfer'
                : isSettlement
                ? 'Correct Verified Bank Settlement'
                : 'Create Traceable Adjustment for Online Record'}
            </h4>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {isOnline && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 flex items-start gap-2 text-[11px]">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              PayStation gateway payment records are immutable. This creates an approved traceable adjustment linked to{' '}
              <strong className="font-mono">{item.tx_code}</strong> without overwriting the original PayStation record.
            </span>
          </div>
        )}

        {isCashLedger && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Transaction Type</label>
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
              >
                <option value="CASH_TO_BANK">Cash-to-Bank Internal Transfer</option>
                <option value="BANK_TO_CASH">Bank-to-Cash Internal Transfer</option>
                <option value="CASH_RECEIVED">Other Cash Received</option>
                <option value="OPENING_BALANCE">Opening Cash Balance</option>
                <option value="CASH_ADJUSTMENT_ADD">Cash Adjustment (+)</option>
                <option value="CASH_ADJUSTMENT_DEDUCT">Cash Adjustment (-)</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Amount (BDT) *</label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Transaction Date *</label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Reference No.</label>
              <input
                type="text"
                value={refNo}
                onChange={(e) => setRefNo(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Description *</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
          </div>
        )}

        {isSettlement && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Settlement Date *</label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Net Settled Amount (BDT) *</label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Bank Reference *</label>
              <input
                type="text"
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Gateway Transaction Ref</label>
              <input
                type="text"
                value={refNo}
                onChange={(e) => setRefNo(e.target.value)}
                placeholder="Optional exact PayStation Trx ID"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Bank Statement Credit (BDT)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={bankCredit}
                onChange={(e) => setBankCredit(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Gateway Fee Deducted (BDT)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={gwFee}
                onChange={(e) => setGwFee(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Description *</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
          </div>
        )}

        {isOnline && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Adjustment Direction</label>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as 'ADDITION' | 'DEDUCTION')}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
              >
                <option value="DEDUCTION">Deduction (-)</option>
                <option value="ADDITION">Addition (+)</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Amount (BDT) *</label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Effective Date</label>
              <input
                type="date"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
              />
            </div>
          </div>
        )}

        {(isCashLedger || isSettlement) && (
          <FinancialImpactPreviewCard preview={preview} loading={loadingPreview} isBn={isBn} />
        )}

        {error && (
          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 font-bold">
            {error}
          </div>
        )}

        <div>
          <label className="text-[11px] font-black text-slate-800 block mb-1">
            Mandatory Correction Reason (min 5 characters) *
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why this financial correction is needed..."
            required
            className="w-full px-3 py-2 rounded-xl border border-slate-300"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || loadingPreview || reason.trim().length < 5 || (preview ? !preview.allowed : false)}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-black cursor-pointer inline-flex items-center gap-1.5"
          >
            <Edit2 className="w-3.5 h-3.5" />
            <span>{submitting ? 'Saving...' : 'Save Atomic Correction'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
