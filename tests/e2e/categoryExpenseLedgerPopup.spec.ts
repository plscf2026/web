import { test, expect, type Page } from '@playwright/test';

const CAT_IT_ID = '5ed2a383-ff14-41ac-8cf3-a3df8b7f5fcf';
const CAT_PROMO_ID = '972772d8-d979-4235-99aa-a3998f316b65';
const CAT_STAGE_ID = '4b642ade-1511-4bf7-92bf-0421de55b630';

const SUB_SOFTWARE_ID = 'sub-it-software-001';
const SUB_HARDWARE_ID = 'sub-it-hardware-002';

const CATEGORIES = [
  {
    id: CAT_STAGE_ID,
    slug: 'stage-cultural-program',
    nameEn: 'Stage & Cultural Program',
    nameBn: 'মঞ্চ ও সাংস্কৃতিক অনুষ্ঠান',
    icon: 'Mic',
    color: '#7c3aed',
    sortOrder: 1,
    totalSpent: 0,
    expenseCount: 0,
    subcategories: [
      { id: 'sub-stage-1', nameEn: 'Sound & Lighting', nameBn: 'সাউন্ড ও লাইটিং', sortOrder: 1, totalSpent: 0, expenseCount: 0 },
    ],
  },
  {
    id: CAT_IT_ID,
    slug: 'it-technology',
    nameEn: 'IT & Technology',
    nameBn: 'আইটি ও প্রযুক্তি',
    icon: 'Cpu',
    color: '#2563eb',
    sortOrder: 2,
    totalSpent: 54000,
    expenseCount: 2,
    subcategories: [
      { id: SUB_SOFTWARE_ID, nameEn: 'Software & Website', nameBn: 'সফটওয়্যার ও ওয়েবসাইট', sortOrder: 1, totalSpent: 51500, expenseCount: 1 },
      { id: SUB_HARDWARE_ID, nameEn: 'IT Item', nameBn: 'আইটি সামগ্রী', sortOrder: 2, totalSpent: 2500, expenseCount: 1 },
    ],
  },
  {
    id: CAT_PROMO_ID,
    slug: 'promotion-publicity',
    nameEn: 'Promotion & Publicity',
    nameBn: 'প্রচার ও প্রকাশনা',
    icon: 'Megaphone',
    color: '#db2777',
    sortOrder: 3,
    totalSpent: 20000,
    expenseCount: 1,
    subcategories: [
      { id: 'sub-promo-1', nameEn: 'Digital & Print Outreach', nameBn: 'ডিজিটাল ও প্রিন্ট প্রচার', sortOrder: 1, totalSpent: 20000, expenseCount: 1 },
    ],
  },
];

