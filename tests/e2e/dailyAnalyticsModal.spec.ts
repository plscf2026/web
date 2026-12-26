import { test, expect, type Page } from '@playwright/test';

const ADMIN_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'sagarsaha3371@gmail.com',
  app_metadata: { provider: 'email' },
  user_metadata: { full_name: 'Super Administrator' },
};

const ADMIN_ACCOUNT_ROW = {
  id: 'ADM-SUPER-ROOT-001',
  username: 'sagarsaha3371@gmail.com',
  full_name: 'Super Administrator',
  email: 'sagarsaha3371@gmail.com',
  role: 'super_admin',
  status: 'ACTIVE',
  is_locked: false,
  created_at: '2026-01-01T00:00:00.000Z',
};

function getTodayDhakaStr(): string {
  return new Date(Date.now() + 3600000 * 6).toISOString().split('T')[0];
}

function shiftDate(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().split('T')[0];
}

function dhakaNoonIso(dateStr: string): string {
  // 06:00 UTC == 12:00 Asia/Dhaka
  return `${dateStr}T06:00:00.000Z`;
}

function buildRegistrationsFixture() {
  const today = getTodayDhakaStr();
  const yesterday = shiftDate(today, -1);
  const fourDaysAgo = shiftDate(today, -4);
  const tenDaysAgo = shiftDate(today, -10);
  const twentyDaysAgo = shiftDate(today, -20);
  const fortyDaysAgo = shiftDate(today, -40);

  return [
    {
      id: 'PLSCF-2027-TODAY-1',
      full_name: 'Today Student One',
      mobile_number: '01711110001',
      email: 'today1@example.com',
      category: 'former',
      passing_year: '2018',
      batch_name: 'SSC 2018',
      t_shirt_size: 'L',
      registration_fee: 1500,
      donation_amount: 0,
      total_paid: 1500,
      payment_status: 'paid',
      registration_approval_status: 'approved',
      transaction_id: 'TRX-TODAY-1',
      payment_method: 'bkash',
      registered_at: dhakaNoonIso(today),
      qr_token: 'TDY001',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
    {
      id: 'PLSCF-2027-YEST-1',
      full_name: 'Yesterday Alumni Alpha',
      mobile_number: '01711110002',
      email: 'yest1@example.com',
      category: 'former',
      passing_year: '2003',
      batch_name: 'SSC 2003',
      t_shirt_size: 'XL',
      registration_fee: 1500,
      donation_amount: 500,
      total_paid: 2000,
      payment_status: 'pending',
      registration_approval_status: 'pending',
      transaction_id: 'TRX-YEST-1',
      payment_method: 'nagad',
      registered_at: dhakaNoonIso(yesterday),
      qr_token: 'YST001',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
    {
      id: 'PLSCF-2027-YEST-2',
      full_name: 'Yesterday Student Beta',
      mobile_number: '01711110003',
      email: 'yest2@example.com',
      category: 'current',
      current_class: 'Class 10',
      batch_name: 'Current',
      t_shirt_size: 'M',
      registration_fee: 500,
      donation_amount: 0,
      total_paid: 500,
      payment_status: 'paid',
      registration_approval_status: 'approved',
      transaction_id: 'TRX-YEST-2',
      payment_method: 'bkash',
      registered_at: dhakaNoonIso(yesterday),
      qr_token: 'YST002',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
    {
      id: 'PLSCF-2027-WEEK-1',
      full_name: 'This Week Alumni',
      mobile_number: '01711110004',
      email: 'week1@example.com',
      category: 'former',
      passing_year: '2010',
      batch_name: 'SSC 2010',
      t_shirt_size: 'L',
      registration_fee: 1500,
      donation_amount: 0,
      total_paid: 1500,
      payment_status: 'paid',
      registration_approval_status: 'approved',
      transaction_id: 'TRX-WEEK-1',
      payment_method: 'bkash',
      registered_at: dhakaNoonIso(fourDaysAgo),
      qr_token: 'WEK001',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
    {
      id: 'PLSCF-2027-LASTWEEK-1',
      full_name: 'Last Week Alumni',
      mobile_number: '01711110005',
      email: 'lastweek1@example.com',
      category: 'former',
      passing_year: '2003',
      batch_name: 'SSC 2003',
      t_shirt_size: 'L',
      registration_fee: 1500,
      donation_amount: 0,
      total_paid: 1500,
      payment_status: 'paid',
      registration_approval_status: 'approved',
      transaction_id: 'TRX-LW-1',
      payment_method: 'bkash',
      registered_at: dhakaNoonIso(tenDaysAgo),
      qr_token: 'LWK001',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
    {
      id: 'PLSCF-2027-MONTH-1',
      full_name: 'This Month Alumni',
      mobile_number: '01711110006',
      email: 'month1@example.com',
      category: 'former',
      passing_year: '2012',
      batch_name: 'SSC 2012',
      t_shirt_size: 'M',
      registration_fee: 1500,
      donation_amount: 0,
      total_paid: 1500,
      payment_status: 'paid',
      registration_approval_status: 'approved',
      transaction_id: 'TRX-MON-1',
      payment_method: 'bkash',
      registered_at: dhakaNoonIso(twentyDaysAgo),
      qr_token: 'MON001',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
    {
      id: 'PLSCF-2027-LASTMONTH-1',
      full_name: 'Last Month Alumni',
      mobile_number: '01711110007',
      email: 'lastmonth1@example.com',
      category: 'former',
      passing_year: '1999',
      batch_name: 'SSC 1999',
      t_shirt_size: 'XXL',
      registration_fee: 1500,
      donation_amount: 0,
      total_paid: 1500,
      payment_status: 'paid',
      registration_approval_status: 'approved',
      transaction_id: 'TRX-LM-1',
      payment_method: 'bkash',
      registered_at: dhakaNoonIso(fortyDaysAgo),
      qr_token: 'LMT001',
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    },
  ];
}

async function installMocks(page: Page, regsDb: any[]) {
  await page.routeWebSocket('wss://hnthoszbkhvygoowtvau.supabase.co/**', () => {});
  await page.route('https://api.fontshare.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('https://cdn.fontshare.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' }));

  await page.route('https://hnthoszbkhvygoowtvau.supabase.co/**', async (route) => {
    const req = route.request();
    const url = req.url();

    if (url.includes('/auth/v1/user')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ADMIN_USER) });
    }
    if (url.includes('/auth/v1/token')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-access-token',
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'mock-refresh-token',
          user: ADMIN_USER,
        }),
      });
    }
    if (url.includes('/rest/v1/admin_accounts')) {
      const accept = req.headers()['accept'] || '';
      const body = accept.includes('vnd.pgrst.object') ? JSON.stringify(ADMIN_ACCOUNT_ROW) : JSON.stringify([ADMIN_ACCOUNT_ROW]);
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (url.includes('/rest/v1/registrations_2027')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(regsDb) });
    }
    if (url.includes('/rest/v1/rpc/rpc_admin_update_registration')) {
      const payload = req.postDataJSON() || {};
      const id = String(payload.p_id || '');
      const updates = payload.p_updates || {};
      const idx = regsDb.findIndex((r) => r.id === id);
      if (idx >= 0) {
        regsDb[idx] = { ...regsDb[idx], ...updates };
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ success: true, registration: regsDb[idx] }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Not found' }),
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
    if (url.includes('/rest/v1/rpc/rpc_admin_get_pending_badge_count')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ active_unpaid_count: 0 }) });
    }
    if (url.includes('/rest/v1/rpc/rpc_get_supabase_usage_telemetry')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          capturedAt: new Date().toISOString(),
          databaseName: 'postgres',
          postgresVersion: '17',
          monitorConfig: { activePlan: 'free', warningThresholdPercent: 70, criticalThresholdPercent: 85, autoRefreshSeconds: 30 },
          database: { sizeBytes: 100000, maxFreeBytes: 500000000, maxProBytes: 8000000000, tableCount: 20, topTables: [] },
          storage: { totalBytes: 100000, fileCount: 1, largestFileBytes: 1000, maxFreeBytes: 1000000000, maxProBytes: 100000000000, maxFreeUploadBytes: 50000000, maxProUploadBytes: 5000000000, buckets: [] },
          auth: { totalUsers: 2, mau30d: 2, active24h: 1, adminAccountsCount: 1, activeAdminAccountsCount: 1, staffAccountsCount: 0, activeStaffAccountsCount: 0 },
          connections: { totalConnections: 2, activeQueries: 1, idleConnections: 1, maxConnections: 60 },
          activity: { registrationsTotal: regsDb.length, registrations24h: 1, donationsTotal: 0, donations24h: 0, pendingOrdersTotal: 0, pendingOrders24h: 0, ipnLogsTotal: 0, ipnLogs24h: 0, ipnLogs30d: 0, currentStudentIdsTotal: 10, auditLogsTotal: 0, auditLogs30d: 0, lastActivityAt: new Date().toISOString(), idleDays: 0 },
        }),
      });
    }
    if (url.includes('/functions/v1/verify-payment')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ checked: 0, promoted: 0 }) });
    }
    const accept = req.headers()['accept'] || '';
    if (accept.includes('vnd.pgrst.object')) {
      return route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
}

