import {
  SouvenirChapterModel,
  SouvenirImagePlacement,
  SouvenirPageAssignmentMeta,
  SouvenirPageLayoutMetadata,
  SouvenirPageModel,
  SouvenirPageTemplate,
  SouvenirSubmission,
  SouvenirVisualTheme,
} from '../types/souvenir';

export interface SouvenirTemplateMeta {
  id: SouvenirPageTemplate;
  nameBn: string;
  nameEn: string;
  taglineBn: string;
  taglineEn: string;
  group: 'feature' | 'editorial' | 'photography' | 'divider' | 'literary' | 'heritage';
  minItems: number;
  maxItems: number;
  idealCharsPerPage: number;
  isDoubleSpread?: boolean;
  isTextHeavy?: boolean;
  isImageHeavy?: boolean;
  alternateIds: SouvenirPageTemplate[];
}

export const HERITAGE_VISUAL_THEMES: Array<{
  id: SouvenirVisualTheme;
  nameBn: string;
  nameEn: string;
  paperHex: string;
  accentHex: string;
}> = [
  { id: 'heritage_ivory', nameBn: 'প্রাচীন আইভরি (#F4EBDD)', nameEn: 'Antique Ivory (#F4EBDD)', paperHex: '#F4EBDD', accentHex: '#B69A69' },
  { id: 'warm_parchment', nameBn: 'উষ্ণ পার্চমেন্ট (#EDE1CC)', nameEn: 'Warm Cream (#EDE1CC)', paperHex: '#EDE1CC', accentHex: '#493729' },
  { id: 'walnut_classic', nameBn: 'ভিন্টেজ বেইজ ওয়ালনাট (#D9C8AA)', nameEn: 'Vintage Walnut (#D9C8AA)', paperHex: '#D9C8AA', accentHex: '#30251E' },
  { id: 'burnished_gold', nameBn: 'সোনালী ঐতিহ্য (Gold Edition)', nameEn: 'Burnished Gold Frame', paperHex: '#F4EBDD', accentHex: '#B69A69' },
  { id: 'archival_sepia', nameBn: 'আর্কাইভাল সেপিয়া', nameEn: 'Archival Sepia', paperHex: '#EDE1CC', accentHex: '#48423B' },
  { id: 'sage_courtyard', nameBn: 'সবুজ প্রাঙ্গণ (Campus Sage)', nameEn: 'Campus Courtyard', paperHex: '#F2ECE1', accentHex: '#3D4F3B' },
  { id: 'midnight_ink', nameBn: 'মিডনাইট হেরিটেজ (Dark Folio)', nameEn: 'Midnight Espresso Folio', paperHex: '#30251E', accentHex: '#B69A69' },
];

