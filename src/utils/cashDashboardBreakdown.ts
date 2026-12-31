/**
 * Cash Management Dashboard Breakdown & Automatic Reconciliation Engine
 * Pure, side-effect-free calculation helpers using integer minor units (paisa)
 * to guarantee zero floating-point drift and exact parity with `fn_finance_compute_metrics()`.
 */

import {
  FinanceAdjustment,
  FinanceAdminDashboardSnapshot,
  FinanceBankSettlement,
  FinanceCashTransaction,
  FinanceExpenseDocument,
  FinanceExpenseRecord,
  FinanceHandCashCollection,
  FinanceReimbursement,
} from '../types/centralFinance';
import { formatBdtAmount } from './centralFinanceRules';

type FinanceAdminDashboardMetrics = FinanceAdminDashboardSnapshot['metrics'];

export type CashDashboardCardType =
  | 'cash_balance'
  | 'bank_balance'
  | 'cash_expenses'
  | 'internal_transfers';

export interface BreakdownReceiptRef {
  kind: 'expense_docs' | 'storage_path';
  label: string;
  expenseCode?: string;
  documents?: FinanceExpenseDocument[];
  storagePath?: string;
  filename?: string;
  mimeType?: string;
}

export interface BreakdownTransactionItem {
  id: string;
  txCode: string;
  date: string;
  timestamp: string;
  sectionKey: string;
  sign: '+' | '-' | '0';
  category: string;
  partyName: string;
  description: string;
  amount: number;
  amountPaisa: number;
  paymentMethod: string;
  paymentSource?: string;
  processedBy: string;
  approvedBy?: string | null;
  approvedAt?: string | null;
  status: string;
  referenceNo?: string | null;
  receipt?: BreakdownReceiptRef | null;
  isEligible: boolean;
  excludedReason?: string | null;
  // Gateway settlement specific fields
  grossAmount?: number;
  gatewayFee?: number;
  otherDeductions?: number;
  netSettlementAmount?: number;
  gatewayTrxId?: string | null;
  bankReference?: string | null;
  // Transfer specific fields
  sourceAccount?: string;
  destinationAccount?: string;
  // Duplicate flag
  duplicateWarning?: string | null;
  rawType?: string;
}

export interface BreakdownSection {
  key: string;
  labelEn: string;
  labelBn: string;
  sign: '+' | '-' | '0';
  amount: number;
  amountPaisa: number;
  count: number;
  items: BreakdownTransactionItem[];
  subtitleEn?: string;
  subtitleBn?: string;
  percentage?: number;
  colorHex?: string;
  infoOnly?: boolean;
}

export interface ReconciliationResult {
  status: 'verified' | 'mismatch' | 'unable_to_verify';
  dashboardAmount: number;
  calculatedAmount: number;
  difference: number;
  differencePaisa: number;
  reasons: string[];
  duplicateRefs: string[];
  missingDataSources: string[];
}

export interface CashBalanceBreakdownResult {
  sections: BreakdownSection[];
  openingBalance: number;
  totalInflows: number;
  totalOutflows: number;
  calculatedBalance: number;
  eligibleCount: number;
  excludedItems: BreakdownTransactionItem[];
  allItems: BreakdownTransactionItem[];
  reconciliation: ReconciliationResult;
}

export interface BankBalanceBreakdownResult {
  sections: BreakdownSection[];
  openingBalance: number;
  totalCredits: number;
  totalDebits: number;
  calculatedBalance: number;
  pendingGatewaySettlement: number;
  directBkashWalletBalance: number;
  eligibleCount: number;
  excludedItems: BreakdownTransactionItem[];
  allItems: BreakdownTransactionItem[];
  reconciliation: ReconciliationResult;
}

export interface CashExpensesBreakdownResult {
  categories: BreakdownSection[];
  totalApprovedCashExpenses: number;
  eligibleCount: number;
  excludedItems: BreakdownTransactionItem[];
  allItems: BreakdownTransactionItem[];
  reconciliation: ReconciliationResult;
}

export interface InternalTransfersBreakdownResult {
  cashToBank: BreakdownSection;
  bankToCash: BreakdownSection;
  cashToBankTotal: number;
  bankToCashTotal: number;
  netMovement: number;
  netDirection: 'BANK_TO_CASH' | 'CASH_TO_BANK' | 'BALANCED';
  combinedImpact: number;
  eligibleCount: number;
  excludedItems: BreakdownTransactionItem[];
  allItems: BreakdownTransactionItem[];
  reconciliation: ReconciliationResult;
}

export interface DirectBankCollectionRow {
  id: string;
  full_name: string;
  mobile_number?: string | null;
  financial_amount?: number | null;
  registration_fee?: number | null;
  parent_fee?: number | null;
  financial_reference?: string | null;
  transaction_id?: string | null;
  financial_approved_by?: string | null;
  financial_approved_at?: string | null;
  bank_receipt_verified_by?: string | null;
  bank_receipt_verified_at?: string | null;
  created_by_admin_name?: string | null;
  registered_at?: string | null;
  document_name?: string | null;
  category?: string | null;
}

export interface FinanceCategoryLite {
  id: string;
  name_en: string;
  name_bn?: string | null;
  color?: string | null;
}

export interface CashDashboardRawDataset {
  cashTransactions: FinanceCashTransaction[];
  handCashCollections: FinanceHandCashCollection[];
  bankSettlements: FinanceBankSettlement[];
  expenses: Array<FinanceExpenseRecord & { finance_expense_documents?: FinanceExpenseDocument[] }>;
  reimbursements: FinanceReimbursement[];
  adjustments: FinanceAdjustment[];
  categories: FinanceCategoryLite[];
  directBankCollections: DirectBankCollectionRow[];
  /** Names of any tables that failed to load; causes status='unable_to_verify'. */
  failedSources: string[];
  loadedAt: string;
}

export function toPaisa(value: number | string | null | undefined): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function fromPaisa(paisa: number): number {
  return Math.round(paisa) / 100;
}

function sumPaisa(values: Array<number | string | null | undefined>): number {
  let acc = 0;
  for (const v of values) {
    acc += toPaisa(v);
  }
  return acc;
}

function findDuplicateKeys(keys: Array<string | null | undefined>): Set<string> {
  const counts = new Map<string, number>();
  for (const k of keys) {
    const clean = (k || '').trim();
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) || 0) + 1);
  }
  const dups = new Set<string>();
  counts.forEach((c, k) => {
    if (c > 1) dups.add(k);
  });
  return dups;
}

function formatMethodLabel(method?: string | null): string {
  const m = (method || '').trim().toUpperCase();
  if (!m) return 'Cash';
  return m.replace(/_/g, ' ');
}

function buildExpenseReceipt(
  exp: FinanceExpenseRecord & { finance_expense_documents?: FinanceExpenseDocument[] }
): BreakdownReceiptRef | null {
  const docs = (exp.finance_expense_documents || []).filter((d) => d.is_current !== false);
  if (docs.length === 0) return null;
  return {
    kind: 'expense_docs',
    label: docs.length === 1 ? docs[0].original_filename : `${docs.length} Attachments`,
    expenseCode: exp.expense_code,
    documents: docs,
  };
}

