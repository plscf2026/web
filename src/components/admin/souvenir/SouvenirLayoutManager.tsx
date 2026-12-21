import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  GripVertical,
  History,
  Layers,
  Lock,
  Monitor,
  Palette,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Scissors,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Image as ImageIcon,
  Wand2,
} from 'lucide-react';
import {
  SouvenirBookPresentationConfig,
  SouvenirChapterModel,
  SouvenirCoverSnapshot,
  SouvenirEdition,
  SouvenirImagePlacement,
  SouvenirImageSize,
  SouvenirLayoutRevision,
  SouvenirPageAssignmentMeta,
  SouvenirPageLayoutMetadata,
  SouvenirPageModel,
  SouvenirPageSpacing,
  SouvenirPageTemplate,
  SouvenirPublicationVersion,
  SouvenirSubmission,
  SouvenirTextAlignment,
  SouvenirVisualTheme,
} from '../../../types/souvenir';
import { SouvenirService } from '../../../services/souvenirService';
import { formatDhakaDateTime } from '../../../utils/souvenirMedia';
import {
  generateSmartAutoLayoutPlan,
  getTemplateMeta,
  HERITAGE_VISUAL_THEMES,
  regenerateChapterLayout,
  regenerateSinglePageLayout,
  SmartAutoLayoutPlan,
  SOUVENIR_TEMPLATES,
} from '../../../utils/souvenirEditorialEngine';
import { SouvenirTemplateThumbnail } from './SouvenirTemplateThumbnail';
import { SouvenirMagazinePagePreview } from '../../souvenir/SouvenirMagazinePagePreview';

interface LayoutItem {
  id: string;
  pageId: string;
  submissionId: string;
  positionRank: number;
  partIndex: number;
  partTotal: number;
  charOffsetStart: number;
  charOffsetEnd?: number | null;
  isFeaturedOnPage: boolean;
  submission: SouvenirSubmission;
}

interface SouvenirLayoutManagerProps {
  uiLang: 'bn' | 'en';
  adminName: string;
  simpleMode: boolean;
  onOpenPreview: (pageId?: string) => void;
  onOpenSubmission: (submissionId: string) => void;
}

type StudioMode = 'hybrid' | 'auto' | 'manual';
type StudioPanelTab = 'composer' | 'templates' | 'chapters' | 'cover' | 'revisions';

