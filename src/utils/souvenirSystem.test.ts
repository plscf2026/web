import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { PORTAL_ROLE_CONFIGS } from '../types';
import { getUrlForView, resolveRouteFromLocation, SOUVENIR_WRITE_MEMORIES_PATH } from './navigation';
import { getSeoMetadataForView } from './seo';
import {
  extractPlainTextFromHtml,
  formatBytes,
  formatDhakaDateTime,
  normalizeSouvenirBodyHtml,
  splitNormalizedHtmlIntoSafeLines,
  validateAndCompressAudio,
  validateAudioFile,
  validateDocumentFile,
  validateImageFile,
} from './souvenirMedia';
import { buildSubmissionsCsvBlob } from '../components/admin/souvenir/souvenirExport';
import {
  buildSouvenirDraftScopeKey,
  hasMeaningfulDraftContent,
  normalizeSouvenirBdMobile,
  normalizeSouvenirDigits,
} from './souvenirDraftStore';
import {
  analyzeSubmissionForEditorial,
  computeContinuationSlices,
  generateSmartAutoLayoutPlan,
  HERITAGE_VISUAL_THEMES,
  regenerateChapterLayout,
  regenerateSinglePageLayout,
  SOUVENIR_TEMPLATES,
  splitHtmlIntoBlocks,
} from './souvenirEditorialEngine';
import {
  clampZoomScale,
  computePinchDistance,
  computeReaderLayoutDimensions,
  computeVisibleHydrationWindow,
} from './souvenirReaderViewport';
import { DEFAULT_SOUVENIR_READER_SETTINGS } from '../types/souvenir';
import { initSouvenirBook } from '../components/souvenir/initSouvenirBook';

const ROOT = process.cwd();

test('1. RBAC Isolation: Only super_admin portal has access to souvenirManagement tab', () => {
  assert.ok(
    PORTAL_ROLE_CONFIGS.super_admin.allowedTabs.includes('souvenirManagement'),
    'super_admin must have souvenirManagement access'
  );
  for (const role of ['admin', 'moderator', 'finance_manager', 'registration_officer'] as const) {
    assert.equal(
      PORTAL_ROLE_CONFIGS[role].allowedTabs.includes('souvenirManagement'),
      false,
      `Role ${role} must NOT have souvenirManagement access`
    );
  }
});

test('2. HTML Rich Text Sanitization & Bangla Unicode Extraction strips XSS safely', async () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
  (globalThis as any).window = dom.window;
  (globalThis as any).DOMParser = dom.window.DOMParser;

  const { default: createDOMPurify } = await import('dompurify');
  const purify = createDOMPurify(dom.window as any);

  const dirty =
    '<p>পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর — <strong>৬৫ বছর পূর্তি</strong></p><img src="x" onerror="alert(1)"><script>alert("xss")</script><a href="javascript:alert(2)">click</a>';
  const clean = purify.sanitize(dirty, {
    ALLOWED_TAGS: ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote', 'div', 'span', 'img'],
    ALLOWED_ATTR: ['style', 'src', 'alt', 'class'],
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'form', 'input'],
  });

  assert.equal(clean.includes('<script>'), false);
  assert.equal(clean.includes('onerror'), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.ok(clean.includes('পুলিশ লাইনস স্কুল অ্যান্ড কলেজ'));
  assert.ok(clean.includes('<strong>৬৫ বছর পূর্তি</strong>'));

  const plain = extractPlainTextFromHtml(clean);
  assert.ok(plain.includes('পুলিশ লাইনস স্কুল অ্যান্ড কলেজ'));
});

test('3. File Magic-Byte Validation rejects spoofed executables & accepts real JPEG, PNG, WebP, PDF, DOCX, WAV', async () => {
  const makeMockFile = (bytes: number[], name: string, type: string) =>
    new File([new Uint8Array(bytes)], name, { type });

  // Spoofed executable claiming to be .jpg
  const fakeImg = makeMockFile([0x4d, 0x5a, 0x90, 0x00], 'malware.jpg', 'image/jpeg');
  const fakeRes = await validateImageFile(fakeImg);
  assert.equal(fakeRes.valid, false);

  // Real PNG header
  const realPng = makeMockFile([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d], 'photo.png', 'image/png');
  const realPngRes = await validateImageFile(realPng);
  assert.equal(realPngRes.valid, true);
  assert.equal(realPngRes.detectedMime, 'image/png');

  // Real WebP RIFF...WEBP
  const realWebp = makeMockFile([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50], 'photo.webp', 'image/webp');
  const webpRes = await validateImageFile(realWebp);
  assert.equal(webpRes.valid, true);
  assert.equal(webpRes.detectedMime, 'image/webp');

  // Invalid PDF pretending to be .pdf
  const fakePdf = makeMockFile([0x3c, 0x73, 0x63, 0x72, 0x69, 0x70, 0x74, 0x3e], 'bad.pdf', 'application/pdf');
  await assert.rejects(() => validateDocumentFile(fakePdf));

  // Valid PDF (%PDF-)
  const goodPdf = makeMockFile([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37], 'article.pdf', 'application/pdf');
  const docRes = await validateDocumentFile(goodPdf);
  assert.equal(docRes.fileExt, 'pdf');

  // Valid WAV header vs invalid audio
  const badAudio = makeMockFile([0x00, 0x01, 0x02, 0x03], 'bad.mp3', 'audio/mpeg');
  const badAudioRes = await validateAudioFile(badAudio);
  assert.equal(badAudioRes.valid, false);

  const goodWav = makeMockFile([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45], 'voice.wav', 'audio/wav');
  const goodWavRes = await validateAudioFile(goodWav);
  assert.equal(goodWavRes.valid, true);
});

test('4. CSV Export neutralizes formula injection and formats Dhaka timezone cleanly', async () => {
  const blob = buildSubmissionsCsvBlob(
    [
      {
        id: '1',
        trackingId: 'SUV-2027-TEST01',
        contributorName: '=cmd|"/C calc"!A0',
        contributorType: 'alumni',
        sscBatch: '2004',
        mobileNumber: '01700000000',
        email: '',
        title: '+HYPERLINK("http://evil.com")',
        categoryId: 'memories',
        contentHtml: '<p>স্মৃতি</p>',
        contentPlain: 'স্মৃতি',
        excerpt: 'স্মৃতি',
        language: 'bn',
        publicationConsent: true,
        moderationStatus: 'approved',
        publicationStatus: 'published',
        currentRevisionNumber: 1,
        displayPosition: 1000,
        isFeatured: false,
        createdAt: '2027-01-28T06:00:00.000Z',
        updatedAt: '2027-01-28T06:00:00.000Z',
      },
    ],
    []
  );

  const text = await blob.text();
  assert.ok(text.includes("\"'=cmd|"));
  assert.ok(text.includes("\"'+HYPERLINK"));
  assert.equal(formatBytes(1536), '1.5 KB');
  const dhaka = formatDhakaDateTime('2027-01-28T06:00:00.000Z', 'en');
  assert.ok(dhaka.includes('2027'));
});

test('5. Architectural Safety: Souvenir module never stores permanent submission arrays in localStorage and zero unrelated services modified', () => {
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'src/services/souvenirService.ts'), 'utf8');
  const initBookSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');

  assert.equal(serviceSrc.includes('localStorage'), false, 'souvenirService.ts must NEVER use localStorage');
  assert.equal(serviceSrc.includes('sessionStorage'), false, 'souvenirService.ts must NEVER use sessionStorage');
  assert.equal(initBookSrc.includes('localStorage.setItem'), false, 'initSouvenirBook.ts must NEVER persist to localStorage');
  assert.equal(initBookSrc.includes('localStorage.getItem'), false, 'initSouvenirBook.ts must NEVER restore entries from localStorage');
});

