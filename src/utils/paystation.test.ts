import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PayStationService, PayStationPaymentResult } from '../services/paystation';
import { formatPayStationGatewayFailureMessage } from './paystationErrorMessages';
import { RegistrationFormData } from './rules';
import { AppStore } from '../services/store';
import { supabase } from '../services/supabase';
import { resolveCurrencyVerification } from '../../supabase/functions/verify-payment/currencyStrategy.ts';
import { verifyPayStationTransaction } from '../../supabase/functions/verify-payment/statusClient.ts';

test('PayStation Configuration contains no client password or hardcoded credentials', () => {
  const config = PayStationService.getConfig() as unknown as Record<string, unknown>;
  assert.equal(config.isSandbox, true);
  assert.equal(config.baseUrl, 'https://sandbox.paystation.com.bd');
  assert.equal('password' in config, false, 'Frontend config must NEVER expose PayStation password');
  assert.equal('proxyBaseUrl' in config, false, 'Frontend config must NOT expose browser-direct proxy routes');
  assert.equal(typeof config.merchantId, 'string');
});

test('PayStation createPayment fails closed without server Edge response and returns hosted checkout URL when server responds', async () => {
  const tokenRes = await PayStationService.grantToken();
  assert.equal(tokenRes.success, true);
  assert.ok(tokenRes.token);

  // Without mocked Edge Function, createPayment must fail closed (never synthesize fake URL or simulated token)
  const unmockedRes = await PayStationService.createPayment(
    {
      invoice_number: 'INV-FAIL-CLOSED-001',
      currency: 'BDT',
      payment_amount: 1500,
      reference: 'ALUMNI',
      cust_name: 'Tanvir Hossain',
      cust_phone: '01712345678',
      cust_email: 'tanvir@example.com',
      callback_url: 'https://plscf.org/?payment_return=1',
    },
    tokenRes.token
  );
  assert.equal(unmockedRes.success, false);
  assert.equal(unmockedRes.paymentUrl, undefined);

  const origFunctionsDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    value: {
      invoke: async () => ({
        data: {
          success: true,
          paymentUrl: 'https://sandbox.paystation.com.bd/checkout/REAL-SESSION-001',
          trxId: 'PST-REAL-001',
          invoiceNumber: 'INV-TEST-001',
        },
        error: null,
      }),
    },
  });

  try {
    const createRes = await PayStationService.createPayment(
      {
        invoice_number: 'INV-TEST-001',
        currency: 'BDT',
        payment_amount: 1500,
        reference: 'ALUMNI',
        cust_name: 'Tanvir Hossain',
        cust_phone: '01712345678',
        cust_email: 'tanvir@example.com',
        callback_url: 'https://plscf.org/?payment_return=1',
      },
      tokenRes.token
    );

    assert.equal(createRes.success, true);
    assert.equal(createRes.paymentUrl, 'https://sandbox.paystation.com.bd/checkout/REAL-SESSION-001');
    assert.equal(createRes.trxId, 'PST-REAL-001');
  } finally {
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    } else {
      delete (supabase as any).functions;
    }
  }
});

test('PayStation retrieveTransaction fails closed offline and verifies real server status response', async () => {
  const unmockedRes = await PayStationService.retrieveTransaction('INV-FAIL-CLOSED-002', 'TRX-NONE');
  assert.equal(unmockedRes.success, false);
  assert.equal(unmockedRes.status, 'Failed');

  const origFunctionsDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    value: {
      invoke: async () => ({
        data: {
          status_code: '200',
          status: 'success',
          data: {
            invoice_number: 'INV-TEST-001',
            trx_status: 'Successful',
            trx_id: 'TRX-TEST-9988',
            payment_amount: '1500',
            order_date_time: '2026-11-26 11:00:00',
            payer_mobile_no: '01712345678',
            payment_method: 'bKash',
            reference: 'ALUMNI',
            checkout_items: 'Reunion Registration',
          },
        },
        error: null,
      }),
    },
  });

  try {
    const res = await PayStationService.retrieveTransaction('INV-TEST-001', 'TRX-TEST-9988');
    assert.equal(res.success, true);
    assert.equal(res.status, 'Success');
    assert.equal(res.data?.trx_id, 'TRX-TEST-9988');
  } finally {
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    } else {
      delete (supabase as any).functions;
    }
  }
});

