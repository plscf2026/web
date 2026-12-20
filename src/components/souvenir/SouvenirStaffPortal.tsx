import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  FileText,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  MessageSquareWarning,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  SouvenirCategory,
  SouvenirMediaPolicy,
  SouvenirNotificationItem,
  SouvenirStaffActivityItem,
  SouvenirStaffDashboardStats,
  SouvenirStaffMember,
  SouvenirSubmission,
  DEFAULT_SOUVENIR_MEDIA_POLICY,
} from '../../types/souvenir';
import { SouvenirService } from '../../services/souvenirService';
import {
  extractPlainTextFromHtml,
  formatDhakaDateTime,
  resolvePlayableAudioUrl,
  sanitizeSouvenirHtml,
} from '../../utils/souvenirMedia';
import { SouvenirRichEditor } from './SouvenirRichEditor';

type StaffNavTab =
  | 'dashboard'
  | 'new_pending'
  | 'all'
  | 'under_review'
  | 'approved'
  | 'correction_requested'
  | 'rejected'
  | 'my_activity'
  | 'my_profile';

interface SouvenirStaffPortalProps {
  language: 'bn' | 'en';
  onLanguageChange?: (lang: 'bn' | 'en') => void;
  categories: SouvenirCategory[];
  mediaPolicy?: SouvenirMediaPolicy;
  onRequireLogin: () => void;
  onBackToSouvenir: () => void;
}

const SignedStaffAudioPlayer: React.FC<{ signedUrl: string }> = ({ signedUrl }) => {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let active = true;
    let revoke: () => void = () => undefined;
    void resolvePlayableAudioUrl(signedUrl).then((res) => {
      if (!active) {
        res.revoke();
        return;
      }
      revoke = res.revoke;
      setUrl(res.url);
    });
    return () => {
      active = false;
      revoke();
    };
  }, [signedUrl]);
  return url ? <audio controls src={url} className="w-full" /> : null;
};

