import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  ZoomIn,
  ZoomOut,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Image as ImageIcon,
  RotateCcw,
} from 'lucide-react';
import { CommitteeMember, Language } from '../../types';
import { CommitteeService } from '../../services/committeeService';
import { CommitteeMemberAvatar } from './CommitteeMemberAvatar';

interface CommitteePhotoCropModalProps {
  member: CommitteeMember;
  language: Language;
  onClose: () => void;
  onSaved: (updatedUrl: string, storagePath?: string) => void;
}

const CROP_OUTPUT_SIZE = 600;

export const CommitteePhotoCropModal: React.FC<CommitteePhotoCropModalProps> = ({
  member,
  language,
  onClose,
  onSaved,
}) => {
  const isBn = language === 'bn';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedSrc, setSelectedSrc] = useState<string | null>(null);
  const [loadedImage, setLoadedImage] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [offsetY, setOffsetY] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; origX: number; origY: number } | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isUploading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, isUploading]);

  useEffect(() => {
    if (!selectedSrc) {
      setLoadedImage(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      setLoadedImage(img);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
    };
    img.onerror = () => {
      setErrorMsg(isBn ? 'ছবিটি লোড করা যায়নি। অনুগ্রহ করে অন্য ছবি বেছে নিন।' : 'Could not decode image file.');
      setSelectedSrc(null);
    };
    img.src = selectedSrc;
  }, [selectedSrc, isBn]);

  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !loadedImage) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 240;
    canvas.width = size;
    canvas.height = size;
    ctx.clearRect(0, 0, size, size);

    const imgW = loadedImage.naturalWidth || loadedImage.width;
    const imgH = loadedImage.naturalHeight || loadedImage.height;
    const baseScale = Math.max(size / imgW, size / imgH);
    const drawW = imgW * baseScale * zoom;
    const drawH = imgH * baseScale * zoom;
    const dx = (size - drawW) / 2 + offsetX;
    const dy = (size - drawH) / 2 + offsetY;

    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(loadedImage, dx, dy, drawW, drawH);
  }, [loadedImage, zoom, offsetX, offsetY]);

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg('');
    setInfoMsg('');

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setErrorMsg(isBn ? 'কেবল JPG, PNG বা WebP ফাইল আপলোড করা যাবে।' : 'Only JPG, PNG, or WebP images are allowed.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg(isBn ? 'ছবির আকার সর্বোচ্চ ৫ মেগাবাইট হতে পারবে।' : 'Image file must be 5 MB or smaller.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSelectedSrc(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const renderCroppedBlob = async (): Promise<Blob | null> => {
    if (!loadedImage) return null;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = CROP_OUTPUT_SIZE;
    outCanvas.height = CROP_OUTPUT_SIZE;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return null;

    const previewRatio = CROP_OUTPUT_SIZE / 240;
    const imgW = loadedImage.naturalWidth || loadedImage.width;
    const imgH = loadedImage.naturalHeight || loadedImage.height;
    const baseScale = Math.max(CROP_OUTPUT_SIZE / imgW, CROP_OUTPUT_SIZE / imgH);
    const drawW = imgW * baseScale * zoom;
    const drawH = imgH * baseScale * zoom;
    const dx = (CROP_OUTPUT_SIZE - drawW) / 2 + offsetX * previewRatio;
    const dy = (CROP_OUTPUT_SIZE - drawH) / 2 + offsetY * previewRatio;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CROP_OUTPUT_SIZE, CROP_OUTPUT_SIZE);
    ctx.drawImage(loadedImage, dx, dy, drawW, drawH);

    return new Promise((resolve) => {
      outCanvas.toBlob((blob) => resolve(blob), 'image/webp', 0.9);
    });
  };

  const handleSaveCroppedPhoto = async () => {
    if (!loadedImage) return;
    setErrorMsg('');
    setIsUploading(true);
    try {
      const croppedBlob = await renderCroppedBlob();
      if (!croppedBlob) {
        setErrorMsg(isBn ? 'ছবি ক্রপ করতে সমস্যা হয়েছে।' : 'Failed to process cropped photo.');
        setIsUploading(false);
        return;
      }

      const fileToUpload = new File([croppedBlob], `${member.id || 'member'}.webp`, {
        type: 'image/webp',
      });

      const uploadRes = await CommitteeService.uploadMemberPhoto(fileToUpload, member.id || member.name);
      if (!uploadRes.success || !uploadRes.publicUrl) {
        setErrorMsg(uploadRes.error || (isBn ? 'ছবি আপলোড ব্যর্থ হয়েছে।' : 'Upload failed.'));
        setIsUploading(false);
        return;
      }

      const dbRes = await CommitteeService.updateMemberPhotoAsync(
        member.id,
        uploadRes.publicUrl,
        uploadRes.storagePath
      );

      if (!dbRes.success) {
        setErrorMsg(dbRes.error || (isBn ? 'ডাটাবেজে ছবি সংরক্ষণ ব্যর্থ হয়েছে।' : 'Failed to save photo URL to database.'));
        setIsUploading(false);
        return;
      }

      setInfoMsg(
        isBn
          ? `ছবি সফলভাবে আপলোড হয়েছে (${Math.max(1, Math.round((uploadRes.sizeBytes || 0) / 1024))} KB)`
          : `Photo optimized & saved (${Math.max(1, Math.round((uploadRes.sizeBytes || 0) / 1024))} KB)`
      );
      onSaved(uploadRes.publicUrl, uploadRes.storagePath);
    } catch (err: any) {
      setErrorMsg(err?.message || (isBn ? 'অপ্রত্যাশিত ত্রুটি।' : 'Unexpected upload error.'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemovePhoto = async () => {
    if (!member.img && !selectedSrc) return;
    setErrorMsg('');
    setIsUploading(true);
    try {
      if (member.img) {
        const res = await CommitteeService.updateMemberPhotoAsync(member.id, '', '');
        if (!res.success) {
          setErrorMsg(res.error || (isBn ? 'ছবি অপসারণ ব্যর্থ হয়েছে।' : 'Failed to remove photo.'));
          setIsUploading(false);
          return;
        }
      }
      onSaved('', '');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to remove photo.');
    } finally {
      setIsUploading(false);
    }
  };

  const startDrag = (clientX: number, clientY: number) => {
    setIsDragging(true);
    dragStartRef.current = { x: clientX, y: clientY, origX: offsetX, origY: offsetY };
  };

  const moveDrag = (clientX: number, clientY: number) => {
    if (!isDragging || !dragStartRef.current) return;
    const maxOffset = Math.max(40, zoom * 90);
    const nextX = Math.max(-maxOffset, Math.min(maxOffset, dragStartRef.current.origX + (clientX - dragStartRef.current.x)));
    const nextY = Math.max(-maxOffset, Math.min(maxOffset, dragStartRef.current.origY + (clientY - dragStartRef.current.y)));
    setOffsetX(nextX);
    setOffsetY(nextY);
  };

  const endDrag = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/65 backdrop-blur-xs overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isUploading) onClose();
      }}
    >
      <div className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4 my-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="p-2 rounded-xl bg-sky-100 text-[#0284C7] shrink-0">
              <ImageIcon className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h3 className="font-extrabold text-slate-900 text-sm sm:text-base truncate">
                {isBn ? 'সদস্যের ছবি আপলোড ও ক্রপ' : 'Upload & Crop Member Photo'}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">{member.name}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isUploading}
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Interactive Crop / Preview Stage */}
        <div className="flex flex-col items-center space-y-3 py-2">
          {loadedImage ? (
            <>
              <div
                className="relative w-60 h-60 rounded-2xl overflow-hidden border-2 border-sky-200 bg-slate-100 shadow-inner cursor-move touch-none select-none"
                onMouseDown={(e) => startDrag(e.clientX, e.clientY)}
                onMouseMove={(e) => moveDrag(e.clientX, e.clientY)}
                onMouseUp={endDrag}
                onMouseLeave={endDrag}
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  if (t) startDrag(t.clientX, t.clientY);
                }}
                onTouchMove={(e) => {
                  const t = e.touches[0];
                  if (t) moveDrag(t.clientX, t.clientY);
                }}
                onTouchEnd={endDrag}
              >
                <canvas ref={previewCanvasRef} className="w-full h-full block" />
                <div className="pointer-events-none absolute inset-0 rounded-full border-2 border-white/80 shadow-[0_0_0_9999px_rgba(15,23,42,0.38)]" />
              </div>

              <div className="w-full flex items-center gap-2.5 px-2">
                <ZoomOut className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  type="range"
                  min={1}
                  max={2.8}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                  className="flex-1 accent-[#0284C7] cursor-pointer"
                  aria-label="Zoom"
                />
                <ZoomIn className="w-4 h-4 text-slate-400 shrink-0" />
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setOffsetX(0);
                    setOffsetY(0);
                  }}
                  className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 cursor-pointer"
                  title={isBn ? 'রিসেট ক্রপ' : 'Reset Crop'}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                {isBn ? 'ড্র্যাগ করে মুখ মাঝখানে আনুন এবং জুম সমন্বয় করুন' : 'Drag to reposition photo & adjust zoom slider'}
              </p>
            </>
          ) : (
            <div className="flex flex-col items-center gap-3 py-3">
              <div className="w-28 h-28 rounded-full overflow-hidden border-2 border-[#0284C7] shadow-md bg-slate-100">
                <CommitteeMemberAvatar src={member.img} name={member.name} />
              </div>
              <p className="text-xs text-slate-500 text-center max-w-xs">
                {member.img
                  ? isBn
                    ? 'নতুন ছবি বাছাই করে পরিবর্তন করুন অথবা বর্তমান ছবি মুছুন।'
                    : 'Choose a new image to replace, or remove the existing photo.'
                  : isBn
                  ? 'বর্তমানে ডিফল্ট অ্যাভাটার ব্যবহৃত হচ্ছে। JPG, PNG বা WebP (সর্বোচ্চ ৫ MB) আপলোড করুন।'
                  : 'Currently showing default avatar. Upload a JPG, PNG, or WebP photo (max 5 MB).'}
              </p>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleSelectFile}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              disabled={isUploading}
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-xl bg-sky-50 hover:bg-sky-100 text-[#0284C7] border border-sky-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {loadedImage
                  ? isBn
                    ? 'অন্য ছবি বাছাই'
                    : 'Choose Another'
                  : member.img
                  ? isBn
                    ? 'ছবি পরিবর্তন করুন'
                    : 'Replace Photo'
                  : isBn
                  ? 'ছবি বাছাই করুন'
                  : 'Select Photo'}
              </span>
            </button>

            {member.img && (
              <button
                type="button"
                disabled={isUploading}
                onClick={handleRemovePhoto}
                className="px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isBn ? 'ছবি মুছুন' : 'Remove Photo'}</span>
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {infoMsg && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{infoMsg}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            disabled={isUploading}
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            {isBn ? 'বন্ধ করুন' : 'Cancel'}
          </button>

          {loadedImage && (
            <button
              type="button"
              disabled={isUploading}
              onClick={handleSaveCroppedPhoto}
              className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
              <span>{isUploading ? (isBn ? 'আপলোড হচ্ছে...' : 'Uploading...') : isBn ? 'আপলোড ও সেভ করুন' : 'Crop & Save Photo'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
