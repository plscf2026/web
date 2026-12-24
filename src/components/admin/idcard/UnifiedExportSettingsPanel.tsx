import React, { useMemo, useState } from 'react';
import {
  Check,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Settings2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  CardFormatPresetKey,
  MeasurementUnit,
  PaperSizeKey,
  PdfQualityPreset,
  UnifiedExportPersistedConfig,
  UnifiedExportPreset,
  UnifiedExportSettings,
} from '../../../types/unifiedIdCardExport';
import {
  BUILT_IN_EXPORT_PRESETS,
  computePrintSheetLayout,
  DEFAULT_UNIFIED_EXPORT_SETTINGS,
  formatCardSizeLabel,
  fromMm,
  getPresetCardDimensionsMm,
  resolveCardPhysicalDimensionsMm,
} from '../../../utils/unifiedIdCardExport';

interface UnifiedExportSettingsPanelProps {
  config: UnifiedExportPersistedConfig;
  canEditGlobalSettings: boolean;
  isSaving: boolean;
  onSelectPreset: (presetId: string) => void;
  onUpdateSettings: (nextSettings: UnifiedExportSettings) => void;
  onSaveConfig: (nextConfig: UnifiedExportPersistedConfig) => Promise<void>;
  onResetDefaults: () => Promise<void>;
}

