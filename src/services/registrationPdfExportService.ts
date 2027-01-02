/**
 * Police Lines School & College, Faridpur — PLSCF-2027 Grand Reunion
 * Student Registration Batch-wise & Complete Photo-Based PDF Export Service
 *
 * Security & Architecture Guarantees:
 * - Never exposes Supabase service-role keys in frontend code.
 * - Enforces existing RBAC (`dailyAnalytics` permission via `getPortalConfigByRole`).
 * - Queries existing `registrations_2027` table directly via paginated `.range()` requests
 *   so exports scale cleanly beyond PostgREST's 1,000-row default limit.
 * - Retrieves photos from the existing `student-photos` bucket (public CDN first, then
 *   authorized JWT `createSignedUrl` / `download` fallback for private buckets).
 * - Preserves original photo aspect ratio and compresses images appropriately to keep
 *   PDF sizes manageable and prevent browser memory exhaustion.
 * - Never omits a student because their photo is missing, slow, or corrupted.
 * - Displays complete unmasked mobile numbers strictly inside authorized admin exports.
 */

import { jsPDF } from 'jspdf';
import {
  RegistrationRecord,
  getPortalConfigByRole,
  normalizePortalRole,
} from '../types';
import {
  supabase,
  fromRegistrationDbRow,
  getRegistrationsTableName,
  REGISTRATION_SELECT_COLUMNS,
} from './supabase';
import {
  STUDENT_PHOTOS_BUCKET,
  extractStoragePathFromPublicUrl,
} from './studentPhotoStorageService';
import { getDhakaDateString, getRegistrationYearGroupKey } from '../utils/eventRules';
import { formatCardSerialNumber } from '../utils/cardSerial';

// ==========================================
// CONSTANTS & LAYOUT GEOMETRY (A4 Portrait)
// ==========================================
// A4 Portrait Dimensions: 210 x 297 mm
const PAGE_WIDTH_MM = 210;
const MARGIN_X_MM = 10;
const CONTENT_WIDTH_MM = PAGE_WIDTH_MM - MARGIN_X_MM * 2; // 190 mm
const HEADER_HEIGHT_MM = 21;
const FOOTER_Y_MM = 285.5;
const CONTENT_BOTTOM_MM = 281.5;

const SECTION_BAR_HEIGHT_MM = 10.5;
const CARD_HEIGHT_MM = 39.5;
const CARD_GAP_MM = 2.6;
const PHOTO_BOX_W_MM = 26.5;
const PHOTO_BOX_H_MM = 31.5;

const DB_PAGE_SIZE = 250;
const IMAGE_FETCH_CONCURRENCY = 6;
const IMAGE_FETCH_TIMEOUT_MS = 8000;
const LARGE_EXPORT_THRESHOLD = 2000;

// Brand Palette (aligned with PLSCF-2027 Admin Portal)
const COLOR_NAVY: [number, number, number] = [15, 23, 42]; // #0F172A
const COLOR_NAVY_SOFT: [number, number, number] = [30, 41, 59]; // #1E293B
const COLOR_EMERALD: [number, number, number] = [5, 150, 105]; // #059669
const COLOR_EMERALD_BG: [number, number, number] = [236, 253, 245]; // #ECFDF5
const COLOR_EMERALD_DARK: [number, number, number] = [6, 95, 70]; // #065F46
const COLOR_GOLD: [number, number, number] = [245, 158, 11]; // #F59E0B
const COLOR_AMBER_BG: [number, number, number] = [254, 243, 199]; // #FEF3C7
const COLOR_AMBER_TEXT: [number, number, number] = [146, 64, 14]; // #92400E
const COLOR_ROSE_BG: [number, number, number] = [255, 228, 230]; // #FFE4E6
const COLOR_ROSE_TEXT: [number, number, number] = [159, 18, 57]; // #9F1239
const COLOR_SLATE_TEXT: [number, number, number] = [30, 41, 59]; // #1E293B
const COLOR_SLATE_MUTED: [number, number, number] = [100, 116, 139]; // #64748B
const COLOR_SLATE_BORDER: [number, number, number] = [203, 213, 225]; // #CBD5E1
const COLOR_SLATE_BG: [number, number, number] = [248, 250, 252]; // #F8FAFC
const COLOR_PLACEHOLDER_BG: [number, number, number] = [241, 245, 249]; // #F1F5F9
const COLOR_WHITE: [number, number, number] = [255, 255, 255];

// ==========================================
// PUBLIC TYPES
// ==========================================
export type PdfExportPhase =
  | 'authorizing'
  | 'fetching'
  | 'generating'
  | 'finalizing'
  | 'done'
  | 'cancelled'
  | 'error';

export interface PdfExportProgress {
  phase: PdfExportPhase;
  message: string;
  processed: number;
  total: number;
  currentBatch?: string;
  percent: number;
}

export interface PdfExportResult {
  success: boolean;
  cancelled?: boolean;
  filename?: string;
  batchKey?: string;
  totalStudents: number;
  totalBatches: number;
  photosLoaded: number;
  photosMissing: number;
  pagesCount: number;
  dataSource?: 'supabase' | 'provided';
  error?: string;
  pdfBlob?: Blob;
  /** Optional structured preview payload populated only when includePreviewData is true. */
  previewGroups?: RegistrationBatchGroup[];
  previewPhotos?: Record<string, string | null>;
  generatedAt?: string;
}

export interface RegistrationBatchGroup {
  batchKey: string;
  students: RegistrationRecord[];
  count: number;
}

export interface LoadedPdfImage {
  dataUrl: string;
  width: number;
  height: number;
  format: 'JPEG' | 'PNG';
}

export interface PdfExportOptions {
  year?: number;
  adminRole?: string | null;
  onProgress?: (progress: PdfExportProgress) => void;
  signal?: AbortSignal;
  /** Optional pre-loaded records (used in automated tests or offline dev fallback). */
  preloadedRecords?: RegistrationRecord[];
  /** Set false in tests to inspect pdfBlob without triggering browser download. */
  triggerDownload?: boolean;
  /** When true, returns grouped student records and loaded photo data URLs for in-app preview rendering. */
  includePreviewData?: boolean;
  /** Optional photo loader override for deterministic testing. */
  photoLoader?: (record: RegistrationRecord, options: { maxDimension: number; quality: number }) => Promise<LoadedPdfImage | null>;
}

// ==========================================
// PURE UTILITY HELPERS (Exported for testing)
// ==========================================

/**
 * RBAC check aligned with existing portal configuration.
 * Only roles permitted to access `dailyAnalytics` (super_admin, admin, finance_manager)
 * may export unmasked student registration directories.
 */
export function canExportRegistrationPdf(role?: string | null): boolean {
  if (!role || typeof role !== 'string') return false;
  const normalized = normalizePortalRole(role);
  if (!normalized) return false;
  const config = getPortalConfigByRole(normalized);
  return Boolean(config?.allowedTabs?.includes('dailyAnalytics'));
}

/**
 * Formats a sequential serial number within a batch (e.g., 1 -> "001", 42 -> "042", 1200 -> "1200").
 */
export function formatDirectorySerial(indexOneBased: number): string {
  const safe = Math.max(1, Math.floor(indexOneBased));
  return String(safe).padStart(3, '0');
}

/**
 * Sanitizes a batch label into a safe, readable PDF filename.
 */
export function sanitizeFilenameSegment(raw: string): string {
  return String(raw || 'Batch')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'Batch';
}

export function buildBatchPdfFilename(batchKey: string, dateStr?: string): string {
  const datePart = dateStr || getDhakaDateString();
  return `PLSCF_2027_Batch_${sanitizeFilenameSegment(batchKey)}_${datePart}.pdf`;
}

export function buildCompletePdfFilename(dateStr?: string): string {
  const datePart = dateStr || getDhakaDateString();
  return `PLSCF_2027_Complete_Student_Directory_${datePart}.pdf`;
}

/**
 * Calculates aspect-ratio-preserving image dimensions fitted inside a target box.
 * Never distorts or stretches the source photograph.
 */
export function fitImageContain(
  srcWidth: number,
  srcHeight: number,
  boxWidth: number,
  boxHeight: number
): { drawW: number; drawH: number; offsetX: number; offsetY: number } {
  const safeW = srcWidth > 0 ? srcWidth : 1;
  const safeH = srcHeight > 0 ? srcHeight : 1;
  const scale = Math.min(boxWidth / safeW, boxHeight / safeH);
  const drawW = safeW * scale;
  const drawH = safeH * scale;
  const offsetX = (boxWidth - drawW) / 2;
  const offsetY = (boxHeight - drawH) / 2;
  return { drawW, drawH, offsetX, offsetY };
}

/**
 * Deduplicates registration records by ID while preserving first-seen order.
 */
export function deduplicateRegistrations(records: RegistrationRecord[]): RegistrationRecord[] {
  const seen = new Set<string>();
  const unique: RegistrationRecord[] = [];
  for (const r of records) {
    if (!r || !r.id) continue;
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    unique.push(r);
  }
  return unique;
}