test('PayStation Complete Registration and Authoritative Ticket Generation (2027 dynamic default)', async () => {
  const formData: RegistrationFormData = {
    fullName: 'Anisur Rahman',
    photoUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb',
    mobileNumber: '01812345678',
    email: 'anis@example.com',
    address: 'Faridpur Sadar',
    category: 'former',
    passingYear: '2010',
    batchName: 'SSC 2010',
    tShirtSize: 'XL',
    donationAmount: 200,
    termsAccepted: true,
  };

  const paymentResult: PayStationPaymentResult = {
    invoiceNumber: 'INV-TEST-002',
    trxId: 'PST-SBX-TRX-10294',
    status: 'Success',
    amount: 1700,
    method: 'bkash',
    payerMobile: '01812345678',
    timestamp: new Date().toISOString(),
  };

  const ticket = await PayStationService.completeRegistrationAfterPayment(formData, paymentResult);

  // Authoritative dynamic year resolution
  assert.ok(ticket.id.startsWith('PLSCF-2027-F'));
  assert.equal(ticket.year, 2027);
  assert.equal(ticket.paymentStatus, 'paid');
  assert.equal(ticket.transactionId, 'PST-SBX-TRX-10294');
  assert.equal(ticket.paymentMethod, 'bkash');
  assert.equal(ticket.totalPaid, 1700);
  assert.ok(/^[A-Z0-9]{6}$/.test(ticket.qrToken));
  assert.equal(ticket.qrToken.length, 6);
  assert.ok(
    ticket.serverVerificationSignature?.startsWith('SIG_HMAC256_') ||
      ticket.serverVerificationSignature === 'SIG_PENDING_SERVER_VERIFY',
    'Signature must come from server or be marked SIG_PENDING_SERVER_VERIFY (never simulated)'
  );

  // Verify it exists in local store
  const registrations = AppStore.getRegistrations();
  const found = registrations.find((r) => r.id === ticket.id);
  assert.ok(found);
  assert.equal(found?.paymentStatus, 'paid');
});

test('PayStation Complete Registration supports explicit 2026 legacy records', async () => {
  const formData: RegistrationFormData & { year?: number } = {
    fullName: 'Legacy Alumnus',
    photoUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb',
    mobileNumber: '01912345678',
    email: 'legacy@example.com',
    address: 'Faridpur Sadar',
    category: 'former',
    passingYear: '2005',
    batchName: 'SSC 2005',
    tShirtSize: 'L',
    donationAmount: 0,
    termsAccepted: true,
    year: 2026,
  };

  const paymentResult: PayStationPaymentResult = {
    invoiceNumber: 'INV-TEST-2026',
    trxId: 'PST-SBX-TRX-2026',
    status: 'Success',
    amount: 1500,
    method: 'nagad',
    payerMobile: '01912345678',
    timestamp: new Date().toISOString(),
  };

  const ticket = await PayStationService.completeRegistrationAfterPayment(formData as any, paymentResult);

  assert.ok(ticket.id.startsWith('PLSCF-2026-F'));
  assert.equal(ticket.year, 2026);
  assert.ok(/^[A-Z0-9]{6}$/.test(ticket.qrToken));
  assert.equal(ticket.qrToken.length, 6);
});

test('PayStation Payment Status Verification accepts "Successful" case variants and verifies correctly', async () => {
  // Test validation of various status string variations from real gateway responses
  const statuses = ['Successful', 'successful', 'SUCCESSFUL', 'Success', 'success', 'SUCCESS', 'completed', 'captured'];

  for (const st of statuses) {
    const payload = {
      invoice_number: 'INV-ST-TEST-001',
      trx_status: st as any,
      trx_amount: '1500',
      trx_id: 'TRX-ST-1234',
    };
    const res = PayStationService.validateIpnPayload(payload as any, 'INV-ST-TEST-001', 1500);
    assert.equal(res.valid, true, `Status "${st}" must be considered valid`);
  }
});

