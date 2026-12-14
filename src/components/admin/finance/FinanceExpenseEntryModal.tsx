import React, { useState } from 'react';
import {
  X,
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Upload,
  Camera,
  Trash2,
  FileText,
  ShieldAlert,
  Wallet,
  Landmark,
  HandCoins,
} from 'lucide-react';
import {
  FinanceCategory,
  FinanceDocumentPublicVisibility,
  FinanceDocumentType,
  FinanceExpenseRecord,
  FinanceKpiMetrics,
  FinancePaymentMethod,
  FinancePaymentSource,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import {
  FINANCE_DOCUMENT_TYPE_LABELS,
  computeExpenseDeductionPreview,
  formatBdtAmount,
  validateFinanceDocumentFile,
} from '../../../utils/centralFinanceRules';
import { CameraCaptureModal } from '../../common/CameraCaptureModal';
import { Language } from '../../../types';

interface PendingAttachmentDraft {
  id: string;
  file: File;
  documentType: FinanceDocumentType;
  receiptNumber: string;
  publicVisibility: FinanceDocumentPublicVisibility;
}

interface FinanceExpenseEntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  categories: FinanceCategory[];
  metrics?: FinanceKpiMetrics | null;
  editingExpense?: FinanceExpenseRecord | null;
  language?: Language;
  onSaved: () => void;
}

