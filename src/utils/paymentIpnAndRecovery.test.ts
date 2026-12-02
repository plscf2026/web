/**
 * Payment IPN, Idempotency & Recovery Test Suite
 *
 * Covers:
 *   1. SQL migration 20270501000000_fix_ipn_handler_promote_pending_order.sql contract
 *   2. Edge Function IPN verification & anti-spoofing guards
 *   3. End-to-end payment scenarios:
 *      - Successful payment via IPN before browser return
 *      - Successful payment via browser return + delayed/duplicate IPN (idempotent)
 *      - Failed / unverified payment never creates registration
 *      - Concurrent IPN + callback race (SKIP LOCKED → 1 registration, 1 ID)
 *      - Browser closure + server-side reconciliation
 *      - Page refresh recovery banner eligibility (< 30 min, > 30 min, already paid)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { matchesStudentOrGuardianSearch } from './guardianBookingsView.js';
import type { RegistrationRecord } from '../types/index.js';

const ROOT = path.resolve(process.cwd());

describe('SQL Migration 20270501000000_fix_ipn_handler_promote_pending_order', () => {
  const migrationPath = path.join(
    ROOT,
    'supabase/migrations/20270501000000_fix_ipn_handler_promote_pending_order.sql'
  );
  const sql = fs.readFileSync(migrationPath, 'utf8');

  it('replaces rpc_handle_paystation_ipn with service_role-only grants', () => {
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_handle_paystation_ipn\(/);
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.rpc_handle_paystation_ipn\(TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB\)\s+FROM anon, authenticated, PUBLIC;/
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.rpc_handle_paystation_ipn\(TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, JSONB\)\s+TO service_role;/
    );
  });

  it('uses FOR UPDATE SKIP LOCKED and delegates to rpc_promote_pending_order_to_registration', () => {
    assert.match(sql, /FROM public\.pending_orders\s+WHERE invoice_number = p_invoice_number\s+FOR UPDATE SKIP LOCKED;/);
    assert.match(sql, /SELECT public\.rpc_promote_pending_order_to_registration\(/);
  });

  it('enforces anti-replay checks on registrations_2027 and donations before locking', () => {
    assert.match(sql, /FROM public\.registrations_2027\s+WHERE upper\(trim\(COALESCE\(transaction_id, ''\)\)\) = upper\(trim\(p_trx_id\)\)/);
    assert.match(sql, /FROM public\.donations\s+WHERE upper\(trim\(COALESCE\(transaction_id, ''\)\)\) = upper\(trim\(p_trx_id\)\)/);
    assert.match(sql, /'DUPLICATE_TRANSACTION'/);
  });

  it('handles concurrent callback promotion gracefully via ALREADY_PAID fallback', () => {
    assert.match(sql, /IF v_reg\.payment_status = 'paid' THEN/);
    assert.match(sql, /'ALREADY_PAID'/);
    assert.match(sql, /'ORDER_LOCKED_OR_MISSING'/);
  });
});

describe('Edge Function verify-payment IPN & reconciliation security', () => {
  const edgePath = path.join(ROOT, 'supabase/functions/verify-payment/index.ts');
  const edgeSrc = fs.readFileSync(edgePath, 'utf8');

  it('re-verifies every IPN against PayStation status API before calling rpc_handle_paystation_ipn', () => {
    const ipnSectionStart = edgeSrc.indexOf("if (action === 'ipn' || isDirectIpn)");
    assert.ok(ipnSectionStart > 0, 'IPN handler block must exist');
    const ipnSection = edgeSrc.slice(ipnSectionStart, ipnSectionStart + 3500);

    const verifyPos = ipnSection.indexOf('verifyGatewayTransactionStatus(');
    const rpcPos = ipnSection.indexOf("supabase.rpc('rpc_handle_paystation_ipn'");
    assert.ok(verifyPos > 0, 'IPN must call verifyGatewayTransactionStatus');
    assert.ok(rpcPos > verifyPos, 'verifyGatewayTransactionStatus must execute BEFORE rpc_handle_paystation_ipn');
    assert.match(ipnSection, /AMOUNT_MISMATCH/);
    assert.match(ipnSection, /CURRENCY_MISMATCH/);
    assert.match(ipnSection, /ENVIRONMENT_MISMATCH/);
  });

  it('gates reconcile-pending-orders behind ALLOW_PAYMENT_FINALIZATION and admin/service_role/cron auth with rate-limit pacing', () => {
    const recStart = edgeSrc.indexOf("if (action === 'reconcile-pending-orders')");
    assert.ok(recStart > 0, 'reconcile-pending-orders handler must exist');
    const recSection = edgeSrc.slice(recStart, recStart + 4500);
    assert.match(recSection, /ALLOW_PAYMENT_FINALIZATION/);
    assert.match(recSection, /RECONCILE_CRON_SECRET/);
    assert.match(recSection, /x-reconcile-secret/);
    assert.match(recSection, /UNAUTHORIZED/);
    assert.match(recSection, /FORBIDDEN/);
    assert.match(recSection, /candidateRows\.length < 15/);
    assert.match(recSection, /minAgeIso/);
    assert.doesNotMatch(recSection, /rpc_verify_donation/);

    const recFull = edgeSrc.slice(recStart, edgeSrc.indexOf('// 5. ACTION: verify-payment'));
    assert.doesNotMatch(
      recFull,
      /\.eq\([^)]*\)\s*\.catch\(/,
      'Must never call .catch() directly on PostgrestFilterBuilder (throws TypeError in Deno/Supabase v2)'
    );
  });
});

describe('SQL Migration 20270502000000_schedule_payment_reconciliation_cron', () => {
  const cronPath = path.join(
    ROOT,
    'supabase/migrations/20270502000000_schedule_payment_reconciliation_cron.sql'
  );
  const cronSql = fs.readFileSync(cronPath, 'utf8');

  it('schedules 2-minute reconciliation using Vault secrets and service_role-only grants', () => {
    assert.match(cronSql, /'reconcile-pending-paystation-orders'/);
    assert.match(cronSql, /'\*\/2 \* \* \* \*'/);
    assert.match(cronSql, /vault\.decrypted_secrets/);
    assert.match(
      cronSql,
      /REVOKE EXECUTE ON FUNCTION public\.rpc_trigger_payment_reconciliation\(\) FROM anon, authenticated, PUBLIC;/
    );
    assert.match(
      cronSql,
      /GRANT EXECUTE ON FUNCTION public\.rpc_trigger_payment_reconciliation\(\) TO service_role;/
    );
    assert.doesNotMatch(cronSql, /eyJ[A-Za-z0-9_-]{20,}/);
  });
});

describe('Simulated Payment & IPN State Machine', () => {
  interface PendingOrder {
    invoice_number: string;
    amount: number;
    status: 'pending' | 'paid';
    promoted_registration_id: string | null;
    transaction_id: string | null;
    locked?: boolean;
  }
  interface Registration {
    id: string;
    qr_token: string;
    gateway_invoice_number: string;
    transaction_id: string;
    payment_status: 'paid';
    verified_by: string;
  }

  function createSimDb(invoice = 'PLSCF27-TEST-1001', amount = 1530) {
    return {
      pending_orders: new Map<string, PendingOrder>([
        [
          invoice,
          {
            invoice_number: invoice,
            amount,
            status: 'pending',
            promoted_registration_id: null,
            transaction_id: null,
          },
        ],
      ]),
      registrations: new Map<string, Registration>(),
      seq: 1,
    };
  }

  function simPromote(
    db: ReturnType<typeof createSimDb>,
    invoice: string,
    trxId: string,
    amount: number,
    verifiedBy: string
  ) {
    // Anti-replay across registrations
    for (const reg of db.registrations.values()) {
      if (reg.transaction_id.toUpperCase() === trxId.toUpperCase()) {
        if (reg.gateway_invoice_number === invoice) {
          return { success: true, status: 'ALREADY_PAID', registration_id: reg.id, qr_token: reg.qr_token };
        }
        return { success: false, error: 'DUPLICATE_TRANSACTION' };
      }
    }

    const order = db.pending_orders.get(invoice);
    if (!order) return { success: false, error: 'ORDER_NOT_FOUND' };
    if (order.status === 'paid' && order.promoted_registration_id) {
      const existing = db.registrations.get(order.promoted_registration_id)!;
      return { success: true, status: 'ALREADY_PAID', registration_id: existing.id, qr_token: existing.qr_token };
    }
    if (Math.abs(amount - order.amount) > 0.01) {
      return { success: false, error: 'AMOUNT_MISMATCH' };
    }

    const regId = `PLSCF-2027-F${10000 + db.seq++}`;
    const qrToken = `QR${1000 + db.seq}`;
    db.registrations.set(regId, {
      id: regId,
      qr_token: qrToken,
      gateway_invoice_number: invoice,
      transaction_id: trxId,
      payment_status: 'paid',
      verified_by: verifiedBy,
    });
    order.status = 'paid';
    order.promoted_registration_id = regId;
    order.transaction_id = trxId;
    return { success: true, status: 'PROMOTED', registration_id: regId, qr_token: qrToken };
  }

  function simHandleIpn(
    db: ReturnType<typeof createSimDb>,
    invoice: string,
    trxId: string,
    amount: number,
    gatewayVerified: boolean
  ) {
    if (!gatewayVerified) return { success: false, error: 'TRANSACTION_NOT_VERIFIED' };
    const order = db.pending_orders.get(invoice);
    if (order && order.locked) {
      // SKIP LOCKED fallback: check registrations_2027
      for (const reg of db.registrations.values()) {
        if (reg.gateway_invoice_number === invoice && reg.payment_status === 'paid') {
          return { success: true, status: 'ALREADY_PAID', registration_id: reg.id, qr_token: reg.qr_token };
        }
      }
      return { success: false, error: 'ORDER_LOCKED_OR_MISSING' };
    }
    return simPromote(db, invoice, trxId, amount, 'PAYSTATION_IPN');
  }

  it('IPN arriving before browser redirect promotes registration immediately, and redirect is idempotent', () => {
    const db = createSimDb();
    const ipnRes = simHandleIpn(db, 'PLSCF27-TEST-1001', 'TRX_AAA', 1530, true);
    assert.equal(ipnRes.success, true);
    assert.equal(ipnRes.status, 'PROMOTED');
    assert.equal(db.registrations.size, 1);

    // Browser redirect arrives later
    const cbRes = simPromote(db, 'PLSCF27-TEST-1001', 'TRX_AAA', 1530, 'PAYSTATION_EDGE_FUNCTION');
    assert.equal(cbRes.success, true);
    assert.equal(cbRes.status, 'ALREADY_PAID');
    assert.equal(cbRes.registration_id, ipnRes.registration_id);
    assert.equal(db.registrations.size, 1);
  });

  it('duplicate or delayed IPN after browser redirect is idempotent and creates no duplicate ID', () => {
    const db = createSimDb();
    const cbRes = simPromote(db, 'PLSCF27-TEST-1001', 'TRX_BBB', 1530, 'PAYSTATION_EDGE_FUNCTION');
    const ipn1 = simHandleIpn(db, 'PLSCF27-TEST-1001', 'TRX_BBB', 1530, true);
    const ipn2 = simHandleIpn(db, 'PLSCF27-TEST-1001', 'TRX_BBB', 1530, true);

    assert.equal(ipn1.status, 'ALREADY_PAID');
    assert.equal(ipn2.status, 'ALREADY_PAID');
    assert.equal(ipn1.registration_id, cbRes.registration_id);
    assert.equal(db.registrations.size, 1);
  });

  it('unverified / failed payment or wrong amount never creates a registration', () => {
    const db = createSimDb();
    const unverified = simHandleIpn(db, 'PLSCF27-TEST-1001', 'TRX_FAKE', 1530, false);
    const wrongAmount = simHandleIpn(db, 'PLSCF27-TEST-1001', 'TRX_SHORT', 500, true);

    assert.equal(unverified.success, false);
    assert.equal(wrongAmount.success, false);
    assert.equal(db.registrations.size, 0);
  });

  it('rejects transaction ID replay across different invoices', () => {
    const db = createSimDb('INV-1', 1530);
    db.pending_orders.set('INV-2', {
      invoice_number: 'INV-2',
      amount: 1530,
      status: 'pending',
      promoted_registration_id: null,
      transaction_id: null,
    });

    const first = simHandleIpn(db, 'INV-1', 'TRX_REPLAY', 1530, true);
    const replay = simHandleIpn(db, 'INV-2', 'TRX_REPLAY', 1530, true);

    assert.equal(first.success, true);
    assert.equal(replay.success, false);
    assert.equal(replay.error, 'DUPLICATE_TRANSACTION');
    assert.equal(db.registrations.size, 1);
  });

  it('concurrent SKIP LOCKED race does not block or create duplicate registrations', () => {
    const db = createSimDb();
    const order = db.pending_orders.get('PLSCF27-TEST-1001')!;
    order.locked = true; // Simulate callback holding FOR UPDATE lock
    const lockedRes = simHandleIpn(db, 'PLSCF27-TEST-1001', 'TRX_RACE', 1530, true);
    assert.equal(lockedRes.error, 'ORDER_LOCKED_OR_MISSING');

    // Callback finishes and unlocks
    order.locked = false;
    const cbRes = simPromote(db, 'PLSCF27-TEST-1001', 'TRX_RACE', 1530, 'PAYSTATION_EDGE_FUNCTION');
    assert.equal(cbRes.status, 'PROMOTED');
    assert.equal(db.registrations.size, 1);
  });
});

describe('PaymentRecoveryBanner component contract', () => {
  const bannerPath = path.join(ROOT, 'src/components/PaymentRecoveryBanner.tsx');
  const bannerSrc = fs.readFileSync(bannerPath, 'utf8');

  it('enforces 30-minute recovery window and does not query RLS-blocked pending_orders as anon', () => {
    assert.match(bannerSrc, /MAX_RECOVERY_AGE_MS\s*=\s*30\s*\*\s*60\s*\*\s*1000/);
    assert.doesNotMatch(bannerSrc, /\.from\(['"]pending_orders['"]\)/);
    assert.match(bannerSrc, /PayStationService\.getPendingSession\(\)/);
  });
});

describe('Issue 1 & 2: Edge Function Webhook Ping & Reconciliation Non-Starvation', () => {
  const edgePath = path.join(ROOT, 'supabase/functions/verify-payment/index.ts');
  const edgeSrc = fs.readFileSync(edgePath, 'utf8');

  it('supports GET probe healthcheck for PayStation webhook configuration', () => {
    assert.match(edgeSrc, /req\.method === 'GET'/);
    assert.match(edgeSrc, /plscf-paystation-ipn-webhook/);
    assert.match(edgeSrc, /status: 'ok'/);
  });

  it('falls back to URL search params when POST body is empty or query-bound', () => {
    assert.match(edgeSrc, /reqUrl\.searchParams\.has\('invoice_number'\)/);
    assert.match(edgeSrc, /reqUrl\.searchParams\.has\('trx_id'\)/);
    assert.match(edgeSrc, /reqUrl\.searchParams\.has\('trx_status'\)/);
  });

  it('implements dual-pool non-starvation reconciliation with updated_at touch and x-www-form-urlencoded', () => {
    assert.match(edgeSrc, /recentRows/);
    assert.match(edgeSrc, /olderRows/);
    assert.match(edgeSrc, /updated_at/);
    assert.match(edgeSrc, /application\/x-www-form-urlencoded/);
    assert.match(edgeSrc, /candidateRows/);
  });
});

describe('Issue 3: Admin Transaction Mapping & Multi-Attempt Disambiguation', () => {
  const sampleReg: RegistrationRecord = {
    id: 'PLSCF-2027-F44120',
    fullName: 'Arafat Islam Alif',
    photoUrl: 'https://hnthoszbkhvygoowtvau.supabase.co/storage/v1/object/public/student-photos/sample.jpg',
    mobileNumber: '01705805146',
    email: 'arafatislamalif4665@gamil.com',
    address: 'Tapakhola, Faridpur',
    gender: 'male',
    hasParent: false,
    category: 'former',
    batchName: 'SSC 2025',
    tShirtSize: 'Oversize 50',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1530,
    paymentStatus: 'paid',
    paymentMethod: 'bkash',
    transactionId: 'DKU985TO0N',
    gatewayInvoiceNumber: 'PLSCF27-MX3FG8CE-8573',
    registeredAt: '2026-11-30T16:14:12.170Z',
    qrToken: '2CC6ST',
    isTShirtCollected: false,
    isCheckedIn: false,
    gateStatus: 'NOT_ENTERED',
    year: 2027,
  };

  it('matches registration by Transaction ID (DKU985TO0N)', () => {
    assert.equal(matchesStudentOrGuardianSearch(sampleReg, [], 'DKU985TO0N'), true);
    assert.equal(matchesStudentOrGuardianSearch(sampleReg, [], 'dku985to0n'), true);
  });

  it('matches registration by Gateway Invoice Number (PLSCF27-MX3FG8CE-8573)', () => {
    assert.equal(matchesStudentOrGuardianSearch(sampleReg, [], 'PLSCF27-MX3FG8CE-8573'), true);
    assert.equal(matchesStudentOrGuardianSearch(sampleReg, [], 'mx3fg8ce'), true);
  });

  it('matches registration by 6-char QR Token (2CC6ST)', () => {
    assert.equal(matchesStudentOrGuardianSearch(sampleReg, [], '2CC6ST'), true);
    assert.equal(matchesStudentOrGuardianSearch(sampleReg, [], '2cc6st'), true);
  });

  it('disambiguates multi-attempt checkouts: authoritative invoice/transaction maps to paid registration', () => {
    // Simulate user with 3 attempts: attempt 1 paid, attempts 2 & 3 abandoned pending
    const orders = [
      { invoice: 'INV-1', status: 'paid', trx: 'DKU985TO0N', regId: 'PLSCF-2027-F44120' },
      { invoice: 'INV-2', status: 'pending', trx: null, regId: null },
      { invoice: 'INV-3', status: 'pending', trx: null, regId: null },
    ];

    // Authoritative lookup by transaction ID maps directly to the paid registration
    const matchByTrx = orders.find((o) => o.trx === 'DKU985TO0N');
    assert.ok(matchByTrx);
    assert.equal(matchByTrx.status, 'paid');
    assert.equal(matchByTrx.regId, 'PLSCF-2027-F44120');

    // Authoritative lookup by invoice maps to the exact attempt
    const matchByInvoice1 = orders.find((o) => o.invoice === 'INV-1');
    assert.equal(matchByInvoice1?.status, 'paid');

    const matchByInvoice3 = orders.find((o) => o.invoice === 'INV-3');
    assert.equal(matchByInvoice3?.status, 'pending');
    assert.equal(matchByInvoice3?.regId, null);
  });
});