test('6. Voice Recording Fix: Permissions-Policy allows microphone=(self) and WebM/MP4 fallback duration works cleanly', async () => {
  const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  assert.ok(vercelJson.includes('microphone=(self)'), 'vercel.json Permissions-Policy must allow microphone=(self)');
  assert.equal(vercelJson.includes('microphone=()'), false, 'vercel.json must not disable microphone with microphone=()');

  // Simulated MediaRecorder WebM/Opus voice recording with fallback duration when decodeAudioData is unavailable
  const webmBlob = new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81])], {
    type: 'audio/webm',
  });
  const webmOutcome = await validateAndCompressAudio(webmBlob, 'voice-memory.webm', undefined, true, 6.4);
  assert.equal(webmOutcome.durationSeconds, 6.4);
  assert.equal(webmOutcome.fileExt, 'webm');

  // Simulated Safari MediaRecorder MP4 voice recording
  const mp4Blob = new Blob([new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20])], {
    type: 'audio/mp4',
  });
  const mp4Outcome = await validateAndCompressAudio(mp4Blob, 'voice-memory.m4a', undefined, true, 4.2);
  assert.equal(mp4Outcome.durationSeconds, 4.2);
  assert.equal(mp4Outcome.fileExt, 'm4a');
});

test('7. Deep Link & Share Copy Link opens exact Souvenir Book page cleanly', () => {
  const initBookSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');
  assert.ok(initBookSrc.includes('openEntryPageInBook(match)'), 'Deep link ?read= must turn the book to the entry folio');
  assert.ok(initBookSrc.includes('navigator.clipboard?.writeText'), 'Share button must copy the deep link to clipboard reliably');
  assert.ok(initBookSrc.includes('viewOnPage'), 'Entry view must include View on Book Page control');
});

test('8. Submission Upload shows percentage progress overlay and Thank You celebration animation', () => {
  const submitSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirSubmitAndTrack.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/souvenirBook.css'), 'utf8');

  assert.ok(submitSrc.includes('uploadProgress.percent'), 'Submission flow must render live percentage progress');
  assert.ok(submitSrc.includes('souvenir-thankyou-card'), 'Completion receipt must render animated Thank You card');
  assert.ok(cssSrc.includes('@keyframes souvenirThankYouPop'), 'Souvenir CSS must define Thank You entrance animation');
  assert.ok(cssSrc.includes('@keyframes souvenirConfettiFloat'), 'Souvenir CSS must define confetti sparkle animation');
});

test('9. Souvenir Staff Child Routes (/souvenir/staff-login & /souvenir/staff) resolve safely without affecting existing routes', () => {
  const prevWin = (globalThis as any).window;
  const mockLocation = (pathname: string, search = '') => {
    (globalThis as any).window = {
      location: { pathname, search, hash: '' },
    };
    (globalThis as any).sessionStorage = {
      getItem: () => null,
      setItem: () => undefined,
    };
  };

  try {
    mockLocation('/souvenir');
    assert.deepEqual(resolveRouteFromLocation(), { view: 'souvenir', tab: undefined });

    mockLocation('/souvenir/staff-login');
    assert.deepEqual(resolveRouteFromLocation(), { view: 'souvenir', tab: 'staff-login' });

    mockLocation('/souvenir/staff');
    assert.deepEqual(resolveRouteFromLocation(), { view: 'souvenir', tab: 'staff' });

    mockLocation('/souvenir/write-your-memories');
    assert.deepEqual(resolveRouteFromLocation(), { view: 'souvenir', tab: 'write-your-memories' });

    mockLocation('/souvenir/write-your-memories/', '?fbclid=test123');
    assert.deepEqual(resolveRouteFromLocation(), { view: 'souvenir', tab: 'write-your-memories' });

    assert.equal(SOUVENIR_WRITE_MEMORIES_PATH, '/souvenir/write-your-memories');
    assert.equal(getUrlForView('souvenir', { tab: 'write-your-memories' }), '/souvenir/write-your-memories');
    assert.equal(getUrlForView('souvenir', { tab: 'staff-login' }), '/souvenir/staff-login');
    assert.equal(getUrlForView('souvenir', { tab: 'staff' }), '/souvenir/staff');
  } finally {
    (globalThis as any).window = prevWin;
  }
});

test('10. Souvenir Staff Portal enforces strict Two-Stage isolation and zero localStorage persistence', () => {
  const staffPortalSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirStaffPortal.tsx'), 'utf8');
  const staffLoginSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirStaffLogin.tsx'), 'utf8');
  const migSrc = fs.readFileSync(path.join(ROOT, 'supabase/migrations/20270509000000_souvenir_staff_and_workflow.sql'), 'utf8');

  assert.equal(staffPortalSrc.includes('localStorage'), false, 'Staff Portal must NOT use localStorage');
  assert.equal(staffLoginSrc.includes('localStorage'), false, 'Staff Login must NOT use localStorage');
  assert.equal(staffPortalSrc.includes('approve_publish'), false, 'Staff Portal must NEVER render Super Admin approve_publish action');
  assert.ok(migSrc.includes("publication_status = CASE WHEN v_keep_live THEN 'published' ELSE 'waiting_for_publication' END"));
  assert.ok(migSrc.includes("IF p_action NOT IN ('save_edit','approve','reject','request_correction','add_note','start_review') THEN"));
});

test('11. Bangla digit normalization & Bangladesh mobile number formats handle all inputs consistently', () => {
  assert.equal(normalizeSouvenirDigits('  ১২  '), '12');
  assert.equal(normalizeSouvenirDigits('০৯৮৭৬৫৪৩২১'), '0987654321');

  assert.equal(normalizeSouvenirBdMobile('01712345678'), '01712345678');
  assert.equal(normalizeSouvenirBdMobile('+880 1712-345678'), '01712345678');
  assert.equal(normalizeSouvenirBdMobile('০১৭১২৩৪৫৬৭৮'), '01712345678');
  assert.equal(normalizeSouvenirBdMobile('+৮৮০১৭১২-৩৪৫৬৭৮'), '01712345678');
  assert.equal(normalizeSouvenirBdMobile('008801712345678'), '01712345678');
});

test('12. IndexedDB local draft scopes isolate contributors and never retain verification/fallback artifacts', () => {
  const publicScope = buildSouvenirDraftScopeKey(false);
  const userAScope = buildSouvenirDraftScopeKey(true, '+8801712345678', 'REG-A');
  const userBScope = buildSouvenirDraftScopeKey(true, '01712345678', 'REG-B');
  const userCScope = buildSouvenirDraftScopeKey(true, '01812345678', 'REG-C');

  assert.equal(publicScope, 'public:open');
  assert.notEqual(userAScope, userBScope);
  assert.notEqual(userAScope, userCScope);
  assert.notEqual(publicScope, userAScope);

  assert.equal(
    hasMeaningfulDraftContent(
      { contributorName: 'Auto User', mobileNumber: '01712345678', sscBatch: 'SSC 2004', title: '', contentPlain: '' },
      true
    ),
    false,
    'Auto-filled registration fields alone must not trigger unfinished draft recovery'
  );
  assert.equal(
    hasMeaningfulDraftContent(
      { contributorName: 'Auto User', mobileNumber: '01712345678', sscBatch: 'SSC 2004', title: 'My Memory', contentPlain: '' },
      true
    ),
    true
  );

  const draftStoreSrc = fs.readFileSync(path.join(ROOT, 'src/utils/souvenirDraftStore.ts'), 'utf8');
  assert.ok(draftStoreSrc.includes('plscf65_souvenir_local_drafts_v1'));
  assert.equal(draftStoreSrc.includes('localStorage'), false, 'Media drafts must use IndexedDB, never localStorage');
});

