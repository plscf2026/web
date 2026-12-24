/**
 * PLSCF-2027 — Smart Year-wise ID Card & Unified PDF Export Pure Engine
 *
 * Strictly enforces:
 * - Zero mutation of database serial numbers, QR tokens, or registration records.
 * - Global Card Serial No sorting AFTER combining all selected years & categories.
 * - Deterministic numeric + zero-padded serial comparison & duplicate/missing validation.
 * - Exact physical card vs paper sheet geometry calculations (mm & inches).
 * - Role-based permission checks preserving Super Admin controls.
 */

import {
  RegistrationRecord,
  getPortalConfigByRole,
  normalizePortalRole,
} from '../types';
import { StudentIdCardRecord } from '../types/idcard';
import {
  CardFormatPresetKey,
  GlobalIdCardDashboardMetrics,
  MeasurementUnit,
  PaperSizeKey,
  UnifiedCardCategory,
  UnifiedCardValidationIssue,
  UnifiedExportCardItem,
  UnifiedExportPreset,
  UnifiedExportSettings,
  UnifiedExportValidationSummary,
  YearWiseSummary,
} from '../types/unifiedIdCardExport';
import {
  GuardianBookingRecord,
  isConfirmedGuardianBooking,
  resolveGuardianContact,
  resolveGuardianDisplayId,
} from './guardianBookingsView';
import { buildOfficialCardSvg, OfficialCardData } from './officialCardTemplates';

// ==========================================
// RBAC HELPERS
// ==========================================

export function canAccessIdCardExports(role?: string | null): boolean {
  if (!role || typeof role !== 'string') return false;
  const norm = normalizePortalRole(role);
  if (!norm) return false;
  const config = getPortalConfigByRole(norm);
  return Boolean(config?.allowedTabs?.includes('idCardManagement'));
}

export function canManageGlobalIdCardSettings(role?: string | null): boolean {
  if (!role || typeof role !== 'string') return false;
  return normalizePortalRole(role) === 'super_admin';
}

// ==========================================
// DEFAULT SETTINGS & SMART PRESETS
// ==========================================

export const DEFAULT_UNIFIED_EXPORT_SETTINGS: UnifiedExportSettings = {
  cardFormat: 'CR80',
  cardWidth: 54,
  cardHeight: 86,
  unit: 'mm',
  cardOrientation: 'portrait',
  layoutMode: 'individual_page',
  sideLayout: 'front_only',
  paperSize: 'A4',
  paperWidth: 210,
  paperHeight: 297,
  paperOrientation: 'portrait',
  marginTopMm: 14,
  marginRightMm: 14,
  marginBottomMm: 14,
  marginLeftMm: 14,
  gapXMm: 4,
  gapYMm: 4,
  cardsPerPage: 9,
  showCropMarks: true,
  showSheetHeader: true,
  quality: 'standard',
};

export const BUILT_IN_EXPORT_PRESETS: UnifiedExportPreset[] = [
  {
    id: 'preset_pvc_cr80',
    name: 'PVC Printing — CR80 Individual',
    description: 'Standard CR80 (54 × 86 mm) one card per page for direct PVC card printers.',
    isDefault: true,
    isBuiltIn: true,
    settings: {
      ...DEFAULT_UNIFIED_EXPORT_SETTINGS,
      cardFormat: 'CR80',
      cardWidth: 54,
      cardHeight: 86,
      unit: 'mm',
      layoutMode: 'individual_page',
      sideLayout: 'front_only',
      quality: 'high',
    },
  },
  {
    id: 'preset_office_a4',
    name: 'Office Printing — A4 Sheet (9/page)',
    description: 'A4 print sheet with 9 CR80 cards per page, margins, and cutting crop marks.',
    isDefault: false,
    isBuiltIn: true,
    settings: {
      ...DEFAULT_UNIFIED_EXPORT_SETTINGS,
      cardFormat: 'CR80',
      cardWidth: 54,
      cardHeight: 86,
      unit: 'mm',
      layoutMode: 'print_sheet',
      paperSize: 'A4',
      paperWidth: 210,
      paperHeight: 297,
      paperOrientation: 'portrait',
      marginTopMm: 12,
      marginRightMm: 18,
      marginBottomMm: 10,
      marginLeftMm: 18,
      gapXMm: 4,
      gapYMm: 2,
      cardsPerPage: 9,
      showCropMarks: true,
      showSheetHeader: true,
      quality: 'standard',
    },
  },
  {
    id: 'preset_distribution_60x90',
    name: 'Distribution — 60 × 90 mm Individual',
    description: 'Official PLSCF-2027 60 × 90 mm individual pages combined into one single PDF.',
    isDefault: false,
    isBuiltIn: true,
    settings: {
      ...DEFAULT_UNIFIED_EXPORT_SETTINGS,
      cardFormat: 'OFFICIAL_60X90',
      cardWidth: 60,
      cardHeight: 90,
      unit: 'mm',
      layoutMode: 'individual_page',
      sideLayout: 'front_only',
      quality: 'high',
    },
  },
];

// ==========================================
// UNIT & DIMENSION CONVERSIONS
// ==========================================

