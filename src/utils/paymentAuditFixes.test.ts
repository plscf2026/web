import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  detectAppleWebKitEnvironment,
  getAppleCheckoutNoticeCopy,
} from './appleBrowserNotice.js';

const ROOT = path.resolve(process.cwd());

describe('PayStation Recovery & Admin Pending Timeout Fixes', () => {
  it('SQL migration 20270516000000 optimizes rpc_admin_list_pending_bookings and adds lightweight badge RPC', () => {
    const sqlPath = path.join(
      ROOT,
      'supabase/migrations/20270516000000_fix_pending_bookings_timeout_and_status.sql'
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_pending_orders_reconcile_queue/);
    assert.match(sql, /paid_regs AS MATERIALIZED/);
    assert.match(sql, /effective_outcome/);
    assert.match(sql, /failed_or_cancelled_count/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_admin_get_pending_badge_count\(/);
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.rpc_admin_get_pending_badge_count\(integer\) FROM PUBLIC, anon;/
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.rpc_admin_get_pending_badge_count\(integer\) TO authenticated, service_role;/
    );
  });

  it('verify-payment Edge Function preserves terminal failures and exposes non-PII check-recovery-status', () => {
    const edgePath = path.join(ROOT, 'supabase/functions/verify-payment/index.ts');
    const src = fs.readFileSync(edgePath, 'utf8');

    assert.ok(src.includes("if (action === 'check-recovery-status')"));
    assert.ok(src.includes('is_superseded_by_later_paid'));
    assert.ok(src.includes('preserved_terminal_status: true'));
    assert.ok(src.includes("statusJson.message !== 'Transaction found'"));
    assert.ok(src.includes("order('last_gateway_check_at', { ascending: true, nullsFirst: true })"));
  });

  it('PaymentModal and PaymentRecoveryBanner handle failed/cancelled returns accurately without infinite processing state', () => {
    const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/PaymentModal.tsx'), 'utf8');
    const bannerSrc = fs.readFileSync(path.join(ROOT, 'src/components/PaymentRecoveryBanner.tsx'), 'utf8');

    assert.ok(modalSrc.includes('handleTerminalGatewayFailure'));
    assert.ok(modalSrc.includes('pollingTimedOut'));
    assert.ok(modalSrc.includes('PayStationService.checkRecoveryStatus'));
    assert.ok(modalSrc.includes('PayStationService.clearPendingSession()'));

    assert.ok(bannerSrc.includes('PayStationService.checkRecoveryStatus'));
    assert.ok(bannerSrc.includes('isTerminalFailure'));
    assert.ok(bannerSrc.includes('rec.is_paid || rec.is_superseded_by_later_paid'));
  });

  it('AdminDashboard, PendingPaymentsPanel, and PendingBookingService separate failed fetches from zero counts and debounce realtime', () => {
    const serviceSrc = fs.readFileSync(path.join(ROOT, 'src/services/pendingBookingService.ts'), 'utf8');
    const dashboardSrc = fs.readFileSync(path.join(ROOT, 'src/components/AdminDashboard.tsx'), 'utf8');
    const panelSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/PendingPaymentsPanel.tsx'), 'utf8');

    assert.ok(serviceSrc.includes('static async getActivePendingCountState'));
    assert.ok(serviceSrc.includes("rpc('rpc_admin_get_pending_badge_count'"));

    assert.ok(dashboardSrc.includes('PendingBookingService.getActivePendingCountState'));
    assert.ok(dashboardSrc.includes('pendingCountError'));
    assert.ok(dashboardSrc.includes('Pending Payments (!)'));
    assert.ok(dashboardSrc.includes('handlePendingCountsUpdated'));
    assert.ok(dashboardSrc.includes('schedulePendingCountRefresh(1500)'));

    assert.ok(panelSrc.includes('onCountsUpdatedRef'));
    assert.ok(panelSrc.includes('scheduleReload(1500)'));
    assert.ok(panelSrc.includes('errorMsg && items.length === 0'));
    assert.ok(panelSrc.includes('Unable to load pending registrations from Supabase.'));
  });

  it('detects Apple Safari / iOS WebKit accurately without false positives on Chrome or Android', () => {
    const iphoneSafari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const iphoneChrome =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1';
    const ipadDesktopMode =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    const macSafari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
    const macChrome =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    const androidChrome =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

    assert.equal(detectAppleWebKitEnvironment(iphoneSafari, 5), 'ios');
    assert.equal(detectAppleWebKitEnvironment(iphoneChrome, 5), 'ios');
    assert.equal(detectAppleWebKitEnvironment(ipadDesktopMode, 5), 'ios');
    assert.equal(detectAppleWebKitEnvironment(macSafari, 0), 'mac_safari');
    assert.equal(detectAppleWebKitEnvironment(macChrome, 0), null);
    assert.equal(detectAppleWebKitEnvironment(androidChrome, 5), null);

    const iosEn = getAppleCheckoutNoticeCopy('ios', 'en', 'failure');
    const macBn = getAppleCheckoutNoticeCopy('mac_safari', 'bn', 'tip');
    assert.ok(iosEn && iosEn.body.includes('Prevent Cross-Site Tracking'));
    assert.ok(macBn && macBn.body.includes('Google Chrome'));
    assert.equal(getAppleCheckoutNoticeCopy(null, 'en', 'failure'), null);
  });
});
