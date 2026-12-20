import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  FileText,
  PenSquare,
  RotateCcw,
  Search,
  Share2,
  Star,
  Volume2,
  X,
} from 'lucide-react';
import { Language } from '../../types';
import {
  SouvenirAttachment,
  SouvenirBookPresentationConfig,
  SouvenirCategory,
  SouvenirChapterModel,
  SouvenirContributorType,
  SouvenirPageAssignmentMeta,
  SouvenirPageModel,
  SouvenirSubmission,
} from '../../types/souvenir';
import { resolvePlayableAudioUrl, sanitizeSouvenirHtml } from '../../utils/souvenirMedia';
import { BOOK_DEMO } from './souvenirDemoData';

export interface MagazineStoryItem {
  id: string;
  trackingId?: string;
  title: string;
  author: string;
  contributorType: SouvenirContributorType;
  batchOrClass: string;
  categoryId: string;
  contentHtml?: string;
  contentPlain: string;
  photos: Array<{ url: string; alt: string; fileName?: string; width?: number | null; height?: number | null }>;
  audio?: { url: string; fileName?: string; durationSeconds?: number | null } | null;
  documents: Array<{ url: string; fileName: string; mimeType?: string }>;
  isFeatured: boolean;
  displayPosition: number;
  assignedPageId?: string | null;
  isPoetry: boolean;
  isDemo?: boolean;
}

interface MagazineChapterSection {
  id: string;
  romanNumeral: string;
  kicker: string;
  title: string;
  subtitle?: string;
  introText?: string;
  items: MagazineStoryItem[];
}

export interface SouvenirMagazineReaderProps {
  language: Language;
  submissions: SouvenirSubmission[];
  categories: SouvenirCategory[];
  chapters: SouvenirChapterModel[];
  pages: SouvenirPageModel[];
  pageAssignments: SouvenirPageAssignmentMeta[];
  bookConfig: SouvenirBookPresentationConfig | null;
  showSampleWhenEmpty: boolean;
  forceSamplePreview: boolean;
  isLoading: boolean;
  highlightedTrackingId?: string | null;
  onWriteMemory: () => void;
  onExitSamplePreview?: () => void;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

function toBnDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)] ?? d);
}

function formatNumber(value: string | number, isBn: boolean): string {
  return isBn ? toBnDigits(value) : String(value);
}

