import React, { useEffect, useState } from 'react';
import { Palette, Save, Copy, RotateCcw, CheckCircle2, Sparkles } from 'lucide-react';
import {
  TeacherCardBackConfig,
  TeacherCardTemplate,
  TeacherCardTemplateConfig,
  TeacherEnrichedRow,
} from '../../../types/teacher';
import {
  DEFAULT_TEACHER_BACK_CONFIG,
  DEFAULT_TEACHER_TEMPLATE_CONFIG,
  mergeTeacherCardConfig,
} from '../../../utils/teacherCardTemplate';
import { generateTeacherCardSvg } from '../../../utils/teacherCardGenerator';
import { TeacherService } from '../../../services/teacherService';

interface Props {
  templates: TeacherCardTemplate[];
  rows: TeacherEnrichedRow[];
  customizeTarget: TeacherEnrichedRow | null;
  actorId: string;
  actorName: string;
  isOnline: boolean;
  onClearTarget: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', message: string) => void;
}

export const TeacherCardDesigner: React.FC<Props> = ({
  templates,
  rows,
  customizeTarget,
  actorId,
  actorName,
  isOnline,
  onClearTarget,
  onRefresh,
  onNotify,
}) => {
  const defaultTpl = templates.find((t) => t.isDefault) || templates[0] || null;
  const [selectedTplId, setSelectedTplId] = useState<string>(defaultTpl?.id || '');
  const [name, setName] = useState(defaultTpl?.name || 'Official Gold Faculty Pass 2027');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(defaultTpl?.orientation || 'portrait');
  const [widthMm, setWidthMm] = useState(defaultTpl?.widthMm || 60);
  const [heightMm, setHeightMm] = useState(defaultTpl?.heightMm || 90);
  const [config, setConfig] = useState<TeacherCardTemplateConfig>(
    customizeTarget
      ? mergeTeacherCardConfig(defaultTpl, customizeTarget.customization?.overrideJson)
      : { ...DEFAULT_TEACHER_TEMPLATE_CONFIG, ...(defaultTpl?.configJson || {}) }
  );
  const [backConfig, setBackConfig] = useState<TeacherCardBackConfig>({
    ...DEFAULT_TEACHER_BACK_CONFIG,
    ...(defaultTpl?.backConfigJson || {}),
  });
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [previewSvg, setPreviewSvg] = useState('');
  const [saving, setSaving] = useState(false);

  const previewRow: TeacherEnrichedRow =
    customizeTarget ||
    rows[0] || {
      teacher: {
        id: 'preview',
        teacherCode: 'TCHR-0001',
        fullName: 'Prof. Sample Teacher',
        designation: 'Senior Teacher',
        department: 'Mathematics',
        category: 'Current Teacher',
        mobileNumber: '01700-000000',
        bloodGroup: 'B+',
        photoTransform: { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 },
        isDeleted: false,
        createdAt: new Date().toISOString(),
      },
      pass: {
        id: 'preview-pass',
        teacherId: 'preview',
        passId: 'TCH-2027-0001',
        token: 'TCH-PREVIEW',
        qrPayload: JSON.stringify({ type: 'TEACHER', id: 'TCH-2027-0001', token: 'TCH-PREVIEW' }),
        status: 'ACTIVE',
        isCurrent: true,
        createdAt: new Date().toISOString(),
      },
      allPasses: [],
      attendance: null,
      mealEntitlements: {},
      mealRedemptions: {},
    };

  useEffect(() => {
    const t = templates.find((item) => item.id === selectedTplId) || defaultTpl;
    if (!t) return;
    setName(t.name);
    setOrientation(t.orientation);
    setWidthMm(t.widthMm);
    setHeightMm(t.heightMm);
    if (!customizeTarget) {
      setConfig({ ...DEFAULT_TEACHER_TEMPLATE_CONFIG, ...t.configJson });
    }
    setBackConfig({ ...DEFAULT_TEACHER_BACK_CONFIG, ...t.backConfigJson });
  }, [selectedTplId]);

  useEffect(() => {
    let alive = true;
    const tempTpl: TeacherCardTemplate = {
      id: selectedTplId || 'draft',
      name,
      orientation,
      widthMm,
      heightMm,
      configJson: config,
      backConfigJson: backConfig,
      version: 1,
      isDefault: false,
      createdAt: new Date().toISOString(),
    };
    generateTeacherCardSvg(previewRow, [tempTpl], side, config, tempTpl).then((svg) => {
      if (alive) setPreviewSvg(svg);
    });
    return () => {
      alive = false;
    };
  }, [config, backConfig, orientation, widthMm, heightMm, side, customizeTarget?.teacher.id, rows[0]?.teacher.id]);

  const handleSaveGlobal = async (asDefault = false, asCopy = false) => {
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    setSaving(true);
    try {
      const existing = templates.find((t) => t.id === selectedTplId);
      const saved = await TeacherService.saveTemplate(
        {
          id: asCopy ? undefined : existing?.id,
          name: asCopy ? `${name} (Copy)` : name,
          orientation,
          widthMm,
          heightMm,
          configJson: config,
          backConfigJson: backConfig,
          isDefault: asDefault || Boolean(existing?.isDefault && !asCopy),
          version: asCopy ? 0 : existing?.version || 0,
        },
        actorId,
        actorName
      );
      setSelectedTplId(saved.id);
      await onRefresh();
      onNotify('success', asCopy ? 'Template duplicated to cloud.' : 'Template saved to cloud.');
    } catch (e: any) {
      onNotify('error', e?.message || 'Failed to save template.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveIndividual = async () => {
    if (!customizeTarget) return;
    if (!isOnline) {
      onNotify('error', 'INTERNET_CONNECTION_REQUIRED');
      return;
    }
    setSaving(true);
    try {
      await TeacherService.saveTeacherCustomization(customizeTarget.teacher.id, config, selectedTplId || null, actorName);
      await onRefresh();
      onNotify('success', `Saved custom layout for ${customizeTarget.teacher.fullName}.`);
    } catch (e: any) {
      onNotify('error', e?.message || 'Failed to save individual customization.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetIndividual = async () => {
    if (!customizeTarget) return;
    setSaving(true);
    try {
      await TeacherService.resetTeacherCustomization(customizeTarget.teacher.id);
      await onRefresh();
      onNotify('success', 'Individual customization reset to global template.');
      onClearTarget();
    } catch (e: any) {
      onNotify('error', e?.message || 'Failed to reset customization.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Controls */}
      <div className="xl:col-span-5 space-y-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Palette className="w-4 h-4 text-amber-600" />
              {customizeTarget ? `Customizing: ${customizeTarget.teacher.fullName}` : 'Global ID Card Template Designer'}
            </h3>
            {customizeTarget && (
              <button type="button" onClick={onClearTarget} className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer">
                Back to Global
              </button>
            )}
          </div>

          {!customizeTarget && (
            <div className="space-y-2 text-xs">
              <label className="font-bold text-slate-600 block">Select Template</label>
              <select
                value={selectedTplId}
                onChange={(e) => setSelectedTplId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} (v{t.version}) {t.isDefault ? '★ Default' : ''}
                  </option>
                ))}
              </select>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Template name"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold"
              />
            </div>
          )}

          {/* Theme & Orientation */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-bold text-slate-600 block mb-1">Theme Preset</label>
              <select
                value={config.theme || 'gold'}
                onChange={(e) => setConfig((p) => ({ ...p, theme: e.target.value as any }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              >
                <option value="gold">Official Gold (Teacher_Card)</option>
                <option value="navy">Royal Navy</option>
                <option value="emerald">Emerald Academic</option>
                <option value="maroon">Heritage Maroon</option>
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Orientation</label>
              <select
                value={orientation}
                onChange={(e) => {
                  const o = e.target.value as 'portrait' | 'landscape';
                  setOrientation(o);
                  setWidthMm(o === 'portrait' ? 60 : 90);
                  setHeightMm(o === 'portrait' ? 90 : 60);
                }}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              >
                <option value="portrait">Portrait (60×90mm)</option>
                <option value="landscape">Landscape (90×60mm)</option>
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Badge Label</label>
              <input
                value={config.badgeLabel || 'TEACHER'}
                onChange={(e) => setConfig((p) => ({ ...p, badgeLabel: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-slate-300"
              />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Name Font Size ({config.nameFontSize || 48}px)</label>
              <input
                type="range"
                min={28}
                max={60}
                value={config.nameFontSize || 48}
                onChange={(e) => setConfig((p) => ({ ...p, nameFontSize: Number(e.target.value) }))}
                className="w-full mt-2"
              />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">Photo Size ({config.photoWidth || 240}px)</label>
              <input
                type="range"
                min={180}
                max={300}
                value={config.photoWidth || 240}
                onChange={(e) => setConfig((p) => ({ ...p, photoWidth: Number(e.target.value), photoHeight: Number(e.target.value) + 8 }))}
                className="w-full"
              />
            </div>
            <div>
              <label className="font-bold text-slate-600 block mb-1">QR Size ({config.qrSize || 170}px)</label>
              <input
                type="range"
                min={130}
                max={215}
                value={config.qrSize || 170}
                onChange={(e) => setConfig((p) => ({ ...p, qrSize: Number(e.target.value) }))}
                className="w-full"
              />
            </div>
          </div>

          {/* Field Toggles */}
          <div className="flex flex-wrap gap-3 pt-1 text-xs">
            {[
              ['showDesignation', 'Designation'],
              ['showDepartment', 'Department'],
              ['showCategory', 'Category'],
              ['showMobile', 'Mobile'],
              ['showBloodGroup', 'Blood Group'],
              ['showVerticalLabel', 'Vertical Label'],
            ].map(([k, label]) => (
              <label key={k} className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean((config as any)[k])}
                  onChange={(e) => setConfig((p) => ({ ...p, [k]: e.target.checked }))}
                />
                {label}
              </label>
            ))}
          </div>

          {/* Back Side Settings */}
          <div className="border-t border-slate-200 pt-3 space-y-2 text-xs">
            <h4 className="font-black text-slate-700 uppercase tracking-wider text-[11px]">Back Side Settings</h4>
            <input
              value={backConfig.title || ''}
              onChange={(e) => setBackConfig((p) => ({ ...p, title: e.target.value }))}
              placeholder="Back Card Title"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
            />
            <input
              value={backConfig.signatureLabel || ''}
              onChange={(e) => setBackConfig((p) => ({ ...p, signatureLabel: e.target.value }))}
              placeholder="Authorized Signature Label"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
            />
            <input
              value={backConfig.emergencyPhone || ''}
              onChange={(e) => setBackConfig((p) => ({ ...p, emergencyPhone: e.target.value }))}
              placeholder="Help Desk Phone"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
            />
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200">
            {customizeTarget ? (
              <>
                <button
                  type="button"
                  disabled={saving || !isOnline}
                  onClick={handleSaveIndividual}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Save Individual Style
                </button>
                <button
                  type="button"
                  disabled={saving || !isOnline}
                  onClick={handleResetIndividual}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset to Global
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={saving || !isOnline}
                  onClick={() => handleSaveGlobal(false, false)}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" /> Save Template
                </button>
                <button
                  type="button"
                  disabled={saving || !isOnline}
                  onClick={() => handleSaveGlobal(true, false)}
                  className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Set Default
                </button>
                <button
                  type="button"
                  disabled={saving || !isOnline}
                  onClick={() => handleSaveGlobal(false, true)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Duplicate
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Live Preview */}
      <div className="xl:col-span-7 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col items-center justify-center gap-4">
        <div className="w-full flex items-center justify-between">
          <span className="text-xs font-black uppercase tracking-wider text-slate-600">Live Card Preview</span>
          <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden">
            {(['front', 'back'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSide(s)}
                className={`px-4 py-1.5 text-xs font-bold uppercase cursor-pointer ${
                  side === s ? 'bg-amber-600 text-white' : 'bg-white text-slate-600'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
        <div className="w-full flex justify-center bg-slate-100 rounded-2xl p-6 border border-slate-200 min-h-[420px] items-center">
          {previewSvg && (
            <div
              className={`${orientation === 'landscape' ? 'max-w-[540px]' : 'max-w-[360px]'} w-full shadow-2xl rounded-2xl overflow-hidden`}
              dangerouslySetInnerHTML={{ __html: previewSvg }}
            />
          )}
        </div>
      </div>
    </div>
  );
};
