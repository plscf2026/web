import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FolderKanban,
  Globe,
  HardDrive,
  HelpCircle,
  History,
  Inbox,
  Layers,
  LayoutDashboard,
  MessageSquareWarning,
  Monitor,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Smartphone,
  Tablet,
  Trash2,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { AdminAccount, Language } from '../../../types';
import {
  DEFAULT_SOUVENIR_FEATURE_FLAGS,
  DEFAULT_SOUVENIR_MEDIA_POLICY,
  DEFAULT_SOUVENIR_READER_SETTINGS,
  SouvenirAuditLog,
  SouvenirCategory,
  SouvenirChapterModel,
  SouvenirDashboardStats,
  SouvenirEdition,
  SouvenirFeatureFlags,
  SouvenirMediaPolicy,
  SouvenirNotificationItem,
  SouvenirPageModel,
  SouvenirReaderSettings,
  SouvenirStaffActivityItem,
  SouvenirStorageAudit,
  SouvenirSubmission,
  SouvenirWaitingQueueItem,
} from '../../../types/souvenir';
import { AdminListFilters, SouvenirService } from '../../../services/souvenirService';
import { formatBytes, formatDhakaDateTime } from '../../../utils/souvenirMedia';
import { SouvenirSubmissionModal } from './SouvenirSubmissionModal';
import { SouvenirLayoutManager } from './SouvenirLayoutManager';
import { SouvenirStaffManagementPanel } from './SouvenirStaffManagementPanel';
import { SouvenirMagazinePagePreview } from '../../souvenir/SouvenirMagazinePagePreview';
import {
  buildExcelSpreadsheetBlob,
  buildStorageReportCsv,
  buildSubmissionsCsvBlob,
  generatePrintReadySouvenirPdf,
  triggerBlobDownload,
} from './souvenirExport';

type PortalSection =
  | 'dashboard'
  | 'waiting_queue'
  | 'pending'
  | 'all'
  | 'approved'
  | 'published'
  | 'rejected'
  | 'correction'
  | 'recycle_bin'
  | 'layout'
  | 'preview'
  | 'staff_management'
  | 'staff_activity'
  | 'storage'
  | 'reports'
  | 'settings'
  | 'audit';

interface SouvenirManagementPortalProps {
  language: Language;
  adminAccount: AdminAccount;
}

