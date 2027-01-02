import React, { useRef, useState } from 'react';
import {
  X,
  User,
  Camera,
  GraduationCap,
  Utensils,
  Save,
  Loader2,
  AlertCircle,
  Trash2,
} from 'lucide-react';
import {
  TeacherEnrichedRow,
  TeacherMealSession,
  TeacherPassStatus,
  TeacherSettingsMap,
} from '../../../types/teacher';
import { TeacherService } from '../../../services/teacherService';

interface TeacherEditModalProps {
  row: TeacherEnrichedRow;
  sessions: TeacherMealSession[];
  settings: TeacherSettingsMap;
  actorId: string;
  actorName: string;
  isOnline: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const PASS_STATUSES: TeacherPassStatus[] = [
  'ACTIVE',
  'APPROVED',
  'PENDING_APPROVAL',
  'DRAFT',
  'INACTIVE',
  'SUSPENDED',
  'REVOKED',
];

export const TeacherEditModal: React.FC<TeacherEditModalProps> = ({
  row,
  sessions,
  settings,
  actorId,
  actorName,
  isOnline,
  onClose,
  onSaved,
  onNotify,
}) => {
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [fullName, setFullName] = useState(row.teacher.fullName || '');
  const [designation, setDesignation] = useState(row.teacher.designation || '');
  const [department, setDepartment] = useState(row.teacher.department || '');
  const [category, setCategory] = useState(row.teacher.category || 'Current Teacher');
  const [mobileNumber, setMobileNumber] = useState(row.teacher.mobileNumber || '');
  const [bloodGroup, setBloodGroup] = useState(row.teacher.bloodGroup || '');
  const [notes, setNotes] = useState(row.teacher.notes || '');
  const [passStatus, setPassStatus] = useState<TeacherPassStatus>(
    row.pass?.status || 'ACTIVE'
  );

  const enabledSessions = sessions.filter((s) => s.isEnabled);
  const [entitlements, setEntitlements] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    enabledSessions.forEach((s) => {
      map[s.sessionKey] = Boolean(row.mealEntitlements[s.sessionKey]);
    });
    return map;
  });

  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState('');
  const [removeExistingPhoto, setRemoveExistingPhoto] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const categoryOptions = Array.from(
    new Set([
      ...(category ? [category] : []),
      ...(settings.categories || ['Current Teacher', 'Former Teacher', 'Retired Teacher', 'Guest Faculty']),
    ])
  );

  const designationOptions = Array.from(
    new Set([
      ...(designation ? [designation] : []),
      ...(settings.designations || []),
    ])
  );

  const handleSelectPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrorMsg('Only JPG, PNG, and WebP photographs are allowed.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('Photograph size must be 5 MB or less.');
      return;
    }
    setErrorMsg(null);
    setPendingPhotoFile(file);
    setRemoveExistingPhoto(false);
    const reader = new FileReader();
    reader.onload = () => setPendingPhotoPreview(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline) {
      setErrorMsg('INTERNET_CONNECTION_REQUIRED: Active internet connection is required.');
      return;
    }
    const cleanName = fullName.trim();
    if (!cleanName) {
      setErrorMsg('Full Name (English) is required.');
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);

    try {
      // 1. Update core teacher fields
      await TeacherService.updateTeacher(
        row.teacher.id,
        {
          fullName: cleanName,
          designation: designation.trim() || '',
          department: department.trim() || '',
          category: category.trim() || 'Current Teacher',
          mobileNumber: mobileNumber.trim() || '',
          bloodGroup: bloodGroup.trim() || '',
          notes: notes.trim() || '',
        },
        actorId,
        actorName
      );

      // 2. Update pass status if changed
      if (row.pass && passStatus !== row.pass.status) {
        await TeacherService.updatePassStatus(
          row.pass.id,
          row.teacher.id,
          row.pass.passId,
          passStatus,
          actorId,
          actorName,
          'Updated from Edit Teacher Portal'
        );
      }

      // 3. Handle photo upload or removal
      if (pendingPhotoFile) {
        await TeacherService.uploadTeacherPhoto(
          row.teacher.id,
          row.pass?.passId,
          pendingPhotoFile,
          row.teacher.photoTransform || { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 },
          actorId,
          actorName
        );
      } else if (removeExistingPhoto && row.teacher.currentPhotoPath) {
        await TeacherService.removeTeacherPhoto(
          row.teacher.id,
          row.pass?.passId,
          actorId,
          actorName
        );
      }

      // 4. Update meal entitlements if changed
      for (const s of enabledSessions) {
        const prevVal = Boolean(row.mealEntitlements[s.sessionKey]);
        const nextVal = Boolean(entitlements[s.sessionKey]);
        if (prevVal !== nextVal) {
          await TeacherService.setTeacherMealEligibility(
            [row.teacher.id],
            s.sessionKey,
            nextVal,
            actorId,
            actorName
          );
        }
      }

      onNotify('success', `Saved changes for ${cleanName}.`);
      await onSaved();
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to save changes to Supabase.');
    } finally {
      setIsSaving(false);
    }
  };

  const currentPhotoSrc = pendingPhotoPreview
    ? pendingPhotoPreview
    : removeExistingPhoto
    ? ''
    : row.teacher.signedPhotoUrl || '';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs">
      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col border border-slate-200 overflow-hidden"
      >
        {/* Modal Header (matching AdminEditAttendeeModal) */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">
              Edit Teacher:{' '}
              <span className="font-mono text-[#0284C7]">
                {row.pass?.passId || row.teacher.teacherCode}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500">
              Teacher Code:{' '}
              <span className="font-mono font-bold text-slate-700">
                {row.teacher.teacherCode}
              </span>
              {' • '}Updates this exact record in Supabase PostgreSQL (no duplicates)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 cursor-pointer transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1 text-xs">
          {/* Section 1: Personal Information & Photo */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
              <User className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Personal Information & Photo</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center bg-slate-50/80 p-3 rounded-xl border border-slate-200/80">
              <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-200 border border-slate-300 shrink-0 flex items-center justify-center">
                {currentPhotoSrc ? (
                  <img
                    src={currentPhotoSrc}
                    alt={fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-7 h-7 text-slate-400" />
                )}
              </div>
              <div className="space-y-1.5 flex-1">
                <div className="font-semibold text-slate-700">Teacher Portrait Photo</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleSelectPhoto}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#0284C7]" />
                    <span>{pendingPhotoPreview ? 'Photo Ready to Upload' : 'Change Photo'}</span>
                  </button>

                  {pendingPhotoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingPhotoFile(null);
                        setPendingPhotoPreview('');
                      }}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      Revert
                    </button>
                  )}

                  {!pendingPhotoPreview && currentPhotoSrc && (
                    <button
                      type="button"
                      onClick={() => setRemoveExistingPhoto(true)}
                      className="inline-flex items-center gap-1 text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Remove Photo
                    </button>
                  )}

                  {removeExistingPhoto && (
                    <button
                      type="button"
                      onClick={() => setRemoveExistingPhoto(false)}
                      className="text-[11px] text-[#0284C7] hover:underline cursor-pointer"
                    >
                      Undo Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Full Name (English) *
                </label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mobile Number
                </label>
                <input
                  type="text"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Blood Group
                </label>
                <select
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                >
                  <option value="">Select Blood Group</option>
                  {Array.from(
                    new Set([...(bloodGroup && !BLOOD_GROUPS.includes(bloodGroup) ? [bloodGroup] : []), ...BLOOD_GROUPS])
                  ).map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Category
                </label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                >
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Faculty & Pass Details */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
              <GraduationCap className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Faculty & Pass Details</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Designation
                </label>
                <input
                  type="text"
                  list="teacher-designation-options"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="e.g. Assistant Teacher"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                />
                <datalist id="teacher-designation-options">
                  {designationOptions.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Department / Subject
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g. General / Mathematics"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Pass Status
                </label>
                <select
                  value={passStatus}
                  onChange={(e) => setPassStatus(e.target.value as TeacherPassStatus)}
                  disabled={!row.pass}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden font-semibold disabled:bg-slate-100"
                >
                  {PASS_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Section 3: Meal Eligibility */}
          {enabledSessions.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
                <Utensils className="w-3.5 h-3.5 text-[#0284C7]" />
                <span>Meal Eligibility</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {enabledSessions.map((s) => (
                  <label
                    key={s.sessionKey}
                    className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition-colors ${
                      entitlements[s.sessionKey]
                        ? 'bg-emerald-50/70 border-emerald-300 text-emerald-900'
                        : 'bg-slate-50 border-slate-200 text-slate-600'
                    }`}
                  >
                    <div>
                      <div className="font-bold text-xs">{s.displayNameEn}</div>
                      <div className="text-[10px] opacity-75">{s.displayNameBn}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(entitlements[s.sessionKey])}
                      onChange={(e) =>
                        setEntitlements((prev) => ({
                          ...prev,
                          [s.sessionKey]: e.target.checked,
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Section 4: Admin Notes */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Admin Notes / Remarks
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional admin notes..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
            />
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Sticky Footer (matching AdminEditAttendeeModal) */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving || !isOnline}
            className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] disabled:opacity-60 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors flex items-center gap-2"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving to Supabase...</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Changes (Supabase)</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