/**
 * Sorts students cleanly inside a batch:
 * 1) Assigned Card Serial Number ascending (if present)
 * 2) Full Name alphabetically
 * 3) Registration ID ascending (deterministic tie-breaker)
 */
export function sortStudentsInBatch(students: RegistrationRecord[]): RegistrationRecord[] {
  return [...students].sort((a, b) => {
    const aSerial = a.cardSerialNumber != null ? Number(a.cardSerialNumber) : Number.POSITIVE_INFINITY;
    const bSerial = b.cardSerialNumber != null ? Number(b.cardSerialNumber) : Number.POSITIVE_INFINITY;
    if (aSerial !== bSerial) return aSerial - bSerial;
    const nameCmp = String(a.fullName || '').localeCompare(String(b.fullName || ''), 'en', {
      sensitivity: 'base',
    });
    if (nameCmp !== 0) return nameCmp;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });
}

/**
 * Groups registration records by Graduation / Passing Year using the exact same
 * key and sort order as the Daily Analytics cards (count desc, then label asc).
 */
export function groupRegistrationsByBatch(
  records: RegistrationRecord[]
): RegistrationBatchGroup[] {
  const unique = deduplicateRegistrations(records);
  const map = new Map<string, RegistrationRecord[]>();

  for (const r of unique) {
    const key = getRegistrationYearGroupKey(r);
    const list = map.get(key);
    if (list) {
      list.push(r);
    } else {
      map.set(key, [r]);
    }
  }

  return Array.from(map.entries())
    .map(([batchKey, students]) => {
      const sorted = sortStudentsInBatch(students);
      return {
        batchKey,
        students: sorted,
        count: sorted.length,
      };
    })
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.batchKey.localeCompare(b.batchKey, 'en', { numeric: true, sensitivity: 'base' });
    });
}

/**
 * Filters records strictly to a single graduation year / batch key.
 */
export function filterRegistrationsByBatch(
  records: RegistrationRecord[],
  batchKey: string
): RegistrationRecord[] {
  const unique = deduplicateRegistrations(records);
  const matched = unique.filter((r) => getRegistrationYearGroupKey(r) === batchKey);
  return sortStudentsInBatch(matched);
}

/**
 * Formats an ISO timestamp into Asia/Dhaka display format (`YYYY-MM-DD HH:mm`).
 */
