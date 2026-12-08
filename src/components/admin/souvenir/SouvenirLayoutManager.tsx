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
  Monitor,
  Palette,
  Plus,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
} from 'lucide-react';
import {
  SouvenirBookPresentationConfig,
  SouvenirChapterModel,
  SouvenirEdition,
  SouvenirLayoutRevision,
  SouvenirPageAssignmentMeta,
  SouvenirPageModel,
  SouvenirPageTemplate,
  SouvenirPublicationVersion,
  SouvenirSubmission,
  SouvenirVisualTheme,
} from '../../../types/souvenir';
import { SouvenirService } from '../../../services/souvenirService';
import { formatDhakaDateTime } from '../../../utils/souvenirMedia';
import {
  generateSmartAutoLayoutPlan,
  getTemplateMeta,
  HERITAGE_VISUAL_THEMES,
  SmartAutoLayoutPlan,
  SOUVENIR_TEMPLATES,
} from '../../../utils/souvenirEditorialEngine';
import { SouvenirTemplateThumbnail } from './SouvenirTemplateThumbnail';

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
    coverTitleBn: 'হীরক-পাঁচশ্রী • ৬৫ বছর পূর্তি স্মরণিকা',
    coverTitleEn: 'PLSC Reunion 65 • Digital Heritage Souvenir',
    coverSubtitleBn: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭',
    coverSubtitleEn: 'Police Lines School & College, Faridpur • Est. 1962',
    reunionYear: '1962 — 2027',
    emblemBadgeText: '65 YEARS OF HERITAGE • EST. 1962',
    mottoBn: 'ঐতিহ্যের সোপানে প্রাণের মিলন',
    mottoEn: 'Vintage Soul. Modern Expression.',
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
  });

  const [studioMode, setStudioMode] = useState<StudioMode>('hybrid');
  const [studioTab, setStudioTab] = useState<StudioPanelTab>('composer');
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [previewViewport, setPreviewViewport] = useState<'spread' | 'mobile'>('spread');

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
      const ws = await SouvenirService.adminFetchLayoutWorkspace();
      setEdition(ws.edition);
      setChapters(ws.chapters);
      setPages(ws.pages);
      setItems(ws.items);
      setUnassigned(ws.unassignedApproved);
      setAllApprovedPool(ws.allApprovedPool);
      setVersions(ws.versions);
      setLayoutRevisions(ws.layoutRevisions);
      if (ws.bookConfig) setBookConfig(ws.bookConfig);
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
    const plan = generateSmartAutoLayoutPlan(allApprovedPool, chapters, {
      includeChapterDividers,
      startPageNumber: 1,
    });
    setAutoPlan(plan);
    setBanner({
      type: 'ok',
      msg: isBn
        ? `SMART AUTO LAYOUT সম্পন্ন: ${plan.stats.totalSubmissions}টি লেখা → ${plan.stats.totalPages}টি পৃষ্ঠা (${plan.stats.templateVarietyCount}টি ভিন্ন টেমপ্লেট, ${plan.stats.continuationSplits}টি দীর্ঘ রচনা বিভাজন)। নিচে প্রিভিউ দেখে "Draft হিসেবে সংরক্ষণ করুন" ক্লিক করুন।`
        : `SMART AUTO LAYOUT ready: ${plan.stats.totalSubmissions} submissions arranged into ${plan.stats.totalPages} pages using ${plan.stats.templateVarietyCount} distinct templates (${plan.stats.continuationSplits} multi-page splits). Review and Save as Draft.`,
    });
  };

  const handleApplyAutoPlanAsDraft = async () => {
    if (!edition || !autoPlan) return;
    setBusy(true);
    try {
      // First save pages incrementally via apply plan (RPC resolves real UUIDs cleanly in one batch if we create pages or pass tempIds!)
      // Map each tempId cleanly by ensuring existing pages are reused or new pages inserted, then apply assignments atomically:
      const existingNonAutoPages = pages.filter((p) => !p.isAutoGenerated);
      const createdIdMap = new Map<string, string>();
      const baseNum = existingNonAutoPages.reduce((m, p) => Math.max(m, p.pageNumber), 0) + 1;

      const resolvedPagesPayload: Array<Record<string, any>> = [];
      for (let idx = 0; idx < autoPlan.pages.length; idx++) {
        const ap = autoPlan.pages[idx];
        const targetId = await SouvenirService.adminCreatePage(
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
          isAutoGenerated: true,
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
                      onClick={() => handleDuplicatePage(selectedPage)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      {isBn ? 'ডুপ্লিকেট' : 'Duplicate Design'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewViewport((v) => (v === 'spread' ? 'mobile' : 'spread'))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold cursor-pointer"
                    >
                      {previewViewport === 'spread' ? <Monitor className="w-3.5 h-3.5" /> : <Smartphone className="w-3.5 h-3.5" />}
                      {previewViewport === 'spread' ? (isBn ? 'স্প্রেড প্রিভিউ' : 'Double-Page') : (isBn ? 'মোবাইল প্রিভিউ' : 'Mobile View')}
                    </button>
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

                {/* Live Interactive Page Visual Mockup inside Studio */}
                <div
                  className={`rounded-xl border-2 border-[#D9C8AA] p-4 transition-all ${
                    previewViewport === 'mobile' ? 'max-w-sm mx-auto' : 'w-full'
                  }`}
                  style={{
                    backgroundColor:
                      HERITAGE_VISUAL_THEMES.find((x) => x.id === selectedPage.visualTheme)?.paperHex || '#F4EBDD',
                    color: selectedPage.visualTheme === 'midnight_ink' ? '#F4EBDD' : '#30251E',
                  }}
                >
                  <div className="flex items-center justify-between text-[10px] uppercase tracking-widest opacity-80 border-b border-[#B69A69]/40 pb-1.5 mb-3">
                    <span>{getTemplateMeta(selectedPage.layoutTemplate).nameEn}</span>
                    <span>FOLIO {selectedPage.pageNumber}</span>
                  </div>
                  {pageItems.length === 0 ? (
                    <div className="p-6 text-center text-xs opacity-75">
                      {isBn
                        ? 'এই পৃষ্ঠায় এখনো কোনো লেখা যুক্ত হয়নি (ড্র্যাগ করে বা "+ যোগ" দিয়ে যুক্ত করুন)।'
                        : 'No stories assigned to this page yet. Drag or click +Add from left pool.'}
                    </div>
                  ) : (
                    <div className={`grid gap-3 ${previewViewport === 'spread' && pageItems.length > 1 ? 'sm:grid-cols-2' : 'grid-cols-1'}`}>
                      {pageItems.map((it, idx) => (
                        <div key={it.id} className="p-3 rounded-lg border border-[#B69A69]/40 bg-black/5">
                          <p className="text-[10px] font-bold uppercase opacity-75">
                            #{idx + 1} {it.partTotal > 1 ? `• Part ${it.partIndex}/${it.partTotal}` : ''} {it.submission.sscBatch}
                          </p>
                          <p className="font-black text-sm mt-0.5 truncate">{it.submission.title}</p>
                          <p className="text-xs opacity-80 truncate">{it.submission.contributorName}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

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

      {/* SUB-TAB 4: COVER, WELCOME & EDITORIAL FOREWORD */}
      {studioTab === 'cover' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h4 className="text-base font-black text-slate-900 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#732824]" />
            {isBn ? 'বইয়ের মলাট ও প্রারম্ভিক পাতার লেখা কনফিগার করুন' : 'Cover, Welcome Message & Editorial Note Configuration'}
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {[
              { k: 'coverTitleBn' as const, label: 'Cover Title (Bangla)' },
              { k: 'coverTitleEn' as const, label: 'Cover Title (English)' },
              { k: 'coverSubtitleBn' as const, label: 'Cover Subtitle (Bangla)' },
              { k: 'coverSubtitleEn' as const, label: 'Cover Subtitle (English)' },
              { k: 'reunionYear' as const, label: 'Reunion Era / Year Badge' },
              { k: 'emblemBadgeText' as const, label: 'Embossed Crest Badge Text' },
              { k: 'mottoBn' as const, label: 'Heritage Motto (Bangla)' },
              { k: 'mottoEn' as const, label: 'Heritage Motto (English)' },
              { k: 'welcomeHeadingBn' as const, label: 'Welcome Page Heading (Bangla)' },
              { k: 'welcomeHeadingEn' as const, label: 'Welcome Page Heading (English)' },
              { k: 'editorialNoteHeadingBn' as const, label: 'Editorial Foreword Heading (Bangla)' },
              { k: 'editorialNoteAuthorEn' as const, label: 'Editorial Attribution (English)' },
            ].map((f) => (
              <label key={f.k} className="space-y-1 font-bold text-slate-700">
                <span>{f.label}</span>
                <input
                  type="text"
                  value={bookConfig[f.k] || ''}
                  onChange={(e) => setBookConfig((c) => ({ ...c, [f.k]: e.target.value }))}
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
                value={bookConfig.welcomeMessageBn || ''}
                onChange={(e) => setBookConfig((c) => ({ ...c, welcomeMessageBn: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </label>
            <label className="space-y-1 font-bold text-slate-700">
              <span>Welcome Message (English)</span>
              <textarea
                rows={3}
                value={bookConfig.welcomeMessageEn || ''}
                onChange={(e) => setBookConfig((c) => ({ ...c, welcomeMessageEn: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </label>
            <label className="space-y-1 font-bold text-slate-700">
              <span>Editorial Foreword Body (Bangla)</span>
              <textarea
                rows={3}
                value={bookConfig.editorialNoteBodyBn || ''}
                onChange={(e) => setBookConfig((c) => ({ ...c, editorialNoteBodyBn: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </label>
            <label className="space-y-1 font-bold text-slate-700">
              <span>Editorial Foreword Body (English)</span>
              <textarea
                rows={3}
                value={bookConfig.editorialNoteBodyEn || ''}
                onChange={(e) => setBookConfig((c) => ({ ...c, editorialNoteBodyEn: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-slate-300"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await SouvenirService.adminSaveBookPresentation(bookConfig, adminName);
                setBanner({ type: 'ok', msg: isBn ? 'কভার ও ভূমিকা সংরক্ষিত হয়েছে।' : 'Cover & opening presentation saved!' });
              } finally {
                setBusy(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-black cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {isBn ? 'কভার ও ভূমিকা সংরক্ষণ করুন' : 'Save Cover & Opening Copy'}
          </button>
        </div>
      )}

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
