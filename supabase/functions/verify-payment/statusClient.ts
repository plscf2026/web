import {
  resolveCurrencyVerification,
  CurrencyVerificationMode,
  PendingOrderCurrencyBinding,
} from './currencyStrategy.ts';

export type GatewayStatusSource = 'v2/transaction-status' | 'transaction-status-v1';

export interface GatewayStatusQueryResult {
  ok: boolean;
  statusCode?: number;
  error?: string;
  message?: string;
  amount?: number;
  method?: string | null;
  currency?: 'BDT';
  currencyVerificationMode?: CurrencyVerificationMode;
  verificationSource?: GatewayStatusSource;
  trxId?: string;
  invoiceNumber?: string | null;
  rawData?: Record<string, unknown>;
}

export interface VerifyGatewayStatusDeps {
  baseUrl: string;
  merchantId: string;
  allowOrderBoundCurrencyAttestation: boolean;
  fetchFn?: typeof fetch;
  pendingOrder?: PendingOrderCurrencyBinding | null;
}

export async function verifyPayStationTransaction(
  trxId: string,
  expectedInvoiceNumber: string | undefined,
  deps: VerifyGatewayStatusDeps
): Promise<GatewayStatusQueryResult> {
  const cleanTrx = trxId.trim();
  if (!cleanTrx) {
    return { ok: false, statusCode: 400, error: 'INVALID_TRX_ID', message: 'Transaction ID is required.' };
  }

  const doFetch = deps.fetchFn || fetch;
  let data: any = null;
  let source: GatewayStatusSource = 'v2/transaction-status';
  let needV1Fallback = false;

  // 1. Official PayStation v2 Transaction Status API (by trxId)
  try {
    const v2Res = await doFetch(`${deps.baseUrl}/v2/transaction-status`, {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'merchantId': deps.merchantId,
      },
      body: JSON.stringify({ trxId: cleanTrx }),
    });
    const v2Text = await v2Res.text();
    try {
      data = JSON.parse(v2Text);
    } catch {
      data = null;
    }

    // PayStation Sandbox `/v2/transaction-status` can return HTTP 500 Server Error
    // even for completed transactions; fall back cleanly to official `/transaction-status` v1
    // only when an authoritative invoice_number is available to cross-verify.
    if (!v2Res.ok || !data || typeof data.status_code !== 'string') {
      if (v2Res.status >= 500 && expectedInvoiceNumber) {
        needV1Fallback = true;
      } else {
        return {
          ok: false,
          statusCode: 502,
          error: 'GATEWAY_ERROR',
          message: `PayStation v2 status returned HTTP ${v2Res.status}.`,
        };
      }
    }
  } catch (err: any) {
    if (expectedInvoiceNumber) {
      needV1Fallback = true;
    } else {
      return {
        ok: false,
        statusCode: 502,
        error: 'GATEWAY_UNREACHABLE',
        message: err?.message || 'Failed to verify transaction with PayStation.',
      };
    }
  }

  // 2. Official PayStation v1 Transaction Status API fallback (by invoice_number)
  if (needV1Fallback && expectedInvoiceNumber) {
    source = 'transaction-status-v1';
    try {
      const formBody = new URLSearchParams();
      formBody.append('invoice_number', expectedInvoiceNumber.trim());
      const v1Res = await doFetch(`${deps.baseUrl}/transaction-status`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'merchantId': deps.merchantId,
        },
        body: formBody,
      });
      data = await v1Res.json();
    } catch (err: any) {
      return {
        ok: false,
        statusCode: 502,
        error: 'GATEWAY_UNREACHABLE',
        message: err?.message || 'Failed to verify transaction with PayStation v1 status.',
      };
    }
  }

  const rawTrxStatus = typeof data?.data?.trx_status === 'string' ? data.data.trx_status.toLowerCase().trim() : '';
  if (data?.status_code !== '200' || !data?.data || !['success', 'successful'].includes(rawTrxStatus)) {
    return {
      ok: false,
      statusCode: 402,
      error: 'TRANSACTION_NOT_VERIFIED',
      message: 'PayStation transaction could not be verified or is not in Success status.',
    };
  }

  const gatewayAmount = Number(data.data.payment_amount ?? data.data.trx_amount);
  if (!Number.isFinite(gatewayAmount) || gatewayAmount <= 0) {
    return {
      ok: false,
      statusCode: 402,
      error: 'INVALID_AMOUNT',
      message: 'PayStation transaction amount is missing or invalid.',
    };
  }

  let effectiveData: any = data.data;
  let gatewayInternalTrxId: string | null = null;
  let v2CrossVerified = false;

  const gwInvoice = data.data.invoice_number ? String(data.data.invoice_number).trim() : null;
  if (expectedInvoiceNumber && gwInvoice && gwInvoice !== expectedInvoiceNumber.trim()) {
    return {
      ok: false,
      statusCode: 402,
      error: 'INVOICE_MISMATCH',
      message: 'PayStation transaction invoice does not match the requested order.',
    };
  }

  let gwTrxId = data.data.trx_id !== undefined && data.data.trx_id !== null ? String(data.data.trx_id).trim() : '';
  if (!gwTrxId || gwTrxId.toUpperCase() !== cleanTrx.toUpperCase()) {
    const cleanInvoice = expectedInvoiceNumber ? expectedInvoiceNumber.trim() : '';
    const isNumericOrEmptyV2Trx =
      !gwTrxId || typeof data.data.trx_id === 'number' || /^\d+$/.test(gwTrxId);

    // PayStation's v2 `/v2/transaction-status` can return its internal numeric row ID
    // (observed for Rocket, e.g. `745227`) instead of the provider `trx_id` string shown
    // in the dashboard and returned by v1 `/transaction-status`. Cross-verify strictly
    // against v1 by authoritative `invoice_number` and require exact agreement on status,
    // invoice_number, amount, and provider trx_id before accepting.
    const canCrossVerifyV1 =
      source === 'v2/transaction-status' &&
      Boolean(cleanInvoice) &&
      gwInvoice === cleanInvoice &&
      isNumericOrEmptyV2Trx;

    if (!canCrossVerifyV1) {
      return {
        ok: false,
        statusCode: 402,
        error: 'TRX_ID_MISMATCH',
        message: 'PayStation returned a missing or mismatched transaction ID.',
      };
    }

    let v1Json: any = null;
    try {
      const formBody = new URLSearchParams();
      formBody.append('invoice_number', cleanInvoice);
      const v1Res = await doFetch(`${deps.baseUrl}/transaction-status`, {
        method: 'POST',
        headers: {
          'Accept': 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'merchantId': deps.merchantId,
        },
        body: formBody,
      });
      if (!v1Res.ok) {
        return {
          ok: false,
          statusCode: 502,
          error: 'GATEWAY_ERROR',
          message: `PayStation v1 cross-verification returned HTTP ${v1Res.status}.`,
        };
      }
      v1Json = await v1Res.json();
    } catch (err: any) {
      return {
        ok: false,
        statusCode: 502,
        error: 'GATEWAY_UNREACHABLE',
        message: err?.message || 'Failed to cross-verify transaction with PayStation v1 status.',
      };
    }

    const v1Data = v1Json?.data;
    const v1Status = typeof v1Data?.trx_status === 'string' ? v1Data.trx_status.toLowerCase().trim() : '';
    const v1Invoice = v1Data?.invoice_number ? String(v1Data.invoice_number).trim() : '';
    const v1TrxId = v1Data?.trx_id !== undefined && v1Data?.trx_id !== null ? String(v1Data.trx_id).trim() : '';
    const v1Amount = Number(v1Data?.payment_amount ?? v1Data?.trx_amount);

    const v1Agrees =
      v1Json?.status_code === '200' &&
      Boolean(v1Data) &&
      ['success', 'successful'].includes(v1Status) &&
      v1Invoice === cleanInvoice &&
      Boolean(v1TrxId) &&
      v1TrxId.toUpperCase() === cleanTrx.toUpperCase() &&
      Number.isFinite(v1Amount) &&
      v1Amount > 0 &&
      Math.abs(v1Amount - gatewayAmount) <= 0.01;

    if (!v1Agrees) {
      return {
        ok: false,
        statusCode: 402,
        error: 'TRX_ID_MISMATCH',
        message: 'PayStation returned a missing or mismatched transaction ID.',
      };
    }

    gatewayInternalTrxId = gwTrxId || null;
    v2CrossVerified = true;
    source = 'transaction-status-v1';
    gwTrxId = v1TrxId;
    effectiveData = {
      ...data.data,
      ...v1Data,
      currency: v1Data.currency ?? data.data.currency,
      request_amount: v1Data.request_amount ?? data.data.request_amount,
      payment_method: v1Data.payment_method || data.data.payment_method,
    };
  }

  const currencyOutcome = resolveCurrencyVerification({
    rawGatewayCurrency: effectiveData.currency,
    gatewayAmount,
    gatewayRequestAmount: effectiveData.request_amount,
    allowOrderBoundAttestation: deps.allowOrderBoundCurrencyAttestation,
    pendingOrder: deps.pendingOrder,
  });

  if (!currencyOutcome.ok) {
    return {
      ok: false,
      statusCode: currencyOutcome.statusCode || 402,
      error: currencyOutcome.error,
      message: currencyOutcome.message,
    };
  }

  return {
    ok: true,
    amount: gatewayAmount,
    method: effectiveData.payment_method ? String(effectiveData.payment_method) : null,
    currency: currencyOutcome.currency,
    currencyVerificationMode: currencyOutcome.mode,
    verificationSource: source,
    trxId: gwTrxId,
    invoiceNumber: gwInvoice,
    rawData: {
      ...effectiveData,
      _verification_source: source,
      _currency_verification_mode: currencyOutcome.mode,
      ...(v2CrossVerified
        ? {
            _v2_cross_verified: true,
            _gateway_internal_trx_id: gatewayInternalTrxId,
          }
        : {}),
    },
  };
}