export const SouvenirLayoutManager: React.FC<SouvenirLayoutManagerProps> = ({
  uiLang,
  adminName,
  simpleMode,
  onOpenPreview,
  onOpenSubmission,
}) => {
  const isBn = uiLang === 'bn';
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [edition, setEdition] = useState<SouvenirEdition | null>(null);
  const [chapters, setChapters] = useState<SouvenirChapterModel[]>([]);
  const [pages, setPages] = useState<SouvenirPageModel[]>([]);
  const [items, setItems] = useState<LayoutItem[]>([]);
  const [unassigned, setUnassigned] = useState<SouvenirSubmission[]>([]);
  const [allApprovedPool, setAllApprovedPool] = useState<SouvenirSubmission[]>([]);
  const [versions, setVersions] = useState<SouvenirPublicationVersion[]>([]);
  const [layoutRevisions, setLayoutRevisions] = useState<SouvenirLayoutRevision[]>([]);
  const [bookConfig, setBookConfig] = useState<SouvenirBookPresentationConfig>({
    coverTitleBn: 'স্মরণিকা গ্রন্থ',
    coverTitleEn: 'The Grand Souvenir Book',
    coverSubtitleBn: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭',
    coverSubtitleEn: 'Police Lines School & College, Faridpur',
    reunionYear: '1962 — 2027',
    emblemBadgeText: '65 YEARS OF HERITAGE • EST. 1962',
    mottoBn: 'ঐতিহ্যের সোপানে প্রাণের মিলন',
    mottoEn: 'Vintage Soul. Modern Art. Timeless Memories.',
    welcomeHeadingBn: 'প্রাণের বিদ্যাপীঠে স্বাগতম',
    welcomeHeadingEn: 'Welcome Home to Our Alma Mater',
    welcomeMessageBn: '',
    welcomeMessageEn: '',
    editorialNoteHeadingBn: 'সম্পাদকীয় কথা',
    editorialNoteHeadingEn: 'Editorial Foreword',
    editorialNoteAuthorBn: 'স্মরণিকা সম্পাদনা পরিষদ',
    editorialNoteAuthorEn: 'Editorial Board',
    editorialNoteBodyBn: '',
    editorialNoteBodyEn: '',
    desktopArtworkUrl: '/assets/souvenir/cover/desktop-bg.webp',
    mobileArtworkUrl: '/assets/souvenir/cover/mobile-bg.webp',
    schoolLogoUrl: '/assets/school_logo.png',
    schoolPhotoUrl: '/assets/homepage/hero_panorama.jpg',
    anniversaryTitleBn: '৬৫ বছর পূর্তি স্মরণিকা',
    anniversaryTitleEn: '65 Years Souvenir',
    anniversaryEstEn: 'ESTD. 1962',
  });
  const [coverDraft, setCoverDraft] = useState<SouvenirBookPresentationConfig | null>(null);
  const [coverHistory, setCoverHistory] = useState<SouvenirCoverSnapshot[]>([]);
  const [coverPublishLabel, setCoverPublishLabel] = useState('');
  const [coverPreviewMode, setCoverPreviewMode] = useState<'desktop' | 'mobile'>('desktop');
  const [uploadingAsset, setUploadingAsset] = useState<'desktop' | 'mobile' | 'logo' | 'photo' | null>(null);

  const [studioMode, setStudioMode] = useState<StudioMode>('hybrid');
  const [studioTab, setStudioTab] = useState<StudioPanelTab>('composer');
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');

  // Auto Layout Draft Preview state (never auto-publishes!)
  const [autoPlan, setAutoPlan] = useState<SmartAutoLayoutPlan | null>(null);
  const [includeChapterDividers, setIncludeChapterDividers] = useState(true);

  // Pool filter (scales cleanly to 2,000-5,000+ records)
  const [poolSearch, setPoolSearch] = useState('');
  const [tplFilterGroup, setTplFilterGroup] = useState<string>('all');

  // Undo / Redo layout snapshots
  const [undoLayouts, setUndoLayouts] = useState<Array<{ submissionId: string; pageId: string; positionRank: number }[]>>([]);
  const [redoLayouts, setRedoLayouts] = useState<Array<{ submissionId: string; pageId: string; positionRank: number }[]>>([]);

  // New Page Form
  const [showNewPageForm, setShowNewPageForm] = useState(false);
  const [newPageTitleBn, setNewPageTitleBn] = useState('');
  const [newPageTitleEn, setNewPageTitleEn] = useState('');
  const [newPageTemplate, setNewPageTemplate] = useState<SouvenirPageTemplate>('featured_story');
  const [newPageChapterId, setNewPageChapterId] = useState<string>('');

  // New Chapter Form
  const [editingChapter, setEditingChapter] = useState<Partial<SouvenirChapterModel> | null>(null);

  // Drag & Drop & inline position
  const [dragSubId, setDragSubId] = useState<string | null>(null);
  const [positionDrafts, setPositionDrafts] = useState<Record<string, string>>({});

  const loadWorkspace = async () => {
    setLoading(true);
    try {
      const [ws, coverMgr] = await Promise.all([
        SouvenirService.adminFetchLayoutWorkspace(),
        SouvenirService.adminFetchCoverManager().catch(() => null),
      ]);
      setEdition(ws.edition);
      setChapters(ws.chapters);
      setPages(ws.pages);
      setItems(ws.items);
      setUnassigned(ws.unassignedApproved);
      setAllApprovedPool(ws.allApprovedPool);
      setVersions(ws.versions);
      setLayoutRevisions(ws.layoutRevisions);
      const publishedCfg = coverMgr?.published || ws.bookConfig;
      if (publishedCfg) setBookConfig((prev) => ({ ...prev, ...publishedCfg }));
      const draftCfg = coverMgr?.draft || publishedCfg;
      if (draftCfg) setCoverDraft((prev) => ({ ...(prev || bookConfig), ...draftCfg }));
      if (coverMgr?.history) setCoverHistory(coverMgr.history);
      if ((!selectedPageId || !ws.pages.some((p) => p.id === selectedPageId)) && ws.pages[0]) {
        setSelectedPageId(ws.pages[0].id);
      }
      if (!newPageChapterId && ws.chapters[0]) {
        setNewPageChapterId(ws.chapters[0].id);
      }
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Failed to load Editorial Design Studio' });
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    void loadWorkspace();
  }, []);

  const currentSnapshot = () =>
    items.map((it) => ({
      submissionId: it.submissionId,
      pageId: it.pageId,
      positionRank: it.positionRank,
    }));

  const pushUndoSnapshot = () => {
    setUndoLayouts((prev) => [...prev.slice(-15), currentSnapshot()]);
    setRedoLayouts([]);
  };

  const pageItems = useMemo(
    () =>
      items
        .filter((i) => i.pageId === selectedPageId)
        .sort((a, b) => a.positionRank - b.positionRank || a.partIndex - b.partIndex),
    [items, selectedPageId]
  );

  const selectedPage = pages.find((p) => p.id === selectedPageId) || null;
  const selectedPageTplMeta = selectedPage ? getTemplateMeta(selectedPage.layoutTemplate) : null;

  const filteredUnassigned = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    const list = q
      ? unassigned.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.contributorName.toLowerCase().includes(q) ||
            s.sscBatch.toLowerCase().includes(q) ||
            s.trackingId.toLowerCase().includes(q)
        )
      : unassigned;
    return list.slice(0, 60); // Render window for snappy DOM even at 5,000 rows
  }, [unassigned, poolSearch]);

  const moveItemSingleRow = async (submissionId: string, targetPageId: string, newRank: number) => {
    if (!edition) return;
    pushUndoSnapshot();
    setBusy(true);
    try {
      await SouvenirService.adminMoveItem(edition.id, submissionId, targetPageId, newRank, adminName);
      await loadWorkspace();
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Move failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleReorderWithinPage = async (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= pageItems.length || !selectedPage || !edition) return;
    const moving = pageItems[fromIdx];
    const withoutMoving = pageItems.filter((_, i) => i !== fromIdx);
    let targetRank = 1000;
    if (toIdx === 0) {
      targetRank = (withoutMoving[0]?.positionRank || 2000) - 1000;
    } else if (toIdx >= withoutMoving.length) {
      targetRank = (withoutMoving[withoutMoving.length - 1]?.positionRank || 0) + 1000;
    } else {
      const before = withoutMoving[toIdx - 1].positionRank;
      const after = withoutMoving[toIdx].positionRank;
      targetRank = Math.round((before + after) / 2);
      if (targetRank === before || targetRank === after) {
        const reordered = [...withoutMoving];
        reordered.splice(toIdx, 0, moving);
        setBusy(true);
        pushUndoSnapshot();
        try {
          for (let i = 0; i < reordered.length; i++) {
            await SouvenirService.adminMoveItem(edition.id, reordered[i].submissionId, selectedPage.id, (i + 1) * 1000, adminName);
          }
          await loadWorkspace();
        } finally {
          setBusy(false);
        }
        return;
      }
    }
    await moveItemSingleRow(moving.submissionId, selectedPage.id, targetRank);
  };

  const handleUndo = async () => {
    if (!undoLayouts.length || !edition) return;
    const prev = undoLayouts[undoLayouts.length - 1];
    setRedoLayouts((r) => [...r, currentSnapshot()]);
    setUndoLayouts((u) => u.slice(0, -1));
    setBusy(true);
    try {
      for (const item of prev) {
        await SouvenirService.adminMoveItem(edition.id, item.submissionId, item.pageId, item.positionRank, adminName);
      }
      await loadWorkspace();
      setBanner({ type: 'ok', msg: isBn ? 'পূর্বের অবস্থান ফিরে আনা হয়েছে।' : 'Restored previous item order.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRedo = async () => {
    if (!redoLayouts.length || !edition) return;
    const next = redoLayouts[redoLayouts.length - 1];
    setUndoLayouts((u) => [...u, currentSnapshot()]);
    setRedoLayouts((r) => r.slice(0, -1));
    setBusy(true);
    try {
      for (const item of next) {
        await SouvenirService.adminMoveItem(edition.id, item.submissionId, item.pageId, item.positionRank, adminName);
      }
      await loadWorkspace();
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateSmartAutoPlan = () => {
    const lockedPages = pages.filter((p) => Boolean(p.layoutMetadata?.isLocked));
    const lockedIds = new Set(lockedPages.map((p) => p.id));
    const lockedAssignments: SouvenirPageAssignmentMeta[] = items
      .filter((it) => lockedIds.has(it.pageId))
      .map((it) => ({
        pageId: it.pageId,
        submissionId: it.submissionId,
        positionRank: it.positionRank,
        partIndex: it.partIndex,
        partTotal: it.partTotal,
        charOffsetStart: it.charOffsetStart,
        charOffsetEnd: it.charOffsetEnd ?? null,
        isFeaturedOnPage: it.isFeaturedOnPage,
      }));
    const plan = generateSmartAutoLayoutPlan(allApprovedPool, chapters, {
      includeChapterDividers,
      startPageNumber: 1,
      lockedPages,
      lockedAssignments,
    });
    setAutoPlan(plan);
    setBanner({
      type: 'ok',
      msg: isBn
        ? `SMART AUTO LAYOUT সম্পন্ন: ${plan.stats.totalSubmissions}টি লেখা → ${plan.stats.totalPages}টি পৃষ্ঠা (${plan.stats.lockedPagesPreserved}টি লকড পাতা অক্ষত, ${plan.stats.templateVarietyCount}টি ভিন্ন টেমপ্লেট, ${plan.stats.continuationSplits}টি দীর্ঘ রচনা বিভাজন)। নিচে প্রিভিউ দেখে "Draft হিসেবে সংরক্ষণ করুন" ক্লিক করুন।`
        : `SMART AUTO LAYOUT ready: ${plan.stats.totalSubmissions} submissions → ${plan.stats.totalPages} pages (${plan.stats.lockedPagesPreserved} locked preserved, ${plan.stats.templateVarietyCount} templates, ${plan.stats.continuationSplits} splits). Review and Save as Draft.`,
    });
  };

  const handleTogglePageLock = async (pg: SouvenirPageModel) => {
    setBusy(true);
    try {
      const nextLocked = !pg.layoutMetadata?.isLocked;
      await SouvenirService.adminUpdatePage(pg.id, {
        layoutMetadata: { ...(pg.layoutMetadata || {}), isLocked: nextLocked },
      });
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn
          ? nextLocked
            ? `পৃষ্ঠা ${pg.pageNumber} লক করা হয়েছে — Smart Auto Layout এটি পরিবর্তন করবে না।`
            : `পৃষ্ঠা ${pg.pageNumber} আনলক করা হয়েছে।`
          : nextLocked
            ? `Page ${pg.pageNumber} locked — protected from Smart Auto Layout regeneration.`
            : `Page ${pg.pageNumber} unlocked.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Failed to update lock status' });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdatePageMetadata = async (
    pg: SouvenirPageModel,
    patch: Partial<SouvenirPageLayoutMetadata>
  ) => {
    const nextMeta: SouvenirPageLayoutMetadata = {
      ...(pg.layoutMetadata || {}),
      ...patch,
      typography: {
        ...(pg.layoutMetadata?.typography || {}),
        ...(patch.typography || {}),
      },
    };
    setPages((prev) => prev.map((x) => (x.id === pg.id ? { ...x, layoutMetadata: nextMeta } : x)));
    try {
      await SouvenirService.adminUpdatePage(pg.id, { layoutMetadata: nextMeta });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Failed to save page style' });
      await loadWorkspace();
    }
  };

  const handleRegenerateSinglePage = async (pg: SouvenirPageModel) => {
    if (pg.layoutMetadata?.isLocked) {
      setBanner({
        type: 'err',
        msg: isBn ? 'এই পৃষ্ঠাটি লক করা। প্রথমে আনলক করুন।' : 'This page is locked. Unlock it first to regenerate.',
      });
      return;
    }
    const pageSubs = items.filter((it) => it.pageId === pg.id).map((it) => it.submission);
    const updated = regenerateSinglePageLayout(pg, pageSubs);
    if (!updated) {
      setBanner({
        type: 'err',
        msg: isBn ? 'পুনর্বিন্যাসের জন্য এই পৃষ্ঠায় কোনো লেখা নেই।' : 'No entries on this page to regenerate.',
      });
      return;
    }
    setBusy(true);
    try {
      await SouvenirService.adminUpdatePage(pg.id, {
        layoutTemplate: updated.layoutTemplate,
        layoutMetadata: updated.layoutMetadata,
      });
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn
          ? `পৃষ্ঠা ${pg.pageNumber} স্মার্টভাবে পুনর্বিন্যস্ত হয়েছে (${updated.layoutTemplate})।`
          : `Regenerated Page ${pg.pageNumber} layout (${updated.layoutTemplate}).`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Page regeneration failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateChapter = async (chapterId: string) => {
    if (!edition) return;
    setBusy(true);
    try {
      const assignMetas: SouvenirPageAssignmentMeta[] = items.map((it) => ({
        pageId: it.pageId,
        submissionId: it.submissionId,
        positionRank: it.positionRank,
        partIndex: it.partIndex,
        partTotal: it.partTotal,
        charOffsetStart: it.charOffsetStart,
        charOffsetEnd: it.charOffsetEnd ?? null,
        isFeaturedOnPage: it.isFeaturedOnPage,
      }));
      const plan = regenerateChapterLayout(
        chapterId,
        allApprovedPool,
        chapters,
        pages,
        assignMetas,
        { includeChapterDividers: false }
      );
      setAutoPlan({
        pages: plan.pages,
        assignments: plan.assignments,
        stats: {
          totalSubmissions: allApprovedPool.length,
          totalPages: plan.pages.length,
          lockedPagesPreserved: plan.skippedLockedCount,
          templateVarietyCount: new Set(plan.pages.map((p) => p.layoutTemplate)).size,
          consecutiveRepeatViolationsFixed: 0,
          continuationSplits: 0,
          chaptersCovered: 1,
        },
      });
      setBanner({
        type: 'ok',
        msg: isBn
          ? `অধ্যায়ের ${plan.affectedCount}টি আনলকড পাতা পুনর্বিন্যস্ত হয়েছে (${plan.skippedLockedCount}টি লকড পাতা অক্ষত)। Draft সংরক্ষণ করতে Apply করুন।`
          : `Regenerated ${plan.affectedCount} unlocked chapter page(s) (${plan.skippedLockedCount} locked skipped). Review & Save as Draft.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Chapter regeneration failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddDedicatedPhotoPage = async (afterPage?: SouvenirPageModel) => {
    if (!edition) return;
    setBusy(true);
    try {
      const nextNum = pages.reduce((m, x) => Math.max(m, x.pageNumber), 0) + 1;
      const newId = await SouvenirService.adminCreatePage(
        edition.id,
        {
          pageNumber: nextNum,
          titleBn: 'আলোকচিত্র গ্যালারি',
          titleEn: 'Dedicated Photography Page',
          subtitleBn: '',
          subtitleEn: '',
          layoutTemplate: 'full_page_photography',
          chapterId: afterPage?.chapterId || chapters[0]?.id || null,
          visualTheme: 'archival_sepia',
          pageKind: 'editorial',
          layoutMetadata: {
            isDedicatedPhotoPage: true,
            imagePlacement: 'full_width',
            imageSize: 'large',
            showCaptions: true,
          },
          isVisible: true,
        },
        adminName
      );
      await loadWorkspace();
      setSelectedPageId(newId);
      setBanner({
        type: 'ok',
        msg: isBn ? `নতুন আলোকচিত্র পৃষ্ঠা (${nextNum}) যুক্ত হয়েছে।` : `Added dedicated photography page (${nextNum}).`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Could not add photo page' });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyAutoPlanAsDraft = async () => {
    if (!edition || !autoPlan) return;
    setBusy(true);
    try {
      const existingNonAutoPages = pages.filter((p) => !p.isAutoGenerated);
      const createdIdMap = new Map<string, string>();
      const baseNum = existingNonAutoPages.reduce((m, p) => Math.max(m, p.pageNumber), 0) + 1;

      const resolvedPagesPayload: Array<Record<string, any>> = [];
      for (let idx = 0; idx < autoPlan.pages.length; idx++) {
        const ap = autoPlan.pages[idx];
        const targetId = ap.existingPageId
          ? ap.existingPageId
          : await SouvenirService.adminCreatePage(
              edition.id,
              {
                pageNumber: baseNum + idx + 10000, // safe temp offset before atomic renumber
                titleBn: ap.titleBn,
                titleEn: ap.titleEn,
                subtitleBn: ap.subtitleBn,
                subtitleEn: ap.subtitleEn,
                layoutTemplate: ap.layoutTemplate,
                chapterId: ap.chapterId,
                visualTheme: ap.visualTheme,
                pageKind: ap.pageKind,
                layoutMetadata: ap.layoutMetadata,
                isVisible: true,
              },
              adminName
            );
        createdIdMap.set(ap.tempId, targetId);
        resolvedPagesPayload.push({
          id: targetId,
          pageNumber: ap.pageNumber,
          titleBn: ap.titleBn,
          titleEn: ap.titleEn,
          subtitleBn: ap.subtitleBn,
          subtitleEn: ap.subtitleEn,
          layoutTemplate: ap.layoutTemplate,
          chapterId: ap.chapterId,
          spreadGroupId: ap.spreadGroupId,
          visualTheme: ap.visualTheme,
          pageKind: ap.pageKind,
          layoutMetadata: ap.layoutMetadata,
          isVisible: true,
          isAutoGenerated: ap.isAutoGenerated,
          displayRank: (idx + 1) * 1000,
        });
      }

      const resolvedAssignments = autoPlan.assignments
        .map((a) => ({
          pageId: createdIdMap.get(a.pageTempId),
          submissionId: a.submissionId,
          positionRank: a.positionRank,
          partIndex: a.partIndex,
          partTotal: a.partTotal,
          charOffsetStart: a.charOffsetStart,
          charOffsetEnd: a.charOffsetEnd,
          isFeaturedOnPage: a.isFeaturedOnPage,
        }))
        .filter((a) => Boolean(a.pageId));

      const res = await SouvenirService.adminApplyEditorialPlan(
        edition.id,
        resolvedPagesPayload,
        resolvedAssignments,
        studioMode === 'auto' ? 'auto' : 'hybrid',
        `Smart Auto Layout (${autoPlan.stats.totalPages} pages, ${autoPlan.stats.templateVarietyCount} templates)`,
        adminName
      );
      setAutoPlan(null);
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn
          ? `স্মার্ট বিন্যাস Draft সংস্করণ #${res.revisionNumber} হিসেবে সংরক্ষিত হয়েছে (এখনও প্রকাশিত হয়নি)। আপনি এখন ম্যানুয়ালি যেকোনো পাতা পরিবর্তন করতে পারেন।`
          : `Saved Draft Layout Revision #${res.revisionNumber} (NOT published yet). You may customize any page manually before publishing.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Failed to apply Smart Auto plan' });
    } finally {
      setBusy(false);
    }
  };

  const handleDuplicatePage = async (pg: SouvenirPageModel) => {
    if (!edition) return;
    setBusy(true);
    try {
      const nextNum = pages.reduce((m, x) => Math.max(m, x.pageNumber), 0) + 1;
      await SouvenirService.adminCreatePage(
        edition.id,
        {
          pageNumber: nextNum,
          titleBn: `${pg.titleBn} (কপি)`,
          titleEn: `${pg.titleEn} (Copy)`,
          subtitleBn: pg.subtitleBn,
          subtitleEn: pg.subtitleEn,
          layoutTemplate: pg.layoutTemplate,
          chapterId: pg.chapterId || null,
          visualTheme: pg.visualTheme || 'heritage_ivory',
          pageKind: pg.pageKind || 'editorial',
          isVisible: true,
        },
        adminName
      );
      await loadWorkspace();
      setBanner({ type: 'ok', msg: isBn ? `পৃষ্ঠা ${nextNum} ডুপ্লিকেট তৈরি হয়েছে।` : `Duplicated design to Page ${nextNum}.` });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Duplicate failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManualDraftRevision = async () => {
    if (!edition) return;
    setBusy(true);
    try {
      const pagePayloads = pages.map((p, idx) => ({
        id: p.id,
        pageNumber: idx + 1,
        titleBn: p.titleBn,
        titleEn: p.titleEn,
        subtitleBn: p.subtitleBn,
        subtitleEn: p.subtitleEn,
        layoutTemplate: p.layoutTemplate,
        chapterId: p.chapterId || null,
        spreadGroupId: p.spreadGroupId || null,
        visualTheme: p.visualTheme || 'heritage_ivory',
        pageKind: p.pageKind || 'editorial',
        layoutMetadata: p.layoutMetadata || {},
        isVisible: p.isVisible,
        isAutoGenerated: p.isAutoGenerated ?? false,
        displayRank: p.displayRank,
      }));
      const assignPayloads: SouvenirPageAssignmentMeta[] = items.map((it) => ({
        pageId: it.pageId,
        submissionId: it.submissionId,
        positionRank: it.positionRank,
        partIndex: it.partIndex,
        partTotal: it.partTotal,
        charOffsetStart: it.charOffsetStart,
        charOffsetEnd: it.charOffsetEnd ?? null,
        isFeaturedOnPage: it.isFeaturedOnPage,
      }));
      const res = await SouvenirService.adminApplyEditorialPlan(
        edition.id,
        pagePayloads,
        assignPayloads,
        studioMode === 'auto' ? 'auto' : studioMode === 'manual' ? 'manual' : 'hybrid',
        'Manual studio snapshot save',
        adminName
      );
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn ? `Draft লেআউট সংস্করণ #${res.revisionNumber} সংরক্ষিত হয়েছে।` : `Draft revision #${res.revisionNumber} saved cleanly.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Save draft snapshot failed' });
    } finally {
      setBusy(false);
    }
  };

  const handlePublishEdition = async () => {
    if (!edition) return;
    if (
      !window.confirm(
        isBn
          ? 'বর্তমান সাজানো সকল দৃশ্যমান পৃষ্ঠা ও অনুমোদিত লেখা চূড়ান্তভাবে ওয়েবসাইটে প্রকাশ করতে চান? প্রকাশের আগে এটি অবশ্যই ডবল-চেক করুন।'
          : 'Publish all visible Souvenir pages and approved assignments live to /souvenir?'
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const ver = await SouvenirService.adminPublishEdition(
        edition.id,
        `Heritage Studio Edition — ${new Date().toISOString().slice(0, 10)}`,
        null,
        adminName
      );
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn ? `অভিনন্দন! সংস্করণ v${ver} সফলভাবে ওয়েবসাইটে প্রকাশিত হয়েছে।` : `Edition v${ver} published live!`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Publish failed' });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="p-8 bg-white rounded-2xl border border-slate-200 text-center text-sm text-slate-500">
        {isBn ? 'এডিটোরিয়াল ডিজাইন স্টুডিও লোড হচ্ছে...' : 'Loading Editorial Design Studio...'}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* EDITORIAL DESIGN STUDIO TOP BAR */}
      <div className="bg-gradient-to-r from-[#30251E] via-[#493729] to-[#30251E] text-[#F4EBDD] rounded-2xl p-5 shadow-lg border border-[#B69A69]/40 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#B69A69]/20 border border-[#B69A69]/60 text-[10px] font-black tracking-widest uppercase text-[#EDE1CC]">
              <Sparkles className="w-3 h-3" />
              EDITORIAL DESIGN STUDIO • PLSC 65 HERITAGE
            </span>
            <h3 className="text-lg sm:text-xl font-black text-white mt-1">
              {isBn
                ? `স্মরণিকা ডিজাইন স্টুডিও — সংস্করণ v${edition?.versionNumber || 1}`
                : `Editorial Design Studio — Edition v${edition?.versionNumber || 1}`}
            </h3>
            <p className="text-xs text-[#D9C8AA]">
              {isBn
                ? `${pages.length}টি পৃষ্ঠা • ${chapters.length}টি অধ্যায় • ${items.length}টি নির্ধারিত লেখা • ${unassigned.length}টি অপেক্ষমাণ অনুমোদিত লেখা`
                : `${pages.length} Pages • ${chapters.length} Chapters • ${items.length} Assigned • ${unassigned.length} Unassigned Approved`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!undoLayouts.length || busy}
              onClick={handleUndo}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#B69A69]/40 bg-white/10 hover:bg-white/20 text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
              {isBn ? 'Undo' : 'Undo'}
            </button>
            <button
              type="button"
              disabled={!redoLayouts.length || busy}
              onClick={handleRedo}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#B69A69]/40 bg-white/10 hover:bg-white/20 text-xs font-bold disabled:opacity-40 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
              {isBn ? 'Redo' : 'Redo'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveManualDraftRevision}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#30251E] text-xs font-black cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {isBn ? 'Draft সংরক্ষণ করুন' : 'Save Draft'}
            </button>
            <button
              type="button"
              onClick={() => onOpenPreview(selectedPageId)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5" />
              {isBn ? 'পূর্ণ বই প্রিভিউ' : 'Full Book Preview'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handlePublishEdition}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-md cursor-pointer disabled:opacity-50"
            >
              <Globe className="w-3.5 h-3.5" />
              {isBn ? 'সম্পূর্ণ বই প্রকাশ করুন' : 'Publish Complete Book'}
            </button>
          </div>
        </div>

        {/* 3 WORKING MODES SELECTOR + STUDIO PANEL TABS */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/15">
          <div className="flex flex-wrap items-center gap-1.5 bg-black/25 p-1 rounded-xl">
            {[
              { id: 'hybrid' as StudioMode, bn: '১. স্মার্ট + ম্যানুয়াল (Hybrid)', en: '1. Hybrid Mode' },
              { id: 'auto' as StudioMode, bn: '২. স্মার্ট অটো লেআউট (Auto)', en: '2. Smart Auto Layout' },
              { id: 'manual' as StudioMode, bn: '৩. সম্পূর্ণ ম্যানুয়াল (Manual)', en: '3. Manual Design Mode' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setStudioMode(m.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  studioMode === m.id
                    ? 'bg-[#B69A69] text-[#30251E]'
                    : 'text-[#EDE1CC] hover:bg-white/10'
                }`}
              >
                {isBn ? m.bn : m.en}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: 'composer' as StudioPanelTab, bn: 'পৃষ্ঠা ও গল্প বিন্যাস', en: 'Page Studio' },
              { id: 'templates' as StudioPanelTab, bn: '২০+ টেমপ্লেট লাইব্রেরি', en: '20+ Templates' },
              { id: 'chapters' as StudioPanelTab, bn: 'অধ্যায় ব্যবস্থাপনা', en: 'Chapters' },
              { id: 'cover' as StudioPanelTab, bn: 'কভার ও প্রারম্ভিক পাতা', en: 'Cover & Intro' },
              { id: 'revisions' as StudioPanelTab, bn: 'ইতিহাস ও রোলব্যাক', en: 'Revisions' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setStudioTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                  studioTab === t.id
                    ? 'bg-[#F4EBDD] text-[#30251E] border-[#F4EBDD]'
                    : 'bg-transparent text-[#EDE1CC] border-white/20 hover:bg-white/10'
                }`}
              >
                {isBn ? t.bn : t.en}
              </button>
            ))}
          </div>
        </div>
      </div>

      {simpleMode && studioTab === 'composer' && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-semibold">
          {isBn
            ? 'সহজ নির্দেশনা: (১) উপরে "স্বয়ংক্রিয় লেআউট প্রস্তাব তৈরি করুন" ক্লিক করে স্মার্ট খসড়া তৈরি করুন → (২) বাম তালিকা থেকে যেকোনো পৃষ্ঠা বেছে টেমপ্লেট বা গল্প পরিবর্তন করুন → (৩) সব ঠিক থাকলে সবুজ "সম্পূর্ণ বই প্রকাশ করুন" বাটনে ক্লিক করুন।'
            : 'Quick Guide: (1) Click "Generate Smart Draft Plan" above -> (2) Select any page on the left to adjust templates or order -> (3) Click green "Publish Complete Book" when ready.'}
        </div>
      )}

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-800'
          }`}
        >
          <span>{banner.msg}</span>
          <button type="button" onClick={() => setBanner(null)} className="px-2 font-black cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* SMART AUTO LAYOUT WORKBENCH (VISIBLE IN AUTO OR HYBRID MODE ON COMPOSER) */}
      {(studioMode === 'auto' || studioMode === 'hybrid') && studioTab === 'composer' && (
        <div className="bg-[#FAF5EB] rounded-2xl border-2 border-[#B69A69]/50 p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-sm font-black text-[#30251E] flex items-center gap-1.5">
                <Wand2 className="w-4 h-4 text-[#732824]" />
                {isBn ? 'SMART AUTO LAYOUT ইঞ্জিন (২,০০০+ লেখা সমর্থিত)' : 'SMART AUTO LAYOUT Engine (Scales to 2,000+ Submissions)'}
              </h4>
              <p className="text-xs text-[#493729]">
                {isBn
                  ? 'গল্পের দৈর্ঘ্য, ছবি, কবিতা, শিক্ষক বাণী ও অধ্যায় বিশ্লেষণ করে স্বয়ংক্রিয়ভাবে ভিন্ন ভিন্ন টেমপ্লেট ও চমৎকার ভিজ্যুয়াল রিদম তৈরি করে (শুধু Draft, স্বয়ংক্রিয় প্রকাশ করে না)।'
                  : 'Analyzes story length, photos, poetry, teachers, and chapters to craft varied Draft spreads without monotonous repetition (never auto-publishes).'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[#493729] bg-white px-3 py-1.5 rounded-xl border border-[#D9C8AA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeChapterDividers}
                  onChange={(e) => setIncludeChapterDividers(e.target.checked)}
                  className="accent-[#732824]"
                />
                {isBn ? 'অধ্যায় সূচনা পাতা যোগ করুন' : 'Include Chapter Dividers'}
              </label>
              <button
                type="button"
                disabled={busy || allApprovedPool.length === 0}
                onClick={handleGenerateSmartAutoPlan}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#493729] hover:bg-[#30251E] text-[#F4EBDD] text-xs font-black cursor-pointer disabled:opacity-50"
              >
                <Wand2 className="w-3.5 h-3.5 text-[#B69A69]" />
                {isBn ? 'স্বয়ংক্রিয় লেআউট প্রস্তাব তৈরি করুন' : 'Generate Smart Draft Plan'}
              </button>
            </div>
          </div>

          {autoPlan && (
            <div className="bg-white rounded-xl border border-[#D9C8AA] p-4 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
                {[
                  { labelBn: 'মোট লেখা', labelEn: 'Submissions', val: autoPlan.stats.totalSubmissions },
                  { labelBn: 'তৈরিকৃত পৃষ্ঠা', labelEn: 'Draft Pages', val: autoPlan.stats.totalPages },
                  { labelBn: 'টেমপ্লেট বৈচিত্র্য', labelEn: 'Unique Templates', val: autoPlan.stats.templateVarietyCount },
                  { labelBn: 'একঘেয়েমি সংশোধন', labelEn: 'Rhythm Fixes', val: autoPlan.stats.consecutiveRepeatViolationsFixed },
                  { labelBn: 'ধারাবাহিক পাতা বিভাজন', labelEn: 'Story Continuations', val: autoPlan.stats.continuationSplits },
                ].map((m) => (
                  <div key={m.labelEn} className="p-2 rounded-lg bg-[#F4EBDD]">
                    <p className="text-lg font-black text-[#30251E]">{m.val}</p>
                    <p className="text-[11px] font-bold text-[#493729]">{isBn ? m.labelBn : m.labelEn}</p>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2 max-h-36 overflow-y-auto p-1">
                {autoPlan.pages.slice(0, 24).map((ap) => (
                  <div key={ap.tempId} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#FAF5EB] border border-[#D9C8AA] text-xs">
                    <SouvenirTemplateThumbnail template={ap.layoutTemplate} />
                    <div>
                      <p className="font-black text-[#30251E]">
                        P.{ap.pageNumber} — {ap.titleBn.slice(0, 20)}
                      </p>
                      <p className="text-[10px] text-[#493729] font-semibold">
                        {getTemplateMeta(ap.layoutTemplate).nameEn}
                      </p>
                    </div>
                  </div>
                ))}
                {autoPlan.pages.length > 24 && (
                  <span className="text-xs font-bold text-[#493729] px-2">
                    +{autoPlan.pages.length - 24} {isBn ? 'আরও পৃষ্ঠা' : 'more pages'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApplyAutoPlanAsDraft}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {isBn ? 'প্রস্তাবিত বিন্যাস Draft হিসেবে সংরক্ষণ করুন' : 'Save Proposed Arrangement as Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => setAutoPlan(null)}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  {isBn ? 'বাতিল' : 'Dismiss Preview'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 1: PAGE COMPOSER (MANUAL / HYBRID CONTROL) */}
      {studioTab === 'composer' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Column: Page Sequence & Unassigned Approved Pool */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-800">
                  {isBn ? `পৃষ্ঠা ক্রম (${pages.length})` : `Page Sequence (${pages.length})`}
                </h4>
                <button
                  type="button"
                  onClick={() => setShowNewPageForm((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#732824] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {isBn ? 'নতুন পৃষ্ঠা' : 'Add Page'}
                </button>
              </div>

              {showNewPageForm && edition && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2 text-xs">
                  <input
                    type="text"
                    placeholder={isBn ? 'পৃষ্ঠার বাংলা শিরোনাম' : 'Page Title (Bangla)'}
                    value={newPageTitleBn}
                    onChange={(e) => setNewPageTitleBn(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white"
                  />
                  <input
                    type="text"
                    placeholder={isBn ? 'ইংরেজি শিরোনাম' : 'Page Title (English)'}
                    value={newPageTitleEn}
                    onChange={(e) => setNewPageTitleEn(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white"
                  />
                  <select
                    value={newPageChapterId}
                    onChange={(e) => setNewPageChapterId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white"
                  >
                    <option value="">{isBn ? 'অধ্যায় নির্বাচন (ঐচ্ছিক)' : 'Assign Chapter (Optional)'}</option>
                    {chapters.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {isBn ? ch.titleBn : ch.titleEn}
                      </option>
                    ))}
                  </select>
                  <select
                    value={newPageTemplate}
                    onChange={(e) => setNewPageTemplate(e.target.value as SouvenirPageTemplate)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white"
                  >
                    {SOUVENIR_TEMPLATES.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {isBn ? `${tpl.nameBn} (${tpl.nameEn})` : `${tpl.nameEn} (${tpl.nameBn})`}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const nextNum = pages.reduce((m, x) => Math.max(m, x.pageNumber), 0) + 1;
                      await SouvenirService.adminCreatePage(
                        edition.id,
                        {
                          pageNumber: nextNum,
                          titleBn: newPageTitleBn.trim() || `অধ্যায় পৃষ্ঠা ${nextNum}`,
                          titleEn: newPageTitleEn.trim() || `Heritage Page ${nextNum}`,
                          layoutTemplate: newPageTemplate,
                          chapterId: newPageChapterId || null,
                        },
                        adminName
                      );
                      setShowNewPageForm(false);
                      setNewPageTitleBn('');
                      setNewPageTitleEn('');
                      await loadWorkspace();
                    }}
                    className="w-full py-1.5 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                  >
                    {isBn ? 'পৃষ্ঠা তৈরি করুন' : 'Create Page'}
                  </button>
                </div>
              )}

              <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
                {pages.map((pg, idx) => {
                  const cnt = items.filter((i) => i.pageId === pg.id).length;
                  const tpl = getTemplateMeta(pg.layoutTemplate);
                  const prevSame = idx > 0 && pages[idx - 1].layoutTemplate === pg.layoutTemplate && idx > 1 && pages[idx - 2].layoutTemplate === pg.layoutTemplate;
                  return (
                    <div
                      key={pg.id}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={async (e) => {
                        e.preventDefault();
                        if (dragSubId) {
                          const maxRank = items.filter((i) => i.pageId === pg.id).reduce((m, x) => Math.max(m, x.positionRank), 0);
                          await moveItemSingleRow(dragSubId, pg.id, maxRank + 1000);
                          setDragSubId(null);
                        }
                      }}
                      className={`p-2 rounded-xl border cursor-pointer transition-colors ${
                        pg.id === selectedPageId
                          ? 'bg-amber-50 border-[#732824] shadow-sm'
                          : 'bg-slate-50 border-slate-200 hover:bg-white'
                      }`}
                      onClick={() => setSelectedPageId(pg.id)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <SouvenirTemplateThumbnail template={pg.layoutTemplate} active={pg.id === selectedPageId} />
                          <div className="min-w-0">
                            <p className="text-xs font-black text-slate-900 truncate">
                              P.{pg.pageNumber} — {isBn ? pg.titleBn : pg.titleEn}
                            </p>
                            <p className="text-[10px] text-slate-500 font-semibold truncate">
                              {isBn ? tpl.nameBn : tpl.nameEn} • {cnt} {isBn ? 'টি লেখা' : 'items'}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {pg.layoutMetadata?.isLocked && (
                            <span
                              className="p-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300"
                              title={isBn ? 'লকড পাতা (Auto Layout সুরক্ষিত)' : 'Locked page'}
                            >
                              <Lock className="w-3 h-3" />
                            </span>
                          )}
                          {pg.layoutMetadata?.manualPageBreakAfter && (
                            <span
                              className="px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-black"
                              title={isBn ? 'ম্যানুয়াল পেজ ব্রেক' : 'Manual page break after'}
                            >
                              BRK
                            </span>
                          )}
                          {prevSame && (
                            <span className="px-1 py-0.5 rounded bg-amber-200 text-amber-900 text-[9px] font-black" title="3 identical templates in a row">
                              RHYTHM
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              pg.isPublished ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {pg.isPublished ? 'LIVE' : 'DRAFT'}
                          </span>
                          <button
                            type="button"
                            onClick={async (ev) => {
                              ev.stopPropagation();
                              await SouvenirService.adminUpdatePage(pg.id, { isVisible: !pg.isVisible });
                              await loadWorkspace();
                            }}
                            className="p-1 text-slate-500 hover:text-slate-800"
                            title={pg.isVisible ? 'Hide Page' : 'Show Page'}
                          >
                            {pg.isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                          {cnt === 0 && (
                            <button
                              type="button"
                              onClick={async (ev) => {
                                ev.stopPropagation();
                                if (!window.confirm(`Delete empty page #${pg.pageNumber}?`)) return;
                                await SouvenirService.adminDeletePageSafely(pg.id, adminName);
                                await loadWorkspace();
                              }}
                              className="p-1 text-rose-500 hover:text-rose-700"
                              title="Delete empty page"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Unassigned Approved Pool (Searchable for 2,000+ entries) */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-800">
                  {isBn ? `অবিন্যস্ত অনুমোদিত লেখা (${unassigned.length})` : `Unassigned Approved (${unassigned.length})`}
                </h4>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={poolSearch}
                  onChange={(e) => setPoolSearch(e.target.value)}
                  placeholder={isBn ? 'শিরোনাম, নাম বা ব্যাচ দিয়ে খুঁজুন...' : 'Search unassigned pool...'}
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>
              {filteredUnassigned.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {isBn ? 'সকল অনুমোদিত লেখা পৃষ্ঠায় যুক্ত করা হয়েছে।' : 'All matching approved entries are assigned.'}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {filteredUnassigned.map((sub) => (
                    <div
                      key={sub.id}
                      draggable
                      onDragStart={() => setDragSubId(sub.id)}
                      className="p-2 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs cursor-grab"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-800 truncate">{sub.title}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {sub.contributorName} {sub.sscBatch ? `• ${sub.sscBatch}` : ''}
                        </p>
                      </div>
                      {selectedPage && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            const maxRank = pageItems.reduce((m, x) => Math.max(m, x.positionRank), 0);
                            void moveItemSingleRow(sub.id, selectedPage.id, maxRank + 1000);
                          }}
                          className="shrink-0 px-2 py-1 rounded-lg bg-[#732824] text-white font-bold cursor-pointer"
                        >
                          +{isBn ? 'যোগ' : 'Add'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Active Page Designer, Studio Preview & Content Reordering */}
          <div className="lg:col-span-8 space-y-4">
            {selectedPage && (
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-3">
                    <SouvenirTemplateThumbnail template={selectedPage.layoutTemplate} active />
                    <div>
                      <h4 className="text-base font-black text-slate-900">
                        {isBn ? `পৃষ্ঠা ${selectedPage.pageNumber}: ${selectedPage.titleBn}` : `Page ${selectedPage.pageNumber}: ${selectedPage.titleEn}`}
                      </h4>
                      <p className="text-xs text-slate-500">
                        {isBn ? selectedPageTplMeta?.taglineBn : selectedPageTplMeta?.taglineEn}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleTogglePageLock(selectedPage)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                        selectedPage.layoutMetadata?.isLocked
                          ? 'border-amber-600 bg-amber-100 text-amber-900'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {selectedPage.layoutMetadata?.isLocked ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                      {selectedPage.layoutMetadata?.isLocked
                        ? isBn
                          ? 'লক করা (আনলক)'
                          : 'Locked'
                        : isBn
                          ? 'পৃষ্ঠা লক করুন'
                          : 'Lock Page'}
                    </button>
                    <button
                      type="button"
                      disabled={busy || Boolean(selectedPage.layoutMetadata?.isLocked)}
                      onClick={() => handleRegenerateSinglePage(selectedPage)}
                      title={isBn ? 'শুধু এই পৃষ্ঠার লেআউট স্মার্টভাবে সাজান' : 'Regenerate only this unlocked page'}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 disabled:opacity-40 text-xs font-bold cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      {isBn ? 'পাতা পুনর্বিন্যাস' : 'Regen Page'}
                    </button>
                    {selectedPage.chapterId && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRegenerateChapter(selectedPage.chapterId!)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-purple-200 bg-purple-50 text-purple-900 hover:bg-purple-100 text-xs font-bold cursor-pointer"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        {isBn ? 'অধ্যায় পুনর্বিন্যাস' : 'Regen Chapter'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAddDedicatedPhotoPage(selectedPage)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-bold cursor-pointer"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      {isBn ? '+ ফটো পাতা' : '+ Photo Page'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        handleUpdatePageMetadata(selectedPage, {
                          manualPageBreakAfter: !selectedPage.layoutMetadata?.manualPageBreakAfter,
                        })
                      }
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer ${
                        selectedPage.layoutMetadata?.manualPageBreakAfter
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      {isBn ? 'পেজ ব্রেক' : 'Page Break'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDuplicatePage(selectedPage)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {isBn ? 'ডুপ্লিকেট' : 'Duplicate'}
                    </button>
                    <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white">
                      {(['desktop', 'tablet', 'mobile'] as const).map((vp) => (
                        <button
                          key={vp}
                          type="button"
                          onClick={() => setPreviewViewport(vp)}
                          className={`px-2 py-1.5 text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                            previewViewport === vp ? 'bg-[#732824] text-white' : 'text-slate-700 hover:bg-slate-50'
                          }`}
                          title={vp}
                        >
                          {vp === 'desktop' ? (
                            <Monitor className="w-3.5 h-3.5" />
                          ) : vp === 'tablet' ? (
                            <Tablet className="w-3.5 h-3.5" />
                          ) : (
                            <Smartphone className="w-3.5 h-3.5" />
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Page Controls: Template, Chapter, Theme, Title */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'টেমপ্লেট (২০+ অপশন)' : 'Editorial Template (20+)'}</span>
                    <select
                      value={selectedPage.layoutTemplate}
                      onChange={async (e) => {
                        await SouvenirService.adminUpdatePage(selectedPage.id, {
                          layoutTemplate: e.target.value as SouvenirPageTemplate,
                        });
                        await loadWorkspace();
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      {SOUVENIR_TEMPLATES.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {isBn ? tpl.nameBn : tpl.nameEn}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'অধ্যায় (Chapter)' : 'Chapter'}</span>
                    <select
                      value={selectedPage.chapterId || ''}
                      onChange={async (e) => {
                        await SouvenirService.adminUpdatePage(selectedPage.id, {
                          chapterId: e.target.value || null,
                        });
                        await loadWorkspace();
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="">{isBn ? 'সাধারণ পাতা' : 'No Specific Chapter'}</option>
                      {chapters.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          {isBn ? ch.titleBn : ch.titleEn}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'পৃষ্ঠার রঙের ধরন (Theme)' : 'Paper & Ink Theme'}</span>
                    <select
                      value={selectedPage.visualTheme || 'heritage_ivory'}
                      onChange={async (e) => {
                        await SouvenirService.adminUpdatePage(selectedPage.id, {
                          visualTheme: e.target.value as SouvenirVisualTheme,
                        });
                        await loadWorkspace();
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      {HERITAGE_VISUAL_THEMES.map((th) => (
                        <option key={th.id} value={th.id}>
                          {isBn ? th.nameBn : th.nameEn}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'পৃষ্ঠার ধরন' : 'Page Role'}</span>
                    <select
                      value={selectedPage.pageKind || 'editorial'}
                      onChange={async (e) => {
                        await SouvenirService.adminUpdatePage(selectedPage.id, {
                          pageKind: e.target.value as any,
                        });
                        await loadWorkspace();
                      }}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="opening">{isBn ? 'প্রারম্ভিক (Opening)' : 'Opening'}</option>
                      <option value="divider">{isBn ? 'অধ্যায় বিভাজক (Divider)' : 'Divider'}</option>
                      <option value="editorial">{isBn ? 'মূল স্মৃতিকথা (Editorial)' : 'Editorial'}</option>
                      <option value="closing">{isBn ? 'সমাপনী (Closing)' : 'Closing'}</option>
                    </select>
                  </label>
                </div>

                {/* Typography, Spacing, Alignment, Columns & Image Placement Controls */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs bg-slate-50/80 p-3 rounded-xl border border-slate-200">
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'ছবির অবস্থান' : 'Image Place'}</span>
                    <select
                      value={selectedPage.layoutMetadata?.imagePlacement || 'auto'}
                      onChange={(e) =>
                        void handleUpdatePageMetadata(selectedPage, {
                          imagePlacement: e.target.value as SouvenirImagePlacement,
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="auto">{isBn ? 'স্বয়ংক্রিয়' : 'Auto'}</option>
                      <option value="top">{isBn ? 'উপরে' : 'Top'}</option>
                      <option value="left">{isBn ? 'বামে' : 'Left Side'}</option>
                      <option value="right">{isBn ? 'ডানে' : 'Right Side'}</option>
                      <option value="full_width">{isBn ? 'পূর্ণ প্রস্থ' : 'Full Width'}</option>
                      <option value="essay_grid">{isBn ? 'ফটো গ্রিড' : 'Essay Grid'}</option>
                    </select>
                  </label>
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'ছবির আকার' : 'Image Size'}</span>
                    <select
                      value={selectedPage.layoutMetadata?.imageSize || 'medium'}
                      onChange={(e) =>
                        void handleUpdatePageMetadata(selectedPage, {
                          imageSize: e.target.value as SouvenirImageSize,
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="compact">{isBn ? 'ছোট' : 'Compact'}</option>
                      <option value="medium">{isBn ? 'মাঝারি' : 'Medium'}</option>
                      <option value="large">{isBn ? 'বড়' : 'Large'}</option>
                    </select>
                  </label>
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'কলাম সংখ্যা' : 'Columns'}</span>
                    <select
                      value={String(selectedPage.layoutMetadata?.typography?.columns || 1)}
                      onChange={(e) =>
                        void handleUpdatePageMetadata(selectedPage, {
                          typography: { columns: Number(e.target.value) === 2 ? 2 : 1 },
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="1">{isBn ? '১ কলাম' : '1 Column'}</option>
                      <option value="2">{isBn ? '২ কলাম' : '2 Columns'}</option>
                    </select>
                  </label>
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'অ্যালাইনমেন্ট' : 'Alignment'}</span>
                    <select
                      value={selectedPage.layoutMetadata?.typography?.alignment || 'left'}
                      onChange={(e) =>
                        void handleUpdatePageMetadata(selectedPage, {
                          typography: { alignment: e.target.value as SouvenirTextAlignment },
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="left">{isBn ? 'বাম' : 'Left'}</option>
                      <option value="justify">{isBn ? 'জাস্টিফাই' : 'Justify'}</option>
                      <option value="center">{isBn ? 'মাঝখানে' : 'Center'}</option>
                    </select>
                  </label>
                  <label className="space-y-1 font-bold text-slate-700">
                    <span>{isBn ? 'ফাঁকা জায়গা' : 'Spacing'}</span>
                    <select
                      value={selectedPage.layoutMetadata?.spacing || 'balanced'}
                      onChange={(e) =>
                        void handleUpdatePageMetadata(selectedPage, {
                          spacing: e.target.value as SouvenirPageSpacing,
                        })
                      }
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white"
                    >
                      <option value="compact">{isBn ? 'কমপ্যাক্ট' : 'Compact'}</option>
                      <option value="balanced">{isBn ? 'ভারসাম্যপূর্ণ' : 'Balanced'}</option>
                      <option value="airy">{isBn ? 'প্রশস্ত' : 'Airy'}</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pt-5 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedPage.layoutMetadata?.showCaptions !== false}
                      onChange={(e) =>
                        void handleUpdatePageMetadata(selectedPage, { showCaptions: e.target.checked })
                      }
                      className="rounded border-slate-300"
                    />
                    <span>{isBn ? 'ক্যাপশন' : 'Captions'}</span>
                  </label>
                </div>

                {/* Real Shared Magazine Page Live Preview (Matches Public Flipbook Renderer & CSS!) */}
                <SouvenirMagazinePagePreview
                  page={selectedPage}
                  entries={pageItems.map((it) => ({
                    submission: it.submission,
                    assignment: {
                      partIndex: it.partIndex,
                      partTotal: it.partTotal,
                      charOffsetStart: it.charOffsetStart,
                      charOffsetEnd: it.charOffsetEnd,
                      isFeaturedOnPage: it.isFeaturedOnPage,
                    },
                  }))}
                  chapter={chapters.find((c) => c.id === selectedPage.chapterId) || null}
                  language={uiLang}
                  viewport={previewViewport}
                />

                {/* Exact Item Reordering Controls (Drag & Drop + Up/Down/Position/Move) */}
                {pageItems.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <h5 className="text-xs font-black uppercase text-slate-600">
                      {isBn ? 'এই পৃষ্ঠার লেখাসমূহের ক্রম নিয়ন্ত্রণ' : 'Story Ordering & Page Movement'}
                    </h5>
                    {pageItems.map((it, idx) => (
                      <div
                        key={it.id}
                        draggable
                        onDragStart={() => setDragSubId(it.submissionId)}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={async (e) => {
                          e.preventDefault();
                          if (!dragSubId) return;
                          const fromIdx = pageItems.findIndex((p) => p.submissionId === dragSubId);
                          if (fromIdx >= 0) await handleReorderWithinPage(fromIdx, idx);
                          else await moveItemSingleRow(dragSubId, selectedPage.id, it.positionRank - 500);
                          setDragSubId(null);
                        }}
                        className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" />
                          <span className="w-7 h-7 rounded-lg bg-[#732824] text-white text-xs font-black flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <button
                              type="button"
                              onClick={() => onOpenSubmission(it.submissionId)}
                              className="text-sm font-bold text-slate-900 hover:underline truncate block text-left"
                            >
                              {it.submission.title}
                            </button>
                            <p className="text-[11px] text-slate-500">
                              {it.submission.contributorName} • {it.submission.trackingId}
                              {it.partTotal > 1 ? ` • Part ${it.partIndex}/${it.partTotal}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={idx === 0 || busy}
                            onClick={() => handleReorderWithinPage(idx, idx - 1)}
                            className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === pageItems.length - 1 || busy}
                            onClick={() => handleReorderWithinPage(idx, idx + 1)}
                            className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={1}
                              max={pageItems.length}
                              placeholder={`#${idx + 1}`}
                              value={positionDrafts[it.submissionId] ?? ''}
                              onChange={(e) => setPositionDrafts((d) => ({ ...d, [it.submissionId]: e.target.value }))}
                              className="w-14 px-2 py-1 rounded-lg border border-slate-300 text-xs text-center"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                const targetPos = Number(positionDrafts[it.submissionId] || idx + 1);
                                const clamped = Math.max(0, Math.min(pageItems.length - 1, targetPos - 1));
                                setPositionDrafts((d) => ({ ...d, [it.submissionId]: '' }));
                                void handleReorderWithinPage(idx, clamped);
                              }}
                              className="px-2 py-1 rounded-lg bg-slate-800 text-white text-xs font-bold cursor-pointer"
                            >
                              Go
                            </button>
                          </div>
                          <select
                            value={selectedPage.id}
                            onChange={(e) => {
                              if (e.target.value !== selectedPage.id) {
                                void moveItemSingleRow(it.submissionId, e.target.value, Date.now());
                              }
                            }}
                            className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                          >
                            {pages.map((pg) => (
                              <option key={pg.id} value={pg.id}>
                                {isBn ? `পৃষ্ঠা ${pg.pageNumber}` : `Page ${pg.pageNumber}`}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: VISUAL 20+ EDITORIAL TEMPLATE LIBRARY */}
      {studioTab === 'templates' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-base font-black text-slate-900">
                {isBn ? 'হেরিটেজ এডিটোরিয়াল টেমপ্লেট লাইব্রেরি (২৫টি লেআউট)' : 'Heritage Editorial Template Library (20+ Distinct Layouts)'}
              </h4>
              <p className="text-xs text-slate-500">
                {isBn
                  ? 'নির্বাচিত পৃষ্ঠার উপর ক্লিক করে নিচের যেকোনো টেমপ্লেট কোড ছাড়াই প্রয়োগ করুন।'
                  : 'Click Apply on any template below to restyle the currently selected page instantly.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['all', 'feature', 'editorial', 'photography', 'literary', 'heritage', 'divider'].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setTplFilterGroup(g)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                    tplFilterGroup === g ? 'bg-[#732824] text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {SOUVENIR_TEMPLATES.filter((t) => tplFilterGroup === 'all' || t.group === tplFilterGroup).map((tpl) => {
              const isCurrent = selectedPage?.layoutTemplate === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className={`p-3.5 rounded-xl border-2 flex items-start justify-between gap-3 ${
                    isCurrent ? 'border-[#732824] bg-amber-50/70' : 'border-slate-200 bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <SouvenirTemplateThumbnail template={tpl.id} active={isCurrent} />
                    <div className="space-y-1">
                      <p className="text-xs font-black text-slate-900">
                        {isBn ? tpl.nameBn : tpl.nameEn}
                      </p>
                      <p className="text-[11px] text-slate-500 leading-snug">
                        {isBn ? tpl.taglineBn : tpl.taglineEn}
                      </p>
                      <p className="text-[10px] font-bold text-[#732824]">
                        {tpl.minItems}–{tpl.maxItems} items • ~{tpl.idealCharsPerPage} chars
                      </p>
                    </div>
                  </div>
                  {selectedPage && (
                    <button
                      type="button"
                      disabled={busy || isCurrent}
                      onClick={async () => {
                        await SouvenirService.adminUpdatePage(selectedPage.id, { layoutTemplate: tpl.id });
                        await loadWorkspace();
                        setBanner({ type: 'ok', msg: `Applied ${tpl.nameEn} to Page ${selectedPage.pageNumber}.` });
                      }}
                      className="shrink-0 px-2.5 py-1.5 rounded-lg bg-[#732824] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                    >
                      {isCurrent ? 'Active' : isBn ? 'প্রয়োগ' : 'Apply'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: CHAPTER MANAGER */}
      {studioTab === 'chapters' && edition && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#732824]" />
                {isBn ? 'অধ্যায় ব্যবস্থাপনা (Chapter Manager)' : 'Heritage Chapter Manager'}
              </h4>
              <p className="text-xs text-slate-500">
                {isBn
                  ? 'প্রতিটি অধ্যায়ের নিজস্ব শিরোনাম, ভূমিকা ও রঙের আবহ নির্ধারণ করুন।'
                  : 'Organize the book into custom chapters with tailored intro pages and paper themes.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setEditingChapter({
                  titleBn: '',
                  titleEn: '',
                  subtitleBn: '',
                  subtitleEn: '',
                  introTextBn: '',
                  introTextEn: '',
                  visualTheme: 'heritage_ivory',
                  displayOrder: chapters.length + 1,
                  isVisible: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#732824] text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {isBn ? 'নতুন অধ্যায় তৈরি করুন' : 'New Custom Chapter'}
            </button>
          </div>

          {editingChapter && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  placeholder="Title (Bangla) *"
                  value={editingChapter.titleBn || ''}
                  onChange={(e) => setEditingChapter({ ...editingChapter, titleBn: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-amber-300 bg-white"
                />
                <input
                  type="text"
                  placeholder="Title (English) *"
                  value={editingChapter.titleEn || ''}
                  onChange={(e) => setEditingChapter({ ...editingChapter, titleEn: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-amber-300 bg-white"
                />
                <select
                  value={editingChapter.visualTheme || 'heritage_ivory'}
                  onChange={(e) =>
                    setEditingChapter({ ...editingChapter, visualTheme: e.target.value as SouvenirVisualTheme })
                  }
                  className="px-3 py-2 rounded-lg border border-amber-300 bg-white"
                >
                  {HERITAGE_VISUAL_THEMES.map((th) => (
                    <option key={th.id} value={th.id}>
                      {th.nameEn}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  placeholder="Order"
                  value={editingChapter.displayOrder ?? 1}
                  onChange={(e) => setEditingChapter({ ...editingChapter, displayOrder: Number(e.target.value) || 1 })}
                  className="px-3 py-2 rounded-lg border border-amber-300 bg-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <textarea
                  rows={2}
                  placeholder="Chapter Intro (Bangla)"
                  value={editingChapter.introTextBn || ''}
                  onChange={(e) => setEditingChapter({ ...editingChapter, introTextBn: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-amber-300 bg-white"
                />
                <textarea
                  rows={2}
                  placeholder="Chapter Intro (English)"
                  value={editingChapter.introTextEn || ''}
                  onChange={(e) => setEditingChapter({ ...editingChapter, introTextEn: e.target.value })}
                  className="px-3 py-2 rounded-lg border border-amber-300 bg-white"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (!editingChapter.titleBn?.trim() || !editingChapter.titleEn?.trim()) return;
                    setBusy(true);
                    try {
                      await SouvenirService.adminUpsertChapter(
                        edition.id,
                        editingChapter as any,
                        adminName
                      );
                      setEditingChapter(null);
                      await loadWorkspace();
                      setBanner({ type: 'ok', msg: isBn ? 'অধ্যায় সংরক্ষিত হয়েছে।' : 'Chapter saved cleanly.' });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                >
                  {isBn ? 'অধ্যায় সংরক্ষণ' : 'Save Chapter'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingChapter(null)}
                  className="px-3 py-2 rounded-lg bg-white border border-slate-300 font-bold cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {chapters.map((ch) => (
              <div key={ch.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded bg-[#493729] text-[#F4EBDD] text-[10px] font-black">
                      CH {ch.displayOrder}
                    </span>
                    <p className="text-sm font-black text-slate-900">
                      {isBn ? ch.titleBn : ch.titleEn}
                    </p>
                  </div>
                  <p className="text-xs text-slate-600">{isBn ? ch.subtitleBn : ch.subtitleEn}</p>
                  <p className="text-[11px] text-slate-500">
                    Theme: <strong>{ch.visualTheme}</strong> • Pages linked: {pages.filter((p) => p.chapterId === ch.id).length}
                  </p>
                </div>
                <div className="flex gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingChapter(ch)}
                    className="p-1.5 rounded-lg bg-white border border-slate-300 hover:bg-amber-50 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!window.confirm(`Delete chapter "${ch.titleEn}"? Assigned pages will stay safe.`)) return;
                      await SouvenirService.adminDeleteChapterSafely(ch.id, adminName);
                      await loadWorkspace();
                    }}
                    className="p-1.5 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUB-TAB 4: SUPER ADMIN COVER DESIGNER, DRAFT PREVIEW & WELCOME / FOREWORD */}
      {studioTab === 'cover' && (() => {
        const activeDraft = coverDraft || bookConfig;
        const updateDraft = (patch: Partial<SouvenirBookPresentationConfig>) => {
          setCoverDraft({ ...activeDraft, ...patch });
        };
        const handleUploadAsset = async (
          kind: 'desktop' | 'mobile' | 'logo' | 'photo',
          file: File | undefined
        ) => {
          if (!file) return;
          setUploadingAsset(kind);
          setBanner(null);
          try {
            const url = await SouvenirService.adminUploadCoverAsset(kind, file);
            const fieldMap = {
              desktop: 'desktopArtworkUrl',
              mobile: 'mobileArtworkUrl',
              logo: 'schoolLogoUrl',
              photo: 'schoolPhotoUrl',
            } as const;
            updateDraft({ [fieldMap[kind]]: url });
            setBanner({
              type: 'ok',
              msg: isBn
                ? 'ছবি/আর্টওয়ার্ক আপলোড হয়েছে। ড্রাফট সংরক্ষণ বা প্রকাশ করুন।'
                : `Uploaded ${kind} artwork to secure storage. Save Draft or Publish to apply.`,
            });
          } catch (err: any) {
            setBanner({ type: 'err', msg: err?.message || 'Asset upload failed' });
          } finally {
            setUploadingAsset(null);
          }
        };

        return (
          <div className="space-y-5">
            {/* Live Heritage Cover Draft Previewer */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#732824]" />
                    {isBn
                      ? 'সুপার অ্যাডমিন কভার ম্যানেজমেন্ট ও লাইভ প্রিভিউ'
                      : 'Super Admin Cover Management & Live Preview'}
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isBn
                      ? 'ড্রাফটে পরিবর্তন যাচাই করুন; অনুমোদিত হলে পাবলিশ করুন। আগের কভারে ১ ক্লিকে ফিরে যাওয়া যাবে।'
                      : 'Test artwork & titles safely in Draft before Publishing to the live /souvenir page. Previous published covers are preserved.'}
                  </p>
                </div>

                <div className="inline-flex rounded-xl border border-slate-300 bg-slate-100 p-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setCoverPreviewMode('desktop')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${
                      coverPreviewMode === 'desktop' ? 'bg-[#102d46] text-[#f3dcab]' : 'text-slate-600'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    Desktop (16:9)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoverPreviewMode('mobile')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg cursor-pointer ${
                      coverPreviewMode === 'mobile' ? 'bg-[#102d46] text-[#f3dcab]' : 'text-slate-600'
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    Mobile (9:16)
                  </button>
                </div>
              </div>

              {/* Miniature Visual Frame (Always shows Navy 5-Band Leather Spine + Live Artwork & Titles) */}
              <div className="rounded-2xl bg-[#091827] p-4 sm:p-6 flex justify-center overflow-hidden border border-[#1a3a57]">
                <div
                  className={`relative rounded-xl overflow-hidden shadow-2xl border-2 border-[#c9a45d] flex ${
                    coverPreviewMode === 'desktop'
                      ? 'w-full max-w-[680px] aspect-[16/9]'
                      : 'w-[270px] aspect-[9/16]'
                  }`}
                >
                  {/* Simulated 5-Band Navy Leather Spine */}
                  <div
                    className={`shrink-0 h-full flex flex-col justify-evenly py-2 border-r border-[#c9a45d]/80 ${
                      coverPreviewMode === 'desktop' ? 'w-9' : 'w-6'
                    }`}
                    style={{
                      background:
                        'linear-gradient(90deg, #061320 0%, #1c476e 38%, #0c2238 82%, #cba357 100%)',
                    }}
                  >
                    {[1, 2, 3, 4, 5].map((b) => (
                      <div
                        key={b}
                        className="h-2 w-full"
                        style={{
                          background: 'linear-gradient(90deg, #785926, #f8e2a6 45%, #84632c)',
                        }}
                      />
                    ))}
                  </div>

                  {/* Artwork Background */}
                  <div className="relative flex-1 bg-[#f6ebdd]">
                    <img
                      src={
                        coverPreviewMode === 'desktop'
                          ? activeDraft.desktopArtworkUrl || '/assets/souvenir/cover/desktop-bg.webp'
                          : activeDraft.mobileArtworkUrl || '/assets/souvenir/cover/mobile-bg.webp'
                      }
                      alt="Cover preview"
                      className="absolute inset-0 w-full h-full object-cover"
                    />
                    {activeDraft.schoolPhotoUrl &&
                      activeDraft.schoolPhotoUrl !== '/assets/homepage/hero_panorama.jpg' && (
                        <img
                          src={activeDraft.schoolPhotoUrl}
                          alt="Custom campus photo"
                          className="absolute inset-x-[14%] top-[40%] h-[32%] w-[72%] object-cover rounded-lg border-2 border-[#c9a45d] opacity-95"
                        />
                      )}
                    <div className="relative z-10 h-full flex flex-col items-center justify-between p-3 text-center">
                      <div className="flex flex-col items-center">
                        <img
                          src={activeDraft.schoolLogoUrl || '/assets/school_logo.png'}
                          alt="School crest"
                          className={`rounded-full border-2 border-[#c9a45d] bg-white/95 object-contain shadow ${
                            coverPreviewMode === 'desktop' ? 'w-11 h-11' : 'w-12 h-12'
                          }`}
                        />
                        {coverPreviewMode === 'desktop' && (
                          <div className="text-[10px] font-black text-[#2f2117] mt-1">
                            65 Years • ({activeDraft.reunionYear || '1962 — 2027'})
                          </div>
                        )}
                        <div className="text-sm sm:text-base font-black text-[#102d46] leading-tight mt-0.5">
                          {activeDraft.coverTitleEn &&
                          activeDraft.coverTitleEn !== 'The Grand Souvenir Book'
                            ? activeDraft.coverTitleEn
                            : 'The Grand Souvenir Book'}
                        </div>
                        <span className="mt-0.5 inline-block px-3 py-0.5 rounded bg-[#6b1824] text-[#f9eedc] border border-[#d6b166] text-[10px] font-bold">
                          → {activeDraft.coverTitleBn || 'স্মরণিকা গ্রন্থ'} ←
                        </span>
                      </div>

                      <div className="w-full max-w-[230px] flex flex-col items-center gap-1 pb-1">
                        <div className="flex gap-1.5">
                          <span className="px-2.5 py-1 rounded-full bg-[#e6c278] text-[#26180c] text-[9px] font-black border border-[#8a6427]">
                            Open the Book
                          </span>
                          <span className="px-2.5 py-1 rounded-full bg-[#faf3e8] text-[#26180c] text-[9px] font-bold border border-[#6b5239]">
                            Write a Memory
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 4 Uploadable Artwork & Heritage Asset Slots */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2">
                {(
                  [
                    {
                      kind: 'desktop' as const,
                      field: 'desktopArtworkUrl' as const,
                      fallback: '/assets/souvenir/cover/desktop-bg.webp',
                      title: 'Desktop Art (16:9 WebP)',
                      accept: 'image/webp,image/png,image/jpeg',
                    },
                    {
                      kind: 'mobile' as const,
                      field: 'mobileArtworkUrl' as const,
                      fallback: '/assets/souvenir/cover/mobile-bg.webp',
                      title: 'Mobile Art (9:16 WebP)',
                      accept: 'image/webp,image/png,image/jpeg',
                    },
                    {
                      kind: 'logo' as const,
                      field: 'schoolLogoUrl' as const,
                      fallback: '/assets/school_logo.png',
                      title: 'Official School Logo (PNG)',
                      accept: 'image/png,image/webp,image/jpeg',
                    },
                    {
                      kind: 'photo' as const,
                      field: 'schoolPhotoUrl' as const,
                      fallback: '/assets/homepage/hero_panorama.jpg',
                      title: 'School Building Photo',
                      accept: 'image/jpeg,image/webp,image/png',
                    },
                  ]
                ).map((slot) => (
                  <div
                    key={slot.kind}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-slate-800 flex items-center gap-1">
                        <ImageIcon className="w-3.5 h-3.5 text-[#732824]" />
                        {slot.title}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateDraft({ [slot.field]: slot.fallback })}
                        className="text-[11px] font-bold text-slate-500 hover:text-slate-900 underline cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                    <img
                      src={activeDraft[slot.field] || slot.fallback}
                      alt={slot.title}
                      className="w-full h-24 object-contain bg-white rounded-lg border border-slate-200 p-1"
                    />
                    <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#102d46] text-[#f3dcab] font-bold cursor-pointer hover:brightness-110">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingAsset === slot.kind
                        ? isBn
                          ? 'আপলোড হচ্ছে...'
                          : 'Uploading...'
                        : isBn
                          ? 'নতুন ছবি আপলোড'
                          : 'Replace File'}
                      <input
                        type="file"
                        accept={slot.accept}
                        disabled={uploadingAsset !== null}
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          void handleUploadAsset(slot.kind, file);
                        }}
                      />
                    </label>
                  </div>
                ))}
              </div>
            </div>

            {/* Cover Titles, Anniversary Labels & Opening Copy */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <h5 className="text-sm font-black text-slate-900">
                {isBn
                  ? 'কভার শিরোনাম, বার্ষিকী ব্যাজ ও প্রারম্ভিক পাতার লেখা'
                  : 'Cover Typography, Anniversary Crest & Opening Pages Copy'}
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {[
                  { k: 'coverTitleEn' as const, label: 'Cover Main Title (English)' },
                  { k: 'coverTitleBn' as const, label: 'Cover Ribbon Title (Bangla)' },
                  { k: 'anniversaryTitleEn' as const, label: 'Top Bar / Badge (English)' },
                  { k: 'anniversaryTitleBn' as const, label: 'Top Bar / Badge (Bangla)' },
                  { k: 'anniversaryEstEn' as const, label: 'ESTD Label (e.g. ESTD. 1962)' },
                  { k: 'reunionYear' as const, label: 'Reunion Years (e.g. 1962 — 2027)' },
                  { k: 'coverSubtitleBn' as const, label: 'Institution Subtitle (Bangla)' },
                  { k: 'coverSubtitleEn' as const, label: 'Institution Subtitle (English)' },
                  { k: 'mottoEn' as const, label: 'Heritage Motto (English)' },
                  { k: 'welcomeHeadingBn' as const, label: 'Welcome Heading (Bangla)' },
                  { k: 'welcomeHeadingEn' as const, label: 'Welcome Heading (English)' },
                  { k: 'editorialNoteAuthorEn' as const, label: 'Editorial Attribution (English)' },
                ].map((f) => (
                  <label key={f.k} className="space-y-1 font-bold text-slate-700">
                    <span>{f.label}</span>
                    <input
                      type="text"
                      value={activeDraft[f.k] || ''}
                      onChange={(e) => updateDraft({ [f.k]: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </label>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1 font-bold text-slate-700">
                  <span>Welcome Message (Bangla)</span>
                  <textarea
                    rows={3}
                    value={activeDraft.welcomeMessageBn || ''}
                    onChange={(e) => updateDraft({ welcomeMessageBn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <label className="space-y-1 font-bold text-slate-700">
                  <span>Welcome Message (English)</span>
                  <textarea
                    rows={3}
                    value={activeDraft.welcomeMessageEn || ''}
                    onChange={(e) => updateDraft({ welcomeMessageEn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <label className="space-y-1 font-bold text-slate-700">
                  <span>Editorial Foreword Body (Bangla)</span>
                  <textarea
                    rows={3}
                    value={activeDraft.editorialNoteBodyBn || ''}
                    onChange={(e) => updateDraft({ editorialNoteBodyBn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
                <label className="space-y-1 font-bold text-slate-700">
                  <span>Editorial Foreword Body (English)</span>
                  <textarea
                    rows={3}
                    value={activeDraft.editorialNoteBodyEn || ''}
                    onChange={(e) => updateDraft({ editorialNoteBodyEn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </label>
              </div>

              {/* Draft Save vs Approved Cover Publish Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setBanner(null);
                    try {
                      await SouvenirService.adminSaveCoverDraft(activeDraft, adminName);
                      setBanner({
                        type: 'ok',
                        msg: isBn
                          ? 'কভার ড্রাফট সংরক্ষিত হয়েছে (লাইভ সাইটে এখনও প্রকাশিত হয়নি)।'
                          : 'Cover saved as Draft. Live public cover unchanged.',
                      });
                    } catch (err: any) {
                      setBanner({ type: 'err', msg: err?.message || 'Draft save failed' });
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-black cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  {isBn ? 'ড্রাফট হিসেবে সংরক্ষণ' : 'Save as Draft'}
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={coverPublishLabel}
                    onChange={(e) => setCoverPublishLabel(e.target.value)}
                    placeholder={isBn ? 'নোট (ঐচ্ছিক)' : 'Version label (optional)'}
                    className="px-3 py-2 rounded-xl border border-slate-300 text-xs w-48"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          isBn
                            ? 'বর্তমান ড্রাফট কভারটি লাইভ /souvenir পাতায় প্রকাশ করতে চান? পূর্ববর্তী কভারটি ব্যাকআপ হিসেবে সংরক্ষিত থাকবে।'
                            : 'Publish this cover design to the live /souvenir page? Your previous live cover will be backed up in history.'
                        )
                      ) {
                        return;
                      }
                      setBusy(true);
                      setBanner(null);
                      try {
                        const updatedHistory = await SouvenirService.adminPublishCover(
                          activeDraft,
                          coverPublishLabel,
                          adminName
                        );
                        setBookConfig(activeDraft);
                        setCoverHistory(updatedHistory);
                        setCoverPublishLabel('');
                        setBanner({
                          type: 'ok',
                          msg: isBn
                            ? 'অনুমোদিত কভারটি সফলভাবে লাইভে প্রকাশিত হয়েছে!'
                            : 'Approved cover published cleanly! Previous cover archived.',
                        });
                      } catch (err: any) {
                        setBanner({ type: 'err', msg: err?.message || 'Cover publish failed' });
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                  >
                    <Globe className="w-4 h-4" />
                    {isBn ? 'অনুমোদিত কভার প্রকাশ করুন' : 'Publish Approved Cover'}
                  </button>
                </div>
              </div>
            </div>

            {/* Restore Previous Published Cover Snapshots */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h5 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <RotateCcw className="w-4 h-4 text-[#732824]" />
                {isBn
                  ? `পূর্ববর্তী কভার সংস্করণসমূহ (${coverHistory.length})`
                  : `Restore Previous Published Cover (${coverHistory.length})`}
              </h5>
              {coverHistory.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {isBn
                    ? 'নতুন কভার প্রকাশ করলে পূর্বের কভারের ব্যাকআপ এখানে জমা হবে।'
                    : 'Previous published covers appear here automatically whenever a new cover is published.'}
                </p>
              ) : (
                <div className="space-y-2">
                  {coverHistory.map((snap) => (
                    <div
                      key={snap.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    >
                      <div>
                        <p className="font-black text-slate-800">{snap.label}</p>
                        <p className="text-[11px] text-slate-500">
                          {snap.config.coverTitleEn} • {snap.savedByName} • {formatDhakaDateTime(snap.savedAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setCoverDraft(snap.config);
                            setBanner({
                              type: 'ok',
                              msg: isBn
                                ? 'পূর্ববর্তী কভারটি ড্রাফট এডিটরে লোড হয়েছে।'
                                : 'Previous cover loaded into Draft Preview. Review and Publish when ready.',
                            });
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-bold hover:bg-slate-100 cursor-pointer"
                        >
                          {isBn ? 'ড্রাফটে আনুন' : 'Load into Draft'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            if (!window.confirm(isBn ? 'এই পূর্ববর্তী কভারটি পুনরায় লাইভ করবেন?' : 'Restore and publish this previous cover immediately?')) return;
                            setBusy(true);
                            try {
                              const nextHist = await SouvenirService.adminPublishCover(
                                snap.config,
                                `Restored: ${snap.label}`,
                                adminName
                              );
                              setCoverDraft(snap.config);
                              setBookConfig(snap.config);
                              setCoverHistory(nextHist);
                              setBanner({
                                type: 'ok',
                                msg: isBn ? 'পূর্ববর্তী কভারটি পুনঃপ্রকাশিত হয়েছে!' : 'Previous cover restored cleanly!',
                              });
                            } catch (err: any) {
                              setBanner({ type: 'err', msg: err?.message || 'Restore failed' });
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#102d46] text-[#f3dcab] font-bold hover:brightness-110 cursor-pointer"
                        >
                          {isBn ? 'পুনরুদ্ধার ও প্রকাশ' : 'Restore Cover'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* SUB-TAB 5: DRAFT LAYOUT REVISIONS & PUBLISHED EDITION SNAPSHOTS */}
      {studioTab === 'revisions' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h4 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
              <Palette className="w-4 h-4 text-[#732824]" />
              {isBn ? 'ড্রাফট লেআউট রিভিশন ইতিহাস' : 'Draft Layout Revisions (Auto / Manual / Hybrid)'}
            </h4>
            {layoutRevisions.length === 0 ? (
              <p className="text-xs text-slate-500">
                {isBn ? 'ড্রাফট সংরক্ষণ করলে প্রতিটি সংস্করণ এখানে দেখা যাবে।' : 'Saved studio revisions appear here.'}
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {layoutRevisions.map((r) => (
                  <div key={r.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                    <div>
                      <p className="font-bold text-slate-900">
                        Rev #{r.revisionNumber} <span className="uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px]">{r.mode}</span>
                      </p>
                      <p className="text-slate-600">{r.note || 'Studio revision'}</p>
                      <p className="text-[11px] text-slate-400">
                        {r.createdByName} • {formatDhakaDateTime(r.createdAt, uiLang)}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        await SouvenirService.adminRestoreLayoutRevision(r.id, adminName);
                        await loadWorkspace();
                        setBanner({ type: 'ok', msg: `Restored Draft Revision #${r.revisionNumber}.` });
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-amber-50 font-bold text-slate-700 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      {isBn ? 'ফিরুন' : 'Restore'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h4 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
              <History className="w-4 h-4 text-[#732824]" />
              {isBn ? 'প্রকাশিত সংস্করণের ইতিহাস ও পুনরুদ্ধার' : 'Published Edition Version History'}
            </h4>
            {versions.length === 0 ? (
              <p className="text-xs text-slate-500">
                {isBn ? 'প্রকাশ করার পর সংস্করণগুলোর তালিকা এখানে থাকবে।' : 'Published versions appear here.'}
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                      v.isActivePublic ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="font-bold text-slate-900">
                        v{v.versionNumber} {v.versionLabel ? `(${v.versionLabel})` : ''}
                        {v.isActivePublic && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px]">
                            ACTIVE PUBLIC
                          </span>
                        )}
                      </p>
                      <p className="text-slate-500">
                        {v.publishedByName} • {formatDhakaDateTime(v.createdAt, uiLang)}
                      </p>
                    </div>
                    {!v.isActivePublic && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          await SouvenirService.adminRestoreVersion(v.id, adminName);
                          await loadWorkspace();
                          setBanner({ type: 'ok', msg: `Restored Published v${v.versionNumber}.` });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-amber-50 font-bold text-slate-700 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {isBn ? 'ফিরুন' : 'Restore'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