function buildReconciliation(params: {
  dashboardAmount: number;
  calculatedPaisa: number;
  failedSources: string[];
  requiredSources: string[];
  duplicateRefs: string[];
  extraReasons?: string[];
}): ReconciliationResult {
  const dashboardPaisa = toPaisa(params.dashboardAmount);
  const diffPaisa = dashboardPaisa - params.calculatedPaisa;
  const missingDataSources = params.requiredSources.filter((s) => params.failedSources.includes(s));

  if (missingDataSources.length > 0) {
    return {
      status: 'unable_to_verify',
      dashboardAmount: fromPaisa(dashboardPaisa),
      calculatedAmount: fromPaisa(params.calculatedPaisa),
      difference: fromPaisa(diffPaisa),
      differencePaisa: diffPaisa,
      reasons: [`Missing authoritative dataset(s): ${missingDataSources.join(', ')}.`],
      duplicateRefs: params.duplicateRefs,
      missingDataSources,
    };
  }

  const reasons = [...(params.extraReasons || [])];
  if (params.duplicateRefs.length > 0) {
    reasons.push(`Potential duplicate reference(s) detected: ${params.duplicateRefs.slice(0, 5).join(', ')}.`);
  }

  if (Math.abs(diffPaisa) === 0 && reasons.length === 0) {
    return {
      status: 'verified',
      dashboardAmount: fromPaisa(dashboardPaisa),
      calculatedAmount: fromPaisa(params.calculatedPaisa),
      difference: 0,
      differencePaisa: 0,
      reasons: [],
      duplicateRefs: [],
      missingDataSources: [],
    };
  }

  if (Math.abs(diffPaisa) > 0 && reasons.length === 0) {
    reasons.push(
      `Dashboard figure differs from the calculated eligible transactions by ${formatBdtAmount(fromPaisa(Math.abs(diffPaisa)), true)}.`
    );
  }

  return {
    status: Math.abs(diffPaisa) > 0 ? 'mismatch' : 'mismatch',
    dashboardAmount: fromPaisa(dashboardPaisa),
    calculatedAmount: fromPaisa(params.calculatedPaisa),
    difference: fromPaisa(diffPaisa),
    differencePaisa: diffPaisa,
    reasons,
    duplicateRefs: params.duplicateRefs,
    missingDataSources: [],
  };
}

/**
 * 1. AVAILABLE CASH BALANCE BREAKDOWN
 * Exact parity with `fn_finance_compute_metrics()`:
 *   opening_cash_balance (settings)
 *   + VERIFIED cash_tx OPENING_BALANCE
 *   + VERIFIED Hand Cash Collections / linked CASH_RECEIVED
 *   + VERIFIED unlinked CASH_RECEIVED
 *   + VERIFIED BANK_TO_CASH transfers
 *   + VERIFIED CASH_ADJUSTMENT_ADD + approved CASH_BALANCE additions (non-AUTO_SYNC)
 *   - MAX(APPROVED CASH finance_expenses, VERIFIED CASH_EXPENSE cash_tx)
 *   - VERIFIED CASH_TO_BANK transfers
 *   - VERIFIED CASH_ADJUSTMENT_DEDUCT + PAID CASH reimbursements + approved CASH_BALANCE deductions (non-AUTO_SYNC)
 */
