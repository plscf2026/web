import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileText,
  GitCompare,
  Image as ImageIcon,
  MessageSquareWarning,
  RotateCcw,
  Save,
  Sparkles,
  Star,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  SouvenirAttachment,
  SouvenirCategory,
  SouvenirContributorType,
  SouvenirMediaPolicy,
  SouvenirPageModel,
  SouvenirRevision,
  SouvenirSubmission,
} from '../../../types/souvenir';
import { SouvenirService } from '../../../services/souvenirService';
import {
  formatBytes,
  formatDhakaDateTime,
  resolvePlayableAudioUrl,
  sanitizeSouvenirHtml,
  validateAndCompressAudio,
  validateAndCompressImage,
  validateDocumentFile,
} from '../../../utils/souvenirMedia';
import { SouvenirRichEditor } from '../../souvenir/SouvenirRichEditor';

const SignedAudioPlayer: React.FC<{ signedUrl: string }> = ({ signedUrl }) => {
  const [playableUrl, setPlayableUrl] = useState<string>('');
  useEffect(() => {
    let active = true;
    let cleanup: () => void = () => undefined;
    void resolvePlayableAudioUrl(signedUrl).then(({ url, revoke }) => {
      if (!active) {
        revoke();
        return;
      }
      cleanup = revoke;
      setPlayableUrl(url);
    });
    return () => {
      active = false;
      cleanup();
    };
  }, [signedUrl]);
  return playableUrl ? <audio controls src={playableUrl} className="w-full" /> : null;
};

interface SouvenirSubmissionModalProps {
  submissionId: string | null;
  categories: SouvenirCategory[];
  pages: SouvenirPageModel[];
  mediaPolicy: SouvenirMediaPolicy;
  adminName: string;
  uiLang: 'bn' | 'en';
  simpleMode: boolean;
  onClose: () => void;
  onChanged: (bannerMsg?: string) => void;
}