export const UnifiedExportSettingsPanel: React.FC<UnifiedExportSettingsPanelProps> = ({
  config,
  canEditGlobalSettings,
  isSaving,
  onSelectPreset,
  onUpdateSettings,
  onSaveConfig,
  onResetDefaults,
}) => {
  const s = config.lastUsedSettings;
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetDesc, setNewPresetDesc] = useState('');
  const [showNewPresetForm, setShowNewPresetForm] = useState(false);

  const cardDims = useMemo(() => resolveCardPhysicalDimensionsMm(s), [s]);
  const sheetLayout = useMemo(() => computePrintSheetLayout(s), [s]);

  const handleCardFormatChange = (format: CardFormatPresetKey) => {
    const dims = getPresetCardDimensionsMm(format, s.cardWidth, s.cardHeight, s.unit);
    onUpdateSettings({
      ...s,
      cardFormat: format,
      cardWidth: fromMm(dims.widthMm, s.unit),
      cardHeight: fromMm(dims.heightMm, s.unit),
    });
  };

  const handleUnitChange = (nextUnit: MeasurementUnit) => {
    if (nextUnit === s.unit) return;
    const dims = resolveCardPhysicalDimensionsMm(s);
    onUpdateSettings({
      ...s,
      unit: nextUnit,
      cardWidth: fromMm(dims.widthMm, nextUnit),
      cardHeight: fromMm(dims.heightMm, nextUnit),
      paperWidth: fromMm(s.unit === 'in' ? s.paperWidth * 25.4 : s.paperWidth, nextUnit),
      paperHeight: fromMm(s.unit === 'in' ? s.paperHeight * 25.4 : s.paperHeight, nextUnit),
    });
  };

  const handleSaveAsNewPreset = async () => {
    const name = newPresetName.trim();
    if (!name) return;
    const preset: UnifiedExportPreset = {
      id: `preset_custom_${Date.now()}`,
      name,
      description: newPresetDesc.trim() || `${formatCardSizeLabel(s)} • ${s.layoutMode === 'print_sheet' ? `${s.paperSize} Sheet` : 'Individual Page'}`,
      isDefault: false,
      isBuiltIn: false,
      settings: { ...s },
      updatedAt: new Date().toISOString(),
    };
    const nextConfig: UnifiedExportPersistedConfig = {
      ...config,
      activePresetId: preset.id,
      presets: [...config.presets, preset],
    };
    await onSaveConfig(nextConfig);
    setNewPresetName('');
    setNewPresetDesc('');
    setShowNewPresetForm(false);
  };

  const handleUpdateCurrentPreset = async () => {
    const updatedPresets = config.presets.map((p) =>
      p.id === config.activePresetId
        ? { ...p, settings: { ...s }, updatedAt: new Date().toISOString() }
        : p
    );
    await onSaveConfig({ ...config, presets: updatedPresets });
  };

  const handleDeleteCustomPreset = async (presetId: string) => {
    const target = config.presets.find((p) => p.id === presetId);
    if (!target || target.isBuiltIn) return;
    const remaining = config.presets.filter((p) => p.id !== presetId);
    const nextActive =
      config.activePresetId === presetId
        ? remaining[0]?.id || BUILT_IN_EXPORT_PRESETS[0].id
        : config.activePresetId;
    await onSaveConfig({
      ...config,
      activePresetId: nextActive,
      presets: remaining,
    });
  };

  return (
    <div className="space-y-6">
      {/* RBAC Notice for Non-Super-Admins */}
      {!canEditGlobalSettings && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900">
          <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Protected Super Admin Settings:</span> You can select any approved export preset below for your PDF exports. Creating or modifying global settings requires Super Admin privileges.
          </div>
        </div>
      )}

      {/* Smart Export Presets */}
      <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600" />
              <span>Smart Export Presets</span>
            </h3>
            <p className="text-xs text-slate-500">
              One-click configurations for PVC card printers, A4 office sheets, or distribution PDFs.
            </p>
          </div>
          {canEditGlobalSettings && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowNewPresetForm((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save New Preset</span>
              </button>
              <button
                type="button"
                onClick={() => void onResetDefaults()}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Defaults</span>
              </button>
            </div>
          )}
        </div>

        {showNewPresetForm && canEditGlobalSettings && (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Preset Name</label>
              <input
                type="text"
                value={newPresetName}
                onChange={(e) => setNewPresetName(e.target.value)}
                placeholder="e.g. Duplex PVC 300 DPI"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Description</label>
              <input
                type="text"
                value={newPresetDesc}
                onChange={(e) => setNewPresetDesc(e.target.value)}
                placeholder="Optional short note"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs bg-white"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleSaveAsNewPreset()}
                disabled={!newPresetName.trim() || isSaving}
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                Save Preset
              </button>
              <button
                type="button"
                onClick={() => setShowNewPresetForm(false)}
                className="py-2 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {config.presets.map((preset) => {
            const active = config.activePresetId === preset.id;
            return (
              <div
                key={preset.id}
                onClick={() => onSelectPreset(preset.id)}
                className={`p-4 rounded-2xl border-2 text-left transition-all cursor-pointer flex flex-col justify-between space-y-2 ${
                  active
                    ? 'border-emerald-600 bg-emerald-50/40 ring-1 ring-emerald-600/20'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-black text-slate-900">{preset.name}</span>
                      {preset.isDefault && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[9px] font-bold uppercase">
                          Default
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">{preset.description}</p>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                      active ? 'bg-emerald-600 text-white' : 'border border-slate-300 bg-white'
                    }`}
                  >
                    {active && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[10px] text-slate-500">
                  <span className="font-mono">{formatCardSizeLabel(preset.settings)}</span>
                  {canEditGlobalSettings && !preset.isBuiltIn && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteCustomPreset(preset.id);
                      }}
                      className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer"
                      title="Delete custom preset"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Physical Card Size vs Paper Sheet Layout Configuration */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                <Settings2 className="w-4 h-4 text-sky-600" />
                <span>Custom Card Size &amp; PDF Layout</span>
              </h3>
              <p className="text-xs text-slate-500">
                Configure physical card dimensions separately from paper sheet layout.
              </p>
            </div>
            {canEditGlobalSettings && (
              <button
                type="button"
                onClick={() => void handleUpdateCurrentPreset()}
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSaving ? 'Saving...' : 'Save Settings'}</span>
              </button>
            )}
          </div>

          <fieldset disabled={!canEditGlobalSettings} className="space-y-5 disabled:opacity-70">
            {/* Section A: Physical Card Dimensions */}
            <div className="space-y-3">
              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                1. Physical Card Dimensions
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {(
                  [
                    { id: 'CR80', label: 'CR80 PVC (54×86)' },
                    { id: 'OFFICIAL_60X90', label: 'Official (60×90)' },
                    { id: 'A5', label: 'A5 (148×210)' },
                    { id: 'A4', label: 'A4 (210×297)' },
                    { id: 'CUSTOM', label: 'Custom Size' },
                  ] as const
                ).map((fmt) => (
                  <button
                    key={fmt.id}
                    type="button"
                    onClick={() => handleCardFormatChange(fmt.id)}
                    className={`px-2.5 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      s.cardFormat === fmt.id
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Width ({s.unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={s.unit === 'in' ? 0.8 : 20}
                    value={s.cardWidth}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...s,
                        cardFormat: 'CUSTOM',
                        cardWidth: Number(e.target.value) || 54,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Height ({s.unit})
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={s.unit === 'in' ? 0.8 : 20}
                    value={s.cardHeight}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...s,
                        cardFormat: 'CUSTOM',
                        cardHeight: Number(e.target.value) || 86,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Unit</label>
                  <select
                    value={s.unit}
                    onChange={(e) => handleUnitChange(e.target.value as MeasurementUnit)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-bold"
                  >
                    <option value="mm">Millimeters (mm)</option>
                    <option value="in">Inches (in)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Card Orientation
                  </label>
                  <select
                    value={s.cardOrientation}
                    onChange={(e) =>
                      onUpdateSettings({
                        ...s,
                        cardOrientation: e.target.value as 'portrait' | 'landscape',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-bold"
                  >
                    <option value="portrait">Portrait</option>
                    <option value="landscape">Landscape</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Section B: PDF Layout Mode */}
            <div className="space-y-3 pt-3 border-t border-slate-100">
              <div className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                2. PDF Layout Mode
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...s, layoutMode: 'individual_page' })}
                  className={`p-3.5 rounded-xl border-2 text-left cursor-pointer transition-all ${
                    s.layoutMode === 'individual_page'
                      ? 'border-emerald-600 bg-emerald-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs font-black text-slate-900">
                    Mode 1: Individual Card Page
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    One card per PDF page at exact physical card size ({cardDims.widthMm}×{cardDims.heightMm} mm).
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...s, layoutMode: 'print_sheet' })}
                  className={`p-3.5 rounded-xl border-2 text-left cursor-pointer transition-all ${
                    s.layoutMode === 'print_sheet'
                      ? 'border-emerald-600 bg-emerald-50/40'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs font-black text-slate-900">
                    Mode 2: Print Sheet (Multi-Card)
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Arrange multiple cards on {s.paperSize} paper with margins &amp; cutting marks.
                  </p>
                </button>
              </div>

              {s.layoutMode === 'print_sheet' && (
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Paper Size
                      </label>
                      <select
                        value={s.paperSize}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, paperSize: e.target.value as PaperSizeKey })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-bold"
                      >
                        <option value="A4">A4 (210×297 mm)</option>
                        <option value="A5">A5 (148×210 mm)</option>
                        <option value="LETTER">Letter (215.9×279.4 mm)</option>
                        <option value="CUSTOM">Custom Sheet</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Sheet Orientation
                      </label>
                      <select
                        value={s.paperOrientation}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...s,
                            paperOrientation: e.target.value as 'portrait' | 'landscape',
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-bold"
                      >
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Cards Per Page (0 = Auto)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={30}
                        value={s.cardsPerPage}
                        onChange={(e) =>
                          onUpdateSettings({
                            ...s,
                            cardsPerPage: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Spacing X / Y (mm)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={s.gapXMm}
                          onChange={(e) =>
                            onUpdateSettings({ ...s, gapXMm: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                          title="Horizontal gap (mm)"
                        />
                        <input
                          type="number"
                          min={0}
                          max={30}
                          value={s.gapYMm}
                          onChange={(e) =>
                            onUpdateSettings({ ...s, gapYMm: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="w-1/2 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                          title="Vertical gap (mm)"
                        />
                      </div>
                    </div>
                  </div>

                  {s.paperSize === 'CUSTOM' && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Custom Paper Width ({s.unit})
                        </label>
                        <input
                          type="number"
                          value={s.paperWidth}
                          onChange={(e) =>
                            onUpdateSettings({ ...s, paperWidth: Number(e.target.value) || 210 })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Custom Paper Height ({s.unit})
                        </label>
                        <input
                          type="number"
                          value={s.paperHeight}
                          onChange={(e) =>
                            onUpdateSettings({ ...s, paperHeight: Number(e.target.value) || 297 })
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                        />
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Top (mm)</label>
                      <input
                        type="number"
                        min={0}
                        value={s.marginTopMm}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, marginTopMm: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Right (mm)</label>
                      <input
                        type="number"
                        min={0}
                        value={s.marginRightMm}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, marginRightMm: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Bottom (mm)</label>
                      <input
                        type="number"
                        min={0}
                        value={s.marginBottomMm}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, marginBottomMm: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold text-slate-500 mb-1">Left (mm)</label>
                      <input
                        type="number"
                        min={0}
                        value={s.marginLeftMm}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, marginLeftMm: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-mono bg-white"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-4 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={s.showCropMarks}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, showCropMarks: e.target.checked })
                        }
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      <span>Include cutting crop marks</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={s.showSheetHeader}
                        onChange={(e) =>
                          onUpdateSettings({ ...s, showSheetHeader: e.target.checked })
                        }
                        className="rounded border-slate-300 text-emerald-600"
                      />
                      <span>Include sheet header &amp; serial range</span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Section C: Front / Back & Quality */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Front / Back Layout
                </label>
                <select
                  value={s.sideLayout}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...s,
                      sideLayout: e.target.value as 'front_only' | 'front_and_back',
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-bold"
                >
                  <option value="front_only">Front Side Only (Official Template)</option>
                  <option value="front_and_back">Front + Back (Duplex Aligned)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  PDF Resolution &amp; Memory Profile
                </label>
                <select
                  value={s.quality}
                  onChange={(e) =>
                    onUpdateSettings({ ...s, quality: e.target.value as PdfQualityPreset })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs bg-white font-bold"
                >
                  <option value="high">High Print Master (1200×1800 px)</option>
                  <option value="standard">Standard Print (900×1350 px, auto-scales &gt;600)</option>
                  <option value="compact">Lightweight Bulk (640×960 px — 5,000+ cards)</option>
                </select>
              </div>
            </div>
          </fieldset>
        </div>

        {/* Live Geometry Preview Card */}
        <div className="bg-slate-900 text-white rounded-2xl p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold uppercase">
              Active Layout Preview
            </span>
            <h4 className="text-sm font-black">
              {s.layoutMode === 'individual_page'
                ? 'Individual Card Page'
                : `${s.paperSize} Print Sheet (${sheetLayout.cols}×${sheetLayout.rows})`}
            </h4>
            <p className="text-[11px] text-slate-400">
              Card: {cardDims.widthMm} × {cardDims.heightMm} mm •{' '}
              {s.sideLayout === 'front_and_back' ? 'Front + Back' : 'Front Only'}
            </p>
          </div>

          {/* Visual Mini Schematic */}
          <div className="flex-1 flex items-center justify-center py-4">
            {s.layoutMode === 'individual_page' ? (
              <div
                className="border-2 border-amber-400 bg-slate-800 rounded-lg flex flex-col items-center justify-center p-3 shadow-lg"
                style={{
                  width: cardDims.widthMm > cardDims.heightMm ? 150 : 100,
                  height: cardDims.widthMm > cardDims.heightMm ? 100 : 150,
                }}
              >
                <span className="text-[10px] font-bold text-amber-300">SINGLE CARD</span>
                <span className="text-[9px] text-slate-300 font-mono mt-1">
                  {cardDims.widthMm}×{cardDims.heightMm} mm
                </span>
              </div>
            ) : (
              <div
                className="border-2 border-slate-500 bg-white rounded-md p-2 flex flex-col items-center justify-center shadow-lg"
                style={{
                  width: sheetLayout.paperWidthMm > sheetLayout.paperHeightMm ? 185 : 132,
                  height: sheetLayout.paperWidthMm > sheetLayout.paperHeightMm ? 132 : 185,
                }}
              >
                <div
                  className="grid gap-1 w-full h-full place-items-center"
                  style={{
                    gridTemplateColumns: `repeat(${sheetLayout.cols}, minmax(0, 1fr))`,
                  }}
                >
                  {Array.from({ length: sheetLayout.perPage }).map((_, i) => (
                    <div
                      key={i}
                      className="w-full h-full min-h-[14px] rounded-xs bg-emerald-600/20 border border-emerald-600 flex items-center justify-center text-[8px] font-bold text-emerald-900"
                    >
                      {i + 1}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-800 text-[11px] text-slate-300 space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Output Format:</span>
              <span className="font-bold text-white">One Single Merged PDF</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Ordering Rule:</span>
              <span className="font-bold text-emerald-400">Card Serial No ↑</span>
            </div>
            {s.layoutMode === 'print_sheet' && (
              <div className="flex justify-between">
                <span className="text-slate-400">Cards / Sheet:</span>
                <span className="font-bold text-white">
                  {sheetLayout.perPage} ({sheetLayout.cols}×{sheetLayout.rows})
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export { DEFAULT_UNIFIED_EXPORT_SETTINGS };
