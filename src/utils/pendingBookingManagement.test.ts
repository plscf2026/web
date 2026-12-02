import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeInitiatePayment } from '../../supabase/functions/verify-payment/initiationHandler.ts';
import {
  buildPendingBookingUpdatePayload,
  evaluatePendingDeletionSafety,
  extractReceiptStoragePath,
  PROTECTED_PAYMENT_KEYS,
} from '../services/pendingBookingService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

const VALID_SETTINGS = {
  paymentEnabled: true,
  registrationOpen: true,
  formerRegistrationOpen: true,
  currentRegistrationOpen: true,
  donationOpen: true,
  formerStudentFee: 1500,
  currentStudentFee: 500,
  parentFee: 1500,
  minDonation: 200,
  maxDonation: 100000,
  maxTotalPayable: 150000,
  gatewayChargeRates: { paystation: 0.02, bkash: 0.02, nagad: 0.02 },
};

function makeValidOrder(overrides: Record<string, unknown> = {}) {
  return {
    invoice_number: 'PLSCF27-TEST-9901',
    order_type: 'registration',
    category: 'former',
    has_parent: false,
    donation_amount: 0,
    pay_with_charge: 0,
    payment_method: 'paystation',
    registration_id: 'PLSCF-2027-F9901',
    qr_token: 'ABC123',
    year: 2027,
    currency: 'BDT',
    payment_amount: 1530,
    cust_name: 'Test Former Member',
    cust_phone: '01711223344',
    cust_email: 'member@example.com',
    callback_url: 'https://plscf.org/payment/success',
    form_data: {
      fullName: 'Test Former Member',
      fullNameBn: 'টেস্ট মেম্বার',
      mobileNumber: '01711223344',
      email: 'member@example.com',
      address: 'Faridpur, Bangladesh',
      gender: 'female',
      photoUrl: 'https://hnthoszbkhvygoowtvau.supabase.co/storage/v1/object/public/student-photos/2027/test.jpg',
      photoStoragePath: '2027/test.jpg',
      documentUrl: 'pending-documents/PLSCF27-TEST-9901-doc.pdf',
      documentName: 'receipt.pdf',
      documentStoragePath: 'pending-documents/PLSCF27-TEST-9901-doc.pdf',
      category: 'former',
      batchName: 'SSC 2012',
      tShirtSize: 'L',
      hasParent: false,
      registrationId: 'PLSCF-2027-F9901',
      qrToken: 'ABC123',
      year: 2027,
    },
    ...overrides,
  };
}

test('Pre-payment guard: DB persistence failure blocks PayStation gateway call and redirect', async () => {
  let gatewayCalled = false;
  const res = await executeInitiatePayment(makeValidOrder(), {
    loadSettings: async () => ({ value: VALID_SETTINGS }),
    upsertPendingOrder: async () => ({ error: 'Simulated Supabase connection timeout' }),
    fetchGateway: async () => {
      gatewayCalled = true;
      return { status: 200, text: '{}' };
    },
    config: {
      paystationEnv: 'production',
      paystationBaseUrl: 'https://api.paystation.com.bd',
      merchantId: 'M-1',
      password: 'P-1',
      allowedOriginsRaw: 'https://plscf.org',
      allowPaymentFinalization: true,
    },
  });

  assert.equal(res.status, 500);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error, 'PENDING_ORDER_PERSIST_FAILED');
  assert.equal(gatewayCalled, false, 'PayStation must NEVER be called when pending_orders save fails');
});

test('Pre-payment save preserves document metadata, retry linkage, and records initiation failures', async () => {
  const persistedRows: Record<string, unknown>[] = [];
  const patches: Array<{ invoice: string; patch: Record<string, unknown> }> = [];

  const failRes = await executeInitiatePayment(
    makeValidOrder({
      parent_booking_invoice: 'PLSCF27-OLD-1111',
      gateway_retry_count: 2,
    }),
    {
      loadSettings: async () => ({ value: VALID_SETTINGS }),
      upsertPendingOrder: async (row) => {
        persistedRows.push(row);
        return {};
      },
      recordInitiationResult: async (invoice, patch) => {
        patches.push({ invoice, patch });
      },
      fetchGateway: async () => ({
        status: 502,
        text: JSON.stringify({ status_code: '500', message: 'Gateway bank channel unavailable' }),
      }),
      config: {
        paystationEnv: 'production',
        paystationBaseUrl: 'https://api.paystation.com.bd',
        merchantId: 'M-1',
        password: 'P-1',
        allowedOriginsRaw: 'https://plscf.org',
        allowPaymentFinalization: true,
      },
    }
  );

  assert.equal(failRes.body.success, false);
  assert.equal(failRes.body.error, 'GATEWAY_INITIATION_FAILED');
  assert.equal(persistedRows.length, 1);
  assert.equal(persistedRows[0].status, 'pending');
  assert.equal(persistedRows[0].document_url, 'pending-documents/PLSCF27-TEST-9901-doc.pdf');
  assert.equal(persistedRows[0].document_name, 'receipt.pdf');
  assert.equal(persistedRows[0].parent_booking_invoice, 'PLSCF27-OLD-1111');
  assert.equal(persistedRows[0].gateway_retry_count, 2);

  assert.equal(patches.length, 1);
  assert.equal(patches[0].patch.gateway_status, 'initiation_failed');
  assert.match(String(patches[0].patch.payment_failure_reason), /Gateway bank channel unavailable/);
});

