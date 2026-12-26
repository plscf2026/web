import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  X,
  ArrowLeft,
  Eye,
  FileText,
  RefreshCw,
  AlertTriangle,
  ChevronRight,
  Calendar,
  Building2,
  UserCheck,
  Receipt,
} from 'lucide-react';
import { FinancePublicProjection } from '../../types/centralFinance';
import { CentralFinanceService } from '../../services/centralFinanceService';
import { formatBdtAmount } from '../../utils/centralFinanceRules';
import { FinanceCategoryIcon } from './FinanceCategoryIcon';
import { GlobalPagination } from '../common/GlobalPagination';
import { Language } from '../../types';

export type PublicExpenseTx = NonNullable<FinancePublicProjection['transactions']>[number];
export type PublicExpenseCategory = NonNullable<FinancePublicProjection['categories']>[number];

interface CategoryExpenseLedgerModalProps {
  isOpen: boolean;
  onClose: () => void;
  category: PublicExpenseCategory | null;
  categoryVisual: { icon: string; color: string };
  totalVerifiedSpend: number;
  initialSubcategoryId?: string | null;
  previewMode?: boolean;
  transactionHistoryVisible?: boolean;
  language: Language;
  isSubModalOpen?: boolean;
  onSelectTransaction: (tx: PublicExpenseTx) => void;
}

const MODAL_PAGE_SIZE = 20;