const TRANSACTIONS = [
  {
    id: 'exp-009',
    expense_code: 'EXP-00009',
    category_id: CAT_PROMO_ID,
    category_name_en: 'Promotion & Publicity',
    category_name_bn: 'প্রচার ও প্রকাশনা',
    subcategory_id: 'sub-promo-1',
    subcategory_name_en: 'Digital & Print Outreach',
    subcategory_name_bn: 'ডিজিটাল ও প্রিন্ট প্রচার',
    title: 'Banner making',
    title_bn: 'ব্যানার তৈরি',
    description: 'Promotional street and gate banners for reunion campaign.',
    description_bn: 'পুনর্মিলনী প্রচারণার ব্যানার তৈরি।',
    amount: 20000,
    expense_date: '2026-12-19',
    responsible_name: 'Nayeemul Islam Noman Mia',
    vendor_name: 'Messrs. Digital Print Media',
    receipt_missing: false,
    approved_documents: [
      {
        id: 'doc-009',
        documentCode: 'DOC-009',
        documentType: 'CASH_MEMO',
        fileFormat: 'image/jpeg',
        publicVisibility: 'PUBLIC',
      },
    ],
  },
  {
    id: 'exp-008',
    expense_code: 'EXP-00008',
    category_id: CAT_IT_ID,
    category_name_en: 'IT & Technology',
    category_name_bn: 'আইটি ও প্রযুক্তি',
    subcategory_id: SUB_HARDWARE_ID,
    subcategory_name_en: 'IT Item',
    subcategory_name_bn: 'আইটি সামগ্রী',
    title: 'Wi-Fi Routers',
    title_bn: 'ওয়াই-ফাই রাউটার',
    description: 'Two high-range campus routers for registration and gate check-in desks.',
    description_bn: 'গেট চেক-ইন ডেস্কের জন্য ওয়াই-ফাই রাউটার ক্রয়।',
    amount: 2500,
    expense_date: '2026-12-08',
    responsible_name: 'Nayeemul Islam Noman Mia',
    vendor_name: 'Smart View',
    receipt_missing: false,
    approved_documents: [
      {
        id: 'doc-008',
        documentCode: 'DOC-008',
        documentType: 'CASH_MEMO',
        fileFormat: 'image/jpeg',
        publicVisibility: 'PUBLIC',
      },
    ],
  },
  {
    id: 'exp-004',
    expense_code: 'EXP-00004',
    category_id: CAT_IT_ID,
    category_name_en: 'IT & Technology',
    category_name_bn: 'আইটি ও প্রযুক্তি',
    subcategory_id: SUB_SOFTWARE_ID,
    subcategory_name_en: 'Software & Website',
    subcategory_name_bn: 'সফটওয়্যার ও ওয়েবসাইট',
    title: 'Software Making',
    title_bn: 'সফটওয়্যার তৈরি',
    description: 'Full-stack reunion registration, payment, ticketing, and finance portal engineering.',
    description_bn: 'রেজিস্ট্রেশন, পেমেন্ট এবং ফাইন্যান্স পোর্টাল তৈরি।',
    amount: 51500,
    expense_date: '2026-12-05',
    responsible_name: 'Sagar Kumar Saha',
    vendor_name: 'Campus Tech Studio',
    receipt_missing: false,
    approved_documents: [
      {
        id: 'doc-004',
        documentCode: 'DOC-004',
        documentType: 'INVOICE',
        fileFormat: 'application/pdf',
        publicVisibility: 'PUBLIC',
      },
    ],
  },
];

