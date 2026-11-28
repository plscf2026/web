import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  resolvePayStationEnvironment,
  isCrossEnvironmentOrder,
} from '../../supabase/functions/verify-payment/gatewayConfig.ts';
import { executeInitiatePayment } from '../../supabase/functions/verify-payment/initiationHandler.ts';
import { calculateCentralBudgetOverview } from './eventRules';
import { FinancialLedgerEntry } from '../types';

const PRODUCTION_SETTINGS = {
  currentStudentFee: 500,
  formerStudentFee: 1500,
  parentFee: 500,
  minDonation: 100,
  maxDonation: 50000,
  maxTotalPayable: 100000,
  gatewayChargeRates: { paystation: 0.018, bkash: 0.018, nagad: 0.018 },
  registrationOpen: true,
  alumniRegistrationOpen: true,
  currentStudentRegistrationOpen: true,
  donationOpen: true,
  paymentEnabled: true,
};

test('Gateway environment fails closed without automatic sandbox fallback', () => {
  const prod = resolvePayStationEnvironment('production');
  assert.equal(prod.ok, true);
  assert.equal(prod.env, 'production');
  assert.equal(prod.baseUrl, 'https://api.paystation.com.bd');

  const sbx = resolvePayStationEnvironment('sandbox');
  assert.equal(sbx.ok, true);
  assert.equal(sbx.env, 'sandbox');
  assert.equal(sbx.baseUrl, 'https://sandbox.paystation.com.bd');

  for (const bad of [undefined, null, '', 'prod', 'live', 'staging', 'TEST']) {
    const res = resolvePayStationEnvironment(bad);
    assert.equal(res.ok, false, `Expected failure for PAYSTATION_ENV=${String(bad)}`);
    assert.equal(res.error, 'GATEWAY_ENV_INVALID');
    assert.equal(res.baseUrl, undefined);
  }
});

test('Cross-environment order guard blocks sandbox orders during production processing', () => {
  assert.equal(isCrossEnvironmentOrder('sandbox', 'production'), true);
  assert.equal(isCrossEnvironmentOrder('production', 'sandbox'), true);
  assert.equal(isCrossEnvironmentOrder('production', 'production'), false);
  assert.equal(isCrossEnvironmentOrder('sandbox', 'sandbox'), false);
  assert.equal(isCrossEnvironmentOrder(null, 'production'), false);
});

test('executeInitiatePayment routes production orders to official api.paystation.com.bd and tags pending_orders', async () => {
  const gatewayCalls: string[] = [];
  const upsertedRows: Record<string, unknown>[] = [];

  const res = await executeInitiatePayment(
    {
      invoice_number: 'INV-DON-PROD-001',
      order_type: 'donation',
      donation_amount: 500,
      payment_method: 'paystation',
      pay_with_charge: 0,
      currency: 'BDT',
      cust_name: 'Live Patron',
      cust_phone: '01712345678',
      return_origin: 'https://www.plscf65.online',
    },
    {
      loadSettings: async () => ({ value: PRODUCTION_SETTINGS }),
      upsertPendingOrder: async (row) => {
        upsertedRows.push(row);
        return {};
      },
      fetchGateway: async (url) => {
        gatewayCalls.push(url);
        return {
          status: 200,
          text: JSON.stringify({
            status_code: '200',
            status: 'success',
            payment_url: 'https://checkout.paystation.com.bd/live-session',
            invoice_number: 'INV-DON-PROD-001',
          }),
        };
      },
      config: {
        paystationEnv: 'production',
        paystationBaseUrl: 'https://api.paystation.com.bd',
        merchantId: 'test-prod-merchant',
        password: 'test-prod-password-placeholder',
        allowedOriginsRaw: 'https://www.plscf65.online',
        allowPaymentFinalization: true,
      },
    }
  );

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(gatewayCalls[0], 'https://api.paystation.com.bd/initiate-payment');
  assert.equal(upsertedRows[0].gateway_environment, 'production');
});

test('Sandbox ledger entries are preserved for history but isolated from live financial totals', () => {
  const entries: FinancialLedgerEntry[] = [
    {
      id: 'LDG-SANDBOX-1',
      staffId: 'STAFF-1',
      transactionType: 'CASH_RETURN',
      amount: 1527,
      referenceId: 'SBX-TRX-1',
      description: 'Sandbox test transaction',
      createdAt: '2026-11-28T12:00:00Z',
      createdBy: 'PAYSTATION_EDGE_FUNCTION',
      gatewayEnvironment: 'sandbox',
    },
    {
      id: 'LDG-LIVE-1',
      staffId: 'STAFF-1',
      transactionType: 'CASH_RETURN',
      amount: 500,
      referenceId: 'LIVE-TRX-1',
      description: 'Live return',
      createdAt: '2026-11-28T14:00:00Z',
      createdBy: 'PAYSTATION_EDGE_FUNCTION',
      gatewayEnvironment: 'production',
    },
  ];

  const overview = calculateCentralBudgetOverview(10000, [], [], entries);
  assert.equal(overview.totalCashReturned, 500);
  assert.equal(overview.remainingUnallocatedBudget, 10500);
});

test('Zero PAYSTATION_PASSWORD or VITE_PAYSTATION_PASSWORD secrets appear in env files or client/server source', () => {
  const root = process.cwd();
  for (const envFile of ['.env', '.env.local', '.env.example']) {
    const p = path.join(root, envFile);
    if (!fs.existsSync(p)) continue;
    const activeLines = fs
      .readFileSync(p, 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !l.trim().startsWith('#'));
    for (const line of activeLines) {
      assert.equal(line.startsWith('PAYSTATION_PASSWORD='), false, `${envFile} must not store PAYSTATION_PASSWORD`);
      assert.equal(line.startsWith('VITE_PAYSTATION_PASSWORD='), false, `${envFile} must not store VITE_PAYSTATION_PASSWORD`);
    }
  }

  const verifyIndex = fs.readFileSync(path.join(root, 'supabase/functions/verify-payment/index.ts'), 'utf8');
  assert.ok(verifyIndex.includes("Deno.env.get('PAYSTATION_MERCHANT_ID')"));
  assert.ok(verifyIndex.includes("Deno.env.get('PAYSTATION_PASSWORD')"));
  assert.ok(verifyIndex.includes("Deno.env.get('PAYSTATION_ENV')"));
  assert.equal(verifyIndex.includes("'sandbox'"), false, 'verify-payment/index.ts must not default PAYSTATION_ENV to sandbox');
});