export function formatDhakaDateTime(date: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`;
  } catch {
    return getDhakaDateString(date.toISOString());
  }
}

function hasNonLatin1Chars(text: string): boolean {
  // jsPDF built-in Helvetica supports printable ASCII & Latin-1 (<= 0x00FF)
  // Any character beyond 0x00FF (e.g. Bengali U+0980..U+09FF) needs canvas fallback.
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x00ff) return true;
  }
  return false;
}

function stripNonLatin1(text: string): string {
  return text.replace(/[^\x20-\xFF]/g, '').replace(/\s+/g, ' ').trim();
}

function cleanTextValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function formatPaymentMethod(method?: string): string {
  const m = cleanTextValue(method).toLowerCase();
  if (!m) return '';
  const labels: Record<string, string> = {
    paystation: 'PayStation',
    bkash: 'bKash',
    nagad: 'Nagad',
    rocket: 'Rocket',
    card: 'Card',
    amex: 'Amex',
    cash: 'Cash',
  };
  return labels[m] || m.toUpperCase();
}

function formatRegistrationType(type?: string, isManual?: boolean): string {
  if (type === 'manual_venue') return 'Venue Desk';
  if (type === 'manual_admin') return 'Admin Manual';
  if (isManual) return 'Manual';
  return 'Online';
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('PDF export was cancelled.');
    err.name = 'AbortError';
    throw err;
  }
}

// ==========================================
// SUPABASE PAGINATED DATA FETCHING
// ==========================================

/**
 * Fetches ALL registration records from `registrations_2027` in paginated batches
 * (avoiding PostgREST's 1,000-row cap) with deterministic ordering and ID deduplication.
 */
export async function fetchAllRegistrationsPaginated(options: {
  year?: number;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ data: RegistrationRecord[]; error?: string }> {
  const year = options.year ?? 2027;
  const tableName = getRegistrationsTableName(year);
  const allRows: RegistrationRecord[] = [];
  const seenIds = new Set<string>();

  let offset = 0;
  let totalExpected = 0;
  let useStarFallback = false;

  try {
    while (true) {
      checkAborted(options.signal);

      const cols = useStarFallback ? '*' : REGISTRATION_SELECT_COLUMNS;
      let query = supabase
        .from(tableName)
        .select(cols, offset === 0 ? { count: 'exact' } : undefined)
        .order('registered_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + DB_PAGE_SIZE - 1);

      const res = await query;

      if (res.error && !useStarFallback && offset === 0) {
        useStarFallback = true;
        continue;
      }

      if (res.error) {
        return { data: [], error: res.error.message || 'Failed to fetch registrations from database.' };
      }

      if (offset === 0 && typeof res.count === 'number') {
        totalExpected = res.count;
      }

      const rows = Array.isArray(res.data) ? res.data : [];
      for (const rawRow of rows) {
        const mapped = fromRegistrationDbRow(rawRow);
        if (mapped.id && !seenIds.has(mapped.id)) {
          seenIds.add(mapped.id);
          allRows.push(mapped);
        }
      }

      options.onProgress?.(allRows.length, totalExpected || allRows.length);

      if (rows.length < DB_PAGE_SIZE) {
        break;
      }
      offset += DB_PAGE_SIZE;
      await yieldToMainThread();
    }

    return { data: allRows };
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    return { data: [], error: err?.message || 'Unexpected error fetching registrations.' };
  }
}

/**
 * Fetches registrations strictly for a single batch key using paginated Supabase queries.
 * Handles both passing-year batches (e.g. "2003") and current-student class batches
 * (e.g. "Current (10)", "Current (10 (Old Ten))", "Current (Enrolled)"), plus "Other".
 * Always applies strict client-side `getRegistrationYearGroupKey(r) === batchKey` verification
 * so students from other batches can NEVER leak into the PDF.
 */
export async function fetchBatchRegistrationsPaginated(options: {
  batchKey: string;
  year?: number;
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
}): Promise<{ data: RegistrationRecord[]; error?: string }> {
  const year = options.year ?? 2027;
  const batchKey = options.batchKey;
  const tableName = getRegistrationsTableName(year);
  const matched: RegistrationRecord[] = [];
  const seenIds = new Set<string>();

  const isCurrentGroup = /^Current \((.+)\)$/.exec(batchKey);
  const currentClassValue = isCurrentGroup ? isCurrentGroup[1] : null;

  let offset = 0;
  let totalExpected = 0;
  let useStarFallback = false;

  try {
    while (true) {
      checkAborted(options.signal);

      const cols = useStarFallback ? '*' : REGISTRATION_SELECT_COLUMNS;
      let query = supabase
        .from(tableName)
        .select(cols, offset === 0 ? { count: 'exact' } : undefined);

      if (isCurrentGroup) {
        query = query.eq('category', 'current');
        if (currentClassValue && currentClassValue !== 'Enrolled') {
          query = query.eq('current_class', currentClassValue);
        }
      } else if (batchKey === 'Other') {
        query = query.neq('category', 'current');
      } else {
        query = query.eq('passing_year', batchKey);
      }

      const res = await query
        .order('registered_at', { ascending: false })
        .order('id', { ascending: true })
        .range(offset, offset + DB_PAGE_SIZE - 1);

      if (res.error && !useStarFallback && offset === 0) {
        useStarFallback = true;
        continue;
      }

      if (res.error) {
        return { data: [], error: res.error.message || 'Failed to fetch batch registrations.' };
      }

      if (offset === 0 && typeof res.count === 'number') {
        totalExpected = res.count;
      }

      const rows = Array.isArray(res.data) ? res.data : [];
      for (const rawRow of rows) {
        const mapped = fromRegistrationDbRow(rawRow);
        if (
          mapped.id &&
          !seenIds.has(mapped.id) &&
          getRegistrationYearGroupKey(mapped) === batchKey
        ) {
          seenIds.add(mapped.id);
          matched.push(mapped);
        }
      }

      options.onProgress?.(matched.length, totalExpected || matched.length);

      if (rows.length < DB_PAGE_SIZE) {
        break;
      }
      offset += DB_PAGE_SIZE;
      await yieldToMainThread();
    }

    return { data: sortStudentsInBatch(matched) };
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
    return { data: [], error: err?.message || 'Unexpected error fetching batch registrations.' };
  }
}

// ==========================================
// AUTHORIZED IMAGE LOADING & COMPRESSION
// ==========================================

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  init?: RequestInit
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function blobToCompressedJpeg(
  blob: Blob,
  maxDimension: number,
  quality: number
): Promise<LoadedPdfImage | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    let srcW = 0;
    let srcH = 0;
    let drawable: CanvasImageSource | null = null;

    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(blob);
        srcW = bitmap.width;
        srcH = bitmap.height;
        drawable = bitmap;
      } catch {
        bitmap = null;
      }
    }

    if (!drawable) {
      objectUrl = URL.createObjectURL(blob);
      const img = await new Promise<HTMLImageElement | null>((resolve) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => resolve(null);
        el.src = objectUrl!;
      });
      if (!img) return null;
      srcW = img.naturalWidth || img.width;
      srcH = img.naturalHeight || img.height;
      drawable = img;
    }

    if (!srcW || !srcH) return null;

    // Preserve original aspect ratio while capping max dimension
    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // White background ensures transparent WebP/PNG photos look crisp in JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(drawable, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    // Help GC reclaim backing bitmap memory immediately
    canvas.width = 0;
    canvas.height = 0;

    if (!dataUrl || !dataUrl.startsWith('data:image/jpeg')) {
      return null;
    }

    return {
      dataUrl,
      width: targetW,
      height: targetH,
      format: 'JPEG',
    };
  } catch {
    return null;
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      try {
        bitmap.close();
      } catch {
        // ignore close errors
      }
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function dataUrlToBlobSafe(dataUrl: string): Promise<Blob | null> {
  try {
    const res = await fetch(dataUrl);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

/**
 * Loads and compresses a student photograph for PDF embedding.
 * Strategy (never exposes service-role keys):
 * 1) `data:image/` URL directly
 * 2) Direct CORS fetch of public Supabase Storage CDN URL (fastest, respects hardened RLS)
 * 3) Authorized JWT `createSignedUrl()` for private storage objects
 * 4) Authorized JWT `storage.download()` fallback
 */
export async function loadAndCompressStudentPhoto(
  record: RegistrationRecord,
  options: { maxDimension?: number; quality?: number } = {}
): Promise<LoadedPdfImage | null> {
  const maxDimension = options.maxDimension ?? 260;
  const quality = options.quality ?? 0.78;

  const rawUrl = typeof record.photoUrl === 'string' ? record.photoUrl.trim() : '';
  const storagePath =
    (typeof record.photoStoragePath === 'string' && record.photoStoragePath.trim().replace(/^\/+/, '')) ||
    extractStoragePathFromPublicUrl(rawUrl) ||
    '';

  if (!rawUrl && !storagePath) return null;
  if (rawUrl.includes('images.unsplash.com') || rawUrl.includes('via.placeholder.com')) return null;

  // 1. Inline data URL (rare legacy records)
  if (rawUrl.startsWith('data:image/')) {
    const blob = await dataUrlToBlobSafe(rawUrl);
    if (!blob) return null;
    return blobToCompressedJpeg(blob, maxDimension, quality);
  }

  // 2. Direct CDN URL fetch (fast path for public CDN bucket)
  let needsAuthorizedFallback = false;
  if (rawUrl && (rawUrl.startsWith('https://') || rawUrl.startsWith('http://'))) {
    try {
      const res = await fetchWithTimeout(rawUrl, IMAGE_FETCH_TIMEOUT_MS, {
        mode: 'cors',
        credentials: 'omit',
      });
      if (res.ok) {
        const blob = await res.blob();
        if (blob && blob.size > 0 && blob.type.startsWith('image/')) {
          return await blobToCompressedJpeg(blob, maxDimension, quality);
        }
      } else if (res.status === 400 || res.status === 401 || res.status === 403) {
        needsAuthorizedFallback = true;
      }
    } catch {
      needsAuthorizedFallback = Boolean(storagePath);
    }
  } else if (storagePath) {
    needsAuthorizedFallback = true;
  }

  // 3. Authorized signed URL via admin JWT session (handles private buckets)
  if (storagePath && needsAuthorizedFallback) {
    try {
      const { data: signedData, error: signedErr } = await supabase.storage
        .from(STUDENT_PHOTOS_BUCKET)
        .createSignedUrl(storagePath, 120);

      if (!signedErr && signedData?.signedUrl) {
        const res = await fetchWithTimeout(signedData.signedUrl, IMAGE_FETCH_TIMEOUT_MS, {
          mode: 'cors',
          credentials: 'omit',
        });
        if (res.ok) {
          const blob = await res.blob();
          if (blob && blob.size > 0 && blob.type.startsWith('image/')) {
            return await blobToCompressedJpeg(blob, maxDimension, quality);
          }
        }
      }
    } catch {
      // Proceed to direct download fallback
    }

    // 4. Authorized storage.download fallback
    try {
      const { data: downloadedBlob, error: dlErr } = await supabase.storage
        .from(STUDENT_PHOTOS_BUCKET)
        .download(storagePath);

      if (!dlErr && downloadedBlob && downloadedBlob.size > 0) {
        return await blobToCompressedJpeg(downloadedBlob, maxDimension, quality);
      }
    } catch {
      // Gracefully fall back to placeholder
    }
  }

  return null;
}

/**
 * Loads the official school logo from `/assets/school_logo.png` once per export.
 */
async function loadSchoolLogoForPdf(): Promise<LoadedPdfImage | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const res = await fetchWithTimeout('/assets/school_logo.png', 5000);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || !blob.size) return null;

    let bitmap: ImageBitmap | null = null;
    let objectUrl: string | null = null;
    try {
      let srcW = 0;
      let srcH = 0;
      let drawable: CanvasImageSource | null = null;
      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(blob);
          srcW = bitmap.width;
          srcH = bitmap.height;
          drawable = bitmap;
        } catch {
          bitmap = null;
        }
      }
      if (!drawable) {
        objectUrl = URL.createObjectURL(blob);
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = objectUrl!;
        });
        if (!img) return null;
        srcW = img.naturalWidth || img.width;
        srcH = img.naturalHeight || img.height;
        drawable = img;
      }
      const scale = Math.min(1, 180 / Math.max(srcW, srcH));
      const w = Math.max(1, Math.round(srcW * scale));
      const h = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(drawable, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/png');
      canvas.width = 0;
      canvas.height = 0;
      return { dataUrl, width: w, height: h, format: 'PNG' };
    } finally {
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

/**
 * Concurrency-limited photo fetcher for a small slice of students (one PDF chunk at a time)
 * so we never hold all decoded images in memory at once.
 */
async function loadPhotoChunk(
  students: RegistrationRecord[],
  photoLoader: (record: RegistrationRecord, options: { maxDimension: number; quality: number }) => Promise<LoadedPdfImage | null>,
  imageOptions: { maxDimension: number; quality: number },
  signal?: AbortSignal
): Promise<Map<string, LoadedPdfImage | null>> {
  const results = new Map<string, LoadedPdfImage | null>();
  let cursor = 0;

  async function worker() {
    while (cursor < students.length) {
      checkAborted(signal);
      const idx = cursor++;
      const student = students[idx];
      try {
        const img = await photoLoader(student, imageOptions);
        results.set(student.id, img);
      } catch {
        results.set(student.id, null);
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(IMAGE_FETCH_CONCURRENCY, Math.max(1, students.length)) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

// ==========================================
// UNICODE / BENGALI SAFE TEXT RENDERER
// ==========================================

/**
 * Renders a line of text that contains non-Latin-1 Unicode characters (e.g. Bengali)
 * to a tiny PNG image via browser Canvas so jsPDF displays real glyphs instead of mojibake.
 */
function drawUnicodeTextAsImage(
  doc: jsPDF,
  text: string,
  xMm: number,
  yBaselineMm: number,
  fontSizePt: number,
  options: { maxWidthMm?: number; bold?: boolean; color?: [number, number, number] } = {}
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const color = options.color ?? COLOR_SLATE_TEXT;
    const bold = Boolean(options.bold);
    const scale = 3.2; // crisp ~230+ DPI rendering
    const pxPerMm = 3.7795275591;
    const fontPx = fontSizePt * 0.352778 * pxPerMm * scale;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    const fontFamily = '"Noto Sans Bengali", "Hind Siliguri", "Nirmala UI", "Kohinoor Bangla", sans-serif';
    ctx.font = `${bold ? '700' : '400'} ${fontPx.toFixed(1)}px ${fontFamily}`;

    let displayText = text;
    const maxPx = options.maxWidthMm ? options.maxWidthMm * pxPerMm * scale : 0;
    if (maxPx > 0 && ctx.measureText(displayText).width > maxPx) {
      while (displayText.length > 3 && ctx.measureText(displayText + '...').width > maxPx) {
        displayText = displayText.slice(0, -1);
      }
      displayText = displayText.trimEnd() + '...';
    }

    const measuredW = Math.ceil(ctx.measureText(displayText).width) + 6;
    const measuredH = Math.ceil(fontPx * 1.45);
    canvas.width = Math.max(1, measuredW);
    canvas.height = Math.max(1, measuredH);

    ctx.font = `${bold ? '700' : '400'} ${fontPx.toFixed(1)}px ${fontFamily}`;
    ctx.fillStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(displayText, 1, Math.round(fontPx * 1.05));

    const drawW = canvas.width / (pxPerMm * scale);
    const drawH = canvas.height / (pxPerMm * scale);
    const dataUrl = canvas.toDataURL('image/png');
    canvas.width = 0;
    canvas.height = 0;

    doc.addImage(dataUrl, 'PNG', xMm, yBaselineMm - drawH * 0.72, drawW, drawH, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

/**
 * Draws text cleanly: pure ASCII/Latin-1 as crisp selectable vector PDF text,
 * Bengali/Unicode strings via canvas image fallback to prevent garbled boxes.
 */
function drawSafeText(
  doc: jsPDF,
  text: string,
  xMm: number,
  yMm: number,
  options: {
    fontSize: number;
    bold?: boolean;
    color?: [number, number, number];
    maxWidthMm?: number;
    align?: 'left' | 'right' | 'center';
  }
): void {
  const clean = cleanTextValue(text);
  if (!clean) return;
  const color = options.color ?? COLOR_SLATE_TEXT;
  doc.setFont('helvetica', options.bold ? 'bold' : 'normal');
  doc.setFontSize(options.fontSize);
  doc.setTextColor(color[0], color[1], color[2]);

  if (hasNonLatin1Chars(clean) && (!options.align || options.align === 'left')) {
    const rendered = drawUnicodeTextAsImage(doc, clean, xMm, yMm, options.fontSize, {
      maxWidthMm: options.maxWidthMm,
      bold: options.bold,
      color,
    });
    if (rendered) return;
  }

  let output = hasNonLatin1Chars(clean) ? stripNonLatin1(clean) : clean;
  if (!output) return;

  if (options.maxWidthMm && doc.getTextWidth(output) > options.maxWidthMm) {
    while (output.length > 3 && doc.getTextWidth(output + '...') > options.maxWidthMm) {
      output = output.slice(0, -1);
    }
    output = output.trimEnd() + '...';
  }

  doc.text(output, xMm, yMm, options.align ? { align: options.align } : undefined);
}

// ==========================================
// PDF DRAWING PRIMITIVES
// ==========================================

function drawPageHeader(
  doc: jsPDF,
  logo: LoadedPdfImage | null,
  params: {
    badgeTitle: string;
    badgeSubtitle: string;
    modeSubtitle: string;
  }
): void {
  // Deep navy top banner
  doc.setFillColor(...COLOR_NAVY);
  doc.rect(0, 0, PAGE_WIDTH_MM, HEADER_HEIGHT_MM, 'F');

  // Subtle emerald geometric accent on top-right
  doc.setFillColor(16, 42, 67);
  doc.triangle(148, 0, PAGE_WIDTH_MM, 0, PAGE_WIDTH_MM, HEADER_HEIGHT_MM, 'F');

  // Metallic gold divider line
  doc.setFillColor(...COLOR_GOLD);
  doc.rect(0, HEADER_HEIGHT_MM, PAGE_WIDTH_MM, 0.9, 'F');

  let textStartX = MARGIN_X_MM;

  if (logo) {
    try {
      const box = fitImageContain(logo.width, logo.height, 13.5, 13.5);
      // Soft white circular backing for crisp logo contrast
      doc.setFillColor(...COLOR_WHITE);
      doc.circle(MARGIN_X_MM + 7.2, HEADER_HEIGHT_MM / 2, 7.6, 'F');
      doc.addImage(
        logo.dataUrl,
        logo.format,
        MARGIN_X_MM + 0.45 + box.offsetX,
        3.75 + box.offsetY,
        box.drawW,
        box.drawH,
        undefined,
        'FAST'
      );
      textStartX = MARGIN_X_MM + 18.2;
    } catch {
      textStartX = MARGIN_X_MM;
    }
  }

  // School & Event Branding
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...COLOR_WHITE);
  doc.text('POLICE LINES SCHOOL & COLLEGE, FARIDPUR', textStartX, 8.6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(251, 191, 36); // amber-400
  doc.text('PLSCF-2027 GRAND REUNION', textStartX, 13.1);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(203, 213, 225); // slate-300
  drawSafeText(doc, params.modeSubtitle, textStartX, 17.2, {
    fontSize: 6.8,
    color: [203, 213, 225],
    maxWidthMm: 112,
  });

  // Right-hand Batch / Summary pill badge
  const badgeW = 54;
  const badgeX = PAGE_WIDTH_MM - MARGIN_X_MM - badgeW;
  doc.setFillColor(...COLOR_EMERALD);
  doc.roundedRect(badgeX, 3.8, badgeW, 13.4, 2, 2, 'F');

  drawSafeText(doc, params.badgeTitle, badgeX + badgeW / 2, 9.4, {
    fontSize: 7.4,
    bold: true,
    color: COLOR_WHITE,
    maxWidthMm: badgeW - 4,
    align: 'center',
  });
  drawSafeText(doc, params.badgeSubtitle, badgeX + badgeW / 2, 14.3, {
    fontSize: 7.0,
    bold: false,
    color: [220, 252, 231],
    maxWidthMm: badgeW - 4,
    align: 'center',
  });
}

function drawSectionHeading(
  doc: jsPDF,
  yMm: number,
  params: {
    label: string;
    totalStudents: number;
    sectionIndex?: number;
    isContinuation?: boolean;
  }
): number {
  doc.setFillColor(...COLOR_NAVY_SOFT);
  doc.roundedRect(MARGIN_X_MM, yMm, CONTENT_WIDTH_MM, SECTION_BAR_HEIGHT_MM, 1.8, 1.8, 'F');

  // Left emerald accent bar
  doc.setFillColor(...COLOR_EMERALD);
  doc.roundedRect(MARGIN_X_MM, yMm, 2.8, SECTION_BAR_HEIGHT_MM, 1.2, 1.2, 'F');
  doc.rect(MARGIN_X_MM + 1.5, yMm, 1.3, SECTION_BAR_HEIGHT_MM, 'F');

  const prefix =
    params.sectionIndex != null ? `SECTION ${params.sectionIndex}: ` : 'BATCH / GRADUATION YEAR: ';
  const headingText = `${prefix}${params.label}${params.isContinuation ? ' (Continued)' : ''}`;

  drawSafeText(doc, headingText, MARGIN_X_MM + 6.0, yMm + 6.8, {
    fontSize: 8.8,
    bold: true,
    color: COLOR_WHITE,
    maxWidthMm: 132,
  });

  const countLabel = `Total Students: ${params.totalStudents}`;
  drawSafeText(doc, countLabel, PAGE_WIDTH_MM - MARGIN_X_MM - 4.5, yMm + 6.7, {
    fontSize: 7.8,
    bold: true,
    color: [251, 191, 36],
    align: 'right',
  });

  return yMm + SECTION_BAR_HEIGHT_MM + 3.0;
}

function drawPhotoPlaceholder(
  doc: jsPDF,
  xMm: number,
  yMm: number,
  wMm: number,
  hMm: number
): void {
  doc.setFillColor(...COLOR_PLACEHOLDER_BG);
  doc.roundedRect(xMm, yMm, wMm, hMm, 1.2, 1.2, 'F');

  // Clean vector silhouette icon
  const cx = xMm + wMm / 2;
  doc.setFillColor(186, 198, 212);
  doc.circle(cx, yMm + 10.2, 4.4, 'F');
  doc.ellipse(cx, yMm + 21.8, 7.6, 5.8, 'F');

  // Mask bottom of ellipse neatly so it fits inside photo box
  doc.setFillColor(...COLOR_PLACEHOLDER_BG);
  doc.rect(xMm + 0.5, yMm + 22.8, wMm - 1, hMm - 23.2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.0);
  doc.setTextColor(100, 116, 139);
  doc.text('PHOTO NOT', cx, yMm + 26.2, { align: 'center' });
  doc.text('AVAILABLE', cx, yMm + 29.0, { align: 'center' });
}

function drawFieldPair(
  doc: jsPDF,
  label: string,
  value: string,
  xMm: number,
  yMm: number,
  maxWidthMm: number,
  options: { boldValue?: boolean; valueColor?: [number, number, number] } = {}
): void {
  const cleanVal = cleanTextValue(value);
  if (!cleanVal) return;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.1);
  doc.setTextColor(...COLOR_SLATE_MUTED);
  const labelStr = `${label}: `;
  doc.text(labelStr, xMm, yMm);
  const labelW = doc.getTextWidth(labelStr);

  const availW = Math.max(8, maxWidthMm - labelW);
  drawSafeText(doc, cleanVal, xMm + labelW, yMm, {
    fontSize: 6.4,
    bold: options.boldValue,
    color: options.valueColor ?? COLOR_SLATE_TEXT,
    maxWidthMm: availW,
  });
}

function drawStudentCard(
  doc: jsPDF,
  student: RegistrationRecord,
  serialNo: number,
  batchKey: string,
  photo: LoadedPdfImage | null,
  yMm: number
): boolean {
  const x = MARGIN_X_MM;
  const w = CONTENT_WIDTH_MM;
  const h = CARD_HEIGHT_MM;

  // Card container
  doc.setFillColor(...COLOR_WHITE);
  doc.setDrawColor(...COLOR_SLATE_BORDER);
  doc.setLineWidth(0.28);
  doc.roundedRect(x, yMm, w, h, 2.0, 2.0, 'FD');

  // Subtle left serial-accent strip
  doc.setFillColor(...COLOR_EMERALD);
  doc.roundedRect(x, yMm, 1.4, h, 0.8, 0.8, 'F');
  doc.rect(x + 0.7, yMm, 0.7, h, 'F');

  // 1. Photo Frame (left side)
  const photoX = x + 4.0;
  const photoY = yMm + 4.0;

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(photoX, photoY, PHOTO_BOX_W_MM, PHOTO_BOX_H_MM, 1.4, 1.4, 'S');

  let photoDrawn = false;
  if (photo) {
    try {
      const innerPad = 0.7;
      const box = fitImageContain(
        photo.width,
        photo.height,
        PHOTO_BOX_W_MM - innerPad * 2,
        PHOTO_BOX_H_MM - innerPad * 2
      );
      doc.setFillColor(...COLOR_WHITE);
      doc.rect(
        photoX + innerPad,
        photoY + innerPad,
        PHOTO_BOX_W_MM - innerPad * 2,
        PHOTO_BOX_H_MM - innerPad * 2,
        'F'
      );
      doc.addImage(
        photo.dataUrl,
        photo.format,
        photoX + innerPad + box.offsetX,
        photoY + innerPad + box.offsetY,
        box.drawW,
        box.drawH,
        undefined,
        'FAST'
      );
      photoDrawn = true;
    } catch {
      photoDrawn = false;
    }
  }

  if (!photoDrawn) {
    drawPhotoPlaceholder(doc, photoX + 0.35, photoY + 0.35, PHOTO_BOX_W_MM - 0.7, PHOTO_BOX_H_MM - 0.7);
  }

  // Serial badge pill anchored neatly on top-left corner of photo frame
  const serialText = `#${formatDirectorySerial(serialNo)}`;
  doc.setFillColor(...COLOR_NAVY);
  doc.roundedRect(photoX, photoY, 10.6, 4.4, 0.9, 0.9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.0);
  doc.setTextColor(...COLOR_WHITE);
  doc.text(serialText, photoX + 5.3, photoY + 3.1, { align: 'center' });

  // 2. Right Student Information Area
  const infoX = photoX + PHOTO_BOX_W_MM + 4.2;
  const infoW = x + w - infoX - 3.5; // ~151.8 mm

  // --- Header Row: Full Name + Registration ID + Card Serial + Payment Status Pill ---
  const status = cleanTextValue(student.paymentStatus || 'pending').toUpperCase();
  const badgeColor: [number, number, number] =
    status === 'PAID'
      ? COLOR_EMERALD_BG
      : status === 'PENDING'
      ? COLOR_AMBER_BG
      : COLOR_ROSE_BG;
  const badgeTextColor: [number, number, number] =
    status === 'PAID'
      ? COLOR_EMERALD_DARK
      : status === 'PENDING'
      ? COLOR_AMBER_TEXT
      : COLOR_ROSE_TEXT;

  const rightEdge = x + w - 3.5;
  const statusPillW = 16.5;
  doc.setFillColor(...badgeColor);
  doc.roundedRect(rightEdge - statusPillW, yMm + 3.2, statusPillW, 5.2, 1.2, 1.2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.8);
  doc.setTextColor(...badgeTextColor);
  doc.text(status, rightEdge - statusPillW / 2, yMm + 6.7, { align: 'center' });

  // Registration ID pill
  const regIdText = cleanTextValue(student.id);
  const cardSerial = formatCardSerialNumber(student.cardSerialNumber);
  const idLabel = cardSerial ? `${regIdText}  |  Card #${cardSerial}` : regIdText;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.9);
  const idWidth = Math.min(58, doc.getTextWidth(idLabel) + 4.0);
  const idX = rightEdge - statusPillW - 2.0 - idWidth;
  doc.setFillColor(...COLOR_SLATE_BG);
  doc.setDrawColor(...COLOR_SLATE_BORDER);
  doc.setLineWidth(0.2);
  doc.roundedRect(idX, yMm + 3.2, idWidth, 5.2, 1.0, 1.0, 'FD');
  drawSafeText(doc, idLabel, idX + idWidth / 2, yMm + 6.65, {
    fontSize: 5.8,
    bold: true,
    color: COLOR_NAVY,
    maxWidthMm: idWidth - 2.0,
    align: 'center',
  });

  // Full Name (English, bold prominent)
  const nameMaxW = Math.max(40, idX - infoX - 2.5);
  drawSafeText(doc, student.fullName || 'Student', infoX, yMm + 7.2, {
    fontSize: 9.4,
    bold: true,
    color: COLOR_NAVY,
    maxWidthMm: nameMaxW,
  });

  // Thin divider under name row
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(infoX, yMm + 9.8, rightEdge, yMm + 9.8);

  // --- 3-Column Structured Details Grid (compact, only real non-empty fields!) ---
  const col1X = infoX;
  const col1W = 49.0;
  const col2X = col1X + col1W + 2.5;
  const col2W = 55.0;
  const col3X = col2X + col2W + 2.5;
  const col3W = Math.max(30, rightEdge - col3X);
  const rowStartY = yMm + 13.7;
  const rowStep = 4.0;

  // Column 1: Academic & Identity
  const col1Fields: Array<[string, string]> = [];
  const yearDisplay =
    cleanTextValue(student.passingYear) ||
    (student.category === 'current'
      ? `Current (${cleanTextValue(student.currentClass) || 'Enrolled'})`
      : batchKey);
  col1Fields.push(['Year', yearDisplay]);

  const batchOrClass =
    cleanTextValue(student.batchName) ||
    cleanTextValue(student.currentClass) ||
    cleanTextValue(student.lastClassAttended);
  if (batchOrClass) col1Fields.push(['Batch/Class', batchOrClass]);

  const secRollParts: string[] = [];
  if (cleanTextValue(student.groupOrSection)) secRollParts.push(`Sec: ${cleanTextValue(student.groupOrSection)}`);
  if (cleanTextValue(student.rollNumber)) secRollParts.push(`Roll: ${cleanTextValue(student.rollNumber)}`);
  if (secRollParts.length > 0) col1Fields.push(['Info', secRollParts.join(', ')]);

  if (cleanTextValue(student.studentId)) {
    col1Fields.push(['Student ID', cleanTextValue(student.studentId)]);
  } else if (cleanTextValue(student.lastClassAttended) && student.category === 'former') {
    col1Fields.push(['Last Class', cleanTextValue(student.lastClassAttended)]);
  }

  col1Fields.slice(0, 4).forEach(([k, v], i) => {
    drawFieldPair(doc, k, v, col1X, rowStartY + i * rowStep, col1W);
  });

  // Column 2: Contact & Personal (FULL UNMASKED MOBILE NUMBER)
  const col2Fields: Array<{ k: string; v: string; bold?: boolean; color?: [number, number, number] }> = [];
  if (cleanTextValue(student.mobileNumber)) {
    col2Fields.push({
      k: 'Mobile',
      v: cleanTextValue(student.mobileNumber), // FULL unmasked number
      bold: true,
      color: COLOR_NAVY,
    });
  }
  if (cleanTextValue(student.email)) {
    col2Fields.push({ k: 'Email', v: cleanTextValue(student.email) });
  }
  if (cleanTextValue(student.tShirtSize)) {
    col2Fields.push({ k: 'T-Shirt', v: cleanTextValue(student.tShirtSize) });
  }
  const personalParts: string[] = [];
  if (cleanTextValue(student.bloodGroup)) personalParts.push(`Blood: ${cleanTextValue(student.bloodGroup)}`);
  if (cleanTextValue(student.gender)) {
    const g = cleanTextValue(student.gender);
    personalParts.push(g.charAt(0).toUpperCase() + g.slice(1));
  }
  if (personalParts.length > 0) {
    col2Fields.push({ k: 'Profile', v: personalParts.join(' | ') });
  }

  col2Fields.slice(0, 4).forEach((item, i) => {
    drawFieldPair(doc, item.k, item.v, col2X, rowStartY + i * rowStep, col2W, {
      boldValue: item.bold,
      valueColor: item.color,
    });
  });

  // Column 3: Registration, Payment & Guardian
  const col3Fields: Array<[string, string]> = [];
  col3Fields.push(['Category', student.category === 'current' ? 'Current Student' : 'Alumni / Former']);

  const regDate = student.registeredAt ? getDhakaDateString(student.registeredAt) : '';
  if (regDate) {
    col3Fields.push(['Reg. Date', `${regDate} (${formatRegistrationType(student.registrationType, student.isManualRegistration)})`]);
  }

  const paidNum = Number(student.totalPaid || 0);
  const feeNum = Number(student.registrationFee || 0);
  const amtNum = paidNum > 0 ? paidNum : feeNum;
  const methodLabel = formatPaymentMethod(student.paymentMethod);
  if (amtNum > 0 || methodLabel) {
    const payText = [amtNum > 0 ? `BDT ${amtNum.toLocaleString()}` : '', methodLabel].filter(Boolean).join(' · ');
    col3Fields.push(['Payment', payText]);
  }

  if (student.hasParent && cleanTextValue(student.parentName)) {
    const rel = cleanTextValue(student.parentRelation);
    col3Fields.push(['Guardian', rel ? `${cleanTextValue(student.parentName)} (${rel})` : cleanTextValue(student.parentName)]);
  } else if (cleanTextValue(student.transactionId)) {
    col3Fields.push(['Txn ID', cleanTextValue(student.transactionId)]);
  }

  col3Fields.slice(0, 4).forEach(([k, v], i) => {
    drawFieldPair(doc, k, v, col3X, rowStartY + i * rowStep, col3W);
  });

  // --- Bottom Full-Width Row: Complete Address (wrapped up to 2 lines cleanly) ---
  const addressText = cleanTextValue(student.address);
  const extraBottomParts: string[] = [];
  if (student.hasParent && cleanTextValue(student.parentPhone)) {
    extraBottomParts.push(`Guardian Ph: ${cleanTextValue(student.parentPhone)}`);
  }
  if (cleanTextValue(student.notes)) {
    extraBottomParts.push(`Note: ${cleanTextValue(student.notes)}`);
  }

  const bottomDividerY = yMm + 27.6;
  if (addressText || extraBottomParts.length > 0) {
    doc.setDrawColor(235, 240, 246);
    doc.setLineWidth(0.18);
    doc.line(infoX, bottomDividerY, rightEdge, bottomDividerY);

    let lineY = bottomDividerY + 3.8;
    if (addressText) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      doc.setTextColor(...COLOR_SLATE_MUTED);
      doc.text('Address:', infoX, lineY);
      const addrLabelW = doc.getTextWidth('Address: ');

      if (hasNonLatin1Chars(addressText)) {
        drawSafeText(doc, addressText, infoX + addrLabelW, lineY, {
          fontSize: 6.3,
          color: COLOR_SLATE_TEXT,
          maxWidthMm: infoW - addrLabelW,
        });
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.3);
        doc.setTextColor(...COLOR_SLATE_TEXT);
        const wrapped = doc.splitTextToSize(addressText, infoW - addrLabelW) as string[];
        const maxLines = extraBottomParts.length > 0 ? 1 : 2;
        const linesToDraw = wrapped.slice(0, maxLines);
        if (wrapped.length > maxLines && linesToDraw.length > 0) {
          linesToDraw[linesToDraw.length - 1] =
            linesToDraw[linesToDraw.length - 1].replace(/\s*\S{0,3}$/, '') + '...';
        }
        doc.text(linesToDraw, infoX + addrLabelW, lineY);
        if (linesToDraw.length > 1) lineY += 3.2;
      }
      lineY += 3.6;
    }

    if (extraBottomParts.length > 0 && lineY < yMm + h - 1.5) {
      drawSafeText(doc, extraBottomParts.join('  |  '), infoX, lineY, {
        fontSize: 5.9,
        color: COLOR_SLATE_MUTED,
        maxWidthMm: infoW,
      });
    }
  }

  return photoDrawn;
}

