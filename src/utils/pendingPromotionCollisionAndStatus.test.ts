import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(process.cwd());

describe('PayStation Pending Promotion Collision & Live Status Check Fixes', () => {
  it('Migration 20270607000000 restores registrationId/qrToken collision loops, unique_violation guards, ledger inflow, and manual_venue support', () => {
    const sqlPath = path.join(
      ROOT,
      'supabase/migrations/20270607000000_fix_promote_pending_order_collision_and_ledger.sql'
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_promote_pending_order_to_registration\(/);
    assert.match(sql, /v_order_type\s*=\s*'manual_venue'/);
    assert.match(sql, /WHILE\s+v_reg_id\s+IS\s+NULL[\s\S]*EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+public\.registrations_2027\s+WHERE\s+id\s*=\s*v_reg_id\s*\)/i);
    assert.match(sql, /EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+public\.registrations_2027\s+WHERE\s+upper\(qr_token\)\s*=\s*upper\(v_qr_token\)\s*\)/i);
    assert.match(sql, /public\.generate_unique_participant_qr_token\(\)/);
    assert.match(sql, /public\.generate_unique_guardian_reg_id\(v_year\)/);
    assert.match(sql, /WHEN\s+unique_violation\s+THEN/i);
    assert.match(sql, /INSERT\s+INTO\s+public\.financial_ledger/i);
    assert.match(sql, /is_deleted\s*=\s*FALSE[\s\S]*gateway_status\s*=\s*'successful'[\s\S]*payment_failure_reason\s*=\s*NULL/i);
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.rpc_promote_pending_order_to_registration\(text, text, numeric, text, text\) FROM PUBLIC, anon, authenticated;/
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.rpc_promote_pending_order_to_registration\(text, text, numeric, text, text\) TO service_role;/
    );
  });

  it('verify-payment check-pending-order-status surfaces RPC/gateway promotion errors and supports v2 fallback', () => {
    const edgeSrc = fs.readFileSync(
      path.join(ROOT, 'supabase/functions/verify-payment/index.ts'),
      'utf8'
    );
    const checkSection = edgeSrc.slice(
      edgeSrc.indexOf("if (action === 'check-pending-order-status')"),
      edgeSrc.indexOf("if (action === 'ipn'")
    );

    assert.ok(checkSection.includes('/v2/transaction-status'), 'Should support v2 fallback when trx_id is known');
    assert.ok(checkSection.includes('error: rpcErr'), 'Must destructure rpcErr from rpc_verify_payment');
    assert.ok(checkSection.includes('gateway_paid: true'), 'Must flag gateway_paid when promotion fails');
    assert.ok(checkSection.includes('Promotion blocked:'), 'Must persist promotion failure reason on pending_orders');

    const recSection = edgeSrc.slice(
      edgeSrc.indexOf("if (action === 'reconcile-pending-orders')"),
      edgeSrc.indexOf('// 5. ACTION: verify-payment')
    );
    assert.ok(recSection.includes('Promotion error:'), 'Reconciler must persist RPC error diagnostics');
    assert.ok(recSection.includes('Gateway verification blocked:'), 'Reconciler must persist gateway verification diagnostics');
  });

  it('PendingPaymentsPanel and PendingBookingService handle non-promoted gateway_paid errors cleanly', () => {
    const panelSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/admin/PendingPaymentsPanel.tsx'),
      'utf8'
    );
    const serviceSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/pendingBookingService.ts'),
      'utf8'
    );

    assert.ok(panelSrc.includes('if (checkRes.promoted)'), 'Success banner must require checkRes.promoted');
    assert.ok(serviceSrc.includes('preCheck.gateway_paid'), 'Must block duplicate admin checkout if PayStation already took payment');
  });
});
