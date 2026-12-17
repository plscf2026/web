/**
 * Police Lines School & College, Faridpur - Grand Reunion 2027
 * Redesigned Folder-Based Student & Guardian ID Card Management System
 *
 * Organization Hierarchy:
 *   1. Three mutually exclusive Categories:
 *      - Student Only
 *      - Alumni Only
 *      - Student/Alumni + Guardian
 *   2. Batch / Graduation Year Folders
 *   3. Individual Participant Folders (Student/Alumni Card + Linked Guardian Cards)
 */

import React, { useState, useEffect, useMemo } from 'react';
import {
  CreditCard,
  Folder,
  FolderOpen,
  Download,
  Search,
  CheckCircle2,
  AlertTriangle,
  Printer,
  RefreshCw,
  Eye,
  ChevronRight,
  Users,
  GraduationCap,
  UserCheck,
  History,
  X,
  Package,
  Clock,
  ArrowLeft,
} from 'lucide-react';
import {
  StudentIdCardRecord,
  IdCardDownloadLog,
} from '../../../types/idcard';
import { RegistrationRecord } from '../../../types';
import { IdCardStore } from '../../../services/idCardStore';
import { AppStore } from '../../../services/store';
import { SupabaseService } from '../../../services/supabase';
import {
  GuardianBookingRecord,
  resolveGuardianContact,
  resolveGuardianDisplayId,
  resolveGuardianRelation,
} from '../../../utils/guardianBookingsView';
import {
  IdCardCategoryKey,
  ParticipantFolder,
  BatchFolder,
  CategoryFolder,
  buildIdCardFolderHierarchy,
  filterParticipantFolders,
  sortParticipantFolders,
  buildStudentOfficialCardData,
  buildGuardianOfficialCardData,
  exportParticipantBundleZip,
  exportBatchZip,
  exportCategoryZip,
} from '../../../utils/idCardFolderSystem';
import {
  formatCardSerialNumber,
  triggerCsvTextDownload,
  triggerExcelDownload,
} from '../../../utils/cardSerial';
import { generateOfficialCardPdf } from '../../../utils/officialCardTemplates';
import { generateBatchCombinedA4Pdf } from '../../../utils/idCardGenerator';
import { GlobalPagination } from '../../common/GlobalPagination';
import { paginate } from '../../../utils/pagination';

const IdCardPreviewModal = React.lazy(() =>
  import('./IdCardPreviewModal').then((m) => ({ default: m.IdCardPreviewModal }))
);

interface IdCardManagementPortalProps {
  currentUserEmail?: string;
  currentUserRole?: string;
  isSuperAdmin?: boolean;
  registrations?: RegistrationRecord[];
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const IdCardManagementPortal: React.FC<IdCardManagementPortalProps> = ({
  currentUserEmail = '',
  currentUserRole = 'SUPER_ADMIN',
  registrations,
}) => {
  // Core Data States
  const [cards, setCards] = useState<StudentIdCardRecord[]>(() => IdCardStore.getIdCards());
  const [guardians, setGuardians] = useState<GuardianBookingRecord[]>([]);
  const [downloadLogs, setDownloadLogs] = useState<IdCardDownloadLog[]>(() => IdCardStore.getDownloadLogs());
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // Folder Navigation State
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<IdCardCategoryKey | null>(null);
  const [selectedBatchKey, setSelectedBatchKey] = useState<string | null>(null);
  const [selectedParticipantId, setSelectedParticipantId] = useState<string | null>(null);

  // Search, Sort & Pagination
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [serialSort, setSerialSort] = useState<'default' | 'serial_asc' | 'serial_desc'>('default');
  const [participantPage, setParticipantPage] = useState<number>(1);
  const [participantPageSize, setParticipantPageSize] = useState<number>(10);

  // Secondary Views & Preview
  const [showHistoryModal, setShowHistoryModal] = useState<boolean>(false);
  const [previewState, setPreviewState] = useState<{
    student: StudentIdCardRecord;
    guardian?: GuardianBookingRecord | null;
    initialTab: 'student' | 'parent';
  } | null>(null);

  // Bulk Export Progress & Feedback
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{
    percent: number;
    processed: number;
    total: number;
    label: string;
  }>({ percent: 0, processed: 0, total: 0, label: '' });

  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const showToast = (type: 'success' | 'error' | 'info', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5000);
  };

