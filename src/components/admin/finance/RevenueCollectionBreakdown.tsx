import React, { useState, useCallback, useEffect } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CreditCard,
  HeartHandshake,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  FinanceRegistrationCollectionBucket,
  FinanceRevenueBreakdown,
  FinanceRevenueSourceDetailItem,
  FinanceRevenueSourceKey,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { RegistrationCollectionDrilldownModal } from './RegistrationCollectionDrilldownModal';
import {
  formatBdtExact,
  toPoisa,
  fromPoisa,
} from '../../../utils/centralFinanceRules';
import { Language } from '../../../types';

interface RevenueCollectionBreakdownProps {
  data: FinanceRevenueBreakdown | null;
  loading: boolean;
  error?: string | null;
  language?: Language;
  onRefresh: () => void;
  isRefreshing?: boolean;
}

interface SourceDetailState {
  loading: boolean;
  error: string;
  items: FinanceRevenueSourceDetailItem[];
  totalCount: number;
  offset: number;
  limit: number;
}

const DETAIL_PAGE_SIZE = 10;

export const RevenueCollectionBreakdown: React.FC<RevenueCollectionBreakdownProps> = ({
  data,
  loading,
  error,
  language = 'en',
  onRefresh,
  isRefreshing = false,
}) => {
  const isBn = language === 'bn';
  const [expandedSource, setExpandedSource] = useState<FinanceRevenueSourceKey | null>(null);
  const [showReconciliation, setShowReconciliation] = useState(false);
  const [showBreakdownModal, setShowBreakdownModal] = useState(false);
  const [detailsMap, setDetailsMap] = useState<Partial<Record<FinanceRevenueSourceKey, SourceDetailState>>>({});
  const [drilldownModal, setDrilldownModal] = useState<{
    bucket: FinanceRegistrationCollectionBucket;
    title: string;
    subtitle: string;
  } | null>(null);

  useEffect(() => {
    if (!showBreakdownModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (drilldownModal) {
          setDrilldownModal(null);
        } else {
          setShowBreakdownModal(false);
        }
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [showBreakdownModal, drilldownModal]);

  const fetchDetails = useCallback(async (source: FinanceRevenueSourceKey, offset = 0) => {
    setDetailsMap((prev) => ({
      ...prev,
      [source]: {
        loading: true,
        error: '',
        items: prev[source]?.items || [],
        totalCount: prev[source]?.totalCount || 0,
        offset,
        limit: DETAIL_PAGE_SIZE,
      },
    }));

    const res = await CentralFinanceService.getRevenueSourceDetails(
      source,
      DETAIL_PAGE_SIZE,
      offset
    );

    if (!res.success) {
      setDetailsMap((prev) => ({
        ...prev,
        [source]: {
          loading: false,
          error: res.error || 'Failed to load transaction details.',
          items: [],
          totalCount: 0,
          offset,
          limit: DETAIL_PAGE_SIZE,
        },
      }));
      return;
    }

    setDetailsMap((prev) => ({
      ...prev,
      [source]: {
        loading: false,
        error: '',
        items: res.items || [],
        totalCount: res.totalCount || 0,
        offset: res.offset || offset,
        limit: res.limit || DETAIL_PAGE_SIZE,
      },
    }));
  }, []);

  const handleToggleRow = (source: FinanceRevenueSourceKey) => {
    if (expandedSource === source) {
      setExpandedSource(null);
      return;
    }
    setExpandedSource(source);
    void fetchDetails(source, 0);
  };

  if (loading && !data) {
    return (
      <section
        className="bg-white rounded-3xl p-6 border border-slate-200 shadow-xs"
        aria-label="Total Revenue and Collection Breakdown"
      >
        <div className="flex items-center gap-3 text-xs text-slate-500 font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
          <span>
            {isBn
              ? 'মোট আয় ও সংগ্রহের হিসাব ডাটাবেস থেকে যাচাই করা হচ্ছে...'
              : 'Loading authoritative revenue & collection breakdown from database...'}
          </span>
        </div>
      </section>
    );
  }

  if (!data) {
    return (
      <section
        className="bg-amber-50 rounded-3xl p-5 border border-amber-300 shadow-xs text-amber-950"
        aria-label="Total Revenue and Collection Breakdown"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong className="font-black block">
                {isBn
                  ? 'মোট আয় ও সংগ্রহের বিবরণী লোড করা যায়নি'
                  : 'Total Revenue & Collection Breakdown Unavailable'}
              </strong>
              <span className="text-amber-900">
                {error || 'Authoritative reporting RPC is not yet available or returned an error. No fallback or estimated numbers are displayed.'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      </section>
    );
  }

  const r = data.reconciliation;
  const unresolvedPoisa = toPoisa(r.unresolvedDifference);
  const isReconciled = unresolvedPoisa === 0;
  const isReconciliationOpen = showReconciliation || !isReconciled;

  const grossSubtotalPoisa =
    toPoisa(data.onlineRegistration.net) +
    toPoisa(data.offlineRegistration.net) +
    toPoisa(data.onlineDonation.net) +
    toPoisa(data.offlineDonation.net) +
    toPoisa(data.otherVerifiedIncome.net);

  const grossSubtotal = fromPoisa(grossSubtotalPoisa);

  const rows: Array<{
    key: FinanceRevenueSourceKey;
    group: 'COLLECTION' | 'DEDUCTION' | 'MEMO';
    badgeLabel: string;
    badgeClass: string;
    icon: React.ComponentType<{ className?: string }>;
    iconClass: string;
    title: string;
    subtitle: string;
    amount: number;
    amountPrefix?: string;
    amountClass: string;
    count: number;
    subItems?: Array<{ label: string; value: number; note?: string }>;
  }> = [
    {
      key: 'ONLINE_REGISTRATION',
      group: 'COLLECTION',
      badgeLabel: 'Electronic Reg Payment',
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
      icon: UserCheck,
      iconClass: 'bg-sky-100 text-sky-800',
      title: isBn ? 'রেজিস্ট্রেশন পেমেন্ট (ইলেকট্রনিক ও ব্যাংক)' : 'Registration Payment (Online & Electronic)',
      subtitle: isBn
        ? 'পাবলিক অনলাইন + ভেন্যু PayStation + ডাইরেক্ট বিকাশ + যাচাইকৃত ব্যাংক (হ্যান্ড ক্যাশ ব্যতীত)'
        : 'Public Online + Venue PayStation + Direct bKash + Verified Bank Transfer (excludes Hand Cash)',
      amount: data.onlineRegistration.net,
      amountClass: 'text-slate-900',
      count: data.onlineRegistration.count,
      subItems: [
        ...(data.onlineRegistration.publicOnline
          ? [{ label: 'Public Online', value: data.onlineRegistration.publicOnline.net, note: `${data.onlineRegistration.publicOnline.count} tx` }]
          : [{ label: 'Registration Fees', value: data.onlineRegistration.baseFee }]),
        ...(data.onlineRegistration.venuePaystation
          ? [{ label: 'Venue PayStation', value: data.onlineRegistration.venuePaystation.net, note: `${data.onlineRegistration.venuePaystation.count} tx` }]
          : []),
        ...(data.onlineRegistration.venueDirectBkash
          ? [{ label: 'Venue Direct bKash', value: data.onlineRegistration.venueDirectBkash.net, note: `${data.onlineRegistration.venueDirectBkash.count} tx` }]
          : []),
        ...(data.onlineRegistration.venueVerifiedBank
          ? [{ label: 'Verified Bank Transfer', value: data.onlineRegistration.venueVerifiedBank.net, note: `${data.onlineRegistration.venueVerifiedBank.count} tx` }]
          : []),
        { label: 'Included Guardian Fees', value: data.onlineRegistration.parentFee },
      ],
    },
    {
      key: 'OFFLINE_REGISTRATION',
      group: 'COLLECTION',
      badgeLabel: 'Separate Manual Cash',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      icon: Banknote,
      iconClass: 'bg-emerald-100 text-emerald-800',
      title: isBn ? '+ ম্যানুয়াল রেজিস্ট্রেশন সংগ্রহ (হ্যান্ড ক্যাশ)' : '+ Manual Registration Collection (Hand Cash)',
      subtitle: isBn
        ? 'ভেন্যু ডেস্ক হ্যান্ড ক্যাশ — মূল অনলাইন/ইলেকট্রনিক যোগফলের বাইরে স্বতন্ত্র এবং সরাসরি Available Cash-এ যুক্ত'
        : 'Separate Manual Payment — NOT added to main/online Registration Payment; auto-posted to Available Cash Balance',
      amount: data.manualRegistrationCollection?.net ?? data.offlineRegistration.net,
      amountPrefix: '+',
      amountClass: 'text-emerald-700',
      count: data.manualRegistrationCollection?.count ?? data.offlineRegistration.count,
    },
    {
      key: 'ONLINE_DONATION',
      group: 'COLLECTION',
      badgeLabel: 'Gross',
      badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
      icon: HeartHandshake,
      iconClass: 'bg-indigo-100 text-indigo-800',
      title: isBn ? 'অনলাইন অনুদান' : 'Online Donations',
      subtitle: isBn
        ? 'রেজিস্ট্রেশন-লিঙ্কড ও স্বতন্ত্র অনলাইন অনুদান'
        : 'Registration-linked + standalone verified online donations',
      amount: data.onlineDonation.net,
      amountClass: 'text-slate-900',
      count: data.onlineDonation.count,
      subItems: [
        {
          label: 'Registration-Linked Online',
          value: data.onlineDonation.regLinked,
          note: `${data.onlineDonation.regLinkedCount} tx`,
        },
        {
          label: 'Standalone Online Donations',
          value: data.onlineDonation.standalone,
          note: `${data.onlineDonation.standaloneCount} tx`,
        },
      ],
    },
    {
      key: 'OFFLINE_DONATION',
      group: 'COLLECTION',
      badgeLabel: 'Gross',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      icon: Wallet,
      iconClass: 'bg-emerald-100 text-emerald-800',
      title: isBn ? 'অফলাইন অনুদান' : 'Offline Donations',
      subtitle: isBn
        ? 'যাচাইকৃত হ্যান্ড ক্যাশ অনুদান'
        : 'Verified Hand Cash donation receipts',
      amount: data.offlineDonation.net,
      amountClass: 'text-slate-900',
      count: data.offlineDonation.count,
    },
    {
      key: 'OTHER_INCOME',
      group: 'COLLECTION',
      badgeLabel: 'Gross',
      badgeClass: 'bg-teal-50 text-teal-800 border-teal-200',
      icon: Sparkles,
      iconClass: 'bg-teal-100 text-teal-800',
      title: isBn ? 'অন্যান্য যাচাইকৃত আয়' : 'Other Verified Income',
      subtitle: isBn
        ? 'অভ্যন্তরীণ ট্রান্সফার ও ওপেনিং ব্যালেন্স ব্যতীত'
        : 'Non-transfer verified cash receipts (excl. transfers & opening balances)',
      amount: data.otherVerifiedIncome.net,
      amountClass: 'text-slate-900',
      count: data.otherVerifiedIncome.count,
    },
    {
      key: 'GATEWAY_CHARGES',
      group: 'DEDUCTION',
      badgeLabel: 'Deduction',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      icon: CreditCard,
      iconClass: 'bg-amber-100 text-amber-800',
      title: isBn ? 'গেটওয়ে চার্জ (কর্তন)' : 'Gateway Charges',
      subtitle: isBn
        ? 'PayStation ফি — ব্যবহারযোগ্য তহবিল নয়'
        : 'Pass-through PayStation fees — excluded from net event revenue',
      amount: data.gatewayCharges.total,
      amountPrefix: data.gatewayCharges.total > 0 ? '-' : '',
      amountClass: data.gatewayCharges.total > 0 ? 'text-amber-800' : 'text-slate-500',
      count: data.gatewayCharges.onRegistrationsCount,
      subItems:
        data.gatewayCharges.onSettlements > 0
          ? [
              { label: 'On Registrations (payer-paid)', value: data.gatewayCharges.onRegistrations },
              { label: 'Recorded on Settlements', value: data.gatewayCharges.onSettlements },
            ]
          : undefined,
    },
    {
      key: 'REFUNDS',
      group: 'MEMO',
      badgeLabel: 'Refunded',
      badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
      icon: RotateCcw,
      iconClass: 'bg-rose-100 text-rose-700',
      title: isBn ? 'রিফান্ডসমূহ (পেইড হিসাব থেকে বাদ)' : 'Refunds (Already Excluded)',
      subtitle: isBn
        ? 'পেইড মোট থেকে ইতোমধ্যে বাদ দেওয়া হয়েছে (দ্বিগুণ কর্তন নেই)'
        : 'Status = refunded — already excluded from paid revenue above',
      amount: data.refunds.total,
      amountClass: data.refunds.total > 0 ? 'text-rose-700' : 'text-slate-500',
      count: data.refunds.count,
      subItems:
        data.refunds.count > 0
          ? [
              { label: 'Refunded Registrations', value: data.refunds.registrations, note: `${data.refunds.registrationsCount} tx` },
              { label: 'Refunded Donations', value: data.refunds.donations, note: `${data.refunds.donationsCount} tx` },
            ]
          : undefined,
    },
    {
      key: 'ADJUSTMENTS',
      group: 'DEDUCTION',
      badgeLabel: 'Adjustment',
      badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
      icon: Sliders,
      iconClass: 'bg-slate-100 text-slate-700',
      title: isBn ? 'অনুমোদিত আয় সমন্বয়' : 'Approved Adjustments',
      subtitle: isBn
        ? 'অনুমোদিত সংযোজন বিয়োগ কর্তন'
        : `Mode: ${data.operatingMode.replace('_', ' ')} • Additions minus deductions`,
      amount: data.adjustments.net,
      amountPrefix: data.adjustments.net > 0 ? '+' : '',
      amountClass:
        data.adjustments.net > 0
          ? 'text-emerald-700'
          : data.adjustments.net < 0
          ? 'text-rose-700'
          : 'text-slate-500',
      count: data.adjustments.count,
      subItems:
        data.adjustments.count > 0
          ? [
              { label: 'Approved Additions (Reg + Don)', value: data.adjustments.additions },
              { label: 'Approved Deductions (Reg + Don)', value: -data.adjustments.deductions },
            ]
          : undefined,
    },
  ];

  const renderDetailsPanel = (source: FinanceRevenueSourceKey) => {
    const state = detailsMap[source];
    if (!state) return null;

    if (state.loading) {
      return (
        <div className="py-5 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-600" />
          <span>Loading verified transactions...</span>
        </div>
      );
    }

    if (state.error) {
      return (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-2">
          <span>{state.error}</span>
          <button
            type="button"
            onClick={() => void fetchDetails(source, state.offset)}
            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
          >
            Retry
          </button>
        </div>
      );
    }

    if (state.items.length === 0) {
      return (
        <div className="py-4 text-center text-xs text-slate-400">
          No verified records found for this source.
        </div>
      );
    }

    const totalPages = Math.max(1, Math.ceil(state.totalCount / state.limit));
    const currentPage = Math.floor(state.offset / state.limit) + 1;

    return (
      <div className="space-y-2.5">
        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-xl bg-white">
          <table className="w-full text-left text-[11px] border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold text-[10px]">
                <th className="py-2 px-3">Date (Dhaka)</th>
                <th className="py-2 px-3">ID / Ref</th>
                <th className="py-2 px-3">Payer / Description</th>
                <th className="py-2 px-3">Method</th>
                <th className="py-2 px-3 text-right">Fee</th>
                <th className="py-2 px-3 text-right">Amount</th>
                <th className="py-2 px-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {state.items.map((item) => (
                <tr key={`${source}-${item.id}`} className="hover:bg-slate-50">
                  <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                    {item.date}
                  </td>
                  <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                    <div>{item.id}</div>
                    {item.reference && (
                      <div className="text-[10px] font-normal text-slate-400 truncate max-w-[140px]">
                        {item.reference}
                      </div>
                    )}
                  </td>
                  <td className="py-2 px-3">
                    <div className="font-semibold text-slate-800">{item.label}</div>
                    {item.sublabel && (
                      <div className="text-[10px] text-slate-500">{item.sublabel}</div>
                    )}
                  </td>
                  <td className="py-2 px-3 uppercase text-slate-600 whitespace-nowrap">
                    {item.method}{' '}
                    <span className="text-[10px] text-slate-400">({item.channel})</span>
                  </td>
                  <td className="py-2 px-3 text-right font-mono text-amber-700 whitespace-nowrap">
                    {item.gatewayCharge > 0 ? formatBdtExact(item.gatewayCharge) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatBdtExact(item.netAmount)}
                  </td>
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded-full text-[9px] font-black bg-slate-100 text-slate-700 border border-slate-200">
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile cards */}
        <div className="md:hidden space-y-2">
          {state.items.map((item) => (
            <div
              key={`mob-${source}-${item.id}`}
              className="p-3 rounded-xl bg-white border border-slate-200 text-[11px] space-y-1"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900 truncate">{item.id}</div>
                  <div className="text-[10px] text-slate-400 font-mono">{item.date}</div>
                </div>
                <strong className="font-mono font-black text-slate-900 shrink-0">
                  {formatBdtExact(item.netAmount)}
                </strong>
              </div>
              <div className="font-semibold text-slate-800">{item.label}</div>
              <div className="flex items-center justify-between text-[10px] text-slate-500">
                <span>
                  {item.method} ({item.channel})
                  {item.gatewayCharge > 0 ? ` • Fee ${formatBdtExact(item.gatewayCharge)}` : ''}
                </span>
                <span className="font-bold text-slate-700">{item.status}</span>
              </div>
            </div>
          ))}
        </div>

        {/* Pagination */}
        {state.totalCount > state.limit && (
          <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1">
            <span>
              Showing {state.offset + 1}–{Math.min(state.offset + state.limit, state.totalCount)} of{' '}
              <strong>{state.totalCount}</strong>
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={state.offset === 0}
                onClick={() => void fetchDetails(source, Math.max(0, state.offset - state.limit))}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white disabled:opacity-40 cursor-pointer flex items-center gap-0.5 font-bold"
              >
                <ChevronLeft className="w-3 h-3" />
                <span>Prev</span>
              </button>
              <span className="font-mono font-bold px-1">
                {currentPage}/{totalPages}
              </span>
              <button
                type="button"
                disabled={state.offset + state.limit >= state.totalCount}
                onClick={() => void fetchDetails(source, state.offset + state.limit)}
                className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white disabled:opacity-40 cursor-pointer flex items-center gap-0.5 font-bold"
              >
                <span>Next</span>
                <ChevronRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      className="bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-xs space-y-5"
      aria-label="Total Revenue and Collection Breakdown"
    >
      {/* Top Header + Prominent Live Total */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="w-9 h-9 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                {isBn
                  ? 'মোট আয় ও সংগ্রহের বিবরণী'
                  : 'Total Revenue & Collection Breakdown'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isBn
                  ? 'পেমেন্ট ম্যানেজমেন্টের সাথে অভিন্ন সরাসরি ডাটাবেস হিসাব • সর্বশেষ আপডেট:'
                  : 'Matches Payment Management live total • Last updated:'}{' '}
                <span className="font-mono font-semibold text-slate-700">
                  {new Date(data.computedAt).toLocaleString()}
                </span>
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`px-2.5 py-1 rounded-full text-[10px] font-black border flex items-center gap-1 ${
              isReconciled
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-900 border-amber-300'
            }`}
          >
            {isReconciled ? (
              <ShieldCheck className="w-3.5 h-3.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5" />
            )}
            <span>{isReconciled ? 'Reconciled' : 'Variance Detected'}</span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>{isBn ? 'রিফ্রেশ' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Headline KPI Strip: Gross, Deductions, Net (Total Net Revenue is clickable to open popup) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div
          role="button"
          tabIndex={0}
          onClick={() => setShowBreakdownModal(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowBreakdownModal(true);
            }
          }}
          aria-label="Total Net Revenue — click to open complete Source-wise Breakdown popup"
          className="sm:col-span-2 lg:col-span-2 rounded-2xl p-4 sm:p-5 bg-teal-700 hover:bg-teal-800 text-white shadow-xs hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-2 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-400 focus-visible:ring-offset-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-teal-100">
              {isBn ? 'মোট নিট আয় (যাচাইকৃত সংগ্রহ)' : 'Total Net Revenue (Verified Collections)'}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/15 text-white">
              Same as Payment Management
            </span>
          </div>
          <div className="text-3xl sm:text-4xl font-black font-mono tabular-nums tracking-tight">
            {formatBdtExact(data.netVerifiedRevenue)}
          </div>
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <p className="text-[11px] text-teal-100">
              Online &amp; offline registrations + online &amp; offline donations + other verified income (excl. gateway fees &amp; internal transfers).
            </p>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-teal-900 font-black text-[11px] shadow-xs group-hover:bg-teal-50 transition-colors shrink-0 self-start sm:self-auto">
              <span>{isBn ? 'বিবরণী দেখুন' : 'View Breakdown'}</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </div>

        <div className="rounded-2xl p-4 bg-sky-50 border border-sky-200 flex flex-col justify-between gap-1.5 min-w-0 overflow-hidden">
          <span className="text-[10px] font-black uppercase tracking-wide text-sky-800">
            Gross Collected (Incl. Fees)
          </span>
          <strong className="text-lg xl:text-xl font-black font-mono tabular-nums text-sky-950 whitespace-nowrap">
            {formatBdtExact(data.grossCollectionsInclGateway)}
          </strong>
          <span className="text-[10px] text-sky-700">
            Before gateway fees &amp; deductions
          </span>
        </div>

        <div className="rounded-2xl p-4 bg-amber-50 border border-amber-200 flex flex-col justify-between gap-1.5 min-w-0 overflow-hidden">
          <span className="text-[10px] font-black uppercase tracking-wide text-amber-800">
            Total Deductions (Fees / Adj)
          </span>
          <strong className="text-lg xl:text-xl font-black font-mono tabular-nums text-amber-950 whitespace-nowrap">
            {data.totalDeductions > 0 ? '-' : ''}
            {formatBdtExact(data.totalDeductions)}
          </strong>
          <span className="text-[10px] text-amber-800">
            Gateway fees {formatBdtExact(data.gatewayCharges.total)}
            {data.operatingMode !== 'AUTO_SYNC' && data.adjustments.deductions > 0
              ? ` • Adj ded ${formatBdtExact(data.adjustments.deductions)}`
              : ''}
            {data.refunds.total > 0 ? ` • Refunded ${formatBdtExact(data.refunds.total)}` : ''}
          </span>
        </div>
      </div>

      {/* Explicit Clickable Registration Separation Cards: Main/Electronic Registration Payment vs Separate Manual Hand Cash */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() =>
            setDrilldownModal({
              bucket: 'REGISTRATION_PAYMENT',
              title: 'Registration Payment (Online & Electronic)',
              subtitle: 'Public Online + Venue PayStation + Venue Direct bKash + Verified Bank Transfer (excludes Hand Cash)',
            })
          }
          className="text-left rounded-2xl p-4 bg-sky-50/90 border border-sky-200 hover:border-sky-400 hover:shadow-sm transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-wider text-sky-800">
              Registration Payment
            </span>
            <span className="text-[10px] font-bold text-sky-700 underline">
              Click to inspect ({data.onlineRegistration.count})
            </span>
          </div>
          <div className="text-xl font-black font-mono text-sky-950 mt-1">
            {formatBdtExact(data.onlineRegistration.net)}
          </div>
          <p className="text-[10px] text-sky-700 mt-1">
            Electronic &amp; Bank verified only (Cash kept separate)
          </p>
        </button>

        <button
          type="button"
          onClick={() =>
            setDrilldownModal({
              bucket: 'MANUAL_REGISTRATION',
              title: '+ Manual Registration Collection (Hand Cash)',
              subtitle: 'Venue Desk Hand Cash collections — separate from main/online total; auto-posted to Available Cash',
            })
          }
          className="text-left rounded-2xl p-4 bg-emerald-50/90 border border-emerald-200 hover:border-emerald-400 hover:shadow-sm transition cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-800">
              + Manual Registration Collection
            </span>
            <span className="text-[10px] font-bold text-emerald-700 underline">
              Click to inspect ({data.manualRegistrationCollection?.count ?? data.offlineRegistration.count})
            </span>
          </div>
          <div className="text-xl font-black font-mono text-emerald-950 mt-1">
            +{formatBdtExact(data.manualRegistrationCollection?.net ?? data.offlineRegistration.net)}
          </div>
          <p className="text-[10px] text-emerald-700 mt-1">
            Hand Cash only · Increases Available Cash Balance
          </p>
        </button>

        <div className="rounded-2xl p-4 bg-slate-50 border border-slate-200 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-700">
              Total Registration Collection
            </span>
            <span className="text-[10px] font-mono font-bold text-slate-500">
              Combined Grand Total
            </span>
          </div>
          <div className="text-xl font-black font-mono text-slate-900 mt-1">
            {formatBdtExact(
              fromPoisa(
                toPoisa(data.onlineRegistration.net) +
                  toPoisa(data.manualRegistrationCollection?.net ?? data.offlineRegistration.net)
              )
            )}
          </div>
          <div className="flex flex-wrap gap-x-3 text-[10px] text-slate-600 mt-1">
            <span>Electronic: {formatBdtExact(data.onlineRegistration.net)}</span>
            <span>+ Cash: {formatBdtExact(data.manualRegistrationCollection?.net ?? data.offlineRegistration.net)}</span>
            {(data.separateBalances?.directBkashWalletBalance ?? 0) > 0 && (
              <span className="text-pink-700 font-bold">
                Direct bKash Wallet: {formatBdtExact(data.separateBalances.directBkashWalletBalance!)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Modal Drill-Down */}
      <RegistrationCollectionDrilldownModal
        isOpen={Boolean(drilldownModal)}
        bucket={drilldownModal?.bucket ?? null}
        title={drilldownModal?.title ?? ''}
        subtitle={drilldownModal?.subtitle}
        onClose={() => setDrilldownModal(null)}
      />

      {/* Source-wise Breakdown Popup Modal (removed from permanent dashboard view) */}
      {showBreakdownModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Total Net Revenue Source-wise Breakdown"
          className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4 motion-safe:animate-in motion-safe:fade-in"
          onClick={() => setShowBreakdownModal(false)}
        >
          <div
            className="bg-white w-full h-full sm:h-auto sm:max-h-[90dvh] sm:max-w-[1040px] sm:rounded-3xl flex flex-col overflow-hidden shadow-2xl border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sticky Modal Header */}
            <div className="px-4 sm:px-6 py-4 bg-teal-800 text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <TrendingUp className="w-5 h-5 text-teal-200 shrink-0" />
                  <h3 className="text-sm sm:text-base font-black truncate">
                    {isBn
                      ? 'মোট নিট আয় — উৎস-ভিত্তিক বিবরণী'
                      : 'Total Net Revenue — Source-wise Breakdown'}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/15">
                    {isReconciled ? 'Reconciled' : 'Variance Detected'}
                  </span>
                </div>
                <p className="text-[11px] text-teal-100 mt-0.5 font-mono">
                  {formatBdtExact(data.netVerifiedRevenue)} • Gross {formatBdtExact(data.grossCollectionsInclGateway)} − Deductions {formatBdtExact(data.totalDeductions)}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={isRefreshing}
                  aria-label="Refresh revenue breakdown"
                  className="min-h-[42px] min-w-[42px] rounded-xl text-teal-100 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => setShowBreakdownModal(false)}
                  aria-label="Close revenue breakdown modal"
                  className="min-h-[42px] min-w-[42px] rounded-xl text-teal-100 hover:text-white hover:bg-white/10 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Scrollable Breakdown Content */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50">
              {/* Source-wise Breakdown List (Expandable Details) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-600">
                    {isBn ? 'উৎস-ভিত্তিক বিস্তারিত বিবরণী (বিস্তারিত দেখতে ক্লিক করুন)' : 'Source-wise Breakdown (click any row to inspect transactions)'}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">
                    Exact BDT (2 decimals)
                  </span>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
          {rows.map((row) => {
            const Icon = row.icon;
            const isOpen = expandedSource === row.key;
            return (
              <div key={row.key} className="bg-white">
                <button
                  type="button"
                  onClick={() => handleToggleRow(row.key)}
                  aria-expanded={isOpen}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition cursor-pointer"
                >
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 ${row.iconClass}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          {row.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${row.badgeClass}`}
                        >
                          {row.badgeLabel}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          ({row.count} tx)
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {row.subtitle}
                      </p>
                      {row.subItems && row.subItems.length > 0 && (
                        <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-[10px] text-slate-600">
                          {row.subItems.map((sub) => (
                            <span key={sub.label}>
                              {sub.label}:{' '}
                              <strong className="font-mono text-slate-800">
                                {formatBdtExact(sub.value)}
                              </strong>
                              {sub.note ? ` (${sub.note})` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 shrink-0">
                    <strong
                      className={`text-sm sm:text-base font-mono font-black tabular-nums ${row.amountClass}`}
                    >
                      {row.amountPrefix || ''}
                      {formatBdtExact(row.amount)}
                    </strong>
                    {(row.key === 'ONLINE_REGISTRATION' || row.key === 'OFFLINE_REGISTRATION') && (
                      <span
                        role="button"
                        tabIndex={0}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDrilldownModal(
                            row.key === 'ONLINE_REGISTRATION'
                              ? {
                                  bucket: 'REGISTRATION_PAYMENT',
                                  title: 'Registration Payment (Online & Electronic)',
                                  subtitle: 'Public Online + Venue PayStation + Direct bKash + Verified Bank Transfer',
                                }
                              : {
                                  bucket: 'MANUAL_REGISTRATION',
                                  title: '+ Manual Registration Collection (Hand Cash)',
                                  subtitle: 'Venue Desk Hand Cash collections — separate from main/online total',
                                }
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            e.stopPropagation();
                            setDrilldownModal(
                              row.key === 'ONLINE_REGISTRATION'
                                ? {
                                    bucket: 'REGISTRATION_PAYMENT',
                                    title: 'Registration Payment (Online & Electronic)',
                                    subtitle: 'Public Online + Venue PayStation + Direct bKash + Verified Bank Transfer',
                                  }
                                : {
                                    bucket: 'MANUAL_REGISTRATION',
                                    title: '+ Manual Registration Collection (Hand Cash)',
                                    subtitle: 'Venue Desk Hand Cash collections — separate from main/online total',
                                  }
                            );
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[10px] font-bold border border-slate-200 cursor-pointer"
                      >
                        Drill-down
                      </span>
                    )}
                    {isOpen ? (
                      <ChevronUp className="w-4 h-4 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="px-4 pb-4 pt-2 bg-slate-50/70 border-t border-slate-100">
                    {renderDetailsPanel(row.key)}
                  </div>
                )}
              </div>
            );
          })}

          {/* Subtotal Row (Before Gateway Fees) */}
          <div className="px-4 py-3 bg-slate-50 flex items-center justify-between gap-3 text-xs">
            <span className="font-bold text-slate-700">
              Subtotal — Verified Event Collections (excl. gateway charges)
            </span>
            <strong className="font-mono font-black text-slate-900 tabular-nums">
              {formatBdtExact(grossSubtotal)}
            </strong>
          </div>

          {/* Net Final Total Row */}
          <div className="px-4 py-3.5 bg-teal-50 border-t-2 border-teal-200 flex items-center justify-between gap-3">
            <div>
              <span className="text-xs sm:text-sm font-black text-teal-950 block">
                Total Net Revenue (Verified Collections)
              </span>
              <span className="text-[10px] text-teal-800">
                Gross Collected ({formatBdtExact(data.grossCollectionsInclGateway)}) − Deductions ({formatBdtExact(data.totalDeductions)})
              </span>
            </div>
            <strong className="text-lg sm:text-xl font-mono font-black text-teal-900 tabular-nums">
              {formatBdtExact(data.netVerifiedRevenue)}
            </strong>
          </div>
        </div>
      </div>

      {/* Transparent Reconciliation Bridge vs Legacy Payment Management Scope */}
      <div
        className={`rounded-2xl border overflow-hidden ${
          isReconciled
            ? 'bg-emerald-50/60 border-emerald-200'
            : 'bg-amber-50 border-amber-300'
        }`}
      >
        <button
          type="button"
          onClick={() => setShowReconciliation((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="flex items-start sm:items-center gap-2 text-xs">
            {isReconciled ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <div>
              <strong
                className={isReconciled ? 'text-emerald-950' : 'text-amber-950'}
              >
                {isReconciled
                  ? 'Reconciled with Legacy Registration Portal Total'
                  : 'Unresolved Difference Detected — Review Needed'}
              </strong>
              <span
                className={`block sm:inline sm:ml-2 text-[11px] ${
                  isReconciled ? 'text-emerald-800' : 'text-amber-900'
                }`}
              >
                Reg. Portal Paid ({formatBdtExact(r.legacyRegPortalTotalPaid)}) vs Net Revenue ({formatBdtExact(r.netVerifiedRevenue)}) • Diff:{' '}
                <strong className="font-mono">
                  {r.differenceTotal >= 0 ? '+' : ''}
                  {formatBdtExact(r.differenceTotal)}
                </strong>
                {!isReconciled && (
                  <>
                    {' '}• Unresolved:{' '}
                    <strong className="font-mono text-rose-700">
                      {formatBdtExact(r.unresolvedDifference)}
                    </strong>
                  </>
                )}
              </span>
            </div>
          </div>
          <span className="text-[11px] font-bold text-slate-700 shrink-0 flex items-center gap-1">
            <span>{isReconciliationOpen ? 'Hide' : 'Explain'}</span>
            {isReconciliationOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </span>
        </button>

        {isReconciliationOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-black/5 space-y-1.5 text-xs">
            <div className="flex justify-between gap-2 text-slate-700">
              <span>Registration Portal Only (<code>registrations_2027.total_paid</code>, incl. gateway fees)</span>
              <span className="font-mono font-bold tabular-nums">
                {formatBdtExact(r.legacyRegPortalTotalPaid)}
              </span>
            </div>
            <div className="flex justify-between gap-2 text-emerald-800">
              <span>+ Standalone Online Donations (only in <code>donations</code> table)</span>
              <span className="font-mono font-bold tabular-nums">
                +{formatBdtExact(r.plusStandaloneOnlineDonations)}
              </span>
            </div>
            <div className="flex justify-between gap-2 text-emerald-800">
              <span>+ Offline Hand Cash Donations (verified receipts)</span>
              <span className="font-mono font-bold tabular-nums">
                +{formatBdtExact(r.plusOfflineDonations)}
              </span>
            </div>
            {Math.abs(r.plusOfflineRegistrationsDiff) > 0 && (
              <div className="flex justify-between gap-2 text-emerald-800">
                <span>+ Offline Hand Cash Registrations (not in portal online sum)</span>
                <span className="font-mono font-bold tabular-nums">
                  {r.plusOfflineRegistrationsDiff >= 0 ? '+' : ''}
                  {formatBdtExact(r.plusOfflineRegistrationsDiff)}
                </span>
              </div>
            )}
            {Math.abs(r.plusOutsidePortalElectronicDiff ?? 0) > 0 && (
              <div className="flex justify-between gap-2 text-emerald-800">
                <span>+ Approved Guardian / Venue Electronic Registrations (outside main table)</span>
                <span className="font-mono font-bold tabular-nums">
                  {(r.plusOutsidePortalElectronicDiff ?? 0) >= 0 ? '+' : ''}
                  {formatBdtExact(r.plusOutsidePortalElectronicDiff ?? 0)}
                </span>
              </div>
            )}
            {Math.abs(r.plusOtherVerifiedIncome) > 0 && (
              <div className="flex justify-between gap-2 text-emerald-800">
                <span>+ Other Verified Income (non-transfer cash receipts)</span>
                <span className="font-mono font-bold tabular-nums">
                  +{formatBdtExact(r.plusOtherVerifiedIncome)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2 text-amber-800">
              <span>− Gateway Charges included in legacy <code>total_paid</code></span>
              <span className="font-mono font-bold tabular-nums">
                {formatBdtExact(r.lessGatewayChargesInLegacy)}
              </span>
            </div>
            {Math.abs(r.lessSettlementGatewayFees ?? 0) > 0 && (
              <div className="flex justify-between gap-2 text-amber-800">
                <span>− Gateway Fees Deducted on Bank Settlements</span>
                <span className="font-mono font-bold tabular-nums">
                  {formatBdtExact(r.lessSettlementGatewayFees ?? 0)}
                </span>
              </div>
            )}
            {Math.abs(r.plusOperatingModeAndAdjDiff) > 0 && (
              <div className="flex justify-between gap-2 text-slate-700">
                <span>+ Approved Revenue Adjustments / Operating Mode Delta</span>
                <span className="font-mono font-bold tabular-nums">
                  {r.plusOperatingModeAndAdjDiff >= 0 ? '+' : ''}
                  {formatBdtExact(r.plusOperatingModeAndAdjDiff)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-2 pt-1.5 border-t border-black/10 font-bold text-slate-900">
              <span>= Reconciled Total Net Revenue</span>
              <span className="font-mono tabular-nums">
                {formatBdtExact(r.netVerifiedRevenue)}
              </span>
            </div>
            <div className="flex justify-between gap-2 text-[11px]">
              <span className={isReconciled ? 'text-emerald-800 font-semibold' : 'text-rose-800 font-black'}>
                Unresolved Difference (never hidden or forced to zero)
              </span>
              <span
                className={`font-mono font-black tabular-nums ${
                  isReconciled ? 'text-emerald-800' : 'text-rose-700'
                }`}
              >
                {formatBdtExact(r.unresolvedDifference)}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Strict Separation & Excluded Items Notice */}
      <div className="flex items-start gap-2 text-[11px] text-slate-500 px-1">
        <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
        <p>
          <strong>Strictly separated from spendable funds:</strong> Internal Bank↔Cash transfers (
          <span className="font-mono font-semibold text-slate-700">
            {formatBdtExact(data.excluded.internalTransfers)}
          </span>
          ) and opening balances (
          <span className="font-mono font-semibold text-slate-700">
            {formatBdtExact(data.excluded.openingBalances)}
          </span>
          ) are excluded from revenue. Available Cash, Available Bank Balance, Pending Gateway Settlement (
          <span className="font-mono font-semibold text-amber-800">
            {formatBdtExact(data.separateBalances.pendingGatewaySettlement)}
          </span>{' '}
          — <em>not spendable</em>), and Expenses are tracked separately below.
        </p>
      </div>
            </div>

            {/* Sticky Footer */}
            <div className="px-4 sm:px-6 py-3.5 bg-white border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] font-bold text-slate-600">
                Total Net Revenue:{' '}
                <strong className="font-mono text-teal-800">{formatBdtExact(data.netVerifiedRevenue)}</strong>
              </span>
              <button
                type="button"
                onClick={() => setShowBreakdownModal(false)}
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                {isBn ? 'বন্ধ করুন' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Helper Bar on Main Dashboard */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
        <span>
          <strong>Source-wise Breakdown</strong> moved into the interactive <strong>Total Net Revenue</strong> popup above (keeps dashboard compact &amp; preserves all drill-downs).
        </span>
        <button
          type="button"
          onClick={() => setShowBreakdownModal(true)}
          className="text-teal-700 hover:text-teal-900 font-black inline-flex items-center gap-1 cursor-pointer shrink-0 self-start sm:self-auto"
        >
          <span>Open Full Breakdown</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </section>
  );
};