export function toMm(value: number, unit: MeasurementUnit): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return unit === 'in' ? Number((n * 25.4).toFixed(2)) : Number(n.toFixed(2));
}

export function fromMm(mm: number, unit: MeasurementUnit): number {
  const n = Number(mm);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return unit === 'in' ? Number((n / 25.4).toFixed(3)) : Number(n.toFixed(2));
}

export function getPresetCardDimensionsMm(
  format: CardFormatPresetKey,
  customW: number,
  customH: number,
  unit: MeasurementUnit
): { widthMm: number; heightMm: number } {
  switch (format) {
    case 'CR80':
      return { widthMm: 54, heightMm: 86 };
    case 'OFFICIAL_60X90':
      return { widthMm: 60, heightMm: 90 };
    case 'A5':
      return { widthMm: 148, heightMm: 210 };
    case 'A4':
      return { widthMm: 210, heightMm: 297 };
    case 'CUSTOM':
    default: {
      const w = Math.max(20, toMm(customW, unit) || 54);
      const h = Math.max(20, toMm(customH, unit) || 86);
      return { widthMm: w, heightMm: h };
    }
  }
}

export function resolveCardPhysicalDimensionsMm(settings: UnifiedExportSettings): {
  widthMm: number;
  heightMm: number;
} {
  const base = getPresetCardDimensionsMm(
    settings.cardFormat,
    settings.cardWidth,
    settings.cardHeight,
    settings.unit
  );
  if (settings.cardOrientation === 'landscape' && base.widthMm < base.heightMm) {
    return { widthMm: base.heightMm, heightMm: base.widthMm };
  }
  if (settings.cardOrientation === 'portrait' && base.widthMm > base.heightMm) {
    return { widthMm: base.heightMm, heightMm: base.widthMm };
  }
  return base;
}

export function resolvePaperDimensionsMm(settings: UnifiedExportSettings): {
  widthMm: number;
  heightMm: number;
} {
  const baseMap: Record<Exclude<PaperSizeKey, 'CUSTOM'>, { w: number; h: number }> = {
    A4: { w: 210, h: 297 },
    A5: { w: 148, h: 210 },
    LETTER: { w: 215.9, h: 279.4 },
  };
  let w = 210;
  let h = 297;
  if (settings.paperSize === 'CUSTOM') {
    w = Math.max(50, toMm(settings.paperWidth, settings.unit) || 210);
    h = Math.max(50, toMm(settings.paperHeight, settings.unit) || 297);
  } else {
    w = baseMap[settings.paperSize].w;
    h = baseMap[settings.paperSize].h;
  }

  if (settings.paperOrientation === 'landscape' && w < h) {
    return { widthMm: h, heightMm: w };
  }
  if (settings.paperOrientation === 'portrait' && w > h) {
    return { widthMm: h, heightMm: w };
  }
  return { widthMm: w, heightMm: h };
}

export interface SheetGridLayout {
  paperWidthMm: number;
  paperHeightMm: number;
  cardWidthMm: number;
  cardHeightMm: number;
  cols: number;
  rows: number;
  perPage: number;
  headerReserveMm: number;
  startXMm: number;
  startYMm: number;
  gapXMm: number;
  gapYMm: number;
}

export function computePrintSheetLayout(settings: UnifiedExportSettings): SheetGridLayout {
  const paper = resolvePaperDimensionsMm(settings);
  const card = resolveCardPhysicalDimensionsMm(settings);
  const headerReserveMm = settings.showSheetHeader ? 10 : 0;

  const availW = Math.max(
    card.widthMm,
    paper.widthMm - Math.max(0, settings.marginLeftMm) - Math.max(0, settings.marginRightMm)
  );
  const availH = Math.max(
    card.heightMm,
    paper.heightMm -
      Math.max(0, settings.marginTopMm) -
      Math.max(0, settings.marginBottomMm) -
      headerReserveMm
  );

  const gapX = Math.max(0, settings.gapXMm);
  const gapY = Math.max(0, settings.gapYMm);

  const maxCols = Math.max(1, Math.floor((availW + gapX) / (card.widthMm + gapX)));
  const maxRows = Math.max(1, Math.floor((availH + gapY) / (card.heightMm + gapY)));
  const maxFit = maxCols * maxRows;

  const requested =
    settings.cardsPerPage && settings.cardsPerPage > 0
      ? Math.min(settings.cardsPerPage, maxFit)
      : maxFit;

  const cols = Math.min(maxCols, requested);
  const rows = Math.min(maxRows, Math.ceil(requested / cols));

  const gridW = cols * card.widthMm + (cols - 1) * gapX;
  const gridH = rows * card.heightMm + (rows - 1) * gapY;

  const innerX = Math.max(0, settings.marginLeftMm);
  const innerY = Math.max(0, settings.marginTopMm) + headerReserveMm;
  const startXMm = innerX + Math.max(0, (availW - gridW) / 2);
  const startYMm = innerY + Math.max(0, (availH - gridH) / 2);

  return {
    paperWidthMm: paper.widthMm,
    paperHeightMm: paper.heightMm,
    cardWidthMm: card.widthMm,
    cardHeightMm: card.heightMm,
    cols,
    rows,
    perPage: requested,
    headerReserveMm,
    startXMm,
    startYMm,
    gapXMm: gapX,
    gapYMm: gapY,
  };
}