  // Synchronize read-only registrations & guardians from Supabase
  const syncFromDatabase = async (notify = false) => {
    setIsSyncing(true);
    setLoadError(null);
    try {
      let sourceRegs = registrations;
      const [regRes, guardRes] = await Promise.all([
        SupabaseService.fetchRegistrations(2027, { forceRefresh: true }),
        SupabaseService.fetchGuardians(2027, { forceRefresh: true }),
      ]);

      if (regRes.error && (!sourceRegs || sourceRegs.length === 0)) {
        setLoadError(`Unable to load registrations from Supabase: ${regRes.error}`);
      } else if (Array.isArray(regRes.data)) {
        const deletedIds = AppStore.getDeletedRegistrationIds();
        sourceRegs = regRes.data.filter((r) => !deletedIds.has(r.id));
        AppStore.saveRegistrations(sourceRegs);
      }

      if (guardRes.error) {
        setLoadError((prev) => prev || `Unable to load guardians from Supabase: ${guardRes.error}`);
      } else if (Array.isArray(guardRes.data)) {
        setGuardians(guardRes.data);
      }

      const updatedCards = IdCardStore.syncWithRegistrations(sourceRegs);
      try {
        await IdCardStore.syncWithSupabase();
      } catch (_) {}

      const finalCards = IdCardStore.getIdCards().length > 0 ? IdCardStore.getIdCards() : updatedCards;
      setCards(finalCards);
      setDownloadLogs(IdCardStore.getDownloadLogs());

      if (notify) {
        showToast('success', `Synced ${finalCards.length} eligible registrants & ${guardRes.data?.length || 0} guardian records.`);
      }
    } catch (err: any) {
      const msg = err?.message || 'Database synchronization failed.';
      setLoadError(msg);
      if (notify) showToast('error', msg);
    } finally {
      setIsLoading(false);
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    let mounted = true;
    const onStoreUpdate = () => {
      IdCardStore.syncWithRegistrations(registrations);
      if (mounted) {
        setCards(IdCardStore.getIdCards());
        setDownloadLogs(IdCardStore.getDownloadLogs());
      }
    };

    onStoreUpdate();
    void syncFromDatabase(false);

    if (typeof window !== 'undefined') {
      window.addEventListener('plscf_registration_updated', onStoreUpdate);
      window.addEventListener('plscf_idcard_store_updated', onStoreUpdate);
    }
    return () => {
      mounted = false;
      if (typeof window !== 'undefined') {
        window.removeEventListener('plscf_registration_updated', onStoreUpdate);
        window.removeEventListener('plscf_idcard_store_updated', onStoreUpdate);
      }
    };
  }, [registrations]);

  useEffect(() => {
    setParticipantPage(1);
  }, [searchQuery, selectedCategoryKey, selectedBatchKey]);

  // Build Mutually Exclusive Hierarchy
  const hierarchy = useMemo(
    () => buildIdCardFolderHierarchy(cards, guardians),
    [cards, guardians]
  );

  const activeCategory: CategoryFolder | null = useMemo(
    () => hierarchy.categories.find((c) => c.key === selectedCategoryKey) || null,
    [hierarchy.categories, selectedCategoryKey]
  );

  const activeBatch: BatchFolder | null = useMemo(
    () => activeCategory?.batches.find((b) => b.batchKey === selectedBatchKey) || null,
    [activeCategory, selectedBatchKey]
  );

  const activeParticipant: ParticipantFolder | null = useMemo(() => {
    if (!selectedParticipantId) return null;
    return (
      hierarchy.allParticipants.find(
        (p) => p.registrationId.toUpperCase() === selectedParticipantId.toUpperCase()
      ) || null
    );
  }, [hierarchy.allParticipants, selectedParticipantId]);

  const searchResults = useMemo(() => {
    if (!searchQuery.trim() && serialSort === 'default') return [];
    const pool = activeBatch
      ? activeBatch.participants
      : activeCategory
        ? activeCategory.batches.flatMap((b) => b.participants)
        : hierarchy.allParticipants;
    const filtered = searchQuery.trim() ? filterParticipantFolders(pool, searchQuery) : pool;
    return sortParticipantFolders(filtered, serialSort);
  }, [searchQuery, serialSort, activeBatch, activeCategory, hierarchy.allParticipants]);

  const activeExportRows = useMemo(() => {
    const pool = searchQuery.trim() || serialSort !== 'default'
      ? searchResults
      : activeBatch
        ? activeBatch.participants
        : activeCategory
          ? activeCategory.batches.flatMap((b) => b.participants)
          : hierarchy.allParticipants;
    return sortParticipantFolders(pool, serialSort === 'default' ? 'serial_asc' : serialSort).map((p) => ({
      cardSerialNo: formatCardSerialNumber(p.studentCard.cardSerialNumber) || 'PENDING',
      registrationId: p.memberId,
      participantName: p.participantName,
      category: p.studentCard.category === 'current' ? 'Current Student' : 'Alumni',
      batch: p.batchLabel,
      cardStatus: p.studentCard.cardStatus,
      guardianCount: p.guardians.length,
      guardianSerials: p.guardians
        .map((g) => formatCardSerialNumber(g.card_serial_number) || 'PENDING')
        .join(', '),
    }));
  }, [searchQuery, serialSort, searchResults, activeBatch, activeCategory, hierarchy.allParticipants]);

