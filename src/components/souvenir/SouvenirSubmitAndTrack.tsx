import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Edit3,
  FileAudio,
  FileText,
  ImagePlus,
  KeyRound,
  Lock,
  Mic,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  SouvenirAttachment,
  SouvenirCategory,
  SouvenirContributorType,
  SouvenirFeatureFlags,
  SouvenirMediaPolicy,
  SouvenirSubmission,
} from '../../types/souvenir';
import { SouvenirService } from '../../services/souvenirService';
import {
  CompressedAudioOutcome,
  CompressedImageOutcome,
  extractPlainTextFromHtml,
  formatBytes,
  formatDhakaDateTime,
  sanitizeSouvenirHtml,
  validateAndCompressAudio,
  validateAndCompressImage,
  validateDocumentFile,
  ValidatedDocumentOutcome,
} from '../../utils/souvenirMedia';
import { SouvenirRichEditor } from './SouvenirRichEditor';

interface SouvenirSubmitAndTrackProps {
  mode: 'submit' | 'track';
  language: 'bn' | 'en';
  categories: SouvenirCategory[];
  mediaPolicy: SouvenirMediaPolicy;
  featureFlags: SouvenirFeatureFlags;
  initialCaptcha: { question: string; token: string };
  onRefreshConfig: () => Promise<void>;
  onSwitchToRead: () => void;
}

interface PendingImageUpload {
  localId: string;
  role: 'author_photo' | 'supporting_image';
  compressed: CompressedImageOutcome;
  previewUrl: string;
}

