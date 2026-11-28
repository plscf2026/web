import { DonationRecord } from '../types';

export interface PublicRecentDonation {
  id: string;
  donor_name: string;
  amount: number;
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
    mobileNumber: '',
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
 * Compute stable display metrics for Total Patronage Raised, Verified Donors, and Donors Hall of Fame.
 * Completely independent of `feeSettings.donationOpen`.
 */
export function resolveDonationDisplayMetrics(state: DonationCommunityState): {
  totalRaised: number;
  verifiedDonorCount: number;
  top10Donors: DonationRecord[];
} {
  const totalRaised =
    state.authoritativeTotalRaised !== null
      ? state.authoritativeTotalRaised
      : state.donationsList.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

  const verifiedDonorCount =
    state.authoritativeDonorCount !== null
      ? state.authoritativeDonorCount
      : state.donationsList.length;

  const top10Donors = [...state.donationsList]
    .sort((a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0))
    .slice(0, 10);

  return { totalRaised, verifiedDonorCount, top10Donors };
}
