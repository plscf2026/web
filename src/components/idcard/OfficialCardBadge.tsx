import React, { useState, useEffect, useId, useMemo, useRef } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Printer,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Share2,
  Download,
} from 'lucide-react';
import { StudentIdCardRecord } from '../../types/idcard';
import { Language } from '../../types';
import { generateStudentQrCodeDataUrl } from '../../utils/studentQrCode';
import {
  CardType,
  resolveCardType,
  buildOfficialCardSvg,
  buildPdfFromCardDataUrl,
  generateOfficialCardImage,
  generateOfficialCardPdf,
  printOfficialCard,
  OfficialCardData,
  convertImageUrlToDataUrl,
  detectMobileDownloadContext,
  MobileDownloadContext,
  triggerBlobDownload,
} from '../../utils/officialCardTemplates';
import { sanitizeSvg } from '../../utils/security';
import { formatCardSerialNumber } from '../../utils/cardSerial';

export interface OfficialCardBadgeProps {
  student: StudentIdCardRecord;
  cardType?: CardType;
  isParentPass?: boolean;
  language?: Language;
  showActions?: boolean;
  className?: string;
  customPhotoSlot?: React.ReactNode;
  isPreview?: boolean;
}

export const OfficialCardBadge: React.FC<OfficialCardBadgeProps> = ({
  student,
  cardType: propCardType,
  isParentPass = false,
  language = 'en',
  showActions = true,
  className = '',
  customPhotoSlot,
  isPreview = false,
}) => {
  const isBangla = language === 'bn';
  const instanceReactId = useId();
  const safeUniqueId = useMemo(
    () => `badge_${instanceReactId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    [instanceReactId]
  );

  const [downloadingType, setDownloadingType] = useState<'pdf' | 'image' | 'print' | null>(null);
  const [successMessage, setSuccessMessage] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [localQrDataUrl, setLocalQrDataUrl] = useState<string>('');
  const [embeddedPhotoDataUrl, setEmbeddedPhotoDataUrl] = useState<string>('');
  const [photoPreloadSettled, setPhotoPreloadSettled] = useState<boolean>(false);
  const [readyMobileFile, setReadyMobileFile] = useState<{
    kind: 'image' | 'pdf';
    blob: Blob;
    blobUrl: string;
    filename: string;
    mimeType: string;
    isInAppWebView: boolean;
  } | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mobileFallbackRef = useRef<HTMLDivElement | null>(null);
  const preparedAssetsRef = useRef<{
    signature: string;
    value: { imageBlob: Blob; imageDataUrl: string; pdfBlob: Blob } | null;
  }>({ signature: '', value: null });

  const showSuccess = (msg: string, durationMs = 5000) => {
    if (feedbackTimerRef.current) {
      clearTimeout(feedbackTimerRef.current);
    }
    setSuccessMessage(msg);
    feedbackTimerRef.current = setTimeout(() => {
      setSuccessMessage('');
      feedbackTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  // Revoke any retained mobile fallback Blob URL on replace or unmount
  useEffect(() => {
    const activeBlobUrl = readyMobileFile?.blobUrl;
    return () => {
      if (activeBlobUrl) {
        try {
          URL.revokeObjectURL(activeBlobUrl);
        } catch {}
      }
    };
  }, [readyMobileFile?.blobUrl]);

  // Keep mobile Save / Share fallback bar visible inside scrollable popups (e.g. PaymentModal)
  useEffect(() => {
    if (readyMobileFile?.blobUrl && mobileFallbackRef.current) {
      try {
        mobileFallbackRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } catch {}
    }
  }, [readyMobileFile?.blobUrl]);

  // Determine actual card design: 'student' | 'alumni' | 'parent'
  const resolvedCardType: CardType =
    isParentPass || propCardType === 'parent'
      ? 'parent'
      : propCardType || resolveCardType(student, false);

  // Parent Pass specifics
  const isParent = resolvedCardType === 'parent';

  // Pre-resolve student or parent photo into standalone Base64 Data URL for on-screen SVG & print rasterization
  useEffect(() => {
    let isCancelled = false;
    const targetPhoto = isParent ? student?.parentPhotoUrl : student?.photoUrl;
    if (targetPhoto && targetPhoto.trim()) {
      if (targetPhoto.startsWith('data:image/')) {
        setEmbeddedPhotoDataUrl(targetPhoto);
        setPhotoPreloadSettled(true);
      } else {
        setPhotoPreloadSettled(false);
        convertImageUrlToDataUrl(targetPhoto)
          .then((dataUri) => {
            if (!isCancelled && dataUri && dataUri.startsWith('data:image/')) {
              setEmbeddedPhotoDataUrl(dataUri);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!isCancelled) setPhotoPreloadSettled(true);
          });
      }
    } else {
      setEmbeddedPhotoDataUrl('');
      setPhotoPreloadSettled(true);
    }
    return () => {
      isCancelled = true;
    };
  }, [student?.photoUrl, student?.parentPhotoUrl, isParent]);

  // Use independent stored Guardian Registration ID & Token when available;
  // fallback only for legacy unmigrated records that have not yet been reissued.
  const parentPassId = student
    ? student.guardianRegistrationId ||
      (student.idNumber?.startsWith('PLSCF-') && student.idNumber.includes('-G')
        ? student.idNumber
        : student.idNumber?.startsWith('PAR-')
        ? student.idNumber
        : `PAR-${student.idNumber || student.registrationId || 'ID'}`)
    : 'PAR-ID';
  const parentToken = student
    ? student.guardianQrToken ||
      (student.guardianRegistrationId ? student.qrToken : undefined) ||
      (student.qrToken?.startsWith('P-')
        ? student.qrToken
        : `P-${student.qrToken || 'TOKEN'}`)
    : 'P-TOKEN';

  // Target QR URL
  useEffect(() => {
    let isCancelled = false;
    if (student) {
      const baseUrl =
        typeof window !== 'undefined' && window.location.origin
          ? window.location.origin
          : 'https://plscf2026.reunion.org';
      const targetUrl = isParent
        ? `${baseUrl}/verify-parent-pass?id=${encodeURIComponent(
            parentPassId
          )}&studentId=${encodeURIComponent(student.idNumber || '')}&token=${encodeURIComponent(
            parentToken
          )}`
        : student.verificationUrl?.startsWith('http') && !student.verificationUrl.includes('plscf2026.reunion.org')
        ? student.verificationUrl
        : `${baseUrl}/verify-student-id?id=${encodeURIComponent(
            student.idNumber || student.registrationId || 'ID'
          )}&token=${encodeURIComponent(student.qrToken || 'TOKEN')}`;

      generateStudentQrCodeDataUrl(targetUrl)
        .then((url) => {
          if (!isCancelled) setLocalQrDataUrl(url);
        })
        .catch((err) => {
          console.warn('[OfficialCardBadge] QR code generation notice:', err);
        });
    }
    return () => {
      isCancelled = true;
    };
  }, [student, isParent, parentPassId, parentToken]);

  if (!student) {
    return null;
  }

  const isPreviewCard =
    isPreview ||
    student.idNumber?.includes('PREV') ||
    student.idNumber?.includes('XXXX') ||
    student.registrationId?.includes('PREV') ||
    student.registrationId?.includes('XXXX') ||
    student.qrToken === 'XXXXXX' ||
    student.qrToken === 'PREV27';

  const rawStudentContact =
    student.contactNumber && student.contactNumber !== 'N/A' ? student.contactNumber.trim() : '';
  const rawParentContact =
    (student.parentPhone && student.parentPhone !== 'N/A' ? student.parentPhone.trim() : '') ||
    rawStudentContact;

  const stripBracketYear = (value?: string | null) =>
    (value || '').replace(/\s*\((?:19|20)\d{2}\)\s*$/g, '').trim();

  const resolvedLinkedStudentName =
    student.linkedStudentName?.trim() ||
    (student.studentName && student.studentName !== student.parentName ? student.studentName.trim() : '') ||
    '';

  const resolvedAlumniBatch =
    student.passingYear?.trim() ||
    (student.batchYear && !student.batchYear.startsWith('Class_') && student.batchYear !== 'REVIEW_REQUIRED'
      ? student.batchYear.trim()
      : '');

  const resolvedCurrentClass =
    student.currentClass?.trim() ||
    stripBracketYear(student.batchName) ||
    '';

  const resolvedCurrentAcademicYear =
    student.academicYear?.trim() ||
    student.batchName?.match(/\(((?:19|20)\d{2})\)\s*$/)?.[1] ||
    (student.eventYear ? String(student.eventYear) : '2026');

  // Format data payload for SVG generation
  const cardData: OfficialCardData = {
    cardType: resolvedCardType,
    name: isParent
      ? student.parentName || (isBangla ? 'অভিভাবকের নাম' : 'Guardian Name')
      : student.studentName || (isBangla ? 'আপনার নাম' : 'Your Full Name'),
    classOrBatch: isPreviewCard
      ? isParent
        ? resolvedLinkedStudentName || (isBangla ? 'শিক্ষার্থীর নাম' : 'Student Name')
        : resolvedCardType === 'alumni'
        ? resolvedAlumniBatch || '2018'
        : resolvedCurrentClass || 'Class X'
      : isParent
      ? resolvedLinkedStudentName || 'Verified Student'
      : resolvedCardType === 'alumni'
      ? resolvedAlumniBatch || 'N/A'
      : resolvedCurrentClass || 'Class',
    yearOrSession: isPreviewCard
      ? isParent
        ? student.parentRelation?.trim() || (isBangla ? 'অভিভাবক' : 'Guardian')
        : resolvedCardType === 'alumni'
        ? student.lastClassAttended?.trim() || 'SSC'
        : resolvedCurrentAcademicYear || '2026'
      : isParent
      ? student.parentRelation?.trim() || 'Guardian'
      : resolvedCardType === 'alumni'
      ? student.lastClassAttended?.trim() || 'N/A'
      : resolvedCurrentAcademicYear || '2026',
    mobile: isPreviewCard
      ? '01XXXXXXXXX'
      : isParent
      ? rawParentContact || 'Verified Pass'
      : rawStudentContact || 'Verified Pass',
    gender: isPreviewCard ? undefined : student.gender,
    token: isPreviewCard
      ? 'XXXXXX'
      : isParent
      ? parentToken
      : student.qrToken || 'TOKEN',
    cardSerialNumber: isPreviewCard
      ? 450
      : isParent
      ? student.guardianCardSerialNumber
      : student.cardSerialNumber,
    cardSerialFormatted: isPreviewCard
      ? '00450'
      : formatCardSerialNumber(
          isParent ? student.guardianCardSerialNumber : student.cardSerialNumber
        ) || 'PENDING',
    registrationId: isPreviewCard
      ? 'PLSC-XXXX-XXXX'
      : isParent
      ? parentPassId
      : student.idNumber || student.registrationId || 'N/A',
    photoUrl: embeddedPhotoDataUrl || (isParent ? student.parentPhotoUrl || '' : student.photoUrl || ''),
    qrDataUrl: localQrDataUrl || '',
    uniqueId: safeUniqueId,
    isPreview: isPreviewCard,
  };

  const svgContent = buildOfficialCardSvg(cardData);

  const cardAssetSignature = [
    cardData.cardType || '',
    cardData.name,
    cardData.classOrBatch || '',
    String(cardData.yearOrSession ?? ''),
    cardData.mobile || '',
    cardData.gender || '',
    cardData.token || '',
    cardData.cardSerialFormatted || '',
    cardData.registrationId || '',
    cardData.photoUrl || '',
    cardData.qrDataUrl || '',
    String(Boolean(cardData.isPreview)),
  ].join('|');

  // Pre-generate PNG & PDF Blobs silently on mobile once card photo & QR settle
  // so Download Photo / Download PDF run synchronously inside the tap gesture
  // (preserving transient UserActivation for iOS Safari / CriOS Web Share & Android Chrome).
  useEffect(() => {
    const mobileCtx = detectMobileDownloadContext();
    if (!mobileCtx.isMobile || !showActions || isPreviewCard || !localQrDataUrl || !photoPreloadSettled) {
      return;
    }
    if (preparedAssetsRef.current.signature === cardAssetSignature && preparedAssetsRef.current.value) {
      return;
    }

    let isCancelled = false;
    preparedAssetsRef.current = { signature: cardAssetSignature, value: null };
    const warmupTimer = setTimeout(() => {
      generateOfficialCardImage(cardData)
        .then(({ dataUrl, blob }) => {
          if (isCancelled) return;
          const { pdfBlob } = buildPdfFromCardDataUrl(dataUrl, { includeDataUri: false });
          if (!isCancelled) {
            preparedAssetsRef.current = {
              signature: cardAssetSignature,
              value: { imageBlob: blob, imageDataUrl: dataUrl, pdfBlob },
            };
          }
        })
        .catch(() => {
          // Non-fatal: click handlers still generate on demand if warm-up fails
        });
    }, 250);

    return () => {
      isCancelled = true;
      clearTimeout(warmupTimer);
    };
  }, [cardAssetSignature, showActions, isPreviewCard, localQrDataUrl, photoPreloadSettled]);

  const safeFilename = `${
    isParent ? 'Parent_Pass' : resolvedCardType === 'alumni' ? 'Alumni_Card' : 'Student_ID'
  }_${(isParent ? parentPassId : (student.idNumber || student.registrationId || 'card')).replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  const getMobileReadyMessage = (kind: 'image' | 'pdf', autoTriggered: boolean) => {
    if (autoTriggered) {
      return isBangla
        ? kind === 'pdf'
          ? 'PDF ডাউনলোড শুরু হয়েছে — সেভ না হলে নিচের অপশন ট্যাপ করুন।'
          : 'ছবি ডাউনলোড শুরু হয়েছে — সেভ না হলে নিচের অপশন ট্যাপ করুন।'
        : kind === 'pdf'
        ? 'Card PDF download started — tap Save / Share below if not saved.'
        : 'Card photo download started — tap Save / Share below if not saved.';
    }
    return isBangla
      ? kind === 'pdf'
        ? 'PDF প্রস্তুত — সেভ বা শেয়ার করতে নিচের বাটনে ট্যাপ করুন।'
        : 'ছবি প্রস্তুত — সেভ বা শেয়ার করতে নিচের বাটনে ট্যাপ করুন।'
      : kind === 'pdf'
      ? 'Card PDF ready — tap Share / Save or Open / Save below.'
      : 'Card image ready — tap Share / Save or Open / Save below.';
  };

  const deliverMobileFile = (
    kind: 'image' | 'pdf',
    blob: Blob,
    existingBlobUrl: string | null,
    filename: string,
    mimeType: string,
    mobileCtx: MobileDownloadContext,
    fromSyncTap: boolean
  ) => {
    // On iOS (Safari / CriOS) & In-App WebViews, synchronous Web Share Level 2 inside
    // the tap gesture allows saving directly to Photos ("Save Image") or Files ("Save to Files").
    if (
      fromSyncTap &&
      (mobileCtx.isIOS || mobileCtx.isInAppWebView) &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        const file = new File([blob], filename, { type: mimeType });
        const canShare =
          typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
        if (canShare) {
          const sharePromise = navigator.share({
            files: [file],
            title: filename,
          });
          const shareBlobUrl =
            existingBlobUrl ||
            ((typeof window !== 'undefined' && ((window as any).URL || (window as any).webkitURL)) || URL).createObjectURL(blob);
          setReadyMobileFile({
            kind,
            blob,
            blobUrl: shareBlobUrl,
            filename,
            mimeType,
            isInAppWebView: mobileCtx.isInAppWebView,
          });
          sharePromise
            .then(() => {
              showSuccess(
                isBangla
                  ? kind === 'pdf'
                    ? 'অফিসিয়াল PDF সেভ / শেয়ার হয়েছে!'
                    : 'কার্ডের ছবি সেভ / শেয়ার হয়েছে!'
                  : kind === 'pdf'
                  ? 'Card PDF saved / shared!'
                  : 'ID Card Photo saved / shared!'
              );
            })
            .catch((shareErr: any) => {
              if (shareErr?.name === 'AbortError') {
                showSuccess(getMobileReadyMessage(kind, false));
                return;
              }
              if (!mobileCtx.isInAppWebView) {
                triggerBlobDownload(blob, filename, { skipAutoRevoke: true });
              }
              showSuccess(getMobileReadyMessage(kind, false));
            });
          return;
        }
      } catch {
        // Fall through to Blob download & visible fallback bar
      }
    }

    const blobUrl =
      existingBlobUrl ||
      triggerBlobDownload(blob, filename, {
        skipAutoRevoke: true,
      }).blobUrl;

    setReadyMobileFile({
      kind,
      blob,
      blobUrl,
      filename,
      mimeType,
      isInAppWebView: mobileCtx.isInAppWebView,
    });

    const directDownloadAttempted = fromSyncTap && !mobileCtx.isIOS && !mobileCtx.isInAppWebView;
    showSuccess(getMobileReadyMessage(kind, directDownloadAttempted));
  };

  const handlePrint = async () => {
    try {
      setDownloadingType('print');
      setErrorMessage('');
      await printOfficialCard(
        cardData,
        `${isParent ? 'Parent Pass' : resolvedCardType === 'alumni' ? 'Alumni Card' : 'Student ID'} - ${cardData.name}`
      );
      showSuccess(isBangla ? 'প্রিন্ট ডায়ালগ প্রস্তুত!' : 'Print dialog ready!', 4000);
    } catch (err: any) {
      console.error('[OfficialCardBadge] Print error:', err);
      setErrorMessage(isBangla ? 'প্রিন্ট করতে সমস্যা হয়েছে।' : 'Unable to initialize printer.');
    } finally {
      setDownloadingType(null);
    }
  };

  const handleDownloadPhoto = async () => {
    const filename = `${safeFilename}.png`;
    const mobileCtx = detectMobileDownloadContext();

    // Synchronous mobile fast-path preserves UserActivation across iOS Safari, CriOS, & Android Chrome
    if (
      mobileCtx.isMobile &&
      preparedAssetsRef.current.signature === cardAssetSignature &&
      preparedAssetsRef.current.value
    ) {
      setErrorMessage('');
      deliverMobileFile(
        'image',
        preparedAssetsRef.current.value.imageBlob,
        null,
        filename,
        'image/png',
        mobileCtx,
        true
      );
      return;
    }

    try {
      setDownloadingType('image');
      setErrorMessage('');
      const { blob } = await generateOfficialCardImage(cardData);
      const { blobUrl } = triggerBlobDownload(blob, filename, {
        skipAutoRevoke: mobileCtx.isMobile,
      });

      if (mobileCtx.isMobile) {
        deliverMobileFile('image', blob, blobUrl, filename, 'image/png', mobileCtx, false);
        return;
      }

      showSuccess(
        isBangla ? 'কার্ডের ছবি সফলভাবে ডাউনলোড হয়েছে!' : 'ID Card Photo downloaded successfully!',
        4000
      );
    } catch (err: any) {
      console.error('[OfficialCardBadge] Photo download error:', err);
      setErrorMessage(isBangla ? 'ছবি ডাউনলোড ব্যর্থ হয়েছে।' : 'Failed to download card photo.');
    } finally {
      setDownloadingType(null);
    }
  };

  const handleDownloadPdf = async () => {
    const filename = `${safeFilename}.pdf`;
    const mobileCtx = detectMobileDownloadContext();

    // Synchronous mobile fast-path preserves UserActivation across iOS Safari, CriOS, & Android Chrome
    if (
      mobileCtx.isMobile &&
      preparedAssetsRef.current.signature === cardAssetSignature &&
      preparedAssetsRef.current.value
    ) {
      setErrorMessage('');
      deliverMobileFile(
        'pdf',
        preparedAssetsRef.current.value.pdfBlob,
        null,
        filename,
        'application/pdf',
        mobileCtx,
        true
      );
      return;
    }

    try {
      setDownloadingType('pdf');
      setErrorMessage('');
      const { pdfBlob } = await generateOfficialCardPdf(cardData);
      const { blobUrl } = triggerBlobDownload(pdfBlob, filename, {
        skipAutoRevoke: mobileCtx.isMobile,
      });

      if (mobileCtx.isMobile) {
        deliverMobileFile('pdf', pdfBlob, blobUrl, filename, 'application/pdf', mobileCtx, false);
        return;
      }

      showSuccess(
        isBangla ? 'অফিসিয়াল PDF সফলভাবে ডাউনলোড হয়েছে!' : 'Print-ready PDF downloaded successfully!',
        4000
      );
    } catch (err: any) {
      console.error('[OfficialCardBadge] PDF download error:', err);
      setErrorMessage(isBangla ? 'PDF ডাউনলোড ব্যর্থ হয়েছে।' : 'Failed to download card PDF.');
    } finally {
      setDownloadingType(null);
    }
  };

  // Synchronous user-gesture Web Share handler for iOS Safari / Android WebViews
  const handleMobileShareFile = () => {
    if (!readyMobileFile || typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      return;
    }
    try {
      const file = new File([readyMobileFile.blob], readyMobileFile.filename, {
        type: readyMobileFile.mimeType,
      });
      if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
        triggerBlobDownload(readyMobileFile.blob, readyMobileFile.filename, {
          skipAutoRevoke: true,
        });
        return;
      }
      navigator
        .share({
          files: [file],
          title: readyMobileFile.filename,
        })
        .catch((err: any) => {
          if (err?.name === 'AbortError') return;
          triggerBlobDownload(readyMobileFile.blob, readyMobileFile.filename, {
            skipAutoRevoke: true,
          });
        });
    } catch {
      triggerBlobDownload(readyMobileFile.blob, readyMobileFile.filename, {
        skipAutoRevoke: true,
      });
    }
  };

  return (
    <div className={`flex flex-col items-center select-none ${className}`}>
      {/* Official Tag Badge */}
      <div className="mb-2 flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider shadow-2xs border">
        {isParent ? (
          <span className="text-emerald-800 bg-emerald-100 border-emerald-300 px-2 py-0.5 rounded-full flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            {isBangla ? 'অফিসিয়াল অভিভাবক পাস' : 'Official Parent / Guardian Pass'}
          </span>
        ) : resolvedCardType === 'alumni' ? (
          <span className="text-rose-900 bg-rose-100 border-rose-300 px-2 py-0.5 rounded-full flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-rose-800" />
            {isBangla ? 'অ্যালুমনাই মেম্বার আইডি কার্ড' : 'Alumni Member ID Card'}
          </span>
        ) : (
          <span className="text-sky-900 bg-sky-100 border-sky-300 px-2 py-0.5 rounded-full flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-sky-700" />
            {isBangla ? 'বর্তমান শিক্ষার্থী আইডি কার্ড' : 'Current Student ID Card'}
          </span>
        )}
      </div>

      {/* SVG Card Container */}
      <div className="relative w-full max-w-[300px] sm:max-w-[320px] aspect-[60/90] rounded-2xl shadow-2xl overflow-hidden border border-slate-300/80 bg-white">
        {/* Render Vector SVG Card */}
        <div
          className="w-full h-full [&>svg]:w-full [&>svg]:h-full [&>svg]:block"
          dangerouslySetInnerHTML={{ __html: sanitizeSvg(svgContent) }}
        />

        {/* Live Synchronized Photo Overlay if custom slot provided (e.g. active camera stream) */}
        {customPhotoSlot && (
          <div
            className="absolute z-20 pointer-events-none overflow-hidden"
            style={{
              top: '32.15%',
              left: '36.67%',
              width: '26.67%',
              height: '18.37%',
              borderRadius: '9%',
            }}
          >
            {customPhotoSlot}
          </div>
        )}
      </div>

      {/* Success / Error Feedback */}
      {successMessage && (
        <div className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 shadow-2xs">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{successMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 px-3 py-1.5 rounded-xl border border-rose-200 shadow-2xs">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Print & Download Action Buttons */}
      {showActions && (
        <div className="mt-4 flex flex-col gap-2 w-full max-w-[300px] sm:max-w-[320px]">
          {/* Primary Action: Print ID Card Photo */}
          <button
            type="button"
            onClick={handlePrint}
            disabled={downloadingType !== null}
            className={`w-full py-3 px-4 rounded-xl text-white font-bold text-xs sm:text-sm shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2 border disabled:opacity-60 active:scale-98 ${
              isParent
                ? 'bg-gradient-to-r from-emerald-900 via-teal-900 to-emerald-800 hover:from-emerald-800 hover:to-teal-800 border-emerald-700'
                : resolvedCardType === 'alumni'
                ? 'bg-gradient-to-r from-rose-950 via-rose-900 to-amber-950 hover:from-rose-900 hover:to-amber-900 border-rose-800'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-700'
            }`}
          >
            {downloadingType === 'print' ? (
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
            ) : (
              <Printer className="w-4 h-4 text-amber-400" />
            )}
            <span>
              {isBangla
                ? isParent
                  ? 'অভিভাবক পাস প্রিন্ট করুন'
                  : 'আইডি কার্ড প্রিন্ট করুন'
                : isParent
                ? 'Print Parent Pass Photo'
                : 'Print ID Card Photo'}
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            {/* Download Photo Button */}
            <button
              type="button"
              onClick={handleDownloadPhoto}
              disabled={downloadingType !== null}
              className={`py-2.5 px-3 rounded-xl text-white font-bold text-xs shadow-md transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60 active:scale-95 ${
                isParent
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : resolvedCardType === 'alumni'
                  ? 'bg-rose-800 hover:bg-rose-900'
                  : 'bg-gradient-to-r from-sky-600 to-blue-700 hover:from-sky-700 hover:to-blue-800'
              }`}
            >
              {downloadingType === 'image' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
              ) : (
                <ImageIcon className="w-3.5 h-3.5 text-white" />
              )}
              <span>{isBangla ? 'ছবি ডাউনলোড' : 'Download Photo'}</span>
            </button>

            {/* Download PDF Button */}
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingType !== null}
              className="py-2.5 px-3 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 font-bold text-xs shadow-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60 active:scale-95"
            >
              {downloadingType === 'pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-amber-600" />
              )}
              <span>{isBangla ? 'PDF ডাউনলোড' : 'Download PDF'}</span>
            </button>
          </div>

          {/* Mobile 1-Tap Save / Share Fallback Bar (shown only on mobile browsers after generating file) */}
          {readyMobileFile && (
            <div
              ref={mobileFallbackRef}
              data-testid="mobile-download-fallback"
              className="mt-1 p-2.5 rounded-xl bg-slate-100 border border-slate-200 flex flex-col gap-2 text-center"
            >
              <span className="text-[11px] font-semibold text-slate-600">
                {isBangla
                  ? 'ফোনে সরাসরি সেভ না হলে নিচের অপশন ব্যবহার করুন:'
                  : "Didn't auto-save on mobile? Tap directly below:"}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={readyMobileFile.blobUrl}
                  download={readyMobileFile.isInAppWebView ? undefined : readyMobileFile.filename}
                  className="flex-1 py-2 px-2.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center justify-center gap-1 shadow-2xs"
                >
                  <Download className="w-3.5 h-3.5 text-[#0284C7]" />
                  <span>{isBangla ? 'ওপেন / সেভ' : 'Open / Save'}</span>
                </a>
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={handleMobileShareFile}
                    className="flex-1 py-2 px-2.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow-2xs cursor-pointer"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{isBangla ? 'শেয়ার / গ্যালারি' : 'Share / Save'}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
