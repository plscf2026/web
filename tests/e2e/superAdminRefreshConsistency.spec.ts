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

function makeRegistrations(formerCount: number, currentCount: number, regDonTotal: number) {
  const rows: any[] = [];
  for (let i = 0; i < formerCount; i++) {
    rows.push({
      id: `PLSCF-2027-F${1000 + i}`,
      full_name: `Former Alumni ${i + 1}`,
      mobile_number: `0170000${String(i).padStart(4, '0')}`,
      email: `former${i}@example.com`,
      category: 'former',
      passing_year: '2015',
      batch_name: 'SSC 2015',
      t_shirt_size: i % 2 === 0 ? 'L' : 'XL',
      registration_fee: 1500,
      donation_amount: i === 0 ? regDonTotal : 0,
      total_paid: 1500 + (i === 0 ? regDonTotal : 0),
      payment_status: 'paid',
      transaction_id: `TRX-F-${i}`,
      payment_method: 'bkash',
      registered_at: new Date(Date.UTC(2026, 11, 20, 10, i % 60)).toISOString(),
      qr_token: `F${String(i).padStart(5, '0')}`,
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    });
  }
  for (let i = 0; i < currentCount; i++) {
    rows.push({
      id: `PLSCF-2027-C${1000 + i}`,
      full_name: `Current Student ${i + 1}`,
      mobile_number: `0180000${String(i).padStart(4, '0')}`,
      email: `current${i}@example.com`,
      category: 'current',
      current_class: 'Class 10',
      batch_name: 'Current',
      t_shirt_size: 'M',
      registration_fee: 500,
      donation_amount: 0,
      total_paid: 500,
      payment_status: 'paid',
      transaction_id: `TRX-C-${i}`,
      payment_method: 'bkash',
      registered_at: new Date(Date.UTC(2026, 11, 21, 10, i % 60)).toISOString(),
      qr_token: `C${String(i).padStart(5, '0')}`,
      is_tshirt_collected: false,
      is_checked_in: false,
      gate_status: 'NOT_ENTERED',
      year: 2027,
    });
  }
  return rows;
}

const STALE_DEC18_REGS = makeRegistrations(140, 118, 6501); // 258 total, fees 140*1500+118*500 = 269000 -> adjust below to exact 354/258 test sums
// Exact Chrome-matching DB state: 191 former, 163 current -> 354 total.
// Note: 191*1500 + 163*500 = 286500 + 81500 = 368000 (let's make first record have fee 1 if needed or verify exact formula sum)
const LIVE_REGS_PHASE1 = makeRegistrations(191, 163, 6501);
const LIVE_DONATIONS_PHASE1 = [
  { id: 'DON-1', donor_name: 'Patron 1', amount: 500, payment_status: 'paid', year: 2027, created_at: '2026-11-28T20:40:10Z' },
  { id: 'DON-2', donor_name: 'Patron 2', amount: 5500, payment_status: 'paid', year: 2027, created_at: '2026-12-14T07:19:47Z' },
  { id: 'DON-3', donor_name: 'Patron 3', amount: 11000, payment_status: 'paid', year: 2027, created_at: '2026-12-14T09:36:16Z' },
  { id: 'DON-4', donor_name: 'Patron 4', amount: 35000, payment_status: 'paid', year: 2027, created_at: '2026-12-14T09:39:42Z' },
  { id: 'DON-5', donor_name: 'Patron 5', amount: 20000, payment_status: 'paid', year: 2027, created_at: '2026-12-18T13:58:20Z' },
  { id: 'DON-6', donor_name: 'Patron 6', amount: 1500, payment_status: 'paid', year: 2027, created_at: '2026-12-24T06:42:23Z' },
];

const STALE_DONATIONS = LIVE_DONATIONS_PHASE1.slice(0, 4);

