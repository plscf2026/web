import { jsPDF } from 'jspdf';
import { formatCsvRow } from '../utils/security';
import { CentralFinanceService } from './centralFinanceService';
import { formatBdtAmount } from '../utils/centralFinanceRules';
import {
  FinanceAccountBucket,
  FinanceAccountHistoryFilter,
  FinanceAccountHistoryItem,
  FinanceAccountHistorySummary,
  FinanceAdminDashboardSnapshot,
} from '../types/centralFinance';
import { supabase } from './supabase';

export type FinanceReportType =
  | 'DAILY_EXPENSE'
  | 'WEEKLY_EXPENSE'
  | 'MONTHLY_EXPENSE'
  | 'CATEGORY_WISE'
  | 'SUBCATEGORY_WISE'
  | 'INDIVIDUAL_TRANSACTION'
  | 'RESPONSIBLE_PERSON'
  | 'RECEIPT_VOUCHER'
  | 'MISSING_RECEIPT'
  | 'BANK_SETTLEMENT'
  | 'CASH_REPORT'
  | 'REIMBURSEMENT'
  | 'COLLECTION_VS_SETTLEMENT'
  | 'COMPLETE_LEDGER'
  | 'MANUAL_ADJUSTMENT'
  | 'AUDIT_HISTORY';

export interface FinanceReportDefinition {
  type: FinanceReportType;
  titleEn: string;
  titleBn: string;
  descriptionEn: string;
}

export const FINANCE_REPORT_DEFINITIONS: FinanceReportDefinition[] = [
  { type: 'DAILY_EXPENSE', titleEn: 'Daily Expense Report', titleBn: 'দৈনিক ব্যয় রিপোর্ট', descriptionEn: 'Expenses grouped by date' },
  { type: 'WEEKLY_EXPENSE', titleEn: 'Weekly Expense Report', titleBn: 'সাপ্তাহিক ব্যয় রিপোর্ট', descriptionEn: 'Expenses grouped by ISO week' },
  { type: 'MONTHLY_EXPENSE', titleEn: 'Monthly Expense Report', titleBn: 'মাসিক ব্যয় রিপোর্ট', descriptionEn: 'Expenses grouped by month' },
  { type: 'CATEGORY_WISE', titleEn: 'Category-wise Expense Report', titleBn: 'খাতভিত্তিক ব্যয় রিপোর্ট', descriptionEn: 'Major categories with DB & adjusted spend' },
  { type: 'SUBCATEGORY_WISE', titleEn: 'Subcategory-wise Expense Report', titleBn: 'উপ-খাতভিত্তিক ব্যয় রিপোর্ট', descriptionEn: 'Granular subcategory spending breakdown' },
  { type: 'INDIVIDUAL_TRANSACTION', titleEn: 'Individual Transaction Report', titleBn: 'একক লেনদেন রিপোর্ট', descriptionEn: 'Every individual expense transaction' },
  { type: 'RESPONSIBLE_PERSON', titleEn: 'Responsible Person-wise Report', titleBn: 'দায়িত্বশীল ব্যক্তিভিত্তিক রিপোর্ট', descriptionEn: 'Totals by responsible committee member' },
  { type: 'RECEIPT_VOUCHER', titleEn: 'Receipt & Voucher Report', titleBn: 'রসিদ ও ভাউচার রিপোর্ট', descriptionEn: 'All uploaded documents & verification statuses' },
  { type: 'MISSING_RECEIPT', titleEn: 'Missing Receipt Report', titleBn: 'অনুপস্থিত রসিদ রিপোর্ট', descriptionEn: 'Expenses declared without formal receipts' },
  { type: 'BANK_SETTLEMENT', titleEn: 'Bank Settlement Report', titleBn: 'ব্যাংক সেটেলমেন্ট রিপোর্ট', descriptionEn: 'Verified bank deposits & settlement references' },
  { type: 'CASH_REPORT', titleEn: 'Cash Management Report', titleBn: 'নগদ অর্থ রিপোর্ট', descriptionEn: 'Cash inflows, cash expenses & balance' },
  { type: 'REIMBURSEMENT', titleEn: 'Reimbursement Report', titleBn: 'পুনর্ভরণ (Reimbursement) রিপোর্ট', descriptionEn: 'Personal advances vs linked reimbursements' },
  { type: 'COLLECTION_VS_SETTLEMENT', titleEn: 'Collection vs Settlement Report', titleBn: 'সংগ্রহ বনাম সেটেলমেন্ট রিপোর্ট', descriptionEn: 'Verified collections vs bank settlements & pending gap' },
  { type: 'COMPLETE_LEDGER', titleEn: 'Complete Financial Ledger', titleBn: 'সম্পূর্ণ আর্থিক লেজার', descriptionEn: 'Unified ledger of collections, settlements, cash & expenses' },
  { type: 'MANUAL_ADJUSTMENT', titleEn: 'Manual Adjustment Report', titleBn: 'ম্যানুয়াল সমন্বয় রিপোর্ট', descriptionEn: 'Traceable additions & deductions with approvals' },
  { type: 'AUDIT_HISTORY', titleEn: 'Audit History Report', titleBn: 'অডিট ইতিহাস রিপোর্ট', descriptionEn: 'Immutable trail of all financial actions' },
];