/**
 * Adds a sleek Cover / Summary Index Page at the start of the Complete PDF
 * showing overall registration count, total batches, generation metadata, and
 * a compact multi-column Batch Directory Index.
 */
function drawCompleteDirectorySummaryPage(
  doc: jsPDF,
  logo: LoadedPdfImage | null,
  groups: RegistrationBatchGroup[],
  totalStudents: number,
  generatedAt: string
): void {
  drawPageHeader(doc, logo, {
    badgeTitle: 'COMPLETE DIRECTORY',
    badgeSubtitle: `${totalStudents.toLocaleString()} Students`,
    modeSubtitle: 'PLSCF-2027 Student Registration Directory (All Batches Grouped)',
  });

  let y = HEADER_HEIGHT_MM + 8;

  // Main Title Card
  doc.setFillColor(...COLOR_EMERALD_BG);
  doc.setDrawColor(167, 243, 208); // emerald-200
  doc.setLineWidth(0.35);
  doc.roundedRect(MARGIN_X_MM, y, CONTENT_WIDTH_MM, 25, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...COLOR_NAVY);
  doc.text('PLSCF-2027 STUDENT REGISTRATION DIRECTORY', PAGE_WIDTH_MM / 2, y + 9.0, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...COLOR_EMERALD_DARK);
  doc.text(
    'Police Lines School & College, Faridpur  •  Official Photo-Based Batch Directory',
    PAGE_WIDTH_MM / 2,
    y + 15.0,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(...COLOR_SLATE_MUTED);
  doc.text(`Generated (Asia/Dhaka): ${generatedAt}`, PAGE_WIDTH_MM / 2, y + 20.6, {
    align: 'center',
  });

  y += 30;

  // KPI Strip (3 cards)
  const kpiGap = 4;
  const kpiW = (CONTENT_WIDTH_MM - kpiGap * 2) / 3;
  const kpis = [
    { label: 'TOTAL REGISTERED STUDENTS', value: totalStudents.toLocaleString(), accent: COLOR_EMERALD },
    { label: 'TOTAL BATCHES / YEARS', value: String(groups.length), accent: COLOR_NAVY },
    {
      label: 'LARGEST BATCH',
      value: groups[0] ? `${groups[0].batchKey} (${groups[0].count})` : 'N/A',
      accent: COLOR_GOLD,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const kx = MARGIN_X_MM + idx * (kpiW + kpiGap);
    doc.setFillColor(...COLOR_SLATE_BG);
    doc.setDrawColor(...COLOR_SLATE_BORDER);
    doc.setLineWidth(0.28);
    doc.roundedRect(kx, y, kpiW, 18, 2, 2, 'FD');

    doc.setFillColor(...kpi.accent);
    doc.rect(kx + 3, y, kpiW - 6, 1.1, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(...COLOR_SLATE_MUTED);
    doc.text(kpi.label, kx + kpiW / 2, y + 6.5, { align: 'center' });

    drawSafeText(doc, kpi.value, kx + kpiW / 2, y + 13.5, {
      fontSize: idx === 2 ? 9.2 : 12.0,
      bold: true,
      color: COLOR_NAVY,
      maxWidthMm: kpiW - 6,
      align: 'center',
    });
  });

  y += 25;

  // Batch Directory Index Table (3 columns per row for compact, executive overview)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.0);
  doc.setTextColor(...COLOR_NAVY);
  doc.text('BATCH / GRADUATION YEAR SUMMARY INDEX', MARGIN_X_MM, y);
  y += 3.5;

  const colCount = 3;
  const cellGap = 3;
  const cellW = (CONTENT_WIDTH_MM - cellGap * (colCount - 1)) / colCount;
  const cellH = 8.4;

  groups.forEach((grp, idx) => {
    const col = idx % colCount;
    if (col === 0 && idx > 0) {
      y += cellH + 1.8;
    }

    if (y + cellH > CONTENT_BOTTOM_MM - 6) {
      doc.addPage();
      drawPageHeader(doc, logo, {
        badgeTitle: 'COMPLETE DIRECTORY',
        badgeSubtitle: `${totalStudents.toLocaleString()} Students`,
        modeSubtitle: 'Batch Summary Index (Continued)',
      });
      y = HEADER_HEIGHT_MM + 8;
    }

    const cx = MARGIN_X_MM + col * (cellW + cellGap);
    doc.setFillColor(...(Math.floor(idx / colCount) % 2 === 0 ? COLOR_WHITE : COLOR_SLATE_BG));
    doc.setDrawColor(...COLOR_SLATE_BORDER);
    doc.setLineWidth(0.2);
    doc.roundedRect(cx, y, cellW, cellH, 1.2, 1.2, 'FD');

    const label = `${idx + 1}. ${grp.batchKey}`;
    drawSafeText(doc, label, cx + 2.5, y + 5.5, {
      fontSize: 6.9,
      bold: true,
      color: COLOR_SLATE_TEXT,
      maxWidthMm: cellW - 18,
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.0);
    doc.setTextColor(...COLOR_EMERALD_DARK);
    doc.text(String(grp.count), cx + cellW - 2.5, y + 5.5, { align: 'right' });
  });

  // Footer confidential note at bottom of summary page
  const noteY = Math.min(CONTENT_BOTTOM_MM - 8, y + cellH + 12);
  if (noteY > y + cellH + 4) {
    doc.setFillColor(...COLOR_SLATE_BG);
    doc.setDrawColor(...COLOR_SLATE_BORDER);
    doc.roundedRect(MARGIN_X_MM, noteY, CONTENT_WIDTH_MM, 9.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(...COLOR_SLATE_MUTED);
    doc.text(
      'Notice: This document contains unmasked personal contact information (full mobile numbers, emails, addresses) for authorized PLSCF-2027 administration only.',
      PAGE_WIDTH_MM / 2,
      noteY + 6.0,
      { align: 'center' }
    );
  }
}

/**
 * Stamps consistent footer + accurate "Page X of Y" across every generated page.
 */
function stampFootersAndPageNumbers(doc: jsPDF, generatedAt: string): void {
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...COLOR_SLATE_BORDER);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X_MM, FOOTER_Y_MM - 3.2, PAGE_WIDTH_MM - MARGIN_X_MM, FOOTER_Y_MM - 3.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.0);
    doc.setTextColor(...COLOR_SLATE_MUTED);
    doc.text(
      'Police Lines School & College, Faridpur  |  PLSCF-2027 Grand Reunion  |  Authorized Admin Use Only',
      MARGIN_X_MM,
      FOOTER_Y_MM + 0.6
    );

    doc.text(`Generated: ${generatedAt} (Dhaka)`, PAGE_WIDTH_MM / 2 + 24, FOOTER_Y_MM + 0.6, {
      align: 'center',
    });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...COLOR_NAVY);
    doc.text(`Page ${p} of ${totalPages}`, PAGE_WIDTH_MM - MARGIN_X_MM, FOOTER_Y_MM + 0.6, {
      align: 'right',
    });
  }
}

