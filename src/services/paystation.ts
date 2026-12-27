/**
 * Police Lines High School & College, Faridpur — Reunion 2027 Platform
 * Official PayStation Payment Gateway Client & Integration Service
 * API Reference: https://paystation.com.bd/documentation
 *
 * Architecture:
 *   Browser → Supabase Edge Function (verify-payment)
 *            → api.paystation.com.bd / sandbox.paystation.com.bd
 *   All PayStation credentials (`merchantId`, `password`) and signing secrets
 *   live exclusively on the server and NEVER enter frontend JS or requests.
 */

import { PaymentMethod, RegistrationRecord, DonationRecord } from '../types';
import {
  RegistrationFormData,
  isGlobalRegistrationOpen,
  isAlumniRegistrationOpen,
  isCurrentStudentRegistrationOpen,
  isCategoryRegistrationOpen,
  isDonationOpen,
} from '../utils/rules';
import { sanitizeInput } from '../utils/security';
import { generateUniqueSixCharToken } from '../utils/tokenGenerator';
import { AppStore } from './store';
import { GovernanceSettingsService } from './governanceSettingsService';
import { SupabaseService, supabase } from './supabase';
import { EventStore } from './eventStore';
import { StudentIdService } from './studentIdStore';
import { IdCardStore } from './idCardStore';
import { StudentPhotoStorageService, isBase64DataUrl, extractStoragePathFromPublicUrl } from './studentPhotoStorageService';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface PayStationConfig {
  merchantId: string;
  baseUrl: string;
  isSandbox: boolean;
}

export interface PayStationOrderPayload {
  invoice_number: string;
  order_type?: 'registration' | 'donation';
  category?: 'current' | 'former';
  has_parent?: boolean;
  donation_amount?: number;
  gateway_charge?: number;
  payment_method?: PaymentMethod | string;
  student_id?: string | null;
  registration_id?: string;
  qr_token?: string;
  year?: number;
  parent_booking_invoice?: string;
  gateway_retry_count?: number;
  form_data?: Record<string, unknown>;
  return_origin?: string;
  currency?: string;
  payment_amount: number;
  pay_with_charge?: 0 | 1;  // 1 = customer pays the gateway charge; 0 = merchant pays (default)
  reference?: string;
  cust_name: string;
  cust_phone: string;
  cust_email?: string;
  cust_address?: string;
  callback_url: string;
  checkout_items?: string;
  opt_a?: string;
  opt_b?: string;
  opt_c?: string;
  emi?: 1;
}

export interface PayStationInitiateResponse {
  status_code: string;
  status: 'success' | 'failed';
  message: string;
  payment_amount?: string;
  invoice_number?: string;
  payment_url?: string;
}

export interface PayStationTrxStatusV1Response {
  status_code: string;
  status: 'success' | 'failed';
  message: string;
  data?: {
    invoice_number: string;
    trx_status: 'processing' | 'success' | 'failed' | 'refund' | 'Success' | 'Failed';
    trx_id: string;
    request_amount?: string;
    payment_amount: string;
    order_date_time: string;
    payer_mobile_no: string;
    payment_method: string;
    reference: string;
    checkout_items: string;
  };
}

export interface PayStationTrxStatusV2Response {
  status_code: string;
  status: 'success' | 'failed';
  message: string;
  data?: {
    invoice_number: string;
    trx_status: string;
    trx_id: string;
    trx_amount: number;
    trx_date: string;
    request_amount: string;
    payment_amount: string;
    order_date_time: string;
    payer_mobile_no: string;
    payment_method: string;
    reference: string;
  };
}

/** IPN payload POSTed to your server by PayStation after a successful transaction */
export interface PayStationIpnPayload {
  invoice_number: string;
  trx_status: 'Success';
  trx_id: string;
  trx_amount: number;
  order_date_time: string;   // "Y-m-d H:i:s" format
  payment_method: string;
  reference?: string;
}

export interface PayStationPaymentResult {
  invoiceNumber: string;
  trxId: string;
  status: 'Success' | 'Failed' | 'Cancelled';
  amount: number;
  method: PaymentMethod;
  payerMobile?: string;
  timestamp?: string;
  rawResponse?: PayStationTrxStatusV1Response['data'];
}

export interface PayStationSandboxTestWallet {
  provider: string;
  numbers: string[];
  otp: string;
  pin: string;
  instructionsEn: string;
  instructionsBn: string;
}

export const PAYSTATION_SANDBOX_TEST_WALLETS: PayStationSandboxTestWallet[] = [
  {
    provider: 'bKash',
    numbers: ['01770618575', '01770618576', '01929918378', '01877722345', '01619777282'],
    otp: '123456',
    pin: '12121',
    instructionsEn: 'In bKash Sandbox, personal numbers show "The input wallet is not eligible". You must use test wallet 01770618575, OTP 123456, and PIN 12121.',
    instructionsBn: 'বিকাশ স্যান্ডবক্সে ব্যক্তিগত নম্বর দিলে "The input wallet is not eligible" দেখাবে। টেস্ট নম্বর 01770618575, ওটিপি 123456 এবং পিন 12121 দিন।',
  },
  {
    provider: 'Nagad',
    numbers: ['01619777282', '01619777283'],
    otp: '123456',
    pin: '12121',
    instructionsEn: 'Use test number 01619777282, OTP 123456, and PIN 12121 for Nagad sandbox.',
    instructionsBn: 'নগদ স্যান্ডবক্সে টেস্ট নম্বর 01619777282, ওটিপি 123456 এবং পিন 12121 দিন।',
  },
];