export function computeExpectedPageCount(
  cardCount: number,
  settings: UnifiedExportSettings
): number {
  if (cardCount <= 0) return 0;
  const sideMultiplier = settings.sideLayout === 'front_and_back' ? 2 : 1;
  if (settings.layoutMode === 'individual_page') {
    return cardCount * sideMultiplier;
  }
  const grid = computePrintSheetLayout(settings);
  const frontPages = Math.ceil(cardCount / Math.max(1, grid.perPage));
  return frontPages * sideMultiplier;
}

export function formatCardSizeLabel(settings: UnifiedExportSettings): string {
  const card = resolveCardPhysicalDimensionsMm(settings);
  if (settings.unit === 'in') {
    return `${fromMm(card.widthMm, 'in')}×${fromMm(card.heightMm, 'in')} in (${settings.cardFormat})`;
  }
  return `${card.widthMm}×${card.heightMm} mm (${settings.cardFormat})`;
}

// ==========================================
// SERIAL PARSING & STRICT GLOBAL SORTING
// ==========================================

/**
 * Parses a Card Serial No (supports both integer and zero-padded strings such as
 * "001", "00450", "#00450", 450, 12). Never alters or generates a serial.
 */
export function parseExportSerialNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 ? value : null;
  }
  const cleaned = String(value).trim().replace(/^#/, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * Formats an existing serial preserving original zero-padding if provided as a padded string,
 * or padding to 5 digits (or min 3 digits when < 450) without modifying the underlying value.
 */
export function formatExportSerialDisplay(value: unknown): string {
  const num = parseExportSerialNumber(value);
  if (num === null) return '';
  if (typeof value === 'string') {
    const cleaned = value.trim().replace(/^#/, '');
    if (/^0+\d+$/.test(cleaned) && cleaned.length >= 3) {
      return cleaned;
    }
  }
  return String(num).padStart(num >= 450 ? 5 : 3, '0');
}

const CATEGORY_TIE_ORDER: Record<UnifiedCardCategory, number> = {
  alumni: 1,
  current: 2,
  guardian: 3,
};

/**
 * MANDATORY GLOBAL SORTING RULE:
 * Primary key: Card Serial No (numeric ascending, handling zero-padded values accurately).
 * Unassigned/missing serials sort deterministically after valid serials (never dropped).
 * Deterministic tie-breaker: category order -> registrationId ascending.
 */
export function sortCardsByGlobalSerial(
  items: UnifiedExportCardItem[]
): UnifiedExportCardItem[] {
  return [...items].sort((a, b) => {
    if (a.cardSerialNumeric !== null && b.cardSerialNumeric !== null) {
      if (a.cardSerialNumeric !== b.cardSerialNumeric) {
        return a.cardSerialNumeric - b.cardSerialNumeric;
      }
    } else if (a.cardSerialNumeric !== null) {
      return -1;
    } else if (b.cardSerialNumeric !== null) {
      return 1;
    }

    const catDiff = CATEGORY_TIE_ORDER[a.cardCategory] - CATEGORY_TIE_ORDER[b.cardCategory];
    if (catDiff !== 0) return catDiff;

    const idCmp = a.registrationId.localeCompare(b.registrationId, 'en', {
      numeric: true,
      sensitivity: 'base',
    });
    if (idCmp !== 0) return idCmp;

    return a.uniqueKey.localeCompare(b.uniqueKey);
  });
}

// ==========================================
// UNIFIED CARD POOL BUILDER (FROM DB ROWS)
// ==========================================

function getBaseOrigin(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return 'https://www.plscf65.online';
}

function isUsablePhotoUrl(url?: string | null): boolean {
  const s = String(url || '').trim();
  if (!s) return false;
  if (s.includes('via.placeholder.com') || s.includes('images.unsplash.com')) return false;
  return true;
}

/**
 * Builds the complete, deduplicated unified card list directly from Supabase
 * `registrations_2027`, `guardian_registrations_2027`, and `student_id_cards` status rows.
 * Never invents serials, QR tokens, or missing fields.
 */
export function buildUnifiedCardPool(params: {
  registrations: RegistrationRecord[];
  guardians: GuardianBookingRecord[];
  idCardStatusRows?: StudentIdCardRecord[];
}): UnifiedExportCardItem[] {
  const { registrations, guardians, idCardStatusRows = [] } = params;

  const statusByRegId = new Map<string, StudentIdCardRecord>();
  for (const row of idCardStatusRows) {
    if (!row?.registrationId) continue;
    const key = row.registrationId.trim().toUpperCase();
    const prev = statusByRegId.get(key);
    if (!prev || Number(row.version || 1) >= Number(prev.version || 1)) {
      statusByRegId.set(key, row);
    }
  }

  const seenStudentIds = new Set<string>();
  const items: UnifiedExportCardItem[] = [];
  const studentByRegId = new Map<string, RegistrationRecord>();

  for (const reg of registrations || []) {
    if (!reg?.id) continue;
    const regKey = reg.id.trim().toUpperCase();
    if (seenStudentIds.has(regKey)) continue;

    // Only eligible paid & non-rejected/non-pending registrations
    const payStatus = String(reg.paymentStatus || '').trim().toLowerCase();
    const apprStatus = String(reg.registrationApprovalStatus || 'approved')
      .trim()
      .toLowerCase();
    if (payStatus !== 'paid' || apprStatus === 'pending' || apprStatus === 'rejected') {
      continue;
    }

    seenStudentIds.add(regKey);
    studentByRegId.set(regKey, reg);

    const statusRow = statusByRegId.get(regKey);
    const eventYear = Number(reg.year || statusRow?.eventYear || 2027);
    const isCurrent = reg.category === 'current';
    const photoUrl = String(reg.photoUrl || statusRow?.photoUrl || '').trim();
    const hasPhoto = isUsablePhotoUrl(photoUrl);
    const qrToken = String(reg.qrToken || statusRow?.qrToken || '').trim();

    const serialRaw = reg.cardSerialNumber ?? statusRow?.cardSerialNumber ?? null;
    const serialNumeric = parseExportSerialNumber(serialRaw);
    const serialFormatted = formatExportSerialDisplay(serialRaw);

    const batchLabel =
      reg.batchName?.trim() ||
      (isCurrent
        ? `Class ${reg.currentClass || 'Current'}`
        : `SSC ${reg.passingYear || 'Alumni'}`);

    const verifyUrl =
      statusRow?.verificationUrl?.startsWith('http')
        ? statusRow.verificationUrl
        : `${getBaseOrigin()}/verify-student-id?id=${encodeURIComponent(reg.id)}&token=${encodeURIComponent(qrToken)}`;

    let cardStatus = statusRow?.cardStatus || 'ELIGIBLE';
    let reviewReason = statusRow?.reviewReason;
    if (!hasPhoto || (reg.category === 'former' && !reg.passingYear?.trim())) {
      if (cardStatus === 'ELIGIBLE') {
        cardStatus = 'FLAGGED_REVIEW';
      }
      if (!reviewReason) {
        reviewReason = !hasPhoto
          ? 'Missing participant photograph'
          : 'Missing passing year for alumni record';
      }
    }

    items.push({
      uniqueKey: `student:${regKey}`,
      cardCategory: isCurrent ? 'current' : 'alumni',
      eventYear,
      registrationId: reg.id,
      participantName: String(reg.fullName || '').trim(),
      batchLabel,
      passingYear: reg.passingYear?.trim() || undefined,
      lastClassAttended: reg.lastClassAttended?.trim() || undefined,
      currentClass: reg.currentClass?.trim() || undefined,
      contactNumber: String(reg.mobileNumber || '').trim(),
      gender: reg.gender,
      photoUrl,
      hasPhoto,
      qrToken,
      verificationUrl: verifyUrl,
      cardSerialRaw: serialRaw,
      cardSerialNumeric: serialNumeric,
      cardSerialFormatted: serialFormatted,
      cardStatus,
      reviewReason,
      isPaidAndApproved: true,
    });
  }

  // Add independent Guardian passes from guardian_registrations_2027
  const seenGuardianIds = new Set<string>();
  const studentsWithGuardianRows = new Set<string>();

  for (const g of guardians || []) {
    if (!isConfirmedGuardianBooking(g)) continue;
    const gIdKey = String(g.id || '').trim().toUpperCase();
    if (!gIdKey || seenGuardianIds.has(gIdKey)) continue;
    seenGuardianIds.add(gIdKey);

    const linkedStudentKey = String(g.student_registration_id || '').trim().toUpperCase();
    const linkedStudent = linkedStudentKey ? studentByRegId.get(linkedStudentKey) : undefined;
    if (linkedStudentKey) {
      studentsWithGuardianRows.add(linkedStudentKey);
    }

    const displayId = resolveGuardianDisplayId(g);
    const eventYear = Number(g.year || linkedStudent?.year || 2027);
    const qrToken = String(g.qr_token || linkedStudent?.guardianQrToken || '').trim();
    const photoUrl = String(g.photo_url || linkedStudent?.parentPhotoUrl || '').trim();
    const hasPhoto = isUsablePhotoUrl(photoUrl);

    const serialRaw = g.card_serial_number ?? linkedStudent?.guardianCardSerialNumber ?? null;
    const serialNumeric = parseExportSerialNumber(serialRaw);
    const serialFormatted = formatExportSerialDisplay(serialRaw);

    const verifyUrl = `${getBaseOrigin()}/verify-parent-pass?id=${encodeURIComponent(
      displayId
    )}&studentId=${encodeURIComponent(g.student_registration_id || '')}&token=${encodeURIComponent(qrToken)}`;

    const parentStatusRow = linkedStudentKey ? statusByRegId.get(linkedStudentKey) : undefined;
    const isGenerated =
      parentStatusRow?.cardStatus === 'GENERATED' ||
      parentStatusRow?.cardStatus === 'REGENERATED';

    items.push({
      uniqueKey: `guardian:${gIdKey}`,
      cardCategory: 'guardian',
      eventYear,
      registrationId: displayId,
      linkedStudentId: linkedStudent?.id || g.student_registration_id || undefined,
      participantName: String(g.guardian_name || '').trim(),
      batchLabel:
        linkedStudent?.batchName?.trim() ||
        (linkedStudent?.passingYear ? `SSC ${linkedStudent.passingYear}` : 'Guardian Pass'),
      contactNumber: resolveGuardianContact(g) || linkedStudent?.mobileNumber || '',
      gender: linkedStudent?.gender,
      photoUrl,
      hasPhoto,
      qrToken,
      verificationUrl: verifyUrl,
      cardSerialRaw: serialRaw,
      cardSerialNumeric: serialNumeric,
      cardSerialFormatted: serialFormatted,
      cardStatus: !hasPhoto ? 'FLAGGED_REVIEW' : isGenerated ? 'GENERATED' : 'ELIGIBLE',
      reviewReason: !hasPhoto ? 'Missing guardian photograph' : undefined,
      isPaidAndApproved: true,
    });
  }

  // Legacy fallback: registrations with hasParent=true + guardianRegistrationId but no guardian table row
  for (const reg of studentByRegId.values()) {
    const regKey = reg.id.trim().toUpperCase();
    if (!reg.hasParent || studentsWithGuardianRows.has(regKey)) continue;
    const gId = String(reg.guardianRegistrationId || '').trim();
    const gTok = String(reg.guardianQrToken || '').trim();
    if (!gId && !gTok) continue;

    const effectiveGId = gId || `PAR-${reg.id}`;
    const gKey = effectiveGId.toUpperCase();
    if (seenGuardianIds.has(gKey)) continue;
    seenGuardianIds.add(gKey);

    const photoUrl = String(reg.parentPhotoUrl || '').trim();
    const hasPhoto = isUsablePhotoUrl(photoUrl);
    const serialRaw = reg.guardianCardSerialNumber ?? null;
    const serialNumeric = parseExportSerialNumber(serialRaw);
    const serialFormatted = formatExportSerialDisplay(serialRaw);

    items.push({
      uniqueKey: `guardian:${gKey}`,
      cardCategory: 'guardian',
      eventYear: Number(reg.year || 2027),
      registrationId: effectiveGId,
      linkedStudentId: reg.id,
      participantName: String(reg.parentName || 'Parent / Guardian').trim(),
      batchLabel: reg.batchName || 'Guardian Pass',
      contactNumber: String(reg.parentPhone || reg.mobileNumber || '').trim(),
      gender: reg.gender,
      photoUrl,
      hasPhoto,
      qrToken: gTok || reg.qrToken || '',
      verificationUrl: `${getBaseOrigin()}/verify-parent-pass?id=${encodeURIComponent(
        effectiveGId
      )}&studentId=${encodeURIComponent(reg.id)}&token=${encodeURIComponent(gTok || reg.qrToken || '')}`,
      cardSerialRaw: serialRaw,
      cardSerialNumeric: serialNumeric,
      cardSerialFormatted: serialFormatted,
      cardStatus: !hasPhoto ? 'FLAGGED_REVIEW' : 'ELIGIBLE',
      reviewReason: !hasPhoto ? 'Missing guardian photograph' : undefined,
      isPaidAndApproved: true,
    });
  }

  return sortCardsByGlobalSerial(items);
}

// ==========================================
// FILTERING (YEAR-WISE, ALL YEARS, COMBINED CATEGORIES)
// ==========================================

export function selectAndSortCardsForExport(params: {
  allCards: UnifiedExportCardItem[];
  yearScope: 'ALL' | number;
  categories: UnifiedCardCategory[];
}): UnifiedExportCardItem[] {
  const { allCards, yearScope, categories } = params;
  const catSet = new Set(categories);
  const filtered = (allCards || []).filter((item) => {
    if (yearScope !== 'ALL' && item.eventYear !== yearScope) return false;
    if (catSet.size > 0 && !catSet.has(item.cardCategory)) return false;
    return true;
  });
  return sortCardsByGlobalSerial(filtered);
}

// ==========================================
// YEAR-WISE & DASHBOARD AGGREGATIONS
// ==========================================

export function computeYearWiseSummaries(
  allCards: UnifiedExportCardItem[]
): {
  metrics: GlobalIdCardDashboardMetrics;
  years: YearWiseSummary[];
} {
  const yearMap = new Map<number, UnifiedExportCardItem[]>();
  const eligibleStudentIds = new Set<string>();

  for (const item of allCards) {
    if (item.cardCategory !== 'guardian') {
      eligibleStudentIds.add(item.registrationId.toUpperCase());
    }
    const list = yearMap.get(item.eventYear);
    if (list) list.push(item);
    else yearMap.set(item.eventYear, [item]);
  }

  const years: YearWiseSummary[] = Array.from(yearMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, cards]) => {
      const sorted = sortCardsByGlobalSerial(cards);
      const studentSet = new Set<string>();
      let alumniCards = 0;
      let currentStudentCards = 0;
      let guardianCards = 0;
      let generatedCards = 0;
      let pendingCards = 0;
      let failedOrIncompleteCards = 0;

      const validSerials: string[] = [];

      for (const c of sorted) {
        if (c.cardCategory === 'alumni') {
          alumniCards++;
          studentSet.add(c.registrationId.toUpperCase());
        } else if (c.cardCategory === 'current') {
          currentStudentCards++;
          studentSet.add(c.registrationId.toUpperCase());
        } else {
          guardianCards++;
        }

        const hasIssue =
          c.cardStatus === 'FLAGGED_REVIEW' ||
          c.cardSerialNumeric === null ||
          !c.hasPhoto ||
          !c.qrToken ||
          c.qrToken === 'TOKEN';

        if (hasIssue) {
          failedOrIncompleteCards++;
        }

        if (c.cardStatus === 'GENERATED' || c.cardStatus === 'REGENERATED') {
          generatedCards++;
        } else {
          pendingCards++;
        }

        if (c.cardSerialFormatted) {
          validSerials.push(c.cardSerialFormatted);
        }
      }

      return {
        year,
        totalEligibleRegistrants: studentSet.size,
        totalCards: sorted.length,
        alumniCards,
        currentStudentCards,
        guardianCards,
        generatedCards,
        pendingCards,
        failedOrIncompleteCards,
        minSerial: validSerials.length > 0 ? validSerials[0] : null,
        maxSerial: validSerials.length > 0 ? validSerials[validSerials.length - 1] : null,
      };
    });

  const metrics: GlobalIdCardDashboardMetrics = {
    totalEligibleRegistrants: eligibleStudentIds.size,
    totalIdCards: allCards.length,
    generatedCards: years.reduce((s, y) => s + y.generatedCards, 0),
    pendingCards: years.reduce((s, y) => s + y.pendingCards, 0),
    failedOrIncompleteCards: years.reduce((s, y) => s + y.failedOrIncompleteCards, 0),
    availableYears: years.map((y) => y.year),
  };

  return { metrics, years };
}

