import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase';

export type PendingBookingFilter =
  | 'active_unpaid'
  | 'pending'
  | 'failed_cancelled'
  | 'deleted'
  | 'all_unpaid';

export interface PendingBookingCounts {
  active_unpaid_count: number;
  pending_status_count: number;
  failed_or_cancelled_count: number;
  deleted_count: number;
  paid_orders_count: number;
  raw_unpaid_attempts_count?: number;
  superseded_paid_count?: number;
  total_matching: number;
}

export interface PendingBookingRecord {
  id: string;
  invoice_number: string;
  amount: number;
  currency: string;
  status: string;
  order_type: string;
  gateway_provider?: string | null;
  gateway_environment: string;
  gateway_payment_url?: string | null;
  gateway_status?: string | null;
  payment_failure_reason?: string | null;
  last_gateway_check_at?: string | null;
  gateway_retry_count: number;
  parent_booking_invoice?: string | null;
  transaction_id?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_email?: string | null;
  form_data: Record<string, any>;
  fees: Record<string, any>;
  document_url?: string | null;
  document_name?: string | null;
  document_storage_path?: string | null;
  is_deleted: boolean;
  deleted_at?: string | null;
  deleted_by?: string | null;
  deletion_reason?: string | null;
  restored_at?: string | null;
  restored_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at?: string | null;
  expires_at?: string | null;
  later_paid_registration_id?: string | null;
  later_paid_invoice_number?: string | null;
  attempt_count?: number;
  previous_invoices?: string[];
}

export interface GatewayOrderCheckResult {
  success: boolean;
  invoice_number?: string;
  is_paid?: boolean;
  promoted?: boolean;
  gateway_paid?: boolean;
  registration_id?: string;
  gateway_status?: string;
  trx_id?: string;
  order_age_minutes?: number;
  checked_at?: string;
  safe_to_modify?: boolean;
  safe_to_delete?: boolean;
  failure_reason?: string | null;
  error?: string;
  message?: string;
}

export interface PendingDeletionSafetyAssessment {
  allowed: boolean;
  reasonCode: string;
  message: string;
}

export const PAYMENT_RECEIPTS_BUCKET = 'payment-receipts';

const EDITABLE_PENDING_KEYS = [
  'fullName',
  'fullNameBn',
  'mobileNumber',
  'email',
  'address',
  'gender',
  'bloodGroup',
  'studentId',
  'passingYear',
  'lastClassAttended',
  'currentClass',
  'batchName',
  'groupOrSection',
  'rollNumber',
  'tShirtSize',
  'notes',
  'parentName',
  'parentPhone',
  'parentRelation',
  'parentAge',
  'photoUrl',
  'photoStoragePath',
  'parentPhotoUrl',
  'parentPhotoStoragePath',
  'documentUrl',
  'documentName',
  'documentStoragePath',
] as const;

export const PROTECTED_PAYMENT_KEYS = [
  'amount',
  'invoice_number',
  'invoiceNumber',
  'gateway_invoice_number',
  'transaction_id',
  'transactionId',
  'status',
  'payment_status',
  'paymentStatus',
  'promoted_registration_id',
  'promoted_guardian_id',
  'reconciled_at',
  'server_verification_signature',
  'verified_by',
  'fees',
  'registrationFee',
  'parentFee',
  'gatewayCharge',
  'totalPaid',
  'category',
  'hasParent',
  'donationAmount',
  'registrationId',
  'qrToken',
] as const;

/**
 * Strips all payment-sensitive, invoice, transaction, and identity lock keys
 * so only editable registration details and storage file references reach SQL.
 */
export function buildPendingBookingUpdatePayload(
  rawUpdates: Record<string, any>
): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const key of EDITABLE_PENDING_KEYS) {
    if (Object.prototype.hasOwnProperty.call(rawUpdates, key) && rawUpdates[key] !== undefined) {
      clean[key] = rawUpdates[key];
    }
  }
  return clean;
}

/**
 * Authoritative client-side pre-check mirroring backend SQL soft-delete rules.
 * Final enforcement always runs server-side inside rpc_admin_soft_delete_pending_order.
 */
