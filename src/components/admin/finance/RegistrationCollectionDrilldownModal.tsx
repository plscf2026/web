import React, { useEffect, useState } from 'react';
import {
  X,
  Search,
  Download,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Users,
  Wallet,
  CreditCard,
  AlertCircle,
} from 'lucide-react';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import {
  FinanceRegistrationCollectionBucket,
  FinanceRegistrationCollectionDetailItem,
} from '../../../types/centralFinance';
import { formatBdtExact } from '../../../utils/centralFinanceRules';
import { formatCsvRow } from '../../../utils/security';

interface RegistrationCollectionDrilldownModalProps {
  isOpen: boolean;
  bucket: FinanceRegistrationCollectionBucket | null;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

export const RegistrationCollectionDrilldownModal: React.FC<
  RegistrationCollectionDrilldownModalProps
> = ({ isOpen, bucket, title, subtitle, onClose }) => {
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [category, setCategory] = useState('all');
  const [paymentMethod, setPaymentMethod] = useState('all');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<FinanceRegistrationCollectionDetailItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [filteredTotal, setFilteredTotal] = useState(0);

  const loadData = async (targetPage = page) => {
    if (!bucket) return;
    setLoading(true);
    setError(null);
    const res = await CentralFinanceService.getRegistrationCollectionDetails(bucket, {
      search: search.trim() || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      category: category !== 'all' ? category : undefined,
      paymentMethod: paymentMethod !== 'all' ? paymentMethod : undefined,
      page: targetPage,
      pageSize,
    });
    if (!res.success) {
      setError(res.error || 'Failed to load transaction details.');
      setItems([]);
      setTotalCount(0);
      setFilteredTotal(0);
    } else {
      setItems(res.items || []);
      setTotalCount(res.totalCount || 0);
      setFilteredTotal(res.filteredTotalAmount || 0);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (!isOpen || !bucket) return;
    setPage(1);
    void loadData(1);
  }, [isOpen, bucket, category, paymentMethod, dateFrom, dateTo]);

  if (!isOpen || !bucket) return null;

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));

  const handleExportCsv = async () => {
    const exportRes = await CentralFinanceService.getRegistrationCollectionDetails(bucket, {
      search: search.trim() || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      category: category !== 'all' ? category : undefined,
      paymentMethod: paymentMethod !== 'all' ? paymentMethod : undefined,
      page: 1,
      pageSize: 200,
    });
    const rows = exportRes.items || items;
    const headers = [
      'Registration Number',
      'Participant Name',
      'Category',
      'Source',
      'Linked Student',
      'Approved Amount (BDT)',
      'Gateway Charge (BDT)',
      'Payment Method',
      'Transaction Ref',
      'Payment Date (Dhaka)',
      'Registration Status',
      'Financial Status',
      'Approved By',
      'Settlement Status',
    ];
    const bodyRows = rows.map((r) => [
      r.registration_number,
      r.participant_name,
      r.category,
      r.source_label,
      r.linked_student_reg_id
        ? `${r.linked_student_name || ''} (${r.linked_student_reg_id})`.trim()
        : '',
      r.approved_amount,
      r.gateway_charge,
      r.payment_method,
      r.transaction_reference || '',
      r.paid_date,
      r.registration_approval_status,
      r.financial_approval_status,
      r.approved_by || '',
      r.settlement_status,
    ]);
    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [formatCsvRow(headers), ...bodyRows.map((r) => formatCsvRow(r))].join('\n');
    const encoded = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encoded);
    link.setAttribute(
      'download',
      `PLSCF_${bucket}_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              {bucket === 'MANUAL_REGISTRATION' || bucket === 'MANUAL_CASH_REG' ? (
                <Wallet className="w-5 h-5 text-emerald-300" />
              ) : (
                <CreditCard className="w-5 h-5 text-emerald-300" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-extrabold truncate">{title}</h3>
              {subtitle && <p className="text-xs text-slate-300 truncate">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right hidden sm:block">
              <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                Filtered Sum ({totalCount} records)
              </div>
              <div className="text-base font-extrabold text-emerald-300 tabular-nums">
                {formatBdtExact(filteredTotal)}
              </div>
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drill-down modal"
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setPage(1);
                  void loadData(1);
                }
              }}
              placeholder="Search Reg #, participant, TrxID, student Reg #..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
            />
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
          >
            <option value="all">All Categories</option>
            <option value="former">Former Student</option>
            <option value="current">Current Student</option>
            <option value="guardian">Guardian</option>
          </select>

          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold"
          >
            <option value="all">All Payment Methods</option>
            <option value="PAYSTATION">PayStation Gateway</option>
            <option value="MANUAL_BKASH">Direct bKash</option>
            <option value="MANUAL_BANK">Bank Transfer</option>
            <option value="MANUAL_CASH">Hand Cash</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            title="From Date (Asia/Dhaka)"
            className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
          />

          <div className="flex gap-1.5">
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              title="To Date (Asia/Dhaka)"
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
            />
            <button
              type="button"
              onClick={() => {
                setPage(1);
                void loadData(1);
              }}
              className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 cursor-pointer shrink-0"
              title="Apply Filters"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 sm:p-6">
          {error ? (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : loading && items.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              Loading authoritative collection ledger...
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              No matching verified transactions found for this filter.
            </div>
          ) : (
            <div className="overflow-x-auto border border-slate-200 rounded-2xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-600 font-bold">
                    <th className="py-3 px-3">Reg #</th>
                    <th className="py-3 px-3">Participant</th>
                    <th className="py-3 px-3">Category / Linked Student</th>
                    <th className="py-3 px-3">Source &amp; Method</th>
                    <th className="py-3 px-3">Trx / Receipt Ref</th>
                    <th className="py-3 px-3 text-right">Principal (BDT)</th>
                    <th className="py-3 px-3">Approvals &amp; Date</th>
                    <th className="py-3 px-3">Settlement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((item) => (
                    <tr key={`${item.registration_number}-${item.transaction_reference || item.paid_at}`} className="hover:bg-slate-50/80">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                        {item.registration_number}
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-slate-900">
                        {item.participant_name}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-slate-100 text-slate-700 border border-slate-200">
                          {item.category}
                        </span>
                        {item.linked_student_reg_id && (
                          <div className="mt-1 text-[10px] text-indigo-700 font-medium flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            <span>
                              {item.linked_student_name || 'Student'} ({item.linked_student_reg_id})
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-800">{item.source_label}</div>
                        <div className="text-[10px] text-slate-500 uppercase">{item.payment_method}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] text-slate-700">
                        {item.transaction_reference || '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700 tabular-nums whitespace-nowrap">
                        {formatBdtExact(item.approved_amount)}
                        {item.gateway_charge > 0 && (
                          <div className="text-[10px] font-normal text-slate-400">
                            +{formatBdtExact(item.gateway_charge)} GW
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="text-[10px] text-slate-700 font-semibold">
                          Reg: {item.registration_approval_status} · Fin: {item.financial_approval_status}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {item.approved_by || 'System'} · {item.paid_date}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {item.settlement_status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="font-bold text-slate-700">
            Filtered Total: <span className="text-emerald-700 font-extrabold">{formatBdtExact(filteredTotal)}</span> ({totalCount} transactions)
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => {
                const next = Math.max(1, page - 1);
                setPage(next);
                void loadData(next);
              }}
              className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <span className="font-semibold text-slate-600">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => {
                const next = Math.min(totalPages, page + 1);
                setPage(next);
                void loadData(next);
              }}
              className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