export function buildCashBalanceBreakdown(
  dataset: CashDashboardRawDataset,
  metrics: FinanceAdminDashboardMetrics
): CashBalanceBreakdownResult {
  const mode = metrics.operatingMode || 'HYBRID';
  const excludedItems: BreakdownTransactionItem[] = [];
  const allItems: BreakdownTransactionItem[] = [];

  const hcById = new Map<string, FinanceHandCashCollection>();
  for (const hc of dataset.handCashCollections) hcById.set(hc.id, hc);

  const expById = new Map<string, FinanceExpenseRecord & { finance_expense_documents?: FinanceExpenseDocument[] }>();
  for (const e of dataset.expenses) expById.set(e.id, e);

  // Duplicate detection on verified cash tx ids / posting keys / hand cash receipts
  const verifiedCashTx = dataset.cashTransactions.filter((t) => t.status === 'VERIFIED');
  const dupTxIds = findDuplicateKeys(verifiedCashTx.map((t) => t.cash_code));
  const dupHcLinks = findDuplicateKeys(
    verifiedCashTx.map((t) => t.hand_cash_collection_id).filter(Boolean) as string[]
  );
  const dupHcReceipts = findDuplicateKeys(
    dataset.handCashCollections.filter((h) => h.status === 'VERIFIED').map((h) => h.receipt_code)
  );
  const duplicateRefs = [
    ...Array.from(dupTxIds).map((k) => `CashCode:${k}`),
    ...Array.from(dupHcLinks).map((k) => `LinkedHC:${k}`),
    ...Array.from(dupHcReceipts).map((k) => `Receipt:${k}`),
  ];

  // Track voided cash tx in excluded items
  for (const t of dataset.cashTransactions) {
    if (t.status !== 'VERIFIED') {
      excludedItems.push({
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'excluded',
        sign: '0',
        category: t.transaction_type.replace(/_/g, ' '),
        partyName: '—',
        description: t.description,
        amount: fromPaisa(toPaisa(t.amount)),
        amountPaisa: toPaisa(t.amount),
        paymentMethod: 'Cash',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        isEligible: false,
        excludedReason: `Status is ${t.status} (excluded from balance)`,
        rawType: t.transaction_type,
      });
    }
  }

  // Opening Cash Balance
  const openingItems: BreakdownTransactionItem[] = [];
  const settingsOpeningPaisa = toPaisa(metrics.openingCashBalance);
  if (settingsOpeningPaisa !== 0) {
    openingItems.push({
      id: 'opening-cash-setting',
      txCode: 'OPEN-CASH',
      date: 'Opening',
      timestamp: '',
      sectionKey: 'opening_cash',
      sign: '+',
      category: 'Opening Cash Balance',
      partyName: 'System Configuration',
      description: 'Configured opening cash balance from Finance Sync Settings',
      amount: fromPaisa(settingsOpeningPaisa),
      amountPaisa: settingsOpeningPaisa,
      paymentMethod: 'Cash',
      processedBy: 'System',
      status: 'CONFIGURED',
      isEligible: true,
    });
  }
  for (const t of verifiedCashTx.filter((x) => x.transaction_type === 'OPENING_BALANCE')) {
    const p = toPaisa(t.amount);
    openingItems.push({
      id: t.id,
      txCode: t.cash_code,
      date: t.transaction_date,
      timestamp: t.created_at,
      sectionKey: 'opening_cash',
      sign: '+',
      category: 'Opening Cash Balance',
      partyName: 'Treasury',
      description: t.description,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: 'Cash',
      processedBy: t.created_by_name,
      status: t.status,
      referenceNo: t.reference_no,
      isEligible: true,
      rawType: t.transaction_type,
    });
  }
  const openingPaisa = openingItems.reduce((a, b) => a + b.amountPaisa, 0);

  // Hand Cash Collections (strictly deduplicated against cash_tx CASH_RECEIVED)
  const handCashItems: BreakdownTransactionItem[] = [];
  const otherInflowItems: BreakdownTransactionItem[] = [];

  for (const t of verifiedCashTx.filter((x) => x.transaction_type === 'CASH_RECEIVED')) {
    const p = toPaisa(t.amount);
    const linkedHc = t.hand_cash_collection_id ? hcById.get(t.hand_cash_collection_id) : undefined;
    const isHandCash = Boolean(linkedHc || t.hand_cash_collection_id || (t as any).manual_registration_id);
    const dupWarn =
      t.hand_cash_collection_id && dupHcLinks.has(t.hand_cash_collection_id)
        ? 'Duplicate ledger entry referencing the same Hand Cash receipt'
        : null;

    if (isHandCash) {
      handCashItems.push({
        id: t.id,
        txCode: linkedHc?.receipt_code || t.cash_code,
        date: linkedHc?.collection_date || t.transaction_date,
        timestamp: linkedHc?.created_at || t.created_at,
        sectionKey: 'hand_cash_collections',
        sign: '+',
        category: linkedHc ? linkedHc.collection_type.replace(/_/g, ' ') : 'Hand Cash Collection',
        partyName: linkedHc?.payer_name || '—',
        description: linkedHc?.purpose || t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Hand Cash (0% Fee)',
        paymentSource: 'CASH',
        processedBy: linkedHc?.created_by_name || t.created_by_name,
        status: t.status,
        referenceNo: linkedHc?.registration_id || linkedHc?.donation_id || t.reference_no || t.cash_code,
        isEligible: true,
        duplicateWarning: dupWarn,
        rawType: t.transaction_type,
      });
    } else {
      otherInflowItems.push({
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'other_cash_inflows',
        sign: '+',
        category: 'Other Cash Receipt',
        partyName: '—',
        description: t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Cash',
        paymentSource: 'CASH',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        isEligible: true,
        rawType: t.transaction_type,
      });
    }
  }

  // Flag voided hand cash receipts in excludedItems (and any verified HC missing cash_tx)
  const linkedHcIds = new Set(
    verifiedCashTx.map((t) => t.hand_cash_collection_id).filter(Boolean) as string[]
  );
  const unpostedVerifiedHc: string[] = [];
  for (const hc of dataset.handCashCollections) {
    if (hc.status !== 'VERIFIED') {
      excludedItems.push({
        id: hc.id,
        txCode: hc.receipt_code,
        date: hc.collection_date,
        timestamp: hc.created_at,
        sectionKey: 'excluded',
        sign: '0',
        category: hc.collection_type.replace(/_/g, ' '),
        partyName: hc.payer_name,
        description: hc.purpose || hc.void_reason || 'Voided Hand Cash Collection',
        amount: fromPaisa(toPaisa(hc.total_amount)),
        amountPaisa: toPaisa(hc.total_amount),
        paymentMethod: 'Hand Cash',
        processedBy: hc.voided_by || hc.created_by_name,
        status: hc.status,
        referenceNo: hc.registration_id || hc.donation_id || null,
        isEligible: false,
        excludedReason: hc.void_reason || `Status is ${hc.status}`,
      });
    } else if (!linkedHcIds.has(hc.id)) {
      unpostedVerifiedHc.push(hc.receipt_code);
    }
  }

  // Bank -> Cash Transfers (+)
  const bankToCashItems: BreakdownTransactionItem[] = verifiedCashTx
    .filter((t) => t.transaction_type === 'BANK_TO_CASH')
    .map((t) => {
      const p = toPaisa(t.amount);
      return {
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'bank_to_cash',
        sign: '+' as const,
        category: 'Bank → Cash Transfer',
        partyName: 'Internal Account Transfer',
        description: t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Internal Transfer',
        paymentSource: 'BANK',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        sourceAccount: t.source_bank_account || 'Bank Account',
        destinationAccount: 'Cash in Hand',
        receipt: t.supporting_doc_path
          ? {
              kind: 'storage_path',
              label: t.supporting_doc_filename || 'Transfer Slip',
              storagePath: t.supporting_doc_path,
              filename: t.supporting_doc_filename || `${t.cash_code}.pdf`,
            }
          : null,
        isEligible: true,
        rawType: t.transaction_type,
      };
    });

  // Cash Adjustments (+) and Approved CASH_BALANCE Additions
  for (const t of verifiedCashTx.filter((x) => x.transaction_type === 'CASH_ADJUSTMENT_ADD')) {
    const p = toPaisa(t.amount);
    otherInflowItems.push({
      id: t.id,
      txCode: t.cash_code,
      date: t.transaction_date,
      timestamp: t.created_at,
      sectionKey: 'other_cash_inflows',
      sign: '+',
      category: 'Cash Adjustment (+)',
      partyName: 'Treasury Adjustment',
      description: t.description,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: 'Adjustment',
      processedBy: t.created_by_name,
      status: t.status,
      referenceNo: t.reference_no,
      isEligible: true,
      rawType: t.transaction_type,
    });
  }

  const otherOutflowItems: BreakdownTransactionItem[] = [];
  for (const t of verifiedCashTx.filter((x) => x.transaction_type === 'CASH_ADJUSTMENT_DEDUCT')) {
    const p = toPaisa(t.amount);
    otherOutflowItems.push({
      id: t.id,
      txCode: t.cash_code,
      date: t.transaction_date,
      timestamp: t.created_at,
      sectionKey: 'other_cash_outflows',
      sign: '-',
      category: 'Cash Adjustment (-)',
      partyName: 'Treasury Adjustment',
      description: t.description,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: 'Adjustment',
      processedBy: t.created_by_name,
      status: t.status,
      referenceNo: t.reference_no,
      isEligible: true,
      rawType: t.transaction_type,
    });
  }

  if (mode !== 'AUTO_SYNC') {
    for (const adj of dataset.adjustments.filter(
      (a) => a.approval_status === 'APPROVED' && a.target_metric === 'CASH_BALANCE'
    )) {
      const p = toPaisa(adj.amount);
      if (adj.adjustment_type === 'ADDITION') {
        otherInflowItems.push({
          id: adj.id,
          txCode: adj.adjustment_code,
          date: adj.effective_date,
          timestamp: adj.created_at,
          sectionKey: 'other_cash_inflows',
          sign: '+',
          category: 'Approved Cash Adjustment (+)',
          partyName: 'Manual Adjustment',
          description: adj.reason,
          amount: fromPaisa(p),
          amountPaisa: p,
          paymentMethod: 'Adjustment',
          processedBy: adj.created_by_name,
          approvedBy: adj.approved_by_name,
          status: adj.approval_status,
          isEligible: true,
        });
      } else {
        otherOutflowItems.push({
          id: adj.id,
          txCode: adj.adjustment_code,
          date: adj.effective_date,
          timestamp: adj.created_at,
          sectionKey: 'other_cash_outflows',
          sign: '-',
          category: 'Approved Cash Adjustment (-)',
          partyName: 'Manual Adjustment',
          description: adj.reason,
          amount: fromPaisa(p),
          amountPaisa: p,
          paymentMethod: 'Adjustment',
          processedBy: adj.created_by_name,
          approvedBy: adj.approved_by_name,
          status: adj.approval_status,
          isEligible: true,
        });
      }
    }
  }

  // Approved Cash Expenses (-)
  const approvedCashExpRows = dataset.expenses.filter(
    (e) => e.status === 'APPROVED' && e.payment_source === 'CASH'
  );
  const cashExpLedgerRows = verifiedCashTx.filter((t) => t.transaction_type === 'CASH_EXPENSE');
  const cashExpLedgerPaisa = sumPaisa(cashExpLedgerRows.map((t) => t.amount));
  const approvedCashExpPaisa = sumPaisa(approvedCashExpRows.map((e) => e.amount));

  const useLedgerForExpense = cashExpLedgerPaisa > approvedCashExpPaisa;
  const cashExpenseItems: BreakdownTransactionItem[] = useLedgerForExpense
    ? cashExpLedgerRows.map((t) => {
        const exp = t.linked_expense_id ? expById.get(t.linked_expense_id) : undefined;
        const p = toPaisa(t.amount);
        return {
          id: t.id,
          txCode: exp?.expense_code || t.cash_code,
          date: exp?.expense_date || t.transaction_date,
          timestamp: exp?.created_at || t.created_at,
          sectionKey: 'cash_expenses',
          sign: '-' as const,
          category: exp?.category_name_en || 'Cash Expense',
          partyName: exp?.vendor_name || exp?.responsible_name || '—',
          description: exp?.title || t.description,
          amount: fromPaisa(p),
          amountPaisa: p,
          paymentMethod: formatMethodLabel(exp?.payment_method || 'CASH'),
          paymentSource: 'CASH',
          processedBy: exp?.created_by_name || t.created_by_name,
          approvedBy: exp?.approved_by_name,
          approvedAt: exp?.approved_at,
          status: exp?.status || t.status,
          referenceNo: exp?.transaction_reference || t.reference_no,
          receipt: exp ? buildExpenseReceipt(exp) : null,
          isEligible: true,
          rawType: 'CASH_EXPENSE',
        };
      })
    : approvedCashExpRows.map((exp) => {
        const p = toPaisa(exp.amount);
        return {
          id: exp.id,
          txCode: exp.expense_code,
          date: exp.expense_date,
          timestamp: exp.created_at,
          sectionKey: 'cash_expenses',
          sign: '-' as const,
          category: exp.category_name_en || 'Cash Expense',
          partyName: exp.vendor_name || exp.responsible_name || '—',
          description: exp.title || exp.description,
          amount: fromPaisa(p),
          amountPaisa: p,
          paymentMethod: formatMethodLabel(exp.payment_method),
          paymentSource: 'CASH',
          processedBy: exp.created_by_name,
          approvedBy: exp.approved_by_name,
          approvedAt: exp.approved_at,
          status: exp.status,
          referenceNo: exp.transaction_reference,
          receipt: buildExpenseReceipt(exp),
          isEligible: true,
          rawType: 'EXPENSE',
        };
      });

  // Cash -> Bank Transfers (-)
  const cashToBankItems: BreakdownTransactionItem[] = verifiedCashTx
    .filter((t) => t.transaction_type === 'CASH_TO_BANK')
    .map((t) => {
      const p = toPaisa(t.amount);
      return {
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'cash_to_bank',
        sign: '-' as const,
        category: 'Cash → Bank Transfer',
        partyName: 'Internal Account Transfer',
        description: t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Internal Transfer',
        paymentSource: 'CASH',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        sourceAccount: 'Cash in Hand',
        destinationAccount: 'Bank Account',
        isEligible: true,
        rawType: t.transaction_type,
      };
    });

  // Paid Cash Reimbursements (-)
  for (const r of dataset.reimbursements.filter((x) => x.status === 'PAID' && x.payment_source === 'CASH')) {
    const p = toPaisa(r.reimbursement_amount);
    otherOutflowItems.push({
      id: r.id,
      txCode: r.reimbursement_code,
      date: r.reimbursement_date,
      timestamp: r.created_at,
      sectionKey: 'other_cash_outflows',
      sign: '-',
      category: 'Cash Reimbursement',
      partyName: r.person_name,
      description: r.notes || `Reimbursement to ${r.person_name}`,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: formatMethodLabel(r.payment_method),
      paymentSource: 'CASH',
      processedBy: r.created_by_name,
      status: r.status,
      referenceNo: r.transaction_reference,
      receipt: r.proof_storage_path
        ? {
            kind: 'storage_path',
            label: 'Reimbursement Proof',
            storagePath: r.proof_storage_path,
            filename: `${r.reimbursement_code}.png`,
          }
        : null,
      isEligible: true,
      rawType: 'REIMBURSEMENT',
    });
  }

  const handCashPaisa = handCashItems.reduce((a, b) => a + b.amountPaisa, 0);
  const bankToCashPaisa = bankToCashItems.reduce((a, b) => a + b.amountPaisa, 0);
  const otherInflowPaisa = otherInflowItems.reduce((a, b) => a + b.amountPaisa, 0);
  const cashExpFinalPaisa = Math.max(approvedCashExpPaisa, cashExpLedgerPaisa);
  const cashToBankPaisa = cashToBankItems.reduce((a, b) => a + b.amountPaisa, 0);
  const otherOutflowPaisa = otherOutflowItems.reduce((a, b) => a + b.amountPaisa, 0);

  const totalInflowsPaisa = handCashPaisa + bankToCashPaisa + otherInflowPaisa;
  const totalOutflowsPaisa = cashExpFinalPaisa + cashToBankPaisa + otherOutflowPaisa;
  const calculatedPaisa = openingPaisa + totalInflowsPaisa - totalOutflowsPaisa;

  const sections: BreakdownSection[] = [
    {
      key: 'opening_cash',
      labelEn: 'Opening Cash Balance',
      labelBn: 'প্রারম্ভিক নগদ স্থিতি',
      sign: '+',
      amount: fromPaisa(openingPaisa),
      amountPaisa: openingPaisa,
      count: openingItems.length,
      items: openingItems,
    },
    {
      key: 'hand_cash_collections',
      labelEn: 'Hand Cash Collections',
      labelBn: 'হ্যান্ড ক্যাশ সংগ্রহ (০% ফি)',
      sign: '+',
      amount: fromPaisa(handCashPaisa),
      amountPaisa: handCashPaisa,
      count: handCashItems.length,
      items: handCashItems,
      subtitleEn: '0% gateway fee · Directly increases Cash in Hand',
      subtitleBn: '০% গেটওয়ে ফি · সরাসরি নগদ স্থিতি বৃদ্ধি করে',
    },
    {
      key: 'bank_to_cash',
      labelEn: 'Bank to Cash Transfers',
      labelBn: 'ব্যাংক থেকে নগদ ট্রান্সফার',
      sign: '+',
      amount: fromPaisa(bankToCashPaisa),
      amountPaisa: bankToCashPaisa,
      count: bankToCashItems.length,
      items: bankToCashItems,
    },
    {
      key: 'other_cash_inflows',
      labelEn: 'Other Valid Cash Inflows',
      labelBn: 'অন্যান্য বৈধ নগদ আগমন',
      sign: '+',
      amount: fromPaisa(otherInflowPaisa),
      amountPaisa: otherInflowPaisa,
      count: otherInflowItems.length,
      items: otherInflowItems,
    },
    {
      key: 'cash_expenses',
      labelEn: 'Approved Cash Expenses',
      labelBn: 'অনুমোদিত নগদ ব্যয়',
      sign: '-',
      amount: fromPaisa(cashExpFinalPaisa),
      amountPaisa: cashExpFinalPaisa,
      count: cashExpenseItems.length,
      items: cashExpenseItems,
    },
    {
      key: 'cash_to_bank',
      labelEn: 'Cash to Bank Transfers',
      labelBn: 'নগদ থেকে ব্যাংক ট্রান্সফার',
      sign: '-',
      amount: fromPaisa(cashToBankPaisa),
      amountPaisa: cashToBankPaisa,
      count: cashToBankItems.length,
      items: cashToBankItems,
    },
    {
      key: 'other_cash_outflows',
      labelEn: 'Other Valid Cash Outflows',
      labelBn: 'অন্যান্য বৈধ নগদ নির্গমন',
      sign: '-',
      amount: fromPaisa(otherOutflowPaisa),
      amountPaisa: otherOutflowPaisa,
      count: otherOutflowItems.length,
      items: otherOutflowItems,
    },
  ];

  for (const s of sections) allItems.push(...s.items);

  const extraReasons: string[] = [];
  if (unpostedVerifiedHc.length > 0) {
    extraReasons.push(
      `${unpostedVerifiedHc.length} verified Hand Cash receipt(s) missing a cash ledger link: ${unpostedVerifiedHc.slice(0, 4).join(', ')}.`
    );
  }
  if (Math.abs(cashExpLedgerPaisa - approvedCashExpPaisa) > 0) {
    extraReasons.push(
      `Cash expense ledger (${formatBdtAmount(fromPaisa(cashExpLedgerPaisa), true)}) differs from approved CASH expenses (${formatBdtAmount(fromPaisa(approvedCashExpPaisa), true)}).`
    );
  }

  return {
    sections,
    openingBalance: fromPaisa(openingPaisa),
    totalInflows: fromPaisa(totalInflowsPaisa),
    totalOutflows: fromPaisa(totalOutflowsPaisa),
    calculatedBalance: fromPaisa(calculatedPaisa),
    eligibleCount: allItems.length,
    excludedItems,
    allItems,
    reconciliation: buildReconciliation({
      dashboardAmount: metrics.availableCashBalance,
      calculatedPaisa,
      failedSources: dataset.failedSources,
      requiredSources: ['cash_transactions', 'hand_cash_collections', 'expenses', 'reimbursements'],
      duplicateRefs,
      extraReasons,
    }),
  };
}

