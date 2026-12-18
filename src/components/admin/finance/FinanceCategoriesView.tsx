import React, { useState } from 'react';
import {
  PlusCircle,
  Edit2,
  GripVertical,
  Eye,
  EyeOff,
  Archive,
  CheckCircle2,
  ChevronUp,
  ChevronDown,
  Layers,
} from 'lucide-react';
import { FinanceCategory, FinanceSubcategory } from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import {
  formatBdtAmount,
  CATEGORY_ICON_POOL,
  resolveUniqueCategoryVisuals,
  suggestCategoryVisual,
} from '../../../utils/centralFinanceRules';
import { FinanceCategoryIcon } from '../../financials/FinanceCategoryIcon';
import { Language } from '../../../types';

interface FinanceCategoriesViewProps {
  categories: FinanceCategory[];
  language?: Language;
  onChanged: () => void;
}

const ICON_OPTIONS = [...CATEGORY_ICON_POOL];

export const FinanceCategoriesView: React.FC<FinanceCategoriesViewProps> = ({
  categories,
  language = 'en',
  onChanged,
}) => {
  const isBn = language === 'bn';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draggedCatId, setDraggedCatId] = useState<string | null>(null);

  const categoryVisuals = resolveUniqueCategoryVisuals(categories);

  // Create Category Form
  const [newNameEn, setNewNameEn] = useState('');
  const [newNameBn, setNewNameBn] = useState('');
  const [newIcon, setNewIcon] = useState<string>(() =>
    suggestCategoryVisual({ nameEn: '' }, new Set(Array.from(categoryVisuals.values()).map((v) => v.icon))).icon
  );
  const [newColor, setNewColor] = useState('#0284C7');
  const [iconManuallyPicked, setIconManuallyPicked] = useState(false);

  // Rename Category State
  const [editingCat, setEditingCat] = useState<FinanceCategory | null>(null);
  const [editNameEn, setEditNameEn] = useState('');
  const [editNameBn, setEditNameBn] = useState('');
  const [editIcon, setEditIcon] = useState('Coins');
  const [editColor, setEditColor] = useState('#0284C7');

  const handleNewNameChange = (val: string) => {
    setNewNameEn(val);
    if (!iconManuallyPicked) {
      const used = new Set(Array.from(categoryVisuals.values()).map((v) => v.icon));
      const suggested = suggestCategoryVisual({ nameEn: val, nameBn: newNameBn }, used);
      setNewIcon(suggested.icon);
      setNewColor(suggested.color);
    }
  };

  // Subcategory Add/Edit
  const [addingSubForCatId, setAddingSubForCatId] = useState<string | null>(null);
  const [subNameEn, setSubNameEn] = useState('');
  const [subNameBn, setSubNameBn] = useState('');
  const [editingSub, setEditingSub] = useState<FinanceSubcategory | null>(null);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNameEn.trim()) return;
    setBusy(true);
    setError('');
    const res = await CentralFinanceService.manageCategory('CREATE_CATEGORY', {
      nameEn: newNameEn.trim(),
      nameBn: newNameBn.trim() || newNameEn.trim(),
      icon: newIcon,
      color: newColor,
    });
    setBusy(false);
    if (!res.success) setError(res.error || 'Failed to create category.');
    else {
      setNewNameEn('');
      setNewNameBn('');
      setIconManuallyPicked(false);
      onChanged();
    }
  };

  const handleSaveEditCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat || !editNameEn.trim()) return;
    setBusy(true);
    const res = await CentralFinanceService.manageCategory('UPDATE_CATEGORY', {
      id: editingCat.id,
      nameEn: editNameEn.trim(),
      nameBn: editNameBn.trim() || editNameEn.trim(),
      icon: editIcon,
      color: editColor,
      reason: 'Category renamed/updated',
    });
    setBusy(false);
    if (!res.success) setError(res.error || 'Failed to update category.');
    else {
      setEditingCat(null);
      onChanged();
    }
  };

  const handleToggleCatStatus = async (cat: FinanceCategory, status: 'ACTIVE' | 'INACTIVE' | 'ARCHIVED') => {
    setBusy(true);
    await CentralFinanceService.manageCategory('UPDATE_CATEGORY', {
      id: cat.id,
      status,
      reason: `Changed status to ${status}`,
    });
    setBusy(false);
    onChanged();
  };

  const handleToggleCatVisibility = async (cat: FinanceCategory) => {
    setBusy(true);
    await CentralFinanceService.manageCategory('UPDATE_CATEGORY', {
      id: cat.id,
      homepageVisible: !cat.homepageVisible,
      reason: 'Toggled homepage visibility',
    });
    setBusy(false);
    onChanged();
  };

  const reorderCategoriesList = async (ordered: FinanceCategory[]) => {
    setBusy(true);
    await CentralFinanceService.manageCategory('REORDER_CATEGORIES', {
      items: ordered.map((c, idx) => ({ id: c.id, sortOrder: idx + 1 })),
    });
    setBusy(false);
    onChanged();
  };

  const handleDropCategory = (targetId: string) => {
    if (!draggedCatId || draggedCatId === targetId) return;
    const list = [...categories];
    const fromIdx = list.findIndex((c) => c.id === draggedCatId);
    const toIdx = list.findIndex((c) => c.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    setDraggedCatId(null);
    void reorderCategoriesList(list);
  };

  const moveCategory = (index: number, dir: -1 | 1) => {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= categories.length) return;
    const list = [...categories];
    const [moved] = list.splice(index, 1);
    list.splice(nextIdx, 0, moved);
    void reorderCategoriesList(list);
  };

  const handleCreateSubcategory = async (e: React.FormEvent, categoryId: string) => {
    e.preventDefault();
    if (!subNameEn.trim()) return;
    setBusy(true);
    const res = await CentralFinanceService.manageCategory('CREATE_SUBCATEGORY', {
      categoryId,
      nameEn: subNameEn.trim(),
      nameBn: subNameBn.trim() || subNameEn.trim(),
    });
    setBusy(false);
    if (!res.success) setError(res.error || 'Failed to add subcategory.');
    else {
      setSubNameEn('');
      setSubNameBn('');
      setAddingSubForCatId(null);
      onChanged();
    }
  };

  const handleUpdateSubcategory = async (sub: FinanceSubcategory, patch: Record<string, any>) => {
    setBusy(true);
    await CentralFinanceService.manageCategory('UPDATE_SUBCATEGORY', {
      id: sub.id,
      ...patch,
    });
    setBusy(false);
    setEditingSub(null);
    onChanged();
  };

  return (
    <div className="space-y-5">
      {/* Create New Major Category */}
      <form
        onSubmit={handleCreateCategory}
        className="bg-white rounded-3xl p-5 border border-slate-200 shadow-xs space-y-3"
      >
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
          <Layers className="w-4 h-4 text-sky-600" />
          <span>{isBn ? 'নতুন প্রধান ব্যয় খাত তৈরি করুন' : 'Create Major Expense Category'}</span>
        </h3>
        {error && <p className="text-xs font-bold text-rose-700">{error}</p>}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <input
            type="text"
            value={newNameEn}
            onChange={(e) => handleNewNameChange(e.target.value)}
            placeholder="Category Name (English) *"
            required
            className="px-3 py-2.5 rounded-xl border border-slate-300"
          />
          <input
            type="text"
            value={newNameBn}
            onChange={(e) => setNewNameBn(e.target.value)}
            placeholder="খাতের নাম (বাংলা)"
            className="px-3 py-2.5 rounded-xl border border-slate-300"
          />
          <select
            value={newIcon}
            onChange={(e) => {
              setNewIcon(e.target.value);
              setIconManuallyPicked(true);
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-300 bg-white font-semibold"
          >
            {ICON_OPTIONS.map((ic) => (
              <option key={ic} value={ic}>{ic}</option>
            ))}
          </select>
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-300">
            <span className="text-slate-600 font-semibold">Color:</span>
            <input
              type="color"
              value={newColor}
              onChange={(e) => setNewColor(e.target.value)}
              className="h-7 w-10 cursor-pointer border-0 bg-transparent"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Add Category</span>
          </button>
        </div>
      </form>

      {/* Edit Category Inline Modal */}
      {editingCat && (
        <form
          onSubmit={handleSaveEditCategory}
          className="bg-sky-50 border-2 border-sky-300 rounded-3xl p-5 space-y-3 text-xs"
        >
          <h4 className="font-black text-sky-950">Rename / Style Category: {editingCat.nameEn}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              value={editNameEn}
              onChange={(e) => setEditNameEn(e.target.value)}
              required
              className="px-3 py-2 rounded-xl border border-sky-300 bg-white"
            />
            <input
              type="text"
              value={editNameBn}
              onChange={(e) => setEditNameBn(e.target.value)}
              className="px-3 py-2 rounded-xl border border-sky-300 bg-white"
            />
            <select
              value={editIcon}
              onChange={(e) => setEditIcon(e.target.value)}
              className="px-3 py-2 rounded-xl border border-sky-300 bg-white"
            >
              {ICON_OPTIONS.map((ic) => (
                <option key={ic} value={ic}>{ic}</option>
              ))}
            </select>
            <input
              type="color"
              value={editColor}
              onChange={(e) => setEditColor(e.target.value)}
              className="h-9 w-16 rounded border border-sky-300 bg-white p-1"
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-xl bg-sky-600 text-white font-bold cursor-pointer">
              Save Changes
            </button>
            <button type="button" onClick={() => setEditingCat(null)} className="px-4 py-2 rounded-xl bg-white border border-slate-300 font-bold cursor-pointer">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Hierarchical Category List (Drag & Drop + Up/Down Ordering) */}
      <div className="space-y-3">
        {categories.map((cat, idx) => {
          const visual = categoryVisuals.get(cat.id) || { icon: cat.icon, color: cat.color };
          return (
          <div
            key={cat.id}
            draggable
            onDragStart={() => setDraggedCatId(cat.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDropCategory(cat.id)}
            className={`bg-white rounded-3xl p-4 sm:p-5 border shadow-2xs space-y-3 transition ${
              cat.status === 'ARCHIVED' ? 'opacity-60 border-slate-200' : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <GripVertical className="w-4 h-4 text-slate-400 cursor-grab shrink-0" />
                <span
                  className="p-2 rounded-xl border shrink-0"
                  style={{
                    backgroundColor: `${visual.color}15`,
                    color: visual.color,
                    borderColor: `${visual.color}30`,
                  }}
                >
                  <FinanceCategoryIcon iconName={visual.icon} className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-black text-sm text-slate-900">{cat.nameEn}</h4>
                    <span className="text-xs text-slate-500">({cat.nameBn})</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700">
                      {cat.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono">
                    Approved Spend: {formatBdtAmount(cat.dbSpent + cat.adjAdd - cat.adjDed)} • {cat.expenseCount} Tx • Icon: {visual.icon}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={idx === 0 || busy}
                  onClick={() => moveCategory(idx, -1)}
                  className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  aria-label="Move category up"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === categories.length - 1 || busy}
                  onClick={() => moveCategory(idx, 1)}
                  className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                  aria-label="Move category down"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleCatVisibility(cat)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer flex items-center gap-1 ${
                    cat.homepageVisible
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {cat.homepageVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  <span>{cat.homepageVisible ? 'Visible' : 'Hidden'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(cat);
                    setEditNameEn(cat.nameEn);
                    setEditNameBn(cat.nameBn);
                    setEditIcon(cat.icon);
                    setEditColor(cat.color);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Edit2 className="w-3 h-3" />
                  <span>Rename</span>
                </button>
                {cat.status !== 'ACTIVE' ? (
                  <button
                    type="button"
                    onClick={() => void handleToggleCatStatus(cat, 'ACTIVE')}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Activate</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleToggleCatStatus(cat, 'ARCHIVED')}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Archive className="w-3 h-3" />
                    <span>Archive</span>
                  </button>
                )}
              </div>
            </div>

            {/* Subcategories */}
            <div className="pl-3 sm:pl-6 border-l-2 border-slate-200 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Subcategories ({cat.subcategories.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAddingSubForCatId(addingSubForCatId === cat.id ? null : cat.id)}
                  className="text-[11px] font-bold text-sky-700 hover:underline cursor-pointer"
                >
                  + Add Subcategory
                </button>
              </div>

              {addingSubForCatId === cat.id && (
                <form
                  onSubmit={(e) => void handleCreateSubcategory(e, cat.id)}
                  className="flex flex-col sm:flex-row gap-2 text-xs bg-slate-50 p-2.5 rounded-xl border border-slate-200"
                >
                  <input
                    type="text"
                    value={subNameEn}
                    onChange={(e) => setSubNameEn(e.target.value)}
                    placeholder="Subcategory Name (EN) *"
                    required
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <input
                    type="text"
                    value={subNameBn}
                    onChange={(e) => setSubNameBn(e.target.value)}
                    placeholder="উপ-খাতের নাম (BN)"
                    className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <button type="submit" disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">
                    Add
                  </button>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {cat.subcategories.map((sub) => (
                  <div
                    key={sub.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs"
                  >
                    {editingSub?.id === sub.id ? (
                      <div className="flex-1 flex gap-1">
                        <input
                          type="text"
                          defaultValue={sub.nameEn}
                          id={`sub-en-${sub.id}`}
                          className="w-full px-2 py-1 rounded border border-slate-300 bg-white text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const val = (document.getElementById(`sub-en-${sub.id}`) as HTMLInputElement)?.value;
                            if (val?.trim()) void handleUpdateSubcategory(sub, { nameEn: val.trim() });
                          }}
                          className="px-2 py-1 rounded bg-emerald-600 text-white font-bold text-[10px] cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-800 truncate">{sub.nameEn}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {formatBdtAmount(sub.dbSpent)} • {sub.expenseCount} Tx • {sub.status}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingSub(sub)}
                            className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
                            title="Rename subcategory"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleUpdateSubcategory(sub, {
                                status: sub.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE',
                              })
                            }
                            className="p-1 text-amber-700 hover:text-amber-900 cursor-pointer"
                            title={sub.status === 'ACTIVE' ? 'Archive' : 'Activate'}
                          >
                            <Archive className="w-3 h-3" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
};