// ==========================================
// MAIN EXPORT ORCHESTRATORS
// ==========================================

/**
 * Generates and optionally downloads a photo-based A4 PDF for a SINGLE graduation year / batch.
 */
export async function exportBatchRegistrationPdf(
  batchKey: string,
  options: PdfExportOptions = {}
): Promise<PdfExportResult> {
  const {
    year = 2027,
    adminRole,
    onProgress,
    signal,
    preloadedRecords,
    triggerDownload = true,
    includePreviewData = false,
    photoLoader = loadAndCompressStudentPhoto,
  } = options;

  try {
    // 1. RBAC Authorization Check
    if (!canExportRegistrationPdf(adminRole)) {
      const error = 'Access denied: Your role does not have permission to export student registration PDFs.';
      onProgress?.({ phase: 'error', message: error, processed: 0, total: 0, percent: 0 });
      return {
        success: false,
        batchKey,
        totalStudents: 0,
        totalBatches: 0,
        photosLoaded: 0,
        photosMissing: 0,
        pagesCount: 0,
        error,
      };
    }

    checkAborted(signal);
    onProgress?.({
      phase: 'fetching',
      message: `Fetching ${batchKey} students from database...`,
      processed: 0,
      total: 0,
      currentBatch: batchKey,
      percent: 5,
    });

    // 2. Fetch records strictly belonging to this batch
    let students: RegistrationRecord[] = [];
    let dataSource: 'supabase' | 'provided' = 'supabase';

    if (Array.isArray(preloadedRecords)) {
      students = filterRegistrationsByBatch(preloadedRecords, batchKey);
      dataSource = 'provided';
    } else {
      const res = await fetchBatchRegistrationsPaginated({
        batchKey,
        year,
        signal,
        onProgress: (loaded, total) => {
          onProgress?.({
            phase: 'fetching',
            message: `Loaded ${loaded} student record${loaded === 1 ? '' : 's'} for ${batchKey}...`,
            processed: loaded,
            total: Math.max(total, loaded),
            currentBatch: batchKey,
            percent: 10,
          });
        },
      });

      if (res.error) {
        onProgress?.({ phase: 'error', message: res.error, processed: 0, total: 0, percent: 0 });
        return {
          success: false,
          batchKey,
          totalStudents: 0,
          totalBatches: 0,
          photosLoaded: 0,
          photosMissing: 0,
          pagesCount: 0,
          error: res.error,
        };
      }
      students = res.data;
    }

    if (students.length === 0) {
      const error = `No registered students found for batch "${batchKey}".`;
      onProgress?.({ phase: 'error', message: error, processed: 0, total: 0, percent: 0 });
      return {
        success: false,
        batchKey,
        totalStudents: 0,
        totalBatches: 0,
        photosLoaded: 0,
        photosMissing: 0,
        pagesCount: 0,
        error,
      };
    }

    // 3. Build A4 PDF Document
    checkAborted(signal);
    const logo = await loadSchoolLogoForPdf();
    const generatedAt = formatDhakaDateTime();
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const imageOpts =
      students.length > LARGE_EXPORT_THRESHOLD
        ? { maxDimension: 190, quality: 0.68 }
        : { maxDimension: 260, quality: 0.78 };

    let photosLoaded = 0;
    let photosMissing = 0;
    let currentY = HEADER_HEIGHT_MM + 4.5;
    const previewPhotos: Record<string, string | null> | undefined = includePreviewData ? {} : undefined;

    drawPageHeader(doc, logo, {
      badgeTitle: `BATCH: ${batchKey}`,
      badgeSubtitle: `${students.length} Student${students.length === 1 ? '' : 's'}`,
      modeSubtitle: 'Student Registration Directory — Batch-wise Photo Report',
    });
    currentY = drawSectionHeading(doc, currentY, {
      label: batchKey,
      totalStudents: students.length,
    });

    // Process in chunks of 6 (matches 1 page of cards) so memory stays minimal
    const chunkSize = 6;
    for (let i = 0; i < students.length; i += chunkSize) {
      checkAborted(signal);
      const chunk = students.slice(i, i + chunkSize);

      onProgress?.({
        phase: 'generating',
        message: `Loading photos & rendering ${batchKey} (${Math.min(i + chunk.length, students.length)}/${students.length})...`,
        processed: i,
        total: students.length,
        currentBatch: batchKey,
        percent: Math.min(94, 15 + Math.round((i / students.length) * 78)),
      });

      const photoMap = await loadPhotoChunk(chunk, photoLoader, imageOpts, signal);

      for (let j = 0; j < chunk.length; j++) {
        const student = chunk[j];
        const serialNo = i + j + 1;

        if (currentY + CARD_HEIGHT_MM > CONTENT_BOTTOM_MM) {
          doc.addPage();
          drawPageHeader(doc, logo, {
            badgeTitle: `BATCH: ${batchKey}`,
            badgeSubtitle: `${students.length} Student${students.length === 1 ? '' : 's'}`,
            modeSubtitle: 'Student Registration Directory — Batch-wise Photo Report',
          });
          currentY = drawSectionHeading(doc, HEADER_HEIGHT_MM + 4.5, {
            label: batchKey,
            totalStudents: students.length,
            isContinuation: true,
          });
        }

        const loadedPhoto = photoMap.get(student.id) ?? null;
        if (previewPhotos) {
          previewPhotos[student.id] = loadedPhoto?.dataUrl ?? null;
        }
        const drawn = drawStudentCard(
          doc,
          student,
          serialNo,
          batchKey,
          loadedPhoto,
          currentY
        );
        if (drawn) photosLoaded++;
        else photosMissing++;

        currentY += CARD_HEIGHT_MM + CARD_GAP_MM;
      }

      photoMap.clear();
      await yieldToMainThread();
    }

    // 4. Stamp Footers & Page Numbers
    checkAborted(signal);
    onProgress?.({
      phase: 'finalizing',
      message: 'Finalizing PDF pages and numbering...',
      processed: students.length,
      total: students.length,
      currentBatch: batchKey,
      percent: 96,
    });

    stampFootersAndPageNumbers(doc, generatedAt);
    const filename = buildBatchPdfFilename(batchKey);
    const pdfBlob = doc.output('blob');
    const pagesCount = doc.getNumberOfPages();

    if (triggerDownload && typeof window !== 'undefined') {
      doc.save(filename);
    }

    onProgress?.({
      phase: 'done',
      message: `Downloaded ${filename} (${students.length} students).`,
      processed: students.length,
      total: students.length,
      currentBatch: batchKey,
      percent: 100,
    });

    return {
      success: true,
      filename,
      batchKey,
      totalStudents: students.length,
      totalBatches: 1,
      photosLoaded,
      photosMissing,
      pagesCount,
      dataSource,
      pdfBlob,
      ...(includePreviewData
        ? {
            previewGroups: [{ batchKey, students, count: students.length }],
            previewPhotos,
            generatedAt,
          }
        : {}),
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      onProgress?.({
        phase: 'cancelled',
        message: 'PDF export cancelled.',
        processed: 0,
        total: 0,
        percent: 0,
      });
      return {
        success: false,
        cancelled: true,
        batchKey,
        totalStudents: 0,
        totalBatches: 0,
        photosLoaded: 0,
        photosMissing: 0,
        pagesCount: 0,
      };
    }

    const message = err?.message || 'Failed to generate batch PDF.';
    onProgress?.({ phase: 'error', message, processed: 0, total: 0, percent: 0 });
    return {
      success: false,
      batchKey,
      totalStudents: 0,
      totalBatches: 0,
      photosLoaded: 0,
      photosMissing: 0,
      pagesCount: 0,
      error: message,
    };
  }
}

