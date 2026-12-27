import React, { useState, useRef } from 'react';
import {
  X,
  Save,
  Loader2,
  AlertCircle,
  Camera,
  User,
  GraduationCap,
  Users,
  CreditCard,
  Phone,
} from 'lucide-react';
import { Language, RegistrationRecord, TShirtSize } from '../../types';
import { SupabaseService } from '../../services/supabase';
import { AppStore } from '../../services/store';
import { IdCardStore } from '../../services/idCardStore';
import {
  StudentPhotoStorageService,
  validateStudentImage,
  compressStudentPhoto,
  extractStoragePathFromPublicUrl,
} from '../../services/studentPhotoStorageService';
import { isValidEmail, normalizeBangladeshiMobileNumber } from '../../utils/rules';

interface AdminEditAttendeeModalProps {
  registration: RegistrationRecord;
  language: Language;
  selectedYear: number;
  adminUser: { id?: string; fullName?: string; username?: string; role?: string };
  tshirtSizes: readonly string[];
  onClose: () => void;
  onSaved: (updated: RegistrationRecord) => void;
}

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const LAST_CLASS_OPTIONS = [
  'HSC',
  'SSC',
  'Class 10',
  'Class 9',
  'Class 8',
  'Class 7',
  'Class 6',
  'Class 5',
  'Class 4',
  'Class 3',
  'Class 2',
  'Class 1',
  'Other',
];
const CURRENT_CLASS_OPTIONS = [
  'Play',
  'Nursery',
  'KG',
  'Class 1',
  'Class 2',
  'Class 3',
  'Class 4',
  'Class 5',
  'Class 6',
  'Class 7',
  'Class 8',
  'Class 9',
  'Class 10',
  'Class 11',
  'Class 12',
];
const PARENT_RELATIONS = ['Father', 'Mother', 'Sister', 'Husband', 'Guardian'];
const PAYMENT_METHODS = ['bkash', 'nagad', 'rocket', 'upay', 'card', 'amex', 'paystation', 'cash', 'bank_transfer', 'manual'];

const PASSING_YEARS: string[] = [];
for (let y = 2026; y >= 1962; y--) {
  PASSING_YEARS.push(String(y));
}

