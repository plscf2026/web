import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildExecutiveNarrative,
  buildOfficialFinancialReportHtml,
  buildOfficialReportFilename,
  escapeReportHtml,
} from './officialFinancialReport';
import { OfficialFinancialReportData } from '../types/centralFinance';

function makeSampleReportData(overrides?: Partial<OfficialFinancialReportData>): OfficialFinancialReportData {
  return {
    success: true,
    meta: {
      reportRef: 'PLSCF-FIN-2027-20261221-155235',
      eventYear: 2027,
      institutionEn: 'Police Lines School & College, Faridpur',
      institutionBn: 'পুলিশ লাইনস স্কুল এন্ড কলেজ, ফরিদপুর',
      eventNameEn: 'Grand Reunion – 2027',
      eventNameBn: 'মহা পুনর্মিলনী – 2027',
      operatingMode: 'HYBRID',
      isAllTime: true,
      dateFrom: null,
      dateTo: '2026-12-21',
      generatedAt: '2026-12-21T09:52:35.000Z',
      generatedAtDhaka: '2026-12-21 15:52:35',
      lastSyncAt: '2026-12-14T10:16:36.000Z',
      preparedByName: 'Super Administrator',
      docsAttachedCount: 3,
      missingReceiptCount: 0,
      missingReceiptAmount: 0,
    },
    opening: {
      openingCash: 0,
      openingBank: 0,
      openingPendingGateway: 0,
      totalOpeningBalance: 0,
    },
    income: {
      onlineRegBase: 326501,
      onlineRegCount: 308,
      offlineReg: 0,
      offlineRegCount: 0,
      parentFee: 1500,
      parentFeeCount: 1,
      otherReg: 0,
      onlineDonRegLinked: 6501,
      onlineDonRegLinkedCount: 11,
      onlineDonStandalone: 500,
      onlineDonStandaloneCount: 1,
      offlineDon: 71500,
      offlineDonCount: 4,
      patronSponsorship: 0,
      otherCashIncome: 0,
      otherCashIncomeCount: 0,
      approvedAdjAdd: 0,
      approvedAdjDed: 0,
      approvedAdjCount: 0,
      gatewayChargesOnReg: 6627.04,
      gatewayChargesRegCount: 308,
      gatewayChargesOnSettlement: 0,
      refundsReg: 0,
      refundsRegCount: 0,
      refundsDon: 0,
      refundsDonCount: 0,
      totalRegistrationNet: 328001,
      totalDonationNet: 78501,
      grossExclGateway: 406502,
      grossInclGateway: 413129.04,
      totalDeductions: 6627.04,
      netRevenue: 406502,
    },
    expenditure: {
      categories: [
        {
          id: 'c1',
          slug: 'it-technology',
          nameEn: 'IT & Technology',
          nameBn: 'আইটি ও প্রযুক্তি',
          budgetAllocated: 0,
          sortOrder: 1,
          txCount: 2,
          cashExpenses: 54000,
          bankExpenses: 0,
          personalAdvanceExpenses: 0,
          totalExpenses: 54000,
        },
        {
          id: 'c2',
          slug: 'decoration-branding',
          nameEn: 'Decoration & Branding',
          nameBn: 'সাজসজ্জা ও ব্র্যান্ডিং',
          budgetAllocated: 0,
          sortOrder: 2,
          txCount: 1,
          cashExpenses: 20000,
          bankExpenses: 0,
          personalAdvanceExpenses: 0,
          totalExpenses: 20000,
        },
      ],
      items: [
        {
          expenseCode: 'EXP-00004',
          expenseDate: '2026-11-24',
          categoryNameEn: 'IT & Technology',
          categoryNameBn: 'আইটি ও প্রযুক্তি',
          title: 'Software Making',
          titleBn: 'সফটওয়্যার তৈরি',
          description: 'Reunion portal software development',
          descriptionBn: 'পুনর্মিলনী পোর্টাল সফটওয়্যার তৈরি',
          vendorName: 'Online',
          paymentSource: 'CASH',
          paymentMethod: 'CASH',
          reference: null,
          amount: 51500,
          status: 'APPROVED',
          receiptMissing: false,
          receiptCode: 'DOC-00001',
        },
      ],
      approvedTotal: 74000,
      cashTotal: 74000,
      bankTotal: 0,
      personalAdvanceTotal: 0,
      pendingTotal: 0,
      pendingCount: 0,
      voidedCount: 1,
    },
    cashFlow: {
      cashInHand: {
        openingCash: 0,
        offlineCollections: 71500,
        otherCashReceipts: 0,
        bankToCash: 17500,
        cashExpenses: 74000,
        cashToBank: 3000,
        cashAdjustmentsNet: 0,
        closingCash: 12000,
      },
      bankAccount: {
        openingBank: 0,
        gatewaySettlements: 277332.82,
        cashToBank: 3000,
        otherBankCredits: 0,
        bankExpenses: 0,
        bankToCash: 17500,
        closingBank: 262832.82,
      },
      gateway: {
        openingUnsettled: 0,
        onlineCollections: 335002,
        gatewayCharges: 6627.04,
        refundsAndAdj: 0,
        settledIntoBank: 277332.82,
        remainingPendingSettlement: 57669.18,
      },
      settlementRows: [],
      settlementCount: 3,
      settlementDiscrepancyCount: 0,
      settlementDiscrepancyAmount: 0,
    },
    liabilities: {
      outstandingReimbursements: 0,
      pendingReimbursements: [],
      pendingExpensesTotal: 0,
      pendingExpenses: [],
      refundsTotal: 0,
      refunds: [],
      totalLiabilities: 0,
    },
    monthlyTrend: [
      { monthKey: '2026-11', income: 46000, expense: 51500 },
      { monthKey: '2026-12', income: 360502, expense: 22500 },
    ],
    reconciliation: {
      isReconciled: true,
      totalAvailableBalance: 274832.82,
      pendingGatewaySettlement: 57669.18,
      netSurplusOrDeficit: 332502,
      cashLedgerDiff: 0,
      bankLedgerDiff: 0,
      pendingGatewayDiff: 0,
      availableBalanceDiff: 0,
      revenueIdentityDiff: 0,
      unexplainedDifference: 0,
      authoritative: {
        availableCashBalance: 12000,
        availableBankBalance: 262832.82,
        totalAvailableBalance: 274832.82,
        pendingSettlement: 57669.18,
      },
    },
    ...overrides,
  };
}