  // =========================================================================
  // DOWNLOAD HANDLERS (Reusing Official CR80 Templates & A4 Print Utilities)
  // =========================================================================

  const handleDownloadStudentCard = async (participant: ParticipantFolder) => {
    try {
      const cardData = await buildStudentOfficialCardData(participant.studentCard);
      const { pdfBlob, fileSizeBytes } = await generateOfficialCardPdf(cardData);
      const safeId = participant.memberId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const prefix = participant.studentCard.category === 'current' ? 'Student' : 'Alumni';
      triggerBlobDownload(pdfBlob, `${prefix}_${safeId}.pdf`);

      IdCardStore.markCardGenerated(participant.registrationId, {
        generatedBy: currentUserEmail,
        fileSizeBytes,
      });
      IdCardStore.logDownload({
        userId: currentUserEmail,
        userName: currentUserEmail,
        userRole: currentUserRole,
        downloadType: 'INDIVIDUAL_PDF',
        batchYear: participant.batchKey,
        registrationId: participant.memberId,
        cardCount: 1,
        status: 'SUCCESS',
        details: `Downloaded ${prefix} card PDF for ${participant.participantName}`,
      });
      setCards(IdCardStore.getIdCards());
      setDownloadLogs(IdCardStore.getDownloadLogs());
      showToast('success', `Downloaded card for ${participant.participantName}`);
    } catch (err: any) {
      console.error('[IdCardPortal] Single card download failed:', err);
      showToast('error', err?.message || 'Failed to generate card PDF.');
    }
  };

  const handleDownloadGuardianCard = async (
    participant: ParticipantFolder,
    guardian: GuardianBookingRecord
  ) => {
    try {
      const cardData = await buildGuardianOfficialCardData(participant.studentCard, guardian);
      const { pdfBlob } = await generateOfficialCardPdf(cardData);
      const gId = resolveGuardianDisplayId(guardian);
      const safeGid = gId.replace(/[^a-zA-Z0-9_-]/g, '_');
      triggerBlobDownload(pdfBlob, `Guardian_${safeGid}.pdf`);

      IdCardStore.logDownload({
        userId: currentUserEmail,
        userName: currentUserEmail,
        userRole: currentUserRole,
        downloadType: 'INDIVIDUAL_PDF',
        batchYear: participant.batchKey,
        registrationId: gId,
        cardCount: 1,
        status: 'SUCCESS',
        details: `Downloaded Guardian card PDF (${gId}) for ${guardian.guardian_name}`,
      });
      setDownloadLogs(IdCardStore.getDownloadLogs());
      showToast('success', `Downloaded Guardian card for ${guardian.guardian_name}`);
    } catch (err: any) {
      console.error('[IdCardPortal] Guardian card download failed:', err);
      showToast('error', err?.message || 'Failed to generate Guardian card PDF.');
    }
  };