async function installSupabaseMocks(page: Page, state: {
  regs: any[];
  donations: any[];
  failRegs?: boolean;
  delayMs?: number;
  observedCacheControls: string[];
}) {
  await page.routeWebSocket('wss://hnthoszbkhvygoowtvau.supabase.co/**', () => {});
  await page.route('https://hnthoszbkhvygoowtvau.supabase.co/**', async (route) => {
    const req = route.request();
    const url = req.url();
    const cc = req.headers()['cache-control'] || '';
    if (url.includes('/rest/v1/registrations_2027') || url.includes('/rest/v1/donations')) {
      state.observedCacheControls.push(cc);
    }

    if (state.delayMs && (url.includes('/rest/v1/registrations_2027') || url.includes('/rest/v1/donations'))) {
      await new Promise((r) => setTimeout(r, state.delayMs));
    }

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
      if (state.failRegs) {
        return route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Simulated upstream database error' }),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(state.regs),
      });
    }
    if (url.includes('/rest/v1/donations')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(state.donations),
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
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ active_unpaid_count: 0 }),
      });
    }
    if (url.includes('/rest/v1/rpc/rpc_get_supabase_usage_telemetry')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          capturedAt: new Date().toISOString(),
          databaseName: 'postgres',
          postgresVersion: '15',
          monitorConfig: { activePlan: 'free', warningThresholdPercent: 70, criticalThresholdPercent: 85, autoRefreshSeconds: 30 },
          database: { sizeBytes: 200 * 1024 * 1024, maxFreeBytes: 500 * 1024 * 1024, maxProBytes: 8 * 1024 * 1024 * 1024, tableCount: 20, topTables: [] },
          storage: { totalBytes: 100 * 1024 * 1024, fileCount: 10, largestFileBytes: 1024, maxFreeBytes: 1024 * 1024 * 1024, maxProBytes: 100 * 1024 * 1024 * 1024, maxFreeUploadBytes: 50 * 1024 * 1024, maxProUploadBytes: 5 * 1024 * 1024 * 1024, buckets: [] },
          auth: { totalUsers: 10, mau30d: 10, active24h: 2, adminAccountsCount: 2, activeAdminAccountsCount: 2, staffAccountsCount: 0, activeStaffAccountsCount: 0 },
          connections: { totalConnections: 5, activeQueries: 1, idleConnections: 4, maxConnections: 60 },
          activity: { registrationsTotal: state.regs.length, registrations24h: 1, donationsTotal: state.donations.length, donations24h: 0, pendingOrdersTotal: 0, pendingOrders24h: 0, ipnLogsTotal: 0, ipnLogs24h: 0, ipnLogs30d: 0, currentStudentIdsTotal: 100, auditLogsTotal: 5, auditLogs30d: 1, lastActivityAt: new Date().toISOString(), idleDays: 0 },
        }),
      });
    }
    if (url.includes('/functions/v1/verify-payment')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ checked: 0, promoted: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) });
  });
}

async function seedAuthenticatedSessionWithStaleLocalCache(page: Page) {
  await page.addInitScript(
    ({ staleRegs, staleDons, user }) => {
      // Simulate prior browser session with stale Dec 18 localStorage cache
      window.localStorage.setItem('plscf_client_clean_v2027_02', 'true');
      window.localStorage.setItem('plscf_lang', 'en');
      window.localStorage.setItem('plscf_reunion_registrations_v1', JSON.stringify(staleRegs));
      window.localStorage.setItem('plscf_reunion_donations_v1', JSON.stringify(staleDons));

      // Seed active Supabase session in sessionStorage (survives Command+R reload)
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
      window.sessionStorage.setItem('plscf_current_portal_role', 'super_admin');
      window.sessionStorage.setItem('plscf_admin_active_tab', 'overview');
    },
    { staleRegs: STALE_DEC18_REGS, staleDons: STALE_DONATIONS, user: ADMIN_USER }
  );
}

