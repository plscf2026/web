import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DonationCommunityState,
  mergeCommunityDonationsState,
  resolveDonationDisplayMetrics,
} from './donationViewState';
import { aggregateTopDonors } from '../services/financialService';
import { isDonationOpen } from './rules';
import { FeeSettings } from '../types';

const BASE_SETTINGS: FeeSettings = {
  formerStudentFee: 1500,
  currentStudentFee: 500,
  parentFee: 1500,
  minDonation: 100,
  maxDonation: 50000,
  gatewayChargePercent: 2,
  startDate: '2026-01-01',
  endDate: '2027-01-20',
  lateFeeEnabled: false,
  lateFeeAmount: 300,
  registrationOpen: true,
  alumniRegistrationOpen: true,
  currentStudentRegistrationOpen: true,
  donationOpen: true,
};

test('1. Donation ON/OFF toggle controls only new donations without altering existing donor stats or Hall of Fame', () => {
  // Public visitor starts with empty AppStore.getDonations() ([]), receives authoritative RPC summary
  const initial: DonationCommunityState = {
    donationsList: [],
    authoritativeTotalRaised: null,
    authoritativeDonorCount: null,
  };

  const hydrated = mergeCommunityDonationsState(initial, {
    tableDonations: [],
    tableError: undefined,
    summaryTotalDonations: 42500,
    summaryDonorCount: 12,
    summaryRecentDonations: [
      { id: 'DON-1', donor_name: 'Patron A', amount: 25000, purpose: 'Welfare', donation_date: '2026-11-28' },
      { id: 'DON-2', donor_name: 'Patron B', amount: 17500, purpose: 'Welfare', donation_date: '2026-11-28', is_anonymous: true },
    ],
    isSummaryAuthoritative: true,
  });

  // Simulate repeated polling / ON->OFF->ON->OFF toggles
  for (const donationOpen of [true, false, false, true, false]) {
    const polledSettings: FeeSettings = { ...BASE_SETTINGS, donationOpen };
    assert.equal(isDonationOpen(polledSettings), donationOpen);

    const metrics = resolveDonationDisplayMetrics(hydrated);
    assert.equal(metrics.totalRaised, 42500);
    assert.equal(metrics.verifiedDonorCount, 12);
    assert.equal(metrics.top10Donors.length, 2);
    assert.equal(metrics.top10Donors[0].donorName, 'Patron A');
    assert.equal(metrics.top10Donors[1].donorName, 'Anonymous Well-Wisher');
  }
});

test('2. Non-authoritative offline fallback never overwrites valid donor metrics with zero', () => {
  const populated: DonationCommunityState = {
    donationsList: [
      {
        id: 'DON-1',
        donorName: 'Patron A',
        mobileNumber: '',
        email: '',
        amount: 25000,
        purpose: 'Welfare',
        paymentMethod: 'bkash',
        transactionId: '',
        date: '2026-11-28',
        paymentStatus: 'paid',
        year: 2027,
      },
    ],
    authoritativeTotalRaised: 25000,
    authoritativeDonorCount: 1,
  };

  const afterTransientError = mergeCommunityDonationsState(populated, {
    tableDonations: [],
    tableError: 'network error',
    summaryTotalDonations: 0,
    summaryDonorCount: 0,
    summaryRecentDonations: [],
    isSummaryAuthoritative: false,
  });

  const metrics = resolveDonationDisplayMetrics(afterTransientError);
  assert.equal(metrics.totalRaised, 25000);
  assert.equal(metrics.verifiedDonorCount, 1);
  assert.equal(metrics.top10Donors.length, 1);
});

test('3. DonationPage.tsx decouples donation data fetch from initialFeeSettings polling', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/DonationPage.tsx'),
    'utf8'
  );

  // Must not re-trigger donation sync on initialFeeSettings reference changes
  assert.equal(src.includes('[completedDonation, initialFeeSettings]'), false);
  assert.ok(src.includes('}, [completedDonation]);'));
});