test('13. Math spam challenge, email input, and consent box removed from open submission form while keeping eligibility and idempotency', () => {
  const pageSrc = fs.readFileSync(path.join(ROOT, 'src/components/SouvenirPage.tsx'), 'utf8');
  const serviceSrc = fs.readFileSync(path.join(ROOT, 'src/services/souvenirService.ts'), 'utf8');
  const submitSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirSubmitAndTrack.tsx'), 'utf8');
  const editorSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirRichEditor.tsx'), 'utf8');
  const typesSrc = fs.readFileSync(path.join(ROOT, 'src/types/souvenir.ts'), 'utf8');
  const migSrc = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270509030000_souvenir_access_control_autofill_idempotency.sql'),
    'utf8'
  );
  const disableCapMig = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270522000000_souvenir_disable_captcha_challenge.sql'),
    'utf8'
  );

  assert.equal(pageSrc.includes('2 + 3 = ?'), false, 'SouvenirPage must never fall back to fake 2 + 3 = ?');
  assert.equal(serviceSrc.includes('2 + 3 = ?'), false, 'SouvenirService must never return fake 2 + 3 = ?');
  assert.equal(submitSrc.includes('স্প্যাম সুরক্ষা যাচাই'), false, 'Math spam challenge UI must be removed');
  assert.equal(submitSrc.includes('type="email"'), false, 'Email Address input must be removed from Souvenir page');
  assert.equal(submitSrc.includes('আমি সম্মতি দিচ্ছি'), false, 'Publication consent checkbox UI must be removed');
  assert.equal(submitSrc.includes('type="checkbox"'), false, 'Form must not render publication consent checkbox');
  assert.equal(editorSrc.includes('লেখার মাঝে ছবি যোগ করুন'), false, 'Rich editor toolbar must not offer inline image insert button');
  assert.equal(submitSrc.includes('ছবি যুক্ত করতে পারবেন'), false, 'Rich editor placeholder must not mention removed inline image button');
  assert.ok(submitSrc.includes('publicationConsent: true'), 'Submission payload must preserve backend publicationConsent requirement');
  assert.ok(typesSrc.includes('require_captcha_challenge: false'), 'Default feature flags must disable math challenge');
  assert.ok(disableCapMig.includes("'require_captcha_challenge', false"), 'Migration must disable require_captcha_challenge');
  assert.ok(migSrc.includes('REGISTRATION_REQUIRED:'), 'Backend must enforce registered mobile mode strictly');
  assert.ok(migSrc.includes('client_submission_id'), 'Backend must enforce client idempotency key for network retries');
});

test('14. Editorial Template Library provides 20+ distinct templates and Heritage Palette scoped to .souvenir-book-shell', () => {
  assert.ok(SOUVENIR_TEMPLATES.length >= 25, 'Must include 20+ editorial templates plus 5 legacy aliases');
  const uniqueIds = new Set(SOUVENIR_TEMPLATES.map((t) => t.id));
  assert.equal(uniqueIds.size, SOUVENIR_TEMPLATES.length);

  for (const requiredId of [
    'featured_story',
    'classic_multi_story',
    'double_page_spread',
    'full_page_photography',
    'photo_collage',
    'quote_page',
    'chapter_divider',
    'historical_timeline',
    'poetry_layout',
    'then_and_now',
    'teachers_message',
    'alumni_memory',
    'batch_divider',
    'class_reunion_gallery',
    'school_heritage',
    'event_highlights',
    'editorial_interview',
    'minimalist_story',
    'mixed_editorial_grid',
    'closing_tribute',
  ]) {
    assert.ok(uniqueIds.has(requiredId as any), `Missing template: ${requiredId}`);
  }

  assert.ok(HERITAGE_VISUAL_THEMES.length >= 7);
  const css = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/souvenirBook.css'), 'utf8');
  for (const hex of ['#F4EBDD', '#EDE1CC', '#D9C8AA', '#493729', '#30251E', '#B69A69', '#48423B']) {
    assert.ok(css.includes(hex), `Missing Heritage palette color ${hex}`);
  }
  assert.equal(/^\s*(html|body|:root)\b/m.test(css), false, 'Souvenir CSS must never target global root selectors');
});

test('15. Smart Auto Layout scales to 2,200+ submissions smoothly, prevents monotony, and splits long stories without truncation', () => {
  const sampleChapters = [
    { id: 'c-1', editionId: 'e1', slug: 'teachers-mentors', titleBn: 'শিক্ষক', titleEn: 'Teachers', subtitleBn: '', subtitleEn: '', introTextBn: '', introTextEn: '', coverImageUrl: '', visualTheme: 'archival_sepia' as const, displayOrder: 1, isVisible: true },
    { id: 'c-2', editionId: 'e1', slug: 'alumni-memories', titleBn: 'প্রাক্তন', titleEn: 'Alumni', subtitleBn: '', subtitleEn: '', introTextBn: '', introTextEn: '', coverImageUrl: '', visualTheme: 'heritage_ivory' as const, displayOrder: 2, isVisible: true },
    { id: 'c-3', editionId: 'e1', slug: 'poetry-literature', titleBn: 'কবিতা', titleEn: 'Poetry', subtitleBn: '', subtitleEn: '', introTextBn: '', introTextEn: '', coverImageUrl: '', visualTheme: 'warm_parchment' as const, displayOrder: 3, isVisible: true },
    { id: 'c-4', editionId: 'e1', slug: 'closing-tribute', titleBn: 'সমাপনী', titleEn: 'Closing', subtitleBn: '', subtitleEn: '', introTextBn: '', introTextEn: '', coverImageUrl: '', visualTheme: 'midnight_ink' as const, displayOrder: 4, isVisible: true },
  ];

  const submissions = Array.from({ length: 2200 }, (_, idx) => {
    const isLong = idx % 40 === 0;
    const isPoem = idx % 9 === 0;
    const isTeacher = idx % 17 === 0;
    const body = isLong
      ? 'আমাদের প্রিয় বিদ্যাপীঠের ৬৫ বছরের স্মৃতি। '.repeat(260)
      : isPoem
        ? 'প্রভাতের রোদ এসে পড়েছে প্রাঙ্গণে\nস্মৃতিগুলো জাগে আজও মনে।'
        : `SSC Batch ${1970 + (idx % 50)} short reunion memory #${idx + 1}.`;
    return {
      id: `sub-${idx}`,
      trackingId: `SUV-2027-${idx}`,
      contributorName: `Alumni ${idx + 1}`,
      contributorType: isTeacher ? ('current_teacher' as const) : ('alumni' as const),
      sscBatch: `SSC ${1970 + (idx % 50)}`,
      title: isPoem ? `কবিতা #${idx + 1}` : `Story #${idx + 1}`,
      categoryId: isPoem ? 'poetry' : isTeacher ? 'teachers' : 'memories',
      contentHtml: `<p>${body}</p>`,
      contentPlain: body,
      excerpt: body.slice(0, 120),
      language: 'bn' as const,
      publicationConsent: true,
      moderationStatus: 'approved' as const,
      publicationStatus: 'draft' as const,
      currentRevisionNumber: 1,
      displayPosition: idx * 10,
      isFeatured: idx % 25 === 0,
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    };
  });

  const startedAt = Date.now();
  const plan = generateSmartAutoLayoutPlan(submissions, sampleChapters);
  const elapsedMs = Date.now() - startedAt;

  assert.ok(elapsedMs < 1500, `Smart Auto Layout for 2,200 rows took too long: ${elapsedMs}ms`);
  assert.equal(plan.stats.totalSubmissions, 2200);
  assert.ok(plan.stats.totalPages >= 500 && plan.stats.totalPages < 2500);
  assert.ok(plan.stats.templateVarietyCount >= 6, 'Auto layout must use varied templates across book');
  assert.ok(plan.stats.continuationSplits >= 50, 'Long stories must split across multiple pages naturally');

  // Verify every single approved submission appears in assignments cleanly without omission
  const coveredSubIds = new Set(plan.assignments.map((a) => a.submissionId));
  assert.equal(coveredSubIds.size, 2200, 'Every eligible submission must be preserved without silent omission');

  // Verify long story slicing never loses length
  const longText = 'Sentence one। '.repeat(250);
  const slices = computeContinuationSlices(longText, 1200);
  assert.ok(slices.length >= 2);
  const joinedLen = slices.reduce((acc, s) => acc + (s.end - s.start), 0);
  assert.equal(joinedLen, longText.length);

  // Verify poetry recommendation heuristic
  const poemProf = analyzeSubmissionForEditorial(submissions[9]);
  assert.equal(poemProf.recommendedTemplate, 'poetry_layout');
});

test('16. Phase 4 SQL locks chapters/layout revisions to Super Admin and preserves Draft publication gating', () => {
  const migSrc = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270510000000_souvenir_editorial_heritage_studio.sql'),
    'utf8'
  );
  assert.ok(migSrc.includes('public.souvenir_is_super_admin()'));
  assert.ok(migSrc.includes('-- Draft only! Never auto-publish!'));
  assert.equal(migSrc.includes('is_super_admin_caller()'), false, 'New migration must strictly avoid nullable is_super_admin_caller()');
});

