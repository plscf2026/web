import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  toPoisa,
  fromPoisa,
  addBdt,
  subtractBdt,
  sumBdt,
  formatBdtExact,
  computeRevenueReconciliationSummary,
  computeBankAndCashBalances,
} from './centralFinanceRules';

test('1. Exact integer-poisa decimal arithmetic prevents IEEE-754 drift', () => {
  assert.equal(addBdt(0.1, 0.2), 0.3);
  assert.equal(addBdt(339089.04, 65412.96), 404502);
  assert.equal(subtractBdt(404502, 339089.04), 65412.96);
  assert.equal(sumBdt([324501, 1500, 6501, 6587.04]), 339089.04);
  assert.equal(toPoisa(6587.04), 658704);
  assert.equal(fromPoisa(6541296), 65412.96);
  assert.equal(formatBdtExact(404502), '৳4,04,502.00');
  assert.equal(formatBdtExact(339089.04), '৳3,39,089.04');
  assert.equal(formatBdtExact(65412.96), '৳65,412.96');
});

test('2. Screenshot discrepancy reconciles exactly with zero unresolved variance', () => {
  const result = computeRevenueReconciliationSummary({
    onlineRegBase: 324501.0,
    onlineRegParent: 1500.0,
    offlineReg: 0,
    onlineDonRegLinked: 6501.0,
    onlineDonStandalone: 500.0,
    offlineDon: 71500.0,
    otherVerifiedIncome: 0,
    gatewayChargesOnRegistrations: 6587.04,
    gatewayChargesOnSettlements: 0,
    operatingMode: 'HYBRID',
    legacyRegPortalTotalPaid: 339089.04,
  });

  assert.equal(result.onlineRegistrationNet, 326001);
  assert.equal(result.onlineDonationNet, 7001);
  assert.equal(result.grossBeforeGateway, 404502);
  assert.equal(result.grossInclGateway, 411089.04);
  assert.equal(result.totalDeductions, 6587.04);
  assert.equal(result.netVerifiedRevenue, 404502);
  assert.equal(result.differenceFromLegacy, 65412.96);
  assert.equal(result.explainedDifference, 65412.96);
  assert.equal(result.unresolvedDifference, 0);
  assert.equal(result.isFullyReconciled, true);
});

test('3. Unresolved difference is never hidden or forced to zero', () => {
  const result = computeRevenueReconciliationSummary({
    onlineRegBase: 324501.0,
    onlineRegParent: 1500.0,
    offlineReg: 0,
    onlineDonRegLinked: 6501.0,
    onlineDonStandalone: 500.0,
    offlineDon: 71500.0,
    otherVerifiedIncome: 0,
    gatewayChargesOnRegistrations: 6587.04,
    operatingMode: 'HYBRID',
    // Simulate an unexplained 250.50 difference in legacy total
    legacyRegPortalTotalPaid: 338838.54,
  });

  assert.equal(result.isFullyReconciled, false);
  assert.equal(result.unresolvedDifference, 250.5);
});

test('4. Approved adjustments and operating modes compute cleanly', () => {
  const hybrid = computeRevenueReconciliationSummary({
    onlineRegBase: 10000,
    onlineRegParent: 0,
    offlineReg: 2000,
    onlineDonRegLinked: 500,
    onlineDonStandalone: 1000,
    offlineDon: 5000,
    otherVerifiedIncome: 1500,
    gatewayChargesOnRegistrations: 210,
    gatewayChargesOnSettlements: 50,
    approvedRegAdditions: 1000,
    approvedRegDeductions: 200,
    approvedDonAdditions: 0,
    approvedDonDeductions: 300,
    operatingMode: 'HYBRID',
    legacyRegPortalTotalPaid: 10710,
  });

  assert.equal(hybrid.netAdjustments, 500);
  assert.equal(hybrid.grossBeforeGateway, 21000);
  assert.equal(hybrid.grossInclGateway, 21210);
  assert.equal(hybrid.totalDeductions, 710);
  assert.equal(hybrid.netVerifiedRevenue, 20500);
  assert.equal(hybrid.isFullyReconciled, true);

  const autoSync = computeRevenueReconciliationSummary({
    onlineRegBase: 10000,
    onlineRegParent: 0,
    offlineReg: 0,
    onlineDonRegLinked: 0,
    onlineDonStandalone: 0,
    offlineDon: 0,
    otherVerifiedIncome: 0,
    gatewayChargesOnRegistrations: 200,
    approvedRegAdditions: 5000,
    operatingMode: 'AUTO_SYNC',
    legacyRegPortalTotalPaid: 10200,
  });

  assert.equal(autoSync.netVerifiedRevenue, 10000);
  assert.equal(autoSync.isFullyReconciled, true);
});