test('PayStation createPendingRegistration associates gatewayInvoiceNumber and preserves pending status', async () => {
  const formData: RegistrationFormData = {
    fullName: 'Kamal Hossain',
    photoUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb',
    mobileNumber: '01799887766',
    email: 'kamal@example.com',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2015',
    batchName: 'SSC 2015',
    tShirtSize: 'M',
    donationAmount: 0,
    termsAccepted: true,
  };

  const invoiceNumber = `INV-TEST-PEND-${Date.now()}`;
  const fees = { registrationFee: 1500, donationAmount: 0, totalPayable: 1500 };

  const pendingRecord = await PayStationService.createPendingRegistration(
    formData,
    fees,
    invoiceNumber
  );

  assert.equal(pendingRecord.paymentStatus, 'pending');
  assert.equal(pendingRecord.totalPaid, 0);
  assert.equal(pendingRecord.gatewayInvoiceNumber, invoiceNumber);
  assert.equal(pendingRecord.gatewayProvider, 'PAYSTATION');

  // Check pending session storage
  const session = PayStationService.getPendingSession();
  assert.ok(session);
  assert.equal(session?.invoiceNumber, invoiceNumber);
  assert.equal(session?.registrationId, pendingRecord.id);
});

test('PayStation Merchant IPN Webhook updates pending registration to paid authoritatively and idempotently', async () => {
  const invoiceNumber = `INV-IPN-TEST-${Date.now()}`;
  const formData: RegistrationFormData = {
    fullName: 'Jamil Ahmed',
    photoUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb',
    mobileNumber: '01888776655',
    email: 'jamil@example.com',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2008',
    batchName: 'SSC 2008',
    tShirtSize: 'XL',
    donationAmount: 500,
    termsAccepted: true,
  };

  const fees = { registrationFee: 1500, donationAmount: 500, totalPayable: 2000 };
  const pending = await PayStationService.createPendingRegistration(formData, fees, invoiceNumber);
  assert.equal(pending.paymentStatus, 'pending');

  // Simulate incoming server-to-server IPN payload from PayStation
  const ipnPayload = {
    invoice_number: invoiceNumber,
    trx_status: 'Success' as const,
    trx_id: `PST-IPN-TRX-${Date.now()}`,
    trx_amount: 2000,
    order_date_time: '2026-11-13 05:40:00',
    payment_method: 'Nagad',
    reference: pending.id,
  };

  // Validate IPN payload
  const validation = PayStationService.validateIpnPayload(ipnPayload, invoiceNumber, 2000);
  assert.equal(validation.valid, true);

  // Process IPN Webhook
  const result = await PayStationService.handleIpnWebhook(ipnPayload);
  assert.equal(result.success, true);

  // Check that record in AppStore is now paid
  const reg = AppStore.getRegistrations().find((r) => r.id === pending.id);
  assert.ok(reg);
  assert.equal(reg?.paymentStatus, 'paid');
  assert.equal(reg?.totalPaid, 2000);
  assert.equal(reg?.paymentMethod, 'nagad');
  assert.equal(reg?.transactionId, ipnPayload.trx_id);

  // Retried IPN with same transaction ID must remain safe & idempotent
  const retryResult = await PayStationService.handleIpnWebhook(ipnPayload);
  assert.equal(retryResult.success, true);
  assert.equal(reg?.paymentStatus, 'paid');
});

test('PayStation IPN validation rejects invalid payloads (amount mismatch, wrong invoice, failed status)', () => {
  const basePayload = {
    invoice_number: 'INV-VALID-001',
    trx_status: 'Success' as const,
    trx_id: 'TRX-VALID-123',
    trx_amount: 1500,
    order_date_time: '2026-11-13 05:45:00',
    payment_method: 'bKash',
  };

  // 1. Wrong invoice
  const res1 = PayStationService.validateIpnPayload(
    { ...basePayload, invoice_number: 'INV-WRONG' },
    'INV-VALID-001',
    1500
  );
  assert.equal(res1.valid, false);
  assert.ok(res1.reason?.includes('Invoice number mismatch'));

  // 2. Underpaid amount
  const res2 = PayStationService.validateIpnPayload(
    { ...basePayload, trx_amount: 500 },
    'INV-VALID-001',
    1500
  );
  assert.equal(res2.valid, false);
  assert.ok(res2.reason?.includes('Amount mismatch'));

  // 3. Failed status
  const res3 = PayStationService.validateIpnPayload(
    { ...basePayload, trx_status: 'Failed' as any },
    'INV-VALID-001',
    1500
  );
  assert.equal(res3.valid, false);
  assert.ok(res3.reason?.includes('Unexpected trx_status'));

  // 4. Missing trx_id
  const res4 = PayStationService.validateIpnPayload(
    { ...basePayload, trx_id: '' },
    'INV-VALID-001',
    1500
  );
  assert.equal(res4.valid, false);
  assert.ok(res4.reason?.includes('Missing trx_id'));
});