export const SouvenirStaffPortal: React.FC<SouvenirStaffPortalProps> = ({
  language,
  onLanguageChange,
  categories,
  mediaPolicy = DEFAULT_SOUVENIR_MEDIA_POLICY,
  onRequireLogin,
  onBackToSouvenir,
}) => {
  const [uiLang, setUiLang] = useState<'bn' | 'en'>(language);
  useEffect(() => {
    setUiLang(language);
  }, [language]);
  const isBn = uiLang === 'bn';

  const [profile, setProfile] = useState<SouvenirStaffMember | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  // Forced password change on first login
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  // Workspace Data
  const [activeTab, setActiveTab] = useState<StaffNavTab>('dashboard');
  const [stats, setStats] = useState<SouvenirStaffDashboardStats | null>(null);
  const [items, setItems] = useState<SouvenirSubmission[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('');
  const [assignedOnly, setAssignedOnly] = useState(false);
  const [loadingList, setLoadingList] = useState(false);

  // Notifications & Tour
  const [notifications, setNotifications] = useState<SouvenirNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Active Submission Review Screen
  const [activeSub, setActiveSub] = useState<SouvenirSubmission | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCat, setEditCat] = useState('');
  const [editHtml, setEditHtml] = useState('');
  const [editNote, setEditNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionModal, setActionModal] = useState<'reject' | 'correction' | 'approve' | null>(null);
  const [actionReason, setActionReason] = useState('');

  // Own Activity
  const [myActivity, setMyActivity] = useState<SouvenirStaffActivityItem[]>([]);

  const perms = profile?.permissions || [];
  const hasPerm = (key: string) => perms.includes(key);

  const loadWorkspace = useCallback(async () => {
    setCheckingAuth(true);
    setAuthError(null);
    try {
      const me = await SouvenirService.staffGetMyProfile();
      setProfile(me);
      if (me.mustChangePassword) {
        setCheckingAuth(false);
        return;
      }

      const [stStats, notifRes] = await Promise.all([
        SouvenirService.staffGetDashboardStats(),
        SouvenirService.listNotifications(30),
      ]);
      setStats(stStats);
      setNotifications(notifRes.items || []);
      setUnreadCount(notifRes.unreadCount || 0);
    } catch (err: any) {
      setProfile(null);
      setAuthError(err?.message || 'Session ended or unauthorized.');
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  const loadSubmissionsForTab = useCallback(async () => {
    if (!profile || profile.mustChangePassword) return;
    if (activeTab === 'my_activity' || activeTab === 'my_profile') return;

    const statusMap: Record<string, string | undefined> = {
      dashboard: undefined,
      new_pending: 'pending',
      all: undefined,
      under_review: 'under_review',
      approved: 'approved',
      correction_requested: 'correction_requested',
      rejected: 'rejected',
    };

    setLoadingList(true);
    try {
      const res = await SouvenirService.staffListSubmissions({
        page,
        pageSize,
        search: search.trim() || undefined,
        moderationStatus: statusMap[activeTab],
        categoryId: catFilter || undefined,
        assignedOnly,
      });
      setItems(res.items || []);
      setTotal(res.total || 0);
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Could not load submissions' });
    } finally {
      setLoadingList(false);
    }
  }, [profile, activeTab, page, search, catFilter, assignedOnly]);

  const loadOwnActivity = useCallback(async () => {
    if (!profile || profile.mustChangePassword || !hasPerm('view_own_activity')) return;
    try {
      const rows = await SouvenirService.staffListOwnActivity();
      setMyActivity(rows);
    } catch {
      // ignore
    }
  }, [profile]);

  useEffect(() => {
    void loadWorkspace();
    const unsub = SouvenirService.subscribeToSouvenirRealtime('staff-workspace', () => {
      void loadWorkspace();
      void loadSubmissionsForTab();
    });
    return unsub;
  }, [loadWorkspace]);

  useEffect(() => {
    void loadSubmissionsForTab();
  }, [loadSubmissionsForTab]);

  useEffect(() => {
    if (activeTab === 'my_activity') void loadOwnActivity();
  }, [activeTab, loadOwnActivity]);

  const openSubmissionDetail = async (subId: string) => {
    setDetailLoading(true);
    setIsEditing(false);
    setShowPreview(false);
    setBanner(null);
    try {
      const detail = await SouvenirService.staffGetSubmissionDetail(subId);
      setActiveSub(detail);
      setEditTitle(detail.title);
      setEditCat(detail.categoryId);
      setEditHtml(detail.contentHtml);
      setEditNote(detail.editorialNotes || '');
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Unable to load submission details' });
    } finally {
      setDetailLoading(false);
    }
  };

  const openNextInQueue = async (currentId?: string) => {
    const idx = items.findIndex((i) => i.id === currentId);
    const nextItem = idx >= 0 && idx + 1 < items.length ? items[idx + 1] : items.find((i) => i.id !== currentId);
    if (nextItem) {
      await openSubmissionDetail(nextItem.id);
    } else {
      setActiveSub(null);
      setBanner({
        type: 'ok',
        text: isBn ? 'এই তালিকার সব স্মরণিকা দেখা সম্পন্ন হয়েছে।' : 'Reached the end of the current list.',
      });
    }
  };

  const handleForcedPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (newPw.length < 8) {
      setPwError(isBn ? 'কমপক্ষে ৮ অক্ষরের পাসওয়ার্ড দিন।' : 'Minimum 8 characters required.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError(isBn ? 'দুটি পাসওয়ার্ড মেলেনি।' : 'Passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      await SouvenirService.staffChangeOwnPassword(newPw);
      setNewPw('');
      setConfirmPw('');
      await loadWorkspace();
    } catch (err: any) {
      setPwError(err?.message || 'Failed to update password');
    } finally {
      setPwBusy(false);
    }
  };

  const executeReviewAction = async (
    action: 'save_edit' | 'approve' | 'reject' | 'request_correction' | 'add_note',
    andNext = false,
    overrideReason = ''
  ) => {
    if (!activeSub) return;
    setActionBusy(true);
    setBanner(null);
    try {
      const res = await SouvenirService.staffReviewAction({
        submissionId: activeSub.id,
        action,
        expectedVersion: activeSub.versionStamp || 1,
        title: hasPerm('edit_titles') ? editTitle : undefined,
        categoryId: hasPerm('edit_categories') ? editCat : undefined,
        contentHtml: hasPerm('edit_content') ? sanitizeSouvenirHtml(editHtml) : undefined,
        contentPlain: hasPerm('edit_content') ? extractPlainTextFromHtml(editHtml) : undefined,
        reasonOrNote: overrideReason || editNote,
      });

      const okMessages: Record<string, string> = {
        save_edit: isBn ? 'পরিবর্তন সংরক্ষণ করা হয়েছে ✓' : 'Changes saved to Supabase ✓',
        approve: isBn
          ? 'অনুমোদন সম্পন্ন! লেখাটি সুপার অ্যাডমিনের "প্রকাশনার অপেক্ষায়" তালিকায় পাঠানো হয়েছে (সরাসরি প্রকাশিত হয়নি)।'
          : 'Approved! Sent to Super Admin "Waiting for Publication" queue (remains private until Super Admin publishes).',
        reject: isBn ? 'বাতিল (Reject) সংরক্ষণ করা হয়েছে।' : 'Submission marked as Rejected.',
        request_correction: isBn ? 'সংশোধনের নির্দেশ সংরক্ষণ করা হয়েছে।' : 'Correction request recorded.',
        add_note: isBn ? 'সম্পাদকীয় নোট সংরক্ষিত হয়েছে।' : 'Editorial note saved.',
      };

      setBanner({ type: 'ok', text: okMessages[action] || 'Updated' });
      setActionModal(null);
      setActionReason('');
      setIsEditing(false);

      const [nextStats] = await Promise.all([
        SouvenirService.staffGetDashboardStats(),
        loadSubmissionsForTab(),
      ]);
      setStats(nextStats);

      if (andNext) {
        await openNextInQueue(activeSub.id);
      } else {
        await openSubmissionDetail(activeSub.id);
        setActiveSub((prev) => (prev ? { ...prev, versionStamp: res.versionStamp } : prev));
      }
    } catch (err: any) {
      const msg = String(err?.message || 'Action failed');
      if (msg.startsWith('CONFLICT_MODIFIED:')) {
        setBanner({
          type: 'err',
          text: isBn
            ? `সতর্কতা: অন্য একজন সম্পাদক ইতোমধ্যেই এই লেখাটি হালনাগাদ করেছেন (${msg.replace('CONFLICT_MODIFIED:', '')})। অনুগ্রহ করে রিলোড করে তারপর সংরক্ষণ করুন।`
            : msg.replace('CONFLICT_MODIFIED:', ''),
        });
      } else {
        setBanner({ type: 'err', text: msg });
      }
    } finally {
      setActionBusy(false);
    }
  };

  if (checkingAuth) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center bg-[#1e0f09] text-amber-100 text-sm font-bold">
        {isBn ? 'স্মরণিকা সম্পাদনা পোর্টাল লোড হচ্ছে...' : 'Verifying editorial credentials...'}
      </div>
    );
  }

  if (authError || !profile) {
    return (
      <div className="min-h-[75vh] flex items-center justify-center p-4 bg-[#1e0f09]">
        <div className="max-w-md w-full bg-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl p-6 text-center text-[#352116] space-y-4">
          <Lock className="w-10 h-10 mx-auto text-[#732824]" />
          <h2 className="text-lg font-black">
            {isBn ? 'কর্মী সেশন অনুমোদিত নয় বা মেয়াদ শেষ' : 'Editorial Session Required'}
          </h2>
          <p className="text-xs text-[#69523f]">{authError}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={onRequireLogin}
              className="px-5 py-2.5 rounded-xl bg-[#732824] text-amber-50 text-xs font-black cursor-pointer"
            >
              {isBn ? 'স্মরণিকা কর্মী লগইনে যান' : 'Go to Staff Login'}
            </button>
            <button
              type="button"
              onClick={onBackToSouvenir}
              className="px-4 py-2.5 rounded-xl bg-white border border-[#956741] text-xs font-bold cursor-pointer"
            >
              {isBn ? 'স্মরণিকা পাতা' : 'Back to Souvenir'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (profile.mustChangePassword) {
    return (
      <div className="min-h-[80vh] flex items-center justify-center p-4 bg-[#1e0f09]">
        <form
          onSubmit={handleForcedPasswordSubmit}
          className="max-w-md w-full bg-[#faf0dc] border-2 border-[#8c5d37] rounded-3xl p-6 sm:p-8 text-[#352116] space-y-4 shadow-2xl"
        >
          <div className="text-center space-y-1">
            <KeyRound className="w-10 h-10 mx-auto text-[#732824]" />
            <h2 className="text-xl font-black">
              {isBn ? 'নিরাপত্তার জন্য নতুন পাসওয়ার্ড দিন' : 'Set Your Personal Password'}
            </h2>
            <p className="text-xs text-[#69523f]">
              {isBn
                ? `স্বাগতম ${profile.fullName}! প্রথমবার প্রবেশের পূর্বে অস্থায়ী পাসওয়ার্ডটি পরিবর্তন করুন।`
                : `Welcome ${profile.fullName}! Please replace your temporary password before continuing.`}
            </p>
          </div>
          {pwError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
              {pwError}
            </div>
          )}
          <label className="block text-xs font-bold space-y-1">
            <span>{isBn ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' : 'New Password (min 8 chars)'}</span>
            <input
              type="password"
              required
              minLength={8}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-mono"
            />
          </label>
          <label className="block text-xs font-bold space-y-1">
            <span>{isBn ? 'পাসওয়ার্ড নিশ্চিত করুন' : 'Confirm Password'}</span>
            <input
              type="password"
              required
              minLength={8}
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-mono"
            />
          </label>
          <button
            type="submit"
            disabled={pwBusy}
            className="w-full py-3 rounded-xl bg-[#732824] text-white text-sm font-black cursor-pointer"
          >
            {pwBusy ? (isBn ? 'সংরক্ষণ হচ্ছে...' : 'Updating...') : isBn ? 'পাসওয়ার্ড সংরক্ষণ ও প্রবেশ করুন' : 'Save Password & Enter Portal'}
          </button>
        </form>
      </div>
    );
  }

  const navItems: Array<{ id: StaffNavTab; bn: string; en: string; icon: React.ReactNode; show?: boolean }> = [
    { id: 'dashboard', bn: 'ড্যাশবোর্ড', en: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'new_pending', bn: 'নতুন জমা', en: 'Pending Review', icon: <Clock className="w-4 h-4" /> },
    { id: 'all', bn: 'সকল স্মরণিকা', en: 'All Submissions', icon: <FileText className="w-4 h-4" /> },
    { id: 'under_review', bn: 'সম্পাদনার জন্য', en: 'Under Review / Edit', icon: <Edit3 className="w-4 h-4" /> },
    { id: 'approved', bn: 'অনুমোদিত', en: 'Approved (Waiting)', icon: <CheckCircle2 className="w-4 h-4" /> },
    { id: 'correction_requested', bn: 'সংশোধন প্রয়োজন', en: 'Correction Needed', icon: <MessageSquareWarning className="w-4 h-4" /> },
    { id: 'rejected', bn: 'বাতিলকৃত', en: 'Rejected', icon: <XCircle className="w-4 h-4" /> },
    { id: 'my_activity', bn: 'আমার কার্যক্রম', en: 'My Activity', icon: <Activity className="w-4 h-4" />, show: hasPerm('view_own_activity') },
    { id: 'my_profile', bn: 'আমার প্রোফাইল', en: 'My Profile', icon: <User className="w-4 h-4" /> },
  ];

  const categoryLabel = (id: string) => {
    const c = categories.find((x) => x.id === id);
    return c ? (isBn ? c.nameBn : c.nameEn) : id;
  };

  return (
    <div className="min-h-screen bg-[#f5efe2] text-[#352116] pb-16">
      {/* Top Workspace Header */}
      <header className="bg-[#421814] text-amber-50 border-b-2 border-[#a77c4e] px-4 sm:px-6 py-3 sticky top-0 z-30 shadow-md">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-300 text-[#421814] flex items-center justify-center font-black">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-black leading-tight">
                {isBn ? 'স্মরণিকা সম্পাদকীয় কর্মক্ষেত্র' : 'Souvenir Editorial Workspace'}
              </h1>
              <p className="text-[11px] text-amber-200">
                {profile.fullName} · {profile.classification === 'teacher' ? (isBn ? 'শিক্ষক' : 'Teacher') : isBn ? 'শিক্ষার্থী' : 'Student'} ({isBn ? profile.roleTitleBn : profile.roleTitleEn})
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = uiLang === 'bn' ? 'en' : 'bn';
                setUiLang(next);
                onLanguageChange?.(next);
              }}
              className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold border border-white/15 cursor-pointer"
            >
              {isBn ? 'English' : 'বাংলা'}
            </button>

            <button
              type="button"
              onClick={() => setShowGuide((v) => !v)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-bold border border-white/15 cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>{isBn ? 'সহায়িকা' : 'Guide'}</span>
            </button>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifDropdown((v) => !v)}
                className="relative p-2 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1.5 py-0.2 rounded-full bg-amber-400 text-[#421814] text-[10px] font-black">
                    {unreadCount}
                  </span>
                )}
              </button>
              {showNotifDropdown && (
                <div className="absolute right-0 mt-2 w-80 max-w-[90vw] bg-white text-[#352116] border-2 border-[#8c5d37] rounded-2xl shadow-2xl p-3 space-y-2 z-50">
                  <div className="flex items-center justify-between border-b pb-2 text-xs font-black">
                    <span>{isBn ? 'বিজ্ঞপ্তিসমূহ' : 'Notifications'}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await SouvenirService.markNotificationsRead(null);
                        setUnreadCount(0);
                        setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
                      }}
                      className="text-[#732824] hover:underline cursor-pointer"
                    >
                      {isBn ? 'সব পঠিত' : 'Mark all read'}
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto space-y-1.5">
                    {notifications.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-4">{isBn ? 'কোনো বিজ্ঞপ্তি নেই' : 'No notifications'}</p>
                    ) : (
                      notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            if (!n.isRead) await SouvenirService.markNotificationsRead(n.id);
                            setShowNotifDropdown(false);
                            if (n.submissionId) await openSubmissionDetail(n.submissionId);
                            void loadWorkspace();
                          }}
                          className={`w-full text-left p-2 rounded-xl border text-xs cursor-pointer ${
                            n.isRead ? 'bg-slate-50 border-slate-200' : 'bg-amber-50 border-amber-300 font-bold'
                          }`}
                        >
                          <p>{isBn ? n.titleBn : n.titleEn}</p>
                          <p className="text-[11px] text-slate-600 font-normal mt-0.5">{isBn ? n.messageBn : n.messageEn}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={async () => {
                await SouvenirService.staffLogout();
                onBackToSouvenir();
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isBn ? 'লগআউট' : 'Sign Out'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Layout */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Navigation */}
        <aside className="lg:col-span-3 space-y-2">
          <div className="bg-[#faf0dc] border border-[#c49c6c] rounded-2xl p-3 space-y-1 shadow-xs">
            {navItems
              .filter((item) => item.show !== false)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setActiveSub(null);
                    setPage(1);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition cursor-pointer ${
                    activeTab === item.id
                      ? 'bg-[#732824] text-amber-50 shadow-sm'
                      : 'text-[#352116] hover:bg-amber-100/70'
                  }`}
                >
                  {item.icon}
                  <span>{isBn ? item.bn : item.en}</span>
                </button>
              ))}
          </div>

          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-[11px] text-emerald-900 space-y-1">
            <p className="font-black flex items-center gap-1">
              <Lock className="w-3.5 h-3.5" />
              {isBn ? 'দুই-ধাপের নিরাপত্তা নীতি' : 'Two-Stage Publication Rule'}
            </p>
            <p>
              {isBn
                ? 'আপনি কোনো লেখা "অনুমোদন" করলে সেটি সরাসরি ওয়েবসাইটে প্রকাশিত হয় না—সুপার অ্যাডমিনের চূড়ান্ত প্রকাশনার তালিকায় (Waiting for Publication) জমা থাকে।'
                : 'Approving a submission moves it to "Waiting for Publication". Only the Super Admin can publish, delete, or change page layout.'}
            </p>
          </div>
        </aside>

        {/* Main Workspace */}
        <main className="lg:col-span-9 space-y-4">
          {showGuide && (
            <div className="bg-amber-50 border-2 border-amber-400 rounded-2xl p-4 text-xs space-y-2 shadow-sm">
              <div className="flex items-center justify-between font-black text-[#732824]">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4" />
                  {isBn ? 'প্রথমবার ব্যবহারকারীর সহজ নির্দেশিকা' : 'Quick Editorial Workflow Guide'}
                </span>
                <button type="button" onClick={() => setShowGuide(false)}><X className="w-4 h-4" /></button>
              </div>
              <p className="font-bold">
                {isBn
                  ? 'ধাপ ১: লেখাটি পড়ুন → ধাপ ২: প্রয়োজনে বানান/বিন্যাস সম্পাদনা করুন → ধাপ ৩: প্রিভিউ দেখুন → ধাপ ৪: অনুমোদন (Waiting Queue), সংশোধনের নির্দেশ অথবা বাতিল করুন!'
                  : 'Default Workflow: Read Submission → Edit if needed → Preview → Approve (sends to Super Admin Waiting Queue) or Reject / Request Correction → Next!'}
              </p>
            </div>
          )}

          {banner && (
            <div
              className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between ${
                banner.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-rose-50 border-rose-300 text-rose-800'
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} className="px-2">✕</button>
            </div>
          )}

          {/* DASHBOARD CARDS */}
          {activeTab === 'dashboard' && stats && !activeSub && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { labelBn: 'মোট দেখার যোগ্য জমা', labelEn: 'Accessible Total', val: stats.totalAccessible, tab: 'all' as StaffNavTab, cls: 'bg-white border-amber-300' },
                { labelBn: 'পর্যালোচনা বাকি', labelEn: 'Pending Review', val: stats.pendingReview, tab: 'new_pending' as StaffNavTab, cls: 'bg-amber-50 border-amber-400' },
                { labelBn: 'আমার পর্যালোচনা', labelEn: 'Reviewed by Me', val: stats.reviewedByMe, tab: 'my_activity' as StaffNavTab, cls: 'bg-sky-50 border-sky-300' },
                { labelBn: 'আমার অনুমোদন', labelEn: 'Approved by Me', val: stats.approvedByMe, tab: 'approved' as StaffNavTab, cls: 'bg-emerald-50 border-emerald-300' },
                { labelBn: 'আমার বাতিল', labelEn: 'Rejected by Me', val: stats.rejectedByMe, tab: 'rejected' as StaffNavTab, cls: 'bg-rose-50 border-rose-200' },
                { labelBn: 'সংশোধন প্রয়োজন', labelEn: 'Correction Needed', val: stats.correctionRequested, tab: 'correction_requested' as StaffNavTab, cls: 'bg-orange-50 border-orange-300' },
                { labelBn: 'আজকের নতুন জমা', labelEn: "Today's Submissions", val: stats.todaySubmissions, tab: 'new_pending' as StaffNavTab, cls: 'bg-white border-slate-300' },
                { labelBn: 'আমাকে নির্ধারিত', labelEn: 'Assigned to Me', val: stats.assignedToMe, tab: 'all' as StaffNavTab, cls: 'bg-indigo-50 border-indigo-300', onClickExtra: () => setAssignedOnly(true) },
              ].map((card, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => {
                    card.onClickExtra?.();
                    setActiveTab(card.tab);
                  }}
                  className={`p-4 rounded-2xl border-2 text-left transition hover:shadow-md cursor-pointer ${card.cls}`}
                >
                  <p className="text-[11px] font-bold text-[#69523f]">{isBn ? card.labelBn : card.labelEn}</p>
                  <p className="text-2xl font-black text-[#352116] mt-1">{card.val}</p>
                </button>
              ))}
            </div>
          )}

          {/* PROFILE & PERMISSIONS TAB */}
          {activeTab === 'my_profile' && (
            <div className="bg-[#faf0dc] border-2 border-[#c49c6c] rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-black">{isBn ? 'আমার প্রোফাইল ও অনুমতিসমূহ' : 'My Editorial Profile & Active Permissions'}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-white p-4 rounded-xl border border-[#e3cba7]">
                <p><strong>{isBn ? 'নাম:' : 'Name:'}</strong> {profile.fullName}</p>
                <p><strong>{isBn ? 'স্টাফ কোড:' : 'Staff Code:'}</strong> {profile.staffCode}</p>
                <p><strong>{isBn ? 'লগইন আইডি:' : 'Login ID:'}</strong> @{profile.loginId}</p>
                <p><strong>{isBn ? 'শ্রেণি ও পদবি:' : 'Role & Designation:'}</strong> {profile.designation}</p>
              </div>
              <div>
                <p className="text-xs font-black mb-2">{isBn ? 'সক্রিয় অনুমতিসমূহ (সুপার অ্যাডমিন নির্ধারিত):' : 'Active Permissions (Database Enforced):'}</p>
                <div className="flex flex-wrap gap-1.5">
                  {perms.map((p) => (
                    <span key={p} className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 text-xs font-bold">
                      ✓ {p}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* MY ACTIVITY TAB */}
          {activeTab === 'my_activity' && (
            <div className="bg-[#faf0dc] border-2 border-[#c49c6c] rounded-2xl p-5 space-y-3">
              <h2 className="text-base font-black">{isBn ? 'আমার সম্পাদনা ও পর্যালোচনার ইতিহাস' : 'My Editorial Activity History'}</h2>
              {myActivity.length === 0 ? (
                <p className="text-xs text-[#69523f] py-6 text-center">{isBn ? 'এখনো কোনো কার্যক্রম রেকর্ড হয়নি।' : 'No activity recorded yet.'}</p>
              ) : (
                <div className="space-y-2">
                  {myActivity.map((act) => (
                    <div key={act.id} className="bg-white p-3 rounded-xl border border-[#e2caa4] text-xs flex items-center justify-between gap-2">
                      <div>
                        <span className="font-black text-[#732824]">{act.action}</span>
                        {act.trackingId && <span className="ml-2 font-mono font-bold">{act.trackingId}</span>}
                        {act.notes && <p className="text-slate-600 mt-0.5">{act.notes}</p>}
                      </div>
                      <span className="text-[11px] text-slate-500">{formatDhakaDateTime(act.createdAt, uiLang)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* SUBMISSION REVIEW WORKSPACE */}
          {activeSub ? (
            <div className="bg-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl p-5 sm:p-6 space-y-4 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#c9ae87] pb-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSub(null)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#b8956a] text-xs font-bold cursor-pointer"
                  >
                    ← {isBn ? 'তালিকায় ফিরুন' : 'Back to List'}
                  </button>
                  <span className="font-mono text-xs font-black text-[#732824]">{activeSub.trackingId}</span>
                  <span className="px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-[11px] font-bold">
                    {activeSub.moderationStatus} / {activeSub.publicationStatus}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void openSubmissionDetail(activeSub.id)}
                    className="p-1.5 rounded-lg bg-white border border-slate-300 cursor-pointer"
                    title="Reload latest version"
                  >
                    <RefreshCw className={`w-4 h-4 ${detailLoading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void openNextInQueue(activeSub.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#8c5d37] text-xs font-bold cursor-pointer"
                  >
                    <span>{isBn ? 'পরবর্তী স্মরণিকা' : 'Next Submission'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Submission Metadata (omits private mobile/email) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs bg-white/80 p-3 rounded-xl border border-[#dcc29c]">
                <p><strong>{isBn ? 'লেখক:' : 'Contributor:'}</strong> {activeSub.contributorName}</p>
                <p><strong>{isBn ? 'ব্যাচ / শ্রেণি:' : 'Batch:'}</strong> {activeSub.sscBatch || '—'}</p>
                <p><strong>{isBn ? 'জমার সময়:' : 'Submitted:'}</strong> {formatDhakaDateTime(activeSub.createdAt, uiLang)}</p>
              </div>

              {/* Editable Title & Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs font-bold space-y-1">
                  <span>{isBn ? 'শিরোনাম' : 'Title'}</span>
                  <input
                    type="text"
                    value={editTitle}
                    disabled={!isEditing || !hasPerm('edit_titles')}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#b89b77] bg-white disabled:bg-slate-100 text-sm font-bold"
                  />
                </label>
                <label className="block text-xs font-bold space-y-1">
                  <span>{isBn ? 'বিভাগ' : 'Category'}</span>
                  <select
                    value={editCat}
                    disabled={!isEditing || !hasPerm('edit_categories')}
                    onChange={(e) => setEditCat(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#b89b77] bg-white disabled:bg-slate-100 text-sm font-bold"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{isBn ? c.nameBn : c.nameEn}</option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Written Content: Read / Edit / Preview */}
              {isEditing && hasPerm('edit_content') && !showPreview ? (
                <SouvenirRichEditor
                  value={editHtml}
                  onChange={(html) => {
                    setEditHtml(html);
                  }}
                  language={uiLang}
                  mediaPolicy={mediaPolicy}
                />
              ) : (
                <div
                  className="bg-white rounded-xl border border-[#d6bb93] p-5 prose prose-sm max-w-none leading-relaxed text-[#2d1a11]"
                  dangerouslySetInnerHTML={{ __html: sanitizeSouvenirHtml(editHtml || activeSub.contentHtml) }}
                />
              )}

              {/* Media Attachments Preview */}
              {(activeSub.attachments || []).length > 0 && (
                <div className="bg-white/80 rounded-xl border border-[#d6bb93] p-4 space-y-3">
                  <p className="text-xs font-black text-[#732824]">
                    {isBn ? 'সংযুক্ত ছবি, অডিও ও ডকুমেন্ট' : 'Attached Media & Documents'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(activeSub.attachments || []).map((att) => (
                      <div key={att.id} className="p-2.5 rounded-xl bg-white border border-slate-200 space-y-2 text-xs">
                        <p className="font-bold truncate">{att.fileName}</p>
                        {att.bucketName === 'souvenir-images' && (att.signedThumbnailUrl || att.signedUrl) && (
                          <img src={att.signedThumbnailUrl || att.signedUrl || ''} alt={att.fileName} className="w-full max-h-48 object-contain rounded-lg" />
                        )}
                        {att.bucketName === 'souvenir-audio' && att.signedUrl && (
                          <SignedStaffAudioPlayer signedUrl={att.signedUrl} />
                        )}
                        {att.bucketName === 'souvenir-documents' && att.signedUrl && (
                          <a href={att.signedUrl} target="_blank" rel="noopener noreferrer" className="text-sky-700 font-bold underline">
                            {isBn ? 'ডকুমেন্ট প্রিভিউ / ডাউনলোড ↗' : 'Preview Document ↗'}
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Internal Editorial Notes */}
              {hasPerm('add_editorial_notes') && (
                <div className="space-y-1">
                  <label className="text-xs font-black block">{isBn ? 'সম্পাদকীয় নোট (শুধুমাত্র অভ্যন্তরীণ)' : 'Internal Editorial Notes'}</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      placeholder={isBn ? 'পর্যালোচনার মন্তব্য লিখুন...' : 'Add internal note for Super Admin / team...'}
                      className="flex-1 px-3 py-2 rounded-xl border border-[#b89b77] bg-white text-xs"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void executeReviewAction('add_note', false)}
                      className="px-3 py-2 rounded-xl bg-white border border-[#8c5d37] text-xs font-bold cursor-pointer"
                    >
                      {isBn ? 'নোট সেভ' : 'Save Note'}
                    </button>
                  </div>
                </div>
              )}

              {/* Editorial Action Toolbar (Strictly Permitted Controls Only — Zero Publish/Delete!) */}
              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#c9ae87]">
                {(hasPerm('edit_content') || hasPerm('edit_titles') || hasPerm('edit_categories')) && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing((v) => !v);
                      setShowPreview(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#8c5d37] text-xs font-bold cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    {isEditing ? (isBn ? 'সম্পাদনা বন্ধ' : 'Done Editing') : isBn ? 'সম্পাদনা করুন' : 'Edit'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowPreview((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  {isBn ? 'প্রিভিউ' : 'Preview'}
                </button>

                {isEditing && (
                  <>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void executeReviewAction('save_edit', false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {isBn ? 'পরিবর্তন সংরক্ষণ করুন' : 'Save Changes'}
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void executeReviewAction('save_edit', true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-800 hover:bg-indigo-900 text-white text-xs font-black cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {isBn ? 'সংরক্ষণ ও পরবর্তী' : 'Save & Next'}
                    </button>
                  </>
                )}

                {hasPerm('approve_submissions') && (
                  <>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => setActionModal('approve')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {isBn ? 'অনুমোদন করুন' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void executeReviewAction('approve', true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-black cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {isBn ? 'অনুমোদন ও পরবর্তী' : 'Approve & Next'}
                    </button>
                  </>
                )}

                {hasPerm('request_corrections') && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      setActionReason('');
                      setActionModal('correction');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer"
                  >
                    <MessageSquareWarning className="w-3.5 h-3.5" />
                    {isBn ? 'সংশোধনের জন্য পাঠান' : 'Request Correction'}
                  </button>
                )}

                {hasPerm('reject_submissions') && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      setActionReason('');
                      setActionModal('reject');
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    {isBn ? 'বাতিল করুন' : 'Reject'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* SUBMISSION LIST */
            activeTab !== 'my_activity' &&
            activeTab !== 'my_profile' && (
              <div className="bg-[#faf0dc] border border-[#c49c6c] rounded-2xl p-4 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {hasPerm('use_search_filters') && (
                    <>
                      <div className="relative flex-1 min-w-[200px]">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                        <input
                          type="text"
                          value={search}
                          onChange={(e) => {
                            setSearch(e.target.value);
                            setPage(1);
                          }}
                          placeholder={isBn ? 'শিরোনাম, লেখক, ব্যাচ বা Tracking ID খুঁজুন...' : 'Search title, contributor, batch, Tracking ID...'}
                          className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#b89b77] bg-white text-xs"
                        />
                      </div>
                      <select
                        value={catFilter}
                        onChange={(e) => {
                          setCatFilter(e.target.value);
                          setPage(1);
                        }}
                        className="px-3 py-2 rounded-xl border border-[#b89b77] bg-white text-xs font-bold"
                      >
                        <option value="">{isBn ? 'সব বিভাগ' : 'All Categories'}</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>{isBn ? c.nameBn : c.nameEn}</option>
                        ))}
                      </select>
                      <label className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-xl bg-white border border-[#b89b77] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={assignedOnly}
                          onChange={(e) => {
                            setAssignedOnly(e.target.checked);
                            setPage(1);
                          }}
                        />
                        {isBn ? 'শুধু আমাকে নির্ধারিত' : 'Assigned Only'}
                      </label>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadSubmissionsForTab()}
                    className="px-3 py-2 rounded-xl bg-white border border-[#b89b77] text-xs font-bold cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <div className="space-y-2">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => void openSubmissionDetail(item.id)}
                      className="bg-white hover:bg-amber-50/70 rounded-xl border border-[#dcc29c] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-black text-[#732824]">{item.trackingId}</span>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-[10px] font-bold">
                            {categoryLabel(item.categoryId)}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-bold">
                            {item.moderationStatus === 'approved' && item.publicationStatus === 'waiting_for_publication'
                              ? isBn ? 'অনুমোদিত (প্রকাশের অপেক্ষায়)' : 'Approved — Waiting for Publication'
                              : item.moderationStatus}
                          </span>
                        </div>
                        <p className="font-black text-sm text-[#352116]">{item.title}</p>
                        <p className="text-[11px] text-[#69523f]">
                          {item.contributorName} {item.sscBatch ? `· ${item.sscBatch}` : ''} · {formatDhakaDateTime(item.createdAt, uiLang)}
                        </p>
                      </div>
                      <span className="text-xs font-black text-[#732824] shrink-0">
                        {isBn ? 'পর্যালোচনা করুন →' : 'Review →'}
                      </span>
                    </div>
                  ))}
                  {!loadingList && items.length === 0 && (
                    <p className="text-center text-xs font-bold text-[#69523f] py-8">
                      {isBn ? 'এই তালিকায় কোনো স্মরণিকা নেই।' : 'No submissions found in this view.'}
                    </p>
                  )}
                </div>

                {total > pageSize && (
                  <div className="flex items-center justify-between pt-2 text-xs font-bold">
                    <span>Page {page} / {Math.ceil(total / pageSize)} ({total})</span>
                    <div className="flex gap-2">
                      <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 rounded bg-white border disabled:opacity-40">Prev</button>
                      <button type="button" disabled={page * pageSize >= total} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 rounded bg-white border disabled:opacity-40">Next</button>
                    </div>
                  </div>
                )}
              </div>
            )
          )}
        </main>
      </div>

      {/* CONFIRMATION DIALOG FOR APPROVE / REJECT / CORRECTION */}
      {actionModal && activeSub && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <h4 className="text-base font-black text-[#352116] flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              {actionModal === 'approve'
                ? isBn ? 'অনুমোদন নিশ্চিত করুন' : 'Confirm Editorial Approval'
                : actionModal === 'reject'
                  ? isBn ? 'বাতিলের কারণ লিখুন *' : 'Rejection Reason Required *'
                  : isBn ? 'সংশোধনের নির্দেশনা লিখুন *' : 'Correction Instructions Required *'}
            </h4>
            {actionModal === 'approve' ? (
              <p className="text-xs text-slate-600">
                {isBn
                  ? 'অনুমোদন দিলে লেখাটি সুপার অ্যাডমিনের "প্রকাশনার অপেক্ষায়" তালিকায় যাবে। সুপার অ্যাডমিন প্রকাশ না করা পর্যন্ত এটি জনসম্মুখে দেখা যাবে না।'
                  : 'Approving moves this submission to Super Admin "Waiting for Publication". It will remain private until published by Super Admin.'}
              </p>
            ) : (
              <textarea
                rows={3}
                value={actionReason}
                onChange={(e) => setActionReason(e.target.value)}
                placeholder={isBn ? 'বিস্তারিত লিখুন...' : 'Enter clear explanation...'}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
              />
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setActionModal(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">
                {isBn ? 'ফিরে যান' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={actionBusy || (actionModal !== 'approve' && !actionReason.trim())}
                onClick={() =>
                  void executeReviewAction(
                    actionModal === 'correction' ? 'request_correction' : actionModal,
                    false,
                    actionReason
                  )
                }
                className="px-4 py-2 rounded-xl bg-[#732824] text-white text-xs font-black disabled:opacity-50"
              >
                {actionBusy ? (isBn ? 'অপেক্ষা করুন...' : 'Saving...') : isBn ? 'নিশ্চিত করুন' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