async function seedAdminSession(page: Page) {
  await page.addInitScript(({ user }) => {
    window.localStorage.setItem('plscf_client_clean_v2027_02', 'true');
    window.localStorage.setItem('plscf_lang', 'en');
    window.sessionStorage.setItem(
      'plscf_supabase_auth',
      JSON.stringify({
        access_token: 'mock-access-token',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'mock-refresh-token',
        user,
      })
    );
    window.sessionStorage.setItem('plscf_admin_portal_role', 'super_admin');
  }, { user: ADMIN_USER });
}

test.describe('Interactive Daily Analytics Dashboard & Modal Management', () => {
  test('desktop: clicking cards opens exact matching registrations, supports all date presets, edits status, and syncs immediately', async ({ page }) => {
    const regsDb = buildRegistrationsFixture();
    await page.setViewportSize({ width: 1280, height: 800 });
    await installMocks(page, regsDb);
    await seedAdminSession(page);

    await page.goto('/admin/super_admin');

    // Open Daily Analytics tab
    await page.getByRole('button', { name: /Daily Analytics/i }).click();
    await expect(page.getByTestId('daily-card-yesterday')).toBeVisible();

    // Verify Yesterday's card shows 2 and clicking it opens both yesterday records
    await expect(page.getByTestId('daily-card-yesterday')).toContainText('2');
    await page.getByTestId('daily-card-yesterday').click();

    const modal = page.getByTestId('daily-analytics-registrations-modal');
    const desktopTable = modal.locator('table');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('modal-matching-count')).toHaveText('2');
    await expect(desktopTable.getByText('Yesterday Alumni Alpha')).toBeVisible();
    await expect(desktopTable.getByText('Yesterday Student Beta')).toBeVisible();
    await expect(desktopTable.getByText('Today Student One')).toHaveCount(0);

    // Switch through date presets inside modal
    await modal.getByRole('button', { name: 'Last Week', exact: true }).click();
    await expect(modal.getByTestId('modal-matching-count')).toHaveText('1');
    await expect(desktopTable.getByText('Last Week Alumni')).toBeVisible();

    await modal.getByRole('button', { name: 'Last Month', exact: true }).click();
    await expect(modal.getByTestId('modal-matching-count')).toHaveText('1');
    await expect(desktopTable.getByText('Last Month Alumni')).toBeVisible();

    // Custom Date Range covering Today + Yesterday
    const today = getTodayDhakaStr();
    const yesterday = shiftDate(today, -1);
    await modal.getByRole('button', { name: 'Custom Range', exact: true }).click();
    await modal.locator('#analytics-modal-from-date').fill(yesterday);
    await modal.locator('#analytics-modal-to-date').fill(today);
    await expect(modal.getByTestId('modal-matching-count')).toHaveText('3');
    await expect(desktopTable.getByText('Today Student One')).toBeVisible();

    // Search & View complete registration details
    await modal.getByPlaceholder(/Search name, ID/i).fill('Alpha');
    await expect(modal.getByTestId('modal-matching-count')).toHaveText('1');
    await modal.getByRole('button', { name: 'View' }).first().click();

    const detailModal = page.getByTestId('daily-analytics-detail-modal');
    await expect(detailModal).toBeVisible();
    await expect(detailModal.getByText('PLSCF-2027-YEST-1')).toBeVisible();
    await expect(detailModal.getByText('TRX-YEST-1')).toBeVisible();
    await detailModal.getByRole('button', { name: 'Back to List' }).click();
    await expect(detailModal).toBeHidden();

    // Inline Payment Status change from pending -> paid syncs immediately
    await modal.getByLabel('Payment status for Yesterday Alumni Alpha', { exact: true }).selectOption('paid');
    await expect(modal.getByText(/Updated Payment Status for Yesterday Alumni Alpha/i)).toBeVisible();

    // Close modal and check Daily Payment Analytics Yesterday count updated from 1 -> 2 without refresh
    await modal.getByRole('button', { name: 'Close analytics modal' }).click();
    await expect(modal).toBeHidden();
    await page.getByRole('button', { name: /Daily Payment Analytics/i }).click();
    await expect(page.getByTestId('payment-card-yesterday')).toContainText('2');
  });

  test('mobile (390x844): clicking Today card opens responsive card list, supports status update & editing', async ({ page }) => {
    const regsDb = buildRegistrationsFixture();
    await page.setViewportSize({ width: 390, height: 844 });
    await installMocks(page, regsDb);
    await seedAdminSession(page);

    await page.goto('/admin/super_admin');

    // Open mobile drawer and switch to Daily Analytics
    await page.getByRole('button', { name: /All Modules/i }).click();
    await page.getByRole('button', { name: /Daily Analytics/i }).click();

    await expect(page.getByTestId('daily-card-today')).toBeVisible();
    await page.getByTestId('daily-card-today').click();

    const modal = page.getByTestId('daily-analytics-registrations-modal');
    const mobileCards = modal.locator('.md\\:hidden');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('modal-matching-count')).toHaveText('1');
    await expect(mobileCards.getByText('Today Student One')).toBeVisible();

    // Open Edit modal directly from popup mobile card and update full name
    await mobileCards.getByRole('button', { name: 'Edit' }).first().click();
    const nameInput = page.locator('input[value="Today Student One"]');
    await expect(nameInput).toBeVisible();
    await nameInput.fill('Today Student Updated');
    await page.getByRole('button', { name: /Save Changes/i }).click();

    await expect(mobileCards.getByText('Today Student Updated')).toBeVisible();
  });
});