test('5. Revenue, Cash, Bank, Pending Settlement, and Expenses remain strictly separate', () => {
  const balances = computeBankAndCashBalances({
    openingBankBalance: 0,
    bankSettlements: 277332.82,
    bankAdjustmentsNet: 0,
    bankExpenses: 0,
    bankReimbursements: 0,
    openingCashBalance: 0,
    cashReceived: 71500,
    cashAdjustmentsNet: 0,
    cashExpenses: 74000,
    cashReimbursements: 0,
    personalAdvanceExpenses: 0,
    totalReimbursementsPaid: 0,
    cashToBankTransfers: 3000,
    bankToCashTransfers: 17500,
  });

  assert.equal(Math.round(balances.availableCashBalance * 100), 1200000);
  assert.equal(Math.round(balances.availableBankBalance * 100), 26283282);
  assert.equal(Math.round(balances.totalAvailableBalance * 100), 27483282);
  // Pending settlement (55,669.18) is NOT inside Available Cash or Bank Balance
  const pendingSettlement = subtractBdt(333002, 277332.82);
  assert.equal(pendingSettlement, 55669.18);
  assert.notEqual(balances.totalAvailableBalance, addBdt(balances.totalAvailableBalance, pendingSettlement));
});

test('6. MasterEventOverview Payment Management Analytics routes to Central Finance Overview', () => {
  const masterSrc = fs.readFileSync(
    path.resolve('src/components/admin/MasterEventOverview.tsx'),
    'utf8'
  );
  const adminSrc = fs.readFileSync(
    path.resolve('src/components/AdminDashboard.tsx'),
    'utf8'
  );
  const overviewSrc = fs.readFileSync(
    path.resolve('src/components/admin/finance/FinanceOverviewView.tsx'),
    'utf8'
  );

  assert.ok(
    masterSrc.includes("onNavigateTab('centralFinanceOverview')"),
    'Payment Management Analytics button must navigate to centralFinanceOverview'
  );
  assert.ok(
    !masterSrc.includes("onNavigateTab('dailyPayAnalytics')"),
    'Payment Management Analytics button must NOT navigate to dailyPayAnalytics'
  );
  assert.ok(
    adminSrc.includes("if (tab === 'centralFinanceOverview')"),
    'AdminDashboard must handle centralFinanceOverview using existing centralFinance tab'
  );
  assert.ok(
    adminSrc.includes("if (tab === 'dailyRegAnalytics' || tab === 'dailyPayAnalytics')"),
    'Existing dailyRegAnalytics / dailyAnalytics navigation must remain preserved'
  );

  const breakdownIdx = overviewSrc.indexOf('<RevenueCollectionBreakdown');
  const availBalIdx = overviewSrc.indexOf('SECTION A: AVAILABLE BALANCE');
  assert.ok(breakdownIdx > -1 && availBalIdx > -1 && breakdownIdx < availBalIdx,
    'RevenueCollectionBreakdown must appear BEFORE Available Balance in FinanceOverviewView'
  );
});

test('7. Additive SQL migration is strictly read-only with Super Admin guard', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20270523000000_revenue_collection_breakdown_rpc.sql'),
    'utf8'
  );
  assert.ok(/STABLE/i.test(sql), 'Reporting RPCs must be STABLE (read-only)');
  assert.ok(/finance_require_super_admin\(\)/i.test(sql), 'Must enforce Super Admin guard');
  assert.ok(/REVOKE ALL ON FUNCTION public\.rpc_finance_get_revenue_breakdown\(\) FROM anon/i.test(sql));
  assert.ok(/REVOKE ALL ON FUNCTION public\.rpc_finance_get_revenue_source_details\(TEXT, INT, INT\) FROM anon/i.test(sql));
  assert.ok(!/\b(INSERT\s+INTO|UPDATE\s+public\.|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|TRUNCATE)\b/i.test(sql),
    'Migration must not contain any destructive or mutating statements'
  );
});

test('8. Migration 20270606000000 fixes totalDeductions and offline/outside-portal reconciliation variance', () => {
  const sql = fs.readFileSync(
    path.resolve('supabase/migrations/20270606000000_fix_revenue_breakdown_deductions_and_reconciliation.sql'),
    'utf8'
  );
  assert.ok(/STABLE/i.test(sql));
  assert.ok(/finance_require_super_admin\(\)/i.test(sql));
  assert.ok(/v_total_deductions := v_gw_on_reg \+ v_gw_on_stl \+ v_applied_adj_ded;/i.test(sql));
  assert.ok(/v_explained_diff :=\s*v_exp_standalone_don\s*\+\s*v_exp_offline_don\s*\+\s*v_exp_offline_reg\s*\+\s*v_exp_online_outside_reg/i.test(sql));
  assert.ok(/REVOKE ALL ON FUNCTION public\.rpc_finance_get_revenue_breakdown\(\) FROM PUBLIC, anon;/i.test(sql));

  // Verify live production figures (405,501 online reg + 1 cash reg + 80,001 donations + 8,177.04 gw fee)
  const prod = computeRevenueReconciliationSummary({
    onlineRegBase: 405501,
    onlineRegParent: 0,
    offlineReg: 1,
    onlineDonRegLinked: 6501,
    onlineDonStandalone: 2000,
    offlineDon: 71500,
    otherVerifiedIncome: 0,
    gatewayChargesOnRegistrations: 8177.04,
    gatewayChargesOnSettlements: 0,
    operatingMode: 'AUTO_SYNC',
    legacyRegPortalTotalPaid: 420179.04,
  });
  assert.equal(prod.grossInclGateway, 493680.04);
  assert.equal(prod.totalDeductions, 8177.04);
  assert.equal(prod.netVerifiedRevenue, 485503);
  assert.equal(prod.unresolvedDifference, 0);
  assert.equal(prod.isFullyReconciled, true);
});