test('Pre-payment initiation records checkout URL & processing status on valid PayStation response', async () => {
  const patches: Array<{ invoice: string; patch: Record<string, unknown> }> = [];

  const okRes = await executeInitiatePayment(makeValidOrder(), {
    loadSettings: async () => ({ value: VALID_SETTINGS }),
    upsertPendingOrder: async () => ({}),
    recordInitiationResult: async (invoice, patch) => {
      patches.push({ invoice, patch });
    },
    fetchGateway: async () => ({
      status: 200,
      text: JSON.stringify({
        status_code: '200',
        status: 'success',
        payment_url: 'https://checkout.paystation.com.bd/session/xyz999',
        invoice_number: 'PLSCF27-TEST-9901',
      }),
    }),
    config: {
      paystationEnv: 'production',
      paystationBaseUrl: 'https://api.paystation.com.bd',
      merchantId: 'M-1',
      password: 'P-1',
      allowedOriginsRaw: 'https://plscf.org',
      allowPaymentFinalization: true,
    },
  });

  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.success, true);
  assert.equal(patches.length, 1);
  assert.equal(patches[0].patch.gateway_status, 'processing');
  assert.equal(patches[0].patch.gateway_payment_url, 'https://checkout.paystation.com.bd/session/xyz999');
});

test('Modify sanitizer strictly strips protected financial, invoice, trx, and verification keys', () => {
  const dirtyInput: Record<string, unknown> = {
    fullName: 'Updated Student Name',
    mobileNumber: '01811223344',
    tShirtSize: 'XL',
    documentUrl: 'pending-documents/PLSCF27-TEST-9901-doc.pdf',
  };
  for (const key of PROTECTED_PAYMENT_KEYS) {
    dirtyInput[key] = 'TAMPERED_VALUE';
  }

  const clean = buildPendingBookingUpdatePayload(dirtyInput);
  assert.equal(clean.fullName, 'Updated Student Name');
  assert.equal(clean.mobileNumber, '01811223344');
  assert.equal(clean.tShirtSize, 'XL');
  assert.equal(clean.documentUrl, 'pending-documents/PLSCF27-TEST-9901-doc.pdf');

  for (const key of PROTECTED_PAYMENT_KEYS) {
    assert.equal(Object.prototype.hasOwnProperty.call(clean, key), false, `Key ${key} must be stripped`);
  }
});

test('Payment-safe soft delete evaluator enforces strict anti-data-loss blocks across all edge states', () => {
  const baseOrder = {
    status: 'pending',
    transaction_id: null,
    is_deleted: false,
    created_at: new Date(Date.now() - 45 * 60000).toISOString(),
  };

  // 1. Paid booking blocked
  assert.equal(
    evaluatePendingDeletionSafety({ ...baseOrder, status: 'paid' }, { success: true, gateway_status: 'failed', safe_to_delete: true }).allowed,
    false
  );

  // 2. Existing transaction_id blocked
  assert.equal(
    evaluatePendingDeletionSafety({ ...baseOrder, transaction_id: 'TRX999' }, { success: true, gateway_status: 'failed', safe_to_delete: true }).allowed,
    false
  );

  // 3. Gateway check failed / unreachable blocked
  assert.equal(
    evaluatePendingDeletionSafety(baseOrder, { success: false, error: 'GATEWAY_STATUS_UNAVAILABLE' }).allowed,
    false
  );

  // 4. Gateway reports paid/promoted blocked
  assert.equal(
    evaluatePendingDeletionSafety(baseOrder, { success: true, is_paid: true, promoted: true, gateway_status: 'successful' }).allowed,
    false
  );

  // 5. Gateway returned non-empty trx_id blocked
  assert.equal(
    evaluatePendingDeletionSafety(baseOrder, { success: true, gateway_status: 'processing', trx_id: 'PS-123' }).allowed,
    false
  );

  // 6. Uncertain status blocked
  assert.equal(
    evaluatePendingDeletionSafety(baseOrder, { success: true, gateway_status: 'unknown' }).allowed,
    false
  );

  // 7. Recent (< 15m) actively processing checkout blocked
  assert.equal(
    evaluatePendingDeletionSafety(
      { ...baseOrder, created_at: new Date(Date.now() - 4 * 60000).toISOString() },
      { success: true, gateway_status: 'processing', order_age_minutes: 4, safe_to_delete: false }
    ).allowed,
    false
  );

  // 8. Verified failed/cancelled with no trx_id allowed
  assert.equal(
    evaluatePendingDeletionSafety(baseOrder, {
      success: true,
      gateway_status: 'failed',
      trx_id: '',
      order_age_minutes: 45,
      safe_to_delete: true,
    }).allowed,
    true
  );

  // 9. Abandoned > 15m processing with empty trx_id allowed
  assert.equal(
    evaluatePendingDeletionSafety(baseOrder, {
      success: true,
      gateway_status: 'processing',
      trx_id: '',
      order_age_minutes: 45,
      safe_to_delete: true,
    }).allowed,
    true
  );
});

