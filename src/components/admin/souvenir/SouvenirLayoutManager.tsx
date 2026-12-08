import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  GripVertical,
  History,
  Plus,
  Redo2,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  SouvenirEdition,
  SouvenirPageModel,
  SouvenirPageTemplate,
  SouvenirPublicationVersion,
  SouvenirSubmission,
} from '../../../types/souvenir';
import { SouvenirService } from '../../../services/souvenirService';
import { formatDhakaDateTime } from '../../../utils/souvenirMedia';

interface LayoutItem {
  id: string;
  pageId: string;
  submissionId: string;
  positionRank: number;
  submission: SouvenirSubmission;
}

interface SouvenirLayoutManagerProps {
  uiLang: 'bn' | 'en';
  adminName: string;
  simpleMode: boolean;
  onOpenPreview: (pageId?: string) => void;
  onOpenSubmission: (submissionId: string) => void;
}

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
  const [pages, setPages] = useState<SouvenirPageModel[]>([]);
  const [items, setItems] = useState<LayoutItem[]>([]);
  const [unassigned, setUnassigned] = useState<SouvenirSubmission[]>([]);
  const [versions, setVersions] = useState<SouvenirPublicationVersion[]>([]);
  const [selectedPageId, setSelectedPageId] = useState<string>('');

  // Undo / Redo layout snapshot stacks
  const [undoLayouts, setUndoLayouts] = useState<Array<{ submissionId: string; pageId: string; positionRank: number }[]>>([]);
  const [redoLayouts, setRedoLayouts] = useState<Array<{ submissionId: string; pageId: string; positionRank: number }[]>>([]);

  // New Page Form
  const [showNewPageForm, setShowNewPageForm] = useState(false);
  const [newPageTitleBn, setNewPageTitleBn] = useState('');
  const [newPageTitleEn, setNewPageTitleEn] = useState('');
  const [newPageTemplate, setNewPageTemplate] = useState<SouvenirPageTemplate>('classic_list');

  // Drag & Drop tracking
  const [dragSubId, setDragSubId] = useState<string | null>(null);
  const [positionDrafts, setPositionDrafts] = useState<Record<string, string>>({});

  const loadWorkspace = async () => {
    setLoading(true);
    try {
      const ws = await SouvenirService.adminFetchLayoutWorkspace();
      setEdition(ws.edition);
      setPages(ws.pages);
      setItems(ws.items);
      setUnassigned(ws.unassignedApproved);
      setVersions(ws.versions);
      if (!selectedPageId && ws.pages[0]) {
        setSelectedPageId(ws.pages[0].id);
      }
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Failed to load layout workspace' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadWorkspace();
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

  const pageItems = items
    .filter((i) => i.pageId === selectedPageId)
    .sort((a, b) => a.positionRank - b.positionRank);

  const selectedPage = pages.find((p) => p.id === selectedPageId) || null;

  const moveItemSingleRow = async (
    submissionId: string,
    targetPageId: string,
    newRank: number
  ) => {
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
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= pageItems.length || !selectedPage) return;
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
        // Rare midpoint collision -> cleanly space this single page's items without touching other pages
        const reordered = [...withoutMoving];
        reordered.splice(toIdx, 0, moving);
        setBusy(true);
        pushUndoSnapshot();
        try {
          for (let i = 0; i < reordered.length; i++) {
            await SouvenirService.adminMoveItem(
              edition!.id,
              reordered[i].submissionId,
              selectedPage.id,
              (i + 1) * 1000,
              adminName
            );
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

  const handleAutoOrderPage = async (mode: 'batch' | 'category' | 'date') => {
    if (!edition || !selectedPage || pageItems.length < 2) return;
    pushUndoSnapshot();
    setBusy(true);
    try {
      const sorted = [...pageItems].sort((a, b) => {
        if (mode === 'batch') return (a.submission.sscBatch || '').localeCompare(b.submission.sscBatch || '');
        if (mode === 'category') return a.submission.categoryId.localeCompare(b.submission.categoryId);
        return new Date(a.submission.createdAt).getTime() - new Date(b.submission.createdAt).getTime();
      });
      for (let i = 0; i < sorted.length; i++) {
        await SouvenirService.adminMoveItem(edition.id, sorted[i].submissionId, selectedPage.id, (i + 1) * 1000, adminName);
      }
      setBanner({
        type: 'ok',
        msg: isBn ? `পৃষ্ঠা ${selectedPage.pageNumber} স্বয়ংক্রিয়ভাবে সাজানো হয়েছে।` : 'Page items auto-sorted.',
      });
      await loadWorkspace();
    } finally {
      setBusy(false);
    }
  };

  const handleUndoLayout = async () => {
    if (!edition || undoLayouts.length === 0) return;
    const targetSnap = undoLayouts[undoLayouts.length - 1];
    setRedoLayouts((r) => [...r, currentSnapshot()]);
    setUndoLayouts((u) => u.slice(0, -1));
    setBusy(true);
    try {
      for (const row of targetSnap) {
        await SouvenirService.adminMoveItem(edition.id, row.submissionId, row.pageId, row.positionRank, adminName);
      }
      await loadWorkspace();
      setBanner({ type: 'ok', msg: isBn ? 'পূর্বের সাজানো অবস্থায় ফেরানো হয়েছে।' : 'Layout undo applied.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRedoLayout = async () => {
    if (!edition || redoLayouts.length === 0) return;
    const targetSnap = redoLayouts[redoLayouts.length - 1];
    setUndoLayouts((u) => [...u, currentSnapshot()]);
    setRedoLayouts((r) => r.slice(0, -1));
    setBusy(true);
    try {
      for (const row of targetSnap) {
        await SouvenirService.adminMoveItem(edition.id, row.submissionId, row.pageId, row.positionRank, adminName);
      }
      await loadWorkspace();
      setBanner({ type: 'ok', msg: isBn ? 'আগের ধাপে যাওয়া হয়েছে।' : 'Layout redo applied.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edition || !newPageTitleBn.trim()) return;
    setBusy(true);
    try {
      const nextNum = pages.reduce((m, p) => Math.max(m, p.pageNumber), 0) + 1;
      await SouvenirService.adminCreatePage(
        edition.id,
        {
          pageNumber: nextNum,
          titleBn: newPageTitleBn.trim(),
          titleEn: newPageTitleEn.trim() || newPageTitleBn.trim(),
          layoutTemplate: newPageTemplate,
          isVisible: true,
        },
        adminName
      );
      setNewPageTitleBn('');
      setNewPageTitleEn('');
      setShowNewPageForm(false);
      await loadWorkspace();
      setBanner({ type: 'ok', msg: isBn ? `নতুন পৃষ্ঠা ${nextNum} তৈরি হয়েছে।` : `Created Page ${nextNum}.` });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Could not create page' });
    } finally {
      setBusy(false);
    }
  };

  const handlePublishEdition = async (onlySelectedPage = false) => {
    if (!edition) return;
    setBusy(true);
    try {
      const ver = await SouvenirService.adminPublishEdition(
        edition.id,
        onlySelectedPage && selectedPage ? `Page ${selectedPage.pageNumber}` : 'Complete Edition',
        onlySelectedPage && selectedPage ? [selectedPage.id] : null,
        adminName
      );
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn
          ? `প্রকাশনা সম্পন্ন হয়েছে (সংস্করণ v${ver})! ওয়েবসাইটে লাইভ দেখা যাচ্ছে।`
          : `Published Edition v${ver} cleanly to public Souvenir!`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Publish failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreVersion = async (verId: string) => {
    setBusy(true);
    try {
      const restored = await SouvenirService.adminRestoreVersion(verId, adminName);
      await loadWorkspace();
      setBanner({
        type: 'ok',
        msg: isBn ? `পূর্ববর্তী প্রকাশিত সংস্করণ v${restored} পুনরুদ্ধার করা হয়েছে।` : `Restored Version v${restored}.`,
      });
    } catch (err: any) {
      setBanner({ type: 'err', msg: err?.message || 'Restore failed' });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl p-10 border border-slate-200 text-center text-sm text-slate-500">
        {isBn ? 'স্মরণিকা পেজ ম্যানেজার লোড হচ্ছে...' : 'Loading Page & Layout Manager...'}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Action Header */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base sm:text-lg font-black text-slate-900">
            {isBn ? 'স্মরণিকা পেজ সাজান | Page & Layout Manager' : 'Souvenir Page & Layout Manager'}
          </h3>
          <p className="text-xs text-slate-500">
            {isBn
              ? 'যেকোনো লেখা টেনে এনে বা তীর চিহ্ন দিয়ে পৃষ্ঠা ও অবস্থান পরিবর্তন করুন, তারপর "সম্পূর্ণ স্মরণিকা প্রকাশ করুন" চাপুন।'
              : 'Drag cards or use arrows to reorder items across pages, preview, then publish the active edition.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={undoLayouts.length === 0 || busy}
            onClick={handleUndoLayout}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
          <button
            type="button"
            disabled={redoLayouts.length === 0 || busy}
            onClick={handleRedoLayout}
            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
            Redo
          </button>
          <button
            type="button"
            onClick={() => onOpenPreview(selectedPage?.id)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-700/30 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-950"
          >
            <Eye className="w-3.5 h-3.5" />
            {isBn ? 'ড্রাফট প্রিভিউ' : 'Preview Layout'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handlePublishEdition(false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-xs disabled:opacity-50"
          >
            <Globe className="w-4 h-4" />
            {isBn ? 'সম্পূর্ণ স্মরণিকা প্রকাশ করুন' : 'Publish Complete Edition'}
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`p-3 rounded-xl border text-xs font-bold ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {banner.msg}
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Pages List & Unassigned Pool */}
        <div className="lg:col-span-4 space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-[#732824]" />
                {isBn ? `পৃষ্ঠাসমূহ (${pages.length})` : `Book Pages (${pages.length})`}
              </h4>
              <button
                type="button"
                onClick={() => setShowNewPageForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#732824] text-white text-xs font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                {isBn ? 'নতুন পৃষ্ঠা' : 'Add Page'}
              </button>
            </div>

            {showNewPageForm && (
              <form onSubmit={handleCreatePage} className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
                <input
                  type="text"
                  required
                  value={newPageTitleBn}
                  onChange={(e) => setNewPageTitleBn(e.target.value)}
                  placeholder={isBn ? 'বাংলা শিরোনাম *' : 'Bangla page title *'}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
                <input
                  type="text"
                  value={newPageTitleEn}
                  onChange={(e) => setNewPageTitleEn(e.target.value)}
                  placeholder={isBn ? 'ইংরেজি শিরোনাম (ঐচ্ছিক)' : 'English title (optional)'}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
                <select
                  value={newPageTemplate}
                  onChange={(e) => setNewPageTemplate(e.target.value as SouvenirPageTemplate)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                >
                  <option value="classic_list">{isBn ? 'ক্লাসিক তালিকা লেআউট' : 'Classic List'}</option>
                  <option value="featured_spread">{isBn ? 'ফিচার্ড স্প্রেড' : 'Featured Spread'}</option>
                  <option value="photo_showcase">{isBn ? 'ছবি গ্যালারি লেআউট' : 'Photo Showcase'}</option>
                  <option value="poem_columns">{isBn ? 'কবিতার কলাম' : 'Poem Columns'}</option>
                  <option value="single_article">{isBn ? 'একক প্রবন্ধ পৃষ্ঠা' : 'Single Article'}</option>
                </select>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                >
                  {isBn ? 'পৃষ্ঠা যোগ করুন' : 'Save Page'}
                </button>
              </form>
            )}

            <div className="space-y-1.5">
              {pages.map((pg, idx) => {
                const count = items.filter((i) => i.pageId === pg.id).length;
                const active = pg.id === selectedPageId;
                return (
                  <div
                    key={pg.id}
                    onClick={() => setSelectedPageId(pg.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => {
                      if (dragSubId) {
                        const maxRank = items
                          .filter((i) => i.pageId === pg.id)
                          .reduce((m, i) => Math.max(m, i.positionRank), 0);
                        moveItemSingleRow(dragSubId, pg.id, maxRank + 1000);
                        setDragSubId(null);
                      }
                    }}
                    className={`p-2.5 rounded-xl border cursor-pointer transition-all ${
                      active
                        ? 'bg-[#732824] text-white border-[#732824]'
                        : 'bg-slate-50 hover:bg-amber-50/70 text-slate-800 border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-black truncate">
                          {isBn ? `পৃষ্ঠা ${pg.pageNumber}: ${pg.titleBn}` : `Page ${pg.pageNumber}: ${pg.titleEn}`}
                        </p>
                        <p className={`text-[11px] ${active ? 'text-amber-200' : 'text-slate-500'}`}>
                          {count} {isBn ? 'টি লেখা' : 'items'} • {pg.isPublished ? (isBn ? 'প্রকাশিত' : 'Live') : (isBn ? 'ড্রাফট' : 'Draft')}
                          {!pg.isVisible && (isBn ? ' (লুকানো)' : ' (Hidden)')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title={isBn ? 'দৃশ্যমান/লুকান' : 'Toggle Visibility'}
                          onClick={async () => {
                            await SouvenirService.adminUpdatePage(pg.id, { isVisible: !pg.isVisible });
                            await loadWorkspace();
                          }}
                          className={`p-1 rounded ${active ? 'hover:bg-white/20' : 'hover:bg-slate-200'}`}
                        >
                          {pg.isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        </button>
                        {!simpleMode && pages.length > 1 && idx > 0 && (
                          <button
                            type="button"
                            title={isBn ? 'পৃষ্ঠা মুছুন (লেখা নিরাপদ থাকবে)' : 'Delete page (keeps submissions safe)'}
                            onClick={async () => {
                              await SouvenirService.adminDeletePageSafely(pg.id, adminName);
                              if (selectedPageId === pg.id && pages[0]) setSelectedPageId(pages[0].id);
                              await loadWorkspace();
                            }}
                            className={`p-1 rounded ${active ? 'hover:bg-white/20 text-rose-200' : 'hover:bg-red-100 text-red-600'}`}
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

          {/* Unassigned Approved Pool */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h4 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-600" />
              {isBn ? `অবণ্টনকৃত অনুমোদিত লেখা (${unassigned.length})` : `Unassigned Approved (${unassigned.length})`}
            </h4>
            {unassigned.length === 0 ? (
              <p className="text-xs text-slate-500">
                {isBn ? 'সব অনুমোদিত লেখা পৃষ্ঠায় যুক্ত করা আছে।' : 'All approved submissions are assigned to pages.'}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {unassigned.map((u) => (
                  <div
                    key={u.id}
                    draggable
                    onDragStart={() => setDragSubId(u.id)}
                    className="p-2 rounded-xl border border-amber-200 bg-amber-50/70 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{u.title}</p>
                      <p className="text-slate-500 truncate">{u.contributorName}</p>
                    </div>
                    {selectedPage && (
                      <button
                        type="button"
                        onClick={() => {
                          const maxRank = pageItems.reduce((m, i) => Math.max(m, i.positionRank), 0);
                          moveItemSingleRow(u.id, selectedPage.id, maxRank + 1000);
                        }}
                        className="px-2 py-1 rounded-lg bg-[#732824] text-white font-bold shrink-0"
                      >
                        + {isBn ? 'যোগ' : 'Assign'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Active Page Item Ordering & Publication Versions */}
        <div className="lg:col-span-8 space-y-4">
          {selectedPage && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h4 className="text-base font-black text-slate-900">
                    {isBn
                      ? `পৃষ্ঠা ${selectedPage.pageNumber}: ${selectedPage.titleBn}`
                      : `Page ${selectedPage.pageNumber}: ${selectedPage.titleEn}`}
                  </h4>
                  <p className="text-xs text-slate-500">
                    {isBn
                      ? `টেমপ্লেট: ${selectedPage.layoutTemplate} • মোট লেখা: ${pageItems.length}`
                      : `Template: ${selectedPage.layoutTemplate} • Items: ${pageItems.length}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAutoOrderPage('batch')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700"
                  >
                    {isBn ? 'ব্যাচ অনুযায়ী সাজান' : 'Sort by Batch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAutoOrderPage('category')}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-bold text-slate-700"
                  >
                    {isBn ? 'বিভাগ অনুযায়ী সাজান' : 'Sort by Category'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePublishEdition(true)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {isBn ? 'শুধু এই পৃষ্ঠা প্রকাশ' : 'Publish This Page'}
                  </button>
                </div>
              </div>

              {pageItems.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 border border-dashed border-slate-300 rounded-xl">
                  {isBn
                    ? 'এই পৃষ্ঠায় এখনো কোনো স্মরণিকা যোগ করা হয়নি। বাম পাশ থেকে বা অনুমোদন করার সময় এই পৃষ্ঠা নির্বাচন করুন।'
                    : 'No items on this page yet. Assign from Unassigned Approved or during submission approval.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {pageItems.map((it, idx) => (
                    <div
                      key={it.id}
                      draggable
                      onDragStart={() => setDragSubId(it.submissionId)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (!dragSubId) return;
                        const fromIdx = pageItems.findIndex((p) => p.submissionId === dragSubId);
                        if (fromIdx >= 0) {
                          handleReorderWithinPage(fromIdx, idx);
                        } else {
                          moveItemSingleRow(dragSubId, selectedPage.id, it.positionRank - 500);
                        }
                        setDragSubId(null);
                      }}
                      className="p-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-amber-50/40 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" />
                        <span className="w-7 h-7 rounded-full bg-[#732824] text-amber-50 text-xs font-black flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenSubmission(it.submissionId)}
                            className="text-sm font-bold text-slate-900 hover:underline text-left truncate block max-w-full"
                          >
                            {it.submission.title}
                          </button>
                          <p className="text-xs text-slate-500 truncate">
                            {it.submission.contributorName}
                            {it.submission.sscBatch ? ` • ${it.submission.sscBatch}` : ''} •{' '}
                            {it.submission.publicationStatus === 'published'
                              ? isBn
                                ? 'প্রকাশিত'
                                : 'Published'
                              : isBn
                                ? 'ড্রাফট'
                                : 'Draft'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={idx === 0 || busy}
                          onClick={() => handleReorderWithinPage(idx, idx - 1)}
                          title={isBn ? 'উপরে নিন' : 'Move Up'}
                          className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-35"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === pageItems.length - 1 || busy}
                          onClick={() => handleReorderWithinPage(idx, idx + 1)}
                          title={isBn ? 'নিচে নিন' : 'Move Down'}
                          className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-35"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>

                        {!simpleMode && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0 || busy}
                              onClick={() => handleReorderWithinPage(idx, 0)}
                              className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold disabled:opacity-35"
                            >
                              {isBn ? 'প্রথম' : 'First'}
                            </button>
                            <button
                              type="button"
                              disabled={idx === pageItems.length - 1 || busy}
                              onClick={() => handleReorderWithinPage(idx, pageItems.length - 1)}
                              className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-bold disabled:opacity-35"
                            >
                              {isBn ? 'শেষ' : 'Last'}
                            </button>
                            <input
                              type="number"
                              min={1}
                              max={pageItems.length}
                              value={positionDrafts[it.submissionId] ?? String(idx + 1)}
                              onChange={(e) =>
                                setPositionDrafts((d) => ({ ...d, [it.submissionId]: e.target.value }))
                              }
                              onBlur={() => {
                                const targetPos = Number(positionDrafts[it.submissionId] || idx + 1) - 1;
                                if (Number.isFinite(targetPos) && targetPos >= 0 && targetPos < pageItems.length && targetPos !== idx) {
                                  handleReorderWithinPage(idx, targetPos);
                                }
                              }}
                              className="w-12 px-1.5 py-1 rounded-lg border border-slate-300 bg-white text-xs text-center"
                              title={isBn ? 'নতুন অবস্থান নম্বর দিন' : 'Direct position #'}
                            />
                          </>
                        )}

                        <select
                          value={selectedPage.id}
                          onChange={(e) => {
                            const nextPageId = e.target.value;
                            if (nextPageId && nextPageId !== selectedPage.id) {
                              const destMax = items
                                .filter((x) => x.pageId === nextPageId)
                                .reduce((m, x) => Math.max(m, x.positionRank), 0);
                              moveItemSingleRow(it.submissionId, nextPageId, destMax + 1000);
                            }
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                          title={isBn ? 'অন্য পৃষ্ঠায় পাঠান' : 'Move to page'}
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

          {/* Published Edition Versions (Instant Rollback) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h4 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
              <History className="w-4 h-4 text-[#732824]" />
              {isBn ? 'প্রকাশিত সংস্করণের ইতিহাস ও পুনরুদ্ধার' : 'Published Edition Version History'}
            </h4>
            {versions.length === 0 ? (
              <p className="text-xs text-slate-500">
                {isBn ? 'প্রকাশ করার পর সংস্করণগুলোর তালিকা এখানে থাকবে।' : 'Snapshots appear here whenever you publish.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                      v.isActivePublic ? 'border-emerald-300 bg-emerald-50/70' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="font-bold text-slate-900">
                        v{v.versionNumber} {v.versionLabel ? `(${v.versionLabel})` : ''}{' '}
                        {v.isActivePublic && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px]">
                            ACTIVE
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
                        onClick={() => handleRestoreVersion(v.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-slate-300 hover:bg-amber-50 font-bold text-slate-700"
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
      </div>
    </div>
  );
};