test('PayStation payment initiation and transaction status route exclusively through Edge Function without direct browser calls', async () => {
  const prevUrl = process.env.VITE_SUPABASE_URL;
  const origFunctionsDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const origFetch = globalThis.fetch;

  const invokedCalls: Array<{ fn: string; action: string; body: any }> = [];
  const directFetchUrls: string[] = [];

  process.env.VITE_SUPABASE_URL = 'https://mock-project.supabase.co';
  (globalThis as any).fetch = async (url: unknown) => {
    directFetchUrls.push(String(url));
    throw new Error(`Forbidden direct fetch to ${String(url)}`);
  };

  Object.defineProperty(supabase, 'functions', {
    configurable: true,
    value: {
      invoke: async (fnName: string, options: any) => {
        const body = options?.body || {};
        invokedCalls.push({ fn: fnName, action: body.action, body });

        if (body.action === 'create-payment') {
          return {
            data: {
              success: true,
              paymentUrl: 'https://sandbox.paystation.com.bd/checkout/MOCK-SESSION',
              invoiceNumber: body.order?.invoice_number,
            },
            error: null,
          };
        }
        if (body.action === 'transaction-status-v1') {
          return {
            data: {
              status_code: '200',
              status: 'success',
              data: {
                invoice_number: body.invoice_number,
                trx_status: 'Success',
                trx_id: 'PST-EDGE-9001',
                payment_amount: '1500',
                order_date_time: '2026-11-25 12:00:00',
                payer_mobile_no: '01700000000',
                payment_method: 'bKash',
                reference: 'ALUMNI',
                checkout_items: 'Reunion Registration',
              },
            },
            error: null,
          };
        }
        if (body.action === 'transaction-status-v2') {
          return {
            data: {
              status_code: '200',
              status: 'success',
              data: {
                invoice_number: 'INV-EDGE-001',
                trx_status: 'success',
                trx_id: body.trxId,
                trx_amount: 1500,
                trx_date: '2026-11-25',
                request_amount: '1500',
                payment_amount: '1500',
                order_date_time: '2026-11-25 12:00:00',
                payer_mobile_no: '01700000000',
                payment_method: 'bKash',
                reference: 'ALUMNI',
              },
            },
            error: null,
          };
        }
        return { data: null, error: new Error('Unexpected action') };
      },
    },
  });

  try {
    const createRes = await PayStationService.createPayment({
      invoice_number: 'INV-EDGE-001',
      currency: 'BDT',
      payment_amount: 1500,
      cust_name: 'Edge Test User',
      cust_phone: '01712345678',
      callback_url: 'https://plscf.org/?payment_return=1',
    });
    assert.equal(createRes.success, true);
    assert.equal(createRes.paymentUrl, 'https://sandbox.paystation.com.bd/checkout/MOCK-SESSION');

    const statusV1 = await PayStationService.getTransactionStatusV1('INV-EDGE-001');
    assert.equal(statusV1.success, true);
    assert.equal(statusV1.status, 'success');
    assert.equal(statusV1.data?.trx_id, 'PST-EDGE-9001');

    const statusV2 = await PayStationService.getTransactionStatusV2('PST-EDGE-9001');
    assert.equal(statusV2.success, true);
    assert.equal(statusV2.data?.invoice_number, 'INV-EDGE-001');

    assert.equal(directFetchUrls.length, 0, 'Must never call PayStation or /api/paystation directly from client');
    assert.deepEqual(
      invokedCalls.map((c) => `${c.fn}:${c.action}`),
      [
        'verify-payment:create-payment',
        'verify-payment:transaction-status-v1',
        'verify-payment:transaction-status-v2',
      ]
    );
    const serialized = JSON.stringify(invokedCalls);
    assert.equal(serialized.includes('password'), false, 'Client initiation payload must not include password');
  } finally {
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    } else {
      delete (supabase as any).functions;
    }
    globalThis.fetch = origFetch;
    if (prevUrl === undefined) {
      delete process.env.VITE_SUPABASE_URL;
    } else {
      process.env.VITE_SUPABASE_URL = prevUrl;
    }
  }
});