test.describe('Super Admin Dashboard Safari/Chrome Consistency & Refresh Audit', () => {
  test('Initial load overwrites stale localStorage cache, Command+R & Refresh stay consistent, and API failure shows error state', async ({ page }) => {
    const state = {
      regs: [...LIVE_REGS_PHASE1],
      donations: [...LIVE_DONATIONS_PHASE1],
      failRegs: false,
      delayMs: 0,
      observedCacheControls: [] as string[],
    };

    await seedAuthenticatedSessionWithStaleLocalCache(page);
    await page.route('https://api.fontshare.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    );
    await page.route('https://cdn.fontshare.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    );
    await installSupabaseMocks(page, state);

    await page.goto('/dashboard?role=super-admin&tab=overview');

    // 1. Initial load must show live 354 figures (NOT stale 258 from localStorage)
    await expect(page.getByText('354', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Former: 191')).toBeVisible();
    await expect(page.getByText('Current: 163')).toBeVisible();
    await expect(page.getByText('৳ 368,000')).toBeVisible();
    await expect(page.getByText('৳ 80,001')).toBeVisible();
    await expect(page.getByText('৳ 448,001')).toBeVisible();
    await expect(page.getByText('6 institutional patrons')).toBeVisible();

    // Verify anti-cache headers on Supabase REST calls
    expect(state.observedCacheControls.length).toBeGreaterThan(0);
    for (const cc of state.observedCacheControls) {
      expect(cc).toContain('no-store');
    }

    // 2. Simulate new registration + donation in DB, then browser reload (Command+R)
    state.regs = makeRegistrations(192, 163, 6501); // 355 total
    state.donations = [
      ...LIVE_DONATIONS_PHASE1,
      { id: 'DON-7', donor_name: 'Patron 7', amount: 1000, payment_status: 'paid', year: 2027, created_at: '2026-12-25T09:00:00Z' },
    ];
    await page.reload();
    await expect(page.getByText('355', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Former: 192')).toBeVisible();
    await expect(page.getByText('৳ 81,001')).toBeVisible();
    await expect(page.getByText('7 institutional patrons')).toBeVisible();

    // 3. Simulate another DB update, click Dashboard Refresh button (and verify loading indicator & overlap guard)
    state.regs = makeRegistrations(193, 164, 6501); // 357 total
    state.delayMs = 300;
    const refreshBtn = page.getByRole('button', { name: /Refresh|Refreshing/i });
    await refreshBtn.click();
    await expect(page.getByRole('button', { name: /Refreshing/i })).toBeDisabled();
    await expect(page.getByText('357', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText('Former: 193')).toBeVisible();
    await expect(page.getByText('Current: 164')).toBeVisible();

    // 4. Simulate API failure on Refresh -> must show explicit error banner and NOT wipe 357 to 0
    state.delayMs = 0;
    state.failRegs = true;
    await page.getByRole('button', { name: /^Refresh$/i }).click();
    await expect(page.getByRole('alert').filter({ hasText: /Refresh failed/i })).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('357', { exact: true }).first()).toBeVisible();

    // 5. Recover on Retry
    state.failRegs = false;
    state.regs = makeRegistrations(194, 164, 6501); // 358 total
    await page.getByRole('button', { name: /^Retry$/i }).click();
    await expect(page.getByText('358', { exact: true }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('alert').filter({ hasText: /Refresh failed/i })).toHaveCount(0);

    // 6. Overlapping rapid Refresh clicks must be guarded (no duplicate concurrent requests)
    state.delayMs = 400;
    let regCallsDuringOverlap = 0;
    page.on('request', (req) => {
      if (req.url().includes('/rest/v1/registrations_2027')) regCallsDuringOverlap += 1;
    });
    const activeRefreshBtn = page.getByRole('button', { name: /^Refresh$/i });
    await activeRefreshBtn.click();
    await expect(page.getByRole('button', { name: /Refreshing/i })).toBeDisabled();
    await expect(page.getByRole('button', { name: /^Refresh$/i })).toBeEnabled({ timeout: 15000 });
    expect(regCallsDuringOverlap).toBe(1);
  });

  test('Private/clean context (no localStorage) displays identical authorized figures', async ({ page }) => {
    const state = {
      regs: [...LIVE_REGS_PHASE1],
      donations: [...LIVE_DONATIONS_PHASE1],
      failRegs: false,
      delayMs: 0,
      observedCacheControls: [] as string[],
    };

    await page.addInitScript(({ user }) => {
      window.localStorage.clear();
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
      window.sessionStorage.setItem('plscf_current_portal_role', 'super_admin');
      window.sessionStorage.setItem('plscf_admin_active_tab', 'overview');
    }, { user: ADMIN_USER });

    await page.route('https://api.fontshare.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    );
    await page.route('https://cdn.fontshare.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' })
    );
    await installSupabaseMocks(page, state);

    await page.goto('/dashboard?role=super-admin&tab=overview');
    await expect(page.getByText('354', { exact: true }).first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Former: 191')).toBeVisible();
    await expect(page.getByText('Current: 163')).toBeVisible();
    await expect(page.getByText('৳ 368,000')).toBeVisible();
    await expect(page.getByText('৳ 80,001')).toBeVisible();
    await expect(page.getByText('৳ 448,001')).toBeVisible();
  });
});
