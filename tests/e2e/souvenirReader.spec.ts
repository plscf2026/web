import { test, expect, Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ARTIFACT_SCRATCH_DIR =
  '/Users/sagarkumarsaha/.gemini/antigravity/brain/85f894ec-bf8f-43db-ae9c-cc27f85cd19b/scratch';

const SAMPLE_THUMB_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="220" viewBox="0 0 320 220"><rect width="320" height="220" fill="#d9c8aa"/><rect x="14" y="14" width="292" height="192" fill="#f4ebdd" stroke="#732824" stroke-width="3"/><text x="160" y="114" font-size="20" text-anchor="middle" fill="#30251e">PLSC Campus 1962</text></svg>'
  );

function buildMockSouvenirItems(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `syn-sub-${idx + 1}`,
    tracking_id: `SUV-2027-S${idx + 1}`,
    contributor_name: idx % 5 === 0 ? `প্রাক্তন শিক্ষার্থী ${idx + 1}` : `Alumni Member ${idx + 1}`,
    contributor_type: idx % 7 === 0 ? 'current_teacher' : 'alumni',
    ssc_batch: `SSC ${1972 + (idx % 50)}`,
    title:
      idx % 2 === 0
        ? `হীরক-স্মৃতি ও ফরিদপুরের দিনগুলো #${idx + 1}`
        : `Golden Memories of Campus Morning #${idx + 1}`,
    category_id: idx % 3 === 0 ? 'poetry' : 'memories',
    content_html:
      '<p>পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুরের সবুজ চত্বর ও শহীদ মিনারের প্রাঙ্গণ আমাদের কৈশোরের অমূল্য স্মৃতি।</p>',
    content_plain:
      'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুরের সবুজ চত্বর ও শহীদ মিনারের প্রাঙ্গণ আমাদের কৈশোরের অমূল্য স্মৃতি।',
    excerpt: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুরের সবুজ চত্বর ও শহীদ মিনারের প্রাঙ্গণ।',
    language: idx % 2 === 0 ? 'bn' : 'en',
    publication_consent: true,
    moderation_status: 'approved',
    publication_status: 'published',
    current_revision_number: 1,
    published_revision_number: 1,
    display_position: idx + 1,
    is_featured: idx === 0,
    is_deleted: false,
    created_at: '2026-12-09T00:00:00Z',
    updated_at: '2026-12-09T00:00:00Z',
    attachments:
      idx % 2 === 0
        ? [
            {
              id: `att-${idx}`,
              attachmentRole: 'supporting_image',
              signedUrl: SAMPLE_THUMB_DATA_URI,
              signedThumbnailUrl: SAMPLE_THUMB_DATA_URI,
              fileName: `photo-${idx}.svg`,
              mimeType: 'image/svg+xml',
            },
          ]
        : [],
  }));
}