export const SouvenirSubmitAndTrack: React.FC<SouvenirSubmitAndTrackProps> = ({
  mode,
  language,
  categories,
  mediaPolicy,
  featureFlags,
  initialCaptcha,
  onRefreshConfig,
  onSwitchToRead,
}) => {
  const isBn = language === 'bn';

  // ── SUBMIT STATE ────────────────────────────────────────────────────────────
  const [contributorName, setContributorName] = useState('');
  const [contributorType, setContributorType] = useState<SouvenirContributorType>('alumni');
  const [sscBatch, setSscBatch] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id || 'memories');
  const [contentHtml, setContentHtml] = useState('');
  const [contentPlain, setContentPlain] = useState('');
  const [consent, setConsent] = useState(false);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captcha, setCaptcha] = useState(initialCaptcha);

  const [authorPhoto, setAuthorPhoto] = useState<PendingImageUpload | null>(null);
  const [supportingImages, setSupportingImages] = useState<PendingImageUpload[]>([]);
  const [audioItem, setAudioItem] = useState<CompressedAudioOutcome | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null);
  const [docItem, setDocItem] = useState<ValidatedDocumentOutcome | null>(null);

  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!audioItem?.blob || typeof URL?.createObjectURL !== 'function') {
      setAudioPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioItem.blob);
    setAudioPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioItem]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const [mediaBusy, setMediaBusy] = useState<string | null>(null);
  const [submitBusy, setSubmitBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    percent: number;
    stageBn: string;
    stageEn: string;
  }>({
    percent: 0,
    stageBn: 'প্রস্তুত হচ্ছে...',
    stageEn: 'Preparing upload...',
  });
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{
    trackingId: string;
    editToken: string;
    contributorName?: string;
    title?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // ── TRACK & EDIT STATE ──────────────────────────────────────────────────────
  const [trackInput, setTrackInput] = useState('');
  const [trackBusy, setTrackBusy] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [statusRecord, setStatusRecord] = useState<{
    trackingId: string;
    title: string;
    categoryId: string;
    moderationStatus: string;
    publicationStatus: string;
    correctionMessage: string;
    rejectionReason: string;
    currentRevisionNumber: number;
    createdAt: string;
    approvedAt?: string | null;
    publishedAt?: string | null;
  } | null>(null);

  const [editTokenInput, setEditTokenInput] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [unlockedSub, setUnlockedSub] = useState<SouvenirSubmission | null>(null);

  // Contributor Edit Form fields
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<SouvenirContributorType>('alumni');
  const [editBatch, setEditBatch] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editCat, setEditCat] = useState('memories');
  const [editHtml, setEditHtml] = useState('');
  const [, setEditPlain] = useState('');
  const [removeAttIds, setRemoveAttIds] = useState<string[]>([]);
  const [newEditImages, setNewEditImages] = useState<PendingImageUpload[]>([]);
  const [editSavedBanner, setEditSavedBanner] = useState<string | null>(null);

  useEffect(() => {
    setCaptcha(initialCaptcha);
  }, [initialCaptcha]);

  useEffect(() => {
    if (categories.length && !categories.some((c) => c.id === categoryId)) {
      setCategoryId(categories[0].id);
    }
  }, [categories]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (authorPhoto) URL.revokeObjectURL(authorPhoto.previewUrl);
      supportingImages.forEach((im) => URL.revokeObjectURL(im.previewUrl));
      newEditImages.forEach((im) => URL.revokeObjectURL(im.previewUrl));
    };
  }, []);

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // fallback ignore
    }
  };

  // Handle compressed author or supporting image selection
  const handleSelectImages = async (
    files: FileList | null,
    role: 'author_photo' | 'supporting_image',
    forEditMode = false
  ) => {
    if (!files || !files.length) return;
    setSubmitErr(null);
    setMediaBusy(role);
    try {
      const list = Array.from(files);
      if (role === 'author_photo') {
        const res = await validateAndCompressImage(list[0], mediaPolicy);
        const item: PendingImageUpload = {
          localId: `${Date.now()}-author`,
          role: 'author_photo',
          compressed: res,
          previewUrl: URL.createObjectURL(res.primaryBlob),
        };
        if (authorPhoto) URL.revokeObjectURL(authorPhoto.previewUrl);
        setAuthorPhoto(item);
      } else {
        const currentCount = forEditMode ? newEditImages.length : supportingImages.length;
        const maxAllowed = mediaPolicy.max_supporting_images || 5;
        if (currentCount + list.length > maxAllowed) {
          throw new Error(
            isBn ? `সর্বোচ্চ ${maxAllowed}টি ছবি যোগ করা যাবে।` : `Maximum ${maxAllowed} supporting photos allowed.`
          );
        }
        const processed: PendingImageUpload[] = [];
        for (const f of list) {
          const res = await validateAndCompressImage(f, mediaPolicy);
          processed.push({
            localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            role: 'supporting_image',
            compressed: res,
            previewUrl: URL.createObjectURL(res.primaryBlob),
          });
        }
        if (forEditMode) {
          setNewEditImages((prev) => [...prev, ...processed]);
        } else {
          setSupportingImages((prev) => [...prev, ...processed]);
        }
      }
    } catch (err: any) {
      setSubmitErr(err?.message || 'Image processing failed');
    } finally {
      setMediaBusy(null);
    }
  };

  const handleSelectAudio = async (file: File | null) => {
    if (!file) return;
    setSubmitErr(null);
    setMediaBusy('audio');
    try {
      const compressed = await validateAndCompressAudio(file, file.name, mediaPolicy, true);
      setAudioItem(compressed);
    } catch (err: any) {
      setSubmitErr(err?.message || 'Audio validation/compression failed');
    } finally {
      setMediaBusy(null);
    }
  };

  const handleSelectDocument = async (file: File | null) => {
    if (!file) return;
    setSubmitErr(null);
    setMediaBusy('document');
    try {
      const doc = await validateDocumentFile(file, mediaPolicy);
      setDocItem(doc);
    } catch (err: any) {
      setSubmitErr(err?.message || 'Document validation failed');
    } finally {
      setMediaBusy(null);
    }
  };

  const startVoiceRecording = async () => {
    setSubmitErr(null);
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      setSubmitErr(
        isBn
          ? 'ভয়েস রেকর্ডিংয়ের জন্য নিরাপদ HTTPS সংযোগ প্রয়োজন। অথবা অডিও ফাইল আপলোড করুন।'
          : 'Voice recording requires a secure HTTPS connection. You can upload an audio file instead.'
      );
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') {
      setSubmitErr(
        isBn
          ? 'এই ব্রাউজারে মাইক্রোফোন রেকর্ডিং সমর্থিত নয় অথবা নিষ্ক্রিয় আছে। আপনি অডিও ফাইল আপলোড করতে পারেন।'
          : 'Voice recording is unavailable in this browser. You can upload an audio file instead.'
      );
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
      } catch (constraintErr: any) {
        if (['OverconstrainedError', 'ConstraintNotSatisfiedError', 'TypeError'].includes(constraintErr?.name)) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw constraintErr;
        }
      }

      streamRef.current = stream;
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/mp4',
        'audio/aac',
      ].find((m) => MediaRecorder.isTypeSupported?.(m));
      const bps = (mediaPolicy.audio_speech_bitrate_kbps || 64) * 1000;

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: bps,
        });
      } catch {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      }

      const chunks: Blob[] = [];
      const startedAtMs = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
        setRecording(false);
        setSubmitErr(
          isBn
            ? 'ভয়েস রেকর্ডিং সম্পন্ন করতে সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন বা অডিও ফাইল আপলোড করুন।'
            : 'Voice recording failed during capture. Please try again or upload an audio file.'
        );
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
        setRecording(false);
        const elapsedSec = Math.max(0.5, (Date.now() - startedAtMs) / 1000);
        const rawMime = (chunks[0]?.type || recorder.mimeType || mimeType || 'audio/webm')
          .split(';')[0]
          .replace(/^video\//, 'audio/');
        const extMap: Record<string, string> = {
          'audio/mp4': 'm4a',
          'audio/aac': 'aac',
          'audio/x-m4a': 'm4a',
          'audio/ogg': 'ogg',
          'audio/wav': 'wav',
          'audio/x-wav': 'wav',
          'audio/mpeg': 'mp3',
        };
        const ext = extMap[rawMime] || 'webm';
        const blob = new Blob(chunks, { type: rawMime || 'audio/webm' });
        if (blob.size > 0) {
          setMediaBusy('audio');
          try {
            const compressed = await validateAndCompressAudio(
              blob,
              `voice-memory.${ext}`,
              mediaPolicy,
              true,
              elapsedSec
            );
            setAudioItem(compressed);
          } catch (err: any) {
            setSubmitErr(err?.message || 'Voice processing failed');
          } finally {
            setMediaBusy(null);
          }
        } else {
          setSubmitErr(
            isBn
              ? 'কোনো ভয়েস ডেটা রেকর্ড হয়নি। অনুগ্রহ করে ১-২ সেকেন্ডের বেশি কথা বলে আবার চেষ্টা করুন।'
              : 'No voice audio data was captured. Please record for at least 1-2 seconds.'
          );
        }
      };

      recorderRef.current = recorder;
      setRecordSeconds(0);
      setRecording(true);
      recorder.start(250);
      const maxSec = mediaPolicy.max_audio_duration_seconds || 180;
      recordTimerRef.current = window.setInterval(() => {
        const s = Math.floor((Date.now() - startedAtMs) / 1000);
        setRecordSeconds(s);
        if (s >= maxSec && recorder.state !== 'inactive') recorder.stop();
      }, 250);
    } catch (err: any) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setRecording(false);
      const errName = err?.name || '';
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setSubmitErr(
          isBn
            ? 'এই ডিভাইসে কোনো মাইক্রোফোন পাওয়া যায়নি। আপনি অডিও ফাইল আপলোড করতে পারেন।'
            : 'No microphone was found on this device. You can upload an audio file instead.'
        );
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setSubmitErr(
          isBn
            ? 'মাইক্রোফোন অন্য কোনো অ্যাপে ব্যস্ত আছে। সেটি বন্ধ করে আবার চেষ্টা করুন।'
            : 'Microphone is currently busy in another application. Close it and try again.'
        );
      } else {
        setSubmitErr(
          isBn
            ? 'মাইক্রোফোন ব্যবহারের অনুমতি মেলেনি বা ব্রাউজারে ব্লক করা আছে। ব্রাউজার সেটিংস থেকে মাইক্রোফোন Allow করুন অথবা অডিও ফাইল আপলোড করুন।'
            : 'Microphone permission denied or blocked. Allow microphone access in browser site settings or upload an audio file.'
        );
      }
    }
  };

  const stopVoiceRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const uploadPreparedAttachments = async (
    images: PendingImageUpload[],
    onStepDone?: (completedUnits: number, stageBn: string, stageEn: string) => void
  ) => {
    const metadataList: Array<Omit<SouvenirAttachment, 'id' | 'signedUrl' | 'signedThumbnailUrl'>> = [];
    let unitsDone = 0;
    for (let idx = 0; idx < images.length; idx++) {
      const img = images[idx];
      const storagePath = await SouvenirService.uploadFileToPrivateBucket(
        'souvenir-images',
        img.compressed.primaryBlob,
        img.compressed.fileName,
        img.compressed.mimeType
      );
      unitsDone += 1;
      onStepDone?.(
        unitsDone,
        `ছবি আপলোড হচ্ছে (${idx + 1}/${images.length})...`,
        `Uploading image (${idx + 1}/${images.length})...`
      );
      const thumbnailPath = await SouvenirService.uploadFileToPrivateBucket(
        'souvenir-thumbnails',
        img.compressed.thumbnailBlob,
        `thumb-${img.compressed.fileName}`,
        'image/webp'
      );
      let printOriginalPath: string | null = null;
      if (img.compressed.printOriginalBlob) {
        printOriginalPath = await SouvenirService.uploadFileToPrivateBucket(
          'souvenir-images',
          img.compressed.printOriginalBlob,
          `print-${img.compressed.fileName}`,
          img.compressed.printOriginalBlob.type || 'image/jpeg'
        );
      }
      metadataList.push({
        attachmentRole: img.role,
        bucketName: 'souvenir-images',
        storagePath,
        thumbnailPath,
        printOriginalPath,
        fileName: img.compressed.fileName,
        fileExt: img.compressed.fileExt,
        mimeType: img.compressed.mimeType,
        originalSizeBytes: img.compressed.originalSizeBytes,
        compressedSizeBytes: img.compressed.compressedSizeBytes,
        compressionStatus: img.compressed.compressionStatus,
        width: img.compressed.width,
        height: img.compressed.height,
        displayOrder: metadataList.length,
      });
    }
    return metadataList;
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitErr(null);

    if (!contributorName.trim() || !mobileNumber.trim() || !title.trim() || !contentPlain.trim()) {
      setSubmitErr(
        isBn
          ? 'অনুগ্রহ করে নাম, মোবাইল নম্বর, শিরোনাম এবং মূল লেখা পূরণ করুন।'
          : 'Please complete your name, mobile number, title, and written content.'
      );
      return;
    }
    if (!consent) {
      setSubmitErr(
        isBn ? 'প্রকাশনার সম্মতি (Consent) বক্সে টিক চিহ্ন দিন।' : 'Please confirm publication consent.'
      );
      return;
    }
    if (featureFlags.require_captcha_challenge && !captchaAnswer.trim()) {
      setSubmitErr(isBn ? 'নিরাপত্তা যোগফলের উত্তর দিন।' : 'Please answer the verification math question.');
      return;
    }

    setSubmitBusy(true);
    const allImgs: PendingImageUpload[] = [
      ...(authorPhoto ? [authorPhoto] : []),
      ...supportingImages,
    ];
    const totalUploadUnits = Math.max(
      1,
      allImgs.length + (audioItem ? 1 : 0) + (docItem ? 1 : 0) + 1
    );
    const setStagePct = (unitsDone: number, stageBn: string, stageEn: string) => {
      const pct = Math.min(92, Math.max(8, Math.round((unitsDone / totalUploadUnits) * 88) + 6));
      setUploadProgress({ percent: pct, stageBn, stageEn });
    };
    setUploadProgress({
      percent: 8,
      stageBn: allImgs.length > 0 ? 'ছবি ও ফাইল প্রস্তুত করা হচ্ছে...' : 'তথ্য যাচাই করা হচ্ছে...',
      stageEn: allImgs.length > 0 ? 'Preparing photos & media...' : 'Validating submission...',
    });

    let dbTickTimer: number | null = null;
    try {
      const uploadedAttachments = await uploadPreparedAttachments(allImgs, (done, bn, en) =>
        setStagePct(done, bn, en)
      );
      let unitsCompleted = allImgs.length;

      if (audioItem) {
        setStagePct(unitsCompleted, 'ভয়েস অডিও স্টোরেজে আপলোড হচ্ছে...', 'Uploading voice recording...');
        const audioPath = await SouvenirService.uploadFileToPrivateBucket(
          'souvenir-audio',
          audioItem.blob,
          audioItem.fileName,
          audioItem.mimeType
        );
        unitsCompleted += 1;
        setStagePct(unitsCompleted, 'ভয়েস অডিও সংরক্ষণ সম্পন্ন ✓', 'Voice audio uploaded ✓');
        uploadedAttachments.push({
          attachmentRole: 'audio',
          bucketName: 'souvenir-audio',
          storagePath: audioPath,
          fileName: audioItem.fileName,
          fileExt: audioItem.fileExt,
          mimeType: audioItem.mimeType,
          originalSizeBytes: audioItem.originalSizeBytes,
          compressedSizeBytes: audioItem.compressedSizeBytes,
          compressionStatus: audioItem.compressionStatus,
          audioDurationSeconds: audioItem.durationSeconds,
          displayOrder: uploadedAttachments.length,
        });
      }

      if (docItem) {
        setStagePct(unitsCompleted, 'PDF / DOCX ডকুমেন্ট আপলোড হচ্ছে...', 'Uploading document file...');
        const docPath = await SouvenirService.uploadFileToPrivateBucket(
          'souvenir-documents',
          docItem.file,
          docItem.fileName,
          docItem.mimeType
        );
        unitsCompleted += 1;
        setStagePct(unitsCompleted, 'ডকুমেন্ট আপলোড সম্পন্ন ✓', 'Document uploaded ✓');
        uploadedAttachments.push({
          attachmentRole: 'document',
          bucketName: 'souvenir-documents',
          storagePath: docPath,
          fileName: docItem.fileName,
          fileExt: docItem.fileExt,
          mimeType: docItem.mimeType,
          originalSizeBytes: docItem.sizeBytes,
          compressedSizeBytes: docItem.sizeBytes,
          compressionStatus: 'original_retained',
          displayOrder: uploadedAttachments.length,
        });
      }

      setUploadProgress({
        percent: 90,
        stageBn: 'গ্লোবাল ডাটাবেজে স্মরণিকা সংরক্ষণ হচ্ছে...',
        stageEn: 'Saving contribution to global database...',
      });
      dbTickTimer = window.setInterval(() => {
        setUploadProgress((prev) =>
          prev.percent < 97 ? { ...prev, percent: prev.percent + 1 } : prev
        );
      }, 220);

      const submittedAuthor = contributorName.trim();
      const submittedTitle = title.trim();
      const res = await SouvenirService.submitContribution({
        contributorName: submittedAuthor,
        contributorType,
        sscBatch: sscBatch.trim(),
        mobileNumber: mobileNumber.trim(),
        email: email.trim(),
        title: submittedTitle,
        categoryId,
        contentHtml: sanitizeSouvenirHtml(contentHtml),
        contentPlain: extractPlainTextFromHtml(contentHtml),
        language,
        publicationConsent: consent,
        attachments: uploadedAttachments,
        captchaAnswer: captchaAnswer.trim(),
        captchaToken: captcha.token,
      });

      if (dbTickTimer) {
        window.clearInterval(dbTickTimer);
        dbTickTimer = null;
      }
      setUploadProgress({
        percent: 100,
        stageBn: 'সফলভাবে সংরক্ষিত হয়েছে! ✓',
        stageEn: 'Upload & Save Complete! ✓',
      });
      await new Promise((r) => window.setTimeout(r, 450));

      setReceipt({
        trackingId: res.trackingId,
        editToken: res.editToken,
        contributorName: submittedAuthor,
        title: submittedTitle,
      });
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      // Clear form cleanly
      setContributorName('');
      setSscBatch('');
      setMobileNumber('');
      setEmail('');
      setTitle('');
      setContentHtml('');
      setContentPlain('');
      setConsent(false);
      setCaptchaAnswer('');
      setAuthorPhoto(null);
      setSupportingImages([]);
      setAudioItem(null);
      setDocItem(null);
      await onRefreshConfig();
    } catch (err: any) {
      if (dbTickTimer) {
        window.clearInterval(dbTickTimer);
        dbTickTimer = null;
      }
      if (String(err?.message || '').startsWith('DUPLICATE_SUBMISSION:')) {
        const dupId = err.message.split('DUPLICATE_SUBMISSION:')[1];
        setSubmitErr(
          isBn
            ? `একই লেখা ও শিরোনাম ইতোমধ্যেই জমা দেওয়া হয়েছে! আপনার পূর্বের Tracking ID: ${dupId}`
            : `Duplicate submission prevented. Existing Tracking ID: ${dupId}`
        );
      } else {
        setSubmitErr(err?.message || 'Submission failed');
      }
      await onRefreshConfig();
    } finally {
      if (dbTickTimer) window.clearInterval(dbTickTimer);
      setSubmitBusy(false);
    }
  };

  // ── TRACK & EDIT HANDLERS ───────────────────────────────────────────────────
  const handleCheckStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    setTrackError(null);
    setStatusRecord(null);
    setUnlockedSub(null);
    if (!trackInput.trim()) return;
    setTrackBusy(true);
    try {
      const res = await SouvenirService.trackSubmissionStatus(trackInput);
      if (!res.found || !res.statusRecord) {
        setTrackError(isBn ? 'এই Tracking ID দিয়ে কোনো স্মরণিকা খুঁজে পাওয়া যায়নি।' : 'No submission found for this Tracking ID.');
      } else {
        setStatusRecord(res.statusRecord);
      }
    } catch (err: any) {
      setTrackError(err?.message || 'Status lookup failed');
    } finally {
      setTrackBusy(false);
    }
  };

  const handleUnlockEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusRecord) return;
    setEditError(null);
    setEditSavedBanner(null);
    setUnlockBusy(true);
    try {
      const sub = await SouvenirService.verifyContributorEditAccess(statusRecord.trackingId, editTokenInput);
      setUnlockedSub(sub);
      setEditName(sub.contributorName);
      setEditType(sub.contributorType);
      setEditBatch(sub.sscBatch);
      setEditMobile(sub.mobileNumber || '');
      setEditEmail(sub.email || '');
      setEditTitle(sub.title);
      setEditCat(sub.categoryId);
      setEditHtml(sub.contentHtml);
      setEditPlain(sub.contentPlain);
      setRemoveAttIds([]);
      setNewEditImages([]);
    } catch (err: any) {
      setEditError(err?.message || 'Invalid editing credential.');
    } finally {
      setUnlockBusy(false);
    }
  };

  const handleSaveContributorRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockedSub) return;
    setEditError(null);
    setEditSavedBanner(null);
    setSubmitBusy(true);
    try {
      const uploadedNew = await uploadPreparedAttachments(newEditImages);
      const res = await SouvenirService.contributorUpdateSubmission({
        trackingId: unlockedSub.trackingId,
        editToken: editTokenInput,
        contributorName: editName.trim(),
        contributorType: editType,
        sscBatch: editBatch.trim(),
        mobileNumber: editMobile.trim(),
        email: editEmail.trim(),
        title: editTitle.trim(),
        categoryId: editCat,
        contentHtml: sanitizeSouvenirHtml(editHtml),
        contentPlain: extractPlainTextFromHtml(editHtml),
        newAttachments: uploadedNew,
        removeAttachmentIds: removeAttIds,
        changeSummary: isBn ? 'লেখক কর্তৃক সংশোধন ও পুনঃজমা' : 'Updated & resubmitted by contributor',
      });
      setEditSavedBanner(
        res.keptLivePublished
          ? isBn
            ? `আপনার সংশোধিত সংস্করণ #${res.revisionNumber} অনুমোদনের জন্য জমা হয়েছে। সুপার অ্যাডমিন অনুমোদন না দেওয়া পর্যন্ত পূর্বের প্রকাশিত সংস্করণটিই ওয়েবসাইটে অপরিবর্তিত থাকবে।`
            : `Revision #${res.revisionNumber} queued for Super Admin approval. The published edition stays unchanged until approved.`
          : isBn
            ? `আপনার সংশোধন (সংস্করণ #${res.revisionNumber}) সফলভাবে সংরক্ষিত হয়েছে এবং পর্যালোচনার জন্য Pending রাখা হয়েছে।`
            : `Revision #${res.revisionNumber} saved and submitted for review.`
      );
      setNewEditImages([]);
      const refreshed = await SouvenirService.verifyContributorEditAccess(unlockedSub.trackingId, editTokenInput);
      setUnlockedSub(refreshed);
    } catch (err: any) {
      setEditError(err?.message || 'Could not update contribution.');
    } finally {
      setSubmitBusy(false);
    }
  };

  if (mode === 'submit') {
    if (!featureFlags.public_submissions_enabled) {
      return (
        <div className="max-w-3xl mx-auto my-8 bg-[#f6ead3] border-2 border-[#956741] rounded-2xl p-8 text-center text-[#352116]">
          <AlertCircle className="w-10 h-10 text-[#732824] mx-auto mb-3" />
          <h2 className="text-xl font-black mb-2">
            {isBn ? 'স্মরণিকা জমা সাময়িকভাবে বন্ধ আছে' : 'Souvenir Submissions Temporarily Closed'}
          </h2>
          <p className="text-sm text-[#69523f]">
            {isBn
              ? 'প্রশাসনের নির্দেশে নতুন স্মরণিকা গ্রহণ আপাতত বন্ধ রয়েছে। আপনি প্রকাশিত স্মরণিকা গ্রন্থটি পড়তে পারেন।'
              : 'New submissions are currently paused. Please read the published Souvenir Book.'}
          </p>
          <button
            type="button"
            onClick={onSwitchToRead}
            className="mt-5 px-5 py-2.5 rounded-xl bg-[#732824] text-amber-50 text-sm font-bold"
          >
            {isBn ? 'প্রকাশিত স্মরণিকা পড়ুন' : 'Read Published Souvenir'}
          </button>
        </div>
      );
    }

    if (receipt) {
      return (
        <div className="souvenir-thankyou-card max-w-2xl mx-auto my-6 bg-gradient-to-b from-[#fffaf0] to-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl p-6 sm:p-8 shadow-2xl text-[#352116] space-y-5 relative overflow-hidden">
          {/* Celebratory Floating Confetti Banner */}
          <div className="relative rounded-2xl bg-gradient-to-br from-emerald-800 via-emerald-700 to-[#5e2720] text-white p-5 sm:p-6 overflow-hidden shadow-lg">
            <span
              aria-hidden="true"
              className="souvenir-confetti-dot absolute left-6 top-4 text-amber-300 text-lg"
            >
              ✦
            </span>
            <span
              aria-hidden="true"
              className="souvenir-confetti-dot absolute right-8 top-5 text-emerald-200 text-base"
              style={{ animationDelay: '0.35s' }}
            >
              ★
            </span>
            <span
              aria-hidden="true"
              className="souvenir-confetti-dot absolute left-1/3 bottom-3 text-amber-200 text-sm"
              style={{ animationDelay: '0.7s' }}
            >
              ❦
            </span>
            <span
              aria-hidden="true"
              className="souvenir-confetti-dot absolute right-1/4 bottom-4 text-yellow-300 text-base"
              style={{ animationDelay: '1.05s' }}
            >
              ✨
            </span>

            <div className="flex flex-col sm:flex-row items-center gap-4 text-center sm:text-left relative z-10">
              <div className="souvenir-thankyou-badge w-16 h-16 rounded-full bg-white/15 border-2 border-amber-300 text-amber-200 flex items-center justify-center shrink-0 shadow-inner">
                <CheckCircle2 className="w-10 h-10 text-emerald-200" />
              </div>
              <div className="space-y-1">
                <p className="text-[11px] font-black uppercase tracking-widest text-amber-200">
                  {isBn
                    ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ৬৫ বছর পূর্তি স্মরণিকা'
                    : 'PLSC Faridpur • 65 Years Anniversary Souvenir'}
                </p>
                <h2 className="text-xl sm:text-2xl font-black text-white leading-snug">
                  {isBn
                    ? 'অসংখ্য ধন্যবাদ! আপনার স্মরণিকা সফলভাবে জমা হয়েছে 🎉'
                    : 'Thank You! Your Souvenir Was Submitted Successfully 🎉'}
                </h2>
                <p className="text-xs sm:text-sm text-emerald-100 leading-relaxed">
                  {receipt.contributorName
                    ? isBn
                      ? `প্রিয় ${receipt.contributorName}, আপনার মূল্যবান স্মৃতি ও লেখা আমাদের সংগ্রহে পৌঁছেছে। সুপার অ্যাডমিন যাচাই ও অনুমোদনের পর এটি ডিজিটাল ও মুদ্রিত স্মরণিকায় প্রকাশিত হবে।`
                      : `Dear ${receipt.contributorName}, your cherished contribution is safely stored. It will be published after Super Admin review & approval.`
                    : isBn
                      ? 'আপনার লেখা ও ফাইলসমূহ নিরাপদে সংরক্ষিত হয়েছে। সুপার অ্যাডমিন অনুমোদনের পর ওয়েবসাইটে প্রকাশিত হবে।'
                      : 'Your writing & media are safely stored and awaiting Super Admin review.'}
                </p>
              </div>
            </div>
          </div>

          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase text-amber-900">
                  {isBn ? 'আপনার Tracking ID (অবস্থা দেখার জন্য)' : 'Tracking ID (For Status Lookup)'}
                </p>
                <p className="text-lg font-mono font-black text-[#732824]">{receipt.trackingId}</p>
              </div>
              <button
                type="button"
                onClick={() => copyText('track', receipt.trackingId)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-amber-400 text-xs font-bold"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedKey === 'track' ? (isBn ? 'কপি হয়েছে' : 'Copied!') : isBn ? 'কপি' : 'Copy'}
              </button>
            </div>

            <div className="pt-3 border-t border-amber-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase text-rose-800 flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5" />
                  {isBn
                    ? 'গোপন এডিটিং টোকেন (শুধুমাত্র একবারই দেখানো হচ্ছে — সংরক্ষণ করুন!)'
                    : 'Private Editing Credential (Shown ONCE — Save Safely!)'}
                </p>
                <p className="text-base sm:text-lg font-mono font-black text-slate-900 select-all">
                  {receipt.editToken}
                </p>
              </div>
              <button
                type="button"
                onClick={() => copyText('token', receipt.editToken)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#732824] text-amber-50 text-xs font-bold"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedKey === 'token' ? (isBn ? 'কপি হয়েছে' : 'Copied!') : isBn ? 'টোকেন কপি' : 'Copy Credential'}
              </button>
            </div>
            <p className="text-xs text-[#69523f]">
              {isBn
                ? 'নিরাপত্তার স্বার্থে শুধুমাত্র Tracking ID দিয়ে লেখা এডিট করা যাবে না—ভবিষ্যতে সংশোধন করতে চাইলে এই গোপন এডিটিং টোকেনটি প্রয়োজন হবে।'
                : 'For security, Tracking ID alone cannot grant edit access. Keep this Private Editing Credential safe to edit your contribution later.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setReceipt(null)}
              className="px-4 py-2.5 rounded-xl bg-[#732824] text-amber-50 text-xs sm:text-sm font-bold"
            >
              {isBn ? 'আরেকটি স্মরণিকা জমা দিন' : 'Submit Another'}
            </button>
            <button
              type="button"
              onClick={onSwitchToRead}
              className="px-4 py-2.5 rounded-xl bg-white border border-[#956741] text-[#352116] text-xs sm:text-sm font-bold"
            >
              {isBn ? 'প্রকাশিত স্মরণিকা পড়ুন' : 'Back to Reading'}
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="max-w-4xl mx-auto my-5 bg-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl p-5 sm:p-8 shadow-2xl text-[#352116]">
        <div className="border-b border-[#c49c6c] pb-4 mb-6">
          <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#732824]">
            <Sparkles className="w-3.5 h-3.5" />
            {isBn ? 'রেজিস্ট্রেশন ছাড়াই উন্মুক্ত জমা' : 'OPEN CONTRIBUTION PORTAL'}
          </span>
          <h2 className="text-xl sm:text-2xl font-black text-[#352116] mt-1">
            {isBn ? '৬৫ বছর পূর্তি স্মরণিকায় আপনার লেখা ও স্মৃতি জমা দিন' : 'Submit Your Souvenir Story, Poem, Photo or Audio'}
          </h2>
          <p className="text-xs sm:text-sm text-[#69523f] mt-1">
            {isBn
              ? 'ছবি, অডিও ও ডকুমেন্ট স্বয়ংক্রিয়ভাবে নিরাপদ ফরম্যাটে অপটিমাইজ হয়ে গ্লোবাল ডাটাবেজে সংরক্ষিত হবে। সুপার অ্যাডমিন অনুমোদনের পর ওয়েবসাইটে প্রকাশিত হবে।'
              : 'Images and audio are automatically compressed before storage. All submissions require Super Admin approval prior to publication.'}
          </p>
        </div>

        {submitErr && (
          <div className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-300 text-red-800 text-xs sm:text-sm font-bold flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{submitErr}</span>
          </div>
        )}

        <form onSubmit={handleSubmitForm} className="space-y-5">
          {/* Contributor Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <label className="block space-y-1 text-xs font-bold text-[#352116]">
              <span>{isBn ? 'আপনার পূর্ণ নাম *' : 'Full Name *'}</span>
              <input
                type="text"
                required
                value={contributorName}
                onChange={(e) => setContributorName(e.target.value)}
                placeholder={isBn ? 'যেমন: মো. সাদিকুল ইসলাম' : 'e.g. Md. Sadikul Islam'}
                className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-medium"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-[#352116]">
              <span>{isBn ? 'আপনার পরিচয় *' : 'Contributor Type *'}</span>
              <select
                value={contributorType}
                onChange={(e) => setContributorType(e.target.value as SouvenirContributorType)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-medium"
              >
                <option value="alumni">{isBn ? 'প্রাক্তন শিক্ষার্থী (Alumni)' : 'Alumni'}</option>
                <option value="current_student">{isBn ? 'বর্তমান শিক্ষার্থী' : 'Current Student'}</option>
                <option value="current_teacher">{isBn ? 'বর্তমান শিক্ষক' : 'Current Teacher'}</option>
                <option value="former_teacher">{isBn ? 'প্রাক্তন শিক্ষক' : 'Former Teacher'}</option>
                <option value="guardian">{isBn ? 'অভিভাবক (Guardian)' : 'Guardian'}</option>
                <option value="other">{isBn ? 'অন্যান্য শুভাকাঙ্ক্ষী' : 'Other Contributor'}</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs font-bold text-[#352116]">
              <span>{isBn ? 'SSC ব্যাচ / পাসের সন / শ্রেণি' : 'SSC Batch / Year / Class'}</span>
              <input
                type="text"
                value={sscBatch}
                onChange={(e) => setSscBatch(e.target.value)}
                placeholder={isBn ? 'যেমন: SSC 2004 বা শ্রেণি ১০' : 'e.g. SSC 2004 or Class 10'}
                className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-medium"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-[#352116]">
              <span>{isBn ? 'মোবাইল নম্বর * (গোপন থাকবে)' : 'Mobile Number * (Private)'}</span>
              <input
                type="tel"
                required
                value={mobileNumber}
                onChange={(e) => setMobileNumber(e.target.value)}
                placeholder="01XXXXXXXXX"
                className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-medium"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-[#352116]">
              <span>{isBn ? 'ইমেইল ঠিকানা (ঐচ্ছিক)' : 'Email Address (Optional)'}</span>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-medium"
              />
            </label>

            <label className="block space-y-1 text-xs font-bold text-[#352116]">
              <span>{isBn ? 'বিভাগ (Category) *' : 'Category *'}</span>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-medium"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {isBn ? `${cat.nameBn} (${cat.nameEn})` : `${cat.nameEn} (${cat.nameBn})`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block space-y-1 text-xs font-bold text-[#352116]">
            <span>{isBn ? 'লেখার শিরোনাম (Title) *' : 'Submission Title *'}</span>
            <input
              type="text"
              required
              maxLength={200}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={isBn ? 'যেমন: বৃষ্টির দিনে বিদ্যালয়ের বারান্দায়...' : 'Enter a memorable title...'}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#b89b77] bg-white text-base font-bold"
            />
          </label>

          {/* Rich Text Editor */}
          <div className="space-y-1.5">
            <span className="block text-xs font-bold text-[#352116]">
              {isBn ? 'আপনার স্মৃতি, কবিতা বা প্রবন্ধ লিখুন *' : 'Written Content *'}
            </span>
            <SouvenirRichEditor
              value={contentHtml}
              onChange={(html, plain) => {
                setContentHtml(html);
                setContentPlain(plain);
              }}
              language={language}
              mediaPolicy={mediaPolicy}
              placeholder={
                isBn
                  ? 'এখানে বাংলা বা ইংরেজিতে আপনার লেখা শুরু করুন। উপরের বাটন দিয়ে গাঢ়, বাঁকা, শিরোনাম বা ছবি যুক্ত করতে পারবেন...'
                  : 'Write your story or poem here using bold, headings, alignment, or inline images...'
              }
            />
          </div>

          {/* Media Upload Grid: Author Photo, Supporting Photos, Audio, Documents */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Author Photograph & Supporting Photos */}
            <div className="bg-white/85 rounded-xl border border-[#c9ae87] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase text-[#732824] flex items-center gap-1.5">
                  <ImagePlus className="w-4 h-4" />
                  {isBn ? 'ছবি সংযুক্তি (স্বয়ংক্রিয় WebP কমপ্রেশন)' : 'Photos (Auto WebP Compression)'}
                </h3>
                {mediaBusy?.includes('photo') || mediaBusy === 'supporting_image' ? (
                  <span className="text-[11px] font-bold text-amber-800 animate-pulse">
                    {isBn ? 'কমপ্রেস হচ্ছে...' : 'Compressing...'}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#f3e2c1] hover:bg-[#ebd3a6] border border-[#b8956a] text-xs font-bold cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{isBn ? 'লেখকের ছবি (ঐচ্ছিক)' : 'Author Photo'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                      handleSelectImages(e.target.files, 'author_photo');
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>

                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#732824] hover:bg-[#5e1f1c] text-amber-50 text-xs font-bold cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>
                    {isBn
                      ? `সহায়ক ছবি যোগ করুন (${supportingImages.length}/${mediaPolicy.max_supporting_images || 5})`
                      : `Supporting Photos (${supportingImages.length}/${mediaPolicy.max_supporting_images || 5})`}
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={supportingImages.length >= (mediaPolicy.max_supporting_images || 5)}
                    onChange={(e) => {
                      handleSelectImages(e.target.files, 'supporting_image');
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {authorPhoto && (
                <div className="flex items-center gap-3 p-2 rounded-lg bg-amber-50 border border-amber-200 text-xs">
                  <img src={authorPhoto.previewUrl} alt="Author" className="w-12 h-12 rounded-lg object-cover" />
                  <div className="flex-1 min-w-0">
                    <p className="font-bold truncate">{isBn ? 'লেখকের ছবি' : 'Author Photo'}</p>
                    <p className="text-emerald-700 font-semibold">
                      {formatBytes(authorPhoto.compressed.originalSizeBytes)} →{' '}
                      {formatBytes(authorPhoto.compressed.compressedSizeBytes)} WebP
                    </p>
                  </div>
                  <button type="button" onClick={() => setAuthorPhoto(null)} className="text-red-600 p-1">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              )}

              {supportingImages.length > 0 && (
                <div className="space-y-1.5">
                  {supportingImages.map((img, i) => (
                    <div key={img.localId} className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                      <img src={img.previewUrl} alt="" className="w-10 h-10 rounded object-cover" />
                      <div className="flex-1 min-w-0">
                        <p className="font-semibold truncate">{img.compressed.fileName}</p>
                        <p className="text-emerald-700 text-[11px] font-bold">
                          {formatBytes(img.compressed.originalSizeBytes)} →{' '}
                          {formatBytes(img.compressed.compressedSizeBytes)} ({img.compressed.width}×{img.compressed.height})
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSupportingImages((prev) => prev.filter((_, idx) => idx !== i))}
                        className="text-red-600 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Audio Recording & Document Upload */}
            <div className="bg-white/85 rounded-xl border border-[#c9ae87] p-4 space-y-3">
              <h3 className="text-xs font-black uppercase text-[#732824] flex items-center gap-1.5">
                <FileAudio className="w-4 h-4" />
                {isBn ? 'অডিও স্মৃতি এবং PDF / DOCX ডকুমেন্ট' : 'Audio Memory & PDF / DOCX Documents'}
              </h3>

              <div className="flex flex-wrap gap-2">
                {!recording ? (
                  <button
                    type="button"
                    onClick={startVoiceRecording}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#f3e2c1] hover:bg-[#ebd3a6] border border-[#b8956a] text-xs font-bold"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>{isBn ? 'ভয়েস রেকর্ড করুন' : 'Record Voice'}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopVoiceRecording}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-bold animate-pulse"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>
                      {isBn ? `থামান (${recordSeconds}s)` : `Stop (${recordSeconds}s)`}
                    </span>
                  </button>
                )}

                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-bold cursor-pointer">
                  <FileAudio className="w-3.5 h-3.5" />
                  <span>{isBn ? 'অডিও ফাইল আপলোড' : 'Upload Audio'}</span>
                  <input
                    type="file"
                    accept="audio/*"
                    onChange={(e) => {
                      handleSelectAudio(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>

                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-xs font-bold cursor-pointer">
                  <FileText className="w-3.5 h-3.5" />
                  <span>{isBn ? 'PDF / DOCX ফাইল' : 'PDF / DOCX'}</span>
                  <input
                    type="file"
                    accept=".pdf,.docx,.doc"
                    onChange={(e) => {
                      handleSelectDocument(e.target.files?.[0] || null);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              {audioItem && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">
                      {audioItem.fileName} ({Math.round(audioItem.durationSeconds)}s)
                    </span>
                    <button type="button" onClick={() => setAudioItem(null)} className="text-red-600">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {audioPreviewUrl && (
                    <audio controls src={audioPreviewUrl} preload="metadata" className="w-full h-9" />
                  )}
                  <p className="text-[11px] text-emerald-700 font-semibold">
                    {formatBytes(audioItem.originalSizeBytes)} → {formatBytes(audioItem.compressedSizeBytes)} ({audioItem.compressionStatus})
                  </p>
                </div>
              )}

              {docItem && (
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs flex items-center justify-between">
                  <span className="font-bold truncate">
                    {docItem.fileName} ({formatBytes(docItem.sizeBytes)})
                  </span>
                  <button type="button" onClick={() => setDocItem(null)} className="text-red-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Consent & Anti-Spam Verification */}
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 space-y-3">
            <label className="flex items-start gap-2.5 text-xs sm:text-sm font-semibold text-[#352116] cursor-pointer">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="w-4 h-4 mt-0.5 accent-[#732824]"
                required
              />
              <span>
                {isBn
                  ? 'আমি সম্মতি দিচ্ছি যে আমার প্রদত্ত লেখা ও সংযুক্ত ফাইলসমূহ সম্পাদনা ও অনুমোদনের পর পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুরের ৬৫ বছর পূর্তি ডিজিটাল ও মুদ্রিত স্মরণিকায় প্রকাশিত হতে পারবে।'
                  : 'I grant permission to edit and publish my submitted writing and media in the PLSC Faridpur 65 Years Digital & Print Souvenir.'}
              </span>
            </label>

            {featureFlags.require_captcha_challenge && (
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-amber-200">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="text-xs font-bold text-[#352116]">
                  {isBn ? 'স্প্যাম সুরক্ষা যাচাই:' : 'Security check:'} <strong className="text-[#732824]">{captcha.question}</strong>
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={captchaAnswer}
                  onChange={(e) => setCaptchaAnswer(e.target.value)}
                  placeholder={isBn ? 'উত্তর লিখুন' : 'Answer'}
                  className="w-28 px-3 py-1.5 rounded-lg border border-[#b89b77] bg-white text-sm font-bold"
                />
              </div>
            )}
          </div>

          {submitBusy && (
            <div
              role="status"
              aria-live="polite"
              className="fixed inset-0 z-50 bg-[#24130bb8] backdrop-blur-sm flex items-center justify-center p-4"
            >
              <div className="w-full max-w-md bg-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl p-6 sm:p-7 shadow-2xl text-center space-y-4">
                <div className="relative w-24 h-24 mx-auto flex items-center justify-center">
                  <svg className="w-24 h-24 -rotate-90" viewBox="0 0 96 96">
                    <circle
                      cx="48"
                      cy="48"
                      r="40"
                      stroke="#e5d3b3"
                      strokeWidth="8"
                      fill="none"
                    />
                    <circle
                      cx="48"
                      cy="48"
                      r="40"
                      stroke={uploadProgress.percent >= 100 ? '#059669' : '#732824'}
                      strokeWidth="8"
                      strokeLinecap="round"
                      fill="none"
                      strokeDasharray={251.3}
                      strokeDashoffset={251.3 * (1 - uploadProgress.percent / 100)}
                      style={{ transition: 'stroke-dashoffset 260ms ease, stroke 260ms ease' }}
                    />
                  </svg>
                  <span className="absolute text-xl font-black tabular-nums text-[#352116]">
                    {uploadProgress.percent}%
                  </span>
                </div>

                <div className="space-y-1">
                  <h3 className="text-base sm:text-lg font-black text-[#352116]">
                    {isBn ? 'স্মরণিকা আপলোড হচ্ছে...' : 'Uploading Your Souvenir...'}
                  </h3>
                  <p className="text-xs sm:text-sm font-semibold text-[#732824]">
                    {isBn ? uploadProgress.stageBn : uploadProgress.stageEn}
                  </p>
                </div>

                <div className="w-full h-3 rounded-full bg-[#e6d6bc] overflow-hidden relative">
                  <div
                    className={`h-full rounded-full relative souvenir-progress-shimmer ${
                      uploadProgress.percent >= 100 ? 'bg-emerald-600' : 'bg-[#732824]'
                    }`}
                    style={{
                      width: `${uploadProgress.percent}%`,
                      transition: 'width 260ms ease',
                    }}
                  />
                </div>

                <p className="text-[11px] text-[#69523f]">
                  {isBn
                    ? 'অনুগ্রহ করে পেজটি বন্ধ করবেন না বা রিলোড দেবেন না।'
                    : 'Please keep this page open until saving finishes.'}
                </p>
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitBusy || mediaBusy !== null || recording}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-[#732824] hover:bg-[#5c1e1a] text-amber-50 text-sm font-black shadow-lg disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            {submitBusy
              ? isBn
                ? `আপলোড হচ্ছে (${uploadProgress.percent}%)...`
                : `Uploading (${uploadProgress.percent}%)...`
              : isBn
                ? 'স্মরণিকা জমা দিন'
                : 'Submit Souvenir Contribution'}
          </button>
        </form>
      </div>
    );
  }

  // ── MODE: TRACK STATUS & SECURE EDIT ─────────────────────────────────────────
  return (
    <div className="max-w-4xl mx-auto my-5 space-y-5">
      <div className="bg-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl p-5 sm:p-8 shadow-2xl text-[#352116] space-y-5">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-[#352116]">
            {isBn ? 'জমা দেওয়া স্মরণিকার অবস্থা দেখুন ও সম্পাদনা করুন' : 'Track Submission Status & Secure Edit'}
          </h2>
          <p className="text-xs sm:text-sm text-[#69523f] mt-1">
            {isBn
              ? 'Tracking ID দিয়ে আপনার স্মরণিকার অবস্থা জানুন। লেখা পরিবর্তন বা সংশোধন করতে চাইলে সাথে আপনার গোপন এডিটিং টোকেনটি দিন।'
              : 'Check your submission status using Tracking ID. Enter your Private Editing Credential to safely edit or revise it.'}
          </p>
        </div>

        <form onSubmit={handleCheckStatus} className="flex flex-wrap gap-2.5">
          <input
            type="text"
            required
            value={trackInput}
            onChange={(e) => setTrackInput(e.target.value.toUpperCase())}
            placeholder="SUV-2027-XXXXXX"
            className="flex-1 min-w-[220px] px-4 py-2.5 rounded-xl border border-[#b89b77] bg-white font-mono text-sm font-bold"
          />
          <button
            type="submit"
            disabled={trackBusy}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#732824] text-amber-50 text-sm font-bold"
          >
            <Search className="w-4 h-4" />
            {trackBusy ? (isBn ? 'খোঁজা হচ্ছে...' : 'Checking...') : isBn ? 'অবস্থা দেখুন' : 'Check Status'}
          </button>
        </form>

        {trackError && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
            {trackError}
          </div>
        )}

        {statusRecord && (
          <div className="bg-white rounded-xl border border-[#c9ae87] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <p className="text-xs font-mono text-slate-500">{statusRecord.trackingId}</p>
                <h3 className="text-lg font-black text-slate-900">{statusRecord.title}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isBn ? 'জমা:' : 'Submitted:'} {formatDhakaDateTime(statusRecord.createdAt, language)} • Revision #{statusRecord.currentRevisionNumber}
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-black ${
                  statusRecord.moderationStatus === 'approved' && statusRecord.publicationStatus === 'published'
                    ? 'bg-emerald-100 text-emerald-800'
                    : statusRecord.moderationStatus === 'pending'
                      ? 'bg-amber-100 text-amber-900'
                      : statusRecord.moderationStatus === 'rejected'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-sky-100 text-sky-800'
                }`}
              >
                {statusRecord.moderationStatus.toUpperCase()} ({statusRecord.publicationStatus.toUpperCase()})
              </span>
            </div>

            {statusRecord.correctionMessage && (
              <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-xs font-semibold">
                <strong>{isBn ? 'সংশোধনের নির্দেশনা:' : 'Requested Correction:'}</strong> {statusRecord.correctionMessage}
              </div>
            )}
            {statusRecord.rejectionReason && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs font-semibold">
                <strong>{isBn ? 'বাতিলের কারণ:' : 'Rejection Reason:'}</strong> {statusRecord.rejectionReason}
              </div>
            )}

            {/* Unlock Editor via Private Editing Credential */}
            {!unlockedSub && featureFlags.contributor_editing_enabled && (
              <form onSubmit={handleUnlockEdit} className="pt-3 border-t border-slate-100 space-y-2.5">
                <p className="text-xs font-bold text-[#732824] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  {isBn
                    ? 'এই লেখাটি সম্পাদনা বা সংশোধন করতে আপনার গোপন এডিটিং টোকেন দিন:'
                    : 'Enter your Private Editing Credential to edit this submission:'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    required
                    value={editTokenInput}
                    onChange={(e) => setEditTokenInput(e.target.value.toUpperCase())}
                    placeholder="SUV-EDIT-XXXX-XXXX-XXXX"
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl border border-slate-300 font-mono text-xs sm:text-sm"
                  />
                  <button
                    type="submit"
                    disabled={unlockBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    {unlockBusy ? (isBn ? 'যাচাই হচ্ছে...' : 'Verifying...') : isBn ? 'সম্পাদনা খুলুন' : 'Unlock Editor'}
                  </button>
                </div>
                {editError && <p className="text-xs text-red-700 font-bold">{editError}</p>}
              </form>
            )}
          </div>
        )}

        {/* Unlocked Contributor Editor */}
        {unlockedSub && (
          <form onSubmit={handleSaveContributorRevision} className="bg-white rounded-xl border-2 border-emerald-600/40 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-black text-emerald-900">
                {isBn ? 'নিরাপদ লেখক সম্পাদনা প্যানেল' : 'Verified Contributor Editor'}
              </h3>
              <span className="text-xs font-mono text-slate-500">Revision #{unlockedSub.currentRevisionNumber}</span>
            </div>

            {editSavedBanner && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                {editSavedBanner}
              </div>
            )}
            {editError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
                {editError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="text-xs font-bold space-y-1">
                <span>{isBn ? 'নাম' : 'Name'}</span>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold space-y-1">
                <span>{isBn ? 'পরিচয়' : 'Type'}</span>
                <select
                  value={editType}
                  onChange={(e) => setEditType(e.target.value as SouvenirContributorType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="alumni">{isBn ? 'প্রাক্তন শিক্ষার্থী' : 'Alumni'}</option>
                  <option value="current_student">{isBn ? 'বর্তমান শিক্ষার্থী' : 'Current Student'}</option>
                  <option value="current_teacher">{isBn ? 'বর্তমান শিক্ষক' : 'Current Teacher'}</option>
                  <option value="former_teacher">{isBn ? 'প্রাক্তন শিক্ষক' : 'Former Teacher'}</option>
                  <option value="guardian">{isBn ? 'অভিভাবক' : 'Guardian'}</option>
                  <option value="other">{isBn ? 'অন্যান্য' : 'Other'}</option>
                </select>
              </label>
              <label className="text-xs font-bold space-y-1">
                <span>{isBn ? 'ব্যাচ / বর্ষ' : 'Batch'}</span>
                <input
                  type="text"
                  value={editBatch}
                  onChange={(e) => setEditBatch(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold space-y-1">
                <span>{isBn ? 'মোবাইল' : 'Mobile'}</span>
                <input
                  type="tel"
                  required
                  value={editMobile}
                  onChange={(e) => setEditMobile(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold space-y-1">
                <span>{isBn ? 'ইমেইল' : 'Email'}</span>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </label>
              <label className="text-xs font-bold space-y-1">
                <span>{isBn ? 'বিভাগ' : 'Category'}</span>
                <select
                  value={editCat}
                  onChange={(e) => setEditCat(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {isBn ? c.nameBn : c.nameEn}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block text-xs font-bold space-y-1">
              <span>{isBn ? 'শিরোনাম' : 'Title'}</span>
              <input
                type="text"
                required
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold"
              />
            </label>

            <SouvenirRichEditor
              value={editHtml}
              onChange={(html, plain) => {
                setEditHtml(html);
                setEditPlain(plain);
              }}
              language={language}
              mediaPolicy={mediaPolicy}
            />

            {/* Existing & New Attachments */}
            {(unlockedSub.attachments || []).length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700">
                  {isBn ? 'বিদ্যমান ফাইলসমূহ:' : 'Existing Attachments:'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {(unlockedSub.attachments || []).map((att) => {
                    const markedRemove = removeAttIds.includes(att.id);
                    return (
                      <div
                        key={att.id}
                        className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-2 ${
                          markedRemove ? 'bg-red-50 border-red-200 line-through text-red-700' : 'bg-slate-50 border-slate-200'
                        }`}
                      >
                        <span>{att.fileName}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setRemoveAttIds((prev) =>
                              markedRemove ? prev.filter((id) => id !== att.id) : [...prev, att.id]
                            )
                          }
                          className="text-red-600 font-bold"
                        >
                          {markedRemove ? (isBn ? 'রাখুন' : 'Undo') : '×'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-xs font-bold cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{isBn ? 'নতুন ছবি যোগ করুন' : 'Add New Images'}</span>
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={(e) => {
                    handleSelectImages(e.target.files, 'supporting_image', true);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>

              <button
                type="submit"
                disabled={submitBusy}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-black disabled:opacity-50"
              >
                <Send className="w-4 h-4" />
                {submitBusy
                  ? isBn
                    ? 'সংরক্ষণ হচ্ছে...'
                    : 'Resubmitting...'
                  : isBn
                    ? 'সংশোধন পুনঃজমা দিন'
                    : 'Resubmit Revision'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