export function evaluatePendingDeletionSafety(
  order: Pick<PendingBookingRecord, 'status' | 'transaction_id' | 'is_deleted' | 'created_at'>,
  gatewayCheck: GatewayOrderCheckResult | null | undefined
): PendingDeletionSafetyAssessment {
  if (order.is_deleted) {
    return {
      allowed: false,
      reasonCode: 'ALREADY_DELETED',
      message: 'This pending booking is already soft-deleted.',
    };
  }

  if (order.status === 'paid') {
    return {
      allowed: false,
      reasonCode: 'CANNOT_DELETE_PAID_BOOKING',
      message: 'Payment is already marked paid. Deletion is permanently blocked.',
    };
  }

  if (order.transaction_id && String(order.transaction_id).trim().length > 0) {
    return {
      allowed: false,
      reasonCode: 'CANNOT_DELETE_WITH_TRANSACTION_ID',
      message: `Order already carries transaction reference "${order.transaction_id}". Verify and finalize instead of deleting.`,
    };
  }

  if (!gatewayCheck || !gatewayCheck.success) {
    return {
      allowed: false,
      reasonCode: 'LIVE_GATEWAY_CHECK_REQUIRED',
      message: gatewayCheck?.message || 'Live PayStation backend check must succeed before deletion.',
    };
  }

  if (gatewayCheck.is_paid || gatewayCheck.promoted) {
    return {
      allowed: false,
      reasonCode: 'CANNOT_DELETE_GATEWAY_PAID',
      message: 'PayStation confirmed a successful payment and finalized this registration.',
    };
  }

  if (gatewayCheck.trx_id && String(gatewayCheck.trx_id).trim().length > 0) {
    return {
      allowed: false,
      reasonCode: 'CANNOT_DELETE_WITH_TRANSACTION_ID',
      message: `PayStation returned transaction ID "${gatewayCheck.trx_id}". Deletion blocked.`,
    };
  }

  const gwStatus = String(gatewayCheck.gateway_status || '').toLowerCase().trim();
  if (!gwStatus || ['unknown', 'error', 'uncertain', 'check_failed'].includes(gwStatus)) {
    return {
      allowed: false,
      reasonCode: 'UNCERTAIN_PAYMENT_STATUS_BLOCKED',
      message: 'Payment status is uncertain. Deletion blocked until PayStation returns a definitive status.',
    };
  }

  const ageMins = typeof gatewayCheck.order_age_minutes === 'number'
    ? gatewayCheck.order_age_minutes
    : Math.max(0, (Date.now() - Date.parse(order.created_at || '')) / 60000);

  if (gwStatus === 'processing' && ageMins < 15) {
    return {
      allowed: false,
      reasonCode: 'PAYMENT_PROCESSING_WAIT_REQUIRED',
      message: 'Checkout is actively processing (under 15 minutes old). Wait for settlement or cancellation before deleting.',
    };
  }

  if (gatewayCheck.safe_to_delete === false) {
    return {
      allowed: false,
      reasonCode: 'GATEWAY_SAFETY_BLOCKED',
      message: gatewayCheck.message || 'Backend safety check blocked deletion for this pending booking.',
    };
  }

  return {
    allowed: true,
    reasonCode: 'SAFE_TO_SOFT_DELETE',
    message: 'Verified unpaid with PayStation and safe to soft-delete.',
  };
}

export function extractReceiptStoragePath(rawPathOrUrl?: string | null): string | null {
  const val = String(rawPathOrUrl || '').trim();
  if (!val) return null;
  if (val.startsWith('pending-documents/') || val.startsWith('manual-receipts/')) {
    return val;
  }
  const signedMarker = `/object/sign/${PAYMENT_RECEIPTS_BUCKET}/`;
  const signedIdx = val.indexOf(signedMarker);
  if (signedIdx !== -1) {
    return decodeURIComponent(val.slice(signedIdx + signedMarker.length).split('?')[0]);
  }
  const publicMarker = `/object/public/${PAYMENT_RECEIPTS_BUCKET}/`;
  const publicIdx = val.indexOf(publicMarker);
  if (publicIdx !== -1) {
    return decodeURIComponent(val.slice(publicIdx + publicMarker.length).split('?')[0]);
  }
  return null;
}