export interface GeneratedReportDataset {
  title: string;
  generatedAt: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryLines: string[];
}

export class CentralFinanceReportService {
  static async buildReportDataset(
    type: FinanceReportType,
    snapshot: FinanceAdminDashboardSnapshot
  ): Promise<GeneratedReportDataset> {
    const generatedAt = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' }) + ' (Asia/Dhaka)';
    const def = FINANCE_REPORT_DEFINITIONS.find((d) => d.type === type)!;

    // Fetch authoritative datasets from Supabase (paginated cap up to 2,000 for report exports)
    const expRes = await CentralFinanceService.searchExpenses({}, 1, 100);
    let allExpenses = [...expRes.items];
    const totalPages = Math.min(20, Math.ceil(expRes.totalCount / 100));
    for (let p = 2; p <= totalPages; p++) {
      const next = await CentralFinanceService.searchExpenses({}, p, 100);
      allExpenses = allExpenses.concat(next.items);
    }

    switch (type) {
      case 'CATEGORY_WISE': {
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Category (EN)', 'Category (BN)', 'Status', 'DB Approved (BDT)', 'Adj +', 'Adj -', 'Final (BDT)', 'Tx Count'],
          rows: snapshot.categories.map((c) => [
            c.nameEn,
            c.nameBn,
            c.status,
            c.dbSpent,
            c.adjAdd,
            c.adjDed,
            c.dbSpent + c.adjAdd - c.adjDed,
            c.expenseCount,
          ]),
          summaryLines: [`Total Approved Expenses: ${formatBdtAmount(snapshot.metrics.totalApprovedExpenses)}`],
        };
      }

      case 'SUBCATEGORY_WISE': {
        const rows: Array<Array<string | number>> = [];
        snapshot.categories.forEach((c) => {
          c.subcategories.forEach((s) => {
            rows.push([c.nameEn, s.nameEn, s.nameBn, s.status, s.dbSpent, s.expenseCount]);
          });
        });
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Major Category', 'Subcategory (EN)', 'Subcategory (BN)', 'Status', 'Approved Spend (BDT)', 'Tx Count'],
          rows,
          summaryLines: [`Total Subcategories: ${rows.length}`],
        };
      }