/**
 * 2. AVAILABLE BANK BALANCE BREAKDOWN
 * Exact parity with `fn_finance_compute_metrics()`:
 *   opening_bank_balance
 *   + Verified PayStation Bank Settlements (net/amount — NEVER deducting fee twice!)
 *   + Verified Direct Bank Collections (MANUAL_BANK + bank_receipt_verified=true)
 *   + Verified Direct bKash -> Bank Settlements
 *   + Verified Cash -> Bank Transfers
 *   + Approved BANK_BALANCE Additions (non-AUTO_SYNC)
 *   - Verified Bank -> Cash Transfers
 *   - Approved BANK Expenses
 *   - Paid BANK Reimbursements
 *   - Approved BANK_BALANCE Deductions (non-AUTO_SYNC)
 * Pending Gateway Settlements are strictly EXCLUDED from Available Bank Balance.
 */
export function buildBankBalanceBreakdown(
  dataset: CashDashboardRawDataset,
  metrics: FinanceAdminDashboardMetrics
): BankBalanceBreakdownResult {
  const mode = metrics.operatingMode || 'HYBRID';
  const excludedItems: BreakdownTransactionItem[] = [];
  const allItems: BreakdownTransactionItem[] = [];

  const verifiedSettlements = dataset.bankSettlements.filter((s) => s.status === 'VERIFIED');
  const dupStlCodes = findDuplicateKeys(verifiedSettlements.map((s) => s.settlement_code));
  const dupTrxRefs = findDuplicateKeys(
    verifiedSettlements.map((s) => s.transaction_reference).filter(Boolean) as string[]
  );
  // Only flag bank_reference as duplicate when date & amount also match (admins may put bank account number in bank_reference)
  const dupBankCreditFingerprints = findDuplicateKeys(
    verifiedSettlements
      .filter((s) => Boolean(s.bank_reference))
      .map((s) => `${(s.bank_reference || '').trim().toUpperCase()}|${s.settlement_date}|${toPaisa(s.amount)}`)
  );
  const duplicateRefs = [
    ...Array.from(dupStlCodes).map((k) => `Settlement:${k}`),
    ...Array.from(dupTrxRefs).map((k) => `GatewayTrx:${k}`),
    ...Array.from(dupBankCreditFingerprints).map((k) => `BankCredit:${k.split('|')[0]}`),
  ];

  // Track voided settlements
  for (const s of dataset.bankSettlements.filter((x) => x.status !== 'VERIFIED')) {
    excludedItems.push({
      id: s.id,
      txCode: s.settlement_code,
      date: s.settlement_date,
      timestamp: s.created_at,
      sectionKey: 'excluded',
      sign: '0',
      category: 'Bank Settlement',
      partyName: s.bank_account_label || 'Bank Account',
      description: s.description,
      amount: fromPaisa(toPaisa(s.amount)),
      amountPaisa: toPaisa(s.amount),
      paymentMethod: 'Bank Settlement',
      processedBy: s.created_by_name,
      status: s.status,
      referenceNo: s.bank_reference,
      isEligible: false,
      excludedReason: `Status is ${s.status} (excluded from bank balance)`,
    });
  }

  // Opening Bank Balance
  const openingPaisa = toPaisa(metrics.openingBankBalance);
  const openingItems: BreakdownTransactionItem[] =
    openingPaisa !== 0
      ? [
          {
            id: 'opening-bank-setting',
            txCode: 'OPEN-BANK',
            date: 'Opening',
            timestamp: '',
            sectionKey: 'opening_bank',
            sign: '+',
            category: 'Opening Bank Balance',
            partyName: 'System Configuration',
            description: 'Configured opening bank balance from Finance Sync Settings',
            amount: fromPaisa(openingPaisa),
            amountPaisa: openingPaisa,
            paymentMethod: 'Bank',
            processedBy: 'System',
            status: 'CONFIGURED',
            isEligible: true,
          },
        ]
      : [];

  // Direct Bank Collections (verified MANUAL_BANK)
  const directBankItems: BreakdownTransactionItem[] = dataset.directBankCollections.map((r) => {
    const rawAmt = Number(r.financial_amount) > 0 ? Number(r.financial_amount) : Number(r.registration_fee || 0) + Number(r.parent_fee || 0);
    const p = toPaisa(rawAmt);
    return {
      id: r.id,
      txCode: r.id,
      date: (r.bank_receipt_verified_at || r.financial_approved_at || r.registered_at || '').slice(0, 10) || '—',
      timestamp: r.bank_receipt_verified_at || r.registered_at || '',
      sectionKey: 'direct_bank_collections',
      sign: '+' as const,
      category: 'Direct Bank Collection',
      partyName: r.full_name,
      description: `Verified direct bank transfer (${r.category || 'registration'})`,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: 'Bank Transfer',
      paymentSource: 'BANK',
      processedBy: r.bank_receipt_verified_by || r.financial_approved_by || r.created_by_admin_name || 'Admin',
      approvedBy: r.financial_approved_by,
      approvedAt: r.financial_approved_at,
      status: 'VERIFIED',
      referenceNo: r.financial_reference || r.transaction_id,
      isEligible: true,
    };
  });

  // Settled Gateway Payments (PayStation) + Direct bKash -> Bank transfers (shown in other_bank_credits)
  const gatewaySettledItems: BreakdownTransactionItem[] = [];
  const otherBankCreditItems: BreakdownTransactionItem[] = [];

  for (const s of verifiedSettlements) {
    const p = toPaisa(s.amount);
    const source = (s as any).settlement_source || 'PAYSTATION_GATEWAY';
    const gross = Number((s as any).gateway_settled_amount ?? s.amount);
    const fee = Number((s as any).gateway_fee_deducted ?? 0);
    const statementCredit = Number((s as any).bank_statement_credit ?? s.amount);
    const otherDed = Math.max(0, fromPaisa(toPaisa(gross) - toPaisa(statementCredit)));
    const receipt: BreakdownReceiptRef | null = s.statement_storage_path
      ? {
          kind: 'storage_path',
          label: s.statement_filename || 'Settlement Statement',
          storagePath: s.statement_storage_path,
          filename: s.statement_filename || `${s.settlement_code}.pdf`,
        }
      : null;

    const item: BreakdownTransactionItem = {
      id: s.id,
      txCode: s.settlement_code,
      date: s.settlement_date,
      timestamp: s.created_at,
      sectionKey: source === 'DIRECT_BKASH_TRANSFER' ? 'other_bank_credits' : 'settled_gateway_payments',
      sign: '+',
      category: source === 'DIRECT_BKASH_TRANSFER' ? 'Direct bKash → Bank Transfer' : 'Settled Gateway Payment',
      partyName: s.bank_account_label || 'PayStation Merchant Settlement',
      description: s.description,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: source === 'DIRECT_BKASH_TRANSFER' ? 'bKash → Bank' : 'PayStation Gateway',
      paymentSource: 'BANK',
      processedBy: s.created_by_name,
      status: s.status,
      referenceNo: s.bank_reference,
      receipt,
      grossAmount: gross,
      gatewayFee: fee,
      otherDeductions: otherDed,
      netSettlementAmount: fromPaisa(p),
      gatewayTrxId: s.transaction_reference,
      bankReference: s.bank_reference,
      isEligible: true,
      duplicateWarning:
        (s.transaction_reference && dupTrxRefs.has(s.transaction_reference)) ||
        (s.bank_reference &&
          dupBankCreditFingerprints.has(
            `${s.bank_reference.trim().toUpperCase()}|${s.settlement_date}|${toPaisa(s.amount)}`
          ))
          ? 'Possible duplicate settlement entry detected'
          : null,
      rawType: source,
    };

    if (source === 'DIRECT_BKASH_TRANSFER') {
      otherBankCreditItems.push(item);
    } else {
      gatewaySettledItems.push(item);
    }
  }

  // Cash -> Bank Transfers (+)
  const cashToBankItems: BreakdownTransactionItem[] = dataset.cashTransactions
    .filter((t) => t.status === 'VERIFIED' && t.transaction_type === 'CASH_TO_BANK')
    .map((t) => {
      const p = toPaisa(t.amount);
      return {
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'cash_to_bank',
        sign: '+' as const,
        category: 'Cash → Bank Transfer',
        partyName: 'Internal Account Transfer',
        description: t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Internal Transfer',
        paymentSource: 'CASH',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        sourceAccount: 'Cash in Hand',
        destinationAccount: 'Bank Account',
        isEligible: true,
        rawType: 'CASH_TO_BANK',
      };
    });

  // Bank -> Cash Transfers (-)
  const bankToCashItems: BreakdownTransactionItem[] = dataset.cashTransactions
    .filter((t) => t.status === 'VERIFIED' && t.transaction_type === 'BANK_TO_CASH')
    .map((t) => {
      const p = toPaisa(t.amount);
      return {
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'bank_to_cash',
        sign: '-' as const,
        category: 'Bank → Cash Transfer',
        partyName: 'Internal Account Transfer',
        description: t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Internal Transfer',
        paymentSource: 'BANK',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        sourceAccount: 'Bank Account',
        destinationAccount: 'Cash in Hand',
        isEligible: true,
        rawType: 'BANK_TO_CASH',
      };
    });

  // Approved Bank Expenses (-)
  const bankExpenseItems: BreakdownTransactionItem[] = dataset.expenses
    .filter((e) => e.status === 'APPROVED' && e.payment_source === 'BANK')
    .map((exp) => {
      const p = toPaisa(exp.amount);
      return {
        id: exp.id,
        txCode: exp.expense_code,
        date: exp.expense_date,
        timestamp: exp.created_at,
        sectionKey: 'bank_expenses',
        sign: '-' as const,
        category: exp.category_name_en || 'Bank Expense',
        partyName: exp.vendor_name || exp.responsible_name || '—',
        description: exp.title || exp.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: formatMethodLabel(exp.payment_method),
        paymentSource: 'BANK',
        processedBy: exp.created_by_name,
        approvedBy: exp.approved_by_name,
        approvedAt: exp.approved_at,
        status: exp.status,
        referenceNo: exp.transaction_reference,
        receipt: buildExpenseReceipt(exp),
        isEligible: true,
        rawType: 'EXPENSE',
      };
    });

  // Paid Bank Reimbursements (-) + Approved BANK_BALANCE Adjustments
  const refundAndAdjItems: BreakdownTransactionItem[] = [];
  for (const r of dataset.reimbursements.filter((x) => x.status === 'PAID' && x.payment_source === 'BANK')) {
    const p = toPaisa(r.reimbursement_amount);
    refundAndAdjItems.push({
      id: r.id,
      txCode: r.reimbursement_code,
      date: r.reimbursement_date,
      timestamp: r.created_at,
      sectionKey: 'bank_refunds_adjustments',
      sign: '-',
      category: 'Bank Reimbursement',
      partyName: r.person_name,
      description: r.notes || `Reimbursement to ${r.person_name}`,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: formatMethodLabel(r.payment_method),
      paymentSource: 'BANK',
      processedBy: r.created_by_name,
      status: r.status,
      referenceNo: r.transaction_reference,
      receipt: r.proof_storage_path
        ? {
            kind: 'storage_path',
            label: 'Reimbursement Proof',
            storagePath: r.proof_storage_path,
            filename: `${r.reimbursement_code}.png`,
          }
        : null,
      isEligible: true,
      rawType: 'REIMBURSEMENT',
    });
  }

  if (mode !== 'AUTO_SYNC') {
    for (const adj of dataset.adjustments.filter(
      (a) => a.approval_status === 'APPROVED' && a.target_metric === 'BANK_BALANCE'
    )) {
      const p = toPaisa(adj.amount);
      if (adj.adjustment_type === 'ADDITION') {
        otherBankCreditItems.push({
          id: adj.id,
          txCode: adj.adjustment_code,
          date: adj.effective_date,
          timestamp: adj.created_at,
          sectionKey: 'other_bank_credits',
          sign: '+',
          category: 'Approved Bank Adjustment (+)',
          partyName: 'Manual Adjustment',
          description: adj.reason,
          amount: fromPaisa(p),
          amountPaisa: p,
          paymentMethod: 'Adjustment',
          processedBy: adj.created_by_name,
          approvedBy: adj.approved_by_name,
          status: adj.approval_status,
          isEligible: true,
        });
      } else {
        refundAndAdjItems.push({
          id: adj.id,
          txCode: adj.adjustment_code,
          date: adj.effective_date,
          timestamp: adj.created_at,
          sectionKey: 'bank_refunds_adjustments',
          sign: '-',
          category: 'Approved Bank Adjustment (-)',
          partyName: 'Manual Adjustment',
          description: adj.reason,
          amount: fromPaisa(p),
          amountPaisa: p,
          paymentMethod: 'Adjustment',
          processedBy: adj.created_by_name,
          approvedBy: adj.approved_by_name,
          status: adj.approval_status,
          isEligible: true,
        });
      }
    }
  }

  const directBankPaisa = directBankItems.reduce((a, b) => a + b.amountPaisa, 0);
  const settledGatewayPaisa = gatewaySettledItems.reduce((a, b) => a + b.amountPaisa, 0);
  const cashToBankPaisa = cashToBankItems.reduce((a, b) => a + b.amountPaisa, 0);
  const otherBankCreditsPaisa = otherBankCreditItems.reduce((a, b) => a + b.amountPaisa, 0);
  const bankToCashPaisa = bankToCashItems.reduce((a, b) => a + b.amountPaisa, 0);
  const bankExpensesPaisa = bankExpenseItems.reduce((a, b) => a + b.amountPaisa, 0);
  const refundAndAdjPaisa = refundAndAdjItems.reduce((a, b) => a + b.amountPaisa, 0);

  // Applicable bank charges (reported separately — never double-deducted from net settlements!)
  const bankChargeItems: BreakdownTransactionItem[] = [];
  const totalCreditsPaisa = directBankPaisa + settledGatewayPaisa + cashToBankPaisa + otherBankCreditsPaisa;
  const totalDebitsPaisa = bankToCashPaisa + bankExpensesPaisa + refundAndAdjPaisa;
  const calculatedPaisa = openingPaisa + totalCreditsPaisa - totalDebitsPaisa;

  const sections: BreakdownSection[] = [
    {
      key: 'opening_bank',
      labelEn: 'Opening Bank Balance',
      labelBn: 'প্রারম্ভিক ব্যাংক স্থিতি',
      sign: '+',
      amount: fromPaisa(openingPaisa),
      amountPaisa: openingPaisa,
      count: openingItems.length,
      items: openingItems,
    },
    {
      key: 'direct_bank_collections',
      labelEn: 'Direct Bank Collections',
      labelBn: 'সরাসরি ব্যাংক জমা (যাচাইকৃত)',
      sign: '+',
      amount: fromPaisa(directBankPaisa),
      amountPaisa: directBankPaisa,
      count: directBankItems.length,
      items: directBankItems,
    },
    {
      key: 'settled_gateway_payments',
      labelEn: 'Settled Gateway Payments',
      labelBn: 'সেটেল্ড গেটওয়ে পেমেন্ট (নেট)',
      sign: '+',
      amount: fromPaisa(settledGatewayPaisa),
      amountPaisa: settledGatewayPaisa,
      count: gatewaySettledItems.length,
      items: gatewaySettledItems,
      subtitleEn: 'Net bank credits only · Pending settlements excluded · Fees never deducted twice',
      subtitleBn: 'শুধুমাত্র ব্যাংকে জমাকৃত নেট অর্থ · পেন্ডিং সেটেলমেন্ট বাদে',
    },
    {
      key: 'cash_to_bank',
      labelEn: 'Cash to Bank Transfers',
      labelBn: 'নগদ থেকে ব্যাংক ট্রান্সফার',
      sign: '+',
      amount: fromPaisa(cashToBankPaisa),
      amountPaisa: cashToBankPaisa,
      count: cashToBankItems.length,
      items: cashToBankItems,
    },
    {
      key: 'other_bank_credits',
      labelEn: 'Other Valid Bank Credits',
      labelBn: 'অন্যান্য বৈধ ব্যাংক ক্রেডিট',
      sign: '+',
      amount: fromPaisa(otherBankCreditsPaisa),
      amountPaisa: otherBankCreditsPaisa,
      count: otherBankCreditItems.length,
      items: otherBankCreditItems,
    },
    {
      key: 'bank_to_cash',
      labelEn: 'Bank to Cash Transfers',
      labelBn: 'ব্যাংক থেকে নগদ ট্রান্সফার',
      sign: '-',
      amount: fromPaisa(bankToCashPaisa),
      amountPaisa: bankToCashPaisa,
      count: bankToCashItems.length,
      items: bankToCashItems,
    },
    {
      key: 'bank_expenses',
      labelEn: 'Approved Bank Expenses',
      labelBn: 'অনুমোদিত ব্যাংক ব্যয়',
      sign: '-',
      amount: fromPaisa(bankExpensesPaisa),
      amountPaisa: bankExpensesPaisa,
      count: bankExpenseItems.length,
      items: bankExpenseItems,
    },
    {
      key: 'bank_charges',
      labelEn: 'Applicable Bank Charges',
      labelBn: 'ব্যাংক চার্জ',
      sign: '-',
      amount: 0,
      amountPaisa: 0,
      count: bankChargeItems.length,
      items: bankChargeItems,
      subtitleEn: 'Separate bank charges only (gateway fees already netted in settlements)',
    },
    {
      key: 'bank_refunds_adjustments',
      labelEn: 'Reimbursements, Refunds & Adjustments',
      labelBn: 'রিইম্বার্সমেন্ট, রিফান্ড ও সমন্বয়',
      sign: '-',
      amount: fromPaisa(refundAndAdjPaisa),
      amountPaisa: refundAndAdjPaisa,
      count: refundAndAdjItems.length,
      items: refundAndAdjItems,
    },
  ];

  for (const s of sections) allItems.push(...s.items);

  return {
    sections,
    openingBalance: fromPaisa(openingPaisa),
    totalCredits: fromPaisa(totalCreditsPaisa),
    totalDebits: fromPaisa(totalDebitsPaisa),
    calculatedBalance: fromPaisa(calculatedPaisa),
    pendingGatewaySettlement: Number(metrics.pendingSettlement || 0),
    directBkashWalletBalance: Number(metrics.directBkashWalletBalance || 0),
    eligibleCount: allItems.length,
    excludedItems,
    allItems,
    reconciliation: buildReconciliation({
      dashboardAmount: metrics.availableBankBalance,
      calculatedPaisa,
      failedSources: dataset.failedSources,
      requiredSources: ['bank_settlements', 'cash_transactions', 'expenses', 'reimbursements'],
      duplicateRefs,
    }),
  };
}