export const CategoryExpenseLedgerModal: React.FC<CategoryExpenseLedgerModalProps> = ({
  isOpen,
  onClose,
  category,
  categoryVisual,
  totalVerifiedSpend,
  initialSubcategoryId = null,
  previewMode = false,
  transactionHistoryVisible = true,
  language,
  isSubModalOpen = false,
  onSelectTransaction,
}) => {
  const isBn = language === 'bn';
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string | null>(initialSubcategoryId);
  const [page, setPage] = useState(1);
  const [transactions, setTransactions] = useState<PublicExpenseTx[]>([]);
  const [transactionsTotal, setTransactionsTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    if (isOpen && category) {
      setSelectedSubcategoryId(initialSubcategoryId || null);
      setPage(1);
      setError(null);
    }
  }, [isOpen, category?.id, initialSubcategoryId]);

  useEffect(() => {
    if (!transactionHistoryVisible) {
      setTransactions([]);
      setTransactionsTotal(0);
    }
  }, [transactionHistoryVisible]);

  const loadCategoryExpenses = useCallback(async () => {
    if (!isOpen || !category || !transactionHistoryVisible) return;
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);

    const res = await CentralFinanceService.getPublicTransparency({
      categoryId: category.id,
      subcategoryId: selectedSubcategoryId,
      page,
      pageSize: MODAL_PAGE_SIZE,
      preview: previewMode,
    });

    if (seq !== fetchSeqRef.current) return;

    if (res.error || !res.data) {
      setError(
        res.error ||
          (isBn
            ? 'খাতভিত্তিক ব্যয়ের তথ্য লোড করা যায়নি।'
            : 'Unable to load approved expenses for this category.')
      );
      setLoading(false);
      return;
    }

    setTransactions(res.data.transactions || []);
    setTransactionsTotal(Number(res.data.transactionsTotal || 0));
    setLoading(false);
  }, [isOpen, category?.id, selectedSubcategoryId, page, previewMode, transactionHistoryVisible, isBn]);

  useEffect(() => {
    void loadCategoryExpenses();
  }, [loadCategoryExpenses]);

  useEffect(() => {
    if (!isOpen || previewMode) return;
    return CentralFinanceService.subscribeRealtime(() => {
      void loadCategoryExpenses();
    });
  }, [isOpen, previewMode, loadCategoryExpenses]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubModalOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubModalOpen, onClose]);

  if (!isOpen || !category) return null;

  const categoryTotal = Math.max(0, Number(category.totalSpent) || 0);
  const sharePct =
    totalVerifiedSpend > 0 ? Number(((categoryTotal / totalVerifiedSpend) * 100).toFixed(1)) : 0;
  const activeSubcategory = selectedSubcategoryId
    ? category.subcategories.find((s) => s.id === selectedSubcategoryId) || null
    : null;
  const displayedSpent = activeSubcategory
    ? Math.max(0, Number(activeSubcategory.totalSpent) || 0)
    : categoryTotal;
  const displayedCount = activeSubcategory ? activeSubcategory.expenseCount : category.expenseCount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="category-ledger-modal-title"
      data-testid="category-expense-ledger-modal"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-white w-full h-[100dvh] sm:h-auto sm:max-h-[88vh] sm:max-w-4xl sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl border-0 sm:border sm:border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header */}
        <div className="shrink-0 bg-white border-b border-slate-200 px-4 py-3.5 sm:px-6 sm:py-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label={isBn ? 'ড্যাশবোর্ডে ফিরুন' : 'Back to dashboard'}
                className="sm:hidden p-2 -ml-1 rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200 min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <span
                className="p-2.5 rounded-2xl border shrink-0 mt-0.5"
                style={{
                  backgroundColor: `${categoryVisual.color}15`,
                  color: categoryVisual.color,
                  borderColor: `${categoryVisual.color}30`,
                }}
              >
                <FinanceCategoryIcon iconName={categoryVisual.icon} className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                    {isBn ? 'খাতভিত্তিক ব্যয় বিবরণী' : 'Category Expense Ledger'}
                  </span>
                  <span className="text-[11px] font-semibold" style={{ color: categoryVisual.color }}>
                    {sharePct}% {isBn ? 'মোট ব্যয়ের অংশ' : 'of total expenditure'}
                  </span>
                </div>
                <h3
                  id="category-ledger-modal-title"
                  className="text-lg sm:text-xl font-black text-slate-900 leading-tight mt-1 truncate"
                >
                  {isBn ? category.nameBn : category.nameEn}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {displayedCount}{' '}
                  {isBn
                    ? 'টি অনুমোদিত ভাউচার'
                    : displayedCount === 1
                    ? 'approved voucher'
                    : 'approved vouchers'}
                  {activeSubcategory ? ` • ${isBn ? activeSubcategory.nameBn : activeSubcategory.nameEn}` : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void loadCategoryExpenses()}
                disabled={loading}
                aria-label={isBn ? 'রিফ্রেশ করুন' : 'Refresh category expenses'}
                className="p-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer disabled:opacity-50"
                title={isBn ? 'রিফ্রেশ' : 'Refresh'}
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={isBn ? 'বন্ধ করুন' : 'Close popup'}
                className="p-2.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900 min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Prominent Category Expenditure Summary Banner */}
          <div
            className="rounded-2xl p-3.5 sm:p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            style={{
              backgroundColor: `${categoryVisual.color}0D`,
              borderColor: `${categoryVisual.color}30`,
            }}
          >
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 block">
                {activeSubcategory
                  ? isBn
                    ? 'উপ-খাতের অনুমোদিত ব্যয়'
                    : 'Subcategory Approved Expenditure'
                  : isBn
                  ? 'খাতের মোট অনুমোদিত ব্যয়'
                  : 'Total Approved Category Expenditure'}
              </span>
              {activeSubcategory && (
                <span className="text-xs text-slate-500">
                  {isBn ? 'খাতের সর্বমোট:' : 'Full category total:'}{' '}
                  <strong className="font-mono text-slate-800">{formatBdtAmount(categoryTotal)}</strong>
                </span>
              )}
            </div>
            <div
              data-testid="category-modal-total"
              className="text-2xl sm:text-3xl font-black font-mono text-slate-900 tabular-nums"
            >
              {formatBdtAmount(displayedSpent)}
            </div>
          </div>

          {/* Optional Subcategory Filter Chips */}
          {category.subcategories.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedSubcategoryId(null);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border transition-colors min-h-[34px] ${
                  selectedSubcategoryId === null
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {isBn ? `সব (${category.expenseCount})` : `All (${category.expenseCount})`}
              </button>
              {category.subcategories.map((sub) => {
                const active = selectedSubcategoryId === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      setSelectedSubcategoryId(active ? null : sub.id);
                      setPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border transition-colors min-h-[34px] flex items-center gap-1.5 ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <span>{isBn ? sub.nameBn : sub.nameEn}</span>
                    <span className={`font-mono text-[11px] ${active ? 'text-sky-300' : 'text-slate-500'}`}>
                      {formatBdtAmount(sub.totalSpent)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Scrollable Ledger Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/60">
          {!transactionHistoryVisible ? (
            <div className="p-6 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
              <Receipt className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-sm font-bold text-slate-800">
                {isBn
                  ? 'একক ব্যয়ের তালিকা প্রশাসক কর্তৃক গোপন রাখা হয়েছে'
                  : 'Individual Transaction Ledger Is Restricted'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {isBn
                  ? 'প্রশাসনিক স্বচ্ছতা সেটিংস অনুযায়ী এই খাতের মোট ব্যয় প্রদর্শিত হচ্ছে, তবে একক ভাউচারের তালিকা বন্ধ রাখা হয়েছে।'
                  : 'Category totals remain visible while individual voucher history is hidden by transparency settings.'}
              </p>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="p-5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold">{isBn ? 'তথ্য লোড করা যায়নি' : 'Failed to load category expenses'}</p>
                  <p className="text-xs text-rose-700 mt-0.5">{error}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadCategoryExpenses()}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer min-h-[40px] shrink-0"
              >
                {isBn ? 'পুনরায় চেষ্টা করুন' : 'Retry'}
              </button>
            </div>
          ) : loading && transactions.length === 0 ? (
            <div className="py-12 text-center space-y-3" role="status">
              <RefreshCw className="w-7 h-7 animate-spin text-sky-600 mx-auto" />
              <p className="text-xs font-semibold text-slate-500">
                {isBn ? 'অনুমোদিত ব্যয়ের তালিকা লোড হচ্ছে...' : 'Loading approved expense entries...'}
              </p>
            </div>
          ) : transactions.length === 0 ? (
            <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
              <Receipt className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                {isBn
                  ? 'এই খাতে এখনো কোনো অনুমোদিত ব্যয় নেই।'
                  : 'No approved expenses recorded in this category yet.'}
              </p>
              <p className="text-xs text-slate-500">
                {isBn
                  ? 'নতুন ব্যয় অনুমোদিত হলে স্বয়ংক্রিয়ভাবে এখানে প্রদর্শিত হবে।'
                  : 'Approved expenditures for this category will appear here automatically.'}
              </p>
            </div>
          ) : (
            <>
              {/* Desktop Structured Table */}
              <div className="hidden md:block bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-3 px-4">{isBn ? 'ভাউচার ও তারিখ' : 'Voucher & Date'}</th>
                      <th className="py-3 px-4">{isBn ? 'ব্যয়ের বিবরণ' : 'Expense Item'}</th>
                      <th className="py-3 px-4">{isBn ? 'প্রমাণপত্র' : 'Documents'}</th>
                      <th className="py-3 px-4 text-right">{isBn ? 'পরিমাণ' : 'Amount'}</th>
                      <th className="py-3 px-4 text-right">{isBn ? 'বিবরণী' : 'Ledger'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {transactions.map((tx) => (
                      <tr
                        key={tx.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelectTransaction(tx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectTransaction(tx);
                          }
                        }}
                        className="hover:bg-sky-50/70 transition-colors cursor-pointer group focus:outline-hidden focus:bg-sky-50"
                      >
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          <span className="font-mono font-bold text-sky-700 block">{tx.expense_code}</span>
                          <span className="text-[11px] text-slate-500 inline-flex items-center gap-1 mt-0.5">
                            <Calendar className="w-3 h-3" />
                            {tx.expense_date}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 align-top">
                          <div className="font-bold text-sm text-slate-900 group-hover:text-sky-800 transition-colors">
                            {isBn && tx.title_bn ? tx.title_bn : tx.title}
                          </div>
                          {tx.subcategory_name_en && (
                            <span className="inline-block text-[10px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full mt-1">
                              {isBn ? tx.subcategory_name_bn : tx.subcategory_name_en}
                            </span>
                          )}
                          {(tx.vendor_name || tx.responsible_name) && (
                            <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                              {tx.vendor_name && (
                                <span className="inline-flex items-center gap-1">
                                  <Building2 className="w-3 h-3 text-slate-400" />
                                  {tx.vendor_name}
                                </span>
                              )}
                              {tx.responsible_name && (
                                <span className="inline-flex items-center gap-1">
                                  <UserCheck className="w-3 h-3 text-slate-400" />
                                  {tx.responsible_name}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          {tx.receipt_missing ? (
                            <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200 inline-block">
                              {isBn ? 'রসিদ অনুপস্থিত' : 'No Receipt'}
                            </span>
                          ) : tx.approved_documents.length > 0 ? (
                            <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 inline-flex items-center gap-1">
                              <FileText className="w-3 h-3" />
                              {tx.approved_documents.length} {isBn ? 'রসিদ' : 'Doc(s)'}
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                          <span className="font-mono font-black text-sm text-slate-900 tabular-nums">
                            {formatBdtAmount(tx.amount)}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 group-hover:bg-sky-700 text-white text-xs font-bold transition-colors">
                            <Eye className="w-3.5 h-3.5" />
                            <span>{isBn ? 'বিস্তারিত' : 'Details'}</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile & Tablet Touch-Friendly Card List */}
              <div className="md:hidden space-y-2.5">
                {transactions.map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => onSelectTransaction(tx)}
                    className="w-full text-left p-4 rounded-2xl border border-slate-200 bg-white hover:border-sky-300 active:bg-sky-50/60 shadow-2xs transition-all cursor-pointer space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0">
                        <span className="font-mono text-[11px] font-bold text-sky-700">
                          {tx.expense_code} • {tx.expense_date}
                        </span>
                        <h4 className="font-black text-sm text-slate-900 mt-0.5 leading-snug">
                          {isBn && tx.title_bn ? tx.title_bn : tx.title}
                        </h4>
                        {tx.subcategory_name_en && (
                          <span className="inline-block text-[10px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full mt-1">
                            {isBn ? tx.subcategory_name_bn : tx.subcategory_name_en}
                          </span>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <span className="text-base font-black font-mono text-slate-900 block tabular-nums">
                          {formatBdtAmount(tx.amount)}
                        </span>
                        {tx.receipt_missing ? (
                          <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200 inline-block mt-1">
                            {isBn ? 'রসিদ অনুপস্থিত' : 'No Receipt'}
                          </span>
                        ) : tx.approved_documents.length > 0 ? (
                          <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200 inline-block mt-1">
                            {tx.approved_documents.length} {isBn ? 'রসিদ' : 'Doc(s)'}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                      <span className="text-[11px] text-slate-600 truncate">
                        {tx.vendor_name || ''}
                        {tx.vendor_name && tx.responsible_name ? ' • ' : ''}
                        {tx.responsible_name || ''}
                      </span>
                      <span className="inline-flex items-center gap-1 font-bold text-sky-700 shrink-0">
                        <span>{isBn ? 'লেজার দেখুন' : 'View Ledger'}</span>
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              {transactionsTotal > MODAL_PAGE_SIZE && (
                <GlobalPagination
                  currentPage={page}
                  totalRecords={transactionsTotal}
                  pageSize={MODAL_PAGE_SIZE}
                  onPageChange={setPage}
                  onPageSizeChange={() => {}}
                  language={language}
                />
              )}
            </>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 bg-white border-t border-slate-200 px-4 py-3 sm:px-6 sm:py-3.5 flex items-center justify-between gap-3">
          <div className="text-xs text-slate-500 hidden sm:block">
            {isBn
              ? 'যেকোনো ব্যয়ে ক্লিক করে বিস্তারিত ভাউচার ও প্রমাণপত্র দেখুন।'
              : 'Click any expense entry to inspect its full voucher details and documents.'}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold min-h-[44px] flex items-center justify-center gap-2 cursor-pointer ml-auto"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{isBn ? 'ড্যাশবোর্ডে ফিরুন' : 'Back to Dashboard'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