test('Currency verification strategy never assumes currency and fails closed unless explicit or order-bound attested', () => {
  // 1. Default behavior: omitted currency MUST fail closed with CURRENCY_MISSING
  const omittedDefault = resolveCurrencyVerification({
    rawGatewayCurrency: undefined,
    gatewayAmount: 1528,
    gatewayRequestAmount: '1528.00',
    allowOrderBoundAttestation: false,
    pendingOrder: { invoice_number: 'INV-CUR-1', currency: 'BDT', amount: 1528 },
  });
  assert.equal(omittedDefault.ok, false);
  assert.equal(omittedDefault.error, 'CURRENCY_MISSING');

  // 2. Explicit non-BDT gateway currency MUST fail closed
  const usdMismatch = resolveCurrencyVerification({
    rawGatewayCurrency: 'USD',
    gatewayAmount: 1528,
    allowOrderBoundAttestation: true,
    pendingOrder: { invoice_number: 'INV-CUR-2', currency: 'BDT', amount: 1528 },
  });
  assert.equal(usdMismatch.ok, false);
  assert.equal(usdMismatch.error, 'CURRENCY_MISMATCH');

  // 3. Attested mode without pendingOrder MUST fail closed
  const missingBinding = resolveCurrencyVerification({
    rawGatewayCurrency: undefined,
    gatewayAmount: 1528,
    allowOrderBoundAttestation: true,
    pendingOrder: null,
  });
  assert.equal(missingBinding.ok, false);
  assert.equal(missingBinding.error, 'ORDER_BINDING_MISSING');

  // 4. Attested mode with mismatched request_amount MUST fail closed
  const amtMismatch = resolveCurrencyVerification({
    rawGatewayCurrency: undefined,
    gatewayAmount: 1528,
    gatewayRequestAmount: '1000.00',
    allowOrderBoundAttestation: true,
    pendingOrder: { invoice_number: 'INV-CUR-3', currency: 'BDT', amount: 1528 },
  });
  assert.equal(amtMismatch.ok, false);
  assert.equal(amtMismatch.error, 'AMOUNT_MISMATCH');

  // 5. Attested mode with matching BDT pendingOrder succeeds without inventing gateway currency
  const attestedOk = resolveCurrencyVerification({
    rawGatewayCurrency: undefined,
    gatewayAmount: 1528,
    gatewayRequestAmount: '1528.00',
    allowOrderBoundAttestation: true,
    pendingOrder: { invoice_number: 'INV-CUR-4', currency: 'BDT', amount: 1528 },
  });
  assert.equal(attestedOk.ok, true);
  assert.equal(attestedOk.currency, 'BDT');
  assert.equal(attestedOk.mode, 'ORDER_BOUND_ATTESTED_BDT');
});

test('verifyPayStationTransaction falls back from v2 HTTP 500 to v1 and rejects failed/pending/mismatched status', async () => {
  const calls: string[] = [];
  const resOk = await verifyPayStationTransaction('DKQ40Q4YKK', 'INV-V1V2-1', {
    baseUrl: 'https://sandbox.paystation.com.bd',
    merchantId: '104-1653730183',
    allowOrderBoundCurrencyAttestation: true,
    pendingOrder: { invoice_number: 'INV-V1V2-1', currency: 'BDT', amount: 1500 },
    fetchFn: (async (url: string) => {
      calls.push(url);
      if (url.includes('/v2/transaction-status')) {
        return new Response(JSON.stringify({ message: 'Server Error' }), { status: 500 });
      }
      return new Response(
        JSON.stringify({
          status_code: '200',
          status: 'success',
          data: {
            invoice_number: 'INV-V1V2-1',
            trx_status: 'successful',
            trx_id: 'DKQ40Q4YKK',
            request_amount: '1500.00',
            payment_amount: '1500.00',
            payment_method: 'bKash',
          },
        }),
        { status: 200 }
      );
    }) as any,
  });

  assert.equal(resOk.ok, true);
  assert.equal(resOk.verificationSource, 'transaction-status-v1');
  assert.equal(resOk.currencyVerificationMode, 'ORDER_BOUND_ATTESTED_BDT');
  assert.equal(resOk.trxId, 'DKQ40Q4YKK');
  assert.equal(calls.length, 2);

  // Processing / Failed must be rejected
  for (const st of ['processing', 'failed', 'cancelled']) {
    const resBad = await verifyPayStationTransaction('DKQ40Q4YKK', 'INV-V1V2-1', {
      baseUrl: 'https://sandbox.paystation.com.bd',
      merchantId: '104-1653730183',
      allowOrderBoundCurrencyAttestation: true,
      pendingOrder: { invoice_number: 'INV-V1V2-1', currency: 'BDT', amount: 1500 },
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            status_code: '200',
            data: {
              invoice_number: 'INV-V1V2-1',
              trx_status: st,
              trx_id: st === 'processing' ? '' : 'DKQ40Q4YKK',
              payment_amount: '1500.00',
            },
          }),
          { status: 200 }
        )) as any,
    });
    assert.equal(resBad.ok, false);
    assert.equal(resBad.error, 'TRANSACTION_NOT_VERIFIED');
  }
});