async function installPublicTransparencyMocks(
  page: Page,
  options: {
    failCategoryFilterOnce?: boolean;
    transactionHistory?: boolean;
    popupTransactionHistory?: boolean;
  } = {}
) {
  let categoryFilterCalls = 0;
  const homepageLedgerEnabled = options.transactionHistory ?? true;
  const popupLedgerEnabled = options.popupTransactionHistory ?? true;

  await page.routeWebSocket('wss://hnthoszbkhvygoowtvau.supabase.co/**', () => {});
  await page.route('https://api.fontshare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('https://cdn.fontshare.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' }));

  await page.route('https://hnthoszbkhvygoowtvau.supabase.co/**', async (route) => {
    const req = route.request();
    const url = req.url();

    if (url.includes('/rest/v1/rpc/rpc_finance_public_transparency')) {
      const payload = req.postDataJSON() || {};
      const pCategoryId = payload.p_category_id || null;
      const pSubcategoryId = payload.p_subcategory_id || null;
      const pPage = Number(payload.p_page || 1);
      const pPageSize = Number(payload.p_page_size || 10);

      if (pCategoryId) {
        categoryFilterCalls += 1;
        if (options.failCategoryFilterOnce && categoryFilterCalls === 1) {
          return route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ message: 'Simulated transient category fetch error' }),
          });
        }
      }

      const isPopupRequest = Boolean(pCategoryId || pSubcategoryId);
      const ledgerAllowed = isPopupRequest ? popupLedgerEnabled : homepageLedgerEnabled;
      const filtered = ledgerAllowed
        ? TRANSACTIONS.filter((tx) => {
            if (pCategoryId && tx.category_id !== pCategoryId) return false;
            if (pSubcategoryId && tx.subcategory_id !== pSubcategoryId) return false;
            return true;
          })
        : [];
      const offset = (pPage - 1) * pPageSize;
      const paged = filtered.slice(offset, offset + pPageSize);

      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          visible: true,
          isPreview: false,
          homepagePosition: 'REPLACE_FINANCIALS_SLOT',
          visibilityToggles: {
            registrationCollection: false,
            donationCollection: false,
            bankSettlement: false,
            totalExpenses: true,
            availableBankBalance: false,
            lastUpdatedDate: true,
            categoryCards: true,
            transactionHistory: homepageLedgerEnabled,
            popupTransactionHistory: popupLedgerEnabled,
            responsiblePersonNames: true,
            receiptPreviews: true,
          },
          layout: {
            section_title_en: 'Central Event Treasury & Expense Transparency',
            section_title_bn: 'কেন্দ্রীয় ইভেন্ট তহবিল ও ব্যয় স্বচ্ছতা',
            layout_preset: 'STANDARD_GRID',
            theme_tone: 'EMERALD',
          },
          kpis: {
            registrationCollection: null,
            donationCollection: null,
            bankSettlement: null,
            totalExpenses: 74000,
            availableBankBalance: null,
            lastUpdatedAt: '2026-12-18T12:00:00.000Z',
          },
          categories: CATEGORIES,
          transactions: paged,
          transactionsTotal: filtered.length,
          page: pPage,
          pageSize: pPageSize,
        }),
      });
    }

    if (url.includes('/rest/v1/rpc/rpc_get_public_governance_settings')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          formerStudentFee: 1500,
          currentStudentFee: 500,
          parentFee: 1500,
          registrationOpen: true,
          donationOpen: true,
        }),
      });
    }

    const accept = req.headers()['accept'] || '';
    if (accept.includes('vnd.pgrst.object')) {
      return route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

async function switchToEnglishIfBangla(page: Page) {
  const toggleBtn = page.getByRole('button', { name: 'Toggle language between Bangla and English' });
  await expect(toggleBtn).toBeVisible();
  if ((await toggleBtn.textContent())?.trim() === 'English') {
    await toggleBtn.click();
  }
}

test.describe('Category-Wise Expense Ledger Popup Navigation', () => {
  test('desktop flow: opens category popup immediately, filters subcategories, drills into detail ledger, and navigates back cleanly', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await installPublicTransparencyMocks(page);
    await page.goto('/');
    await switchToEnglishIfBangla(page);

    await expect(page.getByRole('heading', { name: /Verified Category Spend Distribution/i })).toBeVisible();

    // Click IT & Technology category card
    const itCard = page.getByRole('button', { name: /IT & Technology.*৳54,000/i });
    await expect(itCard).toBeVisible();
    await itCard.click();

    // Verify category popup opens immediately with dynamic total & entries
    const categoryModal = page.getByTestId('category-expense-ledger-modal');
    await expect(categoryModal).toBeVisible();
    await expect(categoryModal.getByRole('heading', { name: 'IT & Technology' })).toBeVisible();
    await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳54,000');

    // Desktop table displays Software Making & Wi-Fi Routers (and not Banner making from Promotion)
    const desktopTable = categoryModal.locator('table');
    await expect(desktopTable).toBeVisible();
    await expect(desktopTable.getByText('Software Making')).toBeVisible();
    await expect(desktopTable.getByText('৳51,500')).toBeVisible();
    await expect(desktopTable.getByText('Wi-Fi Routers')).toBeVisible();
    await expect(desktopTable.getByText('৳2,500')).toBeVisible();
    await expect(desktopTable.getByText('Banner making')).toHaveCount(0);

    // Filter by subcategory "IT Item" -> shows ৳2,500 and only Wi-Fi Routers
    await categoryModal.getByRole('button', { name: /^IT Item/i }).click();
    await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳2,500');
    await expect(desktopTable.getByText('Wi-Fi Routers')).toBeVisible();
    await expect(desktopTable.getByText('Software Making')).toHaveCount(0);

    // Reset filter to All -> restores ৳54,000 and both items
    await categoryModal.getByRole('button', { name: /^All \(2\)$/i }).click();
    await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳54,000');
    await expect(desktopTable.getByText('Software Making')).toBeVisible();

    // Click Software Making row -> opens detailed expense ledger modal
    await categoryModal.locator('tr', { hasText: 'Software Making' }).click();
    const detailModal = page.getByTestId('expense-detail-modal');
    await expect(detailModal).toBeVisible();
    await expect(detailModal.getByText('EXP-00004')).toBeVisible();
    await expect(detailModal.getByText('2026-12-05')).toBeVisible();
    await expect(detailModal.getByText('Campus Tech Studio')).toBeVisible();
    await expect(detailModal.getByText(/Full-stack reunion registration/i)).toBeVisible();
    await expect(detailModal.getByRole('button', { name: /INVOICE/i })).toBeVisible();
    await expect(detailModal.getByText('৳51,500')).toBeVisible();

    // Navigate back to category popup cleanly
    await detailModal.getByRole('button', { name: 'Back to Category' }).click();
    await expect(detailModal).toBeHidden();
    await expect(categoryModal).toBeVisible();

    // Close category popup back to dashboard
    await categoryModal.getByRole('button', { name: 'Back to Dashboard' }).click();
    await expect(categoryModal).toBeHidden();

    // Opening an empty category shows clear ৳0 total and empty state
    await page.getByRole('button', { name: /Stage & Cultural Program.*৳0/i }).click();
    await expect(categoryModal).toBeVisible();
    await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳0');
    await expect(categoryModal.getByText(/No approved expenses recorded in this category yet/i)).toBeVisible();
    await categoryModal.getByRole('button', { name: 'Close popup' }).click();
    await expect(categoryModal).toBeHidden();

    // Main dashboard ledger below remains preserved
    await expect(page.getByRole('heading', { name: 'Approved Individual Expense Ledger' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('mobile flow (390x844): opens full-screen popup without scrolling down, handles cards, detail modal, and back navigation', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.setViewportSize({ width: 390, height: 844 });
    await installPublicTransparencyMocks(page);
    await page.goto('/');

    // In default Bangla mode, tap আইটি ও প্রযুক্তি card cleanly
    const itCard = page.getByRole('button', { name: /আইটি ও প্রযুক্তি.*৳54,000/i });
    await expect(itCard).toBeVisible();
    await itCard.click();

    const categoryModal = page.getByTestId('category-expense-ledger-modal');
    await expect(categoryModal).toBeVisible();

    // Confirm mobile full-screen popup container fills viewport overlay dimensions
    const backdropBox = await categoryModal.boundingBox();
    const sheetBox = await categoryModal.locator('> div').boundingBox();
    expect(backdropBox).not.toBeNull();
    expect(sheetBox).not.toBeNull();
    expect(sheetBox!.width).toBeGreaterThanOrEqual(backdropBox!.width - 2);
    expect(sheetBox!.height).toBeGreaterThanOrEqual(backdropBox!.height - 2);

    await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳54,000');

    // Tap mobile expense card for Wi-Fi Routers (ওয়াই-ফাই রাউটার in Bangla)
    await categoryModal.getByRole('button', { name: /ওয়াই-ফাই রাউটার/i }).click();
    const detailModal = page.getByTestId('expense-detail-modal');
    await expect(detailModal).toBeVisible();
    await expect(detailModal.getByText('EXP-00008')).toBeVisible();
    await expect(detailModal.getByText('Smart View')).toBeVisible();

    // Mobile back button returns to Category popup, then back to dashboard
    await detailModal.getByRole('button', { name: /ফিরুন/i }).first().click();
    await expect(detailModal).toBeHidden();
    await expect(categoryModal).toBeVisible();

    await categoryModal.getByRole('button', { name: 'ড্যাশবোর্ডে ফিরুন' }).first().click();
    await expect(categoryModal).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('displays error state and retries cleanly when category API fails', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installPublicTransparencyMocks(page, { failCategoryFilterOnce: true });
    await page.goto('/');
    await switchToEnglishIfBangla(page);

    await page.getByRole('button', { name: /IT & Technology.*৳54,000/i }).click();
    const categoryModal = page.getByTestId('category-expense-ledger-modal');
    await expect(categoryModal).toBeVisible();
    await expect(categoryModal.getByRole('alert')).toBeVisible();
    await expect(categoryModal.getByText(/Failed to load category expenses/i)).toBeVisible();

    await categoryModal.getByRole('button', { name: 'Retry' }).click();
    await expect(categoryModal.getByRole('alert')).toHaveCount(0);
    await expect(categoryModal.locator('table').getByText('Software Making')).toBeVisible();
    await expect(categoryModal.locator('table').getByText('Wi-Fi Routers')).toBeVisible();
  });

  const toggleMatrix = [
    { popup: true, main: true, label: 'Popup ON + Main ON' },
    { popup: true, main: false, label: 'Popup ON + Main OFF' },
    { popup: false, main: true, label: 'Popup OFF + Main ON' },
    { popup: false, main: false, label: 'Popup OFF + Main OFF' },
  ] as const;

  for (const combo of toggleMatrix) {
    test(`desktop toggle matrix (${combo.label}) operates independently`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      await installPublicTransparencyMocks(page, {
        transactionHistory: combo.main,
        popupTransactionHistory: combo.popup,
      });
      await page.goto('/');
      await switchToEnglishIfBangla(page);

      const mainLedgerHeading = page.getByRole('heading', { name: 'Approved Individual Expense Ledger' });
      if (combo.main) {
        await expect(mainLedgerHeading).toBeVisible();
      } else {
        await expect(mainLedgerHeading).toHaveCount(0);
      }

      await page.getByRole('button', { name: /IT & Technology.*৳54,000/i }).click();
      const categoryModal = page.getByTestId('category-expense-ledger-modal');
      await expect(categoryModal).toBeVisible();
      await expect(categoryModal.getByRole('heading', { name: 'IT & Technology' })).toBeVisible();
      await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳54,000');

      if (combo.popup) {
        await expect(categoryModal.locator('table').getByText('Software Making')).toBeVisible();
        await expect(categoryModal.locator('table').getByText('Wi-Fi Routers')).toBeVisible();
      } else {
        await expect(categoryModal.locator('table')).toHaveCount(0);
        await expect(categoryModal.getByText('Individual Transaction Ledger Is Restricted')).toBeVisible();
      }

      await categoryModal.getByRole('button', { name: 'Close popup' }).click();
      await expect(categoryModal).toBeHidden();
    });

    test(`mobile toggle matrix (${combo.label}) operates independently`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await installPublicTransparencyMocks(page, {
        transactionHistory: combo.main,
        popupTransactionHistory: combo.popup,
      });
      await page.goto('/');

      const mainLedgerHeading = page.getByRole('heading', { name: 'অনুমোদিত একক ব্যয় বিবরণী' });
      if (combo.main) {
        await expect(mainLedgerHeading).toBeVisible();
      } else {
        await expect(mainLedgerHeading).toHaveCount(0);
      }

      await page.getByRole('button', { name: /আইটি ও প্রযুক্তি.*৳54,000/i }).click();
      const categoryModal = page.getByTestId('category-expense-ledger-modal');
      await expect(categoryModal).toBeVisible();
      await expect(categoryModal.getByRole('heading', { name: 'আইটি ও প্রযুক্তি' })).toBeVisible();
      await expect(categoryModal.getByTestId('category-modal-total')).toHaveText('৳54,000');

      if (combo.popup) {
        await expect(categoryModal.getByRole('button', { name: /সফটওয়্যার তৈরি/i })).toBeVisible();
        await expect(categoryModal.getByRole('button', { name: /ওয়াই-ফাই রাউটার/i })).toBeVisible();
      } else {
        await expect(categoryModal.getByRole('button', { name: /সফটওয়্যার তৈরি/i })).toHaveCount(0);
        await expect(categoryModal.getByText('একক ব্যয়ের তালিকা প্রশাসক কর্তৃক গোপন রাখা হয়েছে')).toBeVisible();
      }

      await categoryModal.getByRole('button', { name: 'ড্যাশবোর্ডে ফিরুন' }).first().click();
      await expect(categoryModal).toBeHidden();
    });
  }
});