      case 'DAILY_EXPENSE':
      case 'WEEKLY_EXPENSE':
      case 'MONTHLY_EXPENSE': {
        const groups = new Map<string, { amount: number; count: number }>();
        allExpenses
          .filter((e) => e.status === 'APPROVED')
          .forEach((e) => {
            let key = e.expense_date;
            if (type === 'MONTHLY_EXPENSE') key = e.expense_date.slice(0, 7);
            if (type === 'WEEKLY_EXPENSE') {
              const d = new Date(e.expense_date);
              const day = d.getUTCDay() || 7;
              d.setUTCDate(d.getUTCDate() + 1 - day);
              key = `Week of ${d.toISOString().slice(0, 10)}`;
            }
            const cur = groups.get(key) || { amount: 0, count: 0 };
            cur.amount += Number(e.amount);
            cur.count += 1;
            groups.set(key, cur);
          });
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Period', 'Approved Transactions', 'Total Amount (BDT)'],
          rows: Array.from(groups.entries()).map(([k, v]) => [k, v.count, v.amount]),
          summaryLines: [`Total Approved Expenses: ${formatBdtAmount(snapshot.metrics.totalApprovedExpenses)}`],
        };
      }

      case 'RESPONSIBLE_PERSON': {
        const people = new Map<string, { mobile: string; count: number; total: number }>();
        allExpenses
          .filter((e) => e.status !== 'REJECTED' && e.status !== 'VOIDED')
          .forEach((e) => {
            const key = `${e.responsible_name} (${e.responsible_mobile})`;
            const cur = people.get(key) || { mobile: e.responsible_mobile, count: 0, total: 0 };
            cur.count += 1;
            cur.total += Number(e.amount);
            people.set(key, cur);
          });
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Responsible Person', 'Mobile', 'Transactions', 'Total Amount (BDT)'],
          rows: Array.from(people.entries()).map(([k, v]) => [k, v.mobile, v.count, v.total]),
          summaryLines: [`Distinct Responsible Persons: ${people.size}`],
        };
      }

      case 'MISSING_RECEIPT': {
        const missing = allExpenses.filter((e) => e.receipt_missing);
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Expense ID', 'Date', 'Title', 'Amount (BDT)', 'Responsible Person', 'Missing Reason', 'Alternative Evidence', 'Status'],
          rows: missing.map((e) => [
            e.expense_code,
            e.expense_date,
            e.title,
            e.amount,
            e.responsible_name,
            e.missing_receipt_reason || '',
            e.alternative_evidence || '',
            e.status,
          ]),
          summaryLines: [`Missing Receipt Count: ${missing.length}`],
        };
      }

      case 'RECEIPT_VOUCHER': {
        const docs = await CentralFinanceService.listAllDocuments(1, 500);
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Doc Code', 'Expense ID', 'Type', 'Filename', 'Format', 'Size (KB)', 'Verification', 'Public Visibility', 'Uploaded At'],
          rows: docs.items.map((d) => [
            d.document_code,
            d.finance_expenses?.expense_code || d.expense_id,
            d.document_type,
            d.original_filename,
            d.file_format,
            Math.round(d.file_size_bytes / 1024),
            d.verification_status,
            d.public_visibility,
            d.uploaded_at,
          ]),
          summaryLines: [`Total Current Documents: ${docs.totalCount}`],
        };
      }

      case 'BANK_SETTLEMENT': {
        const res = await CentralFinanceService.listBankSettlements();
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Settlement ID', 'Date', 'Amount (BDT)', 'Bank Ref', 'Trx Ref', 'Account', 'Description', 'Status', 'Created By'],
          rows: res.items.map((s) => [
            s.settlement_code,
            s.settlement_date,
            s.amount,
            s.bank_reference,
            s.transaction_reference || '',
            s.bank_account_label || '',
            s.description,
            s.status,
            s.created_by_name,
          ]),
          summaryLines: [`Total Verified Bank Settlement: ${formatBdtAmount(snapshot.metrics.totalBankSettlement)}`],
        };
      }

      case 'CASH_REPORT': {
        const res = await CentralFinanceService.listCashTransactions();
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Cash ID', 'Date', 'Type', 'Amount (BDT)', 'Reference', 'Description', 'Status', 'Created By'],
          rows: res.items.map((c) => [
            c.cash_code,
            c.transaction_date,
            c.transaction_type,
            c.amount,
            c.reference_no || '',
            c.description,
            c.status,
            c.created_by_name,
          ]),
          summaryLines: [`Available Cash Balance: ${formatBdtAmount(snapshot.metrics.availableCashBalance)}`],
        };
      }

      case 'REIMBURSEMENT': {
        const res = await CentralFinanceService.listPersonalAdvanceExpensesAndReimbursements();
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Reimbursement ID', 'Date', 'Person', 'Amount (BDT)', 'Source', 'Method', 'Reference', 'Status'],
          rows: res.reimbursements.map((r) => [
            r.reimbursement_code,
            r.reimbursement_date,
            r.person_name,
            r.reimbursement_amount,
            r.payment_source,
            r.payment_method,
            r.transaction_reference || '',
            r.status,
          ]),
          summaryLines: [
            `Total Personal Advances: ${formatBdtAmount(snapshot.metrics.personalAdvanceExpenses)}`,
            `Reimbursements Paid: ${formatBdtAmount(snapshot.metrics.reimbursementsPaid)}`,
            `Outstanding Reimbursements: ${formatBdtAmount(snapshot.metrics.outstandingReimbursements)}`,
          ],
        };
      }

      case 'COLLECTION_VS_SETTLEMENT': {
        const m = snapshot.metrics;
        const totalColl = m.totalRegistrationCollection + m.totalDonationCollection;
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Metric', 'Mode', 'DB Value (BDT)', 'Approved +', 'Approved -', 'Final Value (BDT)'],
          rows: [
            ['Registration Collection', m.breakdown.registrationCollection.mode, m.breakdown.registrationCollection.db, m.breakdown.registrationCollection.additions, m.breakdown.registrationCollection.deductions, m.breakdown.registrationCollection.final],
            ['Donation Collection', m.breakdown.donationCollection.mode, m.breakdown.donationCollection.db, m.breakdown.donationCollection.additions, m.breakdown.donationCollection.deductions, m.breakdown.donationCollection.final],
            ['Combined Verified Collection', m.operatingMode, m.breakdown.registrationCollection.db + m.breakdown.donationCollection.db, m.breakdown.registrationCollection.additions + m.breakdown.donationCollection.additions, m.breakdown.registrationCollection.deductions + m.breakdown.donationCollection.deductions, totalColl],
            ['Bank Settlement', m.breakdown.bankSettlement.mode, m.breakdown.bankSettlement.db, m.breakdown.bankSettlement.additions, m.breakdown.bankSettlement.deductions, m.breakdown.bankSettlement.final],
            ['Pending Settlement', m.operatingMode, '-', '-', '-', m.pendingSettlement],
          ],
          summaryLines: [`Pending Settlement Gap: ${formatBdtAmount(m.pendingSettlement)}`],
        };
      }

      case 'MANUAL_ADJUSTMENT': {
        const res = await CentralFinanceService.listAdjustments();
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Adj ID', 'Target Metric', 'Type', 'Amount (BDT)', 'Effective Date', 'Reason', 'Approval Status', 'Created By'],
          rows: res.items.map((a) => [
            a.adjustment_code,
            a.target_metric,
            a.adjustment_type,
            a.amount,
            a.effective_date,
            a.reason,
            a.approval_status,
            a.created_by_name,
          ]),
          summaryLines: [`Total Adjustment Records: ${res.items.length}`],
        };
      }

      case 'AUDIT_HISTORY': {
        const { data } = await supabase
          .from('finance_audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(500);
        const logs = data || [];
        return {
          title: def.titleEn,
          generatedAt,
          headers: ['Audit Code', 'Timestamp', 'Entity', 'Entity ID', 'Action', 'Reason', 'Performed By'],
          rows: logs.map((l: any) => [
            l.audit_code,
            l.created_at,
            l.entity_type,
            l.entity_id,
            l.action,
            l.reason,
            l.performed_by_name,
          ]),
          summaryLines: [`Total Exported Audit Events: ${logs.length}`],
        };
      }

      case 'COMPLETE_LEDGER':
      case 'INDIVIDUAL_TRANSACTION':
      default: {
        return {
          title: def.titleEn,
          generatedAt,
          headers: [
            'Expense ID',
            'Date',
            'Time',
            'Category',
            'Subcategory',
            'Title',
            'Amount (BDT)',
            'Source',
            'Method',
            'Ref',
            'Responsible Person',
            'Vendor',
            'Missing Receipt',
            'Status',
          ],
          rows: allExpenses.map((e) => [
            e.expense_code,
            e.expense_date,
            e.expense_time,
            e.category_name_en || '',
            e.subcategory_name_en || '',
            e.title,
            e.amount,
            e.payment_source,
            e.payment_method,
            e.transaction_reference || '',
            e.responsible_name,
            e.vendor_name,
            e.receipt_missing ? 'YES' : 'NO',
            e.status,
          ]),
          summaryLines: [
            `Total Transactions: ${allExpenses.length}`,
            `Total Approved Expenses: ${formatBdtAmount(snapshot.metrics.totalApprovedExpenses)}`,
            `Available Bank Balance: ${formatBdtAmount(snapshot.metrics.availableBankBalance)}`,
            `Available Cash Balance: ${formatBdtAmount(snapshot.metrics.availableCashBalance)}`,
          ],
        };
      }
    }
  }

  static exportDatasetAsCsv(dataset: GeneratedReportDataset, filenamePrefix: string): void {
    const csvLines = [
      formatCsvRow(['PLSCF-2027 Central Financial Report', dataset.title]),
      formatCsvRow(['Generated At', dataset.generatedAt]),
      ...dataset.summaryLines.map((line) => formatCsvRow([line])),
      '',
      formatCsvRow(dataset.headers),
      ...dataset.rows.map((r) => formatCsvRow(r)),
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvLines], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filenamePrefix}_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  static exportDatasetAsPdf(dataset: GeneratedReportDataset, filenamePrefix: string): void {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(14);
    doc.text(`PLSCF-2027 — ${dataset.title}`, 40, 42);
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(`Generated: ${dataset.generatedAt}`, 40, 58);

    let y = 78;
    doc.setTextColor(20);
    dataset.summaryLines.forEach((line) => {
      doc.text(line, 40, y);
      y += 14;
    });

    y += 8;
    const pageWidth = doc.internal.pageSize.getWidth() - 80;
    const colWidth = Math.max(55, Math.floor(pageWidth / Math.max(1, dataset.headers.length)));

    doc.setFontSize(8);
    doc.setFillColor(15, 23, 42);
    doc.setTextColor(255);
    doc.rect(40, y, pageWidth, 18, 'F');
    dataset.headers.forEach((h, i) => {
      doc.text(String(h).slice(0, 18), 44 + i * colWidth, y + 12);
    });
    y += 22;

    doc.setTextColor(30);
    dataset.rows.forEach((row) => {
      if (y > doc.internal.pageSize.getHeight() - 40) {
        doc.addPage();
        y = 40;
      }
      row.forEach((cell, i) => {
        doc.text(String(cell ?? '').slice(0, 20), 44 + i * colWidth, y + 10);
      });
      doc.setDrawColor(230);
      doc.line(40, y + 14, 40 + pageWidth, y + 14);
      y += 18;
    });

    doc.save(`${filenamePrefix}_${new Date().toISOString().split('T')[0]}.pdf`);
  }

  static printDataset(dataset: GeneratedReportDataset): void {
    const win = window.open('', '_blank', 'noopener,noreferrer,width=1000,height=720');
    if (!win) return;
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const headHtml = dataset.headers.map((h) => `<th>${esc(h)}</th>`).join('');
    const bodyHtml = dataset.rows
      .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
      .join('');
    const summaryHtml = dataset.summaryLines.map((s) => `<p>${esc(s)}</p>`).join('');

    win.document.write(`<!doctype html><html><head><title>${esc(dataset.title)}</title>
      <style>
        body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#0f172a}
        h1{font-size:18px;margin:0 0 4px}
        .meta{font-size:12px;color:#475569;margin-bottom:12px}
        .summary{background:#f8fafc;border:1px solid #cbd5e1;padding:10px 14px;border-radius:8px;margin-bottom:16px;font-size:12px}
        table{width:100%;border-collapse:collapse;font-size:11px}
        th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}
        th{background:#0f172a;color:#fff}
        tr:nth-child(even){background:#f8fafc}
      </style></head><body>
      <h1>PLSCF-2027 — ${esc(dataset.title)}</h1>
      <div class="meta">Generated: ${esc(dataset.generatedAt)}</div>
      <div class="summary">${summaryHtml}</div>
      <table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>
      <script>window.onload=function(){window.print();}</script>
      </body></html>`);
    win.document.close();
  }

  /**
   * Builds a database-backed export dataset for Available Cash, Available Bank Balance,
   * or Pending Gateway Settlement respecting active filters, with opening, credits, debits,
   * closing balance, and Asia/Dhaka generation timestamp.
   */
  static async buildAccountHistoryDataset(
    bucket: FinanceAccountBucket,
    filters: FinanceAccountHistoryFilter,
    summaryFallback?: FinanceAccountHistorySummary
  ): Promise<GeneratedReportDataset> {
    const generatedAt = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' }) + ' (Asia/Dhaka)';
    const first = await CentralFinanceService.getAccountHistory(bucket, {
      ...filters,
      page: 1,
      pageSize: 100,
    });
    let allItems: FinanceAccountHistoryItem[] = [...first.items];
    const totalPages = Math.min(25, Math.ceil((first.totalCount || 0) / 100));
    for (let p = 2; p <= totalPages; p++) {
      const next = await CentralFinanceService.getAccountHistory(bucket, {
        ...filters,
        page: p,
        pageSize: 100,
      });
      allItems = allItems.concat(next.items);
    }

    const s = first.success ? first.summary : summaryFallback || first.summary;
    const title =
      bucket === 'CASH'
        ? 'Available Cash — Transaction Statement'
        : bucket === 'BANK'
        ? 'Available Bank Balance — Transaction Statement'
        : 'Pending Gateway Settlement — Online & Settlement Statement';

    const activeFilterDesc = [
      filters.dateFrom || filters.dateTo ? `Dates: ${filters.dateFrom || '...'} to ${filters.dateTo || '...'}` : 'Dates: All Time',
      filters.txType && filters.txType !== 'ALL' ? `Type: ${filters.txType}` : null,
      filters.flowType && filters.flowType !== 'ALL' ? `Flow: ${filters.flowType}` : null,
      filters.paymentStatus && filters.paymentStatus !== 'ALL' ? `Status: ${filters.paymentStatus}` : null,
      filters.lifecycleState && filters.lifecycleState !== 'ALL' ? `State: ${filters.lifecycleState}` : null,
      filters.search ? `Search: "${filters.search}"` : null,
    ]
      .filter(Boolean)
      .join(' | ');

    if (bucket === 'PENDING_GATEWAY') {
      return {
        title,
        generatedAt,
        headers: [
          'Transaction ID',
          'Date',
          'Type',
          'Participant / Donor',
          'Description',
          'Gateway Ref',
          'Gross (BDT)',
          'Charge (BDT)',
          'Net Eligible (BDT)',
          'Settled (BDT)',
          'Outstanding (BDT)',
          'Running Pending (BDT)',
          'Settlement Status',
          'Linked Bank Ref',
          'Modified By',
        ],
        rows: allItems.map((it) => [
          it.tx_code,
          it.tx_date,
          it.transaction_type,
          it.party_name || '',
          it.description,
          it.reference_no || '',
          it.gross_amount ?? it.credit_amount,
          it.gateway_charge ?? 0,
          it.net_settlement_amount ?? it.credit_amount,
          it.settled_amount ?? it.debit_amount,
          it.outstanding_amount ?? 0,
          it.running_balance,
          it.payment_status,
          it.linked_bank_settlement_ref || '',
          it.last_modified_by || it.created_by_name,
        ]),
        summaryLines: [
          `Online Collection (Net): ${formatBdtAmount(s.onlineNetCollection)} | Gateway Charges: ${formatBdtAmount(s.onlineGatewayCharges)}`,
          `Total Settled to Bank: ${formatBdtAmount(s.totalDebits)} | Unallocated Aggregate Settlements: ${formatBdtAmount(s.unallocatedSettlementAmount)}`,
          `Pending Gateway Settlement: ${formatBdtAmount(s.closingBalance)} | Filtered Records: ${allItems.length}`,
          `Applied Filters: ${activeFilterDesc}`,
        ],
      };
    }

    return {
      title,
      generatedAt,
      headers: [
        'Transaction ID',
        'Date',
        'Type',
        'Party / Responsible',
        'Description',
        'Source / Method',
        'Reference',
        'Credit (BDT)',
        'Debit (BDT)',
        'Running Balance (BDT)',
        'Status',
        'State',
        'Created By',
        'Modified By',
      ],
      rows: allItems.map((it) => [
        it.tx_code,
        it.tx_date,
        it.transaction_type,
        it.party_name || '',
        it.description,
        `${it.payment_source} (${it.payment_method})`,
        it.reference_no || '',
        it.credit_amount,
        it.debit_amount,
        it.running_balance,
        it.payment_status,
        it.lifecycle_state,
        it.created_by_name,
        it.last_modified_by || it.created_by_name,
      ]),
      summaryLines: [
        `Opening Balance: ${formatBdtAmount(s.openingBalance)} | Total Credits: ${formatBdtAmount(s.totalCredits)} | Total Debits: ${formatBdtAmount(s.totalDebits)} | Current Closing Balance: ${formatBdtAmount(s.closingBalance)}`,
        `Filtered Records: ${allItems.length} | Active: ${s.activeCount} | Voided: ${s.voidedCount} | Deleted: ${s.deletedCount}`,
        `Applied Filters: ${activeFilterDesc}`,
      ],
    };
  }
}
