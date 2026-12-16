import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Users,
  FileSpreadsheet,
  UserPlus,
  Download,
  Upload,
  Plus,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Loader2,
  FolderTree,
  Trash2,
  Save,
  ShieldCheck,
} from 'lucide-react';
import {
  CommitteeMember,
  Language,
  OrganizingCommittee,
  OrganizingSubCommittee,
} from '../../types';
import {
  CommitteeService,
  DEFAULT_PARENT_COMMITTEE_ID,
} from '../../services/committeeService';
import {
  analyzeCommitteeCsvRows,
  CsvDuplicateAction,
  generateCommitteeCsvTemplate,
  parseCommitteeCsv,
  ParsedCommitteeCsvRow,
} from '../../utils/committeeCsv';
import { CommitteeMemberAvatar } from '../committee/CommitteeMemberAvatar';

interface AddCommitteeMembersModalProps {
  language: Language;
  committees: OrganizingCommittee[];
  subCommittees: OrganizingSubCommittee[];
  existingMembers: CommitteeMember[];
  initialCommitteeId?: string;
  initialSubCommitteeId?: string;
  onClose: () => void;
  onCompleted: (summaryMessage: string) => void;
}

export const AddCommitteeMembersModal: React.FC<AddCommitteeMembersModalProps> = ({
  language,
  committees,
  subCommittees,
  existingMembers,
  initialCommitteeId,
  initialSubCommitteeId,
  onClose,
  onCompleted,
}) => {
  const isBn = language === 'bn';
  const defaultComId =
    initialCommitteeId || committees[0]?.id || DEFAULT_PARENT_COMMITTEE_ID;

  const [selectedCommitteeId, setSelectedCommitteeId] = useState<string>(defaultComId);
  const [newCommitteeName, setNewCommitteeName] = useState('');
  const [newCommitteeNameBn, setNewCommitteeNameBn] = useState('');
  const [newCommitteeDesc, setNewCommitteeDesc] = useState('');
  const [newCommitteeVisible, setNewCommitteeVisible] = useState(true);

  const [entryMethod, setEntryMethod] = useState<'manual' | 'csv'>('manual');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorBanner, setErrorBanner] = useState('');

  // Manual Entry State
  const [manualSubId, setManualSubId] = useState<string>(initialSubCommitteeId || '');
  const [newManualSubName, setNewManualSubName] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualNameBn, setManualNameBn] = useState('');
  const [manualDesignation, setManualDesignation] = useState('');
  const [manualDesignationBn, setManualDesignationBn] = useState('');
  const [manualBatch, setManualBatch] = useState('');
  const [manualYear, setManualYear] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualResponsibility, setManualResponsibility] = useState('');
  const [manualResponsibilityBn, setManualResponsibilityBn] = useState('');
  const [manualImg, setManualImg] = useState('');
  const [manualIsFeatured, setManualIsFeatured] = useState(false);
  const [manualIsVisible, setManualIsVisible] = useState(true);
  const [isUploadingManualPhoto, setIsUploadingManualPhoto] = useState(false);
  const manualPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Bulk CSV State
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [csvFileName, setCsvFileName] = useState('');
  const [parsedRows, setParsedRows] = useState<ParsedCommitteeCsvRow[]>([]);
  const [duplicatePolicy, setDuplicatePolicy] = useState<'skip' | 'update'>('skip');
  const [rowActionOverrides, setRowActionOverrides] = useState<Map<number, CsvDuplicateAction>>(
    () => new Map()
  );
  const [confirmReady, setConfirmReady] = useState(false);
  const [importResult, setImportResult] = useState<{
    totalProcessed: number;
    insertedCount: number;
    updatedCount: number;
    skippedCount: number;
    createdSubCommitteesCount: number;
    createdSubCommittees: Array<{ id: string; name: string }>;
  } | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, isSubmitting]);

  const scopedSubCommittees = useMemo(() => {
    if (selectedCommitteeId === '__NEW__') return [];
    return subCommittees
      .filter((s) => s.committeeId === selectedCommitteeId)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [subCommittees, selectedCommitteeId]);

  const csvAnalysis = useMemo(() => {
    if (parsedRows.length === 0) return null;
    return analyzeCommitteeCsvRows(
      parsedRows,
      existingMembers,
      subCommittees,
      selectedCommitteeId,
      duplicatePolicy,
      rowActionOverrides
    );
  }, [
    parsedRows,
    existingMembers,
    subCommittees,
    selectedCommitteeId,
    duplicatePolicy,
    rowActionOverrides,
  ]);

  const handleDownloadTemplate = () => {
    const csv = generateCommitteeCsvTemplate();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'plscf-2027-committee-members-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorBanner('');
    setImportResult(null);
    setConfirmReady(false);
    setCsvFileName(file.name);

    try {
      const text = await file.text();
      const parsed = parseCommitteeCsv(text);
      if (parsed.headerError) {
        setErrorBanner(parsed.headerError);
        setParsedRows([]);
        return;
      }
      if (parsed.rows.length === 0) {
        setErrorBanner(
          isBn ? 'CSV ফাইলে কোনো সদস্যের তথ্য পাওয়া যায়নি।' : 'No member rows found inside the uploaded CSV file.'
        );
        setParsedRows([]);
        return;
      }
      setParsedRows(parsed.rows);
      setRowActionOverrides(new Map());
    } catch (err: any) {
      setErrorBanner(err?.message || 'Failed to read CSV file.');
    }
  };

  const handleEditCsvCell = (
    rowIndex: number,
    field: keyof ParsedCommitteeCsvRow,
    value: string
  ) => {
    setParsedRows((prev) =>
      prev.map((r) => (r.rowIndex === rowIndex ? { ...r, [field]: value } : r))
    );
    setConfirmReady(false);
  };

  const handleRemoveCsvRow = (rowIndex: number) => {
    setParsedRows((prev) => prev.filter((r) => r.rowIndex !== rowIndex));
    setConfirmReady(false);
  };

  const handleChangeRowAction = (rowIndex: number, action: CsvDuplicateAction) => {
    setRowActionOverrides((prev) => {
      const next = new Map(prev);
      next.set(rowIndex, action);
      return next;
    });
  };

  const handleManualPhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsUploadingManualPhoto(true);
    setErrorBanner('');
    try {
      const res = await CommitteeService.uploadMemberPhoto(file, manualName || `member-${Date.now()}`);
      if (res.success && res.publicUrl) {
        setManualImg(res.publicUrl);
      } else {
        setErrorBanner(res.error || 'Failed to upload photo.');
      }
    } catch (err: any) {
      setErrorBanner(err?.message || 'Photo upload failed.');
    } finally {
      setIsUploadingManualPhoto(false);
    }
  };

  const resolveOrCreateSelectedParentCommittee = async (): Promise<string | null> => {
    if (selectedCommitteeId !== '__NEW__') {
      return selectedCommitteeId;
    }
    if (!newCommitteeName.trim()) {
      setErrorBanner(
        isBn ? 'অনুগ্রহ করে নতুন কমিটির নাম লিখুন।' : 'Please enter the new parent committee name.'
      );
      return null;
    }
    const created = await CommitteeService.saveCommittee({
      name: newCommitteeName.trim(),
      nameBn: newCommitteeNameBn.trim() || undefined,
      description: newCommitteeDesc.trim(),
      isVisible: newCommitteeVisible,
      isActive: true,
    });
    if (!created.success || !created.data) {
      setErrorBanner(created.error || 'Failed to create parent committee.');
      return null;
    }
    return created.data.id;
  };

  const handleSaveManualMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner('');
    if (!manualName.trim() || !manualDesignation.trim()) {
      setErrorBanner(
        isBn ? 'সদস্যের নাম ও পদবি অবশ্যই পূরণ করুন।' : 'Member Full Name and Designation are required.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const targetCommitteeId = await resolveOrCreateSelectedParentCommittee();
      if (!targetCommitteeId) {
        setIsSubmitting(false);
        return;
      }

      let resolvedSubId: string | undefined = manualSubId || undefined;
      if (manualSubId === '__NEW__') {
        if (!newManualSubName.trim()) {
          setErrorBanner(
            isBn ? 'নতুন সাব-কমিটির নাম লিখুন।' : 'Please enter the new sub-committee name.'
          );
          setIsSubmitting(false);
          return;
        }
        const subRes = await CommitteeService.findOrCreateSubCommittee(
          targetCommitteeId,
          newManualSubName.trim()
        );
        if (!subRes.success || !subRes.data) {
          setErrorBanner(subRes.error || 'Failed to create sub-committee.');
          setIsSubmitting(false);
          return;
        }
        resolvedSubId = subRes.data.id;
      }

      const maxOrder = existingMembers.reduce((max, m) => Math.max(max, m.order || 0), 0);
      const saveRes = await CommitteeService.saveMemberAsync({
        committeeId: targetCommitteeId,
        subCommitteeId: resolvedSubId,
        name: manualName.trim(),
        nameBn: manualNameBn.trim() || undefined,
        role: manualDesignation.trim(),
        roleBn: manualDesignationBn.trim() || undefined,
        designation: manualDesignation.trim(),
        batch: manualBatch.trim() || undefined,
        year: manualYear.trim() || undefined,
        phone: manualPhone.trim() || undefined,
        desc: manualResponsibility.trim(),
        descBn: manualResponsibilityBn.trim() || undefined,
        responsibility: manualResponsibility.trim(),
        responsibilityBn: manualResponsibilityBn.trim() || undefined,
        img: manualImg.trim(),
        isFeatured: manualIsFeatured,
        isVisible: manualIsVisible,
        isActive: true,
        order: maxOrder + 1,
      });

      if (!saveRes.success) {
        setErrorBanner(saveRes.error || 'Failed to save member to Supabase database.');
        setIsSubmitting(false);
        return;
      }

      onCompleted(
        isBn
          ? `সদস্য "${manualName.trim()}" সফলভাবে সংরক্ষিত হয়েছে।`
          : `Member "${manualName.trim()}" added successfully.`
      );
    } catch (err: any) {
      setErrorBanner(err?.message || 'Unexpected error adding member.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmCsvImport = async () => {
    setErrorBanner('');
    if (!csvAnalysis || csvAnalysis.totalRows === 0) return;

    if (selectedCommitteeId === '__NEW__' && !newCommitteeName.trim()) {
      setErrorBanner(
        isBn ? 'অনুগ্রহ করে নতুন কমিটির নাম লিখুন।' : 'Please enter the new parent committee name.'
      );
      return;
    }

    if (csvAnalysis.errorCount > 0) {
      setErrorBanner(
        isBn
          ? 'প্রিভিউ তালিকায় কিছু ত্রুটি রয়েছে। আমদানি করার আগে লাল চিহ্নিত ঘরগুলো ঠিক করুন বা বাদ দিন।'
          : 'Please fix or remove rows marked with validation errors before confirming import.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const payloadRows = csvAnalysis.rows.map((r) => ({
        full_name: r.full_name,
        batch: r.batch,
        year: r.year,
        phone_number: r.phone_number,
        sub_committee: r.sub_committee,
        designation: r.designation,
        responsibility: r.responsibility,
        action: r.action,
      }));

      const res = await CommitteeService.bulkImportCsvMembers({
        committeeId: selectedCommitteeId,
        newCommittee:
          selectedCommitteeId === '__NEW__'
            ? {
                name: newCommitteeName.trim(),
                nameBn: newCommitteeNameBn.trim() || undefined,
                description: newCommitteeDesc.trim(),
                isVisible: newCommitteeVisible,
              }
            : null,
        rows: payloadRows,
        duplicateMode: duplicatePolicy,
      });

      if (!res.success) {
        setErrorBanner(
          res.error ||
            (isBn
              ? 'ডাটাবেজে আমদানি ব্যর্থ হয়েছে এবং সম্পূর্ণ অপারেশন রোলব্যাক করা হয়েছে।'
              : 'Database import failed and was cleanly rolled back without partial records.')
        );
        setIsSubmitting(false);
        return;
      }

      setImportResult({
        totalProcessed: res.totalProcessed || 0,
        insertedCount: res.insertedCount || 0,
        updatedCount: res.updatedCount || 0,
        skippedCount: res.skippedCount || 0,
        createdSubCommitteesCount: res.createdSubCommitteesCount || 0,
        createdSubCommittees: res.createdSubCommittees || [],
      });
      setConfirmReady(false);
    } catch (err: any) {
      setErrorBanner(err?.message || 'Unexpected error during CSV import.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/65 backdrop-blur-xs overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) onClose();
      }}
    >
      <div className="bg-white rounded-3xl max-w-5xl w-full shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden my-auto">
        {/* Modal Header */}
        <div className="px-5 py-4 sm:px-6 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-3 min-w-0">
            <span className="p-2.5 rounded-2xl bg-sky-100 text-[#0284C7] shrink-0">
              <Users className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-900 text-base sm:text-lg truncate">
                {isBn ? 'কমিটি সদস্য যুক্ত করুন' : 'Add Committee Members'}
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-500 truncate">
                {isBn
                  ? 'একক ফর্ম অথবা CSV ফাইলের মাধ্যমে একসাথে একাধিক সদস্য ও সাব-কমিটি তৈরি করুন'
                  : 'Add individual members manually or bulk import CSV with automatic sub-committee creation'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {errorBanner && (
            <div className="flex items-start gap-2 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 px-4 py-3 rounded-2xl">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorBanner}</span>
            </div>
          )}

          {/* Post-Import Atomic Summary Banner */}
          {importResult && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-5 space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 font-extrabold text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>
                  {isBn
                    ? 'CSV আমদানি সফলভাবে Supabase ডাটাবেজে সম্পন্ন হয়েছে!'
                    : 'Bulk CSV Import Completed Atomically!'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-white rounded-xl p-3 border border-emerald-200/80">
                  <span className="text-slate-500 block text-[11px]">New Added</span>
                  <strong className="text-lg text-emerald-700 font-extrabold">{importResult.insertedCount}</strong>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-200/80">
                  <span className="text-slate-500 block text-[11px]">Duplicates Updated</span>
                  <strong className="text-lg text-sky-700 font-extrabold">{importResult.updatedCount}</strong>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-200/80">
                  <span className="text-slate-500 block text-[11px]">Skipped</span>
                  <strong className="text-lg text-slate-700 font-extrabold">{importResult.skippedCount}</strong>
                </div>
                <div className="bg-white rounded-xl p-3 border border-emerald-200/80">
                  <span className="text-slate-500 block text-[11px]">Sub-Committees Created</span>
                  <strong className="text-lg text-indigo-700 font-extrabold">{importResult.createdSubCommitteesCount}</strong>
                </div>
              </div>
              {importResult.createdSubCommittees.length > 0 && (
                <div className="text-xs text-emerald-800">
                  <span className="font-bold">Auto-Created Sub-Committees: </span>
                  {importResult.createdSubCommittees.map((s) => s.name).join(', ')}
                </div>
              )}
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onCompleted(
                      isBn
                        ? `সফলভাবে ${importResult.insertedCount} জন নতুন এবং ${importResult.updatedCount} জন আপডেট করা হয়েছে।`
                        : `Imported ${importResult.insertedCount} added, ${importResult.updatedCount} updated, ${importResult.createdSubCommitteesCount} sub-committees created.`
                    )
                  }
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  {isBn ? 'সম্পন্ন ও তালিকা দেখুন' : 'Done & View Roster'}
                </button>
              </div>
            </div>
          )}

          {!importResult && (
            <>
              {/* Step 1: Select Parent Committee */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                    <FolderTree className="w-4 h-4 text-[#0284C7]" />
                    <span>{isBn ? '১. মূল কমিটি নির্বাচন করুন *' : '1. Select Parent Committee *'}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedCommitteeId(
                        selectedCommitteeId === '__NEW__' ? defaultComId : '__NEW__'
                      )
                    }
                    className="text-xs font-bold text-[#0284C7] hover:underline inline-flex items-center gap-1 cursor-pointer self-start"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {selectedCommitteeId === '__NEW__'
                        ? isBn
                          ? 'বিদ্যমান কমিটি বেছে নিন'
                          : 'Choose Existing Committee'
                        : isBn
                        ? 'নতুন কমিটি তৈরি করুন'
                        : 'Create New Committee'}
                    </span>
                  </button>
                </div>

                {selectedCommitteeId !== '__NEW__' ? (
                  <select
                    value={selectedCommitteeId}
                    onChange={(e) => {
                      setSelectedCommitteeId(e.target.value);
                      setManualSubId('');
                      setConfirmReady(false);
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200 bg-white focus:ring-2 focus:ring-[#0284C7]/25 focus:outline-hidden"
                  >
                    {committees.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.nameBn ? ` (${c.nameBn})` : ''}
                        {!c.isVisible ? ' [Hidden]' : ''}
                      </option>
                    ))}
                    <option value="__NEW__">+ Create a New Parent Committee...</option>
                  </select>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-white p-3.5 rounded-xl border border-sky-200">
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-700">
                        {isBn ? 'নতুন কমিটির নাম (ইংরেজি) *' : 'New Committee Name (English) *'}
                      </label>
                      <input
                        type="text"
                        value={newCommitteeName}
                        onChange={(e) => setNewCommitteeName(e.target.value)}
                        placeholder="e.g. Cultural & Souvenir Committee"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-700">
                        {isBn ? 'নতুন কমিটির নাম (বাংলা)' : 'New Committee Name (Bangla)'}
                      </label>
                      <input
                        type="text"
                        value={newCommitteeNameBn}
                        onChange={(e) => setNewCommitteeNameBn(e.target.value)}
                        placeholder="সাংস্কৃতিক ও স্মরণিকা উপ-পরিষদ"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label className="text-[11px] font-bold text-slate-700">
                        {isBn ? 'সংক্ষিপ্ত বিবরণ' : 'Short Description'}
                      </label>
                      <input
                        type="text"
                        value={newCommitteeDesc}
                        onChange={(e) => setNewCommitteeDesc(e.target.value)}
                        placeholder="Committee purpose or mandate..."
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                    <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newCommitteeVisible}
                        onChange={(e) => setNewCommitteeVisible(e.target.checked)}
                        className="rounded border-slate-300 text-[#0284C7]"
                      />
                      <span>{isBn ? 'হোম পেজে দৃশ্যমান রাখুন' : 'Visible on public website'}</span>
                    </label>
                  </div>
                )}
              </div>

              {/* Step 2: Entry Method Selector */}
              <div className="space-y-2">
                <label className="text-xs font-extrabold text-slate-800 block">
                  {isBn ? '২. সদস্য যোগ করার মাধ্যম নির্বাচন করুন' : '2. Choose Entry Method'}
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEntryMethod('manual');
                      setErrorBanner('');
                    }}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      entryMethod === 'manual'
                        ? 'border-[#0284C7] bg-sky-50/80 ring-2 ring-sky-200 text-slate-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                    }`}
                  >
                    <span
                      className={`p-2 rounded-xl shrink-0 ${
                        entryMethod === 'manual' ? 'bg-[#0284C7] text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <UserPlus className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-extrabold truncate">
                        {isBn ? 'ম্যানুয়াল এন্ট্রি' : 'Manual Entry'}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {isBn ? 'একজন করে সদস্য যোগ করুন' : 'Single member form'}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEntryMethod('csv');
                      setErrorBanner('');
                    }}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                      entryMethod === 'csv'
                        ? 'border-[#0284C7] bg-sky-50/80 ring-2 ring-sky-200 text-slate-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                    }`}
                  >
                    <span
                      className={`p-2 rounded-xl shrink-0 ${
                        entryMethod === 'csv' ? 'bg-[#0284C7] text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-extrabold truncate">
                        {isBn ? 'বাল্ক CSV আমদানি' : 'Bulk CSV Import'}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {isBn ? 'অটো সাব-কমিটিসহ একাধিক সদস্য' : 'Import many + auto sub-committees'}
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              {/* ENTRY METHOD A: MANUAL ENTRY */}
              {entryMethod === 'manual' && (
                <form onSubmit={handleSaveManualMember} className="space-y-4 border-t border-slate-100 pt-4">
                  {/* Optional Sub-Committee Assignment */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'সাব-কমিটি (ঐচ্ছিক)' : 'Sub-Committee (Optional)'}
                      </label>
                      <select
                        value={manualSubId}
                        onChange={(e) => setManualSubId(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      >
                        <option value="">
                          {isBn ? 'মূল কমিটি (কোনো সাব-কমিটি নয়)' : 'Main Committee (No Sub-Committee)'}
                        </option>
                        {scopedSubCommittees.map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                        <option value="__NEW__">+ Create New Sub-Committee...</option>
                      </select>
                    </div>

                    {manualSubId === '__NEW__' && (
                      <div className="space-y-1">
                        <label className="text-xs font-bold text-slate-700">
                          {isBn ? 'নতুন সাব-কমিটির নাম *' : 'New Sub-Committee Name *'}
                        </label>
                        <input
                          type="text"
                          value={newManualSubName}
                          onChange={(e) => setNewManualSubName(e.target.value)}
                          placeholder="e.g. Food & Refreshment"
                          className="w-full px-3 py-2 rounded-xl text-xs border border-sky-200 bg-sky-50/40 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                        />
                      </div>
                    )}
                  </div>

                  {/* Photo (optional) */}
                  <div className="flex flex-wrap items-center gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200/80">
                    <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-[#0284C7] shrink-0 bg-white">
                      <CommitteeMemberAvatar src={manualImg} name={manualName || 'Member'} />
                    </div>
                    <div className="flex-1 min-w-[200px] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700">
                          {isBn ? 'ছবি (ঐচ্ছিক - না দিলে ডিফল্ট অ্যাভাটার)' : 'Member Photo (Optional — defaults to avatar)'}
                        </span>
                        <button
                          type="button"
                          disabled={isUploadingManualPhoto}
                          onClick={() => manualPhotoInputRef.current?.click()}
                          className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {isUploadingManualPhoto ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Upload className="w-3 h-3" />
                          )}
                          <span>{isBn ? 'ছবি আপলোড' : 'Upload Photo'}</span>
                        </button>
                        <input
                          ref={manualPhotoInputRef}
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={handleManualPhotoUpload}
                          className="hidden"
                        />
                      </div>
                      <input
                        type="url"
                        value={manualImg}
                        onChange={(e) => setManualImg(e.target.value)}
                        placeholder={isBn ? 'অথবা ছবির URL দিন (ঐচ্ছিক)' : 'Or paste image URL (optional)'}
                        className="w-full px-3 py-1.5 rounded-lg text-xs border border-slate-200 bg-white focus:outline-hidden"
                      />
                    </div>
                  </div>

                  {/* Names & Designations */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'পূর্ণ নাম (ইংরেজি) *' : 'Full Name (English) *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="Md. Tariqul Islam"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'পূর্ণ নাম (বাংলা)' : 'Full Name (Bangla)'}
                      </label>
                      <input
                        type="text"
                        value={manualNameBn}
                        onChange={(e) => setManualNameBn(e.target.value)}
                        placeholder="মোঃ তারিকুল ইসলাম"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'পদবি (ইংরেজি) *' : 'Designation (English) *'}
                      </label>
                      <input
                        type="text"
                        required
                        value={manualDesignation}
                        onChange={(e) => setManualDesignation(e.target.value)}
                        placeholder="Sub-Committee Convenor"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'পদবি (বাংলা)' : 'Designation (Bangla)'}
                      </label>
                      <input
                        type="text"
                        value={manualDesignationBn}
                        onChange={(e) => setManualDesignationBn(e.target.value)}
                        placeholder="উপ-পরিষদ আহ্বায়ক"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-[#0284C7]/20"
                      />
                    </div>
                  </div>

                  {/* Batch, Year, Private Phone */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'ব্যাচ / বিভাগ' : 'Batch'}
                      </label>
                      <input
                        type="text"
                        value={manualBatch}
                        onChange={(e) => setManualBatch(e.target.value)}
                        placeholder="SSC 2005"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'সাল (Year)' : 'Year'}
                      </label>
                      <input
                        type="text"
                        value={manualYear}
                        onChange={(e) => setManualYear(e.target.value)}
                        placeholder="2005"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                        <span>{isBn ? 'মোবাইল নম্বর' : 'Phone Number'}</span>
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                          Private
                        </span>
                      </label>
                      <input
                        type="tel"
                        value={manualPhone}
                        onChange={(e) => setManualPhone(e.target.value)}
                        placeholder="01711000001"
                        className="w-full px-3 py-2 rounded-xl text-xs font-mono border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden"
                      />
                    </div>
                  </div>

                  {/* Responsibilities */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'দায়িত্ব / বিবরণ (ইংরেজি)' : 'Assigned Responsibility (English)'}
                      </label>
                      <textarea
                        rows={2}
                        value={manualResponsibility}
                        onChange={(e) => setManualResponsibility(e.target.value)}
                        placeholder="Coordinate catering vendors and meal schedules"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-bold text-slate-700">
                        {isBn ? 'দায়িত্ব / বিবরণ (বাংলা)' : 'Assigned Responsibility (Bangla)'}
                      </label>
                      <textarea
                        rows={2}
                        value={manualResponsibilityBn}
                        onChange={(e) => setManualResponsibilityBn(e.target.value)}
                        placeholder="খাবার ও আপ্যায়ন ব্যবস্থা তদারকি"
                        className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 bg-slate-50 focus:bg-white focus:outline-hidden"
                      />
                    </div>
                  </div>

                  {/* Flags */}
                  <div className="flex flex-wrap items-center gap-4 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={manualIsFeatured}
                        onChange={(e) => setManualIsFeatured(e.target.checked)}
                        className="rounded border-slate-300 text-[#0284C7]"
                      />
                      <span>
                        {isBn ? 'হোম পেজের প্রধান স্পটলাইটে প্রদর্শন করুন' : 'Feature in Homepage Main Spotlight'}
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={manualIsVisible}
                        onChange={(e) => setManualIsVisible(e.target.checked)}
                        className="rounded border-slate-300 text-[#0284C7]"
                      />
                      <span>{isBn ? 'পাবলিক সাইটে দৃশ্যমান' : 'Visible to Public'}</span>
                    </label>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={onClose}
                      className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      {isBn ? 'বাতিল' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="px-5 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      <span>{isBn ? 'সদস্য সংরক্ষণ করুন' : 'Save Member'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* ENTRY METHOD B: BULK CSV IMPORT */}
              {entryMethod === 'csv' && (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  {/* Template Download + Upload Area */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-4 rounded-2xl border border-sky-200/80 bg-sky-50/50 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-slate-900">
                          {isBn ? 'CSV টেমপ্লেট ডাউনলোড' : 'Step A: Download CSV Template'}
                        </span>
                        <span className="text-[10px] font-mono bg-white px-2 py-0.5 rounded-md border border-sky-200 text-[#0284C7]">
                          UTF-8
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 leading-relaxed">
                        {isBn
                          ? 'বাংলা ও ইংরেজি সাপোর্টেড। শুরুর ০ সহ ফোন নম্বর টেক্সট হিসেবে সংরক্ষিত থাকে।'
                          : 'Supports Bangla & English (UTF-8) and keeps leading zeros in phone numbers intact.'}
                      </p>
                      <button
                        type="button"
                        onClick={handleDownloadTemplate}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-xs font-bold shadow-2xs cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isBn ? 'CSV টেমপ্লেট ডাউনলোড করুন' : 'Download CSV Template'}</span>
                      </button>
                    </div>

                    <div className="p-4 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/60 flex flex-col justify-between gap-2.5">
                      <div className="space-y-1">
                        <span className="text-xs font-extrabold text-slate-900 block">
                          {isBn ? 'CSV ফাইল আপলোড করুন' : 'Step B: Upload Filled CSV File'}
                        </span>
                        <p className="text-[11px] text-slate-500">
                          Columns: <code className="text-[10px] bg-white px-1 rounded">full_name,batch,year,phone_number,sub_committee,designation,responsibility</code>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => csvInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs font-bold shadow-xs cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{csvFileName ? (isBn ? 'অন্য ফাইল বাছাই করুন' : 'Choose Another CSV') : (isBn ? 'CSV ফাইল বাছাই করুন' : 'Select CSV File')}</span>
                        </button>
                        {csvFileName && (
                          <span className="text-xs font-semibold text-slate-700 truncate max-w-[180px]">
                            {csvFileName}
                          </span>
                        )}
                      </div>
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleCsvFileUpload}
                        className="hidden"
                      />
                    </div>
                  </div>

                  {/* Analysis & Editable Preview */}
                  {csvAnalysis && (
                    <div className="space-y-4">
                      {/* Stats Cards */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                          <span className="text-[11px] text-slate-500 block font-semibold">Total Rows</span>
                          <strong className="text-lg font-extrabold text-slate-900">{csvAnalysis.totalRows}</strong>
                        </div>
                        <div className="p-3 rounded-2xl bg-emerald-50/70 border border-emerald-200">
                          <span className="text-[11px] text-emerald-700 block font-semibold">Valid Records</span>
                          <strong className="text-lg font-extrabold text-emerald-700">{csvAnalysis.validCount}</strong>
                        </div>
                        <div className="p-3 rounded-2xl bg-amber-50/70 border border-amber-200">
                          <span className="text-[11px] text-amber-800 block font-semibold">Duplicates Detected</span>
                          <strong className="text-lg font-extrabold text-amber-700">{csvAnalysis.duplicateCount}</strong>
                        </div>
                        <div className="p-3 rounded-2xl bg-rose-50/70 border border-rose-200">
                          <span className="text-[11px] text-rose-700 block font-semibold">Errors</span>
                          <strong className="text-lg font-extrabold text-rose-700">{csvAnalysis.errorCount}</strong>
                        </div>
                      </div>

                      {/* Sub-Committee Auto-Creation Notice */}
                      {(csvAnalysis.newSubCommittees.length > 0 ||
                        csvAnalysis.existingSubCommitteesMatched.length > 0) && (
                        <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3.5 text-xs space-y-1.5">
                          {csvAnalysis.newSubCommittees.length > 0 && (
                            <div className="text-indigo-900">
                              <strong className="font-extrabold">
                                {isBn
                                  ? `স্বয়ংক্রিয়ভাবে নতুন ${csvAnalysis.newSubCommittees.length}টি সাব-কমিটি তৈরি হবে: `
                                  : `Will auto-create ${csvAnalysis.newSubCommittees.length} missing sub-committee(s): `}
                              </strong>
                              <span>{csvAnalysis.newSubCommittees.join(', ')}</span>
                            </div>
                          )}
                          {csvAnalysis.existingSubCommitteesMatched.length > 0 && (
                            <div className="text-slate-700">
                              <strong className="font-bold">
                                {isBn ? 'বিদ্যমান সাব-কমিটি পুনঃব্যবহার হবে: ' : 'Reusing existing sub-committee(s): '}
                              </strong>
                              <span>{csvAnalysis.existingSubCommitteesMatched.join(', ')}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Duplicate Handling Controls */}
                      {csvAnalysis.duplicateCount > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl border border-amber-200 bg-amber-50/70 text-xs">
                          <div className="flex items-center gap-2 text-amber-900 font-semibold">
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <span>
                              {isBn
                                ? `${csvAnalysis.duplicateCount}টি সম্ভাব্য ডুপ্লিকেট পাওয়া গেছে। সবগুলোর জন্য কী করবেন?`
                                : `${csvAnalysis.duplicateCount} duplicate member(s) detected. Default action:`}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setDuplicatePolicy('skip');
                                setRowActionOverrides(new Map());
                              }}
                              className={`px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${
                                duplicatePolicy === 'skip'
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-700 border-slate-200'
                              }`}
                            >
                              {isBn ? 'ডুপ্লিকেট বাদ দিন (Skip)' : 'Skip Duplicates'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDuplicatePolicy('update');
                                setRowActionOverrides(new Map());
                              }}
                              className={`px-3 py-1.5 rounded-xl font-bold border cursor-pointer ${
                                duplicatePolicy === 'update'
                                  ? 'bg-[#0284C7] text-white border-[#0284C7]'
                                  : 'bg-white text-slate-700 border-slate-200'
                              }`}
                            >
                              {isBn ? 'তথ্য আপডেট করুন (Update)' : 'Update Existing'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Editable Preview Table */}
                      <div className="rounded-2xl border border-slate-200 overflow-hidden">
                        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-700">
                          <span>
                            {isBn
                              ? 'আমদানির পূর্বে প্রিভিউ (যেকোনো ঘর সরাসরি সম্পাদনা করুন)'
                              : 'Editable Pre-Import Preview (edit any cell directly before confirming)'}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {isBn ? 'ফোন নম্বর পাবলিকলি লুকানো থাকবে' : 'Phone numbers stay private'}
                          </span>
                        </div>

                        <div className="overflow-x-auto max-h-72 overflow-y-auto">
                          <table className="w-full text-left text-xs border-collapse min-w-[760px]">
                            <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10 border-b border-slate-200">
                              <tr>
                                <th className="p-2.5 font-bold">#</th>
                                <th className="p-2.5 font-bold">Full Name *</th>
                                <th className="p-2.5 font-bold">Sub-Committee</th>
                                <th className="p-2.5 font-bold">Designation *</th>
                                <th className="p-2.5 font-bold">Batch / Year</th>
                                <th className="p-2.5 font-bold">Phone (Text)</th>
                                <th className="p-2.5 font-bold">Responsibility</th>
                                <th className="p-2.5 font-bold">Status / Action</th>
                                <th className="p-2.5"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {csvAnalysis.rows.map((row) => (
                                <tr
                                  key={row.rowIndex}
                                  className={
                                    !row.isValid
                                      ? 'bg-rose-50/70'
                                      : row.isDuplicate
                                      ? 'bg-amber-50/50'
                                      : 'bg-white'
                                  }
                                >
                                  <td className="p-2 text-slate-400 font-mono">{row.rowIndex}</td>
                                  <td className="p-2">
                                    <input
                                      type="text"
                                      value={row.full_name}
                                      onChange={(e) =>
                                        handleEditCsvCell(row.rowIndex, 'full_name', e.target.value)
                                      }
                                      className={`w-full px-2 py-1 rounded border text-xs bg-white ${
                                        !row.full_name ? 'border-rose-400' : 'border-slate-200'
                                      }`}
                                    />
                                  </td>
                                  <td className="p-2">
                                    <div className="space-y-1">
                                      <input
                                        type="text"
                                        value={row.sub_committee}
                                        onChange={(e) =>
                                          handleEditCsvCell(row.rowIndex, 'sub_committee', e.target.value)
                                        }
                                        placeholder="Main Committee"
                                        className="w-full px-2 py-1 rounded border border-slate-200 text-xs bg-white"
                                      />
                                      {row.subCommitteeStatus === 'new' && (
                                        <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                                          Auto-Create
                                        </span>
                                      )}
                                      {row.subCommitteeStatus === 'existing' && (
                                        <span className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-[#0284C7]">
                                          Existing
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="text"
                                      value={row.designation}
                                      onChange={(e) =>
                                        handleEditCsvCell(row.rowIndex, 'designation', e.target.value)
                                      }
                                      className={`w-full px-2 py-1 rounded border text-xs bg-white ${
                                        !row.designation ? 'border-rose-400' : 'border-slate-200'
                                      }`}
                                    />
                                  </td>
                                  <td className="p-2">
                                    <div className="flex gap-1">
                                      <input
                                        type="text"
                                        value={row.batch}
                                        onChange={(e) =>
                                          handleEditCsvCell(row.rowIndex, 'batch', e.target.value)
                                        }
                                        placeholder="Batch"
                                        className="w-20 px-1.5 py-1 rounded border border-slate-200 text-xs bg-white"
                                      />
                                      <input
                                        type="text"
                                        value={row.year}
                                        onChange={(e) =>
                                          handleEditCsvCell(row.rowIndex, 'year', e.target.value)
                                        }
                                        placeholder="Year"
                                        className="w-14 px-1.5 py-1 rounded border border-slate-200 text-xs bg-white"
                                      />
                                    </div>
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="text"
                                      value={row.phone_number}
                                      onChange={(e) =>
                                        handleEditCsvCell(row.rowIndex, 'phone_number', e.target.value)
                                      }
                                      placeholder="017..."
                                      className="w-28 px-2 py-1 rounded border border-slate-200 font-mono text-xs bg-white"
                                    />
                                  </td>
                                  <td className="p-2">
                                    <input
                                      type="text"
                                      value={row.responsibility}
                                      onChange={(e) =>
                                        handleEditCsvCell(row.rowIndex, 'responsibility', e.target.value)
                                      }
                                      className="w-36 px-2 py-1 rounded border border-slate-200 text-xs bg-white"
                                    />
                                  </td>
                                  <td className="p-2">
                                    {!row.isValid ? (
                                      <span className="text-[10px] font-bold text-rose-700 block">
                                        {row.errors.join('; ')}
                                      </span>
                                    ) : row.isDuplicate ? (
                                      <div className="space-y-1">
                                        <span className="text-[10px] font-bold text-amber-800 block">
                                          Duplicate
                                        </span>
                                        <select
                                          value={row.action}
                                          onChange={(e) =>
                                            handleChangeRowAction(
                                              row.rowIndex,
                                              e.target.value as CsvDuplicateAction
                                            )
                                          }
                                          className="px-1.5 py-0.5 rounded border border-amber-300 bg-white text-[11px] font-bold"
                                        >
                                          <option value="skip">Skip</option>
                                          <option value="update">Update</option>
                                        </select>
                                      </div>
                                    ) : (
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                                        Ready
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveCsvRow(row.rowIndex)}
                                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                      title="Remove row from import"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Atomic Confirmation Footer */}
                      <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <label className="inline-flex items-start gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={confirmReady}
                            onChange={(e) => setConfirmReady(e.target.checked)}
                            disabled={csvAnalysis.errorCount > 0}
                            className="mt-0.5 rounded border-slate-300 text-[#0284C7]"
                          />
                          <span>
                            {isBn
                              ? `আমি ${csvAnalysis.totalRows}টি সারি যাচাই করেছি ও Supabase ডাটাবেজে একক ট্রানজেকশনে আমদানি করতে সম্মত।`
                              : `I have reviewed all ${csvAnalysis.totalRows} row(s) and confirm atomic database import (no partial writes on failure).`}
                          </span>
                        </label>

                        <div className="flex items-center gap-2 shrink-0 justify-end">
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={onClose}
                            className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer"
                          >
                            {isBn ? 'বাতিল' : 'Cancel'}
                          </button>
                          <button
                            type="button"
                            disabled={isSubmitting || !confirmReady || csvAnalysis.errorCount > 0}
                            onClick={handleConfirmCsvImport}
                            className="px-5 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {isSubmitting ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <ShieldCheck className="w-4 h-4" />
                            )}
                            <span>
                              {isSubmitting
                                ? isBn
                                  ? 'আমদানি হচ্ছে...'
                                  : 'Importing Atomically...'
                                : isBn
                                ? 'নিশ্চিত করে আমদানি করুন'
                                : 'Confirm & Import'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