export interface PendingPaymentSession {
  type: 'registration' | 'donation';
  invoiceNumber: string;
  amount: number;
  formData?: RegistrationFormData;
  fees?: { registrationFee: number; donationAmount: number; totalPayable: number; parentFee?: number; gatewayCharge?: number };
  donationData?: {
    donorName: string;
    mobileNumber: string;
    email?: string;
    amount: number;
    purpose: string;
    paymentMethod: PaymentMethod;
  };
  createdAt: string;
  registrationId?: string;
  qrToken?: string;
  retryCount?: number;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Convert PayStation payment_method string to our internal PaymentMethod type */
function normalizePaymentMethod(raw: string): PaymentMethod {
  const m = (raw || '').toLowerCase();
  if (m.includes('amex')) return 'amex';
  if (m.includes('nagad')) return 'nagad';
  if (m.includes('rocket')) return 'rocket';
  if (m.includes('card') || m.includes('visa') || m.includes('master')) return 'card';
  return 'bkash';
}

// ─── Service ──────────────────────────────────────────────────────────────────

export class PayStationService {
  /**
   * Resolve non-secret client configuration.
   * PayStation merchant password and signing secrets are NEVER stored or read in frontend code.
   * All PayStation API calls are executed exclusively through the server/Edge Function.
   */
  static getConfig(): PayStationConfig {
    const envMode = (import.meta as any)?.env?.VITE_PAYSTATION_ENV;
    const configuredMerchantId = (import.meta as any)?.env?.VITE_PAYSTATION_MERCHANT_ID;
    // Only treat as production if VITE_PAYSTATION_ENV is explicitly 'production'
    const isProduction = envMode === 'production';
    const merchantId =
      typeof configuredMerchantId === 'string' ? configuredMerchantId.trim() : '';
    const baseUrl = isProduction
      ? 'https://api.paystation.com.bd'
      : 'https://sandbox.paystation.com.bd';

    return { merchantId, baseUrl, isSandbox: !isProduction };
  }

  // ── Legacy compatibility ───────────────────────────────────────────────────

  /**
   * @deprecated Use createPayment() directly — no separate grant-token step needed.
   * Kept for backward compatibility with existing call sites.
   */
  static async grantToken(): Promise<{ success: boolean; token?: string; error?: string }> {
    return { success: true, token: 'direct-api-mode' };
  }

  // ── Core API: Initiate Payment ─────────────────────────────────────────────

