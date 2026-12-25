import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { noStoreSupabaseFetch, SupabaseService } from '../services/supabase';

const ROOT = process.cwd();

describe('Super Admin Dashboard Refresh & Anti-Cache Regression Suite', () => {
  it('1. noStoreSupabaseFetch enforces cache: no-store and no-cache headers on all Supabase calls', async () => {
    const originalFetch = globalThis.fetch;
    const capturedCalls: Array<{ url: string; cache?: RequestCache; cacheControl?: string | null; pragma?: string | null }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedCalls.push({
        url: String(input),
        cache: init?.cache,
        cacheControl: headers.get('Cache-Control'),
        pragma: headers.get('Pragma'),
      });
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await noStoreSupabaseFetch('https://hnthoszbkhvygoowtvau.supabase.co/rest/v1/registrations_2027?select=id', {
        method: 'GET',
        headers: { apikey: 'test-key' },
      });
      await noStoreSupabaseFetch('https://hnthoszbkhvygoowtvau.supabase.co/functions/v1/verify-payment', {
        method: 'POST',
        headers: { apikey: 'test-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'initiate-payment' }),
      });

      assert.equal(capturedCalls.length, 2);
      assert.equal(capturedCalls[0].cache, 'no-store');
      assert.equal(capturedCalls[0].cacheControl, 'no-cache, no-store, must-revalidate');
      assert.equal(capturedCalls[0].pragma, 'no-cache');

      assert.equal(capturedCalls[1].cache, 'no-store');
      assert.equal(capturedCalls[1].cacheControl, null, 'Edge Function requests must not inject non-CORS Cache-Control header');
      assert.equal(capturedCalls[1].pragma, null, 'Edge Function requests must not inject non-CORS Pragma header');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('2. fetchRegistrations with forceRefresh=true bypasses an unforced in-flight request and ignores stale slower responses', async () => {
    const originalFetch = globalThis.fetch;
    let callCount = 0;

    let resolveSlowUnforced!: (res: Response) => void;
    const slowUnforcedPromise = new Promise<Response>((resolve) => {
      resolveSlowUnforced = resolve;
    });

    const staleRows = [
      {
        id: 'PLSCF-2027-F1001',
        full_name: 'Old Snapshot Student',
        category: 'former',
        payment_status: 'paid',
        registration_fee: 1500,
        donation_amount: 0,
        total_paid: 1500,
        t_shirt_size: 'L',
        year: 2027,
        registered_at: '2026-12-18T05:34:26.000Z',
      },
    ];

    const freshRows = [
      ...staleRows,
      {
        id: 'PLSCF-2027-F1002',
        full_name: 'New Live Student',
        category: 'current',
        payment_status: 'paid',
        registration_fee: 500,
        donation_amount: 500,
        total_paid: 1000,
        t_shirt_size: 'M',
        year: 2027,
        registered_at: '2026-12-25T07:11:49.000Z',
      },
    ];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.includes('/rest/v1/registrations_2027')) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      callCount += 1;
      assert.equal(init?.cache, 'no-store');
      if (callCount === 1) {
        return slowUnforcedPromise;
      }
      return new Response(JSON.stringify(freshRows), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      SupabaseService.clearRegistrationCache(2027);

      // Start unforced background sync (like App.tsx startup)
      const unforcedPromise = SupabaseService.fetchRegistrations(2027);
      // Immediately trigger forced AdminDashboard refresh
      const forcedRes = await SupabaseService.fetchRegistrations(2027, { forceRefresh: true });

      assert.equal(callCount, 2, 'Forced refresh must issue a new network request rather than reusing unforced in-flight promise');
      assert.equal(forcedRes.error, undefined);
      assert.equal(forcedRes.data.length, 2);

      // Now resolve the slower unforced fetch with older data — must NOT overwrite cache
      resolveSlowUnforced(
        new Response(JSON.stringify(staleRows), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
      await unforcedPromise;

      const cachedRead = await SupabaseService.fetchRegistrations(2027);
      assert.equal(cachedRead.data.length, 2, 'Stale slower response must never overwrite newer cached registrations');
      assert.equal(cachedRead.data[1].id, 'PLSCF-2027-F1002');
    } finally {
      SupabaseService.clearRegistrationCache(2027);
      globalThis.fetch = originalFetch;
    }
  });

  it('3. fetchDonations with forceRefresh=true bypasses cache and propagates API errors without fabricating empty success', async () => {
    const originalFetch = globalThis.fetch;
    let shouldFail = false;

    globalThis.fetch = (async () => {
      if (shouldFail) {
        return new Response(JSON.stringify({ message: 'JWT expired' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify([
          { id: 'DON-1', donor_name: 'Patron 1', amount: 5000, payment_status: 'paid', year: 2027 },
          { id: 'DON-2', donor_name: 'Patron 2', amount: 1500, payment_status: 'paid', year: 2027 },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      SupabaseService.clearRegistrationCache(2027);
      const okRes = await SupabaseService.fetchDonations(2027, { forceRefresh: true });
      assert.equal(okRes.error, undefined);
      assert.equal(okRes.data.length, 2);

      shouldFail = true;
      const errRes = await SupabaseService.fetchDonations(2027, { forceRefresh: true });
      assert.ok(errRes.error, 'API failure must report an explicit error');
    } finally {
      SupabaseService.clearRegistrationCache(2027);
      globalThis.fetch = originalFetch;
    }
  });

  it('4. AdminDashboard & MasterEventOverview enforce safe Refresh lifecycle, concurrency guard, and error surface', () => {
    const dashboardSrc = fs.readFileSync(path.join(ROOT, 'src/components/AdminDashboard.tsx'), 'utf8');
    const overviewSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/MasterEventOverview.tsx'), 'utf8');
    const eventStoreSrc = fs.readFileSync(path.join(ROOT, 'src/services/eventStore.ts'), 'utf8');

    // Concurrency & loading guards on Refresh button
    assert.ok(dashboardSrc.includes('isRefreshingDashboardRef.current'));
    assert.ok(dashboardSrc.includes('disabled={isRefreshingDashboard}'));
    assert.ok(dashboardSrc.includes('aria-busy={isRefreshingDashboard}'));
    assert.ok(dashboardSrc.includes('dashboardRefreshError'));

    // Refresh awaits all core fetches (registrations, donations, distributions, finance, governance)
    assert.ok(dashboardSrc.includes('fetchSupabaseRegistrationsForYear(selectedYear, true)'));
    assert.ok(dashboardSrc.includes('fetchSupabaseDonationsForYear(selectedYear, true)'));
    assert.ok(dashboardSrc.includes('EventStore.syncDistributionsWithSupabase()'));
    assert.ok(dashboardSrc.includes('EventStore.syncFinanceWithSupabase()'));
    assert.ok(dashboardSrc.includes('GovernanceSettingsService.fetchFromSupabase()'));

    // Sequence guards prevent out-of-order overwrites; errors do not wipe registrations
    assert.ok(dashboardSrc.includes('latestRegistrationSyncSeqRef.current'));
    assert.ok(dashboardSrc.includes('latestDonationSyncSeqRef.current'));
    assert.ok(dashboardSrc.includes('if (res.error) {'));

    // MasterEventOverview responds to refreshTrigger
    assert.ok(overviewSrc.includes('refreshTrigger?: number'));
    assert.ok(dashboardSrc.includes('refreshTrigger={overviewRefreshTrigger}'));

    // EventStore reports sync errors cleanly
    assert.ok(eventStoreSrc.includes('Promise<{ success: boolean; error?: string }>'));
  });
});