test('verifyPayStationTransaction cross-verifies Rocket numeric v2 trx_id against v1 and preserves fail-closed checks', async () => {
  const rocketTrx = '8KDPp48CCAH7X9uriCuAQAYqt8M=';
  const invoice = 'PLSCF27-MYA40CYH-5900';

  // 1. Real-world Rocket response: v2 returns internal integer 745227, v1 confirms exact string trx_id
  const calls: string[] = [];
  const resOk = await verifyPayStationTransaction(rocketTrx, invoice, {
    baseUrl: 'https://api.paystation.com.bd',
    merchantId: '104-1653730183',
    allowOrderBoundCurrencyAttestation: true,
    pendingOrder: { invoice_number: invoice, currency: 'BDT', amount: 1530 },
    fetchFn: (async (url: string) => {
      calls.push(url);
      if (url.includes('/v2/transaction-status')) {
        return new Response(
          JSON.stringify({
            status_code: '200',
            status: 'success',
            message: 'Transaction found',
            data: {
              invoice_number: invoice,
              trx_status: 'success',
              trx_id: 745227,
              trx_amount: 1530,
              request_amount: '1530.00',
              payment_amount: '1530.00',
              payment_method: 'Rocket',
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          status_code: '200',
          status: 'success',
          message: 'Transaction found',
          data: {
            invoice_number: invoice,
            trx_status: 'successful',
            trx_id: rocketTrx,
            request_amount: '1530.00',
            payment_amount: '1530.00',
            payment_method: 'Rocket',
          },
        }),
        { status: 200 }
      );
    }) as any,
  });

  assert.equal(resOk.ok, true);
  assert.equal(resOk.trxId, rocketTrx);
  assert.equal(resOk.amount, 1530);
  assert.equal(resOk.method, 'Rocket');
  assert.equal(resOk.verificationSource, 'transaction-status-v1');
  assert.equal(resOk.rawData?._v2_cross_verified, true);
  assert.equal(resOk.rawData?._gateway_internal_trx_id, '745227');
  assert.equal(calls.length, 2);

  // 2. Forged/mismatched non-numeric v2 trx_id must NOT trigger v1 bypass and must fail closed
  let v1Called = false;
  const resMismatchStr = await verifyPayStationTransaction(rocketTrx, invoice, {
    baseUrl: 'https://api.paystation.com.bd',
    merchantId: '104-1653730183',
    allowOrderBoundCurrencyAttestation: true,
    pendingOrder: { invoice_number: invoice, currency: 'BDT', amount: 1530 },
    fetchFn: (async (url: string) => {
      if (url.includes('/v2/transaction-status')) {
        return new Response(
          JSON.stringify({
            status_code: '200',
            data: {
              invoice_number: invoice,
              trx_status: 'success',
              trx_id: 'OTHER_REAL_TRX',
              payment_amount: '1530.00',
            },
          }),
          { status: 200 }
        );
      }
      v1Called = true;
      return new Response('{}', { status: 200 });
    }) as any,
  });
  assert.equal(resMismatchStr.ok, false);
  assert.equal(resMismatchStr.error, 'TRX_ID_MISMATCH');
  assert.equal(v1Called, false);

  // 3. Numeric v2 trx_id with mismatched v1 trx_id, amount, invoice, or status must fail closed
  for (const badV1 of [
    { invoice_number: invoice, trx_status: 'successful', trx_id: 'DIFFERENT=', payment_amount: '1530.00' },
    { invoice_number: invoice, trx_status: 'successful', trx_id: rocketTrx, payment_amount: '1500.00' },
    { invoice_number: 'OTHER-INV', trx_status: 'successful', trx_id: rocketTrx, payment_amount: '1530.00' },
    { invoice_number: invoice, trx_status: 'processing', trx_id: rocketTrx, payment_amount: '1530.00' },
  ]) {
    const resBad = await verifyPayStationTransaction(rocketTrx, invoice, {
      baseUrl: 'https://api.paystation.com.bd',
      merchantId: '104-1653730183',
      allowOrderBoundCurrencyAttestation: true,
      pendingOrder: { invoice_number: invoice, currency: 'BDT', amount: 1530 },
      fetchFn: (async (url: string) => {
        if (url.includes('/v2/transaction-status')) {
          return new Response(
            JSON.stringify({
              status_code: '200',
              data: { invoice_number: invoice, trx_status: 'success', trx_id: 745227, payment_amount: '1530.00' },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ status_code: '200', data: badV1 }), { status: 200 });
      }) as any,
    });
    assert.equal(resBad.ok, false);
    assert.equal(resBad.error, 'TRX_ID_MISMATCH');
  }

  // 4. Numeric v2 trx_id without expectedInvoiceNumber must fail closed
  const resNoInv = await verifyPayStationTransaction(rocketTrx, undefined, {
    baseUrl: 'https://api.paystation.com.bd',
    merchantId: '104-1653730183',
    allowOrderBoundCurrencyAttestation: true,
    fetchFn: (async () =>
      new Response(
        JSON.stringify({
          status_code: '200',
          data: { invoice_number: invoice, trx_status: 'success', trx_id: 745227, payment_amount: '1530.00' },
        }),
        { status: 200 }
      )) as any,
  });
  assert.equal(resNoInv.ok, false);
  assert.equal(resNoInv.error, 'TRX_ID_MISMATCH');

  // 5. v2 invoice mismatch must fail closed with INVOICE_MISMATCH before any v1 call
  let v1CalledOnInvMismatch = false;
  const resInvMismatch = await verifyPayStationTransaction(rocketTrx, invoice, {
    baseUrl: 'https://api.paystation.com.bd',
    merchantId: '104-1653730183',
    allowOrderBoundCurrencyAttestation: true,
    pendingOrder: { invoice_number: invoice, currency: 'BDT', amount: 1530 },
    fetchFn: (async (url: string) => {
      if (url.includes('/v2/transaction-status')) {
        return new Response(
          JSON.stringify({
            status_code: '200',
            data: { invoice_number: 'OTHER-INV', trx_status: 'success', trx_id: 745227, payment_amount: '1530.00' },
          }),
          { status: 200 }
        );
      }
      v1CalledOnInvMismatch = true;
      return new Response('{}', { status: 200 });
    }) as any,
  });
  assert.equal(resInvMismatch.ok, false);
  assert.equal(resInvMismatch.error, 'INVOICE_MISMATCH');
  assert.equal(v1CalledOnInvMismatch, false);
});

test('PayStation verifyWithSupabaseEdge surfaces server JSON message from FunctionsHttpError instead of generic non-2xx text', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: 'INVALID_PAYMENT_METHOD',
          message: 'Unsupported or unconfigured payment method: CyberSource',
        }),
        { status: 402, headers: { 'Content-Type': 'application/json' } }
      )) as any;

    const res = await PayStationService.verifyWithSupabaseEdge(
      'PLSCF-2027-C2061',
      'PLSCF27-MWXAQ713-3658',
      '7956821112996175204807',
      1018,
      'CyberSource'
    );

    assert.equal(res.success, false);
    assert.equal(res.rejected, true);
    assert.equal(res.error, 'Unsupported or unconfigured payment method: CyberSource');
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('20270412000000 migration prioritizes authoritative invoice_number over draft candidate registrationId collisions', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20270412000000_fix_rpc_verify_payment_invoice_priority.sql'),
    'utf8'
  );
  assert.match(sql, /WHERE invoice_number = v_invoice_hint/);
  assert.match(sql, /IF v_order_inv IS NULL AND v_invoice_hint IS NULL THEN/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_verify_payment\(text, text, text, numeric, text, text, jsonb\) TO service_role/);
});

