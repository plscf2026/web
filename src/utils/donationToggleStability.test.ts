import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DonationCommunityState,
  mergeCommunityDonationsState,
  resolveDonationDisplayMetrics,
} from './donationViewState';
import { isDonationOpen } from './rules';
import { FeeSettings } from '../types';

const BASE_SETTINGS: FeeSettings = {
  formerStudentFee: 1500,
  currentStudentFee: 500,
  parentFee: 1500,
  minDonation: 100,
  maxDonation: 50000,
  gatewayChargePercent: 1.8,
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