  const handleDownloadParticipantBundle = async (participant: ParticipantFolder) => {
    try {
      setIsExporting(true);
      setExportProgress({
        percent: 25,
        processed: 0,
        total: participant.totalCardsInFolder,
        label: `Packaging ${participant.participantName}'s cards...`,
      });
      const result = await exportParticipantBundleZip(participant);
      triggerBlobDownload(result.blob, result.filename);

      IdCardStore.markCardGenerated(participant.registrationId, {
        generatedBy: currentUserEmail,
        fileSizeBytes: result.blob.size,
      });
      IdCardStore.logDownload({
        userId: currentUserEmail,
        userName: currentUserEmail,
        userRole: currentUserRole,
        downloadType: 'BATCH_ZIP',
        batchYear: participant.batchKey,
        registrationId: participant.memberId,
        cardCount: result.exportedCount,
        status: result.failedCards.length > 0 ? 'FAILED' : 'SUCCESS',
        details: `Downloaded participant bundle (${result.exportedCount} cards)${
          result.failedCards.length > 0 ? ` — Failed: ${result.failedCards.join(', ')}` : ''
        }`,
      });
      setCards(IdCardStore.getIdCards());
      setDownloadLogs(IdCardStore.getDownloadLogs());

      if (result.failedCards.length > 0) {
        showToast('error', `Exported ${result.exportedCount} cards, ${result.failedCards.length} failed.`);
      } else {
        showToast('success', `Downloaded ${result.exportedCount} cards in ${result.filename}`);
      }
    } catch (err: any) {
      console.error('[IdCardPortal] Bundle ZIP failed:', err);
      showToast('error', err?.message || 'Failed to create participant ZIP bundle.');
    } finally {
      setIsExporting(false);
      setExportProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const handleDownloadBatchZip = async (batch: BatchFolder) => {
    if (batch.totalParticipants === 0) {
      showToast('error', `No participants in ${batch.batchLabel}.`);
      return;
    }
    try {
      setIsExporting(true);
      setExportProgress({
        percent: 5,
        processed: 0,
        total: batch.totalParticipants,
        label: `Preparing ${batch.batchLabel} ZIP...`,
      });
      const result = await exportBatchZip(batch, (processed, total, percent) => {
        setExportProgress({
          percent,
          processed,
          total,
          label: `Archiving ${batch.batchLabel}: ${processed} / ${total} participants...`,
        });
      });
      triggerBlobDownload(result.blob, result.filename);

      for (const p of batch.participants) {
        IdCardStore.markCardGenerated(p.registrationId, { generatedBy: currentUserEmail });
      }
      IdCardStore.logDownload({
        userId: currentUserEmail,
        userName: currentUserEmail,
        userRole: currentUserRole,
        downloadType: 'BATCH_ZIP',
        batchYear: batch.batchKey,
        cardCount: result.exportedCount,
        status: result.failedCards.length > 0 ? 'FAILED' : 'SUCCESS',
        details: `Downloaded ${result.filename} (${result.exportedCount} cards)`,
      });
      setCards(IdCardStore.getIdCards());
      setDownloadLogs(IdCardStore.getDownloadLogs());

      if (result.failedCards.length > 0) {
        showToast('error', `Downloaded ZIP with ${result.failedCards.length} failed cards.`);
      } else {
        showToast('success', `Downloaded ${result.filename} (${result.exportedCount} cards)`);
      }
    } catch (err: any) {
      console.error('[IdCardPortal] Batch ZIP failed:', err);
      showToast('error', err?.message || 'Failed to export Batch ZIP.');
    } finally {
      setIsExporting(false);
      setExportProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const handleDownloadBatchA4Pdf = async (batch: BatchFolder) => {
    if (batch.totalParticipants === 0) {
      showToast('error', `No participants in ${batch.batchLabel}.`);
      return;
    }
    try {
      setIsExporting(true);
      setExportProgress({
        percent: 30,
        processed: 0,
        total: batch.totalParticipants,
        label: `Building A4 print deck for ${batch.batchLabel}...`,
      });
      const { pdfBlob, totalPages } = await generateBatchCombinedA4Pdf(
        batch.participants.map((p) => p.studentCard),
        batch.batchKey
      );
      const filename = `Batch_${batch.batchKey}_A4_PrintDeck.pdf`;
      triggerBlobDownload(pdfBlob, filename);

      for (const p of batch.participants) {
        IdCardStore.markCardGenerated(p.registrationId, { generatedBy: currentUserEmail });
      }
      IdCardStore.logDownload({
        userId: currentUserEmail,
        userName: currentUserEmail,
        userRole: currentUserRole,
        downloadType: 'BATCH_COMBINED_PDF',
        batchYear: batch.batchKey,
        cardCount: batch.totalParticipants,
        status: 'SUCCESS',
        details: `Generated A4 print deck (${totalPages} pages, ${batch.totalParticipants} student/alumni cards)`,
      });
      setCards(IdCardStore.getIdCards());
      setDownloadLogs(IdCardStore.getDownloadLogs());
      showToast('success', `A4 Print PDF ready (${totalPages} pages)`);
    } catch (err: any) {
      console.error('[IdCardPortal] A4 Print PDF failed:', err);
      showToast('error', err?.message || 'Failed to generate A4 Print PDF.');
    } finally {
      setIsExporting(false);
      setExportProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const handleDownloadCategoryZip = async (category: CategoryFolder) => {
    if (category.totalParticipants === 0) {
      showToast('error', `No participants in "${category.title}".`);
      return;
    }
    try {
      setIsExporting(true);
      setExportProgress({
        percent: 5,
        processed: 0,
        total: category.totalParticipants,
        label: `Preparing ${category.title} ZIP...`,
      });
      const result = await exportCategoryZip(category, (processed, total, percent) => {
        setExportProgress({
          percent,
          processed,
          total,
          label: `Archiving ${category.title}: ${processed} / ${total} participants...`,
        });
      });
      triggerBlobDownload(result.blob, result.filename);

      for (const b of category.batches) {
        for (const p of b.participants) {
          IdCardStore.markCardGenerated(p.registrationId, { generatedBy: currentUserEmail });
        }
      }
      IdCardStore.logDownload({
        userId: currentUserEmail,
        userName: currentUserEmail,
        userRole: currentUserRole,
        downloadType: 'ALL_CARDS_BULK_ZIP',
        batchYear: category.key,
        cardCount: result.exportedCount,
        status: result.failedCards.length > 0 ? 'FAILED' : 'SUCCESS',
        details: `Exported ${result.filename} (${result.exportedCount} cards across ${category.batches.length} batches)`,
      });
      setCards(IdCardStore.getIdCards());
      setDownloadLogs(IdCardStore.getDownloadLogs());

      if (result.failedCards.length > 0) {
        showToast('error', `Exported ${result.exportedCount} cards, ${result.failedCards.length} failed.`);
      } else {
        showToast('success', `Downloaded ${result.filename} (${result.exportedCount} cards)`);
      }
    } catch (err: any) {
      console.error('[IdCardPortal] Category ZIP failed:', err);
      showToast('error', err?.message || 'Failed to export Category ZIP.');
    } finally {
      setIsExporting(false);
      setExportProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const navigateRoot = () => {
    setSelectedCategoryKey(null);
    setSelectedBatchKey(null);
    setSelectedParticipantId(null);
  };

  const navigateToCategory = (key: IdCardCategoryKey) => {
    setSelectedCategoryKey(key);
    setSelectedBatchKey(null);
    setSelectedParticipantId(null);
  };

  const navigateToBatch = (categoryKey: IdCardCategoryKey, batchKey: string) => {
    setSelectedCategoryKey(categoryKey);
    setSelectedBatchKey(batchKey);
    setSelectedParticipantId(null);
  };

  const navigateToParticipant = (p: ParticipantFolder) => {
    setSelectedCategoryKey(p.categoryKey);
    setSelectedBatchKey(p.batchKey);
    setSelectedParticipantId(p.registrationId);
  };

  const categoryIcon = (key: IdCardCategoryKey) => {
    if (key === 'student_only') return <GraduationCap className="w-5 h-5 text-sky-600" />;
    if (key === 'alumni_only') return <UserCheck className="w-5 h-5 text-rose-600" />;
    return <Users className="w-5 h-5 text-emerald-600" />;
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900">
                ID Card Folder &amp; Export Manager
              </h2>
              <p className="text-xs text-slate-500">
                Organized by category, graduation batch, and individual participant folders (CR80 &amp; A4 Print)
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void syncFromDatabase(true)}
            disabled={isSyncing}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync from Supabase'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer transition-colors"
          >
            <History className="w-3.5 h-3.5" />
            <span>Export Logs ({downloadLogs.length})</span>
          </button>
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : toast.type === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-sky-50 border-sky-300 text-sky-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span>{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="cursor-pointer">
            <X className="w-4 h-4 opacity-60 hover:opacity-100" />
          </button>
        </div>
      )}

      {/* Database Error State */}
      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void syncFromDatabase(true)}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Bulk Export Progress Bar */}
      {isExporting && (
        <div className="bg-slate-900 text-white rounded-2xl p-4 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold">
            <span>{exportProgress.label}</span>
            <span className="font-mono text-emerald-400">{exportProgress.percent}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${exportProgress.percent}%` }}
            />
          </div>
        </div>
      )}

      {/* 4 Summary Metrics Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold uppercase text-slate-500 block">
            Eligible Registrants
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block">
            {hierarchy.metrics.totalParticipants}
          </span>
          <span className="text-[10px] text-slate-400">Paid &amp; Approved</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold uppercase text-slate-500 block">
            Total Cards (incl. Guardians)
          </span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block">
            {hierarchy.metrics.totalCards}
          </span>
          <span className="text-[10px] text-slate-400">Student + Alumni + Guardian</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold uppercase text-slate-500 block">
            Generated Cards
          </span>
          <span className="text-2xl font-black text-emerald-700 mt-1 block">
            {hierarchy.metrics.generatedCards}
          </span>
          <span className="text-[10px] text-emerald-600">Exported / Printed</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[11px] font-bold uppercase text-slate-500 block">
            Pending Cards
          </span>
          <span className="text-2xl font-black text-amber-700 mt-1 block">
            {hierarchy.metrics.pendingCards}
          </span>
          <span className="text-[10px] text-amber-600">Awaiting First Export</span>
        </div>
      </div>

      {/* Breadcrumb Navigation & Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <nav aria-label="Folder Breadcrumb" className="flex items-center gap-1.5 flex-wrap text-xs font-bold">
          <button
            type="button"
            onClick={navigateRoot}
            className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
              !activeCategory
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            All Categories
          </button>

          {activeCategory && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                onClick={() => navigateToCategory(activeCategory.key)}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  !activeBatch
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {activeCategory.title}
              </button>
            </>
          )}

          {activeBatch && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <button
                type="button"
                onClick={() => navigateToBatch(activeBatch.categoryKey, activeBatch.batchKey)}
                className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                  !activeParticipant
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {activeBatch.batchLabel}
              </button>
            </>
          )}

          {activeParticipant && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-mono">
                {activeParticipant.participantName} ({activeParticipant.memberId})
              </span>
            </>
          )}
        </nav>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <div className="relative flex-1 lg:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, Member ID, Card Serial (00450)..."
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-300 text-xs focus:border-emerald-500 focus:outline-hidden bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={serialSort}
            onChange={(e) => setSerialSort(e.target.value as any)}
            aria-label="Sort cards by serial"
            className="px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 bg-white focus:border-emerald-500 focus:outline-hidden"
          >
            <option value="default">Sort: Folder Default</option>
            <option value="serial_asc">Card Serial ↑ (00450→)</option>
            <option value="serial_desc">Card Serial ↓ (Latest)</option>
          </select>

          <button
            type="button"
            onClick={() => triggerCsvTextDownload(activeExportRows, 'PLSCF_ID_Cards_Serials')}
            disabled={activeExportRows.length === 0}
            className="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
            title="Export CSV preserving leading zeros"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() =>
              triggerExcelDownload(activeExportRows, 'PLSCF_ID_Cards_Serials', 'ID_Cards', [
                'cardSerialNo',
                'registrationId',
                'guardianSerials',
              ])
            }
            disabled={activeExportRows.length === 0}
            className="px-2.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
            title="Export Excel (.xls) preserving leading zeros"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Excel</span>
          </button>
        </div>
      </div>

      {/* Loading State */}
      {isLoading ? (
        <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center text-xs text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-emerald-600 mb-2" />
          Loading ID Card folders from Supabase...
        </div>
      ) : (searchQuery.trim() || serialSort !== 'default') && !selectedParticipantId ? (
        /* Search Results View */
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">
              Search Results ({searchResults.length})
            </h3>
          </div>

          {searchResults.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-slate-200">
              No participant or guardian folders matched &ldquo;{searchQuery}&rdquo;.
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100">
                {paginate(searchResults, participantPage, participantPageSize).map((p) => (
                  <div
                    key={p.registrationId}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-sm truncate">
                            {p.participantName}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-emerald-700">
                            {p.memberId}
                          </span>
                          {formatCardSerialNumber(p.studentCard.cardSerialNumber) && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 font-mono text-[10px] font-black text-amber-900">
                              Serial #{formatCardSerialNumber(p.studentCard.cardSerialNumber)}
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold">
                            {p.batchLabel}
                          </span>
                          {p.guardians.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                              +{p.guardians.length} Guardian
                            </span>
                          )}
                        </div>
                        {p.guardians.length > 0 && (
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            Guardians:{' '}
                            {p.guardians
                              .map((g) => `${g.guardian_name} (${resolveGuardianDisplayId(g)})`)
                              .join(', ')}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigateToParticipant(p)}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Open Folder</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          p.guardians.length > 0
                            ? void handleDownloadParticipantBundle(p)
                            : void handleDownloadStudentCard(p)
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{p.guardians.length > 0 ? 'Bundle ZIP' : 'Download'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <GlobalPagination
                currentPage={participantPage}
                pageSize={participantPageSize}
                totalRecords={searchResults.length}
                onPageChange={setParticipantPage}
                onPageSizeChange={(size) => {
                  setParticipantPageSize(size);
                  setParticipantPage(1);
                }}
              />
            </>
          )}
        </div>
      ) : activeParticipant ? (
        /* LEVEL 4: INDIVIDUAL PARTICIPANT FOLDER */
        <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-2xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedParticipantId(null)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Back to Batch"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {activeParticipant.participantName}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {activeParticipant.memberId} • {activeParticipant.batchLabel} •{' '}
                  {activeParticipant.totalCardsInFolder} card(s)
                </p>
              </div>
            </div>

            {activeParticipant.guardians.length > 0 && (
              <button
                type="button"
                onClick={() => void handleDownloadParticipantBundle(activeParticipant)}
                disabled={isExporting}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5 shadow-xs"
              >
                <Package className="w-4 h-4" />
                <span>
                  Download Student + Guardian Bundle ZIP ({activeParticipant.totalCardsInFolder})
                </span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Student / Alumni ID Card */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-black uppercase">
                    {activeParticipant.studentCard.category === 'current'
                      ? 'Student ID Card'
                      : 'Alumni ID Card'}
                  </span>
                  <h4 className="font-bold text-slate-900 text-sm mt-1.5">
                    {activeParticipant.participantName}
                  </h4>
                  <p className="text-xs font-mono text-emerald-700 font-bold">
                    ID: {activeParticipant.memberId}
                    {formatCardSerialNumber(activeParticipant.studentCard.cardSerialNumber) && (
                      <span className="ml-2 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px]">
                        Card Serial No: {formatCardSerialNumber(activeParticipant.studentCard.cardSerialNumber)}
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500">
                    QR Token: {activeParticipant.studentCard.qrToken}
                  </p>
                </div>

                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    activeParticipant.studentCard.cardStatus === 'GENERATED'
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {activeParticipant.studentCard.cardStatus}
                </span>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() =>
                    setPreviewState({
                      student: activeParticipant.studentCard,
                      guardian: null,
                      initialTab: 'student',
                    })
                  }
                  className="flex-1 py-2 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadStudentCard(activeParticipant)}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>
              </div>
            </div>

            {/* Associated Guardian Cards */}
            {activeParticipant.guardians.map((g) => {
              const gId = resolveGuardianDisplayId(g);
              const gRel = resolveGuardianRelation(g);
              const gPhone = resolveGuardianContact(g);
              return (
                <div
                  key={g.id}
                  className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase">
                        Guardian / Parents Pass • {gRel}
                      </span>
                      <h4 className="font-bold text-slate-900 text-sm mt-1.5">
                        {g.guardian_name}
                      </h4>
                      <p className="text-xs font-mono text-indigo-700 font-bold">
                        Guardian ID: {gId}
                        {formatCardSerialNumber(g.card_serial_number) && (
                          <span className="ml-2 px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-black text-[10px]">
                            Card Serial No: {formatCardSerialNumber(g.card_serial_number)}
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        Guardian Token: {g.qr_token || 'N/A'} {gPhone ? `• ${gPhone}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-indigo-200/70">
                    <button
                      type="button"
                      onClick={() =>
                        setPreviewState({
                          student: activeParticipant.studentCard,
                          guardian: g,
                          initialTab: 'parent',
                        })
                      }
                      className="flex-1 py-2 px-3 rounded-xl bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadGuardianCard(activeParticipant, g)}
                      className="flex-1 py-2 px-3 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : activeBatch ? (
        /* LEVEL 3: PARTICIPANT FOLDERS INSIDE A BATCH */
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedBatchKey(null)}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Back to Batches"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {activeCategory?.title} — {activeBatch.batchLabel}
                </h3>
                <p className="text-xs text-slate-500">
                  {activeBatch.totalParticipants} participants • {activeBatch.totalCards} cards ({activeBatch.generatedCount} generated, {activeBatch.pendingCount} pending)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDownloadBatchA4Pdf(activeBatch)}
                disabled={isExporting}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>A4 Print PDF</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadBatchZip(activeBatch)}
                disabled={isExporting}
                className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Batch ZIP</span>
              </button>
            </div>
          </div>

          {activeBatch.participants.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No participants in this batch.
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100">
                {paginate(activeBatch.participants, participantPage, participantPageSize).map((p) => (
                  <div
                    key={p.registrationId}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-slate-900 text-sm truncate">
                            {p.participantName}
                          </span>
                          <span className="font-mono text-xs text-emerald-700 font-bold">
                            {p.memberId}
                          </span>
                          {formatCardSerialNumber(p.studentCard.cardSerialNumber) && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-300 font-mono text-[10px] font-black text-amber-900">
                              Serial #{formatCardSerialNumber(p.studentCard.cardSerialNumber)}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              p.studentCard.cardStatus === 'GENERATED'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {p.studentCard.cardStatus === 'GENERATED' ? 'Generated' : 'Pending'}
                          </span>
                          {p.guardians.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-bold">
                              +{p.guardians.length} Guardian Card{p.guardians.length > 1 ? 's' : ''}
                            </span>
                          )}
                        </div>
                        {p.guardians.length > 0 && (
                          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                            Linked:{' '}
                            {p.guardians
                              .map((g) => `${g.guardian_name} (${resolveGuardianDisplayId(g)})`)
                              .join(', ')}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigateToParticipant(p)}
                        className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Open Folder</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          p.guardians.length > 0
                            ? void handleDownloadParticipantBundle(p)
                            : void handleDownloadStudentCard(p)
                        }
                        disabled={isExporting}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{p.guardians.length > 0 ? 'Bundle ZIP' : 'Download'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <GlobalPagination
                currentPage={participantPage}
                pageSize={participantPageSize}
                totalRecords={activeBatch.participants.length}
                onPageChange={setParticipantPage}
                onPageSizeChange={(size) => {
                  setParticipantPageSize(size);
                  setParticipantPage(1);
                }}
              />
            </>
          )}
        </div>
      ) : activeCategory ? (
        /* LEVEL 2: BATCH FOLDERS INSIDE SELECTED CATEGORY */
        <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={navigateRoot}
                className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                title="Back to Categories"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <div>
                <h3 className="text-base font-black text-slate-900">
                  {activeCategory.title} ({activeCategory.titleBn})
                </h3>
                <p className="text-xs text-slate-500">
                  {activeCategory.batches.length} batch folders • {activeCategory.totalParticipants} participants • {activeCategory.totalCards} total cards
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleDownloadCategoryZip(activeCategory)}
              disabled={isExporting || activeCategory.totalParticipants === 0}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              <span>Download Category ZIP</span>
            </button>
          </div>

          {activeCategory.batches.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400 bg-slate-50 rounded-xl border border-slate-200">
              No eligible registrants found in {activeCategory.title}.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {activeCategory.batches.map((b) => (
                <div
                  key={b.batchKey}
                  className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 hover:border-emerald-300 transition-colors space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <Folder className="w-6 h-6 text-amber-500 shrink-0" />
                      <div>
                        <h4 className="font-black text-slate-900 text-sm">{b.batchLabel}</h4>
                        <p className="text-[11px] text-slate-500">
                          {b.totalParticipants} participants • {b.totalCards} cards
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-[11px] font-bold">
                    <span className="text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {b.generatedCount} Generated
                    </span>
                    <span className="text-amber-700 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {b.pendingCount} Pending
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => navigateToBatch(activeCategory.key, b.batchKey)}
                      className="flex-1 py-1.5 px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center justify-center gap-1"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Open</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadBatchA4Pdf(b)}
                      disabled={isExporting}
                      className="py-1.5 px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                      title="A4 Print Deck PDF"
                    >
                      <Printer className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDownloadBatchZip(b)}
                      disabled={isExporting}
                      className="py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                      title="Download Batch ZIP"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>ZIP</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* LEVEL 1: THREE MUTUALLY EXCLUSIVE CATEGORY FOLDERS */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {hierarchy.categories.map((cat) => (
            <div
              key={cat.key}
              className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs hover:border-emerald-300 transition-colors flex flex-col justify-between space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    {categoryIcon(cat.key)}
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                    {cat.batches.length} Batches
                  </span>
                </div>

                <div>
                  <h3 className="text-base font-black text-slate-900">{cat.title}</h3>
                  <p className="text-xs font-bold text-emerald-700">{cat.titleBn}</p>
                  <p className="text-xs text-slate-500 mt-1">{cat.subtitle}</p>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 text-center bg-slate-50 p-3 rounded-xl border border-slate-100">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      People
                    </span>
                    <span className="text-sm font-black text-slate-900">
                      {cat.totalParticipants}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Cards
                    </span>
                    <span className="text-sm font-black text-indigo-700">{cat.totalCards}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block">
                      Pending
                    </span>
                    <span className="text-sm font-black text-amber-700">{cat.pendingCount}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => navigateToCategory(cat.key)}
                  className="flex-1 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Open Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadCategoryZip(cat)}
                  disabled={isExporting || cat.totalParticipants === 0}
                  className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
                  title={`Download ${cat.title} ZIP`}
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>ZIP</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Download History Modal */}
      {showHistoryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <History className="w-4 h-4 text-emerald-600" />
                <span>ID Card Export &amp; Download Logs</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto divide-y divide-slate-100 text-xs">
              {downloadLogs.length === 0 ? (
                <p className="py-8 text-center text-slate-400">No export logs recorded yet.</p>
              ) : (
                downloadLogs.slice(0, 50).map((log) => (
                  <div key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div>
                      <span className="font-bold text-slate-800 block">{log.details}</span>
                      <span className="text-[11px] text-slate-400 font-mono">
                        {log.downloadType} • {log.batchYear} • {log.cardCount} card(s)
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                        log.status === 'SUCCESS'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Official Card Preview Modal */}
      {previewState && (
        <React.Suspense fallback={null}>
          <IdCardPreviewModal
            student={previewState.student}
            guardian={previewState.guardian}
            initialTab={previewState.initialTab}
            currentUserName={currentUserEmail || 'Admin'}
            currentUserRole={currentUserRole}
            onClose={() => setPreviewState(null)}
          />
        </React.Suspense>
      )}
    </div>
  );
};