function toRoman(value: number): string {
  let remaining = Math.max(1, value);
  let label = '';
  const pairs: Array<[number, string]> = [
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

function normalizeSearch(value: string): string {
  return value
    .replace(/[০-৯]/g, (digit) => String(BN_DIGITS.indexOf(digit)))
    .toLowerCase()
    .trim();
}

function getContributorRoleGroup(type: SouvenirContributorType): 'former' | 'current' | 'teacher' | 'other' {
  if (type === 'alumni') return 'former';
  if (type === 'current_student') return 'current';
  if (type === 'current_teacher' || type === 'former_teacher') return 'teacher';
  return 'other';
}

function formatClassLabel(raw: string, isBn: boolean): string {
  const clean = raw.trim();
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'hsc1' || lower === 'hsc 1st year') {
    return isBn ? 'এইচএসসি ১ম বর্ষ' : 'HSC 1st Year';
  }
  if (lower === 'hsc2' || lower === 'hsc 2nd year') {
    return isBn ? 'এইচএসসি ২য় বর্ষ' : 'HSC 2nd Year';
  }
  if (/^\d{1,2}$/.test(clean)) {
    return isBn ? `শ্রেণি ${toBnDigits(clean)}` : `Class ${clean}`;
  }
  return isBn ? toBnDigits(clean) : clean;
}

function formatAuthorByline(item: MagazineStoryItem, isBn: boolean): { name: string; detail: string } {
  const name = item.author.trim();
  const raw = (item.batchOrClass || '').trim();
  let detail = '';

  if (item.contributorType === 'alumni') {
    if (raw) {
      const hasPrefix = /^(ssc|এসএসসি|batch|ব্যাচ)/i.test(raw);
      detail = hasPrefix
        ? isBn
          ? toBnDigits(raw)
          : raw
        : isBn
          ? `ব্যাচ ${toBnDigits(raw)}`
          : `Batch ${raw}`;
    } else {
      detail = isBn ? 'প্রাক্তন শিক্ষার্থী' : 'Former student';
    }
  } else if (item.contributorType === 'current_student') {
    detail = raw
      ? formatClassLabel(raw, isBn)
      : isBn
        ? 'বর্তমান শিক্ষার্থী'
        : 'Current student';
  } else if (item.contributorType === 'current_teacher') {
    const base = isBn ? 'শিক্ষক' : 'Teacher';
    detail = raw ? `${base} · ${isBn ? toBnDigits(raw) : raw}` : base;
  } else if (item.contributorType === 'former_teacher') {
    const base = isBn ? 'প্রাক্তন শিক্ষক' : 'Former teacher';
    detail = raw ? `${base} · ${isBn ? toBnDigits(raw) : raw}` : base;
  } else if (item.contributorType === 'guardian') {
    const base = isBn ? 'অভিভাবক' : 'Guardian';
    detail = raw ? `${base} · ${isBn ? toBnDigits(raw) : raw}` : base;
  } else if (raw) {
    detail = isBn ? toBnDigits(raw) : raw;
  }

  return { name, detail };
}

function detectPoetryItem(categoryId: string, title: string, contentPlain: string, contentHtml?: string): boolean {
  const catLower = (categoryId || '').toLowerCase();
  const titleLower = (title || '').toLowerCase();
  if (
    catLower.includes('poem') ||
    catLower.includes('poet') ||
    titleLower.includes('কবিতা') ||
    titleLower.includes('poem')
  ) {
    return true;
  }
  const brCount = ((contentHtml || '').match(/<br\s*\/?>|<\/p>/gi) || []).length;
  const lineCount = (contentPlain || '').split(/\n/).filter((l) => l.trim().length > 0).length;
  if (brCount >= 6 || lineCount >= 6) {
    const avgLen = contentPlain.length / Math.max(brCount, lineCount, 1);
    return avgLen < 46 && contentPlain.length < 1800;
  }
  return false;
}

function hasMeaningfulRichHtml(html?: string): boolean {
  if (!html) return false;
  return /<(p|br|b|strong|i|em|u|h2|h3|ul|ol|li|blockquote|img)\b/i.test(html);
}

function mapSubmissionToMagazineItem(sub: SouvenirSubmission): MagazineStoryItem {
  const atts: SouvenirAttachment[] = Array.isArray(sub.attachments) ? sub.attachments : [];
  const imageAtts = atts
    .filter((a) => ['author_photo', 'supporting_image', 'inline_image'].includes(a.attachmentRole))
    .map((a) => ({
      url: a.signedUrl || a.signedThumbnailUrl || '',
      alt: sub.title || a.fileName || 'Souvenir photograph',
      fileName: a.fileName,
      width: a.width ?? null,
      height: a.height ?? null,
    }))
    .filter((img) => Boolean(img.url));

  const audioAtt = atts.find((a) => a.attachmentRole === 'audio' && a.signedUrl);
  const docs = atts
    .filter((a) => a.attachmentRole === 'document' && a.signedUrl)
    .map((a) => ({
      url: a.signedUrl as string,
      fileName: a.fileName || 'Document',
      mimeType: a.mimeType,
    }));

  const fullPlain = (sub.contentPlain || sub.excerpt || '').trim();
  const safeHtml = sub.contentHtml ? sanitizeSouvenirHtml(sub.contentHtml) : undefined;

  return {
    id: sub.id,
    trackingId: sub.trackingId,
    title: (sub.title || '').trim(),
    author: (sub.contributorName || '').trim(),
    contributorType: sub.contributorType,
    batchOrClass: (sub.sscBatch || '').trim(),
    categoryId: sub.categoryId || 'other',
    contentHtml: safeHtml,
    contentPlain: fullPlain,
    photos: imageAtts,
    audio: audioAtt?.signedUrl
      ? {
          url: audioAtt.signedUrl,
          fileName: audioAtt.fileName,
          durationSeconds: audioAtt.audioDurationSeconds ?? null,
        }
      : null,
    documents: docs,
    isFeatured: Boolean(sub.isFeatured),
    displayPosition: Number(sub.displayPosition || 0),
    assignedPageId: sub.assignedPageId || null,
    isPoetry: detectPoetryItem(sub.categoryId, sub.title, fullPlain, safeHtml),
  };
}

function buildDemoChapters(isBn: boolean): MagazineChapterSection[] {
  let globalIdx = 0;
  return BOOK_DEMO.chapters.map((chapter, cIdx) => {
    const items: MagazineStoryItem[] = chapter.memories.map(
      ([category, role, year, titleBn, titleEn, authorBn, authorEn, memoryBn, memoryEn], mIdx) => {
        const image = BOOK_DEMO.photos[globalIdx];
        const contributorType: SouvenirContributorType =
          role === 'teacher' ? 'current_teacher' : role === 'current' ? 'current_student' : 'alumni';
        const title = isBn ? titleBn : titleEn;
        const body = isBn ? memoryBn : memoryEn;
        const item: MagazineStoryItem = {
          id: `sample-${globalIdx}`,
          title,
          author: isBn ? authorBn : authorEn,
          contributorType,
          batchOrClass: year,
          categoryId: category,
          contentPlain: body,
          photos: image ? [{ url: image, alt: title }] : [],
          audio: null,
          documents: [],
          isFeatured: mIdx === 0,
          displayPosition: globalIdx,
          isPoetry: false,
          isDemo: true,
        };
        globalIdx += 1;
        return item;
      }
    );

    return {
      id: `demo-chapter-${cIdx + 1}`,
      romanNumeral: toRoman(cIdx + 1),
      kicker: isBn ? 'স্মৃতিলিপি' : 'Souvenirs',
      title: isBn ? chapter.bn : chapter.en,
      items,
    };
  });
}

function splitChapterFlow(items: MagazineStoryItem[]): Array<
  | { kind: 'feature'; item: MagazineStoryItem; reverse: boolean }
  | { kind: 'columns'; items: MagazineStoryItem[] }
> {
  const blocks: Array<
    | { kind: 'feature'; item: MagazineStoryItem; reverse: boolean }
    | { kind: 'columns'; items: MagazineStoryItem[] }
  > = [];
  let columnBuffer: MagazineStoryItem[] = [];
  let featureToggle = 0;

  const flushColumns = () => {
    if (columnBuffer.length === 1) {
      // A lone short story looks far more balanced as a dignified full-width editorial row than half an empty row
      blocks.push({
        kind: 'feature',
        item: columnBuffer[0],
        reverse: featureToggle % 2 === 1,
      });
      featureToggle += 1;
      columnBuffer = [];
    } else if (columnBuffer.length >= 2) {
      blocks.push({ kind: 'columns', items: columnBuffer });
      columnBuffer = [];
    }
  };

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const isLong = item.contentPlain.length > 520;
    const hasRichMedia = item.photos.length >= 2 || item.documents.length > 0 || Boolean(item.audio);
    const shouldFeature = idx === 0 || item.isFeatured || isLong || hasRichMedia;

    if (shouldFeature) {
      flushColumns();
      blocks.push({
        kind: 'feature',
        item,
        reverse: featureToggle % 2 === 1,
      });
      featureToggle += 1;
    } else {
      columnBuffer.push(item);
    }
  }
  flushColumns();
  return blocks;
}