// ==========================================
// SMART PRE-EXPORT VALIDATION
// ==========================================

export function validateCardsBeforeExport(
  selectedCards: UnifiedExportCardItem[],
  knownStudentIds?: Set<string>
): UnifiedExportValidationSummary {
  const issues: UnifiedCardValidationIssue[] = [];
  const problematicCardKeys = new Set<string>();
  const serialMap = new Map<number, UnifiedExportCardItem[]>();

  let missingSerialCount = 0;
  let failedOrFlaggedCount = 0;

  for (const card of selectedCards) {
    // 1. Card Serial No exists
    if (card.cardSerialNumeric === null) {
      missingSerialCount++;
      problematicCardKeys.add(card.uniqueKey);
      issues.push({
        cardKey: card.uniqueKey,
        registrationId: card.registrationId,
        participantName: card.participantName || 'Unknown',
        cardCategory: card.cardCategory,
        eventYear: card.eventYear,
        cardSerialFormatted: 'MISSING',
        code: 'MISSING_SERIAL',
        severity: 'error',
        message: 'Card Serial No is missing in the database (never auto-generated during export).',
      });
    } else {
      const list = serialMap.get(card.cardSerialNumeric);
      if (list) list.push(card);
      else serialMap.set(card.cardSerialNumeric, [card]);
    }

    // 2. Required participant data
    if (!card.participantName.trim() || !card.registrationId.trim()) {
      problematicCardKeys.add(card.uniqueKey);
      issues.push({
        cardKey: card.uniqueKey,
        registrationId: card.registrationId || 'UNKNOWN',
        participantName: card.participantName || 'Missing Name',
        cardCategory: card.cardCategory,
        eventYear: card.eventYear,
        cardSerialFormatted: card.cardSerialFormatted || 'MISSING',
        code: 'MISSING_PARTICIPANT_DATA',
        severity: 'error',
        message: 'Required participant name or registration ID is missing.',
      });
    }

    // 3. Required photo
    if (!card.hasPhoto) {
      problematicCardKeys.add(card.uniqueKey);
      issues.push({
        cardKey: card.uniqueKey,
        registrationId: card.registrationId,
        participantName: card.participantName,
        cardCategory: card.cardCategory,
        eventYear: card.eventYear,
        cardSerialFormatted: card.cardSerialFormatted || 'MISSING',
        code: 'MISSING_PHOTO',
        severity: 'warning',
        message: 'Participant photograph is missing or uses a placeholder.',
      });
    }

    // 4. QR Token validation
    if (!card.qrToken || card.qrToken === 'TOKEN' || card.qrToken.length < 4) {
      problematicCardKeys.add(card.uniqueKey);
      issues.push({
        cardKey: card.uniqueKey,
        registrationId: card.registrationId,
        participantName: card.participantName,
        cardCategory: card.cardCategory,
        eventYear: card.eventYear,
        cardSerialFormatted: card.cardSerialFormatted || 'MISSING',
        code: 'INVALID_QR',
        severity: 'error',
        message: 'QR verification token is missing or invalid.',
      });
    }

    // 5. Guardian relationship validation
    if (card.cardCategory === 'guardian') {
      const linked = String(card.linkedStudentId || '').trim().toUpperCase();
      if (!linked || (knownStudentIds && !knownStudentIds.has(linked))) {
        problematicCardKeys.add(card.uniqueKey);
        issues.push({
          cardKey: card.uniqueKey,
          registrationId: card.registrationId,
          participantName: card.participantName,
          cardCategory: card.cardCategory,
          eventYear: card.eventYear,
          cardSerialFormatted: card.cardSerialFormatted || 'MISSING',
          code: 'INVALID_GUARDIAN_LINK',
          severity: 'error',
          message: linked
            ? `Linked student registration (${linked}) is missing or ineligible.`
            : 'Guardian pass has no linked student registration ID.',
        });
      }
    }

    // 6. Card status flagged
    if (card.cardStatus === 'FLAGGED_REVIEW') {
      failedOrFlaggedCount++;
      problematicCardKeys.add(card.uniqueKey);
      issues.push({
        cardKey: card.uniqueKey,
        registrationId: card.registrationId,
        participantName: card.participantName,
        cardCategory: card.cardCategory,
        eventYear: card.eventYear,
        cardSerialFormatted: card.cardSerialFormatted || 'MISSING',
        code: 'FLAGGED_CARD',
        severity: 'warning',
        message: card.reviewReason || 'Card is flagged for review.',
      });
    }
  }

  // 7. Duplicate serial detection within selection
  const duplicateSerials: UnifiedExportValidationSummary['duplicateSerials'] = [];
  for (const [, dupCards] of serialMap.entries()) {
    if (dupCards.length <= 1) continue;
    const serialFormatted = dupCards[0].cardSerialFormatted || String(dupCards[0].cardSerialNumeric);
    duplicateSerials.push({
      serialFormatted,
      cardKeys: dupCards.map((c) => c.uniqueKey),
      registrationIds: dupCards.map((c) => c.registrationId),
    });
    for (const c of dupCards) {
      problematicCardKeys.add(c.uniqueKey);
      issues.push({
        cardKey: c.uniqueKey,
        registrationId: c.registrationId,
        participantName: c.participantName,
        cardCategory: c.cardCategory,
        eventYear: c.eventYear,
        cardSerialFormatted: serialFormatted,
        code: 'DUPLICATE_SERIAL',
        severity: 'error',
        message: `Duplicate Card Serial No #${serialFormatted} shared with ${dupCards
          .filter((x) => x.uniqueKey !== c.uniqueKey)
          .map((x) => x.registrationId)
          .join(', ')}.`,
      });
    }
  }

  const readyToExport = Math.max(0, selectedCards.length - problematicCardKeys.size);

  return {
    totalSelected: selectedCards.length,
    readyToExport,
    missingInfoCount: problematicCardKeys.size,
    duplicateSerialCount: duplicateSerials.length,
    missingSerialCount,
    failedOrFlaggedCount,
    duplicateSerials,
    issues,
    problematicCardKeys,
    canExportCleanly: problematicCardKeys.size === 0 && selectedCards.length > 0,
  };
}

