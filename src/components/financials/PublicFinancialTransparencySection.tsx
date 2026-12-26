import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  RefreshCw,
  Scale,
  ShieldCheck,
  Wallet,
  HeartHandshake,
  Receipt,
  Building2,
  X,
  AlertTriangle,
} from 'lucide-react';
import {
  FinanceExpenseDocument,
  FinancePublicProjection,
} from '../../types/centralFinance';
import { CentralFinanceService } from '../../services/centralFinanceService';
import {
  formatBdtAmount,
  FINANCE_DOCUMENT_TYPE_LABELS,
  resolveUniqueCategoryVisuals,
} from '../../utils/centralFinanceRules';
import { FinanceCategoryIcon } from './FinanceCategoryIcon';
import { GlobalPagination } from '../common/GlobalPagination';
import { FinanceDocumentViewerModal } from '../admin/finance/FinanceDocumentViewerModal';
import {
  CategoryExpenseLedgerModal,
  PublicExpenseCategory,
  PublicExpenseTx,
} from './CategoryExpenseLedgerModal';
import { Language } from '../../types';

interface PublicFinancialTransparencySectionProps {
  language: Language;
  previewMode?: boolean;
  onProjectionLoaded?: (proj: FinancePublicProjection) => void;
}

export const PublicFinancialTransparencySection: React.FC<PublicFinancialTransparencySectionProps> = ({
  language,
  previewMode = false,
  onProjectionLoaded,
}) => {
  const isBn = language === 'bn';
  const [projection, setProjection] = useState<FinancePublicProjection | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalCategoryId, setModalCategoryId] = useState<string | null>(null);
  const [modalSubcategoryId, setModalSubcategoryId] = useState<string | null>(null);
  const [expandedCatIds, setExpandedCatIds] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(1);
  const [selectedTx, setSelectedTx] = useState<PublicExpenseTx | null>(null);
  const [viewerDocs, setViewerDocs] = useState<FinanceExpenseDocument[]>([]);
  const [viewerOpen, setViewerOpen] = useState(false);

  const loadProjection = async () => {
    setLoading(true);
    const res = await CentralFinanceService.getPublicTransparency({
      categoryId: null,
      subcategoryId: null,
      page,
      pageSize: 10,
      preview: previewMode,
    });
    if (res.data) {
      setProjection(res.data);
      onProjectionLoaded?.(res.data);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadProjection();
  }, [page, previewMode]);

  useEffect(() => {
    if (previewMode) return;
    return CentralFinanceService.subscribeRealtime(() => {
      void loadProjection();
    });
  }, [previewMode, page]);

  useEffect(() => {
    if (!modalCategoryId && !selectedTx) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [modalCategoryId, selectedTx]);

  useEffect(() => {
    if (!selectedTx) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !viewerOpen) {
        setSelectedTx(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedTx, viewerOpen]);

  if (loading && !projection) {
    return null;
  }

  if (!projection || !projection.visible) {
    return null;
  }

  const toggles = projection.visibilityToggles;
  const layout = projection.layout;
  const kpis = projection.kpis;
  const categories = projection.categories || [];
  const transactions = projection.transactions || [];

  const gridColsClass =
    layout?.width_mode === 'THREE_COLUMNS'
      ? 'grid-cols-1 md:grid-cols-3'
      : layout?.width_mode === 'TWO_COLUMNS'
      ? 'grid-cols-1 md:grid-cols-2'
      : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-5';

  const alignClass =
    layout?.alignment === 'LEFT'
      ? 'text-left items-start'
      : layout?.alignment === 'RIGHT'
      ? 'text-right items-end'
      : 'text-center items-center';

  const kpiCardsMap: Record<string, { visible: boolean; label: string; value: number | null; icon: React.ReactNode; tone: string }> = {
    registrationCollection: {
      visible: Boolean(toggles?.registrationCollection && kpis?.registrationCollection !== null),
      label: isBn ? 'নিবন্ধন সংগ্রহ' : 'Registration Collection',
      value: kpis?.registrationCollection ?? null,
      icon: <Wallet className="w-4 h-4 text-sky-700" />,
      tone: 'border-sky-200 bg-sky-50/70',
    },
    donationCollection: {
      visible: Boolean(toggles?.donationCollection && kpis?.donationCollection !== null),
      label: isBn ? 'অনুদান সংগ্রহ' : 'Donation Collection',
      value: kpis?.donationCollection ?? null,
      icon: <HeartHandshake className="w-4 h-4 text-indigo-700" />,
      tone: 'border-indigo-200 bg-indigo-50/70',
    },
    bankSettlement: {
      visible: Boolean(toggles?.bankSettlement && kpis?.bankSettlement !== null),
      label: isBn ? 'ব্যাংক সেটেলমেন্ট' : 'Bank Settlement',
      value: kpis?.bankSettlement ?? null,
      icon: <Building2 className="w-4 h-4 text-emerald-700" />,
      tone: 'border-emerald-200 bg-emerald-50/70',
    },
    totalExpenses: {
      visible: Boolean(toggles?.totalExpenses && kpis?.totalExpenses !== null),
      label: isBn ? 'অনুমোদিত মোট ব্যয়' : 'Total Approved Expenses',
      value: kpis?.totalExpenses ?? null,
      icon: <Receipt className="w-4 h-4 text-rose-700" />,
      tone: 'border-rose-200 bg-rose-50/70',
    },
    availableBankBalance: {
      visible: Boolean(toggles?.availableBankBalance && kpis?.availableBankBalance !== null),
      label: isBn ? 'উপলব্ধ ব্যাংক স্থিতি' : 'Available Bank Balance',
      value: kpis?.availableBankBalance ?? null,
      icon: <Scale className="w-4 h-4 text-slate-800" />,
      tone: 'border-slate-300 bg-white',
    },
  };

  const orderedKpiKeys = (layout?.component_order || Object.keys(kpiCardsMap)).filter(
    (k) => kpiCardsMap[k]?.visible
  );

  const sectionOrder = layout?.section_order || ['kpis', 'charts', 'categories', 'transactions'];
  const primaryCategorySlot = sectionOrder.find(
    (k) => (k === 'charts' && toggles?.charts) || (k === 'categories' && toggles?.categoryCards)
  );
  const categoryVisuals = resolveUniqueCategoryVisuals(categories);
  const totalVerifiedSpend = categories.reduce(
    (sum, c) => sum + Math.max(0, Number(c.totalSpent) || 0),
    0
  );
  const activeModalCategory: PublicExpenseCategory | null = modalCategoryId
    ? categories.find((c) => c.id === modalCategoryId) || null
    : null;
  const activeModalVisual = activeModalCategory
    ? categoryVisuals.get(activeModalCategory.id) || {
        icon: 'Coins',
        color: activeModalCategory.color || '#0284C7',
      }
    : { icon: 'Coins', color: '#0284C7' };

  const openCategoryPopup = (catId: string, subcatId: string | null = null) => {
    setModalCategoryId(catId);
    setModalSubcategoryId(subcatId);
  };

  const closeCategoryPopup = () => {
    setModalCategoryId(null);
    setModalSubcategoryId(null);
  };

  const toggleExpandCategory = (catId: string) => {
    setExpandedCatIds((prev) => {
      const next = new Set(prev);
      if (next.has(catId)) next.delete(catId);
      else next.add(catId);
      return next;
    });
  };

  const openPublicReceipts = (tx: NonNullable<FinancePublicProjection['transactions']>[number]) => {
    const mapped: FinanceExpenseDocument[] = (tx.approved_documents || []).map((d) => ({
      id: d.id,
      document_code: d.documentCode,
      expense_id: tx.id,
      document_type: d.documentType,
      original_filename: `${d.documentCode}.${d.fileFormat.toLowerCase()}`,
      bucket_name: 'finance-documents',
      storage_path: '',
      file_size_bytes: 1024,
      mime_type: d.fileFormat === 'PDF' ? 'application/pdf' : 'image/webp',
      file_format: d.fileFormat,
      verification_status: 'VERIFIED',
      public_visibility: d.publicVisibility,
      is_current: true,
      uploaded_by_name: 'Verified Admin',
      uploaded_at: tx.expense_date,
    }));
    setViewerDocs(mapped);
    setViewerOpen(true);
  };

  const padClass = layout?.density === 'COMPACT' ? 'py-8' : 'py-12';

  return (
    <section className={`${padClass} bg-white border-t border-slate-200`}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        {/* Header */}
        <div className={`flex flex-col ${alignClass} gap-2`}>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>
              {previewMode
                ? isBn ? 'প্রিভিউ মোড (অপ্রকাশিত)' : 'Preview Mode (Admin Only)'
                : isBn ? 'যাচাইকৃত আর্থিক স্বচ্ছতা' : 'Verified Public Financial Transparency'}
            </span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
            {isBn ? 'কেন্দ্রীয় তহবিল ও ব্যয়ের স্বচ্ছ হিসাব' : 'Central Event Treasury & Expense Transparency'}
          </h2>
          {toggles?.lastUpdatedDate && kpis?.lastUpdatedAt && (
            <p className="text-xs text-slate-500">
              {isBn ? 'সর্বশেষ হালনাগাদ:' : 'Last Updated:'}{' '}
              {new Date(kpis.lastUpdatedAt).toLocaleDateString()}
            </p>
          )}
        </div>

        {/* Ordered Public Sections */}
        {sectionOrder.map((secKey) => {
          if (secKey === 'kpis' && orderedKpiKeys.length > 0) {
            return (
              <div key="kpis" className={`grid ${gridColsClass} gap-3 sm:gap-4`}>
                {orderedKpiKeys.map((k) => {
                  const card = kpiCardsMap[k];
                  return (
                    <div key={k} className={`p-4 sm:p-5 rounded-3xl border shadow-2xs space-y-1.5 ${card.tone}`}>
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                          {card.label}
                        </span>
                        <span className="p-2 rounded-xl bg-white border border-slate-200/80">{card.icon}</span>
                      </div>
                      <div className="text-xl sm:text-2xl font-black font-mono text-slate-900 tabular-nums">
                        {formatBdtAmount(card.value)}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          }

          if (
            secKey === primaryCategorySlot &&
            (toggles?.charts || toggles?.categoryCards) &&
            categories.length > 0
          ) {
            return (
              <div key="category-distribution-merged" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="p-2 rounded-xl bg-sky-50 text-sky-700 border border-sky-200">
                      <BarChart3 className="w-4 h-4" />
                    </span>
                    <div>
                      <h3 className="text-sm sm:text-base font-black text-slate-900 tracking-tight">
                        {isBn
                          ? 'খাতভিত্তিক যাচাইকৃত ব্যয় বন্টন ও উপ-খাত'
                          : 'Verified Category Spend Distribution & Subcategories'}
                      </h3>
                      <p className="text-[11px] text-slate-500">
                        {isBn
                          ? `মোট যাচাইকৃত ব্যয়: ${formatBdtAmount(totalVerifiedSpend)} • অনুমোদিত ব্যয় দেখতে যেকোনো খাতে ট্যাপ করুন`
                          : `Total Verified Expenditure: ${formatBdtAmount(totalVerifiedSpend)} • Tap a category card to view its approved expense ledger`}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4 items-start">
                  {categories.map((c) => {
                    const visual = categoryVisuals.get(c.id) || { icon: 'Coins', color: c.color || '#0284C7' };
                    const spent = Math.max(0, Number(c.totalSpent) || 0);
                    const sharePct =
                      totalVerifiedSpend > 0
                        ? Number(((spent / totalVerifiedSpend) * 100).toFixed(1))
                        : 0;
                    const isExpanded = expandedCatIds.has(c.id);
                    const isSelected = modalCategoryId === c.id;

                    return (
                      <div
                        key={c.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => openCategoryPopup(c.id, null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openCategoryPopup(c.id, null);
                          }
                        }}
                        className={`rounded-2xl border p-4 transition-all duration-200 cursor-pointer space-y-3 ${
                          isSelected
                            ? 'bg-sky-50/70 shadow-md ring-2'
                            : 'bg-white border-slate-200 shadow-xs hover:shadow-md hover:border-slate-300 hover:-translate-y-0.5'
                        }`}
                        style={
                          isSelected
                            ? {
                                borderColor: visual.color,
                                boxShadow: `0 4px 14px -4px ${visual.color}33`,
                              }
                            : undefined
                        }
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <span
                              className="p-2 rounded-xl border shrink-0 transition-transform duration-200"
                              style={{
                                backgroundColor: `${visual.color}15`,
                                color: visual.color,
                                borderColor: `${visual.color}30`,
                              }}
                            >
                              <FinanceCategoryIcon iconName={visual.icon} className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <div className="font-bold text-xs sm:text-sm text-slate-900 leading-snug">
                                {isBn ? c.nameBn : c.nameEn}
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {c.expenseCount}{' '}
                                {isBn ? 'টি অনুমোদিত ভাউচার' : c.expenseCount === 1 ? 'verified voucher' : 'verified vouchers'}
                              </div>
                            </div>
                          </div>

                          <span className="font-mono font-black text-sm sm:text-base text-slate-900 whitespace-nowrap tabular-nums">
                            {formatBdtAmount(spent)}
                          </span>
                        </div>

                        {toggles?.charts && (
                          <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-500"
                              style={{
                                width: `${sharePct}%`,
                                backgroundColor: visual.color,
                              }}
                            />
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {toggles?.charts && (
                              <span style={{ color: visual.color }} className="truncate">
                                {sharePct}% {isBn ? 'ব্যয়ের অংশ' : 'of total expenditure'}
                              </span>
                            )}
                            {isSelected && (
                              <span
                                className="px-2 py-0.5 rounded-full text-[10px] font-bold text-white shrink-0"
                                style={{ backgroundColor: visual.color }}
                              >
                                {isBn ? 'নির্বাচিত' : 'Selected'}
                              </span>
                            )}
                          </div>

                          {toggles?.categoryCards && c.subcategories.length > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpandCategory(c.id);
                              }}
                              className="text-[11px] font-bold text-sky-700 hover:text-sky-900 inline-flex items-center gap-0.5 cursor-pointer shrink-0 px-2 py-1 rounded-lg bg-sky-50/80 hover:bg-sky-100 transition-colors"
                            >
                              <span>
                                {isBn ? `উপ-খাত (${c.subcategories.length})` : `Subcategories (${c.subcategories.length})`}
                              </span>
                              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>

                        {toggles?.categoryCards && isExpanded && c.subcategories.length > 0 && (
                          <div
                            className="pt-2.5 border-t border-slate-100 space-y-1.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {c.subcategories.map((sub) => (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() => openCategoryPopup(c.id, sub.id)}
                                className="w-full px-3 py-2 rounded-xl text-xs flex items-center justify-between cursor-pointer border transition-colors bg-slate-50 text-slate-800 border-slate-200 hover:bg-sky-50 hover:border-sky-300"
                              >
                                <span className="font-semibold truncate">{isBn ? sub.nameBn : sub.nameEn}</span>
                                <span className="font-mono font-bold shrink-0">{formatBdtAmount(sub.totalSpent)}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          }

          if (secKey === 'charts' || secKey === 'categories') {
            return null;
          }

          if (secKey === 'transactions' && toggles?.transactionHistory) {
            return (
              <div key="transactions" className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm sm:text-base font-black text-slate-900">
                    {isBn ? 'অনুমোদিত একক ব্যয় বিবরণী' : 'Approved Individual Expense Ledger'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => void loadProjection()}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
                  </button>
                </div>

                {transactions.length === 0 ? (
                  <p className="text-xs text-slate-500 p-6 text-center bg-slate-50 rounded-2xl border border-slate-200">
                    {isBn ? 'এই খাতে এখনো কোনো প্রকাশ্য অনুমোদিত ব্যয় নেই।' : 'No publicly approved expenses found in this selection.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {transactions.map((tx) => {
                      const txVisual = categoryVisuals.get(tx.category_id) || { icon: 'Coins', color: '#0284C7' };
                      return (
                      <div key={tx.id} className="p-4 rounded-2xl border border-slate-200 bg-white shadow-2xs space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span
                              className="inline-flex items-center gap-1.5 text-[10px] font-bold px-2.5 py-0.5 rounded-full border"
                              style={{
                                backgroundColor: `${txVisual.color}12`,
                                color: txVisual.color,
                                borderColor: `${txVisual.color}30`,
                              }}
                            >
                              <FinanceCategoryIcon iconName={txVisual.icon} className="w-3 h-3 shrink-0" />
                              <span>
                                {isBn ? tx.category_name_bn : tx.category_name_en}
                                {tx.subcategory_name_en ? ` › ${isBn ? tx.subcategory_name_bn : tx.subcategory_name_en}` : ''}
                              </span>
                            </span>
                            <h4 className="font-black text-sm text-slate-900 mt-1 truncate">
                              {isBn && tx.title_bn ? tx.title_bn : tx.title}
                            </h4>
                            <span className="text-[11px] font-mono text-slate-500">
                              {tx.expense_code} • {tx.expense_date}
                            </span>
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

                        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-600 truncate">
                            {tx.vendor_name ? `${tx.vendor_name}` : ''}
                            {tx.responsible_name ? ` • ${tx.responsible_name}` : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedTx(tx)}
                            className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[40px] shrink-0"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{isBn ? 'বিস্তারিত' : 'View Details'}</span>
                          </button>
                        </div>
                      </div>
                      );
                    })}
                  </div>
                )}

                <GlobalPagination
                  currentPage={page}
                  totalRecords={projection.transactionsTotal || 0}
                  pageSize={10}
                  onPageChange={setPage}
                  onPageSizeChange={() => {}}
                  language={language}
                />
              </div>
            );
          }

          return null;
        })}
      </div>

      {/* Category-Wise Expense Ledger Popup */}
      <CategoryExpenseLedgerModal
        isOpen={Boolean(activeModalCategory)}
        onClose={closeCategoryPopup}
        category={activeModalCategory}
        categoryVisual={activeModalVisual}
        totalVerifiedSpend={totalVerifiedSpend}
        initialSubcategoryId={modalSubcategoryId}
        previewMode={previewMode}
        transactionHistoryVisible={toggles?.popupTransactionHistory !== false}
        language={language}
        isSubModalOpen={Boolean(selectedTx) || viewerOpen}
        onSelectTransaction={(tx) => setSelectedTx(tx)}
      />

      {/* Progressive Detail Modal (stacks cleanly above Category Popup when opened from it) */}
      {selectedTx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="expense-detail-modal-title"
          data-testid="expense-detail-modal"
          className="fixed inset-0 z-[60] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setSelectedTx(null)}
        >
          <div
            className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shrink-0 px-5 pt-4 pb-3 border-b border-slate-100 flex items-start justify-between gap-3">
              <div className="min-w-0">
                {activeModalCategory && (
                  <button
                    type="button"
                    onClick={() => setSelectedTx(null)}
                    className="mb-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-sky-700 hover:text-sky-900 cursor-pointer min-h-[32px]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>
                      {isBn
                        ? `${activeModalCategory.nameBn}-এ ফিরুন`
                        : `Back to ${activeModalCategory.nameEn}`}
                    </span>
                  </button>
                )}
                <span className="font-mono text-xs font-bold text-sky-700 block">{selectedTx.expense_code}</span>
                <h4 id="expense-detail-modal-title" className="text-base font-black text-slate-900">
                  {isBn && selectedTx.title_bn ? selectedTx.title_bn : selectedTx.title}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTx(null)}
                aria-label={isBn ? 'বন্ধ করুন' : 'Close expense detail'}
                className="p-2 text-slate-400 hover:text-slate-700 rounded-xl hover:bg-slate-100 min-w-[40px] min-h-[40px] flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600">{isBn ? 'মোট ব্যয়' : 'Verified Amount'}</span>
                <strong className="text-xl font-mono font-black text-slate-900">{formatBdtAmount(selectedTx.amount)}</strong>
              </div>

              <div className="space-y-1.5 text-xs text-slate-700">
                <p>
                  <strong>{isBn ? 'খাত:' : 'Category:'}</strong>{' '}
                  {isBn ? selectedTx.category_name_bn : selectedTx.category_name_en}
                  {selectedTx.subcategory_name_en
                    ? ` › ${isBn ? selectedTx.subcategory_name_bn : selectedTx.subcategory_name_en}`
                    : ''}
                </p>
                <p><strong>{isBn ? 'তারিখ:' : 'Date:'}</strong> {selectedTx.expense_date}</p>
                {selectedTx.vendor_name && <p><strong>{isBn ? 'সরবরাহকারী:' : 'Vendor:'}</strong> {selectedTx.vendor_name}</p>}
                {selectedTx.responsible_name && <p><strong>{isBn ? 'দায়িত্বশীল:' : 'Responsible:'}</strong> {selectedTx.responsible_name}</p>}
                <p className="pt-1 text-slate-800">{isBn && selectedTx.description_bn ? selectedTx.description_bn : selectedTx.description}</p>
              </div>

              {selectedTx.receipt_missing && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{isBn ? 'আনুষ্ঠানিক রসিদ ছাড়াই বিকল্প প্রমাণে অনুমোদিত।' : 'Approved under Missing Receipt verification note.'}</span>
                </div>
              )}

              {toggles?.receiptPreviews && selectedTx.approved_documents.length > 0 && (
                <div className="space-y-2">
                  <h5 className="text-xs font-black uppercase tracking-wider text-slate-700">
                    {isBn ? 'অনুমোদিত রসিদ ও প্রমাণপত্র' : 'Approved Receipt Previews'}
                  </h5>
                  {selectedTx.approved_documents.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => openPublicReceipts(selectedTx)}
                      className="w-full p-3 rounded-xl border border-slate-200 hover:border-sky-400 flex items-center justify-between text-xs cursor-pointer"
                    >
                      <span className="font-bold flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-sky-600" />
                        <span>{FINANCE_DOCUMENT_TYPE_LABELS[d.documentType]?.[isBn ? 'bn' : 'en'] || d.documentType}</span>
                      </span>
                      <span className="font-mono text-sky-700 font-bold">{isBn ? 'দেখুন' : 'Preview'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2">
              {activeModalCategory ? (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedTx(null)}
                    className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold min-h-[42px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{isBn ? 'খাতের তালিকায় ফিরুন' : 'Back to Category'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTx(null);
                      closeCategoryPopup();
                    }}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold min-h-[42px] cursor-pointer"
                  >
                    {isBn ? 'ড্যাশবোর্ডে ফিরুন' : 'Dashboard'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setSelectedTx(null)}
                  className="w-full sm:w-auto ml-auto px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold min-h-[42px] cursor-pointer"
                >
                  {isBn ? 'বন্ধ করুন' : 'Close'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <FinanceDocumentViewerModal
        isOpen={viewerOpen}
        onClose={() => setViewerOpen(false)}
        documents={viewerDocs}
        expenseCode={selectedTx?.expense_code || ''}
        language={language}
        isAdminMode={false}
      />
    </section>
  );
};
