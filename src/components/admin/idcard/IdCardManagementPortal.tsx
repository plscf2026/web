/**
 * Police Lines School & College, Faridpur - Grand Reunion 2027
 * Smart Year-wise ID Card Management & Unified PDF Export System
 *
 * Default View: Year-wise ID Card Export & Combined Category Single-PDF Builder
 * Secondary Tabs:
 *   - Advanced Management (Category -> Batch -> Participant Folder hierarchy, ZIP/CSV/Excel)
 *   - Export Settings (Custom Card Size, Print Sheet Layout, Smart Presets)
 *   - Export History (Supabase Audit Log)
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  Folder,
  FolderOpen,
  GraduationCap,
  History,
  Layers,
  Package,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { RegistrationRecord } from '../../../types';
import { StudentIdCardRecord } from '../../../types/idcard';
import {
  UnifiedCardCategory,
  UnifiedExportHistoryEntry,
  UnifiedExportPersistedConfig,
  UnifiedExportProgress,
  UnifiedExportSettings,
  UnifiedPdfExportResult,
} from '../../../types/unifiedIdCardExport';
import { IdCardStore } from '../../../services/idCardStore';
import {
  GuardianBookingRecord,
  resolveGuardianContact,
  resolveGuardianDisplayId,
  resolveGuardianRelation,
} from '../../../utils/guardianBookingsView';
import {
  BatchFolder,
  buildGuardianOfficialCardData,
  buildIdCardFolderHierarchy,
  buildStudentOfficialCardData,
  CategoryFolder,
  exportBatchZip,
  exportCategoryZip,
  exportParticipantBundleZip,
  filterParticipantFolders,
  IdCardCategoryKey,
  ParticipantFolder,
  sortParticipantFolders,
} from '../../../utils/idCardFolderSystem';
import {
  formatCardSerialNumber,
  triggerCsvTextDownload,
  triggerExcelDownload,
} from '../../../utils/cardSerial';
import {
  generateOfficialCardPdf,
  triggerBlobDownload,
} from '../../../utils/officialCardTemplates';
import { generateBatchCombinedA4Pdf } from '../../../utils/idCardGenerator';
import {
  BUILT_IN_EXPORT_PRESETS,
  buildUnifiedCardPool,
  buildUnifiedPdfFilename,
  canAccessIdCardExports,
  canManageGlobalIdCardSettings,
  computeExpectedPageCount,
  computeSerialRangeLabel,
  computeYearWiseSummaries,
  DEFAULT_UNIFIED_EXPORT_SETTINGS,
  formatCardSizeLabel,
  selectAndSortCardsForExport,
  validateCardsBeforeExport,
} from '../../../utils/unifiedIdCardExport';
import {
  fetchUnifiedExportConfig,
  fetchUnifiedExportHistory,
  fetchUnifiedIdCardDatabasePool,
  markUnifiedCardsGeneratedInDb,
  recordUnifiedExportHistory,
  saveUnifiedExportConfig,
} from '../../../services/unifiedIdCardExportService';
import { generateUnifiedIdCardsPdf } from '../../../services/unifiedIdCardPdfService';
import { GlobalPagination } from '../../common/GlobalPagination';
import { paginate } from '../../../utils/pagination';
import { UnifiedExportSettingsPanel } from './UnifiedExportSettingsPanel';
import { UnifiedExportValidationModal } from './UnifiedExportValidationModal';
import { UnifiedExportHistoryPanel } from './UnifiedExportHistoryPanel';
import { AllCardsDownloadHub } from './AllCardsDownloadHub';

const IdCardPreviewModal = React.lazy(() =>
  import('./IdCardPreviewModal').then((m) => ({ default: m.IdCardPreviewModal }))
);

type MainPortalTab = 'all_types' | 'year_wise' | 'advanced' | 'settings' | 'history';

interface IdCardManagementPortalProps {
  currentUserEmail?: string;
  currentUserRole?: string;
  isSuperAdmin?: boolean;
  registrations?: RegistrationRecord[];
}

export const IdCardManagementPortal: React.FC<IdCardManagementPortalProps> = ({
  currentUserEmail = '',
  currentUserRole = 'super_admin',
  isSuperAdmin = false,
  registrations: _passedRegistrations,
}) => {
  // Navigation Tab (All Card Types hub is the default view)
  const [activeTab, setActiveTab] = useState<MainPortalTab>('all_types');

  // Authoritative Supabase Database State (never reads export data from localStorage)
  const [dbRegistrations, setDbRegistrations] = useState<RegistrationRecord[]>([]);
  const [dbGuardians, setDbGuardians] = useState<GuardianBookingRecord[]>([]);
  const [dbIdCardRows, setDbIdCardRows] = useState<StudentIdCardRecord[]>([]);
  const [historyEntries, setHistoryEntries] = useState<UnifiedExportHistoryEntry[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Unified Export Builder Selection State
  const [selectedYearScope, setSelectedYearScope] = useState<'ALL' | number>(2027);
  const [selectedCategories, setSelectedCategories] = useState<UnifiedCardCategory[]>([
    'alumni',
    'current',
    'guardian',
  ]);

  // Export Settings & Presets State (Supabase backed)
  const [exportConfig, setExportConfig] = useState<UnifiedExportPersistedConfig>({
    activePresetId: BUILT_IN_EXPORT_PRESETS[0].id,
    lastUsedSettings: { ...DEFAULT_UNIFIED_EXPORT_SETTINGS },
    presets: [...BUILT_IN_EXPORT_PRESETS],
  });
  const [isSavingConfig, setIsSavingConfig] = useState<boolean>(false);

  // Pre-Export Validation & Background Unified PDF Generation State
  const [validationModalOpen, setValidationModalOpen] = useState<boolean>(false);
  const [modalYearScope, setModalYearScope] = useState<'ALL' | number>(2027);
  const [modalCategories, setModalCategories] = useState<UnifiedCardCategory[]>([
    'alumni',
    'current',
    'guardian',
  ]);
  const [isUnifiedExporting, setIsUnifiedExporting] = useState<boolean>(false);
  const [unifiedProgress, setUnifiedProgress] = useState<UnifiedExportProgress | null>(null);
  const [unifiedResult, setUnifiedResult] = useState<UnifiedPdfExportResult | null>(null);
  const unifiedAbortRef = useRef<AbortController | null>(null);

  // Legacy Folder Navigation State (Preserved inside Advanced Management tab)
  const [selectedCategoryKey, setSelectedCategoryKey] = useState<IdCardCategoryKey | null>(null);
  const [selectedBatchKey, setSelectedBatchKey] = useState<string | null>(null);
  const [selectedParticipantId, setSelectedParticipantId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [serialSort, setSerialSort] = useState<'default' | 'serial_asc' | 'serial_desc'>('default');
  const [participantPage, setParticipantPage] = useState<number>(1);
  const [participantPageSize, setParticipantPageSize] = useState<number>(10);
  const [previewState, setPreviewState] = useState<{
    student: StudentIdCardRecord;
    guardian?: GuardianBookingRecord | null;
    initialTab: 'student' | 'parent';
  } | null>(null);
  const [isAdvancedExporting, setIsAdvancedExporting] = useState<boolean>(false);
  const [advancedProgress, setAdvancedProgress] = useState<{
    percent: number;
    processed: number;
    total: number;
    label: string;
  }>({ percent: 0, processed: 0, total: 0, label: '' });

  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const canExport = canAccessIdCardExports(currentUserRole);
  const canEditGlobalSettings = isSuperAdmin || canManageGlobalIdCardSettings(currentUserRole);

  const showToast = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 5500);
  }, []);

  const refreshHistory = useCallback(async () => {
    setIsLoadingHistory(true);
    try {
      const res = await fetchUnifiedExportHistory(250);
      if (!res.error) {
        setHistoryEntries(res.entries);
      }
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

  const syncFromDatabase = useCallback(
    async (notify = false) => {
      if (!canExport) {
        setIsLoading(false);
        setLoadError('Access denied: Your role does not have ID Card management permissions.');
        return;
      }

      setIsSyncing(true);
      setLoadError(null);
      try {
        const [pool, cfgRes, histRes] = await Promise.all([
          fetchUnifiedIdCardDatabasePool(currentUserRole),
          fetchUnifiedExportConfig(),
          fetchUnifiedExportHistory(250),
        ]);

        if (pool.errors.length > 0 && pool.registrations.length === 0) {
          setLoadError(pool.errors.join(' | '));
        } else if (pool.errors.length > 0) {
          showToast('info', pool.errors[0]);
        }

        setDbRegistrations(pool.registrations);
        setDbGuardians(pool.guardians);
        setDbIdCardRows(pool.idCardStatusRows);
        setExportConfig(cfgRes.config);
        if (!histRes.error) {
          setHistoryEntries(histRes.entries);
        }

        // Keep year scope synced to a valid year present in DB if current default isn't present
        const yearsPresent = Array.from(
          new Set(pool.registrations.map((r) => Number(r.year || 2027)))
        ).sort((a, b) => b - a);
        if (yearsPresent.length > 0) {
          setSelectedYearScope((prev) =>
            prev === 'ALL' || yearsPresent.includes(prev) ? prev : yearsPresent[0]
          );
        }

        if (notify) {
          showToast(
            'success',
            `Synced ${pool.registrations.length} registrations & ${pool.guardians.length} guardian records from Supabase.`
          );
        }
      } catch (err: any) {
        const msg = err?.message || 'Database synchronization failed.';
        setLoadError(msg);
        if (notify) showToast('error', msg);
      } finally {
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [canExport, currentUserRole, showToast]
  );

  useEffect(() => {
    void syncFromDatabase(false);
    return () => {
      unifiedAbortRef.current?.abort();
    };
  }, [syncFromDatabase]);

  useEffect(() => {
    setParticipantPage(1);
  }, [searchQuery, selectedCategoryKey, selectedBatchKey]);

  // =========================================================================
  // UNIFIED POOL, METRICS & YEAR-WISE AGGREGATIONS
  // =========================================================================

  const unifiedPool = useMemo(
    () =>
      buildUnifiedCardPool({
        registrations: dbRegistrations,
        guardians: dbGuardians,
        idCardStatusRows: dbIdCardRows,
      }),
    [dbRegistrations, dbGuardians, dbIdCardRows]
  );

  const { metrics: globalMetrics, years: yearSummaries } = useMemo(
    () => computeYearWiseSummaries(unifiedPool),
    [unifiedPool]
  );

  const knownStudentIdsSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of unifiedPool) {
      if (c.cardCategory !== 'guardian') {
        set.add(c.registrationId.trim().toUpperCase());
      }
    }
    return set;
  }, [unifiedPool]);

  const builderSelectedCards = useMemo(
    () =>
      selectAndSortCardsForExport({
        allCards: unifiedPool,
        yearScope: selectedYearScope,
        categories: selectedCategories,
      }),
    [unifiedPool, selectedYearScope, selectedCategories]
  );

  const modalSelectedCards = useMemo(
    () =>
      selectAndSortCardsForExport({
        allCards: unifiedPool,
        yearScope: modalYearScope,
        categories: modalCategories,
      }),
    [unifiedPool, modalYearScope, modalCategories]
  );

  const modalValidation = useMemo(
    () => validateCardsBeforeExport(modalSelectedCards, knownStudentIdsSet),
    [modalSelectedCards, knownStudentIdsSet]
  );

  const activePreset = useMemo(
    () =>
      exportConfig.presets.find((p) => p.id === exportConfig.activePresetId) ||
      exportConfig.presets[0],
    [exportConfig]
  );

  // =========================================================================
  // UNIFIED EXPORT & PRESET HANDLERS
  // =========================================================================

  const toggleCategoryFilter = (cat: UnifiedCardCategory) => {
    setSelectedCategories((prev) => {
      if (prev.includes(cat)) {
        // Keep at least one category selected
        return prev.length > 1 ? prev.filter((c) => c !== cat) : prev;
      }
      return [...prev, cat];
    });
  };

  const handleSelectPreset = (presetId: string) => {
    const found = exportConfig.presets.find((p) => p.id === presetId);
    if (!found) return;
    const nextConfig: UnifiedExportPersistedConfig = {
      ...exportConfig,
      activePresetId: found.id,
      lastUsedSettings: { ...found.settings },
    };
    setExportConfig(nextConfig);
    if (canEditGlobalSettings) {
      void saveUnifiedExportConfig(nextConfig, currentUserRole, currentUserEmail);
    }
  };

  const handleUpdateSettings = (nextSettings: UnifiedExportSettings) => {
    setExportConfig((prev) => ({
      ...prev,
      lastUsedSettings: nextSettings,
    }));
  };

  const handleSaveGlobalConfig = async (nextConfig: UnifiedExportPersistedConfig) => {
    setIsSavingConfig(true);
    try {
      const res = await saveUnifiedExportConfig(nextConfig, currentUserRole, currentUserEmail);
      if (res.success) {
        setExportConfig(nextConfig);
        showToast('success', 'Export settings & presets saved to Supabase.');
      } else {
        showToast('error', res.error || 'Could not save settings.');
      }
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleResetDefaults = async () => {
    const resetConfig: UnifiedExportPersistedConfig = {
      activePresetId: BUILT_IN_EXPORT_PRESETS[0].id,
      lastUsedSettings: { ...DEFAULT_UNIFIED_EXPORT_SETTINGS },
      presets: [...BUILT_IN_EXPORT_PRESETS],
    };
    await handleSaveGlobalConfig(resetConfig);
  };

  const runUnifiedPdfExport = async (
    cardsToRender: typeof modalSelectedCards,
    yearScope: 'ALL' | number,
    categories: UnifiedCardCategory[]
  ) => {
    if (isUnifiedExporting || cardsToRender.length === 0) return;

    const controller = new AbortController();
    unifiedAbortRef.current = controller;
    setIsUnifiedExporting(true);
    setUnifiedResult(null);
    setUnifiedProgress({
      phase: 'preparing',
      message: `Preparing ${cardsToRender.length} card(s)...`,
      processed: 0,
      total: cardsToRender.length,
      percent: 2,
    });

    const yearLabel = yearScope === 'ALL' ? 'All Years' : String(yearScope);
    const catLabels: Record<UnifiedCardCategory, string> = {
      alumni: 'Alumni',
      current: 'Current Students',
      guardian: 'Guardians',
    };
    const categoryLabel =
      categories.length === 3
        ? 'Alumni + Current Students + Guardians'
        : categories.map((c) => catLabels[c]).join(' + ');

    const layoutLabel =
      exportConfig.lastUsedSettings.layoutMode === 'print_sheet'
        ? `${exportConfig.lastUsedSettings.paperSize} Print Sheet`
        : 'Individual Card Page';

    try {
      const res = await generateUnifiedIdCardsPdf({
        cards: cardsToRender,
        yearScope,
        categories,
        settings: exportConfig.lastUsedSettings,
        signal: controller.signal,
        triggerDownload: true,
        onProgress: (p) => setUnifiedProgress(p),
      });

      setUnifiedResult(res);

      if (res.cancelled) {
        showToast('info', 'Unified PDF export cancelled.');
        return;
      }

      if (res.success) {
        await Promise.allSettled([
          recordUnifiedExportHistory({
            exportedBy: currentUserEmail || 'Administrator',
            userRole: currentUserRole,
            selectedYears: yearLabel,
            selectedCategories: categoryLabel,
            cardCount: res.totalCardsExported,
            serialRange: res.serialRange,
            cardSizeLabel: formatCardSizeLabel(exportConfig.lastUsedSettings),
            pdfLayout: layoutLabel,
            presetName: activePreset?.name,
            status: 'SUCCESS',
          }),
          markUnifiedCardsGeneratedInDb(cardsToRender, currentUserEmail || 'Admin'),
        ]);
        await Promise.allSettled([syncFromDatabase(false), refreshHistory()]);
        showToast(
          'success',
          `Downloaded ${res.filename} (${res.totalCardsExported} cards, ${res.totalPages} pages, Serial ${res.serialRange}).`
        );
      } else {
        await recordUnifiedExportHistory({
          exportedBy: currentUserEmail || 'Administrator',
          userRole: currentUserRole,
          selectedYears: yearLabel,
          selectedCategories: categoryLabel,
          cardCount: cardsToRender.length,
          serialRange: computeSerialRangeLabel(cardsToRender),
          cardSizeLabel: formatCardSizeLabel(exportConfig.lastUsedSettings),
          pdfLayout: layoutLabel,
          presetName: activePreset?.name,
          status: 'FAILED',
          failureDetails: res.error || 'PDF generation failed',
        });
        void refreshHistory();
        showToast('error', res.error || 'Unified PDF export failed.');
      }
    } finally {
      unifiedAbortRef.current = null;
      setIsUnifiedExporting(false);
    }
  };

  const openUnifiedValidationModal = (
    yearScope: 'ALL' | number,
    categories: UnifiedCardCategory[],
    autoStartIfClean: boolean
  ) => {
    const cards = selectAndSortCardsForExport({
      allCards: unifiedPool,
      yearScope,
      categories,
    });
    if (cards.length === 0) {
      showToast('error', 'No eligible ID cards match the selected year and categories.');
      return;
    }

    setModalYearScope(yearScope);
    setModalCategories(categories);
    setUnifiedProgress(null);
    setUnifiedResult(null);
    setValidationModalOpen(true);

    if (autoStartIfClean) {
      const check = validateCardsBeforeExport(cards, knownStudentIdsSet);
      if (check.canExportCleanly) {
        void runUnifiedPdfExport(cards, yearScope, categories);
      }
    }
  };

  // =========================================================================
  // ADVANCED MANAGEMENT (Preserved Folder / Batch / Participant Hierarchy)
  // =========================================================================

  const folderSourceCards: StudentIdCardRecord[] = useMemo(() => {
    const statusMap = new Map<string, StudentIdCardRecord>();
    for (const s of dbIdCardRows) {
      if (s.registrationId) statusMap.set(s.registrationId.trim().toUpperCase(), s);
    }
    return unifiedPool
      .filter((u) => u.cardCategory !== 'guardian')
      .map((u) => {
        const existing = statusMap.get(u.registrationId.trim().toUpperCase());
        return (
          existing || {
            id: `IDC-${u.registrationId}`,
            registrationId: u.registrationId,
            eventYear: u.eventYear,
            studentName: u.participantName,
            batchYear: u.passingYear || (u.currentClass ? `Class_${u.currentClass}` : String(u.eventYear)),
            batchName: u.batchLabel,
            passingYear: u.passingYear,
            lastClassAttended: u.lastClassAttended,
            currentClass: u.currentClass,
            idNumber: u.registrationId,
            contactNumber: u.contactNumber,
            photoUrl: u.photoUrl,
            hasPhoto: u.hasPhoto,
            qrToken: u.qrToken,
            verificationUrl: u.verificationUrl,
            cardStatus: u.cardStatus,
            category: u.cardCategory === 'current' ? 'current' : 'former',
            reviewReason: u.reviewReason,
            gender: u.gender,
            cardSerialNumber: u.cardSerialNumeric,
            cardDimensions: '54x86mm',
            version: 1,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }
        );
      });
  }, [unifiedPool, dbIdCardRows]);

  const hierarchy = useMemo(
    () => buildIdCardFolderHierarchy(folderSourceCards, dbGuardians),
    [folderSourceCards, dbGuardians]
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
    const pool =
      searchQuery.trim() || serialSort !== 'default'
        ? searchResults
        : activeBatch
          ? activeBatch.participants
          : activeCategory
            ? activeCategory.batches.flatMap((b) => b.participants)
            : hierarchy.allParticipants;
    return sortParticipantFolders(pool, serialSort === 'default' ? 'serial_asc' : serialSort).map(
      (p) => ({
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
      })
    );
  }, [searchQuery, serialSort, searchResults, activeBatch, activeCategory, hierarchy.allParticipants]);

  const handleDownloadStudentCard = async (participant: ParticipantFolder) => {
    try {
      const cardData = await buildStudentOfficialCardData(participant.studentCard);
      const { pdfBlob } = await generateOfficialCardPdf(cardData);
      const safeId = participant.memberId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const prefix = participant.studentCard.category === 'current' ? 'Student' : 'Alumni';
      triggerBlobDownload(pdfBlob, `${prefix}_${safeId}.pdf`);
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
      void refreshHistory();
      showToast('success', `Downloaded card for ${participant.participantName}`);
    } catch (err: any) {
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
      triggerBlobDownload(pdfBlob, `Guardian_${gId.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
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
      void refreshHistory();
      showToast('success', `Downloaded Guardian card for ${guardian.guardian_name}`);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to generate Guardian card PDF.');
    }
  };

  const handleDownloadParticipantBundle = async (participant: ParticipantFolder) => {
    try {
      setIsAdvancedExporting(true);
      setAdvancedProgress({
        percent: 25,
        processed: 0,
        total: participant.totalCardsInFolder,
        label: `Packaging ${participant.participantName}'s cards...`,
      });
      const result = await exportParticipantBundleZip(participant);
      triggerBlobDownload(result.blob, result.filename);
      showToast('success', `Downloaded ${result.exportedCount} cards in ${result.filename}`);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to create participant ZIP bundle.');
    } finally {
      setIsAdvancedExporting(false);
      setAdvancedProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const handleDownloadBatchZip = async (batch: BatchFolder) => {
    if (batch.totalParticipants === 0) return;
    try {
      setIsAdvancedExporting(true);
      setAdvancedProgress({
        percent: 5,
        processed: 0,
        total: batch.totalParticipants,
        label: `Preparing ${batch.batchLabel} ZIP...`,
      });
      const result = await exportBatchZip(batch, (processed, total, percent) => {
        setAdvancedProgress({
          percent,
          processed,
          total,
          label: `Archiving ${batch.batchLabel}: ${processed} / ${total}...`,
        });
      });
      triggerBlobDownload(result.blob, result.filename);
      showToast('success', `Downloaded ${result.filename} (${result.exportedCount} cards)`);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to export Batch ZIP.');
    } finally {
      setIsAdvancedExporting(false);
      setAdvancedProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const handleDownloadBatchA4Pdf = async (batch: BatchFolder) => {
    if (batch.totalParticipants === 0) return;
    try {
      setIsAdvancedExporting(true);
      setAdvancedProgress({
        percent: 20,
        processed: 0,
        total: batch.totalParticipants,
        label: `Generating A4 Print Sheet for ${batch.batchLabel}...`,
      });
      const sortedStudents = sortParticipantFolders(batch.participants, 'serial_asc').map(
        (p) => p.studentCard
      );
      const { pdfBlob, totalPages } = await generateBatchCombinedA4Pdf(
        sortedStudents,
        batch.batchLabel
      );
      triggerBlobDownload(pdfBlob, `Batch_${batch.batchKey}_A4_Print.pdf`);
      showToast('success', `A4 Print PDF ready (${totalPages} pages)`);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to generate A4 Print PDF.');
    } finally {
      setIsAdvancedExporting(false);
      setAdvancedProgress({ percent: 0, processed: 0, total: 0, label: '' });
    }
  };

  const handleDownloadCategoryZip = async (category: CategoryFolder) => {
    if (category.totalParticipants === 0) return;
    try {
      setIsAdvancedExporting(true);
      setAdvancedProgress({
        percent: 5,
        processed: 0,
        total: category.totalParticipants,
        label: `Preparing ${category.title} ZIP...`,
      });
      const result = await exportCategoryZip(category, (processed, total, percent) => {
        setAdvancedProgress({
          percent,
          processed,
          total,
          label: `Archiving ${category.title}: ${processed} / ${total}...`,
        });
      });
      triggerBlobDownload(result.blob, result.filename);
      showToast('success', `Downloaded ${result.filename} (${result.exportedCount} cards)`);
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to export Category ZIP.');
    } finally {
      setIsAdvancedExporting(false);
      setAdvancedProgress({ percent: 0, processed: 0, total: 0, label: '' });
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

  const builderSerialRange = useMemo(
    () => computeSerialRangeLabel(builderSelectedCards),
    [builderSelectedCards]
  );
  const builderExpectedPages = useMemo(
    () => computeExpectedPageCount(builderSelectedCards.length, exportConfig.lastUsedSettings),
    [builderSelectedCards.length, exportConfig.lastUsedSettings]
  );

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-slate-900 text-emerald-400 shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black text-slate-900">
                Smart Year-wise ID Card &amp; Unified PDF Export
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-extrabold uppercase">
                Serial-Ordered Single PDF
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Download all Alumni, Current Student, and Guardian cards in one merged PDF sorted strictly by Card Serial No.
            </p>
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
        </div>
      </div>

      {/* Primary Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-2xs">
        {(
          [
            { id: 'all_types', label: 'All Card Types (7)', icon: Layers },
            { id: 'year_wise', label: 'Year-wise Export', icon: Calendar },
            { id: 'advanced', label: 'Advanced Management', icon: FolderOpen },
            { id: 'settings', label: 'Export Settings', icon: Settings2 },
            { id: 'history', label: `Export History (${historyEntries.length})`, icon: History },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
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

      {/* Database Error Banner */}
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

      {/* 5 Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-slate-500 block">
            Eligible Registrants
          </span>
          <span className="text-2xl font-black text-slate-900 mt-1 block tabular-nums">
            {globalMetrics.totalEligibleRegistrants}
          </span>
          <span className="text-[10px] text-slate-400">Paid &amp; Approved</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-slate-500 block">
            Total ID Cards
          </span>
          <span className="text-2xl font-black text-indigo-700 mt-1 block tabular-nums">
            {globalMetrics.totalIdCards}
          </span>
          <span className="text-[10px] text-slate-400">Alumni + Student + Guardian</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-slate-500 block">
            Generated Cards
          </span>
          <span className="text-2xl font-black text-emerald-700 mt-1 block tabular-nums">
            {globalMetrics.generatedCards}
          </span>
          <span className="text-[10px] text-emerald-600">Marked Generated</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-slate-500 block">
            Pending Cards
          </span>
          <span className="text-2xl font-black text-amber-700 mt-1 block tabular-nums">
            {globalMetrics.pendingCards}
          </span>
          <span className="text-[10px] text-amber-600">Awaiting Generation</span>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs">
          <span className="text-[10px] font-bold uppercase text-slate-500 block">
            Failed / Incomplete
          </span>
          <span className="text-2xl font-black text-rose-700 mt-1 block tabular-nums">
            {globalMetrics.failedOrIncompleteCards}
          </span>
          <span className="text-[10px] text-rose-600">Missing photo / serial / flagged</span>
        </div>
      </div>

      {/* Loading State */}
      {isLoading ? (
        <div className="bg-white rounded-2xl p-12 border border-slate-200 text-center text-xs text-slate-500">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-emerald-600 mb-2" />
          Loading authoritative ID card records from Supabase...
        </div>
      ) : activeTab === 'all_types' ? (
        <AllCardsDownloadHub
          studentCount={unifiedPool.filter((i) => i.cardCategory === 'current').length}
          alumniCount={unifiedPool.filter((i) => i.cardCategory === 'alumni').length}
          guardianCount={unifiedPool.filter((i) => i.cardCategory === 'guardian').length}
          onJumpToParticipantExport={(cat) => {
            setSelectedCategories([cat]);
            setActiveTab('year_wise');
          }}
          onNotify={showToast}
        />
      ) : activeTab === 'year_wise' ? (
        /* =============================================================== */
        /* TAB 1 (DEFAULT): YEAR-WISE ID CARD EXPORT & UNIFIED BUILDER     */
        /* =============================================================== */
        <div className="space-y-6">
          {/* YEAR-WISE ID CARD EXPORT */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-black text-slate-900">
                  YEAR-WISE ID CARD EXPORT
                </h3>
                <p className="text-xs text-slate-500">
                  One-click download of all Alumni, Current Student, and Guardian cards in one PDF sorted by Card Serial No.
                </p>
              </div>
              <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-3 py-1 rounded-full self-start sm:self-center">
                Preset: {activePreset?.name}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {yearSummaries.map((ys) => (
                <div
                  key={ys.year}
                  className="p-5 rounded-2xl border-2 border-slate-200 hover:border-emerald-500 transition-all bg-slate-50/40 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-2xl font-black text-slate-900 font-mono">
                        {ys.year}
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[10px] font-bold">
                        {ys.totalCards} Total Cards
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center bg-white p-3 rounded-xl border border-slate-200">
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Total
                        </span>
                        <span className="text-sm font-black text-slate-900 tabular-nums">
                          {ys.totalCards}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Generated
                        </span>
                        <span className="text-sm font-black text-emerald-700 tabular-nums">
                          {ys.generatedCards}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] uppercase font-bold text-slate-400 block">
                          Pending
                        </span>
                        <span className="text-sm font-black text-amber-700 tabular-nums">
                          {ys.pendingCards}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                      <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-800 font-semibold">
                        Alumni: {ys.alumniCards}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 font-semibold">
                        Students: {ys.currentStudentCards}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold">
                        Guardians: {ys.guardianCards}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-500 font-mono">
                      Serial Range:{' '}
                      <span className="font-bold text-slate-800">
                        {ys.minSerial && ys.maxSerial
                          ? `#${ys.minSerial} – #${ys.maxSerial}`
                          : 'Unassigned'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() =>
                        openUnifiedValidationModal(
                          ys.year,
                          ['alumni', 'current', 'guardian'],
                          true
                        )
                      }
                      className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download All Cards PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openUnifiedValidationModal(
                          ys.year,
                          ['alumni', 'current', 'guardian'],
                          false
                        )
                      }
                      className="py-2.5 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                      title="Validate & Preview before export"
                    >
                      <FileCheck2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}

              {/* ALL YEARS UNIFIED CARD */}
              <div className="p-5 rounded-2xl border-2 border-slate-900 bg-slate-900 text-white flex flex-col justify-between space-y-4 shadow-md">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xl font-black flex items-center gap-2">
                      <Layers className="w-5 h-5 text-emerald-400" />
                      <span>All Years</span>
                    </span>
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500 text-slate-950 text-[10px] font-black uppercase">
                      {globalMetrics.availableYears.length} Year(s)
                    </span>
                  </div>

                  <p className="text-xs text-slate-300">
                    Combine all eligible cards across every available year into one unified PDF sorted by Card Serial No.
                  </p>

                  <div className="grid grid-cols-3 gap-2 text-center bg-white/10 p-3 rounded-xl border border-white/10">
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">
                        Total
                      </span>
                      <span className="text-sm font-black text-white tabular-nums">
                        {globalMetrics.totalIdCards}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">
                        Generated
                      </span>
                      <span className="text-sm font-black text-emerald-300 tabular-nums">
                        {globalMetrics.generatedCards}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">
                        Pending
                      </span>
                      <span className="text-sm font-black text-amber-300 tabular-nums">
                        {globalMetrics.pendingCards}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    openUnifiedValidationModal(
                      'ALL',
                      ['alumni', 'current', 'guardian'],
                      false
                    )
                  }
                  disabled={globalMetrics.totalIdCards === 0}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 text-xs font-black cursor-pointer flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Export All Years (1 PDF)</span>
                </button>
              </div>
            </div>
          </div>

          {/* COMBINED CATEGORY & PRESET UNIFIED PDF BUILDER */}
          <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-emerald-600" />
                  <span>Custom Combined Export (Year + Categories + Preset)</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Combine any categories (Alumni, Current Students, Guardians) into one single PDF ordered strictly by Card Serial No.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="text-xs font-bold text-emerald-700 hover:underline cursor-pointer self-start sm:self-center"
              >
                Customize Card Size &amp; Layout →
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Step 1: Select Year */}
              <div className="space-y-2">
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  1. Select Year
                </label>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedYearScope('ALL')}
                    className={`px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                      selectedYearScope === 'ALL'
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    All Years
                  </button>
                  {globalMetrics.availableYears.map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => setSelectedYearScope(yr)}
                      className={`px-3 py-2 rounded-xl border text-xs font-bold font-mono cursor-pointer transition-colors ${
                        selectedYearScope === yr
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-400'
                      }`}
                    >
                      {yr}
                    </button>
                  ))}
                </div>
              </div>

              {/* Step 2: Select Categories */}
              <div className="space-y-2">
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  2. Select Categories (Combine Any)
                </label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'alumni', label: 'Alumni' },
                      { id: 'current', label: 'Current Students' },
                      { id: 'guardian', label: 'Guardians' },
                    ] as const
                  ).map((cat) => {
                    const checked = selectedCategories.includes(cat.id);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        onClick={() => toggleCategoryFilter(cat.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border-2 text-xs font-bold cursor-pointer transition-all ${
                          checked
                            ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center ${
                            checked ? 'bg-emerald-600 text-white' : 'border border-slate-300'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <span>{cat.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 3: Select Preset */}
              <div className="space-y-2">
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  3. Select Export Preset
                </label>
                <select
                  value={exportConfig.activePresetId}
                  onChange={(e) => handleSelectPreset(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
                >
                  {exportConfig.presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500">
                  {formatCardSizeLabel(exportConfig.lastUsedSettings)} •{' '}
                  {exportConfig.lastUsedSettings.layoutMode === 'print_sheet'
                    ? `${exportConfig.lastUsedSettings.paperSize} Print Sheet`
                    : 'Individual Card Page'}
                </p>
              </div>
            </div>

            {/* Live Selection Summary & Generate CTA */}
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <div>
                  <span className="text-slate-400 text-[10px] font-bold uppercase block">
                    Selected Cards
                  </span>
                  <span className="font-black text-slate-900 text-base tabular-nums">
                    {builderSelectedCards.length}
                  </span>
                </div>
                <div className="w-px h-8 bg-slate-200" />
                <div>
                  <span className="text-slate-400 text-[10px] font-bold uppercase block">
                    Global Serial Sequence
                  </span>
                  <span className="font-mono font-black text-amber-800">
                    {builderSerialRange}
                  </span>
                </div>
                <div className="w-px h-8 bg-slate-200" />
                <div>
                  <span className="text-slate-400 text-[10px] font-bold uppercase block">
                    Output File
                  </span>
                  <span className="font-mono text-slate-700 font-semibold">
                    {buildUnifiedPdfFilename({
                      yearScope: selectedYearScope,
                      categories: selectedCategories,
                    })}{' '}
                    ({builderExpectedPages}p)
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    openUnifiedValidationModal(
                      selectedYearScope,
                      selectedCategories,
                      false
                    )
                  }
                  disabled={builderSelectedCards.length === 0}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-slate-900 bg-white hover:bg-slate-100 disabled:opacity-40 text-slate-900 text-xs font-extrabold cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Preview &amp; Validate</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openUnifiedValidationModal(
                      selectedYearScope,
                      selectedCategories,
                      true
                    )
                  }
                  disabled={builderSelectedCards.length === 0}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-extrabold shadow-sm cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Generate One PDF</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'settings' ? (
        /* =============================================================== */
        /* TAB 3: EXPORT SETTINGS & PRESETS                                */
        /* =============================================================== */
        <UnifiedExportSettingsPanel
          config={exportConfig}
          canEditGlobalSettings={canEditGlobalSettings}
          isSaving={isSavingConfig}
          onSelectPreset={handleSelectPreset}
          onUpdateSettings={handleUpdateSettings}
          onSaveConfig={handleSaveGlobalConfig}
          onResetDefaults={handleResetDefaults}
        />
      ) : activeTab === 'history' ? (
        /* =============================================================== */
        /* TAB 4: EXPORT HISTORY                                           */
        /* =============================================================== */
        <UnifiedExportHistoryPanel
          entries={historyEntries}
          isLoading={isLoadingHistory}
          onRefresh={() => void refreshHistory()}
        />
      ) : (
        /* =============================================================== */
        /* TAB 2: ADVANCED MANAGEMENT (Preserved Folder / Batch Hierarchy) */
        /* =============================================================== */
        <div className="space-y-4">
          {isAdvancedExporting && (
            <div className="bg-slate-900 text-white rounded-2xl p-4 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>{advancedProgress.label}</span>
                <span className="font-mono text-emerald-400">{advancedProgress.percent}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-200"
                  style={{ width: `${advancedProgress.percent}%` }}
                />
              </div>
            </div>
          )}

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
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
            </div>
          </div>

          {(searchQuery.trim() || serialSort !== 'default') && !selectedParticipantId ? (
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
              <h3 className="text-sm font-black text-slate-900">
                Search Results ({searchResults.length})
              </h3>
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
                            </div>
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
            <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-2xs space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedParticipantId(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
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
                    disabled={isAdvancedExporting}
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
                <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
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
                    </p>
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

                {activeParticipant.guardians.map((g) => {
                  const gId = resolveGuardianDisplayId(g);
                  const gRel = resolveGuardianRelation(g);
                  const gPhone = resolveGuardianContact(g);
                  return (
                    <div
                      key={g.id}
                      className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-3"
                    >
                      <div>
                        <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase">
                          Guardian / Parents Pass • {gRel}
                        </span>
                        <h4 className="font-bold text-slate-900 text-sm mt-1.5">
                          {g.guardian_name}
                        </h4>
                        <p className="text-xs font-mono text-indigo-700 font-bold">
                          Guardian ID: {gId} {gPhone ? `• ${gPhone}` : ''}
                        </p>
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
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedBatchKey(null)}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div>
                    <h3 className="text-base font-black text-slate-900">
                      {activeCategory?.title} — {activeBatch.batchLabel}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {activeBatch.totalParticipants} participants • {activeBatch.totalCards} cards
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadBatchA4Pdf(activeBatch)}
                    disabled={isAdvancedExporting}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold cursor-pointer flex items-center gap-1.5"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>A4 Print PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadBatchZip(activeBatch)}
                    disabled={isAdvancedExporting}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download Batch ZIP</span>
                  </button>
                </div>
              </div>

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
                        </div>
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
                totalRecords={activeBatch.participants.length}
                onPageChange={setParticipantPage}
                onPageSizeChange={(size) => {
                  setParticipantPageSize(size);
                  setParticipantPage(1);
                }}
              />
            </div>
          ) : activeCategory ? (
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={navigateRoot}
                    className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <div>
                    <h3 className="text-base font-black text-slate-900">
                      {activeCategory.title} ({activeCategory.titleBn})
                    </h3>
                    <p className="text-xs text-slate-500">
                      {activeCategory.batches.length} batch folders • {activeCategory.totalParticipants} participants
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownloadCategoryZip(activeCategory)}
                  disabled={isAdvancedExporting || activeCategory.totalParticipants === 0}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Category ZIP</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {activeCategory.batches.map((b) => (
                  <div
                    key={b.batchKey}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 hover:border-emerald-300 transition-colors space-y-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <Folder className="w-6 h-6 text-amber-500 shrink-0" />
                      <div>
                        <h4 className="font-black text-slate-900 text-sm">{b.batchLabel}</h4>
                        <p className="text-[11px] text-slate-500">
                          {b.totalParticipants} participants • {b.totalCards} cards
                        </p>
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
                        disabled={isAdvancedExporting}
                        className="py-1.5 px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                        title="A4 Print Deck PDF"
                      >
                        <Printer className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownloadBatchZip(b)}
                        disabled={isAdvancedExporting}
                        className="py-1.5 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>ZIP</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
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
                      disabled={isAdvancedExporting || cat.totalParticipants === 0}
                      className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer flex items-center justify-center gap-1.5"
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
      )}

      {/* Pre-Export Validation & Background Unified PDF Progress Modal */}
      <UnifiedExportValidationModal
        isOpen={validationModalOpen}
        title={
          modalYearScope === 'ALL'
            ? 'All Years Unified ID Card Export'
            : `${modalYearScope} Unified ID Card Export`
        }
        selectedCards={modalSelectedCards}
        validation={modalValidation}
        settings={exportConfig.lastUsedSettings}
        isExporting={isUnifiedExporting}
        progress={unifiedProgress}
        exportResult={unifiedResult}
        onClose={() => {
          if (!isUnifiedExporting) setValidationModalOpen(false);
        }}
        onCancelExport={() => unifiedAbortRef.current?.abort()}
        onStartExport={(excludeProblematic) => {
          const filtered = excludeProblematic
            ? modalSelectedCards.filter(
                (c) => !modalValidation.problematicCardKeys.has(c.uniqueKey)
              )
            : modalSelectedCards;
          void runUnifiedPdfExport(filtered, modalYearScope, modalCategories);
        }}
        onTriggerReadyDownload={() => {
          if (unifiedResult?.blob) {
            triggerBlobDownload(unifiedResult.blob, unifiedResult.filename);
          }
        }}
      />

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