// ==========================================
// FILENAME & SERIAL RANGE HELPERS
// ==========================================

export function buildUnifiedPdfFilename(params: {
  yearScope: 'ALL' | number;
  categories: UnifiedCardCategory[];
}): string {
  const yearPart = params.yearScope === 'ALL' ? 'All_Years' : String(params.yearScope);
  const allCats: UnifiedCardCategory[] = ['alumni', 'current', 'guardian'];
  const unique = allCats.filter((c) => params.categories.includes(c));
  if (unique.length === 0 || unique.length === 3) {
    return `PLSCF_${yearPart}_All_ID_Cards.pdf`;
  }
  const labels: Record<UnifiedCardCategory, string> = {
    alumni: 'Alumni',
    current: 'Students',
    guardian: 'Guardians',
  };
  return `PLSCF_${yearPart}_${unique.map((c) => labels[c]).join('_')}_ID_Cards.pdf`;
}

export function computeSerialRangeLabel(cards: UnifiedExportCardItem[]): string {
  const valid = cards
    .filter((c) => c.cardSerialNumeric !== null && c.cardSerialFormatted)
    .sort((a, b) => a.cardSerialNumeric! - b.cardSerialNumeric!);
  if (valid.length === 0) return 'Unassigned';
  if (valid.length === 1) return `#${valid[0].cardSerialFormatted}`;
  return `#${valid[0].cardSerialFormatted} - #${valid[valid.length - 1].cardSerialFormatted}`;
}

