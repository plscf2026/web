import { BOOK_DEMO } from './souvenirDemoData';
import {
  DEFAULT_SOUVENIR_READER_SETTINGS,
  SouvenirBookPresentationConfig,
  SouvenirCategory,
  SouvenirChapterModel,
  SouvenirPageAssignmentMeta,
  SouvenirPageLayoutMetadata,
  SouvenirPageModel,
  SouvenirPageTemplate,
  SouvenirReaderSettings,
  SouvenirSubmission,
  SouvenirVisualTheme,
} from '../../types/souvenir';
import { PublicSouvenirCatalogResponse, SouvenirService } from '../../services/souvenirService';
import {
  normalizeSouvenirBodyHtml,
  resolvePlayableAudioUrl,
  sanitizeSouvenirHtml,
  splitNormalizedHtmlIntoSafeLines,
} from '../../utils/souvenirMedia';
import {
  extractTextSlice,
  getTemplateMeta,
} from '../../utils/souvenirEditorialEngine';
import {
  clampZoomScale,
  computePinchDistance,
  computeReaderLayoutDimensions,
  computeVisibleHydrationWindow,
} from '../../utils/souvenirReaderViewport';

export type BookLanguage = 'bn' | 'en';

export interface SouvenirVoice {
  src: string;
  duration: number;
}

export interface SouvenirDocumentLink {
  fileName: string;
  url: string;
  mimeType: string;
}

export interface SouvenirEntry {
  id: string;
  trackingId?: string;
  author: string;
  role: 'teacher' | 'former' | 'current';
  batch?: string;
  classYear?: string;
  title: string;
  memory: string;
  contentHtml?: string;
  category?: string;
  seal?: string;
  photos: string[];
  thumbnails?: string[];
  photoCaptions?: string[];
  photoOrientations?: Array<'portrait' | 'landscape' | 'square' | 'unknown'>;
  voice?: SouvenirVoice;
  documents?: SouvenirDocumentLink[];
  isFeatured?: boolean;
  assignedPageId?: string | null;
  displayPosition?: number;
}

interface PageModel {
  type: 'index' | 'memories';
  items: SouvenirEntry[];
  sampleHeading?: string;
  reserved?: boolean;
  layoutTemplate?: SouvenirPageTemplate;
  visualTheme?: SouvenirVisualTheme;
  pageKind?: 'opening' | 'divider' | 'editorial' | 'closing';
  chapterId?: string | null;
  introText?: string;
  layoutMetadata?: SouvenirPageLayoutMetadata;
  assignmentMap?: Map<string, SouvenirPageAssignmentMeta>;
}

interface VoiceCaptureState {
  phase: 'requesting' | 'recording' | 'finishing';
  chunks: Blob[];
  stream?: MediaStream | null;
  recorder?: MediaRecorder;
  startedAt?: number;
  elapsed?: number;
  limit?: boolean;
  ticker?: number;
  deadline?: number;
}

interface PhotoDragState {
  grip: HTMLButtonElement;
  from: number;
  source: HTMLElement;
  pointerId: number;
  x: number;
  y: number;
  ghost?: HTMLImageElement;
  target?: HTMLElement | null;
}

export interface SouvenirBookController {
  setLanguage: (lang: BookLanguage) => void;
  setReaderSettings: (settings: SouvenirReaderSettings) => void;
  openReader: (target?: 'reader' | 'sample') => void;
  closeReader: () => void;
  setPublishedCatalog: (
    catalog: PublicSouvenirCatalogResponse,
    categories: SouvenirCategory[],
    showSampleWhenEmpty?: boolean
  ) => void;
  appendPublishedItems: (moreItems: SouvenirSubmission[]) => void;
  openEntryByTrackingId: (trackingId: string) => void;
  destroy: () => void;
}

const I18N: Record<BookLanguage, Record<string, string>> = {
  en: {
    title: 'The Grand Souvenir Book',
    subtitle: 'স্মরণিকা গ্রন্থ',
    language: 'Book language',
    open: 'Open the book',
    unlock: 'Unlatch and open the book',
    backCover: 'Cover',
    close: 'Return to the cover',
    bookNav: 'Book views',
    write: 'Write a memory',
    read: 'Read the book',
    previous: 'Previous page',
    next: 'Next page',
    indexShort: 'Index',
    index: 'Table of Memories',
    leaves: 'Souvenirs',
    sampleOpen: 'Preview 20 sample memories',
    sampleEdition: 'Sample edition',
    sampleCount: '20 fictional memories across four pages',
    reservedNote: 'More memories will appear here as they are added.',
    indexKicker: 'Ex Libris',
    entryKicker: 'The Grand Souvenir Book',
    none: 'The book is waiting for its first memory.',
    preview: 'Live Inscription Preview',
    author: 'Your name',
    role: 'Your role',
    choose: 'Choose an option',
    teacher: 'Teacher',
    former: 'Former student',
    current: 'Current student',
    batch: 'Batch year',
    classLabel: 'Class',
    className: 'Class {n}',
    hsc1: 'HSC 1st Year',
    hsc2: 'HSC 2nd Year',
    memoryTitle: 'Memory title',
    memory: 'Your memory',
    photos: 'Photos',
    addPhotos: 'Add photos',
    photoHint: 'Add up to five photos at once. The first photo is the main photo.',
    dropPhotos: 'or drop photos here',
    photoOrderHint: 'Drag the handles or use the Left and Right arrow keys on a handle to reorder.',
    reorderPhoto: 'Reorder image {n}',
    photoMoved: 'Image {from} moved to position {to}.',
    requiredFields: 'Complete the required fields to save your memory.',
    category: 'Wax seal category',
    rose: 'Rose',
    compass: 'Compass',
    voiceRecording: 'Voice recording',
    voiceHint: 'Optional. Record up to 3 minutes.',
    voiceStart: 'Record voice',
    voiceStop: 'Stop recording',
    voiceAgain: 'Record again',
    voiceRemove: 'Remove recording',
    voiceCancel: 'Cancel microphone request',
    voiceRequest: 'Waiting for microphone access…',
    voiceActive: 'Recording…',
    voiceFinishing: 'Preparing your recording…',
    voiceReady: 'Recording ready to play.',
    voiceLimit: 'Recording stopped at the three-minute limit.',
    voiceUnavailable: 'Open the book in a browser that allows microphone access to record.',
    voicePermission: 'Allow microphone access in your browser to record.',
    voiceError: 'The voice recording could not be completed. Try again.',
    quill: 'Quill',
    star: 'Star',
    heart: 'Heart',
    save: 'Seal and save',
    untitled: 'Your memory title',
    unsigned: 'Your name',
    unwritten: 'Your inscription will appear here as you write.',
    coverCount: '{n} saved memories',
    photoCount: '{n} / {max} photos',
    characterCount: '{n} / {max} characters',
    image: 'Image {n}',
    photoLabel: 'Photo {n}',
    enlargePhoto: 'View full photo {n}',
    mainPhoto: 'Make image {n} the main photo',
    removePhoto: 'Remove image {n}',
    fill: 'Enter your name, title and memory, then choose your role.',
    pickBatch: 'Choose your batch year.',
    pickClass: 'Choose your class.',
    tooLong: 'Keep your memory to 400 characters or fewer.',
    limitReached: 'The memory is limited to 400 characters.',
    needPhoto: 'Add at least one photo.',
    pickCategory: 'Choose a wax seal category.',
    processing: 'Preparing your photos…',
    photoError: 'One or more photos could not be opened.',
    photoLimit: 'You can add up to five photos in total. Choose fewer photos or remove one to make room.',
    storageError:
      'The book could not save this entry on this device. Free some browser storage, use fewer photos, or record a shorter clip.',
    mute: 'Mute page sounds',
    unmute: 'Unmute page sounds',
    closeDialog: 'Close',
    folio: 'Folio {n}',
    byBatch: 'Batch {n}',
    filterMemories: 'Filter Table of Memories',
    searchPlaceholder: 'Search by title, name, batch (e.g. 2004), class or keyword…',
    clearSearch: 'Clear search',
    allRoles: 'All',
    allCategories: 'All themes & seals',
    allPeriods: 'All batches & classes',
    decadeLabel: '{n}s Batches',
    sortFolio: 'Sort: Book pages',
    sortNewest: 'Sort: Newest batch',
    sortOldest: 'Sort: Oldest batch',
    sortTitle: 'Sort: Title A–Z',
    voiceOnly: 'Has voice recording',
    resetFilters: 'Reset filters',
    resultsCount: 'Showing {shown} of {total} memories',
    noFilterMatch: 'No memories match your active search or filters.',
    readFull: 'Read',
    readFullAria: 'Read full memory: {title}',
    jumpIndexPage: 'Book Index (I)',
    fullscreenEnter: 'Fullscreen',
    fullscreenExit: 'Exit Fullscreen',
    shareEntry: 'Share / Copy Link',
    shareCopied: 'Link copied!',
    attachmentsHeading: 'Attached Documents',
    featuredBadge: 'Featured',
    jumpToPage: 'Jump to page',
    viewOnPage: 'View on Book Page',
  },
  bn: {
    title: 'স্মরণিকা গ্রন্থ',
    subtitle: 'The Grand Souvenir Book',
    language: 'বইয়ের ভাষা',
    open: 'বই খুলুন',
    unlock: 'তালা খুলে বইটি খুলুন',
    backCover: 'প্রচ্ছদ',
    close: 'প্রচ্ছদে ফিরুন',
    bookNav: 'বইয়ের বিভাগ',
    write: 'স্মৃতি লিখুন',
    read: 'বই পড়ুন',
    previous: 'আগের পৃষ্ঠা',
    next: 'পরের পৃষ্ঠা',
    indexShort: 'সূচি',
    index: 'স্মৃতির সূচি',
    leaves: 'স্মৃতিলিপি',
    sampleOpen: '২০টি নমুনা স্মৃতি দেখুন',
    sampleEdition: 'নমুনা সংস্করণ',
    sampleCount: 'চার পাতায় ২০টি কাল্পনিক স্মৃতি',
    reservedNote: 'নতুন স্মৃতি যোগ হলে এখানে দেখা যাবে।',
    indexKicker: 'স্মরণিকার সূচিপত্র',
    entryKicker: 'স্মরণিকা গ্রন্থ',
    none: 'বইটি প্রথম স্মৃতির অপেক্ষায় আছে।',
    preview: 'লেখার পূর্বরূপ',
    author: 'আপনার নাম',
    role: 'আপনার পরিচয়',
    choose: 'বেছে নিন',
    teacher: 'শিক্ষক',
    former: 'প্রাক্তন শিক্ষার্থী',
    current: 'বর্তমান শিক্ষার্থী',
    batch: 'ব্যাচের বছর',
    classLabel: 'শ্রেণি',
    className: 'শ্রেণি {n}',
    hsc1: 'এইচএসসি ১ম বর্ষ',
    hsc2: 'এইচএসসি ২য় বর্ষ',
    memoryTitle: 'স্মৃতির শিরোনাম',
    memory: 'আপনার স্মৃতি',
    photos: 'ছবি',
    addPhotos: 'ছবি যোগ করুন',
    photoHint: 'একবারে সর্বোচ্চ পাঁচটি ছবি যোগ করুন। প্রথম ছবিটি প্রধান ছবি।',
    dropPhotos: 'অথবা এখানে ছবি টেনে আনুন',
    photoOrderHint: 'ক্রম বদলাতে হ্যান্ডেল টানুন অথবা হ্যান্ডেলে বাম ও ডান তীরের বোতাম ব্যবহার করুন।',
    reorderPhoto: 'ছবি {n}-এর ক্রম বদলান',
    photoMoved: 'ছবি {from} এখন {to} নম্বর স্থানে।',
    requiredFields: 'স্মৃতি সংরক্ষণ করতে প্রয়োজনীয় তথ্য পূরণ করুন।',
    category: 'মোমের সিলের বিভাগ',
    rose: 'গোলাপ',
    compass: 'কম্পাস',
    voiceRecording: 'ভয়েস রেকর্ডিং',
    voiceHint: 'ঐচ্ছিক। সর্বোচ্চ ৩ মিনিট রেকর্ড করুন।',
    voiceStart: 'রেকর্ড করুন',
    voiceStop: 'রেকর্ডিং থামান',
    voiceAgain: 'আবার রেকর্ড করুন',
    voiceRemove: 'রেকর্ডিং সরান',
    voiceCancel: 'মাইক্রোফোনের অনুরোধ বাতিল করুন',
    voiceRequest: 'মাইক্রোফোন ব্যবহারের অনুমতির অপেক্ষায়…',
    voiceActive: 'রেকর্ড হচ্ছে…',
    voiceFinishing: 'রেকর্ডিং প্রস্তুত হচ্ছে…',
    voiceReady: 'রেকর্ডিংটি এখন শুনতে পারবেন।',
    voiceLimit: 'তিন মিনিটের সীমায় রেকর্ডিং থেমে গেছে।',
    voiceUnavailable: 'রেকর্ড করতে মাইক্রোফোন ব্যবহারের অনুমতি দেয় এমন ব্রাউজারে বইটি খুলুন।',
    voicePermission: 'রেকর্ড করতে ব্রাউজারে মাইক্রোফোন ব্যবহারের অনুমতি দিন।',
    voiceError: 'ভয়েস রেকর্ডিং সম্পন্ন হয়নি। আবার চেষ্টা করুন।',
    quill: 'পালকের কলম',
    star: 'তারা',
    heart: 'হৃদয়',
    save: 'সিল দিয়ে সংরক্ষণ করুন',
    untitled: 'স্মৃতির শিরোনাম',
    unsigned: 'আপনার নাম',
    unwritten: 'লিখতে শুরু করলে আপনার স্মৃতি এখানে দেখা যাবে।',
    coverCount: '{n}টি স্মৃতি সংরক্ষিত',
    photoCount: '{max}টির মধ্যে {n}টি ছবি',
    characterCount: '{max}টির মধ্যে {n}টি অক্ষর',
    image: 'ছবি {n}',
    photoLabel: 'ছবি {n}',
    enlargePhoto: 'ছবি {n} বড় করে দেখুন',
    mainPhoto: 'ছবি {n} প্রধান করুন',
    removePhoto: 'ছবি {n} সরান',
    fill: 'নাম, শিরোনাম ও স্মৃতি লিখুন এবং আপনার পরিচয় বেছে নিন।',
    pickBatch: 'আপনার ব্যাচের বছর বেছে নিন।',
    pickClass: 'আপনার শ্রেণি বেছে নিন।',
    tooLong: 'স্মৃতিটি ৪০০ অক্ষরের মধ্যে রাখুন।',
    limitReached: 'স্মৃতির জন্য সর্বোচ্চ ৪০০ অক্ষর রাখা যাবে।',
    needPhoto: 'অন্তত একটি ছবি যোগ করুন।',
    pickCategory: 'মোমের সিলের একটি বিভাগ বেছে নিন।',
    processing: 'ছবি প্রস্তুত করা হচ্ছে…',
    photoError: 'এক বা একাধিক ছবি খোলা যায়নি।',
    photoLimit: 'মোট পাঁচটি পর্যন্ত ছবি যোগ করা যায়। কম ছবি বেছে নিন বা জায়গা করতে একটি ছবি সরান।',
    storageError:
      'এই ডিভাইসে স্মৃতিটি সংরক্ষণ করা যায়নি। ব্রাউজারে জায়গা খালি করুন, ছবি কমান অথবা ছোট রেকর্ডিং দিন।',
    mute: 'পাতা ওল্টানোর শব্দ বন্ধ করুন',
    unmute: 'পাতা ওল্টানোর শব্দ চালু করুন',
    closeDialog: 'বন্ধ করুন',
    folio: 'পৃষ্ঠা {n}',
    byBatch: 'ব্যাচ {n}',
    filterMemories: 'স্মৃতির সূচি ফিল্টার করুন',
    searchPlaceholder: 'শিরোনাম, নাম, ব্যাচ (যেমন ২০০৪), শ্রেণি বা শব্দ দিয়ে খুঁজুন…',
    clearSearch: 'খোঁজা মুছুন',
    allRoles: 'সকল',
    allCategories: 'সব বিষয় ও সিল',
    allPeriods: 'সব ব্যাচ ও শ্রেণি',
    decadeLabel: '{n}-এর দশকের ব্যাচ',
    sortFolio: 'ক্রম: বইয়ের পাতা',
    sortNewest: 'ক্রম: নতুন ব্যাচ',
    sortOldest: 'ক্রম: পুরোনো ব্যাচ',
    sortTitle: 'ক্রম: শিরোনাম',
    voiceOnly: 'ভয়েস রেকর্ডিং আছে',
    resetFilters: 'ফিল্টার রিসেট',
    resultsCount: '{total}টি স্মৃতির মধ্যে {shown}টি দেখাচ্ছে',
    noFilterMatch: 'আপনার খোঁজ বা ফিল্টারের সাথে কোনো স্মৃতি মেলেনি।',
    readFull: 'পড়ুন',
    readFullAria: 'সম্পূর্ণ স্মৃতি পড়ুন: {title}',
    jumpIndexPage: 'বইয়ের সূচি (I)',
    fullscreenEnter: 'পূর্ণ পর্দা',
    fullscreenExit: 'স্বাভাবিক পর্দা',
    shareEntry: 'শেয়ার / লিংক কপি',
    shareCopied: 'লিংক কপি হয়েছে!',
    attachmentsHeading: 'সংযুক্ত ডকুমেন্টসমূহ',
    featuredBadge: 'বিশেষ নির্বাচিত',
    jumpToPage: 'পৃষ্ঠায় যান',
    viewOnPage: 'বইয়ের পৃষ্ঠায় দেখুন',
  },
};

const LEGACY_SEALS: Record<string, string> = {
  rose: '❀',
  compass: '✥',
  quill: '❧',
  star: '✦',
  heart: '♥',
};

const CATEGORIES = new Map<string, { bn: string; en: string; seal: number }>(
  (
    [
      ['golden-memories', { bn: 'স্কুলের সোনালি স্মৃতি', en: 'Golden School Memories' }],
      ['personal-experience', { bn: 'ব্যক্তিগত অভিজ্ঞতা', en: 'Personal Experiences' }],
      ['teachers', { bn: 'শিক্ষকদের কথা', en: 'About Teachers' }],
      ['students', { bn: 'শিক্ষার্থীদের কথা', en: 'About Students' }],
      ['friendship', { bn: 'বন্ধুত্ব ও আড্ডার গল্প', en: 'Friendship and Conversations' }],
      ['classroom-mischief', { bn: 'ক্লাসরুম ও দুষ্টুমি', en: 'Classroom Mischief' }],
      ['funny-events', { bn: 'মজার ও অদ্ভুত ঘটনা', en: 'Funny and Unusual Events' }],
      ['farewell', { bn: 'বিদায় বেলার অনুভূতি', en: 'Farewell Reflections' }],
    ] as const
  ).map(([key, labels], index) => [key, { ...labels, seal: index + 1 }])
);

const STORAGE = {
  entries: 'souvenir-book.entries.v1',
  sound: 'souvenir-book.sound',
};
void STORAGE;

const MAX_PHOTOS = 5;
const MAX_CHARACTERS = 400;
const MAX_VOICE_SECONDS = 180;
const MIN_FOLIOS = 10;
const PAPER_SAMPLE_RATE = 24000;

type PaperGrainTexture = 'tap' | 'scratch' | 'friction';
type PaperGrain = [start: number, duration: number, amount: number, texture: PaperGrainTexture];
type PaperSoundEffect = 'turn' | 'settle' | 'quick' | 'cover';

const PAPER_SOUNDS: Record<PaperSoundEffect, { duration: number; peak: number; grains: PaperGrain[] }> = {
  turn: {
    duration: 0.62,
    peak: 0.54,
    grains: [
      [0.012, 0.075, 0.52, 'scratch'],
      [0.054, 0.17, 0.46, 'friction'],
      [0.123, 0.035, 0.3, 'scratch'],
      [0.168, 0.28, 0.67, 'friction'],
      [0.245, 0.055, 0.34, 'scratch'],
      [0.335, 0.062, 0.42, 'scratch'],
      [0.403, 0.189, 0.39, 'friction'],
      [0.493, 0.038, 0.26, 'scratch'],
    ],
  },
  settle: {
    duration: 0.16,
    peak: 0.45,
    grains: [
      [0, 0.082, 0.55, 'tap'],
      [0.006, 0.048, 0.3, 'scratch'],
      [0.04, 0.089, 0.26, 'friction'],
    ],
  },
  quick: {
    duration: 0.3,
    peak: 0.46,
    grains: [
      [0.01, 0.062, 0.38, 'scratch'],
      [0.047, 0.158, 0.57, 'friction'],
      [0.109, 0.053, 0.34, 'scratch'],
      [0.197, 0.077, 0.38, 'tap'],
    ],
  },
  cover: {
    duration: 0.83,
    peak: 0.51,
    grains: [
      [0.015, 0.105, 0.35, 'tap'],
      [0.05, 0.135, 0.33, 'friction'],
      [0.234, 0.27, 0.55, 'friction'],
      [0.416, 0.09, 0.23, 'scratch'],
      [0.52, 0.202, 0.39, 'friction'],
      [0.704, 0.101, 0.44, 'tap'],
    ],
  },
};

