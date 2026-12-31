/**
 * Super Admin Manual Registration Approval Portal
 * Police Lines High School & College, Faridpur — Grand Reunion 2027
 * Independent Verification Engine for On-Site Registrations, QR Code Activation & Treasury Approvals
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Check,
  X,
  AlertCircle,
  Edit2,
  DollarSign,
  QrCode,
  Search,
  RefreshCw,
  Clock,
  CheckCircle2,
  AlertTriangle,
  User,
  GraduationCap,
  Phone,
  Camera,
  DoorOpen,
  FileText,
  Eye,
  XCircle,
  Users,
  Trash2,
  Loader2,
} from 'lucide-react';
import {
  Language,
  RegistrationRecord,
  AdminAccount,
  RegistrationApprovalStatus,
  FinancialApprovalStatus,
} from '../../../types';
import { ManualRegistrationService, EVENT_MANUAL_REG_SYNC } from '../../../services/manualRegistrationService';
import { TicketView } from '../../TicketView';
import { AdminStudentPhotoModal } from '../photos/AdminStudentPhotoModal';
import { DEFAULT_STUDENT_AVATAR_PLACEHOLDER } from '../../../services/studentPhotoStorageService';

interface ManualApprovalTabProps {
  language: Language;
  currentAdmin: AdminAccount;
}

export const ManualApprovalTab: React.FC<ManualApprovalTabProps> = ({
  language,
  currentAdmin,
}) => {
  // Cloud & dedicated manual database list refresh trigger
  const [refreshKey, setRefreshKey] = useState(0);
  const [isCloudSyncing, setIsCloudSyncing] = useState(false);
  const [manualRegistrations, setManualRegistrations] = useState<RegistrationRecord[]>(() =>
    ManualRegistrationService.getManualRegistrations()
  );

  const syncRegistrationsFromCloud = useCallback(async () => {
    setIsCloudSyncing(true);
    try {
      const synced = await ManualRegistrationService.syncFromSupabase();
      setManualRegistrations(synced);
    } catch (err) {
      console.warn('[ManualApprovalTab] Cloud sync warning:', err);
      setManualRegistrations(ManualRegistrationService.getManualRegistrations());
    } finally {
      setIsCloudSyncing(false);
    }
  }, []);

  useEffect(() => {
    syncRegistrationsFromCloud();
  }, [syncRegistrationsFromCloud, refreshKey]);

  useEffect(() => {
    const handleSync = () => {
      setManualRegistrations(ManualRegistrationService.getManualRegistrations());
    };
    window.addEventListener(EVENT_MANUAL_REG_SYNC, handleSync);
    return () => window.removeEventListener(EVENT_MANUAL_REG_SYNC, handleSync);
  }, []);

  const handleRefresh = () => setRefreshKey((prev) => prev + 1);

  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const [filterRegStatus, setFilterRegStatus] = useState<
    'all' | 'pending' | 'approved' | 'rejected'
  >('all');
  const [filterFinStatus, setFilterFinStatus] = useState<
    'all' | 'pending' | 'approved' | 'rejected' | 'none'
  >('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'former' | 'current'>('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<'all' | 'cash' | 'bkash' | 'bank transfer'>('all');

  const isSuperAdmin = (currentAdmin.role || '').toLowerCase() === 'super_admin';

  // Modal states
  const [viewTicketRecord, setViewTicketRecord] = useState<RegistrationRecord | null>(null);
  const [viewSlipRecord, setViewSlipRecord] = useState<RegistrationRecord | null>(null);
  const [rejectingRecord, setRejectingRecord] = useState<RegistrationRecord | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [isSubmittingRejection, setIsSubmittingRejection] = useState(false);

  const [rejectingFinRecord, setRejectingFinRecord] = useState<RegistrationRecord | null>(null);
  const [financialRejectionReason, setFinancialRejectionReason] = useState('');
  const [isSubmittingFinRejection, setIsSubmittingFinRejection] = useState(false);

  const [deletingRecord, setDeletingRecord] = useState<RegistrationRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [isSubmittingDelete, setIsSubmittingDelete] = useState(false);

  const [confirmAction, setConfirmAction] = useState<{
    type: 'verify_and_approve' | 'approve_reg' | 'approve_fin';
    record: RegistrationRecord;
  } | null>(null);
  const [isProcessingConfirm, setIsProcessingConfirm] = useState(false);
  const [confirmModalError, setConfirmModalError] = useState<string | null>(null);

  const [editingRecord, setEditingRecord] = useState<RegistrationRecord | null>(null);
  const [selectedStudentForPhoto, setSelectedStudentForPhoto] = useState<RegistrationRecord | null>(null);
  const [editFormData, setEditFormData] = useState<Partial<RegistrationRecord>>({});
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);
  const [editModalError, setEditModalError] = useState<string | null>(null);

  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = useState<string | null>(null);

  const showNotification = (msg: string, isError = false) => {
    if (isError) {
      setActionErrorMsg(msg);
      setTimeout(() => setActionErrorMsg(null), 7000);
    } else {
      setActionSuccessMsg(msg);
      setTimeout(() => setActionSuccessMsg(null), 5000);
    }
  };

  // KPI Metrics (Calculated dynamically)
  const stats = useMemo(() => {
    const total = manualRegistrations.length;
    const pendingReg = manualRegistrations.filter(
      (r) => (r.registrationApprovalStatus || 'pending') === 'pending'
    ).length;
    const approvedReg = manualRegistrations.filter(
      (r) => r.registrationApprovalStatus === 'approved'
    ).length;
    const rejectedReg = manualRegistrations.filter(
      (r) => r.registrationApprovalStatus === 'rejected'
    ).length;

    let pendingFinCount = 0;
    let pendingFinAmount = 0;
    let approvedFinAmount = 0;
    let rejectedFinAmount = 0;

    manualRegistrations.forEach((r) => {
      const amt = Number(r.financialAmount) || 0;
      if (r.financialApprovalStatus === 'pending') {
        pendingFinCount++;
        pendingFinAmount += amt;
      } else if (r.financialApprovalStatus === 'approved') {
        approvedFinAmount += amt;
      } else if (r.financialApprovalStatus === 'rejected') {
        rejectedFinAmount += amt;
      }
    });

    return {
      total,
      pendingReg,
      approvedReg,
      rejectedReg,
      pendingFinCount,
      pendingFinAmount,
      approvedFinAmount,
      rejectedFinAmount,
    };
  }, [manualRegistrations]);

  // Filtered List
  const filteredRegistrations = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    return manualRegistrations.filter((r) => {
      // Category filter
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;

      // Payment Method filter
      if (paymentMethodFilter !== 'all') {
        const m = (r.financialMethod || r.paymentMethod || 'cash').toLowerCase().replace(/_/g, ' ');
        if (m !== paymentMethodFilter) return false;
      }

      // Registration approval filter
      const regStatus = r.registrationApprovalStatus || 'pending';
      if (filterRegStatus !== 'all' && regStatus !== filterRegStatus) return false;

      // Financial approval filter
      const finStatus = r.financialApprovalStatus || 'none';
      if (filterFinStatus !== 'all' && finStatus !== filterFinStatus) return false;

      // Search term
      if (term) {
        const matchName = (r.fullName || '').toLowerCase().includes(term);
        const matchMobile = (r.mobileNumber || '').includes(term);
        const matchId = (r.id || '').toLowerCase().includes(term);
        const matchStudentId = (r.studentId || '').toLowerCase().includes(term);
        const matchBatch = (r.batchName || '').toLowerCase().includes(term);
        const matchAdmin = (r.createdByAdminName || '').toLowerCase().includes(term);
        const matchTrx = (r.financialReference || '').toLowerCase().includes(term);

        if (!matchName && !matchMobile && !matchId && !matchStudentId && !matchBatch && !matchAdmin && !matchTrx) {
          return false;
        }
      }

      return true;
    });
  }, [manualRegistrations, searchTerm, filterRegStatus, filterFinStatus, categoryFilter, paymentMethodFilter]);

  // ==========================================
  // ACTION HANDLERS
  // ==========================================

  // 0. Unified Verify Payment & Approve Registration + Transfer to Main DB + Activate QR & Card Management
  const handleVerifyPaymentAndApprove = (rec: RegistrationRecord) => {
    setConfirmModalError(null);
    setConfirmAction({ type: 'verify_and_approve', record: rec });
  };

  // 1. Approve Registration (Activates QR Code)
  const handleApproveRegistration = (rec: RegistrationRecord) => {
    setConfirmModalError(null);
    setConfirmAction({ type: 'approve_reg', record: rec });
  };

  // 1b. Execute confirmed approval action (replaces window.confirm which can be suppressed by browsers)
  const handleExecuteConfirmAction = async () => {
    if (!confirmAction) return;
    const { type, record: rec } = confirmAction;
    const actor = {
      id: currentAdmin.id,
      name: currentAdmin.fullName || currentAdmin.username || 'Super Administrator',
      role: currentAdmin.role,
    };

    setIsProcessingConfirm(true);
    setConfirmModalError(null);
    try {
      if (type === 'verify_and_approve') {
        const amt = Number(rec.financialAmount) || Number(rec.registrationFee) || 0;
        const methodLabel = rec.financialMethod || rec.paymentMethod || 'Cash';
        const res = await ManualRegistrationService.verifyPaymentAndApproveRegistration(
          rec.id,
          actor,
          `Payment (${methodLabel} ৳${amt}) verified & registration approved by Super Admin ${actor.name}`
        );
        if (res.success) {
          if (res.registration) {
            setManualRegistrations((prev) =>
              prev.map((r) => (r.id === rec.id ? res.registration! : r))
            );
          }
          setConfirmAction(null);
          showNotification(
            language === 'bn'
              ? `পেমেন্ট যাচাই ও ${rec.fullName} এর নিবন্ধন অনুমোদিত! মূল ডাটাবেজ ও কার্ড সিস্টেমে যুক্ত হয়েছে।`
              : `Payment verified & ${rec.fullName} approved! Synced to Main DB, Centralized Cards, and QR activated.`
          );
          handleRefresh();
        } else {
          const msg = res.error || 'Failed to verify payment and approve registration.';
          setConfirmModalError(msg);
          showNotification(msg, true);
        }
      } else if (type === 'approve_reg') {
        const res = await ManualRegistrationService.approveRegistration(
          rec.id,
          actor,
          `Approved by ${actor.name}`
        );
        if (res.success) {
          if (res.registration) {
            setManualRegistrations((prev) =>
              prev.map((r) => (r.id === rec.id ? res.registration! : r))
            );
          }
          setConfirmAction(null);
          showNotification(
            language === 'bn'
              ? `শিক্ষার্থী ${rec.fullName} এর রেজিস্ট্রেশন অনুমোদিত ও কিউআর কোড সক্রিয় হয়েছে!`
              : `Registration approved and QR code activated for ${rec.fullName}!`
          );
          handleRefresh();
        } else {
          const msg = res.error || 'Failed to approve registration.';
          setConfirmModalError(msg);
          showNotification(msg, true);
        }
      } else if (type === 'approve_fin') {
        const amt = Number(rec.financialAmount) || Number(rec.registrationFee) || 0;
        const res = await ManualRegistrationService.approveFinancial(
          rec.id,
          actor,
          `Financial amount approved by ${actor.name}`
        );
        if (res.success) {
          if (res.registration) {
            setManualRegistrations((prev) =>
              prev.map((r) => (r.id === rec.id ? res.registration! : r))
            );
          }
          setConfirmAction(null);
          showNotification(
            language === 'bn'
              ? `টাকা ${amt} অনুমোদিত এবং অফিসিয়াল ফান্ডে যুক্ত হয়েছে!`
              : `BDT ${amt} approved and officially added to treasury ledger!`
          );
          handleRefresh();
        } else {
          const msg = res.error || 'Failed to approve financial amount.';
          setConfirmModalError(msg);
          showNotification(msg, true);
        }
      }
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error while processing approval.';
      setConfirmModalError(msg);
      showNotification(msg, true);
    } finally {
      setIsProcessingConfirm(false);
    }
  };

  // 2. Reject Registration (Deactivates QR Code)
  const handleConfirmRejectRegistration = async () => {
    if (!rejectingRecord) return;
    if (!rejectionReason.trim()) {
      alert(
        language === 'bn'
          ? 'প্রত্যাখ্যানের কারণ লেখা বাধ্যতামূলক।'
          : 'Rejection reason is required for audit logs.'
      );
      return;
    }

    setIsSubmittingRejection(true);
    try {
      const res = await ManualRegistrationService.rejectRegistration(
        rejectingRecord.id,
        { id: currentAdmin.id, name: currentAdmin.fullName || currentAdmin.username, role: currentAdmin.role },
        rejectionReason.trim()
      );

      if (res.success) {
        showNotification(
          language === 'bn'
            ? `রেজিস্ট্রেশন প্রত্যাখ্যাত হয়েছে (${rejectingRecord.fullName})।`
            : `Registration rejected for ${rejectingRecord.fullName}.`
        );
        setRejectingRecord(null);
        setRejectionReason('');
        handleRefresh();
      } else {
        showNotification(res.error || 'Failed to reject registration.', true);
      }
    } finally {
      setIsSubmittingRejection(false);
    }
  };

  // 3. Approve Financial Amount (Treasury Addition)
  const handleApproveFinancial = (rec: RegistrationRecord) => {
    setConfirmModalError(null);
    setConfirmAction({ type: 'approve_fin', record: rec });
  };

  // 3b. Permanently Delete Manual Registration (Pending/Unapproved, Approved, or Rejected)
  const handleConfirmDeleteRegistration = async () => {
    if (!deletingRecord || !deleteReason.trim()) return;
    setIsSubmittingDelete(true);
    try {
      const target = deletingRecord;
      const res = await ManualRegistrationService.deleteManualRegistration(
        target.id,
        deleteReason.trim(),
        {
          id: currentAdmin.id,
          name: currentAdmin.fullName || currentAdmin.username || 'Super Administrator',
          role: currentAdmin.role,
        }
      );

      if (res.success) {
        setManualRegistrations((prev) => prev.filter((r) => r.id !== target.id));
        setDeletingRecord(null);
        setDeleteReason('');
        const financeVoided =
          (res.voidedHandCashCollections || 0) +
          (res.voidedCashTransactions || 0) +
          (res.voidedBankSettlements || 0);
        const detailSuffix =
          financeVoided > 0
            ? language === 'bn'
              ? ` (${financeVoided} টি যুক্ত ফান্ড এন্ট্রি বাতিল করা হয়েছে)`
              : ` (${financeVoided} linked Central Finance entry/entries voided)`
            : '';
        showNotification(
          language === 'bn'
            ? `${target.fullName} (${target.id}) স্থায়ীভাবে মুছে ফেলা হয়েছে।${detailSuffix}`
            : `Permanently deleted ${target.fullName} (${target.id}).${detailSuffix}`
        );
        handleRefresh();
      } else {
        showNotification(res.error || 'Failed to delete manual registration.', true);
      }
    } finally {
      setIsSubmittingDelete(false);
    }
  };

  // 4. Reject Financial Amount (Excluded from treasury)
  const handleConfirmRejectFinancial = async () => {
    if (!rejectingFinRecord) return;

    setIsSubmittingFinRejection(true);
    try {
      const res = await ManualRegistrationService.rejectFinancial(
        rejectingFinRecord.id,
        { id: currentAdmin.id, name: currentAdmin.fullName || currentAdmin.username, role: currentAdmin.role },
        financialRejectionReason.trim() || 'Rejected by Super Admin'
      );

      if (res.success) {
        showNotification(
          language === 'bn'
            ? `আর্থিক এন্ট্রি প্রত্যাখ্যাত হয়েছে। অফিসিয়াল ফান্ডে যুক্ত হবে না।`
            : `Financial entry rejected. Excluded from official treasury.`
        );
        setRejectingFinRecord(null);
        setFinancialRejectionReason('');
        handleRefresh();
      } else {
        showNotification(res.error || 'Failed to reject financial amount.', true);
      }
    } finally {
      setIsSubmittingFinRejection(false);
    }
  };

  // 5. Edit Registration Details (Super Admin can edit all fields)
  const handleOpenEditModal = (rec: RegistrationRecord) => {
    setEditModalError(null);
    setEditingRecord(rec);
    setEditFormData({
      fullName: rec.fullName,
      fullNameBn: rec.fullNameBn || '',
      mobileNumber: rec.mobileNumber,
      email: rec.email || '',
      address: rec.address || '',
      gender: rec.gender,
      bloodGroup: rec.bloodGroup || '',
      category: rec.category,
      registrationCategory: rec.registrationCategory || rec.category,
      batchName: rec.batchName || '',
      passingYear: rec.passingYear || '',
      lastClassAttended: rec.lastClassAttended || '',
      currentClass: rec.currentClass || '',
      groupOrSection: rec.groupOrSection || '',
      rollNumber: rec.rollNumber || '',
      studentId: rec.studentId || '',
      tShirtSize: rec.tShirtSize,
      hasParent: Boolean(rec.hasParent),
      parentName: rec.parentName || '',
      parentRelation: rec.parentRelation || '',
      parentAge: rec.parentAge ?? '',
      parentPhone: rec.parentPhone || '',
      parentFee: rec.parentFee ?? 0,
      linkedStudentRegId: rec.linkedStudentRegId || '',
      registrationFee: rec.registrationFee ?? 0,
      financialAmount: rec.financialAmount ?? 0,
      financialMethod: rec.financialMethod || 'Cash',
      paymentMethod: rec.paymentMethod || 'cash',
      financialReference: rec.financialReference || rec.transactionId || '',
      transactionId: rec.transactionId || rec.financialReference || '',
      financialDescription: rec.financialDescription || '',
      financialNotes: rec.financialNotes || '',
      notes: rec.notes || '',
    });
  };

  const handleSaveEdit = async () => {
    if (!editingRecord) return;
    setIsSubmittingEdit(true);
    setEditModalError(null);
    try {
      const res = await ManualRegistrationService.updateRegistrationDetails(
        editingRecord.id,
        editFormData,
        {
          id: currentAdmin.id,
          name: currentAdmin.fullName || currentAdmin.username || 'Super Administrator',
          role: currentAdmin.role,
        }
      );

      if (res.success) {
        if (res.registration) {
          setManualRegistrations((prev) =>
            prev.map((r) => (r.id === editingRecord.id ? res.registration! : r))
          );
        }
        showNotification(
          language === 'bn'
            ? 'শিক্ষার্থীর সকল তথ্য সফলভাবে আপডেট করা হয়েছে।'
            : 'All registration details updated successfully.'
        );
        setEditingRecord(null);
        setEditModalError(null);
        handleRefresh();
      } else {
        const msg = res.error || 'Failed to update registration.';
        setEditModalError(msg);
        showNotification(msg, true);
      }
    } catch (err: any) {
      const msg = err?.message || 'Failed to update registration.';
      setEditModalError(msg);
      showNotification(msg, true);
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Floating Toast Notifications (always visible when scrolled down) */}
      {actionSuccessMsg && (
        <div className="fixed bottom-5 right-5 z-[60] max-w-md p-4 rounded-2xl bg-emerald-900 text-white text-sm font-semibold flex items-start justify-between gap-3 shadow-2xl border border-emerald-700 animate-in fade-in">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0 mt-0.5" />
            <span>{actionSuccessMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionSuccessMsg(null)}
            className="p-0.5 text-emerald-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionErrorMsg && (
        <div className="fixed bottom-5 right-5 z-[60] max-w-md p-4 rounded-2xl bg-rose-900 text-white text-sm font-semibold flex items-start justify-between gap-3 shadow-2xl border border-rose-700 animate-in fade-in">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-rose-300 shrink-0 mt-0.5" />
            <span>{actionErrorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionErrorMsg(null)}
            className="p-0.5 text-rose-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Notifications */}
      {actionSuccessMsg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{actionSuccessMsg}</span>
          </div>
          <button
            onClick={() => setActionSuccessMsg(null)}
            className="p-1 text-emerald-500 hover:text-emerald-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {actionErrorMsg && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold flex items-center justify-between shadow-xs animate-in fade-in">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            <span>{actionErrorMsg}</span>
          </div>
          <button
            onClick={() => setActionErrorMsg(null)}
            className="p-1 text-rose-500 hover:text-rose-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-xl relative overflow-hidden border border-indigo-900/40">
        <div className="absolute -top-12 -right-12 w-48 h-48 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black tracking-wider uppercase bg-amber-400 text-slate-950 shadow-xs">
                <ShieldCheck className="w-3.5 h-3.5" />
                Super Admin Clearance Gate
              </span>
              <span className="text-xs text-indigo-200 font-mono">
                {language === 'bn' ? 'ম্যানুয়াল টিকিট ও পেমেন্ট অনুমোদন' : 'Independent Dual Approval Engine'}
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight">
              {language === 'bn'
                ? 'ম্যানুয়াল নিবন্ধন ও ফান্ড অনুমোদন পোর্টাল'
                : 'Manual Registration & Financial Approval Portal'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 mt-1 max-w-2xl">
              {language === 'bn'
                ? 'অন-সাইট বা ভেন্যুতে অ্যাডমিন কর্তৃক তৈরি করা শিক্ষার্থীদের তালিকা যাচাই করুন। কিউআর কোড সক্রিয়করণ এবং আর্থিক অনুমোদন দুটি সম্পূর্ণ স্বাধীনভাবে সম্পন্ন হয়।'
                : 'Review venue registrations submitted by desk admins. QR code activation and treasury amount approval operate independently to ensure total audit security.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleRefresh}
              disabled={isCloudSyncing}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all border border-white/15 shadow-xs cursor-pointer disabled:opacity-60"
              title="Sync registrations across all devices via Supabase cloud"
            >
              <RefreshCw className={`w-4 h-4 ${isCloudSyncing ? 'animate-spin' : ''}`} />
              <span>
                {isCloudSyncing
                  ? language === 'bn'
                    ? 'ক্লাউড সিঙ্ক হচ্ছে...'
                    : 'Syncing Cloud...'
                  : language === 'bn'
                  ? 'ক্লাউড রিফ্রেশ'
                  : 'Cloud Refresh'}
              </span>
            </button>
          </div>
        </div>

        {/* Real-time KPI Cards (5 Required Counters) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-6 pt-6 border-t border-white/10">
          <div className="bg-white/5 rounded-2xl p-3 border border-white/10">
            <div className="flex items-center justify-between text-sky-300 text-xs font-bold mb-1">
              <span>{language === 'bn' ? 'মোট ম্যানুয়াল' : 'Total Manual'}</span>
              <Users className="w-4 h-4" />
            </div>
            <div className="text-2xl font-black text-white">{stats.total}</div>
            <span className="text-[10px] text-slate-400">
              {language === 'bn' ? 'সর্বমোট আবেদন' : 'All manual submissions'}
            </span>
          </div>

          <div className="bg-white/5 rounded-2xl p-3 border border-white/10">
            <div className="flex items-center justify-between text-amber-300 text-xs font-bold mb-1">
              <span>{language === 'bn' ? 'অপেক্ষমান নিবন্ধন' : 'Pending Reg'}</span>
              <Clock className="w-4 h-4" />
            </div>
            <div className="text-2xl font-black text-white">{stats.pendingReg}</div>
            <span className="text-[10px] text-slate-400">
              {language === 'bn' ? 'কিউআর কোড নিষ্ক্রিয়' : 'QR code inactive'}
            </span>
          </div>

          <div className="bg-white/5 rounded-2xl p-3 border border-white/10">
            <div className="flex items-center justify-between text-indigo-300 text-xs font-bold mb-1">
              <span>{language === 'bn' ? 'পেমেন্ট যাচাই বাকি' : 'Pending Payment'}</span>
              <DollarSign className="w-4 h-4" />
            </div>
            <div className="text-2xl font-black text-white">৳{stats.pendingFinAmount.toLocaleString()}</div>
            <span className="text-[10px] text-slate-400">
              {stats.pendingFinCount} {language === 'bn' ? 'টি যাচাই বাকি' : 'pending verification'}
            </span>
          </div>

          <div className="bg-white/5 rounded-2xl p-3 border border-white/10">
            <div className="flex items-center justify-between text-emerald-300 text-xs font-bold mb-1">
              <span>{language === 'bn' ? 'অনুমোদিত নিবন্ধন' : 'Approved Reg'}</span>
              <CheckCircle2 className="w-4 h-4" />
            </div>
            <div className="text-2xl font-black text-white">{stats.approvedReg}</div>
            <span className="text-[10px] text-emerald-400 font-semibold">
              {language === 'bn' ? 'মূল ডাটাবেজ ও QR সক্রিয়' : 'Synced & QR active'}
            </span>
          </div>

          <div className="bg-white/5 rounded-2xl p-3 border border-white/10 col-span-2 sm:col-span-1">
            <div className="flex items-center justify-between text-rose-300 text-xs font-bold mb-1">
              <span>{language === 'bn' ? 'প্রত্যাখ্যাত' : 'Rejected Reg'}</span>
              <XCircle className="w-4 h-4" />
            </div>
            <div className="text-2xl font-black text-white">{stats.rejectedReg}</div>
            <span className="text-[10px] text-slate-400">
              ৳{stats.approvedFinAmount.toLocaleString()} {language === 'bn' ? 'অনুমোদিত' : 'verified'}
            </span>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                language === 'bn'
                  ? 'নাম, মোবাইল নম্বর, রেজিস্ট্রেশন আইডি, ব্যাচ বা ট্রানজেকশন দিয়ে খুঁজুন...'
                  : 'Search by student name, mobile, registration ID, batch, admin, Trx ID...'
              }
              className="w-full pl-10 pr-4 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-600 focus:border-transparent transition-all"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Registration Filter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 whitespace-nowrap">
              {language === 'bn' ? 'নিবন্ধন অবস্থা:' : 'Reg Status:'}
            </span>
            <select
              value={filterRegStatus}
              onChange={(e) => setFilterRegStatus(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              <option value="all">{language === 'bn' ? 'সকল অবস্থা' : 'All Registrations'}</option>
              <option value="pending">
                {language === 'bn' ? '⏳ অপেক্ষমান (Pending)' : '⏳ Pending Approval'}
              </option>
              <option value="approved">
                {language === 'bn' ? '✅ অনুমোদিত (Approved)' : '✅ Approved & Active'}
              </option>
              <option value="rejected">
                {language === 'bn' ? '❌ প্রত্যাখ্যাত (Rejected)' : '❌ Rejected'}
              </option>
            </select>
          </div>

          {/* Financial Filter */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 whitespace-nowrap">
              {language === 'bn' ? 'আর্থিক অবস্থা:' : 'Finance:'}
            </span>
            <select
              value={filterFinStatus}
              onChange={(e) => setFilterFinStatus(e.target.value as any)}
              className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-600"
            >
              <option value="all">{language === 'bn' ? 'সকল ফান্ড অবস্থা' : 'All Finance Status'}</option>
              <option value="pending">
                {language === 'bn' ? '⏳ ফান্ড অপেক্ষমান' : '⏳ Pending Treasury Review'}
              </option>
              <option value="approved">
                {language === 'bn' ? '✅ ফান্ড অনুমোদিত' : '✅ Treasury Approved'}
              </option>
              <option value="rejected">
                {language === 'bn' ? '❌ ফান্ড প্রত্যাখ্যাত' : '❌ Treasury Rejected'}
              </option>
              <option value="none">{language === 'bn' ? 'বিনা মূল্যে / নেই' : 'No Financial Entry'}</option>
            </select>
          </div>

          {/* Category Filter */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-600"
          >
            <option value="all">{language === 'bn' ? 'সকল শিক্ষার্থী' : 'All Students'}</option>
            <option value="former">{language === 'bn' ? 'প্রাক্তন শিক্ষার্থী' : 'Former Student'}</option>
            <option value="current">{language === 'bn' ? 'বর্তমান শিক্ষার্থী' : 'Current Student'}</option>
          </select>

          {/* Payment Method Filter */}
          <select
            value={paymentMethodFilter}
            onChange={(e) => setPaymentMethodFilter(e.target.value as any)}
            className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-600"
          >
            <option value="all">{language === 'bn' ? 'সকল পেমেন্ট মাধ্যম' : 'All Payment Methods'}</option>
            <option value="cash">Cash</option>
            <option value="bkash">bKash</option>
            <option value="bank transfer">Bank Transfer</option>
          </select>
        </div>

        {/* Quick status tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <span className="text-slate-400 font-bold uppercase text-[10px] mr-1">
            {language === 'bn' ? 'দ্রুত ফিল্টার:' : 'Quick Filters:'}
          </span>
          <button
            onClick={() => {
              setFilterRegStatus('pending');
              setFilterFinStatus('all');
            }}
            className={`px-3 py-1 rounded-full font-bold transition-all ${
              filterRegStatus === 'pending'
                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            ⏳ {language === 'bn' ? 'অপেক্ষমান টিকিট' : 'Pending Registrations'} ({stats.pendingReg})
          </button>
          <button
            onClick={() => {
              setFilterRegStatus('all');
              setFilterFinStatus('pending');
            }}
            className={`px-3 py-1 rounded-full font-bold transition-all ${
              filterFinStatus === 'pending'
                ? 'bg-indigo-100 text-indigo-900 border border-indigo-300'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            💰 {language === 'bn' ? 'অপেক্ষমান টাকা' : 'Pending Financial Review'} ({stats.pendingFinCount})
          </button>
          <button
            onClick={() => {
              setFilterRegStatus('approved');
              setFilterFinStatus('all');
            }}
            className={`px-3 py-1 rounded-full font-bold transition-all ${
              filterRegStatus === 'approved'
                ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            ✅ {language === 'bn' ? 'অনুমোদিত' : 'Approved & Active'} ({stats.approvedReg})
          </button>
          <button
            onClick={() => {
              setFilterRegStatus('all');
              setFilterFinStatus('all');
              setSearchTerm('');
              setCategoryFilter('all');
              setPaymentMethodFilter('all');
            }}
            className="px-3 py-1 rounded-full font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all ml-auto"
          >
            {language === 'bn' ? 'রিসেট' : 'Reset All'}
          </button>
        </div>
      </div>

      {/* Registrations List / Table */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-indigo-600" />
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-wider">
              {language === 'bn'
                ? `ম্যানুয়াল নিবন্ধন তালিকা (${filteredRegistrations.length})`
                : `Manual Venue Registrations (${filteredRegistrations.length})`}
            </h3>
          </div>
          <span className="text-xs text-slate-500 font-medium">
            {language === 'bn'
              ? 'স্বাধীন দ্বিমুখী অনুমোদন ব্যবস্থা (রেজিস্ট্রেশন ও আর্থিক পৃথক)'
              : 'Independent dual approval system'}
          </span>
        </div>

        {filteredRegistrations.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-400">
              <User className="w-7 h-7" />
            </div>
            <h4 className="text-base font-bold text-slate-700">
              {language === 'bn' ? 'কোনো নিবন্ধন পাওয়া যায়নি' : 'No Registrations Found'}
            </h4>
            <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
              {language === 'bn'
                ? 'আপনার দেওয়া ফিল্টার বা সার্চ টার্ম অনুযায়ী কোনো ম্যানুয়াল রেজিস্ট্রেশন মেলেনি।'
                : 'No manual venue registrations match the selected filters or search query.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredRegistrations.map((rec) => {
              const regStatus: RegistrationApprovalStatus =
                rec.registrationApprovalStatus || 'pending';
              const finStatus: FinancialApprovalStatus =
                rec.financialApprovalStatus || (Number(rec.financialAmount) > 0 ? 'pending' : 'none');
              const finAmount = Number(rec.financialAmount) || 0;

              return (
                <div
                  key={rec.id}
                  className="p-5 hover:bg-slate-50/80 transition-colors space-y-4"
                >
                  {/* Top Row: Student Details (left) + Status Badges (right) */}
                  <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
                    {/* Left: Avatar + Metadata */}
                    <div className="flex items-start gap-4 min-w-0 flex-1">
                      {/* Avatar */}
                      <div
                        className="relative shrink-0 group cursor-pointer"
                        onClick={() => setSelectedStudentForPhoto(rec)}
                        title="Click to view & manage student photo in Supabase Storage"
                      >
                        <img
                          src={rec.photoUrl || DEFAULT_STUDENT_AVATAR_PLACEHOLDER}
                          alt={rec.fullName}
                          className="w-14 h-14 rounded-2xl object-cover border-2 border-slate-200 shadow-xs group-hover:ring-2 group-hover:ring-emerald-500 transition-all"
                        />
                        <div className="absolute inset-0 bg-black/40 rounded-2xl opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-[10px]">
                          <Camera className="w-4 h-4" />
                        </div>
                        <span
                          className={`absolute -bottom-1 -right-1 w-4 h-4 rounded-full border-2 border-white ${
                            regStatus === 'approved'
                              ? 'bg-emerald-500'
                              : regStatus === 'rejected'
                              ? 'bg-rose-500'
                              : 'bg-amber-500'
                          }`}
                          title={`Registration: ${regStatus}`}
                        />
                      </div>

                      {/* Metadata */}
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-base font-black text-slate-900 break-words">
                            {rec.fullName || 'Unnamed Student'}
                          </h4>
                          {rec.fullNameBn && (
                            <span className="text-xs font-semibold text-slate-500">
                              ({rec.fullNameBn})
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider shrink-0 ${
                              rec.registrationCategory === 'guardian' || rec.participantType === 'guardian'
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : rec.category === 'current'
                                ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                : 'bg-purple-50 text-purple-700 border border-purple-200'
                            }`}
                          >
                            {rec.registrationCategory === 'guardian' || rec.participantType === 'guardian'
                              ? language === 'bn'
                                ? 'অভিভাবক'
                                : 'Guardian'
                              : rec.category === 'current'
                              ? language === 'bn'
                                ? 'বর্তমান'
                                : 'Current'
                              : language === 'bn'
                              ? 'প্রাক্তন'
                              : 'Former'}
                          </span>

                          {rec.linkedStudentRegId && (
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
                              Student: {rec.linkedStudentRegId}{rec.linkedStudentName ? ` (${rec.linkedStudentName})` : ''}
                            </span>
                          )}

                          <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 shrink-0 whitespace-nowrap">
                            {rec.id}
                          </span>

                          {rec.studentId && (
                            <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0 whitespace-nowrap">
                              SID: {rec.studentId}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="flex items-center gap-1 font-medium whitespace-nowrap">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="font-mono">{rec.mobileNumber}</span>
                          </span>

                          <span className="flex items-center gap-1 font-medium whitespace-nowrap">
                            <GraduationCap className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>
                              {language === 'bn' ? 'ব্যাচ:' : 'Batch:'} {rec.batchName || rec.passingYear || 'N/A'}
                            </span>
                          </span>

                          <span className="text-[11px] text-slate-500 font-mono whitespace-nowrap">
                            QR: <span className="font-bold text-slate-800">{rec.qrToken}</span>
                          </span>

                          <span className="text-[11px] text-slate-500 font-medium whitespace-nowrap">
                            {language === 'bn' ? 'সাইজ:' : 'Size:'} <span className="font-bold">{rec.tShirtSize}</span>
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-slate-500">
                          <span>
                            {language === 'bn' ? 'নিবন্ধনকারী অ্যাডমিন:' : 'Created by:'}{' '}
                            <strong className="text-slate-700 font-semibold">
                              {rec.createdByAdminName || 'Venue Desk'}
                            </strong>
                          </span>
                          <span>•</span>
                          <span className="whitespace-nowrap">
                            {(() => {
                              try {
                                const d = rec.registeredAt ? new Date(rec.registeredAt) : null;
                                if (!d || isNaN(d.getTime())) return rec.registeredAt || '—';
                                return d.toLocaleString(
                                  language === 'bn' ? 'bn-BD' : 'en-US',
                                  { dateStyle: 'medium', timeStyle: 'short' }
                                );
                              } catch {
                                return rec.registeredAt || '—';
                              }
                            })()}
                          </span>
                          {rec.approvalNotes && (
                            <>
                              <span>•</span>
                              <span className="italic text-slate-600 font-medium break-words">
                                "{rec.approvalNotes}"
                              </span>
                            </>
                          )}
                          {rec.rejectionReason && (
                            <>
                              <span>•</span>
                              <span className="text-rose-600 font-bold break-words">
                                Reason: {rec.rejectionReason}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Right: Status Badges (Non-overlapping, Cleanly Sized) */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 xl:flex xl:flex-nowrap items-start gap-3 shrink-0 pt-2 xl:pt-0">
                      {/* Registration Approval Badge */}
                      <div className="space-y-1 shrink-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block whitespace-nowrap">
                          {language === 'bn' ? 'রেজিস্ট্রেশন স্ট্যাটাস' : 'Reg & QR Status'}
                        </span>
                        {regStatus === 'approved' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 whitespace-nowrap">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span>{language === 'bn' ? 'অনুমোদিত ও সক্রিয়' : 'Approved (Active)'}</span>
                          </span>
                        ) : regStatus === 'rejected' ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold bg-rose-50 text-rose-800 border border-rose-300 whitespace-nowrap">
                            <X className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span>{language === 'bn' ? 'প্রত্যাখ্যাত (নিষ্ক্রিয়)' : 'Rejected (Inactive)'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-bold bg-amber-50 text-amber-900 border border-amber-300 whitespace-nowrap">
                            <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span>{language === 'bn' ? 'অনুমোদন অপেক্ষমান' : 'Pending Approval'}</span>
                          </span>
                        )}
                      </div>

                      {/* Financial Approval Badge */}
                      <div className="space-y-1 shrink-0">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block whitespace-nowrap">
                          {language === 'bn' ? 'ফান্ড ও অর্থ প্রদান' : 'Treasury & Finance'}
                        </span>
                        {finAmount <= 0 || finStatus === 'none' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                            <span>{language === 'bn' ? 'কোনো ফি নেই' : 'No Fee (Free)'}</span>
                          </span>
                        ) : finStatus === 'approved' ? (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-300 whitespace-nowrap">
                              <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              <span>৳{finAmount} {language === 'bn' ? 'অনুমোদিত' : 'Approved'}</span>
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono block">
                              {rec.financialMethod || 'Cash'}
                            </span>
                          </div>
                        ) : finStatus === 'rejected' ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold bg-rose-50 text-rose-800 border border-rose-300 whitespace-nowrap">
                            <X className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span>৳{finAmount} {language === 'bn' ? 'প্রত্যাখ্যাত' : 'Rejected'}</span>
                          </span>
                        ) : (
                          <div className="space-y-0.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold bg-indigo-50 text-indigo-900 border border-indigo-300 whitespace-nowrap">
                              <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                              <span>৳{finAmount} {language === 'bn' ? 'রিভিউ দরকার' : 'Review Needed'}</span>
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono block truncate max-w-[160px]">
                              {rec.financialMethod || 'Cash'} {rec.financialReference ? `• ${rec.financialReference}` : ''}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Gate Attendance Status Badge */}
                      <div className="space-y-1 shrink-0 col-span-2 sm:col-span-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block whitespace-nowrap">
                          {language === 'bn' ? 'গেইট স্ট্যাটাস' : 'Gate Status'}
                        </span>
                        {(() => {
                          const gStatus = rec.gateStatus || (rec.isCheckedIn ? 'ENTRY' : 'NOT_ENTERED');
                          return (
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-black shadow-2xs whitespace-nowrap ${
                                gStatus === 'ENTRY'
                                  ? 'bg-emerald-600 text-white'
                                  : gStatus === 'BACK'
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-slate-100 text-slate-600 border border-slate-200'
                              }`}
                              title={`Gate Status: ${gStatus}`}
                            >
                              <DoorOpen className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {gStatus === 'ENTRY'
                                  ? 'ENTRY'
                                  : gStatus === 'BACK'
                                  ? 'BACK'
                                  : 'NOT ENTERED'}
                              </span>
                            </span>
                          );
                        })()}
                      </div>
                    </div>
                  </div>

                  {/* Bottom Row: Dedicated Action Bar (Zero Overlap on Any Viewport) */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-100">
                    {/* Primary Approval & Financial Actions */}
                    <div className="flex flex-wrap items-center gap-2">
                      {regStatus === 'pending' && (
                        <>
                          {isSuperAdmin &&
                            !(String(rec.gatewayProvider || '').toUpperCase() === 'PAYSTATION' && rec.paymentStatus !== 'paid') && (
                              <button
                                type="button"
                                onClick={() => handleVerifyPaymentAndApprove(rec)}
                                disabled={isProcessingConfirm}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black transition-colors shadow-xs cursor-pointer whitespace-nowrap"
                                title={
                                  language === 'bn'
                                    ? 'পেমেন্ট যাচাই, নিবন্ধন অনুমোদন, মূল ডাটাবেজ ও QR সক্রিয় করুন'
                                    : 'Verify Payment, Approve Registration, Sync to Main DB & Activate QR'
                                }
                              >
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {language === 'bn' ? 'পেমেন্ট ও নিবন্ধন অনুমোদন' : 'Verify Pay & Approve'}
                                </span>
                              </button>
                            )}

                          <button
                            type="button"
                            onClick={() => handleApproveRegistration(rec)}
                            disabled={isProcessingConfirm}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-800 border border-emerald-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                            title={language === 'bn' ? 'শুধু রেজিস্ট্রেশন অনুমোদন ও কিউআর চালু করুন' : 'Approve Registration Only & Activate QR'}
                          >
                            <Check className="w-3.5 h-3.5 shrink-0" />
                            <span>{language === 'bn' ? 'শুধু রেজিস্ট্রেশন' : 'Approve Reg'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setRejectingRecord(rec)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                            title={language === 'bn' ? 'রেজিস্ট্রেশন প্রত্যাখ্যান করুন' : 'Reject Registration'}
                          >
                            <X className="w-3.5 h-3.5 shrink-0" />
                            <span>{language === 'bn' ? 'বাতিল' : 'Reject'}</span>
                          </button>
                        </>
                      )}

                      {/* Financial Approval Actions (Independent — Never allow manual approval on unverified PayStation!) */}
                      {finAmount > 0 && finStatus === 'pending' && (
                        String(rec.gatewayProvider || '').toUpperCase() === 'PAYSTATION' && rec.paymentStatus !== 'paid' ? (
                          <span className="px-2.5 py-1.5 rounded-xl bg-sky-50 text-sky-800 border border-sky-200 text-[11px] font-bold">
                            Awaiting PayStation Gateway Callback
                          </span>
                        ) : (
                          <div className={`flex flex-wrap items-center gap-1.5 ${regStatus === 'pending' ? 'sm:pl-2 sm:border-l sm:border-slate-200' : ''}`}>
                            <button
                              type="button"
                              onClick={() => handleApproveFinancial(rec)}
                              disabled={isProcessingConfirm}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold transition-colors shadow-xs cursor-pointer whitespace-nowrap"
                              title={language === 'bn' ? 'টাকা অনুমোদন করে অফিসিয়াল ফান্ডে যোগ করুন' : 'Approve Financial Entry into Official Treasury'}
                            >
                              <DollarSign className="w-3.5 h-3.5 shrink-0" />
                              <span>{language === 'bn' ? '৳ অনুমোদন' : 'Approve ৳'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setRejectingFinRecord(rec)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 border border-slate-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                              title={language === 'bn' ? 'আর্থিক এন্ট্রি বাতিল করুন' : 'Reject Financial Entry'}
                            >
                              <X className="w-3.5 h-3.5 shrink-0" />
                              <span>{language === 'bn' ? '৳ বাতিল' : 'Reject ৳'}</span>
                            </button>
                          </div>
                        )
                      )}

                      {/* Direct Bank Transfer Receipt Verification Action */}
                      {(String(rec.gatewayProvider || '').toUpperCase() === 'MANUAL_BANK' ||
                        rec.paymentMethod === 'bank_transfer') &&
                        finStatus === 'approved' &&
                        !rec.bankReceiptVerified && (
                          <button
                            type="button"
                            onClick={async () => {
                              const verifyRes = await ManualRegistrationService.verifyBankReceipt(
                                rec.id,
                                true,
                                { id: currentAdmin.id, name: currentAdmin.fullName || currentAdmin.username },
                                'Verified against bank statement'
                              );
                              if (verifyRes.success) {
                                showNotification('Bank transfer receipt verified! Added to Available Bank Balance.');
                                handleRefresh();
                              } else {
                                showNotification(verifyRes.error || 'Failed to verify bank receipt.', true);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                            title="Confirm receipt on bank statement to credit Available Bank Balance"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>Verify Bank Receipt</span>
                          </button>
                        )}
                    </div>

                    {/* Utility Actions: Ticket, Slip, Edit, Photo, Delete (for ALL statuses) */}
                    <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setViewTicketRecord(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                        title={language === 'bn' ? 'টিকিট ও কিউআর প্রিভিউ' : 'View Generated Ticket & QR'}
                      >
                        <QrCode className="w-3.5 h-3.5 shrink-0" />
                        <span>{language === 'bn' ? 'টিকিট' : 'Ticket'}</span>
                      </button>

                      {rec.documentUrl && (
                        <button
                          type="button"
                          onClick={() => setViewSlipRecord(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          title={rec.documentName || 'View uploaded payment slip'}
                        >
                          <Eye className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <span>{language === 'bn' ? 'পেমেন্ট স্লিপ' : 'Slip'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleOpenEditModal(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                        title={language === 'bn' ? 'তথ্য সংশোধন' : 'Edit Details'}
                      >
                        <Edit2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{language === 'bn' ? 'সংশোধন' : 'Edit'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedStudentForPhoto(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold border border-emerald-200 transition-colors cursor-pointer whitespace-nowrap"
                        title="Manage Student Photo in Supabase Storage (student-photos)"
                      >
                        <Camera className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>{language === 'bn' ? 'ছবি' : 'Photo'}</span>
                      </button>

                      {isSuperAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setDeletingRecord(rec);
                            setDeleteReason('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 hover:border-rose-600 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                          title={
                            language === 'bn'
                              ? 'এই নিবন্ধন স্থায়ীভাবে মুছে ফেলুন (অনুমোদিত/অপেক্ষমান উভয় ক্ষেত্রেই)'
                              : 'Permanently delete this registration (works for approved, pending, and rejected records)'
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{language === 'bn' ? 'মুছুন' : 'Delete'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ========================================== */}
      {/* MODAL 0: CONFIRM APPROVAL ACTION MODAL    */}
      {/* (Replaces window.confirm for reliability) */}
      {/* ========================================== */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
          <div className="relative w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-2xl flex items-center justify-center border shrink-0 ${
                    confirmAction.type === 'approve_fin'
                      ? 'bg-indigo-50 border-indigo-200 text-indigo-600'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-600'
                  }`}
                >
                  {confirmAction.type === 'approve_fin' ? (
                    <DollarSign className="w-5 h-5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    {confirmAction.type === 'verify_and_approve'
                      ? language === 'bn'
                        ? 'পেমেন্ট যাচাই ও নিবন্ধন অনুমোদন'
                        : 'Verify Payment & Approve'
                      : confirmAction.type === 'approve_reg'
                      ? language === 'bn'
                        ? 'শুধু রেজিস্ট্রেশন অনুমোদন'
                        : 'Approve Registration Only'
                      : language === 'bn'
                      ? 'আর্থিক এন্ট্রি অনুমোদন'
                      : 'Approve Financial Amount'}
                  </h3>
                  <span className="text-xs text-slate-500 font-mono">
                    {confirmAction.record.id}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={isProcessingConfirm}
                onClick={() => {
                  setConfirmAction(null);
                  setConfirmModalError(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Student:</span>
                <span className="font-bold text-slate-900 text-right">{confirmAction.record.fullName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Mobile:</span>
                <span className="font-mono font-semibold text-slate-800">{confirmAction.record.mobileNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Amount & Method:</span>
                <span className="font-black text-emerald-700">
                  ৳{Number(confirmAction.record.financialAmount) || Number(confirmAction.record.registrationFee) || 0} (
                  {confirmAction.record.financialMethod || confirmAction.record.paymentMethod || 'Cash'})
                </span>
              </div>
              {confirmAction.record.financialReference && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Reference / Trx:</span>
                  <span className="font-mono font-semibold text-slate-800">
                    {confirmAction.record.financialReference}
                  </span>
                </div>
              )}
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {confirmAction.type === 'verify_and_approve'
                ? language === 'bn'
                  ? 'এটি পেমেন্ট যাচাই করে মূল ডাটাবেজে যুক্ত করবে, QR কোড সক্রিয় করবে, কেন্দ্রীয় কার্ড সিস্টেমে প্রকাশ করবে এবং Central Finance-এ এন্ট্রি যোগ করবে।'
                  : 'This verifies the payment, transfers the record to the Main Database, activates the QR code, publishes it to Centralized Card Management, and posts the amount to Central Finance.'
                : confirmAction.type === 'approve_reg'
                ? language === 'bn'
                  ? 'এটি শুধু নিবন্ধন অনুমোদন ও QR কোড সক্রিয় করবে। পেমেন্ট স্ট্যাটাস অপরিবর্তিত থাকবে।'
                  : 'This approves the registration identity and activates the QR code immediately while keeping payment status independent.'
                : language === 'bn'
                ? 'এটি এই অর্থ অফিসিয়াল ট্রেজারি / Central Finance লেজারে যুক্ত করবে।'
                : 'This verifies the financial amount and posts it to the official treasury ledger in Central Finance.'}
            </p>

            {confirmModalError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{confirmModalError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isProcessingConfirm}
                onClick={() => {
                  setConfirmAction(null);
                  setConfirmModalError(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>

              <button
                type="button"
                disabled={isProcessingConfirm}
                onClick={handleExecuteConfirmAction}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black text-white transition-colors shadow-xs cursor-pointer disabled:opacity-60 ${
                  confirmAction.type === 'approve_fin'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {isProcessingConfirm ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{language === 'bn' ? 'সম্পন্ন হচ্ছে...' : 'Processing...'}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {confirmAction.type === 'verify_and_approve'
                        ? language === 'bn'
                          ? 'যাচাই ও অনুমোদন নিশ্চিত করুন'
                          : 'Confirm Verify & Approve'
                        : language === 'bn'
                        ? 'অনুমোদন নিশ্চিত করুন'
                        : 'Confirm Approval'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL 0B: DELETE MANUAL REGISTRATION      */}
      {/* (Works for Pending, Approved & Rejected)  */}
      {/* ========================================== */}
      {deletingRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs">
          <div className="relative w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-rose-200 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 text-rose-600">
                <div className="w-10 h-10 rounded-2xl bg-rose-50 flex items-center justify-center border border-rose-200 shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    {language === 'bn' ? 'নিবন্ধন স্থায়ীভাবে মুছে ফেলুন' : 'Delete Registration Permanently'}
                  </h3>
                  <span className="text-xs text-slate-500 font-mono">{deletingRecord.id}</span>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmittingDelete}
                onClick={() => {
                  setDeletingRecord(null);
                  setDeleteReason('');
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Name:</span>
                <span className="font-bold text-slate-900 text-right">{deletingRecord.fullName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Mobile:</span>
                <span className="font-mono font-semibold text-slate-800">{deletingRecord.mobileNumber}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Reg Status:</span>
                <span className="font-bold uppercase text-slate-800">
                  {deletingRecord.registrationApprovalStatus || 'pending'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Finance:</span>
                <span className="font-bold text-slate-800">
                  ৳{Number(deletingRecord.financialAmount) || 0} ({deletingRecord.financialApprovalStatus || 'none'})
                </span>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] leading-relaxed flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {language === 'bn'
                  ? 'এই কাজটি পূর্বাবস্থায় ফেরানো যাবে না। এটি ম্যানুয়াল ডাটাবেজ, মূল ডাটাবেজ (থাকলে), আইডি কার্ড এবং যুক্ত Central Finance হ্যান্ড-ক্যাশ/ব্যাংক এন্ট্রি স্বয়ংক্রিয়ভাবে বাতিল (VOID) করে মুছে ফেলবে।'
                  : 'This action cannot be undone. It removes the record from the Manual Database, Main Database & ID Cards (if synced), and automatically voids any linked Central Finance hand-cash or bank entries with a full audit log.'}
              </span>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 block">
                {language === 'bn' ? 'মুছে ফেলার কারণ (বাধ্যতামূলক)' : 'Reason for deletion (required)'}
              </label>
              <textarea
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                rows={3}
                placeholder={
                  language === 'bn'
                    ? 'যেমন: ভুল টাকার অঙ্ক (১.৫ এর বদলে ১৫০০), ডুপ্লিকেট এন্ট্রি...'
                    : 'e.g., Wrong payment amount (1.5 instead of 1500), duplicate entry...'
                }
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeletingRecord(null);
                  setDeleteReason('');
                }}
                disabled={isSubmittingDelete}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>

              <button
                type="button"
                onClick={handleConfirmDeleteRegistration}
                disabled={isSubmittingDelete || !deleteReason.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white transition-colors shadow-xs cursor-pointer"
              >
                {isSubmittingDelete ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{language === 'bn' ? 'মুছে ফেলা হচ্ছে...' : 'Deleting...'}</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{language === 'bn' ? 'স্থায়ীভাবে মুছুন' : 'Confirm Delete'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL 1: TICKET & QR CODE PREVIEW MODAL   */}
      {/* ========================================== */}
      {viewTicketRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
          <div className="relative w-full max-w-xl bg-slate-900 rounded-3xl p-6 border border-slate-700 shadow-2xl my-8">
            <button
              type="button"
              onClick={() => setViewTicketRecord(null)}
              className="absolute top-4 right-4 p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="mb-4">
              <h3 className="text-lg font-black text-white flex items-center gap-2">
                <QrCode className="w-5 h-5 text-amber-400" />
                <span>{language === 'bn' ? 'শিক্ষার্থী টিকিট ও কিউআর প্রিভিউ' : 'Student Ticket & QR Preview'}</span>
              </h3>
              <p className="text-xs text-slate-300 mt-1">
                {language === 'bn'
                  ? 'বর্তমান অবস্থা অনুযায়ী টিকিট রেন্ডারিং এবং কিউআর কোড অ্যাক্টিভেশন স্টেটাস প্রদর্শিত হচ্ছে।'
                  : 'Displays live ticket rendering and QR activation status.'}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-4 overflow-hidden">
              <TicketView
                registration={viewTicketRecord}
                language={language}
                onClose={() => setViewTicketRecord(null)}
              />
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL 2: REJECT REGISTRATION CONFIRMATION */}
      {/* ========================================== */}
      {rejectingRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="relative w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-3 text-rose-600 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-rose-50 flex items-center justify-center border border-rose-200">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {language === 'bn' ? 'রেজিস্ট্রেশন প্রত্যাখ্যান' : 'Reject Registration'}
                </h3>
                <span className="text-xs text-slate-500 font-mono">{rejectingRecord.id}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600 mb-4">
              {language === 'bn'
                ? `আপনি "${rejectingRecord.fullName}" এর নিবন্ধন বাতিল করতে চলেছেন। এর ফলে তার কিউআর কোড সম্পূর্ণ নিষ্ক্রিয় হবে এবং কোনো ভেন্যু সুবিধা পাবেন না। কারণ লেখা বাধ্যতামূলক:`
                : `You are about to reject registration for "${rejectingRecord.fullName}". The QR code will be deactivated permanently. A rejection reason is required for audit logs:`}
            </p>

            <div className="space-y-3">
              <textarea
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                rows={3}
                placeholder={
                  language === 'bn'
                    ? 'প্রত্যাখ্যানের সুস্পষ্ট কারণ লিখুন (যেমন: ভুয়া তথ্য, ডুপ্লিকেট পেমেন্ট)...'
                    : 'Enter rejection reason (e.g., duplicate submission, unverified credentials)...'
                }
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
              />

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setRejectingRecord(null);
                    setRejectionReason('');
                  }}
                  disabled={isSubmittingRejection}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>

                <button
                  type="button"
                  onClick={handleConfirmRejectRegistration}
                  disabled={isSubmittingRejection || !rejectionReason.trim()}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white transition-colors shadow-xs"
                >
                  {isSubmittingRejection
                    ? language === 'bn'
                      ? 'বাতিল হচ্ছে...'
                      : 'Rejecting...'
                    : language === 'bn'
                    ? 'প্রত্যাখ্যান নিশ্চিত করুন'
                    : 'Confirm Rejection'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL 3: REJECT FINANCIAL CONFIRMATION    */}
      {/* ========================================== */}
      {rejectingFinRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs">
          <div className="relative w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-3 text-amber-600 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-amber-50 flex items-center justify-center border border-amber-200">
                <DollarSign className="w-5 h-5 text-amber-600" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {language === 'bn' ? 'আর্থিক এন্ট্রি প্রত্যাখ্যান' : 'Reject Financial Amount'}
                </h3>
                <span className="text-xs text-slate-500 font-mono">
                  BDT {rejectingFinRecord.financialAmount} • {rejectingFinRecord.id}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 mb-4">
              {language === 'bn'
                ? `আপনি কি নিশ্চিত যে এই আর্থিক এন্ট্রি প্রত্যাখ্যান করতে চান? এটি অফিসিয়াল ট্রেজারিতে যুক্ত হবে না। শিক্ষার্থীর মূল রেজিস্ট্রেশন এতে প্রভাবিত হবে না।`
                : `Are you sure you want to reject this financial entry? It will be excluded from the official treasury. The student's registration status will remain independent.`}
            </p>

            <div className="space-y-3">
              <input
                type="text"
                value={financialRejectionReason}
                onChange={(e) => setFinancialRejectionReason(e.target.value)}
                placeholder={
                  language === 'bn'
                    ? 'প্রত্যাখ্যানের নোট (ঐচ্ছিক)...'
                    : 'Rejection note (optional)...'
                }
                className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
              />

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setRejectingFinRecord(null);
                    setFinancialRejectionReason('');
                  }}
                  disabled={isSubmittingFinRejection}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  {language === 'bn' ? 'বাতিল' : 'Cancel'}
                </button>

                <button
                  type="button"
                  onClick={handleConfirmRejectFinancial}
                  disabled={isSubmittingFinRejection}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white transition-colors shadow-xs"
                >
                  {isSubmittingFinRejection
                    ? language === 'bn'
                      ? 'বাতিল হচ্ছে...'
                      : 'Rejecting...'
                    : language === 'bn'
                    ? 'ফান্ড প্রত্যাখ্যান করুন'
                    : 'Confirm Fund Rejection'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================== */}
      {/* MODAL 4: EDIT REGISTRATION DETAILS (FULL) */}
      {/* ========================================== */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs overflow-y-auto">
          <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 my-6 flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center">
                  <Edit2 className="w-4 h-4 text-indigo-600" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    {language === 'bn' ? 'সম্পূর্ণ নিবন্ধন তথ্য সংশোধন' : 'Edit Full Registration Details'}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-500">
                    {editingRecord.id} • QR: {editingRecord.qrToken}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSubmittingEdit}
                onClick={() => {
                  setEditingRecord(null);
                  setEditModalError(null);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {/* Section 1: Personal & Contact */}
              <div className="space-y-3">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-indigo-700 border-b border-slate-100 pb-1">
                  {language === 'bn' ? '১. ব্যক্তিগত ও যোগাযোগ তথ্য' : '1. Personal & Contact'}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'পূর্ণ নাম (ইংরেজি) *' : 'Full Name (English) *'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.fullName || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, fullName: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'পূর্ণ নাম (বাংলা)' : 'Full Name (Bangla)'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.fullNameBn || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, fullNameBn: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'মোবাইল নম্বর *' : 'Mobile Number *'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.mobileNumber || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, mobileNumber: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'লিঙ্গ' : 'Gender'}
                    </label>
                    <select
                      value={editFormData.gender || ''}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, gender: (e.target.value || undefined) as any })
                      }
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="">Select</option>
                      <option value="male">Male</option>
                      <option value="female">Female</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'রক্তের গ্রুপ' : 'Blood Group'}
                    </label>
                    <select
                      value={editFormData.bloodGroup || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, bloodGroup: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="">N/A</option>
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                        <option key={bg} value={bg}>
                          {bg}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'ইমেইল' : 'Email'}
                    </label>
                    <input
                      type="email"
                      value={editFormData.email || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'ঠিকানা' : 'Address'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.address || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, address: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* Section 2: Academic & Category */}
              <div className="space-y-3">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-indigo-700 border-b border-slate-100 pb-1">
                  {language === 'bn' ? '২. একাডেমিক, ক্যাটাগরি ও টি-শার্ট' : '2. Academic, Category & Merch'}
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'ক্যাটাগরি' : 'Category'}
                    </label>
                    <select
                      value={editFormData.registrationCategory || editFormData.category || 'former'}
                      onChange={(e) => {
                        const val = e.target.value as 'former' | 'current' | 'guardian';
                        setEditFormData({
                          ...editFormData,
                          registrationCategory: val,
                          category: val === 'current' ? 'current' : 'former',
                        });
                      }}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="former">Former Student</option>
                      <option value="current">Current Student</option>
                      <option value="guardian">Guardian</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'ব্যাচ নাম' : 'Batch Name'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.batchName || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, batchName: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'পাশের বছর' : 'Passing Year'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.passingYear || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, passingYear: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'সর্বশেষ শ্রেণি' : 'Last Class Attended'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.lastClassAttended || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, lastClassAttended: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'বর্তমান শ্রেণি' : 'Current Class'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.currentClass || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, currentClass: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'টি-শার্ট সাইজ' : 'T-Shirt Size'}
                    </label>
                    <select
                      value={editFormData.tShirtSize || 'L'}
                      onChange={(e) => setEditFormData({ ...editFormData, tShirtSize: e.target.value as any })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="S">S</option>
                      <option value="M">M</option>
                      <option value="L">L</option>
                      <option value="XL">XL</option>
                      <option value="XXL">XXL</option>
                      <option value="XXXL">XXXL</option>
                      <option value="Oversize 50">Oversize 50</option>
                      <option value="N/A">N/A</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'স্টুডেন্ট আইডি' : 'Student ID'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.studentId || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, studentId: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'গ্রুপ / শাখা' : 'Group / Section'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.groupOrSection || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, groupOrSection: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'রোল নম্বর' : 'Roll Number'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.rollNumber || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, rollNumber: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: Payment & Financial (Super Admin) */}
              {isSuperAdmin && (
                <div className="space-y-3">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-emerald-700 border-b border-slate-100 pb-1">
                    {language === 'bn' ? '৩. পেমেন্ট ও আর্থিক তথ্য' : '3. Payment & Financial'}
                  </h4>

                  {editingRecord.financePostingStatus === 'POSTED' && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        {language === 'bn'
                          ? 'এই রেকর্ডটি ইতোমধ্যে Central Finance-এ পোস্ট করা হয়েছে। টাকার অঙ্ক পরিবর্তন করলে মূল লেজার স্বয়ংক্রিয়ভাবে পরিবর্তিত হবে না; প্রয়োজনে ডিলিট করে নতুন করে এন্ট্রি করুন।'
                          : 'This record is already posted to Central Finance. Editing the amount here updates the registration record only; delete & re-submit if you need to re-post Central Finance ledger entries.'}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'জমা টাকার পরিমাণ (৳)' : 'Payment Amount (৳)'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editFormData.financialAmount ?? 0}
                        onChange={(e) =>
                          setEditFormData({
                            ...editFormData,
                            financialAmount: e.target.value === '' ? 0 : Number(e.target.value),
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-bold text-emerald-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'রেজিস্ট্রেশন ফি (৳)' : 'Registration Fee (৳)'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={editFormData.registrationFee ?? 0}
                        onChange={(e) =>
                          setEditFormData({
                            ...editFormData,
                            registrationFee: e.target.value === '' ? 0 : Number(e.target.value),
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'পেমেন্ট মাধ্যম' : 'Payment Method'}
                      </label>
                      <select
                        value={editFormData.paymentMethod || 'cash'}
                        onChange={(e) => {
                          const pm = e.target.value as any;
                          const labelMap: Record<string, string> = {
                            cash: 'Cash',
                            bkash: 'bKash',
                            nagad: 'Nagad',
                            rocket: 'Rocket',
                            card: 'Card',
                            bank_transfer: 'Bank Transfer',
                            paystation: 'PayStation',
                          };
                          setEditFormData({
                            ...editFormData,
                            paymentMethod: pm,
                            financialMethod: labelMap[pm] || pm,
                          });
                        }}
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      >
                        <option value="cash">Cash</option>
                        <option value="bkash">bKash</option>
                        <option value="nagad">Nagad</option>
                        <option value="rocket">Rocket</option>
                        <option value="bank_transfer">Bank Transfer</option>
                        <option value="card">Card</option>
                        <option value="paystation">PayStation</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'ট্রানজেকশন / রেফারেন্স আইডি' : 'Transaction / Reference ID'}
                      </label>
                      <input
                        type="text"
                        value={editFormData.financialReference || ''}
                        onChange={(e) =>
                          setEditFormData({
                            ...editFormData,
                            financialReference: e.target.value,
                            transactionId: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'আর্থিক বিবরণ' : 'Payment Description'}
                      </label>
                      <input
                        type="text"
                        value={editFormData.financialDescription || ''}
                        onChange={(e) => setEditFormData({ ...editFormData, financialDescription: e.target.value })}
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'আর্থিক নোট' : 'Financial Notes'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.financialNotes || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, financialNotes: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              )}

              {/* Section 4: Guardian / Parent Pass */}
              <div className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                  <h4 className="text-[11px] font-black uppercase tracking-wider text-amber-700">
                    {language === 'bn' ? '৪. অভিভাবক / প্যারেন্ট পাস তথ্য' : '4. Guardian / Parent Pass'}
                  </h4>
                  {editFormData.registrationCategory !== 'guardian' && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(editFormData.hasParent)}
                        onChange={(e) => setEditFormData({ ...editFormData, hasParent: e.target.checked })}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>{language === 'bn' ? 'অভিভাবক যুক্ত' : 'Has Parent Pass'}</span>
                    </label>
                  )}
                </div>

                {editFormData.registrationCategory === 'guardian' && (
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">
                      {language === 'bn' ? 'সংযুক্ত শিক্ষার্থী রেজিস্ট্রেশন আইডি' : 'Linked Student Reg ID'}
                    </label>
                    <input
                      type="text"
                      value={editFormData.linkedStudentRegId || ''}
                      onChange={(e) => setEditFormData({ ...editFormData, linkedStudentRegId: e.target.value })}
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                )}

                {(editFormData.hasParent || editFormData.registrationCategory === 'guardian') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'অভিভাবকের নাম' : 'Parent / Guardian Name'}
                      </label>
                      <input
                        type="text"
                        value={editFormData.parentName || ''}
                        onChange={(e) => setEditFormData({ ...editFormData, parentName: e.target.value })}
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'সম্পর্ক' : 'Relation'}
                      </label>
                      <select
                        value={editFormData.parentRelation || ''}
                        onChange={(e) => setEditFormData({ ...editFormData, parentRelation: e.target.value })}
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      >
                        <option value="">Select</option>
                        <option value="Father">Father</option>
                        <option value="Mother">Mother</option>
                        <option value="Sister">Sister</option>
                        <option value="Husband">Husband</option>
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">
                        {language === 'bn' ? 'অভিভাবকের মোবাইল' : 'Parent Phone'}
                      </label>
                      <input
                        type="text"
                        value={editFormData.parentPhone || ''}
                        onChange={(e) => setEditFormData({ ...editFormData, parentPhone: e.target.value })}
                        className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          {language === 'bn' ? 'বয়স' : 'Age'}
                        </label>
                        <input
                          type="text"
                          value={editFormData.parentAge ?? ''}
                          onChange={(e) => setEditFormData({ ...editFormData, parentAge: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">
                          {language === 'bn' ? 'ফি (৳)' : 'Fee (৳)'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={editFormData.parentFee ?? 0}
                          onChange={(e) =>
                            setEditFormData({
                              ...editFormData,
                              parentFee: e.target.value === '' ? 0 : Number(e.target.value),
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-mono font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Section 5: Admin Notes */}
              <div className="space-y-2">
                <h4 className="text-[11px] font-black uppercase tracking-wider text-slate-600 border-b border-slate-100 pb-1">
                  {language === 'bn' ? '৫. অতিরিক্ত নোট' : '5. Admin Notes'}
                </h4>
                <textarea
                  value={editFormData.notes || ''}
                  onChange={(e) => setEditFormData({ ...editFormData, notes: e.target.value })}
                  rows={2}
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              {editModalError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{editModalError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEditingRecord(null);
                  setEditModalError(null);
                }}
                disabled={isSubmittingEdit}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
              >
                {language === 'bn' ? 'বাতিল' : 'Cancel'}
              </button>

              <button
                type="button"
                onClick={handleSaveEdit}
                disabled={isSubmittingEdit}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white transition-colors shadow-xs cursor-pointer"
              >
                {isSubmittingEdit ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{language === 'bn' ? 'সংরক্ষণ হচ্ছে...' : 'Saving...'}</span>
                  </>
                ) : (
                  <span>{language === 'bn' ? 'সকল পরিবর্তন সংরক্ষণ করুন' : 'Save All Changes'}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Student Photo Inspection & Supabase Storage Management Modal */}
      {selectedStudentForPhoto && (
        <AdminStudentPhotoModal
          key={selectedStudentForPhoto.id}
          isOpen={Boolean(selectedStudentForPhoto)}
          onClose={() => setSelectedStudentForPhoto(null)}
          registration={selectedStudentForPhoto}
          adminName={currentAdmin.fullName || currentAdmin.username || 'Super Admin'}
          language={language}
          onPhotoUpdated={(updated) => {
            setSelectedStudentForPhoto(updated);
            setRefreshKey((k) => k + 1);
          }}
        />
      )}

      {/* Payment Slip / Screenshot Preview Modal */}
      {viewSlipRecord && viewSlipRecord.documentUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-sky-600" />
                <div>
                  <h3 className="text-base font-black text-slate-900">
                    {language === 'bn' ? 'পেমেন্ট স্লিপ / প্রমাণক প্রিভিউ' : 'Uploaded Payment Slip / Proof'}
                  </h3>
                  <p className="text-xs text-slate-500 font-mono">
                    {viewSlipRecord.id} • {viewSlipRecord.financialMethod || 'Payment'} • ৳
                    {(Number(viewSlipRecord.financialAmount) || 0).toLocaleString()}
                    {viewSlipRecord.financialReference ? ` • Trx: ${viewSlipRecord.financialReference}` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewSlipRecord(null)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200 flex items-center justify-center max-h-[65vh] overflow-auto">
              {viewSlipRecord.documentUrl.startsWith('data:application/pdf') ? (
                <iframe
                  src={viewSlipRecord.documentUrl}
                  title={viewSlipRecord.documentName || 'Payment Slip PDF'}
                  className="w-full h-[55vh] rounded-xl"
                />
              ) : (
                <img
                  src={viewSlipRecord.documentUrl}
                  alt={viewSlipRecord.documentName || 'Payment Slip'}
                  className="max-w-full max-h-[60vh] object-contain rounded-xl"
                />
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-slate-500 font-mono truncate">
                {viewSlipRecord.documentName || 'payment_slip'}
              </span>
              <a
                href={viewSlipRecord.documentUrl}
                download={viewSlipRecord.documentName || `${viewSlipRecord.id}_slip`}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
              >
                {language === 'bn' ? 'ডাউনলোড স্লিপ' : 'Download Slip'}
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
