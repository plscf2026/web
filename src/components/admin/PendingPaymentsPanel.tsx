import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Search,
  RefreshCw,
  Eye,
  Edit2,
  Trash2,
  RotateCcw,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileText,
  Upload,
  Lock,
  X,
  ExternalLink,
  AlertCircle,
  Loader2,
  Ban,
  CreditCard,
  Banknote,
} from 'lucide-react';
import {
  PendingBookingService,
  PendingBookingRecord,
  PendingBookingCounts,
  PendingBookingFilter,
  GatewayOrderCheckResult,
  evaluatePendingDeletionSafety,
} from '../../services/pendingBookingService';
import { StudentPhotoStorageService } from '../../services/studentPhotoStorageService';
import { supabase } from '../../services/supabase';
import { Language } from '../../types';

interface PendingPaymentsPanelProps {
  language: Language;
  selectedYear: number;
  isSuperAdmin: boolean;
  adminId?: string;
  adminName?: string;
  onCountsUpdated?: (counts: PendingBookingCounts) => void;
  onOrderPromoted?: () => void;
}

const TSHIRT_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'Oversize 50'] as const;

export function PendingPaymentsPanel({
  language,
  selectedYear,
  isSuperAdmin,
  adminId,
  adminName,
  onCountsUpdated,
  onOrderPromoted,
}: PendingPaymentsPanelProps) {
  const isBn = language === 'bn';
  const [statusFilter, setStatusFilter] = useState<PendingBookingFilter>('active_unpaid');
  const [envFilter, setEnvFilter] = useState<'all' | 'production' | 'sandbox'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  const pageSize = 30;

  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'info' | 'error'; text: string } | null>(null);
  const [items, setItems] = useState<PendingBookingRecord[]>([]);
  const [counts, setCounts] = useState<PendingBookingCounts>({
    active_unpaid_count: 0,
    pending_status_count: 0,
    failed_or_cancelled_count: 0,
    deleted_count: 0,
    paid_orders_count: 0,
    total_matching: 0,
  });

  // View Modal state
  const [viewOrder, setViewOrder] = useState<PendingBookingRecord | null>(null);
  const [signedDocUrl, setSignedDocUrl] = useState<string | null>(null);
  const [isLoadingDocUrl, setIsLoadingDocUrl] = useState(false);

  // Per-row Gateway Check state
  const [checkingInvoice, setCheckingInvoice] = useState<string | null>(null);

  // Edit Modal state
  const [editOrder, setEditOrder] = useState<PendingBookingRecord | null>(null);
  const [editForm, setEditForm] = useState<Record<string, any>>({});
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isUploadingParentPhoto, setIsUploadingParentPhoto] = useState(false);
  const [isUploadingDoc, setIsUploadingDoc] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Soft Delete Modal state
  const [deleteOrder, setDeleteOrder] = useState<PendingBookingRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteGatewayCheck, setDeleteGatewayCheck] = useState<GatewayOrderCheckResult | null>(null);
  const [isCheckingBeforeDelete, setIsCheckingBeforeDelete] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const isDeletingRef = useRef(false);
  const isRestoringRef = useRef(false);

  // Restore state
  const [restoringInvoice, setRestoringInvoice] = useState<string | null>(null);

  // Pay / Settle Modal state (Admin PayStation Checkout or Manual Settlement)
  const [payOrder, setPayOrder] = useState<PendingBookingRecord | null>(null);
  const [payMode, setPayMode] = useState<'paystation' | 'manual'>('paystation');
  const [isInitiatingGatewayPay, setIsInitiatingGatewayPay] = useState(false);
  const [activeCheckoutUrl, setActiveCheckoutUrl] = useState<string | null>(null);
  const [activeCheckoutInvoice, setActiveCheckoutInvoice] = useState<string | null>(null);
  const [isCheckingGatewayPay, setIsCheckingGatewayPay] = useState(false);
  const [manualMethod, setManualMethod] = useState<'cash' | 'bkash' | 'nagad' | 'rocket' | 'bank_transfer' | 'card'>('cash');
  const [manualReference, setManualReference] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [manualIncludeGatewayFee, setManualIncludeGatewayFee] = useState(false);
  const [isSettlingManual, setIsSettlingManual] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setPage(0);
    }, 280);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const onCountsUpdatedRef = useRef(onCountsUpdated);
  onCountsUpdatedRef.current = onCountsUpdated;
  const isLoadingRef = useRef(false);
  const realtimeTimerRef = useRef<number | null>(null);

  const loadPendingBookings = useCallback(async () => {
    if (isLoadingRef.current) return;
    isLoadingRef.current = true;
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await PendingBookingService.listPendingBookings({
        statusFilter,
        environment: envFilter,
        year: selectedYear,
        search: debouncedSearch,
        limit: pageSize,
        offset: page * pageSize,
      });

      if (!res.success) {
        setErrorMsg(res.error || 'Failed to load pending bookings from Supabase.');
        return;
      }

      setItems(res.items);
      setCounts(res.counts);
      onCountsUpdatedRef.current?.(res.counts);
    } finally {
      isLoadingRef.current = false;
      setIsLoading(false);
    }
  }, [statusFilter, envFilter, selectedYear, debouncedSearch, page]);

  useEffect(() => {
    void loadPendingBookings();
  }, [loadPendingBookings]);

  // Debounced real-time synchronization & fallback polling when viewing Pending Payments
  useEffect(() => {
    let active = true;
    const scheduleReload = (delayMs = 1500) => {
      if (!active) return;
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
      }
      realtimeTimerRef.current = window.setTimeout(() => {
        realtimeTimerRef.current = null;
        if (active) void loadPendingBookings();
      }, delayMs);
    };

    const channel = supabase
      .channel(`pending-panel-sync-${selectedYear}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pending_orders' },
        () => {
          scheduleReload(1500);
        }
      )
      .subscribe();

    const intervalId = window.setInterval(() => {
      if (active) void loadPendingBookings();
    }, 60000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        scheduleReload(500);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      if (realtimeTimerRef.current !== null) {
        window.clearTimeout(realtimeTimerRef.current);
        realtimeTimerRef.current = null;
      }
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [loadPendingBookings, selectedYear]);

  // Resolve private signed URL whenever viewing an order with a document
  useEffect(() => {
    let cancelled = false;
    setSignedDocUrl(null);
    if (!viewOrder) return;
    const rawDoc = viewOrder.document_storage_path || viewOrder.document_url;
    if (!rawDoc) return;
    setIsLoadingDocUrl(true);
    PendingBookingService.getSignedDocumentUrl(rawDoc).then((url) => {
      if (!cancelled) {
        setSignedDocUrl(url);
        setIsLoadingDocUrl(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [viewOrder]);

  const handleCheckGatewayStatus = async (order: PendingBookingRecord) => {
    setCheckingInvoice(order.invoice_number);
    setBannerMsg(null);
    const checkRes = await PendingBookingService.checkGatewayStatus(order.invoice_number);
    setCheckingInvoice(null);

    if (!checkRes.success) {
      setBannerMsg({
        type: 'error',
        text: checkRes.message || `Gateway check failed for ${order.invoice_number}`,
      });
      await loadPendingBookings();
      return;
    }

    if (checkRes.promoted) {
      setBannerMsg({
        type: 'success',
        text: `${order.invoice_number} confirmed PAID by PayStation (${checkRes.trx_id || 'verified'}) and automatically finalized into Paid Bookings (${checkRes.registration_id || 'promoted'})!`,
      });
      if (viewOrder?.invoice_number === order.invoice_number) setViewOrder(null);
      await loadPendingBookings();
      onOrderPromoted?.();
      return;
    }

    setBannerMsg({
      type: 'info',
      text: `${order.invoice_number}: PayStation status is "${checkRes.gateway_status || 'unknown'}" (age: ${checkRes.order_age_minutes ?? 0} mins).`,
    });
    await loadPendingBookings();
  };

  const openEditModal = (order: PendingBookingRecord) => {
    if (!isSuperAdmin) return;
    const fd = order.form_data || {};
    setEditForm({
      fullName: fd.fullName || order.customer_name || '',
      fullNameBn: fd.fullNameBn || '',
      mobileNumber: fd.mobileNumber || order.customer_phone || '',
      email: fd.email || order.customer_email || '',
      gender: fd.gender || '',
      bloodGroup: fd.bloodGroup || '',
      address: fd.address || '',
      studentId: fd.studentId || '',
      passingYear: fd.passingYear || '',
      lastClassAttended: fd.lastClassAttended || '',
      currentClass: fd.currentClass || '',
      batchName: fd.batchName || '',
      groupOrSection: fd.groupOrSection || '',
      rollNumber: fd.rollNumber || '',
      tShirtSize: fd.tShirtSize || 'L',
      notes: fd.notes || '',
      parentName: fd.parentName || '',
      parentPhone: fd.parentPhone || '',
      parentRelation: fd.parentRelation || '',
      parentAge: fd.parentAge || '',
      photoUrl: fd.photoUrl || '',
      photoStoragePath: fd.photoStoragePath || '',
      parentPhotoUrl: fd.parentPhotoUrl || '',
      parentPhotoStoragePath: fd.parentPhotoStoragePath || '',
      documentUrl: order.document_url || fd.documentUrl || '',
      documentName: order.document_name || fd.documentName || '',
      documentStoragePath: order.document_storage_path || fd.documentStoragePath || '',
    });
    setEditError(null);
    setEditOrder(order);
  };

  const handleUploadEditPhoto = async (file: File, target: 'student' | 'parent') => {
    if (!editOrder) return;
    if (target === 'student') setIsUploadingPhoto(true);
    else setIsUploadingParentPhoto(true);
    setEditError(null);

    const res = await StudentPhotoStorageService.uploadStudentPhoto({
      fileOrDataUrl: file,
      registrationId: editOrder.form_data?.registrationId || editOrder.invoice_number,
      batchYear: editForm.passingYear || String(selectedYear),
      isParent: target === 'parent',
    });

    if (target === 'student') setIsUploadingPhoto(false);
    else setIsUploadingParentPhoto(false);

    if (!res.success || !res.publicUrl) {
      setEditError(res.error || 'Failed to upload photo to Supabase Storage.');
      return;
    }

    if (target === 'student') {
      setEditForm((prev) => ({
        ...prev,
        photoUrl: res.publicUrl,
        photoStoragePath: res.storagePath,
      }));
    } else {
      setEditForm((prev) => ({
        ...prev,
        parentPhotoUrl: res.publicUrl,
        parentPhotoStoragePath: res.storagePath,
      }));
    }
  };

  const handleUploadEditDocument = async (file: File) => {
    if (!editOrder) return;
    setIsUploadingDoc(true);
    setEditError(null);
    const res = await PendingBookingService.uploadPendingDocument({
      file,
      invoiceNumber: editOrder.invoice_number,
    });
    setIsUploadingDoc(false);

    if (!res.success || !res.storagePath) {
      setEditError(res.error || 'Failed to upload document to Supabase Storage.');
      return;
    }

    setEditForm((prev) => ({
      ...prev,
      documentUrl: res.documentUrl,
      documentName: res.documentName,
      documentStoragePath: res.storagePath,
    }));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editOrder || !isSuperAdmin) return;
    setEditError(null);

    if (!editForm.fullName?.trim() || !editForm.mobileNumber?.trim()) {
      setEditError('Full name and mobile number are required.');
      return;
    }

    setIsSavingEdit(true);
    const res = await PendingBookingService.updatePendingBooking({
      invoiceNumber: editOrder.invoice_number,
      updates: editForm,
      adminId,
      adminName,
    });
    setIsSavingEdit(false);

    if (!res.success) {
      setEditError(res.error || 'Failed to save changes.');
      return;
    }

    setBannerMsg({
      type: 'success',
      text: `Updated pending booking ${editOrder.invoice_number} directly in Supabase.`,
    });
    setEditOrder(null);
    await loadPendingBookings();
  };

  const openDeleteModal = async (order: PendingBookingRecord) => {
    if (!isSuperAdmin) return;
    setDeleteOrder(order);
    setDeleteReason('');
    setDeleteError(null);
    setDeleteGatewayCheck(null);
    setIsCheckingBeforeDelete(true);

    const checkRes = await PendingBookingService.checkGatewayStatus(order.invoice_number);
    setIsCheckingBeforeDelete(false);
    setDeleteGatewayCheck(checkRes);

    if (checkRes.promoted || checkRes.is_paid) {
      setBannerMsg({
        type: 'success',
        text: `Safety Block: PayStation confirmed ${order.invoice_number} is PAID (${checkRes.trx_id || 'verified'}). Booking was automatically finalized into Paid Bookings instead of deleting.`,
      });
      setDeleteOrder(null);
      await loadPendingBookings();
      onOrderPromoted?.();
    }
  };

  const handleConfirmSoftDelete = async () => {
    if (!deleteOrder || !deleteGatewayCheck || !isSuperAdmin || isDeletingRef.current) return;
    const assessment = evaluatePendingDeletionSafety(deleteOrder, deleteGatewayCheck);
    if (!assessment.allowed) {
      setDeleteError(assessment.message);
      return;
    }
    if (deleteReason.trim().length < 5) {
      setDeleteError('Please enter a deletion reason (at least 5 characters) for the audit trail.');
      return;
    }

    isDeletingRef.current = true;
    setIsConfirmingDelete(true);
    setDeleteError(null);
    try {
      const res = await PendingBookingService.softDeletePendingBooking({
        invoiceNumber: deleteOrder.invoice_number,
        reason: deleteReason.trim(),
        gatewayStatus: deleteGatewayCheck.gateway_status || 'unknown',
        gatewayTrxId: deleteGatewayCheck.trx_id || '',
        gatewayCheckedAt: deleteGatewayCheck.checked_at || new Date().toISOString(),
        adminId,
        adminName,
      });

      if (!res.success) {
        setDeleteError(res.error || 'Soft delete blocked by backend safety guard.');
        return;
      }

      const memberLabel = deleteOrder.form_data?.fullName || deleteOrder.customer_name || 'Member';
      const deletedAttempts = res.deletedCount ?? 1;
      setBannerMsg({
        type: 'info',
        text: res.idempotent
          ? `${memberLabel} is already in Deleted / Trash (no duplicate entry created).`
          : deletedAttempts > 1
          ? `Moved ${memberLabel} (${deletedAttempts} unpaid attempts, primary ${deleteOrder.invoice_number}) to Deleted / Trash as 1 grouped entry with full audit log.`
          : `Pending booking ${deleteOrder.invoice_number} (${memberLabel}) moved to Deleted / Trash with full audit log.`,
      });
      setDeleteOrder(null);
      if (viewOrder?.invoice_number === deleteOrder.invoice_number) setViewOrder(null);
      await loadPendingBookings();
    } finally {
      isDeletingRef.current = false;
      setIsConfirmingDelete(false);
    }
  };

  const handleRestoreOrder = async (order: PendingBookingRecord) => {
    if (!isSuperAdmin || isRestoringRef.current) return;
    isRestoringRef.current = true;
    setRestoringInvoice(order.invoice_number);
    setBannerMsg(null);
    try {
      const res = await PendingBookingService.restorePendingBooking({
        invoiceNumber: order.invoice_number,
        reason: 'Restored by Super Admin from Pending Payments Trash',
        adminId,
        adminName,
      });

      if (!res.success) {
        setBannerMsg({
          type: 'error',
          text: res.error || `Failed to restore ${order.invoice_number}`,
        });
        return;
      }

      const restoredAttempts = res.restoredCount ?? 1;
      setBannerMsg({
        type: 'success',
        text: res.idempotent
          ? `${order.invoice_number} is already restored to Active Pending Payments.`
          : restoredAttempts > 1
          ? `Restored ${order.form_data?.fullName || order.customer_name || order.invoice_number} (${restoredAttempts} attempts) back into Active Pending Payments.`
          : `Restored ${order.invoice_number} back into Active Pending Payments.`,
      });
      await loadPendingBookings();
    } finally {
      isRestoringRef.current = false;
      setRestoringInvoice(null);
    }
  };

  const openPayModal = (order: PendingBookingRecord) => {
    if (!isSuperAdmin || order.is_deleted) return;
    setPayOrder(order);
    setPayMode('paystation');
    setIsInitiatingGatewayPay(false);
    setActiveCheckoutUrl(null);
    setActiveCheckoutInvoice(null);
    setIsCheckingGatewayPay(false);
    setManualMethod('cash');
    setManualReference('');
    setManualNotes('');
    setManualIncludeGatewayFee(false);
    setIsSettlingManual(false);
    setPayError(null);
  };

  const handleVerifyAdminCheckout = useCallback(
    async (invoiceToVerify: string, customerNameFallback?: string | null) => {
      if (!invoiceToVerify) return;
      setIsCheckingGatewayPay(true);
      const checkRes = await PendingBookingService.checkGatewayStatus(invoiceToVerify);
      setIsCheckingGatewayPay(false);

      if (checkRes.success && (checkRes.is_paid || checkRes.promoted)) {
        setBannerMsg({
          type: 'success',
          text: `PayStation confirmed payment for ${customerNameFallback || invoiceToVerify}! Registration finalized (${checkRes.registration_id || 'PROMOTED'}) and moved to Paid Bookings.`,
        });
        setPayOrder(null);
        setActiveCheckoutUrl(null);
        setActiveCheckoutInvoice(null);
        if (viewOrder?.invoice_number === payOrder?.invoice_number) setViewOrder(null);
        await loadPendingBookings();
        onOrderPromoted?.();
        return;
      }

      if (!checkRes.success) {
        setPayError(checkRes.message || 'Unable to verify PayStation transaction status right now.');
      }
    },
    [loadPendingBookings, onOrderPromoted, payOrder?.invoice_number, viewOrder?.invoice_number]
  );

  // Auto-poll newly initiated Admin PayStation session every 4s while Pay Modal is open
  useEffect(() => {
    if (!payOrder || payMode !== 'paystation' || !activeCheckoutInvoice) return;
    const timer = window.setInterval(() => {
      void handleVerifyAdminCheckout(activeCheckoutInvoice, payOrder.customer_name);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [payOrder, payMode, activeCheckoutInvoice, handleVerifyAdminCheckout]);

  const handleStartAdminGatewayPayment = async () => {
    if (!payOrder || !isSuperAdmin) return;
    setPayError(null);
    setIsInitiatingGatewayPay(true);

    const res = await PendingBookingService.initiateAdminPayStationCheckout(payOrder);
    setIsInitiatingGatewayPay(false);

    if (res.alreadyPaid) {
      setBannerMsg({
        type: 'success',
        text: `Already paid & finalized (${res.registrationId || payOrder.invoice_number}). Moved to Paid Bookings.`,
      });
      setPayOrder(null);
      await loadPendingBookings();
      onOrderPromoted?.();
      return;
    }

    if (!res.success || !res.paymentUrl || !res.invoiceNumber) {
      setPayError(res.error || 'Could not initiate PayStation checkout.');
      return;
    }

    setActiveCheckoutUrl(res.paymentUrl);
    setActiveCheckoutInvoice(res.invoiceNumber);
    window.open(res.paymentUrl, '_blank', 'noopener,noreferrer');
    await loadPendingBookings();
  };

  const handleSettleManually = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payOrder || !isSuperAdmin) return;
    setPayError(null);

    if (manualMethod !== 'cash' && manualReference.trim().length < 3) {
      setPayError(`Please enter a valid transaction / reference ID for ${manualMethod.toUpperCase()}.`);
      return;
    }

    setIsSettlingManual(true);
    const res = await PendingBookingService.settlePendingBookingManually({
      invoiceNumber: payOrder.invoice_number,
      paymentMethod: manualMethod,
      reference: manualReference,
      notes: manualNotes,
      includeGatewayFee: manualIncludeGatewayFee,
      adminId,
      adminName,
    });
    setIsSettlingManual(false);

    if (!res.success) {
      setPayError(res.error || 'Failed to settle pending booking manually.');
      return;
    }

    setBannerMsg({
      type: 'success',
      text: `Settled ${payOrder.form_data?.fullName || payOrder.customer_name || payOrder.invoice_number} (BDT ${Number(res.settledAmount || 0).toLocaleString()} via ${manualMethod.toUpperCase()}, Ref: ${res.transactionId}). Finalized as ${res.registrationId} in Paid Bookings.`,
    });
    setPayOrder(null);
    if (viewOrder?.invoice_number === payOrder.invoice_number) setViewOrder(null);
    await loadPendingBookings();
    onOrderPromoted?.();
  };

  const renderGatewayBadge = (order: PendingBookingRecord) => {
    const gw = String(order.gateway_status || order.status || 'pending').toLowerCase();
    if (gw === 'failed' || gw === 'initiation_failed') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
          <AlertCircle className="w-3 h-3" />
          {gw === 'initiation_failed' ? 'Initiation Failed' : 'Payment Failed'}
        </span>
      );
    }
    if (gw === 'cancelled' || gw === 'canceled') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-800 border border-slate-300">
          <Ban className="w-3 h-3" />
          Cancelled
        </span>
      );
    }
    if (gw === 'expired' || gw === 'not_found') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-orange-100 text-orange-800 border border-orange-200">
          <Clock className="w-3 h-3" />
          {gw === 'not_found' ? 'Not Initiated' : 'Expired'}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
        <Clock className="w-3 h-3" />
        {gw === 'processing' ? 'Gateway Processing' : 'Awaiting Payment'}
      </span>
    );
  };

  const deletionSafety = deleteOrder
    ? evaluatePendingDeletionSafety(deleteOrder, deleteGatewayCheck)
    : null;

  const totalPages = Math.max(1, Math.ceil(counts.total_matching / pageSize));

  return (
    <div className="space-y-5">
      {/* Live Feedback Banner */}
      {bannerMsg && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-3 border ${
            bannerMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : bannerMsg.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-sky-50 border-sky-200 text-sky-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {bannerMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : bannerMsg.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0" />
            )}
            <span>{bannerMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="p-1 hover:bg-black/5 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Supabase Pending Payments Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('active_unpaid');
            setPage(0);
          }}
          className={`text-left p-4 rounded-xl border transition cursor-pointer ${
            statusFilter === 'active_unpaid'
              ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-200'
              : 'bg-slate-50 border-slate-200 hover:border-amber-300'
          }`}
        >
          <span className="text-[11px] font-bold uppercase text-amber-800 block">
            {isBn ? 'মোট অপেক্ষমান পেমেন্ট' : 'Active Pending Payments'}
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{counts.active_unpaid_count}</span>
          <span className="text-[10px] text-slate-500">Unpaid checkouts awaiting confirmation</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('pending');
            setPage(0);
          }}
          className={`text-left p-4 rounded-xl border transition cursor-pointer ${
            statusFilter === 'pending'
              ? 'bg-sky-50 border-sky-400 ring-2 ring-sky-200'
              : 'bg-slate-50 border-slate-200 hover:border-sky-300'
          }`}
        >
          <span className="text-[11px] font-bold uppercase text-sky-800 block">
            {isBn ? 'প্রসেসিং / যাচাই বাকি' : 'Processing / Awaiting'}
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{counts.pending_status_count}</span>
          <span className="text-[10px] text-slate-500">Status: pending in pending_orders</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('failed_cancelled');
            setPage(0);
          }}
          className={`text-left p-4 rounded-xl border transition cursor-pointer ${
            statusFilter === 'failed_cancelled'
              ? 'bg-rose-50 border-rose-400 ring-2 ring-rose-200'
              : 'bg-slate-50 border-slate-200 hover:border-rose-300'
          }`}
        >
          <span className="text-[11px] font-bold uppercase text-rose-800 block">
            {isBn ? 'ব্যর্থ / বাতিল' : 'Failed / Cancelled'}
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">{counts.failed_or_cancelled_count}</span>
          <span className="text-[10px] text-slate-500">Recorded non-completed attempts</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('deleted');
            setPage(0);
          }}
          className={`text-left p-4 rounded-xl border transition cursor-pointer ${
            statusFilter === 'deleted'
              ? 'bg-slate-800 border-slate-900 text-white ring-2 ring-slate-300'
              : 'bg-slate-50 border-slate-200 hover:border-slate-400'
          }`}
        >
          <span
            className={`text-[11px] font-bold uppercase block ${
              statusFilter === 'deleted' ? 'text-slate-200' : 'text-slate-600'
            }`}
          >
            {isBn ? 'সফট ডিলিটেড (রিস্টোরযোগ্য)' : 'Deleted / Trash (Recoverable)'}
          </span>
          <span
            className={`text-2xl font-black mt-1 block ${
              statusFilter === 'deleted' ? 'text-white' : 'text-slate-900'
            }`}
          >
            {counts.deleted_count}
          </span>
          <span className={`text-[10px] ${statusFilter === 'deleted' ? 'text-slate-300' : 'text-slate-500'}`}>
            Soft-deleted records with Restore option
          </span>
        </button>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between bg-slate-50 p-3 rounded-xl border border-slate-200">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder={
              isBn
                ? 'নাম, ইনভয়েস, মোবাইল, রেজিস্ট্রেশন আইডি বা ব্যর্থতার কারণ খুঁজুন...'
                : 'Search member name, invoice #, mobile, reg ID, student ID, or failure reason...'
            }
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 rounded-lg border border-slate-300 text-xs bg-white focus:border-amber-500 focus:outline-hidden"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as PendingBookingFilter);
              setPage(0);
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white font-medium text-slate-700"
          >
            <option value="active_unpaid">Unique Pending Members ({counts.active_unpaid_count})</option>
            <option value="pending">Processing / Awaiting ({counts.pending_status_count})</option>
            <option value="failed_cancelled">Failed / Cancelled ({counts.failed_or_cancelled_count})</option>
            <option value="all_unpaid">All Unpaid Attempts Raw ({counts.raw_unpaid_attempts_count ?? counts.active_unpaid_count})</option>
            <option value="deleted">Deleted / Trash ({counts.deleted_count})</option>
          </select>

          <select
            value={envFilter}
            onChange={(e) => {
              setEnvFilter(e.target.value as 'all' | 'production' | 'sandbox');
              setPage(0);
            }}
            className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white font-medium text-slate-700"
          >
            <option value="all">All Environments ({counts.active_unpaid_count})</option>
            <option value="production">Production Gateway Only</option>
            <option value="sandbox">Sandbox Only</option>
          </select>

          <button
            type="button"
            onClick={() => void loadPendingBookings()}
            disabled={isLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'Syncing...' : 'Refresh Pending'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Pending Bookings Table (Desktop) */}
      <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase text-[10px]">
            <tr>
              <th className="py-3 px-3">Member & Reg ID</th>
              <th className="py-3 px-3">Category & Batch</th>
              <th className="py-3 px-3">Contact</th>
              <th className="py-3 px-3">Invoice & Amount</th>
              <th className="py-3 px-3">Gateway Status & Diagnostics</th>
              <th className="py-3 px-3">Created</th>
              <th className="py-3 px-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {isLoading && items.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-amber-600" />
                  <span>Loading pending registrations directly from Supabase...</span>
                </td>
              </tr>
            ) : errorMsg && items.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-rose-700">
                  <AlertTriangle className="w-6 h-6 mx-auto mb-2 text-rose-500" />
                  <div className="font-semibold">
                    Unable to load pending registrations from Supabase.
                  </div>
                  <div className="text-[11px] text-rose-600 mt-1">
                    Error: {errorMsg}. Please click Refresh Pending above to retry.
                  </div>
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-slate-400 italic">
                  {statusFilter === 'deleted'
                    ? 'No soft-deleted pending registrations in Trash.'
                    : 'No pending registrations match the current filters.'}
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const fd = item.form_data || {};
                const fullName = fd.fullName || item.customer_name || 'Unknown Member';
                const regId = fd.registrationId || 'Pending Assignment';
                const photoUrl = fd.photoUrl || '';
                return (
                  <tr key={item.invoice_number} className="hover:bg-amber-50/30 transition-colors">
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5">
                        {photoUrl ? (
                          <img
                            src={photoUrl}
                            alt={fullName}
                            className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 font-black flex items-center justify-center shrink-0">
                            {fullName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <div className="font-bold text-slate-900">{fullName}</div>
                          <div className="font-mono text-[10px] text-slate-500">{regId}</div>
                          {item.attempt_count && item.attempt_count > 1 && (
                            <span className="inline-flex items-center gap-1 mt-0.5 mr-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[9px] font-bold">
                              {item.attempt_count} payment attempts
                            </span>
                          )}
                          {item.later_paid_registration_id && (
                            <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                              <CheckCircle2 className="w-2.5 h-2.5" />
                              Later Paid: {item.later_paid_registration_id}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-800 capitalize">
                        {fd.category === 'current' ? 'Current Student' : 'Former Student'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {fd.batchName || fd.currentClass || '—'} • T-Shirt: <span className="font-bold">{fd.tShirtSize || '—'}</span>
                      </div>
                      {fd.hasParent && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-bold">
                          + Guardian Included
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3">
                      <div className="font-mono text-slate-800">{fd.mobileNumber || item.customer_phone || '—'}</div>
                      {(fd.email || item.customer_email) && (
                        <div className="text-[10px] text-slate-500 truncate max-w-[160px]">
                          {fd.email || item.customer_email}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3">
                      <div className="font-black text-slate-900">৳{Number(item.amount || 0).toLocaleString()}</div>
                      <div className="font-mono text-[10px] text-slate-600">{item.invoice_number}</div>
                      {item.gateway_environment === 'sandbox' && (
                        <span className="inline-block px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 text-[9px] font-bold uppercase">
                          Sandbox
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-3 max-w-[230px]">
                      <div className="flex flex-wrap items-center gap-1">
                        {renderGatewayBadge(item)}
                        {item.transaction_id && (
                          <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                            TRX: {item.transaction_id}
                          </span>
                        )}
                      </div>
                      {item.payment_failure_reason && (
                        <p className="text-[10px] text-rose-700 mt-1 line-clamp-2" title={item.payment_failure_reason}>
                          {item.payment_failure_reason}
                        </p>
                      )}
                      {item.is_deleted && item.deletion_reason && (
                        <p className="text-[10px] text-slate-600 mt-1 italic">
                          Deleted reason: {item.deletion_reason}
                        </p>
                      )}
                    </td>

                    <td className="py-3 px-3 text-slate-600 whitespace-nowrap">
                      <div>{new Date(item.created_at).toLocaleDateString()}</div>
                      <div className="text-[10px] text-slate-400">
                        {new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setViewOrder(item)}
                          className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="View complete pending details"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>

                        {!item.is_deleted && (
                          <button
                            type="button"
                            onClick={() => void handleCheckGatewayStatus(item)}
                            disabled={checkingInvoice === item.invoice_number}
                            className="p-1.5 rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-800 cursor-pointer disabled:opacity-50"
                            title="Verify live payment status with PayStation"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${checkingInvoice === item.invoice_number ? 'animate-spin' : ''}`}
                            />
                          </button>
                        )}

                        {isSuperAdmin && !item.is_deleted && (
                          <>
                            <button
                              type="button"
                              onClick={() => openPayModal(item)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shadow-2xs"
                              title="Pay or Settle from Admin side (PayStation or Manual)"
                            >
                              <CreditCard className="w-3 h-3" />
                              <span>Pay</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(item)}
                              className="p-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-800 cursor-pointer"
                              title="Modify pending booking (Super Admin)"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void openDeleteModal(item)}
                              className="p-1.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-700 cursor-pointer"
                              title="Safe Soft Delete (verifies PayStation status first)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}

                        {isSuperAdmin && item.is_deleted && (
                          <button
                            type="button"
                            onClick={() => void handleRestoreOrder(item)}
                            disabled={restoringInvoice === item.invoice_number}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            title="Restore pending registration back to Active Pending"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="md:hidden space-y-3">
        {items.map((item) => {
          const fd = item.form_data || {};
          const fullName = fd.fullName || item.customer_name || 'Unknown Member';
          return (
            <div key={item.invoice_number} className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900 text-sm">{fullName}</div>
                  <div className="font-mono text-[10px] text-slate-500">{item.invoice_number}</div>
                </div>
                <div className="text-right">
                  <div className="font-black text-slate-900">৳{Number(item.amount || 0).toLocaleString()}</div>
                  {renderGatewayBadge(item)}
                </div>
              </div>
              <div className="text-xs text-slate-600">
                {fd.mobileNumber || item.customer_phone} • {fd.batchName || fd.currentClass} • T-Shirt {fd.tShirtSize}
              </div>
              {item.payment_failure_reason && (
                <div className="text-[11px] text-rose-700 bg-rose-50 px-2.5 py-1.5 rounded-lg">
                  {item.payment_failure_reason}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setViewOrder(item)}
                  className="flex-1 py-1.5 px-3 rounded-lg bg-slate-100 text-slate-800 text-xs font-bold"
                >
                  View
                </button>
                {!item.is_deleted && (
                  <button
                    type="button"
                    onClick={() => void handleCheckGatewayStatus(item)}
                    disabled={checkingInvoice === item.invoice_number}
                    className="flex-1 py-1.5 px-3 rounded-lg bg-sky-100 text-sky-800 text-xs font-bold disabled:opacity-50"
                  >
                    {checkingInvoice === item.invoice_number ? 'Verifying...' : 'Verify PayStation'}
                  </button>
                )}
                {isSuperAdmin && !item.is_deleted && (
                  <>
                    <button
                      type="button"
                      onClick={() => openPayModal(item)}
                      className="py-1.5 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1"
                    >
                      <CreditCard className="w-3 h-3" />
                      <span>Pay</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(item)}
                      className="py-1.5 px-3 rounded-lg bg-amber-100 text-amber-800 text-xs font-bold"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void openDeleteModal(item)}
                      className="py-1.5 px-3 rounded-lg bg-rose-100 text-rose-700 text-xs font-bold"
                    >
                      Delete
                    </button>
                  </>
                )}
                {isSuperAdmin && item.is_deleted && (
                  <button
                    type="button"
                    onClick={() => void handleRestoreOrder(item)}
                    className="flex-1 py-1.5 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                  >
                    Restore
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Pagination */}
      {counts.total_matching > pageSize && (
        <div className="flex items-center justify-between text-xs text-slate-600 pt-2">
          <span>
            Showing page {page + 1} of {totalPages} ({counts.total_matching} matching records in Supabase)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40 font-semibold cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40 font-semibold cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* ── MODAL A: VIEW COMPLETE DETAILS ── */}
      {viewOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
              <div>
                <h3 className="font-black text-slate-900 text-base">Pending Registration Details</h3>
                <p className="text-xs text-slate-500 font-mono">{viewOrder.invoice_number}</p>
              </div>
              <button
                type="button"
                onClick={() => setViewOrder(null)}
                className="p-2 rounded-full hover:bg-slate-200 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {/* Photo + Key Identity */}
              <div className="flex flex-col sm:flex-row gap-4 items-start bg-slate-50 p-4 rounded-xl border border-slate-200">
                {viewOrder.form_data?.photoUrl ? (
                  <img
                    src={viewOrder.form_data.photoUrl}
                    alt={viewOrder.customer_name || 'Student'}
                    className="w-24 h-28 rounded-xl object-cover border border-slate-300 shrink-0"
                  />
                ) : (
                  <div className="w-24 h-28 rounded-xl bg-slate-200 flex items-center justify-center text-slate-500 font-bold">
                    No Photo
                  </div>
                )}

                <div className="space-y-1.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-lg font-black text-slate-900">
                      {viewOrder.form_data?.fullName || viewOrder.customer_name}
                    </h4>
                    {renderGatewayBadge(viewOrder)}
                  </div>
                  {viewOrder.form_data?.fullNameBn && (
                    <div className="text-slate-600 font-medium">{viewOrder.form_data.fullNameBn}</div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-1 text-slate-700">
                    <div><span className="text-slate-400">Reg ID:</span> <span className="font-mono font-bold">{viewOrder.form_data?.registrationId || 'Pending'}</span></div>
                    <div><span className="text-slate-400">Mobile:</span> <span className="font-mono font-bold">{viewOrder.form_data?.mobileNumber || viewOrder.customer_phone}</span></div>
                    <div><span className="text-slate-400">Email:</span> {viewOrder.form_data?.email || viewOrder.customer_email || '—'}</div>
                    <div><span className="text-slate-400">Category:</span> <span className="capitalize font-semibold">{viewOrder.form_data?.category || 'former'}</span></div>
                    <div><span className="text-slate-400">Batch / Class:</span> {viewOrder.form_data?.batchName || viewOrder.form_data?.currentClass || '—'}</div>
                    <div><span className="text-slate-400">T-Shirt:</span> <span className="font-bold">{viewOrder.form_data?.tShirtSize || '—'}</span></div>
                    <div><span className="text-slate-400">Gender:</span> <span className="capitalize">{viewOrder.form_data?.gender || '—'}</span></div>
                    <div><span className="text-slate-400">Blood Group:</span> {viewOrder.form_data?.bloodGroup || '—'}</div>
                  </div>
                </div>
              </div>

              {/* Payment & Diagnostics */}
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/50 space-y-2">
                <div className="font-bold text-amber-900 uppercase text-[11px] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Payment & Gateway Verification Record</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-slate-700">
                  <div><span className="text-slate-500 block text-[10px]">Amount Payable</span><span className="font-black text-slate-900">৳{Number(viewOrder.amount || 0).toLocaleString()}</span></div>
                  <div><span className="text-slate-500 block text-[10px]">Invoice Ref</span><span className="font-mono font-bold">{viewOrder.invoice_number}</span></div>
                  <div><span className="text-slate-500 block text-[10px]">Transaction Ref</span><span className="font-mono">{viewOrder.transaction_id || 'None'}</span></div>
                  <div><span className="text-slate-500 block text-[10px]">Created At</span>{new Date(viewOrder.created_at).toLocaleString()}</div>
                  <div><span className="text-slate-500 block text-[10px]">Last Checked</span>{viewOrder.last_gateway_check_at ? new Date(viewOrder.last_gateway_check_at).toLocaleString() : 'Never'}</div>
                  <div><span className="text-slate-500 block text-[10px]">Retries / Parent Inv</span>{viewOrder.parent_booking_invoice || 'Initial attempt'}</div>
                </div>
                {viewOrder.payment_failure_reason && (
                  <div className="p-2.5 rounded-lg bg-rose-100/80 border border-rose-200 text-rose-900 text-xs">
                    <strong>Failure / Gateway Note:</strong> {viewOrder.payment_failure_reason}
                  </div>
                )}
              </div>

              {/* Address, Academic & Guardian */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-1">
                  <div className="font-bold text-slate-700 text-[11px] uppercase">Registration Details</div>
                  <div><strong>Address:</strong> {viewOrder.form_data?.address || '—'}</div>
                  {viewOrder.form_data?.studentId && <div><strong>Student ID:</strong> {viewOrder.form_data.studentId}</div>}
                  {viewOrder.form_data?.passingYear && <div><strong>Passing Year:</strong> {viewOrder.form_data.passingYear}</div>}
                  {viewOrder.form_data?.rollNumber && <div><strong>Roll:</strong> {viewOrder.form_data.rollNumber}</div>}
                  {viewOrder.form_data?.notes && <div><strong>Notes:</strong> {viewOrder.form_data.notes}</div>}
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
                  <div className="font-bold text-slate-700 text-[11px] uppercase">Guardian & Documents</div>
                  {viewOrder.form_data?.hasParent ? (
                    <div className="flex items-center gap-2.5">
                      {viewOrder.form_data.parentPhotoUrl && (
                        <img
                          src={viewOrder.form_data.parentPhotoUrl}
                          alt="Guardian"
                          className="w-10 h-10 rounded-lg object-cover border border-slate-200"
                        />
                      )}
                      <div>
                        <div className="font-bold">{viewOrder.form_data.parentName}</div>
                        <div className="text-slate-500">{viewOrder.form_data.parentRelation} • {viewOrder.form_data.parentPhone}</div>
                      </div>
                    </div>
                  ) : (
                    <div className="text-slate-400">No guardian attached</div>
                  )}

                  {(viewOrder.document_storage_path || viewOrder.document_url) && (
                    <div className="pt-2 border-t border-slate-100">
                      <div className="font-semibold text-slate-700 mb-1 flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{viewOrder.document_name || 'Uploaded Supporting Document'}</span>
                      </div>
                      {isLoadingDocUrl ? (
                        <span className="text-slate-400">Generating private signed URL...</span>
                      ) : signedDocUrl ? (
                        <a
                          href={signedDocUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold hover:bg-emerald-100"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Open Private Document</span>
                        </a>
                      ) : (
                        <span className="text-rose-600">Unable to generate signed link</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap justify-end gap-2">
              {!viewOrder.is_deleted && (
                <button
                  type="button"
                  onClick={() => void handleCheckGatewayStatus(viewOrder)}
                  disabled={checkingInvoice === viewOrder.invoice_number}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {checkingInvoice === viewOrder.invoice_number
                    ? 'Verifying Live PayStation Status...'
                    : 'Verify Live PayStation Status'}
                </button>
              )}
              {isSuperAdmin && !viewOrder.is_deleted && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewOrder;
                      setViewOrder(null);
                      openPayModal(target);
                    }}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>Pay / Settle Booking</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewOrder;
                      setViewOrder(null);
                      openEditModal(target);
                    }}
                    className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Modify Pending Record
                  </button>
                  <button
                    type="button"
                    onClick={() => void openDeleteModal(viewOrder)}
                    className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Soft Delete
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setViewOrder(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL B: SUPER ADMIN MODIFY PENDING BOOKING ── */}
      {editOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-amber-50">
              <div>
                <h3 className="font-black text-slate-900 text-base">Modify Pending Registration</h3>
                <p className="text-xs text-amber-800 font-mono">
                  Invoice: {editOrder.invoice_number} • Reg ID: {editOrder.form_data?.registrationId || 'Pending'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditOrder(null)}
                className="p-2 rounded-full hover:bg-amber-100 text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* Locked Payment Notice */}
              <div className="p-3 rounded-xl bg-slate-100 border border-slate-300 text-slate-700 flex items-start gap-2">
                <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Payment & Reference Fields Locked:</strong> Invoice ID ({editOrder.invoice_number}), Amount (৳{Number(editOrder.amount || 0).toLocaleString()}), Category ({editOrder.form_data?.category || 'former'}), and Registration ID are preserved by server rules and cannot be edited directly.
                </div>
              </div>

              {editError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={editForm.fullName || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Full Name (Bangla)</label>
                  <input
                    type="text"
                    value={editForm.fullNameBn || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, fullNameBn: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Mobile Number *</label>
                  <input
                    type="text"
                    required
                    value={editForm.mobileNumber || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, mobileNumber: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={editForm.email || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Gender *</label>
                  <select
                    value={editForm.gender || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, gender: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="">Select Gender</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">T-Shirt Size *</label>
                  <select
                    value={editForm.tShirtSize || 'L'}
                    onChange={(e) => setEditForm((p) => ({ ...p, tShirtSize: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {TSHIRT_SIZES.map((sz) => (
                      <option key={sz} value={sz}>{sz}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Batch / Class Name</label>
                  <input
                    type="text"
                    value={editForm.batchName || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, batchName: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Blood Group</label>
                  <input
                    type="text"
                    value={editForm.bloodGroup || ''}
                    onChange={(e) => setEditForm((p) => ({ ...p, bloodGroup: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                {editOrder.form_data?.category === 'current' ? (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Current Class</label>
                      <input
                        type="text"
                        value={editForm.currentClass || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, currentClass: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Student ID</label>
                      <input
                        type="text"
                        value={editForm.studentId || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, studentId: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Passing Year</label>
                      <input
                        type="text"
                        value={editForm.passingYear || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, passingYear: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Last Class Attended</label>
                      <input
                        type="text"
                        value={editForm.lastClassAttended || ''}
                        onChange={(e) => setEditForm((p) => ({ ...p, lastClassAttended: e.target.value }))}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300"
                      />
                    </div>
                  </>
                )}
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={editForm.address || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, address: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              {editOrder.form_data?.hasParent && (
                <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/50 space-y-2">
                  <div className="font-bold text-indigo-900">Guardian Details</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder="Guardian Name"
                      value={editForm.parentName || ''}
                      onChange={(e) => setEditForm((p) => ({ ...p, parentName: e.target.value }))}
                      className="px-2.5 py-2 rounded-lg border border-indigo-200 bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Guardian Phone"
                      value={editForm.parentPhone || ''}
                      onChange={(e) => setEditForm((p) => ({ ...p, parentPhone: e.target.value }))}
                      className="px-2.5 py-2 rounded-lg border border-indigo-200 bg-white"
                    />
                    <input
                      type="text"
                      placeholder="Relation"
                      value={editForm.parentRelation || ''}
                      onChange={(e) => setEditForm((p) => ({ ...p, parentRelation: e.target.value }))}
                      className="px-2.5 py-2 rounded-lg border border-indigo-200 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Photo & Private Document Storage Uploads */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="p-3 rounded-xl border border-slate-200 space-y-2">
                  <div className="font-bold text-slate-700">Student Photograph (Supabase Storage)</div>
                  {editForm.photoUrl && (
                    <img
                      src={editForm.photoUrl}
                      alt="Student preview"
                      className="w-16 h-20 rounded-lg object-cover border border-slate-200"
                    />
                  )}
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isUploadingPhoto ? 'Uploading...' : 'Replace Student Photo'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadEditPhoto(f, 'student');
                      }}
                    />
                  </label>
                </div>

                <div className="p-3 rounded-xl border border-slate-200 space-y-2">
                  <div className="font-bold text-slate-700">Supporting Document (Private Storage)</div>
                  {editForm.documentName && (
                    <div className="text-[11px] text-emerald-700 font-semibold truncate">
                      Current: {editForm.documentName}
                    </div>
                  )}
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 font-semibold cursor-pointer">
                    <FileText className="w-3.5 h-3.5" />
                    <span>{isUploadingDoc ? 'Uploading...' : 'Upload PDF / Image Document'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,application/pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadEditDocument(f);
                      }}
                    />
                  </label>
                </div>
              </div>

              {editOrder.form_data?.hasParent && (
                <div className="p-3 rounded-xl border border-indigo-200 space-y-2">
                  <div className="font-bold text-indigo-900">Guardian Photograph</div>
                  <div className="flex items-center gap-3">
                    {editForm.parentPhotoUrl && (
                      <img
                        src={editForm.parentPhotoUrl}
                        alt="Guardian preview"
                        className="w-14 h-16 rounded-lg object-cover border border-indigo-200"
                      />
                    )}
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      <span>{isUploadingParentPhoto ? 'Uploading...' : 'Replace Guardian Photo'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleUploadEditPhoto(f, 'parent');
                        }}
                      />
                    </label>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">Admin / Registration Notes</label>
                <textarea
                  rows={2}
                  value={editForm.notes || ''}
                  onChange={(e) => setEditForm((p) => ({ ...p, notes: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditOrder(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingEdit || isUploadingPhoto || isUploadingParentPhoto || isUploadingDoc}
                className="px-5 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isSavingEdit ? 'Saving to Supabase...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── MODAL C: CRITICAL PAYMENT-SAFE SOFT DELETE ── */}
      {deleteOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center">
          <div className="bg-white rounded-2xl border border-rose-200 shadow-2xl max-w-md w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-rose-100 bg-rose-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-900">
                <ShieldAlert className="w-5 h-5 text-rose-600" />
                <h3 className="font-black text-base">Confirm Pending Booking Deletion</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteOrder(null)}
                className="p-1.5 rounded-full hover:bg-rose-100 text-rose-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-black text-slate-900 text-sm">
                  {deleteOrder.form_data?.fullName || deleteOrder.customer_name}
                </div>
                <div className="text-slate-600">
                  Mobile: <span className="font-mono font-bold">{deleteOrder.customer_phone}</span> • Amount: <strong>৳{Number(deleteOrder.amount || 0).toLocaleString()}</strong>
                </div>
                <div className="font-mono text-[11px] text-slate-500">
                  Invoice: {deleteOrder.invoice_number}
                </div>
              </div>

              {/* Live PayStation Verification Check Result */}
              {isCheckingBeforeDelete ? (
                <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 flex items-center gap-2.5">
                  <Loader2 className="w-4 h-4 animate-spin text-sky-600 shrink-0" />
                  <span>Verifying latest payment state with PayStation gateway before allowing deletion...</span>
                </div>
              ) : deletionSafety && !deletionSafety.allowed ? (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <Lock className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>Deletion Blocked for Payment Safety</span>
                  </div>
                  <p>{deletionSafety.message}</p>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Backend Gateway Check Passed ({deleteGatewayCheck?.gateway_status})</span>
                  </div>
                  <p>
                    No completed payment or transaction ID was found on PayStation. Record will be moved safely to <strong>Deleted / Trash</strong> (recoverable via Restore, with full audit log preserved).
                  </p>
                  {deleteOrder.attempt_count && deleteOrder.attempt_count > 1 && (
                    <p className="font-semibold text-emerald-950 pt-1">
                      Note: This member has {deleteOrder.attempt_count} unpaid payment attempts — all {deleteOrder.attempt_count} unpaid attempts will be moved together into 1 grouped Trash entry so older retries do not remain in Pending Payments.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">Reason for Soft Delete *</label>
                <textarea
                  rows={2}
                  placeholder="e.g., Member cancelled registration or switched invoice..."
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  disabled={!deletionSafety?.allowed}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 disabled:bg-slate-100"
                />
              </div>

              {deleteError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                  {deleteError}
                </div>
              )}
            </div>

            <div className="px-6 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteOrder(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isCheckingBeforeDelete || !deletionSafety?.allowed || isConfirmingDelete}
                onClick={() => void handleConfirmSoftDelete()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
              >
                {isConfirmingDelete ? 'Soft Deleting...' : 'Confirm Soft Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL D: PAY / SETTLE PENDING BOOKING (ADMIN SIDE) ── */}
      {payOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center">
          <div className="bg-white rounded-2xl border border-emerald-200 shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="px-6 py-4 border-b border-emerald-100 bg-emerald-50 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-950">
                <CreditCard className="w-5 h-5 text-emerald-600" />
                <div>
                  <h3 className="font-black text-base">Pay / Settle Pending Booking</h3>
                  <p className="text-[11px] text-emerald-700 font-mono">
                    {payOrder.invoice_number} • Reg: {payOrder.form_data?.registrationId || 'Pending'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPayOrder(null);
                  setActiveCheckoutUrl(null);
                  setActiveCheckoutInvoice(null);
                }}
                className="p-1.5 rounded-full hover:bg-emerald-100 text-emerald-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 text-xs">
              {/* Member & Amount Summary */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                <div>
                  <div className="font-black text-slate-900 text-sm">
                    {payOrder.form_data?.fullName || payOrder.customer_name}
                  </div>
                  <div className="text-slate-600 font-mono text-[11px]">
                    {payOrder.form_data?.mobileNumber || payOrder.customer_phone} •{' '}
                    {payOrder.form_data?.batchName || payOrder.form_data?.currentClass || 'Reunion 2027'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[10px] text-slate-500 uppercase font-bold">Total Payable</div>
                  <div className="text-lg font-black text-emerald-700">
                    ৳{Number(payOrder.amount || 0).toLocaleString()}
                  </div>
                </div>
              </div>

              {payOrder.later_paid_registration_id && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    Warning: Member already has paid registration {payOrder.later_paid_registration_id}. Verify before settling to avoid duplicates.
                  </span>
                </div>
              )}

              {/* Mode Tabs */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setPayMode('paystation');
                    setPayError(null);
                  }}
                  className={`py-2 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    payMode === 'paystation'
                      ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>Pay via PayStation</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPayMode('manual');
                    setPayError(null);
                  }}
                  className={`py-2 px-3 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    payMode === 'manual'
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-300'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Banknote className="w-3.5 h-3.5" />
                  <span>Mark Paid Manually</span>
                </button>
              </div>

              {payError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-semibold">
                  {payError}
                </div>
              )}

              {payMode === 'paystation' ? (
                <div className="space-y-3">
                  {!activeCheckoutUrl ? (
                    <>
                      <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 space-y-1">
                        <div className="font-bold">Online Checkout from Admin Side</div>
                        <p className="text-sky-800">
                          Creates a linked PayStation checkout session preserving this member's exact registration data and opens PayStation in a new tab. Once you complete payment, this modal auto-verifies and moves them to <strong>Paid Bookings</strong>.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isInitiatingGatewayPay}
                        onClick={() => void handleStartAdminGatewayPayment()}
                        className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2 shadow-sm"
                      >
                        {isInitiatingGatewayPay ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Checking & Opening PayStation...</span>
                          </>
                        ) : (
                          <>
                            <CreditCard className="w-4 h-4" />
                            <span>Open PayStation Checkout (৳{Number(payOrder.amount || 0).toLocaleString()})</span>
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <div className="space-y-3">
                      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2">
                        <div className="font-bold flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
                          <span>Waiting for PayStation Payment Completion...</span>
                        </div>
                        <div className="text-[11px] font-mono">
                          Active Invoice: <strong>{activeCheckoutInvoice}</strong>
                        </div>
                        <a
                          href={activeCheckoutUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold hover:bg-amber-100"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Re-open PayStation Checkout Tab</span>
                        </a>
                      </div>

                      <button
                        type="button"
                        disabled={isCheckingGatewayPay || !activeCheckoutInvoice}
                        onClick={() =>
                          activeCheckoutInvoice &&
                          void handleVerifyAdminCheckout(activeCheckoutInvoice, payOrder.customer_name)
                        }
                        className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isCheckingGatewayPay ? 'animate-spin' : ''}`} />
                        <span>{isCheckingGatewayPay ? 'Verifying with PayStation...' : 'I Completed Payment — Verify & Finalize Now'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSettleManually} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">Payment Method *</label>
                      <select
                        value={manualMethod}
                        onChange={(e) => setManualMethod(e.target.value as any)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                      >
                        <option value="cash">Cash (Admin / Desk)</option>
                        <option value="bkash">Personal / Agent bKash</option>
                        <option value="nagad">Personal / Agent Nagad</option>
                        <option value="rocket">Rocket</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="card">Card (Manual POS)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Transaction / Receipt Ref {manualMethod === 'cash' ? '(Optional)' : '*'}
                      </label>
                      <input
                        type="text"
                        required={manualMethod !== 'cash'}
                        placeholder={manualMethod === 'cash' ? 'Auto-generated if blank' : 'e.g., BKH8923XYZ'}
                        value={manualReference}
                        onChange={(e) => setManualReference(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={manualIncludeGatewayFee}
                      onChange={(e) => setManualIncludeGatewayFee(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>
                      Include 2% online gateway charge (
                      {manualIncludeGatewayFee
                        ? `৳${Number(payOrder.amount || 0).toLocaleString()}`
                        : `Base subtotal: ৳${Math.max(
                            Number(payOrder.fees?.subtotal || 0),
                            Number(payOrder.amount || 0) - Number(payOrder.fees?.gatewayCharge || 0)
                          ).toLocaleString()}`}
                      )
                    </span>
                  </label>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Settlement Notes (Optional)</label>
                    <textarea
                      rows={2}
                      placeholder="e.g., Collected offline by Super Admin and approved..."
                      value={manualNotes}
                      onChange={(e) => setManualNotes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSettlingManual}
                    className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                  >
                    {isSettlingManual
                      ? 'Settling & Promoting Booking...'
                      : 'Confirm Payment & Approve to Paid Bookings'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