export const SOUVENIR_TEMPLATES: SouvenirTemplateMeta[] = [
  {
    id: 'featured_story',
    nameBn: 'ফিচার্ড প্রধান গল্প',
    nameEn: 'Featured Story',
    taglineBn: 'বড় ছবি ও ড্রপক্যাপসহ প্রধান প্রবন্ধ',
    taglineEn: 'Major story anchored by a hero photograph & editorial dropcap',
    group: 'feature',
    minItems: 1,
    maxItems: 1,
    idealCharsPerPage: 2200,
    isTextHeavy: true,
    alternateIds: ['minimalist_story', 'alumni_memory'],
  },
  {
    id: 'classic_multi_story',
    nameBn: 'ক্লাসিক মাল্টি-স্টোরি কলাম',
    nameEn: 'Classic Multi-Story',
    taglineBn: 'সংবাদপত্র-সদৃশ কলামে একাধিক ছোট স্মৃতিকথা',
    taglineEn: 'Balanced magazine columns pairing multiple short stories',
    group: 'editorial',
    minItems: 2,
    maxItems: 4,
    idealCharsPerPage: 1650,
    isTextHeavy: true,
    alternateIds: ['mixed_editorial_grid', 'alumni_memory'],
  },
  {
    id: 'double_page_spread',
    nameBn: 'ডাবল-পেজ স্প্রেড',
    nameEn: 'Double-Page Spread',
    taglineBn: 'দুই পাশাপাশি পাতাজুড়ে সংযুক্ত প্রধান রচনা ও ফটোগ্রাফ',
    taglineEn: 'Expansive panorama spanning two facing book pages seamlessly',
    group: 'feature',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 2800,
    isDoubleSpread: true,
    alternateIds: ['featured_story', 'school_heritage'],
  },
  {
    id: 'full_page_photography',
    nameBn: 'পূর্ণ-পৃষ্ঠা ফটোগ্রাফি',
    nameEn: 'Full-Page Photography',
    taglineBn: 'একটি ঐতিহাসিক ছবির ওপর নিখুঁত ক্যাপশন ও ফোলিও',
    taglineEn: 'Dominant full-bleed heritage photograph with archival caption',
    group: 'photography',
    minItems: 1,
    maxItems: 1,
    idealCharsPerPage: 700,
    isImageHeavy: true,
    alternateIds: ['photo_collage', 'then_and_now'],
  },
  {
    id: 'photo_collage',
    nameBn: 'ভিন্টেজ ফটো কোলাজ',
    nameEn: 'Photo Collage',
    taglineBn: 'এক পাতায় একাধিক ছবি, ক্যাপশন ও পোলারয়েড ফ্রেম',
    taglineEn: 'Structured mosaic gallery uniting curated campus photographs',
    group: 'photography',
    minItems: 1,
    maxItems: 4,
    idealCharsPerPage: 900,
    isImageHeavy: true,
    alternateIds: ['class_reunion_gallery', 'mixed_editorial_grid'],
  },
  {
    id: 'quote_page',
    nameBn: 'স্মরণীয় উক্তি (Quote Page)',
    nameEn: 'Quote Page',
    taglineBn: 'মিনিমাল উষ্ণ কাগজে বৃহৎ অক্ষরের অনুপ্রেরণামূলক বাণী',
    taglineEn: 'Statement pull-quote page with refined typographic ornament',
    group: 'literary',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 500,
    alternateIds: ['minimalist_story', 'poetry_layout'],
  },
  {
    id: 'chapter_divider',
    nameBn: 'অধ্যায় সূচনা পাতা (Chapter Divider)',
    nameEn: 'Chapter Divider',
    taglineBn: 'অধ্যায়ের শিরোনাম, ভূমিকা ও সুবর্ণ সিলসহ উদ্বোধনী পাতা',
    taglineEn: 'Dedicated ceremonial chapter opener with emblem & foreword',
    group: 'divider',
    minItems: 0,
    maxItems: 1,
    idealCharsPerPage: 600,
    alternateIds: ['batch_divider'],
  },
  {
    id: 'historical_timeline',
    nameBn: 'ঐতিহাসিক সময়রেখা (Timeline)',
    nameEn: 'Historical Timeline',
    taglineBn: '১৯৬২ থেকে ২০২৭ — প্রতিষ্ঠানের গুরুত্বপূর্ণ মাইলফলক',
    taglineEn: 'Chronological milestones spanning six decades of PLSC history',
    group: 'heritage',
    minItems: 1,
    maxItems: 4,
    idealCharsPerPage: 1600,
    isTextHeavy: true,
    alternateIds: ['school_heritage', 'mixed_editorial_grid'],
  },
  {
    id: 'poetry_layout',
    nameBn: 'কবিতা ও পদ্য বিন্যাস',
    nameEn: 'Poetry Layout',
    taglineBn: 'কবিতার স্তবক, মার্জিন ও ছন্দোপযোগী প্রশস্ত মার্জিন',
    taglineEn: 'Centered literary verse typography with generous breathing room',
    group: 'literary',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 1200,
    isTextHeavy: true,
    alternateIds: ['quote_page', 'minimalist_story'],
  },
  {
    id: 'then_and_now',
    nameBn: 'তখন এবং এখন (Then & Now)',
    nameEn: 'Then & Now',
    taglineBn: 'পুরোনো সাদাকালো স্মৃতি ও বর্তমান সময়ের তুলনামূলক পাতা',
    taglineEn: 'Split archival comparison contrasting past heritage with present day',
    group: 'photography',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 1100,
    isImageHeavy: true,
    alternateIds: ['photo_collage', 'class_reunion_gallery'],
  },
  {
    id: 'teachers_message',
    nameBn: 'শ্রদ্ধেয় শিক্ষকদের বাণী',
    nameEn: 'Teacher’s Message',
    taglineBn: 'প্রতিকৃতি ছবি ও আনুষ্ঠানিক সম্পাদকীয় শুভেচ্ছা ফ্রেম',
    taglineEn: 'Dignified portrait vignette paired with formal mentor message',
    group: 'feature',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 1700,
    isTextHeavy: true,
    alternateIds: ['featured_story', 'editorial_interview'],
  },
  {
    id: 'alumni_memory',
    nameBn: 'প্রাক্তন শিক্ষার্থী স্মৃতিচারণ',
    nameEn: 'Alumni Memory',
    taglineBn: 'ব্যাচ ব্যাজ, ড্রপক্যাপ ও নস্টালজিক সাইডবারসহ গল্প',
    taglineEn: 'Editorial memoir sheet highlighting batch provenance & photos',
    group: 'editorial',
    minItems: 1,
    maxItems: 3,
    idealCharsPerPage: 1850,
    isTextHeavy: true,
    alternateIds: ['classic_multi_story', 'featured_story'],
  },
  {
    id: 'batch_divider',
    nameBn: 'ব্যাচ পরিচিতি পাতা (Batch Divider)',
    nameEn: 'Batch Divider',
    taglineBn: 'নির্দিষ্ট এসএসসি ব্যাচের স্মারক অধ্যায় শিরোনাম পাতা',
    taglineEn: 'Crested batch milestone sheet introducing cohort memories',
    group: 'divider',
    minItems: 0,
    maxItems: 2,
    idealCharsPerPage: 800,
    alternateIds: ['chapter_divider', 'class_reunion_gallery'],
  },
  {
    id: 'class_reunion_gallery',
    nameBn: 'ব্যাচ পুনর্মিলনী ফটো গ্যালারি',
    nameEn: 'Class Reunion Gallery',
    taglineBn: 'দলগত ছবি ও ক্যাপশনের আধুনিক গ্যালারি গ্রিড',
    taglineEn: 'Editorial horizontal strip gallery for group reunion snapshots',
    group: 'photography',
    minItems: 1,
    maxItems: 4,
    idealCharsPerPage: 1000,
    isImageHeavy: true,
    alternateIds: ['photo_collage', 'event_highlights'],
  },
  {
    id: 'school_heritage',
    nameBn: 'বিদ্যাপীঠ ঐতিহ্য পাতা',
    nameEn: 'School Heritage',
    taglineBn: 'ক্যাম্পাস ইতিহাস ও প্রাতিষ্ঠানিক আর্কাইভ ছবি',
    taglineEn: 'Monumental crest layout celebrating institutional legacy',
    group: 'heritage',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 1800,
    isTextHeavy: true,
    alternateIds: ['historical_timeline', 'featured_story'],
  },
  {
    id: 'event_highlights',
    nameBn: 'মিলনমেলা উৎসব হাইলাইটস',
    nameEn: 'Event Highlights',
    taglineBn: 'অনুষ্ঠানের চুম্বক অংশ ও রঙিন মুহূর্ত কার্ড',
    taglineEn: 'Dynamic asymmetric highlight cards capturing reunion moments',
    group: 'photography',
    minItems: 2,
    maxItems: 4,
    idealCharsPerPage: 1300,
    isImageHeavy: true,
    alternateIds: ['mixed_editorial_grid', 'class_reunion_gallery'],
  },
  {
    id: 'editorial_interview',
    nameBn: 'সম্পাদকীয় সাক্ষাৎকার (Q&A)',
    nameEn: 'Editorial Interview',
    taglineBn: 'প্রশ্নোত্তর আঙ্গিকে স্পষ্ট ম্যাগাজিন সাক্ষাৎকার',
    taglineEn: 'Typographic Q&A spread with spotlight callouts & portrait',
    group: 'editorial',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 1900,
    isTextHeavy: true,
    alternateIds: ['teachers_message', 'featured_story'],
  },
  {
    id: 'minimalist_story',
    nameBn: 'মিনিমালিস্ট টাইপোগ্রাফি গল্প',
    nameEn: 'Minimalist Story',
    taglineBn: 'শান্ত সাদা জায়গা ও বিশুদ্ধ সেরিফ টাইপোগ্রাফি',
    taglineEn: 'Uncluttered quiet luxury page centered on pure typography',
    group: 'literary',
    minItems: 1,
    maxItems: 1,
    idealCharsPerPage: 1500,
    isTextHeavy: true,
    alternateIds: ['quote_page', 'alumni_memory'],
  },
  {
    id: 'mixed_editorial_grid',
    nameBn: 'মিক্সড এডিটোরিয়াল গ্রিড',
    nameEn: 'Mixed Editorial Grid',
    taglineBn: 'ছবি ও লেখার অসম (Asymmetric) আধুনিক গ্রিড',
    taglineEn: 'Asymmetric modular grid balancing feature and short notes',
    group: 'editorial',
    minItems: 2,
    maxItems: 4,
    idealCharsPerPage: 1600,
    alternateIds: ['classic_multi_story', 'event_highlights'],
  },
  {
    id: 'closing_tribute',
    nameBn: 'সমাপনী শ্রদ্ধাঞ্জলি পাতা',
    nameEn: 'Closing Tribute',
    taglineBn: 'সুন্দর সমাপ্তি ও চিরন্তন কৃতজ্ঞতার কলোফন পাতা',
    taglineEn: 'Ceremonial final tribute & commemorative colophon page',
    group: 'divider',
    minItems: 0,
    maxItems: 2,
    idealCharsPerPage: 900,
    alternateIds: ['quote_page', 'minimalist_story'],
  },
  // Legacy aliases cleanly mapped to full editorial metadata for 100% backward compatibility
  {
    id: 'classic_list',
    nameBn: 'ক্লাসিক তালিকা (Legacy)',
    nameEn: 'Classic Heritage List',
    taglineBn: 'পূর্ববর্তী ক্লাসিক ২-স্তম্ভ বিন্যাস',
    taglineEn: 'Classic balanced heritage card list',
    group: 'editorial',
    minItems: 1,
    maxItems: 3,
    idealCharsPerPage: 1600,
    alternateIds: ['classic_multi_story'],
  },
  {
    id: 'featured_spread',
    nameBn: 'প্রধান ফিচার স্প্রেড (Legacy)',
    nameEn: 'Classic Featured Spread',
    taglineBn: 'পূর্ববর্তী ফিচার্ড স্প্রেড',
    taglineEn: 'Legacy hero featured spread',
    group: 'feature',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 2000,
    alternateIds: ['featured_story'],
  },
  {
    id: 'photo_showcase',
    nameBn: 'ফটো শোকেস (Legacy)',
    nameEn: 'Classic Photo Showcase',
    taglineBn: 'পূর্ববর্তী ছবিকেন্দ্রিক পাতা',
    taglineEn: 'Legacy archival photo showcase',
    group: 'photography',
    minItems: 1,
    maxItems: 3,
    idealCharsPerPage: 900,
    alternateIds: ['photo_collage'],
  },
  {
    id: 'poem_columns',
    nameBn: 'কবিতা কলাম (Legacy)',
    nameEn: 'Classic Poem Columns',
    taglineBn: 'পূর্ববর্তী কবিতা কলাম',
    taglineEn: 'Legacy verse layout',
    group: 'literary',
    minItems: 1,
    maxItems: 2,
    idealCharsPerPage: 1200,
    alternateIds: ['poetry_layout'],
  },
  {
    id: 'single_article',
    nameBn: 'একক পূর্ণ প্রবন্ধ (Legacy)',
    nameEn: 'Classic Single Article',
    taglineBn: 'পূর্ববর্তী পূর্ণ প্রবন্ধ',
    taglineEn: 'Legacy single long-form essay',
    group: 'feature',
    minItems: 1,
    maxItems: 1,
    idealCharsPerPage: 2200,
    alternateIds: ['minimalist_story'],
  },
];