test('4. Per-person donor aggregation prioritizes registrationId then normalized mobile and counts people not transactions', () => {
  const multiGiftState: DonationCommunityState = {
    donationsList: [
      {
        id: 'DON-REG-101',
        registrationId: 'PLSCF-2027-F101',
        donorName: 'Patron Alpha',
        mobileNumber: '+8801711000111',
        email: '',
        amount: 3000,
        purpose: 'Reunion Welfare',
        paymentMethod: 'bkash',
        transactionId: 'TRX-1',
        date: '2026-12-01',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-HC-102',
        registrationId: 'PLSCF-2027-F101',
        donorName: 'Patron Alpha',
        mobileNumber: '01711000111',
        email: '',
        amount: 7000,
        purpose: 'Hand Cash Top-up',
        paymentMethod: 'cash',
        transactionId: 'HCS-00001',
        date: '2026-12-10',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-ONLINE-201',
        donorName: 'Patron Beta',
        mobileNumber: '01822000222',
        email: '',
        amount: 4000,
        purpose: 'Welfare',
        paymentMethod: 'bkash',
        transactionId: 'TRX-2',
        date: '2026-12-05',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-HC-202',
        donorName: 'Patron Beta',
        mobileNumber: '8801822000222',
        email: '',
        amount: 4000,
        purpose: 'Hand Cash',
        paymentMethod: 'cash',
        transactionId: 'HCS-00002',
        date: '2026-12-11',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-VOID-999',
        donorName: 'Refunded Donor',
        mobileNumber: '01999999999',
        email: '',
        amount: 99000,
        purpose: 'Voided',
        paymentMethod: 'cash',
        transactionId: 'VOID',
        date: '2026-12-12',
        paymentStatus: 'refunded',
        year: 2027,
      },
    ],
    authoritativeTotalRaised: null,
    authoritativeDonorCount: null,
  };

  const metrics = resolveDonationDisplayMetrics(multiGiftState);
  // Total raised excludes refunded/voided (3000 + 7000 + 4000 + 4000 = 18000)
  assert.equal(metrics.totalRaised, 18000);
  // Verified Donor Count must count unique PEOPLE (2), NOT separate transactions (4)
  assert.equal(metrics.verifiedDonorCount, 2);
  // Top 10 Donors ranked by aggregated total: Patron Alpha (10,000) #1, Patron Beta (8,000) #2
  assert.equal(metrics.top10Donors.length, 2);
  assert.equal(metrics.top10Donors[0].donorName, 'Patron Alpha');
  assert.equal(metrics.top10Donors[0].amount, 10000);
  assert.equal(metrics.top10Donors[1].donorName, 'Patron Beta');
  assert.equal(metrics.top10Donors[1].amount, 8000);
});

test('5. Unified donor aggregation merges standalone online + Hand Cash across BD phone formats without merging same-name distinct phones', () => {
  const state: DonationCommunityState = {
    donationsList: [
      {
        id: 'DON-001',
        donorName: 'Silent Patron',
        mobileNumber: '01911223344',
        email: '',
        amount: 5000,
        purpose: 'Online 1',
        paymentMethod: 'bkash',
        transactionId: 'TX1',
        date: '2026-12-01',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-002',
        donorName: 'Silent Patron',
        mobileNumber: '+8801911223344',
        email: '',
        amount: 2000,
        purpose: 'Online 2',
        paymentMethod: 'nagad',
        transactionId: 'TX2',
        date: '2026-12-03',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-HC-001',
        donorName: 'Silent Patron',
        mobileNumber: '8801911223344',
        email: '',
        amount: 3000,
        purpose: 'Hand Cash',
        paymentMethod: 'cash',
        transactionId: 'HCS-00001',
        date: '2026-12-10',
        paymentStatus: 'paid',
        year: 2027,
      },
      {
        id: 'DON-OTHER-01',
        donorName: 'Silent Patron',
        mobileNumber: '01755667788',
        email: '',
        amount: 1500,
        purpose: 'Different Person Same Name',
        paymentMethod: 'bkash',
        transactionId: 'TX4',
        date: '2026-12-12',
        paymentStatus: 'paid',
        year: 2027,
      },
    ],
    authoritativeTotalRaised: null,
    authoritativeDonorCount: null,
  };

  const metrics = resolveDonationDisplayMetrics(state);
  assert.equal(metrics.totalRaised, 11500);
  assert.equal(metrics.verifiedDonorCount, 2);
  assert.equal(metrics.top10Donors.length, 2);
  assert.equal(metrics.top10Donors[0].amount, 10000);
  assert.equal(metrics.top10Donors[1].amount, 1500);

  const agg = aggregateTopDonors(
    state.donationsList.map((d) => ({
      id: d.id,
      donor_name: d.donorName,
      raw_mobile: d.mobileNumber,
      amount: d.amount,
      payment_method: d.paymentMethod,
      donation_date: d.date,
      is_anonymous: false,
    }))
  );
  assert.equal(agg.length, 2);
  assert.equal(agg[0].amount, 10000);
  assert.equal(agg[0].donation_count, 3);
  assert.deepEqual(agg[0].payment_methods, ['bkash', 'nagad', 'cash']);
  assert.equal(agg[1].amount, 1500);
  assert.equal(agg[1].donation_count, 1);
});
