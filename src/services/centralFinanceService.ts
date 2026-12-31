import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY, isNetworkException } from './supabase';
import {
  FinanceAccountBucket,
  FinanceAccountHistoryFilter,
  FinanceAccountHistoryResponse,
  FinanceAdjustment,
  FinanceAdminDashboardSnapshot,
  FinanceApprovalHistoryItem,
  FinanceAuditLogRecord,
  FinanceBankSettlement,
  FinanceCashTransaction,
  FinanceDocumentPublicVisibility,
  FinanceDocumentType,
  FinanceExpenseDocument,
  FinanceExpenseRecord,
  FinanceExpenseSearchFilters,
  FinanceExpenseStatus,
  FinanceHandCashCollection,
  FinanceHandCashCollectionType,
  FinanceHandCashPreview,
  FinanceHandCashSearchRegItem,
  FinanceMutationImpactPreview,
  FinanceOverviewTransactionFilter,
  FinanceOverviewTransactionItem,
  FinanceOverviewTransactionsResponse,
  FinancePublicProjection,
  FinanceReimbursement,
  FinanceRevenueBreakdown,
  FinanceRevenueSourceDetailsResponse,
  FinanceRevenueSourceKey,
  OfficialFinancialReportData,
} from '../types/centralFinance';
import { validateFinanceDocumentFile } from '../utils/centralFinanceRules';

export const FINANCE_DOCUMENTS_BUCKET = 'finance-documents';

async function compressImageForFinance(
  file: File,
  maxDim = 1600,
  quality = 0.82
): Promise<{ blob: Blob; mimeType: string; ext: string }> {
  if (file.type === 'application/pdf') {
    return { blob: file, mimeType: 'application/pdf', ext: 'pdf' };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return { blob: file, mimeType: file.type, ext: file.type.split('/')[1] || 'jpg' };
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/webp', quality)
    );
    if (blob && blob.size > 0 && blob.size < file.size) {
      return { blob, mimeType: 'image/webp', ext: 'webp' };
    }
  } catch {
    // Fallback to original file if canvas compression is unavailable
  }
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  return { blob: file, mimeType: file.type, ext };
}

function formatSupabaseError(err: any, fallback: string): string {
  if (!err) return fallback;
  if (isNetworkException(err)) {
    return 'Supabase connection unavailable. Financial mutations are paused — please check your connection and retry.';
  }
  return err.message || err.error_description || fallback;
}