/**
 * 3. APPROVED CASH EXPENSES BREAKDOWN (grouped by actual database categories)
 */
const CATEGORY_FALLBACK_COLORS = [
  '#0f766e',
  '#1d4ed8',
  '#7c3aed',
  '#b45309',
  '#be123c',
  '#334155',
  '#047857',
  '#0369a1',
];

export function buildApprovedCashExpensesBreakdown(
  dataset: CashDashboardRawDataset,
  metrics: FinanceAdminDashboardMetrics
): CashExpensesBreakdownResult {
  const catById = new Map<string, FinanceCategoryLite>();
  for (const c of dataset.categories) catById.set(c.id, c);

  const eligible: Array<FinanceExpenseRecord & { finance_expense_documents?: FinanceExpenseDocument[] }> = [];
  const excludedItems: BreakdownTransactionItem[] = [];

  for (const exp of dataset.expenses) {
    if (exp.status === 'APPROVED' && exp.payment_source === 'CASH') {
      eligible.push(exp);
    } else {
      const cat = catById.get(exp.category_id);
      const p = toPaisa(exp.amount);
      excludedItems.push({
        id: exp.id,
        txCode: exp.expense_code,
        date: exp.expense_date,
        timestamp: exp.created_at,
        sectionKey: 'excluded',
        sign: '0',
        category: cat?.name_en || exp.category_name_en || 'Uncategorized',
        partyName: exp.vendor_name || exp.responsible_name || '—',
        description: exp.title || exp.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: formatMethodLabel(exp.payment_method),
        paymentSource: exp.payment_source,
        processedBy: exp.created_by_name,
        approvedBy: exp.approved_by_name,
        approvedAt: exp.approved_at,
        status: exp.status,
        referenceNo: exp.transaction_reference,
        receipt: buildExpenseReceipt(exp),
        isEligible: false,
        excludedReason:
          exp.payment_source !== 'CASH'
            ? `Paid via ${exp.payment_source} (not Cash)`
            : `Status is ${exp.status} (only APPROVED included)`,
      });
    }
  }

  const dupCodes = findDuplicateKeys(eligible.map((e) => e.expense_code));
  const duplicateRefs = Array.from(dupCodes).map((k) => `Expense:${k}`);

  const totalPaisa = sumPaisa(eligible.map((e) => e.amount));
  const grouped = new Map<
    string,
    { nameEn: string; nameBn: string; colorHex: string; items: BreakdownTransactionItem[]; paisa: number }
  >();

  for (const exp of eligible) {
    const cat = catById.get(exp.category_id);
    const key = exp.category_id || 'uncategorized';
    const nameEn = cat?.name_en || exp.category_name_en || 'Uncategorized';
    const nameBn = cat?.name_bn || exp.category_name_bn || nameEn;
    const p = toPaisa(exp.amount);

    if (!grouped.has(key)) {
      const colorIdx = grouped.size % CATEGORY_FALLBACK_COLORS.length;
      grouped.set(key, {
        nameEn,
        nameBn,
        colorHex: cat?.color || exp.category_color || CATEGORY_FALLBACK_COLORS[colorIdx],
        items: [],
        paisa: 0,
      });
    }

    const g = grouped.get(key)!;
    g.paisa += p;
    g.items.push({
      id: exp.id,
      txCode: exp.expense_code,
      date: exp.expense_date,
      timestamp: exp.created_at,
      sectionKey: key,
      sign: '-',
      category: nameEn,
      partyName: exp.vendor_name || exp.responsible_name || '—',
      description: exp.title || exp.description,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: formatMethodLabel(exp.payment_method),
      paymentSource: exp.payment_source,
      processedBy: exp.created_by_name,
      approvedBy: exp.approved_by_name,
      approvedAt: exp.approved_at,
      status: exp.status,
      referenceNo: exp.transaction_reference,
      receipt: buildExpenseReceipt(exp),
      isEligible: true,
      duplicateWarning: dupCodes.has(exp.expense_code) ? 'Duplicate expense code detected' : null,
    });
  }

  const categories: BreakdownSection[] = Array.from(grouped.entries())
    .sort((a, b) => b[1].paisa - a[1].paisa)
    .map(([key, g]) => ({
      key,
      labelEn: g.nameEn,
      labelBn: g.nameBn,
      sign: '-',
      amount: fromPaisa(g.paisa),
      amountPaisa: g.paisa,
      count: g.items.length,
      items: g.items.sort((a, b) => b.date.localeCompare(a.date)),
      percentage: totalPaisa > 0 ? Math.round((g.paisa / totalPaisa) * 1000) / 10 : 0,
      colorHex: g.colorHex,
    }));

  const allItems: BreakdownTransactionItem[] = [];
  for (const c of categories) allItems.push(...c.items);

  return {
    categories,
    totalApprovedCashExpenses: fromPaisa(totalPaisa),
    eligibleCount: allItems.length,
    excludedItems,
    allItems,
    reconciliation: buildReconciliation({
      dashboardAmount: metrics.cashExpenses,
      calculatedPaisa: totalPaisa,
      failedSources: dataset.failedSources,
      requiredSources: ['expenses'],
      duplicateRefs,
    }),
  };
}

