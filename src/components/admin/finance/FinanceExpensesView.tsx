import React, { useEffect, useState } from 'react';
import {
  Search,
  Filter,
  PlusCircle,
  Eye,
  FileText,
  AlertTriangle,
  X,
  XCircle,
  Upload,
  Edit2,
} from 'lucide-react';
import {
  FinanceApprovalHistoryItem,
  FinanceCategory,
  FinanceDocumentType,
  FinanceExpenseDocument,
  FinanceExpenseRecord,
  FinanceExpenseSearchFilters,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import {
  FINANCE_STATUS_LABELS,
  formatBdtAmount,
} from '../../../utils/centralFinanceRules';
import { GlobalPagination } from '../../common/GlobalPagination';
import { FinanceDocumentViewerModal } from './FinanceDocumentViewerModal';
import { Language } from '../../../types';

interface FinanceExpensesViewProps {
  categories: FinanceCategory[];
  language?: Language;
  onOpenNewExpense: () => void;
  onEditExpense: (exp: FinanceExpenseRecord) => void;
  refreshSignal: number;
  onDataChanged: () => void;
}

export const FinanceExpensesView: React.FC<FinanceExpensesViewProps> = ({
  categories,
  language = 'en',
  onOpenNewExpense,
  onEditExpense,
  refreshSignal,
  onDataChanged,
}) => {
  const isBn = language === 'bn';
  const isDefaultMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState<FinanceExpenseSearchFilters>({
    status: 'ALL',
    receiptStatus: 'ALL',
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(isDefaultMobile ? 10 : 20);
  const [items, setItems] = useState<FinanceExpenseRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Detail inspector & void/correction states
  const [selectedExpense, setSelectedExpense] = useState<FinanceExpenseRecord | null>(null);
  const [detailDocs, setDetailDocs] = useState<FinanceExpenseDocument[]>([]);
  const [detailHistory, setDetailHistory] = useState<FinanceApprovalHistoryItem[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerDocId, setViewerDocId] = useState<string | undefined>(undefined);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [query]);

  const loadExpenses = async () => {
    setLoading(true);
    setError('');
    const res = await CentralFinanceService.searchExpenses(
      { ...filters, query: debouncedQuery },
      page,
      pageSize
    );
    if (res.error) setError(res.error);
    setItems(res.items);
    setTotalCount(res.totalCount);
    setLoading(false);
  };

  useEffect(() => {
    void loadExpenses();
  }, [debouncedQuery, filters, page, pageSize, refreshSignal]);

  const openDetail = async (exp: FinanceExpenseRecord) => {
    setSelectedExpense(exp);
    setVoidReason('');
    setActionError('');
    setLoadingDetail(true);
    const det = await CentralFinanceService.getExpenseDocumentsAndHistory(exp.id);
    setDetailDocs(det.documents);
    setDetailHistory(det.approvalHistory);
    setLoadingDetail(false);
  };

  const handleVoidExpense = async () => {
    if (!selectedExpense) return;
    setActionError('');
    if (voidReason.trim().length < 5) {
      setActionError('Please enter a verifiable reason (at least 5 characters) before voiding this expense.');
      return;
    }

    setActionBusy(true);
    const res = await CentralFinanceService.transitionExpense(
      selectedExpense.id,
      'VOIDED',
      voidReason.trim(),
      undefined,
      false
    );
    setActionBusy(false);

    if (!res.success) {
      setActionError(res.error || 'Failed to void expense.');
      return;
    }

    onDataChanged();
    const updated: FinanceExpenseRecord = { ...selectedExpense, status: 'VOIDED', public_visibility: false };
    await openDetail(updated);
    void loadExpenses();
  };

  const handleQuickUploadAdditionalDoc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedExpense) return;
    setActionBusy(true);
    const res = await CentralFinanceService.uploadAndAttachDocument({
      expenseId: selectedExpense.id,
      expenseCode: selectedExpense.expense_code,
      file,
      documentType: (file.type === 'application/pdf' ? 'PDF_DOCUMENT' : 'SHOP_RECEIPT') as FinanceDocumentType,
      publicVisibility: 'ADMIN_ONLY',
    });
    setActionBusy(false);
    if (!res.success) {
      setActionError(res.error || 'Failed to upload document.');
    } else {
      await openDetail(selectedExpense);
      void loadExpenses();
      onDataChanged();
    }
  };

  const clearFilters = () => {
    setQuery('');
    setFilters({ status: 'ALL', receiptStatus: 'ALL' });
    setPage(1);
  };

  const selectedCategoryObj = categories.find((c) => c.id === filters.categoryId);

  return (
    <div className="space-y-4">
      {/* Unified Search & Compact Filter Bar */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                isBn
                  ? 'খুঁজুন: Expense ID, Trx Ref, রসিদ নং, ব্যক্তি, ভেন্ডর, তারিখ...'
                  : 'Search Expense ID, Trx Ref, Receipt No, Person, Vendor, Date (YYYY-MM-DD)...'
              }
              className="w-full pl-10 pr-3 py-2.5 rounded-xl border border-slate-300 text-xs bg-slate-50 focus:bg-white focus:outline-hidden"
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowFilters((s) => !s)}
              className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[42px] ${
                showFilters ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>{isBn ? 'ফিল্টার' : 'Filters'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenNewExpense}
              className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[42px]"
            >
              <PlusCircle className="w-4 h-4" />
              <span>{isBn ? 'নতুন ব্যয়' : 'Add Expense'}</span>
            </button>
          </div>
        </div>

        {showFilters && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <select
              value={filters.categoryId || ''}
              onChange={(e) => {
                setFilters((f) => ({ ...f, categoryId: e.target.value || undefined, subcategoryId: undefined }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{isBn ? c.nameBn : c.nameEn}</option>
              ))}
            </select>

            <select
              value={filters.subcategoryId || ''}
              onChange={(e) => {
                setFilters((f) => ({ ...f, subcategoryId: e.target.value || undefined }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              <option value="">All Subcategories</option>
              {(selectedCategoryObj?.subcategories || []).map((s) => (
                <option key={s.id} value={s.id}>{isBn ? s.nameBn : s.nameEn}</option>
              ))}
            </select>

            <select
              value={filters.status || 'ALL'}
              onChange={(e) => {
                setFilters((f) => ({ ...f, status: e.target.value }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              <option value="ALL">All Statuses</option>
              <option value="APPROVED">{FINANCE_STATUS_LABELS.APPROVED.en}</option>
              <option value="VOIDED">{FINANCE_STATUS_LABELS.VOIDED.en}</option>
            </select>

            <select
              value={filters.receiptStatus || 'ALL'}
              onChange={(e) => {
                setFilters((f) => ({ ...f, receiptStatus: e.target.value as any }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              <option value="ALL">All Receipt States</option>
              <option value="HAS_RECEIPT">Has Receipt Uploaded</option>
              <option value="MISSING_RECEIPT">Missing Receipt Declared</option>
              <option value="NO_DOCUMENT">No Document Attached</option>
            </select>

            <select
              value={filters.paymentMethod || ''}
              onChange={(e) => {
                setFilters((f) => ({ ...f, paymentMethod: e.target.value || undefined }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold"
            >
              <option value="">All Payment Methods</option>
              <option value="BANK_TRANSFER">Bank Transfer</option>
              <option value="CASH">Cash</option>
              <option value="PERSONAL_ADVANCE">Personal Advance</option>
              <option value="BKASH">bKash</option>
              <option value="NAGAD">Nagad</option>
              <option value="CHEQUE">Cheque</option>
            </select>

            <input
              type="date"
              value={filters.dateFrom || ''}
              onChange={(e) => {
                setFilters((f) => ({ ...f, dateFrom: e.target.value || undefined }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono"
              aria-label="Date from"
            />
            <input
              type="date"
              value={filters.dateTo || ''}
              onChange={(e) => {
                setFilters((f) => ({ ...f, dateTo: e.target.value || undefined }));
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-mono"
              aria-label="Date to"
            />

            <button
              type="button"
              onClick={clearFilters}
              className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold cursor-pointer"
            >
              Clear Filters
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold">
          {error}
        </div>
      )}

      {/* Results List: Mobile Compact Cards (< 640px) & Desktop Table (>= 640px) */}
      <div className="bg-white rounded-3xl p-4 sm:p-6 border border-slate-200 shadow-xs space-y-4">
        {loading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Loading transactions...</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">No matching expense transactions found.</p>
        ) : (
          <>
            {/* Mobile Compact Cards */}
            <div className="sm:hidden space-y-3">
              {items.map((exp) => {
                const st = FINANCE_STATUS_LABELS[exp.status] || FINANCE_STATUS_LABELS.SUBMITTED;
                return (
                  <div key={exp.id} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-sm font-black text-slate-900 truncate">{exp.title}</h4>
                        <span className="text-[11px] font-mono text-slate-500">
                          {exp.expense_code} • {exp.expense_date}
                        </span>
                      </div>
                      <span className="text-base font-black font-mono text-slate-900 shrink-0 tabular-nums">
                        {formatBdtAmount(exp.amount)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      <span className={`px-2 py-0.5 rounded-full font-bold border ${st.badgeClass}`}>
                        {st[isBn ? 'bn' : 'en']}
                      </span>
                      {exp.receipt_missing ? (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-amber-100 text-amber-900 border border-amber-300">
                          Missing Receipt
                        </span>
                      ) : Number(exp.doc_count || 0) > 0 ? (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                          {exp.doc_count} Receipt(s)
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full font-bold bg-slate-100 text-slate-600 border border-slate-200">
                          No Receipt
                        </span>
                      )}
                      <span className="text-slate-600 font-semibold truncate">
                        • {exp.responsible_name}
                      </span>
                    </div>

                    <div className="text-[10px] text-slate-500">
                      Recorded by <strong className="text-slate-700">{exp.created_by_name}</strong> •{' '}
                      {new Date(exp.created_at).toLocaleString()}
                    </div>

                    <button
                      type="button"
                      onClick={() => void openDetail(exp)}
                      className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-4 h-4" />
                      <span>{isBn ? 'বিস্তারিত দেখুন' : 'View Details'}</span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] tracking-wider">
                    <th className="py-2.5 px-3">Expense ID</th>
                    <th className="py-2.5 px-3">Date & Time</th>
                    <th className="py-2.5 px-3">Category / Title</th>
                    <th className="py-2.5 px-3">Responsible</th>
                    <th className="py-2.5 px-3">Source</th>
                    <th className="py-2.5 px-3 text-right">Amount</th>
                    <th className="py-2.5 px-3 text-center">Receipts</th>
                    <th className="py-2.5 px-3 text-center">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((exp) => {
                    const st = FINANCE_STATUS_LABELS[exp.status] || FINANCE_STATUS_LABELS.SUBMITTED;
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {exp.expense_code}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {exp.expense_date} {exp.expense_time?.slice(0, 5)}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-slate-900">{exp.title}</div>
                          <div className="text-[11px] text-slate-500">
                            {exp.category_name_en} {exp.subcategory_name_en ? `› ${exp.subcategory_name_en}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-800">{exp.responsible_name}</div>
                          <div className="text-[10px] text-slate-500">
                            By {exp.created_by_name} • {new Date(exp.created_at).toLocaleDateString()}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[11px] font-semibold text-slate-700">
                          {exp.payment_source}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-black text-slate-900 whitespace-nowrap tabular-nums">
                          {formatBdtAmount(exp.amount)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {exp.receipt_missing ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                              Missing Receipt
                            </span>
                          ) : Number(exp.doc_count || 0) > 0 ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                              {exp.doc_count} File(s)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                              No Receipt
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${st.badgeClass}`}>
                            {st.en}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => void openDetail(exp)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Inspect
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}

        <GlobalPagination
          currentPage={page}
          totalRecords={totalCount}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
          }}
          language={language}
        />
      </div>

      {/* Transaction Detail & Workflow Drawer/Modal */}
      {selectedExpense && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-40 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSelectedExpense(null)}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-amber-400 text-slate-950">
                    {selectedExpense.expense_code}
                  </span>
                  <span className="text-xs font-bold text-slate-300">
                    {selectedExpense.status}
                  </span>
                </div>
                <h3 className="text-base font-black mt-1">{selectedExpense.title}</h3>
              </div>
              <div className="flex items-center gap-2">
                {selectedExpense.status !== 'VOIDED' && selectedExpense.status !== 'DELETED' && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedExpense;
                      setSelectedExpense(null);
                      onEditExpense(target);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Correct / Edit</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedExpense(null)}
                  className="p-2 rounded-xl text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Complete Metadata */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Amount</span>
                  <strong className="text-lg font-mono font-black text-slate-900">
                    {formatBdtAmount(selectedExpense.amount)}
                  </strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Date & Time</span>
                  <strong className="font-mono text-slate-800">
                    {selectedExpense.expense_date} {selectedExpense.expense_time?.slice(0, 5)}
                  </strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Payment Source</span>
                  <strong className="text-slate-800">
                    {selectedExpense.payment_source} ({selectedExpense.payment_method})
                  </strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Created By</span>
                  <strong className="text-slate-800 block truncate">{selectedExpense.created_by_name}</strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Recorded Timestamp</span>
                  <strong className="font-mono text-[11px] text-slate-800">
                    {new Date(selectedExpense.created_at).toLocaleString()}
                  </strong>
                </div>
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Receipt Status</span>
                  <strong className="text-slate-800">
                    {selectedExpense.receipt_missing
                      ? 'Missing Receipt Declared'
                      : detailDocs.filter((d) => d.is_current).length > 0
                      ? `Attached (${detailDocs.filter((d) => d.is_current).length})`
                      : 'No Receipt Uploaded'}
                  </strong>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <p><strong>Category:</strong> {selectedExpense.category_name_en} {selectedExpense.subcategory_name_en ? `› ${selectedExpense.subcategory_name_en}` : ''}</p>
                <p><strong>Description:</strong> {selectedExpense.description}</p>
                <p><strong>Responsible Person:</strong> {selectedExpense.responsible_name} ({selectedExpense.responsible_mobile}) {selectedExpense.committee_team ? `• ${selectedExpense.committee_team}` : ''}</p>
                <p><strong>Purchased:</strong> {selectedExpense.purchased_item} for {selectedExpense.purchased_for} @ {selectedExpense.purchased_where}</p>
                <p><strong>Vendor / Location:</strong> {selectedExpense.vendor_name} • {selectedExpense.location}</p>
                {selectedExpense.transaction_reference && (
                  <p><strong>Trx Ref:</strong> <span className="font-mono">{selectedExpense.transaction_reference}</span></p>
                )}
              </div>

              {selectedExpense.receipt_missing && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 space-y-1">
                  <div className="font-black flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    <span>Missing Receipt Declared</span>
                  </div>
                  <p><strong>Reason:</strong> {selectedExpense.missing_receipt_reason}</p>
                  {selectedExpense.alternative_evidence && (
                    <p><strong>Alternative Evidence:</strong> {selectedExpense.alternative_evidence}</p>
                  )}
                </div>
              )}

              {/* Documents List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-black uppercase tracking-wider text-slate-800">
                    Supporting Documents ({detailDocs.filter((d) => d.is_current).length})
                  </h4>
                  <label className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 font-bold cursor-pointer flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Attach Document</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                      onChange={handleQuickUploadAdditionalDoc}
                      className="hidden"
                    />
                  </label>
                </div>

                {loadingDetail ? (
                  <p className="text-slate-400">Loading documents...</p>
                ) : detailDocs.filter((d) => d.is_current).length === 0 ? (
                  <p className="text-slate-400 p-3 rounded-xl bg-slate-50 border border-slate-200">
                    No files attached.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {detailDocs
                      .filter((d) => d.is_current)
                      .map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => {
                            setViewerDocId(doc.id);
                            setViewerOpen(true);
                          }}
                          className="p-3 rounded-xl border border-slate-200 hover:border-indigo-400 bg-white text-left flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
                              <FileText className="w-4 h-4 text-indigo-600 shrink-0" />
                              <span className="truncate">{doc.original_filename}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono">
                              {doc.document_code} • {doc.verification_status} • {doc.public_visibility}
                            </div>
                          </div>
                          <span className="text-[11px] font-bold text-indigo-700 shrink-0">View</span>
                        </button>
                      ))}
                  </div>
                )}
              </div>

              {/* Correction & Void Controls (No pending approval queue) */}
              {selectedExpense.status !== 'VOIDED' && selectedExpense.status !== 'DELETED' && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-black uppercase tracking-wider text-slate-800">
                        Correction & Void Actions
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Expenses save directly as Approved. Use Correction to amend details or Void to cancel and restore balance.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedExpense;
                        setSelectedExpense(null);
                        onEditExpense(target);
                      }}
                      className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[40px]"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span>Correct / Edit Expense</span>
                    </button>
                  </div>

                  {actionError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 font-bold">
                      {actionError}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-200 flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={voidReason}
                      onChange={(e) => setVoidReason(e.target.value)}
                      placeholder="Mandatory reason to void this expense (min 5 chars)..."
                      className="flex-1 px-3 py-2 rounded-xl border border-rose-200 bg-white text-xs"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleVoidExpense()}
                      className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5 min-h-[40px] shrink-0"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{actionBusy ? 'Voiding...' : 'Void Expense'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Audit & Correction History */}
              <div className="space-y-2">
                <h4 className="font-black uppercase tracking-wider text-slate-700">
                  Audit & Correction History ({detailHistory.length})
                </h4>
                <div className="space-y-1.5">
                  {detailHistory.map((h) => (
                    <div key={h.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-2">
                      <div>
                        <strong>
                          {h.decision || 'EVENT'}: {h.previous_status} → {h.new_status}
                        </strong>
                        {h.reason && <p className="text-slate-600">{h.reason}</p>}
                      </div>
                      <div className="text-right text-[10px] text-slate-500 shrink-0">
                        <div>{h.reviewer_name}</div>
                        <div>{new Date(h.reviewed_at).toLocaleString()}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <FinanceDocumentViewerModal
        isOpen={viewerOpen}
        onClose={() => setViewerOpen(false)}
        documents={detailDocs}
        initialDocumentId={viewerDocId}
        expenseCode={selectedExpense?.expense_code || ''}
        language={language}
        isAdminMode={true}
        onUpdated={() => {
          if (selectedExpense) void openDetail(selectedExpense);
          onDataChanged();
        }}
      />
    </div>
  );
};
