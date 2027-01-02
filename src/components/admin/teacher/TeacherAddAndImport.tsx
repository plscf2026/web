import React, { useState } from 'react';
import {
  UserPlus,
  Upload,
  FileSpreadsheet,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Download,
  RefreshCw,
} from 'lucide-react';
import {
  TeacherCardTemplate,
  TeacherEnrichedRow,
  TeacherImportCandidate,
  TeacherSettingsMap,
} from '../../../types/teacher';
import { TeacherService, mapCandidateColumn } from '../../../services/teacherService';
import { triggerBlobDownload } from '../../../utils/officialCardTemplates';
import { generateTeacherCardSvg } from '../../../utils/teacherCardGenerator';

interface Props {
  existingRows: TeacherEnrichedRow[];
  templates: TeacherCardTemplate[];
  settings: TeacherSettingsMap;
  actorId: string;
  actorName: string;
  isOnline: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const TeacherAddAndImport: React.FC<Props> = ({
  existingRows,
  templates,
  settings,
  actorId,
  actorName,
  isOnline,
  onRefresh,
  onNotify,
}) => {
  const [mode, setMode] = useState<'individual' | 'import' | 'photos'>('individual');

  // Method A: Individual Teacher
  const [fullName, setFullName] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [category, setCategory] = useState(settings.categories[0] || 'Current Teacher');
  const [mobileNumber, setMobileNumber] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [notes, setNotes] = useState('');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewSvg, setPreviewSvg] = useState('');
  const [dupWarning, setDupWarning] = useState<{ reason: string; pendingAction: 'DRAFT' | 'ACTIVE' | 'ANOTHER' } | null>(null);

  // Method B: File / Paste Import
  const [rawHeaders, setRawHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [importSource, setImportSource] = useState<'CSV' | 'EXCEL' | 'WORD' | 'PASTE'>('CSV');
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [colMap, setColMap] = useState({
    fullName: '',
    designation: '',
    department: '',
    category: '',
    mobileNumber: '',
    bloodGroup: '',
  });
  const [pasteText, setPasteText] = useState('');
  const [candidates, setCandidates] = useState<TeacherImportCandidate[]>([]);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number; imported: number; skipped: number; failed: number } | null>(null);

  // Bulk Photo Match State
  const [bulkPhotos, setBulkPhotos] = useState<
    Array<{
      file: File;
      matchedRow?: TeacherEnrichedRow;
      status: 'MATCHED' | 'EXISTING' | 'UNMATCHED';
      replaceConfirmed: boolean;
    }>
  >([]);
  const [uploadingPhotos, setUploadingPhotos] = useState(false);

  const resetForm = () => {
    setFullName('');
    setDesignation('');
    setDepartment('');
    setMobileNumber('');
    setBloodGroup('');
    setNotes('');
    setPhotoFile(null);
    setDupWarning(null);
  };