/**
 * 4. INTERNAL TRANSFERS BREAKDOWN (Cash -> Bank & Bank -> Cash)
 * Internal transfers NEVER change combined cash + bank balance and are NEVER income/expense.
 */
export function buildInternalTransfersBreakdown(
  dataset: CashDashboardRawDataset,
  metrics: FinanceAdminDashboardMetrics
): InternalTransfersBreakdownResult {
  const c2bItems: BreakdownTransactionItem[] = [];
  const b2cItems: BreakdownTransactionItem[] = [];
  const excludedItems: BreakdownTransactionItem[] = [];

  const transferRows = dataset.cashTransactions.filter(
    (t) => t.transaction_type === 'CASH_TO_BANK' || t.transaction_type === 'BANK_TO_CASH'
  );
  const dupCodes = findDuplicateKeys(
    transferRows.filter((t) => t.status === 'VERIFIED').map((t) => t.cash_code)
  );
  const duplicateRefs = Array.from(dupCodes).map((k) => `Transfer:${k}`);

  for (const t of transferRows) {
    const p = toPaisa(t.amount);
    const isC2B = t.transaction_type === 'CASH_TO_BANK';
    if (t.status !== 'VERIFIED') {
      excludedItems.push({
        id: t.id,
        txCode: t.cash_code,
        date: t.transaction_date,
        timestamp: t.created_at,
        sectionKey: 'excluded',
        sign: '0',
        category: isC2B ? 'Cash → Bank' : 'Bank → Cash',
        partyName: 'Internal Account Transfer',
        description: t.description,
        amount: fromPaisa(p),
        amountPaisa: p,
        paymentMethod: 'Internal Transfer',
        processedBy: t.created_by_name,
        status: t.status,
        referenceNo: t.reference_no,
        sourceAccount: isC2B ? 'Cash in Hand' : 'Bank Account',
        destinationAccount: isC2B ? 'Bank Account' : 'Cash in Hand',
        isEligible: false,
        excludedReason: `Status is ${t.status} (only completed VERIFIED transfers counted)`,
      });
      continue;
    }

    const item: BreakdownTransactionItem = {
      id: t.id,
      txCode: t.cash_code,
      date: t.transaction_date,
      timestamp: t.created_at,
      sectionKey: isC2B ? 'cash_to_bank' : 'bank_to_cash',
      sign: '0',
      category: isC2B ? 'Cash → Bank Transfer' : 'Bank → Cash Transfer',
      partyName: 'Internal Account Transfer',
      description: t.description,
      amount: fromPaisa(p),
      amountPaisa: p,
      paymentMethod: 'Internal Transfer',
      paymentSource: isC2B ? 'CASH' : 'BANK',
      processedBy: t.created_by_name,
      status: t.status,
      referenceNo: t.reference_no,
      sourceAccount: isC2B ? 'Cash in Hand' : t.source_bank_account || 'Bank Account',
      destinationAccount: isC2B ? t.source_bank_account || 'Bank Account' : 'Cash in Hand',
      receipt: t.supporting_doc_path
        ? {
            kind: 'storage_path',
            label: t.supporting_doc_filename || 'Transfer Slip',
            storagePath: t.supporting_doc_path,
            filename: t.supporting_doc_filename || `${t.cash_code}.pdf`,
          }
        : null,
      isEligible: true,
      duplicateWarning: dupCodes.has(t.cash_code) ? 'Duplicate transfer code detected' : null,
      rawType: t.transaction_type,
    };

    if (isC2B) c2bItems.push(item);
    else b2cItems.push(item);
  }

  const c2bPaisa = c2bItems.reduce((a, b) => a + b.amountPaisa, 0);
  const b2cPaisa = b2cItems.reduce((a, b) => a + b.amountPaisa, 0);
  const netDiffPaisa = b2cPaisa - c2bPaisa;
  const netDirection: 'BANK_TO_CASH' | 'CASH_TO_BANK' | 'BALANCED' =
    netDiffPaisa > 0 ? 'BANK_TO_CASH' : netDiffPaisa < 0 ? 'CASH_TO_BANK' : 'BALANCED';

  const expectedC2BPaisa = toPaisa(metrics.cashToBankTransfers || 0);
  const expectedB2CPaisa = toPaisa(metrics.bankToCashTransfers || 0);
  const extraReasons: string[] = [];
  if (c2bPaisa !== expectedC2BPaisa) {
    extraReasons.push(
      `Cash → Bank mismatch: Dashboard ${formatBdtAmount(fromPaisa(expectedC2BPaisa), true)} vs Calculated ${formatBdtAmount(fromPaisa(c2bPaisa), true)}.`
    );
  }
  if (b2cPaisa !== expectedB2CPaisa) {
    extraReasons.push(
      `Bank → Cash mismatch: Dashboard ${formatBdtAmount(fromPaisa(expectedB2CPaisa), true)} vs Calculated ${formatBdtAmount(fromPaisa(b2cPaisa), true)}.`
    );
  }

  return {
    cashToBank: {
      key: 'cash_to_bank',
      labelEn: 'Cash → Bank Transfers',
      labelBn: 'নগদ → ব্যাংক ট্রান্সফার',
      sign: '0',
      amount: fromPaisa(c2bPaisa),
      amountPaisa: c2bPaisa,
      count: c2bItems.length,
      items: c2bItems,
      subtitleEn: 'Decreases Cash in Hand · Increases Bank Balance',
    },
    bankToCash: {
      key: 'bank_to_cash',
      labelEn: 'Bank → Cash Transfers',
      labelBn: 'ব্যাংক → নগদ ট্রান্সফার',
      sign: '0',
      amount: fromPaisa(b2cPaisa),
      amountPaisa: b2cPaisa,
      count: b2cItems.length,
      items: b2cItems,
      subtitleEn: 'Decreases Bank Balance · Increases Cash in Hand',
    },
    cashToBankTotal: fromPaisa(c2bPaisa),
    bankToCashTotal: fromPaisa(b2cPaisa),
    netMovement: fromPaisa(Math.abs(netDiffPaisa)),
    netDirection,
    combinedImpact: 0,
    eligibleCount: c2bItems.length + b2cItems.length,
    excludedItems,
    allItems: [...c2bItems, ...b2cItems],
    reconciliation: buildReconciliation({
      dashboardAmount: fromPaisa(expectedC2BPaisa + expectedB2CPaisa),
      calculatedPaisa: c2bPaisa + b2cPaisa,
      failedSources: dataset.failedSources,
      requiredSources: ['cash_transactions'],
      duplicateRefs,
      extraReasons,
    }),
  };
}

