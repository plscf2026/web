import React, { useState, useMemo, useEffect } from 'react';
import {
  Users,
  Plus,
  Edit2,
  Trash2,
  ArrowUp,
  ArrowDown,
  Eye,
  EyeOff,
  Save,
  Search,
  X,
  ExternalLink,
  Sliders,
  CheckCircle2,
  Sparkles,
  Camera,
  Database,
  RefreshCw,
  FolderTree,
  Star,
  Filter,
  ChevronDown,
  ChevronUp,
  Lock,
} from 'lucide-react';
import {
  CommitteeMember,
  CommitteeSettings,
  Language,
  OrganizingCommittee,
  OrganizingSubCommittee,
} from '../../types';
import {
  CommitteeService,
  DEFAULT_PARENT_COMMITTEE_ID,
} from '../../services/committeeService';
import { CommitteeMemberAvatar } from '../committee/CommitteeMemberAvatar';
import { CommitteePhotoCropModal } from '../committee/CommitteePhotoCropModal';
import { AddCommitteeMembersModal } from './AddCommitteeMembersModal';

interface CommitteeManagementTabProps {
  language: Language;
  onNavigateHome?: () => void;
}

export const CommitteeManagementTab: React.FC<CommitteeManagementTabProps> = ({
  language,
  onNavigateHome,
}) => {
  const isBn = language === 'bn';
  const [committees, setCommittees] = useState<OrganizingCommittee[]>(() =>
    CommitteeService.getCommittees()
  );
  const [subCommittees, setSubCommittees] = useState<OrganizingSubCommittee[]>(() =>
    CommitteeService.getSubCommittees()
  );
  const [members, setMembers] = useState<CommitteeMember[]>(() =>
    CommitteeService.getMembers()
  );
  const [settings, setSettings] = useState<CommitteeSettings>(() =>
    CommitteeService.getSettings()
  );

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCommitteeId, setFilterCommitteeId] = useState<string>('ALL');
  const [filterSubCommitteeId, setFilterSubCommitteeId] = useState<string>('ALL');
  const [filterBatch, setFilterBatch] = useState<string>('ALL');
  const [filterYear, setFilterYear] = useState<string>('ALL');
  const [filterDesignation, setFilterDesignation] = useState<string>('ALL');

  // Modals & UI panels
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<CommitteeMember | null>(null);
  const [photoCropMember, setPhotoCropMember] = useState<CommitteeMember | null>(null);
  const [isHierarchyExpanded, setIsHierarchyExpanded] = useState(true);
  const [selectedParentManageId, setSelectedParentManageId] = useState<string>(
    () => CommitteeService.getCommittees()[0]?.id || DEFAULT_PARENT_COMMITTEE_ID
  );

  // Parent & Sub-Committee Form Modal State
  const [committeeModal, setCommitteeModal] = useState<{
    mode: 'create' | 'edit';
    item?: OrganizingCommittee;
  } | null>(null);
  const [comForm, setComForm] = useState({
    name: '',
    nameBn: '',
    description: '',
    descriptionBn: '',
    isVisible: true,
  });

  const [subCommitteeModal, setSubCommitteeModal] = useState<{
    mode: 'create' | 'edit';
    committeeId: string;
    item?: OrganizingSubCommittee;
  } | null>(null);
  const [subForm, setSubForm] = useState({
    name: '',
    nameBn: '',
    description: '',
    isVisible: true,
  });

  // Member Edit Modal Form State
  const [editForm, setEditForm] = useState<Partial<CommitteeMember>>({});
  const [toastMessage, setToastMessage] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3500);
  };

  useEffect(() => {
    CommitteeService.loadAdminDirectory().then((dir) => {
      setCommittees(dir.committees);
      setSubCommittees(dir.subCommittees);
      if (dir.members.length > 0) setMembers(dir.members);
      if (dir.settings) setSettings(dir.settings);
      if (dir.committees.length > 0) {
        setSelectedParentManageId((prev) =>
          dir.committees.some((c) => c.id === prev) ? prev : dir.committees[0].id
        );
      }
    });

    const onMembersUpdate = (e: any) => {
      setMembers(Array.isArray(e.detail) ? e.detail : CommitteeService.getMembers());
    };
    const onCommitteesUpdate = (e: any) => {
      setCommittees(Array.isArray(e.detail) ? e.detail : CommitteeService.getCommittees());
    };
    const onSubCommitteesUpdate = (e: any) => {
      setSubCommittees(Array.isArray(e.detail) ? e.detail : CommitteeService.getSubCommittees());
    };
    const onSettingsUpdate = (e: any) => {
      if (e.detail) setSettings(e.detail);
    };

    window.addEventListener('plscf_committee_updated', onMembersUpdate);
    window.addEventListener('plscf_committee_groups_updated', onCommitteesUpdate);
    window.addEventListener('plscf_committee_subgroups_updated', onSubCommitteesUpdate);
    window.addEventListener('plscf_committee_settings_updated', onSettingsUpdate);

    return () => {
      window.removeEventListener('plscf_committee_updated', onMembersUpdate);
      window.removeEventListener('plscf_committee_groups_updated', onCommitteesUpdate);
      window.removeEventListener('plscf_committee_subgroups_updated', onSubCommitteesUpdate);
      window.removeEventListener('plscf_committee_settings_updated', onSettingsUpdate);
    };
  }, []);

  const refreshFromStore = () => {
    setCommittees(CommitteeService.getCommittees());
    setSubCommittees(CommitteeService.getSubCommittees());
    setMembers(CommitteeService.getMembers());
    setSettings(CommitteeService.getSettings());
  };

  const handleForceSyncToDatabase = async () => {
    setIsSyncing(true);
    const res = await CommitteeService.syncRosterToDatabase(members);
    CommitteeService.saveSettings(settings);
    await CommitteeService.loadAdminDirectory();
    setIsSyncing(false);
    if (res.success) {
      showToast(
        isBn
          ? 'কমিটি ও সদস্য তালিকা Supabase ডাটাবেজে সিঙ্ক হয়েছে!'
          : 'Committee directory synced to Supabase database!'
      );
    } else {
      showToast(isBn ? `সিঙ্ক সতর্কতা: ${res.error}` : `Sync notice: ${res.error}`);
    }
  };

  // Lookup Maps
  const committeeMap = useMemo(
    () => new Map(committees.map((c) => [c.id, c])),
    [committees]
  );
  const subCommitteeMap = useMemo(
    () => new Map(subCommittees.map((s) => [s.id, s])),
    [subCommittees]
  );

  // Dynamic Filter Dropdown Options
  const availableBatches = useMemo(() => {
    const set = new Set<string>();
    members.forEach((m) => {
      if (m.batch?.trim()) set.add(m.batch.trim());
    });
    return Array.from(set).sort();
  }, [members]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    members.forEach((m) => {
      if (m.year?.trim()) set.add(m.year.trim());
    });
    return Array.from(set).sort();
  }, [members]);

  const availableDesignations = useMemo(() => {
    const set = new Set<string>();
    members.forEach((m) => {
      const roleVal = (m.designation || m.role || '').trim();
      if (roleVal) set.add(roleVal);
    });
    return Array.from(set).sort();
  }, [members]);

  const scopedFilterSubCommittees = useMemo(() => {
    if (filterCommitteeId === 'ALL') return subCommittees;
    return subCommittees.filter((s) => s.committeeId === filterCommitteeId);
  }, [subCommittees, filterCommitteeId]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return members.filter((m) => {
      const parentId = m.committeeId || DEFAULT_PARENT_COMMITTEE_ID;
      if (filterCommitteeId !== 'ALL' && parentId !== filterCommitteeId) return false;
      if (filterSubCommitteeId === 'MAIN_ONLY' && m.subCommitteeId) return false;
      if (
        filterSubCommitteeId !== 'ALL' &&
        filterSubCommitteeId !== 'MAIN_ONLY' &&
        m.subCommitteeId !== filterSubCommitteeId
      ) {
        return false;
      }
      if (filterBatch !== 'ALL' && (m.batch || '').trim() !== filterBatch) return false;
      if (filterYear !== 'ALL' && (m.year || '').trim() !== filterYear) return false;
      if (
        filterDesignation !== 'ALL' &&
        (m.designation || m.role || '').trim() !== filterDesignation
      ) {
        return false;
      }

      if (!q) return true;
      const comName = committeeMap.get(parentId)?.name.toLowerCase() || '';
      const subName = m.subCommitteeId
        ? subCommitteeMap.get(m.subCommitteeId)?.name.toLowerCase() || ''
        : '';
      return (
        m.name.toLowerCase().includes(q) ||
        (m.nameBn && m.nameBn.includes(q)) ||
        (m.designation || m.role).toLowerCase().includes(q) ||
        (m.roleBn && m.roleBn.includes(q)) ||
        (m.batch && m.batch.toLowerCase().includes(q)) ||
        (m.year && m.year.toLowerCase().includes(q)) ||
        (m.phone && m.phone.includes(q)) ||
        (m.responsibility || m.desc).toLowerCase().includes(q) ||
        comName.includes(q) ||
        subName.includes(q)
      );
    });
  }, [
    members,
    searchQuery,
    filterCommitteeId,
    filterSubCommitteeId,
    filterBatch,
    filterYear,
    filterDesignation,
    committeeMap,
    subCommitteeMap,
  ]);

  const activeFiltersCount = [
    filterCommitteeId !== 'ALL',
    filterSubCommitteeId !== 'ALL',
    filterBatch !== 'ALL',
    filterYear !== 'ALL',
    filterDesignation !== 'ALL',
    searchQuery.trim() !== '',
  ].filter(Boolean).length;

  const resetFilters = () => {
    setSearchQuery('');
    setFilterCommitteeId('ALL');
    setFilterSubCommitteeId('ALL');
    setFilterBatch('ALL');
    setFilterYear('ALL');
    setFilterDesignation('ALL');
  };

  // Parent Committee Handlers
  const openCreateCommitteeModal = () => {
    setComForm({ name: '', nameBn: '', description: '', descriptionBn: '', isVisible: true });
    setCommitteeModal({ mode: 'create' });
  };

  const openEditCommitteeModal = (com: OrganizingCommittee) => {
    setComForm({
      name: com.name,
      nameBn: com.nameBn || '',
      description: com.description || '',
      descriptionBn: com.descriptionBn || '',
      isVisible: com.isVisible !== false,
    });
    setCommitteeModal({ mode: 'edit', item: com });
  };

  const handleSubmitCommitteeModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!committeeModal) return;
    const res = await CommitteeService.saveCommittee(
      comForm,
      committeeModal.mode === 'edit' ? committeeModal.item?.id : undefined
    );
    if (!res.success) {
      alert(res.error || 'Failed to save committee');
      return;
    }
    if (res.data) setSelectedParentManageId(res.data.id);
    setCommitteeModal(null);
    refreshFromStore();
    showToast(isBn ? 'কমিটি সংরক্ষিত হয়েছে।' : 'Committee saved to database.');
  };

  const handleDeleteCommittee = async (com: OrganizingCommittee) => {
    const memberCount = members.filter((m) => m.committeeId === com.id).length;
    if (
      !confirm(
        isBn
          ? `আপনি কি নিশ্চিতভাবে "${com.name}" কমিটি মুছে ফেলতে চান? (${memberCount} জন সদস্য কেন্দ্রীয় কমিটিতে স্থানান্তরিত হবে)`
          : `Delete "${com.name}"? Any sub-committees under it will be removed and ${memberCount} member(s) will fall back safely.`
      )
    ) {
      return;
    }
    const res = await CommitteeService.deleteCommittee(com.id);
    if (!res.success) {
      alert(res.error || 'Failed to delete committee');
      return;
    }
    refreshFromStore();
    showToast(isBn ? 'কমিটি অপসারণ করা হয়েছে।' : 'Committee deleted.');
  };

  const handleToggleCommitteeVisible = async (com: OrganizingCommittee) => {
    const res = await CommitteeService.saveCommittee({ isVisible: !com.isVisible }, com.id);
    if (res.success) {
      refreshFromStore();
      showToast(isBn ? 'কমিটির দৃশ্যমানতা আপডেট হয়েছে।' : 'Committee visibility updated.');
    }
  };

  // Sub-Committee Handlers
  const openCreateSubModal = (committeeId: string) => {
    setSubForm({ name: '', nameBn: '', description: '', isVisible: true });
    setSubCommitteeModal({ mode: 'create', committeeId });
  };

  const openEditSubModal = (sub: OrganizingSubCommittee) => {
    setSubForm({
      name: sub.name,
      nameBn: sub.nameBn || '',
      description: sub.description || '',
      isVisible: sub.isVisible !== false,
    });
    setSubCommitteeModal({ mode: 'edit', committeeId: sub.committeeId, item: sub });
  };

  const handleSubmitSubModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subCommitteeModal) return;
    const res = await CommitteeService.saveSubCommittee(
      { ...subForm, committeeId: subCommitteeModal.committeeId },
      subCommitteeModal.mode === 'edit' ? subCommitteeModal.item?.id : undefined
    );
    if (!res.success) {
      alert(res.error || 'Failed to save sub-committee');
      return;
    }
    setSubCommitteeModal(null);
    refreshFromStore();
    showToast(isBn ? 'সাব-কমিটি সংরক্ষিত হয়েছে।' : 'Sub-committee saved to database.');
  };

  const handleDeleteSubCommittee = async (sub: OrganizingSubCommittee) => {
    if (
      !confirm(
        isBn
          ? `আপনি কি নিশ্চিতভাবে "${sub.name}" সাব-কমিটি মুছে ফেলতে চান? সদস্যরা মূল কমিটিতে থেকে যাবেন।`
          : `Delete sub-committee "${sub.name}"? Existing members will remain in the parent committee.`
      )
    ) {
      return;
    }
    const res = await CommitteeService.deleteSubCommittee(sub.id);
    if (!res.success) {
      alert(res.error || 'Failed to delete sub-committee');
      return;
    }
    refreshFromStore();
    showToast(isBn ? 'সাব-কমিটি অপসারণ করা হয়েছে।' : 'Sub-committee deleted.');
  };

  // Member Handlers
  const handleOpenEditModal = (member: CommitteeMember) => {
    setEditingMember(member);
    setEditForm({
      ...member,
      committeeId: member.committeeId || DEFAULT_PARENT_COMMITTEE_ID,
      designation: member.designation || member.role,
      responsibility: member.responsibility || member.desc,
    });
  };

  const handleSubmitEditMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !editForm.name?.trim() || !(editForm.designation || editForm.role)?.trim()) {
      alert(isBn ? 'নাম ও পদবি অবশ্যই পূরণ করুন।' : 'Member name and designation are required.');
      return;
    }

    const res = await CommitteeService.saveMemberAsync(
      {
        ...editForm,
        role: (editForm.designation || editForm.role || '').trim(),
        designation: (editForm.designation || editForm.role || '').trim(),
        desc: (editForm.responsibility ?? editForm.desc ?? '').trim(),
        responsibility: (editForm.responsibility ?? editForm.desc ?? '').trim(),
      },
      editingMember.id
    );

    if (!res.success) {
      alert(res.error || 'Failed to update member in database.');
      return;
    }
    setEditingMember(null);
    refreshFromStore();
    showToast(isBn ? 'সদস্যের তথ্য ডাটাবেজে সংরক্ষিত হয়েছে।' : 'Member updated in Supabase.');
  };

  const handleToggleFeatured = async (member: CommitteeMember) => {
    const res = await CommitteeService.saveMemberAsync(
      { isFeatured: !member.isFeatured },
      member.id
    );
    if (res.success) {
      refreshFromStore();
      showToast(
        !member.isFeatured
          ? isBn
            ? 'হোম পেজ স্পটলাইটে যুক্ত করা হয়েছে।'
            : 'Added to Homepage featured spotlight.'
          : isBn
          ? 'স্পটলাইট থেকে সরানো হয়েছে।'
          : 'Removed from Homepage spotlight.'
      );
    }
  };

  const handleToggleVisible = async (member: CommitteeMember) => {
    const nextVisible = !(member.isVisible !== false && member.isActive !== false);
    const res = await CommitteeService.saveMemberAsync(
      { isVisible: nextVisible, isActive: nextVisible },
      member.id
    );
    if (res.success) {
      refreshFromStore();
      showToast(isBn ? 'দৃশ্যমানতা সংরক্ষিত হয়েছে।' : 'Member visibility saved.');
    }
  };

  const handleDeleteMember = (id: string, name: string) => {
    if (
      confirm(
        isBn
          ? `আপনি কি নিশ্চিতভাবে "${name}"-কে অপসারণ করতে চান?`
          : `Remove "${name}" from the committee roster?`
      )
    ) {
      CommitteeService.deleteMember(id);
      CommitteeService.touchSettingsSyncTimestamp();
      refreshFromStore();
      showToast(isBn ? 'সদস্য ডাটাবেজ থেকে অপসারণ করা হয়েছে।' : 'Member removed.');
    }
  };

  const handleMove = (id: string, dir: 'up' | 'down') => {
    CommitteeService.reorderMember(id, dir);
    CommitteeService.touchSettingsSyncTimestamp();
    refreshFromStore();
    showToast(isBn ? 'সদস্যের ক্রম সংরক্ষিত হয়েছে।' : 'Member order updated.');
  };

  const handleUpdateSettings = (partial: Partial<CommitteeSettings>) => {
    const updated = CommitteeService.saveSettings(partial);
    setSettings(updated);
    showToast(isBn ? 'প্রদর্শন সেটিংস সংরক্ষিত হয়েছে।' : 'Display settings saved.');
  };

  const managedSubs = useMemo(
    () =>
      subCommittees
        .filter((s) => s.committeeId === selectedParentManageId)
        .sort((a, b) => (a.order || 0) - (b.order || 0)),
    [subCommittees, selectedParentManageId]
  );

  const editFormSubOptions = useMemo(() => {
    const cid = editForm.committeeId || DEFAULT_PARENT_COMMITTEE_ID;
    return subCommittees.filter((s) => s.committeeId === cid);
  }, [subCommittees, editForm.committeeId]);

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Top Banner */}
      <div className="bg-gradient-to-r from-sky-900 via-slate-900 to-indigo-950 text-white rounded-3xl p-5 sm:p-8 shadow-md relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-sky-500/20 text-sky-300 text-xs font-semibold border border-sky-400/30">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isBn ? 'উন্নত কমিটি ও সাব-কমিটি সিএমএস' : 'Dynamic Committee & Sub-Committee CMS'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              {isBn ? 'পরিচালনা পরিষদ ও উপ-কমিটি ব্যবস্থাপনা' : 'Organizing Committee Management'}
            </h1>
            <p className="text-slate-300 text-xs sm:text-sm max-w-2xl leading-relaxed">
              {isBn
                ? 'মূল কমিটি, সাব-কমিটি, বাল্ক CSV আমদানি, সদস্যের ছবি আপলোড এবং হোম পেজে প্রদর্শিত ফিচার্ড সদস্যদের এক জায়গা থেকে পরিচালনা করুন।'
                : 'Manage parent committees, sub-committees, bulk UTF-8 CSV imports, individual member photos, and Homepage featured visibility.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 text-emerald-300 text-xs font-semibold border border-emerald-400/30">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <Database className="w-3.5 h-3.5 text-emerald-400" />
              <span>{isBn ? 'Supabase সংযুক্ত' : 'Supabase Connected'}</span>
            </div>

            <button
              type="button"
              onClick={handleForceSyncToDatabase}
              disabled={isSyncing}
              className="px-3.5 py-2.5 rounded-xl bg-emerald-600/85 hover:bg-emerald-600 text-white text-xs font-bold transition-all shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{isSyncing ? (isBn ? 'সিঙ্ক হচ্ছে...' : 'Syncing...') : isBn ? 'সিঙ্ক করুন' : 'Sync to Cloud'}</span>
            </button>

            <button
              type="button"
              onClick={() => setIsAddModalOpen(true)}
              className="px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs font-bold transition-all shadow-md flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{isBn ? 'কমিটি সদস্য যোগ করুন' : 'Add Committee Members'}</span>
            </button>

            {onNavigateHome && (
              <button
                type="button"
                onClick={onNavigateHome}
                className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all border border-white/20 flex items-center gap-2 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                <span>{isBn ? 'হোম পেজে দেখুন' : 'Preview on Home'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 1: PARENT COMMITTEES & SUB-COMMITTEES HIERARCHY */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setIsHierarchyExpanded((prev) => !prev)}
            className="flex items-center gap-2 text-left cursor-pointer"
          >
            <FolderTree className="w-4 h-4 text-[#0284C7]" />
            <h3 className="font-bold text-slate-900 text-sm">
              {isBn ? 'মূল কমিটি ও সাব-কমিটি কাঠামো' : 'Committees & Sub-Committees Structure'}
            </h3>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold">
              {committees.length} / {subCommittees.length}
            </span>
            {isHierarchyExpanded ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          <button
            type="button"
            onClick={openCreateCommitteeModal}
            className="px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isBn ? 'নতুন মূল কমিটি' : 'New Parent Committee'}</span>
          </button>
        </div>

        {isHierarchyExpanded && (
          <div className="p-4 sm:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Parent Committees */}
            <div className="lg:col-span-5 space-y-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 block">
                {isBn ? 'মূল কমিটিসমূহ (সিলেক্ট করে সাব-কমিটি দেখুন)' : 'Parent Committees (Select to manage sub-committees)'}
              </span>
              <div className="space-y-2">
                {committees.map((com, idx) => {
                  const isSelected = com.id === selectedParentManageId;
                  const subCount = subCommittees.filter((s) => s.committeeId === com.id).length;
                  const memCount = members.filter(
                    (m) => (m.committeeId || DEFAULT_PARENT_COMMITTEE_ID) === com.id
                  ).length;

                  return (
                    <div
                      key={com.id}
                      className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'border-[#0284C7] bg-sky-50/70 shadow-2xs'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedParentManageId(com.id)}
                        className="flex-1 text-left min-w-0 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                            {com.name}
                          </span>
                          {!com.isVisible && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                              Hidden
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {subCount} sub-committees • {memCount} members
                        </span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            CommitteeService.reorderCommittee(com.id, 'up').then(refreshFromStore);
                          }}
                          disabled={idx === 0}
                          className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-white disabled:opacity-30 cursor-pointer"
                          title="Move Up"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            CommitteeService.reorderCommittee(com.id, 'down').then(refreshFromStore);
                          }}
                          disabled={idx === committees.length - 1}
                          className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-white disabled:opacity-30 cursor-pointer"
                          title="Move Down"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleCommitteeVisible(com)}
                          className={`p-1 rounded border cursor-pointer ${
                            com.isVisible
                              ? 'border-emerald-200 text-emerald-700 bg-emerald-50'
                              : 'border-slate-200 text-slate-400'
                          }`}
                          title={com.isVisible ? 'Visible on Home' : 'Hidden on Home'}
                        >
                          {com.isVisible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditCommitteeModal(com)}
                          className="p-1 rounded border border-sky-200 text-[#0284C7] hover:bg-sky-50 cursor-pointer"
                          title="Edit Committee"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                        {com.id !== DEFAULT_PARENT_COMMITTEE_ID && (
                          <button
                            type="button"
                            onClick={() => handleDeleteCommittee(com)}
                            className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Delete Committee"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right: Sub-Committees under Selected Parent */}
            <div className="lg:col-span-7 space-y-2.5 bg-slate-50/70 rounded-2xl p-4 border border-slate-200/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 block">
                    {isBn ? 'সাব-কমিটি তালিকা' : 'Sub-Committees Under'}
                  </span>
                  <h4 className="font-bold text-slate-900 text-xs sm:text-sm">
                    {committeeMap.get(selectedParentManageId)?.name || 'Central Organizing Committee'}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => openCreateSubModal(selectedParentManageId)}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-sky-50 text-[#0284C7] border border-sky-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isBn ? 'সাব-কমিটি যোগ করুন' : 'Add Sub-Committee'}</span>
                </button>
              </div>

              {managedSubs.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-xs bg-white rounded-xl border border-dashed border-slate-200">
                  {isBn
                    ? 'এখনো কোনো সাব-কমিটি তৈরি করা হয়নি। উপরে বাটন থেকে তৈরি করুন অথবা CSV আপলোড করুন।'
                    : 'No sub-committees yet under this parent. Add one above or import via Bulk CSV.'}
                </div>
              ) : (
                <div className="space-y-2">
                  {managedSubs.map((sub, idx) => {
                    const subMemCount = members.filter((m) => m.subCommitteeId === sub.id).length;
                    return (
                      <div
                        key={sub.id}
                        className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-xs text-slate-900 truncate">
                              {sub.name}
                            </span>
                            {!sub.isVisible && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                Hidden
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {subMemCount} {isBn ? 'সদস্য' : 'member(s)'}
                            {sub.description ? ` • ${sub.description}` : ''}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              CommitteeService.reorderSubCommittee(sub.id, 'up').then(refreshFromStore);
                            }}
                            disabled={idx === 0}
                            className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              CommitteeService.reorderSubCommittee(sub.id, 'down').then(refreshFromStore);
                            }}
                            disabled={idx === managedSubs.length - 1}
                            className="p-1 rounded border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await CommitteeService.saveSubCommittee(
                                { isVisible: !sub.isVisible, committeeId: sub.committeeId },
                                sub.id
                              );
                              refreshFromStore();
                            }}
                            className={`p-1 rounded border cursor-pointer ${
                              sub.isVisible
                                ? 'border-emerald-200 text-emerald-700 bg-emerald-50'
                                : 'border-slate-200 text-slate-400'
                            }`}
                          >
                            {sub.isVisible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditSubModal(sub)}
                            className="p-1 rounded border border-sky-200 text-[#0284C7] hover:bg-sky-50 cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSubCommittee(sub)}
                            className="p-1 rounded border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: LAYOUT & HEADING SETTINGS */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-2xs space-y-3">
        <h3 className="font-bold text-slate-900 text-sm flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[#0284C7]" />
          <span>{isBn ? 'হোম পেজ সেকশন শিরোনাম' : 'Homepage Section Settings'}</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">
              {isBn ? 'সেকশন শিরোনাম (ইংরেজি)' : 'Section Heading (English)'}
            </label>
            <input
              type="text"
              value={settings.sectionTitleEn}
              onChange={(e) => handleUpdateSettings({ sectionTitleEn: e.target.value })}
              className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-white focus:ring-2 focus:ring-[#0284C7]/20 focus:outline-hidden"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">
              {isBn ? 'সেকশন শিরোনাম (বাংলা)' : 'Section Heading (Bangla)'}
            </label>
            <input
              type="text"
              value={settings.sectionTitleBn}
              onChange={(e) => handleUpdateSettings({ sectionTitleBn: e.target.value })}
              className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-white focus:ring-2 focus:ring-[#0284C7]/20 focus:outline-hidden"
            />
          </div>
        </div>
      </div>

      {/* SECTION 3: MEMBER ROSTER WITH SEARCH, FILTERS & PHOTO UPLOAD */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-900 text-sm">
                {isBn ? 'কমিটি সদস্য তালিকা' : 'Committee Roster'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-sky-100 text-[#0284C7] font-bold text-xs">
                {filteredMembers.length} {isBn ? 'জন' : 'Members'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:min-w-[260px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isBn ? 'নাম, পদবি, ব্যাচ, ফোন খুঁজুন...' : 'Search name, role, batch, phone...'}
                  className="w-full pl-9 pr-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-[#0284C7]/20 focus:outline-hidden"
                />
              </div>

              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  {isBn ? 'ফিল্টার রিসেট' : 'Clear'}
                </button>
              )}
            </div>
          </div>

          {/* Filter Bar: Committee, Sub-Committee, Batch, Year, Designation */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1">
            <select
              value={filterCommitteeId}
              onChange={(e) => {
                setFilterCommitteeId(e.target.value);
                setFilterSubCommitteeId('ALL');
              }}
              aria-label="Filter by Committee"
              className="px-2.5 py-1.5 rounded-xl text-xs border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="ALL">All Committees</option>
              {committees.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              value={filterSubCommitteeId}
              onChange={(e) => setFilterSubCommitteeId(e.target.value)}
              aria-label="Filter by Sub-Committee"
              className="px-2.5 py-1.5 rounded-xl text-xs border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="ALL">All Sub-Committees</option>
              <option value="MAIN_ONLY">Main Committee Only</option>
              {scopedFilterSubCommittees.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              value={filterBatch}
              onChange={(e) => setFilterBatch(e.target.value)}
              aria-label="Filter by Batch"
              className="px-2.5 py-1.5 rounded-xl text-xs border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="ALL">All Batches</option>
              {availableBatches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>

            <select
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              aria-label="Filter by Year"
              className="px-2.5 py-1.5 rounded-xl text-xs border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="ALL">All Years</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            <select
              value={filterDesignation}
              onChange={(e) => setFilterDesignation(e.target.value)}
              aria-label="Filter by Designation"
              className="col-span-2 sm:col-span-1 px-2.5 py-1.5 rounded-xl text-xs border border-slate-200 bg-slate-50 font-medium"
            >
              <option value="ALL">All Designations</option>
              {availableDesignations.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Member List */}
        <div className="divide-y divide-slate-100">
          {filteredMembers.map((member, idx) => {
            const comName =
              committeeMap.get(member.committeeId || DEFAULT_PARENT_COMMITTEE_ID)?.name ||
              'Central Organizing Committee';
            const subName = member.subCommitteeId
              ? subCommitteeMap.get(member.subCommitteeId)?.name
              : undefined;
            const visible = member.isVisible !== false && member.isActive !== false;

            return (
              <div
                key={member.id}
                className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                  !visible ? 'bg-slate-50/80 opacity-70' : 'hover:bg-slate-50/60'
                }`}
              >
                {/* Identity */}
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                  <span className="text-xs font-mono font-bold text-slate-400 w-6 text-center shrink-0 pt-2 sm:pt-0">
                    #{member.order || idx + 1}
                  </span>

                  <div className="relative w-12 h-12 rounded-full overflow-hidden border-2 border-[#0284C7] shrink-0 bg-slate-100 shadow-2xs">
                    <CommitteeMemberAvatar src={member.img} name={member.name} />
                  </div>

                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4 className="font-bold text-slate-900 text-sm truncate">
                        {member.name}
                      </h4>
                      {member.nameBn && (
                        <span className="text-xs text-slate-500 font-medium">({member.nameBn})</span>
                      )}
                      {member.batch && (
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-sky-50 text-[#0284C7] border border-sky-100">
                          {member.batch}
                        </span>
                      )}
                      {member.year && member.year !== member.batch && (
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                          {member.year}
                        </span>
                      )}
                      {member.isFeatured && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1">
                          <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-500" />
                          Featured
                        </span>
                      )}
                      {!visible && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-700">
                          Hidden
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-semibold text-[#0284C7]">
                        {member.designation || member.role}
                      </span>
                      <span className="text-slate-300">•</span>
                      <span className="text-[11px] font-semibold text-slate-600">{comName}</span>
                      {subName && (
                        <>
                          <span className="text-slate-300">›</span>
                          <span className="text-[11px] font-semibold px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 border border-indigo-100">
                            {subName}
                          </span>
                        </>
                      )}
                    </div>

                    {(member.responsibility || member.desc) && (
                      <p className="text-[11px] text-slate-500 line-clamp-1 max-w-xl">
                        {member.responsibility || member.desc}
                      </p>
                    )}

                    {member.phone && (
                      <div className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded mt-0.5">
                        <Lock className="w-2.5 h-2.5 text-amber-600" />
                        <span>{member.phone} (Private)</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-1.5 self-end lg:self-center shrink-0">
                  <button
                    type="button"
                    onClick={() => setPhotoCropMember(member)}
                    className="px-2.5 py-1.5 rounded-lg border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    title={isBn ? 'ছবি আপলোড / পরিবর্তন' : 'Upload or Crop Photo'}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{member.img ? (isBn ? 'ছবি বদল' : 'Photo') : isBn ? 'ছবি দিন' : 'Upload Photo'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleFeatured(member)}
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      member.isFeatured
                        ? 'border-amber-300 bg-amber-50 text-amber-600'
                        : 'border-slate-200 text-slate-400 hover:bg-slate-100'
                    }`}
                    title={member.isFeatured ? 'Featured on Homepage (click to unfeature)' : 'Feature on Homepage'}
                  >
                    <Star className={`w-3.5 h-3.5 ${member.isFeatured ? 'fill-amber-400' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleVisible(member)}
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      visible
                        ? 'border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                        : 'border-slate-200 text-slate-400 hover:bg-slate-100'
                    }`}
                    title={visible ? 'Publicly visible' : 'Hidden'}
                  >
                    {visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleMove(member.id, 'up')}
                    disabled={idx === 0}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                    title="Move Up"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMove(member.id, 'down')}
                    disabled={idx === filteredMembers.length - 1}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                    title="Move Down"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => handleOpenEditModal(member)}
                    className="px-2.5 py-1.5 rounded-lg border border-sky-200 text-[#0284C7] bg-sky-50 hover:bg-sky-100 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>{isBn ? 'সম্পাদনা' : 'Edit'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteMember(member.id, member.name)}
                    className="p-1.5 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                    title="Delete Member"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {filteredMembers.length === 0 && (
            <div className="p-12 text-center text-slate-500 space-y-2">
              <Filter className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold">
                {isBn ? 'ফিল্টার অনুযায়ী কোনো সদস্য পাওয়া যায়নি।' : 'No matching members found.'}
              </p>
              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="text-xs font-bold text-[#0284C7] hover:underline cursor-pointer"
                >
                  {isBn ? 'সব ফিল্টার মুছুন' : 'Reset Filters'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ADD COMMITTEE MEMBERS MODAL (Manual + Bulk CSV Import) */}
      {isAddModalOpen && (
        <AddCommitteeMembersModal
          language={language}
          committees={committees}
          subCommittees={subCommittees}
          existingMembers={members}
          initialCommitteeId={selectedParentManageId}
          onClose={() => setIsAddModalOpen(false)}
          onCompleted={(msg) => {
            setIsAddModalOpen(false);
            refreshFromStore();
            showToast(msg);
          }}
        />
      )}

      {/* INDIVIDUAL PHOTO CROP & UPLOAD MODAL */}
      {photoCropMember && (
        <CommitteePhotoCropModal
          member={photoCropMember}
          language={language}
          onClose={() => setPhotoCropMember(null)}
          onSaved={() => {
            setPhotoCropMember(null);
            refreshFromStore();
            showToast(isBn ? 'সদস্যের ছবি সংরক্ষিত হয়েছে!' : 'Member photo saved!');
          }}
        />
      )}

      {/* EDIT EXISTING MEMBER / MOVE COMMITTEE MODAL */}
      {editingMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4 my-8">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-xl bg-sky-100 text-[#0284C7]">
                  <Users className="w-4 h-4" />
                </span>
                <h3 className="font-extrabold text-slate-900 text-base">
                  {isBn ? 'সদস্যের তথ্য সম্পাদনা ও স্থানান্তর' : 'Edit & Move Committee Member'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitEditMember} className="space-y-3.5">
              {/* Committee & Sub-Committee Move Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-700">
                    {isBn ? 'মূল কমিটি' : 'Parent Committee'}
                  </label>
                  <select
                    value={editForm.committeeId || DEFAULT_PARENT_COMMITTEE_ID}
                    onChange={(e) =>
                      setEditForm({ ...editForm, committeeId: e.target.value, subCommitteeId: undefined })
                    }
                    className="w-full px-2.5 py-2 rounded-xl text-xs border border-slate-200 bg-white"
                  >
                    {committees.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-700">
                    {isBn ? 'সাব-কমিটি' : 'Sub-Committee'}
                  </label>
                  <select
                    value={editForm.subCommitteeId || ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, subCommitteeId: e.target.value || undefined })
                    }
                    className="w-full px-2.5 py-2 rounded-xl text-xs border border-slate-200 bg-white"
                  >
                    <option value="">Main Committee (None)</option>
                    {editFormSubOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Name (English) *</label>
                  <input
                    type="text"
                    required
                    value={editForm.name || ''}
                    onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Name (Bangla)</label>
                  <input
                    type="text"
                    value={editForm.nameBn || ''}
                    onChange={(e) => setEditForm({ ...editForm, nameBn: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Designation (English) *</label>
                  <input
                    type="text"
                    required
                    value={editForm.designation || editForm.role || ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, designation: e.target.value, role: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Designation (Bangla)</label>
                  <input
                    type="text"
                    value={editForm.roleBn || ''}
                    onChange={(e) => setEditForm({ ...editForm, roleBn: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Batch</label>
                  <input
                    type="text"
                    value={editForm.batch || ''}
                    onChange={(e) => setEditForm({ ...editForm, batch: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Year</label>
                  <input
                    type="text"
                    value={editForm.year || ''}
                    onChange={(e) => setEditForm({ ...editForm, year: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Phone (Private)</label>
                  <input
                    type="tel"
                    value={editForm.phone || ''}
                    onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-xl text-xs font-mono border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Order</label>
                  <input
                    type="number"
                    value={editForm.order || 1}
                    onChange={(e) => setEditForm({ ...editForm, order: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Responsibility / Desc (EN)</label>
                  <textarea
                    rows={2}
                    value={editForm.responsibility ?? editForm.desc ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, responsibility: e.target.value, desc: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Responsibility / Desc (BN)</label>
                  <textarea
                    rows={2}
                    value={editForm.responsibilityBn ?? editForm.descBn ?? ''}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        responsibilityBn: e.target.value,
                        descBn: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editForm.isFeatured === true}
                    onChange={(e) => setEditForm({ ...editForm, isFeatured: e.target.checked })}
                    className="rounded border-slate-300 text-[#0284C7]"
                  />
                  <span>Featured on Homepage Spotlight</span>
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editForm.isVisible !== false && editForm.isActive !== false}
                    onChange={(e) =>
                      setEditForm({ ...editForm, isVisible: e.target.checked, isActive: e.target.checked })
                    }
                    className="rounded border-slate-300 text-[#0284C7]"
                  />
                  <span>Publicly Visible</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingMember(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  {isBn ? 'বাতিল' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isBn ? 'সংরক্ষণ করুন' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PARENT COMMITTEE CREATE/EDIT MODAL */}
      {committeeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-extrabold text-slate-900 text-base">
                {committeeModal.mode === 'edit'
                  ? isBn
                    ? 'মূল কমিটি সম্পাদনা'
                    : 'Edit Parent Committee'
                  : isBn
                  ? 'নতুন মূল কমিটি'
                  : 'Create Parent Committee'}
              </h3>
              <button
                type="button"
                onClick={() => setCommitteeModal(null)}
                className="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitCommitteeModal} className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Name (English) *</label>
                <input
                  type="text"
                  required
                  value={comForm.name}
                  onChange={(e) => setComForm({ ...comForm, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Name (Bangla)</label>
                <input
                  type="text"
                  value={comForm.nameBn}
                  onChange={(e) => setComForm({ ...comForm, nameBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Description (English)</label>
                <textarea
                  rows={2}
                  value={comForm.description}
                  onChange={(e) => setComForm({ ...comForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={comForm.isVisible}
                  onChange={(e) => setComForm({ ...comForm, isVisible: e.target.checked })}
                  className="rounded border-slate-300 text-[#0284C7]"
                />
                <span>Visible on Homepage</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCommitteeModal(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-bold cursor-pointer"
                >
                  Save Committee
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* SUB-COMMITTEE CREATE/EDIT MODAL */}
      {subCommitteeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-extrabold text-slate-900 text-base">
                {subCommitteeModal.mode === 'edit' ? 'Edit Sub-Committee' : 'Create Sub-Committee'}
              </h3>
              <button
                type="button"
                onClick={() => setSubCommitteeModal(null)}
                className="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitSubModal} className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Sub-Committee Name (English) *</label>
                <input
                  type="text"
                  required
                  value={subForm.name}
                  onChange={(e) => setSubForm({ ...subForm, name: e.target.value })}
                  placeholder="e.g. Food & Catering Sub-Committee"
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Sub-Committee Name (Bangla)</label>
                <input
                  type="text"
                  value={subForm.nameBn}
                  onChange={(e) => setSubForm({ ...subForm, nameBn: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Description</label>
                <textarea
                  rows={2}
                  value={subForm.description}
                  onChange={(e) => setSubForm({ ...subForm, description: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={subForm.isVisible}
                  onChange={(e) => setSubForm({ ...subForm, isVisible: e.target.checked })}
                  className="rounded border-slate-300 text-[#0284C7]"
                />
                <span>Visible on Homepage</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSubCommitteeModal(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#0284C7] text-white text-xs font-bold cursor-pointer"
                >
                  Save Sub-Committee
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