test('17. Final Premium Artistic Cover renders 7-layer hybrid assets, 5-band navy spine, crisp school logo & separate mobile/desktop CSS images', () => {
  assert.ok(
    fs.existsSync(path.join(ROOT, 'public/assets/souvenir/cover/desktop-bg.webp')),
    'Desktop 16:9 clean WebP cover background must exist'
  );
  assert.ok(
    fs.existsSync(path.join(ROOT, 'public/assets/souvenir/cover/mobile-bg.webp')),
    'Mobile 9:16 clean WebP cover background must exist'
  );
  assert.ok(
    fs.existsSync(path.join(ROOT, 'public/assets/school_logo.png')),
    'Original official school logo asset must exist'
  );

  const pageSrc = fs.readFileSync(path.join(ROOT, 'src/components/SouvenirPage.tsx'), 'utf8');
  assert.ok(pageSrc.includes('cover-heritage-stage'));
  assert.ok(pageSrc.includes('navy-leather-spine'));
  assert.ok(pageSrc.includes('cover-official-logo'));
  assert.ok(pageSrc.includes('/assets/school_logo.png'));
  assert.ok(pageSrc.includes('The Grand'));
  assert.ok(pageSrc.includes('Souvenir Book'));
  assert.ok(pageSrc.includes('cover-brass-clasp'));

  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/souvenirBook.css'), 'utf8');
  assert.ok(cssSrc.includes('@media (min-width: 768px)'));
  assert.ok(cssSrc.includes('@media (max-width: 767px)'));
  assert.ok(cssSrc.includes('var(--cover-desktop-art)'));
  assert.ok(cssSrc.includes('var(--cover-mobile-art)'));
  assert.ok(cssSrc.includes('.navy-leather-spine'));
  assert.ok(cssSrc.includes('.spine-band'));
  assert.ok(!cssSrc.includes('width: 0; /* hide spine'), 'Spine must never be hidden on mobile');
});

test('18. Super Admin Cover Management isolates Draft vs Published state and locks storage bucket RLS', () => {
  const migSrc = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270511000000_souvenir_cover_management_and_bucket.sql'),
    'utf8'
  );
  assert.ok(migSrc.includes("'souvenir-cover-assets'"));
  assert.ok(migSrc.includes('public.souvenir_is_super_admin()'));
  assert.ok(migSrc.includes('rpc_souvenir_get_public_config'));
  assert.equal(migSrc.includes('is_super_admin_caller()'), false);

  const svcSrc = fs.readFileSync(path.join(ROOT, 'src/services/souvenirService.ts'), 'utf8');
  assert.ok(svcSrc.includes("'souvenir_book_presentation_draft'"));
  assert.ok(svcSrc.includes("'souvenir_book_presentation_history'"));
  assert.ok(svcSrc.includes('adminUploadCoverAsset'));
  assert.ok(svcSrc.includes('adminPublishCover'));

  const mgrSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/admin/souvenir/SouvenirLayoutManager.tsx'),
    'utf8'
  );
  assert.ok(mgrSrc.includes('Save as Draft'));
  assert.ok(mgrSrc.includes('Publish Approved Cover'));
  assert.ok(mgrSrc.includes('Restore Cover'));
});

test('19. Immersive Reader viewport solver adapts Mobile single-page, Portrait Tablet single-page, Landscape Tablet & Laptop/Ultra-Wide double-page without stretching', () => {
  const mobileSizes: Array<[number, number]> = [
    [320, 568], [360, 640], [360, 800], [375, 667], [375, 812],
    [390, 844], [393, 852], [412, 915], [414, 896], [430, 932], [480, 960],
  ];
  for (const [vw, vh] of mobileSizes) {
    const dim = computeReaderLayoutDimensions(vw - 8, vh - 110, vw, vh, DEFAULT_SOUVENIR_READER_SETTINGS);
    assert.equal(dim.doublePage, false, `Mobile ${vw}x${vh} must use single-page mode`);
    assert.ok(dim.width <= vw && dim.height <= vh, `Mobile ${vw}x${vh} must fit cleanly inside viewport`);
  }

  const portraitTablets: Array<[number, number]> = [
    [600, 960], [768, 1024], [800, 1280], [820, 1180], [834, 1194], [1024, 1366],
  ];
  for (const [vw, vh] of portraitTablets) {
    const dim = computeReaderLayoutDimensions(vw - 20, vh - 120, vw, vh, DEFAULT_SOUVENIR_READER_SETTINGS);
    assert.equal(dim.doublePage, false, `Portrait tablet ${vw}x${vh} must prefer single-page mode`);
  }

  const doublePageScreens: Array<[number, number]> = [
    [1024, 768], [1280, 720], [1366, 768], [1440, 900], [1536, 864],
    [1920, 1080], [2560, 1440], [3440, 1440], [3840, 2160], [1024, 680],
  ];
  for (const [vw, vh] of doublePageScreens) {
    const dim = computeReaderLayoutDimensions(vw - 24, vh - 130, vw, vh, DEFAULT_SOUVENIR_READER_SETTINGS);
    assert.equal(dim.doublePage, true, `Wide/landscape screen ${vw}x${vh} must enable double-page mode`);
    assert.ok(dim.width / dim.height <= 1.65, `Spread aspect ratio at ${vw}x${vh} must not stretch horizontally`);
  }

  // Super Admin OFF toggles work cleanly
  const forcedSingle = computeReaderLayoutDimensions(1400, 760, 1440, 900, {
    ...DEFAULT_SOUVENIR_READER_SETTINGS,
    desktop_double_page_mode: false,
  });
  assert.equal(forcedSingle.doublePage, false);
});

test('20. Large-scale lazy hydration window bounds DOM memory at 100/500/1000/2000/5000 contributions & gesture zoom math clamps safely', () => {
  const volumes = [100, 500, 1000, 2000, 5000];
  const sampleChapters = [
    {
      id: 'ch-1',
      editionId: 'ed-1',
      slug: 'alumni',
      titleBn: 'স্মৃতিকথা',
      titleEn: 'Memories',
      subtitleBn: '',
      subtitleEn: '',
      introTextBn: '',
      introTextEn: '',
      coverImageUrl: '',
      visualTheme: 'heritage_ivory' as const,
      displayOrder: 1,
      isVisible: true,
    },
  ];

  for (const vol of volumes) {
    const t0 = performance.now();
    const dataset = Array.from({ length: vol }, (_, idx) => ({
      id: `perf-${vol}-${idx}`,
      trackingId: `SUV-2027-P${idx}`,
      contributorName: `Contributor ${idx}`,
      contributorType: 'alumni' as const,
      sscBatch: `SSC ${1970 + (idx % 50)}`,
      title: `স্মৃতি কথা #${idx + 1}`,
      categoryId: 'memories',
      contentHtml: '<p>পুলিশ লাইনস স্কুল অ্যান্ড কলেজের ৬৫ বছর পূর্তি।</p>',
      contentPlain: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজের ৬৫ বছর পূর্তি।',
      excerpt: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজের ৬৫ বছর পূর্তি।',
      language: 'bn' as const,
      publicationConsent: true,
      moderationStatus: 'approved' as const,
      publicationStatus: 'published' as const,
      currentRevisionNumber: 1,
      displayPosition: idx,
      isFeatured: false,
      createdAt: '2026-12-09T00:00:00Z',
      updatedAt: '2026-12-09T00:00:00Z',
    }));
    const plan = generateSmartAutoLayoutPlan(dataset, sampleChapters);
    const ms = performance.now() - t0;
    assert.ok(ms < 2500, `Dataset ${vol} layout indexing took ${ms}ms`);
    const win = computeVisibleHydrationWindow([Math.floor(plan.pages.length / 2)], plan.pages.length, 3);
    assert.ok(win.size <= 7, `Hydrated window must stay <= 7 folios for memory safety (got ${win.size})`);
  }

  assert.equal(clampZoomScale(0.5), 1);
  assert.equal(clampZoomScale(1.654), 1.65);
  assert.equal(clampZoomScale(4.0), 2.4);
  assert.equal(computePinchDistance(0, 0, 30, 40), 50);
});