const TEMPLATE_MAP = new Map<SouvenirPageTemplate, SouvenirTemplateMeta>(
  SOUVENIR_TEMPLATES.map((t) => [t.id, t])
);

export function getTemplateMeta(template: SouvenirPageTemplate | string): SouvenirTemplateMeta {
  return TEMPLATE_MAP.get(template as SouvenirPageTemplate) || SOUVENIR_TEMPLATES[1]; // classic_multi_story
}

export interface SubmissionContentProfile {
  wordCount: number;
  charCount: number;
  paragraphCount: number;
  imageCount: number;
  hasPortrait: boolean;
  hasLandscape: boolean;
  hasSquare: boolean;
  hasCaptions: boolean;
  primaryOrientation: 'portrait' | 'landscape' | 'square' | 'mixed' | 'none';
  recommendedImagePlacement: SouvenirImagePlacement;
  isPoetry: boolean;
  isQuote: boolean;
  isInterview: boolean;
  isTimeline: boolean;
  isTeacher: boolean;
  isHeritage: boolean;
  recommendedTemplate: SouvenirPageTemplate;
}

export function analyzeSubmissionForEditorial(sub: SouvenirSubmission): SubmissionContentProfile {
  const plain = (sub.contentPlain || '').trim();
  const html = sub.contentHtml || '';
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const charCount = plain.length;
  const htmlParagraphs = (html.match(/<\/(p|h[1-6]|li|blockquote)>/gi) || []).length;
  const plainParagraphs = plain ? plain.split(/\n{2,}/).filter((p) => p.trim()).length : 0;
  const paragraphCount = Math.max(1, htmlParagraphs || plainParagraphs || 1);

  const atts = Array.isArray(sub.attachments) ? sub.attachments : [];
  const imgs = atts.filter((a) =>
    ['author_photo', 'supporting_image', 'inline_image'].includes(a.attachmentRole)
  );
  const imageCount = imgs.length + (sub.attachmentStats?.hasImage && imgs.length === 0 ? 1 : 0);
  const hasCaptions = imgs.some((i) => Boolean((i.caption || '').trim()));

  let portraitCount = 0;
  let landscapeCount = 0;
  let squareCount = 0;
  for (const img of imgs) {
    const w = Number(img.width || 0);
    const h = Number(img.height || 0);
    if (w > 0 && h > 0) {
      const ratio = w / h;
      if (ratio >= 0.88 && ratio <= 1.12) squareCount += 1;
      else if (ratio > 1.12) landscapeCount += 1;
      else portraitCount += 1;
    }
  }
  const hasPortrait = portraitCount > 0;
  const hasLandscape = landscapeCount > 0;
  const hasSquare = squareCount > 0;

  let primaryOrientation: SubmissionContentProfile['primaryOrientation'] = 'none';
  if (imageCount > 0) {
    const kinds = Number(hasPortrait) + Number(hasLandscape) + Number(hasSquare);
    if (kinds > 1) primaryOrientation = 'mixed';
    else if (hasPortrait) primaryOrientation = 'portrait';
    else if (hasLandscape) primaryOrientation = 'landscape';
    else if (hasSquare) primaryOrientation = 'square';
    else primaryOrientation = 'landscape';
  }

  let recommendedImagePlacement: SouvenirImagePlacement = 'auto';
  if (imageCount >= 2) {
    recommendedImagePlacement = 'essay_grid';
  } else if (imageCount === 1) {
    if (charCount <= 420 && hasLandscape) recommendedImagePlacement = 'full_width';
    else if (hasPortrait || hasSquare) recommendedImagePlacement = 'right';
    else recommendedImagePlacement = 'top';
  }

  const catLower = (sub.categoryId || '').toLowerCase();
  const titleLower = (sub.title || '').toLowerCase();
  const brCount = (html.match(/<br\s*\/?>|<\/p>/gi) || []).length;
  const avgLineLen = brCount > 3 ? charCount / brCount : 200;

  const isTeacher =
    sub.contributorType === 'current_teacher' ||
    sub.contributorType === 'former_teacher' ||
    catLower.includes('teacher') ||
    catLower.includes('mentor');
  const isPoetry =
    catLower.includes('poem') ||
    catLower.includes('poet') ||
    catLower.includes('liter') ||
    titleLower.includes('কবিতা') ||
    titleLower.includes('poem') ||
    (brCount >= 5 && avgLineLen < 48 && charCount < 1600);
  const isQuote = charCount > 10 && charCount <= 210 && words <= 40 && imageCount === 0 && !isTeacher;
  const isInterview =
    /(প্রশ্ন|উত্তর|সাক্ষাৎকার|\bQ\s*:|\bA\s*:|\bInterview\b)/i.test(plain) && words > 60;
  const isTimeline =
    (plain.match(/\b(19[6-9]\d|20[0-2]\d)\b/g) || []).length >= 3 && charCount >= 220;
  const isHeritage =
    catLower.includes('heritage') ||
    catLower.includes('history') ||
    /(১৯৬২|1962|প্রতিষ্ঠা|ঐতিহ্য|heritage|history)/i.test(sub.title || '');

  let recommendedTemplate: SouvenirPageTemplate = 'alumni_memory';
  if (isTeacher) {
    recommendedTemplate = 'teachers_message';
  } else if (isPoetry) {
    recommendedTemplate = 'poetry_layout';
  } else if (isQuote) {
    recommendedTemplate = 'quote_page';
  } else if (isInterview) {
    recommendedTemplate = 'editorial_interview';
  } else if (isTimeline) {
    recommendedTemplate = 'historical_timeline';
  } else if (isHeritage) {
    recommendedTemplate = 'school_heritage';
  } else if (imageCount >= 3) {
    recommendedTemplate = 'photo_collage';
  } else if (imageCount === 2 && charCount <= 600) {
    recommendedTemplate = 'then_and_now';
  } else if (imageCount >= 1 && charCount <= 420) {
    recommendedTemplate = hasLandscape ? 'full_page_photography' : 'photo_showcase';
  } else if (sub.isFeatured && charCount >= 700) {
    recommendedTemplate = 'double_page_spread';
  } else if (charCount >= 1100 || (sub.isFeatured && imageCount >= 1)) {
    recommendedTemplate = 'featured_story';
  } else if (charCount <= 550 && imageCount === 0) {
    recommendedTemplate = 'classic_multi_story';
  } else if (sub.contributorType === 'current_student') {
    recommendedTemplate = 'minimalist_story';
  }

  return {
    wordCount: words,
    charCount,
    paragraphCount,
    imageCount,
    hasPortrait,
    hasLandscape,
    hasSquare,
    hasCaptions,
    primaryOrientation,
    recommendedImagePlacement,
    isPoetry,
    isQuote,
    isInterview,
    isTimeline,
    isTeacher,
    isHeritage,
    recommendedTemplate,
  };
}