export const FinanceExpenseEntryModal: React.FC<FinanceExpenseEntryModalProps> = ({
  isOpen,
  onClose,
  categories,
  metrics,
  editingExpense,
  language = 'en',
  onSaved,
}) => {
  const isBn = language === 'bn';
  const activeCategories = categories.filter((c) => c.status === 'ACTIVE');

  const now = new Date();
  const defaultDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const defaultTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [categoryId, setCategoryId] = useState(editingExpense?.category_id || activeCategories[0]?.id || '');
  const [subcategoryId, setSubcategoryId] = useState(editingExpense?.subcategory_id || '');
  const [title, setTitle] = useState(editingExpense?.title || '');
  const [titleBn, setTitleBn] = useState(editingExpense?.title_bn || '');
  const [amount, setAmount] = useState(editingExpense ? String(editingExpense.amount) : '');
  const [expenseDate, setExpenseDate] = useState(editingExpense?.expense_date || defaultDate);
  const [expenseTime, setExpenseTime] = useState(editingExpense?.expense_time?.slice(0, 5) || defaultTime);
  const [description, setDescription] = useState(editingExpense?.description || '');
  const [descriptionBn, setDescriptionBn] = useState(editingExpense?.description_bn || '');

  // Step 2: Responsible Person & Destination
  const [responsibleName, setResponsibleName] = useState(editingExpense?.responsible_name || '');
  const [responsibleMobile, setResponsibleMobile] = useState(editingExpense?.responsible_mobile || '');
  const [committeeTeam, setCommitteeTeam] = useState(editingExpense?.committee_team || '');
  const [roleResponsibility, setRoleResponsibility] = useState(editingExpense?.role_responsibility || '');
  const [purchasedItem, setPurchasedItem] = useState(editingExpense?.purchased_item || '');
  const [purchasedFor, setPurchasedFor] = useState(editingExpense?.purchased_for || '');
  const [purchasedWhere, setPurchasedWhere] = useState(editingExpense?.purchased_where || '');
  const [vendorName, setVendorName] = useState(editingExpense?.vendor_name || '');
  const [location, setLocation] = useState(editingExpense?.location || '');

  // Deduction Source (Explicit choice required for new expense; pre-filled only when editing)
  const [paymentSource, setPaymentSource] = useState<FinancePaymentSource | ''>(
    editingExpense?.payment_source || ''
  );
  const [paymentMethod, setPaymentMethod] = useState<FinancePaymentMethod>(
    editingExpense?.payment_method || 'BANK_TRANSFER'
  );
  const [transactionReference, setTransactionReference] = useState(editingExpense?.transaction_reference || '');
  const [paymentDate, setPaymentDate] = useState(editingExpense?.payment_date || defaultDate);
  const [additionalNotes, setAdditionalNotes] = useState(editingExpense?.additional_notes || '');

  // Step 4: Supporting Documents & Missing Receipt & Visibility
  const [attachments, setAttachments] = useState<PendingAttachmentDraft[]>([]);
  const [receiptMissing, setReceiptMissing] = useState(Boolean(editingExpense?.receipt_missing));
  const [missingReceiptReason, setMissingReceiptReason] = useState(editingExpense?.missing_receipt_reason || '');
  const [alternativeEvidence, setAlternativeEvidence] = useState(editingExpense?.alternative_evidence || '');
  const [publicVisibility, setPublicVisibility] = useState(Boolean(editingExpense?.public_visibility));
  const [showResponsiblePerson, setShowResponsiblePerson] = useState(
    Boolean(editingExpense?.show_responsible_person)
  );
  const [showVendor, setShowVendor] = useState(editingExpense?.show_vendor !== false);
  const [correctionReason, setCorrectionReason] = useState('');

  // Camera & Duplicate warning state
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [duplicateMatches, setDuplicateMatches] = useState<any[]>([]);
  const [duplicateAcknowledged, setDuplicateAcknowledged] = useState(false);
  const [duplicateReviewNote, setDuplicateReviewNote] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen) return null;

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const availableSubcategories = (selectedCategory?.subcategories || []).filter((s) => s.status === 'ACTIVE');

  const cashBal = Number(metrics?.availableCashBalance ?? 0);
  const bankBal = Number(metrics?.availableBankBalance ?? 0);
  const deductionPreview = computeExpenseDeductionPreview({
    availableCashBalance: cashBal,
    availableBankBalance: bankBal,
    paymentSource,
    amount: Number(amount) || 0,
    editingExpense: editingExpense
      ? {
          amount: Number(editingExpense.amount) || 0,
          payment_source: editingExpense.payment_source,
          status: editingExpense.status,
        }
      : null,
  });

  const handleSelectDeductionSource = (src: FinancePaymentSource) => {
    setError('');
    setPaymentSource(src);
    if (src === 'CASH') setPaymentMethod('CASH');
    else if (src === 'PERSONAL_ADVANCE') setPaymentMethod('PERSONAL_ADVANCE');
    else if (paymentMethod === 'CASH' || paymentMethod === 'PERSONAL_ADVANCE') {
      setPaymentMethod('BANK_TRANSFER');
    }
  };

  const validateDeductionConstraint = (): string | null => {
    if (!paymentSource) {
      return isBn
        ? 'অনুগ্রহ করে ব্যয়টি কোন অ্যাকাউন্ট থেকে কাটা হবে তা নির্বাচন করুন (Available Cash বা Available Bank Balance)।'
        : 'Please select where this expense should be deducted from (Available Cash or Available Bank Balance).';
    }
    if (metrics && (paymentSource === 'CASH' || paymentSource === 'BANK') && deductionPreview.remainingBalance < 0) {
      return isBn
        ? `নির্বাচিত অ্যাকাউন্টে পর্যাপ্ত ব্যালেন্স নেই। বর্তমান ব্যালেন্স: ${formatBdtAmount(deductionPreview.currentBalance)}, প্রয়োজন: ${formatBdtAmount(deductionPreview.expenseAmount)}।`
        : deductionPreview.errorMessage || 'Insufficient balance in selected payment source.';
    }
    return null;
  };

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (!categoryId) return isBn ? 'ক্যাটাগরি নির্বাচন করুন।' : 'Please select a major category.';
      if (!title.trim()) return isBn ? 'ব্যয়ের শিরোনাম লিখুন।' : 'Please enter an expense title.';
      if (!Number(amount) || Number(amount) <= 0) return isBn ? 'সঠিক পরিমাণ (BDT) দিন।' : 'Please enter a valid positive amount.';
      if (!expenseDate || !expenseTime) return isBn ? 'তারিখ ও সময় দিন।' : 'Expense date and time are required.';
      const srcErr = validateDeductionConstraint();
      if (srcErr) return srcErr;
      if (!description.trim()) return isBn ? 'বিস্তারিত বিবরণ লিখুন।' : 'Please enter a detailed description.';
    }
    if (s === 2) {
      if (!responsibleName.trim()) return isBn ? 'দায়িত্বশীল ব্যক্তির নাম লিখুন।' : 'Responsible person name is required.';
      if (!responsibleMobile.trim()) return isBn ? 'মোবাইল নম্বর দিন।' : 'Responsible person mobile number is required.';
      if (!purchasedItem.trim()) return isBn ? 'কী কেনা হয়েছে তা লিখুন।' : 'Please specify what was purchased.';
      if (!purchasedFor.trim()) return isBn ? 'কার জন্য কেনা হয়েছে তা লিখুন।' : 'Please specify for whom it was purchased.';
      if (!purchasedWhere.trim()) return isBn ? 'কোথা থেকে কেনা হয়েছে তা লিখুন।' : 'Please specify where it was purchased.';
      if (!vendorName.trim()) return isBn ? 'ভেন্ডর বা সরবরাহকারীর নাম দিন।' : 'Vendor/supplier name is required.';
      if (!location.trim()) return isBn ? 'অবস্থান (Location) লিখুন।' : 'Location is required.';
    }
    if (s === 3) {
      const srcErr = validateDeductionConstraint();
      if (srcErr) return srcErr;
      if (!paymentDate) return isBn ? 'পেমেন্টের তারিখ দিন।' : 'Payment date is required.';
    }
    if (s === 4) {
      const srcErr = validateDeductionConstraint();
      if (srcErr) return srcErr;
      if (receiptMissing && missingReceiptReason.trim().length < 5) {
        return isBn
          ? 'রসিদ না থাকলে ন্যূনতম ৫ অক্ষরের কারণ উল্লেখ করা বাধ্যতামূলক।'
          : 'A reason (minimum 5 characters) is mandatory when declaring Missing Receipt.';
      }
      if (editingExpense && correctionReason.trim().length < 5) {
        return isBn
          ? 'ব্যয় সংশোধনের জন্য ন্যূনতম ৫ অক্ষরের কারণ উল্লেখ করা বাধ্যতামূলক।'
          : 'A correction reason (minimum 5 characters) is required for the audit trail.';
      }
    }
    return null;
  };

  const renderDeductionSourceSelector = () => {
    const expNum = Math.max(0, Number(amount) || 0);
    const cashAfterEditBonus =
      editingExpense && editingExpense.status === 'APPROVED' && editingExpense.payment_source === 'CASH'
        ? Number(editingExpense.amount) || 0
        : 0;
    const bankAfterEditBonus =
      editingExpense && editingExpense.status === 'APPROVED' && editingExpense.payment_source === 'BANK'
        ? Number(editingExpense.amount) || 0
        : 0;
    const availCashDisplay = cashBal + cashAfterEditBonus;
    const availBankDisplay = bankBal + bankAfterEditBonus;

    return (
      <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="text-xs font-black text-slate-900 block">
            {isBn
              ? 'ব্যয়টি কোথা থেকে কাটা হবে? (বাধ্যতামূলক) *'
              : 'Deduct From (Required) — Where should this expense be deducted from? *'}
          </label>
          {!paymentSource && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
              Select Source Required
            </span>
          )}
        </div>

        {/* Two Primary Deduction Options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => handleSelectDeductionSource('CASH')}
            className={`p-3 rounded-2xl border-2 text-left transition cursor-pointer flex items-start gap-2.5 ${
              paymentSource === 'CASH'
                ? 'bg-emerald-900 text-white border-emerald-700 shadow-sm'
                : 'bg-white text-slate-800 border-slate-200 hover:border-emerald-300'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                paymentSource === 'CASH' ? 'bg-emerald-700 text-white' : 'bg-emerald-50 text-emerald-700'
              }`}
            >
              <Wallet className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-black">Available Cash (Hand Cash)</div>
              <div
                className={`text-[11px] font-mono font-bold mt-0.5 ${
                  paymentSource === 'CASH' ? 'text-emerald-200' : 'text-emerald-700'
                }`}
              >
                Current: {metrics ? formatBdtAmount(availCashDisplay) : 'Live DB Balance'}
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectDeductionSource('BANK')}
            className={`p-3 rounded-2xl border-2 text-left transition cursor-pointer flex items-start gap-2.5 ${
              paymentSource === 'BANK'
                ? 'bg-slate-900 text-white border-blue-600 shadow-sm'
                : 'bg-white text-slate-800 border-slate-200 hover:border-blue-300'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                paymentSource === 'BANK' ? 'bg-blue-600 text-white' : 'bg-sky-50 text-blue-700'
              }`}
            >
              <Landmark className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-black">Available Bank Balance</div>
              <div
                className={`text-[11px] font-mono font-bold mt-0.5 ${
                  paymentSource === 'BANK' ? 'text-sky-200' : 'text-blue-700'
                }`}
              >
                Current: {metrics ? formatBdtAmount(availBankDisplay) : 'Live DB Balance'}
              </div>
            </div>
          </button>
        </div>

        {/* Preserved Secondary Option: Personal Advance */}
        <button
          type="button"
          onClick={() => handleSelectDeductionSource('PERSONAL_ADVANCE')}
          className={`w-full px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center justify-between gap-2 text-[11px] ${
            paymentSource === 'PERSONAL_ADVANCE'
              ? 'bg-purple-900 text-white border-purple-700 font-bold'
              : 'bg-white text-slate-600 border-slate-200 hover:border-purple-300'
          }`}
        >
          <span className="flex items-center gap-1.5">
            <HandCoins className="w-3.5 h-3.5 shrink-0" />
            <span>Personal Advance (Committee Member Paid Personally — Creates Reimbursement Liability)</span>
          </span>
          {paymentSource === 'PERSONAL_ADVANCE' && (
            <span className="text-[10px] font-black uppercase bg-purple-700 px-2 py-0.5 rounded-full">
              Selected
            </span>
          )}
        </button>

        {/* Dynamic Before -> After Balance Preview */}
        {paymentSource && metrics && (
          <div
            className={`p-3 rounded-xl border text-xs space-y-1.5 ${
              deductionPreview.remainingBalance < 0 && paymentSource !== 'PERSONAL_ADVANCE'
                ? 'bg-rose-50 border-rose-300 text-rose-950'
                : paymentSource === 'PERSONAL_ADVANCE'
                ? 'bg-purple-50 border-purple-200 text-purple-950'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            {paymentSource === 'PERSONAL_ADVANCE' ? (
              <div className="flex items-center justify-between flex-wrap gap-2 text-[11px]">
                <span className="font-bold">Reimbursement Liability Recorded:</span>
                <span className="font-mono font-black">
                  +{formatBdtAmount(expNum)} (Cash &amp; Bank balances unchanged until reimbursed)
                </span>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <span className="text-slate-500 block">
                      {paymentSource === 'CASH'
                        ? 'Current Available Cash Balance:'
                        : 'Current Available Bank Balance:'}
                    </span>
                    <strong className="font-mono font-black text-slate-900">
                      {formatBdtAmount(deductionPreview.currentBalance)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Expense Amount:</span>
                    <strong className="font-mono font-black text-rose-700">
                      -{formatBdtAmount(deductionPreview.expenseAmount)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500 block">
                      {paymentSource === 'CASH'
                        ? 'Remaining Cash Balance After Expense:'
                        : 'Remaining Bank Balance After Expense:'}
                    </span>
                    <strong
                      className={`font-mono font-black ${
                        deductionPreview.remainingBalance < 0 ? 'text-rose-700' : 'text-emerald-700'
                      }`}
                    >
                      {formatBdtAmount(deductionPreview.remainingBalance)}
                    </strong>
                  </div>
                </div>

                {deductionPreview.remainingBalance < 0 && (
                  <div className="pt-1.5 border-t border-rose-200 flex items-start gap-1.5 text-[11px] font-bold text-rose-800">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>
                      Insufficient {paymentSource === 'CASH' ? 'Available Cash Balance' : 'Available Bank Balance'}.
                      Available: {formatBdtAmount(deductionPreview.currentBalance)}, Required:{' '}
                      {formatBdtAmount(deductionPreview.expenseAmount)}. Save is blocked until balance is sufficient or you choose another source.
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  const handleNextStep = () => {
    const err = validateStep(step);
    if (err) {
      setError(err);
      return;
    }
    setError('');
    setStep((prev) => Math.min(4, prev + 1) as 1 | 2 | 3 | 4);
  };

  const handleAddFiles = async (fileList: FileList | null) => {
    if (!fileList) return;
    setError('');
    const nextDrafts: PendingAttachmentDraft[] = [];
    for (const file of Array.from(fileList)) {
      const check = await validateFinanceDocumentFile(file);
      if (!check.valid) {
        setError(check.error || 'Invalid file.');
        return;
      }
      nextDrafts.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        documentType: file.type === 'application/pdf' ? 'PDF_DOCUMENT' : 'SHOP_RECEIPT',
        receiptNumber: '',
        publicVisibility: 'ADMIN_ONLY',
      });
    }
    setAttachments((prev) => [...prev, ...nextDrafts]);
  };

  const handleCameraCapture = async (dataUrl: string) => {
    try {
      const resp = await fetch(dataUrl);
      const blob = await resp.blob();
      const file = new File([blob], `voucher_capture_${Date.now()}.jpg`, { type: 'image/jpeg' });
      setAttachments((prev) => [
        ...prev,
        {
          id: `${Date.now()}-cam`,
          file,
          documentType: 'SHOP_RECEIPT',
          receiptNumber: '',
          publicVisibility: 'ADMIN_ONLY',
        },
      ]);
    } catch {
      setError('Could not process captured camera image.');
    }
  };

  const handleSubmit = async (forceConfirmDuplicate = false) => {
    const err = validateStep(4);
    if (err) {
      setError(err);
      return;
    }

    setError('');
    setSubmitting(true);

    // Check possible duplicates before creating a new transaction
    if (!editingExpense && !forceConfirmDuplicate && !duplicateAcknowledged) {
      const dupCheck = await CentralFinanceService.checkDuplicates({
        amount: Number(amount),
        expenseDate,
        categoryId,
        responsibleName: responsibleName.trim(),
        responsibleMobile: responsibleMobile.trim(),
        title: title.trim(),
      });
      if (dupCheck.hasPossibleDuplicates && dupCheck.matches.length > 0) {
        setDuplicateMatches(dupCheck.matches);
        setSubmitting(false);
        return;
      }
    }

    const res = await CentralFinanceService.saveExpense({
      id: editingExpense?.id || null,
      categoryId,
      subcategoryId: subcategoryId || null,
      title: title.trim(),
      titleBn: titleBn.trim() || null,
      description: description.trim(),
      descriptionBn: descriptionBn.trim() || null,
      amount: Number(amount),
      expenseDate,
      expenseTime: expenseTime.length === 5 ? `${expenseTime}:00` : expenseTime,
      responsibleName: responsibleName.trim(),
      responsibleMobile: responsibleMobile.trim(),
      committeeTeam: committeeTeam.trim() || null,
      roleResponsibility: roleResponsibility.trim() || null,
      purchasedItem: purchasedItem.trim(),
      purchasedFor: purchasedFor.trim(),
      purchasedWhere: purchasedWhere.trim(),
      vendorName: vendorName.trim(),
      location: location.trim(),
      paymentSource,
      paymentMethod,
      transactionReference: transactionReference.trim() || null,
      paymentDate,
      additionalNotes: additionalNotes.trim() || null,
      receiptMissing,
      missingReceiptReason: receiptMissing ? missingReceiptReason.trim() : null,
      alternativeEvidence: receiptMissing ? alternativeEvidence.trim() || null : null,
      status: 'APPROVED',
      publicVisibility,
      showResponsiblePerson,
      showVendor,
      duplicateWarningAcknowledged: forceConfirmDuplicate || duplicateAcknowledged,
      duplicateReviewNote: duplicateReviewNote.trim() || null,
      duplicateOfExpenseId: duplicateMatches[0]?.id || null,
      auditReason: editingExpense
        ? correctionReason.trim()
        : 'Recorded new direct-approved expense transaction',
    });

    if (!res.success || !res.expense) {
      setError(res.error || 'Failed to save expense.');
      setSubmitting(false);
      return;
    }

    // Upload any attached supporting documents to private finance-documents bucket
    for (const att of attachments) {
      const docRes = await CentralFinanceService.uploadAndAttachDocument({
        expenseId: res.expense.id,
        expenseCode: res.expense.expense_code,
        file: att.file,
        documentType: att.documentType,
        receiptNumber: att.receiptNumber.trim() || undefined,
        publicVisibility: att.publicVisibility,
      });
      if (!docRes.success) {
        setError(`Expense ${res.expense.expense_code} saved, but document "${att.file.name}" failed: ${docRes.error}`);
        setSubmitting(false);
        onSaved();
        return;
      }
    }

    setSubmitting(false);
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
      <div
        className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + Progressive Stepper */}
        <div className="px-5 py-4 bg-slate-900 text-white space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-black">
                {editingExpense
                  ? isBn ? `ব্যয় সম্পাদনা (${editingExpense.expense_code})` : `Edit Expense (${editingExpense.expense_code})`
                  : isBn ? 'নতুন একক ব্যয় লেনদেন যোগ করুন' : 'New Individual Expense Transaction'}
              </h3>
              <p className="text-[11px] text-slate-300">
                {isBn
                  ? 'প্রতিটি ব্যয় সরাসরি অনুমোদিত লেনদেন হিসেবে সংরক্ষিত হবে এবং ব্যালেন্স তাৎক্ষণিক আপডেট হবে।'
                  : 'Saved directly as Approved with immediate balance update & full audit trail.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] min-w-[40px] rounded-xl text-slate-300 hover:text-white hover:bg-slate-800 flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-1.5 text-[10px] font-bold">
            {[
              { id: 1, label: isBn ? '১. মূল তথ্য' : '1. Basic Info' },
              { id: 2, label: isBn ? '২. ব্যক্তি ও গন্তব্য' : '2. Person & Place' },
              { id: 3, label: isBn ? '৩. পেমেন্ট' : '3. Payment' },
              { id: 4, label: isBn ? '৪. রসিদ ও প্রকাশ' : '4. Receipts' },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  if (s.id < step) setStep(s.id as 1 | 2 | 3 | 4);
                }}
                className={`py-2 px-2 rounded-xl text-center transition cursor-pointer ${
                  step === s.id
                    ? 'bg-amber-400 text-slate-950 font-black'
                    : step > s.id
                    ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Form Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Duplicate Warning Banner */}
          {duplicateMatches.length > 0 && (
            <div className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-400 space-y-3">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-xs font-black text-amber-950">
                    {isBn ? 'সম্ভাব্য ডুপ্লিকেট ব্যয়ের সতর্কতা' : 'Possible Duplicate Expense Warning'}
                  </h4>
                  <p className="text-[11px] text-amber-900 mt-0.5">
                    {isBn
                      ? 'একই পরিমাণ, তারিখ, ব্যক্তি ও খাতের একটি লেনদেন ইতিমধ্যেই রয়েছে। এটি বৈধ পৃথক খরচ হলে নিচে নিশ্চিত করুন।'
                      : 'Similar expense(s) share the same amount, date, category, and person. Legitimate identical expenses are never auto-merged — confirm if this is a separate transaction.'}
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                {duplicateMatches.map((m) => (
                  <div key={m.id} className="p-2 rounded-xl bg-white border border-amber-200 text-xs flex justify-between">
                    <span>
                      <strong className="font-mono">{m.expense_code}</strong> • {m.title} ({m.responsible_name})
                    </span>
                    <strong className="font-mono">{formatBdtAmount(m.amount)}</strong>
                  </div>
                ))}
              </div>
              <input
                type="text"
                value={duplicateReviewNote}
                onChange={(e) => setDuplicateReviewNote(e.target.value)}
                placeholder="Optional note confirming why this is a separate transaction (e.g. Shift 2 breakfast)..."
                className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDuplicateAcknowledged(true);
                    void handleSubmit(true);
                  }}
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer min-h-[42px]"
                >
                  {isBn ? 'হ্যাঁ, পৃথক লেনদেন হিসেবে সংরক্ষণ করুন' : 'Confirm Legitimate Separate Expense'}
                </button>
                <button
                  type="button"
                  onClick={() => setDuplicateMatches([])}
                  className="px-4 py-2 rounded-xl bg-white border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer min-h-[42px]"
                >
                  {isBn ? 'ফিরে গিয়ে যাচাই করুন' : 'Go Back & Review'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 1: BASIC INFO */}
          {step === 1 && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Major Category *</label>
                  <select
                    value={categoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      setSubcategoryId('');
                    }}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
                  >
                    <option value="">-- Select Category --</option>
                    {activeCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {isBn ? c.nameBn : c.nameEn}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Subcategory</label>
                  <select
                    value={subcategoryId}
                    onChange={(e) => setSubcategoryId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
                  >
                    <option value="">-- Optional Subcategory --</option>
                    {availableSubcategories.map((s) => (
                      <option key={s.id} value={s.id}>
                        {isBn ? s.nameBn : s.nameEn}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Expense Title (EN) *</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Morning Breakfast Batch 1"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Expense Title (BN - Optional)</label>
                  <input
                    type="text"
                    value={titleBn}
                    onChange={(e) => setTitleBn(e.target.value)}
                    placeholder="যেমন: সকালের নাস্তা (প্রথম ধাপ)"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Amount (BDT ৳) *</label>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="10000"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Expense Date *</label>
                  <input
                    type="date"
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Expense Time *</label>
                  <input
                    type="time"
                    value={expenseTime}
                    onChange={(e) => setExpenseTime(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
              </div>

              {renderDeductionSourceSelector()}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Detailed Description (EN) *</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe items, quantity, and purpose..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Detailed Description (BN - Optional)</label>
                <textarea
                  rows={2}
                  value={descriptionBn}
                  onChange={(e) => setDescriptionBn(e.target.value)}
                  placeholder="বাংলা বিবরণ (ঐচ্ছিক)..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>
          )}

          {/* STEP 2: RESPONSIBLE PERSON & EXPENSE DESTINATION */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">Responsible Person</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Person's Full Name *</label>
                    <input
                      type="text"
                      value={responsibleName}
                      onChange={(e) => setResponsibleName(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number *</label>
                    <input
                      type="tel"
                      value={responsibleMobile}
                      onChange={(e) => setResponsibleMobile(e.target.value)}
                      placeholder="017XXXXXXXX"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Committee / Team</label>
                    <input
                      type="text"
                      value={committeeTeam}
                      onChange={(e) => setCommitteeTeam(e.target.value)}
                      placeholder="e.g. Food & Refreshment Sub-Committee"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Role or Responsibility</label>
                    <input
                      type="text"
                      value={roleResponsibility}
                      onChange={(e) => setRoleResponsibility(e.target.value)}
                      placeholder="e.g. Coordinator"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">Expense Destination</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">What was purchased? *</label>
                    <input
                      type="text"
                      value={purchasedItem}
                      onChange={(e) => setPurchasedItem(e.target.value)}
                      placeholder="e.g. 500 Breakfast Boxes"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">For whom was it purchased? *</label>
                    <input
                      type="text"
                      value={purchasedFor}
                      onChange={(e) => setPurchasedFor(e.target.value)}
                      placeholder="e.g. Registered Alumni & Volunteers"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Where was it purchased? *</label>
                    <input
                      type="text"
                      value={purchasedWhere}
                      onChange={(e) => setPurchasedWhere(e.target.value)}
                      placeholder="e.g. New Market, Faridpur"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Vendor / Supplier *</label>
                    <input
                      type="text"
                      value={vendorName}
                      onChange={(e) => setVendorName(e.target.value)}
                      placeholder="e.g. Royal Chef Catering"
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Delivery / Event Location *</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. School Campus Large Field"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {/* STEP 3: PAYMENT INFORMATION */}
          {step === 3 && (
            <div className="space-y-4">
              {renderDeductionSourceSelector()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Payment Method *</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as FinancePaymentMethod)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white"
                  >
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="CASH">Cash</option>
                    <option value="PERSONAL_ADVANCE">Personal Advance</option>
                    <option value="BKASH">bKash</option>
                    <option value="NAGAD">Nagad</option>
                    <option value="ROCKET">Rocket</option>
                    <option value="CARD">Card</option>
                    <option value="CHEQUE">Cheque</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Transaction Reference</label>
                  <input
                    type="text"
                    value={transactionReference}
                    onChange={(e) => setTransactionReference(e.target.value)}
                    placeholder="TrxID / Cheque No."
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Payment Date *</label>
                  <input
                    type="date"
                    value={paymentDate}
                    onChange={(e) => setPaymentDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Additional Notes</label>
                <textarea
                  rows={2}
                  value={additionalNotes}
                  onChange={(e) => setAdditionalNotes(e.target.value)}
                  placeholder="Optional payment or procurement remarks..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>
          )}

          {/* STEP 4: SUPPORTING DOCUMENTS, MISSING RECEIPT & VISIBILITY */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-900">
                      Supporting Receipts & Documents (Multiple Allowed)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Stored in private `finance-documents` bucket. Images & PDFs up to 10 MB each.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5 min-h-[40px]">
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Files</span>
                      <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        onChange={(e) => handleAddFiles(e.target.files)}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsCameraOpen(true)}
                      className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5 min-h-[40px]"
                    >
                      <Camera className="w-3.5 h-3.5" />
                      <span>Camera</span>
                    </button>
                  </div>
                </div>

                {attachments.length > 0 && (
                  <div className="space-y-2.5">
                    {attachments.map((att) => (
                      <div
                        key={att.id}
                        className="p-3 rounded-xl bg-white border border-slate-200 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5 truncate">
                            <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                            <span className="truncate">{att.file.name}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <select
                            value={att.documentType}
                            onChange={(e) =>
                              setAttachments((prev) =>
                                prev.map((x) =>
                                  x.id === att.id
                                    ? { ...x, documentType: e.target.value as FinanceDocumentType }
                                    : x
                                )
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                          >
                            {Object.entries(FINANCE_DOCUMENT_TYPE_LABELS).map(([k, lbl]) => (
                              <option key={k} value={k}>
                                {lbl[isBn ? 'bn' : 'en']}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={att.receiptNumber}
                            onChange={(e) =>
                              setAttachments((prev) =>
                                prev.map((x) =>
                                  x.id === att.id ? { ...x, receiptNumber: e.target.value } : x
                                )
                              )
                            }
                            placeholder="Receipt / Memo No."
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono"
                          />
                          <select
                            value={att.publicVisibility}
                            onChange={(e) =>
                              setAttachments((prev) =>
                                prev.map((x) =>
                                  x.id === att.id
                                    ? {
                                        ...x,
                                        publicVisibility: e.target.value as FinanceDocumentPublicVisibility,
                                      }
                                    : x
                                )
                              )
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                          >
                            <option value="ADMIN_ONLY">Admin Only (Private)</option>
                            <option value="APPROVED_PUBLIC_PREVIEW">Approved Public Preview</option>
                            <option value="PUBLIC">Public</option>
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Missing Receipt Declaration */}
              <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/60 space-y-2.5">
                <label className="flex items-center gap-2 text-xs font-bold text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={receiptMissing}
                    onChange={(e) => setReceiptMissing(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <span>Declare Missing Receipt (No formal receipt available)</span>
                </label>

                {receiptMissing && (
                  <div className="space-y-2 pt-1">
                    <input
                      type="text"
                      value={missingReceiptReason}
                      onChange={(e) => setMissingReceiptReason(e.target.value)}
                      placeholder="Mandatory reason for missing receipt (min 5 chars)..."
                      className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
                    />
                    <input
                      type="text"
                      value={alternativeEvidence}
                      onChange={(e) => setAlternativeEvidence(e.target.value)}
                      placeholder="Alternative evidence (e.g. witness confirmation, photo, SMS)..."
                      className="w-full px-3 py-2 rounded-xl border border-amber-300 bg-white text-xs"
                    />
                  </div>
                )}
              </div>

              {/* Public Visibility & Audit Settings */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                  {isBn ? 'পাবলিক প্রদর্শন ও অডিট তথ্য' : 'Public Transparency & Audit Info'}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={publicVisibility}
                      onChange={(e) => setPublicVisibility(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    <span>Allow Public Display</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showResponsiblePerson}
                      onChange={(e) => setShowResponsiblePerson(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    <span>Show Person Name</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showVendor}
                      onChange={(e) => setShowVendor(e.target.checked)}
                      className="h-4 w-4 rounded"
                    />
                    <span>Show Vendor</span>
                  </label>
                </div>

                {editingExpense ? (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <label className="text-xs font-bold text-slate-800 block">
                      {isBn
                        ? 'সংশোধনের কারণ (অডিট ট্রেইলের জন্য বাধ্যতামূলক) *'
                        : 'Correction / Edit Reason (Mandatory for Audit Trail) *'}
                    </label>
                    <input
                      type="text"
                      value={correctionReason}
                      onChange={(e) => setCorrectionReason(e.target.value)}
                      placeholder={
                        isBn
                          ? 'উদাহরণ: ক্যাশ মেমো অনুযায়ী সঠিক পরিমাণ সংশোধন (ন্যূনতম ৫ অক্ষর)'
                          : 'e.g. Corrected amount/vendor per final shop memo (min 5 chars)'
                      }
                      className="w-full px-3 py-2.5 rounded-xl border border-amber-300 bg-amber-50/40 text-xs"
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2 font-medium">
                    {isBn
                      ? 'সংরক্ষণ করার সাথে সাথে ব্যয়টি অনুমোদিত হিসেবে যুক্ত হবে এবং Created By, সময়, রসিদ অবস্থা ও অডিট লগ সংরক্ষিত থাকবে।'
                      : 'Saves immediately as Approved so balances update at once. Created By, timestamp, receipt status, and immutable audit history are recorded automatically.'}
                  </p>
                )}

                {metrics && paymentSource && (
                  <div className="p-3 rounded-xl bg-slate-900 text-white text-[11px] flex items-center justify-between gap-2 flex-wrap">
                    <span>
                      Deduct From: <strong>{deductionPreview.sourceLabel}</strong>
                    </span>
                    {paymentSource !== 'PERSONAL_ADVANCE' ? (
                      <span className="font-mono font-bold">
                        {formatBdtAmount(deductionPreview.currentBalance)}{' '}
                        <ArrowRight className="w-3 h-3 inline text-emerald-400" />{' '}
                        <strong
                          className={
                            deductionPreview.remainingBalance < 0 ? 'text-rose-400' : 'text-emerald-300'
                          }
                        >
                          {formatBdtAmount(deductionPreview.remainingBalance)}
                        </strong>
                      </span>
                    ) : (
                      <span className="font-mono font-bold text-purple-300">
                        +{formatBdtAmount(deductionPreview.expenseAmount)} Liability
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => {
                setError('');
                setStep((s) => Math.max(1, s - 1) as 1 | 2 | 3 | 4);
              }}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{isBn ? 'পূর্ববর্তী' : 'Back'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer min-h-[44px]"
            >
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
          )}

          {step < 4 ? (
            <button
              type="button"
              onClick={handleNextStep}
              className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer min-h-[44px]"
            >
              <span>{isBn ? 'পরবর্তী ধাপ' : 'Next Step'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={
                submitting ||
                !paymentSource ||
                (Boolean(metrics) &&
                  (paymentSource === 'CASH' || paymentSource === 'BANK') &&
                  deductionPreview.remainingBalance < 0)
              }
              onClick={() => void handleSubmit(false)}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[44px]"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {submitting
                  ? isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'
                  : editingExpense
                  ? isBn ? 'সংশোধন সংরক্ষণ' : 'Save Correction'
                  : isBn ? 'ব্যয় সংরক্ষণ করুন' : 'Save Expense'}
              </span>
            </button>
          )}
        </div>
      </div>

      <CameraCaptureModal
        isOpen={isCameraOpen}
        onClose={() => setIsCameraOpen(false)}
        onCapture={handleCameraCapture}
        title={isBn ? 'রসিদ / ভাউচার ছবি তুলুন' : 'Capture Receipt / Voucher'}
      />
    </div>
  );
};