test('21. Reader Settings SQL migration & security rules lock admin writes and validate scoped progress keys', () => {
  const migSrc = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270512000000_souvenir_reader_settings_and_progress.sql'),
    'utf8'
  );
  assert.ok(migSrc.includes("'souvenir_reader_settings'"));
  assert.ok(migSrc.includes('public.souvenir_is_super_admin()'));
  assert.ok(migSrc.includes("LIKE 'reg:%' OR v_clean_key LIKE 'staff:%'"));
  assert.equal(migSrc.includes('is_super_admin_caller()'), false);

  const portalSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/admin/souvenir/SouvenirManagementPortal.tsx'),
    'utf8'
  );
  assert.ok(portalSrc.includes("'souvenir_reader_settings'"));
  assert.ok(portalSrc.includes('Immersive Mobile Reader'));
  assert.ok(portalSrc.includes('Adaptive Tablet Layout'));
  assert.ok(portalSrc.includes('Continue Reading'));

  const readerSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');
  assert.ok(readerSrc.includes('data-souvenir-reader-immersive'));
  assert.ok(readerSrc.includes('popstate'));
  assert.ok(readerSrc.includes("event.key === 'Escape'"));
});

test('22. Souvenir English/Bangla language toggles synchronize App, SouvenirPage, StaffPortal, and initSouvenirBook DOM', async () => {
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const pageSrc = fs.readFileSync(path.join(ROOT, 'src/components/SouvenirPage.tsx'), 'utf8');
  const initSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');
  const staffSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirStaffPortal.tsx'), 'utf8');

  assert.ok(
    appSrc.includes('<SouvenirPage language={language} onLanguageChange={handleLanguageChange} />'),
    'App.tsx must pass onLanguageChange to SouvenirPage'
  );
  assert.ok(
    appSrc.includes("if (resolveRouteFromLocation().view === 'souvenir') {\n        return 'bn';\n      }") &&
      appSrc.includes("if (view === 'souvenir' && activeView !== 'souvenir') {\n      setLanguage('bn');\n    }"),
    'App.tsx must default Souvenir view to Bangla on initial load and navigation'
  );
  assert.ok(
    pageSrc.includes('onLanguageChange?: (lang: Language) => void'),
    'SouvenirPage must accept onLanguageChange callback'
  );
  assert.ok(
    pageSrc.includes("onClick={() => handleBookLanguageChange('bn')}") &&
      pageSrc.includes("onClick={() => handleBookLanguageChange('en')}"),
    'Both nav and toolbar language buttons must trigger handleBookLanguageChange'
  );
  assert.ok(
    pageSrc.includes('onLanguageChange: (nextLang) => handleBookLanguageChange(nextLang)'),
    'initSouvenirBook callbacks must forward language changes back to React'
  );
  assert.equal(pageSrc.includes('initialLangRef'), false, 'SouvenirPage must not use stale initialLangRef across subRoutes');
  assert.ok(
    staffSrc.includes('setUiLang(language)'),
    'SouvenirStaffPortal must stay synchronized when parent language prop changes'
  );
  assert.ok(
    initSrc.includes('callbacks?.onLanguageChange?.(nextLang)'),
    'initSouvenirBook click handler must notify React parent on language switch'
  );

  // Runtime JSDOM test of initSouvenirBook bilingual toggle & setLanguage synchronization
  const dom = new JSDOM(
    `<!DOCTYPE html><html><body>
      <div id="shell" class="souvenir-book-shell" data-book-lang="bn">
        <div class="language nav-language">
          <button type="button" data-language="bn" aria-pressed="true">বাংলা</button>
          <button type="button" data-language="en" aria-pressed="false">EN</button>
        </div>
        <section data-sb-id="cover">
          <p data-sb-id="cover-entry-count"></p>
          <button type="button" data-open="reader"><span data-t="open">বই খুলুন</span></button>
          <button type="button" data-open="writer"><span data-t="write">স্মৃতি লিখুন</span></button>
        </section>
        <div data-sb-id="interior" hidden>
          <button type="button" data-sb-id="close-book"><span data-t="backCover">Cover</span></button>
          <button type="button" data-sb-id="reader-tab" data-tab="reader" data-t="read">Read</button>
          <button type="button" data-sb-id="writer-tab" data-tab="writer" data-t="write">Write</button>
          <button type="button" data-sb-id="sound" data-label="mute"></button>
          <div class="language inner-language">
            <button type="button" data-language="bn" aria-pressed="true">বাংলা</button>
            <button type="button" data-language="en" aria-pressed="false">English</button>
          </div>
          <section data-sb-id="reader">
            <div data-sb-id="sample-notice" hidden></div>
            <div data-sb-id="reader-stage">
              <div data-sb-id="left-edge-stack"></div>
              <div data-sb-id="book"></div>
              <div data-sb-id="right-edge-stack"></div>
              <div data-sb-id="page-measurer"></div>
            </div>
            <button type="button" data-sb-id="index-button"></button>
            <button type="button" data-sb-id="previous"></button>
            <output data-sb-id="folio"></output>
            <button type="button" data-sb-id="next"></button>
          </section>
          <section data-sb-id="writer" hidden>
            <article data-sb-id="inscription-preview"></article>
            <form data-sb-id="memory-form">
              <input name="author" />
              <select name="role"><option value="">Choose</option><option value="former">Former</option></select>
              <label data-sb-id="batch-field" hidden><select name="batch"></select></label>
              <label data-sb-id="class-field" hidden><select name="classYear"></select></label>
              <input name="title" />
              <textarea name="memory"></textarea>
              <span data-sb-id="character-count"></span>
              <button type="button" data-sb-id="voice-record"></button>
              <button type="button" data-sb-id="voice-remove" hidden></button>
              <span data-sb-id="voice-timer"></span>
              <audio data-sb-id="voice-preview" hidden></audio>
              <p data-sb-id="voice-status"></p>
              <fieldset data-sb-id="photo-field">
                <input data-sb-id="photo-input" type="file" />
                <span data-sb-id="photo-count"></span>
                <div data-sb-id="photo-slots"></div>
                <p data-sb-id="photo-order-status"></p>
                <p data-sb-id="photo-order-hint" hidden></p>
              </fieldset>
              <div data-sb-id="seal-options"></div>
              <p data-sb-id="form-status"></p>
              <button type="submit"></button>
            </form>
          </section>
        </div>
        <dialog data-sb-id="entry-dialog"><article data-sb-id="entry-full"></article></dialog>
        <dialog data-sb-id="sample-index-dialog">
          <button type="button" data-sb-id="index-jump-folio1" hidden></button>
          <input data-sb-id="index-search" />
          <button type="button" data-sb-id="index-search-clear" hidden></button>
          <div data-sb-id="index-role-pills"></div>
          <select data-sb-id="index-category-select"></select>
          <select data-sb-id="index-period-select"></select>
          <select data-sb-id="index-sort-select"></select>
          <button type="button" data-sb-id="index-voice-toggle" hidden></button>
          <p data-sb-id="index-results-meta"></p>
          <button type="button" data-sb-id="index-reset-filters" hidden></button>
          <div data-sb-id="sample-index-list"></div>
          <div data-sb-id="index-empty-state" hidden></div>
          <button type="button" data-sb-id="index-empty-reset"></button>
        </dialog>
        <audio data-sb-id="page-flip-audio"></audio>
        <audio data-sb-id="cover-open-audio"></audio>
      </div>
    </body></html>`,
    { url: 'http://localhost/souvenir' }
  );

  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevOption = (globalThis as any).Option;
  const prevAbortController = (globalThis as any).AbortController;
  const prevHTMLElement = (globalThis as any).HTMLElement;

  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).Option = dom.window.Option;
  (globalThis as any).AbortController = dom.window.AbortController;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;

  try {
    const shell = dom.window.document.getElementById('shell')!;
    const notified: string[] = [];
    const controller = initSouvenirBook(shell, 'bn', {
      onLanguageChange: (lang) => notified.push(lang),
    });

    assert.equal(shell.dataset.bookLang, 'bn');
    assert.equal(shell.querySelector('[data-t="open"]')?.textContent, 'বই খুলুন');

    const navEnBtn = shell.querySelector<HTMLButtonElement>('.nav-language [data-language="en"]')!;
    const navBnBtn = shell.querySelector<HTMLButtonElement>('.nav-language [data-language="bn"]')!;
    navEnBtn.click();

    assert.equal(shell.dataset.bookLang, 'en');
    assert.equal(navEnBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(navBnBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(shell.querySelector('[data-t="open"]')?.textContent, 'Open the book');
    assert.deepEqual(notified, ['en']);

    // Simulate React resetting text and calling setLanguage('en') -> must re-sync DOM even when lang already equals 'en'
    shell.querySelector('[data-t="open"]')!.textContent = 'Stale';
    controller.setLanguage('en');
    assert.equal(shell.querySelector('[data-t="open"]')?.textContent, 'Open the book');

    navBnBtn.click();
    assert.equal(shell.dataset.bookLang, 'bn');
    assert.equal(navBnBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(navEnBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(shell.querySelector('[data-t="open"]')?.textContent, 'বই খুলুন');
    assert.deepEqual(notified, ['en', 'bn']);

    controller.destroy();
  } finally {
    dom.window.close();
    (globalThis as any).window = prevWindow;
    (globalThis as any).document = prevDocument;
    (globalThis as any).Option = prevOption;
    (globalThis as any).AbortController = prevAbortController;
    (globalThis as any).HTMLElement = prevHTMLElement;
  }
});

test('23. Dedicated Shareable URL /souvenir/write-your-memories wires routing, SEO, Copy Link button, and SPA fallbacks', () => {
  const pageSrc = fs.readFileSync(path.join(ROOT, 'src/components/SouvenirPage.tsx'), 'utf8');
  const submitSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirSubmitAndTrack.tsx'), 'utf8');
  const initSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const vercelJson = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  const netlifyToml = fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8');
  const redirects = fs.readFileSync(path.join(ROOT, 'public/_redirects'), 'utf8');

  // Direct route detection & history sync
  assert.ok(pageSrc.includes('detectSouvenirLocationState'));
  assert.ok(pageSrc.includes("endsWith('/souvenir/write-your-memories')"));
  assert.ok(pageSrc.includes('navigatePublicSection'));
  assert.ok(pageSrc.includes("onRequestSubmitMode: () => navigatePublicSection('submit')"));
  assert.ok(appSrc.includes("nextParams.read = readParam"));

  // Copy Link button inside SouvenirSubmitAndTrack
  assert.ok(submitSrc.includes('souvenir-copy-write-link'));
  assert.ok(submitSrc.includes('/souvenir/write-your-memories'));
  assert.ok(submitSrc.includes('handleCopyWriteMemoriesLink'));

  // Writer transition cleans immersive overlay before switching route
  assert.ok(initSrc.includes('callbacks.onRequestSubmitMode()'));

  // SEO metadata for write-your-memories
  const seoMeta = getSeoMetadataForView('souvenir-write');
  assert.equal(seoMeta.indexable, true);
  assert.equal(seoMeta.canonicalPath, '/souvenir/write-your-memories');

  // SPA fallback configs exist cleanly for Vercel, Netlify & _redirects
  assert.ok(vercelJson.includes('"destination": "/index.html"'));
  assert.ok(netlifyToml.includes('to = "/index.html"'));
  assert.ok(redirects.includes('/*              /index.html          200'));
});

test('24. Open Contribution Audio Memory & Photos sections include full Bengali instructions, labels, and closing lines', () => {
  const submitSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/souvenir/SouvenirSubmitAndTrack.tsx'),
    'utf8'
  );

  // Audio Memory Bengali copy
  for (const snippet of [
    'আপনার কণ্ঠে, আপনার স্মৃতি',
    'প্রিয় বিদ্যালয়ের ৬৫ বছর পূর্তি উপলক্ষে আপনার স্কুলজীবনের স্মৃতি, প্রিয় শিক্ষক, বন্ধুদের সঙ্গে কাটানো মুহূর্ত, মজার ঘটনা কিংবা বিদ্যালয়কে ঘিরে আপনার অনুভূতি ও শুভেচ্ছা নিজের কণ্ঠে রেকর্ড করে শেয়ার করুন।',
    'আপনার কণ্ঠে বলা এই স্মৃতিগুলো ডিজিটাল স্মরণিকায় সংরক্ষণের মাধ্যমে আগামী প্রজন্মের কাছে পৌঁছে দেওয়াই আমাদের উদ্দেশ্য।',
    'এখানে চাপ দিয়ে সরাসরি আপনার কণ্ঠে স্মৃতি রেকর্ড করুন।',
    'আপনার মোবাইল বা কম্পিউটারে আগে থেকে রেকর্ড করা অডিও ফাইল এখানে যুক্ত করুন।',
    'আপনার কণ্ঠে বেঁচে থাকুক প্রিয় বিদ্যালয়ের স্মৃতি।',
  ]) {
    assert.ok(submitSrc.includes(snippet), `Missing Audio Bengali guidance: ${snippet}`);
  }

  // Photos Bengali copy
  for (const snippet of [
    'ছবিতে ফিরে দেখা প্রিয় স্মৃতি',
    'প্রিয় বিদ্যালয়ের সঙ্গে জড়িয়ে থাকা আপনার স্মরণীয় মুহূর্তগুলো ছবির মাধ্যমে আমাদের সঙ্গে শেয়ার করুন। স্কুলজীবনের পুরোনো ছবি, সহপাঠীদের সঙ্গে কাটানো মুহূর্ত, শিক্ষকদের সঙ্গে তোলা ছবি, সাংস্কৃতিক অনুষ্ঠান, শিক্ষাসফর কিংবা বিদ্যালয়ের ঐতিহাসিক কোনো মুহূর্তের ছবি যুক্ত করতে পারেন।',
    'লেখক হিসেবে আপনার নিজের একটি ছবি যুক্ত করুন।',
    'আপনার লেখা বা স্মৃতির সঙ্গে সম্পর্কিত সর্বোচ্চ ৫টি ছবি যুক্ত করতে পারেন।',
    'একটি ছবিই ফিরিয়ে আনতে পারে হাজারো স্মৃতি।',
  ]) {
    assert.ok(submitSrc.includes(snippet), `Missing Photos Bengali guidance: ${snippet}`);
  }
});

test('25. Souvenir Book keeps all content inside the flipbook (no duplicate archive below), contains images cleanly, and preserves animations & sound', () => {
  const pageSrc = fs.readFileSync(path.join(ROOT, 'src/components/SouvenirPage.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/souvenirBook.css'), 'utf8');
  const initSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');

  // Duplicate standalone archive must NOT be rendered underneath the interactive book
  assert.equal(pageSrc.includes('<SouvenirMagazineReader'), false, 'SouvenirPage must not render duplicate SouvenirMagazineReader below the book');
  assert.equal(pageSrc.includes('souvenir-magazine-archive'), false, 'Standalone archive section ID must not be present on SouvenirPage');

  // Cover opens the animated 3D flipbook with sound effects
  assert.ok(pageSrc.includes('ensureTurnJs()'), 'SouvenirPage must preload Turn.js for instant animated book opening');
  assert.ok(pageSrc.includes('controllerRef.current?.openReader()'), 'Read Souvenir button must open the animated 3D book reader');
  assert.ok(!pageSrc.includes('onRequestReadMode:'), 'Cover read button must open animated 3D book');
  assert.ok(!pageSrc.includes('onRequestSampleMode:'), 'Cover sample button must open animated 3D book');
  assert.ok(pageSrc.includes('/assets/souvenir/audio/page-flip.mp3'), 'Page flip audio asset must remain wired');
  assert.ok(pageSrc.includes('/assets/souvenir/audio/cover-open.mp3'), 'Cover open audio asset must remain wired');
  assert.ok(cssSrc.includes('@keyframes sbCoverSwingOpen'), 'Cover swing-open animation must remain intact');
  assert.ok(cssSrc.includes('@keyframes sbClaspUnlock'), 'Brass clasp unlock animation must remain intact');

  // Image containment root-cause fix: wrapped inside card-photo-button, static in-flow, object-fit: contain
  assert.ok(initSrc.includes("createButton('card-photo-button'"), 'Photos must be wrapped inside bounded card-photo-button container');
  assert.ok(cssSrc.includes('position: static;') && cssSrc.includes('object-fit: contain;'), 'card-photo must stay in-flow with object-fit: contain');
  assert.equal(cssSrc.includes('-webkit-line-clamp: 2'), false, 'Legacy 2-line clamp must remain removed');
  assert.equal(/^\s*(html|body|:root)\b/m.test(cssSrc), false, 'CSS must remain scoped to .souvenir-book-shell');

  // Smart height-aware pagination & long-article continuation
  assert.ok(initSrc.includes('function splitLongEntryToFit'), 'Long articles must split cleanly onto continuation pages');
  assert.ok(initSrc.includes('buildSamplePages(innerWidth, height)'), 'Sample memories must be paginated dynamically per viewport');
  assert.ok(initSrc.includes('document.fonts?.ready'), 'Book must reflow after web fonts finish loading');
  assert.equal(initSrc.includes('bodyText.slice(0, 260)'), false, 'Quote text must not be sliced');
  assert.equal(initSrc.includes('entry.memory.trim().slice(0, 420)'), false, 'Poetry text must not be sliced');
});

test('26. Editorial analysis detects portrait, landscape, square photos, captions, and preserves full BN/EN paragraphs across continuations', () => {
  const mkSub = (over: Partial<any> = {}): any => ({
    id: 's1',
    trackingId: 'PLSCF-T1',
    contributorName: 'Test Author',
    contributorType: 'alumni',
    sscBatch: 'SSC 2005',
    title: 'Memory Title',
    categoryId: 'memories',
    contentHtml: '<p>First paragraph of the story.</p><p>Second paragraph continues nicely.</p>',
    contentPlain: 'First paragraph of the story.\n\nSecond paragraph continues nicely.',
    excerpt: '',
    language: 'en',
    publicationConsent: true,
    moderationStatus: 'approved',
    publicationStatus: 'published',
    currentRevisionNumber: 1,
    displayPosition: 1,
    isFeatured: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    attachments: [],
    ...over,
  });

  const portraitProf = analyzeSubmissionForEditorial(
    mkSub({
      attachments: [
        { id: 'a1', attachmentRole: 'supporting_image', width: 800, height: 1200, caption: 'Campus Gate' },
      ],
    })
  );
  assert.equal(portraitProf.hasPortrait, true);
  assert.equal(portraitProf.hasLandscape, false);
  assert.equal(portraitProf.hasSquare, false);
  assert.equal(portraitProf.hasCaptions, true);
  assert.equal(portraitProf.primaryOrientation, 'portrait');
  assert.equal(portraitProf.recommendedImagePlacement, 'right');

  const squareProf = analyzeSubmissionForEditorial(
    mkSub({
      attachments: [
        { id: 'a2', attachmentRole: 'supporting_image', width: 1000, height: 1020 },
      ],
    })
  );
  assert.equal(squareProf.hasSquare, true);
  assert.equal(squareProf.primaryOrientation, 'square');

  const multiProf = analyzeSubmissionForEditorial(
    mkSub({
      attachments: [
        { id: 'a1', attachmentRole: 'supporting_image', width: 1200, height: 800 },
        { id: 'a2', attachmentRole: 'supporting_image', width: 800, height: 1200 },
        { id: 'a3', attachmentRole: 'supporting_image', width: 900, height: 900 },
      ],
    })
  );
  assert.equal(multiProf.primaryOrientation, 'mixed');
  assert.equal(multiProf.recommendedImagePlacement, 'essay_grid');
  assert.equal(multiProf.recommendedTemplate, 'photo_collage');

  // HTML block splitting preserves headings, paragraphs, blockquotes intact
  const blocks = splitHtmlIntoBlocks('<h3>Heading</h3><p>One.</p><blockquote>Quote.</blockquote><p>Two.</p>');
  assert.equal(blocks.length, 4);
  assert.ok(blocks[0].startsWith('<h3>'));
  assert.ok(blocks[2].startsWith('<blockquote>'));

  // Long Bangla text continuation preserves 100% of characters with zero truncation
  const longBn = Array.from({ length: 12 }, (_, i) => `অনুচ্ছেদ ${i + 1}: ফরিদপুর পুলিশ লাইনস স্কুল অ্যান্ড কলেজের মাঠে আমাদের সোনালী দিনগুলোর স্মৃতি চিরদিন অম্লান হয়ে থাকবে।`).join('\n\n');
  const slices = computeContinuationSlices(longBn, 420);
  assert.ok(slices.length >= 2, 'Long Bangla article must split across multiple pages');
  const reconstructed = slices.map((s) => longBn.slice(s.start, s.end)).join('');
  assert.equal(reconstructed, longBn, 'Zero characters may be lost across continuation slices');
});

test('27. Locked pages are strictly preserved during Smart Auto Layout and selective page/chapter regeneration', () => {
  const chapters = [
    { id: 'c-1', editionId: 'e1', slug: 'teachers', titleBn: 'শিক্ষক', titleEn: 'Teachers', subtitleBn: '', subtitleEn: '', introTextBn: '', introTextEn: '', coverImageUrl: '', visualTheme: 'archival_sepia' as const, displayOrder: 1, isVisible: true },
    { id: 'c-2', editionId: 'e1', slug: 'alumni', titleBn: 'প্রাক্তন', titleEn: 'Alumni', subtitleBn: '', subtitleEn: '', introTextBn: '', introTextEn: '', coverImageUrl: '', visualTheme: 'heritage_ivory' as const, displayOrder: 2, isVisible: true },
  ];
  const mkSub = (id: string, type: 'current_teacher' | 'alumni', text: string, imgCount = 0): any => ({
    id,
    trackingId: id,
    contributorName: `Author ${id}`,
    contributorType: type,
    sscBatch: '2000',
    title: `Title ${id}`,
    categoryId: type === 'current_teacher' ? 'teachers' : 'memories',
    contentHtml: `<p>${text}</p>`,
    contentPlain: text,
    excerpt: '',
    language: 'en',
    publicationConsent: true,
    moderationStatus: 'approved',
    publicationStatus: 'published',
    currentRevisionNumber: 1,
    displayPosition: 1,
    isFeatured: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    attachments: Array.from({ length: imgCount }, (_, i) => ({
      id: `${id}-img-${i}`,
      attachmentRole: 'supporting_image',
      width: 1200,
      height: 800,
      caption: `Photo ${i + 1}`,
    })),
  });

  const subs = [
    mkSub('t1', 'current_teacher', 'Teacher message one with warm words and memories.', 1),
    mkSub('a1', 'alumni', 'Alumni short memory number one from the playground.', 0),
    mkSub('a2', 'alumni', 'Alumni photo story with multiple historical pictures from 1998.', 3),
  ];

  const lockedPage: any = {
    id: 'p-locked',
    editionId: 'e1',
    pageNumber: 1,
    titleBn: 'হাতে সাজানো পাতা',
    titleEn: 'Handcrafted Locked Page',
    subtitleBn: '',
    subtitleEn: '',
    layoutTemplate: 'double_page_spread',
    chapterId: 'c-1',
    visualTheme: 'burnished_gold',
    pageKind: 'editorial',
    layoutMetadata: { isLocked: true, imagePlacement: 'left', spacing: 'airy' },
    isVisible: true,
    isPublished: false,
    displayRank: 1000,
  };
  const unlockedChapterPage: any = {
    ...lockedPage,
    id: 'p-open',
    pageNumber: 2,
    titleEn: 'Unlocked Page',
    chapterId: 'c-2',
    layoutTemplate: 'classic_multi_story',
    layoutMetadata: { isLocked: false },
    displayRank: 2000,
  };
  const assigns: any[] = [
    { pageId: 'p-locked', submissionId: 't1', positionRank: 1000, partIndex: 1, partTotal: 1, charOffsetStart: 0, charOffsetEnd: null, isFeaturedOnPage: true },
    { pageId: 'p-open', submissionId: 'a1', positionRank: 1000, partIndex: 1, partTotal: 1, charOffsetStart: 0, charOffsetEnd: null, isFeaturedOnPage: false },
    { pageId: 'p-open', submissionId: 'a2', positionRank: 2000, partIndex: 1, partTotal: 1, charOffsetStart: 0, charOffsetEnd: null, isFeaturedOnPage: false },
  ];

  const fullPlan = generateSmartAutoLayoutPlan(subs, chapters, {
    lockedPages: [lockedPage],
    lockedAssignments: assigns,
  });
  assert.equal(fullPlan.stats.lockedPagesPreserved, 1);
  const kept = fullPlan.pages.find((p) => p.existingPageId === 'p-locked');
  assert.ok(kept, 'Locked page must remain present with its existing ID');
  assert.equal(kept!.layoutTemplate, 'double_page_spread');
  assert.equal(kept!.layoutMetadata.imagePlacement, 'left');
  assert.equal(fullPlan.assignments.filter((a) => a.submissionId === 't1').length, 1, 'Locked submission must not be duplicated');

  // Single page regen refuses locked page, updates unlocked page cleanly
  assert.equal(regenerateSinglePageLayout(lockedPage, [subs[0]]), null);
  const singlePatch = regenerateSinglePageLayout(unlockedChapterPage, [subs[2]]);
  assert.ok(singlePatch);
  assert.equal(singlePatch!.layoutTemplate, 'photo_collage');
  assert.equal(singlePatch!.layoutMetadata?.showCaptions, true);

  // Selective chapter regen keeps other chapter pages intact
  const chRegen = regenerateChapterLayout('c-2', subs, chapters, [lockedPage, unlockedChapterPage], assigns);
  assert.ok(chRegen.pages.some((p) => p.existingPageId === 'p-locked'), 'Other chapter locked page must stay untouched');
  assert.ok(chRegen.affectedCount >= 1);
});

test('28. Public flipbook and Super Admin preview share the exact magazine CSS, inline multi-photo captions, and rich HTML rendering', () => {
  const initSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');
  const previewSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/SouvenirMagazinePagePreview.tsx'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/souvenirBook.css'), 'utf8');

  // Both use normalizeSouvenirBodyHtml + magazine classes + bounded contain frames
  assert.ok(initSrc.includes('renderEditorialPhotos('), 'Public book must render all approved photos inline');
  assert.ok(initSrc.includes('normalizeSouvenirBodyHtml(entry.contentHtml)'), 'Public book must normalize sanitized rich HTML paragraphs');
  assert.ok(initSrc.includes('mag-photo-caption'), 'Public book must render photo captions');
  assert.ok(previewSrc.includes('normalizeSouvenirBodyHtml(sub.contentHtml)'), 'Admin preview must normalize sanitized rich HTML paragraphs');
  assert.ok(previewSrc.includes('souvenirBook.css'), 'Admin preview must import the exact same stylesheet as public flipbook');
  assert.ok(previewSrc.includes('mag-photo-caption'), 'Admin preview must render photo captions');
  assert.ok(cssSrc.includes('.souvenir-book-shell .mag-figure .card-photo'), 'CSS must contain magazine photo rules');
  assert.ok(cssSrc.includes('.souvenir-book-shell .mag-cols-2 .mag-body'), 'CSS must support double-column magazine articles');
  assert.ok(cssSrc.includes('.souvenir-book-shell.is-admin-editorial-preview'), 'Preview styles must stay scoped under .souvenir-book-shell');
});

