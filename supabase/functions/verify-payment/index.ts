// @ts-nocheck
/// <reference path="../deno-ambient.d.ts" />
// ============================================================================
// supabase/functions/verify-payment/index.ts  — P0-3 Hardened
//
// SECURITY CONSTRAINTS ENFORCED HERE:
//   1. PAYSTATION_ALLOW_PAYMENT_FINALIZATION env secret MUST be exactly 'true'
//      to enable any payment confirmation. Defaults to disabled (fail-closed).
//   2. Currency: NEVER defaults a missing currency to 'BDT'. If PayStation
//      response is missing or returns a non-BDT currency, payment is rejected.
//   3. All credentials sourced from env secrets only; no hardcoded fallbacks.
//      Missing required secrets → 503 (fail closed, not silently degraded).
//   4. RPC errors are propagated (not silently ignored).
//   5. Sandbox bypass removed: isVerified=true bypass only allowed when
//      PAYSTATION_ENV=sandbox AND PAYSTATION_ALLOW_PAYMENT_FINALIZATION is NOT
//      'true' (sandbox simulation only, never production path).
//   6. CORS: Empty allowedOrigins → 403, not wildcard '*'.
// ============================================================================

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { computeAuthoritativeOrderAmount, resolveAuthoritativeDonationPrincipal } from './feeValidation.ts';
import { parseAllowlistedOrigins } from './callbackUrl.ts';
import { executeInitiatePayment } from './initiationHandler.ts';
import { verifyPayStationTransaction } from './statusClient.ts';
import { PendingOrderCurrencyBinding } from './currencyStrategy.ts';
import { resolvePayStationEnvironment, isCrossEnvironmentOrder } from './gatewayConfig.ts';

// ── Required env secrets (fail closed if missing or invalid) ─────────────────
const PAYSTATION_MERCHANT_ID = Deno.env.get('PAYSTATION_MERCHANT_ID');
const PAYSTATION_PASSWORD    = Deno.env.get('PAYSTATION_PASSWORD');
const gatewayEnvResolution   = resolvePayStationEnvironment(Deno.env.get('PAYSTATION_ENV'));
const PAYSTATION_ENV         = gatewayEnvResolution.env ?? 'production';
const PAYMENT_SIGNING_SECRET = Deno.env.get('PAYMENT_SIGNING_SECRET');

// CRITICAL: payment finalization disabled by default.
// Edge Function will only call payment-confirming RPCs when this is 'true'.
const ALLOW_PAYMENT_FINALIZATION = Deno.env.get('PAYSTATION_ALLOW_PAYMENT_FINALIZATION') === 'true';

// Explicitly attested BDT-only order binding when PayStation omits `currency` in status payloads.
// Must remain false in production unless merchant BDT settlement lock is verified.
const ALLOW_ORDER_BOUND_CURRENCY_ATTESTATION =
  Deno.env.get('PAYSTATION_ALLOW_ORDER_BOUND_CURRENCY_ATTESTATION') === 'true';

const ALLOWED_ORIGINS_RAW = Deno.env.get('APP_ALLOWED_ORIGINS') ?? '';
const allowedOrigins = parseAllowlistedOrigins(ALLOWED_ORIGINS_RAW, PAYSTATION_ENV);

const PAYSTATION_BASE_URL = gatewayEnvResolution.baseUrl ?? 'https://api.paystation.com.bd';

function normalizeGatewayMethodForPersistence(raw?: unknown): string {
  const m = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!m) return 'paystation';
  if (m.includes('bkash')) return 'bkash';
  if (m.includes('nagad')) return 'nagad';
  if (m.includes('rocket') || m.includes('dbbl')) return 'rocket';
  if (m.includes('upay')) return 'upay';
  if (m.includes('amex')) return 'amex';
  if (
    m.includes('cybersource') ||
    m.includes('visa') ||
    m.includes('master') ||
    m.includes('card') ||
    m.includes('sslcommerz')
  ) {
    return 'card';
  }
  return 'paystation';
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  headers: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

function getCorsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, merchantId',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Vary': 'Origin',
  };

  if (origin && allowedOrigins.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  // If origin is omitted or not in allowedOrigins: no Access-Control-Allow-Origin header (never wildcard '*')
  return headers;
}

function sanitizeGatewayStatusResponse(raw: any): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') {
    return { status_code: '500', status: 'error', message: 'Invalid gateway status payload.' };
  }
  const srcData = raw.data && typeof raw.data === 'object' ? raw.data : null;
  const gatewayReason =
    typeof srcData?.error_message === 'string' && srcData.error_message.trim()
      ? srcData.error_message.trim()
      : typeof srcData?.fail_reason === 'string' && srcData.fail_reason.trim()
      ? srcData.fail_reason.trim()
      : typeof srcData?.reason === 'string' && srcData.reason.trim()
      ? srcData.reason.trim()
      : undefined;
  return {
    status_code: raw.status_code ?? (srcData ? '200' : '500'),
    status: raw.status ?? 'unknown',
    message: typeof raw.message === 'string' ? raw.message : undefined,
    data: srcData
      ? {
          invoice_number: srcData.invoice_number ?? null,
          trx_id: srcData.trx_id ?? null,
          trx_status: srcData.trx_status ?? null,
          payment_amount: srcData.payment_amount ?? srcData.trx_amount ?? null,
          payment_method: srcData.payment_method ?? null,
          currency: srcData.currency ?? null,
          order_date_time: srcData.order_date_time ?? null,
          ...(gatewayReason ? { error_message: gatewayReason } : {}),
        }
      : null,
  };
}

async function generateHmacSha256Signature(
  regId: string,
  trxId: string,
  amount: number,
  secret: string
): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const data = enc.encode(`PLSCF:${regId.trim()}:${trxId.trim().toUpperCase()}:${amount}`);
  const buf  = await crypto.subtle.sign('HMAC', key, data);
  const hex  = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `SIG_HMAC256_${hex.substring(0, 32).toUpperCase()}`;
}

interface GatewayStatusVerification {
  ok: boolean;
  statusCode?: number;
  error?: string;
  message?: string;
  amount?: number;
  method?: string | null;
  currency?: string;
  trxId?: string;
  invoiceNumber?: string | null;
  rawData?: Record<string, unknown>;
}

async function loadPendingOrderBinding(
  sbAdmin: any,
  invoiceNumber?: string
): Promise<(PendingOrderCurrencyBinding & {
  order_type?: string | null;
  promoted_registration_id?: string | null;
  gateway_environment?: string | null;
  fees?: { donationAmount?: number; gatewayCharge?: number } | null;
}) | null> {
  const cleanInvoice = typeof invoiceNumber === 'string' ? invoiceNumber.trim() : '';
  if (!cleanInvoice || !sbAdmin) return null;
  try {
    const { data } = await sbAdmin
      .from('pending_orders')
      .select('invoice_number, currency, amount, fees, order_type, promoted_registration_id, gateway_environment')
      .eq('invoice_number', cleanInvoice)
      .maybeSingle();
    return data ?? null;
  } catch {
    return null;
  }
}

async function verifyGatewayTransactionStatus(
  trxId: string,
  expectedInvoiceNumber?: string,
  pendingOrder?: PendingOrderCurrencyBinding | null
): Promise<GatewayStatusVerification> {
  // Authoritative verification delegates to v2/v1 PayStation status client and
  // enforces exact status (`['success', 'successful'].includes(...)`), trx_id,
  // invoice_number, positive amount, and explicit/order-bound currency checks.
  const verified = await verifyPayStationTransaction(trxId, expectedInvoiceNumber, {
    baseUrl: PAYSTATION_BASE_URL,
    merchantId: PAYSTATION_MERCHANT_ID!,
    allowOrderBoundCurrencyAttestation: ALLOW_ORDER_BOUND_CURRENCY_ATTESTATION,
    pendingOrder,
  });

  if (!verified.ok) {
    return {
      ok: false,
      statusCode: verified.statusCode,
      error: verified.error,
      message: verified.message,
    };
  }

  const rawSt = String(verified.rawData?.trx_status || '').toLowerCase().trim();
  if (!['success', 'successful'].includes(rawSt)) {
    return {
      ok: false,
      statusCode: 402,
      error: 'TRANSACTION_NOT_VERIFIED',
      message: 'PayStation transaction status is not verified as successful.',
    };
  }

  return {
    ok: true,
    amount: verified.amount,
    method: verified.method,
    currency: verified.currency,
    trxId: verified.trxId,
    invoiceNumber: verified.invoiceNumber,
    rawData: verified.rawData,
  };
}