test('1. Filename follows required PLSCF_Grand_Reunion_[Year]_Official_Financial_Report_[Date].pdf pattern', () => {
  assert.equal(
    buildOfficialReportFilename(2027, '2026-12-21'),
    'PLSCF_Grand_Reunion_2027_Official_Financial_Report_2026-12-21.pdf'
  );
});

test('2. Executive narrative generates dynamically in both English and Bangla with identical figures', () => {
  const data = makeSampleReportData();
  const en = buildExecutiveNarrative(data, 'en');
  const bn = buildExecutiveNarrative(data, 'bn');

  assert.ok(en.includes('৳4,06,502.00') && bn.includes('৳4,06,502.00'));
  assert.ok(en.includes('৳4,13,129.04') && bn.includes('৳4,13,129.04'));
  assert.ok(en.includes('৳2,74,832.82') && bn.includes('৳2,74,832.82'));
  assert.ok(en.includes('৳57,669.18') && bn.includes('৳57,669.18'));
  assert.ok(en.includes('IT & Technology') && bn.includes('আইটি ও প্রযুক্তি'));
  assert.ok(en.includes('reconcile') && bn.includes('Reconciled'));
});

test('3. HTML report renders full bilingual document with XSS escaping, SVG charts, and signature block', () => {
  const data = makeSampleReportData();
  data.expenditure.items[0].vendorName = '<script>alert(1)</script> Vendor';

  const enHtml = buildOfficialFinancialReportHtml(data, 'en', { includeWatermark: false });
  const bnHtml = buildOfficialFinancialReportHtml(data, 'bn', { includeWatermark: false });

  assert.ok(enHtml.includes('OFFICIAL FINANCIAL STATEMENT'));
  assert.ok(bnHtml.includes('অফিশিয়াল আর্থিক বিবরণী'));
  assert.ok(enHtml.includes('Prepared By') && enHtml.includes('Treasurer / Finance Secretary'));
  assert.ok(bnHtml.includes('প্রস্তুতকারী') && bnHtml.includes('কোষাধ্যক্ষ / অর্থ সম্পাদক'));
  assert.ok(enHtml.includes('<svg') && bnHtml.includes('<svg'));
  assert.ok(!enHtml.includes('<script>alert(1)</script>'), 'Must escape dynamic text against XSS');
  assert.ok(enHtml.includes(escapeReportHtml('<script>alert(1)</script> Vendor')));
  assert.ok(enHtml.includes('৳4,06,502.00') && bnHtml.includes('৳4,06,502.00'));
});

test('4. Unreconciled state is marked Reconciliation Required honestly without hiding variance', () => {
  const data = makeSampleReportData({
    reconciliation: {
      isReconciled: false,
      totalAvailableBalance: 274832.82,
      pendingGatewaySettlement: 57669.18,
      netSurplusOrDeficit: 332502,
      cashLedgerDiff: 500,
      bankLedgerDiff: 0,
      pendingGatewayDiff: 0,
      availableBalanceDiff: 500,
      revenueIdentityDiff: 0,
      unexplainedDifference: 500,
      authoritative: null,
    },
  });

  const html = buildOfficialFinancialReportHtml(data, 'en');
  assert.ok(html.includes('RECONCILIATION REQUIRED'));
  assert.ok(html.includes('৳500.00'));
  assert.ok(html.includes('Mismatch'));
});

test('5. SQL migration enforces Super Admin RBAC and button is placed beside Add Expense', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20270524000000_official_financial_report_rpc.sql'),
    'utf8'
  );
  assert.ok(/finance_require_super_admin\(\)/i.test(sql));
  assert.ok(/REVOKE ALL ON FUNCTION public\.rpc_finance_get_official_report_data\(DATE, DATE, INT\) FROM anon/i.test(sql));
  assert.ok(/REVOKE ALL ON FUNCTION public\.rpc_finance_log_report_generation\(JSONB\) FROM anon/i.test(sql));

  const viewSrc = fs.readFileSync(
    path.resolve('src/components/admin/finance/FinanceOverviewView.tsx'),
    'utf8'
  );
  const addIdx = viewSrc.indexOf('Add Expense');
  const pdfIdx = viewSrc.indexOf('Financial Report PDF');
  assert.ok(addIdx > -1 && pdfIdx > addIdx, 'Financial Report PDF button must sit right beside + Add Expense');
});