export const SouvenirSubmissionModal: React.FC<SouvenirSubmissionModalProps> = ({
  submissionId,
  categories,
  pages,
  mediaPolicy,
  adminName,
  uiLang,
  simpleMode,
  onClose,
  onChanged,
}) => {
  const isBn = uiLang === 'bn';
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [sub, setSub] = useState<SouvenirSubmission | null>(null);
  const [attachments, setAttachments] = useState<SouvenirAttachment[]>([]);
  const [revisions, setRevisions] = useState<SouvenirRevision[]>([]);
  const [activePanel, setActivePanel] = useState<'edit' | 'compare' | 'attachments' | 'history'>('edit');

  // Editable form state
  const [contributorName, setContributorName] = useState('');
  const [contributorType, setContributorType] = useState<SouvenirContributorType>('alumni');
  const [sscBatch, setSscBatch] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState('memories');
  const [contentHtml, setContentHtml] = useState('');
  const [contentPlain, setContentPlain] = useState('');
  const [isFeatured, setIsFeatured] = useState(false);
  const [adminNotes, setAdminNotes] = useState('');
  const [selectedPageId, setSelectedPageId] = useState<string>('');
  const [reasonText, setReasonText] = useState('');
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTargetAtt, setReplaceTargetAtt] = useState<SouvenirAttachment | null>(null);

  const loadDetail = async () => {
    if (!submissionId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const detail = await SouvenirService.adminGetSubmissionDetail(submissionId);
      setSub(detail.submission);
      setAttachments(detail.attachments);
      setRevisions(detail.revisions);

      setContributorName(detail.submission.contributorName);
      setContributorType(detail.submission.contributorType);
      setSscBatch(detail.submission.sscBatch || '');
      setMobileNumber(detail.submission.mobileNumber || '');
      setEmail(detail.submission.email || '');
      setTitle(detail.submission.title);
      setCategoryId(detail.submission.categoryId);
      setContentHtml(detail.submission.contentHtml);
      setContentPlain(detail.submission.contentPlain);
      setIsFeatured(detail.submission.isFeatured);
      setAdminNotes(detail.submission.adminNotes || '');
      setSelectedPageId(detail.submission.assignedPageId || pages[1]?.id || pages[0]?.id || '');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not load submission details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (submissionId) {
      loadDetail();
    }
  }, [submissionId]);

  if (!submissionId) return null;

  const saveEditsIfDirty = async () => {
    if (!sub) return;
    await SouvenirService.adminUpdateSubmission(
      sub.id,
      {
        contributorName: contributorName.trim(),
        contributorType,
        sscBatch: sscBatch.trim(),
        mobileNumber: mobileNumber.trim(),
        email: email.trim(),
        title: title.trim(),
        categoryId,
        contentHtml,
        contentPlain,
        isFeatured,
        adminNotes,
        changeSummary: isBn ? 'সুপার অ্যাডমিন পোর্টাল থেকে সম্পাদিত' : 'Edited in Super Admin portal',
      },
      adminName
    );
  };

  const handleSaveOnly = async () => {
    if (!sub) return;
    setBusyAction('save');
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await saveEditsIfDirty();
      setInfoMsg(isBn ? 'পরিবর্তনগুলো ডাটাবেজে সংরক্ষিত হয়েছে।' : 'Edits saved to database.');
      await loadDetail();
      onChanged();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Save failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleModerate = async (
    action:
      | 'approve_publish'
      | 'approve_draft'
      | 'reject'
      | 'request_correction'
      | 'unpublish'
      | 'archive'
      | 'restore'
      | 'soft_delete'
  ) => {
    if (!sub) return;
    if ((action === 'reject' || action === 'request_correction' || action === 'soft_delete') && !reasonText.trim()) {
      setErrorMsg(
        isBn
          ? 'অনুগ্রহ করে নিচের বক্সে বাতিল, সংশোধন বা ডিলিটের বাধ্যতামূলক কারণ লিখুন।'
          : 'Please enter a mandatory reason below for Reject, Correction, or Deletion.'
      );
      return;
    }
    if (
      action === 'soft_delete' &&
      !window.confirm(
        isBn
          ? `"${sub.title}" রিসাইকেল বিনে পাঠাতে নিশ্চিত? কারণ: ${reasonText.trim()}`
          : `Move "${sub.title}" to Recycle Bin? Reason: ${reasonText.trim()}`
      )
    ) {
      return;
    }

    setBusyAction(action);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      // Save any pending text edits before approving/publishing
      if (action === 'approve_publish' || action === 'approve_draft') {
        await saveEditsIfDirty();
      }
      await SouvenirService.adminModeratePublish(sub.id, action, {
        pageId: selectedPageId || null,
        reason: reasonText.trim(),
        adminNotes,
        adminName,
      });

      const msgMap: Record<string, string> = {
        approve_publish: isBn ? 'অনুমোদন ও প্রকাশিত হয়েছে! এখন ওয়েবসাইটে দেখা যাচ্ছে।' : 'Approved and published to /souvenir!',
        approve_draft: isBn ? 'অনুমোদন করে Draft হিসেবে রাখা হয়েছে।' : 'Approved and saved as private Draft.',
        reject: isBn ? 'স্মরণিকাটি বাতিল করা হয়েছে।' : 'Submission rejected.',
        request_correction: isBn ? 'সংশোধনের অনুরোধ পাঠানো হয়েছে।' : 'Correction requested.',
        unpublish: isBn ? 'প্রকাশনা থেকে সরানো হয়েছে (Draft-এ আছে)।' : 'Unpublished back to Draft.',
        archive: isBn ? 'আর্কাইভ করা হয়েছে।' : 'Archived.',
        restore: isBn ? 'পুনরুদ্ধার করা হয়েছে।' : 'Restored.',
        soft_delete: isBn ? 'সফট-ডিলিট করা হয়েছে।' : 'Soft-deleted.',
      };

      onChanged(msgMap[action]);
      if (action === 'soft_delete') {
        onClose();
      } else {
        await loadDetail();
        setInfoMsg(msgMap[action]);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Action failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePermanentDelete = async () => {
    if (!sub) return;
    let finalReason = reasonText.trim();
    if (!finalReason) {
      const prompted = window.prompt(
        isBn
          ? `"${sub.title}" স্থায়ীভাবে মুছে ফেলার বাধ্যতামূলক কারণ লিখুন:`
          : `Enter mandatory permanent deletion reason for "${sub.title}":`,
        sub.moderationStatus === 'rejected' ? 'Rejected entry cleanup' : ''
      );
      if (prompted === null) return;
      finalReason = prompted.trim();
    }
    if (!finalReason) {
      setErrorMsg(isBn ? 'স্থায়ীভাবে মুছে ফেলার কারণ লিখুন।' : 'Permanent deletion reason is required.');
      return;
    }
    if (
      !window.confirm(
        isBn
          ? `⚠️ "${sub.title}" স্থায়ীভাবে মুছে ফেলতে নিশ্চিত? এটি আর ফেরত আনা যাবে না! কারণ: ${finalReason}`
          : `⚠️ PERMANENTLY DELETE "${sub.title}"? This cannot be undone! Reason: ${finalReason}`
      )
    ) {
      return;
    }

    setBusyAction('permanent_delete');
    setErrorMsg(null);
    try {
      await SouvenirService.adminPermanentDeleteSubmission(sub.id, finalReason, adminName);
      onChanged(isBn ? 'স্মরণিকা স্থায়ীভাবে মুছে ফেলা হয়েছে।' : 'Submission permanently deleted.');
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Permanent deletion failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReplaceAttachmentFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !sub || !replaceTargetAtt) return;
    setBusyAction('replace_att');
    setErrorMsg(null);
    try {
      if (replaceTargetAtt.bucketName === 'souvenir-images') {
        const res = await validateAndCompressImage(file, mediaPolicy);
        await SouvenirService.adminReplaceAttachment({
          submissionId: sub.id,
          replaceAttachmentId: replaceTargetAtt.id,
          bucketName: 'souvenir-images',
          attachmentRole: replaceTargetAtt.attachmentRole,
          blob: res.primaryBlob,
          thumbnailBlob: res.thumbnailBlob,
          fileName: res.fileName,
          mimeType: res.mimeType,
          originalSizeBytes: res.originalSizeBytes,
          compressedSizeBytes: res.compressedSizeBytes,
          compressionStatus: res.compressionStatus,
          width: res.width,
          height: res.height,
          adminName,
        });
      } else if (replaceTargetAtt.bucketName === 'souvenir-audio') {
        const res = await validateAndCompressAudio(file, file.name, mediaPolicy, true);
        await SouvenirService.adminReplaceAttachment({
          submissionId: sub.id,
          replaceAttachmentId: replaceTargetAtt.id,
          bucketName: 'souvenir-audio',
          attachmentRole: 'audio',
          blob: res.blob,
          fileName: res.fileName,
          mimeType: res.mimeType,
          originalSizeBytes: res.originalSizeBytes,
          compressedSizeBytes: res.compressedSizeBytes,
          compressionStatus: res.compressionStatus,
          audioDurationSeconds: res.durationSeconds,
          adminName,
        });
      } else {
        const res = await validateDocumentFile(file, mediaPolicy);
        await SouvenirService.adminReplaceAttachment({
          submissionId: sub.id,
          replaceAttachmentId: replaceTargetAtt.id,
          bucketName: 'souvenir-documents',
          attachmentRole: 'document',
          blob: res.file,
          fileName: res.fileName,
          mimeType: res.mimeType,
          originalSizeBytes: res.sizeBytes,
          compressedSizeBytes: res.sizeBytes,
          compressionStatus: 'original_retained',
          adminName,
        });
      }
      setInfoMsg(isBn ? 'নতুন ফাইল প্রতিস্থাপন সফল হয়েছে।' : 'Attachment replaced cleanly.');
      setReplaceTargetAtt(null);
      await loadDetail();
      onChanged();
    } catch (err: any) {
      setErrorMsg(err?.message || 'File replacement failed');
    } finally {
      setBusyAction(null);
    }
  };

  const originalRev = revisions[revisions.length - 1];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-[#4b1d19] to-[#732824] text-amber-50 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-amber-200 font-mono">
              <span>{sub?.trackingId || '...'}</span>
              {sub && (
                <span className="px-2 py-0.5 rounded-full bg-white/15 font-sans font-bold">
                  {sub.moderationStatus.toUpperCase()} / {sub.publicationStatus.toUpperCase()}
                </span>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-bold mt-0.5 line-clamp-1">
              {title || (isBn ? 'স্মরণিকা পর্যালোচনা ও সম্পাদনা' : 'Review & Edit Souvenir')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-navigation Pills */}
        <div className="px-4 sm:px-6 py-2.5 bg-amber-50/70 border-b border-amber-900/10 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActivePanel('edit')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                activePanel === 'edit' ? 'bg-[#732824] text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              {isBn ? 'সম্পাদনা ও তথ্য' : 'Edit & Info'}
            </button>
            <button
              type="button"
              onClick={() => setActivePanel('attachments')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                activePanel === 'attachments' ? 'bg-[#732824] text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              {isBn ? `ছবি, অডিও ও ফাইল (${attachments.length})` : `Media & Files (${attachments.length})`}
            </button>
            {!simpleMode && (
              <>
                <button
                  type="button"
                  onClick={() => setActivePanel('compare')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    activePanel === 'compare' ? 'bg-[#732824] text-white' : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  <GitCompare className="w-3.5 h-3.5" />
                  {isBn ? 'মূল বনাম সম্পাদিত' : 'Original vs Edited'}
                </button>
                <button
                  type="button"
                  onClick={() => setActivePanel('history')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    activePanel === 'history' ? 'bg-[#732824] text-white' : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  {isBn ? `রিভিশন (${revisions.length})` : `Revisions (${revisions.length})`}
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={handleSaveOnly}
            disabled={busyAction !== null || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-900 text-white disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {busyAction === 'save'
              ? isBn
                ? 'সংরক্ষণ হচ্ছে...'
                : 'Saving...'
              : isBn
                ? 'সম্পাদনা সংরক্ষণ'
                : 'Save Edits'}
          </button>
        </div>

        {/* Feedback Banners */}
        {(errorMsg || infoMsg) && (
          <div className="px-4 sm:px-6 pt-3">
            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold">
                {errorMsg}
              </div>
            )}
            {infoMsg && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">
                {infoMsg}
              </div>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">
              {isBn ? 'তথ্য লোড হচ্ছে...' : 'Loading souvenir details...'}
            </div>
          ) : (
            <>
              {activePanel === 'edit' && (
                <div className="space-y-4">
                  {/* Contributor Metadata */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'লেখকের নাম' : 'Contributor Name'}</span>
                      <input
                        type="text"
                        value={contributorName}
                        onChange={(e) => setContributorName(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'পরিচয় / ধরন' : 'Contributor Type'}</span>
                      <select
                        value={contributorType}
                        onChange={(e) => setContributorType(e.target.value as SouvenirContributorType)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                      >
                        <option value="alumni">{isBn ? 'প্রাক্তন শিক্ষার্থী' : 'Alumni'}</option>
                        <option value="current_student">{isBn ? 'বর্তমান শিক্ষার্থী' : 'Current Student'}</option>
                        <option value="current_teacher">{isBn ? 'বর্তমান শিক্ষক' : 'Current Teacher'}</option>
                        <option value="former_teacher">{isBn ? 'প্রাক্তন শিক্ষক' : 'Former Teacher'}</option>
                        <option value="guardian">{isBn ? 'অভিভাবক' : 'Guardian'}</option>
                        <option value="other">{isBn ? 'অন্যান্য' : 'Other'}</option>
                      </select>
                    </label>
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'SSC ব্যাচ / বর্ষ' : 'SSC Batch / Year'}</span>
                      <input
                        type="text"
                        value={sscBatch}
                        onChange={(e) => setSscBatch(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'মোবাইল নম্বর (গোপন)' : 'Mobile (Private)'}</span>
                      <input
                        type="text"
                        value={mobileNumber}
                        onChange={(e) => setMobileNumber(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'ইমেইল (ঐচ্ছিক)' : 'Email (Optional)'}</span>
                      <input
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                      />
                    </label>
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'বিভাগ (Category)' : 'Category'}</span>
                      <select
                        value={categoryId}
                        onChange={(e) => setCategoryId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium"
                      >
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nameBn} ({c.nameEn})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Title & Rich Editor */}
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="flex-1 min-w-[240px] text-xs font-bold text-slate-700 space-y-1">
                        <span>{isBn ? 'শিরোনাম (Title)' : 'Submission Title'}</span>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-base font-bold text-slate-900"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => setIsFeatured((f) => !f)}
                        className={`mt-4 inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold border transition-colors ${
                          isFeatured
                            ? 'bg-amber-500 text-slate-950 border-amber-500'
                            : 'bg-white text-slate-700 border-slate-300'
                        }`}
                      >
                        <Star className={`w-4 h-4 ${isFeatured ? 'fill-slate-950' : ''}`} />
                        {isBn ? 'বিশেষ নির্বাচিত (Featured)' : 'Featured'}
                      </button>
                    </div>

                    <SouvenirRichEditor
                      value={contentHtml}
                      onChange={(html, plain) => {
                        setContentHtml(html);
                        setContentPlain(plain);
                      }}
                      language={uiLang}
                      mediaPolicy={mediaPolicy}
                    />
                  </div>

                  {/* Editorial Notes & Assignment */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-amber-50/60 p-4 rounded-xl border border-amber-200">
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'কোন পৃষ্ঠায় প্রকাশ হবে?' : 'Assign Target Page'}</span>
                      <select
                        value={selectedPageId}
                        onChange={(e) => setSelectedPageId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-sm font-medium"
                      >
                        <option value="">{isBn ? 'স্বয়ংক্রিয় ডিফল্ট পৃষ্ঠা' : 'Default Page'}</option>
                        {pages.map((pg) => (
                          <option key={pg.id} value={pg.id}>
                            {isBn ? `পৃষ্ঠা ${pg.pageNumber}: ${pg.titleBn}` : `Page ${pg.pageNumber}: ${pg.titleEn}`}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-bold text-slate-700 space-y-1">
                      <span>{isBn ? 'অ্যাডমিনের গোপন নোট (জনসম্মুখে দেখাবে না)' : 'Private Admin Notes'}</span>
                      <input
                        type="text"
                        value={adminNotes}
                        onChange={(e) => setAdminNotes(e.target.value)}
                        placeholder={isBn ? 'যেমন: বানান ঠিক করা হয়েছে...' : 'Internal editorial note...'}
                        className="w-full px-3 py-2 rounded-lg border border-amber-900/20 bg-white text-sm"
                      />
                    </label>
                  </div>
                </div>
              )}

              {activePanel === 'attachments' && (
                <div className="space-y-4">
                  <input
                    ref={replaceInputRef}
                    type="file"
                    onChange={handleReplaceAttachmentFile}
                    className="hidden"
                  />
                  {attachments.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500 border border-dashed border-slate-300 rounded-xl">
                      {isBn ? 'এই স্মরণিকায় কোনো ছবি, অডিও বা ফাইল নেই।' : 'No attachments uploaded with this submission.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {attachments.map((att) => (
                        <div key={att.id} className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-bold mb-1">
                                {att.attachmentRole}
                              </span>
                              <p className="text-sm font-bold text-slate-800 truncate">{att.fileName}</p>
                              <p className="text-xs text-slate-500">
                                {formatBytes(att.compressedSizeBytes)}
                                {att.originalSizeBytes > att.compressedSizeBytes && (
                                  <span className="text-emerald-700 font-semibold ml-1.5">
                                    ({isBn ? 'মূল' : 'was'} {formatBytes(att.originalSizeBytes)}, {Math.round((1 - att.compressedSizeBytes / att.originalSizeBytes) * 100)}% {isBn ? 'সাশ্রয়' : 'saved'})
                                  </span>
                                )}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {att.signedUrl && (
                                <a
                                  href={att.signedUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700"
                                  title={isBn ? 'খুলুন / ডাউনলোড' : 'Open / Download'}
                                >
                                  <Download className="w-4 h-4" />
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setReplaceTargetAtt(att);
                                  if (replaceInputRef.current) {
                                    replaceInputRef.current.accept =
                                      att.bucketName === 'souvenir-images'
                                        ? 'image/*'
                                        : att.bucketName === 'souvenir-audio'
                                          ? 'audio/*'
                                          : '.pdf,.docx,.doc';
                                    replaceInputRef.current.click();
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-amber-50 text-xs font-bold text-slate-700"
                              >
                                <Upload className="w-3.5 h-3.5" />
                                {isBn ? 'বদলান' : 'Replace'}
                              </button>
                            </div>
                          </div>

                          {att.bucketName === 'souvenir-images' && (att.signedThumbnailUrl || att.signedUrl) && (
                            <img
                              src={att.signedThumbnailUrl || att.signedUrl || ''}
                              alt={att.fileName}
                              className="w-full max-h-48 object-contain rounded-lg bg-white border border-slate-200"
                            />
                          )}
                          {att.bucketName === 'souvenir-audio' && att.signedUrl && (
                            <SignedAudioPlayer signedUrl={att.signedUrl} />
                          )}
                          {att.bucketName === 'souvenir-documents' && att.signedUrl && (
                            <div className="p-3 rounded-lg bg-white border border-slate-200 flex items-center justify-between text-xs">
                              <span className="flex items-center gap-2 font-semibold text-slate-700">
                                <FileText className="w-4 h-4 text-red-700" />
                                {att.mimeType === 'application/pdf' ? 'PDF Document' : 'Word Document'}
                              </span>
                              <a
                                href={att.signedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-sky-700 font-bold underline flex items-center gap-1"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                {isBn ? 'প্রিভিউ দেখুন' : 'Preview File'}
                              </a>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activePanel === 'compare' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 rounded-xl border border-slate-200 bg-slate-50">
                    <h4 className="text-xs font-black uppercase text-slate-500 mb-2">
                      {isBn ? 'মূল জমা দেওয়া লেখা (Revision 1)' : 'Original Submitted Version (Revision 1)'}
                    </h4>
                    <p className="font-bold text-slate-900 mb-2">{originalRev?.title || title}</p>
                    <div
                      className="prose prose-sm max-w-none text-slate-700 bg-white p-3 rounded-lg border border-slate-200"
                      dangerouslySetInnerHTML={{
                        __html: sanitizeSouvenirHtml(originalRev?.contentHtml || contentHtml),
                      }}
                    />
                  </div>
                  <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/40">
                    <h4 className="text-xs font-black uppercase text-emerald-700 mb-2">
                      {isBn ? `বর্তমান সম্পাদিত সংস্করণ (Revision ${sub?.currentRevisionNumber || 1})` : `Current Edited Version (Revision ${sub?.currentRevisionNumber || 1})`}
                    </h4>
                    <p className="font-bold text-slate-900 mb-2">{title}</p>
                    <div
                      className="prose prose-sm max-w-none text-slate-900 bg-white p-3 rounded-lg border border-emerald-200"
                      dangerouslySetInnerHTML={{ __html: sanitizeSouvenirHtml(contentHtml) }}
                    />
                  </div>
                </div>
              )}

              {activePanel === 'history' && (
                <div className="space-y-2.5">
                  {revisions.map((rev) => (
                    <div key={rev.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-800">
                          Revision #{rev.revisionNumber} — {rev.title}
                        </p>
                        <p className="text-xs text-slate-500">
                          {rev.editorName} ({rev.editorRole}) • {rev.changeSummary} • {formatDhakaDateTime(rev.createdAt, uiLang)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setTitle(rev.title);
                          setContentHtml(rev.contentHtml);
                          setContentPlain(rev.contentPlain);
                          setActivePanel('edit');
                          setInfoMsg(
                            isBn
                              ? `Revision #${rev.revisionNumber} এডিটরে লোড হয়েছে। সংরক্ষণ করতে "সম্পাদনা সংরক্ষণ" চাপুন।`
                              : `Loaded Revision #${rev.revisionNumber} into editor.`
                          );
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-amber-50 text-xs font-bold text-slate-700"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        {isBn ? 'এই সংস্করণে ফিরুন' : 'Load to Restore'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Bottom Primary Editorial Action Bar */}
        <div className="px-4 sm:px-6 py-4 bg-slate-50 border-t border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={reasonText}
              onChange={(e) => setReasonText(e.target.value)}
              placeholder={
                isBn
                  ? 'বাতিল বা সংশোধনের কারণ লিখুন (ঐচ্ছিক, কিন্তু বাতিল/সংশোধনে প্রয়োজনীয়)...'
                  : 'Reason for rejection or correction request (required for Reject / Correction)...'
              }
              className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busyAction !== null || loading}
                onClick={() => handleModerate('approve_publish')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black shadow-sm disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isBn ? 'অনুমোদন ও প্রকাশ করুন — APPROVE & PUBLISH' : 'APPROVE & PUBLISH'}
              </button>

              <button
                type="button"
                disabled={busyAction !== null || loading}
                onClick={() => handleModerate('approve_draft')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                {isBn ? 'অনুমোদন করে Draft-এ রাখুন' : 'Approve & Save as Draft'}
              </button>

              <button
                type="button"
                disabled={busyAction !== null || loading}
                onClick={() => handleModerate('request_correction')}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold disabled:opacity-50"
              >
                <MessageSquareWarning className="w-4 h-4" />
                {isBn ? 'সংশোধনের অনুরোধ' : 'Request Correction'}
              </button>

              <button
                type="button"
                disabled={busyAction !== null || loading}
                onClick={() => handleModerate('reject')}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold disabled:opacity-50"
              >
                <XCircle className="w-4 h-4" />
                {isBn ? 'বাতিল করুন' : 'Reject'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!simpleMode && sub?.publicationStatus === 'published' && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleModerate('unpublish')}
                  className="px-2.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {isBn ? 'অপ্রকাশিত করুন' : 'Unpublish'}
                </button>
              )}
              {!simpleMode && (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleModerate('archive')}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <Archive className="w-3.5 h-3.5" />
                  {isBn ? 'আর্কাইভ' : 'Archive'}
                </button>
              )}
              {sub?.isDeleted ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleModerate('restore')}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-emerald-100 text-emerald-800 text-xs font-bold"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {isBn ? 'পুনরুদ্ধার' : 'Restore'}
                </button>
              ) : (
                !simpleMode && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleModerate('soft_delete')}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg bg-white border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {isBn ? 'ডিলিট' : 'Delete'}
                  </button>
                )
              )}
              {sub && (sub.isDeleted || sub.moderationStatus === 'rejected' || !simpleMode) && (
                <button
                  type="button"
                  disabled={busyAction !== null || loading}
                  onClick={handlePermanentDelete}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-black shadow-sm disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {isBn ? 'স্থায়ীভাবে মুছুন' : 'Permanently Delete'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