  const handleCreateIndividual = async (action: 'DRAFT' | 'ACTIVE' | 'ANOTHER', bypassDup = false) => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED: Cannot add teacher while offline.');
      return;
    }
    if (!fullName.trim()) {
      onNotify('error', 'Teacher Full Name is required.');
      return;
    }
    if (!bypassDup) {
      const dup = TeacherService.findDuplicateCandidate(
        { fullName, mobileNumber, department, designation },
        existingRows
      );
      if (dup) {
        setDupWarning({ reason: `${dup.reason} — existing: ${dup.fullName} (${dup.passId || 'No Pass'})`, pendingAction: action });
        return;
      }
    }

    setSaving(true);
    try {
      const created = await TeacherService.createTeacherWithPass({
        fullName,
        designation,
        department,
        category,
        mobileNumber,
        bloodGroup,
        notes,
        status: action === 'DRAFT' ? 'DRAFT' : settings.approval_mode_enabled ? 'PENDING_APPROVAL' : 'ACTIVE',
        actorId,
        actorName,
      });

      if (photoFile) {
        await TeacherService.uploadTeacherPhoto(
          created.teacher.id,
          created.pass.passId,
          photoFile,
          { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 },
          actorId,
          actorName
        );
      }

      await onRefresh();
      onNotify('success', `Created ${created.teacher.fullName} (${created.pass.passId}).`);
      if (action === 'ANOTHER') resetForm();
      else resetForm();
    } catch (e: any) {
      onNotify('error', e?.message || 'Failed to create teacher.');
    } finally {
      setSaving(false);
      setDupWarning(null);
    }
  };

  const handlePreviewCard = async () => {
    const tempRow: TeacherEnrichedRow = {
      teacher: {
        id: 'preview',
        teacherCode: 'TCHR-PREVIEW',
        fullName: fullName.trim() || 'TEACHER NAME',
        designation: designation || 'Faculty Member',
        department: department || 'Department',
        category,
        mobileNumber: mobileNumber || '—',
        bloodGroup: bloodGroup || '—',
        photoTransform: { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 },
        signedPhotoUrl: photoFile ? URL.createObjectURL(photoFile) : null,
        isDeleted: false,
        createdAt: new Date().toISOString(),
      },
      pass: {
        id: 'p',
        teacherId: 'preview',
        passId: 'TCH-2027-PREVIEW',
        token: 'TCH-PREVIEW',
        qrPayload: JSON.stringify({ type: 'TEACHER', id: 'TCH-2027-PREVIEW', token: 'PREVIEW' }),
        status: 'ACTIVE',
        isCurrent: true,
        createdAt: new Date().toISOString(),
      },
      allPasses: [],
      attendance: null,
      mealEntitlements: {},
      mealRedemptions: {},
    };
    const svg = await generateTeacherCardSvg(tempRow, templates, 'front');
    setPreviewSvg(svg);
  };

  const downloadSampleCsv = () => {
    const csv = [
      'Full Name,Designation,Department,Mobile Number,Category,Blood Group',
      'Prof. Md. Abdul Karim,Principal,Administration,01711-000001,Current Teacher,B+',
      'Mrs. Nasima Akter,Senior Teacher,Bangla,01711-000002,Current Teacher,O+',
      'জনাব মোঃ রফিকুল ইসলাম,Assistant Teacher,Mathematics,01711-000003,Former Teacher,A+',
    ].join('\n');
    triggerBlobDownload(new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' }), 'PLSCF-2027-Teachers-Sample.csv');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await TeacherService.parseImportFile(file);
      setImportSource(parsed.sourceType);
      setImportFileName(file.name);
      setRawHeaders(parsed.headers);
      setRawRows(parsed.rows);

      const auto = {
        fullName: mapCandidateColumn(parsed.headers, [/name|নাম|teacher/i]) || parsed.headers[0] || '',
        designation: mapCandidateColumn(parsed.headers, [/designation|পদবি|post|title/i]),
        department: mapCandidateColumn(parsed.headers, [/department|বিভাগ|subject/i]),
        category: mapCandidateColumn(parsed.headers, [/category|type|ধরন/i]),
        mobileNumber: mapCandidateColumn(parsed.headers, [/mobile|phone|ফোন|contact/i]),
        bloodGroup: mapCandidateColumn(parsed.headers, [/blood|রক্ত/i]),
      };
      setColMap(auto);
      buildCandidates(parsed.rows, auto);
    } catch (err: any) {
      onNotify('error', err?.message || 'Failed to parse import file.');
    }
    e.target.value = '';
  };

  const buildCandidates = (rows: Record<string, string>[], map: typeof colMap) => {
    const seen = new Set<string>();
    const list: TeacherImportCandidate[] = rows.map((r, idx) => {
      const nameVal = (r[map.fullName] || '').trim();
      const desigVal = map.designation ? (r[map.designation] || '').trim() : '';
      const deptVal = map.department ? (r[map.department] || '').trim() : '';
      const catVal = map.category ? (r[map.category] || '').trim() : '';
      const mobVal = map.mobileNumber ? (r[map.mobileNumber] || '').trim() : '';
      const bloodVal = map.bloodGroup ? (r[map.bloodGroup] || '').trim() : '';

      if (!nameVal) {
        return {
          tempId: `imp-${Date.now()}-${idx}`,
          rowNumber: idx + 1,
          fullName: '',
          validationStatus: 'INVALID',
          errorMessage: 'Name is required',
        };
      }

      const cloudDup = TeacherService.findDuplicateCandidate(
        { fullName: nameVal, mobileNumber: mobVal, department: deptVal, designation: desigVal },
        existingRows
      );
      const batchKey = `${nameVal.toLowerCase()}|${mobVal}`;
      const isBatchDup = seen.has(batchKey);
      seen.add(batchKey);

      const dup =
        cloudDup ||
        (isBatchDup ? { teacherId: '', fullName: nameVal, reason: 'Duplicate inside uploaded file' } : undefined);

      return {
        tempId: `imp-${Date.now()}-${idx}`,
        rowNumber: idx + 1,
        fullName: nameVal,
        designation: desigVal,
        department: deptVal,
        category: catVal || 'Current Teacher',
        mobileNumber: mobVal,
        bloodGroup: bloodVal,
        validationStatus: dup ? 'DUPLICATE' : 'VALID',
        duplicateMatch: dup,
        duplicateAction: dup ? 'SKIP' : undefined,
      };
    });
    setCandidates(list);
  };

  const handleParsePaste = () => {
    const parsed = TeacherService.parsePastedLines(pasteText).map((c) => {
      const dup = TeacherService.findDuplicateCandidate(c, existingRows);
      return {
        ...c,
        validationStatus: !c.fullName ? ('INVALID' as const) : dup ? ('DUPLICATE' as const) : ('VALID' as const),
        duplicateMatch: dup,
        duplicateAction: dup ? ('SKIP' as const) : undefined,
      };
    });
    setImportSource('PASTE');
    setImportFileName('Manual Paste');
    setCandidates(parsed);
  };

  const handleRunImport = async () => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED: Cannot import teachers while offline.');
      return;
    }
    const toProcess = candidates.filter((c) => c.validationStatus !== 'INVALID');
    if (toProcess.length === 0) {
      onNotify('error', 'No valid teacher records to import.');
      return;
    }

    setImporting(true);
    setImportProgress({ done: 0, total: toProcess.length, imported: 0, skipped: 0, failed: 0 });
    let batchId = '';
    try {
      batchId = await TeacherService.createImportBatch(importSource, importFileName, toProcess.length, actorName);
    } catch (e: any) {
      onNotify('error', e?.message || 'Could not start import batch.');
      setImporting(false);
      return;
    }

    let imported = 0;
    let skipped = 0;
    let failed = 0;
    const logs: Array<{ rowNumber: number; rawData: any; status: string; teacherId?: string; passId?: string; error?: string }> = [];

    for (let i = 0; i < toProcess.length; i++) {
      const c = toProcess[i];
      if (c.validationStatus === 'DUPLICATE' && (c.duplicateAction === 'SKIP' || !c.duplicateAction)) {
        skipped++;
        logs.push({ rowNumber: c.rowNumber, rawData: c, status: 'SKIPPED' });
      } else if (c.validationStatus === 'DUPLICATE' && c.duplicateAction === 'UPDATE' && c.duplicateMatch?.teacherId) {
        try {
          await TeacherService.updateTeacher(
            c.duplicateMatch.teacherId,
            {
              fullName: c.fullName,
              designation: c.designation || null,
              department: c.department || null,
              category: c.category || null,
              mobileNumber: c.mobileNumber || null,
              bloodGroup: c.bloodGroup || null,
            },
            actorId,
            actorName
          );
          imported++;
          logs.push({ rowNumber: c.rowNumber, rawData: c, status: 'IMPORTED', teacherId: c.duplicateMatch.teacherId });
        } catch (err: any) {
          failed++;
          logs.push({ rowNumber: c.rowNumber, rawData: c, status: 'FAILED', error: err?.message });
        }
      } else {
        try {
          const res = await TeacherService.createTeacherWithPass({
            fullName: c.fullName,
            designation: c.designation,
            department: c.department,
            category: c.category || 'Current Teacher',
            mobileNumber: c.mobileNumber,
            bloodGroup: c.bloodGroup,
            actorId,
            actorName,
            idempotencyKey: `${batchId}-row-${c.rowNumber}`,
          });
          imported++;
          logs.push({ rowNumber: c.rowNumber, rawData: c, status: 'IMPORTED', teacherId: res.teacher.id, passId: res.pass.passId });
        } catch (err: any) {
          failed++;
          logs.push({ rowNumber: c.rowNumber, rawData: c, status: 'FAILED', error: err?.message });
        }
      }
      setImportProgress({ done: i + 1, total: toProcess.length, imported, skipped, failed });
    }

    await TeacherService.finalizeImportBatch(batchId, { imported, duplicate: skipped, failed }, logs);
    await onRefresh();
    setImporting(false);
    onNotify('success', `Import finished: ${imported} created/updated, ${skipped} skipped, ${failed} failed.`);
  };

  const handleBulkPhotoFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const matched = files.map((file) => {
      const base = file.name.replace(/\.[^.]+$/, '').trim().toUpperCase();
      const row = existingRows.find(
        (r) =>
          (r.pass?.passId || '').toUpperCase() === base ||
          r.teacher.teacherCode.toUpperCase() === base
      );
      if (!row) return { file, status: 'UNMATCHED' as const, replaceConfirmed: false };
      return {
        file,
        matchedRow: row,
        status: row.teacher.currentPhotoPath ? ('EXISTING' as const) : ('MATCHED' as const),
        replaceConfirmed: !row.teacher.currentPhotoPath,
      };
    });
    setBulkPhotos(matched);
    e.target.value = '';
  };

  const handleUploadBulkPhotos = async () => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    const queue = bulkPhotos.filter((p) => p.matchedRow && (p.status === 'MATCHED' || p.replaceConfirmed));
    if (queue.length === 0) {
      onNotify('error', 'No confirmed matched photographs to upload.');
      return;
    }
    setUploadingPhotos(true);
    let ok = 0;
    for (const item of queue) {
      try {
        await TeacherService.uploadTeacherPhoto(
          item.matchedRow!.teacher.id,
          item.matchedRow!.pass?.passId,
          item.file,
          item.matchedRow!.teacher.photoTransform,
          actorId,
          actorName
        );
        ok++;
      } catch {
        // continue
      }
    }
    await onRefresh();
    setUploadingPhotos(false);
    setBulkPhotos([]);
    onNotify('success', `Uploaded ${ok}/${queue.length} photographs to private cloud storage.`);
  };

  const validCount = candidates.filter((c) => c.validationStatus === 'VALID').length;
  const dupCount = candidates.filter((c) => c.validationStatus === 'DUPLICATE').length;
  const invCount = candidates.filter((c) => c.validationStatus === 'INVALID').length;

  return (
    <div className="space-y-5">
      {/* Permanent Mode Switcher */}
      <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-xs">
        {[
          { id: 'individual', label: 'Method A: Add Individual Teacher', icon: UserPlus },
          { id: 'import', label: 'Method B: Import CSV / Excel / Word / Paste', icon: FileSpreadsheet },
          { id: 'photos', label: 'Bulk Photo Upload & Matching', icon: Camera },
        ].map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id as any)}
              className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                mode === m.id ? 'bg-amber-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="w-4 h-4" />
              {m.label}
            </button>
          );
        })}
      </div>

      {mode === 'individual' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
            <h3 className="text-sm font-black text-slate-900">Add Individual Teacher & Generate Personal Pass</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Full Name <span className="text-rose-600">*</span></label>
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="English or বাংলা name (Required)"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Designation (Optional)</label>
                <input
                  list="teacher-designations"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="Principal, Senior Teacher..."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300"
                />
                <datalist id="teacher-designations">
                  {settings.designations.map((d) => <option key={d} value={d} />)}
                </datalist>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Department (Optional)</label>
                <input
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="Mathematics, Bangla, Science..."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Category (Optional)</label>
                <input
                  list="teacher-categories"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300"
                />
                <datalist id="teacher-categories">
                  {settings.categories.map((c) => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Mobile Number (Optional)</label>
                <input
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  placeholder="01XXXXXXXXX"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Blood Group (Optional)</label>
                <select value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="w-full px-3 py-2.5 rounded-xl border border-slate-300">
                  <option value="">Not specified</option>
                  {['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-'].map((bg) => <option key={bg} value={bg}>{bg}</option>)}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Photograph (Optional)</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                  className="w-full text-[11px] file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-amber-100 file:text-amber-900 file:font-bold"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Additional Notes (Optional)</label>
                <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-xl border border-slate-300" />
              </div>
            </div>

            {dupWarning && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs space-y-2">
                <div className="flex items-center gap-2 font-bold text-amber-900">
                  <AlertTriangle className="w-4 h-4" /> Possible Duplicate Detected
                </div>
                <p className="text-amber-800">{dupWarning.reason}</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleCreateIndividual(dupWarning.pendingAction, true)}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold cursor-pointer"
                  >
                    Create as Separate Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => setDupWarning(null)}
                    className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-900 font-bold cursor-pointer"
                  >
                    Cancel & Review
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={saving || !isOnline}
                onClick={() => handleCreateIndividual('ACTIVE')}
                className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
              >
                Save & Generate ID Card
              </button>
              <button
                type="button"
                disabled={saving || !isOnline}
                onClick={() => handleCreateIndividual('DRAFT')}
                className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Save as Draft
              </button>
              <button
                type="button"
                disabled={saving || !isOnline}
                onClick={() => handleCreateIndividual('ANOTHER')}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Save & Add Another
              </button>
              <button
                type="button"
                onClick={handlePreviewCard}
                className="px-4 py-2.5 rounded-xl bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold cursor-pointer"
              >
                Preview Card
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex items-center justify-center">
            {previewSvg ? (
              <div className="max-w-[300px] w-full shadow-xl rounded-2xl overflow-hidden" dangerouslySetInnerHTML={{ __html: previewSvg }} />
            ) : (
              <div className="text-center text-slate-400 text-xs py-16">
                <UserPlus className="w-10 h-10 mx-auto mb-2 opacity-60" />
                Click <strong>Preview Card</strong> to see the personalized gold Teacher ID card.
              </div>
            )}
          </div>
        </div>
      )}

      {mode === 'import' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">Import Teachers (CSV, Excel .xlsx, Word .docx, or Paste)</h3>
                <p className="text-xs text-slate-500">Only Full Name is mandatory. Supports Bangla & English. Continuous additions never overwrite existing passes.</p>
              </div>
              <button
                type="button"
                onClick={downloadSampleCsv}
                className="px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Sample CSV Template
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="border-2 border-dashed border-amber-300 bg-amber-50/40 hover:bg-amber-50 rounded-2xl p-6 text-center cursor-pointer transition-colors">
                <Upload className="w-8 h-8 text-amber-600 mx-auto mb-2" />
                <div className="text-xs font-black text-slate-800">Upload .CSV, .XLSX, .XLS, or .DOCX</div>
                <div className="text-[11px] text-slate-500 mt-1">Extracts paragraphs, bullet/numbered lists, Word tables, Excel rows</div>
                <input type="file" accept=".csv,.txt,.xlsx,.xls,.docx" className="hidden" onChange={handleImportFile} />
              </label>

              <div className="space-y-2">
                <textarea
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  rows={4}
                  placeholder={'Paste one teacher name per line:\nProf. Md. Abdul Karim\nMrs. Nasima Akter, Senior Teacher, Bangla\nজনাব মোঃ রফিকুল ইসলাম'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs"
                />
                <button
                  type="button"
                  onClick={handleParsePaste}
                  disabled={!pasteText.trim()}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  Parse Pasted List
                </button>
              </div>
            </div>

            {rawHeaders.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-3 border-t border-slate-100 text-xs">
                {(['fullName', 'designation', 'department', 'category', 'mobileNumber', 'bloodGroup'] as const).map((field) => (
                  <div key={field}>
                    <label className="font-bold text-slate-600 block mb-1 capitalize">{field}</label>
                    <select
                      value={colMap[field]}
                      onChange={(e) => {
                        const next = { ...colMap, [field]: e.target.value };
                        setColMap(next);
                        buildCandidates(rawRows, next);
                      }}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-300"
                    >
                      <option value="">(None)</option>
                      {rawHeaders.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </div>

          {candidates.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2 text-xs font-bold">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">Valid: {validCount}</span>
                  <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">Duplicates: {dupCount}</span>
                  <span className="px-2.5 py-1 rounded-full bg-rose-100 text-rose-800">Invalid: {invCount}</span>
                </div>
                <button
                  type="button"
                  disabled={importing || !isOnline || (validCount + dupCount === 0)}
                  onClick={handleRunImport}
                  className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {importing && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                  Generate ID Cards ({validCount + candidates.filter((c) => c.validationStatus === 'DUPLICATE' && c.duplicateAction && c.duplicateAction !== 'SKIP').length})
                </button>
              </div>

              {importProgress && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                  <div className="flex justify-between font-bold">
                    <span>Cloud Import Progress: {importProgress.done}/{importProgress.total}</span>
                    <span>Imported: {importProgress.imported} • Skipped: {importProgress.skipped} • Failed: {importProgress.failed}</span>
                  </div>
                  <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-600 transition-all"
                      style={{ width: `${Math.round((importProgress.done / Math.max(1, importProgress.total)) * 100)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="overflow-x-auto max-h-[380px] border border-slate-200 rounded-xl">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 sticky top-0 text-[11px] uppercase text-slate-600">
                    <tr>
                      <th className="p-2">#</th>
                      <th className="p-2">Full Name</th>
                      <th className="p-2">Designation</th>
                      <th className="p-2">Department</th>
                      <th className="p-2">Mobile</th>
                      <th className="p-2">Status / Duplicate Action</th>
                      <th className="p-2 text-right">Remove</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {candidates.map((c, idx) => (
                      <tr key={c.tempId}>
                        <td className="p-2 font-mono text-slate-400">{c.rowNumber}</td>
                        <td className="p-2">
                          <input
                            value={c.fullName}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...c, fullName: e.target.value, validationStatus: e.target.value.trim() ? c.validationStatus === 'INVALID' ? 'VALID' : c.validationStatus : 'INVALID' };
                              setCandidates(next);
                            }}
                            className="w-full px-2 py-1 border border-slate-200 rounded-lg font-semibold"
                          />
                        </td>
                        <td className="p-2">{c.designation || '—'}</td>
                        <td className="p-2">{c.department || '—'}</td>
                        <td className="p-2 font-mono">{c.mobileNumber || '—'}</td>
                        <td className="p-2">
                          {c.validationStatus === 'VALID' && <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">VALID</span>}
                          {c.validationStatus === 'INVALID' && <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">{c.errorMessage || 'INVALID'}</span>}
                          {c.validationStatus === 'DUPLICATE' && (
                            <div className="space-y-1">
                              <span className="text-[10px] text-amber-800 font-bold block">{c.duplicateMatch?.reason}</span>
                              <select
                                value={c.duplicateAction || 'SKIP'}
                                onChange={(e) => {
                                  const next = [...candidates];
                                  next[idx] = { ...c, duplicateAction: e.target.value as any };
                                  setCandidates(next);
                                }}
                                className="px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-[10px] font-bold"
                              >
                                <option value="SKIP">Skip Duplicate</option>
                                <option value="UPDATE">Update Existing</option>
                                <option value="CREATE_SEPARATE">Create Separate</option>
                              </select>
                            </div>
                          )}
                        </td>
                        <td className="p-2 text-right">
                          <button
                            type="button"
                            onClick={() => setCandidates(candidates.filter((item) => item.tempId !== c.tempId))}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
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
          )}
        </div>
      )}

      {mode === 'photos' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">Bulk Photograph Upload & Auto-Matching</h3>
              <p className="text-xs text-slate-500">Name files using Teacher Pass IDs (e.g. <code className="font-mono bg-slate-100 px-1 rounded">TCH-2027-0001.jpg</code>). Existing photos require explicit confirmation before replacement.</p>
            </div>
            <label className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Select Photographs
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={handleBulkPhotoFiles} />
            </label>
          </div>

          {bulkPhotos.length > 0 && (
            <div className="space-y-3">
              <div className="max-h-[340px] overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
                {bulkPhotos.map((item, idx) => (
                  <div key={`${item.file.name}-${idx}`} className="p-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-mono font-bold text-slate-800 truncate">{item.file.name}</div>
                      <div className="text-slate-500">
                        {item.matchedRow ? `${item.matchedRow.teacher.fullName} (${item.matchedRow.pass?.passId})` : 'No matching Pass ID found'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {item.status === 'MATCHED' && <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">Matched</span>}
                      {item.status === 'UNMATCHED' && <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">Unmatched</span>}
                      {item.status === 'EXISTING' && (
                        <label className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-800 bg-amber-50 px-2 py-1 rounded-lg border border-amber-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.replaceConfirmed}
                            onChange={(e) => {
                              const next = [...bulkPhotos];
                              next[idx] = { ...item, replaceConfirmed: e.target.checked };
                              setBulkPhotos(next);
                            }}
                          />
                          Confirm Replace
                        </label>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={uploadingPhotos || !isOnline}
                  onClick={handleUploadBulkPhotos}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {uploadingPhotos ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Upload Matched Photos to Cloud
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