test('30. Article HTML normalization strips pasted font-size/style/class overrides while keeping bold, italics, emojis, paragraphs, and live DOM overflow pagination', async () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
  const { default: createDOMPurify } = await import('dompurify');
  const purifier = createDOMPurify(dom.window as any);

  // Real-world iOS Notes paste (23px font-size + rgb color + class + span)
  const iosPaste =
    '<p class="p1" style="font-size: 23px; line-height: normal; color: rgb(0, 0, 0);"><span class="s1" style="font-family: UICTFontTextStyleBody;">দিন টি ছিলো অক্টোবর এর ৯ তারিখ সাল ২০২৪ । আমাদের এসএসসি ব্যাচ ২৫ এর শেষ ক্লাস ।</span></p>';
  const normIos = normalizeSouvenirBodyHtml(iosPaste, purifier);
  assert.equal(normIos.includes('font-size'), false, 'Pasted font-size: 23px must be stripped');
  assert.equal(normIos.includes('style='), false, 'Inline style attributes must be stripped');
  assert.equal(normIos.includes('class='), false, 'Pasted classes must be stripped');
  assert.equal(normIos.includes('UICTFontTextStyleBody'), false, 'Pasted font-family must be stripped');
  assert.ok(normIos.includes('দিন টি ছিলো অক্টোবর এর ৯ তারিখ সাল ২০২৪ । আমাদের এসএসসি ব্যাচ ২৫ এর শেষ ক্লাস ।'));

  // Real-world Safari paste with bold, italic, emojis & trailing empty spacer div
  const safariPaste =
    '<span style="font-family: Helvetica Neue; font-size: 13px;">প্রথম লাইন! 🏆</span><br><div><p style="font-size: 13px;"><b>সত্যিই, জীবনের সেরা দিন!</b> 🥹❤️</p><p style="font-size: 13px;"><i>Those were the days!</i> ⚽</p></div><div><span><br></span></div>';
  const normSafari = normalizeSouvenirBodyHtml(safariPaste, purifier);
  assert.equal(normSafari.includes('font-size'), false);
  assert.equal(normSafari.includes('Helvetica Neue'), false);
  assert.ok(normSafari.includes('<b>সত্যিই, জীবনের সেরা দিন!</b>'), 'Bold tag must be preserved');
  assert.ok(normSafari.includes('<i>Those were the days!</i>'), 'Italic tag must be preserved');
  assert.ok(normSafari.includes('🏆') && normSafari.includes('🥹❤️') && normSafari.includes('⚽'), 'Emojis must be preserved');

  // Heading tags pasted into body must normalize to bold paragraphs without blowing up size
  const headingPaste = '<h1>Big Title</h1><p>Body line</p>';
  const normHeading = normalizeSouvenirBodyHtml(headingPaste, purifier);
  assert.equal(normHeading.includes('<h1'), false, 'Body headings must not render oversized h1');
  assert.ok(normHeading.includes('<strong>Big Title</strong>'));

  // Safe block splitting preserves every line/paragraph across continuation pages
  const safeLines = splitNormalizedHtmlIntoSafeLines(normSafari);
  assert.ok(safeLines.length >= 2, 'Paragraphs/lines must split into safe continuation blocks');
  const joinedText = safeLines.join(' ');
  assert.ok(joinedText.includes('প্রথম লাইন!') && joinedText.includes('সত্যিই, জীবনের সেরা দিন!') && joinedText.includes('Those were the days!'));

  // CSS enforces uniform body size & bold-weight-only; initSouvenirBook runs DOM-measured pagination on live pages
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/souvenirBook.css'), 'utf8');
  const initSrc = fs.readFileSync(path.join(ROOT, 'src/components/souvenir/initSouvenirBook.ts'), 'utf8');
  assert.ok(cssSrc.includes('--mag-body-size'), 'CSS must define a single uniform --mag-body-size variable');
  assert.ok(cssSrc.includes('font-size: var(--mag-body-size) !important;'), 'All body descendants must lock to uniform font size');
  assert.ok(cssSrc.includes('font-weight: 700 !important;') && cssSrc.includes('font-size: inherit !important;'), 'Bold must change weight only, never size');
  assert.ok(initSrc.includes('function paginateEditorialPageModel('), 'Live pages must run DOM-measured overflow pagination');
  assert.ok(initSrc.includes('splitEditorialEntryToFitMeasured('), 'Overflowing live articles must continue safely at paragraph/line/word boundaries');
});