/**
 * Generates and optionally downloads ONE complete photo-based A4 PDF containing ALL
 * registered students grouped by Graduation / Passing Year with sequential serial
 * numbers restarting inside every batch section.
 */
export async function exportCompleteRegistrationPdf(
  options: PdfExportOptions = {}
): Promise<PdfExportResult> {
  const {
    year = 2027,
    adminRole,
    onProgress,
    signal,
    preloadedRecords,
    triggerDownload = true,
    includePreviewData = false,
    photoLoader = loadAndCompressStudentPhoto,
  } = options;

  try {
    // 1. RBAC Authorization Check
    if (!canExportRegistrationPdf(adminRole)) {
      const error = 'Access denied: Your role does not have permission to export student registration PDFs.';
      onProgress?.({ phase: 'error', message: error, processed: 0, total: 0, percent: 0 });
      return {
        success: false,
        totalStudents: 0,
        totalBatches: 0,
        photosLoaded: 0,
        photosMissing: 0,
        pagesCount: 0,
        error,
      };
    }

    checkAborted(signal);
    onProgress?.({
      phase: 'fetching',
      message: 'Fetching all registered students from database...',
      processed: 0,
      total: 0,
      percent: 4,
    });

    // 2. Paginated full fetch directly from existing Supabase table
    let records: RegistrationRecord[] = [];
    let dataSource: 'supabase' | 'provided' = 'supabase';

    if (Array.isArray(preloadedRecords)) {
      records = deduplicateRegistrations(preloadedRecords);
      dataSource = 'provided';
    } else {
      const res = await fetchAllRegistrationsPaginated({
        year,
        signal,
        onProgress: (loaded, total) => {
          onProgress?.({
            phase: 'fetching',
            message: `Loaded ${loaded.toLocaleString()}${total > loaded ? ` / ${total.toLocaleString()}` : ''} records...`,
            processed: loaded,
            total: Math.max(total, loaded),
            percent: total > 0 ? Math.min(18, 4 + Math.round((loaded / total) * 14)) : 10,
          });
        },
      });

      if (res.error) {
        onProgress?.({ phase: 'error', message: res.error, processed: 0, total: 0, percent: 0 });
        return {
          success: false,
          totalStudents: 0,
          totalBatches: 0,
          photosLoaded: 0,
          photosMissing: 0,
          pagesCount: 0,
          error: res.error,
        };
      }
      records = res.data;
    }

    if (records.length === 0) {
      const error = 'No registered students found to export.';
      onProgress?.({ phase: 'error', message: error, processed: 0, total: 0, percent: 0 });
      return {
        success: false,
        totalStudents: 0,
        totalBatches: 0,
        photosLoaded: 0,
        photosMissing: 0,
        pagesCount: 0,
        error,
      };
    }

    // 3. Group records strictly by Graduation / Passing Year
    const groups = groupRegistrationsByBatch(records);
    const totalStudents = groups.reduce((acc, g) => acc + g.count, 0);

    // Adaptive photo compression for very large exports to prevent browser tab crashes
    const imageOpts =
      totalStudents > LARGE_EXPORT_THRESHOLD
        ? { maxDimension: 185, quality: 0.68 }
        : totalStudents > 600
        ? { maxDimension: 220, quality: 0.74 }
        : { maxDimension: 250, quality: 0.78 };

    checkAborted(signal);
    const logo = await loadSchoolLogoForPdf();
    const generatedAt = formatDhakaDateTime();
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    // Cover / Summary Index Page
    drawCompleteDirectorySummaryPage(doc, logo, groups, totalStudents, generatedAt);

    let processedGlobal = 0;
    let photosLoaded = 0;
    let photosMissing = 0;
    const chunkSize = 6;
    const previewPhotos: Record<string, string | null> | undefined = includePreviewData ? {} : undefined;

    // 4. Render each batch as a clearly separated section
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      checkAborted(signal);
      const group = groups[gIdx];
      const sectionNum = gIdx + 1;

      // Every batch section begins cleanly on a fresh page with its section heading
      doc.addPage();
      drawPageHeader(doc, logo, {
        badgeTitle: `SECTION ${sectionNum}: ${group.batchKey}`,
        badgeSubtitle: `${group.count} Student${group.count === 1 ? '' : 's'}`,
        modeSubtitle: `Complete Registration Directory  •  Batch ${sectionNum} of ${groups.length}`,
      });
      let currentY = drawSectionHeading(doc, HEADER_HEIGHT_MM + 4.5, {
        sectionIndex: sectionNum,
        label: group.batchKey,
        totalStudents: group.count,
      });

      for (let i = 0; i < group.students.length; i += chunkSize) {
        checkAborted(signal);
        const chunk = group.students.slice(i, i + chunkSize);

        onProgress?.({
          phase: 'generating',
          message: `Section ${sectionNum}/${groups.length}: ${group.batchKey} (${processedGlobal}/${totalStudents} processed)...`,
          processed: processedGlobal,
          total: totalStudents,
          currentBatch: group.batchKey,
          percent: Math.min(94, 18 + Math.round((processedGlobal / totalStudents) * 76)),
        });

        const photoMap = await loadPhotoChunk(chunk, photoLoader, imageOpts, signal);

        for (let j = 0; j < chunk.length; j++) {
          const student = chunk[j];
          const serialInBatch = i + j + 1; // Sequential per batch: 001, 002, ...

          if (currentY + CARD_HEIGHT_MM > CONTENT_BOTTOM_MM) {
            doc.addPage();
            drawPageHeader(doc, logo, {
              badgeTitle: `SECTION ${sectionNum}: ${group.batchKey}`,
              badgeSubtitle: `${group.count} Student${group.count === 1 ? '' : 's'}`,
              modeSubtitle: `Complete Registration Directory  •  Batch ${sectionNum} of ${groups.length}`,
            });
            currentY = drawSectionHeading(doc, HEADER_HEIGHT_MM + 4.5, {
              sectionIndex: sectionNum,
              label: group.batchKey,
              totalStudents: group.count,
              isContinuation: true,
            });
          }

          const loadedPhoto = photoMap.get(student.id) ?? null;
          if (previewPhotos) {
            previewPhotos[student.id] = loadedPhoto?.dataUrl ?? null;
          }
          const drawn = drawStudentCard(
            doc,
            student,
            serialInBatch,
            group.batchKey,
            loadedPhoto,
            currentY
          );
          if (drawn) photosLoaded++;
          else photosMissing++;

          processedGlobal++;
          currentY += CARD_HEIGHT_MM + CARD_GAP_MM;
        }

        photoMap.clear();
        await yieldToMainThread();
      }
    }

    // 5. Stamp page numbers and footers across all pages
    checkAborted(signal);
    onProgress?.({
      phase: 'finalizing',
      message: 'Finalizing complete PDF directory & page numbers...',
      processed: totalStudents,
      total: totalStudents,
      percent: 96,
    });

    stampFootersAndPageNumbers(doc, generatedAt);
    const filename = buildCompletePdfFilename();
    const pdfBlob = doc.output('blob');
    const pagesCount = doc.getNumberOfPages();

    if (triggerDownload && typeof window !== 'undefined') {
      doc.save(filename);
    }

    onProgress?.({
      phase: 'done',
      message: `Complete PDF generated: ${totalStudents.toLocaleString()} students across ${groups.length} batches.`,
      processed: totalStudents,
      total: totalStudents,
      percent: 100,
    });

    return {
      success: true,
      filename,
      totalStudents,
      totalBatches: groups.length,
      photosLoaded,
      photosMissing,
      pagesCount,
      dataSource,
      pdfBlob,
      ...(includePreviewData
        ? {
            previewGroups: groups,
            previewPhotos,
            generatedAt,
          }
        : {}),
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      onProgress?.({
        phase: 'cancelled',
        message: 'Complete PDF export cancelled.',
        processed: 0,
        total: 0,
        percent: 0,
      });
      return {
        success: false,
        cancelled: true,
        totalStudents: 0,
        totalBatches: 0,
        photosLoaded: 0,
        photosMissing: 0,
        pagesCount: 0,
      };
    }

    const message = err?.message || 'Failed to generate complete registration PDF.';
    onProgress?.({ phase: 'error', message, processed: 0, total: 0, percent: 0 });
    return {
      success: false,
      totalStudents: 0,
      totalBatches: 0,
      photosLoaded: 0,
      photosMissing: 0,
      pagesCount: 0,
      error: message,
    };
  }
}