/**
 * Slices plain text cleanly into multi-page chunks without splitting mid-word,
 * mid-paragraph, or mid-Unicode grapheme cluster so long submissions continue seamlessly.
 */
export function computeContinuationSlices(
  plainText: string,
  maxCharsPerPage: number
): Array<{ start: number; end: number }> {
  const clean = plainText || '';
  if (clean.length <= maxCharsPerPage || maxCharsPerPage < 300) {
    return [{ start: 0, end: clean.length }];
  }
  const slices: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor < clean.length) {
    if (cursor + maxCharsPerPage >= clean.length) {
      slices.push({ start: cursor, end: clean.length });
      break;
    }
    let splitAt = cursor + maxCharsPerPage;
    // Prefer paragraph boundary first, then sentence end (including Bangla dari '।'), then whitespace
    const windowStart = Math.max(cursor + Math.floor(maxCharsPerPage * 0.65), cursor + 120);
    const paraBreak = clean.lastIndexOf('\n\n', splitAt + 40);
    if (paraBreak >= windowStart && paraBreak > cursor + 80) {
      splitAt = paraBreak + 2;
    } else {
      const segment = clean.slice(windowStart, splitAt + 40);
      const sentenceMatch = segment.search(/[।.!?]\s+[^\s]*$/);
      if (sentenceMatch >= 0) {
        splitAt = windowStart + sentenceMatch + 1;
      } else {
        const newlineIdx = clean.lastIndexOf('\n', splitAt);
        if (newlineIdx > windowStart) {
          splitAt = newlineIdx + 1;
        } else {
          const spaceIdx = clean.lastIndexOf(' ', splitAt);
          if (spaceIdx > windowStart) splitAt = spaceIdx + 1;
        }
      }
    }
    slices.push({ start: cursor, end: splitAt });
    cursor = splitAt;
  }
  return slices;
}