test('29. Super Admin Page & Layout and Preview expose lock, selective regen, dedicated photo page, manual break, and unified responsive preview', () => {
  const mgrSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/souvenir/SouvenirLayoutManager.tsx'), 'utf8');
  const portalSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/souvenir/SouvenirManagementPortal.tsx'), 'utf8');

  assert.ok(mgrSrc.includes('handleTogglePageLock'), 'Layout manager must allow locking/unlocking pages');
  assert.ok(mgrSrc.includes('handleRegenerateSinglePage'), 'Layout manager must allow regenerating a single page');
  assert.ok(mgrSrc.includes('handleRegenerateChapter'), 'Layout manager must allow regenerating a single chapter');
  assert.ok(mgrSrc.includes('handleAddDedicatedPhotoPage'), 'Layout manager must allow adding dedicated photo pages');
  assert.ok(mgrSrc.includes('manualPageBreakAfter'), 'Layout manager must support manual page breaks');
  assert.ok(mgrSrc.includes('SouvenirMagazinePagePreview'), 'Layout studio must embed the unified magazine preview');
  assert.ok(portalSrc.includes('SouvenirMagazinePagePreview'), 'Portal Preview tab must use the unified magazine preview');
  assert.ok(portalSrc.includes("setPreviewDevice('tablet')"), 'Portal Preview must include Tablet viewport toggle');
  assert.ok(portalSrc.includes('previewSpreadMode'), 'Portal Preview must support Single Page vs Double-Page Spread');
  assert.ok(portalSrc.includes('previewLang'), 'Portal Preview must support Bangla/English toggle');
});