export class PendingBookingService {
  static async listPendingBookings(params?: {
    statusFilter?: PendingBookingFilter;
    environment?: 'all' | 'production' | 'sandbox';
    year?: number | null;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{
    success: boolean;
    counts: PendingBookingCounts;
    items: PendingBookingRecord[];
    error?: string;
  }> {
    const emptyCounts: PendingBookingCounts = {
      active_unpaid_count: 0,
      pending_status_count: 0,
      failed_or_cancelled_count: 0,
      deleted_count: 0,
      paid_orders_count: 0,
      total_matching: 0,
    };

    try {
      const { data, error } = await supabase.rpc('rpc_admin_list_pending_bookings', {
        p_status_filter: params?.statusFilter || 'active_unpaid',
        p_environment: params?.environment || 'all',
        p_year: params?.year ?? null,
        p_search: params?.search?.trim() || null,
        p_limit: params?.limit ?? 50,
        p_offset: params?.offset ?? 0,
      });

      if (error) {
        return { success: false, counts: emptyCounts, items: [], error: error.message };
      }

      if (!data || data.success === false) {
        return {
          success: false,
          counts: emptyCounts,
          items: [],
          error: data?.message || data?.error || 'Failed to load pending bookings.',
        };
      }

      return {
        success: true,
        counts: { ...emptyCounts, ...(data.counts || {}) },
        items: Array.isArray(data.items) ? data.items : [],
      };
    } catch (err: any) {
      return {
        success: false,
        counts: emptyCounts,
        items: [],
        error: err?.message || 'Unexpected error fetching pending bookings.',
      };
    }
  }

  static async getActivePendingCountState(year?: number | null): Promise<{
    success: boolean;
    count: number;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_admin_get_pending_badge_count', {
        p_year: year ?? null,
      });
      if (!error && data && data.success !== false && typeof data.active_unpaid_count === 'number') {
        return { success: true, count: data.active_unpaid_count };
      }

      const errMsg = String(error?.message || data?.message || data?.error || '');
      const isMissingRpc =
        error?.code === 'PGRST202' ||
        error?.code === '42883' ||
        errMsg.includes('rpc_admin_get_pending_badge_count');

      // Fallback cleanly to legacy list RPC if lightweight badge RPC is not yet deployed
      if (isMissingRpc) {
        const res = await this.listPendingBookings({
          statusFilter: 'active_unpaid',
          environment: 'all',
          year: year ?? null,
          limit: 1,
          offset: 0,
        });
        return res.success
          ? { success: true, count: res.counts.active_unpaid_count }
          : { success: false, count: 0, error: res.error || 'Failed to load pending count.' };
      }

      return {
        success: false,
        count: 0,
        error: errMsg || 'Failed to load pending count.',
      };
    } catch (err: any) {
      return {
        success: false,
        count: 0,
        error: err?.message || 'Unexpected error fetching pending count.',
      };
    }
  }

  static async getActivePendingCount(year?: number | null): Promise<number> {
    const res = await this.getActivePendingCountState(year);
    return res.success ? res.count : 0;
  }

  static async checkGatewayStatus(invoiceNumber: string): Promise<GatewayOrderCheckResult> {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) {
        return {
          success: false,
          error: 'UNAUTHORIZED',
          safe_to_modify: false,
          safe_to_delete: false,
          message: 'Active Super Admin session required to verify payment status.',
        };
      }

      const response = await fetch(`${SUPABASE_URL}/functions/v1/verify-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
          'apikey': SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({
          action: 'check-pending-order-status',
          invoiceNumber,
        }),
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok && !payload) {
        return {
          success: false,
          error: 'GATEWAY_CHECK_FAILED',
          safe_to_modify: false,
          safe_to_delete: false,
          message: `Gateway verification failed (HTTP ${response.status}).`,
        };
      }

      return payload as GatewayOrderCheckResult;
    } catch (err: any) {
      return {
        success: false,
        error: 'GATEWAY_CHECK_NETWORK_ERROR',
        safe_to_modify: false,
        safe_to_delete: false,
        message: err?.message || 'Network error verifying gateway payment status.',
      };
    }
  }

  static async recordPaymentOutcome(params: {
    invoiceNumber: string;
    outcomeStatus: 'failed' | 'cancelled' | 'expired' | 'processing' | 'initiation_failed';
    failureReason?: string;
  }): Promise<{ success: boolean; error?: string }> {
    const cleanInvoice = String(params.invoiceNumber || '').trim();
    if (!cleanInvoice) return { success: false, error: 'Missing invoiceNumber' };

    try {
      const response = await fetch(`${SUPABASE_URL}/functions/v1/verify-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'apikey': SUPABASE_ANON_KEY,
        },
        body: JSON.stringify({
          action: 'record-payment-outcome',
          invoiceNumber: cleanInvoice,
          outcomeStatus: params.outcomeStatus,
          failureReason: params.failureReason || '',
        }),
      });
      const json = await response.json().catch(() => ({}));
      return { success: Boolean(response.ok && json?.success), error: json?.error };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Network error recording outcome' };
    }
  }

  static async uploadPendingDocument(params: {
    file: File;
    invoiceNumber: string;
  }): Promise<{
    success: boolean;
    storagePath?: string;
    documentUrl?: string;
    documentName?: string;
    error?: string;
  }> {
    const { file, invoiceNumber } = params;
    const allowedTypes = new Set(['image/jpeg', 'image/png', 'application/pdf']);
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    const allowedExt = new Set(['jpg', 'jpeg', 'png', 'pdf']);

    if (!allowedTypes.has(file.type) && !allowedExt.has(ext)) {
      return { success: false, error: 'Only JPG, PNG, or PDF files are permitted for documents.' };
    }

    if (file.size > 5 * 1024 * 1024) {
      return { success: false, error: 'Document size must not exceed 5 MB.' };
    }

    const normalizedExt = allowedExt.has(ext)
      ? ext
      : file.type === 'application/pdf'
      ? 'pdf'
      : file.type === 'image/png'
      ? 'png'
      : 'jpg';
    const safeInvoice = invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '');
    const storagePath = `pending-documents/${safeInvoice}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${normalizedExt}`;

    try {
      const { error: uploadErr } = await supabase.storage
        .from(PAYMENT_RECEIPTS_BUCKET)
        .upload(storagePath, file, {
          contentType: file.type || (normalizedExt === 'pdf' ? 'application/pdf' : 'image/jpeg'),
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadErr) {
        return { success: false, error: uploadErr.message || 'Failed uploading document to Supabase Storage.' };
      }

      return {
        success: true,
        storagePath,
        documentUrl: storagePath,
        documentName: file.name,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unexpected upload failure.' };
    }
  }

  static async getSignedDocumentUrl(storagePathOrUrl?: string | null): Promise<string | null> {
    const raw = String(storagePathOrUrl || '').trim();
    if (!raw) return null;

    const extractedPath = extractReceiptStoragePath(raw);
    if (extractedPath) {
      try {
        const { data, error } = await supabase.storage
          .from(PAYMENT_RECEIPTS_BUCKET)
          .createSignedUrl(extractedPath, 3600);
        if (!error && data?.signedUrl) {
          return data.signedUrl;
        }
      } catch {
        return null;
      }
      return null;
    }

    if (/^https?:\/\//i.test(raw) || raw.startsWith('data:application/pdf') || raw.startsWith('data:image/')) {
      return raw;
    }

    return null;
  }

  static async updatePendingBooking(params: {
    invoiceNumber: string;
    updates: Record<string, any>;
    adminId?: string;
    adminName?: string;
  }): Promise<{ success: boolean; order?: PendingBookingRecord; error?: string }> {
    const sanitized = buildPendingBookingUpdatePayload(params.updates);
    if (Object.keys(sanitized).length === 0) {
      return { success: false, error: 'No permitted editable fields were provided.' };
    }

    try {
      const { data, error } = await supabase.rpc('rpc_admin_update_pending_order', {
        p_invoice_number: params.invoiceNumber,
        p_updates: sanitized,
        p_admin_id: params.adminId || null,
        p_admin_name: params.adminName || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (!data || data.success === false) {
        return { success: false, error: data?.message || data?.error || 'Update blocked by server rules.' };
      }

      return { success: true, order: data.order };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed updating pending booking.' };
    }
  }

  static async softDeletePendingBooking(params: {
    invoiceNumber: string;
    reason: string;
    gatewayStatus: string;
    gatewayTrxId?: string;
    gatewayCheckedAt: string;
    adminId?: string;
    adminName?: string;
  }): Promise<{
    success: boolean;
    idempotent?: boolean;
    alreadyDeleted?: boolean;
    deletedCount?: number;
    message?: string;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_admin_soft_delete_pending_order', {
        p_invoice_number: params.invoiceNumber,
        p_reason: params.reason,
        p_gateway_status: params.gatewayStatus,
        p_gateway_trx_id: params.gatewayTrxId || null,
        p_gateway_checked_at: params.gatewayCheckedAt,
        p_admin_id: params.adminId || null,
        p_admin_name: params.adminName || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (!data || data.success === false) {
        return { success: false, error: data?.message || data?.error || 'Soft delete was rejected by payment safety rules.' };
      }

      return {
        success: true,
        idempotent: Boolean(data.idempotent),
        alreadyDeleted: Boolean(data.already_deleted),
        deletedCount: typeof data.deleted_count === 'number' ? data.deleted_count : 1,
        message: typeof data.message === 'string' ? data.message : undefined,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Failed soft-deleting pending booking.' };
    }
  }

  static async restorePendingBooking(params: {
    invoiceNumber: string;
    reason?: string;
    adminId?: string;
    adminName?: string;
  }): Promise<{
    success: boolean;
    idempotent?: boolean;
    restoredCount?: number;
    message?: string;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_admin_restore_pending_order', {
        p_invoice_number: params.invoiceNumber,
        p_reason: params.reason || 'Restored by Super Admin',
        p_admin_id: params.adminId || null,
        p_admin_name: params.adminName || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (!data || data.success === false) {
        return { success: false, error: data?.message || data?.error || 'Failed restoring pending booking.' };
      }

      return {
        success: true,
        idempotent: Boolean(data.idempotent),
        restoredCount: typeof data.restored_count === 'number' ? data.restored_count : 1,
        message: typeof data.message === 'string' ? data.message : undefined,
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unexpected restore error.' };
    }
  }

  static async settlePendingBookingManually(params: {
    invoiceNumber: string;
    paymentMethod: 'cash' | 'bkash' | 'nagad' | 'rocket' | 'bank_transfer' | 'card' | 'manual';
    reference?: string;
    notes?: string;
    includeGatewayFee?: boolean;
    adminId?: string;
    adminName?: string;
  }): Promise<{
    success: boolean;
    registrationId?: string;
    qrToken?: string;
    guardianId?: string | null;
    transactionId?: string;
    settledAmount?: number;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_admin_settle_pending_order', {
        p_invoice_number: params.invoiceNumber,
        p_payment_method: params.paymentMethod,
        p_reference: params.reference?.trim() || null,
        p_notes: params.notes?.trim() || null,
        p_include_gateway_fee: Boolean(params.includeGatewayFee),
        p_admin_id: params.adminId || null,
        p_admin_name: params.adminName || null,
      });

      if (error) {
        return { success: false, error: error.message };
      }

      if (!data || data.success === false) {
        return {
          success: false,
          error: data?.message || data?.error || 'Failed settling pending booking.',
        };
      }

      return {
        success: true,
        registrationId: data.registration_id,
        qrToken: data.qr_token,
        guardianId: data.guardian_id || null,
        transactionId: data.transaction_id,
        settledAmount: Number(data.settled_amount || 0),
      };
    } catch (err: any) {
      return { success: false, error: err?.message || 'Unexpected error settling payment.' };
    }
  }

  static async initiateAdminPayStationCheckout(order: PendingBookingRecord): Promise<{
    success: boolean;
    alreadyPaid?: boolean;
    registrationId?: string;
    invoiceNumber?: string;
    paymentUrl?: string;
    error?: string;
  }> {
    if (order.is_deleted) {
      return { success: false, error: 'Restore this pending booking before initiating payment.' };
    }

    if (order.later_paid_registration_id) {
      return {
        success: false,
        alreadyPaid: true,
        registrationId: order.later_paid_registration_id,
        error: `This member is already registered and paid (${order.later_paid_registration_id}).`,
      };
    }

    // Check live PayStation status first to avoid duplicate payments
    const preCheck = await this.checkGatewayStatus(order.invoice_number);
    if (preCheck.success && (preCheck.is_paid || preCheck.promoted)) {
      return {
        success: true,
        alreadyPaid: true,
        registrationId: preCheck.registration_id,
      };
    }
    if (preCheck.gateway_paid || (preCheck.trx_id && !preCheck.safe_to_delete)) {
      return {
        success: false,
        error:
          preCheck.message ||
          `PayStation already shows transaction ${preCheck.trx_id || ''} for this invoice. Resolve the status check notice before starting a new checkout.`,
      };
    }

    const fd = order.form_data || {};
    const fees = order.fees || {};
    const newInvoice = `PLSCF27-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const category = fd.category === 'current' ? 'current' : 'former';
    const donationAmount = Number(fees.donationAmount || 0);
    const amountPayable = Number(order.amount || fees.totalPayable || 0);
    const activeYear = Number(fd.year || 2027) || 2027;

    try {
      const { PayStationService } = await import('./paystation');
      const callbackUrl = PayStationService.buildCallbackUrl({
        type: 'registration',
        invoiceNumber: newInvoice,
        amount: amountPayable,
      });

      const createRes = await PayStationService.createPayment({
        invoice_number: newInvoice,
        order_type: 'registration',
        category,
        has_parent: Boolean(fd.hasParent),
        donation_amount: donationAmount,
        payment_method: 'paystation',
        student_id: fd.studentId || null,
        registration_id: fd.registrationId || undefined,
        qr_token: fd.qrToken || undefined,
        year: activeYear,
        parent_booking_invoice: order.invoice_number,
        gateway_retry_count: Number(order.gateway_retry_count || 0) + 1,
        form_data: fd,
        return_origin: typeof window !== 'undefined' ? window.location.origin : undefined,
        currency: 'BDT',
        payment_amount: amountPayable,
        pay_with_charge: 0,
        reference: category === 'current' ? (fd.studentId || 'CURRENT') : 'ALUMNI-REUNION',
        cust_name: String(fd.fullName || order.customer_name || '').trim(),
        cust_phone: String(fd.mobileNumber || order.customer_phone || '').trim(),
        cust_email: (fd.email || order.customer_email || undefined) as string | undefined,
        cust_address: String(fd.address || ''),
        callback_url: callbackUrl,
        checkout_items: JSON.stringify({
          type: 'admin_pending_payment',
          sourceInvoice: order.invoice_number,
          category,
          batch: fd.batchName,
          tshirt: fd.tShirtSize,
          regId: fd.registrationId,
          hasParent: Boolean(fd.hasParent),
        }),
        opt_a: category,
        opt_b: String(fd.batchName || ''),
        opt_c: String(fd.registrationId || newInvoice),
      });

      if (!createRes.success || !createRes.paymentUrl) {
        return {
          success: false,
          error: createRes.error || 'Failed to initiate PayStation checkout session.',
        };
      }

      let validUrl: URL | null = null;
      try {
        const parsed = new URL(createRes.paymentUrl);
        if (parsed.protocol === 'https:' && parsed.hostname.endsWith('paystation.com.bd')) {
          validUrl = parsed;
        }
      } catch {
        validUrl = null;
      }

      if (!validUrl) {
        return { success: false, error: 'PayStation returned an invalid checkout URL.' };
      }

      return {
        success: true,
        alreadyPaid: false,
        invoiceNumber: createRes.invoiceNumber || newInvoice,
        paymentUrl: validUrl.toString(),
      };
    } catch (err: any) {
      return {
        success: false,
        error: err?.message || 'Unexpected error initiating PayStation payment.',
      };
    }
  }
}