export const AdminEditAttendeeModal: React.FC<AdminEditAttendeeModalProps> = ({
  registration,
  language,
  selectedYear,
  adminUser,
  tshirtSizes,
  onClose,
  onSaved,
}) => {
  const [form, setForm] = useState<RegistrationRecord>(() => ({ ...registration }));
  const [batchManuallyEdited, setBatchManuallyEdited] = useState(false);

  // Pending compressed photo state (uploaded to student-photos bucket only on Save)
  const [pendingPhotoBlob, setPendingPhotoBlob] = useState<Blob | null>(null);
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState<string>('');
  const [pendingParentPhotoBlob, setPendingParentPhotoBlob] = useState<Blob | null>(null);
  const [pendingParentPhotoPreview, setPendingParentPhotoPreview] = useState<string>('');

  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const studentPhotoInputRef = useRef<HTMLInputElement>(null);
  const parentPhotoInputRef = useRef<HTMLInputElement>(null);

  const isBn = language === 'bn';

  const handleSelectPhoto = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'student' | 'parent'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');

    try {
      const check = await validateStudentImage(file, { allowOversizedForCompression: true });
      if (!check.valid) {
        setErrorMsg(check.error || 'Invalid image file. Use JPEG, PNG, or WebP.');
        return;
      }
      const compressed = await compressStudentPhoto(file);
      if (target === 'student') {
        setPendingPhotoBlob(compressed.blob);
        setPendingPhotoPreview(compressed.dataUrl);
      } else {
        setPendingParentPhotoBlob(compressed.blob);
        setPendingParentPhotoPreview(compressed.dataUrl);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unable to process selected photo.');
    } finally {
      e.target.value = '';
    }
  };

  const handlePassingYearChange = (newYear: string) => {
    setForm((prev) => {
      const next: RegistrationRecord = { ...prev, passingYear: newYear };
      if (!batchManuallyEdited && prev.category === 'former') {
        next.batchName = newYear ? `SSC ${newYear}` : prev.batchName;
      }
      return next;
    });
  };

  const handleCurrentClassChange = (newClass: string) => {
    setForm((prev) => {
      const next: RegistrationRecord = { ...prev, currentClass: newClass };
      if (!batchManuallyEdited && prev.category === 'current') {
        next.batchName = newClass
          ? prev.groupOrSection
            ? `${newClass} (${prev.groupOrSection})`
            : newClass
          : prev.batchName;
      }
      return next;
    });
  };

  const handleSectionChange = (newSection: string) => {
    setForm((prev) => {
      const next: RegistrationRecord = { ...prev, groupOrSection: newSection };
      if (!batchManuallyEdited && prev.category === 'current' && prev.currentClass) {
        next.batchName = newSection ? `${prev.currentClass} (${newSection})` : prev.currentClass;
      }
      return next;
    });
  };

  const handleCategoryChange = (newCategory: 'former' | 'current') => {
    setForm((prev) => {
      const next: RegistrationRecord = { ...prev, category: newCategory };
      if (!batchManuallyEdited) {
        if (newCategory === 'former' && prev.passingYear) {
          next.batchName = `SSC ${prev.passingYear}`;
        } else if (newCategory === 'current' && prev.currentClass) {
          next.batchName = prev.groupOrSection
            ? `${prev.currentClass} (${prev.groupOrSection})`
            : prev.currentClass;
        }
      }
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg('');

    const cleanName = (form.fullName || '').trim();
    if (cleanName.length < 2) {
      setErrorMsg('Full Name must be at least 2 characters.');
      return;
    }

    const rawMobile = (form.mobileNumber || '').trim();
    const normMobile = normalizeBangladeshiMobileNumber(rawMobile);
    const finalMobile = /^01[0-9]{9}$/.test(normMobile) ? normMobile : rawMobile;
    if (!finalMobile) {
      setErrorMsg('Mobile Number is required.');
      return;
    }

    if (form.email && form.email.trim() && !isValidEmail(form.email)) {
      setErrorMsg('Please enter a valid Email address or leave it blank.');
      return;
    }

    const cleanBatch = (form.batchName || '').trim();
    if (!cleanBatch) {
      setErrorMsg('Batch Name is required.');
      return;
    }

    if (Number(form.registrationFee) < 0 || Number(form.donationAmount) < 0 || Number(form.totalPaid) < 0) {
      setErrorMsg('Fee and amount fields cannot be negative.');
      return;
    }

    setIsSaving(true);
    try {
      let nextPhotoUrl = form.photoUrl;
      let nextPhotoPath =
        form.photoStoragePath !== undefined
          ? form.photoStoragePath
          : extractStoragePathFromPublicUrl(form.photoUrl);

      if (pendingPhotoBlob) {
        const uploadRes = await StudentPhotoStorageService.uploadStudentPhoto({
          fileOrDataUrl: pendingPhotoBlob,
          registrationId: form.id,
          batchYear: form.passingYear,
          category: form.category,
          currentClass: form.currentClass,
          isParent: false,
          skipCompression: true,
        });
        if (!uploadRes.success || !uploadRes.publicUrl) {
          setErrorMsg(uploadRes.error || 'Failed to upload updated student photo.');
          setIsSaving(false);
          return;
        }
        nextPhotoUrl = uploadRes.publicUrl;
        nextPhotoPath = uploadRes.storagePath;
      }

      let nextParentPhotoUrl = form.parentPhotoUrl;
      let nextParentPhotoPath =
        form.parentPhotoStoragePath !== undefined
          ? form.parentPhotoStoragePath
          : extractStoragePathFromPublicUrl(form.parentPhotoUrl);

      if (form.hasParent && pendingParentPhotoBlob) {
        const uploadGuardRes = await StudentPhotoStorageService.uploadStudentPhoto({
          fileOrDataUrl: pendingParentPhotoBlob,
          registrationId: form.id,
          batchYear: form.passingYear,
          category: form.category,
          currentClass: form.currentClass,
          isParent: true,
          skipCompression: true,
        });
        if (!uploadGuardRes.success || !uploadGuardRes.publicUrl) {
          setErrorMsg(uploadGuardRes.error || 'Failed to upload updated guardian photo.');
          setIsSaving(false);
          return;
        }
        nextParentPhotoUrl = uploadGuardRes.publicUrl;
        nextParentPhotoPath = uploadGuardRes.storagePath;
      }

      const payload: Partial<RegistrationRecord> = {
        fullName: cleanName,
        fullNameBn: form.fullNameBn?.trim() || '',
        mobileNumber: finalMobile,
        email: form.email?.trim() || '',
        address: form.address?.trim() || '',
        gender: form.gender || undefined,
        bloodGroup: form.bloodGroup || '',
        category: form.category,
        studentId: form.category === 'current' ? (form.studentId?.trim() || '') : '',
        passingYear: form.category === 'former' ? (form.passingYear?.trim() || '') : '',
        lastClassAttended: form.category === 'former' ? (form.lastClassAttended?.trim() || '') : '',
        currentClass: form.category === 'current' ? (form.currentClass?.trim() || '') : '',
        batchName: cleanBatch,
        groupOrSection: form.category === 'current' ? (form.groupOrSection?.trim() || '') : '',
        rollNumber: form.category === 'current' ? (form.rollNumber?.trim() || '') : '',
        tShirtSize: form.tShirtSize,
        photoUrl: nextPhotoUrl,
        photoStoragePath: nextPhotoPath || null,
        hasParent: Boolean(form.hasParent),
        parentName: form.hasParent ? (form.parentName?.trim() || '') : '',
        parentAge: form.hasParent ? (form.parentAge !== undefined && form.parentAge !== '' ? String(form.parentAge).trim() : '') : '',
        parentPhone: form.hasParent ? (form.parentPhone?.trim() || '') : '',
        parentRelation: form.hasParent ? (form.parentRelation?.trim() || '') : '',
        parentPhotoUrl: form.hasParent ? (nextParentPhotoUrl || '') : '',
        parentPhotoStoragePath: form.hasParent ? (nextParentPhotoPath || null) : null,
        parentFee: Number(form.parentFee) || 0,
        registrationFee: Number(form.registrationFee) || 0,
        donationAmount: Number(form.donationAmount) || 0,
        gatewayCharge: Number(form.gatewayCharge) || 0,
        totalPaid: Number(form.totalPaid) || 0,
        paymentStatus: form.paymentStatus,
        paymentMethod: form.paymentMethod,
        transactionId: form.transactionId?.trim() || '',
        registrationApprovalStatus: form.registrationApprovalStatus || 'approved',
        notes: form.notes?.trim() || '',
        isTShirtCollected: Boolean(form.isTShirtCollected),
        isCheckedIn: Boolean(form.isCheckedIn),
        gateStatus: form.gateStatus || (form.isCheckedIn ? 'ENTRY' : 'NOT_ENTERED'),
      };

      const res = await SupabaseService.adminUpdateRegistration(
        form.id,
        payload,
        adminUser,
        selectedYear
      );

      if (!res.success || !res.registration) {
        setErrorMsg(
          res.error ||
            (isBn
              ? 'ডাটাবেজে পরিবর্তন সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।'
              : 'Failed to save changes to Supabase. Please check your permissions and try again.')
        );
        setIsSaving(false);
        return;
      }

      const savedRecord = AppStore.applyUpdatedRegistration(res.registration, selectedYear);
      IdCardStore.syncWithRegistrations();
      onSaved(savedRecord);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Unexpected error while saving attendee record.');
    } finally {
      setIsSaving(false);
    }
  };

  const sizeOptions = Array.from(
    new Set([
      ...tshirtSizes,
      ...(form.tShirtSize && !tshirtSizes.includes(form.tShirtSize) ? [form.tShirtSize] : []),
    ])
  );

  const passingYearOptions = Array.from(
    new Set([
      ...(form.passingYear && !PASSING_YEARS.includes(form.passingYear) ? [form.passingYear] : []),
      ...PASSING_YEARS,
    ])
  );

  const currentClassOptions = Array.from(
    new Set([
      ...(form.currentClass && !CURRENT_CLASS_OPTIONS.includes(form.currentClass) ? [form.currentClass] : []),
      ...CURRENT_CLASS_OPTIONS,
    ])
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs">
      <form
        onSubmit={handleSave}
        className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col border border-slate-200 overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-bold text-slate-900 text-sm sm:text-base">
              Edit Attendee: <span className="font-mono text-[#0284C7]">{form.id}</span>
            </h3>
            <p className="text-[11px] text-slate-500">
              QR Token: <span className="font-mono font-bold text-slate-700">{form.qrToken || 'N/A'}</span>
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
          {/* Section 1: Photo & Personal Info */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
              <User className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Personal Information & Photo</span>
            </div>

            <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center bg-slate-50/80 p-3 rounded-xl border border-slate-200/80">
              <div className="w-16 h-16 rounded-xl overflow-hidden bg-slate-200 border border-slate-300 shrink-0 flex items-center justify-center">
                {pendingPhotoPreview || form.photoUrl ? (
                  <img
                    src={pendingPhotoPreview || form.photoUrl}
                    alt={form.fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <User className="w-7 h-7 text-slate-400" />
                )}
              </div>
              <div className="space-y-1.5 flex-1">
                <div className="font-semibold text-slate-700">Student Portrait Photo</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={studentPhotoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => handleSelectPhoto(e, 'student')}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => studentPhotoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5 text-[#0284C7]" />
                    <span>{pendingPhotoPreview ? 'Photo Ready to Upload' : 'Change Photo'}</span>
                  </button>
                  {pendingPhotoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setPendingPhotoBlob(null);
                        setPendingPhotoPreview('');
                      }}
                      className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                    >
                      Revert
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name (English) *</label>
                <input
                  type="text"
                  required
                  value={form.fullName || ''}
                  onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name (Bengali / বাংলা)</label>
                <input
                  type="text"
                  value={form.fullNameBn || ''}
                  onChange={(e) => setForm({ ...form, fullNameBn: e.target.value })}
                  placeholder="ঐচ্ছিক বাংলা নাম"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Gender</label>
                <select
                  value={form.gender || ''}
                  onChange={(e) => setForm({ ...form, gender: (e.target.value || undefined) as 'male' | 'female' | undefined })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                >
                  <option value="">Select Gender</option>
                  <option value="male">Male (ছেলে)</option>
                  <option value="female">Female (মেয়ে)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Blood Group</label>
                <select
                  value={form.bloodGroup || ''}
                  onChange={(e) => setForm({ ...form, bloodGroup: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                >
                  <option value="">Select Blood Group</option>
                  {Array.from(new Set([...(form.bloodGroup && !BLOOD_GROUPS.includes(form.bloodGroup) ? [form.bloodGroup] : []), ...BLOOD_GROUPS])).map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Section 2: Contact & Address */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
              <Phone className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Contact & Address</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mobile Number *</label>
                <input
                  type="text"
                  required
                  value={form.mobileNumber || ''}
                  onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={form.email || ''}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="Optional"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Present / Permanent Address</label>
              <textarea
                rows={2}
                value={form.address || ''}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
              />
            </div>
          </div>

          {/* Section 3: Academic Details */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
              <GraduationCap className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>Academic Information</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Student Category</label>
                <select
                  value={form.category}
                  onChange={(e) => handleCategoryChange(e.target.value as 'former' | 'current')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                >
                  <option value="former">Former Student / Alumni</option>
                  <option value="current">Current Student</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Batch Name (Displayed on Card) *</label>
                <input
                  type="text"
                  required
                  value={form.batchName || ''}
                  onChange={(e) => {
                    setBatchManuallyEdited(true);
                    setForm({ ...form, batchName: e.target.value });
                  }}
                  placeholder={form.category === 'former' ? 'e.g. SSC 2003' : 'e.g. Class 10 (Section A)'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold focus:border-[#0284C7] focus:outline-hidden"
                />
              </div>

              {form.category === 'former' ? (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Passing / Graduation Year</label>
                    <select
                      value={form.passingYear || ''}
                      onChange={(e) => handlePassingYearChange(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                    >
                      <option value="">Select Passing Year</option>
                      {passingYearOptions.map((yr) => (
                        <option key={yr} value={yr}>{yr}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Last Class Attended</label>
                    <select
                      value={form.lastClassAttended || ''}
                      onChange={(e) => setForm({ ...form, lastClassAttended: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                    >
                      <option value="">Select Last Class</option>
                      {Array.from(
                        new Set([
                          ...(form.lastClassAttended && !LAST_CLASS_OPTIONS.includes(form.lastClassAttended)
                            ? [form.lastClassAttended]
                            : []),
                          ...LAST_CLASS_OPTIONS,
                        ])
                      ).map((cls) => (
                        <option key={cls} value={cls}>{cls}</option>
                      ))}
                    </select>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Student ID</label>
                    <input
                      type="text"
                      value={form.studentId || ''}
                      onChange={(e) => setForm({ ...form, studentId: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono focus:border-[#0284C7] focus:outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Current Class</label>
                    <select
                      value={form.currentClass || ''}
                      onChange={(e) => handleCurrentClassChange(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white focus:border-[#0284C7] focus:outline-hidden"
                    >
                      <option value="">Select Class</option>
                      {currentClassOptions.map((cls) => (
                        <option key={cls} value={cls}>{cls}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Group / Section</label>
                    <input
                      type="text"
                      value={form.groupOrSection || ''}
                      onChange={(e) => handleSectionChange(e.target.value)}
                      placeholder="e.g. Section A"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Roll Number</label>
                    <input
                      type="text"
                      value={form.rollNumber || ''}
                      onChange={(e) => setForm({ ...form, rollNumber: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono focus:border-[#0284C7] focus:outline-hidden"
                    />
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Section 4: Accompanying Parent / Guardian */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
              <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider">
                <Users className="w-3.5 h-3.5 text-amber-600" />
                <span>Accompanying Parent / Guardian Pass</span>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(form.hasParent)}
                  onChange={(e) => setForm({ ...form, hasParent: e.target.checked })}
                  className="rounded border-slate-300 text-[#0284C7]"
                />
                <span>Include Guardian</span>
              </label>
            </div>

            {form.hasParent && (
              <div className="p-3.5 rounded-xl bg-amber-50/60 border border-amber-200/80 space-y-3">
                <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center">
                  <div className="w-14 h-14 rounded-xl overflow-hidden bg-amber-100 border border-amber-300 shrink-0 flex items-center justify-center">
                    {pendingParentPhotoPreview || form.parentPhotoUrl ? (
                      <img
                        src={pendingParentPhotoPreview || form.parentPhotoUrl}
                        alt={form.parentName || 'Guardian'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Users className="w-6 h-6 text-amber-500" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-slate-700">Guardian Portrait Photo</div>
                    <input
                      ref={parentPhotoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => handleSelectPhoto(e, 'parent')}
                      className="hidden"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => parentPhotoInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-50 text-slate-700 font-semibold text-xs cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5 text-amber-600" />
                        <span>{pendingParentPhotoPreview ? 'Guardian Photo Ready' : 'Change Guardian Photo'}</span>
                      </button>
                      {pendingParentPhotoPreview && (
                        <button
                          type="button"
                          onClick={() => {
                            setPendingParentPhotoBlob(null);
                            setPendingParentPhotoPreview('');
                          }}
                          className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                        >
                          Revert
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Parent / Guardian Name</label>
                    <input
                      type="text"
                      value={form.parentName || ''}
                      onChange={(e) => setForm({ ...form, parentName: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Relation</label>
                    <select
                      value={form.parentRelation || ''}
                      onChange={(e) => setForm({ ...form, parentRelation: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                    >
                      <option value="">Select Relation</option>
                      {Array.from(
                        new Set([
                          ...(form.parentRelation && !PARENT_RELATIONS.includes(form.parentRelation)
                            ? [form.parentRelation]
                            : []),
                          ...PARENT_RELATIONS,
                        ])
                      ).map((rel) => (
                        <option key={rel} value={rel}>{rel}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Guardian Age</label>
                    <input
                      type="text"
                      value={form.parentAge !== undefined && form.parentAge !== null ? String(form.parentAge) : ''}
                      onChange={(e) => setForm({ ...form, parentAge: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Guardian Mobile Number</label>
                    <input
                      type="text"
                      value={form.parentPhone || ''}
                      onChange={(e) => setForm({ ...form, parentPhone: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-mono"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Section 5: T-Shirt, Payment, Approval & Operations */}
          <div className="space-y-3">
            <div className="flex items-center gap-1.5 text-slate-800 font-bold text-xs uppercase tracking-wider border-b border-slate-100 pb-1.5">
              <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
              <span>T-Shirt, Payment & Status Controls</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">T-Shirt Size *</label>
                <select
                  value={form.tShirtSize}
                  onChange={(e) => setForm({ ...form, tShirtSize: e.target.value as TShirtSize })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  {sizeOptions.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Status</label>
                <select
                  value={form.paymentStatus}
                  onChange={(e) => setForm({ ...form, paymentStatus: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  <option value="paid">paid</option>
                  <option value="pending">pending</option>
                  <option value="failed">failed</option>
                  <option value="refunded">refunded</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Approval Status</label>
                <select
                  value={form.registrationApprovalStatus || 'approved'}
                  onChange={(e) => setForm({ ...form, registrationApprovalStatus: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  <option value="approved">approved</option>
                  <option value="pending">pending</option>
                  <option value="rejected">rejected</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Registration Fee (৳)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.registrationFee ?? 0}
                  onChange={(e) => setForm({ ...form, registrationFee: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Donation Amount (৳)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.donationAmount ?? 0}
                  onChange={(e) => setForm({ ...form, donationAmount: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Total Paid (৳)</label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.totalPaid ?? 0}
                  onChange={(e) => setForm({ ...form, totalPaid: Number(e.target.value) || 0 })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Method</label>
                <select
                  value={(form.paymentMethod || 'paystation').toLowerCase()}
                  onChange={(e) => setForm({ ...form, paymentMethod: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                >
                  {Array.from(
                    new Set([
                      ...(form.paymentMethod && !PAYMENT_METHODS.includes(form.paymentMethod.toLowerCase())
                        ? [form.paymentMethod.toLowerCase()]
                        : []),
                      ...PAYMENT_METHODS,
                    ])
                  ).map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Transaction ID</label>
                <input
                  type="text"
                  value={form.transactionId || ''}
                  onChange={(e) => setForm({ ...form, transactionId: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(form.isTShirtCollected)}
                  onChange={(e) => setForm({ ...form, isTShirtCollected: e.target.checked })}
                  className="rounded border-slate-300 text-[#0284C7]"
                />
                <span>T-Shirt Collected</span>
              </label>

              <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(form.isCheckedIn)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      isCheckedIn: e.target.checked,
                      gateStatus: e.target.checked ? 'ENTRY' : 'NOT_ENTERED',
                    })
                  }
                  className="rounded border-slate-300 text-[#0284C7]"
                />
                <span>Checked In (Venue Entry)</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Notes / Remarks</label>
              <textarea
                rows={2}
                value={form.notes || ''}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                placeholder="Optional admin notes..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:border-[#0284C7] focus:outline-hidden"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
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
            disabled={isSaving}
            className="px-5 py-2 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] disabled:opacity-60 text-white font-bold text-xs shadow-xs cursor-pointer transition-colors flex items-center gap-2"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isBn ? 'সংরক্ষণ হচ্ছে...' : 'Saving to Supabase...'}</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Changes (Supabase & Local)</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
