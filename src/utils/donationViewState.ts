import { DonationRecord } from '../types';
import { aggregateTopDonors, PublicDonationItem } from '../services/financialService';

export interface PublicRecentDonation {
  id: string;
  donor_name: string;
  masked_registration_id?: string;
  masked_mobile?: string;
  amount: number;
  donation_count?: number;
  purpose?: string;
  payment_method?: string;
  donation_date?: string;
  is_anonymous?: boolean;
  created_at?: string;
}

export interface DonationCommunityState {
  donationsList: DonationRecord[];
  authoritativeTotalRaised: number | null;
  authoritativeDonorCount: number | null;
}

/**
 * Map non-PII public summary donations (from rpc_get_financial_transparency_summary)
 * into DonationRecord[] for display in the Donors Hall of Fame.
 */
export function mapPublicSummaryDonations(
  recentDonations: PublicRecentDonation[] | undefined | null
): DonationRecord[] {
  if (!Array.isArray(recentDonations) || recentDonations.length === 0) {
    return [];
  }
  return recentDonations.map((d) => ({
    id: d.id,
    donorName: d.is_anonymous ? 'Anonymous Well-Wisher' : d.donor_name,
    registrationId: d.masked_registration_id || undefined,
    mobileNumber: d.masked_mobile || '',
    email: '',
    amount: Number(d.amount) || 0,
    purpose: d.purpose || 'General Reunion Fund',
    paymentMethod: (d.payment_method as DonationRecord['paymentMethod']) || 'bkash',
    transactionId: '',
    date: d.donation_date || new Date().toISOString().split('T')[0],
    paymentStatus: 'paid',
    year: 2027,
    isAnonymous: Boolean(d.is_anonymous),
    createdAt: d.created_at || d.donation_date,
  }));
}

/**
 * Merge newly fetched donation data & summary metrics into existing state without
 * ever wiping valid existing records on transient fallbacks or settings toggles.
 */
export function mergeCommunityDonationsState(
  prev: DonationCommunityState,
  incoming: {
    tableDonations?: DonationRecord[] | null;
    tableError?: string | null;
    summaryTotalDonations?: number;
    summaryDonorCount?: number;
    summaryRecentDonations?: PublicRecentDonation[] | null;
    isSummaryAuthoritative: boolean;
  }
): DonationCommunityState {
  let nextDonationsList = prev.donationsList;
  if (Array.isArray(incoming.tableDonations) && incoming.tableDonations.length > 0 && !incoming.tableError) {
    nextDonationsList = incoming.tableDonations;
  } else if (
    incoming.isSummaryAuthoritative &&
    Array.isArray(incoming.summaryRecentDonations) &&
    incoming.summaryRecentDonations.length > 0
  ) {
    nextDonationsList = mapPublicSummaryDonations(incoming.summaryRecentDonations);
  } else if (
    incoming.isSummaryAuthoritative &&
    prev.donationsList.length === 0 &&
    Array.isArray(incoming.summaryRecentDonations)
  ) {
    nextDonationsList = mapPublicSummaryDonations(incoming.summaryRecentDonations);
  }

  let nextTotalRaised = prev.authoritativeTotalRaised;
  if (incoming.isSummaryAuthoritative && typeof incoming.summaryTotalDonations === 'number') {
    nextTotalRaised = incoming.summaryTotalDonations;
  }

  let nextDonorCount = prev.authoritativeDonorCount;
  if (incoming.isSummaryAuthoritative && typeof incoming.summaryDonorCount === 'number') {
    nextDonorCount = incoming.summaryDonorCount;
  }

  return {
    donationsList: nextDonationsList,
    authoritativeTotalRaised: nextTotalRaised,
    authoritativeDonorCount: nextDonorCount,
  };
}

/**
 * Compute stable display metrics for Total Patronage Raised, Verified Donors (unique people),
 * and Donors Hall of Fame (Top 10 ranked by cumulative per-person total).
 * Priority for person identity: Registration ID when available, otherwise normalized mobile.
 * Completely independent of `feeSettings.donationOpen`.
 */
export function resolveDonationDisplayMetrics(state: DonationCommunityState): {
  totalRaised: number;
  verifiedDonorCount: number;
  top10Donors: DonationRecord[];
} {
  const eligible = state.donationsList.filter(
    (d) =>
      d &&
      (Number(d.amount) || 0) > 0 &&
      d.paymentStatus !== 'failed' &&
      d.paymentStatus !== 'refunded'
  );

  // Deduplicate exact identical transaction IDs while keeping separate donations distinct
  const seenTxIds = new Set<string>();
  const uniqueTxList: DonationRecord[] = [];
  for (const d of eligible) {
    if (d.id && seenTxIds.has(d.id)) continue;
    if (d.id) seenTxIds.add(d.id);
    uniqueTxList.push(d);
  }

  const totalRaised =
    state.authoritativeTotalRaised !== null
      ? state.authoritativeTotalRaised
      : uniqueTxList.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

  const rawItems: PublicDonationItem[] = uniqueTxList.map((d) => {
    const isMaskedPhone = Boolean(d.mobileNumber && d.mobileNumber.includes('*'));
    const isMaskedReg = Boolean(d.registrationId && d.registrationId.includes('*'));
    return {
      id: d.id,
      donor_name: d.donorName,
      raw_registration_id: isMaskedReg ? undefined : d.registrationId,
      masked_registration_id: isMaskedReg ? d.registrationId : undefined,
      raw_mobile: isMaskedPhone ? undefined : d.mobileNumber,
      masked_mobile: isMaskedPhone ? d.mobileNumber : undefined,
      amount: Number(d.amount) || 0,
      purpose: d.purpose,
      payment_method: d.paymentMethod,
      donation_date: d.date,
      is_anonymous: Boolean(d.isAnonymous) || d.donorName.includes('Anonymous'),
      created_at: d.createdAt,
    };
  });

  const aggregatedAll = aggregateTopDonors(rawItems, 0);

  const verifiedDonorCount =
    state.authoritativeDonorCount !== null
      ? state.authoritativeDonorCount
      : aggregatedAll.length;

  const top10Donors: DonationRecord[] = aggregatedAll.slice(0, 10).map((agg) => ({
    id: agg.id,
    donorName: agg.is_anonymous ? 'Anonymous Well-Wisher' : agg.donor_name,
    registrationId: agg.masked_registration_id,
    mobileNumber: agg.masked_mobile || '',
    email: '',
    amount: agg.amount,
    purpose: agg.purpose || 'Reunion Patronage & Welfare Fund',
    paymentMethod: (agg.payment_methods[0] as DonationRecord['paymentMethod']) || 'bkash',
    transactionId: '',
    date: agg.donation_date,
    paymentStatus: 'paid',
    year: 2027,
    isAnonymous: agg.is_anonymous,
  }));

  return { totalRaised, verifiedDonorCount, top10Donors };
}