test('extractReceiptStoragePath cleanly handles raw object paths and signed/public bucket URLs', () => {
  assert.equal(
    extractReceiptStoragePath('pending-documents/INV-1-receipt.pdf'),
    'pending-documents/INV-1-receipt.pdf'
  );
  assert.equal(
    extractReceiptStoragePath(
      'https://proj.supabase.co/storage/v1/object/sign/payment-receipts/pending-documents/INV-1-receipt.pdf?token=abc'
    ),
    'pending-documents/INV-1-receipt.pdf'
  );
  assert.equal(extractReceiptStoragePath('https://example.com/other.pdf'), null);
});

test('SQL migration & Edge Function enforce Super Admin RBAC, soft delete only, T-shirt separation, and audit logging', () => {
  const migrationSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270504000000_pending_booking_management_system.sql'),
    'utf8'
  );
  const edgeFnSrc = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/verify-payment/index.ts'),
    'utf8'
  );
  const dashboardSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/AdminDashboard.tsx'),
    'utf8'
  );

  // SQL RBAC + safety guarantees
  assert.ok(migrationSql.includes('rpc_admin_list_pending_bookings'));
  assert.ok(migrationSql.includes('rpc_admin_update_pending_order'));
  assert.ok(migrationSql.includes('rpc_admin_soft_delete_pending_order'));
  assert.ok(migrationSql.includes('rpc_admin_restore_pending_order'));
  assert.ok(migrationSql.includes("v_admin_role IS DISTINCT FROM 'super_admin'"));
  assert.ok(migrationSql.includes("'UPDATE_PENDING_BOOKING'"));
  assert.ok(migrationSql.includes("'SOFT_DELETE_PENDING_BOOKING'"));
  assert.ok(migrationSql.includes("'RESTORE_PENDING_BOOKING'"));
  assert.ok(migrationSql.includes('FORBIDDEN_PAYMENT_FIELD_MODIFICATION'));
  assert.ok(migrationSql.includes('PARTITION BY so.member_key'));
  assert.ok(migrationSql.includes('ORDER BY p.created_at DESC'));
  assert.ok(!/DELETE FROM public\.pending_orders/i.test(migrationSql), 'Never hard-delete pending_orders');

  // Edge Function guarantees (including block-scoped sbAdmin initialization in each new action)
  assert.ok(edgeFnSrc.includes("action === 'record-payment-outcome'"));
  assert.ok(edgeFnSrc.includes("action === 'check-pending-order-status'"));
  assert.ok(edgeFnSrc.includes(".from('admin_accounts')"));

  const outcomeSection = edgeFnSrc.slice(
    edgeFnSrc.indexOf("if (action === 'record-payment-outcome')"),
    edgeFnSrc.indexOf("if (action === 'check-pending-order-status')")
  );
  const checkSection = edgeFnSrc.slice(
    edgeFnSrc.indexOf("if (action === 'check-pending-order-status')"),
    edgeFnSrc.indexOf("if (action === 'ipn'")
  );
  assert.ok(outcomeSection.includes('createClient(supabaseUrl, supabaseServiceKey)'), 'record-payment-outcome must instantiate sbAdmin cleanly');
  assert.ok(checkSection.includes('createClient(supabaseUrl, supabaseServiceKey)'), 'check-pending-order-status must instantiate sbAdmin cleanly');

  // AdminDashboard preserves T-Shirt Pending separation, embeds Pending Payments, and subscribes to Realtime updates
  assert.ok(dashboardSrc.includes('Pending Payments (${pendingPaymentsCount})'));
  assert.ok(dashboardSrc.includes('<PendingPaymentsPanel'));
  assert.ok(dashboardSrc.includes('T-Shirt Pending'));
  assert.ok(dashboardSrc.includes('admin-pending-sync-'));

  // Migration 20270505000000 + Panel support Admin Pay via PayStation & Manual Settlement
  const settleSql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270505000000_admin_settle_pending_order.sql'),
    'utf8'
  );
  const panelSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/admin/PendingPaymentsPanel.tsx'),
    'utf8'
  );
  assert.ok(settleSql.includes('rpc_admin_settle_pending_order'));
  assert.ok(settleSql.includes("v_admin_role IS DISTINCT FROM 'super_admin'"));
  assert.ok(settleSql.includes("'SETTLE_PENDING_BOOKING_MANUAL'"));
  assert.ok(panelSrc.includes('openPayModal'));
  assert.ok(panelSrc.includes('Pay via PayStation'));
  assert.ok(panelSrc.includes('Mark Paid Manually'));
});