test('PayStation recoverOrderByInvoice promotes cross-browser return without local pendingSession', async () => {
  const origFunctionsDesc = Object.getOwnPropertyDescriptor(supabase, 'functions');
  const invokedActions: any[] = [];
  try {
    Object.defineProperty(supabase, 'functions', {
      configurable: true,
      value: {
        invoke: async (_fnName: string, options: { body?: any }) => {
          const action = options?.body?.action;
          invokedActions.push(options?.body);
          if (action === 'transaction-status-v1') {
            return {
              data: {
                status_code: '200',
                status: 'success',
                data: {
                  invoice_number: 'PLSCF27-RECOVER-01',
                  trx_id: 'TRX-REC-99',
                  trx_status: 'successful',
                  payment_amount: '1527.00',
                  payment_method: 'bKash',
                },
              },
              error: null,
            };
          }
          if (action === 'verify-payment') {
            return {
              data: {
                success: true,
                verified: true,
                rpc_result: {
                  status: 'PROMOTED',
                  registration_id: 'PLSCF-2027-F8685',
                  qr_token: '68FI81',
                  order_type: 'registration',
                },
              },
              error: null,
            };
          }
          return { data: null, error: null };
        },
      },
    });

    const res = await PayStationService.recoverOrderByInvoice('PLSCF27-RECOVER-01', 'TRX-REC-99');
    assert.equal(res.recovered, true);
    assert.equal(res.registrationId, 'PLSCF-2027-F8685');
    assert.equal(res.qrToken, '68FI81');
    assert.equal(invokedActions[0]?.action, 'transaction-status-v1');
    assert.equal(invokedActions[1]?.action, 'verify-payment');
    assert.equal(invokedActions[1]?.invoice_number, 'PLSCF27-RECOVER-01');
  } finally {
    if (origFunctionsDesc) {
      Object.defineProperty(supabase, 'functions', origFunctionsDesc);
    } else {
      delete (supabase as any).functions;
    }
  }
});

