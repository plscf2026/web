import React, { useState } from 'react';
import { ZoomIn, X } from 'lucide-react';
import { RegistrationRecord } from '../../types';
import { DEFAULT_STUDENT_AVATAR_PLACEHOLDER } from '../../services/studentPhotoStorageService';

interface ScanResultProfileCardProps {
  student: RegistrationRecord;
  /** Category pill text (e.g., 'Former Student', '🎓 Former Student'). */
  categoryLabel: string;
  /** Tailwind text color class for the Registration ID (e.g., 'text-indigo-600'). */
  idAccentClass?: string;
  /** Tailwind classes for the Token pill. */
  tokenBadgeClass?: string;
  /** Prefix label for batch (defaults to 'Batch:'). */
  batchPrefix?: string;
  /** Prefix label for passing year (defaults to 'Passing Year:'). */
  passingYearPrefix?: string;
  /** Optional 'Official Photo' badge beneath the portrait. */
  showOfficialPhotoBadge?: boolean;
  /** Layout variant: stacked portrait in modals, responsive split on wider inline panels. */
  layout?: 'modal' | 'inline';
}

/**
 * High-visibility scan-result profile card featuring a large portrait photo preview
 * with tap-to-zoom support and cleanly aligned Name, Registration ID, Batch, and Token.
 */
export const ScanResultProfileCard: React.FC<ScanResultProfileCardProps> = ({
  student,
  categoryLabel,
  idAccentClass = 'text-indigo-600',
  tokenBadgeClass = 'text-amber-900 bg-amber-100/80 border-amber-300',
  batchPrefix = 'Batch:',
  passingYearPrefix = 'Passing Year:',
  showOfficialPhotoBadge = false,
  layout = 'modal',
}) => {
  const [isPhotoZoomed, setIsPhotoZoomed] = useState(false);
  const photoSrc = student.photoUrl || DEFAULT_STUDENT_AVATAR_PLACEHOLDER;
  const isInline = layout === 'inline';

  return (
    <>
      <div
        className={`bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden ${
          isInline ? 'sm:flex sm:items-stretch' : ''
        }`}
      >
        {/* Large Profile Photo Showcase */}
        <div
          className={`bg-slate-50/90 border-b border-slate-100 px-4 pt-4 pb-3.5 flex flex-col items-center justify-center ${
            isInline ? 'sm:border-b-0 sm:border-r sm:p-4 sm:shrink-0' : ''
          }`}
        >
          <button
            type="button"
            onClick={() => setIsPhotoZoomed(true)}
            className={`group relative rounded-2xl overflow-hidden border-2 border-white shadow-md ring-1 ring-slate-200 bg-slate-100 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
              isInline ? 'w-44 h-48 sm:w-44 sm:h-52' : 'w-44 h-48 sm:w-48 sm:h-52'
            }`}
            aria-label={`Enlarge photo of ${student.fullName}`}
            title="Tap to enlarge photo"
          >
            <img
              src={photoSrc}
              alt={student.fullName}
              onError={(e) => {
                if (e.currentTarget.src !== DEFAULT_STUDENT_AVATAR_PLACEHOLDER) {
                  e.currentTarget.src = DEFAULT_STUDENT_AVATAR_PLACEHOLDER;
                }
              }}
              className="w-full h-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02]"
            />
            <span className="absolute bottom-2 right-2 p-1.5 rounded-lg bg-slate-900/75 text-white backdrop-blur-xs shadow-xs opacity-85 group-hover:opacity-100 transition-opacity">
              <ZoomIn className="w-3.5 h-3.5" />
            </span>
          </button>

          {showOfficialPhotoBadge && (
            <span className="mt-2.5 px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-[9px] font-bold uppercase tracking-wider">
              Official Photo
            </span>
          )}
        </div>

        {/* Core Identity Header + Aligned Details Grid */}
        <div
          className={`p-4 flex-1 min-w-0 flex flex-col justify-center space-y-3 ${
            isInline ? 'sm:p-5' : ''
          }`}
        >
          <div className={`space-y-1.5 ${isInline ? 'text-center sm:text-left' : 'text-center'}`}>
            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-900 text-white">
              {categoryLabel}
            </span>

            <h4 className="text-xl font-black text-slate-900 leading-snug break-words">
              {student.fullName}
            </h4>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70">
            <div className="grid grid-cols-2 gap-3 px-3.5 py-2.5 items-center">
              <div className="min-w-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  Registration ID
                </span>
                <span
                  className={`font-mono text-xs sm:text-sm font-black block truncate mt-0.5 ${idAccentClass}`}
                >
                  {student.id}
                </span>
              </div>

              <div className="text-right">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                  TOKEN
                </span>
                <span
                  className={`inline-block mt-0.5 font-mono text-xs font-black tracking-widest px-2.5 py-0.5 rounded border ${tokenBadgeClass}`}
                >
                  {student.qrToken}
                </span>
              </div>
            </div>

            <div className="px-3.5 py-2 flex items-center justify-between gap-2 flex-wrap text-xs">
              <span className="text-slate-500 font-medium">
                {batchPrefix} <span className="font-bold text-slate-800">{student.batchName}</span>
              </span>

              {student.passingYear && (
                <span className="text-slate-500 font-medium">
                  {passingYearPrefix}{' '}
                  <span className="font-bold text-slate-800">{student.passingYear}</span>
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Tap-to-Zoom Full Portrait Lightbox */}
      {isPhotoZoomed && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-sm animate-backdrop-in"
          onClick={() => setIsPhotoZoomed(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`Full photo preview for ${student.fullName}`}
        >
          <div
            className="relative max-w-md w-full bg-white rounded-3xl p-3 shadow-2xl border border-slate-200 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative rounded-2xl overflow-hidden bg-slate-100 border border-slate-200">
              <img
                src={photoSrc}
                alt={student.fullName}
                className="w-full max-h-[70vh] object-contain mx-auto"
              />
              <button
                type="button"
                onClick={() => setIsPhotoZoomed(false)}
                className="absolute top-2.5 right-2.5 p-2 rounded-xl bg-slate-900/80 hover:bg-slate-900 text-white transition-colors cursor-pointer"
                aria-label="Close photo preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="px-2 pb-1 flex items-center justify-between gap-2 text-xs">
              <span className="font-black text-slate-900 truncate">{student.fullName}</span>
              <span className={`font-mono font-black shrink-0 ${idAccentClass}`}>{student.id}</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