/**
 * Splits structured HTML into top-level block elements (p, h1-h6, blockquote, ul, ol)
 * so editorial pages can preserve headings, paragraphs, bold/italic formatting, and lists
 * across multi-page continuations without breaking tags.
 */
export function splitHtmlIntoBlocks(html: string): string[] {
  const clean = (html || '').trim();
  if (!clean) return [];
  const blockRegex = /<(p|h[1-6]|blockquote|ul|ol|pre)\b[^>]*>[\s\S]*?<\/\1>/gi;
  const blocks = clean.match(blockRegex);
  if (blocks && blocks.length > 0) {
    return blocks.map((b) => b.trim()).filter(Boolean);
  }
  // Fallback for plain/br-separated HTML
  return clean
    .split(/(?:<br\s*\/?>\s*){2,}|\n{2,}/i)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${p}</p>`);
}

export function extractTextSlice(rawText: string, start = 0, end?: number | null): string {
  const txt = rawText || '';
  if (start <= 0 && (end === undefined || end === null || end >= txt.length)) return txt;
  return txt.slice(Math.max(0, start), end ?? txt.length).trim();
}

export interface AutoGeneratedPageDraft {
  tempId: string;
  existingPageId?: string;
  pageNumber: number;
  titleBn: string;
  titleEn: string;
  subtitleBn: string;
  subtitleEn: string;
  layoutTemplate: SouvenirPageTemplate;
  chapterId: string | null;
  spreadGroupId: string | null;
  visualTheme: SouvenirVisualTheme;
  pageKind: 'opening' | 'divider' | 'editorial' | 'closing';
  layoutMetadata: SouvenirPageLayoutMetadata;
  isVisible: boolean;
  isAutoGenerated: boolean;
  displayRank: number;
  isLocked?: boolean;
}

export interface AutoGeneratedAssignmentDraft {
  pageTempId: string;
  submissionId: string;
  positionRank: number;
  partIndex: number;
  partTotal: number;
  charOffsetStart: number;
  charOffsetEnd: number | null;
  isFeaturedOnPage: boolean;
}

export interface SmartAutoLayoutOptions {
  includeChapterDividers?: boolean;
  startPageNumber?: number;
  lockedPages?: SouvenirPageModel[];
  lockedAssignments?: SouvenirPageAssignmentMeta[];
  defaultFontScale?: number;
  defaultSpacing?: 'compact' | 'balanced' | 'airy';
}

export interface SmartAutoLayoutPlan {
  pages: AutoGeneratedPageDraft[];
  assignments: AutoGeneratedAssignmentDraft[];
  stats: {
    totalSubmissions: number;
    totalPages: number;
    lockedPagesPreserved: number;
    templateVarietyCount: number;
    consecutiveRepeatViolationsFixed: number;
    continuationSplits: number;
    chaptersCovered: number;
  };
}

function resolveChapterForSubmission(
  sub: SouvenirSubmission,
  profile: SubmissionContentProfile,
  chapters: SouvenirChapterModel[]
): SouvenirChapterModel | null {
  if (!chapters.length) return null;
  const bySlug = (frag: string) =>
    chapters.find((c) => c.slug.includes(frag) || c.titleEn.toLowerCase().includes(frag));

  if (profile.isTeacher) return bySlug('teacher') || chapters[0];
  if (profile.isHeritage || profile.isTimeline) return bySlug('heritage') || chapters[0];
  if (profile.isPoetry) return bySlug('poet') || chapters[0];
  if ((sub.categoryId || '').toLowerCase().includes('reunion') || (sub.categoryId || '').toLowerCase().includes('event')) {
    return bySlug('reunion') || bySlug('highlight') || chapters[0];
  }
  if (profile.imageCount >= 2 && profile.charCount < 500) return bySlug('photo') || chapters[0];
  if (sub.contributorType === 'current_student') return bySlug('student') || chapters[0];
  if (sub.sscBatch && profile.charCount < 1100) return bySlug('batch') || bySlug('alumni') || chapters[0];
  return bySlug('alumni') || chapters[0];
}

/**
 * Generates an editorial book arrangement tailored to 10-5,000+ submissions:
 * - Preserves manually locked pages and their assignments untouched
 * - Groups unlocked entries into Heritage Chapters with Chapter Dividers
 * - Assigns 20+ specialized editorial templates based on content, orientation & typography
 * - Splits over-long stories at paragraph/sentence boundaries (zero truncation!)
 * - Enforces Visual Rhythm (never >2 identical consecutive templates)
 * - Outputs a pure DRAFT plan for Super Admin review & optional manual tweaking
 */
export function generateSmartAutoLayoutPlan(
  submissions: SouvenirSubmission[],
  chapters: SouvenirChapterModel[],
  options: SmartAutoLayoutOptions = {}
): SmartAutoLayoutPlan {
  const includeDividers = options.includeChapterDividers !== false;
  let pageCursor = Math.max(1, options.startPageNumber || 1);
  const lockedPages = (options.lockedPages || []).filter((p) => Boolean(p.layoutMetadata?.isLocked));
  const lockedPageIds = new Set(lockedPages.map((p) => p.id));
  const lockedAssignments = (options.lockedAssignments || []).filter((a) => lockedPageIds.has(a.pageId));
  const lockedSubmissionIds = new Set(lockedAssignments.map((a) => a.submissionId));

  // Adjust ideal character budget gently based on reading scale & spacing (never shrink font!)
  const fontScale = Math.max(0.9, Math.min(1.2, options.defaultFontScale || 1));
  const spacingFactor =
    options.defaultSpacing === 'airy' ? 0.85 : options.defaultSpacing === 'compact' ? 1.12 : 1;
  const capacityFactor = (1 / (fontScale * fontScale)) * spacingFactor;

  const eligible = submissions.filter(
    (s) =>
      !s.isDeleted &&
      !lockedSubmissionIds.has(s.id) &&
      (s.moderationStatus === 'approved' || s.publicationStatus === 'published')
  );

  const pages: AutoGeneratedPageDraft[] = [];
  const assignments: AutoGeneratedAssignmentDraft[] = [];
  let continuationSplits = 0;

  // Keep locked pages intact at the front or in their chapter sequence order
  const orderedLocked = [...lockedPages].sort((a, b) => a.displayRank - b.displayRank || a.pageNumber - b.pageNumber);
  for (const lp of orderedLocked) {
    const tempId = `locked-${lp.id}`;
    pages.push({
      tempId,
      existingPageId: lp.id,
      pageNumber: pageCursor,
      titleBn: lp.titleBn,
      titleEn: lp.titleEn,
      subtitleBn: lp.subtitleBn,
      subtitleEn: lp.subtitleEn,
      layoutTemplate: lp.layoutTemplate,
      chapterId: lp.chapterId || null,
      spreadGroupId: lp.spreadGroupId || null,
      visualTheme: lp.visualTheme || 'heritage_ivory',
      pageKind: lp.pageKind || 'editorial',
      layoutMetadata: { ...(lp.layoutMetadata || {}), isLocked: true },
      isVisible: lp.isVisible,
      isAutoGenerated: false,
      displayRank: pageCursor * 1000,
      isLocked: true,
    });
    const lpAssigns = lockedAssignments
      .filter((a) => a.pageId === lp.id)
      .sort((a, b) => a.positionRank - b.positionRank || a.partIndex - b.partIndex);
    for (const a of lpAssigns) {
      assignments.push({
        pageTempId: tempId,
        submissionId: a.submissionId,
        positionRank: a.positionRank,
        partIndex: a.partIndex,
        partTotal: a.partTotal,
        charOffsetStart: a.charOffsetStart,
        charOffsetEnd: a.charOffsetEnd ?? null,
        isFeaturedOnPage: a.isFeaturedOnPage,
      });
    }
    pageCursor += 1;
  }

  // Group remaining eligible submissions cleanly into ordered chapters
  const chapterMap = new Map<string, { chapter: SouvenirChapterModel | null; items: Array<{ sub: SouvenirSubmission; prof: SubmissionContentProfile }> }>();
  const orderedChapters = [...chapters].sort((a, b) => a.displayOrder - b.displayOrder);
  for (const ch of orderedChapters) {
    chapterMap.set(ch.id, { chapter: ch, items: [] });
  }
  const fallbackBucketKey = 'general';

  for (const sub of eligible) {
    const prof = analyzeSubmissionForEditorial(sub);
    const ch = resolveChapterForSubmission(sub, prof, orderedChapters);
    const key = ch?.id || fallbackBucketKey;
    if (!chapterMap.has(key)) {
      chapterMap.set(key, { chapter: ch, items: [] });
    }
    chapterMap.get(key)!.items.push({ sub, prof });
  }

  let repeatFixes = 0;
  const pickAlternateIfMonotonous = (preferred: SouvenirPageTemplate): SouvenirPageTemplate => {
    const len = pages.length;
    if (len >= 2 && pages[len - 1].layoutTemplate === preferred && pages[len - 2].layoutTemplate === preferred) {
      const meta = getTemplateMeta(preferred);
      const alt = meta.alternateIds.find((cand) => cand !== preferred);
      if (alt) {
        repeatFixes += 1;
        return alt;
      }
    }
    if (len >= 1 && pages[len - 1].layoutTemplate === preferred && (preferred === 'featured_story' || preferred === 'minimalist_story')) {
      const alt = getTemplateMeta(preferred).alternateIds[0];
      if (alt) {
        repeatFixes += 1;
        return alt;
      }
    }
    return preferred;
  };

  let chaptersCovered = 0;
  for (const [, group] of chapterMap.entries()) {
    if (group.items.length === 0) continue;
    chaptersCovered += 1;
    const ch = group.chapter;
    const baseTheme: SouvenirVisualTheme = ch?.visualTheme || 'heritage_ivory';

    if (includeDividers && ch) {
      const divId = `auto-page-${pageCursor}`;
      pages.push({
        tempId: divId,
        pageNumber: pageCursor,
        titleBn: ch.titleBn,
        titleEn: ch.titleEn,
        subtitleBn: ch.subtitleBn,
        subtitleEn: ch.subtitleEn,
        layoutTemplate: 'chapter_divider',
        chapterId: ch.id,
        spreadGroupId: null,
        visualTheme: baseTheme,
        pageKind: 'divider',
        layoutMetadata: {
          introTextBn: ch.introTextBn,
          introTextEn: ch.introTextEn,
          coverImageUrl: ch.coverImageUrl,
        },
        isVisible: true,
        isAutoGenerated: true,
        displayRank: pageCursor * 1000,
      });
      pageCursor += 1;
    }

    // Sort featured first, then longer/richer pieces to establish anchor rhythm
    const sorted = [...group.items].sort((a, b) => {
      if (a.sub.isFeatured !== b.sub.isFeatured) return a.sub.isFeatured ? -1 : 1;
      return b.prof.charCount - a.prof.charCount;
    });

    const queue = [...sorted];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const meta = getTemplateMeta(current.prof.recommendedTemplate);

      // Pack 2-3 compatible short stories together cleanly into multi-story / mixed grid / collage
      if (meta.maxItems >= 2 && current.prof.charCount <= 720 && queue.length > 0) {
        const chosenTpl = pickAlternateIfMonotonous(
          current.prof.imageCount >= 2 ? 'photo_collage' : current.prof.isTeacher ? 'teachers_message' : 'classic_multi_story'
        );
        const tplCapacity = getTemplateMeta(chosenTpl);
        const scaledCharBudget = Math.max(400, Math.round(tplCapacity.idealCharsPerPage * capacityFactor));
        const bucket: Array<{ sub: SouvenirSubmission; prof: SubmissionContentProfile }> = [current];
        let totalChars = current.prof.charCount;

        while (
          bucket.length < tplCapacity.maxItems &&
          queue.length > 0 &&
          totalChars + queue[0].prof.charCount <= scaledCharBudget + 250 &&
          queue[0].prof.charCount <= 850
        ) {
          const next = queue.shift()!;
          bucket.push(next);
          totalChars += next.prof.charCount;
        }

        const pId = `auto-page-${pageCursor}`;
        pages.push({
          tempId: pId,
          pageNumber: pageCursor,
          titleBn: ch?.titleBn || 'স্মৃতিকথা সংগ্রহ',
          titleEn: ch?.titleEn || 'Alumni Chronicles',
          subtitleBn: bucket.length > 1 ? `${bucket.length}টি রচনা` : bucket[0].sub.sscBatch || '',
          subtitleEn: bucket.length > 1 ? `${bucket.length} Contributions` : bucket[0].sub.sscBatch || '',
          layoutTemplate: chosenTpl,
          chapterId: ch?.id || null,
          spreadGroupId: tplCapacity.isDoubleSpread ? `spread-${pageCursor}` : null,
          visualTheme: pageCursor % 2 === 0 ? 'warm_parchment' : baseTheme,
          pageKind: 'editorial',
          layoutMetadata: {
            imagePlacement: current.prof.recommendedImagePlacement,
            showCaptions: bucket.some((b) => b.prof.hasCaptions),
            spacing: options.defaultSpacing || 'balanced',
            typography: {
              fontScale,
              columns: chosenTpl === 'classic_multi_story' && bucket.length === 1 ? 2 : 1,
            },
          },
          isVisible: true,
          isAutoGenerated: true,
          displayRank: pageCursor * 1000,
        });

        bucket.forEach((entry, idx) => {
          assignments.push({
            pageTempId: pId,
            submissionId: entry.sub.id,
            positionRank: (idx + 1) * 1000,
            partIndex: 1,
            partTotal: 1,
            charOffsetStart: 0,
            charOffsetEnd: null,
            isFeaturedOnPage: idx === 0,
          });
        });
        pageCursor += 1;
        continue;
      }

      // Single hero or multi-page continuation for longer stories (zero truncation!)
      const finalTemplate = pickAlternateIfMonotonous(current.prof.recommendedTemplate);
      const finalMeta = getTemplateMeta(finalTemplate);
      const scaledPageChars = Math.max(450, Math.round(finalMeta.idealCharsPerPage * capacityFactor));
      const slices = computeContinuationSlices(current.sub.contentPlain || '', scaledPageChars);
      if (slices.length > 1) continuationSplits += 1;

      const spreadId = finalMeta.isDoubleSpread ? `spread-${pageCursor}` : null;
      slices.forEach((slice, sIdx) => {
        const pId = `auto-page-${pageCursor}`;
        const sliceTpl = sIdx === 0 ? finalTemplate : pickAlternateIfMonotonous('minimalist_story');
        pages.push({
          tempId: pId,
          pageNumber: pageCursor,
          titleBn: current.sub.title,
          titleEn: current.sub.title,
          subtitleBn:
            slices.length > 1
              ? `${current.sub.contributorName} • পর্ব ${sIdx + 1}/${slices.length}`
              : current.sub.contributorName,
          subtitleEn:
            slices.length > 1
              ? `${current.sub.contributorName} • Part ${sIdx + 1} of ${slices.length}`
              : current.sub.contributorName,
          layoutTemplate: sliceTpl,
          chapterId: ch?.id || null,
          spreadGroupId: spreadId,
          visualTheme: sIdx > 0 ? 'heritage_ivory' : baseTheme,
          pageKind: 'editorial',
          layoutMetadata: {
            continuationPart: sIdx + 1,
            continuationTotal: slices.length,
            imagePlacement: sIdx === 0 ? current.prof.recommendedImagePlacement : 'auto',
            showCaptions: current.prof.hasCaptions,
            isDedicatedPhotoPage: finalTemplate === 'full_page_photography' || finalTemplate === 'photo_showcase',
            spacing: options.defaultSpacing || 'balanced',
            typography: {
              fontScale,
              columns:
                sliceTpl === 'minimalist_story' && slice.end - slice.start > 900
                  ? 2
                  : 1,
            },
          },
          isVisible: true,
          isAutoGenerated: true,
          displayRank: pageCursor * 1000,
        });
        assignments.push({
          pageTempId: pId,
          submissionId: current.sub.id,
          positionRank: 1000,
          partIndex: sIdx + 1,
          partTotal: slices.length,
          charOffsetStart: slice.start,
          charOffsetEnd: slice.end,
          isFeaturedOnPage: sIdx === 0,
        });
        pageCursor += 1;
      });
    }
  }

  // Add closing tribute page if book has content
  if (pages.length > 0 && pages[pages.length - 1].layoutTemplate !== 'closing_tribute') {
    pages.push({
      tempId: `auto-page-${pageCursor}`,
      pageNumber: pageCursor,
      titleBn: 'সমাপনী শ্রদ্ধাঞ্জলি ও কৃতজ্ঞতা',
      titleEn: 'Closing Tribute & Colophon',
      subtitleBn: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭',
      subtitleEn: '65 Years of Eternal Pride & Fellowship',
      layoutTemplate: 'closing_tribute',
      chapterId: orderedChapters.find((c) => c.slug.includes('closing'))?.id || null,
      spreadGroupId: null,
      visualTheme: 'midnight_ink',
      pageKind: 'closing',
      layoutMetadata: {},
      isVisible: true,
      isAutoGenerated: true,
      displayRank: pageCursor * 1000,
    });
  }

  const uniqueTemplates = new Set(pages.map((p) => p.layoutTemplate));
  return {
    pages,
    assignments,
    stats: {
      totalSubmissions: eligible.length + lockedSubmissionIds.size,
      totalPages: pages.length,
      lockedPagesPreserved: orderedLocked.length,
      templateVarietyCount: uniqueTemplates.size,
      consecutiveRepeatViolationsFixed: repeatFixes,
      continuationSplits,
      chaptersCovered,
    },
  };
}

/**
 * Selectively regenerates ONLY the unlocked pages belonging to one chapter,
 * leaving locked pages and all other chapters completely untouched.
 */
export function regenerateChapterLayout(
  chapterId: string,
  allSubmissions: SouvenirSubmission[],
  chapters: SouvenirChapterModel[],
  existingPages: SouvenirPageModel[],
  existingAssignments: SouvenirPageAssignmentMeta[],
  options: { includeChapterDividers?: boolean } = {}
): {
  pages: AutoGeneratedPageDraft[];
  assignments: AutoGeneratedAssignmentDraft[];
  affectedCount: number;
  skippedLockedCount: number;
} {
  const targetChapter = chapters.find((c) => c.id === chapterId);
  if (!targetChapter) {
    throw new Error('Chapter not found');
  }

  const chapterPages = existingPages.filter((p) => p.chapterId === chapterId);
  const lockedInChapter = chapterPages.filter((p) => Boolean(p.layoutMetadata?.isLocked));
  const unlockedInChapter = chapterPages.filter((p) => !p.layoutMetadata?.isLocked);
  const unlockedIds = new Set(unlockedInChapter.map((p) => p.id));

  const otherPages = existingPages.filter((p) => p.chapterId !== chapterId);
  const lockedIds = new Set(lockedInChapter.map((p) => p.id));
  const unlockedSubIds = new Set(
    existingAssignments.filter((a) => unlockedIds.has(a.pageId)).map((a) => a.submissionId)
  );
  const chapterSubs = allSubmissions.filter((s) => unlockedSubIds.has(s.id));

  const subPlan = generateSmartAutoLayoutPlan(chapterSubs, [targetChapter], {
    includeChapterDividers: options.includeChapterDividers ?? false,
    startPageNumber: 1,
    lockedPages: lockedInChapter,
    lockedAssignments: existingAssignments.filter((a) => lockedIds.has(a.pageId)),
  });

  // Remove trailing auto closing tribute when regenerating an interior chapter
  const regenPages = subPlan.pages.filter((p) => p.layoutTemplate !== 'closing_tribute');
  const regenTempIds = new Set(regenPages.map((p) => p.tempId));
  const regenAssigns = subPlan.assignments.filter((a) => regenTempIds.has(a.pageTempId));

  // Merge back cleanly keeping other chapters in order
  const preservedDrafts: AutoGeneratedPageDraft[] = otherPages.map((p, idx) => ({
    tempId: `keep-${p.id}`,
    existingPageId: p.id,
    pageNumber: idx + 1,
    titleBn: p.titleBn,
    titleEn: p.titleEn,
    subtitleBn: p.subtitleBn,
    subtitleEn: p.subtitleEn,
    layoutTemplate: p.layoutTemplate,
    chapterId: p.chapterId || null,
    spreadGroupId: p.spreadGroupId || null,
    visualTheme: p.visualTheme || 'heritage_ivory',
    pageKind: p.pageKind || 'editorial',
    layoutMetadata: p.layoutMetadata || {},
    isVisible: p.isVisible,
    isAutoGenerated: Boolean(p.isAutoGenerated),
    displayRank: p.displayRank,
    isLocked: Boolean(p.layoutMetadata?.isLocked),
  }));

  const preservedAssigns: AutoGeneratedAssignmentDraft[] = existingAssignments
    .filter((a) => otherPages.some((p) => p.id === a.pageId))
    .map((a) => ({
      pageTempId: `keep-${a.pageId}`,
      submissionId: a.submissionId,
      positionRank: a.positionRank,
      partIndex: a.partIndex,
      partTotal: a.partTotal,
      charOffsetStart: a.charOffsetStart,
      charOffsetEnd: a.charOffsetEnd ?? null,
      isFeaturedOnPage: a.isFeaturedOnPage,
    }));

  const combinedPages = [...preservedDrafts, ...regenPages].map((p, i) => ({
    ...p,
    pageNumber: i + 1,
    displayRank: (i + 1) * 1000,
  }));

  return {
    pages: combinedPages,
    assignments: [...preservedAssigns, ...regenAssigns],
    affectedCount: regenPages.filter((p) => !p.isLocked).length,
    skippedLockedCount: lockedInChapter.length,
  };
}

/**
 * Re-optimizes a single unlocked page's editorial template, image placement,
 * caption toggle, and typography balance without altering any other page.
 */
export function regenerateSinglePageLayout(
  page: SouvenirPageModel,
  pageSubmissions: SouvenirSubmission[]
): Partial<SouvenirPageModel> | null {
  if (page.layoutMetadata?.isLocked) return null;
  if (pageSubmissions.length === 0) return null;

  const profiles = pageSubmissions.map((s) => ({ sub: s, prof: analyzeSubmissionForEditorial(s) }));
  const primary = profiles[0].prof;
  let nextTemplate: SouvenirPageTemplate = primary.recommendedTemplate;
  if (pageSubmissions.length >= 2) {
    nextTemplate = profiles.some((p) => p.prof.imageCount >= 2)
      ? 'photo_collage'
      : profiles.every((p) => p.prof.isTeacher)
        ? 'teachers_message'
        : 'classic_multi_story';
  }
  const hasCaptions = profiles.some((p) => p.prof.hasCaptions);
  const nextMeta: SouvenirPageLayoutMetadata = {
    ...(page.layoutMetadata || {}),
    imagePlacement: primary.recommendedImagePlacement,
    showCaptions: hasCaptions,
    isDedicatedPhotoPage: nextTemplate === 'full_page_photography' || nextTemplate === 'photo_showcase',
    typography: {
      ...(page.layoutMetadata?.typography || {}),
      columns:
        pageSubmissions.length === 1 && primary.charCount >= 900 && !primary.isPoetry
          ? 2
          : 1,
    },
  };
  return {
    layoutTemplate: nextTemplate,
    layoutMetadata: nextMeta,
  };
}

export function normalizePageAssignmentMap(
  assignments: SouvenirPageAssignmentMeta[]
): Map<string, SouvenirPageAssignmentMeta[]> {
  const byPage = new Map<string, SouvenirPageAssignmentMeta[]>();
  for (const a of assignments) {
    const arr = byPage.get(a.pageId) || [];
    arr.push(a);
    byPage.set(a.pageId, arr);
  }
  for (const [, arr] of byPage.entries()) {
    arr.sort((x, y) => x.positionRank - y.positionRank || x.partIndex - y.partIndex);
  }
  return byPage;
}