test('formatPayStationGatewayFailureMessage returns clear bilingual guidance for duplicate, expired, and fallback failures', () => {
  const dupEn = formatPayStationGatewayFailureMessage('Duplicate for All Transactions', 'en', 'failed');
  assert.match(dupEn, /no money was charged/i);
  assert.match(dupEn, /30–60 seconds/i);
  assert.match(dupEn, /Try Again/i);

  const dupBn = formatPayStationGatewayFailureMessage('Duplicate for All Transactions', 'bn', 'failed');
  assert.match(dupBn, /৩০–৬০ সেকেন্ড/);
  assert.match(dupBn, /আবার চেষ্টা করুন/);

  const expEn = formatPayStationGatewayFailureMessage('Payment session expired on gateway', 'en', 'expired');
  assert.match(expEn, /session expired/i);
  assert.match(expEn, /no money was charged/i);

  const cancelEn = formatPayStationGatewayFailureMessage(null, 'en', 'cancelled');
  assert.match(cancelEn, /Payment was cancelled on PayStation gateway/i);

  const rawPassthroughEn = formatPayStationGatewayFailureMessage('Bank server maintenance window', 'en', 'failed');
  assert.match(rawPassthroughEn, /Bank server maintenance window/);
});

test('PayStationService persists retryCount in PendingPaymentSession and clears cleanly on clearPendingSession', () => {
  const memoryStorage = new Map<string, string>();
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => memoryStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memoryStorage.set(k, v);
      },
      removeItem: (k: string) => {
        memoryStorage.delete(k);
      },
    },
  };

  try {
    PayStationService.savePendingSession({
      type: 'registration',
      invoiceNumber: 'PLSCF27-RETRY-01',
      amount: 1500,
      formData: { fullName: 'Test User' } as any,
      createdAt: new Date().toISOString(),
      retryCount: 2,
    });

    const loaded = PayStationService.getPendingSession();
    assert.ok(loaded);
    assert.equal(loaded?.invoiceNumber, 'PLSCF27-RETRY-01');
    assert.equal(loaded?.retryCount, 2);

    PayStationService.clearPendingSession();
    assert.equal(PayStationService.getPendingSession(), null);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }
});