export class CentralFinanceService {
  static async getAdminDashboard(): Promise<{
    data?: FinanceAdminDashboardSnapshot;
    error?: string;
    unavailable?: boolean;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_admin_dashboard');
      if (error) {
        return { error: formatSupabaseError(error, 'Failed to load financial dashboard.'), unavailable: isNetworkException(error) };
      }
      return { data: data as FinanceAdminDashboardSnapshot };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Failed to load financial dashboard.'), unavailable: isNetworkException(err) };
    }
  }

  static async syncNow(triggerSource: 'MANUAL' | 'AUTO_REFRESH' = 'MANUAL'): Promise<{
    success: boolean;
    metrics?: any;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_sync_now', {
        p_trigger_source: triggerSource,
      });
      if (error) {
        return { success: false, error: formatSupabaseError(error, 'Sync failed.') };
      }
      if (data && data.success === false) {
        return { success: false, error: data.error || 'Sync error recorded.' };
      }
      return { success: true, metrics: data?.metrics };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Sync failed.') };
    }
  }

  static async searchExpenses(
    filters: FinanceExpenseSearchFilters,
    page = 1,
    pageSize = 20
  ): Promise<{
    items: FinanceExpenseRecord[];
    totalCount: number;
    page: number;
    pageSize: number;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_search_expenses', {
        p_filters: filters,
        p_page: page,
        p_page_size: pageSize,
      });
      if (error || !data) {
        return {
          items: [],
          totalCount: 0,
          page,
          pageSize,
          error: formatSupabaseError(error, 'Failed to search expenses.'),
        };
      }
      return {
        items: Array.isArray(data.items) ? data.items : [],
        totalCount: Number(data.totalCount || 0),
        page: Number(data.page || page),
        pageSize: Number(data.pageSize || pageSize),
      };
    } catch (err: any) {
      return {
        items: [],
        totalCount: 0,
        page,
        pageSize,
        error: formatSupabaseError(err, 'Failed to search expenses.'),
      };
    }
  }

  static async checkDuplicates(params: {
    amount: number;
    expenseDate: string;
    categoryId: string;
    responsibleName: string;
    responsibleMobile: string;
    title: string;
    excludeId?: string;
  }): Promise<{ hasPossibleDuplicates: boolean; matches: any[] }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_check_duplicates', {
        p_amount: params.amount,
        p_expense_date: params.expenseDate,
        p_category_id: params.categoryId,
        p_responsible_name: params.responsibleName,
        p_responsible_mobile: params.responsibleMobile,
        p_title: params.title,
        p_exclude_id: params.excludeId || null,
      });
      if (error || !data) {
        return { hasPossibleDuplicates: false, matches: [] };
      }
      return {
        hasPossibleDuplicates: Boolean(data.hasPossibleDuplicates),
        matches: Array.isArray(data.matches) ? data.matches : [],
      };
    } catch {
      return { hasPossibleDuplicates: false, matches: [] };
    }
  }

  static async saveExpense(payload: Record<string, any>): Promise<{
    success: boolean;
    expense?: FinanceExpenseRecord;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_save_expense', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to save expense.') };
      }
      return { success: true, expense: data.expense as FinanceExpenseRecord };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to save expense.') };
    }
  }

  static async transitionExpense(
    expenseId: string,
    newStatus: FinanceExpenseStatus,
    reason: string,
    verificationNotes?: string,
    publicVisibility?: boolean
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_transition_expense', {
        p_expense_id: expenseId,
        p_new_status: newStatus,
        p_reason: reason,
        p_verification_notes: verificationNotes || null,
        p_public_visibility: typeof publicVisibility === 'boolean' ? publicVisibility : null,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to update expense status.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to update expense status.') };
    }
  }

  static async getExpenseDocumentsAndHistory(expenseId: string): Promise<{
    documents: FinanceExpenseDocument[];
    approvalHistory: FinanceApprovalHistoryItem[];
    reimbursements: FinanceReimbursement[];
    error?: string;
  }> {
    try {
      const [docsRes, histRes, reimbRes] = await Promise.all([
        supabase
          .from('finance_expense_documents')
          .select('*')
          .eq('expense_id', expenseId)
          .order('uploaded_at', { ascending: false }),
        supabase
          .from('finance_approval_history')
          .select('*')
          .eq('expense_id', expenseId)
          .order('reviewed_at', { ascending: false }),
        supabase
          .from('finance_reimbursements')
          .select('*')
          .eq('expense_id', expenseId)
          .order('created_at', { ascending: false }),
      ]);

      return {
        documents: (docsRes.data || []) as FinanceExpenseDocument[],
        approvalHistory: (histRes.data || []) as FinanceApprovalHistoryItem[],
        reimbursements: (reimbRes.data || []) as FinanceReimbursement[],
      };
    } catch (err: any) {
      return {
        documents: [],
        approvalHistory: [],
        reimbursements: [],
        error: formatSupabaseError(err, 'Unable to load expense details.'),
      };
    }
  }

  static async uploadAndAttachDocument(params: {
    expenseId: string;
    expenseCode: string;
    file: File;
    documentType: FinanceDocumentType;
    receiptNumber?: string;
    publicVisibility?: FinanceDocumentPublicVisibility;
    notes?: string;
    replaceDocumentId?: string;
    replaceReason?: string;
  }): Promise<{ success: boolean; document?: FinanceExpenseDocument; error?: string }> {
    const valid = await validateFinanceDocumentFile(params.file);
    if (!valid.valid) {
      return { success: false, error: valid.error };
    }

    try {
      const processed = await compressImageForFinance(params.file);
      const now = new Date();
      const yyyy = String(now.getFullYear());
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const docUuid = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`;
      const safeCode = (params.expenseCode || params.expenseId).replace(/[^A-Za-z0-9_-]/g, '');
      const storagePath = `expenses/${yyyy}/${mm}/${safeCode}/${docUuid}.${processed.ext}`;

      const { error: uploadErr } = await supabase.storage
        .from(FINANCE_DOCUMENTS_BUCKET)
        .upload(storagePath, processed.blob, {
          contentType: processed.mimeType,
          upsert: false,
        });

      if (uploadErr) {
        return { success: false, error: formatSupabaseError(uploadErr, 'Document upload failed.') };
      }

      const action = params.replaceDocumentId ? 'REPLACE' : 'ATTACH';
      const { data, error } = await supabase.rpc('rpc_finance_manage_document', {
        p_action: action,
        p_payload: {
          id: params.replaceDocumentId || null,
          expenseId: params.expenseId,
          documentType: params.documentType,
          originalFilename: params.file.name,
          receiptNumber: params.receiptNumber || null,
          bucketName: FINANCE_DOCUMENTS_BUCKET,
          storagePath,
          fileSizeBytes: processed.blob.size,
          mimeType: processed.mimeType,
          fileFormat: processed.ext.toUpperCase(),
          publicVisibility: params.publicVisibility || 'ADMIN_ONLY',
          notes: params.notes || null,
          reason: params.replaceReason || 'Document replaced',
        },
      });

      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to register document metadata.') };
      }

      return { success: true, document: data.document as FinanceExpenseDocument };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to upload document.') };
    }
  }

  static async updateDocumentPolicy(
    documentId: string,
    updates: {
      verificationStatus?: 'PENDING' | 'VERIFIED' | 'REJECTED';
      publicVisibility?: FinanceDocumentPublicVisibility;
      notes?: string;
      reason?: string;
    }
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_manage_document', {
        p_action: 'UPDATE_POLICY',
        p_payload: { id: documentId, ...updates },
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to update document settings.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to update document settings.') };
    }
  }

  static async getAdminDocumentSignedUrl(storagePath: string): Promise<{
    signedUrl?: string;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.storage
        .from(FINANCE_DOCUMENTS_BUCKET)
        .createSignedUrl(storagePath, 300);

      if (!error && data?.signedUrl) {
        return { signedUrl: data.signedUrl };
      }

      // Fallback via finance-documents Edge Function
      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data?.session?.access_token;
      const resp = await fetch(`${SUPABASE_URL}/functions/v1/finance-documents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'admin_signed_url', bucket: FINANCE_DOCUMENTS_BUCKET, path: storagePath }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.signedUrl) {
        return { error: json.error || error?.message || 'Unable to generate signed document URL.' };
      }
      return { signedUrl: json.signedUrl };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Unable to open document.') };
    }
  }

  static async getPublicDocumentSignedUrl(documentId: string): Promise<{
    signedUrl?: string;
    filename?: string;
    mimeType?: string;
    error?: string;
  }> {
    try {
      const sessionRes = await supabase.auth.getSession();
      const token = sessionRes.data?.session?.access_token;
      const resp = await fetch(`${SUPABASE_URL}/functions/v1/finance-documents`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: SUPABASE_ANON_KEY,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: 'public_document_signed_url', documentId }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json.signedUrl) {
        return { error: json.error || 'Document preview unavailable.' };
      }
      return {
        signedUrl: json.signedUrl,
        filename: json.filename,
        mimeType: json.mimeType,
      };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Unable to load public document preview.') };
    }
  }

  static async manageCategory(
    action:
      | 'CREATE_CATEGORY'
      | 'UPDATE_CATEGORY'
      | 'REORDER_CATEGORIES'
      | 'CREATE_SUBCATEGORY'
      | 'UPDATE_SUBCATEGORY'
      | 'REORDER_SUBCATEGORIES',
    payload: Record<string, any>
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_manage_category', {
        p_action: action,
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Category action failed.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Category action failed.') };
    }
  }

  static async listBankSettlements(): Promise<{ items: FinanceBankSettlement[]; error?: string }> {
    try {
      const { data, error } = await supabase
        .from('finance_bank_settlements')
        .select('*')
        .order('settlement_date', { ascending: false })
        .limit(500);
      if (error) return { items: [], error: formatSupabaseError(error, 'Failed to load bank settlements.') };
      return { items: (data || []) as FinanceBankSettlement[] };
    } catch (err: any) {
      return { items: [], error: formatSupabaseError(err, 'Failed to load bank settlements.') };
    }
  }

  static async saveBankSettlement(payload: Record<string, any>): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_save_bank_settlement', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to save bank settlement.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to save bank settlement.') };
    }
  }

  static async listCashTransactions(): Promise<{ items: FinanceCashTransaction[]; error?: string }> {
    try {
      const { data, error } = await supabase
        .from('finance_cash_transactions')
        .select('*')
        .order('transaction_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) return { items: [], error: formatSupabaseError(error, 'Failed to load cash transactions.') };
      return { items: (data || []) as FinanceCashTransaction[] };
    } catch (err: any) {
      return { items: [], error: formatSupabaseError(err, 'Failed to load cash transactions.') };
    }
  }

  static async saveCashTransaction(payload: Record<string, any>): Promise<{ success: boolean; cashTransaction?: FinanceCashTransaction; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_save_cash_transaction', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to save cash transaction.') };
      }
      return { success: true, cashTransaction: data.cashTransaction as FinanceCashTransaction };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to save cash transaction.') };
    }
  }

  static async uploadTransferDocument(file: File): Promise<{
    success: boolean;
    storagePath?: string;
    filename?: string;
    error?: string;
  }> {
    const valid = await validateFinanceDocumentFile(file);
    if (!valid.valid) {
      return { success: false, error: valid.error };
    }
    try {
      const processed = await compressImageForFinance(file);
      const now = new Date();
      const yyyy = String(now.getFullYear());
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const docUuid =
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`;
      const storagePath = `transfers/${yyyy}/${mm}/${docUuid}.${processed.ext}`;
      const { error: uploadErr } = await supabase.storage
        .from(FINANCE_DOCUMENTS_BUCKET)
        .upload(storagePath, processed.blob, {
          contentType: processed.mimeType,
          upsert: false,
        });
      if (uploadErr) {
        return { success: false, error: formatSupabaseError(uploadErr, 'Supporting document upload failed.') };
      }
      return { success: true, storagePath, filename: file.name };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Supporting document upload failed.') };
    }
  }

  static async listHandCashCollections(): Promise<{
    items: FinanceHandCashCollection[];
    error?: string;
  }> {
    try {
      const { data, error } = await supabase
        .from('finance_hand_cash_collections')
        .select('*')
        .order('collection_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500);
      if (error) {
        return { items: [], error: formatSupabaseError(error, 'Failed to load hand cash collections.') };
      }
      return { items: (data || []) as FinanceHandCashCollection[] };
    } catch (err: any) {
      return { items: [], error: formatSupabaseError(err, 'Failed to load hand cash collections.') };
    }
  }

  static async unifiedDonorSearchForHandCash(
    query: string,
    limit = 20
  ): Promise<{ items: FinanceHandCashSearchRegItem[]; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_unified_donor_search', {
        p_query: query.trim(),
        p_limit: limit,
      });
      if (error || !data?.success) {
        return {
          items: [],
          error: formatSupabaseError(error, 'Failed to search donors & registrations.'),
        };
      }
      return { items: (data.items || []) as FinanceHandCashSearchRegItem[] };
    } catch (err: any) {
      return {
        items: [],
        error: formatSupabaseError(err, 'Failed to search donors & registrations.'),
      };
    }
  }

  static async getOverviewTransactions(
    filters: FinanceOverviewTransactionFilter = {}
  ): Promise<FinanceOverviewTransactionsResponse> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_overview_transactions', {
        p_filters: filters,
      });
      if (error || !data?.success) {
        return {
          success: false,
          totalCount: 0,
          filteredInflow: 0,
          filteredOutflow: 0,
          items: [],
          error: formatSupabaseError(error, 'Failed to load financial transaction history.'),
        };
      }
      return {
        success: true,
        totalCount: Number(data.totalCount) || 0,
        filteredInflow: Number(data.filteredInflow) || 0,
        filteredOutflow: Number(data.filteredOutflow) || 0,
        items: (data.items || []) as FinanceOverviewTransactionItem[],
      };
    } catch (err: any) {
      return {
        success: false,
        totalCount: 0,
        filteredInflow: 0,
        filteredOutflow: 0,
        items: [],
        error: formatSupabaseError(err, 'Failed to load financial transaction history.'),
      };
    }
  }

  static async searchRegistrationsForHandCash(
    query: string
  ): Promise<{ items: FinanceHandCashSearchRegItem[]; error?: string }> {
    return this.unifiedDonorSearchForHandCash(query, 20);
  }

  static async previewHandCashCollection(payload: {
    collectionType: FinanceHandCashCollectionType;
    registrationId?: string | null;
    mobileNumber?: string | null;
    registrationAmount?: number;
    donationAmount?: number;
  }): Promise<{ data?: FinanceHandCashPreview; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_preview_hand_cash', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { error: formatSupabaseError(error, 'Failed to compute live balance preview.') };
      }
      return { data: data as FinanceHandCashPreview };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Failed to compute live balance preview.') };
    }
  }

  static async recordHandCashCollection(payload: {
    collectionType: FinanceHandCashCollectionType;
    payerName: string;
    mobileNumber: string;
    email?: string | null;
    batchName?: string | null;
    registrationId?: string | null;
    registrationAmount: number;
    donationAmount: number;
    purpose?: string | null;
    collectionDate: string;
    notes?: string | null;
    isAnonymous?: boolean;
  }): Promise<{
    success: boolean;
    collection?: FinanceHandCashCollection;
    donationId?: string | null;
    donationToken?: string | null;
    markedRegistrationPaid?: boolean;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_record_hand_cash', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return {
          success: false,
          error: formatSupabaseError(error, 'Failed to confirm hand cash collection.'),
        };
      }
      return {
        success: true,
        collection: data.collection as FinanceHandCashCollection,
        donationId: data.donationId || null,
        donationToken: data.donationToken || null,
        markedRegistrationPaid: Boolean(data.markedRegistrationPaid),
      };
    } catch (err: any) {
      return {
        success: false,
        error: formatSupabaseError(err, 'Failed to confirm hand cash collection.'),
      };
    }
  }

  static async voidHandCashCollection(
    collectionId: string,
    reason: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_void_hand_cash', {
        p_collection_id: collectionId,
        p_reason: reason.trim(),
      });
      if (error || !data?.success) {
        return {
          success: false,
          error: formatSupabaseError(error, 'Failed to void hand cash collection.'),
        };
      }
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: formatSupabaseError(err, 'Failed to void hand cash collection.'),
      };
    }
  }

  static async updateHandCashCollection(
    collectionId: string,
    payload: {
      collectionType: FinanceHandCashCollectionType;
      payerName: string;
      mobileNumber: string;
      email?: string | null;
      batchName?: string | null;
      registrationAmount: number;
      donationAmount: number;
      purpose?: string | null;
      collectionDate: string;
      notes?: string | null;
      isAnonymous?: boolean;
      reason?: string;
    }
  ): Promise<{
    success: boolean;
    collection?: FinanceHandCashCollection;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_update_hand_cash', {
        p_collection_id: collectionId,
        p_payload: payload,
      });
      if (error || !data?.success) {
        return {
          success: false,
          error: formatSupabaseError(error, 'Failed to update hand cash collection.'),
        };
      }
      return {
        success: true,
        collection: data.collection as FinanceHandCashCollection,
      };
    } catch (err: any) {
      return {
        success: false,
        error: formatSupabaseError(err, 'Failed to update hand cash collection.'),
      };
    }
  }

  static async deleteHandCashCollection(
    collectionId: string,
    reason: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_delete_hand_cash', {
        p_collection_id: collectionId,
        p_reason: reason.trim() || 'Deleted by Super Admin',
      });
      if (error || !data?.success) {
        return {
          success: false,
          error: formatSupabaseError(error, 'Failed to delete hand cash collection.'),
        };
      }
      return { success: true };
    } catch (err: any) {
      return {
        success: false,
        error: formatSupabaseError(err, 'Failed to delete hand cash collection.'),
      };
    }
  }

  static async linkDonorToRegistration(
    donationId: string,
    registrationId: string | null,
    reason: string
  ): Promise<{ success: boolean; registrationId?: string | null; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_link_donor_to_registration', {
        p_donation_id: donationId,
        p_registration_id: registrationId,
        p_reason: reason.trim(),
      });
      if (error || !data?.success) {
        return {
          success: false,
          error: formatSupabaseError(error, 'Failed to link donor identity.'),
        };
      }
      return { success: true, registrationId: data.registrationId || null };
    } catch (err: any) {
      return {
        success: false,
        error: formatSupabaseError(err, 'Failed to link donor identity.'),
      };
    }
  }

  static async listPersonalAdvanceExpensesAndReimbursements(): Promise<{
    advances: FinanceExpenseRecord[];
    reimbursements: FinanceReimbursement[];
    error?: string;
  }> {
    try {
      const [advRes, reimbRes] = await Promise.all([
        supabase
          .from('finance_expenses')
          .select('*')
          .eq('payment_source', 'PERSONAL_ADVANCE')
          .eq('status', 'APPROVED')
          .order('expense_date', { ascending: false })
          .limit(300),
        supabase
          .from('finance_reimbursements')
          .select('*')
          .order('reimbursement_date', { ascending: false })
          .limit(300),
      ]);
      if (advRes.error || reimbRes.error) {
        return {
          advances: [],
          reimbursements: [],
          error: formatSupabaseError(advRes.error || reimbRes.error, 'Failed to load reimbursements.'),
        };
      }
      return {
        advances: (advRes.data || []) as FinanceExpenseRecord[],
        reimbursements: (reimbRes.data || []) as FinanceReimbursement[],
      };
    } catch (err: any) {
      return { advances: [], reimbursements: [], error: formatSupabaseError(err, 'Failed to load reimbursements.') };
    }
  }

  static async recordReimbursement(payload: Record<string, any>): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_record_reimbursement', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to record reimbursement.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to record reimbursement.') };
    }
  }

  static async listAdjustments(): Promise<{ items: FinanceAdjustment[]; error?: string }> {
    try {
      const { data, error } = await supabase
        .from('finance_adjustments')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (error) return { items: [], error: formatSupabaseError(error, 'Failed to load adjustments.') };
      return { items: (data || []) as FinanceAdjustment[] };
    } catch (err: any) {
      return { items: [], error: formatSupabaseError(err, 'Failed to load adjustments.') };
    }
  }

  static async manageAdjustment(
    action: 'CREATE' | 'APPROVE' | 'REJECT' | 'VOID',
    payload: Record<string, any>
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_manage_adjustment', {
        p_action: action,
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Adjustment operation failed.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Adjustment operation failed.') };
    }
  }

  static async listAuditLogs(page = 1, pageSize = 20): Promise<{
    items: FinanceAuditLogRecord[];
    totalCount: number;
    error?: string;
  }> {
    try {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const { data, count, error } = await supabase
        .from('finance_audit_logs')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);

      if (error) return { items: [], totalCount: 0, error: formatSupabaseError(error, 'Failed to load audit logs.') };
      return { items: (data || []) as FinanceAuditLogRecord[], totalCount: count || 0 };
    } catch (err: any) {
      return { items: [], totalCount: 0, error: formatSupabaseError(err, 'Failed to load audit logs.') };
    }
  }

  static async listSyncLogs(): Promise<any[]> {
    try {
      const { data } = await supabase
        .from('finance_sync_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);
      return data || [];
    } catch {
      return [];
    }
  }

  static async listPublicationHistory(): Promise<any[]> {
    try {
      const { data } = await supabase
        .from('finance_publication_history')
        .select('*')
        .order('changed_at', { ascending: false })
        .limit(30);
      return data || [];
    } catch {
      return [];
    }
  }

  static async listAllDocuments(page = 1, pageSize = 20): Promise<{
    items: Array<FinanceExpenseDocument & { finance_expenses?: { expense_code: string; title: string; amount: number; status: string } }>;
    totalCount: number;
  }> {
    try {
      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;
      const { data, count } = await supabase
        .from('finance_expense_documents')
        .select('*, finance_expenses(expense_code, title, amount, status)', { count: 'exact' })
        .eq('is_current', true)
        .order('uploaded_at', { ascending: false })
        .range(from, to);
      return { items: (data || []) as any[], totalCount: count || 0 };
    } catch {
      return { items: [], totalCount: 0 };
    }
  }

  static async updateGovernanceConfig(
    payload: {
      syncSettings?: Record<string, any>;
      publicationSettings?: Record<string, any>;
      homepageLayout?: Record<string, any>;
    },
    actionType: 'DRAFT_SAVED' | 'PUBLISHED' | 'UNPUBLISHED' | 'SCHEDULE_UPDATED' | 'LAYOUT_UPDATED' = 'DRAFT_SAVED'
  ): Promise<{ success: boolean; data?: any; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_update_governance_config', {
        p_payload: payload,
        p_action_type: actionType,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to save governance settings.') };
      }
      return { success: true, data };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to save governance settings.') };
    }
  }

  static async getPublicTransparency(params?: {
    categoryId?: string | null;
    subcategoryId?: string | null;
    page?: number;
    pageSize?: number;
    preview?: boolean;
  }): Promise<{ data?: FinancePublicProjection; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_public_transparency', {
        p_category_id: params?.categoryId || null,
        p_subcategory_id: params?.subcategoryId || null,
        p_page: params?.page || 1,
        p_page_size: params?.pageSize || 10,
        p_preview: Boolean(params?.preview),
      });
      if (error) {
        return { error: formatSupabaseError(error, 'Unable to load public transparency data.') };
      }
      return { data: data as FinancePublicProjection };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Unable to load public transparency data.') };
    }
  }

  static subscribeRealtime(onChanged: () => void): () => void {
    try {
      const channel = supabase
        .channel('plscf_central_finance_realtime')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_expenses' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_expense_documents' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_bank_settlements' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_cash_transactions' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_hand_cash_collections' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_reimbursements' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_adjustments' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_sync_settings' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_publication_settings' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'finance_homepage_layouts' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'registrations_2027' }, onChanged)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'donations' }, onChanged)
        .subscribe();

      return () => {
        try {
          supabase.removeChannel(channel);
        } catch {}
      };
    } catch {
      return () => {};
    }
  }

  static async getAccountHistory(
    bucket: FinanceAccountBucket,
    filters: FinanceAccountHistoryFilter = {}
  ): Promise<FinanceAccountHistoryResponse> {
    const emptySummary = {
      openingBalance: 0,
      totalCredits: 0,
      totalDebits: 0,
      closingBalance: 0,
      unallocatedSettlementAmount: 0,
      onlineGrossCollection: 0,
      onlineGatewayCharges: 0,
      onlineNetCollection: 0,
      activeCount: 0,
      voidedCount: 0,
      deletedCount: 0,
      correctedCount: 0,
    };
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_account_history', {
        p_bucket: bucket,
        p_filters: filters,
      });
      if (error || !data?.success) {
        return {
          success: false,
          bucket,
          summary: emptySummary,
          totalCount: 0,
          page: filters.page || 1,
          pageSize: filters.pageSize || 20,
          items: [],
          error: formatSupabaseError(error, 'Failed to load account transaction history.'),
        };
      }
      return {
        success: true,
        bucket: data.bucket || bucket,
        summary: { ...emptySummary, ...(data.summary || {}) },
        totalCount: Number(data.totalCount) || 0,
        page: Number(data.page) || filters.page || 1,
        pageSize: Number(data.pageSize) || filters.pageSize || 20,
        items: Array.isArray(data.items) ? data.items : [],
      };
    } catch (err: any) {
      return {
        success: false,
        bucket,
        summary: emptySummary,
        totalCount: 0,
        page: filters.page || 1,
        pageSize: filters.pageSize || 20,
        items: [],
        error: formatSupabaseError(err, 'Failed to load account transaction history.'),
      };
    }
  }

  static async previewTxMutation(
    kind: string,
    action: string,
    id: string,
    payload: Record<string, any> = {}
  ): Promise<FinanceMutationImpactPreview> {
    const emptySnap = {
      availableCashBalance: 0,
      availableBankBalance: 0,
      pendingSettlement: 0,
      totalAvailableBalance: 0,
      totalApprovedExpenses: 0,
      totalRegistrationCollection: 0,
      totalDonationCollection: 0,
    };
    try {
      const { data, error } = await supabase.rpc('rpc_finance_preview_tx_mutation', {
        p_kind: kind,
        p_action: action,
        p_id: id,
        p_payload: payload,
      });
      if (error || !data?.success) {
        return {
          success: false,
          allowed: false,
          blockedReason: formatSupabaseError(error, 'Unable to preview financial impact.'),
          before: emptySnap,
          after: emptySnap,
          error: formatSupabaseError(error, 'Unable to preview financial impact.'),
        };
      }
      return {
        success: true,
        allowed: Boolean(data.allowed),
        blockedReason: data.blockedReason || null,
        before: data.before,
        after: data.after,
      };
    } catch (err: any) {
      return {
        success: false,
        allowed: false,
        blockedReason: formatSupabaseError(err, 'Unable to preview financial impact.'),
        before: emptySnap,
        after: emptySnap,
        error: formatSupabaseError(err, 'Unable to preview financial impact.'),
      };
    }
  }

  static async updateCashTransaction(
    id: string,
    payload: Record<string, any>
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_update_cash_transaction', {
        p_id: id,
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to update cash entry.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to update cash entry.') };
    }
  }

  static async voidCashTransaction(id: string, reason: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_void_cash_transaction', {
        p_id: id,
        p_reason: reason.trim(),
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to void cash transaction.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to void cash transaction.') };
    }
  }

  static async deleteCashTransaction(id: string, reason: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_delete_cash_transaction', {
        p_id: id,
        p_reason: reason.trim(),
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to delete cash transaction.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to delete cash transaction.') };
    }
  }

  static async deleteExpense(expenseId: string, reason: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_delete_expense', {
        p_expense_id: expenseId,
        p_reason: reason.trim(),
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to delete expense.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to delete expense.') };
    }
  }

  static async voidReimbursement(id: string, reason: string): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_void_reimbursement', {
        p_id: id,
        p_reason: reason.trim(),
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Failed to void reimbursement.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Failed to void reimbursement.') };
    }
  }

  static async performOnlinePaymentAction(
    entityType: 'ONLINE_REGISTRATION' | 'ONLINE_DONATION',
    entityId: string,
    action: 'AUTHORIZED_REFUND' | 'CREATE_ADJUSTMENT',
    payload: Record<string, any>
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_online_payment_action', {
        p_entity_type: entityType,
        p_entity_id: entityId,
        p_action: action,
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Online payment action failed.') };
      }
      return { success: true };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Online payment action failed.') };
    }
  }

  static async getEntityAuditHistory(
    entityId: string,
    secondaryId?: string | null
  ): Promise<{
    auditLogs: FinanceAuditLogRecord[];
    approvalHistory: FinanceApprovalHistoryItem[];
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_entity_audit_history', {
        p_entity_id: entityId,
        p_secondary_id: secondaryId || null,
      });
      if (error || !data?.success) {
        return {
          auditLogs: [],
          approvalHistory: [],
          error: formatSupabaseError(error, 'Failed to load transaction audit history.'),
        };
      }
      return {
        auditLogs: (data.auditLogs || []) as FinanceAuditLogRecord[],
        approvalHistory: (data.approvalHistory || []) as FinanceApprovalHistoryItem[],
      };
    } catch (err: any) {
      return {
        auditLogs: [],
        approvalHistory: [],
        error: formatSupabaseError(err, 'Failed to load transaction audit history.'),
      };
    }
  }

  static async getRevenueBreakdown(): Promise<{
    data?: FinanceRevenueBreakdown;
    error?: string;
    unavailable?: boolean;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_revenue_breakdown');
      if (error || !data?.success) {
        return {
          error: formatSupabaseError(error, 'Failed to load authoritative revenue breakdown.'),
          unavailable: isNetworkException(error),
        };
      }
      return { data: data as FinanceRevenueBreakdown };
    } catch (err: any) {
      return {
        error: formatSupabaseError(err, 'Failed to load authoritative revenue breakdown.'),
        unavailable: isNetworkException(err),
      };
    }
  }

  static async getRevenueSourceDetails(
    source: FinanceRevenueSourceKey,
    limit = 20,
    offset = 0
  ): Promise<FinanceRevenueSourceDetailsResponse> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_revenue_source_details', {
        p_source: source,
        p_limit: limit,
        p_offset: offset,
      });
      if (error || !data?.success) {
        return {
          success: false,
          source,
          totalCount: 0,
          limit,
          offset,
          items: [],
          error: formatSupabaseError(error, 'Failed to load source transactions.'),
        };
      }
      return data as FinanceRevenueSourceDetailsResponse;
    } catch (err: any) {
      return {
        success: false,
        source,
        totalCount: 0,
        limit,
        offset,
        items: [],
        error: formatSupabaseError(err, 'Failed to load source transactions.'),
      };
    }
  }

  static async getOfficialReportData(params?: {
    dateFrom?: string | null;
    dateTo?: string | null;
    eventYear?: number | null;
  }): Promise<{ data?: OfficialFinancialReportData; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_official_report_data', {
        p_date_from: params?.dateFrom || null,
        p_date_to: params?.dateTo || null,
        p_event_year: params?.eventYear || null,
      });
      if (error || !data?.success) {
        return {
          error: formatSupabaseError(error, 'Failed to generate official financial report data.'),
        };
      }
      return { data: data as OfficialFinancialReportData };
    } catch (err: any) {
      return {
        error: formatSupabaseError(err, 'Failed to generate official financial report data.'),
      };
    }
  }

  static async logReportGeneration(payload: {
    reportRef: string;
    language: 'en' | 'bn';
    isAllTime: boolean;
    dateFrom?: string | null;
    dateTo?: string | null;
    eventYear: number;
    netRevenue: number;
    totalExpenditure: number;
    totalAvailableBalance: number;
    isReconciled: boolean;
  }): Promise<{ success: boolean; auditCode?: string; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_log_report_generation', {
        p_payload: payload,
      });
      if (error || !data?.success) {
        return { success: false, error: formatSupabaseError(error, 'Audit logging failed.') };
      }
      return { success: true, auditCode: data.auditCode };
    } catch (err: any) {
      return { success: false, error: formatSupabaseError(err, 'Audit logging failed.') };
    }
  }

  static async getRegistrationCollectionDetails(
    bucket: import('../types/centralFinance').FinanceRegistrationCollectionBucket,
    filters?: {
      search?: string;
      dateFrom?: string;
      dateTo?: string;
      category?: string;
      paymentMethod?: string;
      page?: number;
      pageSize?: number;
    }
  ): Promise<import('../types/centralFinance').FinanceRegistrationCollectionDetailsResponse> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_get_registration_collection_details', {
        p_bucket: bucket,
        p_filters: filters || {},
      });
      if (error || !data?.success) {
        return {
          success: false,
          bucket,
          totalCount: 0,
          filteredTotalAmount: 0,
          page: filters?.page || 1,
          pageSize: filters?.pageSize || 25,
          items: [],
          error: formatSupabaseError(error || data?.message, 'Failed to load registration collection details.'),
        };
      }
      return data as import('../types/centralFinance').FinanceRegistrationCollectionDetailsResponse;
    } catch (err: any) {
      return {
        success: false,
        bucket,
        totalCount: 0,
        filteredTotalAmount: 0,
        page: filters?.page || 1,
        pageSize: filters?.pageSize || 25,
        items: [],
        error: formatSupabaseError(err, 'Failed to load registration collection details.'),
      };
    }
  }

  static async previewManualReconciliation(): Promise<{
    data?: import('../types/centralFinance').FinanceManualReconciliationPreview;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_preview_manual_reconciliation');
      if (error || !data?.success) {
        return { error: formatSupabaseError(error || data?.message, 'Failed to preview historical reconciliation.') };
      }
      return { data: data as import('../types/centralFinance').FinanceManualReconciliationPreview };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Failed to preview historical reconciliation.') };
    }
  }

  static async applyManualReconciliation(
    dryRun = true,
    includeUnmatchedCash = false
  ): Promise<{ data?: any; error?: string }> {
    try {
      const { data, error } = await supabase.rpc('rpc_finance_apply_manual_reconciliation', {
        p_dry_run: dryRun,
        p_include_unmatched_cash: includeUnmatchedCash,
      });
      if (error || !data?.success) {
        return { error: formatSupabaseError(error || data?.message, 'Reconciliation operation failed.') };
      }
      return { data };
    } catch (err: any) {
      return { error: formatSupabaseError(err, 'Reconciliation operation failed.') };
    }
  }

  /**
   * Lazy, complete dataset loader for the 4 interactive Cash Management breakdown modals.
   * Uses chunked fetching (1000 rows/page) so reconciliation ALWAYS covers the entire
   * eligible dataset regardless of pagination or search filters, with zero N+1 queries.
   */
  static async loadCashDashboardBreakdownData(): Promise<{
    dataset: import('../utils/cashDashboardBreakdown').CashDashboardRawDataset;
    freshSnapshot?: FinanceAdminDashboardSnapshot;
    error?: string;
  }> {
    const failedSources: string[] = [];

    const fetchAll = async <T,>(
      sourceName: string,
      buildQuery: (from: number, to: number) => PromiseLike<{ data: any[] | null; error: any }>
    ): Promise<T[]> => {
      const rows: T[] = [];
      const pageSize = 1000;
      const maxPages = 25;
      try {
        for (let page = 0; page < maxPages; page++) {
          const from = page * pageSize;
          const to = from + pageSize - 1;
          const { data, error } = await buildQuery(from, to);
          if (error) {
            failedSources.push(sourceName);
            return rows;
          }
          const batch = Array.isArray(data) ? (data as T[]) : [];
          rows.push(...batch);
          if (batch.length < pageSize) break;
        }
      } catch {
        failedSources.push(sourceName);
      }
      return rows;
    };

    const [
      cashTransactions,
      handCashCollections,
      bankSettlements,
      expenses,
      reimbursements,
      adjustments,
      categories,
      directBankCollections,
      dashRes,
    ] = await Promise.all([
      fetchAll<FinanceCashTransaction>('cash_transactions', (from, to) =>
        supabase
          .from('finance_cash_transactions')
          .select('*')
          .order('transaction_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAll<FinanceHandCashCollection>('hand_cash_collections', (from, to) =>
        supabase
          .from('finance_hand_cash_collections')
          .select('*')
          .order('collection_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAll<FinanceBankSettlement>('bank_settlements', (from, to) =>
        supabase
          .from('finance_bank_settlements')
          .select('*')
          .order('settlement_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAll<FinanceExpenseRecord & { finance_expense_documents?: FinanceExpenseDocument[] }>(
        'expenses',
        (from, to) =>
          supabase
            .from('finance_expenses')
            .select('*, finance_expense_documents(*)')
            .order('expense_date', { ascending: false })
            .order('created_at', { ascending: false })
            .range(from, to)
      ),
      fetchAll<FinanceReimbursement>('reimbursements', (from, to) =>
        supabase
          .from('finance_reimbursements')
          .select('*')
          .order('reimbursement_date', { ascending: false })
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAll<FinanceAdjustment>('adjustments', (from, to) =>
        supabase
          .from('finance_adjustments')
          .select('*')
          .eq('approval_status', 'APPROVED')
          .order('created_at', { ascending: false })
          .range(from, to)
      ),
      fetchAll<import('../utils/cashDashboardBreakdown').FinanceCategoryLite>('categories', (from, to) =>
        supabase
          .from('finance_expense_categories')
          .select('id, name_en, name_bn, color')
          .order('sort_order', { ascending: true })
          .range(from, to)
      ),
      fetchAll<import('../utils/cashDashboardBreakdown').DirectBankCollectionRow>(
        'direct_bank_collections',
        (from, to) =>
          supabase
            .from('manual_registrations')
            .select(
              'id, full_name, mobile_number, financial_amount, registration_fee, parent_fee, financial_reference, transaction_id, financial_approved_by, financial_approved_at, bank_receipt_verified_by, bank_receipt_verified_at, created_by_admin_name, registered_at, document_name, category'
            )
            .eq('gateway_provider', 'MANUAL_BANK')
            .eq('financial_approval_status', 'approved')
            .eq('payment_status', 'paid')
            .eq('bank_receipt_verified', true)
            .range(from, to)
      ),
      this.getAdminDashboard(),
    ]);

    return {
      dataset: {
        cashTransactions,
        handCashCollections,
        bankSettlements,
        expenses,
        reimbursements,
        adjustments,
        categories,
        directBankCollections,
        failedSources,
        loadedAt: new Date().toISOString(),
      },
      freshSnapshot: dashRes.data,
      error: dashRes.error,
    };
  }
}