export function toOfficialCardDataFromUnified(
  item: UnifiedExportCardItem,
  qrDataUrl: string
): OfficialCardData {
  return {
    cardType:
      item.cardCategory === 'guardian'
        ? 'parent'
        : item.cardCategory === 'current'
        ? 'student'
        : 'alumni',
    name: item.participantName || 'Participant',
    classOrBatch:
      item.cardCategory === 'alumni'
        ? item.passingYear || item.batchLabel || 'N/A'
        : item.batchLabel || 'Class',
    yearOrSession:
      item.cardCategory === 'alumni'
        ? item.lastClassAttended || 'N/A'
        : item.eventYear || 2027,
    mobile: item.contactNumber || 'N/A',
    gender: item.gender,
    token: item.qrToken,
    cardSerialNumber: item.cardSerialNumeric,
    cardSerialFormatted: item.cardSerialFormatted || 'PENDING',
    registrationId: item.registrationId,
    photoUrl: item.photoUrl || '',
    qrDataUrl,
    uniqueId: item.uniqueKey,
  };
}

/**
 * Generates the official branded SVG for the BACK side of any card (used when Front + Back layout is enabled).
 */
export function buildOfficialCardBackSvg(item: UnifiedExportCardItem): string {
  const palette =
    item.cardCategory === 'guardian'
      ? { primary: '#064E3B', accent: '#10B981', label: 'GUARDIAN / PARENTS PASS' }
      : item.cardCategory === 'current'
      ? { primary: '#0F172A', accent: '#0284C7', label: 'CURRENT STUDENT PASS' }
      : { primary: '#4C0519', accent: '#BE123C', label: 'ALUMNI MEMBER PASS' };

  const esc = (s: string) =>
    String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1350" viewBox="0 0 900 1350">
  <rect width="900" height="1350" fill="#F8FAFC"/>
  <rect width="900" height="230" fill="${palette.primary}"/>
  <rect y="230" width="900" height="12" fill="#F59E0B"/>
  <text x="450" y="102" fill="#FBBF24" text-anchor="middle" font-family="Georgia, serif" font-size="30" font-weight="700">POLICE LINES SCHOOL &amp; COLLEGE, FARIDPUR</text>
  <text x="450" y="160" fill="#FFFFFF" text-anchor="middle" font-family="system-ui, sans-serif" font-size="36" font-weight="800">PLSCF-${item.eventYear} GRAND REUNION</text>
  <text x="450" y="205" fill="#CBD5E1" text-anchor="middle" font-family="system-ui, sans-serif" font-size="22" font-weight="600">${esc(palette.label)}</text>

  <rect x="64" y="290" width="772" height="320" rx="22" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="3"/>
  <text x="104" y="352" fill="#64748B" font-family="system-ui, sans-serif" font-size="22" font-weight="700">CARDHOLDER VERIFICATION DETAILS</text>
  <text x="104" y="410" fill="#0F172A" font-family="system-ui, sans-serif" font-size="30" font-weight="800">${esc(item.participantName)}</text>
  <text x="104" y="460" fill="#334155" font-family="monospace" font-size="25" font-weight="700">ID: ${esc(item.registrationId)}</text>
  <text x="104" y="508" fill="#B45309" font-family="monospace" font-size="26" font-weight="800">CARD SERIAL NO: ${esc(item.cardSerialFormatted || 'UNASSIGNED')}</text>
  <text x="104" y="556" fill="#475569" font-family="system-ui, sans-serif" font-size="22">Batch / Group: ${esc(item.batchLabel)}${item.linkedStudentId ? ` | Student ID: ${esc(item.linkedStudentId)}` : ''}</text>

  <rect x="64" y="655" width="772" height="440" rx="22" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="3"/>
  <text x="104" y="718" fill="${palette.accent}" font-family="system-ui, sans-serif" font-size="24" font-weight="800">EVENT ENTRY &amp; SAFETY INSTRUCTIONS</text>
  <text x="104" y="778" fill="#1E293B" font-family="system-ui, sans-serif" font-size="22">1. Present this official card at the campus main gate scanner.</text>
  <text x="104" y="832" fill="#1E293B" font-family="system-ui, sans-serif" font-size="22">2. QR code &amp; Card Serial No are verified live against Supabase.</text>
  <text x="104" y="886" fill="#1E293B" font-family="system-ui, sans-serif" font-size="22">3. Non-transferable pass; valid only for the named cardholder.</text>
  <text x="104" y="940" fill="#1E293B" font-family="system-ui, sans-serif" font-size="22">4. Keep visible during meals, T-shirt pickup, and sessions.</text>
  <text x="104" y="1010" fill="#475569" font-family="system-ui, sans-serif" font-size="21" font-weight="700">Event Dates: 28 - 29 January 2027 • Faridpur Campus</text>
  <text x="104" y="1054" fill="#64748B" font-family="monospace" font-size="18">Verification Token: ${esc(item.qrToken || 'N/A')}</text>

  <rect y="1210" width="900" height="140" fill="${palette.primary}"/>
  <text x="450" y="1272" fill="#FFFFFF" text-anchor="middle" font-family="system-ui, sans-serif" font-size="23" font-weight="700">If found, please return to the PLSCF-${item.eventYear} Reunion Secretariat</text>
  <text x="450" y="1312" fill="#94A3B8" text-anchor="middle" font-family="system-ui, sans-serif" font-size="19">Police Lines School &amp; College, Faridpur • www.plscf65.online</text>
</svg>`;
}

export { buildOfficialCardSvg };
