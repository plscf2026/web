import {
  SouvenirCompressionStatus,
  SouvenirContributorType,
} from '../types/souvenir';

const DB_NAME = 'plscf65_souvenir_local_drafts_v1';
const STORE_NAME = 'drafts';
const DB_VERSION = 1;

const BANGLA_DIGIT_MAP: Record<string, string> = {
  '০': '0',
  '১': '1',
  '২': '2',
  '৩': '3',
  '৪': '4',
  '৫': '5',
  '৬': '6',
  '৭': '7',
  '৮': '8',
  '৯': '9',
};

/** Converts Bangla numerals (`০-৯`) to ASCII digits (`0-9`) and trims edges. */
export function normalizeSouvenirDigits(raw: string): string {
  return String(raw ?? '')
    .replace(/[০-৯]/g, (ch) => BANGLA_DIGIT_MAP[ch] ?? ch)
    .trim();
}

/** Normalizes Bangladesh mobile numbers (`01XXXXXXXXX`, `+8801XXXXXXXXX`, Bangla digits). */
export function normalizeSouvenirBdMobile(raw: string): string {
  const digits = normalizeSouvenirDigits(raw).replace(/\D/g, '');
  if (digits.startsWith('008801') && digits.length === 15) {
    return `01${digits.slice(6)}`;
  }
  if (digits.startsWith('8801') && digits.length === 13) {
    return `01${digits.slice(4)}`;
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `0${digits}`;
  }
  return digits;
}

export function buildSouvenirDraftScopeKey(
  requireRegisteredMobile: boolean,
  verifiedMobile?: string | null,
  registrationId?: string | null
): string {
  if (!requireRegisteredMobile) {
    return 'public:open';
  }
  const normMob = normalizeSouvenirBdMobile(verifiedMobile || '');
  const regId = (registrationId || '').trim();
  if (!normMob) return 'reg:pending';
  return regId ? `reg:${normMob}:${regId}` : `reg:${normMob}`;
}

export interface StoredDraftImageRecord {
  localId: string;
  role: 'author_photo' | 'supporting_image';
  fileName: string;
  fileExt: string;
  mimeType: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedBytes: number;
  compressionStatus: SouvenirCompressionStatus;
  width: number;
  height: number;
  primaryBlob: Blob;
  thumbnailBlob: Blob;
  printOriginalBlob?: Blob | null;
}

export interface StoredDraftAudioRecord {
  blob: Blob;
  fileName: string;
  fileExt: string;
  mimeType: string;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedBytes: number;
  compressionStatus: SouvenirCompressionStatus;
  durationSeconds: number;
}

export interface StoredDraftDocumentRecord {
  blob: Blob;
  fileName: string;
  fileExt: string;
  mimeType: string;
  sizeBytes: number;
}

/** Strictly excludes CAPTCHA tokens, CAPTCHA answers, passwords, and credentials. */
export interface LocalSouvenirDraftRecord {
  draftKey: string;
  draftId: string;
  savedAt: string;
  contributorName: string;
  contributorType: SouvenirContributorType;
  sscBatch: string;
  mobileNumber: string;
  email: string;
  registeredRecordId?: string | null;
  title: string;
  categoryId: string;
  contentHtml: string;
  contentPlain: string;
  consent: boolean;
  authorPhoto: StoredDraftImageRecord | null;
  supportingImages: StoredDraftImageRecord[];
  audioItem: StoredDraftAudioRecord | null;
  docItem: StoredDraftDocumentRecord | null;
}

export type LocalDraftSaveResult =
  | { ok: true; savedAt: string }
  | { ok: false; reason: 'unavailable' | 'quota' | 'error'; message: string };

function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDraftDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('INDEXEDDB_UNAVAILABLE'));
      return;
    }
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'draftKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('INDEXEDDB_OPEN_FAILED'));
      req.onblocked = () => reject(new Error('INDEXEDDB_BLOCKED'));
    } catch (err) {
      reject(err);
    }
  });
}

export async function saveSouvenirLocalDraft(
  draft: LocalSouvenirDraftRecord
): Promise<LocalDraftSaveResult> {
  if (!hasIndexedDb()) {
    return {
      ok: false,
      reason: 'unavailable',
      message: 'Local browser storage is unavailable on this device/mode.',
    };
  }
  let db: IDBDatabase | null = null;
  try {
    db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(draft);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('INDEXEDDB_TX_FAILED'));
      tx.onabort = () => reject(tx.error || new Error('INDEXEDDB_TX_ABORTED'));
    });
    return { ok: true, savedAt: draft.savedAt };
  } catch (err: any) {
    const errName = String(err?.name || err?.message || '');
    if (errName.includes('QuotaExceeded')) {
      return {
        ok: false,
        reason: 'quota',
        message: 'Device storage quota exceeded. Remove large attachments or free disk space.',
      };
    }
    if (errName.includes('INDEXEDDB_UNAVAILABLE') || errName.includes('SecurityError')) {
      return {
        ok: false,
        reason: 'unavailable',
        message: 'Local storage unavailable (private browsing or browser restriction).',
      };
    }
    return {
      ok: false,
      reason: 'error',
      message: err?.message || 'Could not save draft locally.',
    };
  } finally {
    db?.close();
  }
}

export async function loadSouvenirLocalDraft(
  draftKey: string
): Promise<{ available: boolean; draft: LocalSouvenirDraftRecord | null }> {
  if (!hasIndexedDb()) {
    return { available: false, draft: null };
  }
  let db: IDBDatabase | null = null;
  try {
    db = await openDraftDb();
    const record = await new Promise<LocalSouvenirDraftRecord | null>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(draftKey);
      req.onsuccess = () => resolve((req.result as LocalSouvenirDraftRecord) || null);
      req.onerror = () => reject(req.error || new Error('INDEXEDDB_GET_FAILED'));
    });
    return { available: true, draft: record };
  } catch {
    return { available: false, draft: null };
  } finally {
    db?.close();
  }
}

export async function deleteSouvenirLocalDraft(draftKey: string): Promise<void> {
  if (!hasIndexedDb()) return;
  let db: IDBDatabase | null = null;
  try {
    db = await openDraftDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(draftKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('INDEXEDDB_DELETE_FAILED'));
    });
  } catch {
    // ignore cleanup failure on unavailable storage
  } finally {
    db?.close();
  }
}

export function hasMeaningfulDraftContent(draft: {
  contributorName?: string;
  sscBatch?: string;
  mobileNumber?: string;
  email?: string;
  title?: string;
  contentPlain?: string;
  authorPhoto?: any;
  supportingImages?: any[];
  audioItem?: any;
  docItem?: any;
}, ignoreIdentityFields = false): boolean {
  if ((draft.title || '').trim().length > 0) return true;
  if ((draft.contentPlain || '').trim().length > 0) return true;
  if (draft.authorPhoto || draft.audioItem || draft.docItem) return true;
  if (Array.isArray(draft.supportingImages) && draft.supportingImages.length > 0) return true;
  if (!ignoreIdentityFields) {
    if ((draft.contributorName || '').trim().length > 0) return true;
    if ((draft.mobileNumber || '').trim().length > 0) return true;
    if ((draft.sscBatch || '').trim().length > 0) return true;
    if ((draft.email || '').trim().length > 0) return true;
  }
  return false;
}
