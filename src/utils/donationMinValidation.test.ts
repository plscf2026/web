import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeAuthoritativeOrderAmount,
  resolveAuthoritativeDonationPrincipal,
} from '../../supabase/functions/verify-payment/feeValidation.ts';
import { executeInitiatePayment } from '../../supabase/functions/verify-payment/initiationHandler.ts';
import { INITIAL_FEE_SETTINGS, normalizeFeeSettings, AppStore } from '../services/store';
import { PayStationService } from '../services/paystation';
import { supabase } from '../services/supabase';

const TEST_SETTINGS = {
  currentStudentFee: 500,
  formerStudentFee: 1500,
  parentFee: 1500,
  minDonation: 100, // Even if stale settings had 100, backend must enforce 200 floor
  maxDonation: 50000,
  maxTotalPayable: 100000,
  paymentEnabled: true,
  donationOpen: true,
  registrationOpen: true,
  gatewayChargeRates: { paystation: 0.018, bkash: 0.018, nagad: 0.018, card: 0.018 },
};

test('Minimum Donation 200: store defaults and normalization enforce BDT 200 floor', () => {
  assert.equal(INITIAL_FEE_SETTINGS.minDonation, 200);
  const normalized = normalizeFeeSettings({ minDonation: 100 });
  assert.equal(normalized.minDonation, 200);
  const higher = normalizeFeeSettings({ minDonation: 300 });
  assert.equal(higher.minDonation, 300);
});

test('Minimum Donation 200: backend feeValidation rejects < 200 even if settings say 100, and accepts >= 200', () => {
  for (const invalidAmt of [0, 1, 50, 100, 199]) {
    const res = computeAuthoritativeOrderAmount(TEST_SETTINGS, {
      orderType: 'donation',
      donationAmount: invalidAmt,
      paymentMethod: 'paystation',
    });
    assert.equal(res.valid, false, `Amount ${invalidAmt} must be rejected`);
    assert.equal(res.error, 'INVALID_DONATION_AMOUNT');
    assert.match(String(res.message), /200/);
  }

  const minOk = computeAuthoritativeOrderAmount(TEST_SETTINGS, {
    orderType: 'donation',
    donationAmount: 200,
    paymentMethod: 'paystation',
  });
  assert.equal(minOk.valid, true);
  assert.equal(minOk.donationAmount, 200);
  assert.equal(minOk.gatewayCharge, 3.6);
  assert.equal(minOk.expectedTotal, 203.6);

  // Verify resolveAuthoritativeDonationPrincipal also enforces >= 200
  const lowSettlement = resolveAuthoritativeDonationPrincipal(TEST_SETTINGS, 101.8, 'paystation');
  assert.equal(lowSettlement.valid, false);
  assert.equal(lowSettlement.error, 'INVALID_DONATION_AMOUNT');

  const okSettlement = resolveAuthoritativeDonationPrincipal(TEST_SETTINGS, 203.6, 'paystation');
  assert.equal(okSettlement.valid, true);
  assert.equal(okSettlement.donationAmount, 200);
});

test('Minimum Donation 200: executeInitiatePayment rejects tampered backend requests below BDT 200', async () => {
  let gatewayCalled = false;
  const res = await executeInitiatePayment(
    {
      invoice_number: 'INV-DON-TAMPER-199',
      order_type: 'donation',
      donation_amount: 199,
      payment_method: 'paystation',
      payment_amount: 202.58,
      pay_with_charge: 0,
      cust_name: 'Tamper Check',
      cust_phone: '01712345678',
      callback_url: 'https://www.plscf65.online/donate?payment_return=1',
      return_origin: 'https://www.plscf65.online',
    },
    {
      loadSettings: async () => ({ value: { ...TEST_SETTINGS, minDonation: 200 } }),
      upsertPendingOrder: async () => ({}),
      fetchGateway: async () => {
        gatewayCalled = true;
        return { status: 200, text: '{}' };
      },
      config: {
        merchantId: 'TEST',
        password: 'PASS',
        paystationBaseUrl: 'https://api.paystation.com.bd',
        paystationEnv: 'production',
        allowedOriginsRaw: 'https://www.plscf65.online',
        allowPaymentFinalization: true,
      },
    }
  );

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error, 'INVALID_DONATION_AMOUNT');
  assert.equal(gatewayCalled, false, 'PayStation must NEVER be called for < 200 BDT donation');
});

test('Minimum Donation 200: PayStationService.createPayment blocks < 200 BDT before Edge call', async () => {
  AppStore.saveFeeSettings({ ...INITIAL_FEE_SETTINGS, minDonation: 200, donationOpen: true });
  const origDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  let invoked = false;
  try {
    Object.defineProperty(supabase, 'functions', {
      configurable: true,
      value: {
        invoke: async () => {
          invoked = true;
          return { data: null, error: null };
        },
      },
    });
    const res = await PayStationService.createPayment({
      invoice_number: 'INV-DON-CLIENT-150',
      order_type: 'donation',
      donation_amount: 150,
      currency: 'BDT',
      payment_amount: 152.7,
      cust_name: 'Donor',
      cust_phone: '01711111111',
      callback_url: 'https://www.plscf65.online/donate',
    });
    assert.equal(res.success, false);
    assert.match(String(res.error), /Minimum donation amount is BDT 200/);
    assert.equal(invoked, false);
  } finally {
    if (origDesc) Object.defineProperty(supabase, 'functions', origDesc);
  }
});

test('Minimum Donation 200: DonationPage UI enforces inline error, red border, disabled button, and keeps presets/1.8%', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/components/DonationPage.tsx'), 'utf8');
  assert.match(src, /const PRESET_AMOUNTS = \[500, 1000, 2500, 5000, 10000, 25000\];/);
  assert.match(src, /Minimum donation amount is BDT \$\{minDonation\}\./);
  assert.match(src, /isCustomAmountBelowMin/);
  assert.match(src, /border-rose-500/);
  assert.match(src, /disabled=\{isProcessing \|\| isDonationAmountBelowMin\}/);
  assert.match(src, /calculateGatewayCharge\(effectiveAmount\)/);

  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20270413000000_enforce_min_donation_200.sql'),
    'utf8'
  );
  assert.match(sql, /GREATEST\(\(v_cfg->>'minDonation'\)::numeric, 200\)/);
  assert.match(sql, /Minimum donation amount is BDT 200\./);
});