serve(async (req) => {
  const origin      = req.headers.get('origin');
  const corsHeaders = getCorsHeaders(origin);

  // Reject browser requests from disallowed origins while preserving origin-less
  // server-to-server PayStation IPN POSTs (F-16).
  if (origin && !allowedOrigins.includes(origin)) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  // Handle gateway healthcheck / ping probes or GET-based webhook verification
  if (req.method === 'GET') {
    const url = new URL(req.url);
    const invoiceFromUrl = url.searchParams.get('invoice_number') || url.searchParams.get('invoice');
    const trxIdFromUrl = url.searchParams.get('trx_id') || url.searchParams.get('trxId');
    const statusFromUrl = url.searchParams.get('trx_status') || url.searchParams.get('status');

    // If GET is carrying IPN/payment parameters, permit it to proceed to verification
    if (!invoiceFromUrl || (!trxIdFromUrl && !statusFromUrl)) {
      return jsonResponse({
        status: 'ok',
        service: 'plscf-paystation-ipn-webhook',
        message: 'PayStation IPN endpoint is active and accepting notifications.',
        timestamp: new Date().toISOString(),
      }, 200, corsHeaders);
    }
  } else if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  // ── Environment & Credential presence check (fail closed) ───────────────
  if (!gatewayEnvResolution.ok) {
    console.error('[verify-payment] Invalid or missing PAYSTATION_ENV secret.');
    return jsonResponse({
      success: false,
      error: gatewayEnvResolution.error || 'GATEWAY_ENV_INVALID',
      message: gatewayEnvResolution.message || 'Payment gateway environment is not configured.',
    }, 503, corsHeaders);
  }

  if (!PAYSTATION_MERCHANT_ID || !PAYSTATION_PASSWORD) {
    console.error('[verify-payment] PAYSTATION_MERCHANT_ID or PAYSTATION_PASSWORD env secret missing.');
    return jsonResponse({
      success: false,
      error:   'GATEWAY_CREDENTIALS_MISSING',
      message: 'Payment gateway credentials not configured. Contact administrator.',
    }, 503, corsHeaders);
  }

  if (!PAYMENT_SIGNING_SECRET) {
    console.error('[verify-payment] PAYMENT_SIGNING_SECRET env secret missing.');
    return jsonResponse({
      success: false,
      error:   'SIGNING_SECRET_MISSING',
      message: 'Payment signing secret not configured. Contact administrator.',
    }, 503, corsHeaders);
  }

  try {
    const rawBodyText = req.method === 'GET' ? '' : await req.text();
    let body: any = {};
    if (rawBodyText) {
      try {
        body = JSON.parse(rawBodyText);
      } catch {
        const params = new URLSearchParams(rawBodyText);
        body = Object.fromEntries(params.entries());
      }
    }

    // Merge URL search parameters as fallback (handles GET IPN callbacks or POSTs with query params)
    const reqUrl = new URL(req.url);
    if (!body.invoice_number && reqUrl.searchParams.has('invoice_number')) {
      body.invoice_number = reqUrl.searchParams.get('invoice_number');
    }
    if (!body.invoice_number && reqUrl.searchParams.has('invoice')) {
      body.invoice_number = reqUrl.searchParams.get('invoice');
    }
    if (!body.trx_id && reqUrl.searchParams.has('trx_id')) {
      body.trx_id = reqUrl.searchParams.get('trx_id');
    }
    if (!body.trx_id && reqUrl.searchParams.has('trxId')) {
      body.trx_id = reqUrl.searchParams.get('trxId');
    }
    if (!body.trx_status && reqUrl.searchParams.has('trx_status')) {
      body.trx_status = reqUrl.searchParams.get('trx_status');
    }
    if (!body.trx_status && reqUrl.searchParams.has('status')) {
      body.trx_status = reqUrl.searchParams.get('status');
    }
    if (!body.trx_amount && reqUrl.searchParams.has('trx_amount')) {
      body.trx_amount = reqUrl.searchParams.get('trx_amount');
    }
    if (!body.payment_method && reqUrl.searchParams.has('payment_method')) {
      body.payment_method = reqUrl.searchParams.get('payment_method');
    }

    const isDirectIpn = Boolean(
      body.invoice_number &&
      (body.trx_status || body.trx_id) &&
      !body.action &&
      !body.order
    );
    const action = body.action || (isDirectIpn ? 'ipn' : (body.order ? 'initiate-payment' : 'verify-payment'));

    // ────────────────────────────────────────────────────────────────────────
    // 1. ACTION: initiate-payment / create-payment
    // Enforces paymentEnabled === true, open flow checks, authoritative fees,
    // allowlisted callback URL, complete registration/donation payload, and
    // service_role pending_orders persistence prior to gateway invocation.
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'initiate-payment' || action === 'create-payment') {
      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !supabaseServiceKey) {
        return jsonResponse({ success: false, error: 'DB_CONFIG_MISSING', message: 'Database service credentials missing.' }, 503, corsHeaders);
      }

      const sbAdmin = createClient(supabaseUrl, supabaseServiceKey);
      const result = await executeInitiatePayment(body.order || body, {
        loadSettings: async () => {
          const { data: settingsRow, error: settingsErr } = await sbAdmin
            .from('system_settings')
            .select('value')
            .eq('key', 'portal_fee_settings')
            .maybeSingle();
          if (settingsErr) {
            console.error('[initiate-payment] Failed reading portal_fee_settings:', settingsErr.message);
            return { value: null, error: settingsErr.message };
          }
          return { value: settingsRow?.value ?? null };
        },
        upsertPendingOrder: async (row) => {
          const { error: orderUpsertErr } = await sbAdmin
            .from('pending_orders')
            .upsert(row, { onConflict: 'invoice_number' });
          if (orderUpsertErr) {
            console.error('[initiate-payment] Failed to persist pending_orders:', orderUpsertErr.message);
            return { error: orderUpsertErr.message };
          }
          return {};
        },
        recordInitiationResult: async (invoice, patch) => {
          const { error: patchErr } = await sbAdmin
            .from('pending_orders')
            .update({ ...patch, updated_at: new Date().toISOString() })
            .eq('invoice_number', invoice)
            .neq('status', 'paid');
          if (patchErr) {
            console.warn('[initiate-payment] Failed recording initiation metadata:', patchErr.message);
          }
        },
        fetchGateway: async (url, init) => {
          const res = await fetch(url, init);
          return { status: res.status, text: await res.text() };
        },
        config: {
          paystationEnv: PAYSTATION_ENV,
          paystationBaseUrl: PAYSTATION_BASE_URL,
          merchantId: PAYSTATION_MERCHANT_ID!,
          password: PAYSTATION_PASSWORD!,
          allowedOriginsRaw: ALLOWED_ORIGINS_RAW,
          allowPaymentFinalization: ALLOW_PAYMENT_FINALIZATION,
        },
      });

      return jsonResponse(result.body, result.status, corsHeaders);
    }

    // ────────────────────────────────────────────────────────────────────────
    // 1b. ACTION: record-donation (server-side replacement for anon donation fallback)
    // Strictly gated behind ALLOW_PAYMENT_FINALIZATION and currency check.
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'record-donation') {
      if (!ALLOW_PAYMENT_FINALIZATION) {
        return jsonResponse({
          success: false,
          error: 'PAYMENT_FINALIZATION_DISABLED',
          message: 'Live donation payment finalization is disabled.',
        }, 403, corsHeaders);
      }
      const { id, donor_name, mobile_number, email, purpose, payment_method, transaction_id, invoice_number, token, year } = body;
      if (!id || !transaction_id) {
        return jsonResponse({ success: false, error: 'INVALID_REQUEST', message: 'id and transaction_id are required.' }, 400, corsHeaders);
      }

      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !supabaseServiceKey) {
        return jsonResponse({ success: false, error: 'DB_CONFIG_MISSING' }, 503, corsHeaders);
      }
      const sbAdmin = createClient(supabaseUrl, supabaseServiceKey);
      const pendingOrder = await loadPendingOrderBinding(sbAdmin, invoice_number ? String(invoice_number) : undefined);
      if (pendingOrder && isCrossEnvironmentOrder(pendingOrder.gateway_environment, PAYSTATION_ENV)) {
        return jsonResponse({
          success: false,
          error: 'ENVIRONMENT_MISMATCH',
          message: 'Order belongs to a different gateway environment and cannot be finalized in the active mode.',
        }, 409, corsHeaders);
      }
      if (pendingOrder && pendingOrder.order_type && pendingOrder.order_type !== 'donation') {
        return jsonResponse({ success: false, error: 'ORDER_TYPE_MISMATCH', message: 'Invoice does not correspond to a donation order.' }, 400, corsHeaders);
      }
      if (pendingOrder?.promoted_registration_id) {
        const { data: existingDon } = await sbAdmin
          .from('donations')
          .select('*')
          .eq('id', String(pendingOrder.promoted_registration_id))
          .maybeSingle();
        if (existingDon) {
          return jsonResponse({ success: true, donation: existingDon }, 200, corsHeaders);
        }
      }

      const gwCheck = await verifyGatewayTransactionStatus(
        String(transaction_id),
        invoice_number ? String(invoice_number) : undefined,
        pendingOrder
      );
      if (!gwCheck.ok) {
        return jsonResponse({ success: false, error: gwCheck.error, message: gwCheck.message }, gwCheck.statusCode || 402, corsHeaders);
      }
      const { data: settingsRow } = await sbAdmin.from('system_settings').select('value').eq('key', 'portal_fee_settings').maybeSingle();
      if (!settingsRow?.value) {
        return jsonResponse({ success: false, error: 'FEE_SETTINGS_MISSING' }, 503, corsHeaders);
      }
      const resolvedMethod = normalizeGatewayMethodForPersistence(gwCheck.method || payment_method || 'bkash');
      const donEval = resolveAuthoritativeDonationPrincipal(
        settingsRow.value,
        gwCheck.amount!,
        resolvedMethod,
        pendingOrder?.fees ?? null
      );
      if (!donEval.valid) {
        return jsonResponse({ success: false, error: donEval.error, message: donEval.message }, 402, corsHeaders);
      }

      const { data: rpcData, error: rpcErr } = await sbAdmin.rpc('rpc_record_donation', {
        p_id: String(id),
        p_donor_name: String(donor_name || 'Donor'),
        p_mobile_number: String(mobile_number || ''),
        p_email: String(email || ''),
        p_amount: donEval.donationAmount!,
        p_purpose: String(purpose || 'General Reunion Fund'),
        p_payment_method: String(resolvedMethod),
        p_transaction_id: gwCheck.trxId!,
        p_gateway_invoice_number: invoice_number ? String(invoice_number) : null,
        p_token: token ? String(token) : null,
        p_year: Number(year || 2027),
      });
      if (rpcErr || !rpcData?.success) {
        return jsonResponse({ success: false, error: rpcErr?.code || 'RECORD_DONATION_FAILED', message: 'Could not record verified donation.' }, 402, corsHeaders);
      }
      if (invoice_number && rpcData?.donation?.id) {
        await sbAdmin
          .from('pending_orders')
          .update({
            status: 'paid',
            promoted_registration_id: String(rpcData.donation.id),
            transaction_id: gwCheck.trxId!,
            reconciled_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('invoice_number', String(invoice_number));
      }
      return jsonResponse({ success: true, donation: rpcData.donation }, 200, corsHeaders);
    }

    // ────────────────────────────────────────────────────────────────────────
    // 2. ACTION: transaction-status-v1
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'transaction-status-v1') {
      const invoiceNumber = body.invoice_number || body.invoiceNumber;
      if (!invoiceNumber) return jsonResponse({ success: false, error: 'invoice_number is required.' }, 400, corsHeaders);

      const formBody = new URLSearchParams();
      formBody.append('invoice_number', String(invoiceNumber));

      try {
        const statusRes  = await fetch(`${PAYSTATION_BASE_URL}/transaction-status`, {
          method: 'POST',
          headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'merchantId': PAYSTATION_MERCHANT_ID!,
          },
          body: formBody,
          signal: AbortSignal.timeout(10000),
        });
        return jsonResponse(sanitizeGatewayStatusResponse(await statusRes.json()), 200, corsHeaders);
      } catch (err: any) {
        console.error('[verify-payment transaction-status-v1 Error]', err);
        return jsonResponse({ success: false, error: 'GATEWAY_STATUS_UNAVAILABLE' }, 502, corsHeaders);
      }
    }

    // ────────────────────────────────────────────────────────────────────────
    // 3. ACTION: transaction-status-v2
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'transaction-status-v2') {
      const trxId = body.trxId || body.trx_id;
      if (!trxId) return jsonResponse({ success: false, error: 'trxId is required.' }, 400, corsHeaders);

      try {
        const statusRes = await fetch(`${PAYSTATION_BASE_URL}/v2/transaction-status`, {
          method: 'POST',
          headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'merchantId': PAYSTATION_MERCHANT_ID! },
          body: JSON.stringify({ trxId }),
          signal: AbortSignal.timeout(10000),
        });
        return jsonResponse(sanitizeGatewayStatusResponse(await statusRes.json()), 200, corsHeaders);
      } catch (err: any) {
        console.error('[verify-payment transaction-status-v2 Error]', err);
        return jsonResponse({ success: false, error: 'GATEWAY_STATUS_UNAVAILABLE' }, 502, corsHeaders);
      }
    }

    // ────────────────────────────────────────────────────────────────────────
    // 3a. ACTION: check-recovery-status (Public Non-PII Recovery Check)
    //     Authoritatively tells PaymentRecoveryBanner / PaymentModal whether
    //     an invoice is paid, superseded by a later paid registration for the
    //     same applicant, or already marked failed/cancelled — without returning PII.
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'check-recovery-status') {
      const invoice = String(body.invoiceNumber || body.invoice_number || '').trim();
      if (!invoice) {
        return jsonResponse({ success: false, error: 'INVALID_INVOICE', message: 'invoice_number is required.' }, 400, corsHeaders);
      }

      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !supabaseServiceKey) {
        return jsonResponse({ success: false, error: 'DB_CONFIG_MISSING' }, 503, corsHeaders);
      }
      const sbAdmin = createClient(supabaseUrl, supabaseServiceKey);

      try {
        const { data: orderRow, error: orderErr } = await sbAdmin
          .from('pending_orders')
          .select('invoice_number, order_type, status, gateway_status, payment_failure_reason, promoted_registration_id, gateway_environment, form_data, customer_phone, customer_name')
          .eq('invoice_number', invoice)
          .maybeSingle();

        if (orderErr || !orderRow) {
          return jsonResponse({
            success: true,
            found: false,
            invoice_number: invoice,
            order_status: 'unknown',
            gateway_status: 'unknown',
            is_paid: false,
            is_superseded_by_later_paid: false,
          }, 200, corsHeaders);
        }

        const isPaid = orderRow.status === 'paid' || Boolean(orderRow.promoted_registration_id);
        let isSuperseded = false;

        if (!isPaid && String(orderRow.order_type || 'registration') === 'registration') {
          const fd = (orderRow.form_data || {}) as Record<string, unknown>;
          const cat = String(fd.category || 'former').toLowerCase();
          const studentId = typeof fd.studentId === 'string' ? fd.studentId.trim().toUpperCase() : '';
          if (cat === 'current' && studentId) {
            const { data: existingCurrent } = await sbAdmin
              .from('registrations_2027')
              .select('id')
              .eq('payment_status', 'paid')
              .ilike('student_id', studentId)
              .limit(1)
              .maybeSingle();
            if (existingCurrent?.id) isSuperseded = true;
          } else {
            const rawPhone = String(fd.mobileNumber || orderRow.customer_phone || '').replace(/[^0-9]/g, '');
            const normPhone = rawPhone.startsWith('880') ? `0${rawPhone.slice(3)}` : rawPhone;
            const normName = String(fd.fullName || orderRow.customer_name || '').trim().replace(/\s+/g, ' ').toLowerCase();
            if (normPhone && normName) {
              const { data: phoneMatches } = await sbAdmin
                .from('registrations_2027')
                .select('id, full_name, mobile_number')
                .eq('payment_status', 'paid')
                .limit(20);
              if (Array.isArray(phoneMatches)) {
                isSuperseded = phoneMatches.some((r: any) => {
                  const rDigits = String(r.mobile_number || '').replace(/[^0-9]/g, '');
                  const rPhone = rDigits.startsWith('880') ? `0${rDigits.slice(3)}` : rDigits;
                  const rName = String(r.full_name || '').trim().replace(/\s+/g, ' ').toLowerCase();
                  return rPhone === normPhone && rName === normName;
                });
              }
            }
          }
        }

        let effectiveGwStatus = String(orderRow.gateway_status || '').toLowerCase().trim() || 'pending';
        let failureReason = typeof orderRow.payment_failure_reason === 'string' ? orderRow.payment_failure_reason : null;

        // If still unresolved and in matching environment, do one quick read-only gateway status check
        if (
          !isPaid &&
          !isSuperseded &&
          !['failed', 'cancelled', 'canceled', 'expired', 'initiation_failed'].includes(effectiveGwStatus) &&
          !isCrossEnvironmentOrder(orderRow.gateway_environment, PAYSTATION_ENV)
        ) {
          try {
            const formBody = new URLSearchParams();
            formBody.append('invoice_number', invoice);
            const statusRes = await fetch(`${PAYSTATION_BASE_URL}/transaction-status`, {
              method: 'POST',
              headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/x-www-form-urlencoded',
                'merchantId': PAYSTATION_MERCHANT_ID!,
              },
              body: formBody,
              signal: AbortSignal.timeout(6000),
            });
            const statusJson = await statusRes.json().catch(() => null);
            const rawSt = String(statusJson?.data?.trx_status || '').toLowerCase().trim();
            if (rawSt) {
              effectiveGwStatus = rawSt === 'canceled' ? 'cancelled' : rawSt;
              if (['failed', 'cancelled', 'expired'].includes(effectiveGwStatus)) {
                const rawDetail = String(statusJson?.data?.error_message || statusJson?.data?.fail_reason || '').trim();
                failureReason = rawDetail || `PayStation reported ${effectiveGwStatus}`;
                await sbAdmin
                  .from('pending_orders')
                  .update({
                    gateway_status: effectiveGwStatus,
                    payment_failure_reason: failureReason.slice(0, 400),
                    last_gateway_check_at: new Date().toISOString(),
                  })
                  .eq('invoice_number', invoice)
                  .neq('status', 'paid');
              }
            }
          } catch {
            // Non-blocking fallback to DB state
          }
        }

        return jsonResponse({
          success: true,
          found: true,
          invoice_number: invoice,
          order_status: isPaid ? 'paid' : String(orderRow.status || 'pending'),
          gateway_status: isPaid ? 'successful' : effectiveGwStatus,
          is_paid: isPaid,
          is_superseded_by_later_paid: isSuperseded,
          failure_reason: isPaid ? null : failureReason,
        }, 200, corsHeaders);
      } catch (err: any) {
        console.error('[check-recovery-status Error]', err);
        return jsonResponse({ success: false, error: 'RECOVERY_STATUS_UNAVAILABLE' }, 502, corsHeaders);
      }
    }

    // ────────────────────────────────────────────────────────────────────────
    // 3b. ACTION: record-payment-outcome
    //     Safely records non-paid return URL / timeout failure diagnostics
    //     on unpaid pending_orders without ever promoting to 'paid'.
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'record-payment-outcome') {
      const invoice = String(body.invoiceNumber || body.invoice_number || '').trim();
      const rawOutcome = String(body.outcomeStatus || body.outcome_status || '').toLowerCase().trim();
      const failureReason = String(body.failureReason || body.failure_reason || '').trim().slice(0, 400);

      if (!invoice) {
        return jsonResponse({ success: false, error: 'invoice_number is required.' }, 400, corsHeaders);
      }

      const allowedOutcomes = new Set(['failed', 'cancelled', 'canceled', 'expired', 'processing', 'initiation_failed']);
      if (!allowedOutcomes.has(rawOutcome)) {
        return jsonResponse({ success: false, error: 'INVALID_OUTCOME_STATUS' }, 400, corsHeaders);
      }

      const normalizedGatewayStatus = rawOutcome === 'canceled' ? 'cancelled' : rawOutcome;

      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !supabaseServiceKey) {
        return jsonResponse({ success: false, error: 'DB_CONFIG_MISSING', message: 'Database service credentials missing.' }, 503, corsHeaders);
      }
      const sbAdmin = createClient(supabaseUrl, supabaseServiceKey);

      try {
        const { data: existingOrder, error: fetchErr } = await sbAdmin
          .from('pending_orders')
          .select('invoice_number, status, gateway_status, payment_failure_reason, promoted_registration_id')
          .eq('invoice_number', invoice)
          .maybeSingle();

        if (fetchErr || !existingOrder) {
          return jsonResponse({ success: false, error: 'ORDER_NOT_FOUND' }, 404, corsHeaders);
        }

        // Never downgrade a paid or promoted booking
        if (existingOrder.status === 'paid' || existingOrder.promoted_registration_id) {
          return jsonResponse({
            success: true,
            already_paid: true,
            invoice_number: invoice,
            status: 'paid',
          }, 200, corsHeaders);
        }

        // Never overwrite an already-recorded failure/cancellation back to generic 'processing'
        const existingGw = String(existingOrder.gateway_status || '').toLowerCase().trim();
        const terminalUnpaidStatuses = new Set(['failed', 'cancelled', 'expired', 'initiation_failed']);
        if (normalizedGatewayStatus === 'processing' && terminalUnpaidStatuses.has(existingGw)) {
          return jsonResponse({
            success: true,
            invoice_number: invoice,
            gateway_status: existingGw,
            preserved_terminal_status: true,
          }, 200, corsHeaders);
        }

        const nowIso = new Date().toISOString();
        const nextFailureReason = failureReason || existingOrder.payment_failure_reason || null;
        const { error: updateErr } = await sbAdmin
          .from('pending_orders')
          .update({
            gateway_status: normalizedGatewayStatus,
            payment_failure_reason: nextFailureReason,
            last_gateway_check_at: nowIso,
            updated_at: nowIso,
          })
          .eq('invoice_number', invoice)
          .neq('status', 'paid');

        if (updateErr) {
          return jsonResponse({ success: false, error: updateErr.message }, 500, corsHeaders);
        }

        return jsonResponse({
          success: true,
          invoice_number: invoice,
          gateway_status: normalizedGatewayStatus,
        }, 200, corsHeaders);
      } catch (err: any) {
        console.error('[record-payment-outcome Error]', err);
        return jsonResponse({ success: false, error: 'RECORD_OUTCOME_FAILED' }, 500, corsHeaders);
      }
    }

    // ────────────────────────────────────────────────────────────────────────
    // 3c. ACTION: check-pending-order-status (Admin Authenticated)
    //     Authoritatively checks PayStation live status before allowing Admin
    //     edit/soft-delete. Auto-promotes delayed paid transactions via
    //     rpc_verify_payment so paid registrations are never deleted.
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'check-pending-order-status') {
      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !supabaseServiceKey) {
        return jsonResponse({ success: false, error: 'DB_CONFIG_MISSING', message: 'Database service credentials missing.' }, 503, corsHeaders);
      }
      const sbAdmin = createClient(supabaseUrl, supabaseServiceKey);

      const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
      const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (!jwt) {
        return jsonResponse({ success: false, error: 'UNAUTHORIZED', message: 'Admin authentication required.' }, 401, corsHeaders);
      }

      const { data: userData, error: userErr } = await sbAdmin.auth.getUser(jwt);
      if (userErr || !userData?.user) {
        return jsonResponse({ success: false, error: 'UNAUTHORIZED', message: 'Invalid or expired admin session.' }, 401, corsHeaders);
      }

      const { data: adminAcc, error: adminErr } = await sbAdmin
        .from('admin_accounts')
        .select('id, role, username, full_name')
        .eq('auth_user_id', userData.user.id)
        .maybeSingle();

      if (adminErr || !adminAcc) {
        return jsonResponse({ success: false, error: 'FORBIDDEN', message: 'Admin account authorization required.' }, 403, corsHeaders);
      }

      const invoice = String(body.invoiceNumber || body.invoice_number || '').trim();
      if (!invoice) {
        return jsonResponse({ success: false, error: 'INVALID_INVOICE', message: 'invoice_number is required.' }, 400, corsHeaders);
      }

      const { data: pendingOrder, error: orderErr } = await sbAdmin
        .from('pending_orders')
        .select('*')
        .eq('invoice_number', invoice)
        .maybeSingle();

      if (orderErr || !pendingOrder) {
        return jsonResponse({ success: false, error: 'ORDER_NOT_FOUND', message: 'Pending order not found.' }, 404, corsHeaders);
      }

      const createdAtMs = Date.parse(String(pendingOrder.created_at || ''));
      const orderAgeMinutes = Number.isFinite(createdAtMs)
        ? Math.max(0, Math.round(((Date.now() - createdAtMs) / 60000) * 10) / 10)
        : 0;

      // Already promoted/paid in DB
      if (pendingOrder.status === 'paid' || pendingOrder.promoted_registration_id) {
        return jsonResponse({
          success: true,
          invoice_number: invoice,
          is_paid: true,
          promoted: true,
          registration_id: pendingOrder.promoted_registration_id,
          gateway_status: 'successful',
          trx_id: pendingOrder.transaction_id || '',
          order_age_minutes: orderAgeMinutes,
          checked_at: new Date().toISOString(),
          safe_to_modify: false,
          safe_to_delete: false,
          message: 'Payment is already confirmed and promoted.',
        }, 200, corsHeaders);
      }

      if (isCrossEnvironmentOrder(pendingOrder.gateway_environment, PAYSTATION_ENV)) {
        return jsonResponse({
          success: false,
          error: 'CROSS_ENVIRONMENT_ORDER',
          invoice_number: invoice,
          gateway_status: pendingOrder.gateway_status || 'unknown',
          order_age_minutes: orderAgeMinutes,
          safe_to_modify: false,
          safe_to_delete: false,
          message: `Order belongs to ${pendingOrder.gateway_environment} environment while gateway is configured for ${PAYSTATION_ENV}.`,
        }, 409, corsHeaders);
      }

      try {
        const formBody = new URLSearchParams();
        formBody.append('invoice_number', invoice);
        const statusRes = await fetch(`${PAYSTATION_BASE_URL}/transaction-status`, {
          method: 'POST',
          headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'merchantId': PAYSTATION_MERCHANT_ID!,
          },
          body: formBody,
          signal: AbortSignal.timeout(10000),
        });
        let statusJson = await statusRes.json().catch(() => null);
        let rawData = statusJson?.data || {};
        let gwStatusRaw = String(rawData.trx_status || statusJson?.status || '').toLowerCase().trim();
        let gwTrxId = String(rawData.trx_id || pendingOrder.transaction_id || '').trim();
        let gwMethod = String(rawData.payment_method || '').trim();
        const nowIso = new Date().toISOString();

        // Fallback to v2 transaction-status by known trx_id if v1 returned an error or empty payload
        if ((!statusRes.ok || !gwStatusRaw || statusJson?.status_code !== '200') && pendingOrder.transaction_id) {
          try {
            const v2Res = await fetch(`${PAYSTATION_BASE_URL}/v2/transaction-status`, {
              method: 'POST',
              headers: {
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'merchantId': PAYSTATION_MERCHANT_ID!,
              },
              body: JSON.stringify({ trxId: String(pendingOrder.transaction_id).trim() }),
              signal: AbortSignal.timeout(8000),
            });
            const v2Json = await v2Res.json().catch(() => null);
            if (v2Json?.status_code === '200' && v2Json?.data) {
              const v2Invoice = String(v2Json.data.invoice_number || '').trim();
              if (!v2Invoice || v2Invoice === invoice) {
                statusJson = v2Json;
                rawData = v2Json.data;
                gwStatusRaw = String(rawData.trx_status || v2Json.status || '').toLowerCase().trim();
                gwTrxId = String(rawData.trx_id || pendingOrder.transaction_id || '').trim();
                gwMethod = String(rawData.payment_method || gwMethod || '').trim();
              }
            }
          } catch { /* retain v1 payload diagnostics */ }
        }

        let effectiveGwStatus = gwStatusRaw;
        if (!effectiveGwStatus && statusJson?.status_code && String(statusJson.status_code) !== '200') {
          const msgLower = String(statusJson?.message || '').toLowerCase();
          if (msgLower.includes('not found') || msgLower.includes('no transaction') || msgLower.includes('invalid')) {
            effectiveGwStatus = 'not_found';
          }
        }
        if (!effectiveGwStatus) effectiveGwStatus = 'unknown';

        const isGatewayPaidStatus = ['success', 'successful', 'paid', 'completed'].includes(effectiveGwStatus);

        // If gateway shows success or a transaction ID exists, run full dual verification & auto-promote!
        if (isGatewayPaidStatus || gwTrxId) {
          if (!gwTrxId) {
            const missingTrxMsg = `PayStation reported "${effectiveGwStatus}" without a transaction ID; cannot promote automatically yet.`;
            await sbAdmin
              .from('pending_orders')
              .update({
                gateway_status: 'successful',
                last_gateway_check_at: nowIso,
                payment_failure_reason: missingTrxMsg,
                updated_at: nowIso,
              })
              .eq('invoice_number', invoice)
              .neq('status', 'paid');

            return jsonResponse({
              success: false,
              error: 'MISSING_TRX_ID',
              invoice_number: invoice,
              is_paid: false,
              promoted: false,
              gateway_paid: true,
              gateway_status: 'successful',
              trx_id: '',
              order_age_minutes: orderAgeMinutes,
              checked_at: nowIso,
              safe_to_modify: false,
              safe_to_delete: false,
              message: missingTrxMsg,
            }, 422, corsHeaders);
          }

          if (!ALLOW_PAYMENT_FINALIZATION) {
            return jsonResponse({
              success: false,
              error: 'PAYMENT_FINALIZATION_DISABLED',
              invoice_number: invoice,
              is_paid: false,
              promoted: false,
              gateway_paid: isGatewayPaidStatus,
              gateway_status: isGatewayPaidStatus ? 'successful' : effectiveGwStatus,
              trx_id: gwTrxId,
              order_age_minutes: orderAgeMinutes,
              checked_at: nowIso,
              safe_to_modify: false,
              safe_to_delete: false,
              message: 'PayStation returned a transaction, but live payment finalization is disabled on this server.',
            }, 403, corsHeaders);
          }

          const gwCheck = await verifyGatewayTransactionStatus(gwTrxId, invoice, pendingOrder);
          if (!gwCheck.ok || !gwCheck.trxId || !gwCheck.amount) {
            if (isGatewayPaidStatus) {
              const verifyErrMsg = gwCheck.message || 'PayStation verification failed.';
              await sbAdmin
                .from('pending_orders')
                .update({
                  gateway_status: 'successful',
                  transaction_id: gwTrxId,
                  last_gateway_check_at: nowIso,
                  payment_failure_reason: `Gateway verification blocked: ${verifyErrMsg}`.slice(0, 400),
                  updated_at: nowIso,
                })
                .eq('invoice_number', invoice)
                .neq('status', 'paid');

              return jsonResponse({
                success: false,
                error: gwCheck.error || 'GATEWAY_VERIFICATION_FAILED',
                invoice_number: invoice,
                is_paid: false,
                promoted: false,
                gateway_paid: true,
                gateway_status: 'successful',
                trx_id: gwTrxId,
                order_age_minutes: orderAgeMinutes,
                checked_at: nowIso,
                safe_to_modify: false,
                safe_to_delete: false,
                message: `PayStation status is "${effectiveGwStatus}" (Trx: ${gwTrxId}), but verification failed: ${verifyErrMsg}`,
              }, gwCheck.statusCode || 422, corsHeaders);
            }
          } else {
            const verifiedMethod = normalizeGatewayMethodForPersistence(gwCheck.method || gwMethod || 'paystation');
            const sig = await generateHmacSha256Signature(invoice, gwCheck.trxId, gwCheck.amount, PAYMENT_SIGNING_SECRET!);
            const { data: rpcRes, error: rpcErr } = await sbAdmin.rpc('rpc_verify_payment', {
              p_reg_id: invoice,
              p_trx_id: gwCheck.trxId,
              p_method: verifiedMethod,
              p_amount: gwCheck.amount,
              p_signature: sig,
              p_verified_by: `ADMIN_GATEWAY_CHECK:${adminAcc.username}`,
              p_pending_data: { gatewayInvoiceNumber: invoice },
            });
            if (!rpcErr && rpcRes && rpcRes.success !== false) {
              return jsonResponse({
                success: true,
                invoice_number: invoice,
                is_paid: true,
                promoted: true,
                registration_id: rpcRes.registration_id || rpcRes.donation_id,
                gateway_status: 'successful',
                trx_id: gwCheck.trxId,
                order_age_minutes: orderAgeMinutes,
                checked_at: nowIso,
                safe_to_modify: false,
                safe_to_delete: false,
                message: 'PayStation confirmed successful payment and automatically finalized booking.',
              }, 200, corsHeaders);
            }

            const promoErrCode = rpcRes?.error || rpcErr?.code || 'PROMOTION_FAILED';
            const promoErrMsg = rpcRes?.message || rpcErr?.message || 'Database promotion failed.';
            console.error(`[check-pending-order-status] Promotion failed for ${invoice} (${gwCheck.trxId}):`, promoErrCode, promoErrMsg);
            await sbAdmin
              .from('pending_orders')
              .update({
                gateway_status: 'successful',
                transaction_id: gwCheck.trxId,
                last_gateway_check_at: nowIso,
                payment_failure_reason: `Promotion blocked: ${promoErrMsg}`.slice(0, 400),
                updated_at: nowIso,
              })
              .eq('invoice_number', invoice)
              .neq('status', 'paid');

            return jsonResponse({
              success: false,
              error: promoErrCode,
              invoice_number: invoice,
              is_paid: false,
              promoted: false,
              gateway_paid: true,
              gateway_status: 'successful',
              trx_id: gwCheck.trxId,
              order_age_minutes: orderAgeMinutes,
              checked_at: nowIso,
              safe_to_modify: false,
              safe_to_delete: false,
              message: `PayStation confirmed payment (Trx: ${gwCheck.trxId}), but finalizing registration failed: ${promoErrMsg}`,
            }, promoErrCode === 'DUPLICATE_REGISTRATION' || promoErrCode === 'DUPLICATE_TRANSACTION' ? 409 : 422, corsHeaders);
          }
        }

        const rawFailureText = String(
          rawData?.error_message ||
          rawData?.fail_reason ||
          (statusJson?.message && statusJson.message !== 'Transaction found' ? statusJson.message : '') ||
          `PayStation gateway status: ${effectiveGwStatus}`
        ).trim();
        const failureNote = ['failed', 'cancelled', 'canceled', 'expired', 'not_found'].includes(effectiveGwStatus)
          ? rawFailureText.slice(0, 400)
          : (pendingOrder.payment_failure_reason || null);

        const existingGwStatus = String(pendingOrder.gateway_status || '').toLowerCase().trim();
        const isExistingTerminalUnpaid = ['failed', 'cancelled', 'expired', 'initiation_failed'].includes(existingGwStatus);
        const shouldPreserveExistingFailure = isExistingTerminalUnpaid && !['failed', 'cancelled', 'canceled', 'expired', 'not_found', 'success', 'successful', 'paid', 'completed'].includes(effectiveGwStatus);
        const nextGatewayStatus = shouldPreserveExistingFailure
          ? existingGwStatus
          : (effectiveGwStatus === 'canceled' ? 'cancelled' : effectiveGwStatus);

        await sbAdmin
          .from('pending_orders')
          .update({
            gateway_status: nextGatewayStatus,
            last_gateway_check_at: nowIso,
            ...(failureNote ? { payment_failure_reason: failureNote } : {}),
            updated_at: nowIso,
          })
          .eq('invoice_number', invoice)
          .neq('status', 'paid');

        const isDefinitiveUnpaid = ['failed', 'cancelled', 'canceled', 'expired', 'not_found', 'initiation_failed'].includes(effectiveGwStatus);
        const isStaleProcessing = effectiveGwStatus === 'processing' && orderAgeMinutes >= 15;
        const isActiveProcessing = effectiveGwStatus === 'processing' && orderAgeMinutes < 15;
        const safeToModify = !gwTrxId && (isDefinitiveUnpaid || orderAgeMinutes >= 15);
        const safeToDelete = !gwTrxId && (isDefinitiveUnpaid || isStaleProcessing);

        return jsonResponse({
          success: true,
          invoice_number: invoice,
          is_paid: false,
          promoted: false,
          gateway_status: effectiveGwStatus === 'canceled' ? 'cancelled' : effectiveGwStatus,
          trx_id: gwTrxId,
          order_age_minutes: orderAgeMinutes,
          checked_at: nowIso,
          safe_to_modify: safeToModify,
          safe_to_delete: safeToDelete,
          failure_reason: failureNote,
          message: safeToDelete
            ? 'Verified unpaid with PayStation.'
            : isActiveProcessing
            ? 'Order is actively processing (under 15 minutes old); deletion is blocked until settlement.'
            : 'Gateway status requires verification before modification or deletion.',
        }, 200, corsHeaders);
      } catch (err: any) {
        console.error('[check-pending-order-status Error]', err);
        return jsonResponse({
          success: false,
          error: 'GATEWAY_STATUS_UNAVAILABLE',
          invoice_number: invoice,
          safe_to_modify: false,
          safe_to_delete: false,
          message: err?.message || 'Unable to verify payment status with PayStation. Operations paused for safety.',
        }, 502, corsHeaders);
      }
    }

    // ────────────────────────────────────────────────────────────────────────
    // 4. ACTION: ipn — Instant Payment Notification from PayStation
    // Payment finalization guard + mandatory server-to-server gateway check.
    // Never trusts IPN body amount/status/currency alone.
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'ipn' || isDirectIpn) {
      const { invoice_number, trx_status, trx_id, trx_amount, order_date_time, payment_method, reference } = body;

      console.log(`[IPN] invoice=${invoice_number} status=${trx_status} trx=${trx_id}`);

      if (!invoice_number || !trx_id) {
        return jsonResponse({ status: 'error', error: 'MISSING_IPN_FIELDS', message: 'invoice_number and trx_id are required.' }, 400, corsHeaders);
      }

      // ── Payment finalization guard ────────────────────────────────────────
      if (!ALLOW_PAYMENT_FINALIZATION) {
        console.warn('[IPN] Payment finalization is DISABLED. IPN acknowledged but NOT processed.');
        return jsonResponse({ status: 'success', note: 'finalization_disabled' }, 200, corsHeaders);
      }

      if (body.currency !== undefined && body.currency !== null && String(body.currency) !== 'BDT') {
        return jsonResponse({ status: 'error', error: 'CURRENCY_MISMATCH', message: `Unexpected IPN currency: ${body.currency}` }, 402, corsHeaders);
      }

      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

      if (!supabaseUrl || !supabaseServiceKey) {
        console.error('[IPN] Supabase service role credentials missing.');
        return jsonResponse({ status: 'error', message: 'DB credentials missing' }, 503, corsHeaders);
      }

      const supabase = createClient(supabaseUrl, supabaseServiceKey);
      const pendingOrder = await loadPendingOrderBinding(supabase, String(invoice_number));
      if (pendingOrder && isCrossEnvironmentOrder(pendingOrder.gateway_environment, PAYSTATION_ENV)) {
        return jsonResponse({
          status: 'error',
          error: 'ENVIRONMENT_MISMATCH',
          message: 'IPN order belongs to a different gateway environment and cannot be processed in the active mode.',
        }, 409, corsHeaders);
      }

      // Verify authoritatively against PayStation status API using server credentials
      const gwCheck = await verifyGatewayTransactionStatus(
        String(trx_id),
        String(invoice_number),
        pendingOrder
      );
      if (!gwCheck.ok) {
        return jsonResponse({ status: 'error', error: gwCheck.error, message: gwCheck.message }, gwCheck.statusCode || 402, corsHeaders);
      }

      if (trx_amount !== undefined && trx_amount !== null && trx_amount !== '') {
        const reportedAmt = Number(trx_amount);
        if (!Number.isFinite(reportedAmt) || Math.abs(reportedAmt - gwCheck.amount!) > 0.01) {
          return jsonResponse({
            status: 'error',
            error: 'AMOUNT_MISMATCH',
            message: `IPN trx_amount (${trx_amount}) disagrees with PayStation gateway (${gwCheck.amount}).`,
          }, 402, corsHeaders);
        }
      }
      const verifiedMethod = normalizeGatewayMethodForPersistence(gwCheck.method || payment_method || 'paystation');
      const { data: ipnRes, error: ipnErr } = await supabase.rpc('rpc_handle_paystation_ipn', {
        p_invoice_number:  String(invoice_number).trim(),
        p_trx_id:          gwCheck.trxId!,
        p_amount:          gwCheck.amount!,
        p_method:          String(verifiedMethod),
        p_order_date_time: String(order_date_time || new Date().toISOString()),
        p_reference:       reference ? String(reference) : null,
        p_raw_payload:     { ipn: body, gateway_verified: gwCheck.rawData },
      });

      if (ipnErr) {
        console.error('[IPN RPC Error]', ipnErr);
        return jsonResponse({ status: 'error', error: ipnErr.code || 'RPC_ERROR', message: ipnErr.message }, 500, corsHeaders);
      }

      if (ipnRes && ipnRes.success === false) {
        console.error('[IPN RPC Returned Error]', ipnRes);
        return jsonResponse({ status: 'error', error: ipnRes.error || 'IPN_VERIFICATION_FAILED', message: ipnRes.message }, 402, corsHeaders);
      }

      return jsonResponse({ status: 'success', result: ipnRes }, 200, corsHeaders);
    }

    // ────────────────────────────────────────────────────────────────────────
    // 4b. ACTION: reconcile-pending-orders — Server-side recovery for paid
    // orders whose client redirect & IPN were interrupted (runs via pg_cron / admin)
    // ────────────────────────────────────────────────────────────────────────
    if (action === 'reconcile-pending-orders') {
      if (!ALLOW_PAYMENT_FINALIZATION) {
        return jsonResponse({
          success: false,
          error: 'PAYMENT_FINALIZATION_DISABLED',
          message: 'Live payment finalization is currently disabled.',
        }, 403, corsHeaders);
      }

      const supabaseUrl        = Deno.env.get('SUPABASE_URL');
      const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!supabaseUrl || !supabaseServiceKey) {
        return jsonResponse({ success: false, error: 'DB_CONFIG_MISSING' }, 503, corsHeaders);
      }

      const sbAdmin = createClient(supabaseUrl, supabaseServiceKey);
      const authHeader = req.headers.get('authorization') || '';
      const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
      const cronSecret = Deno.env.get('RECONCILE_CRON_SECRET');
      const providedCronSecret = (req.headers.get('x-reconcile-secret') || '').trim();
      const isCronAuthorized = Boolean(cronSecret && providedCronSecret && providedCronSecret === cronSecret);

      if (!isCronAuthorized) {
        if (!bearerToken) {
          return jsonResponse({ success: false, error: 'UNAUTHORIZED' }, 401, corsHeaders);
        }

        // Allow service_role key directly or an authenticated admin user
        if (bearerToken !== supabaseServiceKey) {
          const { data: userData, error: userErr } = await sbAdmin.auth.getUser(bearerToken);
          if (userErr || !userData?.user) {
            return jsonResponse({ success: false, error: 'UNAUTHORIZED' }, 401, corsHeaders);
          }
          const { data: adminRow } = await sbAdmin
            .from('admin_accounts')
            .select('id, role')
            .eq('auth_user_id', userData.user.id)
            .maybeSingle();
          if (!adminRow) {
            return jsonResponse({ success: false, error: 'FORBIDDEN' }, 403, corsHeaders);
          }
        }
      }

      const cutoffIso = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
      // Skip orders created < 45s ago to avoid racing active checkouts in progress
      const minAgeIso = new Date(Date.now() - 45 * 1000).toISOString();
      const recentWindowIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();

      // Pool 1: Newly created pending orders (last 30m) to catch interrupted client redirects promptly
      const { data: recentRows, error: recentErr } = await sbAdmin
        .from('pending_orders')
        .select('invoice_number, amount, currency, order_type, gateway_environment, gateway_status, payment_failure_reason, fees, created_at')
        .eq('status', 'pending')
        .is('promoted_registration_id', null)
        .gte('created_at', recentWindowIso)
        .lte('created_at', minAgeIso)
        .order('created_at', { ascending: false })
        .limit(7);

      if (recentErr) {
        return jsonResponse({ success: false, error: recentErr.message }, 500, corsHeaders);
      }

      const recentInvoices = new Set((recentRows || []).map((r: any) => String(r.invoice_number)));
      const remainingSlots = Math.max(1, 15 - recentInvoices.size);

      // Pool 2: Round-robin scan of older pending orders (up to 48h), ordered by last_gateway_check_at ASC NULLS FIRST
      // to ensure all pending orders cycle cleanly without unnecessary updated_at churn.
      const { data: olderRows, error: olderErr } = await sbAdmin
        .from('pending_orders')
        .select('invoice_number, amount, currency, order_type, gateway_environment, gateway_status, payment_failure_reason, fees, created_at')
        .eq('status', 'pending')
        .is('promoted_registration_id', null)
        .gte('created_at', cutoffIso)
        .lte('created_at', minAgeIso)
        .order('last_gateway_check_at', { ascending: true, nullsFirst: true })
        .limit(remainingSlots + recentInvoices.size);

      if (olderErr) {
        return jsonResponse({ success: false, error: olderErr.message }, 500, corsHeaders);
      }

      const candidateRows: any[] = [...(recentRows || [])];
      for (const row of (olderRows || [])) {
        if (!recentInvoices.has(String(row.invoice_number)) && candidateRows.length < 15) {
          candidateRows.push(row);
        }
      }

      let checked = 0;
      let promoted = 0;
      const results: Array<{ invoice_number: string; status: string; registration_id?: string }> = [];

      for (const row of candidateRows) {
        if (isCrossEnvironmentOrder(row.gateway_environment, PAYSTATION_ENV)) continue;
        if (checked > 0) {
          // Pace gateway status checks (150ms) to respect PayStation rate limits
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        checked++;

        try {
          const formBody = new URLSearchParams();
          formBody.append('invoice_number', String(row.invoice_number));
          const statusRes = await fetch(`${PAYSTATION_BASE_URL}/transaction-status`, {
            method: 'POST',
            headers: {
              'Accept': 'application/json',
              'Content-Type': 'application/x-www-form-urlencoded',
              'merchantId': PAYSTATION_MERCHANT_ID!,
            },
            body: formBody,
            signal: AbortSignal.timeout(8000),
          });
          const statusJson = await statusRes.json().catch(() => null);
          const rawSt = String(statusJson?.data?.trx_status || '').toLowerCase().trim();
          const trxId = String(statusJson?.data?.trx_id || '').trim();

          if (!['success', 'successful'].includes(rawSt) || !trxId) {
            const nowCheckIso = new Date().toISOString();
            const existingGwStatus = String(row.gateway_status || '').toLowerCase().trim();
            const isExistingTerminalUnpaid = ['failed', 'cancelled', 'expired', 'initiation_failed'].includes(existingGwStatus);
            const isIncomingTerminalUnpaid = ['failed', 'cancelled', 'canceled', 'expired'].includes(rawSt);

            const normalizedSt = rawSt === 'canceled' ? 'cancelled' : rawSt;
            const nextGwStatus = !rawSt
              ? (existingGwStatus || null)
              : isExistingTerminalUnpaid && !isIncomingTerminalUnpaid
              ? existingGwStatus
              : normalizedSt;

            const rawDetail = String(statusJson?.data?.error_message || statusJson?.data?.fail_reason || '').trim();
            const safeMsg =
              rawDetail ||
              (statusJson?.message && statusJson.message !== 'Transaction found' ? String(statusJson.message) : '') ||
              `Gateway reported ${normalizedSt}`;

            try {
              await sbAdmin
                .from('pending_orders')
                .update({
                  last_gateway_check_at: nowCheckIso,
                  ...(nextGwStatus ? { gateway_status: nextGwStatus } : {}),
                  ...(isIncomingTerminalUnpaid
                    ? {
                        payment_failure_reason: (
                          rawDetail ||
                          row.payment_failure_reason ||
                          safeMsg
                        ).slice(0, 400),
                      }
                    : {}),
                })
                .eq('invoice_number', String(row.invoice_number))
                .eq('status', 'pending');
            } catch { /* non-blocking diagnostics update */ }
            continue;
          }

          const gwCheck = await verifyGatewayTransactionStatus(
            trxId,
            String(row.invoice_number),
            row
          );
          if (!gwCheck.ok) {
            try {
              await sbAdmin
                .from('pending_orders')
                .update({
                  last_gateway_check_at: new Date().toISOString(),
                  gateway_status: 'successful',
                  transaction_id: trxId,
                  payment_failure_reason: `Gateway verification blocked: ${gwCheck.message || gwCheck.error || 'rejected'}`.slice(0, 400),
                })
                .eq('invoice_number', String(row.invoice_number))
                .eq('status', 'pending');
            } catch { /* non-blocking diagnostics update */ }
            continue;
          }

          const verifiedMethod = normalizeGatewayMethodForPersistence(gwCheck.method || 'paystation');
          const sig = await generateHmacSha256Signature(
            String(row.invoice_number),
            gwCheck.trxId!,
            gwCheck.amount!,
            PAYMENT_SIGNING_SECRET!
          );
          // rpc_verify_payment -> rpc_promote_pending_order_to_registration handles
          // both 'registration' and 'donation' order types atomically & idempotently.
          const { data: rpcRes, error: rpcErr } = await sbAdmin.rpc('rpc_verify_payment', {
            p_reg_id: String(row.invoice_number),
            p_trx_id: gwCheck.trxId!,
            p_method: verifiedMethod,
            p_amount: gwCheck.amount!,
            p_signature: sig,
            p_verified_by: 'PAYSTATION_RECONCILER',
            p_pending_data: { gatewayInvoiceNumber: String(row.invoice_number).trim() },
          });
          if (rpcErr) {
            console.warn(`[reconcile-pending-orders] RPC error for ${row.invoice_number}:`, rpcErr.message);
            try {
              await sbAdmin
                .from('pending_orders')
                .update({
                  last_gateway_check_at: new Date().toISOString(),
                  gateway_status: 'successful',
                  transaction_id: gwCheck.trxId!,
                  payment_failure_reason: `Promotion error: ${rpcErr.message}`.slice(0, 400),
                })
                .eq('invoice_number', String(row.invoice_number))
                .eq('status', 'pending');
            } catch { /* non-blocking diagnostics update */ }
          } else if (rpcRes && rpcRes.success !== false) {
            promoted++;
            results.push({
              invoice_number: row.invoice_number,
              status: row.order_type === 'donation' ? 'PROMOTED_DONATION' : 'PROMOTED',
              registration_id: rpcRes.registration_id || rpcRes.donation_id,
            });
          } else if (rpcRes?.error) {
            console.warn(`[reconcile-pending-orders] Promotion skipped for ${row.invoice_number}: ${rpcRes.error} — ${rpcRes.message || ''}`);
            try {
              await sbAdmin
                .from('pending_orders')
                .update({
                  last_gateway_check_at: new Date().toISOString(),
                  gateway_status: 'successful',
                  transaction_id: gwCheck.trxId!,
                  payment_failure_reason: `Promotion blocked: ${rpcRes.message || rpcRes.error}`.slice(0, 400),
                })
                .eq('invoice_number', String(row.invoice_number))
                .eq('status', 'pending');
            } catch { /* non-blocking diagnostics update */ }
          }
        } catch (err) {
          console.warn(`[reconcile-pending-orders] Error checking ${row.invoice_number}:`, err);
        }
      }

      return jsonResponse({ success: true, checked, promoted, results }, 200, corsHeaders);
    }

    // ────────────────────────────────────────────────────────────────────────
    // 5. ACTION: verify-payment (Client return redirect verification)
    // ────────────────────────────────────────────────────────────────────────
    const { registration_id, invoice_number, trx_id, payment_method } = body;

    // ── Payment finalization guard ──────────────────────────────────────────
    if (!ALLOW_PAYMENT_FINALIZATION) {
      return jsonResponse({
        success: false,
        error:   'PAYMENT_FINALIZATION_DISABLED',
        message: 'Live payment finalization is currently disabled. Please contact the administrator.',
      }, 403, corsHeaders);
    }

    if (!trx_id) {
      return jsonResponse({ success: false, error: 'INVALID_TRX_ID', message: 'trx_id is required.' }, 400, corsHeaders);
    }

    if (!registration_id && !invoice_number) {
      return jsonResponse({ success: false, error: 'INVALID_REQUEST', message: 'registration_id or invoice_number is required.' }, 400, corsHeaders);
    }

    const supabaseUrl        = Deno.env.get('SUPABASE_URL');
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseServiceKey) {
      return jsonResponse({ success: false, error: 'DB credentials missing.' }, 503, corsHeaders);
    }

    const supabase = createClient(supabaseUrl, supabaseServiceKey);
    const pendingOrder = await loadPendingOrderBinding(
      supabase,
      invoice_number ? String(invoice_number) : undefined
    );
    if (pendingOrder && isCrossEnvironmentOrder(pendingOrder.gateway_environment, PAYSTATION_ENV)) {
      return jsonResponse({
        success: false,
        error: 'ENVIRONMENT_MISMATCH',
        message: 'Order belongs to a different gateway environment and cannot be verified in the active mode.',
      }, 409, corsHeaders);
    }

    const gwCheck = await verifyGatewayTransactionStatus(
      String(trx_id),
      invoice_number ? String(invoice_number) : undefined,
      pendingOrder
    );
    if (!gwCheck.ok) {
      return jsonResponse({ success: false, error: gwCheck.error, message: gwCheck.message }, gwCheck.statusCode || 402, corsHeaders);
    }

    const verifiedAmount = gwCheck.amount!;
    const verifiedMethod = normalizeGatewayMethodForPersistence(gwCheck.method || payment_method || 'paystation');

    const serverSignature = await generateHmacSha256Signature(
      String(registration_id || invoice_number),
      gwCheck.trxId!,
      verifiedAmount,
      PAYMENT_SIGNING_SECRET!
    );
    const pendingHint = invoice_number ? { gatewayInvoiceNumber: String(invoice_number).trim() } : null;
    const { data: rpcRes, error: rpcErr } = await supabase.rpc('rpc_verify_payment', {
      p_reg_id:       String(registration_id || invoice_number),
      p_trx_id:       gwCheck.trxId!,
      p_method:       verifiedMethod,
      p_amount:       verifiedAmount,
      p_signature:    serverSignature,
      p_verified_by:  'PAYSTATION_EDGE_FUNCTION',
      p_pending_data: pendingHint,
    });

    if (rpcErr) {
      console.error('[verify-payment RPC Error]', rpcErr);
      return jsonResponse({
        success: false,
        error:   rpcErr.code || 'RPC_ERROR',
        message: rpcErr.message || 'Database verification failed.',
      }, 500, corsHeaders);
    }

    if (rpcRes && rpcRes.success === false) {
      return jsonResponse({
        success: false,
        error:   rpcRes.error || 'VERIFICATION_FAILED',
        message: rpcRes.message || 'Payment verification rejected by database.',
      }, 402, corsHeaders);
    }

    return jsonResponse({
      success:   true,
      verified:  true,
      status:    'paid',
      trx_id:    gwCheck.trxId!,
      amount:    verifiedAmount,
      method:    verifiedMethod,
      signature: serverSignature,
      timestamp: new Date().toISOString(),
      rpc_result: rpcRes,
    }, 200, corsHeaders);

  } catch (err: any) {
    console.error('[verify-payment Unhandled Error]', err);
    return jsonResponse({ success: false, error: 'INTERNAL_PAYMENT_ERROR', message: 'Internal payment processing error.' }, 500, corsHeaders);
  }
});
