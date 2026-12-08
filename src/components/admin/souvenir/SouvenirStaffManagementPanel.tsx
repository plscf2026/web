import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Edit2,
  Eye,
  EyeOff,
  GraduationCap,
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  UserPlus,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  SouvenirPermissionDef,
  SouvenirRolePreset,
  SouvenirStaffActivityItem,
  SouvenirStaffClassification,
  SouvenirStaffMember,
  SouvenirStaffStatus,
} from '../../../types/souvenir';
import { SouvenirService } from '../../../services/souvenirService';
import { formatDhakaDateTime } from '../../../utils/souvenirMedia';

interface SouvenirStaffManagementPanelProps {
  language: 'bn' | 'en';
  adminName: string;
}

function generateStrongTempPassword(len = 12): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789@#$%';
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => chars[b % chars.length]).join('');
}

export const SouvenirStaffManagementPanel: React.FC<SouvenirStaffManagementPanelProps> = ({
  language,
  adminName,
}) => {
  const isBn = language === 'bn';

  const [staffList, setStaffList] = useState<SouvenirStaffMember[]>([]);
  const [total, setTotal] = useState(0);
  const [roles, setRoles] = useState<SouvenirRolePreset[]>([]);
  const [permissionsMeta, setPermissionsMeta] = useState<SouvenirPermissionDef[]>([]);
  const [rolePermMap, setRolePermMap] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(false);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'reviewed'>('recent');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // One-time Credential Receipt
  const [oneTimeReceipt, setOneTimeReceipt] = useState<{
    title: string;
    fullName: string;
    loginId: string;
    staffCode: string;
    password: string;
    roleLabel: string;
  } | null>(null);
  const [copiedReceipt, setCopiedReceipt] = useState(false);

  // Create Staff Modal
  const [showCreate, setShowCreate] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [showCreatePw, setShowCreatePw] = useState(false);
  const [createForm, setCreateForm] = useState({
    fullName: '',
    loginId: '',
    email: '',
    mobileNumber: '',
    designation: 'শিক্ষক সম্পাদক / Teacher Editor',
    classification: 'teacher' as SouvenirStaffClassification,
    initialPassword: '',
    roleId: 'teacher_editor',
    permissions: [] as string[],
    status: 'active' as SouvenirStaffStatus,
    expiresAt: '',
  });

  // Edit Profile Modal
  const [editingStaff, setEditingStaff] = useState<SouvenirStaffMember | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editForm, setEditForm] = useState({
    fullName: '',
    email: '',
    mobileNumber: '',
    designation: '',
    classification: 'teacher' as SouvenirStaffClassification,
    expiresAt: '',
  });

  // Manage Permissions Modal
  const [permStaff, setPermStaff] = useState<SouvenirStaffMember | null>(null);
  const [permRoleId, setPermRoleId] = useState('teacher_editor');
  const [permKeys, setPermKeys] = useState<string[]>([]);
  const [permBusy, setPermBusy] = useState(false);

  // Reset Password Modal
  const [pwStaff, setPwStaff] = useState<SouvenirStaffMember | null>(null);
  const [pwInput, setPwInput] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);

  // View Profile & Activity Modal
  const [activityStaff, setActivityStaff] = useState<SouvenirStaffMember | null>(null);
  const [activityLogs, setActivityLogs] = useState<SouvenirStaffActivityItem[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  const loadMetadataAndDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const [meta, dir] = await Promise.all([
        SouvenirService.adminListRolesAndPermissions(),
        SouvenirService.adminListStaffDirectory({
          search: search.trim() || undefined,
          classification: classFilter || undefined,
          roleId: roleFilter || undefined,
          status: statusFilter || undefined,
          page,
          pageSize,
        }),
      ]);
      setRoles(meta.roles || []);
      setPermissionsMeta(meta.permissions || []);
      const grouped: Record<string, string[]> = {};
      for (const rp of meta.rolePermissions || []) {
        grouped[rp.roleId] ??= [];
        grouped[rp.roleId].push(rp.permissionKey);
      }
      setRolePermMap(grouped);
      setStaffList(dir.items || []);
      setTotal(dir.total || 0);
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to load staff directory' });
    } finally {
      setLoading(false);
    }
  }, [search, classFilter, roleFilter, statusFilter, page]);

  useEffect(() => {
    void loadMetadataAndDirectory();
    const unsub = SouvenirService.subscribeToSouvenirRealtime('admin-staff-dir', () => {
      void loadMetadataAndDirectory();
    });
    return unsub;
  }, [loadMetadataAndDirectory]);

  const sortedStaff = useMemo(() => {
    const arr = [...staffList];
    if (sortBy === 'name') {
      arr.sort((a, b) => a.fullName.localeCompare(b.fullName));
    } else if (sortBy === 'reviewed') {
      arr.sort((a, b) => (b.reviewedCount || 0) - (a.reviewedCount || 0));
    }
    return arr;
  }, [staffList, sortBy]);

  const openCreateModal = () => {
    const defaultRole = 'teacher_editor';
    const pw = generateStrongTempPassword(12);
    setCreateForm({
      fullName: '',
      loginId: '',
      email: '',
      mobileNumber: '',
      designation: isBn ? 'সহকারী শিক্ষক (সম্পাদনা পর্ষদ)' : 'Teacher Editorial Member',
      classification: 'teacher',
      initialPassword: pw,
      roleId: defaultRole,
      permissions: rolePermMap[defaultRole] || [
        'view_submissions',
        'edit_content',
        'edit_titles',
        'approve_submissions',
        'reject_submissions',
        'request_corrections',
        'add_editorial_notes',
        'use_search_filters',
        'view_own_activity',
      ],
      status: 'active',
      expiresAt: '',
    });
    setShowCreatePw(true);
    setShowCreate(true);
  };

  const handleSelectRoleInCreate = (nextRoleId: string) => {
    const preset = rolePermMap[nextRoleId] || createForm.permissions;
    setCreateForm((prev) => ({
      ...prev,
      roleId: nextRoleId,
      permissions: nextRoleId === 'custom_editorial_staff' ? prev.permissions : [...preset],
    }));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateBusy(true);
    setBanner(null);
    try {
      const res = await SouvenirService.adminCreateStaff({
        fullName: createForm.fullName.trim(),
        loginId: createForm.loginId.trim(),
        email: createForm.email.trim() || undefined,
        mobileNumber: createForm.mobileNumber.trim() || undefined,
        designation: createForm.designation.trim(),
        classification: createForm.classification,
        initialPassword: createForm.initialPassword,
        roleId: createForm.roleId,
        permissions: createForm.permissions,
        status: createForm.status,
        expiresAt: createForm.expiresAt || null,
      });

      const roleLabel = roles.find((r) => r.id === createForm.roleId)?.[isBn ? 'titleBn' : 'titleEn'] || createForm.roleId;
      setOneTimeReceipt({
        title: isBn
          ? 'নতুন স্মরণিকা কর্মী অ্যাকাউন্ট তৈরি হয়েছে — এখনই সংরক্ষণ করুন'
          : 'Souvenir Staff Account Created — Share Securely (Shown Once)',
        fullName: createForm.fullName.trim(),
        loginId: res?.staff?.login_id || createForm.loginId.trim().toLowerCase(),
        staffCode: res?.staff?.staff_code || 'SUV-STF',
        password: createForm.initialPassword,
        roleLabel,
      });
      setCopiedReceipt(false);
      setShowCreate(false);
      setBanner({
        type: 'ok',
        text: isBn
          ? `${createForm.fullName} এর স্মরণিকা কর্মী অ্যাকাউন্ট সফলভাবে তৈরি হয়েছে।`
          : `Created Souvenir Staff account for ${createForm.fullName}.`,
      });
      await loadMetadataAndDirectory();
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Failed to create staff account' });
    } finally {
      setCreateBusy(false);
    }
  };

  const handleEditProfileSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setEditBusy(true);
    try {
      await SouvenirService.adminUpdateStaff({
        staffId: editingStaff.id,
        fullName: editForm.fullName.trim(),
        email: editForm.email.trim(),
        mobileNumber: editForm.mobileNumber.trim(),
        designation: editForm.designation.trim(),
        classification: editForm.classification,
        expiresAt: editForm.expiresAt || null,
      });
      setEditingStaff(null);
      setBanner({
        type: 'ok',
        text: isBn ? 'কর্মীর প্রোফাইল আপডেট হয়েছে।' : 'Staff profile updated.',
      });
      await loadMetadataAndDirectory();
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Update failed' });
    } finally {
      setEditBusy(false);
    }
  };

  const handleSavePermissions = async () => {
    if (!permStaff) return;
    setPermBusy(true);
    try {
      await SouvenirService.adminUpdateStaffPermissions({
        staffId: permStaff.id,
        roleId: permRoleId,
        permissionKeys: permKeys,
        adminName,
      });
      setPermStaff(null);
      setBanner({
        type: 'ok',
        text: isBn
          ? `${permStaff.fullName} এর অনুমতি হালনাগাদ হয়েছে (তাৎক্ষণিক কার্যকর)।`
          : `Updated permissions for ${permStaff.fullName} (effective immediately).`,
      });
      await loadMetadataAndDirectory();
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Permission update failed' });
    } finally {
      setPermBusy(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pwStaff || pwInput.length < 8) return;
    setPwBusy(true);
    try {
      await SouvenirService.adminResetStaffPassword(pwStaff.id, pwInput);
      const roleLabel = isBn ? pwStaff.roleTitleBn : pwStaff.roleTitleEn;
      setOneTimeReceipt({
        title: isBn ? 'পাসওয়ার্ড রিসেট সম্পন্ন — নতুন অস্থায়ী পাসওয়ার্ড' : 'Password Reset Complete — Share Securely',
        fullName: pwStaff.fullName,
        loginId: pwStaff.loginId,
        staffCode: pwStaff.staffCode,
        password: pwInput,
        roleLabel,
      });
      setPwStaff(null);
      setPwInput('');
      setBanner({
        type: 'ok',
        text: isBn ? 'পাসওয়ার্ড রিসেট ও পূর্বের সেশন বাতিল করা হয়েছে।' : 'Password reset & prior sessions revoked.',
      });
      await loadMetadataAndDirectory();
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Password reset failed' });
    } finally {
      setPwBusy(false);
    }
  };

  const handleStatusChange = async (st: SouvenirStaffMember, status: SouvenirStaffStatus) => {
    const label = status === 'active' ? 'সক্রিয়' : status === 'suspended' ? 'স্থগিত (Suspend)' : 'নিষ্ক্রিয়';
    if (
      !window.confirm(
        isBn
          ? `${st.fullName} (@${st.loginId})-কে "${label}" করতে চান?`
          : `Change status of ${st.fullName} (@${st.loginId}) to "${status}"?`
      )
    ) {
      return;
    }
    try {
      await SouvenirService.adminSetStaffStatus(st.id, status);
      setBanner({
        type: 'ok',
        text: isBn ? `${st.fullName} এখন ${label} অবস্থায় আছেন।` : `${st.fullName} marked ${status}.`,
      });
      await loadMetadataAndDirectory();
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Status change failed' });
    }
  };

  const handleRevokeSessions = async (st: SouvenirStaffMember) => {
    if (!window.confirm(`Revoke all active login sessions for ${st.fullName}?`)) return;
    try {
      await SouvenirService.adminRevokeStaffSessions(st.id);
      setBanner({ type: 'ok', text: isBn ? 'সব লগইন সেশন বাতিল হয়েছে।' : 'All active sessions revoked.' });
    } catch (err: any) {
      setBanner({ type: 'err', text: err?.message || 'Session revocation failed' });
    }
  };

  const handleOpenActivityModal = async (st: SouvenirStaffMember) => {
    setActivityStaff(st);
    setActivityLoading(true);
    try {
      const res = await SouvenirService.adminListStaffActivity({ staffId: st.id, page: 1, pageSize: 50 });
      setActivityLogs(res.items || []);
    } catch {
      setActivityLogs([]);
    } finally {
      setActivityLoading(false);
    }
  };

  const loginPortalUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/souvenir/staff-login` : '/souvenir/staff-login';

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-[#4b1a16] via-[#6e241d] to-[#3f1612] text-white rounded-2xl p-5 sm:p-6 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-amber-300">
            <Users className="w-3.5 h-3.5" />
            {isBn ? 'স্মরণিকা কর্মী ব্যবস্থাপনা' : 'Souvenir Staff Management'}
          </span>
          <h3 className="text-xl sm:text-2xl font-black mt-1">
            {isBn
              ? 'স্মরণিকা কর্মী ব্যবস্থাপনা (শিক্ষক ও শিক্ষার্থী সম্পাদক পর্ষদ)'
              : 'Souvenir Staff Management — স্মরণিকা কর্মী ব্যবস্থাপনা'}
          </h3>
          <p className="text-xs sm:text-sm text-amber-100/90 mt-1 max-w-2xl">
            {isBn
              ? 'নির্বাচিত শিক্ষক ও শিক্ষার্থীদের জন্য পৃথক স্মরণিকা লগইন তৈরি করুন। তারা শুধুমাত্র স্মরণিকা পড়া, সম্পাদনা ও অনুমোদন করতে পারবেন—প্রকাশ, ডিলিট, পেজ ডিজাইন, রেজিস্ট্রেশন বা ফিন্যান্সে কোনো অ্যাক্সেস পাবেন না।'
              : 'Provision dedicated Souvenir editorial accounts for selected teachers and students. Publishing, deletion, layout control, staff creation, and registration/finance modules remain strictly Super Admin-exclusive.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadMetadataAndDirectory()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold border border-white/15 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {isBn ? 'রিফ্রেশ' : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#352116] text-xs sm:text-sm font-black shadow-md cursor-pointer"
          >
            <UserPlus className="w-4 h-4" />
            <span>+ Create Souvenir Staff Account</span>
          </button>
        </div>
      </div>

      {/* Staff Portal Login Link Bar */}
      <div className="bg-amber-50 border border-amber-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-[#352116]">
          {isBn ? 'শিক্ষক ও শিক্ষার্থী কর্মীদের লগইন ঠিকানা:' : 'Souvenir Staff Login URL:'}{' '}
          <code className="px-2 py-0.5 rounded bg-white border border-amber-200 font-mono text-[#732824]">
            {loginPortalUrl}
          </code>
        </span>
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(loginPortalUrl)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-amber-300 font-bold text-[#352116] hover:bg-amber-100 cursor-pointer"
        >
          <Copy className="w-3.5 h-3.5" />
          {isBn ? 'লগইন লিংক কপি' : 'Copy Staff Login Link'}
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-bold flex items-center justify-between ${
            banner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} className="px-2 cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* One-time Credential Box */}
      {oneTimeReceipt && (
        <div className="bg-emerald-50 border-2 border-emerald-400 rounded-2xl p-5 space-y-3 shadow-sm">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-black text-emerald-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {oneTimeReceipt.title}
              </h4>
              <p className="text-xs text-emerald-800 mt-0.5">
                {oneTimeReceipt.fullName} ({oneTimeReceipt.staffCode}) — {oneTimeReceipt.roleLabel}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOneTimeReceipt(null)}
              className="text-xs font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-white border border-emerald-200 rounded-xl p-3 text-xs">
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block">Login URL</span>
              <span className="font-mono font-bold text-slate-800 break-all">{loginPortalUrl}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block">Login ID</span>
              <span className="font-mono font-black text-[#732824] select-all">{oneTimeReceipt.loginId}</span>
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase text-slate-500 block">Initial Password (Shown Once)</span>
              <span className="font-mono font-black text-slate-900 select-all">{oneTimeReceipt.password}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                const text = `PLSC Souvenir Editorial Portal\nURL: ${loginPortalUrl}\nName: ${oneTimeReceipt.fullName} (${oneTimeReceipt.staffCode})\nLogin ID: ${oneTimeReceipt.loginId}\nTemporary Password: ${oneTimeReceipt.password}\n(Please change your password on first login)`;
                navigator.clipboard?.writeText(text);
                setCopiedReceipt(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
            >
              {copiedReceipt ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedReceipt ? (isBn ? 'তথ্য কপি হয়েছে!' : 'Copied Credentials!') : isBn ? 'লগইন তথ্য কপি করুন' : 'Copy Credentials'}
            </button>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={isBn ? 'নাম, লগইন আইডি, স্টাফ কোড বা পদবি খুঁজুন...' : 'Search name, Login ID, code, designation...'}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 text-xs font-medium"
            />
          </div>
          <select
            value={classFilter}
            onChange={(e) => {
              setClassFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
          >
            <option value="">{isBn ? 'সকল শ্রেণি (শিক্ষক/শিক্ষার্থী)' : 'All: Teacher & Student'}</option>
            <option value="teacher">{isBn ? 'শিক্ষক (Teachers)' : 'Teachers Only'}</option>
            <option value="student">{isBn ? 'শিক্ষার্থী (Students)' : 'Students Only'}</option>
          </select>
          <select
            value={roleFilter}
            onChange={(e) => {
              setRoleFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
          >
            <option value="">{isBn ? 'সকল ভূমিকা (Role)' : 'All Roles'}</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {isBn ? r.titleBn : r.titleEn}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="flex-1 px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
            >
              <option value="">{isBn ? 'সব অবস্থা' : 'All Status'}</option>
              <option value="active">{isBn ? 'সক্রিয়' : 'Active'}</option>
              <option value="inactive">{isBn ? 'নিষ্ক্রিয়' : 'Inactive'}</option>
              <option value="suspended">{isBn ? 'স্থগিত' : 'Suspended'}</option>
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-2.5 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
            >
              <option value="recent">{isBn ? 'নতুন' : 'Newest'}</option>
              <option value="name">{isBn ? 'নাম' : 'Name'}</option>
              <option value="reviewed">{isBn ? 'পর্যালোচনা' : 'Reviewed'}</option>
            </select>
          </div>
        </div>

        {/* Directory Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 font-black uppercase text-[10px]">
                <th className="py-2.5 px-2">{isBn ? 'নাম ও কোড' : 'Staff Member'}</th>
                <th className="py-2.5 px-2">{isBn ? 'শ্রেণি ও ভূমিকা' : 'Role & Class'}</th>
                <th className="py-2.5 px-2">{isBn ? 'অবস্থা ও মেয়াদ' : 'Status'}</th>
                <th className="py-2.5 px-2">{isBn ? 'পরিসংখ্যান' : 'Reviewed / Appr / Rej'}</th>
                <th className="py-2.5 px-2">{isBn ? 'সর্বশেষ লগইন / কাজ' : 'Last Login / Activity'}</th>
                <th className="py-2.5 px-2 text-right">{isBn ? 'কার্যক্রম' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedStaff.map((st) => (
                <tr key={st.id} className="hover:bg-amber-50/40">
                  <td className="py-3 px-2">
                    <p className="font-black text-slate-900 text-sm">{st.fullName}</p>
                    <p className="font-mono text-[11px] text-[#732824] font-bold">
                      {st.staffCode} · @{st.loginId}
                    </p>
                    <p className="text-[11px] text-slate-500">{st.designation}</p>
                  </td>
                  <td className="py-3 px-2 space-y-1">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black ${
                        st.classification === 'teacher'
                          ? 'bg-indigo-100 text-indigo-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      <GraduationCap className="w-3 h-3" />
                      {st.classification === 'teacher' ? (isBn ? 'শিক্ষক' : 'Teacher') : isBn ? 'শিক্ষার্থী' : 'Student'}
                    </span>
                    <p className="font-bold text-slate-800">{isBn ? st.roleTitleBn : st.roleTitleEn}</p>
                    <p className="text-[10px] text-slate-500">
                      {(st.permissions || []).length} {isBn ? 'টি অনুমতি' : 'permissions'}
                    </p>
                  </td>
                  <td className="py-3 px-2 space-y-1">
                    <span
                      className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                        st.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : st.status === 'suspended'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {st.status}
                    </span>
                    {st.mustChangePassword && (
                      <p className="text-[10px] font-bold text-amber-700">
                        {isBn ? 'পাসওয়ার্ড পরিবর্তন বাকি' : 'Temp Password Pending'}
                      </p>
                    )}
                    {st.expiresAt && (
                      <p className="text-[10px] text-slate-500">
                        Exp: {formatDhakaDateTime(st.expiresAt, language)}
                      </p>
                    )}
                  </td>
                  <td className="py-3 px-2 font-mono text-[11px]">
                    <div className="flex flex-wrap gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-slate-100 font-bold" title="Reviewed">
                        Rev: {st.reviewedCount || 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold" title="Edited">
                        Edt: {st.editedCount || 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold" title="Approved">
                        App: {st.approvedCount || 0}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-bold" title="Rejected">
                        Rej: {st.rejectedCount || 0}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 px-2 text-[11px] text-slate-600 space-y-0.5">
                    <p>In: {st.lastLoginAt ? formatDhakaDateTime(st.lastLoginAt, language) : '—'}</p>
                    <p>Act: {st.lastActivityAt ? formatDhakaDateTime(st.lastActivityAt, language) : '—'}</p>
                  </td>
                  <td className="py-3 px-2">
                    <div className="flex flex-wrap justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => void handleOpenActivityModal(st)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title={isBn ? 'প্রোফাইল ও কার্যক্রম দেখুন' : 'View Profile & Activity'}
                      >
                        <Activity className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingStaff(st);
                          setEditForm({
                            fullName: st.fullName,
                            email: st.displayEmail,
                            mobileNumber: st.mobileNumber,
                            designation: st.designation,
                            classification: st.classification,
                            expiresAt: st.expiresAt ? st.expiresAt.slice(0, 10) : '',
                          });
                        }}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                        title={isBn ? 'প্রোফাইল সম্পাদনা' : 'Edit Profile'}
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPermStaff(st);
                          setPermRoleId(st.roleId);
                          setPermKeys([...(st.permissions || [])]);
                        }}
                        className="p-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 cursor-pointer"
                        title={isBn ? 'অনুমতি পরিচালনা' : 'Manage Permissions'}
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPwStaff(st);
                          setPwInput(generateStrongTempPassword(12));
                          setShowResetPw(true);
                        }}
                        className="p-1.5 rounded-lg border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                        title={isBn ? 'পাসওয়ার্ড রিসেট' : 'Reset Password'}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                      </button>
                      {st.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(st, 'inactive')}
                          className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                          title={isBn ? 'নিষ্ক্রিয় করুন' : 'Deactivate'}
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStatusChange(st, 'active')}
                          className="p-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                          title={isBn ? 'সক্রিয় করুন' : 'Activate'}
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleRevokeSessions(st)}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
                        title={isBn ? 'সেশন বাতিল করুন' : 'Revoke Active Sessions'}
                      >
                        <LogOut className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && sortedStaff.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500 font-bold">
                    {isBn
                      ? 'এখনো কোনো স্মরণিকা কর্মী অ্যাকাউন্ট তৈরি করা হয়নি। উপরের "+ Create Souvenir Staff Account" বোতামে ক্লিক করে শুরু করুন।'
                      : 'No Souvenir Staff accounts found. Click "+ Create Souvenir Staff Account" above to add teachers or students.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {total > pageSize && (
          <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs">
            <span className="font-bold text-slate-600">
              Page {page} / {Math.ceil(total / pageSize)} ({total} staff)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="px-3 py-1 rounded-lg border border-slate-300 disabled:opacity-40 font-bold cursor-pointer"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page * pageSize >= total}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1 rounded-lg border border-slate-300 disabled:opacity-40 font-bold cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* CREATE STAFF MODAL */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-auto max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h4 className="text-lg font-black text-slate-900">
                {isBn ? '+ নতুন স্মরণিকা কর্মী অ্যাকাউন্ট তৈরি' : '+ Create Souvenir Staff Account'}
              </h4>
              <button type="button" onClick={() => setShowCreate(false)} className="text-slate-500 hover:text-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <label className="space-y-1 font-bold">
                <span>{isBn ? 'পূর্ণ নাম *' : 'Full Name *'}</span>
                <input
                  type="text"
                  required
                  value={createForm.fullName}
                  onChange={(e) => setCreateForm((p) => ({ ...p, fullName: e.target.value }))}
                  placeholder="e.g. Prof. Farhana Islam"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'লগইন আইডি / ইউজারনেম *' : 'Login ID / Username *'}</span>
                <input
                  type="text"
                  required
                  pattern="[a-zA-Z0-9._-]{3,40}"
                  value={createForm.loginId}
                  onChange={(e) => setCreateForm((p) => ({ ...p, loginId: e.target.value }))}
                  placeholder="e.g. teacher.farhana"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono"
                />
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'ইমেইল (ঐচ্ছিক)' : 'Email Address (Optional)'}</span>
                <input
                  type="email"
                  value={createForm.email}
                  onChange={(e) => setCreateForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="teacher@plscf65.online"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'মোবাইল নম্বর (ঐচ্ছিক)' : 'Mobile Number (Optional)'}</span>
                <input
                  type="tel"
                  value={createForm.mobileNumber}
                  onChange={(e) => setCreateForm((p) => ({ ...p, mobileNumber: e.target.value }))}
                  placeholder="017XXXXXXXX"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'শিক্ষক / শিক্ষার্থী শ্রেণি *' : 'Classification *'}</span>
                <select
                  value={createForm.classification}
                  onChange={(e) => {
                    const c = e.target.value as SouvenirStaffClassification;
                    const suggestedRole = c === 'student' ? 'student_editor' : 'teacher_editor';
                    setCreateForm((p) => ({
                      ...p,
                      classification: c,
                      roleId: suggestedRole,
                      permissions: rolePermMap[suggestedRole] || p.permissions,
                      designation: c === 'student' ? 'শিক্ষার্থী সম্পাদক / Student Editor' : 'শিক্ষক সম্পাদক / Teacher Editor',
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="teacher">{isBn ? 'শিক্ষক (Teacher Staff)' : 'Teacher'}</option>
                  <option value="student">{isBn ? 'শিক্ষার্থী (Student Staff)' : 'Student'}</option>
                </select>
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'পদবি (Designation) *' : 'Staff Designation *'}</span>
                <input
                  type="text"
                  required
                  value={createForm.designation}
                  onChange={(e) => setCreateForm((p) => ({ ...p, designation: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'ভূমিকা প্রিসেট (Role Preset) *' : 'Assigned Role *'}</span>
                <select
                  value={createForm.roleId}
                  onChange={(e) => handleSelectRoleInCreate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {isBn ? r.titleBn : r.titleEn}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'প্রাথমিক পাসওয়ার্ড *' : 'Initial Password *'}</span>
                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <input
                      type={showCreatePw ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={createForm.initialPassword}
                      onChange={(e) => setCreateForm((p) => ({ ...p, initialPassword: e.target.value }))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono pr-8"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCreatePw((v) => !v)}
                      className="absolute right-2 top-2.5 text-slate-500"
                    >
                      {showCreatePw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCreateForm((p) => ({ ...p, initialPassword: generateStrongTempPassword(12) }))}
                    className="px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-bold flex items-center gap-1"
                    title="Generate strong password"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Gen
                  </button>
                </div>
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'অ্যাকাউন্ট অবস্থা' : 'Account Status'}</span>
                <select
                  value={createForm.status}
                  onChange={(e) => setCreateForm((p) => ({ ...p, status: e.target.value as SouvenirStaffStatus }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
                >
                  <option value="active">{isBn ? 'সক্রিয় (Active)' : 'Active'}</option>
                  <option value="inactive">{isBn ? 'নিষ্ক্রিয় (Inactive)' : 'Inactive'}</option>
                </select>
              </label>

              <label className="space-y-1 font-bold">
                <span>{isBn ? 'মেয়াদ উত্তীর্ণের তারিখ (ঐচ্ছিক)' : 'Expiration Date (Optional)'}</span>
                <input
                  type="date"
                  value={createForm.expiresAt}
                  onChange={(e) => setCreateForm((p) => ({ ...p, expiresAt: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm"
                />
              </label>
            </div>

            {/* Granular Permissions */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-slate-800">
                  {isBn ? 'ব্যক্তিগত সম্পাদনা ও পর্যালোচনা অনুমতিসমূহ:' : 'Editorial Permissions:'}
                </p>
                <span className="text-[10px] font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded-full flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  {isBn ? 'প্রকাশ/ডিলিট/ডিজাইন শুধুই সুপার অ্যাডমিনের' : 'Publish/Delete/Layout Locked to Super Admin'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {permissionsMeta.map((p) => {
                  const checked = createForm.permissions.includes(p.key);
                  return (
                    <label
                      key={p.key}
                      className={`p-2 rounded-lg border text-xs flex items-start gap-2 cursor-pointer ${
                        checked ? 'bg-white border-indigo-300' : 'bg-slate-100/70 border-slate-200 text-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          setCreateForm((prev) => ({
                            ...prev,
                            roleId: 'custom_editorial_staff',
                            permissions: e.target.checked
                              ? [...prev.permissions, p.key]
                              : prev.permissions.filter((k) => k !== p.key),
                          }));
                        }}
                        className="mt-0.5 accent-[#732824]"
                      />
                      <div>
                        <span className="font-bold block text-slate-900">{isBn ? p.labelBn : p.labelEn}</span>
                        <span className="text-[10px] text-slate-500">{isBn ? p.descriptionBn : p.descriptionEn}</span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold"
              >
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={createBusy}
                className="px-5 py-2.5 rounded-xl bg-[#732824] hover:bg-[#5c1e1a] text-white text-xs font-black disabled:opacity-50"
              >
                {createBusy ? (isBn ? 'তৈরি হচ্ছে...' : 'Creating...') : isBn ? 'কর্মী অ্যাকাউন্ট তৈরি করুন' : 'Create Staff Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PERMISSION MATRIX MODAL */}
      {permStaff && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h4 className="text-lg font-black text-slate-900">
                  {isBn ? 'অনুমতি ব্যবস্থাপনা' : 'Visual Permission Manager'} — {permStaff.fullName}
                </h4>
                <p className="text-xs text-slate-500 font-mono">@{permStaff.loginId} · {permStaff.staffCode}</p>
              </div>
              <button type="button" onClick={() => setPermStaff(null)}><X className="w-5 h-5" /></button>
            </div>

            <label className="block text-xs font-bold space-y-1">
              <span>{isBn ? 'ভূমিকা প্রিসেট (Role Preset)' : 'Role Preset'}</span>
              <select
                value={permRoleId}
                onChange={(e) => {
                  const next = e.target.value;
                  setPermRoleId(next);
                  if (next !== 'custom_editorial_staff' && rolePermMap[next]) {
                    setPermKeys([...rolePermMap[next]]);
                  }
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white"
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {isBn ? r.titleBn : r.titleEn}
                  </option>
                ))}
              </select>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {permissionsMeta.map((p) => {
                const checked = permKeys.includes(p.key);
                return (
                  <label
                    key={p.key}
                    className={`p-2.5 rounded-xl border text-xs flex items-start gap-2 cursor-pointer ${
                      checked ? 'bg-indigo-50/70 border-indigo-300' : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setPermRoleId('custom_editorial_staff');
                        setPermKeys((prev) =>
                          e.target.checked ? [...prev, p.key] : prev.filter((k) => k !== p.key)
                        );
                      }}
                      className="mt-0.5 accent-indigo-600"
                    />
                    <div>
                      <span className="font-bold block text-slate-900">{isBn ? p.labelBn : p.labelEn}</span>
                      <span className="text-[10px] text-slate-500">{isBn ? p.descriptionBn : p.descriptionEn}</span>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-900 font-bold flex items-center gap-2">
              <Lock className="w-4 h-4 shrink-0" />
              <span>
                {isBn
                  ? 'নিরাপত্তা নীতি: প্রকাশ করা, আনপাবলিশ, ডিলিট, পেজ সাজানো, কর্মী অ্যাকাউন্ট তৈরি এবং রেজিস্ট্রেশন/ফিন্যান্স মডিউল সর্বদা শুধুমাত্র সুপার অ্যাডমিনের জন্য সংরক্ষিত থাকবে।'
                  : 'Security lock: Publishing, unpublishing, deletion, layout arrangement, account management, and Registration/Finance remain strictly Super Admin-exclusive at the database layer.'}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button type="button" onClick={() => setPermStaff(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">
                {isBn ? 'বাতিল' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={permBusy}
                onClick={handleSavePermissions}
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black"
              >
                {permBusy ? (isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving...') : isBn ? 'অনুমতি সংরক্ষণ করুন' : 'Save Permissions'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EDIT PROFILE MODAL */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleEditProfileSubmit} className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h4 className="text-base font-black">{isBn ? 'কর্মী প্রোফাইল সম্পাদনা' : 'Edit Staff Profile'}</h4>
              <button type="button" onClick={() => setEditingStaff(null)}><X className="w-5 h-5" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <label className="block font-bold space-y-1">
                <span>{isBn ? 'পূর্ণ নাম' : 'Full Name'}</span>
                <input required value={editForm.fullName} onChange={(e) => setEditForm((p) => ({ ...p, fullName: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
              </label>
              <label className="block font-bold space-y-1">
                <span>{isBn ? 'পদবি' : 'Designation'}</span>
                <input required value={editForm.designation} onChange={(e) => setEditForm((p) => ({ ...p, designation: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-bold space-y-1">
                  <span>{isBn ? 'শ্রেণি' : 'Classification'}</span>
                  <select value={editForm.classification} onChange={(e) => setEditForm((p) => ({ ...p, classification: e.target.value as SouvenirStaffClassification }))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white">
                    <option value="teacher">Teacher</option>
                    <option value="student">Student</option>
                  </select>
                </label>
                <label className="block font-bold space-y-1">
                  <span>{isBn ? 'মেয়াদ শেষ' : 'Expires At'}</span>
                  <input type="date" value={editForm.expiresAt} onChange={(e) => setEditForm((p) => ({ ...p, expiresAt: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block font-bold space-y-1">
                  <span>Email</span>
                  <input type="email" value={editForm.email} onChange={(e) => setEditForm((p) => ({ ...p, email: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </label>
                <label className="block font-bold space-y-1">
                  <span>Mobile</span>
                  <input type="tel" value={editForm.mobileNumber} onChange={(e) => setEditForm((p) => ({ ...p, mobileNumber: e.target.value }))} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm" />
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t">
              <button type="button" onClick={() => setEditingStaff(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">Cancel</button>
              <button type="submit" disabled={editBusy} className="px-5 py-2 rounded-xl bg-[#732824] text-white text-xs font-black">
                {editBusy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* RESET PASSWORD MODAL */}
      {pwStaff && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <form onSubmit={handleResetPasswordSubmit} className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h4 className="text-base font-black">{isBn ? 'পাসওয়ার্ড রিসেট' : 'Reset Staff Password'} — {pwStaff.fullName}</h4>
              <button type="button" onClick={() => setPwStaff(null)}><X className="w-5 h-5" /></button>
            </div>
            <p className="text-xs text-slate-600">
              {isBn
                ? 'নতুন অস্থায়ী পাসওয়ার্ড সেট করলে কর্মীর বর্তমান লগইন সেশন বাতিল হবে এবং প্রথম লগইনে নতুন পাসওয়ার্ড দিতে হবে।'
                : 'Setting a temporary password revokes existing sessions and forces a password change upon next login.'}
            </p>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type={showResetPw ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={pwInput}
                  onChange={(e) => setPwInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-sm pr-8"
                />
                <button type="button" onClick={() => setShowResetPw((v) => !v)} className="absolute right-2 top-2.5 text-slate-500">
                  {showResetPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button type="button" onClick={() => setPwInput(generateStrongTempPassword(12))} className="px-3 py-2 rounded-xl bg-slate-100 border text-xs font-bold">
                Gen
              </button>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t">
              <button type="button" onClick={() => setPwStaff(null)} className="px-4 py-2 rounded-xl border text-xs font-bold">Cancel</button>
              <button type="submit" disabled={pwBusy} className="px-5 py-2 rounded-xl bg-amber-600 text-white text-xs font-black">
                {pwBusy ? 'Updating...' : 'Confirm Password Reset'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* VIEW PROFILE & ACTIVITY LOGS MODAL */}
      {activityStaff && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 my-auto max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="text-base font-black">{activityStaff.fullName} — {activityStaff.staffCode}</h4>
                <p className="text-xs text-slate-500">@{activityStaff.loginId} · {activityStaff.designation}</p>
              </div>
              <button type="button" onClick={() => setActivityStaff(null)}><X className="w-5 h-5" /></button>
            </div>

            {activityLoading ? (
              <p className="text-xs text-slate-500 py-8 text-center">Loading activity...</p>
            ) : activityLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                {isBn ? 'এখনো কোনো কার্যক্রম রেকর্ড হয়নি।' : 'No editorial activity recorded yet.'}
              </p>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {activityLogs.map((a) => (
                  <div key={a.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs flex items-start justify-between gap-3">
                    <div>
                      <span className="font-black text-[#732824]">{a.action}</span>
                      {a.trackingId && <span className="ml-2 font-mono font-bold text-slate-700">{a.trackingId}</span>}
                      {a.notes && <p className="text-slate-600 mt-0.5">{a.notes}</p>}
                    </div>
                    <span className="text-[10px] text-slate-500 shrink-0">
                      {formatDhakaDateTime(a.createdAt, language)}
                    </span>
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