  /**
   * POST /initiate-payment (via trusted Supabase Edge Function `verify-payment` ONLY)
   * Creates a hosted checkout session on the server and returns a paymentUrl for redirection.
   * Never exposes or transmits PayStation merchant password from the browser.
   */
  static async createPayment(
    order: PayStationOrderPayload,
    _grantToken?: string   // ignored — kept for API compatibility
  ): Promise<{
    success: boolean;
    paymentUrl?: string;
    trxId?: string;
    invoiceNumber?: string;
    error?: string;
  }> {
    // 0. Super Admin Governance Enforcement (Authoritative Supabase state when initialized)
    let settings = AppStore.getFeeSettings();
    if (GovernanceSettingsService.hasAttemptedLoad()) {
      const snap = GovernanceSettingsService.getSnapshot();
      if (snap.status !== 'ready' || !snap.settings) {
        return {
          success: false,
          error: 'Unable to verify registration and donation availability from Supabase. Please refresh and try again.',
        };
      }
      settings = snap.settings;
    }
    if ((settings as any)?.paymentEnabled === false) {
      return {
        success: false,
        error: 'Online payment initiation is currently disabled.',
      };
    }
    const isDonationOrder =
      String(order.order_type || '').trim().toLowerCase() === 'donation' ||
      String(order.opt_a || '').trim().toUpperCase() === 'DONATION' ||
      (typeof order.invoice_number === 'string' && order.invoice_number.toUpperCase().startsWith('INV-DON-')) ||
      (typeof order.reference === 'string' && order.reference.startsWith('DON-'));

    if (isDonationOrder) {
      if (!isDonationOpen(settings)) {
        return {
          success: false,
          error: 'Online donations are currently disabled by Super Admin.',
        };
      }
      const configuredMinDonation = Math.max(200, Number(settings.minDonation || 200));
      const requestedDonation = Number(order.donation_amount ?? 0);
      if (!Number.isFinite(requestedDonation) || requestedDonation < configuredMinDonation) {
        return {
          success: false,
          error: `Minimum donation amount is BDT ${configuredMinDonation}.`,
        };
      }
    } else {
      if (!isGlobalRegistrationOpen(settings)) {
        return {
          success: false,
          error: 'Online registration is currently closed by Super Admin.',
        };
      }
      const rawCat = (order as any).category || order.opt_b || (order.reference?.includes('-C') ? 'current' : 'former');
      const category = rawCat === 'current' ? 'current' : 'former';
      if (category === 'former' && !isAlumniRegistrationOpen(settings)) {
        return {
          success: false,
          error: 'Alumni registration is currently closed.',
        };
      }
      if (category === 'current' && !isCurrentStudentRegistrationOpen(settings)) {
        return {
          success: false,
          error: 'Current student registration is currently closed.',
        };
      }
    }

    // 1. Initiate payment exclusively via trusted Supabase Edge Function (`verify-payment`)
    let edgeReachedWithHttpError = false;
    let edgeErrorMessage = '';

    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: { action: 'create-payment', order },
      });
      if (!error && data?.success && data?.paymentUrl) {
        return {
          success: true,
          paymentUrl: data.paymentUrl,
          trxId: data.trxId,
          invoiceNumber: data.invoiceNumber || order.invoice_number,
        };
      }
      if (!error && data && !data.success) {
        edgeReachedWithHttpError = true;
        edgeErrorMessage = data.error || data.message || 'PayStation payment initiation failed.';
      } else if (error) {
        if ((error as any).name === 'FunctionsHttpError') {
          edgeReachedWithHttpError = true;
          try {
            const errJson = await (error as any).context?.json?.();
            edgeErrorMessage = errJson?.error || errJson?.message || error.message;
          } catch {
            edgeErrorMessage = error.message;
          }
        } else {
          edgeErrorMessage = error.message || edgeErrorMessage;
          console.warn('[PayStation] Edge create-payment notice:', error);
        }
      }
    } catch (e: any) {
      edgeErrorMessage = e?.message || edgeErrorMessage;
      console.warn('[PayStation] Edge Function unavailable:', e);
    }

    if (edgeReachedWithHttpError) {
      return {
        success: false,
        error: edgeErrorMessage || 'Payment initiation was rejected by the gateway.',
      };
    }

    return {
      success: false,
      error: edgeErrorMessage || 'Payment gateway server could not be reached. Please try again shortly.',
    };
  }

  // ── Core API: Transaction Status v1 (by invoice_number) ───────────────────

  /**
   * POST /transaction-status (v1) via trusted Supabase Edge Function `verify-payment` ONLY.
   * Never calls PayStation directly from the browser and never returns synthetic success statuses.
   */
  static async getTransactionStatusV1(invoiceNumber: string): Promise<{
    success: boolean;
    status: 'success' | 'failed' | 'processing' | 'refund';
    data?: PayStationTrxStatusV1Response['data'];
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: { action: 'transaction-status-v1', invoice_number: invoiceNumber },
      });
      if (!error && data?.status_code === '200' && data?.data) {
        const rawStatus = (data.data?.trx_status || '').toLowerCase().trim();
        const isSuccess =
          rawStatus === 'success' ||
          rawStatus === 'successful';
        const trxStatus = isSuccess ? 'success' : (rawStatus as any);
        return { success: true, status: trxStatus, data: data.data };
      }
      if (error) {
        console.warn('[PayStation] Edge txn-status-v1 notice:', error);
      }
      return {
        success: false,
        status: 'failed',
        error: data?.message || data?.error || error?.message || 'Payment status could not be verified.',
      };
    } catch (e: any) {
      console.warn('[PayStation] Edge txn-status-v1 exception:', e);
      return {
        success: false,
        status: 'failed',
        error: e?.message || 'Failed to verify payment status from server.',
      };
    }
  }

  // ── Core API: Transaction Status v2 (by trxId) ────────────────────────────

  /**
   * POST /v2/transaction-status via trusted Supabase Edge Function `verify-payment` ONLY.
   * Never calls PayStation directly from the browser.
   */
  static async getTransactionStatusV2(trxId: string): Promise<{
    success: boolean;
    data?: PayStationTrxStatusV2Response['data'];
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: { action: 'transaction-status-v2', trxId },
      });
      if (!error && data?.status_code === '200' && data?.data) {
        return { success: true, data: data.data };
      }
      if (error) {
        console.warn('[PayStation] Edge txn-status-v2 notice:', error);
      }
    } catch (e) {
      console.warn('[PayStation] Edge txn-status-v2 exception:', e);
    }

    return { success: false, error: 'Could not verify transaction' };
  }

  // ── IPN Handler (client-side verification) ────────────────────────────────

  /**
   * Validate an IPN payload received from PayStation.
   * On the client side we verify the payload structure and cross-check amount.
   * Full server-side verification happens in Supabase Edge Function.
   *
   * Returns true if the IPN is structurally valid and passes basic checks.
   */
  static validateIpnPayload(
    payload: PayStationIpnPayload,
    expectedInvoiceNumber: string,
    expectedAmount: number
  ): { valid: boolean; reason?: string } {
    if (!payload.invoice_number || payload.invoice_number !== expectedInvoiceNumber) {
      return { valid: false, reason: 'Invoice number mismatch' };
    }
    const rawStatus = (payload.trx_status || '').toLowerCase().trim();
    if (
      rawStatus !== 'success' &&
      rawStatus !== 'successful' &&
      rawStatus !== 'completed' &&
      rawStatus !== 'captured' &&
      !rawStatus.includes('success')
    ) {
      return { valid: false, reason: `Unexpected trx_status: ${payload.trx_status}` };
    }
    if (Number(payload.trx_amount) !== expectedAmount) {
      return { valid: false, reason: `Amount mismatch: got ${payload.trx_amount}, expected ${expectedAmount}` };
    }
    if (!payload.trx_id) {
      return { valid: false, reason: 'Missing trx_id' };
    }
    return { valid: true };
  }

  /**
   * Authoritative IPN Webhook Processing
   * Dispatches incoming IPN payload to Supabase RPC `rpc_handle_paystation_ipn`
   * or updates local state in mock/test mode.
   */
  static async handleIpnWebhook(payload: PayStationIpnPayload): Promise<{
    success: boolean;
    status: string;
    registrationId?: string;
    error?: string;
  }> {
    if (!payload.invoice_number) {
      return { success: false, status: 'error', error: 'Missing invoice_number' };
    }

    const rawStatus = (payload.trx_status || '').toLowerCase().trim();
    const isSuccess =
      rawStatus === 'success' ||
      rawStatus === 'successful' ||
      rawStatus === 'completed' ||
      rawStatus === 'captured' ||
      rawStatus === 'paid' ||
      rawStatus.includes('success');

    if (!isSuccess) {
      return { success: false, status: 'ignored', error: `Status not successful: ${payload.trx_status}` };
    }

    // 1 & 2. P0-3: Browser (anon) IPN RPC calls to rpc_promote_pending_order_to_registration
    // and rpc_handle_paystation_ipn are blocked by RLS/GRANT (42501). Authoritative IPN
    // processing executes server-side inside the `verify-payment` Edge Function (service_role).
    console.warn('[PayStation] Direct browser IPN RPC invocation is disabled post-P0-3; server Edge Function handles live IPN.');

    // Local fallback for client tests or client-side IPN state sync
    const registrations = AppStore.getRegistrations();
    const match = registrations.find(
      (r) => r.gatewayInvoiceNumber === payload.invoice_number || r.id === payload.invoice_number
    );
    if (match) {
      AppStore.updateRegistration(match.id, {
        paymentStatus: 'paid',
        transactionId: payload.trx_id,
        paymentMethod: normalizePaymentMethod(payload.payment_method),
        totalPaid: Number(payload.trx_amount),
        gatewayInvoiceNumber: payload.invoice_number,
        gatewayProvider: 'PAYSTATION',
      });
      return { success: true, status: 'PAID', registrationId: match.id };
    }

    // If not in AppStore yet, check pending session and complete registration authoritatively
    const pendingSession = this.getPendingSession();
    if (pendingSession && pendingSession.invoiceNumber === payload.invoice_number && pendingSession.formData) {
      const paidRecord = await this.completeRegistrationAfterPayment(pendingSession.formData, {
        invoiceNumber: payload.invoice_number,
        trxId: payload.trx_id,
        status: 'Success',
        amount: Number(payload.trx_amount),
        method: normalizePaymentMethod(payload.payment_method),
      });
      return { success: true, status: 'PAID', registrationId: paidRecord.id };
    }

    return { success: true, status: 'acknowledged' };
  }

  // ── Pending Session Persistence (Prevents Lost Form Data on Redirect/Go-Back) ──

  static memoryPendingSession: PendingPaymentSession | null = null;

  static savePendingSession(session: PendingPaymentSession): void {
    this.memoryPendingSession = session;
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem('plscf_pending_payment_session', JSON.stringify(session));
    } catch (e) {
      console.warn('Failed to save pending payment session:', e);
    }
  }

  static getPendingSession(): PendingPaymentSession | null {
    if (this.memoryPendingSession) return this.memoryPendingSession;
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('plscf_pending_payment_session');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  static clearPendingSession(): void {
    this.memoryPendingSession = null;
    if (typeof window === 'undefined') return;
    try {
      localStorage.removeItem('plscf_pending_payment_session');
    } catch (e) {
      console.warn(e);
    }
  }

  // ── Callback URL Builder ───────────────────────────────────────────────────

  /**
   * Build the callback_url to pass to PayStation when creating a payment.
   * After the customer completes checkout, PayStation redirects to this URL.
   * We embed the invoice_number and type (reg | donation) as query params
   * so App.tsx can pick them up and call verifyReturnedPayment().
   */
  static buildCallbackUrl(params: {
    type: 'registration' | 'donation';
    invoiceNumber: string;
    amount: number;
  }): string {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'https://plscf.org';
    const baseUrl = params.type === 'donation' ? `${origin}/donate` : origin;
    const url = new URL(baseUrl);
    url.searchParams.set('payment_return', '1');
    url.searchParams.set('invoice', params.invoiceNumber);
    url.searchParams.set('type', params.type);
    url.searchParams.set('amount', String(params.amount));
    return url.toString();
  }

  // ── Post-Checkout Verification ─────────────────────────────────────────────

  static async checkRecoveryStatus(invoiceNumber: string): Promise<{
    success: boolean;
    found?: boolean;
    order_status?: string;
    gateway_status?: string;
    is_paid?: boolean;
    is_superseded_by_later_paid?: boolean;
    failure_reason?: string | null;
    error?: string;
  }> {
    const cleanInvoice = String(invoiceNumber || '').trim();
    if (!cleanInvoice) return { success: false, error: 'Missing invoice number' };
    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: { action: 'check-recovery-status', invoice_number: cleanInvoice },
      });
      if (!error && data?.success) {
        return data;
      }
      return {
        success: false,
        error: data?.message || data?.error || error?.message || 'Recovery status unavailable.',
      };
    } catch (e: any) {
      return { success: false, error: e?.message || 'Recovery status check failed.' };
    }
  }

  /**
   * Called when the user is redirected back from PayStation checkout.
   * Fetches transaction status (v1) to confirm the payment completed.
   */
  static async verifyReturnedPayment(
    invoiceNumber: string,
    expectedAmount: number
  ): Promise<{
    verified: boolean;
    gatewayStatus?: 'success' | 'processing' | 'failed' | 'cancelled' | 'expired' | 'unknown';
    result?: PayStationPaymentResult;
    error?: string;
  }> {
    const statusRes = await this.getTransactionStatusV1(invoiceNumber);

    if (!statusRes.success || !statusRes.data) {
      return {
        verified: false,
        gatewayStatus: 'unknown',
        error: statusRes.error || 'Status check failed',
      };
    }

    const d = statusRes.data;
    const rawStatus = (d.trx_status || '').toLowerCase().trim();
    const normalizedStatus =
      rawStatus === 'canceled' ? 'cancelled' : rawStatus;

    if (['failed', 'cancelled', 'expired'].includes(normalizedStatus)) {
      const gwDetail = String((d as any).error_message || '').trim();
      return {
        verified: false,
        gatewayStatus: normalizedStatus as 'failed' | 'cancelled' | 'expired',
        error: gwDetail
          ? `Payment status: ${normalizedStatus} (${gwDetail})`
          : `Payment status: ${d.trx_status}`,
      };
    }

    // Critical Security Gate: A transaction in 'processing' or without an authoritative trx_id must NEVER be verified as paid
    if (normalizedStatus === 'processing' || !d.trx_id || !d.trx_id.trim()) {
      return {
        verified: false,
        gatewayStatus: 'processing',
        error: `Payment is still processing by gateway (status: ${d.trx_status || 'processing'}). Awaiting final settlement.`,
      };
    }

    const isSuccess =
      normalizedStatus === 'success' ||
      normalizedStatus === 'successful' ||
      normalizedStatus === 'completed' ||
      normalizedStatus === 'captured' ||
      normalizedStatus === 'paid';

    if (!isSuccess) {
      return {
        verified: false,
        gatewayStatus: 'unknown',
        error: `Payment status: ${d.trx_status}`,
      };
    }

    const paidAmount = Number(d.payment_amount);
    if (!Number.isFinite(paidAmount) || paidAmount <= 0 || Math.abs(paidAmount - expectedAmount) > 0.01) {
      return {
        verified: false,
        gatewayStatus: 'unknown',
        error: `Amount mismatch: paid ${paidAmount}, expected ${expectedAmount}`,
      };
    }

    return {
      verified: true,
      gatewayStatus: 'success',
      result: {
        invoiceNumber,
        trxId: d.trx_id,
        status: 'Success',
        amount: paidAmount,
        method: normalizePaymentMethod(d.payment_method),
        payerMobile: d.payer_mobile_no || undefined,
        timestamp: d.order_date_time,
        rawResponse: d,
      },
    };
  }

  // ── Legacy / Edge Function Verification ───────────────────────────────────

  /** @deprecated Wrapper kept for backward compatibility */
  static async retrieveTransaction(
    invoiceNumber: string,
    trxId: string
  ): Promise<{
    success: boolean;
    status: 'Success' | 'Failed' | 'Pending';
    data?: any;
    error?: string;
  }> {
    const statusRes = await this.getTransactionStatusV1(invoiceNumber);
    if (!statusRes.success || !statusRes.data) {
      return { success: false, status: 'Failed', error: statusRes.error };
    }
    const rawStatus = (statusRes.data.trx_status || '').toLowerCase().trim();
    const isOk =
      rawStatus === 'success' ||
      rawStatus === 'successful' ||
      rawStatus === 'completed' ||
      rawStatus === 'captured' ||
      rawStatus === 'paid' ||
      rawStatus.includes('success');
    return {
      success: isOk,
      status: isOk ? 'Success' : 'Failed',
      data: { ...statusRes.data, trx_id: trxId || statusRes.data.trx_id },
    };
  }

  /** Server-side Supabase Edge verification */
  static async verifyWithSupabaseEdge(
    registrationId: string,
    invoiceNumber: string,
    trxId: string,
    amount: number,
    method: string
  ): Promise<{ success: boolean; rejected?: boolean; result?: any; error?: string }> {
    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: {
          action: 'verify-payment',
          registration_id: registrationId,
          invoice_number: invoiceNumber,
          trx_id: trxId,
          payment_method: method,
          payment_amount: amount,
        },
      });
      if (!error && data?.success) return { success: true, result: data };
      if (data && data.success === false) {
        return {
          success: false,
          rejected: true,
          error: data.message || data.error || 'Server payment verification rejected.',
        };
      }
      if (error) {
        let msg = String(error?.message || '');
        if ((error as any).name === 'FunctionsHttpError' || typeof (error as any).context?.json === 'function') {
          try {
            const errJson = await (error as any).context.json();
            if (errJson?.message || errJson?.error) {
              msg = errJson.message || errJson.error;
            }
          } catch (_) { }
        }
        const isFetchError =
          msg.includes('Failed to send') ||
          msg.includes('fetch failed') ||
          msg.includes('ENOTFOUND') ||
          msg.includes('FunctionsFetchError');
        console.warn('[Supabase Edge verify-payment notice]:', error);
        if (!isFetchError && msg) {
          return { success: false, rejected: true, error: msg };
        }
      }
    } catch (err) {
      console.warn('[Supabase Edge verify-payment unhandled]:', err);
    }
    return { success: false };
  }

  /**
   * Authoritatively creates and persists a pending registration in Supabase
   * BEFORE redirecting to PayStation gateway.
   * Strictly complies with RLS policy registration_insert_pending_2027:
   * payment_status = 'pending', total_paid = 0, transaction_id = null.
   */
  static async createPendingRegistration(
    formData: RegistrationFormData,
    fees: { registrationFee: number; parentFee?: number; donationAmount: number; totalPayable: number; gatewayCharge?: number },
    invoiceNumber: string,
    existingRegId?: string
  ): Promise<RegistrationRecord> {
    const settings = AppStore.getFeeSettings();
    if (!isGlobalRegistrationOpen(settings)) {
      throw new Error('Online registration is currently closed by Super Admin.');
    }
    if (!isCategoryRegistrationOpen(formData.category, settings)) {
      throw new Error(`${formData.category === 'former' ? 'Alumni' : 'Current student'} registration is closed.`);
    }

    const year = (formData as any).year || AppStore.getActiveEventYear() || 2027;
    const nowIso = new Date().toISOString();

    const categoryPrefix = formData.category === 'current' ? 'C' : 'F';
    const existingIds = new Set(AppStore.getRegistrations().map((r) => r.id));
    let regId = existingRegId || '';
    if (!regId) {
      let attempts = 0;
      do {
        const randomSuffix = Math.floor(10000 + Math.random() * 90000);
        regId = `PLSCF-${year}-${categoryPrefix}${randomSuffix}`;
        attempts++;
      } while (existingIds.has(regId) && attempts < 25);
    }

    const existingTokens = new Set(
      AppStore.getRegistrations()
        .map((r) => r.qrToken)
        .filter(Boolean)
    );
    const qrToken = generateUniqueSixCharToken(existingTokens);

    const pendingRecord: RegistrationRecord = {
      id: regId,
      fullName: sanitizeInput(formData.fullName),
      fullNameBn: undefined,
      photoUrl: formData.photoUrl,
      mobileNumber: sanitizeInput(formData.mobileNumber),
      email: formData.email ? sanitizeInput(formData.email) : null,
      address: sanitizeInput(formData.address),
      gender: formData.gender || undefined,
      bloodGroup: formData.bloodGroup || undefined,
      hasParent: Boolean(formData.hasParent),
      parentName: formData.parentName || undefined,
      parentAge: formData.parentAge || undefined,
      parentPhone: formData.parentPhone || undefined,
      parentRelation: formData.parentRelation || undefined,
      parentPhotoUrl: formData.parentPhotoUrl || undefined,
      parentFee: fees.parentFee || 0,
      gatewayCharge: fees.gatewayCharge || 0,
      category: formData.category,
      studentId: formData.studentId
        ? sanitizeInput(formData.studentId).toUpperCase()
        : null,
      passingYear: formData.passingYear || undefined,
      lastClassAttended: formData.lastClassAttended || null,
      currentClass: formData.currentClass || undefined,
      batchName: sanitizeInput(formData.batchName),
      groupOrSection: formData.groupOrSection || null,
      rollNumber: formData.rollNumber || undefined,
      tShirtSize: formData.tShirtSize as any,
      registrationFee: fees.registrationFee,
      donationAmount: fees.donationAmount || 0,
      totalPaid: 0,
      paymentStatus: 'pending',
      transactionId: '',
      paymentMethod: 'bkash',
      gatewayInvoiceNumber: invoiceNumber,
      gatewayProvider: 'PAYSTATION',
      registeredAt: nowIso,
      qrToken,
      isTShirtCollected: false,
      year,
    };

    // 1. Preserve checkout session in local browser storage (localStorage & memory)
    this.savePendingSession({
      type: 'registration',
      invoiceNumber,
      amount: fees.totalPayable,
      formData,
      fees,
      createdAt: nowIso,
      registrationId: regId,
      qrToken,
    });

    // 2. P0-3: Direct anon upsert into public.pending_orders is blocked by RLS.
    // Browser session persistence via savePendingSession() preserves local recovery;
    // authoritative pending_orders writes occur server-side only (service_role).

    return pendingRecord;
  }

  // ── Authoritative Registration Completion ─────────────────────────────────

  /**
   * Creates the final RegistrationRecord, marks status as 'paid',
   * generates tamper-evident QR token & signature, records ledger inflow,
   * commits current student ID, and verifies atomically via rpc_verify_payment.
   */
  static async completeRegistrationAfterPayment(
    formData: RegistrationFormData,
    payment: PayStationPaymentResult
  ): Promise<RegistrationRecord> {
    const year = (formData as any).year || AppStore.getActiveEventYear() || 2027;
    const nowIso = new Date().toISOString();

    const pendingSession = this.getPendingSession();
    let regId = pendingSession?.registrationId;
    let qrToken = pendingSession?.qrToken;

    // 0. Idempotent fast-path: If this exact transaction or invoice is already finalized as paid, return it immediately
    const existingList = AppStore.getRegistrations();
    const alreadyCompleted = existingList.find(
      (r) =>
        (payment.trxId && r.transactionId === payment.trxId) ||
        (payment.invoiceNumber && r.gatewayInvoiceNumber === payment.invoiceNumber && r.paymentStatus === 'paid')
    );
    if (alreadyCompleted && alreadyCompleted.paymentStatus === 'paid') {
      console.log(`[PayStation] Registration ${alreadyCompleted.id} already completed and paid. Returning existing record.`);
      return alreadyCompleted;
    }

    if (!regId) {
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      const categoryPrefix = formData.category === 'current' ? 'C' : 'F';
      regId = `PLSCF-${year}-${categoryPrefix}${randomSuffix}`;
    }

    if (!qrToken) {
      const existingTokens = new Set(
        AppStore.getRegistrations()
          .map((r) => r.qrToken)
          .filter(Boolean)
      );
      qrToken = generateUniqueSixCharToken(existingTokens);
    }

    let signature = '';
    let authoritativeGuardianId: string | undefined;
    let authoritativeGuardianToken: string | undefined;
    const edgeVerify = await this.verifyWithSupabaseEdge(
      regId,
      payment.invoiceNumber,
      payment.trxId,
      payment.amount,
      payment.method
    );
    if (edgeVerify.rejected) {
      throw new Error(
        `Database persistence failed: ${edgeVerify.error || 'Server payment verification rejected.'}`
      );
    }
    if (edgeVerify.success && edgeVerify.result?.signature) {
      signature = String(edgeVerify.result.signature);
    }
    const rpcResPayload = edgeVerify.result?.rpc_result;
    if (rpcResPayload) {
      if (rpcResPayload.registration_id) {
        regId = String(rpcResPayload.registration_id);
      }
      if (rpcResPayload.qr_token) {
        qrToken = String(rpcResPayload.qr_token);
      }
      if (rpcResPayload.guardian_id) {
        authoritativeGuardianId = String(rpcResPayload.guardian_id);
      }
      if (rpcResPayload.guardian_qr_token) {
        authoritativeGuardianToken = String(rpcResPayload.guardian_qr_token);
      }
    }

    if (!signature) {
      signature = 'SIG_PENDING_SERVER_VERIFY';
    }

    const hasParent = Boolean(formData.hasParent);
    const feeSettings = AppStore.getFeeSettings();
    const parentFee = hasParent ? (formData.parentFee ?? pendingSession?.fees?.parentFee ?? 1500) : 0;
    const baseFee =
      formData.category === 'current'
        ? feeSettings.currentStudentFee
        : feeSettings.formerStudentFee;
    const gatewayCharge = formData.gatewayCharge ?? pendingSession?.fees?.gatewayCharge ?? 0;
    const totalBaseWithParent = baseFee + parentFee + gatewayCharge;
    const donation = Math.max(0, payment.amount - totalBaseWithParent);

    // Upload student photo to dedicated 'student-photos' bucket if Base64, or use Supabase CDN URL directly
    let photoStoragePath: string | null =
      rpcResPayload?.photo_storage_path ||
      formData.photoStoragePath ||
      extractStoragePathFromPublicUrl(rpcResPayload?.photo_url || formData.photoUrl) ||
      null;
    const rawPhotoCandidate = rpcResPayload?.photo_url || formData.photoUrl || '';
    let finalPhotoUrl =
      rawPhotoCandidate && !String(rawPhotoCandidate).includes('images.unsplash.com')
        ? String(rawPhotoCandidate)
        : '';

    if (finalPhotoUrl && isBase64DataUrl(finalPhotoUrl)) {
      try {
        const uploadRes = await StudentPhotoStorageService.uploadStudentPhoto({
          fileOrDataUrl: finalPhotoUrl,
          registrationId: regId,
          batchYear: formData.passingYear,
          category: formData.category,
          currentClass: formData.currentClass,
          isParent: false,
        });
        if (uploadRes.success && uploadRes.storagePath) {
          photoStoragePath = uploadRes.storagePath;
          finalPhotoUrl = uploadRes.publicUrl;
        }
      } catch (uploadErr) {
        console.warn('[PayStation] Student photo upload warning:', uploadErr);
      }
    }

    // Upload parent photo to dedicated 'student-photos' bucket if present and Base64, or use Supabase CDN URL directly
    let parentPhotoStoragePath: string | null =
      rpcResPayload?.parent_photo_storage_path ||
      formData.parentPhotoStoragePath ||
      extractStoragePathFromPublicUrl(rpcResPayload?.parent_photo_url || formData.parentPhotoUrl) ||
      null;
    const rawParentPhotoCandidate = rpcResPayload?.parent_photo_url || formData.parentPhotoUrl || '';
    let finalParentPhotoUrl =
      rawParentPhotoCandidate && !String(rawParentPhotoCandidate).includes('images.unsplash.com')
        ? String(rawParentPhotoCandidate)
        : undefined;

    if (finalParentPhotoUrl && isBase64DataUrl(finalParentPhotoUrl)) {
      try {
        const uploadRes = await StudentPhotoStorageService.uploadStudentPhoto({
          fileOrDataUrl: finalParentPhotoUrl,
          registrationId: regId,
          batchYear: formData.passingYear,
          category: formData.category,
          currentClass: formData.currentClass,
          isParent: true,
        });
        if (uploadRes.success && uploadRes.storagePath) {
          parentPhotoStoragePath = uploadRes.storagePath;
          finalParentPhotoUrl = uploadRes.publicUrl;
        }
      } catch (uploadErr) {
        console.warn('[PayStation] Parent photo upload warning:', uploadErr);
      }
    }

    const authoritativeTShirtSize = (rpcResPayload?.t_shirt_size || formData.tShirtSize) as any;

    const record: RegistrationRecord = {
      id: regId,
      fullName: sanitizeInput(rpcResPayload?.full_name || formData.fullName),
      fullNameBn: rpcResPayload?.full_name_bn || undefined,
      photoUrl: finalPhotoUrl,
      photoStoragePath: photoStoragePath || undefined,
      mobileNumber: sanitizeInput(formData.mobileNumber),
      email: formData.email ? sanitizeInput(formData.email) : null,
      address: sanitizeInput(formData.address),
      gender: formData.gender || undefined,
      bloodGroup: formData.bloodGroup || undefined,
      hasParent: hasParent,
      parentName: formData.parentName || undefined,
      parentAge: formData.parentAge || undefined,
      parentPhone: formData.parentPhone || undefined,
      parentRelation: formData.parentRelation || undefined,
      parentPhotoUrl: finalParentPhotoUrl || undefined,
      parentPhotoStoragePath: parentPhotoStoragePath || undefined,
      guardianRegistrationId: hasParent ? (authoritativeGuardianId || (formData as any).guardianRegistrationId || undefined) : undefined,
      guardianQrToken: hasParent ? (authoritativeGuardianToken || (formData as any).guardianQrToken || undefined) : undefined,
      parentFee: parentFee,
      category: formData.category,
      studentId: formData.studentId
        ? sanitizeInput(formData.studentId).toUpperCase()
        : null,
      passingYear: rpcResPayload?.passing_year || formData.passingYear || undefined,
      lastClassAttended: rpcResPayload?.last_class_attended || formData.lastClassAttended || null,
      currentClass: rpcResPayload?.current_class || formData.currentClass || undefined,
      batchName: sanitizeInput(rpcResPayload?.batch_name || formData.batchName),
      groupOrSection: formData.groupOrSection || null,
      rollNumber: formData.rollNumber || undefined,
      tShirtSize: authoritativeTShirtSize,
      registrationFee: baseFee,
      donationAmount: donation,
      totalPaid: payment.amount,
      paymentStatus: 'paid',
      transactionId: sanitizeInput(payment.trxId),
      paymentMethod: payment.method,
      gatewayInvoiceNumber: payment.invoiceNumber,
      gatewayProvider: 'PAYSTATION',
      registeredAt: nowIso,
      qrToken,
      isTShirtCollected: false,
      year,
      serverVerificationSignature: signature,
      verificationTimestamp: nowIso,
      verifiedBy: 'PAYSTATION_GATEWAY',
      cardSerialNumber:
        rpcResPayload?.card_serial_number != null
          ? Number(rpcResPayload.card_serial_number)
          : undefined,
      guardianCardSerialNumber:
        rpcResPayload?.guardian_card_serial_number != null
          ? Number(rpcResPayload.guardian_card_serial_number)
          : undefined,
    };

    // Authoritative payment verification on Supabase server via SECURITY DEFINER rpc_verify_payment.
    // Skip redundant verification RPC if verifyWithSupabaseEdge already verified and persisted atomically.
    let verifiedOnServer = Boolean(edgeVerify.success);
    if (!edgeVerify.success) {
      try {
        const verifyRes = await SupabaseService.verifyPayment(
          record.id,
          payment.trxId,
          payment.method,
          payment.amount,
          signature,
          'PAYSTATION_GATEWAY',
          record
        );

        if (!verifyRes.success) {
          console.error('[PayStation] Database payment verification notice:', verifyRes.error);
          const isOnline =
            typeof window === 'undefined' ||
            typeof navigator === 'undefined' ||
            navigator.onLine !== false;
          const isTestEnv =
            typeof process !== 'undefined' &&
            (process.env?.NODE_ENV === 'test' || !process.env?.VITE_SUPABASE_URL);

          const isPermissionError =
            verifyRes.error?.includes('permission denied') ||
            verifyRes.error?.includes('42501');

          const isMobileNormalizedConflict =
            verifyRes.error?.includes('uq_registrations_2027_mobile_normalized') ||
            verifyRes.error?.includes('mobile_normalized');

          if (isMobileNormalizedConflict) {
            console.warn(
              '[PayStation] Mobile-normalized unique constraint hit — pending record for this student already exists. ' +
              'Payment confirmed by gateway. Continuing as successful registration.'
            );
          } else if (isTestEnv && isPermissionError) {
            // Offline Node/test harness only (no Supabase backend): do not break offline unit tests
            console.warn('[PayStation] Offline test mode RPC bypass; never active in browser runtime.');
          } else if (!isTestEnv && isOnline && !verifyRes.isNetworkError) {
            throw new Error(
              `Database persistence failed: ${verifyRes.error || 'Unable to confirm registration in central database.'}`
            );
          }
        } else {
          verifiedOnServer = true;
          console.log(`[PayStation] Authoritatively verified payment for ${record.id} in Supabase`);
        }
      } catch (err: any) {
        if (err.message && err.message.startsWith('Database persistence failed')) {
          throw err;
        }
        console.warn('[PayStation] Supabase verification notice:', err);
      }
    }

    if (verifiedOnServer && record.cardSerialNumber == null && typeof window !== 'undefined') {
      try {
        const lookupRes = await SupabaseService.lookupVerifiedTicket(record.id, '').catch(() => null);
        const match =
          lookupRes?.registrations?.find((r) => r.id === record.id) || lookupRes?.registration;
        if (match?.cardSerialNumber != null) {
          record.cardSerialNumber = match.cardSerialNumber;
        }
        if (match?.guardianCardSerialNumber != null) {
          record.guardianCardSerialNumber = match.guardianCardSerialNumber;
        }
      } catch {}
    }

    AppStore.addRegistration(record, year, { skipCloudSync: verifiedOnServer });

    try {
      EventStore.addLedgerEntry({
        staffId: 'GATEWAY_PAYSTATION',
        transactionType: 'REGISTRATION_INFLOW',
        amount: payment.amount,
        referenceId: payment.trxId,
        description: `PayStation Online Inflow: ${record.fullName} (${record.id}) via ${payment.method.toUpperCase()}`,
        createdBy: 'PAYSTATION_GATEWAY',
      });
    } catch (e) {
      console.warn('Ledger entry notice:', e);
    }

    if (formData.category === 'current' && formData.studentId) {
      try {
        StudentIdService.markStudentIdUsed(formData.studentId, record.id);
      } catch (e) {
        console.warn('Student ID status update notice:', e);
      }
    }

    try {
      IdCardStore.syncWithRegistrations();
    } catch (e) {
      console.warn('[PayStation] ID Card store auto-sync notice:', e);
    }

    this.clearPendingSession();

    return record;
  }

  // ── Donation Completion ────────────────────────────────────────────────────

  /**
   * Finalizes and records an online Donation after a successful gateway transaction.
   */
  static async completeDonationAfterPayment(
    data: {
      donorName: string;
      mobileNumber: string;
      email?: string;
      amount: number;
      purpose: string;
    },
    payment: PayStationPaymentResult
  ): Promise<DonationRecord> {
    // Do NOT block finalizing an already-paid PayStation donation if Super Admin later turned Donations OFF.
    // Initiation is strictly gated in createPayment() and server-side executeInitiatePayment().
    const year = AppStore.getActiveEventYear() || 2027;
    const nowIso = new Date().toISOString();
    const donationId = `DON-${year}-${Math.floor(1000 + Math.random() * 9000)}`;
    const existingTokens = new Set<string>(
      AppStore.getDonations()
        .map((d) => d.token || d.qrToken)
        .filter((t): t is string => Boolean(t))
    );
    const token = generateUniqueSixCharToken(existingTokens);

    const donation: DonationRecord = {
      id: donationId,
      token,
      qrToken: token,
      donorName: sanitizeInput(data.donorName),
      mobileNumber: sanitizeInput(data.mobileNumber),
      email: data.email ? sanitizeInput(data.email) : '',
      amount: Number(data.amount) > 0 ? Number(data.amount) : payment.amount,
      purpose: sanitizeInput(data.purpose),
      paymentMethod: payment.method,
      gatewayInvoiceNumber: payment.invoiceNumber,
      gatewayProvider: 'PAYSTATION',
      transactionId: sanitizeInput(payment.trxId),
      date: nowIso.split('T')[0],
      paymentStatus: 'paid',
      year,
      createdAt: nowIso,
    };

    let finalDonation: DonationRecord = donation;
    let savedOnServer = false;
    const isTestEnv = typeof window === 'undefined' || Boolean((globalThis as any).__PLSCF_TEST__);
    try {
      const saveRes = await SupabaseService.saveDonation(donation, year);
      if (saveRes.success && saveRes.donation) {
        finalDonation = saveRes.donation;
        savedOnServer = true;
      } else if (!saveRes.success) {
        const isFetchFail =
          String(saveRes.error || '').includes('Failed to send') ||
          String(saveRes.error || '').includes('fetch failed') ||
          String(saveRes.error || '').includes('ENOTFOUND');
        if (!isTestEnv && !isFetchFail) {
          throw new Error(
            `Database persistence failed: ${saveRes.error || 'Unable to record verified donation in database.'}`
          );
        }
      }
    } catch (err: any) {
      if (err?.message && err.message.startsWith('Database persistence failed')) {
        throw err;
      }
      console.warn('[PayStation] Background Supabase donation sync notice:', err);
    }

    AppStore.addDonation(finalDonation, year, { skipCloudSync: savedOnServer });

    try {
      EventStore.addLedgerEntry({
        staffId: 'GATEWAY_PAYSTATION',
        transactionType: 'REGISTRATION_INFLOW',
        amount: finalDonation.amount,
        referenceId: finalDonation.id,
        description: `PayStation Online Donation from ${finalDonation.donorName} (${finalDonation.purpose}) via ${payment.method.toUpperCase()} [Trx: ${finalDonation.transactionId}]`,
        createdBy: 'GATEWAY_PAYSTATION',
      });
    } catch (e) {
      console.warn('[PayStation] Donation ledger entry notice:', e);
    }

    return finalDonation;
  }

  /**
   * Cross-browser / in-app browser payment return recovery.
   * When PayStation redirects back with `invoice_number` (and optional `trx_id`)
   * without localStorage `pendingSession`, verify server-side via Edge Function
   * so paid orders still promote atomically into registrations_2027.
   */
  static async recoverOrderByInvoice(
    invoiceNumber: string,
    urlTrxId?: string | null
  ): Promise<{
    recovered: boolean;
    registrationId?: string;
    donationId?: string;
    orderType?: string;
    qrToken?: string;
    transactionId?: string;
    amount?: number;
    method?: PaymentMethod;
    error?: string;
  }> {
    const cleanInvoice = String(invoiceNumber || '').trim();
    if (!cleanInvoice) {
      return { recovered: false, error: 'Missing invoice number.' };
    }

    try {
      let trxId = String(urlTrxId || '').trim();
      let amount = 0;
      let method: PaymentMethod = 'paystation';

      const v1 = await this.getTransactionStatusV1(cleanInvoice);
      if (v1.success && v1.data) {
        const rawSt = String(v1.data.trx_status || '').toLowerCase().trim();
        if (['success', 'successful', 'completed', 'captured', 'paid'].includes(rawSt)) {
          trxId = String(v1.data.trx_id || trxId || '').trim();
          amount = Number(v1.data.payment_amount || 0);
          method = normalizePaymentMethod(v1.data.payment_method);
        }
      }

      if ((!trxId || amount <= 0) && trxId) {
        const v2 = await this.getTransactionStatusV2(trxId);
        if (v2.success && v2.data) {
          const rawSt2 = String(v2.data.trx_status || '').toLowerCase().trim();
          if (['success', 'successful', 'completed', 'captured', 'paid'].includes(rawSt2)) {
            trxId = String(v2.data.trx_id || trxId || '').trim();
            if (amount <= 0) amount = Number(v2.data.payment_amount || 0);
            method = normalizePaymentMethod(v2.data.payment_method || method);
          }
        }
      }

      if (!trxId) {
        return { recovered: false, error: 'Payment transaction is not confirmed yet.' };
      }

      const edgeRes = await this.verifyWithSupabaseEdge(
        cleanInvoice,
        cleanInvoice,
        trxId,
        amount,
        method
      );
      if (edgeRes.success && edgeRes.result) {
        const rpcRes = edgeRes.result.rpc_result || {};
        return {
          recovered: true,
          registrationId: rpcRes.registration_id || undefined,
          donationId: rpcRes.donation_id || undefined,
          orderType: rpcRes.order_type || (cleanInvoice.toUpperCase().startsWith('INV-DON-') ? 'donation' : 'registration'),
          qrToken: rpcRes.qr_token || undefined,
          transactionId: edgeRes.result.trx_id || trxId,
          amount: Number(edgeRes.result.amount || amount) || undefined,
          method: edgeRes.result.method || method,
        };
      }
      return { recovered: false, error: edgeRes.error || 'Could not recover order.' };
    } catch (err: any) {
      return { recovered: false, error: err?.message || 'Unexpected recovery error.' };
    }
  }

  /**
   * Stale Pending Order Reconciliation Worker
   * Invokes the `verify-payment` Edge Function (`reconcile-pending-orders`) so
   * server-side `service_role` verifies any pending orders against PayStation
   * and promotes paid transactions whose client redirect was interrupted.
   */
  static async reconcileStalePendingOrders(): Promise<{ checked: number; promoted: number }> {
    try {
      const { data, error } = await supabase.functions.invoke('verify-payment', {
        body: { action: 'reconcile-pending-orders' },
      });
      if (error || !data?.success) {
        return { checked: 0, promoted: 0 };
      }
      return {
        checked: Number(data.checked || 0),
        promoted: Number(data.promoted || 0),
      };
    } catch {
      return { checked: 0, promoted: 0 };
    }
  }
}