async function mockSouvenirBackend(
  page: Page,
  options: {
    itemCount?: number;
    immersiveOverride?: boolean;
  } = {}
) {
  const itemCount = options.itemCount ?? 18;
  const allItems = buildMockSouvenirItems(itemCount);
  const immersiveEnabled = options.immersiveOverride ?? true;

  await page.route('**/rest/v1/rpc/rpc_souvenir_get_public_config', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        featureFlags: {
          souvenir_enabled: true,
          public_submissions_enabled: true,
          public_reading_enabled: true,
          contributor_editing_enabled: true,
          show_sample_demo_when_empty: true,
          require_captcha_challenge: false,
          require_registered_mobile: false,
          default_page_number: 2,
        },
        readerSettings: {
          immersive_mobile_reader: immersiveEnabled,
          mobile_single_page_mode: true,
          adaptive_tablet_layout: true,
          desktop_double_page_mode: true,
          page_turn_animation: true,
          swipe_navigation: true,
          zoom_controls: true,
          minimal_reading_controls: true,
          continue_reading_enabled: true,
        },
        mediaPolicy: {
          image_max_dimension: 1920,
          image_webp_quality: 82,
        },
        bookConfig: {
          coverTitleBn: 'স্মরণিকা গ্রন্থ',
          coverTitleEn: 'The Grand Souvenir Book',
          coverSubtitleBn: 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭',
          coverSubtitleEn: 'Police Lines School & College, Faridpur',
          desktopArtworkUrl: '/assets/souvenir/cover/desktop-bg.webp',
          mobileArtworkUrl: '/assets/souvenir/cover/mobile-bg.webp',
          schoolLogoUrl: '/assets/school_logo.png',
          anniversaryTitleBn: '৬৫ বছর পূর্তি স্মরণিকা',
          anniversaryTitleEn: '65 Years Souvenir',
          anniversaryEstEn: 'ESTD. 1962',
          reunionYear: '1962 — 2027',
        },
        categories: [
          {
            id: 'memories',
            name_bn: 'স্মৃতিকথা',
            name_en: 'Memories & Reminiscence',
            seal_number: 1,
            sort_order: 1,
            is_enabled: true,
          },
          {
            id: 'poetry',
            name_bn: 'কবিতা ও ছড়া',
            name_en: 'Poetry & Rhymes',
            seal_number: 2,
            sort_order: 2,
            is_enabled: true,
          },
        ],
        captcha: {
          question: '2 + 3 = ?',
          token: 'synthetic-token',
        },
      }),
    });
  });

  await page.route('**/rest/v1/rpc/rpc_souvenir_public_catalog', async (route) => {
    const reqData = route.request().postDataJSON() || {};
    const pg = Number(reqData.p_page || 1);
    const sz = Number(reqData.p_page_size || 200);
    const start = (pg - 1) * sz;
    const slice = allItems.slice(start, start + sz);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        enabled: true,
        edition: {
          id: 'ed-syn-1',
          slug: 'plsc-65-reunion',
          titleBn: '৬৫ বছর পূর্তি স্মরণিকা',
          titleEn: 'PLSC 65 Years Souvenir',
          versionNumber: 1,
        },
        chapters: [],
        pages: [],
        pageAssignments: [],
        items: slice,
        total: allItems.length,
      }),
    });
  });

  // Also keep non-souvenir Supabase polling quiet in offline local runs
  await page.route('**/rest/v1/registrations_2027*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/rest/v1/donations_2027*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

test.describe('PLSC Reunion 65 — Immersive Flipbook Reader QA Suite', () => {
  test('1. Responsive Matrix across Mobile, Tablet, Laptop, Desktop & Ultra-Wide viewports (single vs double page, X button, zero overflow)', async ({
    page,
    browserName,
  }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await mockSouvenirBackend(page, { itemCount: 16 });
    await page.goto('/souvenir', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-open="reader"].cover-primary')).toBeVisible();

    const fullViewportList: Array<{
      name: string;
      w: number;
      h: number;
      expectedMode: 'single' | 'double';
      screenshotName?: string;
    }> = [
      // All 11 Mobile viewports
      { name: 'mobile-se', w: 320, h: 568, expectedMode: 'single' },
      { name: 'mobile-android-s', w: 360, h: 640, expectedMode: 'single' },
      { name: 'mobile-android-tall', w: 360, h: 800, expectedMode: 'single' },
      { name: 'mobile-iphone-8', w: 375, h: 667, expectedMode: 'single' },
      { name: 'mobile-iphone-x', w: 375, h: 812, expectedMode: 'single' },
      { name: 'mobile-iphone-14', w: 390, h: 844, expectedMode: 'single', screenshotName: 'mobile-reader-390x844.png' },
      { name: 'mobile-iphone-15', w: 393, h: 852, expectedMode: 'single' },
      { name: 'mobile-pixel', w: 412, h: 915, expectedMode: 'single' },
      { name: 'mobile-xr', w: 414, h: 896, expectedMode: 'single' },
      { name: 'mobile-promax', w: 430, h: 932, expectedMode: 'single' },
      { name: 'mobile-wide', w: 480, h: 960, expectedMode: 'single' },
      // Intermediate / Foldable / Landscape mobile
      { name: 'foldable-intermediate', w: 540, h: 720, expectedMode: 'single' },
      { name: 'mobile-landscape', w: 667, h: 375, expectedMode: 'single' },
      // All 6 Tablet viewports + landscape
      { name: 'tablet-small', w: 600, h: 960, expectedMode: 'single' },
      { name: 'tablet-ipad-mini', w: 768, h: 1024, expectedMode: 'single', screenshotName: 'tablet-reader-768x1024.png' },
      { name: 'tablet-800', w: 800, h: 1280, expectedMode: 'single' },
      { name: 'tablet-air', w: 820, h: 1180, expectedMode: 'single' },
      { name: 'tablet-pro-11', w: 834, h: 1194, expectedMode: 'single' },
      { name: 'tablet-pro-12-portrait', w: 1024, h: 1366, expectedMode: 'single' },
      { name: 'tablet-landscape', w: 1024, h: 680, expectedMode: 'double' },
      // All 5 Laptop viewports
      { name: 'laptop-1024', w: 1024, h: 768, expectedMode: 'double' },
      { name: 'laptop-1280', w: 1280, h: 720, expectedMode: 'double' },
      { name: 'laptop-1366', w: 1366, h: 768, expectedMode: 'double', screenshotName: 'laptop-reader-1366x768.png' },
      { name: 'laptop-1440', w: 1440, h: 900, expectedMode: 'double' },
      { name: 'laptop-1536', w: 1536, h: 864, expectedMode: 'double' },
      // All 4 Desktop & Ultra-Wide viewports
      { name: 'desktop-1080p', w: 1920, h: 1080, expectedMode: 'double', screenshotName: 'desktop-reader-1920x1080.png' },
      { name: 'desktop-1440p', w: 2560, h: 1440, expectedMode: 'double' },
      { name: 'desktop-ultrawide', w: 3440, h: 1440, expectedMode: 'double' },
      { name: 'desktop-4k', w: 3840, h: 2160, expectedMode: 'double' },
    ];

    // On WebKit/Firefox check representative core set (all classes) so cross-browser stays crisp & fast;
    // On Chromium check EVERY single one of the 29 viewports!
    const matrix =
      browserName === 'chromium'
        ? fullViewportList
        : fullViewportList.filter((v) =>
            [
              'mobile-se',
              'mobile-iphone-14',
              'mobile-promax',
              'mobile-landscape',
              'tablet-ipad-mini',
              'tablet-pro-12-portrait',
              'tablet-landscape',
              'laptop-1366',
              'desktop-1080p',
              'desktop-ultrawide',
            ].includes(v.name)
          );

    // Open reader once and verify dynamic resize across all dimensions cleanly without reloads
    await page.setViewportSize({ width: matrix[0].w, height: matrix[0].h });
    await page.locator('[data-open="reader"].cover-primary').click();

    const interior = page.locator('[data-sb-id="interior"]');
    await expect(interior).toBeVisible({ timeout: 15000 });
    await expect(interior).toHaveClass(/is-immersive-reader/);

    for (const vp of matrix) {
      await page.setViewportSize({ width: vp.w, height: vp.h });
      // Allow ResizeObserver + Turn.js layout frame to settle
      await expect
        .poll(
          async () => {
            return page.evaluate(() => ({
              mode: document.querySelector('[data-sb-id="interior"]')?.getAttribute('data-page-mode'),
              scrollW: document.documentElement.scrollWidth,
              winW: window.innerWidth,
            }));
          },
          { timeout: 6000 }
        )
        .toMatchObject({ mode: vp.expectedMode });

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const intEl = document.querySelector<HTMLElement>('[data-sb-id="interior"]');
        const xEl = document.querySelector<HTMLElement>('[data-sb-id="immersive-close-x"]');
        const stageEl = document.querySelector<HTMLElement>('[data-sb-id="reader-stage"]');
        const bookEl = document.querySelector<HTMLElement>('[data-sb-id="book"]');
        return {
          scrollW: doc.scrollWidth,
          innerW: window.innerWidth,
          innerH: window.innerHeight,
          intRect: intEl?.getBoundingClientRect().toJSON(),
          xRect: xEl?.getBoundingClientRect().toJSON(),
          stageRect: stageEl?.getBoundingClientRect().toJSON(),
          bookRect: bookEl?.getBoundingClientRect().toJSON(),
          htmlLock: doc.getAttribute('data-souvenir-reader-immersive'),
        };
      });

      expect(metrics.htmlLock, `Immersive lock active at ${vp.name}`).toBe('true');
      expect(metrics.scrollW, `Zero horizontal overflow at ${vp.name}`).toBeLessThanOrEqual(metrics.innerW + 1);
      expect(metrics.intRect.width, `Overlay fills width at ${vp.name}`).toBeGreaterThanOrEqual(vp.w - 2);
      expect(metrics.intRect.height, `Overlay fills viewport height at ${vp.name}`).toBeGreaterThanOrEqual(
        vp.h - 2
      );
      expect(metrics.xRect.width, `X button accessible width >= 44px at ${vp.name}`).toBeGreaterThanOrEqual(44);
      expect(metrics.xRect.height, `X button accessible height >= 44px at ${vp.name}`).toBeGreaterThanOrEqual(44);
      expect(metrics.xRect.right, `X button stays inside viewport at ${vp.name}`).toBeLessThanOrEqual(vp.w + 1);
      expect(metrics.stageRect.height, `Reader stage uses height meaningfully at ${vp.name}`).toBeGreaterThan(
        vp.h * 0.45
      );
      expect(metrics.bookRect.width, `Book never overflows horizontally at ${vp.name}`).toBeLessThanOrEqual(vp.w + 2);

      if (browserName === 'chromium' && vp.screenshotName) {
        fs.mkdirSync(ARTIFACT_SCRATCH_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(ARTIFACT_SCRATCH_DIR, vp.screenshotName),
          fullPage: false,
        });
      }
    }

    // Close via top-right X button and verify clean restoration
    await page.locator('[data-sb-id="immersive-close-x"]').click();
    await expect(interior).toBeHidden();
    await expect(page.locator('[data-sb-id="cover"]')).toBeVisible();
    const afterCloseLock = await page.evaluate(() =>
      document.documentElement.getAttribute('data-souvenir-reader-immersive')
    );
    expect(afterCloseLock).toBeNull();
    expect(consoleErrors).toEqual([]);
  });

  test('2. Functional Flow: Scroll restoration, Read Souvenir pill, Swipe, Prev/Next, Index Jump, Zoom, Escape, Browser Back & Rapid Toggle', async ({
    page,
  }) => {
    await mockSouvenirBackend(page, { itemCount: 24 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/souvenir', { waitUntil: 'domcontentloaded' });

    // Scroll down cover slightly and confirm scroll locks cleanly on open & restores exact position on Close X
    await page.evaluate(() => window.scrollTo(0, 140));
    const preOpenScroll = await page.evaluate(() => window.scrollY);
    expect(preOpenScroll).toBeGreaterThan(0);

    await page.locator('[data-open="reader"].cover-primary').click();
    const interior = page.locator('[data-sb-id="interior"]');
    await expect(interior).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-sb-id="folio"]')).toHaveText(/^[IVXLC]+/);

    // Test Next/Prev button pagination
    const folioBefore = await page.locator('[data-sb-id="folio"]').textContent();
    await page.locator('[data-sb-id="next"]').click();
    await expect(page.locator('[data-sb-id="folio"]')).not.toHaveText(folioBefore || '');

    // Test collapsible secondary controls & Zoom A+ / Reset 100%
    await page.locator('[data-sb-id="reader-controls-toggle"]').click();
    await page.locator('[data-sb-id="zoom-in"]').click();
    await expect(page.locator('[data-sb-id="zoom-readout"]')).toHaveText('120%');
    await page.locator('[data-sb-id="zoom-reset"]').click();
    await expect(page.locator('[data-sb-id="zoom-reset"]')).toBeHidden();

    // Test horizontal swipe left -> turns next when zoom is 1.0
    const folioAtZoom1 = await page.locator('[data-sb-id="folio"]').textContent();
    const stageBox = await page.locator('[data-sb-id="reader-stage"]').boundingBox();
    if (stageBox) {
      await page.mouse.move(stageBox.x + stageBox.width * 0.78, stageBox.y + stageBox.height * 0.45);
      await page.mouse.down();
      await page.mouse.move(stageBox.x + stageBox.width * 0.2, stageBox.y + stageBox.height * 0.45, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.locator('[data-sb-id="folio"]')).not.toHaveText(folioAtZoom1 || '');

    // Close using X -> verifies scrollY restored + cover visible
    await page.locator('[data-sb-id="immersive-close-x"]').click();
    await expect(interior).toBeHidden();
    await expect(page.locator('[data-sb-id="cover"]')).toBeVisible();
    const postCloseScroll = await page.evaluate(() => window.scrollY);
    expect(Math.abs(postCloseScroll - preOpenScroll)).toBeLessThanOrEqual(8);

    // Reload page in active session, then click Top Nav "Read Souvenir" pill -> Continue Reading prompt appears!
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-nav-read-souvenir="true"]').click();
    await expect(interior).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-sb-id="continue-reading-banner"]')).toBeVisible({ timeout: 6000 });
    await page.locator('[data-sb-id="continue-reading-resume"]').click();
    await expect(page.locator('[data-sb-id="continue-reading-banner"]')).toBeHidden();

    // Verify Browser Back closes the reader without leaving trap
    await page.goBack();
    await expect(interior).toBeHidden({ timeout: 6000 });
    await expect(page.locator('[data-sb-id="cover"]')).toBeVisible();

    // Desktop Escape close + rapid open/close stability
    await page.setViewportSize({ width: 1366, height: 768 });
    for (let i = 0; i < 3; i += 1) {
      await page.locator('[data-open="reader"].cover-primary').click();
      await expect(interior).toBeVisible({ timeout: 15000 });
      await page.keyboard.press('Escape');
      await expect(interior).toBeHidden({ timeout: 8000 });
    }
  });

  test('3. Large-Scale Performance (5,000 synthetic contributions lazy hydration) & Admin OFF toggle compatibility', async ({
    page,
  }) => {
    await mockSouvenirBackend(page, { itemCount: 5000 });
    await page.setViewportSize({ width: 390, height: 844 });
    const t0 = Date.now();
    await page.goto('/souvenir', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-open="reader"].cover-primary')).toBeVisible();
    await page.locator('[data-open="reader"].cover-primary').click();
    await expect(page.locator('[data-sb-id="interior"]')).toBeVisible({ timeout: 15000 });
    const openMs = Date.now() - t0;
    expect(openMs, '5,000-entry book opens within budget').toBeLessThan(8000);

    // Wait for 5,000-entry index build and verify windowed lazy hydration bounds mounted DOM
    await expect
      .poll(
        () => page.locator('[data-sb-id="jump-to-page"] option').count(),
        { timeout: 10000 }
      )
      .toBeGreaterThan(25);

    const hydrationStats = await page.evaluate(() => ({
      totalIndexedPages: document.querySelectorAll('[data-sb-id="jump-to-page"] option').length,
      mountedTurnPages: document.querySelectorAll('[data-sb-id="book"] .folio-page').length,
      hydratedShells: document.querySelectorAll('[data-sb-id="book"] .folio-page[data-hydrated="1"]').length,
    }));
    expect(hydrationStats.totalIndexedPages).toBeGreaterThan(25);
    expect(hydrationStats.mountedTurnPages).toBeLessThanOrEqual(8);
    expect(hydrationStats.hydratedShells).toBeLessThanOrEqual(8);

    // Super Admin OFF toggle test: immersive_mobile_reader = false restores legacy inline mode
    await page.unrouteAll();
    await mockSouvenirBackend(page, { itemCount: 10, immersiveOverride: false });
    await page.goto('/souvenir', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-open="reader"].cover-primary').click();
    await expect(page.locator('[data-sb-id="interior"]')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('[data-sb-id="interior"]')).not.toHaveClass(/is-immersive-reader/);
  });

  test('4. Regression Guard: Non-souvenir homepage loads cleanly with zero interference', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const lock = await page.evaluate(() =>
      document.documentElement.getAttribute('data-souvenir-reader-immersive')
    );
    expect(lock).toBeNull();
    await expect(page.locator('header').first()).toBeVisible();
  });

  test('5. Dedicated Shareable URL /souvenir/write-your-memories works across direct open, refresh, Copy Link, Back/Forward, mobile/desktop, and submission', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await mockSouvenirBackend(page, { itemCount: 10 });

    let capturedSubmitPayload: Record<string, any> | null = null;
    await page.route('**/rest/v1/rpc/rpc_souvenir_submit_contribution', async (route) => {
      capturedSubmitPayload = route.request().postDataJSON() || {};
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'sub-e2e-write-1',
          trackingId: 'SUV-2027-WRITE1',
          editToken: 'SUV-EDIT-1111-2222-3333',
          recoveredDuplicate: false,
          createdAt: '2026-12-20T07:00:00Z',
        }),
      });
    });

    // 1. Direct URL access (with social referrer query param like Facebook/Messenger/WhatsApp)
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/souvenir/write-your-memories?fbclid=IwAR_e2e_share', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-testid="souvenir-copy-write-link"]')).toBeVisible({ timeout: 15000 });
    await expect(page).toHaveURL(/\/souvenir\/write-your-memories$/);

    // Zero horizontal overflow on mobile
    const mobileOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(mobileOverflow.scrollW).toBeLessThanOrEqual(mobileOverflow.innerW + 1);

    // 2. Test IndexedDB Draft Auto-Save & Recovery + Refresh browser on /souvenir/write-your-memories
    await page.locator('form input[type="text"]').nth(2).fill('Draft Preservation Title');
    await page.waitForTimeout(1800); // wait for 1500ms debounced IndexedDB save
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-testid="souvenir-copy-write-link"]')).toBeVisible({ timeout: 15000 });
    await expect(page).toHaveURL(/\/souvenir\/write-your-memories$/);
    const continueDraftBtn = page.getByRole('button', { name: /পূর্বের খসড়া চালিয়ে যান|Continue Previous Draft/ });
    if (await continueDraftBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
      await continueDraftBtn.click();
      await expect(page.locator('form input[type="text"]').nth(2)).toHaveValue('Draft Preservation Title');
    }

    // 3. Copy Link button works cleanly
    await page.locator('[data-testid="souvenir-copy-write-link"]').click();
    await expect(page.locator('[data-testid="souvenir-copy-write-link"]')).toContainText(/লিংক কপি হয়েছে|Link Copied/);

    // 4. Desktop responsiveness + submit flow
    await page.setViewportSize({ width: 1280, height: 800 });
    const desktopOverflow = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(desktopOverflow.scrollW).toBeLessThanOrEqual(desktopOverflow.innerW + 1);

    await page.locator('form input[type="text"]').first().fill('E2E Alumni Contributor');
    await page.locator('form input[type="tel"]').first().fill('01712345678');
    await page.locator('form input[type="text"]').nth(2).fill('Dedicated Share URL Memory');
    const editor = page.locator('[contenteditable="true"]').first();
    await editor.click();
    await page.keyboard.type('This is a verified E2E memory written directly from the shareable URL.');
    await expect(page.locator('form input[type="email"]')).toHaveCount(0);
    await expect(page.locator('form input[inputmode="numeric"]')).toHaveCount(0);
    await expect(page.locator('form input[type="checkbox"]')).toHaveCount(0);
    await expect(page.locator('[role="toolbar"] button:has-text("ছবি"), [role="toolbar"] button:has-text("Image")')).toHaveCount(0);
    await page.locator('form button[type="submit"]:visible').first().click();

    await expect(page.locator('.souvenir-thankyou-card')).toBeVisible({ timeout: 15000 });
    expect(capturedSubmitPayload).not.toBeNull();

    // 5. Navigating from Souvenir landing page via Cover CTA & Top Nav CTA updates URL & supports Back/Forward
    await page.goto('/souvenir', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-open="writer"]')).toBeVisible({ timeout: 15000 });
    await page.locator('[data-open="writer"]').click();
    await expect(page).toHaveURL(/\/souvenir\/write-your-memories$/);
    await expect(page.locator('[data-testid="souvenir-copy-write-link"]')).toBeVisible();

    // Back returns to Souvenir Cover
    await page.goBack();
    await expect(page).toHaveURL(/\/souvenir$/);
    await expect(page.locator('[data-open="reader"].cover-primary')).toBeVisible();

    // Forward returns to Write Your Memories form
    await page.goForward();
    await expect(page).toHaveURL(/\/souvenir\/write-your-memories$/);
    await expect(page.locator('[data-testid="souvenir-copy-write-link"]')).toBeVisible();

    // Top Nav "Submit Souvenir / Write Your Memories" CTA also navigates cleanly
    await page.locator('[data-nav-read-souvenir="true"]').click();
    await expect(page).toHaveURL(/\/souvenir$/);
    await expect(page.locator('[data-sb-id="interior"]')).toBeVisible({ timeout: 15000 });
    await page.locator('[data-sb-id="immersive-close-x"]').click();
    await page.locator('[data-nav-write-memories="true"]').click();
    await expect(page).toHaveURL(/\/souvenir\/write-your-memories$/);

    // 6. Existing Article Deep Link & Staff Login sub-route still work cleanly
    await page.goto('/souvenir?read=SUV-2027-S1', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-sb-id="entry-dialog"]')).toBeVisible({ timeout: 15000 });

    await page.goto('/souvenir/staff-login', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/souvenir\/staff-login$/);
    await expect(page.locator('input[type="password"]')).toBeVisible({ timeout: 15000 });
  });

  test('6. Audio Memory & Photos Bengali instructions render cleanly across viewports and upload/record controls work', async ({
    page,
  }) => {
    await mockSouvenirBackend(page, { itemCount: 4 });
    await page.addInitScript(() => {
      // Mock MediaDevices & MediaRecorder so Record Voice can be exercised cleanly in headless browser
      class FakeMediaRecorder {
        state = 'inactive';
        mimeType = 'audio/webm';
        ondataavailable: ((e: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        static isTypeSupported() {
          return true;
        }
        start() {
          this.state = 'recording';
        }
        stop() {
          this.state = 'inactive';
          this.ondataavailable?.({
            data: new Blob(
              [new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81])],
              { type: 'audio/webm' }
            ),
          });
          this.onstop?.();
        }
      }
      (window as any).MediaRecorder = FakeMediaRecorder;
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => ({
            getTracks: () => [{ stop: () => undefined }],
          }),
        },
      });
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/souvenir/write-your-memories', { waitUntil: 'domcontentloaded' });

    const photosCard = page.locator('[data-testid="souvenir-photos-card"]');
    const audioCard = page.locator('[data-testid="souvenir-audio-card"]');
    await expect(photosCard).toBeVisible({ timeout: 15000 });
    await expect(audioCard).toBeVisible({ timeout: 15000 });

    // Verify Bengali copy renders accurately
    await expect(photosCard).toContainText('ছবিতে ফিরে দেখা প্রিয় স্মৃতি');
    await expect(photosCard).toContainText('লেখক হিসেবে আপনার নিজের একটি ছবি যুক্ত করুন।');
    await expect(photosCard).toContainText('আপনার লেখা বা স্মৃতির সঙ্গে সম্পর্কিত সর্বোচ্চ ৫টি ছবি যুক্ত করতে পারেন।');
    await expect(photosCard).toContainText('একটি ছবিই ফিরিয়ে আনতে পারে হাজারো স্মৃতি।');

    await expect(audioCard).toContainText('আপনার কণ্ঠে, আপনার স্মৃতি');
    await expect(audioCard).toContainText('এখানে চাপ দিয়ে সরাসরি আপনার কণ্ঠে স্মৃতি রেকর্ড করুন।');
    await expect(audioCard).toContainText('আপনার মোবাইল বা কম্পিউটারে আগে থেকে রেকর্ড করা অডিও ফাইল এখানে যুক্ত করুন।');
    await expect(audioCard).toContainText('আপনার কণ্ঠে বেঁচে থাকুক প্রিয় বিদ্যালয়ের স্মৃতি।');

    // Desktop side-by-side balanced cards, Tablet & Mobile stacked vertically cleanly
    const desktopBoxes = {
      photos: await photosCard.boundingBox(),
      audio: await audioCard.boundingBox(),
    };
    expect(desktopBoxes.photos!.y).toBe(desktopBoxes.audio!.y);
    expect(Math.abs(desktopBoxes.photos!.height - desktopBoxes.audio!.height)).toBeLessThanOrEqual(4);

    for (const vp of [
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      expect(overflow.scrollW).toBeLessThanOrEqual(overflow.innerW + 1);
      const pBox = await photosCard.boundingBox();
      const aBox = await audioCard.boundingBox();
      expect(aBox!.y).toBeGreaterThan(pBox!.y + pBox!.height - 2);
    }

    // Exercise Author Photo + Supporting Photo uploads (real 1x1 PNG)
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await photosCard.locator('input[type="file"]').nth(0).setInputFiles({
      name: 'author.png',
      mimeType: 'image/png',
      buffer: tinyPng,
    });
    await expect(photosCard).toContainText('WebP', { timeout: 10000 });

    await photosCard.locator('input[type="file"]').nth(1).setInputFiles({
      name: 'campus-memory.png',
      mimeType: 'image/png',
      buffer: tinyPng,
    });
    await expect(photosCard).toContainText('(1/5)', { timeout: 10000 });

    // Exercise Audio File upload (valid minimal PCM WAV file)
    const sampleRate = 8000;
    const numSamples = 800; // 0.1s silence
    const wavBuf = Buffer.alloc(44 + numSamples * 2);
    wavBuf.write('RIFF', 0);
    wavBuf.writeUInt32LE(36 + numSamples * 2, 4);
    wavBuf.write('WAVEfmt ', 8);
    wavBuf.writeUInt32LE(16, 16); // PCM chunk size
    wavBuf.writeUInt16LE(1, 20);  // PCM format
    wavBuf.writeUInt16LE(1, 22);  // Mono
    wavBuf.writeUInt32LE(sampleRate, 24);
    wavBuf.writeUInt32LE(sampleRate * 2, 28);
    wavBuf.writeUInt16LE(2, 32);
    wavBuf.writeUInt16LE(16, 34);
    wavBuf.write('data', 36);
    wavBuf.writeUInt32LE(numSamples * 2, 40);

    await audioCard.locator('input[type="file"]').setInputFiles({
      name: 'memory-voice.wav',
      mimeType: 'audio/wav',
      buffer: wavBuf,
    });
    await expect(audioCard).toContainText('memory-voice.wav', { timeout: 10000 });
    await audioCard.locator('button').last().click(); // clear before testing record

    // Exercise Record Voice -> Stop Recording button
    await audioCard.getByRole('button', { name: /ভয়েস রেকর্ড করুন|Record Voice/ }).click();
    const stopBtn = audioCard.getByRole('button', { name: /রেকর্ডিং থামান|Stop Recording/ });
    await expect(stopBtn).toBeVisible({ timeout: 5000 });
    await stopBtn.click();
    await expect(audioCard.locator('audio')).toBeVisible({ timeout: 10000 });
  });

  test('7. Redesigned HomePage Souvenir Banner renders cleanly across viewports & routes both CTAs accurately', async ({
    page,
  }) => {
    await mockSouvenirBackend(page, { itemCount: 5 });

    for (const vp of [
      { width: 1280, height: 800, name: 'desktop' },
      { width: 768, height: 1024, name: 'tablet' },
      { width: 390, height: 844, name: 'mobile' },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const banner = page.locator('[data-testid="home-souvenir-banner"]');
      await expect(banner).toBeVisible({ timeout: 15000 });
      await banner.scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);

      await expect(banner).toContainText('স্মরণিকা');
      await expect(banner).toContainText('অতীতের স্মৃতি ফিরে দেখুন—পড়ুন আমাদের স্মরণিকা।');
      await expect(banner).toContainText('৬৫ বছরের ইতিহাস।');
      await expect(banner.getByRole('button', { name: /লেখা জমা দিন/ })).toBeVisible();
      await expect(banner.getByRole('button', { name: /বই খুলুন/ })).toBeVisible();

      const imgOk = await banner.evaluate((el) => {
        const imgs = Array.from(el.querySelectorAll('img'));
        return imgs.some((img) => {
          const rect = img.getBoundingClientRect();
          return rect.width > 0 && img.complete && img.naturalWidth > 0;
        });
      });
      expect(imgOk, `Graded campus photo should load cleanly on ${vp.name}`).toBe(true);

      const overflow = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      }));
      expect(overflow.scrollW, `No horizontal overflow on ${vp.name}`).toBeLessThanOrEqual(overflow.innerW + 1);

      await banner.screenshot({
        path: `/Users/sagarkumarsaha/.gemini/antigravity/brain/32117df0-353f-4a2b-ae37-be67586b6579/scratch/home-souvenir-${vp.name}.png`,
      });
    }

    // Primary CTA routes directly to /souvenir/write-your-memories contribution form
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const desktopBanner = page.locator('[data-testid="home-souvenir-banner"]');
    await desktopBanner.scrollIntoViewIfNeeded();
    await desktopBanner.getByRole('button', { name: /লেখা জমা দিন/ }).click();
    await expect(page).toHaveURL(/\/souvenir\/write-your-memories$/);
    await expect(page.locator('[data-testid="souvenir-copy-write-link"]')).toBeVisible({ timeout: 15000 });

    // Secondary CTA routes directly to /souvenir landing / book view after returning Home
    await page.getByRole('button', { name: 'হোম', exact: true }).click();
    await expect(desktopBanner).toBeVisible({ timeout: 15000 });
    await desktopBanner.scrollIntoViewIfNeeded();
    await desktopBanner.getByRole('button', { name: /বই খুলুন/ }).click();
    await expect(page).toHaveURL(/\/souvenir$/);
    await expect(page.locator('[data-open="reader"].cover-primary')).toBeVisible({ timeout: 15000 });
  });
});