/**
 * CSV Export Helper (RFC 4180 escaped)
 */
export function buildBreakdownCsv(params: {
  title: string;
  dashboardAmount: number;
  calculatedAmount: number;
  difference: number;
  reconciliationStatus: string;
  rows: BreakdownTransactionItem[];
}): string {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };

  const lines: string[] = [
    ['Report', esc(params.title)].join(','),
    ['Dashboard Balance (BDT)', params.dashboardAmount.toFixed(2)].join(','),
    ['Calculated Balance (BDT)', params.calculatedAmount.toFixed(2)].join(','),
    ['Difference (BDT)', params.difference.toFixed(2)].join(','),
    ['Reconciliation Status', esc(params.reconciliationStatus)].join(','),
    '',
    [
      'Transaction ID',
      'Date',
      'Category',
      'Party / Payer',
      'Description',
      'Sign',
      'Amount (BDT)',
      'Method',
      'Processed By',
      'Approved By',
      'Status',
      'Reference',
    ]
      .map(esc)
      .join(','),
  ];

  for (const r of params.rows) {
    lines.push(
      [
        r.txCode,
        r.date,
        r.category,
        r.partyName,
        r.description,
        r.sign,
        r.amount.toFixed(2),
        r.paymentMethod,
        r.processedBy,
        r.approvedBy || '',
        r.status,
        r.referenceNo || '',
      ]
        .map(esc)
        .join(',')
    );
  }
  return lines.join('\n');
}