export const SouvenirManagementPortal: React.FC<SouvenirManagementPortalProps> = ({
  language,
  adminAccount,
}) => {
  // Primary language Bangla inside Super Admin Souvenir console per specification, toggleable to English
  const [uiLang, setUiLang] = useState<'bn' | 'en'>(language === 'en' ? 'en' : 'bn');
  const isBn = uiLang === 'bn';

  const [simpleMode, setSimpleMode] = useState<boolean>(true);
  const [section, setSection] = useState<PortalSection>('dashboard');
  const [showTour, setShowTour] = useState<boolean>(false);
  const [tourStep, setTourStep] = useState<number>(0);

  const [stats, setStats] = useState<SouvenirDashboardStats | null>(null);
  const [categories, setCategories] = useState<SouvenirCategory[]>([]);
  const [pages, setPages] = useState<SouvenirPageModel[]>([]);
  const [edition, setEdition] = useState<SouvenirEdition | null>(null);
  const [flags, setFlags] = useState<SouvenirFeatureFlags>(DEFAULT_SOUVENIR_FEATURE_FLAGS);
  const [mediaPolicy, setMediaPolicy] = useState<SouvenirMediaPolicy>(DEFAULT_SOUVENIR_MEDIA_POLICY);
  const [readerSettings, setReaderSettings] = useState<SouvenirReaderSettings>(
    DEFAULT_SOUVENIR_READER_SETTINGS
  );
  const [savingReaderSettings, setSavingReaderSettings] = useState(false);

  // List & Filtering state (server-side paginated for 20,000+ rows)
  const [rows, setRows] = useState<SouvenirSubmission[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [filters, setFilters] = useState<AdminListFilters>({ page: 1, pageSize: 25, sortBy: 'created_desc' });
  const [loadingList, setLoadingList] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkCategory, setBulkCategory] = useState('');
  const [bulkPageId, setBulkPageId] = useState('');
  const [bulkStaffId, setBulkStaffId] = useState('');
  const [bulkDeadline, setBulkDeadline] = useState('');

  // Staff Directory Quick List, Waiting Queue, Staff Activity, & Global Notifications
  const [staffOptions, setStaffOptions] = useState<Array<{ id: string; staffCode: string; fullName: string; classification: string }>>([]);
  const [waitingItems, setWaitingItems] = useState<SouvenirWaitingQueueItem[]>([]);
  const [waitingSelected, setWaitingSelected] = useState<string[]>([]);
  const [waitingTargetPageId, setWaitingTargetPageId] = useState('');
  const [staffActivityRows, setStaffActivityRows] = useState<SouvenirStaffActivityItem[]>([]);
  const [actFilterStaffId, setActFilterStaffId] = useState('');
  const [actFilterAction, setActFilterAction] = useState('');
  const [actFilterClass, setActFilterClass] = useState('');
  const [actSearch, setActSearch] = useState('');
  const [notifications, setNotifications] = useState<SouvenirNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifBell, setShowNotifBell] = useState(false);

  // Modal & Secondary data state
  const [activeSubId, setActiveSubId] = useState<string | null>(null);
  const [storageAudit, setStorageAudit] = useState<SouvenirStorageAudit | null>(null);
  const [auditLogs, setAuditLogs] = useState<SouvenirAuditLog[]>([]);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [previewSpreadMode, setPreviewSpreadMode] = useState<'single' | 'spread'>('spread');
  const [previewLang, setPreviewLang] = useState<'bn' | 'en'>(uiLang);
  const [previewPageFilter, setPreviewPageFilter] = useState<string>('all');
  const [previewChapters, setPreviewChapters] = useState<SouvenirChapterModel[]>([]);
  const [previewItemsByPage, setPreviewItemsByPage] = useState<Map<string, SouvenirSubmission[]>>(new Map());
  const [previewAssignByPage, setPreviewAssignByPage] = useState<Map<string, Array<{ submission: SouvenirSubmission; assignment: any }>>>(new Map());
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const [savingAccessToggle, setSavingAccessToggle] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Category CRUD state
  const [newCatSlug, setNewCatSlug] = useState('');
  const [newCatBn, setNewCatBn] = useState('');
  const [newCatEn, setNewCatEn] = useState('');

  const adminName = adminAccount.fullName || adminAccount.username || 'Super Admin';

  const loadBootstrapData = async () => {
    try {
      const [s, cats, layoutWs, sett, rpMeta, notifRes] = await Promise.all([
        SouvenirService.adminGetDashboardStats(),
        SouvenirService.adminFetchCategories(),
        SouvenirService.adminFetchLayoutWorkspace(),
        SouvenirService.adminFetchSettings(),
        SouvenirService.adminListRolesAndPermissions().catch(() => ({ staffList: [] })),
        SouvenirService.listNotifications(35).catch(() => ({ unreadCount: 0, items: [] })),
      ]);
      setStats(s);
      setCategories(cats);
      setPages(layoutWs.pages);
      setEdition(layoutWs.edition);
      setFlags(sett.featureFlags);
      setMediaPolicy(sett.mediaPolicy);
      if (sett.readerSettings) setReaderSettings(sett.readerSettings);
      setStaffOptions((rpMeta as any).staffList || []);
      setNotifications((notifRes as any).items || []);
      setUnreadCount(Number((notifRes as any).unreadCount || 0));

      const map = new Map<string, SouvenirSubmission[]>();
      const assignMap = new Map<string, Array<{ submission: SouvenirSubmission; assignment: any }>>();
      for (const item of layoutWs.items) {
        const list = map.get(item.pageId) || [];
        list.push(item.submission);
        map.set(item.pageId, list);
        const aList = assignMap.get(item.pageId) || [];
        aList.push({ submission: item.submission, assignment: item });
        assignMap.set(item.pageId, aList);
      }
      setPreviewChapters(layoutWs.chapters || []);
      setPreviewItemsByPage(map);
      setPreviewAssignByPage(assignMap);
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Could not load souvenir overview' });
    }
  };

  const loadSubmissionsList = async (customFilters?: AdminListFilters) => {
    setLoadingList(true);
    try {
      const f = customFilters || filters;
      const res = await SouvenirService.adminListSubmissions(f);
      setRows(res.rows);
      setTotalRows(res.total);
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Search failed' });
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    loadBootstrapData();
    loadSubmissionsList({ page: 1, pageSize: 25, sortBy: 'created_desc' });
    const unsub = SouvenirService.subscribeToSouvenirRealtime('super-admin-portal', () => {
      void loadBootstrapData();
      if (section === 'waiting_queue') {
        void SouvenirService.adminListWaitingQueue(1, 50).then((r) => setWaitingItems(r.items));
      } else if (['pending', 'all', 'approved', 'published', 'rejected', 'correction', 'recycle_bin'].includes(section)) {
        void loadSubmissionsList();
      }
    });
    return unsub;
  }, []);

  const loadWaitingQueue = async () => {
    const res = await SouvenirService.adminListWaitingQueue(1, 100);
    setWaitingItems(res.items || []);
  };

  const loadStaffActivity = async () => {
    const res = await SouvenirService.adminListStaffActivity({
      staffId: actFilterStaffId || null,
      classification: actFilterClass || null,
      action: actFilterAction || null,
      search: actSearch.trim() || null,
      page: 1,
      pageSize: 60,
    });
    setStaffActivityRows(res.items || []);
  };

  const switchSection = async (next: PortalSection, presetFilters?: Partial<AdminListFilters>) => {
    setSection(next);
    setSelectedIds([]);
    const base: AdminListFilters = { page: 1, pageSize: 25, sortBy: 'created_desc', ...(presetFilters || {}) };
    if (next === 'pending') base.moderationStatus = 'pending';
    if (next === 'approved') base.moderationStatus = 'approved';
    if (next === 'published') {
      base.moderationStatus = 'approved';
      base.publicationStatus = 'published';
    }
    if (next === 'rejected') {
      base.moderationStatus = 'rejected';
    }
    if (next === 'correction') base.moderationStatus = 'correction_requested';
    if (next === 'recycle_bin') {
      base.includeDeleted = true;
    }

    if (['pending', 'all', 'approved', 'published', 'rejected', 'correction', 'recycle_bin'].includes(next)) {
      setFilters(base);
      await loadSubmissionsList(base);
    } else if (next === 'waiting_queue') {
      await loadWaitingQueue();
    } else if (next === 'staff_activity') {
      await loadStaffActivity();
    } else if (next === 'storage') {
      const audit = await SouvenirService.adminComputeStorageAudit();
      setStorageAudit(audit);
    } else if (next === 'audit') {
      const logs = await SouvenirService.adminFetchAuditLogs(120);
      setAuditLogs(logs);
    } else if (next === 'preview' || next === 'layout') {
      await loadBootstrapData();
    }
  };

  const navItems: Array<{ id: PortalSection; labelBn: string; labelEn: string; icon: any; badge?: number }> = [
    { id: 'dashboard', labelBn: 'ড্যাশবোর্ড', labelEn: 'Dashboard', icon: LayoutDashboard },
    { id: 'waiting_queue', labelBn: 'প্রকাশনার অপেক্ষায়', labelEn: 'Waiting Queue', icon: Clock, badge: stats?.waitingForPublication },
    { id: 'pending', labelBn: 'নতুন জমা', labelEn: 'New Pending', icon: Inbox, badge: stats?.pendingSubmissions },
    { id: 'all', labelBn: 'সকল স্মরণিকা', labelEn: 'All Submissions', icon: Layers, badge: stats?.totalSubmissions },
    { id: 'approved', labelBn: 'অনুমোদিত', labelEn: 'Approved', icon: CheckCircle2, badge: stats?.approvedSubmissions },
    { id: 'published', labelBn: 'প্রকাশিত', labelEn: 'Published', icon: Globe, badge: stats?.publishedSubmissions },
    { id: 'rejected', labelBn: 'বাতিলকৃত', labelEn: 'Rejected', icon: XCircle, badge: stats?.rejectedSubmissions },
    { id: 'correction', labelBn: 'সংশোধন প্রয়োজন', labelEn: 'Corrections', icon: MessageSquareWarning, badge: stats?.correctionRequested },
    { id: 'recycle_bin', labelBn: 'রিসাইকেল বিন', labelEn: 'Recycle Bin', icon: Trash2, badge: stats?.deletedSubmissions },
    { id: 'layout', labelBn: 'পেজ সাজান', labelEn: 'Page & Layout', icon: FolderKanban },
    { id: 'preview', labelBn: 'প্রিভিউ', labelEn: 'Preview', icon: Eye },
    { id: 'staff_management', labelBn: 'স্মরণিকা কর্মী ব্যবস্থাপনা', labelEn: 'Souvenir Staff', icon: Users, badge: stats?.totalStaffAccounts },
    { id: 'staff_activity', labelBn: 'কর্মী কার্যক্রম', labelEn: 'Staff Activity', icon: Activity },
    { id: 'storage', labelBn: 'স্টোরেজ', labelEn: 'Storage', icon: HardDrive },
    { id: 'reports', labelBn: 'রিপোর্ট', labelEn: 'Reports & Export', icon: FileSpreadsheet },
    { id: 'settings', labelBn: 'সেটিংস', labelEn: 'Settings', icon: Settings },
    { id: 'audit', labelBn: 'অডিট ইতিহাস', labelEn: 'Audit History', icon: History },
  ];

  const handleBulkRun = async (
    action: 'approve_publish' | 'approve_draft' | 'reject' | 'archive' | 'soft_delete' | 'restore' | 'change_category' | 'assign_page'
  ) => {
    if (!selectedIds.length) return;
    const confirmed = window.confirm(
      isBn
        ? `আপনি নির্বাচিত ${selectedIds.length}টি স্মরণিকার উপর "${action}" প্রয়োগ করতে যাচ্ছেন। নিশ্চিত?`
        : `Apply "${action}" to ${selectedIds.length} selected submissions?`
    );
    if (!confirmed) return;

    try {
      const res = await SouvenirService.adminBulkAction(selectedIds, action, {
        categoryId: bulkCategory || undefined,
        pageId: bulkPageId || undefined,
        reason: action === 'reject' ? 'Bulk moderated by Super Admin' : '',
        adminName,
      });
      setBanner({
        type: 'ok',
        msg: isBn
          ? `${res.processed}টি স্মরণিকা সফলভাবে আপডেট হয়েছে।`
          : `Processed ${res.processed} submissions cleanly.`,
      });
      setSelectedIds([]);
      await Promise.all([loadBootstrapData(), loadSubmissionsList()]);
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Bulk action failed' });
    }
  };

  const handlePermanentDeleteSubmissions = async (ids: string[], itemTitle?: string) => {
    if (!ids.length) return;
    const label =
      ids.length === 1 && itemTitle
        ? `"${itemTitle}"`
        : isBn
          ? `${ids.length}টি স্মরণিকা`
          : `${ids.length} selected submission(s)`;
    const promptMsg = isBn
      ? `⚠️ ${label} স্থায়ীভাবে মুছে ফেলতে চান? এটি আর পুনরুদ্ধার করা যাবে না এবং সংযুক্ত ফাইলও মুছে যাবে।\n\nবাধ্যতামূলক কারণ লিখুন:`
      : `⚠️ PERMANENTLY DELETE ${label}? This cannot be undone and removes attached files.\n\nEnter mandatory deletion reason:`;
    const defaultReason = section === 'rejected' ? 'Rejected entry cleanup' : '';
    const reason = window.prompt(promptMsg, defaultReason);
    if (reason === null) return;
    const cleanReason = reason.trim();
    if (!cleanReason) {
      setBanner({
        type: 'err',
        msg: isBn ? 'স্থায়ীভাবে মুছে ফেলার জন্য কারণ লেখা বাধ্যতামূলক।' : 'Permanent deletion reason is required.',
      });
      return;
    }

    try {
      const res = await SouvenirService.adminBulkPermanentDelete(ids, cleanReason, adminName);
      if (res.errors.length) {
        setBanner({ type: 'err', msg: res.errors[0] });
      } else {
        setBanner({
          type: 'ok',
          msg: isBn
            ? `${res.deleted}টি স্মরণিকা স্থায়ীভাবে মুছে ফেলা হয়েছে।`
            : `Permanently deleted ${res.deleted} submission(s).`,
        });
      }
      setSelectedIds((prev) => prev.filter((x) => !ids.includes(x)));
      await Promise.all([loadBootstrapData(), loadSubmissionsList()]);
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Permanent deletion failed' });
    }
  };

  const handleExport = async (kind: 'filtered_csv' | 'all_csv' | 'excel' | 'batch_report' | 'category_report' | 'pdf_book' | 'storage_csv') => {
    setBusyExport(kind);
    try {
      if (kind === 'pdf_book') {
        await loadBootstrapData();
        const pdfBlob = await generatePrintReadySouvenirPdf({
          edition,
          pages,
          itemsByPage: previewItemsByPage,
          categories,
        });
        const fname = `PLSCF-Souvenir-Book-v${edition?.versionNumber || 1}.pdf`;
        triggerBlobDownload(pdfBlob, fname);
        await SouvenirService.adminRecordExportArtifact({
          blob: pdfBlob,
          fileName: fname,
          mimeType: 'application/pdf',
          jobType: 'export_pdf',
          adminName,
        });
        setBanner({ type: 'ok', msg: isBn ? 'প্রিন্ট-রেডি PDF স্মরণিকা তৈরি ও ডাউনলোড হয়েছে!' : 'Print-ready PDF exported!' });
        return;
      }

      if (kind === 'storage_csv') {
        const audit = storageAudit || (await SouvenirService.adminComputeStorageAudit());
        const blob = buildStorageReportCsv(audit);
        const fname = `souvenir-storage-report.csv`;
        triggerBlobDownload(blob, fname);
        await SouvenirService.adminRecordExportArtifact({
          blob,
          fileName: fname,
          mimeType: 'text/csv',
          jobType: 'export_csv',
          adminName,
        });
        return;
      }

      const fetchRes =
        kind === 'filtered_csv'
          ? await SouvenirService.adminListSubmissions({ ...filters, page: 1, pageSize: 200 })
          : await SouvenirService.adminListSubmissions({ page: 1, pageSize: 200 });

      if (kind === 'filtered_csv' || kind === 'all_csv') {
        const blob = buildSubmissionsCsvBlob(fetchRes.rows, categories);
        const fname = `souvenir-submissions-${kind}.csv`;
        triggerBlobDownload(blob, fname);
        await SouvenirService.adminRecordExportArtifact({
          blob,
          fileName: fname,
          mimeType: 'text/csv',
          jobType: 'export_csv',
          adminName,
        });
      } else if (kind === 'excel') {
        const blob = buildExcelSpreadsheetBlob(
          'PLSC 65 Years Souvenir Contributors',
          ['Tracking ID', 'Title', 'Contributor', 'Type', 'Batch', 'Mobile', 'Status', 'Published'],
          fetchRes.rows.map((r) => [
            r.trackingId,
            r.title,
            r.contributorName,
            r.contributorType,
            r.sscBatch,
            r.mobileNumber || '',
            r.moderationStatus,
            r.publicationStatus,
          ])
        );
        const fname = 'souvenir-submissions-excel.xls';
        triggerBlobDownload(blob, fname);
        await SouvenirService.adminRecordExportArtifact({
          blob,
          fileName: fname,
          mimeType: 'application/vnd.ms-excel',
          jobType: 'export_xlsx',
          adminName,
        });
      } else if (kind === 'batch_report') {
        const byBatch = new Map<string, number>();
        for (const r of fetchRes.rows) {
          const k = r.sscBatch || 'Unspecified';
          byBatch.set(k, (byBatch.get(k) || 0) + 1);
        }
        const blob = buildExcelSpreadsheetBlob(
          'Batch-wise Souvenir Summary',
          ['SSC Batch / Year', 'Submissions'],
          Array.from(byBatch.entries()).sort((a, b) => a[0].localeCompare(b[0]))
        );
        triggerBlobDownload(blob, 'souvenir-batch-report.xls');
      } else if (kind === 'category_report') {
        const catMap = new Map(categories.map((c) => [c.id, `${c.nameBn} (${c.nameEn})`]));
        const byCat = new Map<string, number>();
        for (const r of fetchRes.rows) {
          const label = catMap.get(r.categoryId) || r.categoryId;
          byCat.set(label, (byCat.get(label) || 0) + 1);
        }
        const blob = buildExcelSpreadsheetBlob(
          'Category-wise Souvenir Summary',
          ['Category', 'Submissions'],
          Array.from(byCat.entries())
        );
        triggerBlobDownload(blob, 'souvenir-category-report.xls');
      }
      setBanner({ type: 'ok', msg: isBn ? 'রিপোর্ট ডাউনলোড সম্পন্ন হয়েছে।' : 'Report downloaded cleanly.' });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Export failed' });
    } finally {
      setBusyExport(null);
    }
  };

  const totalPagesCount = Math.max(1, Math.ceil(totalRows / (filters.pageSize || 25)));

  const tourSteps = [
    {
      titleBn: 'ধাপ ১: নতুন জমা দেখুন',
      titleEn: 'Step 1: Open New Submissions',
      descBn: 'বাম পাশের "নতুন জমা" বাটনে ক্লিক করলে সাধারণ ব্যবহারকারীদের পাঠানো সব নতুন লেখা ও ছবি এখানে দেখতে পাবেন।',
      descEn: 'Click "New Pending" to inspect stories, poems, photos, and voice notes submitted by contributors.',
    },
    {
      titleBn: 'ধাপ ২: বানান ও তথ্য সম্পাদনা করুন',
      titleEn: 'Step 2: Edit & Format Easily',
      descBn: 'যেকোনো জমার উপর ক্লিক করলে সহজ এডিটর খুলবে—বানান ঠিক করা, ছবি বদলানো বা বিভাগ পরিবর্তন সবই এক ক্লিকে।',
      descEn: 'Click any item to fix typos, verify attachments, choose a page, and add private admin notes.',
    },
    {
      titleBn: 'ধাপ ৩: এক ক্লিকে অনুমোদন ও প্রকাশ',
      titleEn: 'Step 3: One-Click Approve & Publish',
      descBn: '"অনুমোদন ও প্রকাশ করুন" চাপলেই লেখাটি নিরাপদভাবে আপনার ওয়েবসাইটের স্মরণিকা বইয়ে যুক্ত হয়ে যাবে।',
      descEn: 'Click APPROVE & PUBLISH to push approved memories to the live /souvenir page safely.',
    },
    {
      titleBn: 'ধাপ ৪: পেজ সাজান ও PDF প্রিন্ট নিন',
      titleEn: 'Step 4: Arrange Pages & Export PDF',
      descBn: '"পেজ সাজান" মেনু থেকে কোন পৃষ্ঠায় কোন লেখা আগে-পরে থাকবে তা নির্ধারণ করুন এবং "রিপোর্ট" থেকে প্রিন্ট-রেডি PDF ডাউনলোড করুন।',
      descEn: 'Use Page & Layout Manager to reorder pages, preview mobile/desktop, and export a print-ready PDF.',
    },
  ];

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const previewTargetPages =
    previewPageFilter === 'all' ? pages.filter((p) => p.isVisible) : pages.filter((p) => p.id === previewPageFilter);

  return (
    <div className="space-y-5">
      {/* Top Hero Header */}
      <div className="bg-gradient-to-r from-[#3a1613] via-[#5d231d] to-[#732824] rounded-2xl p-5 sm:p-6 text-amber-50 shadow-lg border border-amber-500/30">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-400/20 border border-amber-300/30 text-amber-200 text-xs font-bold mb-2">
              <BookOpen className="w-3.5 h-3.5" />
              {isBn ? 'সম্পূর্ণ বিচ্ছিন্ন ডিজিটাল স্মরণিকা সিস্টেম' : 'ISOLATED SOUVENIR MANAGEMENT MODULE'}
            </span>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
              স্মরণিকা ব্যবস্থাপনা | Souvenir Management
            </h2>
            <p className="text-xs sm:text-sm text-amber-100/90 mt-1">
              {isBn
                ? 'সহজ ধাপ: নতুন জমা দেখুন → সম্পাদনা করুন → প্রিভিউ করুন → অনুমোদন ও প্রকাশ করুন।'
                : 'Simple workflow: Review Pending → Edit → Preview → Approve & Publish.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Simple Mode vs Advanced Mode Toggle */}
            <div className="inline-flex rounded-xl bg-black/30 p-1 border border-amber-300/20">
              <button
                type="button"
                onClick={() => setSimpleMode(true)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  simpleMode ? 'bg-amber-400 text-slate-950' : 'text-amber-100 hover:text-white'
                }`}
              >
                {isBn ? 'সহজ মোড (Simple)' : 'Simple Mode'}
              </button>
              <button
                type="button"
                onClick={() => setSimpleMode(false)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                  !simpleMode ? 'bg-amber-400 text-slate-950' : 'text-amber-100 hover:text-white'
                }`}
              >
                {isBn ? 'উন্নত মোড (Advanced)' : 'Advanced Mode'}
              </button>
            </div>

            {/* Admin UI Language Switch */}
            <button
              type="button"
              onClick={() => setUiLang((l) => (l === 'bn' ? 'en' : 'bn'))}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-amber-50 border border-white/15"
            >
              <Globe className="w-3.5 h-3.5" />
              {uiLang === 'bn' ? 'English UI' : 'বাংলা ইন্টারফেস'}
            </button>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifBell((v) => !v)}
                className="relative p-2 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 cursor-pointer"
                aria-label="Souvenir Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                    {unreadCount}
                  </span>
                )}
              </button>
              {showNotifBell && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white text-slate-900 border-2 border-amber-300 rounded-2xl shadow-2xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between border-b pb-2 text-xs font-black">
                    <span>{isBn ? 'স্মরণিকা বিজ্ঞপ্তি' : 'Souvenir Notifications'}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await SouvenirService.markNotificationsRead(null);
                        setUnreadCount(0);
                        setNotifications((p) => p.map((x) => ({ ...x, isRead: true })));
                      }}
                      className="text-[#732824] hover:underline cursor-pointer"
                    >
                      {isBn ? 'সব পঠিত' : 'Mark all read'}
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1.5">
                    {notifications.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-4">{isBn ? 'কোনো নতুন বিজ্ঞপ্তি নেই' : 'No notifications'}</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            if (!n.isRead) await SouvenirService.markNotificationsRead(n.id);
                            setShowNotifBell(false);
                            if (n.submissionId) setActiveSubId(n.submissionId);
                            void loadBootstrapData();
                          }}
                          className={`w-full text-left p-2 rounded-xl border text-xs cursor-pointer ${
                            n.isRead ? 'bg-slate-50 border-slate-200' : 'bg-amber-50 border-amber-300 font-bold'
                          }`}
                        >
                          <p>{isBn ? n.titleBn : n.titleEn}</p>
                          <p className="text-[11px] text-slate-600 font-normal">{isBn ? n.messageBn : n.messageEn}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Guided Tour & Help Button */}
            <button
              type="button"
              onClick={() => {
                setTourStep(0);
                setShowTour(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black shadow-xs"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              {isBn ? 'ব্যবহার নির্দেশিকা / গাইড' : 'Quick Tour / Help'}
            </button>
          </div>
        </div>
      </div>

      {/* First-Time Guided Tour Drawer */}
      {showTour && (
        <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 sm:p-5 shadow-md space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-xs font-black text-amber-800 uppercase">
                {isBn ? `গাইডেড ট্যুর (${tourStep + 1} / ${tourSteps.length})` : `Guided Tutorial (${tourStep + 1}/${tourSteps.length})`}
              </span>
              <h3 className="text-base font-black text-slate-900 mt-0.5">
                {isBn ? tourSteps[tourStep].titleBn : tourSteps[tourStep].titleEn}
              </h3>
              <p className="text-sm text-slate-700 mt-1">
                {isBn ? tourSteps[tourStep].descBn : tourSteps[tourStep].descEn}
              </p>
            </div>
            <button type="button" onClick={() => setShowTour(false)} className="p-1.5 rounded-lg hover:bg-amber-200/60">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center justify-between pt-2 border-t border-amber-200">
            <div className="flex items-center gap-1.5">
              {tourSteps.map((_, idx) => (
                <span
                  key={idx}
                  className={`w-2.5 h-2.5 rounded-full ${idx === tourStep ? 'bg-[#732824]' : 'bg-amber-300'}`}
                />
              ))}
            </div>
            <div className="flex items-center gap-2">
              {tourStep > 0 && (
                <button
                  type="button"
                  onClick={() => setTourStep((s) => s - 1)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold text-slate-800"
                >
                  {isBn ? 'আগের ধাপ' : 'Previous'}
                </button>
              )}
              {tourStep < tourSteps.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setTourStep((s) => s + 1)}
                  className="px-3.5 py-1.5 rounded-lg bg-[#732824] text-white text-xs font-bold"
                >
                  {isBn ? 'পরবর্তী ধাপ →' : 'Next →'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowTour(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                >
                  {isBn ? 'বুঝেছি, শুরু করি!' : 'Got it!'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Status Notification */}
      {banner && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-2 text-xs sm:text-sm font-bold ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <span>{banner.msg}</span>
          <button type="button" onClick={() => setBanner(null)} className="p-1 rounded hover:bg-black/5">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Feature Disabled Emergency Warning */}
      {!flags.souvenir_enabled && (
        <div className="p-4 rounded-2xl bg-red-50 border-2 border-red-300 text-red-800 flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <p className="text-xs sm:text-sm font-bold">
            {isBn
              ? 'সতর্কতা: সেটিংস থেকে স্মরণিকা সিস্টেমটি সাময়িকভাবে বন্ধ রাখা হয়েছে। ওয়েবসাইটের মূল রেজিস্ট্রেশন ও পেমেন্ট সম্পূর্ণ স্বাভাবিক রয়েছে।'
              : 'Notice: Public Souvenir module is currently disabled via the emergency feature switch.'}
          </p>
        </div>
      )}

      {/* 13 Navigation Pills */}
      <div className="bg-white rounded-2xl p-2 border border-slate-200 shadow-xs flex flex-wrap gap-1.5">
        {navItems
          .filter((item) => !simpleMode || !['audit'].includes(item.id))
          .map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchSection(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all ${
                  active
                    ? 'bg-[#732824] text-amber-50 shadow-xs'
                    : 'text-slate-700 hover:bg-amber-50 hover:text-amber-950'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{isBn ? item.labelBn : item.labelEn}</span>
                {item.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                      active ? 'bg-amber-400 text-slate-950' : 'bg-slate-200 text-slate-800'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
      </div>

      {/* ── SECTION 1: SMART DASHBOARD ──────────────────────────────────────── */}
      {section === 'dashboard' && (
        <div className="space-y-5">
          {/* 15 Clickable Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { labelBn: 'মোট জমা', labelEn: 'Total Submissions', val: stats?.totalSubmissions ?? 0, target: 'all' as PortalSection },
              { labelBn: 'নতুন অপেক্ষমাণ', labelEn: 'New Pending', val: stats?.pendingSubmissions ?? 0, target: 'pending' as PortalSection },
              { labelBn: 'পর্যালোচনায় আছে', labelEn: 'Under Review', val: stats?.underReviewSubmissions ?? 0, target: 'all' as PortalSection },
              { labelBn: 'প্রকাশনার অপেক্ষায়', labelEn: 'Waiting Publication', val: stats?.waitingForPublication ?? 0, target: 'waiting_queue' as PortalSection },
              { labelBn: 'অনুমোদিত মোট', labelEn: 'Approved Total', val: stats?.approvedSubmissions ?? 0, target: 'approved' as PortalSection },
              { labelBn: 'প্রকাশিত (Live)', labelEn: 'Published Live', val: stats?.publishedSubmissions ?? 0, target: 'published' as PortalSection },
              { labelBn: 'বাতিলকৃত', labelEn: 'Rejected', val: stats?.rejectedSubmissions ?? 0, target: 'rejected' as PortalSection },
              { labelBn: 'সংশোধন প্রয়োজন', labelEn: 'Correction Needed', val: stats?.correctionRequested ?? 0, target: 'correction' as PortalSection },
              { labelBn: 'সক্রিয় শিক্ষক কর্মী', labelEn: 'Active Teachers', val: stats?.activeTeacherStaff ?? 0, target: 'staff_management' as PortalSection },
              { labelBn: 'সক্রিয় শিক্ষার্থী কর্মী', labelEn: 'Active Students', val: stats?.activeStudentStaff ?? 0, target: 'staff_management' as PortalSection },
              { labelBn: 'পৃষ্ঠা বরাদ্দ বাকি', labelEn: 'Unassigned', val: stats?.unassignedSubmissions ?? 0, target: 'layout' as PortalSection },
              { labelBn: 'মোট পৃষ্ঠা', labelEn: 'Total Pages', val: stats?.totalPages ?? pages.length, target: 'layout' as PortalSection },
              { labelBn: 'মোট ফাইল', labelEn: 'Files Stored', val: stats?.totalFiles ?? 0, target: 'storage' as PortalSection },
              { labelBn: 'স্টোরেজ ব্যবহার', labelEn: 'Storage Used', val: formatBytes(stats?.compressedBytes ?? 0), target: 'storage' as PortalSection },
              { labelBn: 'সাশ্রয়কৃত স্পেস', labelEn: 'Storage Savings', val: formatBytes(stats?.savedBytes ?? 0), target: 'storage' as PortalSection },
            ].map((card, i) => (
              <button
                key={i}
                type="button"
                onClick={() => switchSection(card.target)}
                className="bg-white hover:border-[#732824]/40 border border-slate-200 rounded-2xl p-3.5 text-left transition-all shadow-xs hover:shadow-md group"
              >
                <p className="text-[11px] font-bold text-slate-500 group-hover:text-[#732824]">
                  {isBn ? card.labelBn : card.labelEn}
                </p>
                <p className="text-xl sm:text-2xl font-black text-slate-900 mt-1">{card.val}</p>
              </button>
            ))}
          </div>

          {/* Beginner Quick Actions */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-800">
              {isBn ? 'দ্রুত কাজ শুরু করুন (Quick Actions)' : 'Quick Actions'}
            </h3>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => switchSection('staff_management')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black"
              >
                <Users className="w-4 h-4" />
                {isBn ? 'স্মরণিকা কর্মী তৈরি / অনুমতি' : 'Create / Manage Souvenir Staff'}
              </button>
              <button
                type="button"
                onClick={() => switchSection('waiting_queue')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black"
              >
                <Clock className="w-4 h-4" />
                {isBn ? 'প্রকাশনার অপেক্ষায় কিউ দেখুন' : 'View Waiting Queue'}
              </button>
              <button
                type="button"
                onClick={() => switchSection('pending')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-black"
              >
                <Inbox className="w-4 h-4" />
                {isBn ? 'নতুন জমা দেখুন' : 'Review New Submissions'}
              </button>
              <button
                type="button"
                onClick={() => switchSection('layout')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#732824] hover:bg-[#5b1d19] text-white text-xs font-black"
              >
                <FolderKanban className="w-4 h-4" />
                {isBn ? 'পেজ সাজান' : 'Arrange Pages'}
              </button>
              <button
                type="button"
                onClick={() => switchSection('staff_activity')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-black"
              >
                <Activity className="w-4 h-4" />
                {isBn ? 'কর্মীদের কার্যক্রম দেখুন' : 'View Staff Activity'}
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf_book')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black"
              >
                <Download className="w-4 h-4" />
                {isBn ? 'প্রিন্ট-রেডি PDF ডাউনলোড' : 'Download Souvenir PDF'}
              </button>
            </div>
          </div>

          {/* Pending Tasks Snapshot */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-800">
                {isBn ? 'সাম্প্রতিক জমা ও করণীয় তালিকা' : 'Recent Submissions & Pending Tasks'}
              </h3>
              <button
                type="button"
                onClick={() => loadBootstrapData()}
                className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 hover:text-slate-900"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {isBn ? 'রিফ্রেশ' : 'Refresh'}
              </button>
            </div>
            {rows.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                {isBn ? 'এখনো কোনো জমা পাওয়া যায়নি।' : 'No submissions found yet.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {rows.slice(0, 8).map((r) => (
                  <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{r.title}</p>
                      <p className="text-xs text-slate-500">
                        {r.trackingId} • {r.contributorName} {r.sscBatch ? `(${r.sscBatch})` : ''} • {formatDhakaDateTime(r.createdAt, uiLang)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                          r.moderationStatus === 'approved' && r.publicationStatus === 'published'
                            ? 'bg-emerald-100 text-emerald-800'
                            : r.moderationStatus === 'pending'
                              ? 'bg-amber-100 text-amber-900'
                              : r.moderationStatus === 'rejected'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-sky-100 text-sky-800'
                        }`}
                      >
                        {r.moderationStatus}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveSubId(r.id)}
                        className="px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-bold"
                      >
                        {isBn ? 'পর্যালোচনা করুন' : 'Open'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── SECTIONS 2–7: SMART SEARCH, FILTERING & MODERATION TABLES ───────── */}
      {['pending', 'all', 'approved', 'published', 'rejected', 'correction', 'recycle_bin'].includes(section) && (
        <div className="space-y-4">
          {/* Search & Combinable Filters Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[230px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={filters.search || ''}
                  onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value, page: 1 }))}
                  onKeyDown={(e) => e.key === 'Enter' && loadSubmissionsList()}
                  placeholder={
                    isBn
                      ? 'নাম, শিরোনাম, Tracking ID, SSC ব্যাচ, মোবাইল, ইমেইল বা লেখায় খুঁজুন...'
                      : 'Search title, contributor, Tracking ID, batch, mobile, email...'
                  }
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs sm:text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => loadSubmissionsList()}
                className="px-4 py-2 rounded-xl bg-[#732824] text-white text-xs font-bold"
              >
                {isBn ? 'খুঁজুন' : 'Search'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const clean: AdminListFilters = { page: 1, pageSize: 25, sortBy: 'created_desc' };
                  setFilters(clean);
                  loadSubmissionsList(clean);
                }}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700"
              >
                {isBn ? 'সব ফিল্টার মুছুন' : 'Clear All Filters'}
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 mr-1">
                {isBn ? 'দ্রুত ফিল্টার:' : 'Quick:'}
              </span>
              {[
                { labelBn: 'অপেক্ষমাণ (Pending)', labelEn: 'Pending', f: { moderationStatus: 'pending' } },
                {
                  labelBn: 'আজকের জমা',
                  labelEn: "Today's",
                  f: { dateFrom: new Date(new Date().setHours(0, 0, 0, 0)).toISOString() },
                },
                { labelBn: 'পৃষ্ঠা বরাদ্দ বাকি', labelEn: 'Unassigned', f: { unassignedOnly: true, moderationStatus: 'approved' } },
                { labelBn: 'সংশোধন প্রয়োজন', labelEn: 'Corrections', f: { moderationStatus: 'correction_requested' } },
                { labelBn: 'ফিচার্ড প্রকাশিত', labelEn: 'Featured Live', f: { featuredOnly: true, publicationStatus: 'published' } },
              ].map((q, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    const next: AdminListFilters = { page: 1, pageSize: 25, sortBy: 'created_desc', ...q.f };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[11px] font-bold text-amber-950"
                >
                  {isBn ? q.labelBn : q.labelEn}
                </button>
              ))}
            </div>

            {/* Detailed Combinable Filters */}
            {!simpleMode && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-100">
                <select
                  value={filters.contributorType || ''}
                  onChange={(e) => {
                    const next = { ...filters, contributorType: e.target.value || undefined, page: 1 };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">{isBn ? 'সকল ধরন' : 'All Contributor Types'}</option>
                  <option value="alumni">{isBn ? 'প্রাক্তন শিক্ষার্থী' : 'Alumni'}</option>
                  <option value="current_student">{isBn ? 'বর্তমান শিক্ষার্থী' : 'Current Student'}</option>
                  <option value="current_teacher">{isBn ? 'বর্তমান শিক্ষক' : 'Current Teacher'}</option>
                  <option value="former_teacher">{isBn ? 'প্রাক্তন শিক্ষক' : 'Former Teacher'}</option>
                  <option value="guardian">{isBn ? 'অভিভাবক' : 'Guardian'}</option>
                  <option value="other">{isBn ? 'অন্যান্য' : 'Other'}</option>
                </select>

                <select
                  value={filters.categoryId || ''}
                  onChange={(e) => {
                    const next = { ...filters, categoryId: e.target.value || undefined, page: 1 };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">{isBn ? 'সকল বিভাগ' : 'All Categories'}</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {isBn ? c.nameBn : c.nameEn}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  value={filters.batch || ''}
                  onChange={(e) => setFilters((f) => ({ ...f, batch: e.target.value || undefined, page: 1 }))}
                  placeholder={isBn ? 'ব্যাচ (যেমন 2004)' : 'Batch (e.g. 2004)'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                />

                <select
                  value={filters.pageId || ''}
                  onChange={(e) => {
                    const next = { ...filters, pageId: e.target.value || undefined, page: 1 };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">{isBn ? 'সকল পৃষ্ঠা' : 'All Assigned Pages'}</option>
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {isBn ? `পৃষ্ঠা ${p.pageNumber}` : `Page ${p.pageNumber}`}
                    </option>
                  ))}
                </select>

                <select
                  value={filters.hasAudio === true ? 'yes' : filters.hasAudio === false ? 'no' : ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    const next = { ...filters, hasAudio: v === 'yes' ? true : v === 'no' ? false : null, page: 1 };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="">{isBn ? 'অডিও: সব' : 'Audio: Any'}</option>
                  <option value="yes">{isBn ? 'অডিও আছে' : 'With Audio'}</option>
                  <option value="no">{isBn ? 'অডিও নেই' : 'Without Audio'}</option>
                </select>

                <select
                  value={filters.sortBy || 'created_desc'}
                  onChange={(e) => {
                    const next = { ...filters, sortBy: e.target.value as AdminListFilters['sortBy'], page: 1 };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="created_desc">{isBn ? 'নতুন জমা আগে' : 'Newest First'}</option>
                  <option value="created_asc">{isBn ? 'পুরোনো জমা আগে' : 'Oldest First'}</option>
                  <option value="batch_desc">{isBn ? 'ব্যাচ (বড় থেকে ছোট)' : 'Batch Desc'}</option>
                  <option value="batch_asc">{isBn ? 'ব্যাচ (ছোট থেকে বড়)' : 'Batch Asc'}</option>
                  <option value="title_asc">{isBn ? 'শিরোনাম (ক–হ / A–Z)' : 'Title A–Z'}</option>
                </select>
              </div>
            )}
          </div>

          {/* Bulk Operations Bar */}
          {selectedIds.length > 0 && (
            <div className="bg-slate-900 text-white rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-black text-amber-300">
                {isBn ? `নির্বাচিত: ${selectedIds.length}টি স্মরণিকা` : `Selected: ${selectedIds.length} submissions`}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleBulkRun('approve_publish')}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-xs font-bold"
                >
                  {isBn ? 'সবগুলো অনুমোদন ও প্রকাশ' : 'Bulk Approve & Publish'}
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkRun('approve_draft')}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-xs font-bold"
                >
                  {isBn ? 'Draft হিসেবে অনুমোদন' : 'Approve as Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => handleBulkRun('reject')}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-xs font-bold"
                >
                  {isBn ? 'সবগুলো বাতিল' : 'Bulk Reject'}
                </button>
                <button
                  type="button"
                  onClick={() => handlePermanentDeleteSubmissions(selectedIds)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 border border-red-400/50 text-xs font-black"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {isBn ? 'স্থায়ীভাবে মুছুন' : 'Permanently Delete'}
                </button>
                <div className="inline-flex items-center gap-1">
                  <select
                    value={bulkCategory}
                    onChange={(e) => setBulkCategory(e.target.value)}
                    className="px-2 py-1 rounded-lg text-xs text-slate-900 bg-white"
                  >
                    <option value="">{isBn ? 'বিভাগ বদলান...' : 'Change category...'}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {isBn ? c.nameBn : c.nameEn}
                      </option>
                    ))}
                  </select>
                  {bulkCategory && (
                    <button
                      type="button"
                      onClick={() => handleBulkRun('change_category')}
                      className="px-2.5 py-1 rounded-lg bg-sky-500 text-xs font-bold"
                    >
                      Apply
                    </button>
                  )}
                </div>
                <div className="inline-flex items-center gap-1">
                  <select
                    value={bulkPageId}
                    onChange={(e) => setBulkPageId(e.target.value)}
                    className="px-2 py-1 rounded-lg text-xs text-slate-900 bg-white"
                  >
                    <option value="">{isBn ? 'পৃষ্ঠায় পাঠান...' : 'Assign page...'}</option>
                    {pages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {isBn ? `পৃষ্ঠা ${p.pageNumber}` : `Page ${p.pageNumber}`}
                      </option>
                    ))}
                  </select>
                  {bulkPageId && (
                    <button
                      type="button"
                      onClick={() => handleBulkRun('assign_page')}
                      className="px-2.5 py-1 rounded-lg bg-sky-500 text-xs font-bold"
                    >
                      Move
                    </button>
                  )}
                </div>
                <div className="inline-flex items-center gap-1">
                  <select
                    value={bulkStaffId}
                    onChange={(e) => setBulkStaffId(e.target.value)}
                    className="px-2 py-1 rounded-lg text-xs text-slate-900 bg-white"
                  >
                    <option value="">{isBn ? 'কর্মী নির্ধারণ...' : 'Assign staff...'}</option>
                    {staffOptions.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.fullName} ({st.classification})
                      </option>
                    ))}
                  </select>
                  <input
                    type="date"
                    value={bulkDeadline}
                    onChange={(e) => setBulkDeadline(e.target.value)}
                    className="px-2 py-1 rounded-lg text-xs text-slate-900 bg-white"
                    title="Optional Review Deadline"
                  />
                  {bulkStaffId && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const cnt = await SouvenirService.adminAssignStaff({
                            staffId: bulkStaffId,
                            submissionIds: selectedIds,
                            deadline: bulkDeadline ? new Date(bulkDeadline).toISOString() : null,
                            adminName,
                          });
                          setBanner({ type: 'ok', msg: `${cnt}টি স্মরণিকা নির্বাচিত কর্মীকে দায়িত্ব দেওয়া হয়েছে।` });
                          setBulkStaffId('');
                          setSelectedIds([]);
                          await loadSubmissionsList();
                        } catch (err: any) {
                          setBanner({ type: 'err', msg: err?.message || 'Assignment failed' });
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-500 text-xs font-bold"
                    >
                      Assign
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleExport('filtered_csv')}
                  className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold"
                >
                  {isBn ? 'CSV ডাউনলোড' : 'Export Filtered'}
                </button>
              </div>
            </div>
          )}

          {/* Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 text-xs font-black uppercase">
                    <th className="p-3 w-10">
                      <input
                        type="checkbox"
                        checked={rows.length > 0 && selectedIds.length === rows.length}
                        onChange={(e) => setSelectedIds(e.target.checked ? rows.map((r) => r.id) : [])}
                      />
                    </th>
                    <th className="p-3">{isBn ? 'শিরোনাম ও ট্র্যাকিং' : 'Title & Tracking'}</th>
                    <th className="p-3">{isBn ? 'লেখক ও ব্যাচ' : 'Contributor'}</th>
                    <th className="p-3">{isBn ? 'বিভাগ' : 'Category'}</th>
                    <th className="p-3">{isBn ? 'অবস্থা' : 'Status'}</th>
                    <th className="p-3">{isBn ? 'সময় (ঢাকা)' : 'Submitted (Dhaka)'}</th>
                    <th className="p-3 text-right">{isBn ? 'কার্যক্রম' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loadingList ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        {isBn ? 'তালিকা লোড হচ্ছে...' : 'Loading submissions...'}
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        {isBn ? 'কোনো স্মরণিকা পাওয়া যায়নি।' : 'No matching submissions found.'}
                      </td>
                    </tr>
                  ) : (
                    rows.map((r) => {
                      const cat = catMap.get(r.categoryId);
                      return (
                        <tr key={r.id} className="hover:bg-amber-50/40">
                          <td className="p-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(r.id)}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id)
                                )
                              }
                            />
                          </td>
                          <td className="p-3 max-w-[260px]">
                            <button
                              type="button"
                              onClick={() => setActiveSubId(r.id)}
                              className="font-bold text-slate-900 hover:text-[#732824] hover:underline text-left block truncate w-full"
                            >
                              {r.title}
                            </button>
                            <span className="text-[11px] font-mono text-slate-500">{r.trackingId}</span>
                            {r.isDeleted && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 text-[10px] font-bold">
                                DELETED
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <p className="font-semibold text-slate-800">{r.contributorName}</p>
                            <p className="text-[11px] text-slate-500">
                              {r.contributorType} {r.sscBatch ? `• ${r.sscBatch}` : ''} {r.mobileNumber ? `• ${r.mobileNumber}` : ''}
                            </p>
                          </td>
                          <td className="p-3 text-xs font-semibold text-slate-700">
                            {cat ? (isBn ? cat.nameBn : cat.nameEn) : r.categoryId}
                          </td>
                          <td className="p-3">
                            <div className="flex flex-col gap-1">
                              <span
                                className={`inline-block w-fit px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                  r.moderationStatus === 'approved'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : r.moderationStatus === 'pending'
                                      ? 'bg-amber-100 text-amber-900'
                                      : r.moderationStatus === 'rejected'
                                        ? 'bg-rose-100 text-rose-800'
                                        : 'bg-sky-100 text-sky-800'
                                }`}
                              >
                                {r.moderationStatus}
                              </span>
                              <span className="text-[11px] text-slate-500 font-semibold">
                                {r.publicationStatus === 'published'
                                  ? isBn
                                    ? 'ওয়েবসাইটে প্রকাশিত'
                                    : 'Live Published'
                                  : isBn
                                    ? 'অপ্রকাশিত'
                                    : r.publicationStatus}
                              </span>
                            </div>
                          </td>
                          <td className="p-3 text-xs text-slate-500 whitespace-nowrap">
                            {formatDhakaDateTime(r.createdAt, uiLang)}
                          </td>
                          <td className="p-3 text-right whitespace-nowrap space-x-1.5">
                            {section === 'recycle_bin' && r.isDeleted ? (
                              <>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await SouvenirService.adminModeratePublish(r.id, 'restore', { adminName });
                                    setBanner({ type: 'ok', msg: 'Restored from Recycle Bin.' });
                                    await Promise.all([loadBootstrapData(), loadSubmissionsList()]);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  {isBn ? 'পুনরুদ্ধার' : 'Restore'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handlePermanentDeleteSubmissions([r.id], r.title)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  {isBn ? 'স্থায়ীভাবে মুছুন' : 'Permanently Delete'}
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setActiveSubId(r.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  {isBn ? 'দেখুন ও সম্পাদনা' : 'Review'}
                                </button>
                                {(r.moderationStatus === 'rejected' || section === 'rejected') && (
                                  <button
                                    type="button"
                                    onClick={() => handlePermanentDeleteSubmissions([r.id], r.title)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    {isBn ? 'স্থায়ীভাবে মুছুন' : 'Permanently Delete'}
                                  </button>
                                )}
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Server-Side Pagination Footer */}
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-600">
              <span>
                {isBn
                  ? `মোট ${totalRows}টি স্মরণিকা • পৃষ্ঠা ${filters.page || 1} / ${totalPagesCount}`
                  : `Total ${totalRows} items • Page ${filters.page || 1} of ${totalPagesCount}`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={(filters.page || 1) <= 1}
                  onClick={() => {
                    const next = { ...filters, page: Math.max(1, (filters.page || 1) - 1) };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={(filters.page || 1) >= totalPagesCount}
                  onClick={() => {
                    const next = { ...filters, page: Math.min(totalPagesCount, (filters.page || 1) + 1) };
                    setFilters(next);
                    loadSubmissionsList(next);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── SECTION 8: PAGE & LAYOUT MANAGER ────────────────────────────────── */}
      {section === 'layout' && (
        <SouvenirLayoutManager
          uiLang={uiLang}
          adminName={adminName}
          simpleMode={simpleMode}
          onOpenPreview={(pgId) => {
            setPreviewPageFilter(pgId || 'all');
            switchSection('preview');
          }}
          onOpenSubmission={(subId) => setActiveSubId(subId)}
        />
      )}

      {/* ── SECTION 9: UNIFIED LIVE MAGAZINE PREVIEW (SYNCED WITH PUBLIC FLIPBOOK) ── */}
      {section === 'preview' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setPreviewDevice('desktop')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  previewDevice === 'desktop' ? 'bg-[#732824] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                {isBn ? 'ডেস্কটপ' : 'Desktop'}
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('tablet')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  previewDevice === 'tablet' ? 'bg-[#732824] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                <Tablet className="w-3.5 h-3.5" />
                {isBn ? 'ট্যাবলেট' : 'Tablet'}
              </button>
              <button
                type="button"
                onClick={() => setPreviewDevice('mobile')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  previewDevice === 'mobile' ? 'bg-[#732824] text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                {isBn ? 'মোবাইল' : 'Mobile'}
              </button>
              {previewDevice === 'desktop' && (
                <select
                  value={previewSpreadMode}
                  onChange={(e) => setPreviewSpreadMode(e.target.value as 'single' | 'spread')}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white"
                >
                  <option value="spread">{isBn ? 'ডাবল-পেজ স্প্রেড' : 'Double-Page Spread'}</option>
                  <option value="single">{isBn ? 'একক পাতা' : 'Single Page'}</option>
                </select>
              )}
              <select
                value={previewLang}
                onChange={(e) => setPreviewLang(e.target.value as 'bn' | 'en')}
                className="px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white"
              >
                <option value="bn">বাংলা</option>
                <option value="en">English</option>
              </select>
              <select
                value={previewPageFilter}
                onChange={(e) => setPreviewPageFilter(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold bg-white"
              >
                <option value="all">{isBn ? 'সম্পূর্ণ স্মরণিকা বই' : 'Complete Souvenir'}</option>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {isBn ? `শুধু পৃষ্ঠা ${p.pageNumber}` : `Page ${p.pageNumber} Only`}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={busyExport === 'pdf_book'}
              onClick={() => handleExport('pdf_book')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {busyExport === 'pdf_book'
                ? isBn
                  ? 'PDF তৈরি হচ্ছে...'
                  : 'Generating PDF...'
                : isBn
                  ? 'প্রিন্ট-রেডি PDF ডাউনলোড'
                  : 'Download Print PDF'}
            </button>
          </div>

          <div
            className={`mx-auto transition-all grid gap-5 ${
              previewDevice === 'desktop' && previewSpreadMode === 'spread' && previewTargetPages.length > 1
                ? 'grid-cols-1 xl:grid-cols-2 max-w-[1280px]'
                : previewDevice === 'mobile'
                  ? 'grid-cols-1 max-w-[390px]'
                  : previewDevice === 'tablet'
                    ? 'grid-cols-1 max-w-[740px]'
                    : 'grid-cols-1 max-w-3xl'
            }`}
          >
            {previewTargetPages.length === 0 ? (
              <div className="col-span-full bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-600">
                {isBn
                  ? 'এখনো কোনো পৃষ্ঠা সাজানো হয়নি। "পেজ সাজান" থেকে Smart Auto Layout চালান অথবা নতুন পাতা যুক্ত করুন।'
                  : 'No pages configured yet. Open Page & Layout to generate a Smart Auto Layout or add a page.'}
              </div>
            ) : (
              previewTargetPages.map((pg) => (
                <SouvenirMagazinePagePreview
                  key={pg.id}
                  page={pg}
                  entries={previewAssignByPage.get(pg.id) || []}
                  chapter={previewChapters.find((c) => c.id === pg.chapterId) || null}
                  language={previewLang}
                  viewport={previewDevice}
                />
              ))
            )}
          </div>
        </div>
      )}

      {/* ── SECTION 10: DEDICATED STORAGE MANAGEMENT ────────────────────────── */}
      {section === 'storage' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-slate-900">
                {isBn ? 'স্মরণিকা স্টোরেজ ও কমপ্রেশন ব্যবস্থাপনা' : 'Souvenir Storage & Compression Monitor'}
              </h3>
              <p className="text-xs text-slate-500">
                {isBn
                  ? '৫টি আলাদা প্রাইভেট বাকেটে ছবি, অডিও, ডকুমেন্ট ও প্রিন্ট PDF সংরক্ষিত থাকে। মূল ওয়েবসাইটের কোনো ফাইল এখানে দেখানো বা পরিবর্তিত হয় না।'
                  : 'Tracks only the 5 isolated souvenir-* private buckets cleanly.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => switchSection('storage')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {isBn ? 'স্ক্যান রিফ্রেশ' : 'Re-scan Buckets'}
              </button>
              <button
                type="button"
                onClick={() => handleExport('storage_csv')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5" />
                {isBn ? 'স্টোরেজ রিপোর্ট CSV' : 'Storage Report'}
              </button>
            </div>
          </div>

          {storageAudit && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs font-bold text-slate-500">{isBn ? 'মোট ব্যবহৃত স্টোরেজ' : 'Total Bucket Bytes'}</p>
                  <p className="text-2xl font-black text-slate-900 mt-1">{formatBytes(storageAudit.totalBytes)}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{storageAudit.totalFiles} {isBn ? 'টি ফাইল' : 'files'}</p>
                </div>
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <p className="text-xs font-bold text-slate-500">{isBn ? 'কমপ্রেশনের আগের সাইজ' : 'Original Size'}</p>
                  <p className="text-2xl font-black text-slate-900 mt-1">{formatBytes(storageAudit.originalBytes)}</p>
                </div>
                <div className="bg-white rounded-2xl border border-emerald-200 p-4">
                  <p className="text-xs font-bold text-emerald-700">{isBn ? 'কমপ্রেশনে সাশ্রয়' : 'Actual Storage Saved'}</p>
                  <p className="text-2xl font-black text-emerald-700 mt-1">{formatBytes(storageAudit.savedBytes)}</p>
                </div>
                <div className="bg-white rounded-2xl border border-amber-200 p-4">
                  <p className="text-xs font-bold text-amber-800">{isBn ? 'অব্যবহৃত (Orphan) ফাইল' : 'Confirmed Orphans'}</p>
                  <p className="text-2xl font-black text-amber-900 mt-1">{storageAudit.orphans.length}</p>
                  {storageAudit.orphans.length > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const removed = await SouvenirService.adminCleanupOrphans(storageAudit.orphans, adminName);
                        setBanner({ type: 'ok', msg: `${removed} orphan files safely removed.` });
                        switchSection('storage');
                      }}
                      className="mt-2 px-2.5 py-1 rounded-lg bg-red-600 text-white text-[11px] font-bold"
                    >
                      {isBn ? 'নিরাপদ ক্লিনআপ' : 'Safe Cleanup'}
                    </button>
                  )}
                </div>
              </div>

              {/* 5-Bucket Breakdown */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-5 gap-3">
                {Object.entries(storageAudit.bucketBreakdown).map(([bucket, st]) => (
                  <div key={bucket} className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <p className="text-xs font-black text-slate-700 truncate">{bucket}</p>
                    <p className="text-base font-black text-slate-900 mt-1">{formatBytes(st.bytes)}</p>
                    <p className="text-[11px] text-slate-500">{st.files} {isBn ? 'টি ফাইল' : 'files'}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── SECTION 11: REPORTS & PRINT EXPORTS ─────────────────────────────── */}
      {section === 'reports' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            {
              id: 'pdf_book' as const,
              titleBn: 'সম্পূর্ণ প্রিন্ট-রেডি স্মরণিকা (PDF)',
              titleEn: 'Complete Print-Ready Souvenir PDF',
              descBn: 'বাংলা যুক্তাক্ষর, সূচিপত্র, পৃষ্ঠা নম্বর, প্রবন্ধ ও অডিও QR কোডসহ সম্পূর্ণ PDF ডাউনলোড।',
              descEn: 'Print-ready book PDF preserving Bangla typography, TOC, editorial ordering & audio QR links.',
              btnCls: 'bg-[#732824] text-white',
            },
            {
              id: 'all_csv' as const,
              titleBn: 'সকল স্মরণিকার CSV তালিকা',
              titleEn: 'All Submissions CSV',
              descBn: 'সব লেখকের নাম, ব্যাচ, মোবাইল, ইমেইল ও অবস্থাসহ Excel-বান্ধব UTF-8 CSV।',
              descEn: 'UTF-8 BOM spreadsheet with full contributor details & status.',
              btnCls: 'bg-slate-900 text-white',
            },
            {
              id: 'excel' as const,
              titleBn: 'এক্সেল (.xls) কন্ট্রিবিউটর তালিকা',
              titleEn: 'Excel (.xls) Report',
              descBn: 'মাইক্রোসফট এক্সেলে সরাসরি খোলার উপযোগী ফরম্যাটেড রিপোর্ট।',
              descEn: 'Formatted Excel workbook compatible spreadsheet.',
              btnCls: 'bg-emerald-700 text-white',
            },
            {
              id: 'batch_report' as const,
              titleBn: 'ব্যাচ-ভিত্তিক সারাংশ রিপোর্ট',
              titleEn: 'Batch-wise Summary Report',
              descBn: 'প্রতিটি SSC ব্যাচ থেকে মোট কতটি স্মরণিকা এসেছে তার তালিকা।',
              descEn: 'Counts grouped by SSC passing year / class.',
              btnCls: 'bg-sky-700 text-white',
            },
            {
              id: 'category_report' as const,
              titleBn: 'বিভাগ-ভিত্তিক সারাংশ রিপোর্ট',
              titleEn: 'Category-wise Summary Report',
              descBn: 'স্মৃতিচারণ, কবিতা, গল্প ও ইতিহাস অনুযায়ী জমার হিসাব।',
              descEn: 'Breakdown across the 10 souvenir categories.',
              btnCls: 'bg-amber-700 text-white',
            },
            {
              id: 'storage_csv' as const,
              titleBn: 'স্টোরেজ ও কমপ্রেশন রিপোর্ট',
              titleEn: 'Storage & Compression Report',
              descBn: 'মোট ছবি, অডিও ও ডকুমেন্ট সাইজ এবং সাশ্রয়ের বিস্তারিত রিপোর্ট।',
              descEn: 'Original vs compressed savings across all 5 buckets.',
              btnCls: 'bg-slate-700 text-white',
            },
          ].map((rep) => (
            <div key={rep.id} className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between gap-4">
              <div>
                <h4 className="text-sm font-black text-slate-900">{isBn ? rep.titleBn : rep.titleEn}</h4>
                <p className="text-xs text-slate-600 mt-1">{isBn ? rep.descBn : rep.descEn}</p>
              </div>
              <button
                type="button"
                disabled={busyExport !== null}
                onClick={() => handleExport(rep.id)}
                className={`inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-black disabled:opacity-50 ${rep.btnCls}`}
              >
                <Download className="w-4 h-4" />
                {busyExport === rep.id ? (isBn ? 'তৈরি হচ্ছে...' : 'Exporting...') : isBn ? 'ডাউনলোড করুন' : 'Download'}
              </button>
            </div>
          ))}
        </div>
      )}

      {/* ── SECTION 12: SETTINGS, READER CONTROLS, FEATURE SWITCH & CATEGORIES ── */}
      {section === 'settings' && (
        <div className="space-y-5">
          {/* Reader Settings (Super Admin Global Controls) */}
          <div className="bg-white rounded-2xl border-2 border-[#102d46]/20 p-5 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-[#102d46]" />
                  {isBn ? 'ফ্লিপবুক রিডার সেটিংস (Reader Settings)' : 'Reader Settings'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isBn
                    ? 'মোবাইল ফুল-স্ক্রিন ইমারসিভ রিডার, ট্যাবলেট ও ডেস্কটপ লেআউট, সোয়াইপ, জুম এবং কন্টিনিউ রিডিং সুপাবেসে স্থায়ীভাবে নিয়ন্ত্রণ করুন।'
                    : 'Globally configure Immersive Mobile Reader, tablet/desktop page modes, gestures, zoom, and Continue Reading in Supabase.'}
                </p>
              </div>
              <button
                type="button"
                disabled={savingReaderSettings}
                onClick={async () => {
                  setSavingReaderSettings(true);
                  try {
                    await SouvenirService.adminSaveSettings(
                      'souvenir_reader_settings',
                      readerSettings,
                      adminName
                    );
                    setBanner({
                      type: 'ok',
                      msg: isBn
                        ? 'রিডার সেটিংস সুপাবেসে স্থায়ীভাবে সংরক্ষিত হয়েছে।'
                        : 'Reader Settings saved globally in Supabase!',
                    });
                  } catch (err: any) {
                    setBanner({
                      type: 'err',
                      msg: err?.message || 'Failed to save reader settings',
                    });
                  } finally {
                    setSavingReaderSettings(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#102d46] hover:bg-[#0a2135] text-[#f4deb0] text-xs font-black cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4" />
                {savingReaderSettings
                  ? isBn
                    ? 'সংরক্ষণ হচ্ছে...'
                    : 'Saving...'
                  : isBn
                    ? 'রিডার সেটিংস সংরক্ষণ'
                    : 'Save Reader Settings'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                {
                  key: 'immersive_mobile_reader' as const,
                  labelEn: 'Immersive Mobile Reader',
                  labelBn: 'ইমারসিভ ফুল-স্ক্রিন রিডার',
                },
                {
                  key: 'mobile_single_page_mode' as const,
                  labelEn: 'Mobile Single-Page Mode',
                  labelBn: 'মোবাইল এক-পৃষ্ঠা মোড',
                },
                {
                  key: 'adaptive_tablet_layout' as const,
                  labelEn: 'Adaptive Tablet Layout',
                  labelBn: 'অ্যাডাপ্টিভ ট্যাবলেট লেআউট',
                },
                {
                  key: 'desktop_double_page_mode' as const,
                  labelEn: 'Desktop Double-Page Mode',
                  labelBn: 'ডেস্কটপ দুই-পৃষ্ঠা মোড',
                },
                {
                  key: 'page_turn_animation' as const,
                  labelEn: 'Page-Turn Animation',
                  labelBn: 'পৃষ্ঠা উল্টানোর অ্যানিমেশন',
                },
                {
                  key: 'swipe_navigation' as const,
                  labelEn: 'Swipe Navigation',
                  labelBn: 'সোয়াইপ নেভিগেশন',
                },
                {
                  key: 'zoom_controls' as const,
                  labelEn: 'Zoom Controls',
                  labelBn: 'জুম নিয়ন্ত্রণ (A+ / A- / পিঞ্চ)',
                },
                {
                  key: 'minimal_reading_controls' as const,
                  labelEn: 'Minimal Reading Controls',
                  labelBn: 'মিনিমাল রিডিং কন্ট্রোল',
                },
                {
                  key: 'continue_reading_enabled' as const,
                  labelEn: 'Continue Reading',
                  labelBn: 'কন্টিনিউ রিডিং (শেষ পৃষ্ঠা মনে রাখা)',
                },
              ].map((item) => {
                const enabled = Boolean(readerSettings[item.key]);
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() =>
                      setReaderSettings((prev) => ({
                        ...prev,
                        [item.key]: !Boolean(prev[item.key]),
                      }))
                    }
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      enabled
                        ? 'bg-[#102d46]/5 border-[#102d46]/30 text-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <span className="text-xs font-bold">
                      {isBn ? item.labelBn : item.labelEn}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${
                        enabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-300 text-slate-700'
                      }`}
                    >
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Submission Access Control (Global ON/OFF Toggle) */}
          <div className="bg-white rounded-2xl border-2 border-[#732824]/20 p-5 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Smartphone className="w-5 h-5 text-[#732824]" />
                  <h3 className="text-base font-black text-slate-900">
                    {isBn
                      ? 'স্মরণিকা জমা দেওয়ার নিয়ন্ত্রণ (Submission Access Control)'
                      : 'Submission Access Control'}
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-black ${
                      flags.require_registered_mobile
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    }`}
                  >
                    {flags.require_registered_mobile
                      ? isBn
                        ? 'চালু (ON) — শুধু নিবন্ধিত মোবাইল নম্বর'
                        : 'ON — Registered Mobile Required'
                      : isBn
                        ? 'বন্ধ (OFF) — সবার জন্য উন্মুক্ত'
                        : 'OFF — Everyone Can Submit'}
                  </span>
                </div>
                <p className="text-xs font-bold text-slate-700">
                  {isBn
                    ? 'Require Registered Mobile Number (রেজিস্টার্ড মোবাইল নম্বর বাধ্যতামূলক করুন)'
                    : 'Require Registered Mobile Number'}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={Boolean(flags.require_registered_mobile)}
                disabled={savingAccessToggle}
                onClick={async () => {
                  const nextVal = !Boolean(flags.require_registered_mobile);
                  const nextFlags: SouvenirFeatureFlags = { ...flags, require_registered_mobile: nextVal };
                  setSavingAccessToggle(true);
                  try {
                    await SouvenirService.adminSaveSettings('souvenir_feature_flags', nextFlags, adminName);
                    setFlags(nextFlags);
                    setBanner({
                      type: 'ok',
                      msg: nextVal
                        ? isBn
                          ? 'এখন থেকে শুধু নিবন্ধিত মোবাইল নম্বর দিয়েই স্মরণিকা জমা দেওয়া যাবে (গ্লোবাল সেভ সম্পন্ন)।'
                          : 'Enabled globally: Registered Mobile Number is now required to submit Souvenir entries.'
                        : isBn
                          ? 'এখন থেকে সবার জন্য স্মরণিকা জমা উন্মুক্ত করা হয়েছে (গ্লোবাল সেভ সম্পন্ন)।'
                          : 'Disabled globally: Everyone can now submit to the Souvenir without mobile matching.',
                    });
                  } catch (err: any) {
                    setBanner({ type: 'err', msg: err?.message || 'Failed to update access mode' });
                  } finally {
                    setSavingAccessToggle(false);
                  }
                }}
                className={`inline-flex items-center gap-3 px-4 py-2.5 rounded-xl text-xs font-black transition-colors border shadow-sm disabled:opacity-60 cursor-pointer ${
                  flags.require_registered_mobile
                    ? 'bg-[#732824] hover:bg-[#5e1f1c] text-white border-[#5e1f1c]'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300'
                }`}
              >
                <span
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    flags.require_registered_mobile ? 'bg-amber-400' : 'bg-slate-400'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      flags.require_registered_mobile ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </span>
                <span>
                  {savingAccessToggle
                    ? isBn
                      ? 'সংরক্ষণ হচ্ছে...'
                      : 'Saving...'
                    : flags.require_registered_mobile
                      ? isBn
                        ? 'ON — নিবন্ধিত নম্বর চালু আছে'
                        : 'ON — Registered Mobile Required'
                      : isBn
                        ? 'OFF — উন্মুক্ত জমা চালু আছে'
                        : 'OFF — Open to Everyone'}
                </span>
              </button>
            </div>

            <div
              className={`rounded-xl p-3.5 text-xs space-y-1.5 border ${
                flags.require_registered_mobile
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-950'
              }`}
            >
              <p className="font-bold">
                {flags.require_registered_mobile
                  ? isBn
                    ? 'বর্তমান মোড (ON): শুধু পুলিসিয়ান ৬৫ বছর পুনর্মিলনীতে নিবন্ধিত (অনুমোদিত ও পেমেন্ট সম্পন্ন) ব্যক্তিরা তাদের মোবাইল নম্বর দিয়ে স্মরণিকা ফর্ম খুলতে পারবেন। ফর্মে নাম, মোবাইল নম্বর, ব্যাচ এবং ইমেইল (থাকলে) স্বয়ংক্রিয়ভাবে পূরণ হয়ে যাবে।'
                    : 'Current Mode (ON): Only eligible participants registered for PLSC 65 Years Reunion (approved/paid) can unlock the submission form using their registered mobile number. Name, mobile, batch, and available email auto-fill automatically.'
                  : isBn
                    ? 'বর্তমান মোড (OFF): নিবন্ধন যাচাই ছাড়াই যে কেউ সরাসরি স্মরণিকা ফর্ম পূরণ করে জমা দিতে পারবেন। পূর্বের সকল জমাকৃত স্মরণিকা অপরিবর্তিত থাকবে।'
                    : 'Current Mode (OFF): Everyone can access the submission form directly without registration mobile matching. Existing submissions remain unaffected when toggling modes.'}
              </p>
              <p className="text-[11px] opacity-85">
                {isBn
                  ? 'গোপনীয়তা ও নিরাপত্তা নোট: ওটিপি (OTP) বা লগইন ছাড়া মোবাইল নম্বর ম্যাচিং শুধুমাত্র রেজিস্ট্রেশন যোগ্যতা যাচাই করে—এটি মোবাইল নম্বর মালিকানা প্রমাণ করে না। তাই রেজিস্ট্রেশন ডাটাবেজে কোনো পরিবর্তন করা হয় না, শুধুমাত্র ন্যূনতম তথ্য প্রদর্শিত হয় এবং সার্ভার-সাইড রেট লিমিট প্রযোজ্য থাকে।'
                  : 'Privacy & Security Note: Without OTP or login, mobile number matching confirms registration eligibility rather than cryptographic phone ownership. Lookups are strictly read-only, rate-limited, hide payment/address/guardian private data, and never modify registration records.'}
              </p>
            </div>
          </div>

          {/* Feature Flag & Media Compression Settings */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-base font-black text-slate-900">
              {isBn ? 'স্মরণিকা সিস্টেম সেটিংস ও কমপ্রেশন নীতি' : 'Souvenir System Settings & Media Policy'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { key: 'souvenir_enabled' as const, labelBn: 'সম্পূর্ণ স্মরণিকা সিস্টেম চালু (Feature Flag)', labelEn: 'Souvenir System Enabled (Feature Flag)' },
                { key: 'public_submissions_enabled' as const, labelBn: 'পাবলিক স্মরণিকা জমা চালু', labelEn: 'Public Submissions Open' },
                { key: 'public_reading_enabled' as const, labelBn: 'পাবলিক স্মরণিকা পড়া চালু', labelEn: 'Public Reading Open' },
                { key: 'contributor_editing_enabled' as const, labelBn: 'লেখক কর্তৃক টোকেন এডিট চালু', labelEn: 'Allow Contributor Edits' },
                { key: 'require_captcha_challenge' as const, labelBn: 'স্প্যাম প্রতিরোধ চ্যালেঞ্জ (CAPTCHA)', labelEn: 'Require Spam Challenge' },
              ].map((sw) => (
                <label
                  key={sw.key}
                  className="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer"
                >
                  <span className="text-xs font-bold text-slate-800">{isBn ? sw.labelBn : sw.labelEn}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(flags[sw.key])}
                    onChange={(e) => setFlags((f) => ({ ...f, [sw.key]: e.target.checked }))}
                    className="w-4 h-4 accent-[#732824]"
                  />
                </label>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
              <label className="text-xs font-bold text-slate-700 space-y-1">
                <span>{isBn ? 'সর্বোচ্চ ছবির মাপ (px)' : 'Max Image Dimension (px)'}</span>
                <input
                  type="number"
                  value={mediaPolicy.image_max_dimension}
                  onChange={(e) => setMediaPolicy((p) => ({ ...p, image_max_dimension: Number(e.target.value) || 1920 }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </label>
              <label className="text-xs font-bold text-slate-700 space-y-1">
                <span>{isBn ? 'WebP কোয়ালিটি (%)' : 'WebP Quality (%)'}</span>
                <input
                  type="number"
                  min={50}
                  max={95}
                  value={mediaPolicy.image_webp_quality}
                  onChange={(e) => setMediaPolicy((p) => ({ ...p, image_webp_quality: Number(e.target.value) || 82 }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </label>
              <label className="text-xs font-bold text-slate-700 space-y-1">
                <span>{isBn ? 'অডিও সর্বোচ্চ সময় (সেকেন্ড)' : 'Max Audio Duration (sec)'}</span>
                <input
                  type="number"
                  value={mediaPolicy.max_audio_duration_seconds}
                  onChange={(e) =>
                    setMediaPolicy((p) => ({ ...p, max_audio_duration_seconds: Number(e.target.value) || 180 }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </label>
              <label className="text-xs font-bold text-slate-700 space-y-1 flex flex-col justify-end">
                <span className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={mediaPolicy.retain_print_quality_originals}
                    onChange={(e) =>
                      setMediaPolicy((p) => ({ ...p, retain_print_quality_originals: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#732824]"
                  />
                  {isBn ? 'প্রিন্ট-কোয়ালিটি মূল ছবি রাখুন' : 'Retain Print Originals'}
                </span>
              </label>
            </div>

            <button
              type="button"
              onClick={async () => {
                await Promise.all([
                  SouvenirService.adminSaveSettings('souvenir_feature_flags', flags, adminName),
                  SouvenirService.adminSaveSettings('souvenir_media_policy', mediaPolicy, adminName),
                ]);
                setBanner({ type: 'ok', msg: isBn ? 'সেটিংস সংরক্ষণ করা হয়েছে।' : 'Settings saved!' });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black"
            >
              <Save className="w-4 h-4" />
              {isBn ? 'সেটিংস সংরক্ষণ করুন' : 'Save Settings'}
            </button>
          </div>

          {/* Categories Manager */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
            <h3 className="text-base font-black text-slate-900">
              {isBn ? 'বিভাগ ব্যবস্থাপনা (Categories)' : 'Manage Souvenir Categories'}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
              <input
                type="text"
                value={newCatSlug}
                onChange={(e) => setNewCatSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
                placeholder="slug (e.g. sports-memories)"
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              />
              <input
                type="text"
                value={newCatBn}
                onChange={(e) => setNewCatBn(e.target.value)}
                placeholder={isBn ? 'বাংলা নাম' : 'Bangla Name'}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              />
              <input
                type="text"
                value={newCatEn}
                onChange={(e) => setNewCatEn(e.target.value)}
                placeholder={isBn ? 'ইংরেজি নাম' : 'English Name'}
                className="px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newCatSlug || !newCatBn) return;
                  await SouvenirService.adminUpsertCategory(
                    {
                      id: newCatSlug,
                      nameBn: newCatBn,
                      nameEn: newCatEn || newCatBn,
                      sealNumber: categories.length + 1,
                      sortOrder: categories.length + 1,
                      isEnabled: true,
                    },
                    adminName
                  );
                  setNewCatSlug('');
                  setNewCatBn('');
                  setNewCatEn('');
                  await loadBootstrapData();
                }}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#732824] text-white text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                {isBn ? 'নতুন বিভাগ যোগ' : 'Add Category'}
              </button>
            </div>

            <div className="divide-y divide-slate-100">
              {categories.map((cat) => (
                <div key={cat.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-black text-slate-900 mr-2">
                      {cat.sortOrder}. {cat.nameBn}
                    </span>
                    <span className="text-slate-500">({cat.nameEn}) • [{cat.id}]</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await SouvenirService.adminUpsertCategory({ ...cat, isEnabled: !cat.isEnabled }, adminName);
                      await loadBootstrapData();
                    }}
                    className={`px-3 py-1 rounded-full font-bold ${
                      cat.isEnabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {cat.isEnabled ? (isBn ? 'চালু আছে' : 'Enabled') : isBn ? 'বন্ধ আছে' : 'Disabled'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── SECTION: APPROVED — WAITING FOR PUBLICATION QUEUE ───────────────── */}
      {section === 'waiting_queue' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-base sm:text-lg font-black text-slate-900">
                {isBn ? 'অনুমোদিত — প্রকাশনার অপেক্ষায় (Waiting Queue)' : 'Approved — Waiting for Publication'}
              </h3>
              <p className="text-xs text-slate-600">
                {isBn
                  ? 'শিক্ষক ও শিক্ষার্থী কর্মীদের অনুমোদিত লেখাসমূহ এখানে জমা আছে। আপনার চূড়ান্ত প্রকাশনার আগ পর্যন্ত এগুলো জনসম্মুখে দেখা যাবে না।'
                  : 'Submissions approved by teachers/students await your final page placement & publication here.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={waitingTargetPageId}
                onChange={(e) => setWaitingTargetPageId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
              >
                <option value="">{isBn ? 'বর্তমান / ডিফল্ট পৃষ্ঠায়' : 'Auto / Existing Page'}</option>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {isBn ? `পৃষ্ঠা ${p.pageNumber}: ${p.titleBn}` : `Page ${p.pageNumber}: ${p.titleEn}`}
                  </option>
                ))}
              </select>
              {waitingSelected.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const cnt = await SouvenirService.adminBulkPublishWaiting(waitingSelected, waitingTargetPageId || null, adminName);
                    setWaitingSelected([]);
                    setBanner({ type: 'ok', msg: `${cnt}টি স্মরণিকা সরাসরি প্রকাশিত হয়েছে!` });
                    await Promise.all([loadBootstrapData(), loadWaitingQueue()]);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black"
                >
                  {isBn ? `নির্বাচিত ${waitingSelected.length}টি প্রকাশ করুন` : `Bulk Publish (${waitingSelected.length})`}
                </button>
              )}
              <button type="button" onClick={() => void loadWaitingQueue()} className="p-2 rounded-xl border text-xs">
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {waitingItems.length === 0 ? (
            <p className="py-10 text-center text-xs font-bold text-slate-500">
              {isBn ? 'প্রকাশনার অপেক্ষায় কোনো স্মরণিকা নেই।' : 'No approved submissions currently waiting for publication.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b text-slate-500 font-black uppercase text-[10px]">
                    <th className="p-2.5">
                      <input
                        type="checkbox"
                        checked={waitingItems.length > 0 && waitingSelected.length === waitingItems.length}
                        onChange={(e) => setWaitingSelected(e.target.checked ? waitingItems.map((i) => i.id) : [])}
                      />
                    </th>
                    <th className="p-2.5">{isBn ? 'শিরোনাম ও লেখক' : 'Title & Contributor'}</th>
                    <th className="p-2.5">{isBn ? 'অনুমোদনকারী' : 'Approved By'}</th>
                    <th className="p-2.5">{isBn ? 'সময় (ঢাকা)' : 'Approved Time'}</th>
                    <th className="p-2.5">{isBn ? 'অবস্থা' : 'Stage'}</th>
                    <th className="p-2.5 text-right">{isBn ? 'কার্যক্রম' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {waitingItems.map((w) => (
                    <tr key={w.id} className="hover:bg-amber-50/40">
                      <td className="p-2.5">
                        <input
                          type="checkbox"
                          checked={waitingSelected.includes(w.id)}
                          onChange={(e) =>
                            setWaitingSelected((prev) => (e.target.checked ? [...prev, w.id] : prev.filter((id) => id !== w.id)))
                          }
                        />
                      </td>
                      <td className="p-2.5">
                        <p className="font-black text-slate-900">{w.title}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {w.trackingId} · {w.contributorName} {w.sscBatch ? `(${w.sscBatch})` : ''}
                        </p>
                      </td>
                      <td className="p-2.5 font-bold text-indigo-700">{w.approvedByStaffName}</td>
                      <td className="p-2.5 text-slate-500">
                        {w.approvedAt ? formatDhakaDateTime(w.approvedAt, uiLang) : '—'}
                      </td>
                      <td className="p-2.5">
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-black">
                          Waiting for Publication
                        </span>
                      </td>
                      <td className="p-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setActiveSubId(w.id)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold hover:bg-slate-100"
                        >
                          {isBn ? 'পর্যালোচনা / তুলনা' : 'Review / Diff'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await SouvenirService.adminModeratePublish(w.id, 'approve_publish', {
                              pageId: waitingTargetPageId || w.assignedPageId || null,
                              reason: 'Published from Waiting Queue',
                              adminName,
                            });
                            setBanner({ type: 'ok', msg: `"${w.title}" প্রকাশিত হয়েছে!` });
                            await Promise.all([loadBootstrapData(), loadWaitingQueue()]);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black"
                        >
                          {isBn ? 'প্রকাশ করুন (Publish)' : 'Publish Now'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── SECTION: SOUVENIR STAFF MANAGEMENT (SHARED MODULE) ─────────────── */}
      {section === 'staff_management' && (
        <div className="space-y-4">
          <SouvenirStaffManagementPanel language={uiLang} adminName={adminName} />

          {/* Category-Wide Staff Assignment Box */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#732824]" />
              {isBn ? 'বিভাগভিত্তিক কর্মী দায়িত্ব বণ্টন (Category Assignment)' : 'Category-Based Staff Assignment'}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
              <select
                id="cat-assign-staff"
                value={bulkStaffId}
                onChange={(e) => setBulkStaffId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold"
              >
                <option value="">{isBn ? 'কর্মী নির্বাচন করুন...' : 'Select Staff Member...'}</option>
                {staffOptions.map((st) => (
                  <option key={st.id} value={st.id}>{st.fullName} ({st.classification})</option>
                ))}
              </select>
              <select
                id="cat-assign-cat"
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold"
              >
                <option value="">{isBn ? 'স্মরণিকা বিভাগ নির্বাচন...' : 'Select Category...'}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{isBn ? c.nameBn : c.nameEn}</option>
                ))}
              </select>
              <button
                type="button"
                disabled={!bulkStaffId || !bulkCategory}
                onClick={async () => {
                  await SouvenirService.adminAssignStaff({
                    staffId: bulkStaffId,
                    categoryId: bulkCategory,
                    adminName,
                  });
                  setBanner({ type: 'ok', msg: isBn ? 'বিভাগভিত্তিক দায়িত্ব প্রদান সম্পন্ন হয়েছে।' : 'Category assigned cleanly.' });
                }}
                className="px-4 py-2 rounded-xl bg-[#732824] text-white font-black disabled:opacity-40"
              >
                {isBn ? 'বিভাগের দায়িত্ব দিন' : 'Assign Category'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── SECTION: STAFF ACTIVITY DASHBOARD ───────────────────────────────── */}
      {section === 'staff_activity' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
            <h3 className="text-base font-black text-slate-900">
              {isBn ? 'শিক্ষক ও শিক্ষার্থী কর্মীদের কার্যক্রম ড্যাশবোর্ড' : 'Souvenir Staff Activity Monitoring'}
            </h3>
            <button type="button" onClick={() => void loadStaffActivity()} className="px-3 py-1.5 rounded-xl border text-xs font-bold">
              <RefreshCw className="w-3.5 h-3.5 inline mr-1" /> Refresh
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <select value={actFilterStaffId} onChange={(e) => setActFilterStaffId(e.target.value)} className="px-2.5 py-2 rounded-xl border bg-white font-bold">
              <option value="">All Staff</option>
              {staffOptions.map((st) => (
                <option key={st.id} value={st.id}>{st.fullName}</option>
              ))}
            </select>
            <select value={actFilterClass} onChange={(e) => setActFilterClass(e.target.value)} className="px-2.5 py-2 rounded-xl border bg-white font-bold">
              <option value="">All Classifications</option>
              <option value="teacher">Teacher</option>
              <option value="student">Student</option>
            </select>
            <select value={actFilterAction} onChange={(e) => setActFilterAction(e.target.value)} className="px-2.5 py-2 rounded-xl border bg-white font-bold">
              <option value="">All Actions</option>
              <option value="STAFF_LOGIN">Login</option>
              <option value="STAFF_EDIT">Edit Content</option>
              <option value="STAFF_APPROVE">Approve</option>
              <option value="STAFF_REJECT">Reject</option>
              <option value="STAFF_CORRECTION">Request Correction</option>
            </select>
            <div className="flex gap-1">
              <input value={actSearch} onChange={(e) => setActSearch(e.target.value)} placeholder="Search Tracking ID / Staff..." className="flex-1 px-2.5 py-2 rounded-xl border" />
              <button type="button" onClick={() => void loadStaffActivity()} className="px-3 py-2 rounded-xl bg-[#732824] text-white font-bold">Go</button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b text-slate-500 font-black">
                  <th className="p-2.5">Time (Dhaka)</th>
                  <th className="p-2.5">Staff Member</th>
                  <th className="p-2.5">Action</th>
                  <th className="p-2.5">Submission</th>
                  <th className="p-2.5">Notes / Revision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staffActivityRows.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50">
                    <td className="p-2.5 text-slate-500 whitespace-nowrap">{formatDhakaDateTime(a.createdAt, uiLang)}</td>
                    <td className="p-2.5 font-bold">{a.staffName} <span className="text-[10px] text-slate-500">({a.classification})</span></td>
                    <td className="p-2.5 font-mono font-bold text-[#732824]">{a.action}</td>
                    <td className="p-2.5 font-mono">{a.trackingId || '—'}</td>
                    <td className="p-2.5 text-slate-600">{a.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── SECTION 13: AUDIT LOGS ──────────────────────────────────────────── */}
      {section === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900">
              {isBn ? 'সম্পূর্ণ কার্যক্রমের ইতিহাস (Audit Logs)' : 'Souvenir Audit History'}
            </h3>
            <button
              type="button"
              onClick={() => switchSection('audit')}
              className="text-xs font-bold text-slate-600 hover:text-slate-900 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
          <div className="overflow-x-auto max-h-[540px]">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-black">
                  <th className="p-3">Time (Dhaka)</th>
                  <th className="p-3">Actor</th>
                  <th className="p-3">Action</th>
                  <th className="p-3">Resource</th>
                  <th className="p-3">Details / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="p-3 whitespace-nowrap text-slate-500">{formatDhakaDateTime(log.createdAt, uiLang)}</td>
                    <td className="p-3 font-bold text-slate-800">
                      {log.actorName} ({log.actorType})
                    </td>
                    <td className="p-3 font-mono font-bold text-[#732824]">{log.action}</td>
                    <td className="p-3 font-mono text-slate-600">
                      {log.resourceType}:{log.resourceId.slice(0, 12)}
                    </td>
                    <td className="p-3 text-slate-600">
                      {log.reason || (log.newState ? JSON.stringify(log.newState) : '—')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detailed Editorial Review & Moderation Modal */}
      {activeSubId && (
        <SouvenirSubmissionModal
          submissionId={activeSubId}
          categories={categories}
          pages={pages}
          mediaPolicy={mediaPolicy}
          adminName={adminName}
          uiLang={uiLang}
          simpleMode={simpleMode}
          onClose={() => setActiveSubId(null)}
          onChanged={(msg) => {
            if (msg) setBanner({ type: 'ok', msg });
            loadBootstrapData();
            loadSubmissionsList();
          }}
        />
      )}
    </div>
  );
};