const DEFAULT_CATEGORY_LABELS: Record<string, { bn: string; en: string; seal: number }> = {
  'golden-memories': { bn: 'স্কুলের সোনালি স্মৃতি', en: 'Golden School Memories', seal: 1 },
  'personal-experience': { bn: 'ব্যক্তিগত অভিজ্ঞতা', en: 'Personal Experiences', seal: 2 },
  teachers: { bn: 'শিক্ষকদের কথা', en: 'About Teachers', seal: 3 },
  students: { bn: 'শিক্ষার্থীদের কথা', en: 'About Students', seal: 4 },
  friendship: { bn: 'বন্ধুত্ব ও আড্ডার গল্প', en: 'Friendship and Conversations', seal: 5 },
  'classroom-mischief': { bn: 'ক্লাসরুম ও দুষ্টুমি', en: 'Classroom Mischief', seal: 6 },
  'funny-events': { bn: 'মজার ও অদ্ভুত ঘটনা', en: 'Funny and Unusual Events', seal: 7 },
  farewell: { bn: 'বিদায় বেলার অনুভূতি', en: 'Farewell Reflections', seal: 8 },
};

function MagazineAudioPlayer({
  src,
  durationSeconds,
  isBn,
}: {
  src: string;
  durationSeconds?: number | null;
  isBn: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [playableUrl, setPlayableUrl] = useState<string>('');
  const [shouldLoad, setShouldLoad] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || shouldLoad) return;
    if (typeof IntersectionObserver !== 'function') {
      setShouldLoad(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: '280px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldLoad]);

  useEffect(() => {
    if (!shouldLoad || !src) return;
    let active = true;
    let revokeFn: (() => void) | null = null;
    if (src.startsWith('http')) {
      void resolvePlayableAudioUrl(src).then(({ url, revoke }) => {
        if (!active) {
          revoke();
          return;
        }
        revokeFn = revoke;
        setPlayableUrl(url);
      });
    } else {
      setPlayableUrl(src);
    }
    return () => {
      active = false;
      revokeFn?.();
    };
  }, [shouldLoad, src]);

  const durLabel =
    durationSeconds && durationSeconds > 0
      ? `${formatNumber(Math.floor(durationSeconds / 60), isBn)}:${formatNumber(
          String(Math.round(durationSeconds % 60)).padStart(2, '0'),
          isBn
        )}`
      : null;

  return (
    <div ref={containerRef} className="mag-audio-card">
      <div className="mag-audio-head">
        <Volume2 className="w-4 h-4 mag-audio-icon" aria-hidden="true" />
        <span className="mag-audio-label">{isBn ? 'ভয়েস রেকর্ডিং' : 'Voice Recording'}</span>
        {durLabel && <span className="mag-audio-duration">{durLabel}</span>}
      </div>
      {playableUrl ? (
        <audio
          controls
          preload="metadata"
          src={playableUrl}
          className="mag-audio-player"
          aria-label={isBn ? 'ভয়েস রেকর্ডিং' : 'Voice Recording'}
        />
      ) : (
        <p className="mag-audio-loading">{isBn ? 'অডিও প্রস্তুত হচ্ছে…' : 'Preparing audio…'}</p>
      )}
    </div>
  );
}

function MagazineStoryArticle({
  item,
  variant,
  reverse,
  isBn,
  categoryMap,
  isHighlighted,
  showDropcap,
}: {
  item: MagazineStoryItem;
  variant: 'feature' | 'column';
  reverse?: boolean;
  isBn: boolean;
  categoryMap: Map<string, { bn: string; en: string; seal: number }>;
  isHighlighted: boolean;
  showDropcap: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const { name, detail } = formatAuthorByline(item, isBn);
  const catMeta = categoryMap.get(item.categoryId);
  const hasRich = hasMeaningfulRichHtml(item.contentHtml);
  const isLongProse = item.contentPlain.length > 1000 || item.photos.length >= 2;
  const sideBySide = variant === 'feature' && item.photos.length === 1 && !isLongProse && !item.isPoetry;
  const firstChar = item.contentPlain.trim().charAt(0);
  const safeEnglishDropcap =
    !isBn && !hasRich && !item.isPoetry && item.contentPlain.length >= 90 && /^[A-Za-z]$/.test(firstChar);
  const useDropcap = showDropcap && safeEnglishDropcap;

  const handleCopyLink = async () => {
    if (!item.trackingId || typeof window === 'undefined') return;
    const shareUrl = `${window.location.origin}/souvenir?read=${encodeURIComponent(item.trackingId)}`;
    let ok = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareUrl);
        ok = true;
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <article
      id={item.trackingId ? `memory-${item.trackingId}` : `memory-${item.id}`}
      className={[
        'mag-story',
        variant === 'feature' ? 'mag-story-feature' : 'mag-story-column',
        sideBySide ? 'mag-story-side' : '',
        sideBySide && reverse ? 'mag-story-reverse' : '',
        item.isPoetry ? 'mag-story-poetry' : '',
        item.isFeatured ? 'mag-story-is-featured' : '',
        isHighlighted ? 'mag-story-highlighted' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Single primary photo: framed generously without cropping or clicking */}
      {item.photos.length === 1 && (
        <figure className="mag-figure mag-figure-single">
          <div className="mag-photo-frame">
            <img
              src={item.photos[0].url}
              alt={item.photos[0].alt || item.title}
              loading="lazy"
              decoding="async"
              className="mag-photo"
            />
          </div>
        </figure>
      )}

      <div className="mag-story-body-col">
        {/* Badges row when featured or categorized */}
        {(item.isFeatured || catMeta) && (
          <div className="mag-story-eyebrow">
            {item.isFeatured && (
              <span className="mag-featured-tag">
                <Star className="w-3 h-3" aria-hidden="true" />
                {isBn ? 'বিশেষ নির্বাচিত' : 'Featured'}
              </span>
            )}
            {catMeta && (
              <span className="mag-category-tag">
                <span className="mag-category-seal" aria-hidden="true">
                  {formatNumber(catMeta.seal, isBn)}
                </span>
                <span>{isBn ? catMeta.bn : catMeta.en}</span>
              </span>
            )}
          </div>
        )}

        {/* Complete Title — never truncated, never a button/link */}
        <h3 className="mag-story-title">{item.title}</h3>

        {/* Complete Author Name + Batch / Class / Designation */}
        <div className="mag-story-meta">
          <p className="mag-story-byline">
            <span className="mag-author-name">{name}</span>
            {detail && (
              <>
                <span className="mag-meta-dot" aria-hidden="true">
                  ·
                </span>
                <span className="mag-author-detail">{detail}</span>
              </>
            )}
          </p>
          {item.trackingId && (
            <button
              type="button"
              onClick={handleCopyLink}
              className="mag-share-btn"
              title={isBn ? 'এই লেখার লিংক কপি করুন' : 'Copy link to this memory'}
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3" aria-hidden="true" />
                  <span>{isBn ? 'কপি হয়েছে' : 'Copied'}</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3 h-3" aria-hidden="true" />
                  <span>{isBn ? 'লিংক' : 'Link'}</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Complete Description / Content — zero truncation, zero ellipsis */}
        {hasRich && item.contentHtml ? (
          <div
            className="mag-story-content souvenir-rich-html"
            dangerouslySetInnerHTML={{ __html: item.contentHtml }}
          />
        ) : (
          <div
            className={[
              'mag-story-content',
              useDropcap ? 'mag-has-dropcap' : '',
              item.isPoetry ? 'mag-is-verse' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {item.contentPlain.split(/\n{2,}/).map((para, pIdx) => (
              <p key={pIdx}>{para.trim()}</p>
            ))}
          </div>
        )}

        {/* Multiple images: display ALL photos directly without click-to-view tabs/modals */}
        {item.photos.length > 1 && (
          <div className={`mag-photo-grid mag-photo-count-${Math.min(item.photos.length, 4)}`}>
            {item.photos.map((photo, pIdx) => (
              <figure key={`${item.id}-photo-${pIdx}`} className="mag-figure">
                <div className="mag-photo-frame">
                  <img
                    src={photo.url}
                    alt={photo.alt || `${item.title} (${pIdx + 1})`}
                    loading="lazy"
                    decoding="async"
                    className="mag-photo"
                  />
                </div>
              </figure>
            ))}
          </div>
        )}

        {/* Attached voice audio player rendered directly inline */}
        {item.audio?.url && (
          <MagazineAudioPlayer
            src={item.audio.url}
            durationSeconds={item.audio.durationSeconds}
            isBn={isBn}
          />
        )}

        {/* Attached documents rendered directly inline */}
        {item.documents.length > 0 && (
          <div className="mag-docs-wrap">
            <p className="mag-docs-title">{isBn ? 'সংযুক্ত ডকুমেন্টসমূহ' : 'Attached Documents'}</p>
            <div className="mag-docs-list">
              {item.documents.map((doc, dIdx) => (
                <a
                  key={`${item.id}-doc-${dIdx}`}
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mag-doc-link"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{doc.fileName}</span>
                </a>
              ))}
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

export function SouvenirMagazineReader({
  language,
  submissions,
  categories,
  chapters,
  pages,
  pageAssignments,
  bookConfig,
  showSampleWhenEmpty,
  forceSamplePreview,
  isLoading,
  highlightedTrackingId,
  onWriteMemory,
  onExitSamplePreview,
}: SouvenirMagazineReaderProps) {
  const isBn = language === 'bn';
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | 'former' | 'current' | 'teacher'>('all');

  const categoryMap = useMemo(() => {
    const map = new Map<string, { bn: string; en: string; seal: number }>(
      Object.entries(DEFAULT_CATEGORY_LABELS)
    );
    categories.forEach((cat, idx) => {
      map.set(cat.id, {
        bn: cat.nameBn,
        en: cat.nameEn,
        seal: cat.sealNumber || idx + 1,
      });
    });
    return map;
  }, [categories]);

  const isSampleMode = forceSamplePreview || (submissions.length === 0 && showSampleWhenEmpty);

  // Build ordered full-content chapter sections — EVERY published submission appears ONCE in FULL.
  const allChapterSections = useMemo<MagazineChapterSection[]>(() => {
    if (isSampleMode) {
      return buildDemoChapters(isBn);
    }

    if (submissions.length === 0) return [];

    // Deduplicate submissions by id just in case
    const byId = new Map<string, MagazineStoryItem>();
    for (const sub of submissions) {
      if (!byId.has(sub.id)) {
        byId.set(sub.id, mapSubmissionToMagazineItem(sub));
      }
    }

    const sortItems = (list: MagazineStoryItem[]) =>
      [...list].sort((a, b) => {
        if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
        return (a.displayPosition || 0) - (b.displayPosition || 0);
      });

    // If editorial chapters / pages are configured in DB, preserve their editorial grouping
    // while ALWAYS merging multi-part assignments so every story prints ONCE in its entirety.
    if (chapters.length > 0 && pages.length > 0) {
      const pageById = new Map<string, SouvenirPageModel>(pages.map((p) => [p.id, p]));
      const orderedChapters = [...chapters]
        .filter((c) => c.isVisible !== false)
        .sort((a, b) => a.displayOrder - b.displayOrder);

      // Map submissionId -> first matching chapterId & rank
      const subChapterPlacement = new Map<string, { chapterId: string; orderKey: number }>();

      const sortedAssigns = [...pageAssignments].sort((a, b) => {
        const pa = pageById.get(a.pageId);
        const pb = pageById.get(b.pageId);
        const rankDiff = (pa?.displayRank || 0) - (pb?.displayRank || 0);
        if (rankDiff !== 0) return rankDiff;
        const pageDiff = (pa?.pageNumber || 0) - (pb?.pageNumber || 0);
        if (pageDiff !== 0) return pageDiff;
        return a.positionRank - b.positionRank || a.partIndex - b.partIndex;
      });

      let orderSeq = 0;
      for (const assign of sortedAssigns) {
        if (subChapterPlacement.has(assign.submissionId)) continue;
        const pg = pageById.get(assign.pageId);
        if (pg?.chapterId && byId.has(assign.submissionId)) {
          subChapterPlacement.set(assign.submissionId, {
            chapterId: pg.chapterId,
            orderKey: orderSeq++,
          });
        }
      }

      // Fallback to direct submission.assignedPageId link
      for (const item of byId.values()) {
        if (subChapterPlacement.has(item.id) || !item.assignedPageId) continue;
        const pg = pageById.get(item.assignedPageId);
        if (pg?.chapterId) {
          subChapterPlacement.set(item.id, {
            chapterId: pg.chapterId,
            orderKey: orderSeq++,
          });
        }
      }

      const chapterItemsMap = new Map<string, Array<{ item: MagazineStoryItem; orderKey: number }>>();
      for (const ch of orderedChapters) chapterItemsMap.set(ch.id, []);
      const unassigned: MagazineStoryItem[] = [];

      for (const item of byId.values()) {
        const placed = subChapterPlacement.get(item.id);
        if (placed && chapterItemsMap.has(placed.chapterId)) {
          chapterItemsMap.get(placed.chapterId)!.push({ item, orderKey: placed.orderKey });
        } else {
          unassigned.push(item);
        }
      }

      const sections: MagazineChapterSection[] = [];
      for (const ch of orderedChapters) {
        const list = (chapterItemsMap.get(ch.id) || [])
          .sort((a, b) => a.orderKey - b.orderKey)
          .map((x) => x.item);
        if (list.length === 0) continue;
        sections.push({
          id: `chapter-${ch.id}`,
          romanNumeral: toRoman(sections.length + 1),
          kicker: isBn ? 'স্মৃতিলিপি' : 'Souvenirs',
          title: isBn ? ch.titleBn || ch.titleEn : ch.titleEn || ch.titleBn,
          subtitle: isBn ? ch.subtitleBn : ch.subtitleEn,
          introText: isBn ? ch.introTextBn : ch.introTextEn,
          items: list,
        });
      }

      if (unassigned.length > 0) {
        sections.push({
          id: 'chapter-more-memories',
          romanNumeral: toRoman(sections.length + 1),
          kicker: isBn ? 'স্মৃতিলিপি' : 'Souvenirs',
          title:
            sections.length === 0
              ? isBn
                ? 'প্রকাশিত স্মৃতিকথা'
                : 'Published Memories'
              : isBn
                ? 'অন্যান্য স্মৃতিকথা'
                : 'More Memories',
          items: sortItems(unassigned),
        });
      }

      if (sections.length > 0) return sections;
    }

    // Group cleanly by category when custom chapters aren't configured
    const groupedByCat = new Map<string, MagazineStoryItem[]>();
    for (const item of sortItems(Array.from(byId.values()))) {
      const key = item.categoryId || 'other';
      const arr = groupedByCat.get(key) || [];
      arr.push(item);
      groupedByCat.set(key, arr);
    }

    if (groupedByCat.size <= 1) {
      return [
        {
          id: 'chapter-all',
          romanNumeral: 'I',
          kicker: isBn ? 'স্মৃতিলিপি' : 'Souvenirs',
          title: isBn ? 'প্রকাশিত স্মৃতিকথা' : 'Published Memories',
          items: sortItems(Array.from(byId.values())),
        },
      ];
    }

    const orderedCatKeys = Array.from(groupedByCat.keys()).sort((a, b) => {
      const sealA = categoryMap.get(a)?.seal ?? 999;
      const sealB = categoryMap.get(b)?.seal ?? 999;
      return sealA - sealB;
    });

    return orderedCatKeys.map((catKey, idx) => {
      const catMeta = categoryMap.get(catKey);
      return {
        id: `chapter-cat-${catKey}`,
        romanNumeral: toRoman(idx + 1),
        kicker: isBn ? 'স্মৃতিলিপি' : 'Souvenirs',
        title: catMeta
          ? isBn
            ? catMeta.bn
            : catMeta.en
          : isBn
            ? 'স্মৃতিকথা'
            : 'Memories',
        items: groupedByCat.get(catKey) || [],
      };
    });
  }, [isSampleMode, submissions, chapters, pages, pageAssignments, categoryMap, isBn]);

  const totalStories = useMemo(
    () => allChapterSections.reduce((acc, sec) => acc + sec.items.length, 0),
    [allChapterSections]
  );

  // Filter stories smoothly while keeping every matching story 100% visible in full
  const filteredSections = useMemo<MagazineChapterSection[]>(() => {
    const cleanQ = normalizeSearch(searchQuery);
    const tokens = cleanQ ? cleanQ.split(/\s+/).filter(Boolean) : [];
    const hasFilter = tokens.length > 0 || roleFilter !== 'all';
    if (!hasFilter) return allChapterSections;

    return allChapterSections
      .map((sec) => {
        const matched = sec.items.filter((item) => {
          if (roleFilter !== 'all' && getContributorRoleGroup(item.contributorType) !== roleFilter) {
            return false;
          }
          if (tokens.length === 0) return true;
          const catMeta = categoryMap.get(item.categoryId);
          const haystack = normalizeSearch(
            [
              item.title,
              item.author,
              item.batchOrClass,
              item.contentPlain,
              sec.title,
              catMeta?.bn || '',
              catMeta?.en || '',
            ].join(' ')
          );
          return tokens.every((tk) => haystack.includes(tk));
        });
        return { ...sec, items: matched };
      })
      .filter((sec) => sec.items.length > 0);
  }, [allChapterSections, searchQuery, roleFilter, categoryMap]);

  const shownStories = useMemo(
    () => filteredSections.reduce((acc, sec) => acc + sec.items.length, 0),
    [filteredSections]
  );

  // Smooth scroll to ?read=<trackingId> deep link directly on the open page (no modal!)
  useEffect(() => {
    if (!highlightedTrackingId || totalStories === 0) return;
    const target = document.getElementById(`memory-${highlightedTrackingId}`);
    if (target) {
      window.setTimeout(() => {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    }
  }, [highlightedTrackingId, totalStories]);

  const hasActiveFilter = searchQuery.trim().length > 0 || roleFilter !== 'all';

  return (
    <section
      id="souvenir-magazine-archive"
      className="mag-section-shell"
      aria-label={isBn ? 'স্মরণিকা পাঠাগার — সম্পূর্ণ লেখা' : 'Souvenir Magazine — Complete Stories'}
    >
      <div className="mag-folio-paper">
        {/* Decorative top & bottom brass folio lines */}
        <div className="mag-outer-frame">
          {/* Editorial Masthead */}
          <header className="mag-masthead">
            <div className="mag-masthead-ornament" aria-hidden="true">
              <span className="mag-rule" />
              <span className="mag-flourish">❦</span>
              <span className="mag-masthead-institution">
                {isBn
                  ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭'
                  : 'Police Lines School & College, Faridpur • 1962–2027'}
              </span>
              <span className="mag-flourish">❦</span>
              <span className="mag-rule" />
            </div>

            <h2 className="mag-masthead-title">
              {isBn
                ? bookConfig?.coverTitleBn || 'স্মরণিকা গ্রন্থ'
                : bookConfig?.coverTitleEn || 'The Grand Souvenir Magazine'}
            </h2>

            <p className="mag-masthead-subtitle">
              {isBn
                ? 'সকল প্রকাশিত স্মৃতিকথা, গল্প ও অনুভূতি এক পাতাতেই সম্পূর্ণ পাঠযোগ্য — কোনো ক্লিক বা পপ-আপ ছাড়াই।'
                : 'Every published memory, story, and tribute presented in full — like a printed school magazine.'}
            </p>

            {/* Welcome & Editorial Foreword block when configured */}
            {(bookConfig?.welcomeMessageBn || bookConfig?.welcomeMessageEn || bookConfig?.editorialNoteBodyBn || bookConfig?.editorialNoteBodyEn) && (
              <div className="mag-foreword-strip">
                {(isBn ? bookConfig?.welcomeMessageBn : bookConfig?.welcomeMessageEn) && (
                  <p className="mag-foreword-welcome">
                    {isBn ? bookConfig?.welcomeMessageBn : bookConfig?.welcomeMessageEn}
                  </p>
                )}
                {(isBn ? bookConfig?.editorialNoteBodyBn : bookConfig?.editorialNoteBodyEn) && (
                  <blockquote className="mag-foreword-quote">
                    <p>{isBn ? bookConfig?.editorialNoteBodyBn : bookConfig?.editorialNoteBodyEn}</p>
                    <cite>
                      —{' '}
                      {(isBn ? bookConfig?.editorialNoteAuthorBn : bookConfig?.editorialNoteAuthorEn) ||
                        (isBn ? 'সম্পাদনা পরিষদ' : 'Editorial Board')}
                    </cite>
                  </blockquote>
                )}
              </div>
            )}

            {/* Gentle Sample Edition notice when demo data is displayed */}
            {isSampleMode && (
              <div className="mag-sample-banner" role="status">
                <div className="mag-sample-banner-text">
                  <strong>{isBn ? 'নমুনা সংস্করণ:' : 'Sample Edition:'}</strong>{' '}
                  <span>
                    {forceSamplePreview
                      ? isBn
                        ? 'আপনি ২০টি নমুনা স্মৃতিকথা সম্পূর্ণভাবে দেখছেন।'
                        : 'You are viewing 20 sample memories in full.'
                      : isBn
                        ? 'প্রকাশিত লেখা যুক্ত না হওয়া পর্যন্ত ২০টি কাল্পনিক নমুনা স্মৃতিকথা সম্পূর্ণভাবে দেখানো হচ্ছে।'
                        : 'Showing 20 sample memories in full until published submissions are added.'}
                  </span>
                </div>
                {forceSamplePreview && onExitSamplePreview && (
                  <button type="button" onClick={onExitSamplePreview} className="mag-sample-exit-btn">
                    {isBn ? 'প্রকাশিত লেখায় ফিরুন' : 'Back to Published'}
                  </button>
                )}
              </div>
            )}
          </header>

          {/* Compact Chapter Quick-Jump & Search Toolbar */}
          {totalStories > 0 && (
            <div className="mag-controls-bar" role="search">
              <div className="mag-controls-top">
                <div className="mag-search-wrap">
                  <Search className="w-4 h-4 mag-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={
                      isBn
                        ? 'শিরোনাম, লেখক, ব্যাচ বা শব্দ দিয়ে খুঁজুন…'
                        : 'Search by title, author, batch, or keyword…'
                    }
                    className="mag-search-input"
                    aria-label={isBn ? 'স্মৃতি খুঁজুন' : 'Search memories'}
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="mag-search-clear"
                      aria-label={isBn ? 'খোঁজা মুছুন' : 'Clear search'}
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="mag-role-pills" role="group" aria-label={isBn ? 'পরিচয় ফিল্টার' : 'Filter by role'}>
                  {(
                    [
                      ['all', isBn ? 'সকল' : 'All'],
                      ['former', isBn ? 'প্রাক্তন শিক্ষার্থী' : 'Alumni'],
                      ['current', isBn ? 'বর্তমান শিক্ষার্থী' : 'Students'],
                      ['teacher', isBn ? 'শিক্ষক' : 'Teachers'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      aria-pressed={roleFilter === val}
                      onClick={() => setRoleFilter(val)}
                      className="mag-role-pill"
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="mag-count-badge" aria-live="polite">
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {hasActiveFilter
                      ? isBn
                        ? `${formatNumber(shownStories, true)} / ${formatNumber(totalStories, true)}টি`
                        : `${shownStories} of ${totalStories}`
                      : isBn
                        ? `${formatNumber(totalStories, true)}টি সম্পূর্ণ লেখা`
                        : `${totalStories} complete stories`}
                  </span>
                </div>
              </div>

              {allChapterSections.length > 1 && (
                <nav
                  className="mag-chapter-jumps"
                  aria-label={isBn ? 'অধ্যায় তালিকা' : 'Chapter quick links'}
                >
                  {allChapterSections.map((sec) => (
                    <a key={sec.id} href={`#${sec.id}`} className="mag-chapter-link">
                      <span className="mag-chapter-link-roman">{sec.romanNumeral}</span>
                      <span>{sec.title}</span>
                    </a>
                  ))}
                </nav>
              )}
            </div>
          )}

          {/* Loading state */}
          {isLoading && totalStories === 0 && (
            <div className="mag-loading-state" role="status">
              <div className="mag-loading-ornament" aria-hidden="true">❦</div>
              <p>{isBn ? 'স্মরণিকার পাতাগুলো সাজানো হচ্ছে…' : 'Preparing the souvenir magazine…'}</p>
            </div>
          )}

          {/* Empty state when published catalog is empty and sample fallback disabled */}
          {!isLoading && totalStories === 0 && (
            <div className="mag-empty-state">
              <div className="mag-empty-ornament" aria-hidden="true">❦</div>
              <h3>{isBn ? 'স্মরণিকাটি আপনার প্রথম স্মৃতির অপেক্ষায়' : 'The souvenir is waiting for its first memory'}</h3>
              <p>
                {isBn
                  ? 'আপনার স্কুলজীবনের প্রিয় গল্প, ছবি ও অনুভূতি শেয়ার করুন আমাদের ৬৫ বছর পূর্তি স্মরণিকায়।'
                  : 'Share your cherished school memories, photos, and reflections for our 65th anniversary edition.'}
              </p>
              <button type="button" onClick={onWriteMemory} className="mag-write-cta">
                <PenSquare className="w-4 h-4" aria-hidden="true" />
                <span>{isBn ? 'স্মৃতি লিখুন' : 'Write a Memory'}</span>
              </button>
            </div>
          )}

          {/* No search matches */}
          {totalStories > 0 && filteredSections.length === 0 && (
            <div className="mag-empty-state">
              <p>
                {isBn
                  ? 'আপনার খোঁজ বা ফিল্টারের সাথে কোনো লেখা মেলেনি।'
                  : 'No memories match your current search or filter.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setRoleFilter('all');
                }}
                className="mag-reset-btn"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isBn ? 'সব লেখা দেখান' : 'Show all memories'}</span>
              </button>
            </div>
          )}

          {/* Full Editorial Magazine Chapters & Stories */}
          <div className="mag-chapters-stack">
            {filteredSections.map((section) => {
              const flowBlocks = splitChapterFlow(section.items);
              let storyCounter = 0;

              return (
                <section
                  key={section.id}
                  id={section.id}
                  className="mag-chapter-section"
                  aria-labelledby={`${section.id}-heading`}
                >
                  <header className="mag-chapter-header">
                    <div className="mag-chapter-head-left">
                      <p className="mag-chapter-kicker">{section.kicker}</p>
                      <h2 id={`${section.id}-heading`} className="mag-chapter-title">
                        {section.title}
                      </h2>
                      {section.subtitle && <p className="mag-chapter-subtitle">{section.subtitle}</p>}
                    </div>
                    <div className="mag-chapter-folio" aria-label={isBn ? `অধ্যায় ${section.romanNumeral}` : `Chapter ${section.romanNumeral}`}>
                      {section.romanNumeral}
                    </div>
                  </header>

                  {section.introText && <p className="mag-chapter-intro">{section.introText}</p>}

                  <div className="mag-chapter-flow">
                    {flowBlocks.map((block, bIdx) => {
                      if (block.kind === 'feature') {
                        const isFirstInChapter = storyCounter === 0;
                        storyCounter += 1;
                        return (
                          <MagazineStoryArticle
                            key={block.item.id}
                            item={block.item}
                            variant="feature"
                            reverse={block.reverse}
                            isBn={isBn}
                            categoryMap={categoryMap}
                            showDropcap={isFirstInChapter}
                            isHighlighted={Boolean(
                              highlightedTrackingId &&
                                block.item.trackingId &&
                                block.item.trackingId.toUpperCase() === highlightedTrackingId.toUpperCase()
                            )}
                          />
                        );
                      }

                      const leftItems = block.items.filter((_, idx) => idx % 2 === 0);
                      const rightItems = block.items.filter((_, idx) => idx % 2 === 1);

                      return (
                        <div key={`${section.id}-cols-${bIdx}`} className="mag-two-col-flow">
                          <div className="mag-col-stack">
                            {leftItems.map((colItem) => {
                              storyCounter += 1;
                              return (
                                <MagazineStoryArticle
                                  key={colItem.id}
                                  item={colItem}
                                  variant="column"
                                  isBn={isBn}
                                  categoryMap={categoryMap}
                                  showDropcap={false}
                                  isHighlighted={Boolean(
                                    highlightedTrackingId &&
                                      colItem.trackingId &&
                                      colItem.trackingId.toUpperCase() === highlightedTrackingId.toUpperCase()
                                  )}
                                />
                              );
                            })}
                          </div>
                          <div className="mag-col-stack">
                            {rightItems.map((colItem) => {
                              storyCounter += 1;
                              return (
                                <MagazineStoryArticle
                                  key={colItem.id}
                                  item={colItem}
                                  variant="column"
                                  isBn={isBn}
                                  categoryMap={categoryMap}
                                  showDropcap={false}
                                  isHighlighted={Boolean(
                                    highlightedTrackingId &&
                                      colItem.trackingId &&
                                      colItem.trackingId.toUpperCase() === highlightedTrackingId.toUpperCase()
                                  )}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <footer className="mag-chapter-footer" aria-hidden="true">
                    <span className="mag-footer-rule" />
                    <span className="mag-chapter-end-mark">{section.romanNumeral}</span>
                    <span className="mag-footer-rule" />
                  </footer>
                </section>
              );
            })}
          </div>

          {/* Closing Colophon */}
          <footer className="mag-colophon">
            <div className="mag-colophon-ornament" aria-hidden="true">
              ❦
            </div>
            <p className="mag-colophon-title">
              {isBn
                ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর'
                : 'Police Lines School & College, Faridpur'}
            </p>
            <p className="mag-colophon-sub">
              {isBn
                ? '৬৫ বছর পূর্তি মহামিলনমেলা ও ডিজিটাল স্মরণিকা • ১৯৬২–২০২৭'
                : '65 Years Grand Reunion & Digital Souvenir Magazine • 1962–2027'}
            </p>
            <button type="button" onClick={onWriteMemory} className="mag-write-cta">
              <PenSquare className="w-4 h-4" aria-hidden="true" />
              <span>{isBn ? 'আপনার স্মৃতিও যুক্ত করুন' : 'Share Your Memory'}</span>
            </button>
          </footer>
        </div>
      </div>
    </section>
  );
}