let vendorLoadPromise: Promise<any> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-souvenir-vendor="${src}"]`);
    if (existing?.dataset.loaded === 'true') {
      resolve();
      return;
    }
    const script = existing || document.createElement('script');
    script.src = src;
    script.async = false;
    script.dataset.souvenirVendor = src;
    script.addEventListener(
      'load',
      () => {
        script.dataset.loaded = 'true';
        resolve();
      },
      { once: true }
    );
    script.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
    if (!existing) document.head.appendChild(script);
  });
}

export async function ensureTurnJs(): Promise<any> {
  const win = window as unknown as { jQuery?: any };
  if (win.jQuery?.fn?.turn) return win.jQuery;
  if (!vendorLoadPromise) {
    vendorLoadPromise = (async () => {
      if (!win.jQuery) {
        await loadScript('/assets/souvenir/vendor/jquery.min.js');
      }
      if (!win.jQuery?.fn?.turn) {
        await loadScript('/assets/souvenir/vendor/turn.js');
      }
      if (!win.jQuery?.fn?.turn) {
        throw new Error('Turn.js failed to attach to jQuery');
      }
      return win.jQuery;
    })().catch((error) => {
      vendorLoadPromise = null;
      throw error;
    });
  }
  return vendorLoadPromise;
}

export function initSouvenirBook(
  root: HTMLElement,
  initialLanguage: BookLanguage,
  callbacks?: {
    onRequestSubmitMode?: () => void;
    onRequestReadMode?: () => void;
    onRequestSampleMode?: () => void;
    onLanguageChange?: (lang: BookLanguage) => void;
  }
): SouvenirBookController {
  const abortController = new AbortController();
  const { signal } = abortController;

  const qs = <T extends HTMLElement = HTMLElement>(id: string): T => {
    const node = root.querySelector<T>(`[data-sb-id="${id}"]`);
    if (!node) throw new Error(`Missing souvenir node: ${id}`);
    return node;
  };

  const cover = qs('cover');
  const interior = qs('interior');
  const reader = qs('reader');
  const writer = qs('writer');
  const stage = qs('reader-stage');
  const measure = qs('page-measurer');
  const form = qs<HTMLFormElement>('memory-form');
  const photoInput = qs<HTMLInputElement>('photo-input');
  const photoSlots = qs('photo-slots');
  const dialog = qs<HTMLDialogElement>('entry-dialog');
  const sampleIndex = qs<HTMLDialogElement>('sample-index-dialog');
  const pageFlipAudio = qs<HTMLAudioElement>('page-flip-audio');
  const coverOpenAudio = qs<HTMLAudioElement>('cover-open-audio');
  const saveMemory = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  const voiceButton = qs<HTMLButtonElement>('voice-record');
  const voicePreview = qs<HTMLAudioElement>('voice-preview');

  const supportsVoice =
    typeof window.MediaRecorder === 'function' && Boolean(navigator.mediaDevices?.getUserMedia);

  const fields = {
    author: form.elements.namedItem('author') as HTMLInputElement,
    role: form.elements.namedItem('role') as HTMLSelectElement,
    batch: form.elements.namedItem('batch') as HTMLSelectElement,
    classYear: form.elements.namedItem('classYear') as HTMLSelectElement,
    title: form.elements.namedItem('title') as HTMLInputElement,
    memory: form.elements.namedItem('memory') as HTMLTextAreaElement,
  };

  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const classValues = [...Array.from({ length: 10 }, (_, index) => String(index + 1)), 'hsc1', 'hsc2'];

  const IntlAny = Intl as unknown as {
    Segmenter?: new (
      locale: string,
      options: { granularity: 'grapheme' }
    ) => { segment: (input: string) => Iterable<{ segment: string }> };
  };
  const characterSegmenter =
    typeof IntlAny.Segmenter === 'function'
      ? new IntlAny.Segmenter('bn', { granularity: 'grapheme' })
      : null;

  let language: BookLanguage = initialLanguage;
  let sound = true;
  let audioCtx: AudioContext | undefined;
  let audioResume: Promise<void> | null | undefined;
  let soundRevision = 0;
  const paperBuffers = new Map<PaperSoundEffect, AudioBuffer>();
  const activePaperSounds = new Set<AudioBufferSourceNode>();
  let entries: SouvenirEntry[] = [];
  let publishedPageModels: SouvenirPageModel[] = [];
  let publishedChapters: SouvenirChapterModel[] = [];
  let publishedAssignments: SouvenirPageAssignmentMeta[] = [];
  let bookConfig: SouvenirBookPresentationConfig | null = null;
  let readerSettings: SouvenirReaderSettings = { ...DEFAULT_SOUVENIR_READER_SETTINGS };
  let zoomScale = 1;
  let visualZoom = 1;
  let panX = 0;
  let panY = 0;
  let savedScrollY = 0;
  let lastTriggerEl: HTMLElement | null = null;
  let pushedReaderHistory = false;
  let ignorePopstateOnce = false;
  let continueBannerDismissed = false;
  let progressSaveTimer: number | undefined;
  let hydratedFolios = new Set<number>();
  let pageShells: HTMLElement[] = [];
  const preloadedMedia = new Set<string>();
  const rawSubmissionsById = new Map<string, SouvenirSubmission>();
  let showSampleFallback = true;
  let activeCategoryMap = new Map(CATEGORIES);
  let photos: string[] = [];
  let photoBusy = false;
  let voiceDraft: SouvenirVoice | null = null;
  let voiceCapture: VoiceCaptureState | null = null;
  let voiceStatus = '';
  const activeAudioRevokers: Array<() => void> = [];
  let photoDrag: PhotoDragState | null = null;
  let statusKey = '';
  let mode: 'cover' | 'reader' | 'writer' = 'cover';
  let isSample = false;
  let liveFolio = 1;
  let opening = false;
  let currentFolio = 1;
  let engine: any = null;
  let pages: PageModel[] = [];
  let entryFolios = new Map<string, number>();
  let pendingFocusEntryId: string | null = null;
  let pendingOpenTrackingId: string | null = null;
  let activeDialogEntry: { entry: SouvenirEntry; initialPhoto: number } | null = null;
  let desktop = false;
  let layoutSize = '';
  let turning = false;
  let navigationTimer: number | undefined;
  let coverTimer: number | undefined;
  let destroyed = false;
  let resizeObserver: ResizeObserver | undefined;

  const indexFilter: {
    query: string;
    role: 'all' | 'former' | 'current' | 'teacher';
    category: string;
    period: string;
    voiceOnly: boolean;
    sort: 'folio' | 'newest' | 'oldest' | 'title';
  } = {
    query: '',
    role: 'all',
    category: 'all',
    period: 'all',
    voiceOnly: false,
    sort: 'folio',
  };

  const indexSearchInput = qs<HTMLInputElement>('index-search');
  const indexSearchClear = qs<HTMLButtonElement>('index-search-clear');
  const indexRolePills = qs('index-role-pills');
  const indexCategorySelect = qs<HTMLSelectElement>('index-category-select');
  const indexPeriodSelect = qs<HTMLSelectElement>('index-period-select');
  const indexSortSelect = qs<HTMLSelectElement>('index-sort-select');
  const indexVoiceToggle = qs<HTMLButtonElement>('index-voice-toggle');
  const indexResultsMeta = qs('index-results-meta');
  const indexResetBtn = qs<HTMLButtonElement>('index-reset-filters');
  const indexEmptyState = qs('index-empty-state');
  const indexJumpFolio1 = qs<HTMLButtonElement>('index-jump-folio1');

  // Local browser persistence intentionally disabled: persistent souvenir data is stored globally in Supabase.
  function mapBackendSubmissionToEntry(sub: SouvenirSubmission): SouvenirEntry {
    const atts = sub.attachments || [];
    const imageAtts = atts.filter((a) =>
      ['author_photo', 'supporting_image', 'inline_image'].includes(a.attachmentRole)
    );
    const audioAtt = atts.find((a) => a.attachmentRole === 'audio');
    const docAtts = atts
      .filter((a) => a.attachmentRole === 'document' && a.signedUrl)
      .map((a) => ({
        fileName: a.fileName,
        url: a.signedUrl as string,
        mimeType: a.mimeType,
      }));

    const roleMapped: 'former' | 'current' | 'teacher' =
      sub.contributorType === 'current_student'
        ? 'current'
        : sub.contributorType === 'current_teacher' || sub.contributorType === 'former_teacher'
          ? 'teacher'
          : 'former';

    return {
      id: sub.id,
      trackingId: sub.trackingId,
      author: sub.contributorName,
      role: roleMapped,
      batch: roleMapped === 'former' ? sub.sscBatch : '',
      classYear: roleMapped === 'current' ? sub.sscBatch : '',
      title: sub.title,
      memory: sub.contentPlain || sub.excerpt || '',
      contentHtml: sub.contentHtml,
      category: sub.categoryId,
      photos: imageAtts.map((a) => a.signedUrl || a.signedThumbnailUrl || '').filter(Boolean),
      thumbnails: imageAtts.map((a) => a.signedThumbnailUrl || a.signedUrl || '').filter(Boolean),
      photoCaptions: imageAtts.map((a) => (a.caption || '').trim()),
      photoOrientations: imageAtts.map((a) => {
        const w = Number(a.width || 0);
        const h = Number(a.height || 0);
        if (w <= 0 || h <= 0) return 'unknown' as const;
        const ratio = w / h;
        if (ratio >= 0.88 && ratio <= 1.12) return 'square' as const;
        return ratio > 1.12 ? ('landscape' as const) : ('portrait' as const);
      }),
      voice:
        audioAtt && audioAtt.signedUrl
          ? { src: audioAtt.signedUrl, duration: Number(audioAtt.audioDurationSeconds || 30) }
          : undefined,
      documents: docAtts,
      isFeatured: sub.isFeatured,
      assignedPageId: sub.assignedPageId || null,
      displayPosition: sub.displayPosition || 0,
    };
  }

  function t(key: string, values: Record<string, string | number> = {}): string {
    const raw = I18N[language][key] ?? key;
    return raw.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
  }

  function toBengaliDigits(value: string | number): string {
    return String(value).replace(/\d/g, (digit) => '০১২৩৪৫৬৭৮৯'[Number(digit)]);
  }

  function num(value: string | number): string {
    return language === 'bn' ? toBengaliDigits(value) : String(value);
  }

  function toRoman(value: number): string {
    let remaining = value;
    let label = '';
    const pairs: [number, string][] = [
      [1000, 'M'],
      [900, 'CM'],
      [500, 'D'],
      [400, 'CD'],
      [100, 'C'],
      [90, 'XC'],
      [50, 'L'],
      [40, 'XL'],
      [10, 'X'],
      [9, 'IX'],
      [5, 'V'],
      [4, 'IV'],
      [1, 'I'],
    ];
    for (const [amount, symbol] of pairs) {
      label += symbol.repeat(Math.floor(remaining / amount));
      remaining %= amount;
    }
    return label;
  }

  function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function createButton(className: string, text?: string, label?: string): HTMLButtonElement {
    const node = element('button', className, text);
    node.type = 'button';
    if (label) node.setAttribute('aria-label', label);
    return node;
  }

  function classText(value: string): string {
    return value.startsWith('hsc') ? t(value) : t('className', { n: num(value) });
  }

  function byline(entry: Pick<SouvenirEntry, 'author' | 'role' | 'batch' | 'classYear'>): string {
    let detail = '';
    if (entry.role === 'former' && entry.batch) detail = t('byBatch', { n: num(entry.batch) });
    if (entry.role === 'current' && entry.classYear && classValues.includes(entry.classYear)) {
      detail = classText(entry.classYear);
    }
    return [entry.author, detail || (entry.role === 'teacher' ? t('teacher') : '')]
      .filter(Boolean)
      .join(' · ');
  }

  function renderLanguage(): void {
    root.dataset.bookLang = language;
    root.querySelectorAll<HTMLElement>('[data-t]').forEach((node) => {
      const key = node.dataset.t;
      if (key) node.textContent = t(key);
    });
    root.querySelectorAll<HTMLElement>('[data-label]').forEach((node) => {
      const key = node.dataset.label;
      if (key) node.setAttribute('aria-label', t(key));
    });
    root.querySelectorAll<HTMLElement>('[data-language]').forEach((node) => {
      node.setAttribute('aria-pressed', String(node.dataset.language === language));
    });
    const batch = fields.batch.value;
    const classYear = fields.classYear.value;
    const years = Array.from({ length: 65 }, (_, index) => 1962 + index);
    fields.batch.replaceChildren(
      new Option(t('choose'), ''),
      ...years.map((year) => new Option(num(year), String(year)))
    );
    fields.classYear.replaceChildren(
      new Option(t('choose'), ''),
      ...classValues.map((value) => new Option(classText(value), value))
    );
    fields.batch.value = batch;
    fields.classYear.value = classYear;

    const categoryField = form.elements.namedItem('category') as RadioNodeList | null;
    const selected = categoryField?.value;
    const choices = Array.from(CATEGORIES, ([value, category]) => {
      const label = element('label', 'seal-choice');
      const input = element('input');
      Object.assign(input, {
        type: 'radio',
        name: 'category',
        value,
        required: true,
        checked: value === selected,
      });
      const stamp = element('span', 'wax-seal', num(category.seal));
      stamp.setAttribute('aria-hidden', 'true');
      label.append(input, stamp, element('span', 'seal-label', category[language]));
      return label;
    });
    qs('seal-options').replaceChildren(...choices);
    renderCounter();
    updateSoundButton();
    updateForm();
    renderVoiceControls();
    renderPhotos();
    renderStatus();
    const fullscreenBtn = root.querySelector<HTMLElement>('[data-sb-id="fullscreen-btn"]');
    if (fullscreenBtn) {
      fullscreenBtn.textContent = t(document.fullscreenElement ? 'fullscreenExit' : 'fullscreenEnter');
    }
    const continueBanner = root.querySelector<HTMLElement>('[data-sb-id="continue-reading-banner"]');
    if (continueBanner && !continueBanner.hidden && continueBanner.dataset.savedFolio) {
      const savedFolio = Number(continueBanner.dataset.savedFolio);
      const msgNode = root.querySelector<HTMLElement>('[data-sb-id="continue-reading-msg"]');
      const resumeBtn = root.querySelector<HTMLButtonElement>('[data-sb-id="continue-reading-resume"]');
      const restartBtn = root.querySelector<HTMLButtonElement>('[data-sb-id="continue-reading-restart"]');
      if (msgNode && resumeBtn && restartBtn && Number.isFinite(savedFolio) && savedFolio > 0) {
        msgNode.textContent =
          language === 'bn'
            ? `আপনি সর্বশেষ ${num(savedFolio)} নম্বর পৃষ্ঠায় ছিলেন। সেখান থেকে পড়া শুরু করবেন?`
            : `You were last on page ${savedFolio}. Continue from there?`;
        resumeBtn.textContent = language === 'bn' ? 'পড়া চালিয়ে যান' : 'Continue Reading';
        restartBtn.textContent = language === 'bn' ? 'শুরু থেকে পড়ুন' : 'Start from Beginning';
      }
    }
    if (sampleIndex.open) renderIndexFilterDialog();
    if (dialog.open && activeDialogEntry) {
      openEntry(activeDialogEntry.entry, activeDialogEntry.initialPhoto);
    }
  }

  function renderCounter(): void {
    qs('cover-entry-count').textContent = t('coverCount', { n: num(entries.length) });
  }

  function updateSoundButton(): void {
    const toggle = qs('sound');
    const label = t(sound ? 'mute' : 'unmute');
    toggle.setAttribute('aria-label', label);
    toggle.setAttribute('aria-pressed', String(sound));
    toggle.title = label;
  }

  function unlockAudio(): Promise<void> | undefined {
    if (!sound) return;
    const AudioCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    try {
      audioCtx ??= new AudioCtor();
      if (audioCtx.state !== 'running' && !audioResume) {
        audioResume = audioCtx
          .resume()
          .catch(() => undefined)
          .finally(() => {
            audioResume = null;
          });
      }
      return audioResume ?? undefined;
    } catch {
      return undefined;
    }
  }

  function addPaperGrain(
    values: Float32Array,
    start: number,
    duration: number,
    amount: number,
    texture: PaperGrainTexture
  ): void {
    const first = Math.round(start * PAPER_SAMPLE_RATE);
    const length = Math.min(values.length - first, Math.round(duration * PAPER_SAMPLE_RATE));
    const attack = Math.min(length / 4, PAPER_SAMPLE_RATE * 0.004);
    let bass = 0;
    let body = 0;
    let air = 0;
    for (let index = 0; index < length; index++) {
      const noise = 2 * Math.random() - 1;
      bass += 0.04 * (noise - bass);
      body += 0.27 * (noise - body);
      air += 0.73 * (noise - air);
      const paper = body - bass;
      const edges = air - body;
      const progress = index / length;
      const swell =
        texture === 'friction'
          ? Math.sin(Math.PI * progress) ** 1.25
          : Math.min(1, index / attack) * (1 - progress) ** 3;
      const colour =
        texture === 'tap'
          ? 2.6 * bass + 0.5 * paper
          : texture === 'scratch'
            ? 0.37 * paper + 0.85 * edges
            : 0.89 * paper + 0.42 * edges;
      values[first + index] += amount * swell * colour;
    }
  }

  function paperBuffer(effect: PaperSoundEffect): AudioBuffer {
    const cached = paperBuffers.get(effect);
    if (cached) return cached;
    const { duration, peak, grains } = PAPER_SOUNDS[effect];
    const buffer = audioCtx!.createBuffer(1, Math.round(PAPER_SAMPLE_RATE * duration), PAPER_SAMPLE_RATE);
    const values = buffer.getChannelData(0);
    for (const grain of grains) addPaperGrain(values, ...grain);
    const loudest = values.reduce((maximum, value) => Math.max(maximum, Math.abs(value)), 0);
    if (loudest > 0) {
      const gain = peak / loudest;
      for (let index = 0; index < values.length; index++) values[index] *= gain;
    }
    paperBuffers.set(effect, buffer);
    return buffer;
  }

  function startPaperSound(effect: PaperSoundEffect, direction: number): void {
    if (!audioCtx || audioCtx.state === 'closed') return;
    const source = audioCtx.createBufferSource();
    const volume = audioCtx.createGain();
    source.buffer = paperBuffer(effect);
    source.playbackRate.value = 0.96 + Math.random() * 0.08;
    volume.gain.value = 0.4 + Math.random() * 0.04;
    source.connect(volume);
    if (direction && audioCtx.createStereoPanner) {
      const pan = audioCtx.createStereoPanner();
      const start = direction * (effect === 'settle' ? -0.15 : 0.19);
      pan.pan.setValueAtTime(start, audioCtx.currentTime);
      pan.pan.linearRampToValueAtTime(-direction * 0.15, audioCtx.currentTime + PAPER_SOUNDS[effect].duration);
      volume.connect(pan).connect(audioCtx.destination);
    } else {
      volume.connect(audioCtx.destination);
    }
    activePaperSounds.add(source);
    source.onended = () => activePaperSounds.delete(source);
    source.start();
  }

  function playPaperSound(effect: PaperSoundEffect, direction = 0): void {
    if (!sound || destroyed) return;
    const resume = unlockAudio();
    if (audioCtx?.state === 'running') {
      startPaperSound(effect, direction);
    } else if (resume) {
      const revision = soundRevision;
      const requestedAt = performance.now();
      resume.then(() => {
        if (
          !destroyed &&
          sound &&
          audioCtx?.state === 'running' &&
          revision === soundRevision &&
          performance.now() - requestedAt < 300
        ) {
          startPaperSound(effect, direction);
        }
      });
    }
  }

  function stopPaperSounds(): void {
    soundRevision++;
    for (const recording of [pageFlipAudio, coverOpenAudio]) {
      recording.pause();
      recording.currentTime = 0;
    }
    for (const source of activePaperSounds) {
      try {
        source.stop();
      } catch {
        /* Already stopped. */
      }
    }
    activePaperSounds.clear();
  }

  function playBookRecording(
    recording: HTMLAudioElement,
    options: { offset?: number; rate: number; fallback: PaperSoundEffect; direction?: number }
  ): void {
    if (!sound || destroyed) return;
    const { offset = 0, rate, fallback, direction = 0 } = options;
    unlockAudio();
    stopPaperSounds();
    const revision = soundRevision;
    recording.currentTime = offset;
    recording.playbackRate = rate;
    recording.play().catch((error) => {
      if (!destroyed && sound && revision === soundRevision && error?.name !== 'AbortError') {
        playPaperSound(fallback, direction);
      }
    });
  }

  function renderStatus(): void {
    qs('form-status').textContent = statusKey ? t(statusKey) : '';
  }

  function setStatus(key: string): void {
    statusKey = key;
    renderStatus();
  }

  function memoryCharacters(value: string): string[] {
    if (!characterSegmenter) return Array.from(value);
    return Array.from(characterSegmenter.segment(value), (part) => part.segment);
  }

  function constrainMemory(): boolean {
    const characters = memoryCharacters(fields.memory.value);
    if (characters.length <= MAX_CHARACTERS) return false;
    const end = characters.slice(0, MAX_CHARACTERS).join('').length;
    fields.memory.setRangeText('', end, fields.memory.value.length, 'preserve');
    return true;
  }

  function fitMemoryInsertion(event: Event, incoming?: string): void {
    if (!event.cancelable || !incoming) return;
    const memory = fields.memory;
    const { value } = memory;
    const selectionStart = memory.selectionStart ?? value.length;
    const selectionEnd = memory.selectionEnd ?? value.length;
    const before = value.slice(0, selectionStart);
    const after = value.slice(selectionEnd);
    if (memoryCharacters(before + incoming + after).length <= MAX_CHARACTERS) return;
    event.preventDefault();
    const room = Math.max(0, MAX_CHARACTERS - memoryCharacters(before + after).length);
    const allowed = memoryCharacters(incoming).slice(0, room);
    while (allowed.length && memoryCharacters(before + allowed.join('') + after).length > MAX_CHARACTERS) {
      allowed.pop();
    }
    if (allowed.length) memory.setRangeText(allowed.join(''), selectionStart, selectionEnd, 'end');
    if (!photoBusy) setStatus('limitReached');
    updateForm();
  }

  function categoryStamp(value?: string): HTMLElement | null {
    const retiredCategory =
      value === 'favorite-teachers' ? { bn: 'প্রিয় শিক্ষকদের কথা', en: 'Favorite Teachers', seal: 0 } : null;
    const category = (value ? CATEGORIES.get(value) : null) || retiredCategory;
    if (!category) return null;
    const stamp = element('span', 'wax-seal preview-seal', category.seal ? num(category.seal) : '✦');
    stamp.setAttribute('aria-hidden', 'true');
    const label = element('div', 'category-stamp');
    label.append(stamp, element('span', '', category[language]));
    return label;
  }

  // Override category lookup cleanly inside openEntry/tags using activeCategoryMap
  function lookupCategory(value?: string) {
    if (!value) return null;
    return activeCategoryMap.get(value) || CATEGORIES.get(value) || null;
  }

  function renderPreview(): void {
    const preview = qs('inscription-preview');
    const values = {
      author: fields.author.value.trim(),
      role: fields.role.value.trim() as 'teacher' | 'former' | 'current',
      batch: fields.batch.value.trim(),
      classYear: fields.classYear.value.trim(),
      title: fields.title.value.trim(),
      memory: fields.memory.value.trim(),
    };
    preview.replaceChildren(
      element('h3', 'preview-title', values.title || t('untitled')),
      element('p', 'preview-byline', byline(values) || t('unsigned'))
    );
    if (photos[0]) {
      const image = element('img', 'preview-image');
      image.src = photos[0];
      image.alt = t('photoLabel', { n: num(1) });
      preview.append(image);
    }
    preview.append(element('p', 'preview-memory', values.memory || t('unwritten')));
    const categoryField = form.elements.namedItem('category') as RadioNodeList | null;
    const category = categoryStamp(categoryField?.value);
    if (category) preview.append(category);
  }

  function updateForm(): void {
    const former = fields.role.value === 'former';
    const current = fields.role.value === 'current';
    qs('batch-field').hidden = !former;
    qs('class-field').hidden = !current;
    fields.batch.required = former;
    fields.classYear.required = current;
    fields.batch.disabled = !former;
    fields.classYear.disabled = !current;
    const count = memoryCharacters(fields.memory.value).length;
    const countNode = qs('character-count');
    countNode.textContent = t('characterCount', { n: num(count), max: num(MAX_CHARACTERS) });
    countNode.classList.toggle('over-limit', count > MAX_CHARACTERS);
    renderPreview();
  }

  function updateSaveButton(): void {
    saveMemory.disabled = photoBusy || Boolean(voiceCapture);
  }

  function isVoiceRecording(voice?: SouvenirVoice | null): voice is SouvenirVoice {
    return Boolean(
      voice &&
        Number.isFinite(voice.duration) &&
        voice.duration > 0 &&
        typeof voice.src === 'string' &&
        (voice.src.startsWith('https://') ||
          voice.src.startsWith('blob:') ||
          /^data:audio\/(?:webm|ogg|mp4|aac|mpeg|wav|opus|x-m4a);base64,[a-z0-9+/=]+$/i.test(voice.src))
    );
  }

  function updateVoiceTimer(): void {
    const timestamp = (seconds: number) =>
      `${num(Math.floor(seconds / 60))}:${num(String(seconds % 60).padStart(2, '0'))}`;
    const elapsed =
      voiceCapture?.phase === 'recording' && voiceCapture.startedAt !== undefined
        ? (performance.now() - voiceCapture.startedAt) / 1000
        : (voiceCapture?.elapsed ?? voiceDraft?.duration ?? 0);
    const seconds = Math.min(MAX_VOICE_SECONDS, Math.floor(elapsed));
    qs('voice-timer').textContent = `${timestamp(seconds)} / ${timestamp(MAX_VOICE_SECONDS)}`;
  }

  function renderVoiceControls(): void {
    const phase = voiceCapture?.phase;
    const isRecording = phase === 'recording';
    const showPlayer = Boolean(voiceDraft && !phase);
    let label = voiceDraft ? 'voiceAgain' : 'voiceStart';
    if (isRecording) label = 'voiceStop';
    if (phase === 'requesting') label = 'voiceCancel';
    voiceButton.textContent = t(label);
    voiceButton.disabled = !supportsVoice || phase === 'finishing';
    voiceButton.setAttribute('aria-pressed', String(isRecording));
    qs('voice-remove').hidden = !showPlayer;
    if (showPlayer && voiceDraft && voicePreview.getAttribute('src') !== voiceDraft.src) {
      voicePreview.src = voiceDraft.src;
    }
    if (!showPlayer && !voicePreview.hidden) voicePreview.pause();
    if (!voiceDraft) voicePreview.removeAttribute('src');
    voicePreview.hidden = !showPlayer;
    const status = supportsVoice ? voiceStatus : 'voiceUnavailable';
    qs('voice-status').textContent = status ? t(status) : '';
    updateSaveButton();
    updateVoiceTimer();
  }

  function releaseMicrophone(capture: VoiceCaptureState): void {
    window.clearInterval(capture.ticker);
    window.clearTimeout(capture.deadline);
    capture.stream?.getTracks().forEach((track) => track.stop());
  }

  function endVoiceCapture(capture: VoiceCaptureState, status: string): void {
    if (voiceCapture !== capture) return;
    voiceCapture = null;
    voiceStatus = status;
    releaseMicrophone(capture);
    if (!destroyed) renderVoiceControls();
  }

  function voiceDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const fileReader = new FileReader();
      fileReader.addEventListener('load', () => resolve(String(fileReader.result || '')), { once: true });
      fileReader.addEventListener('error', () => reject(fileReader.error), { once: true });
      fileReader.readAsDataURL(blob);
    });
  }

  async function finishVoiceRecording(capture: VoiceCaptureState): Promise<void> {
    if (voiceCapture !== capture) return;
    if (capture.phase === 'recording' && capture.startedAt !== undefined) {
      capture.elapsed = Math.max(0.001, (performance.now() - capture.startedAt) / 1000);
      capture.phase = 'finishing';
      voiceStatus = 'voiceFinishing';
      renderVoiceControls();
    }
    releaseMicrophone(capture);
    capture.stream = null;
    try {
      const type = (capture.chunks[0]?.type || capture.recorder?.mimeType || 'audio/webm')
        .split(';')[0]
        .replace(/^video\//, 'audio/');
      const blob = new Blob(capture.chunks, { type });
      if (!blob.size) throw new Error('Empty voice recording');
      const voice: SouvenirVoice = {
        src: await voiceDataUrl(blob),
        duration: Math.min(capture.elapsed || 1, MAX_VOICE_SECONDS),
      };
      if (voiceCapture !== capture) return;
      if (!isVoiceRecording(voice)) throw new Error('Unsupported voice format');
      voiceDraft = voice;
      endVoiceCapture(capture, capture.limit ? 'voiceLimit' : 'voiceReady');
    } catch {
      endVoiceCapture(capture, 'voiceError');
    }
  }

  function stopVoiceRecording(atLimit = false): void {
    const capture = voiceCapture;
    if (!capture || capture.phase === 'finishing') return;
    if (capture.phase === 'requesting') {
      endVoiceCapture(capture, '');
      return;
    }
    const elapsed = capture.startedAt !== undefined ? (performance.now() - capture.startedAt) / 1000 : 0;
    capture.limit = atLimit || elapsed >= MAX_VOICE_SECONDS;
    capture.elapsed = capture.limit ? MAX_VOICE_SECONDS : Math.max(0.001, elapsed);
    capture.phase = 'finishing';
    voiceStatus = 'voiceFinishing';
    window.clearInterval(capture.ticker);
    window.clearTimeout(capture.deadline);
    renderVoiceControls();
    try {
      if (capture.recorder && capture.recorder.state !== 'inactive') capture.recorder.stop();
    } catch {
      endVoiceCapture(capture, 'voiceError');
    }
  }

  async function startVoiceRecording(): Promise<void> {
    if (!supportsVoice || voiceCapture || mode !== 'writer') return;
    const capture: VoiceCaptureState = { phase: 'requesting', chunks: [] };
    voiceCapture = capture;
    voiceStatus = 'voiceRequest';
    renderVoiceControls();
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
      } catch (constraintErr: any) {
        if (['OverconstrainedError', 'ConstraintNotSatisfiedError', 'TypeError'].includes(constraintErr?.name)) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw constraintErr;
        }
      }
      capture.stream = stream;
      if (voiceCapture !== capture || destroyed) {
        releaseMicrophone(capture);
        return;
      }

      const formats = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/ogg',
        'audio/mp4',
        'audio/aac',
      ];
      const mimeType = formats.find((type) => MediaRecorder.isTypeSupported?.(type));
      const options: MediaRecorderOptions = { audioBitsPerSecond: 24000 };
      if (mimeType) options.mimeType = mimeType;
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, options);
      } catch {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      }
      capture.recorder = recorder;
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size) capture.chunks.push(event.data);
      });
      recorder.addEventListener('stop', () => finishVoiceRecording(capture), { once: true });
      recorder.addEventListener('error', () => endVoiceCapture(capture, 'voiceError'), { once: true });
      capture.startedAt = performance.now();
      recorder.start(250);
      capture.phase = 'recording';
      capture.ticker = window.setInterval(updateVoiceTimer, 250);
      capture.deadline = window.setTimeout(() => stopVoiceRecording(true), MAX_VOICE_SECONDS * 1000);
      voiceStatus = 'voiceActive';
      renderVoiceControls();
    } catch (error: any) {
      const blocked = ['NotAllowedError', 'SecurityError'].includes(error?.name);
      endVoiceCapture(capture, blocked ? 'voicePermission' : 'voiceError');
    }
  }

  function updatePhotoPicker(): void {
    const remaining = MAX_PHOTOS - photos.length;
    photoInput.disabled = photoBusy || remaining <= 0;
    photoInput.multiple = remaining > 1;
  }

  function renderPhotos(): void {
    endPhotoDrag();
    updatePhotoPicker();
    photoSlots.replaceChildren();
    for (let index = 0; index < MAX_PHOTOS; index++) {
      const slot = element('div', 'photo-slot');
      slot.dataset.slot = String(index);
      const values = { n: num(index + 1) };
      const label = t('image', values);
      if (photos[index]) {
        const promote = createButton(
          'slot-photo' + (index === 0 ? ' is-main' : ''),
          '',
          t('mainPhoto', values)
        );
        promote.setAttribute('aria-pressed', String(index === 0));
        promote.dataset.promote = String(index);
        const image = element('img');
        image.src = photos[index];
        image.alt = '';
        promote.append(image, element('span', '', label));
        const remove = createButton('slot-remove', '×', t('removePhoto', values));
        remove.dataset.remove = String(index);
        const grip = createButton('slot-grip', '⠿', t('reorderPhoto', values));
        grip.dataset.dragPhoto = String(index);
        grip.disabled = photos.length < 2;
        grip.setAttribute('aria-describedby', 'souvenir-photo-order-hint');
        grip.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
        slot.append(promote, grip, remove);
      } else {
        slot.append(element('span', 'slot-empty', label));
      }
      photoSlots.append(slot);
    }
    qs('photo-count').textContent = t('photoCount', { n: num(photos.length), max: num(MAX_PHOTOS) });
    qs('photo-order-hint').hidden = photos.length < 2;
  }

  function movePhoto(from: number, to: number): boolean {
    if (from === to || from < 0 || from >= photos.length || to < 0 || to >= photos.length) return false;
    const [photo] = photos.splice(from, 1);
    photos.splice(to, 0, photo);
    renderPhotos();
    renderPreview();
    qs('photo-order-status').textContent = t('photoMoved', { from: num(from + 1), to: num(to + 1) });
    return true;
  }

  function photoDropSlot(x: number, y: number): HTMLElement | null {
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>('.photo-slot');
    if (target?.parentElement === photoSlots) return target;
    const bounds = photoSlots.getBoundingClientRect();
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    return Array.from(photoSlots.children).reduce<HTMLElement | null>((nearest, node) => {
      const slot = node as HTMLElement;
      const distance = (el: HTMLElement) => {
        const { left, width } = el.getBoundingClientRect();
        return Math.abs(x - left - width / 2);
      };
      return !nearest || distance(slot) < distance(nearest) ? slot : nearest;
    }, null);
  }

  function endPhotoDrag(): void {
    if (!photoDrag) return;
    const { grip, pointerId, source, target, ghost } = photoDrag;
    photoDrag = null;
    source.classList.remove('is-dragging');
    target?.classList.remove('is-drop-target');
    ghost?.remove();
    if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId);
  }

  function initPhotoSorting(): void {
    photoSlots.addEventListener(
      'pointerdown',
      (event) => {
        const grip = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-drag-photo]');
        if (!grip || grip.disabled || !event.isPrimary || event.button !== 0) return;
        const from = Number(grip.dataset.dragPhoto);
        photoDrag = {
          grip,
          from,
          source: grip.parentElement as HTMLElement,
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
        };
        grip.setPointerCapture(event.pointerId);
      },
      { signal }
    );
    photoSlots.addEventListener(
      'pointermove',
      (event) => {
        if (photoDrag?.pointerId !== event.pointerId) return;
        if (!photoDrag.ghost) {
          if (Math.hypot(event.clientX - photoDrag.x, event.clientY - photoDrag.y) < 5) return;
          const ghost = element('img', 'photo-drag-ghost');
          ghost.src = photos[photoDrag.from];
          ghost.alt = '';
          ghost.setAttribute('aria-hidden', 'true');
          root.append(ghost);
          photoDrag.ghost = ghost;
          photoDrag.source.classList.add('is-dragging');
        }
        photoDrag.ghost.style.left = `${event.clientX}px`;
        photoDrag.ghost.style.top = `${event.clientY}px`;
        const target = photoDropSlot(event.clientX, event.clientY);
        if (target === photoDrag.target) return;
        photoDrag.target?.classList.remove('is-drop-target');
        target?.classList.add('is-drop-target');
        photoDrag.target = target;
      },
      { signal }
    );
    photoSlots.addEventListener(
      'pointerup',
      (event) => {
        if (photoDrag?.pointerId !== event.pointerId) return;
        const { from, ghost } = photoDrag;
        const slot = ghost ? photoDropSlot(event.clientX, event.clientY) : null;
        const to = slot ? Math.min(Number(slot.dataset.slot), photos.length - 1) : from;
        endPhotoDrag();
        if (movePhoto(from, to)) {
          photoSlots.querySelector<HTMLElement>(`[data-drag-photo="${to}"]`)?.focus();
        }
      },
      { signal }
    );
    const cancelDrag = (event: PointerEvent) => {
      if (photoDrag?.pointerId === event.pointerId) endPhotoDrag();
    };
    photoSlots.addEventListener('pointercancel', cancelDrag, { signal });
    photoSlots.addEventListener('lostpointercapture', cancelDrag, { signal });
    photoSlots.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && photoDrag) {
          event.preventDefault();
          endPhotoDrag();
          return;
        }
        const grip = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-drag-photo]');
        if (!grip || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const from = Number(grip.dataset.dragPhoto);
        const to = from + (event.key === 'ArrowLeft' ? -1 : 1);
        if (movePhoto(from, to)) {
          photoSlots.querySelector<HTMLElement>(`[data-drag-photo="${to}"]`)?.focus();
        }
      },
      { signal }
    );
  }

  function compressPhoto(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      if (!file.type.startsWith('image/')) {
        reject(new Error('Invalid image'));
        return;
      }
      const source = URL.createObjectURL(file);
      const image = new Image();
      image.onerror = () => {
        URL.revokeObjectURL(source);
        reject(new Error('Unreadable image'));
      };
      image.onload = () => {
        try {
          const ratio = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
          canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
          const context = canvas.getContext('2d')!;
          context.fillStyle = '#fff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.82));
        } catch (error) {
          reject(error);
        } finally {
          URL.revokeObjectURL(source);
        }
      };
      image.src = source;
    });
  }

  async function addPhotos(files: File[]): Promise<void> {
    if (!files.length || photoBusy) return;
    if (files.length > MAX_PHOTOS - photos.length) {
      setStatus('photoLimit');
      return;
    }
    photoBusy = true;
    updatePhotoPicker();
    updateSaveButton();
    setStatus('processing');
    try {
      const results = await Promise.allSettled(files.map(compressPhoto));
      for (const result of results) {
        if (result.status === 'fulfilled') photos.push(result.value);
      }
      setStatus(results.some((result) => result.status === 'rejected') ? 'photoError' : '');
      renderPhotos();
      renderPreview();
    } finally {
      photoBusy = false;
      updatePhotoPicker();
      updateSaveButton();
    }
  }

  function saveEntry(event: SubmitEvent): void {
    event.preventDefault();
    if (photoBusy || voiceCapture) return;
    const data = {
      author: fields.author.value.trim(),
      role: fields.role.value.trim() as 'teacher' | 'former' | 'current',
      batch: fields.batch.value.trim(),
      classYear: fields.classYear.value.trim(),
      title: fields.title.value.trim(),
      memory: fields.memory.value.trim(),
    };
    if (!data.author || !data.title || !data.memory || !['teacher', 'former', 'current'].includes(data.role)) {
      setStatus('fill');
      Object.values(fields)
        .find((field) => field.required && !field.value.trim())
        ?.focus();
      return;
    }
    if (data.role === 'former' && !data.batch) {
      setStatus('pickBatch');
      fields.batch.focus();
      return;
    }
    if (data.role === 'current' && !data.classYear) {
      setStatus('pickClass');
      fields.classYear.focus();
      return;
    }
    if (memoryCharacters(fields.memory.value).length > MAX_CHARACTERS) {
      setStatus('tooLong');
      fields.memory.focus();
      return;
    }
    if (!photos.length) {
      setStatus('needPhoto');
      photoInput.focus();
      return;
    }
    const category = (form.elements.namedItem('category') as RadioNodeList | null)?.value;
    if (!category || !CATEGORIES.has(category)) {
      setStatus('pickCategory');
      qs('seal-options').querySelector<HTMLElement>('input')?.focus();
      return;
    }
    const entry: SouvenirEntry = {
      ...data,
      batch: data.role === 'former' ? data.batch : '',
      classYear: data.role === 'current' ? data.classYear : '',
      id: globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2),
      category,
      photos: [...photos],
    };
    if (voiceDraft) entry.voice = voiceDraft;
    const updated = [...entries, entry];
    entries = updated;
    photos = [];
    voiceDraft = null;
    voiceStatus = '';
    form.reset();
    setStatus('');
    renderCounter();
    updateForm();
    renderVoiceControls();
    renderPhotos();
    showMode('reader');
    navigateTo(entryFolios.get(entry.id));
    qs('reader-tab').focus();
  }

  function gallery(entry: SouvenirEntry, full = false, initialPhoto = 0): HTMLElement {
    const wrapper = element('div', full ? 'dialog-gallery' : 'card-gallery');
    if (!entry.photos.length) {
      if (!full) wrapper.append(element('span', 'sample-photo-placeholder', '❧'));
      return wrapper;
    }
    const image = element('img', full ? 'dialog-image' : 'card-photo');
    image.loading = full ? 'eager' : 'lazy';
    image.decoding = 'async';
    let selected = initialPhoto;
    const enlarge = full ? null : createButton('card-photo-button', '');
    if (enlarge) {
      enlarge.setAttribute('aria-haspopup', 'dialog');
      enlarge.addEventListener('click', () => openEntry(entry, selected));
      enlarge.append(image);
    }
    wrapper.append(enlarge || image);

    function showPhoto(index: number): void {
      selected = index;
      const values = { n: num(index + 1) };
      image.src = entry.photos[index];
      image.alt = t('photoLabel', values);
      enlarge?.setAttribute('aria-label', t('enlargePhoto', values));
    }

    showPhoto(selected);
    if (entry.photos.length > 1) {
      const tabs = element('div', 'image-tabs');
      entry.photos.forEach((_, index) => {
        const control = createButton('', t('image', { n: num(index + 1) }));
        control.setAttribute('aria-pressed', String(index === selected));
        control.addEventListener('click', () => {
          showPhoto(index);
          Array.from(tabs.children).forEach((tab) => tab.setAttribute('aria-pressed', String(tab === control)));
        });
        tabs.append(control);
      });
      wrapper.append(tabs);
    }
    return wrapper;
  }

  function openEntry(entry: SouvenirEntry, initialPhoto = 0): void {
    activeDialogEntry = { entry, initialPhoto };
    const article = qs('entry-full');
    const title = element('h2', '', entry.title);
    title.id = 'souvenir-detail-title';

    const bylineRow = element('div', 'entry-meta-bar');
    const bylineEl = element('p', 'preview-byline', byline(entry));
    bylineRow.append(bylineEl);
    if (entry.isFeatured) {
      bylineRow.append(element('span', 'entry-featured-pill', `★ ${t('featuredBadge')}`));
    }
    if (entry.trackingId) {
      if (typeof window !== 'undefined') {
        const targetSearch = `?read=${encodeURIComponent(entry.trackingId)}`;
        if (window.location.search !== targetSearch) {
          window.history.replaceState({}, '', `${window.location.pathname}${targetSearch}`);
        }
      }

      const assignedPage = entry.assignedPageId
        ? publishedPageModels.find((p) => p.id === entry.assignedPageId)
        : undefined;
      if (assignedPage) {
        const pageTitle = language === 'bn' ? assignedPage.titleBn : assignedPage.titleEn;
        bylineRow.append(
          element(
            'span',
            'entry-page-pill',
            `📖 ${t('folio', { n: num(assignedPage.pageNumber) })}${pageTitle ? ` — ${pageTitle}` : ''}`
          )
        );
      }

      const viewPageBtn = createButton('button parchment-button entry-share-btn', `📖 ${t('viewOnPage')}`);
      viewPageBtn.addEventListener('click', () => {
        openEntryPageInBook(entry);
        if (dialog.open) dialog.close();
      });
      bylineRow.append(viewPageBtn);

      const shareBtn = createButton('button parchment-button entry-share-btn', `↗ ${t('shareEntry')}`);
      shareBtn.addEventListener('click', async () => {
        const shareUrl = `${window.location.origin}/souvenir?read=${encodeURIComponent(entry.trackingId!)}`;
        let copied = false;
        if (navigator.clipboard?.writeText) {
          try {
            await navigator.clipboard.writeText(shareUrl);
            copied = true;
          } catch {
            copied = false;
          }
        }
        if (!copied) {
          const ta = document.createElement('textarea');
          ta.value = shareUrl;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          try {
            copied = document.execCommand('copy');
          } catch {
            copied = false;
          }
          ta.remove();
        }
        if (copied) {
          shareBtn.textContent = `✓ ${t('shareCopied')}`;
          setTimeout(() => {
            shareBtn.textContent = `↗ ${t('shareEntry')}`;
          }, 2200);
        }
        if (
          typeof navigator.share === 'function' &&
          window.matchMedia?.('(pointer: coarse)').matches
        ) {
          navigator.share({ title: entry.title, url: shareUrl }).catch(() => undefined);
        }
      });
      bylineRow.append(shareBtn);
    }

    const bodyNode = element('div', 'full-memory souvenir-rich-html');
    if (entry.contentHtml) {
      bodyNode.innerHTML = normalizeSouvenirBodyHtml(entry.contentHtml) || sanitizeSouvenirHtml(entry.contentHtml);
    } else {
      bodyNode.textContent = entry.memory;
    }

    article.replaceChildren(title, bylineRow, gallery(entry, true, initialPhoto), bodyNode);
    if (entry.voice && entry.voice.src && (entry.voice.src.startsWith('http') || isVoiceRecording(entry.voice))) {
      const section = element('div', 'entry-voice');
      const label = element('h3', '', t('voiceRecording'));
      const player = element('audio', 'voice-player');
      player.controls = true;
      player.preload = 'metadata';
      player.setAttribute('aria-label', t('voiceRecording'));
      if (entry.voice.src.startsWith('http')) {
        void resolvePlayableAudioUrl(entry.voice.src).then(({ url, revoke }) => {
          if (destroyed) {
            revoke();
            return;
          }
          activeAudioRevokers.push(revoke);
          player.src = url;
        });
      } else {
        player.src = entry.voice.src;
      }
      section.append(label, player);
      article.append(section);
    }
    if (entry.documents && entry.documents.length > 0) {
      const docWrap = element('div', 'entry-docs');
      docWrap.append(element('h3', '', t('attachmentsHeading')));
      const docList = element('div', 'entry-doc-links');
      entry.documents.forEach((doc) => {
        const a = element('a', 'button parchment-button entry-doc-link', `📄 ${doc.fileName}`);
        a.href = doc.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        docList.append(a);
      });
      docWrap.append(docList);
      article.append(docWrap);
    }
    const catObj = lookupCategory(entry.category);
    if (catObj) {
      const stamp = element('span', 'wax-seal preview-seal', catObj.seal ? num(catObj.seal) : '✦');
      stamp.setAttribute('aria-hidden', 'true');
      const label = element('div', 'category-stamp');
      label.append(stamp, element('span', '', catObj[language]));
      article.append(label);
    } else if (entry.seal && Object.prototype.hasOwnProperty.call(LEGACY_SEALS, entry.seal)) {
      const stamp = element('span', 'wax-seal preview-seal', LEGACY_SEALS[entry.seal]);
      stamp.setAttribute('aria-label', t(entry.seal));
      article.append(stamp);
    }
    dialog.setAttribute('aria-labelledby', title.id);
    if (!dialog.open) dialog.showModal();
  }

  function memoryCard(entry: SouvenirEntry, position: number): HTMLElement {
    const card = element('article', 'memory-card' + (position % 2 ? ' reverse' : ''));
    const info = element('div', 'card-info');
    const title = element('h3', 'memory-title', entry.title);
    info.append(
      title,
      element('p', 'memory-byline', byline(entry)),
      element('p', 'memory-excerpt', entry.memory)
    );
    card.append(gallery(entry), info);
    return card;
  }

  function normalizeSearchText(value: string): string {
    return value
      .replace(/[০-৯]/g, (digit) => String('০১২৩৪৫৬৭৮৯'.indexOf(digit)))
      .toLowerCase()
      .trim();
  }

  function highlightMatchNodes(text: string, query: string): Node[] {
    const cleanQuery = query.trim();
    if (!cleanQuery) return [document.createTextNode(text)];
    const tokens = Array.from(
      new Set(cleanQuery.split(/\s+/).filter((token) => token.length > 0))
    ).sort((a, b) => b.length - a.length);
    if (!tokens.length) return [document.createTextNode(text)];
    const escaped = tokens.map((token) =>
      token
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/[0-9০-৯]/g, (ch) => {
          const bn = '০১২৩৪৫৬৭৮৯';
          const d = bn.includes(ch) ? String(bn.indexOf(ch)) : ch;
          return `[${d}${bn[Number(d)]}]`;
        })
    );
    const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = text.split(regex);
    return parts
      .filter((part) => part.length > 0)
      .map((part, index) => {
        if (index % 2 === 1) {
          const mark = element('mark', 'index-highlight', part);
          return mark;
        }
        return document.createTextNode(part);
      });
  }

  function getAllIndexableEntries(): SouvenirEntry[] {
    return pages.flatMap((page) => (page.type === 'memories' ? page.items : []));
  }

  function getEntryCategoryLabel(entry: SouvenirEntry): string | null {
    const cat = lookupCategory(entry.category);
    if (cat) return cat[language];
    if (entry.category === 'favorite-teachers') {
      return language === 'bn' ? 'প্রিয় শিক্ষকদের কথা' : 'Favorite Teachers';
    }
    return null;
  }

  function entrySearchHaystack(entry: SouvenirEntry): string {
    const cat = entry.category ? CATEGORIES.get(entry.category) : null;
    const roleTerms =
      entry.role === 'former'
        ? `${I18N.en.former} ${I18N.bn.former} alumni batch ব্যাচ ${entry.batch || ''}`
        : entry.role === 'current'
          ? `${I18N.en.current} ${I18N.bn.current} class শ্রেণি ${entry.classYear || ''}`
          : `${I18N.en.teacher} ${I18N.bn.teacher}`;
    return normalizeSearchText(
      [
        entry.title,
        entry.author,
        entry.memory,
        roleTerms,
        cat?.bn || '',
        cat?.en || '',
      ].join(' ')
    );
  }

  function matchesNonRoleFilters(entry: SouvenirEntry, tokens: string[]): boolean {
    if (tokens.length) {
      const haystack = entrySearchHaystack(entry);
      if (!tokens.every((token) => haystack.includes(token))) return false;
    }
    if (indexFilter.category !== 'all' && entry.category !== indexFilter.category) return false;
    if (indexFilter.voiceOnly && !isVoiceRecording(entry.voice)) return false;
    if (indexFilter.period !== 'all') {
      const [kind, val] = indexFilter.period.split(':');
      if (kind === 'decade') {
        if (entry.role !== 'former' || !entry.batch) return false;
        const yr = Number(entry.batch);
        const start = Number(val);
        if (!Number.isFinite(yr) || yr < start || yr >= start + 10) return false;
      } else if (kind === 'batch') {
        if (entry.role !== 'former' || entry.batch !== val) return false;
      } else if (kind === 'class') {
        if (entry.role !== 'current' || entry.classYear !== val) return false;
      }
    }
    return true;
  }

  function indexRow(entry: SouvenirEntry): HTMLButtonElement {
    const row = createButton('index-row', '');
    const info = element('span');
    info.append(element('span', 'index-title', entry.title), element('span', 'index-byline', byline(entry)));
    row.append(info, element('span', 'index-page-num', toRoman(entryFolios.get(entry.id) || 1)));
    row.addEventListener('click', () => navigateTo(entryFolios.get(entry.id)));
    return row;
  }

  function filteredIndexRow(entry: SouvenirEntry, searchTokens: string[] = []): HTMLElement {
    const row = element('div', 'index-row-wrap');
    const folio = entryFolios.get(entry.id) || 1;
    const mainBtn = createButton('index-row', '');
    if (entry.photos[0]) {
      const thumb = element('img', 'index-thumb');
      thumb.src = entry.photos[0];
      thumb.alt = '';
      thumb.loading = 'lazy';
      mainBtn.append(thumb);
    } else {
      mainBtn.append(element('span', 'index-thumb index-thumb-empty', '❧'));
    }

    const info = element('span', 'index-row-info');
    const titleSpan = element('span', 'index-title');
    titleSpan.replaceChildren(...highlightMatchNodes(entry.title, indexFilter.query));

    const bylineSpan = element('span', 'index-byline');
    bylineSpan.replaceChildren(...highlightMatchNodes(byline(entry), indexFilter.query));

    const metaLine = element('span', 'index-row-tags');
    const catLabel = getEntryCategoryLabel(entry);
    if (catLabel) {
      metaLine.append(element('span', 'index-cat-badge', catLabel));
    }
    if (isVoiceRecording(entry.voice)) {
      metaLine.append(element('span', 'index-voice-badge', '♪'));
    }

    info.append(titleSpan, bylineSpan);
    if (metaLine.childElementCount > 0) info.append(metaLine);

    mainBtn.append(info, element('span', 'index-page-num', toRoman(folio)));
    mainBtn.addEventListener('click', () => {
      sampleIndex.close();
      navigateTo(folio);
    });

    const readBtn = createButton(
      'button parchment-button index-read-btn',
      t('readFull'),
      t('readFullAria', { title: entry.title })
    );
    readBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      sampleIndex.close();
      openEntry(entry);
    });

    if (searchTokens.length && indexFilter.query.trim()) {
      row.dataset.matched = 'true';
    }
    row.append(mainBtn, readBtn);
    return row;
  }

  function renderIndexFilterDialog(): void {
    const allEntries = getAllIndexableEntries();
    const cleanQuery = normalizeSearchText(indexFilter.query);
    const searchTokens = cleanQuery ? cleanQuery.split(/\s+/).filter(Boolean) : [];

    indexSearchInput.placeholder = t('searchPlaceholder');
    indexSearchInput.setAttribute('aria-label', t('filterMemories'));
    if (indexSearchInput.value !== indexFilter.query) {
      indexSearchInput.value = indexFilter.query;
    }
    indexSearchClear.hidden = !indexFilter.query;

    indexJumpFolio1.hidden = showingSampleMemories();

    // Role pills with live counts matching active search/category/period/voice filters
    const roleMatchedPool = allEntries.filter((entry) => matchesNonRoleFilters(entry, searchTokens));
    const roleDefs: { id: 'all' | 'former' | 'current' | 'teacher'; label: string; count: number }[] = [
      { id: 'all', label: t('allRoles'), count: roleMatchedPool.length },
      {
        id: 'former',
        label: t('former'),
        count: roleMatchedPool.filter((e) => e.role === 'former').length,
      },
      {
        id: 'current',
        label: t('current'),
        count: roleMatchedPool.filter((e) => e.role === 'current').length,
      },
      {
        id: 'teacher',
        label: t('teacher'),
        count: roleMatchedPool.filter((e) => e.role === 'teacher').length,
      },
    ];
    indexRolePills.replaceChildren(
      ...roleDefs.map((roleDef) => {
        const pill = createButton('index-role-pill', `${roleDef.label} (${num(roleDef.count)})`);
        pill.dataset.filterRole = roleDef.id;
        pill.setAttribute('aria-pressed', String(indexFilter.role === roleDef.id));
        return pill;
      })
    );

    // Populate Category selector from categories present (or full list)
    const presentCategories = new Set(allEntries.map((e) => e.category).filter(Boolean));
    const catOptions: HTMLOptionElement[] = [new Option(t('allCategories'), 'all')];
    for (const [key, cat] of CATEGORIES.entries()) {
      if (presentCategories.size === 0 || presentCategories.has(key) || indexFilter.category === key) {
        const count = allEntries.filter((e) => e.category === key).length;
        catOptions.push(new Option(`${num(cat.seal)}. ${cat[language]} (${num(count)})`, key));
      }
    }
    indexCategorySelect.replaceChildren(...catOptions);
    indexCategorySelect.value = catOptions.some((opt) => opt.value === indexFilter.category)
      ? indexFilter.category
      : 'all';
    indexCategorySelect.setAttribute('aria-label', t('category'));

    // Populate Batch / Decade / Class selector dynamically from entries
    const decades = new Set<number>();
    const batches = new Set<string>();
    const classes = new Set<string>();
    for (const entry of allEntries) {
      if (entry.role === 'former' && entry.batch) {
        batches.add(entry.batch);
        const yr = Number(entry.batch);
        if (Number.isFinite(yr)) decades.add(Math.floor(yr / 10) * 10);
      }
      if (entry.role === 'current' && entry.classYear) {
        classes.add(entry.classYear);
      }
    }
    const periodOptions: HTMLOptionElement[] = [new Option(t('allPeriods'), 'all')];
    Array.from(decades)
      .sort((a, b) => b - a)
      .forEach((dec) => {
        periodOptions.push(new Option(t('decadeLabel', { n: num(dec) }), `decade:${dec}`));
      });
    Array.from(batches)
      .sort((a, b) => Number(b) - Number(a))
      .forEach((yr) => {
        periodOptions.push(new Option(t('byBatch', { n: num(yr) }), `batch:${yr}`));
      });
    Array.from(classes)
      .sort((a, b) => classValues.indexOf(a) - classValues.indexOf(b))
      .forEach((cls) => {
        periodOptions.push(new Option(classText(cls), `class:${cls}`));
      });
    indexPeriodSelect.replaceChildren(...periodOptions);
    indexPeriodSelect.value = periodOptions.some((opt) => opt.value === indexFilter.period)
      ? indexFilter.period
      : 'all';
    indexPeriodSelect.setAttribute('aria-label', t('allPeriods'));

    // Sort selector
    indexSortSelect.replaceChildren(
      new Option(t('sortFolio'), 'folio'),
      new Option(t('sortNewest'), 'newest'),
      new Option(t('sortOldest'), 'oldest'),
      new Option(t('sortTitle'), 'title')
    );
    indexSortSelect.value = indexFilter.sort;
    indexSortSelect.setAttribute('aria-label', t('sortFolio'));

    // Optional voice toggle pill if any memory has voice audio
    const hasVoiceEntries = allEntries.some((entry) => isVoiceRecording(entry.voice));
    indexVoiceToggle.hidden = !hasVoiceEntries && !indexFilter.voiceOnly;
    indexVoiceToggle.textContent = `♪ ${t('voiceOnly')}`;
    indexVoiceToggle.setAttribute('aria-pressed', String(indexFilter.voiceOnly));

    // Apply role + non-role filters
    const filtered = roleMatchedPool.filter(
      (entry) => indexFilter.role === 'all' || entry.role === indexFilter.role
    );

    // Apply sorting
    const batchSortScore = (entry: SouvenirEntry): number => {
      if (entry.role === 'former' && entry.batch) return Number(entry.batch) || 0;
      if (entry.role === 'current') return 2027;
      return 0;
    };
    const sorted = [...filtered].sort((a, b) => {
      if (indexFilter.sort === 'newest') return batchSortScore(b) - batchSortScore(a);
      if (indexFilter.sort === 'oldest') {
        const aScore = batchSortScore(a) || 9999;
        const bScore = batchSortScore(b) || 9999;
        return aScore - bScore;
      }
      if (indexFilter.sort === 'title') {
        return a.title.localeCompare(b.title, language === 'bn' ? 'bn' : 'en');
      }
      return (entryFolios.get(a.id) || 1) - (entryFolios.get(b.id) || 1);
    });

    const hasActiveFilters =
      Boolean(cleanQuery) ||
      indexFilter.role !== 'all' ||
      indexFilter.category !== 'all' ||
      indexFilter.period !== 'all' ||
      indexFilter.voiceOnly ||
      indexFilter.sort !== 'folio';

    indexResetBtn.hidden = !hasActiveFilters;
    indexResultsMeta.textContent = t('resultsCount', {
      shown: num(sorted.length),
      total: num(allEntries.length),
    });

    qs('sample-index-list').replaceChildren(
      ...sorted.map((entry) => filteredIndexRow(entry, searchTokens))
    );
    indexEmptyState.hidden = sorted.length > 0;
  }

  function resetIndexFilters(): void {
    indexFilter.query = '';
    indexFilter.role = 'all';
    indexFilter.category = 'all';
    indexFilter.period = 'all';
    indexFilter.voiceOnly = false;
    indexFilter.sort = 'folio';
    renderIndexFilterDialog();
    indexSearchInput.focus();
  }

  function pageInner(type: 'index' | 'memories', folio: number, sampleHeading?: string) {
    const inner = element('div', 'page-inner');
    const header = element('header', 'page-heading');
    const kicker = sampleHeading ? 'leaves' : type === 'index' ? 'indexKicker' : 'entryKicker';
    const heading = sampleHeading || t(type === 'index' ? 'index' : 'leaves');
    header.append(element('p', 'section-kicker', t(kicker)), element('h2', '', heading));
    const content = element('div', 'page-content');
    const footer = element('footer', 'page-num', toRoman(folio));
    footer.setAttribute('aria-label', t('folio', { n: num(folio) }));
    inner.append(header, content, footer);
    return { inner, content };
  }

  function splitLongEntryToFit(
    entry: SouvenirEntry,
    content: HTMLElement,
    available: number,
    rowFactory: (item: SouvenirEntry, pos: number) => HTMLElement
  ): Array<{ entry: SouvenirEntry; partIndex: number; partTotal: number }> {
    const rawText = (entry.memory || '').trim();
    if (!rawText) return [{ entry, partIndex: 1, partTotal: 1 }];

    content.replaceChildren(rowFactory(entry, 0));
    if ((content.scrollHeight || 0) <= available || available <= 80) {
      return [{ entry, partIndex: 1, partTotal: 1 }];
    }

    const words = rawText.split(/\s+/).filter(Boolean);
    if (words.length <= 8) return [{ entry, partIndex: 1, partTotal: 1 }];

    const chunks: string[] = [];
    let start = 0;
    while (start < words.length) {
      let lo = 1;
      let hi = words.length - start;
      let best = 1;
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidateText = words.slice(start, start + mid).join(' ');
        const candidate: SouvenirEntry = {
          ...entry,
          // Keep photos only on part 1 so continuation pages stay clean & spacious
          photos: chunks.length === 0 ? entry.photos : [],
          memory: candidateText,
        };
        content.replaceChildren(rowFactory(candidate, 0));
        if ((content.scrollHeight || 0) <= available) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const nextChunk = words.slice(start, start + best).join(' ');
      chunks.push(nextChunk);
      start += best;
      if (chunks.length >= 20) break; // safety guard
    }

    const total = chunks.length;
    return chunks.map((text, idx) => ({
      entry: {
        ...entry,
        id: idx === 0 ? entry.id : `${entry.id}__part_${idx + 1}`,
        photos: idx === 0 ? entry.photos : [],
        memory: text,
      },
      partIndex: idx + 1,
      partTotal: total,
    }));
  }

  function measurePages(
    type: 'index' | 'memories',
    width: number,
    height: number,
    sourceEntries: SouvenirEntry[] = entries,
    heading?: string
  ): Array<{ items: SouvenirEntry[]; assignmentMap?: Map<string, SouvenirPageAssignmentMeta> }> {
    const rowFactory = type === 'index' ? indexRow : memoryCard;
    const { inner, content } = pageInner(type, 1, heading);
    if (heading) {
      inner.classList.add('sample-measure-inner');
    }
    measure.style.width = `${width}px`;
    measure.style.height = `${height}px`;
    measure.replaceChildren(inner);
    const available = Math.max(120, (content.clientHeight || height - 115) - 6);
    const groups: Array<{ items: SouvenirEntry[]; assignmentMap: Map<string, SouvenirPageAssignmentMeta> }> = [
      { items: [], assignmentMap: new Map() },
    ];

    const pushItem = (
      item: SouvenirEntry,
      partMeta?: { partIndex: number; partTotal: number }
    ) => {
      let group = groups[groups.length - 1];
      content.replaceChildren(...group.items.map((existing, i) => rowFactory(existing, i)));
      content.append(rowFactory(item, group.items.length));
      const fallbackHeight = content.childElementCount * (type === 'index' ? 45 : 74);
      if (group.items.length > 0 && (content.scrollHeight || fallbackHeight) > available) {
        group = { items: [], assignmentMap: new Map() };
        groups.push(group);
      }
      group.items.push(item);
      if (partMeta && partMeta.partTotal > 1) {
        group.assignmentMap.set(item.id, {
          pageId: '',
          submissionId: item.id,
          positionRank: group.items.length,
          partIndex: partMeta.partIndex,
          partTotal: partMeta.partTotal,
          charOffsetStart: 0,
          charOffsetEnd: null,
          isFeaturedOnPage: false,
        });
      }
    };

    for (const entry of sourceEntries) {
      if (type === 'memories') {
        // First try fitting the whole entry onto its own measurement pass; split only if taller than a single page
        const slices = splitLongEntryToFit(entry, content, available, rowFactory);
        for (const sl of slices) {
          pushItem(sl.entry, { partIndex: sl.partIndex, partTotal: sl.partTotal });
        }
      } else {
        pushItem(entry);
      }
    }

    measure.replaceChildren();
    return groups.filter((g) => g.items.length > 0);
  }

  function resolveDisplayedBodyText(entry: SouvenirEntry, meta?: SouvenirPageAssignmentMeta): string {
    const raw = (entry.memory || '').replace(/[ \t]+/gu, ' ').trim();
    if (!meta || (meta.partTotal <= 1 && (meta.charOffsetStart || 0) === 0 && !meta.charOffsetEnd)) {
      return raw;
    }
    return extractTextSlice(raw, meta.charOffsetStart || 0, meta.charOffsetEnd ?? undefined);
  }

  function renderEditorialPhotos(
    entry: SouvenirEntry,
    template: SouvenirPageTemplate,
    pageMeta?: SouvenirPageLayoutMetadata
  ): HTMLElement | null {
    if (!entry.photos.length) return null;
    const showCaptions = pageMeta?.showCaptions !== false;
    const placement = pageMeta?.imagePlacement || 'auto';
    const size = pageMeta?.imageSize || 'medium';

    // Show ALL approved photos inline as a true magazine gallery (no hidden photo tabs needed!)
    const isMulti = entry.photos.length > 1;
    const wrapper = element(
      'div',
      `mag-photo-block ${isMulti ? `mag-photo-grid count-${Math.min(entry.photos.length, 4)}` : 'mag-photo-single'} place-${placement} size-${size}`
    );

    if (template === 'then_and_now' && entry.photos.length >= 2) {
      const splitWrap = element('div', 'tpl-then-now-photos');
      entry.photos.slice(0, 2).forEach((photoUrl, idx) => {
        const fig = element('figure', idx === 0 ? 'tpl-frame-then' : 'tpl-frame-now');
        const btn = createButton('card-photo-button mag-tn-btn', '');
        const img = element('img', 'tpl-tn-img card-photo');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.src = entry.thumbnails?.[idx] || photoUrl;
        img.alt = entry.photoCaptions?.[idx] || entry.title;
        btn.setAttribute('aria-label', t('enlargePhoto', { n: num(idx + 1) }));
        btn.addEventListener('click', () => openEntry(entry, idx));
        btn.append(img);
        const capText =
          (showCaptions && entry.photoCaptions?.[idx]) ||
          (idx === 0
            ? language === 'bn'
              ? 'তখন • অতীত স্মৃতি'
              : 'THEN • ARCHIVE'
            : language === 'bn'
              ? 'এখন • বর্তমান'
              : 'NOW • REUNION');
        fig.append(btn, element('figcaption', 'mag-photo-caption', capText));
        splitWrap.append(fig);
      });
      if (entry.photos.length > 2) {
        const extraGrid = element('div', 'mag-photo-grid count-2');
        entry.photos.slice(2).forEach((photoUrl, extraIdx) => {
          const idx = extraIdx + 2;
          const orient = entry.photoOrientations?.[idx] || 'unknown';
          const fig = element('figure', `mag-figure orient-${orient}`);
          const btn = createButton('card-photo-button', '');
          const img = element('img', 'card-photo');
          img.loading = 'lazy';
          img.decoding = 'async';
          img.src = entry.thumbnails?.[idx] || photoUrl;
          img.alt = entry.photoCaptions?.[idx] || t('photoLabel', { n: num(idx + 1) });
          btn.addEventListener('click', () => openEntry(entry, idx));
          btn.append(img);
          fig.append(btn);
          const cap = pageMeta?.imageCaptions?.[photoUrl] || entry.photoCaptions?.[idx];
          if (showCaptions && cap) {
            fig.append(element('figcaption', 'mag-photo-caption', cap));
          }
          extraGrid.append(fig);
        });
        wrapper.append(splitWrap, extraGrid);
        return wrapper;
      }
      wrapper.append(splitWrap);
      return wrapper;
    }

    entry.photos.forEach((photoUrl, idx) => {
      const orient = entry.photoOrientations?.[idx] || 'unknown';
      const fig = element('figure', `mag-figure orient-${orient}`);
      const btn = createButton('card-photo-button', '');
      btn.setAttribute('aria-haspopup', 'dialog');
      btn.setAttribute('aria-label', t('enlargePhoto', { n: num(idx + 1) }));
      const img = element('img', 'card-photo');
      img.loading = 'lazy';
      img.decoding = 'async';
      img.src = entry.thumbnails?.[idx] || photoUrl;
      img.alt = entry.photoCaptions?.[idx] || t('photoLabel', { n: num(idx + 1) });
      btn.addEventListener('click', () => openEntry(entry, idx));
      btn.append(img);
      fig.append(btn);
      const cap = pageMeta?.imageCaptions?.[photoUrl] || entry.photoCaptions?.[idx];
      if (showCaptions && cap) {
        fig.append(element('figcaption', 'mag-photo-caption', cap));
      }
      wrapper.append(fig);
    });
    return wrapper;
  }

  function renderEditorialEntryCard(
    entry: SouvenirEntry,
    position: number,
    template: SouvenirPageTemplate,
    meta?: SouvenirPageAssignmentMeta & { isPreSlicedHtml?: boolean },
    pageMeta?: SouvenirPageLayoutMetadata
  ): HTMLElement {
    const isSlice = Boolean(meta && meta.partTotal > 1);
    const isFirstSlice = !isSlice || (meta?.partIndex || 1) === 1;
    const bodyText = resolveDisplayedBodyText(entry, meta);
    const placement = pageMeta?.imagePlacement || 'auto';
    const hasPhotos = isFirstSlice && entry.photos.length > 0;
    const card = element(
      'article',
      `memory-card mag-article tpl-card tpl-card-${template}${position % 2 ? ' reverse' : ''}${meta?.isFeaturedOnPage || entry.isFeatured ? ' is-hero-item' : ''}${hasPhotos ? ` has-photos img-place-${placement}` : ' no-photos'}`
    );

    const photosBlock =
      isFirstSlice &&
      template !== 'quote_page' &&
      template !== 'poetry_layout' &&
      template !== 'poem_columns' &&
      !(template === 'minimalist_story' && entry.photos.length === 0)
        ? renderEditorialPhotos(entry, template, pageMeta)
        : null;

    const info = element('div', 'card-info mag-article-body');
    if (template === 'quote_page') {
      const qMark = element('span', 'tpl-quote-glyph', '“');
      const quoteText = element('blockquote', 'tpl-quote-text', bodyText);
      const attr = element('p', 'tpl-quote-author', `— ${byline(entry)}`);
      info.append(qMark, quoteText, attr);
      card.append(info);
      return card;
    }

    const title = element('h3', 'memory-title mag-title', entry.title);
    const bylineEl = element('p', 'memory-byline mag-byline', byline(entry));
    info.append(title, bylineEl);

    if (isSlice && meta) {
      const partLabel =
        language === 'bn'
          ? `পর্ব ${num(meta.partIndex)} / ${num(meta.partTotal)}${meta.partIndex < meta.partTotal ? ' — পরবর্তী পৃষ্ঠায় চলবে →' : ' — সমাপ্ত'}`
          : `Part ${meta.partIndex} of ${meta.partTotal}${meta.partIndex < meta.partTotal ? ' — Continued →' : ' — Concluded'}`;
      info.append(element('span', 'tpl-continuation-pill', partLabel));
    }

    const isVerse = template === 'poetry_layout' || template === 'poem_columns';
    const useDropcap =
      position === 0 &&
      isFirstSlice &&
      !isVerse &&
      (template === 'featured_story' ||
        template === 'double_page_spread' ||
        template === 'featured_spread' ||
        template === 'minimalist_story' ||
        template === 'school_heritage');

    // Preserve full normalized HTML (zero pasted font-size/style leaks; bold changes weight only)
    const normalizedHtml = entry.contentHtml && !isVerse ? normalizeSouvenirBodyHtml(entry.contentHtml) : '';
    const isPreSlicedHtml = Boolean((meta as any)?.isPreSlicedHtml);
    if (normalizedHtml && (!isSlice || isPreSlicedHtml) && !isVerse) {
      const richBody = element(
        'div',
        `memory-excerpt souvenir-rich-html mag-body${useDropcap ? ' has-dropcap' : ''}`
      );
      richBody.innerHTML = normalizedHtml;
      info.append(richBody);
    } else {
      const excerptEl = element(
        'p',
        `memory-excerpt mag-body${useDropcap ? ' has-dropcap' : ''}${isVerse ? ' is-verse' : ''}`,
        isVerse ? entry.memory.trim() : bodyText
      );
      info.append(excerptEl);
    }

    // Place photos cleanly according to editorial layout preference without overlapping text
    if (photosBlock) {
      if (placement === 'right') {
        card.append(info, photosBlock);
      } else {
        card.append(photosBlock, info);
      }
    } else {
      card.append(info);
    }

    // If article includes audio or attached documents, note subtly inline for full print transparency
    if (isFirstSlice && entry.voice?.src) {
      const voiceBtn = createButton(
        'mag-inline-media-note',
        language === 'bn' ? '♪ কণ্ঠস্বর শুনতে ক্লিক করুন' : '♪ Listen to voice recording'
      );
      voiceBtn.addEventListener('click', () => openEntry(entry));
      info.append(voiceBtn);
    }
    return card;
  }

  function renderPage(model: PageModel, index: number): HTMLElement {
    const tpl: SouvenirPageTemplate = model.layoutTemplate || 'classic_multi_story';
    const theme: SouvenirVisualTheme = model.visualTheme || 'heritage_ivory';
    const pm = model.layoutMetadata || {};
    const spacingClass = pm.spacing ? ` spacing-${pm.spacing}` : '';
    const colsClass = pm.typography?.columns === 2 ? ' mag-cols-2' : '';
    const alignClass = pm.typography?.alignment ? ` mag-align-${pm.typography.alignment}` : '';
    const photoPageClass = pm.isDedicatedPhotoPage ? ' is-photo-page' : '';
    const page = element(
      'section',
      `folio-page parchment tpl-page-${tpl} theme-${theme} kind-${model.pageKind || 'editorial'}${spacingClass}${colsClass}${alignClass}${photoPageClass}`
    );
    if (pm.typography?.fontScale) {
      const clamped = Math.max(0.9, Math.min(1.2, Number(pm.typography.fontScale)));
      page.style.setProperty('--mag-font-scale', String(clamped));
    }
    if (pm.typography?.lineHeight) {
      const clampedLh = Math.max(1.45, Math.min(1.9, Number(pm.typography.lineHeight)));
      page.style.setProperty('--mag-line-height', String(clampedLh));
    }
    const { inner, content } = pageInner(model.type, index + 1, model.sampleHeading);
    if (model.sampleHeading) {
      page.classList.add('sample-page');
    } else if (model.type === 'memories' && model.items.length) {
      page.classList.add('live-memory-page');
    }
    content.style.setProperty('--memory-count', String(Math.max(1, model.items.length)));

    if (model.pageKind === 'opening') {
      const wrap = element('div', 'heritage-opening-spread');
      const crest = element('div', 'heritage-crest-rule', '❦  PLSC FARIDPUR • EST. 1962  ❦');
      const welTitle = element(
        'h3',
        'heritage-opening-heading',
        (language === 'bn' ? bookConfig?.welcomeHeadingBn : bookConfig?.welcomeHeadingEn) ||
          (language === 'bn' ? 'প্রাণের বিদ্যাপীঠে স্বাগতম' : 'Welcome Home to Our Alma Mater')
      );
      const welBody = element(
        'p',
        'heritage-opening-body',
        (language === 'bn' ? bookConfig?.welcomeMessageBn : bookConfig?.welcomeMessageEn) ||
          (language === 'bn'
            ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুরের ৬৫ বছর পূর্তি মহামিলনমেলার এই ঐতিহ্যবাহী স্মরণিকা গ্রন্থে প্রাক্তন ও বর্তমান শিক্ষার্থীদের অমলিন স্মৃতি গ্রন্থিত হলো।'
            : 'Celebrating 65 years of cherished memories, scholarship, and lifelong friendship at Police Lines School & College, Faridpur.')
      );
      const edBox = element('div', 'heritage-foreword-box');
      edBox.append(
        element(
          'p',
          'heritage-foreword-kicker',
          (language === 'bn' ? bookConfig?.editorialNoteHeadingBn : bookConfig?.editorialNoteHeadingEn) ||
            (language === 'bn' ? 'সম্পাদকীয় কথা' : 'Editorial Foreword')
        ),
        element(
          'p',
          'heritage-foreword-body',
          (language === 'bn' ? bookConfig?.editorialNoteBodyBn : bookConfig?.editorialNoteBodyEn) ||
            (language === 'bn'
              ? 'প্রতিটি প্রজন্মের গল্পকে আধুনিক এডিটোরিয়াল ছন্দে চিরন্তন রূপে সাজিয়ে তোলা হয়েছে।'
              : 'Every chapter pairs heritage warmth with curated editorial design.')
        ),
        element(
          'p',
          'heritage-foreword-author',
          `— ${(language === 'bn' ? bookConfig?.editorialNoteAuthorBn : bookConfig?.editorialNoteAuthorEn) || 'Editorial Board'}`
        )
      );
      wrap.append(crest, welTitle, welBody, edBox);
      content.replaceChildren(wrap);
      page.append(inner);
      return page;
    }

    if (tpl === 'chapter_divider' || tpl === 'batch_divider' || tpl === 'closing_tribute') {
      const divider = element('div', `heritage-divider-card is-${tpl}`);
      divider.append(
        element('div', 'heritage-divider-ornament', '❦'),
        element('p', 'heritage-divider-kicker', getTemplateMeta(tpl)[language === 'bn' ? 'nameBn' : 'nameEn']),
        element('h3', 'heritage-divider-title', model.sampleHeading || t('leaves')),
        element(
          'p',
          'heritage-divider-intro',
          model.introText ||
            (tpl === 'closing_tribute'
              ? language === 'bn'
                ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ৬৫ বছর পূর্তি ঐতিহ্য ও প্রীতির অমর স্মারক।'
                : 'Police Lines School & College, Faridpur • 65 Years of Pride, Heritage & Brotherhood.'
              : language === 'bn'
                ? '৬৫ বছরের পথচলার নির্বাচিত স্মৃতিকথা, প্রবন্ধ ও আলোকচিত্রের অধ্যায়।'
                : 'Selected stories, verses, and archival photographs curated for this chapter.')
        )
      );
      content.append(divider);
    }

    for (const [position, entry] of model.items.entries()) {
      if (model.type === 'index') {
        content.append(indexRow(entry));
      } else {
        const assignMeta = model.assignmentMap?.get(entry.id);
        content.append(renderEditorialEntryCard(entry, position, tpl, assignMeta, model.layoutMetadata));
      }
    }

    if (
      !model.items.length &&
      tpl !== 'chapter_divider' &&
      tpl !== 'batch_divider' &&
      tpl !== 'closing_tribute' &&
      (model.type === 'memories' || !desktop)
    ) {
      const empty = element('div', 'empty-note');
      const start = createButton('button parchment-button', t('write'));
      start.addEventListener('click', () => showMode('writer'));
      empty.append(element('p', '', t(model.reserved ? 'reservedNote' : 'none')), start);
      content.append(empty);
    }
    page.append(inner);
    return page;
  }

  function renderLazyPageShell(model: PageModel, index: number): HTMLElement {
    const tpl: SouvenirPageTemplate = model.layoutTemplate || 'classic_multi_story';
    const theme: SouvenirVisualTheme = model.visualTheme || 'heritage_ivory';
    const page = element(
      'section',
      `folio-page parchment tpl-page-${tpl} theme-${theme} kind-${model.pageKind || 'editorial'} is-lazy-shell`
    );
    page.dataset.folioIndex = String(index + 1);
    page.dataset.hydrated = '0';
    const skeleton = element('div', 'page-inner lazy-page-skeleton');
    const heading = element('div', 'page-heading');
    heading.append(element('h2', '', model.sampleHeading || t('leaves')));
    const shimmer = element('div', 'lazy-skeleton-lines');
    shimmer.innerHTML = '<span></span><span></span><span></span>';
    const pnum = element('span', 'page-num', toRoman(index + 1));
    skeleton.append(heading, shimmer, pnum);
    page.append(skeleton);
    return page;
  }

  function hydrateFolioWindow(visibleFolios: number[]): void {
    if (destroyed || pages.length === 0) return;
    const windowSet = computeVisibleHydrationWindow(visibleFolios, pages.length, 3);
    for (const folio of windowSet) {
      const idx = folio - 1;
      const shell = pageShells[idx];
      const model = pages[idx];
      if (!shell || !model) continue;
      if (shell.dataset.hydrated !== '1') {
        const rendered = renderPage(model, idx);
        shell.className = rendered.className;
        shell.replaceChildren(...Array.from(rendered.childNodes));
        shell.dataset.hydrated = '1';
        hydratedFolios.add(folio);
      }
      // Preload nearby photos for smooth next/previous page flips
      if (model.type === 'memories') {
        for (const item of model.items) {
          const url = item.thumbnails?.[0] || item.photos?.[0];
          if (url && !preloadedMedia.has(url)) {
            preloadedMedia.add(url);
            const pre = new Image();
            pre.decoding = 'async';
            pre.src = url;
          }
        }
      }
    }

    // Release far-away heavy DOM on very large 40+ page editions to keep mobile RAM low
    if (pages.length > 40) {
      const center = visibleFolios[0] || currentFolio;
      for (const folio of Array.from(hydratedFolios)) {
        if (Math.abs(folio - center) > 12) {
          const idx = folio - 1;
          const shell = pageShells[idx];
          const model = pages[idx];
          if (shell && model && shell.dataset.hydrated === '1') {
            const lazy = renderLazyPageShell(model, idx);
            shell.className = lazy.className;
            shell.replaceChildren(...Array.from(lazy.childNodes));
            shell.dataset.hydrated = '0';
            hydratedFolios.delete(folio);
          }
        }
      }
    }
  }

  /**
   * Splits an overflowing live editorial entry at a safe paragraph/line/word boundary
   * AFTER placing its images so zero words, emojis, bold formatting, or line breaks are clipped.
   */
  function splitEditorialEntryToFitMeasured(
    entry: SouvenirEntry,
    template: SouvenirPageTemplate,
    pageMeta: SouvenirPageLayoutMetadata | undefined,
    content: HTMLElement,
    available: number,
    position: number,
    existingNodes: HTMLElement[]
  ): Array<{ entry: SouvenirEntry; meta: SouvenirPageAssignmentMeta & { isPreSlicedHtml?: boolean } }> {
    const isVerse = template === 'poetry_layout' || template === 'poem_columns';
    const normalizedHtml = entry.contentHtml && !isVerse ? normalizeSouvenirBodyHtml(entry.contentHtml) : '';
    const htmlBlocks = normalizedHtml ? splitNormalizedHtmlIntoSafeLines(normalizedHtml) : [];

    const makeFitCheck = (candidate: SouvenirEntry, pos: number, partMeta?: SouvenirPageAssignmentMeta & { isPreSlicedHtml?: boolean }) => {
      content.replaceChildren(...existingNodes, renderEditorialEntryCard(candidate, pos, template, partMeta, pageMeta));
      return (content.scrollHeight || 0) <= available;
    };

    // Prefer splitting cleanly at paragraph/line HTML blocks to preserve bold/italic/underline/line-breaks
    if (htmlBlocks.length >= 2) {
      const blockChunks: string[] = [];
      let cursor = 0;
      let firstCap = available;
      while (cursor < htmlBlocks.length) {
        let lo = 1;
        let hi = htmlBlocks.length - cursor;
        let best = 0;
        const nodesForPass = blockChunks.length === 0 ? existingNodes : [];
        while (lo <= hi) {
          const mid = Math.floor((lo + hi) / 2);
          const candidate: SouvenirEntry = {
            ...entry,
            photos: blockChunks.length === 0 ? entry.photos : [],
            contentHtml: htmlBlocks.slice(cursor, cursor + mid).join('\n'),
          };
          content.replaceChildren(
            ...nodesForPass,
            renderEditorialEntryCard(
              candidate,
              blockChunks.length === 0 ? position : 0,
              template,
              {
                pageId: '',
                submissionId: candidate.id,
                positionRank: 1,
                partIndex: blockChunks.length + 1,
                partTotal: 2,
                charOffsetStart: 0,
                charOffsetEnd: null,
                isFeaturedOnPage: blockChunks.length === 0,
                isPreSlicedHtml: true,
              },
              pageMeta
            )
          );
          if ((content.scrollHeight || 0) <= firstCap) {
            best = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }
        // If even 1 block doesn't fit on a non-empty page, bail to move cleanly onto next fresh page
        if (best === 0 && blockChunks.length === 0 && existingNodes.length > 0) {
          return [];
        }
        const take = Math.max(1, best);
        blockChunks.push(htmlBlocks.slice(cursor, cursor + take).join('\n'));
        cursor += take;
        firstCap = available;
        if (blockChunks.length >= 20) break;
      }

      if (blockChunks.length >= 2) {
        const total = blockChunks.length;
        return blockChunks.map((chunkHtml, idx) => {
          const sliceId = idx === 0 ? entry.id : `${entry.id}__part_${idx + 1}`;
          return {
            entry: {
              ...entry,
              id: sliceId,
              photos: idx === 0 ? entry.photos : [],
              contentHtml: chunkHtml,
            },
            meta: {
              pageId: '',
              submissionId: sliceId,
              positionRank: idx + 1,
              partIndex: idx + 1,
              partTotal: total,
              charOffsetStart: 0,
              charOffsetEnd: null,
              isFeaturedOnPage: idx === 0,
              isPreSlicedHtml: true,
            },
          };
        });
      }
    }

    // Word-level fallback for single long paragraph (preserves all words & emojis safely!)
    const rawText = (entry.memory || '').trim();
    const words = rawText.split(/\s+/).filter(Boolean);
    if (words.length <= 10) {
      return makeFitCheck(entry, position)
        ? [
            {
              entry,
              meta: {
                pageId: '',
                submissionId: entry.id,
                positionRank: 1,
                partIndex: 1,
                partTotal: 1,
                charOffsetStart: 0,
                charOffsetEnd: null,
                isFeaturedOnPage: false,
              },
            },
          ]
        : [];
    }

    const chunks: string[] = [];
    let start = 0;
    while (start < words.length) {
      let lo = 1;
      let hi = words.length - start;
      let best = 0;
      const nodesForPass = chunks.length === 0 ? existingNodes : [];
      while (lo <= hi) {
        const mid = Math.floor((lo + hi) / 2);
        const candidate: SouvenirEntry = {
          ...entry,
          photos: chunks.length === 0 ? entry.photos : [],
          contentHtml: undefined,
          memory: words.slice(start, start + mid).join(' '),
        };
        content.replaceChildren(
          ...nodesForPass,
          renderEditorialEntryCard(
            candidate,
            chunks.length === 0 ? position : 0,
            template,
            {
              pageId: '',
              submissionId: candidate.id,
              positionRank: 1,
              partIndex: chunks.length + 1,
              partTotal: 2,
              charOffsetStart: 0,
              charOffsetEnd: null,
              isFeaturedOnPage: chunks.length === 0,
            },
            pageMeta
          )
        );
        if ((content.scrollHeight || 0) <= available) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      if (best === 0 && chunks.length === 0 && existingNodes.length > 0) {
        return [];
      }
      const take = Math.max(1, best);
      chunks.push(words.slice(start, start + take).join(' '));
      start += take;
      if (chunks.length >= 20) break;
    }

    const total = chunks.length;
    return chunks.map((text, idx) => {
      const sliceId = idx === 0 ? entry.id : `${entry.id}__part_${idx + 1}`;
      return {
        entry: {
          ...entry,
          id: sliceId,
          photos: idx === 0 ? entry.photos : [],
          contentHtml: undefined,
          memory: text,
        },
        meta: {
          pageId: '',
          submissionId: sliceId,
          positionRank: idx + 1,
          partIndex: idx + 1,
          partTotal: total,
          charOffsetStart: 0,
          charOffsetEnd: null,
          isFeaturedOnPage: idx === 0,
        },
      };
    });
  }

  /**
   * Paginates a live editorial PageModel using REAL DOM measurement after placing images
   * and normalizing body typography so NO live text is ever clipped or overlapped at the bottom.
   */
  function paginateEditorialPageModel(
    baseModel: PageModel,
    width: number,
    height: number
  ): PageModel[] {
    if (!baseModel.items.length || baseModel.pageKind === 'divider' || baseModel.pageKind === 'closing' || baseModel.pageKind === 'opening') {
      return [baseModel];
    }

    const tpl: SouvenirPageTemplate = baseModel.layoutTemplate || 'classic_multi_story';
    const theme: SouvenirVisualTheme = baseModel.visualTheme || 'heritage_ivory';
    const pm = baseModel.layoutMetadata || {};
    const spacingClass = pm.spacing ? ` spacing-${pm.spacing}` : '';
    const colsClass = pm.typography?.columns === 2 ? ' mag-cols-2' : '';
    const alignClass = pm.typography?.alignment ? ` mag-align-${pm.typography.alignment}` : '';
    const photoPageClass = pm.isDedicatedPhotoPage ? ' is-photo-page' : '';

    const shell = element(
      'section',
      `folio-page parchment tpl-page-${tpl} theme-${theme} kind-${baseModel.pageKind || 'editorial'}${spacingClass}${colsClass}${alignClass}${photoPageClass}`
    );
    if (pm.typography?.fontScale) {
      shell.style.setProperty('--mag-font-scale', String(Math.max(0.9, Math.min(1.2, Number(pm.typography.fontScale)))));
    }
    if (pm.typography?.lineHeight) {
      shell.style.setProperty('--mag-line-height', String(Math.max(1.45, Math.min(1.9, Number(pm.typography.lineHeight)))));
    }
    const { inner, content } = pageInner(baseModel.type, 1, baseModel.sampleHeading);
    shell.append(inner);

    measure.style.width = `${width}px`;
    measure.style.height = `${height}px`;
    measure.replaceChildren(shell);

    const available = Math.max(120, (content.clientHeight || height - 115) - 10);
    const outPages: PageModel[] = [];

    let curItems: SouvenirEntry[] = [];
    let curMap = new Map<string, SouvenirPageAssignmentMeta>();

    const flush = () => {
      if (!curItems.length) return;
      outPages.push({
        ...baseModel,
        items: curItems,
        assignmentMap: curMap,
      });
      curItems = [];
      curMap = new Map();
    };

    const renderExisting = () =>
      curItems.map((it, idx) =>
        renderEditorialEntryCard(it, idx, tpl, curMap.get(it.id), pm)
      );

    for (const entry of baseModel.items) {
      const existingAssign = baseModel.assignmentMap?.get(entry.id);
      const existingNodes = renderExisting();

      // 1) Try placing the whole entry onto the current page
      content.replaceChildren(
        ...existingNodes,
        renderEditorialEntryCard(entry, curItems.length, tpl, existingAssign, pm)
      );
      if ((content.scrollHeight || 0) <= available) {
        curItems.push(entry);
        if (existingAssign) curMap.set(entry.id, existingAssign);
        continue;
      }

      // 2) If current page already has items, prefer keeping this article WHOLE on the next page
      if (curItems.length > 0) {
        content.replaceChildren(renderEditorialEntryCard(entry, 0, tpl, existingAssign, pm));
        if ((content.scrollHeight || 0) <= available) {
          flush();
          curItems.push(entry);
          if (existingAssign) curMap.set(entry.id, existingAssign);
          continue;
        }
        // Entry is taller than a whole page — move to a fresh page first if it can't cleanly start here
        flush();
      }

      // 3) Entry alone overflows a page — split cleanly at safe paragraph/line/word boundary
      const slices = splitEditorialEntryToFitMeasured(
        entry,
        tpl,
        pm,
        content,
        available,
        0,
        []
      );
      if (slices.length === 0) {
        curItems.push(entry);
        if (existingAssign) curMap.set(entry.id, existingAssign);
        flush();
      } else {
        for (const sl of slices) {
          flush();
          curItems.push(sl.entry);
          curMap.set(sl.entry.id, sl.meta);
          flush();
        }
      }
    }

    flush();
    measure.replaceChildren();
    return outPages.length > 0 ? outPages : [baseModel];
  }

  function buildLivePages(width: number, height: number): PageModel[] {
    const result: PageModel[] = [];

    if (entries.length > 0 || publishedPageModels.length > 0) {
      result.push({
        type: 'memories',
        sampleHeading:
          (language === 'bn' ? bookConfig?.welcomeHeadingBn : bookConfig?.welcomeHeadingEn) ||
          (language === 'bn' ? 'সূচনা ও সম্পাদকীয় কথা' : 'Welcome & Editorial Foreword'),
        items: [],
        layoutTemplate: 'minimalist_story',
        visualTheme: 'burnished_gold',
        pageKind: 'opening',
      });
    }

    if (publishedPageModels.length > 0) {
      const assignByPage = new Map<string, SouvenirPageAssignmentMeta[]>();
      for (const a of publishedAssignments) {
        const arr = assignByPage.get(a.pageId) || [];
        arr.push(a);
        assignByPage.set(a.pageId, arr);
      }

      const assignedSubmissionIds = new Set<string>();
      for (const pg of publishedPageModels) {
        const pageAssigns = assignByPage.get(pg.id) || [];
        const aMap = new Map<string, SouvenirPageAssignmentMeta>(pageAssigns.map((a) => [a.submissionId, a]));

        const itemsOnPage =
          pageAssigns.length > 0
            ? pageAssigns
                .sort((a, b) => a.positionRank - b.positionRank || a.partIndex - b.partIndex)
                .map((a) => entries.find((e) => e.id === a.submissionId))
                .filter((x): x is SouvenirEntry => Boolean(x))
            : entries
                .filter((e) => e.assignedPageId === pg.id)
                .sort((a, b) => (a.displayPosition || 0) - (b.displayPosition || 0));

        itemsOnPage.forEach((e) => assignedSubmissionIds.add(e.id));

        const isDividerKind =
          pg.pageKind === 'divider' ||
          pg.pageKind === 'closing' ||
          pg.layoutTemplate === 'chapter_divider' ||
          pg.layoutTemplate === 'batch_divider' ||
          pg.layoutTemplate === 'closing_tribute';

        if (itemsOnPage.length > 0 || isDividerKind) {
          const ch = pg.chapterId ? publishedChapters.find((c) => c.id === pg.chapterId) : undefined;
          const baseModel: PageModel = {
            type: 'memories',
            sampleHeading: language === 'bn' ? pg.titleBn : pg.titleEn,
            items: itemsOnPage,
            layoutTemplate: pg.layoutTemplate,
            visualTheme: pg.visualTheme || ch?.visualTheme || 'heritage_ivory',
            pageKind: pg.pageKind || 'editorial',
            chapterId: pg.chapterId || null,
            introText:
              (language === 'bn' ? pg.layoutMetadata?.introTextBn || ch?.introTextBn : pg.layoutMetadata?.introTextEn || ch?.introTextEn) ||
              undefined,
            layoutMetadata: pg.layoutMetadata || {},
            assignmentMap: aMap,
          };
          result.push(...paginateEditorialPageModel(baseModel, width, height));
        }
      }

      // Any published entries not yet linked to custom pages receive varied editorial templates (no monotony!)
      const unassigned = entries.filter((e) => !assignedSubmissionIds.has(e.id));
      if (unassigned.length > 0) {
        const rhythmTemplates: SouvenirPageTemplate[] = [
          'featured_story',
          'classic_multi_story',
          'alumni_memory',
          'classic_multi_story',
          'featured_story',
        ];
        const measured = measurePages('memories', width, height, unassigned);
        measured.forEach((group, idx) => {
          result.push({
            type: 'memories',
            sampleHeading: t('leaves'),
            items: group.items,
            assignmentMap: group.assignmentMap,
            layoutTemplate: rhythmTemplates[idx % rhythmTemplates.length],
            visualTheme: idx % 2 === 0 ? 'heritage_ivory' : 'warm_parchment',
            pageKind: 'editorial',
          });
        });
      }

      if (result.length > 0) return result;
    }

    const fallbackIndex = measurePages('index', width, height).map((group) => ({
      type: 'index' as const,
      items: group.items,
      layoutTemplate: 'classic_multi_story' as SouvenirPageTemplate,
      visualTheme: 'heritage_ivory' as SouvenirVisualTheme,
    }));
    const rhythmCycle: SouvenirPageTemplate[] = [
      'featured_story',
      'classic_multi_story',
      'alumni_memory',
      'classic_multi_story',
    ];
    const fallbackMemories = measurePages('memories', width, height).map((group, idx) => ({
      type: 'memories' as const,
      items: group.items,
      assignmentMap: group.assignmentMap,
      layoutTemplate: rhythmCycle[idx % rhythmCycle.length],
      visualTheme: (idx % 2 === 0 ? 'heritage_ivory' : 'warm_parchment') as SouvenirVisualTheme,
      pageKind: 'editorial' as const,
    }));
    return [...result, ...fallbackIndex, ...fallbackMemories];
  }

  function showingSampleMemories(): boolean {
    return isSample || (entries.length === 0 && showSampleFallback);
  }

  function buildSamplePages(width: number, height: number): PageModel[] {
    let index = 0;
    const bengali = language === 'bn';
    const out: PageModel[] = [];

    BOOK_DEMO.chapters.forEach((chapter, cIdx) => {
      const chapterHeading = chapter[language];
      const chapterEntries: SouvenirEntry[] = chapter.memories.map(
        ([category, role, year, titleBn, titleEn, authorBn, authorEn, memoryBn, memoryEn]) => {
          const image = BOOK_DEMO.photos[index];
          return {
            id: `sample-${index++}`,
            category,
            role,
            batch: role === 'former' ? year : '',
            classYear: role === 'current' ? year : '',
            title: bengali ? titleBn : titleEn,
            author: bengali ? authorBn : authorEn,
            memory: bengali ? memoryBn : memoryEn,
            photos: image ? [image] : [],
          };
        }
      );

      // Measure cleanly per viewport so no sample memory or photo is ever clipped or overlaps text
      const measured = measurePages('memories', width, height, chapterEntries, chapterHeading);
      const sampleTemplates: SouvenirPageTemplate[] = [
        'featured_story',
        'classic_multi_story',
        'alumni_memory',
        'mixed_editorial_grid',
      ];
      measured.forEach((group, gIdx) => {
        const useTpl =
          group.items.length === 1
            ? 'featured_story'
            : sampleTemplates[(cIdx + gIdx) % sampleTemplates.length];
        out.push({
          type: 'memories',
          sampleHeading: chapterHeading,
          layoutTemplate: useTpl,
          visualTheme: cIdx % 2 === 0 ? 'heritage_ivory' : 'warm_parchment',
          pageKind: 'editorial',
          layoutMetadata: {
            imagePlacement: group.items.length === 1 ? 'right' : 'auto',
            showCaptions: true,
          },
          items: group.items,
          assignmentMap: group.assignmentMap,
        });
      });
    });

    return out;
  }

  function toPhysical(folio: number): number {
    return folio + Number(desktop);
  }

  function syncReader(): void {
    if (!engine || destroyed) return;
    const current = Number(engine.turn('page'));
    if (!Number.isFinite(current)) return;
    currentFolio = Math.max(1, current - Number(desktop));
    const visible = (engine.turn('view') as number[])
      .map((page) => page - Number(desktop))
      .filter((page) => page >= 1 && page <= pages.length);
    const first = visible[0] || currentFolio;
    const last = visible[visible.length - 1] || currentFolio;
    hydrateFolioWindow(visible.length > 0 ? visible : [currentFolio]);
    if (!isSample && entries.length > 0 && (currentFolio > 1 || continueBannerDismissed)) {
      saveCurrentFolioProgress(currentFolio, pages.length);
    }
    const folioNode = qs('folio');
    folioNode.textContent = first === last ? toRoman(first) : `${toRoman(first)}–${toRoman(last)}`;
    folioNode.setAttribute(
      'aria-label',
      t('folio', { n: first === last ? num(first) : `${num(first)}–${num(last)}` })
    );
    qs<HTMLButtonElement>('previous').disabled = first <= 1;
    qs<HTMLButtonElement>('next').disabled = last >= pages.length;
    qs('left-edge-stack').style.width = `${Math.min(13, 2 + (first - 1) * 1.5)}px`;
    qs('right-edge-stack').style.width = `${Math.min(13, 2 + (pages.length - last) * 1.5)}px`;
    const jumpSelect = root.querySelector<HTMLSelectElement>('[data-sb-id="jump-to-page"]');
    if (jumpSelect) {
      jumpSelect.replaceChildren(
        ...pages.map((pg, idx) =>
          new Option(
            `${toRoman(idx + 1)} — ${pg.sampleHeading || t('leaves')}`,
            String(idx + 1)
          )
        )
      );
      jumpSelect.value = String(currentFolio);
    }
    const chapterSelect = root.querySelector<HTMLSelectElement>('[data-sb-id="jump-to-chapter"]');
    if (chapterSelect) {
      const chapterStartFolios: Array<{ id: string; label: string; folio: number }> = [];
      for (const ch of publishedChapters) {
        const idx = pages.findIndex((p) => p.chapterId === ch.id);
        if (idx >= 0) {
          chapterStartFolios.push({
            id: ch.id,
            label: language === 'bn' ? ch.titleBn : ch.titleEn,
            folio: idx + 1,
          });
        }
      }
      chapterSelect.hidden = chapterStartFolios.length === 0;
      if (chapterStartFolios.length > 0) {
        chapterSelect.replaceChildren(
          new Option(language === 'bn' ? 'অধ্যায়ে যান...' : 'Chapters...', ''),
          ...chapterStartFolios.map((c) => new Option(`${c.label} (${toRoman(c.folio)})`, String(c.folio)))
        );
      }
    }
    for (const wrapper of qs('book').querySelectorAll<HTMLElement>('.page-wrapper')) {
      const folio = Number(wrapper.getAttribute('page')) - Number(desktop);
      (wrapper as HTMLElement & { inert: boolean }).inert = !visible.includes(folio);
    }
  }

  function destroyTurnEngine(): void {
    if (!engine) return;
    try {
      engine.turn('destroy');
    } catch {
      /* Turn instance may already be detached. */
    }
    engine = null;
  }

  function rebuildFixedPageLayout(dimensions = readerDimensions()): void {
    if (destroyed) return;
    const jQueryFn = (window as unknown as { jQuery?: any }).jQuery;
    if (!jQueryFn?.fn?.turn) return;

    const { width, height, doublePage } = dimensions;
    window.clearTimeout(navigationTimer);
    turning = false;
    destroyTurnEngine();
    const previousNode = qs('book');
    const replacement = element('div');
    replacement.setAttribute('data-sb-id', 'book');
    replacement.setAttribute('data-souvenir-book', 'true');
    previousNode.replaceWith(replacement);
    desktop = doublePage;
    const innerWidth = desktop ? width / 2 : width;
    pages = showingSampleMemories() ? buildSamplePages(innerWidth, height) : buildLivePages(innerWidth, height);
    while (!isSample && pages.length < MIN_FOLIOS) {
      pages.push({ type: 'memories', items: [], reserved: true });
    }
    entryFolios = new Map();
    pages.forEach((page, index) => {
      if (page.type === 'memories') page.items.forEach((entry) => entryFolios.set(entry.id, index + 1));
    });
    if (pendingFocusEntryId) {
      const focusFolio = entryFolios.get(pendingFocusEntryId);
      if (focusFolio) currentFolio = focusFolio;
      pendingFocusEntryId = null;
    }
    if (desktop) replacement.append(element('div', 'parchment sheet-spacer'));
    const useLazyShells = pages.length > 36;
    hydratedFolios = new Set<number>();
    const initialWindow = computeVisibleHydrationWindow([currentFolio], pages.length, 3);
    pageShells = pages.map((page, index) => {
      if (!useLazyShells || initialWindow.has(index + 1)) {
        const node = renderPage(page, index);
        node.dataset.hydrated = '1';
        hydratedFolios.add(index + 1);
        return node;
      }
      return renderLazyPageShell(page, index);
    });
    pageShells.forEach((node) => replacement.append(node));
    currentFolio = Math.min(Math.max(currentFolio, 1), pages.length);
    engine = jQueryFn(replacement);
    const quickTurn = Boolean(reducedMotion?.matches) || !readerSettings.page_turn_animation;
    engine.turn({
      width,
      height,
      display: desktop ? 'double' : 'single',
      page: toPhysical(currentFolio),
      duration: quickTurn ? 1 : 620,
      gradients: true,
      elevation: 64,
      turnCorners: 'bl,br',
      when: {
        turning(event: any, physical: number) {
          if (physical < toPhysical(1)) {
            event.preventDefault();
            return;
          }
          const targetFolio = Math.max(1, Math.min(pages.length, physical - Number(desktop)));
          hydrateFolioWindow([targetFolio]);
          const direction = physical > toPhysical(currentFolio) ? 1 : -1;
          turning = true;
          window.clearTimeout(navigationTimer);
          navigationTimer = window.setTimeout(() => {
            turning = false;
            syncReader();
          }, quickTurn ? 80 : 950);
          playBookRecording(pageFlipAudio, {
            rate: quickTurn ? 1.35 : 1.16,
            fallback: quickTurn ? 'quick' : 'turn',
            direction,
          });
        },
        turned() {
          window.clearTimeout(navigationTimer);
          turning = false;
          syncReader();
        },
      },
    });
    syncReader();
    void checkAndOfferContinueReading();
  }

  function openEntryPageInBook(entry: SouvenirEntry): void {
    pendingFocusEntryId = entry.id;
    if (mode !== 'reader' || isSample) {
      showMode('reader');
      return;
    }
    const targetFolio = entryFolios.get(entry.id);
    if (targetFolio) {
      pendingFocusEntryId = null;
      navigateTo(targetFolio);
    } else {
      rebuildFixedPageLayout();
    }
  }

  function navigateTo(folio?: number): void {
    if (!engine || !folio || turning) return;
    engine.turn('page', toPhysical(folio));
    syncReader();
  }

  function step(direction: 'previous' | 'next'): void {
    const control = qs<HTMLButtonElement>(direction);
    if (!engine || turning || control.disabled) return;
    engine.turn(direction);
  }

  function setVisualZoom(nextScale: number, nextPanX = panX, nextPanY = panY): void {
    if (!readerSettings.zoom_controls && nextScale !== 1) return;
    visualZoom = clampZoomScale(nextScale);
    if (visualZoom <= 1.01) {
      visualZoom = 1;
      panX = 0;
      panY = 0;
    } else {
      const maxX = Math.max(0, (stage.clientWidth * (visualZoom - 1)) / 2 + 24);
      const maxY = Math.max(0, (stage.clientHeight * (visualZoom - 1)) / 2 + 24);
      panX = Math.max(-maxX, Math.min(maxX, nextPanX));
      panY = Math.max(-maxY, Math.min(maxY, nextPanY));
    }
    const surface = root.querySelector<HTMLElement>('[data-sb-id="reader-zoom-surface"]');
    if (surface) {
      surface.style.setProperty('--reader-scale', String(visualZoom));
      surface.style.setProperty('--reader-pan-x', `${Math.round(panX)}px`);
      surface.style.setProperty('--reader-pan-y', `${Math.round(panY)}px`);
      surface.classList.toggle('is-zoomed', visualZoom > 1.01);
    }
    stage.classList.toggle('is-zoomed', visualZoom > 1.01);
    const resetBtn = root.querySelector<HTMLButtonElement>('[data-sb-id="zoom-reset"]');
    const readout = root.querySelector<HTMLElement>('[data-sb-id="zoom-readout"]');
    if (resetBtn) resetBtn.hidden = visualZoom <= 1.01;
    if (readout) readout.textContent = `${Math.round(visualZoom * 100)}%`;
  }

  function saveCurrentFolioProgress(folio: number, total: number): void {
    if (isSample || !readerSettings.continue_reading_enabled || folio < 1) return;
    try {
      window.sessionStorage?.setItem('plsc_souvenir_reader_session_folio', String(folio));
    } catch {
      // ignore storage errors in private contexts
    }
    window.clearTimeout(progressSaveTimer);
    progressSaveTimer = window.setTimeout(() => {
      void SouvenirService.computeReaderVisitorKey().then((vKey) => {
        if (vKey) {
          void SouvenirService.saveReadingProgress(vKey, folio, total).catch(() => undefined);
        }
      });
    }, 550);
  }

  async function checkAndOfferContinueReading(): Promise<void> {
    const banner = root.querySelector<HTMLElement>('[data-sb-id="continue-reading-banner"]');
    if (!banner) return;
    if (!readerSettings.continue_reading_enabled || continueBannerDismissed || isSample || entries.length === 0 || pages.length <= 1 || currentFolio > 1) {
      banner.hidden = true;
      return;
    }
    let savedFolio = 0;
    try {
      const vKey = await SouvenirService.computeReaderVisitorKey();
      if (vKey) {
        const remote = await SouvenirService.getReadingProgress(vKey);
        if (remote?.found && remote.lastFolio > 1) savedFolio = remote.lastFolio;
      }
      if (!savedFolio) {
        const sessionVal = Number(window.sessionStorage?.getItem('plsc_souvenir_reader_session_folio') || '0');
        if (sessionVal > 1) savedFolio = sessionVal;
      }
    } catch {
      savedFolio = 0;
    }
    if (destroyed || savedFolio <= 1 || savedFolio > pages.length) {
      banner.hidden = true;
      return;
    }
    const msgNode = root.querySelector<HTMLElement>('[data-sb-id="continue-reading-msg"]');
    const resumeBtn = root.querySelector<HTMLButtonElement>('[data-sb-id="continue-reading-resume"]');
    const restartBtn = root.querySelector<HTMLButtonElement>('[data-sb-id="continue-reading-restart"]');
    if (!msgNode || !resumeBtn || !restartBtn) return;
    msgNode.textContent =
      language === 'bn'
        ? `আপনি সর্বশেষ ${num(savedFolio)} নম্বর পৃষ্ঠায় ছিলেন। সেখান থেকে পড়া শুরু করবেন?`
        : `You were last on page ${savedFolio}. Continue from there?`;
    resumeBtn.textContent = language === 'bn' ? 'পড়া চালিয়ে যান' : 'Continue Reading';
    restartBtn.textContent = language === 'bn' ? 'শুরু থেকে পড়ুন' : 'Start from Beginning';
    banner.dataset.savedFolio = String(savedFolio);
    banner.hidden = false;
  }

  function setBackgroundSiteInert(lock: boolean): void {
    if (typeof document === 'undefined') return;
    const html = document.documentElement;
    const body = document.body;
    if (lock) {
      if (html.getAttribute('data-souvenir-reader-immersive') !== 'true') {
        html.dataset.sbPrevOverflow = html.style.overflow || '';
        body.dataset.sbPrevOverflow = body.style.overflow || '';
        body.dataset.sbPrevOverscroll = body.style.overscrollBehavior || '';
      }
      html.setAttribute('data-souvenir-reader-immersive', 'true');
      html.style.overflow = 'hidden';
      body.style.overflow = 'hidden';
      body.style.overscrollBehavior = 'none';
      interior.classList.add('is-immersive-reader');
      const appShell = document.getElementById('root')?.firstElementChild;
      if (appShell) {
        Array.from(appShell.children).forEach((child) => {
          if (child.tagName.toLowerCase() !== 'main') {
            const el = child as HTMLElement & { inert: boolean };
            el.dataset.sbPrevVis = el.style.visibility || '';
            el.style.visibility = 'hidden';
            el.style.pointerEvents = 'none';
            el.inert = true;
            el.setAttribute('aria-hidden', 'true');
            el.setAttribute('data-sb-bg-hidden', 'true');
          }
        });
      }
      const portalNav = root.querySelector<HTMLElement>('.souvenir-portal-nav');
      if (portalNav) {
        portalNav.dataset.sbPrevVis = portalNav.style.visibility || '';
        portalNav.style.visibility = 'hidden';
        portalNav.style.pointerEvents = 'none';
        (portalNav as HTMLElement & { inert: boolean }).inert = true;
        portalNav.setAttribute('aria-hidden', 'true');
      }
      (cover as HTMLElement & { inert: boolean }).inert = true;
      cover.setAttribute('aria-hidden', 'true');
    } else {
      if (html.getAttribute('data-souvenir-reader-immersive') === 'true') {
        html.style.overflow = html.dataset.sbPrevOverflow || '';
        body.style.overflow = body.dataset.sbPrevOverflow || '';
        body.style.overscrollBehavior = body.dataset.sbPrevOverscroll || '';
        delete html.dataset.sbPrevOverflow;
        delete body.dataset.sbPrevOverflow;
        delete body.dataset.sbPrevOverscroll;
      }
      html.removeAttribute('data-souvenir-reader-immersive');
      interior.classList.remove('is-immersive-reader');
      document.querySelectorAll<HTMLElement>('[data-sb-bg-hidden="true"]').forEach((el) => {
        el.style.visibility = el.dataset.sbPrevVis || '';
        el.style.pointerEvents = '';
        delete el.dataset.sbPrevVis;
        (el as HTMLElement & { inert: boolean }).inert = false;
        el.removeAttribute('aria-hidden');
        el.removeAttribute('data-sb-bg-hidden');
      });
      const portalNav = root.querySelector<HTMLElement>('.souvenir-portal-nav');
      if (portalNav) {
        portalNav.style.visibility = portalNav.dataset.sbPrevVis || '';
        portalNav.style.pointerEvents = '';
        delete portalNav.dataset.sbPrevVis;
        (portalNav as HTMLElement & { inert: boolean }).inert = false;
        portalNav.removeAttribute('aria-hidden');
      }
      (cover as HTMLElement & { inert: boolean }).inert = false;
      cover.removeAttribute('aria-hidden');
    }
  }

  function openImmersiveOverlay(): void {
    if (!readerSettings.immersive_mobile_reader) {
      setBackgroundSiteInert(false);
      return;
    }
    if (document.documentElement.getAttribute('data-souvenir-reader-immersive') !== 'true') {
      savedScrollY = window.scrollY || window.pageYOffset || 0;
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && root.contains(activeEl) && !interior.contains(activeEl)) {
        lastTriggerEl = activeEl;
      } else {
        lastTriggerEl =
          cover.querySelector<HTMLElement>('.cover-primary') ||
          root.querySelector<HTMLElement>('[data-nav-read-souvenir="true"]');
      }
    }
    setBackgroundSiteInert(true);
    if (!pushedReaderHistory && typeof window !== 'undefined' && window.history?.pushState) {
      pushedReaderHistory = true;
      window.history.pushState({ souvenirReaderOpen: true }, '');
    }
  }

  function closeReaderOverlay(options?: { fromPopstate?: boolean }): void {
    setVisualZoom(1, 0, 0);
    const wasImmersive =
      document.documentElement.getAttribute('data-souvenir-reader-immersive') === 'true' ||
      interior.classList.contains('is-immersive-reader');
    const restoreScroll = savedScrollY;
    const focusBackEl = lastTriggerEl;

    if (wasImmersive) {
      setBackgroundSiteInert(false);
    }

    if (!options?.fromPopstate && pushedReaderHistory && typeof window !== 'undefined') {
      if (window.history.state && (window.history.state as { souvenirReaderOpen?: boolean }).souvenirReaderOpen) {
        ignorePopstateOnce = true;
        window.history.back();
      }
      pushedReaderHistory = false;
    } else {
      pushedReaderHistory = false;
    }

    showMode('cover');

    if (wasImmersive) {
      window.scrollTo({ top: restoreScroll, behavior: 'instant' as ScrollBehavior });
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: restoreScroll, behavior: 'instant' as ScrollBehavior });
        if (focusBackEl && focusBackEl.isConnected) {
          focusBackEl.focus({ preventScroll: true });
        } else {
          cover.querySelector<HTMLElement>('.cover-primary')?.focus({ preventScroll: true });
        }
      });
    } else {
      cover.querySelector<HTMLElement>('.cover-primary')?.focus({ preventScroll: true });
    }
  }

  function readerDimensions() {
    const stageW = stage.clientWidth || Math.min(window.innerWidth - 16, 1450);
    const stageH = stage.clientHeight || Math.max(360, window.innerHeight - 135);
    return computeReaderLayoutDimensions(
      stageW,
      stageH,
      window.innerWidth,
      window.innerHeight,
      readerSettings
    );
  }

  function showMode(target: 'cover' | 'reader' | 'writer' | 'sample'): void {
    if (destroyed) return;
    if (target === 'writer' && callbacks?.onRequestSubmitMode) {
      if (document.documentElement.getAttribute('data-souvenir-reader-immersive') === 'true') {
        setBackgroundSiteInert(false);
      }
      setVisualZoom(1, 0, 0);
      mode = 'cover';
      isSample = false;
      cover.hidden = false;
      interior.hidden = true;
      reader.hidden = true;
      writer.hidden = true;
      callbacks.onRequestSubmitMode();
      pushedReaderHistory = false;
      return;
    }
    if (mode === 'writer' && target !== 'writer') {
      stopVoiceRecording();
      if (!voicePreview.hidden) voicePreview.pause();
    }
    const nextIsSample = target === 'sample';
    if (nextIsSample && !isSample) {
      liveFolio = currentFolio;
      currentFolio = 1;
    } else if (isSample && !nextIsSample) {
      currentFolio = liveFolio;
    }
    isSample = nextIsSample;
    mode = target === 'sample' ? 'reader' : target;
    cover.hidden = mode !== 'cover';
    interior.hidden = mode === 'cover';
    reader.hidden = mode !== 'reader';
    writer.hidden = mode !== 'writer';
    qs('sample-notice').hidden = mode !== 'reader' || !showingSampleMemories();
    qs('reader-tab').setAttribute('aria-pressed', String(mode === 'reader' && !isSample));
    qs('writer-tab').setAttribute('aria-pressed', String(mode === 'writer'));

    if (mode === 'reader') {
      setVisualZoom(1, 0, 0);
      openImmersiveOverlay();
      interior.setAttribute('data-minimal-controls', readerSettings.minimal_reading_controls ? 'true' : 'false');
      const zoomInBtn = root.querySelector<HTMLElement>('[data-sb-id="zoom-in"]');
      const zoomOutBtn = root.querySelector<HTMLElement>('[data-sb-id="zoom-out"]');
      if (zoomInBtn) zoomInBtn.hidden = !readerSettings.zoom_controls;
      if (zoomOutBtn) zoomOutBtn.hidden = !readerSettings.zoom_controls;

      window.requestAnimationFrame(() => {
        if (destroyed || mode !== 'reader') return;
        const dimensions = readerDimensions();
        interior.setAttribute('data-device-class', dimensions.deviceClass);
        interior.setAttribute('data-page-mode', dimensions.doublePage ? 'double' : 'single');
        layoutSize = JSON.stringify(dimensions);
        if ((window as unknown as { jQuery?: any }).jQuery?.fn?.turn) {
          rebuildFixedPageLayout(dimensions);
        } else {
          void ensureTurnJs().then(() => {
            if (!destroyed && mode === 'reader') {
              const latestDimensions = readerDimensions();
              interior.setAttribute('data-device-class', latestDimensions.deviceClass);
              interior.setAttribute('data-page-mode', latestDimensions.doublePage ? 'double' : 'single');
              layoutSize = JSON.stringify(latestDimensions);
              rebuildFixedPageLayout(latestDimensions);
            }
          });
        }
      });
    } else if (target === 'writer') {
      updateForm();
    }
  }

  function openCover(target: 'reader' | 'writer' | 'sample'): void {
    if (opening || destroyed) return;
    if (target === 'writer' && callbacks?.onRequestSubmitMode) {
      callbacks.onRequestSubmitMode();
      return;
    }
    if (target === 'reader' && callbacks?.onRequestReadMode) {
      callbacks.onRequestReadMode();
      return;
    }
    if (target === 'sample' && callbacks?.onRequestSampleMode) {
      callbacks.onRequestSampleMode();
      return;
    }
    if ((target === 'reader' || target === 'sample') && readerSettings.immersive_mobile_reader) {
      lastTriggerEl =
        (document.activeElement as HTMLElement | null) ||
        cover.querySelector<HTMLElement>('.cover-primary');
      savedScrollY = window.scrollY || window.pageYOffset || 0;
    }
    opening = true;
    const vendorPromise = target === 'reader' || target === 'sample' ? ensureTurnJs().catch(() => null) : null;
    playBookRecording(coverOpenAudio, {
      offset: 0.62,
      rate: 1.2,
      fallback: reducedMotion?.matches ? 'quick' : 'cover',
    });
    cover.classList.add('is-opening');
    const finish = () => {
      if (destroyed) return;
      cover.classList.remove('is-opening');
      opening = false;
      showMode(target);
      const focusTarget =
        target === 'sample'
          ? qs('sample-notice')
          : root.querySelector<HTMLElement>('[data-sb-id="immersive-close-x"]') || qs(`${target}-tab`);
      focusTarget.focus({ preventScroll: true });
    };
    const quickOpen = Boolean(reducedMotion?.matches) || !readerSettings.page_turn_animation;
    const delay = quickOpen ? 0 : 480;
    coverTimer = window.setTimeout(() => {
      if (vendorPromise) {
        void vendorPromise.then(finish);
      } else {
        finish();
      }
    }, delay);
  }

  function initPageCornerDragPhysics(): void {
    let gesture: { id: number; x: number; y: number } | null = null;
    let panOrigin: { id: number; startX: number; startY: number; basePanX: number; basePanY: number } | null = null;
    const activePointers = new Map<number, { x: number; y: number }>();
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pinchedThisTouch = false;
    let lastTapAt = 0;
    let lastTapPos = { x: 0, y: 0 };

    stage.addEventListener(
      'pointerdown',
      (event) => {
        if ((event.target as HTMLElement | null)?.closest('button, a, select, input, textarea')) {
          return;
        }
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

        if (activePointers.size === 2 && readerSettings.zoom_controls) {
          const pts = Array.from(activePointers.values());
          pinchStartDist = computePinchDistance(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
          pinchStartScale = visualZoom;
          pinchedThisTouch = true;
          gesture = null;
          panOrigin = null;
          return;
        }

        if (!event.isPrimary || event.button !== 0) return;

        // Double-tap zoom toggle (1.0x <-> 1.65x) on non-interactive reading surface
        const now = Date.now();
        if (
          mode === 'reader' &&
          readerSettings.zoom_controls &&
          now - lastTapAt < 300 &&
          Math.hypot(event.clientX - lastTapPos.x, event.clientY - lastTapPos.y) < 28
        ) {
          lastTapAt = 0;
          pinchedThisTouch = true;
          gesture = null;
          panOrigin = null;
          if (visualZoom > 1.05) {
            setVisualZoom(1, 0, 0);
          } else {
            const bounds = stage.getBoundingClientRect();
            const offsetX = bounds.width / 2 - (event.clientX - bounds.left);
            const offsetY = bounds.height / 2 - (event.clientY - bounds.top);
            setVisualZoom(1.65, offsetX * 0.55, offsetY * 0.55);
          }
          return;
        }
        lastTapAt = now;
        lastTapPos = { x: event.clientX, y: event.clientY };

        if (visualZoom > 1.02) {
          panOrigin = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            basePanX: panX,
            basePanY: panY,
          };
          gesture = null;
          return;
        }

        const bounds = stage.getBoundingClientRect();
        const x = event.clientX - bounds.left;
        const y = event.clientY - bounds.top;
        if (y > bounds.height - 96 && (x < 96 || x > bounds.width - 96)) return;
        gesture = { id: event.pointerId, x: event.clientX, y: event.clientY };
      },
      { signal }
    );

    window.addEventListener(
      'pointermove',
      (event) => {
        if (!activePointers.has(event.pointerId)) return;
        activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

        if (activePointers.size === 2 && pinchStartDist > 10 && readerSettings.zoom_controls) {
          const pts = Array.from(activePointers.values());
          const curDist = computePinchDistance(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
          setVisualZoom(pinchStartScale * (curDist / pinchStartDist));
          return;
        }

        if (panOrigin?.id === event.pointerId && visualZoom > 1.02) {
          const dx = event.clientX - panOrigin.startX;
          const dy = event.clientY - panOrigin.startY;
          setVisualZoom(visualZoom, panOrigin.basePanX + dx, panOrigin.basePanY + dy);
        }
      },
      { signal }
    );

    const endPointer = (event: PointerEvent, allowSwipe: boolean) => {
      activePointers.delete(event.pointerId);
      if (panOrigin?.id === event.pointerId) panOrigin = null;
      if (activePointers.size < 2) {
        pinchStartDist = 0;
      }
      if (gesture?.id === event.pointerId) {
        const distance = event.clientX - gesture.x;
        const rise = event.clientY - gesture.y;
        gesture = null;
        if (
          allowSwipe &&
          !pinchedThisTouch &&
          mode === 'reader' &&
          readerSettings.swipe_navigation &&
          visualZoom <= 1.02 &&
          !turning &&
          Math.abs(distance) > 50 &&
          Math.abs(distance) > Math.abs(rise) * 1.25
        ) {
          step(distance < 0 ? 'next' : 'previous');
        }
      }
      if (activePointers.size === 0) {
        pinchedThisTouch = false;
      }
    };

    window.addEventListener('pointerup', (event) => endPointer(event, true), { signal });
    window.addEventListener('pointercancel', (event) => endPointer(event, false), { signal });
  }

  root.addEventListener(
    'click',
    (event) => {
      const target = event.target as HTMLElement | null;
      const languageButton = target?.closest<HTMLElement>('[data-language]');
      if (languageButton?.dataset.language) {
        const nextLang = languageButton.dataset.language === 'en' ? 'en' : 'bn';
        const changed = nextLang !== language;
        language = nextLang;
        renderLanguage();
        if (changed && mode === 'reader') rebuildFixedPageLayout();
        callbacks?.onLanguageChange?.(nextLang);
        return;
      }
      const openButton = target?.closest<HTMLElement>('[data-open]');
      if (openButton?.dataset.open) {
        const openTarget = openButton.dataset.open as 'reader' | 'writer' | 'sample';
        openCover(openTarget);
        return;
      }
      const viewButton = target?.closest<HTMLElement>('[data-tab]');
      if (viewButton?.dataset.tab && (isSample || viewButton.dataset.tab !== mode)) {
        showMode(viewButton.dataset.tab as 'reader' | 'writer');
      }
    },
    { signal }
  );

  qs('close-book').addEventListener(
    'click',
    () => {
      closeReaderOverlay();
    },
    { signal }
  );

  root.querySelector('[data-sb-id="immersive-close-x"]')?.addEventListener(
    'click',
    () => {
      closeReaderOverlay();
    },
    { signal }
  );

  root.querySelector<HTMLButtonElement>('[data-sb-id="reader-controls-toggle"]')?.addEventListener(
    'click',
    (event) => {
      const btn = event.currentTarget as HTMLButtonElement;
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!expanded));
      interior.classList.toggle('show-secondary-tools', !expanded);
    },
    { signal }
  );

  root.querySelector('[data-sb-id="continue-reading-resume"]')?.addEventListener(
    'click',
    () => {
      const banner = root.querySelector<HTMLElement>('[data-sb-id="continue-reading-banner"]');
      const target = Number(banner?.dataset.savedFolio || '0');
      continueBannerDismissed = true;
      if (banner) banner.hidden = true;
      if (target > 1) navigateTo(target);
    },
    { signal }
  );

  root.querySelector('[data-sb-id="continue-reading-restart"]')?.addEventListener(
    'click',
    () => {
      const banner = root.querySelector<HTMLElement>('[data-sb-id="continue-reading-banner"]');
      continueBannerDismissed = true;
      if (banner) banner.hidden = true;
      saveCurrentFolioProgress(1, pages.length);
      navigateTo(1);
    },
    { signal }
  );

  window.addEventListener(
    'popstate',
    () => {
      if (ignorePopstateOnce) {
        ignorePopstateOnce = false;
        return;
      }
      if (mode === 'reader') {
        closeReaderOverlay({ fromPopstate: true });
      }
    },
    { signal }
  );

  qs('index-button').addEventListener(
    'click',
    () => {
      renderIndexFilterDialog();
      sampleIndex.showModal();
      indexSearchInput.focus();
    },
    { signal }
  );

  indexSearchInput.addEventListener(
    'input',
    () => {
      indexFilter.query = indexSearchInput.value;
      renderIndexFilterDialog();
    },
    { signal }
  );

  indexSearchClear.addEventListener(
    'click',
    () => {
      indexFilter.query = '';
      renderIndexFilterDialog();
      indexSearchInput.focus();
    },
    { signal }
  );

  indexRolePills.addEventListener(
    'click',
    (event) => {
      const pill = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-filter-role]');
      if (!pill?.dataset.filterRole) return;
      indexFilter.role = pill.dataset.filterRole as 'all' | 'former' | 'current' | 'teacher';
      renderIndexFilterDialog();
    },
    { signal }
  );

  indexCategorySelect.addEventListener(
    'change',
    () => {
      indexFilter.category = indexCategorySelect.value;
      renderIndexFilterDialog();
    },
    { signal }
  );

  indexPeriodSelect.addEventListener(
    'change',
    () => {
      indexFilter.period = indexPeriodSelect.value;
      renderIndexFilterDialog();
    },
    { signal }
  );

  indexSortSelect.addEventListener(
    'change',
    () => {
      indexFilter.sort = indexSortSelect.value as 'folio' | 'newest' | 'oldest' | 'title';
      renderIndexFilterDialog();
    },
    { signal }
  );

  indexVoiceToggle.addEventListener(
    'click',
    () => {
      indexFilter.voiceOnly = !indexFilter.voiceOnly;
      renderIndexFilterDialog();
    },
    { signal }
  );

  indexResetBtn.addEventListener('click', resetIndexFilters, { signal });
  qs('index-empty-reset').addEventListener('click', resetIndexFilters, { signal });

  indexJumpFolio1.addEventListener(
    'click',
    () => {
      sampleIndex.close();
      navigateTo(1);
    },
    { signal }
  );

  sampleIndex.addEventListener(
    'click',
    (event) => {
      if (event.target === sampleIndex) sampleIndex.close();
    },
    { signal }
  );

  dialog.addEventListener(
    'click',
    (event) => {
      if (event.target === dialog) dialog.close();
    },
    { signal }
  );

  qs('previous').addEventListener('click', () => step('previous'), { signal });
  qs('next').addEventListener('click', () => step('next'), { signal });
  qs('sound').addEventListener(
    'click',
    () => {
      sound = !sound;
      updateSoundButton();
      if (sound) playPaperSound('settle');
      else stopPaperSounds();
    },
    { signal }
  );

  root.querySelector('[data-sb-id="fullscreen-btn"]')?.addEventListener(
    'click',
    () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => undefined);
      } else {
        root.requestFullscreen?.().catch(() => undefined);
      }
    },
    { signal }
  );

  root.querySelector<HTMLSelectElement>('[data-sb-id="jump-to-page"]')?.addEventListener(
    'change',
    (event) => {
      const targetFolio = Number((event.target as HTMLSelectElement).value);
      if (targetFolio) navigateTo(targetFolio);
    },
    { signal }
  );

  root.querySelector<HTMLSelectElement>('[data-sb-id="jump-to-chapter"]')?.addEventListener(
    'change',
    (event) => {
      const targetFolio = Number((event.target as HTMLSelectElement).value);
      if (targetFolio) navigateTo(targetFolio);
    },
    { signal }
  );

  const applyZoom = (delta: number) => {
    if (!readerSettings.zoom_controls) return;
    zoomScale = Math.min(1.25, Math.max(0.92, Number((zoomScale + delta * 0.3).toFixed(2))));
    root.style.setProperty('--book-zoom', String(zoomScale));
    setVisualZoom(visualZoom + delta);
  };
  root.querySelector('[data-sb-id="zoom-in"]')?.addEventListener('click', () => applyZoom(0.2), { signal });
  root.querySelector('[data-sb-id="zoom-out"]')?.addEventListener('click', () => applyZoom(-0.2), { signal });
  root.querySelector('[data-sb-id="zoom-reset"]')?.addEventListener(
    'click',
    () => {
      zoomScale = 1;
      root.style.setProperty('--book-zoom', '1');
      setVisualZoom(1, 0, 0);
    },
    { signal }
  );

  form.addEventListener('submit', (e) => saveEntry(e as SubmitEvent), { signal });
  voiceButton.addEventListener(
    'click',
    () => {
      if (voiceCapture) stopVoiceRecording();
      else void startVoiceRecording();
    },
    { signal }
  );

  qs('voice-remove').addEventListener(
    'click',
    () => {
      voiceDraft = null;
      voiceStatus = '';
      renderVoiceControls();
      voiceButton.focus();
    },
    { signal }
  );

  dialog.addEventListener(
    'close',
    () => {
      activeDialogEntry = null;
      dialog.querySelector<HTMLAudioElement>('.entry-voice audio')?.pause();
      if (typeof window !== 'undefined' && window.location.search.includes('read=')) {
        const sp = new URLSearchParams(window.location.search);
        sp.delete('read');
        const nextSearch = sp.toString();
        window.history.replaceState(
          {},
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
        );
      }
    },
    { signal }
  );

  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stopVoiceRecording();
    },
    { signal }
  );
  window.addEventListener('pagehide', () => stopVoiceRecording(), { signal });

  function updateMemoryInput(event: Event): void {
    const inputEvent = event as InputEvent;
    if (inputEvent.isComposing) return;
    const clipped = event.target === fields.memory && constrainMemory();
    if (!photoBusy) setStatus(clipped ? 'limitReached' : '');
    updateForm();
  }

  form.addEventListener(
    'input',
    (event) => {
      if (event.target !== photoInput) updateMemoryInput(event);
    },
    { signal }
  );
  fields.memory.addEventListener(
    'beforeinput',
    (event) => {
      if (!event.isComposing && event.inputType.startsWith('insert') && event.data) {
        fitMemoryInsertion(event, event.data);
      }
    },
    { signal }
  );
  fields.memory.addEventListener(
    'paste',
    (event) => {
      fitMemoryInsertion(event, event.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n'));
    },
    { signal }
  );
  fields.memory.addEventListener('compositionend', updateMemoryInput, { signal });
  form.addEventListener(
    'change',
    (event) => {
      if (event.target !== photoInput) updateForm();
    },
    { signal }
  );
  photoInput.addEventListener(
    'change',
    () => {
      const files = Array.from(photoInput.files || []);
      photoInput.value = '';
      void addPhotos(files);
    },
    { signal }
  );

  const photoField = qs('photo-field');
  photoField.addEventListener(
    'dragover',
    (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      const canAdd = !photoInput.disabled;
      event.dataTransfer.dropEffect = canAdd ? 'copy' : 'none';
      photoField.classList.toggle('accepting-drop', canAdd);
    },
    { signal }
  );
  photoField.addEventListener(
    'dragleave',
    (event) => {
      if (!photoField.contains(event.relatedTarget as Node | null)) {
        photoField.classList.remove('accepting-drop');
      }
    },
    { signal }
  );
  photoField.addEventListener(
    'drop',
    (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      photoField.classList.remove('accepting-drop');
      void addPhotos(Array.from(event.dataTransfer.files));
    },
    { signal }
  );

  photoSlots.addEventListener(
    'click',
    (event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-remove], [data-promote]');
      if (!target) return;
      if (!photoBusy) setStatus('');
      if (target.dataset.promote !== undefined) {
        const from = Number(target.dataset.promote);
        if (movePhoto(from, 0)) photoSlots.querySelector<HTMLElement>('[data-promote="0"]')?.focus();
        return;
      }
      const index = Number(target.dataset.remove);
      photos.splice(index, 1);
      renderPhotos();
      renderPreview();
      const nextControl = photoSlots.querySelector<HTMLElement>(
        `[data-remove="${Math.min(index, photos.length - 1)}"]`
      );
      (nextControl || photoInput).focus();
    },
    { signal }
  );

  document.addEventListener(
    'keydown',
    (event) => {
      if (mode !== 'reader' || dialog.open || sampleIndex.open || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      if (event.key === 'Escape' && mode === 'reader') {
        event.preventDefault();
        closeReaderOverlay();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        step(event.key === 'ArrowLeft' ? 'previous' : 'next');
      }
    },
    { signal }
  );

  if (window.ResizeObserver) {
    resizeObserver = new ResizeObserver(() => {
      if (mode !== 'reader' || destroyed) return;
      const dimensions = readerDimensions();
      const signature = JSON.stringify(dimensions);
      if (signature === layoutSize) return;
      interior.setAttribute('data-device-class', dimensions.deviceClass);
      interior.setAttribute('data-page-mode', dimensions.doublePage ? 'double' : 'single');
      layoutSize = signature;
      rebuildFixedPageLayout(dimensions);
    });
    resizeObserver.observe(stage);
  }

  document.fonts?.ready.then(() => {
    if (!destroyed && mode === 'reader') rebuildFixedPageLayout();
  });

  initPageCornerDragPhysics();
  initPhotoSorting();
  renderLanguage();

  return {
    setLanguage(nextLang: BookLanguage) {
      if (destroyed) return;
      const changed = nextLang !== language;
      language = nextLang;
      renderLanguage();
      if (changed && mode === 'reader') rebuildFixedPageLayout();
    },
    setReaderSettings(nextSettings: SouvenirReaderSettings) {
      if (destroyed) return;
      readerSettings = { ...DEFAULT_SOUVENIR_READER_SETTINGS, ...nextSettings };
      if (mode === 'reader') {
        if (!readerSettings.immersive_mobile_reader) {
          setBackgroundSiteInert(false);
        } else {
          openImmersiveOverlay();
        }
        rebuildFixedPageLayout();
      }
    },
    openReader(target: 'reader' | 'sample' = 'reader') {
      if (destroyed) return;
      if (mode === 'reader' && (target === 'sample') === isSample) return;
      openCover(target);
    },
    closeReader() {
      if (destroyed || mode === 'cover') return;
      closeReaderOverlay();
    },
    setPublishedCatalog(
      catalog: PublicSouvenirCatalogResponse,
      categoriesList: SouvenirCategory[],
      sampleFallback = true
    ) {
      if (destroyed) return;
      showSampleFallback = sampleFallback;
      publishedPageModels = catalog.pages || [];
      publishedChapters = catalog.chapters || [];
      publishedAssignments = catalog.pageAssignments || [];
      bookConfig = catalog.bookConfig || null;
      if (categoriesList.length > 0) {
        const nextCats = new Map(CATEGORIES);
        for (const c of categoriesList) {
          nextCats.set(c.id, { bn: c.nameBn, en: c.nameEn, seal: c.sealNumber || 1 });
        }
        activeCategoryMap = nextCats;
      }
      rawSubmissionsById.clear();
      for (const item of catalog.items || []) {
        rawSubmissionsById.set(item.id, item);
      }
      entries = Array.from(rawSubmissionsById.values()).map(mapBackendSubmissionToEntry);
      renderCounter();
      if (mode === 'reader') rebuildFixedPageLayout();
      if (pendingOpenTrackingId) {
        const idToOpen = pendingOpenTrackingId;
        pendingOpenTrackingId = null;
        this.openEntryByTrackingId(idToOpen);
      }
    },
    appendPublishedItems(moreItems: SouvenirSubmission[]) {
      if (destroyed || !moreItems.length) return;
      let added = false;
      for (const item of moreItems) {
        if (!rawSubmissionsById.has(item.id)) {
          rawSubmissionsById.set(item.id, item);
          added = true;
        }
      }
      if (!added) return;
      entries = Array.from(rawSubmissionsById.values()).map(mapBackendSubmissionToEntry);
      renderCounter();
      if (mode === 'reader') rebuildFixedPageLayout();
    },
    openEntryByTrackingId(trackingId: string) {
      if (destroyed || !trackingId) return;
      const cleanId = trackingId.trim();
      const upper = cleanId.toUpperCase();
      if (entries.length === 0) {
        pendingOpenTrackingId = cleanId;
        return;
      }
      const match = entries.find(
        (e) => (e.trackingId && e.trackingId.toUpperCase() === upper) || e.id === cleanId
      );
      if (match) {
        openEntryPageInBook(match);
        openEntry(match);
      }
    },
    destroy() {
      destroyed = true;
      abortController.abort();
      window.clearTimeout(navigationTimer);
      window.clearTimeout(coverTimer);
      window.clearTimeout(progressSaveTimer);
      setBackgroundSiteInert(false);
      stopVoiceRecording();
      stopPaperSounds();
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => undefined);
      }
      resizeObserver?.disconnect();
      endPhotoDrag();
      activeAudioRevokers.forEach((fn) => fn());
      activeAudioRevokers.length = 0;
      destroyTurnEngine();
    },
  };
}
