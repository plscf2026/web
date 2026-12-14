import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Banknote,
  Search,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  UserCheck,
  HeartHandshake,
  Layers,
  ArrowRight,
} from 'lucide-react';
import {
  FinanceHandCashCollectionType,
  FinanceHandCashPreview,
  FinanceHandCashSearchRegItem,
  FinanceKpiMetrics,
} from '../../../types/centralFinance';
import { CentralFinanceService } from '../../../services/centralFinanceService';
import { formatBdtAmount } from '../../../utils/centralFinanceRules';
import { Language } from '../../../types';

interface FinanceHandCashModalProps {
  isOpen: boolean;
  onClose: () => void;
  metrics: FinanceKpiMetrics;
  language?: Language;
  onSaved: () => void;
}

export const FinanceHandCashModal: React.FC<FinanceHandCashModalProps> = ({
  isOpen,
  onClose,
  metrics,
  language = 'en',
  onSaved,
}) => {
  const isBn = language === 'bn';

  const [collectionType, setCollectionType] =
    useState<FinanceHandCashCollectionType>('CASH_DONATION');
  const [regSearchQuery, setRegSearchQuery] = useState('');
  const [regSearchResults, setRegSearchResults] = useState<FinanceHandCashSearchRegItem[]>([]);
  const [searchingReg, setSearchingReg] = useState(false);
  const [selectedReg, setSelectedReg] = useState<FinanceHandCashSearchRegItem | null>(null);

  const [payerName, setPayerName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [email, setEmail] = useState('');
  const [batchName, setBatchName] = useState('');
  const [registrationAmount, setRegistrationAmount] = useState('');
  const [donationAmount, setDonationAmount] = useState('');
  const [purpose, setPurpose] = useState('Reunion Patronage & Welfare Fund');
  const [collectionDate, setCollectionDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [notes, setNotes] = useState('');
  const [isAnonymous, setIsAnonymous] = useState(false);

  const [serverPreview, setServerPreview] = useState<FinanceHandCashPreview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmedResult, setConfirmedResult] = useState<{
    receiptCode: string;
    totalAmount: number;
    donationId?: string | null;
    donationToken?: string | null;
    markedRegistrationPaid?: boolean;
  } | null>(null);

  // Debounced search for registrations when linking Registration ID
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(async () => {
      setSearchingReg(true);
      const res = await CentralFinanceService.searchRegistrationsForHandCash(regSearchQuery);
      setRegSearchResults(res.items);
      setSearchingReg(false);
    }, 250);
    return () => clearTimeout(t);
  }, [regSearchQuery, isOpen]);

  const numericReg =
    collectionType === 'CASH_DONATION' ? 0 : Math.max(0, Number(registrationAmount) || 0);
  const numericDon =
    collectionType === 'CASH_REGISTRATION' ? 0 : Math.max(0, Number(donationAmount) || 0);
  const totalCash = numericReg + numericDon;

  // Fetch authoritative before/after balance preview from Supabase RPC
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(async () => {
      const res = await CentralFinanceService.previewHandCashCollection({
        collectionType,
        registrationId: selectedReg?.id || null,
        registrationAmount: numericReg,
        donationAmount: numericDon,
      });
      if (res.data) setServerPreview(res.data);
    }, 180);
    return () => clearTimeout(t);
  }, [isOpen, collectionType, selectedReg?.id, numericReg, numericDon]);

  const preview = useMemo(() => {
    if (serverPreview) return serverPreview;
    return {
      before: {
        availableCashBalance: metrics.availableCashBalance,
        availableBankBalance: metrics.availableBankBalance,
        totalRegistrationCollection: metrics.totalRegistrationCollection,
        totalDonationCollection: metrics.totalDonationCollection,
        pendingGatewaySettlement: metrics.pendingSettlement,
      },
      after: {
        availableCashBalance: metrics.availableCashBalance + totalCash,
        availableBankBalance: metrics.availableBankBalance,
        totalRegistrationCollection: metrics.totalRegistrationCollection + numericReg,
        totalDonationCollection: metrics.totalDonationCollection + numericDon,
        pendingGatewaySettlement: metrics.pendingSettlement,
      },
      registrationPreview: selectedReg
        ? {
            id: selectedReg.id,
            fullName: selectedReg.full_name,
            currentStatus: selectedReg.payment_status,
            requiredFee: (selectedReg.registration_fee || 0) + (selectedReg.parent_fee || 0),
            currentPaid: selectedReg.total_paid || 0,
            projectedPaid: (selectedReg.total_paid || 0) + numericReg,
            willMarkPaid:
              collectionType !== 'CASH_DONATION' &&
              numericReg > 0 &&
              selectedReg.payment_status !== 'paid' &&
              (selectedReg.total_paid || 0) + numericReg >=
                (selectedReg.registration_fee || 0) + (selectedReg.parent_fee || 0),
            projectedStatus:
              collectionType !== 'CASH_DONATION' &&
              numericReg > 0 &&
              selectedReg.payment_status !== 'paid' &&
              (selectedReg.total_paid || 0) + numericReg >=
                (selectedReg.registration_fee || 0) + (selectedReg.parent_fee || 0)
                ? 'paid'
                : selectedReg.payment_status,
          }
        : null,
    };
  }, [serverPreview, metrics, totalCash, numericReg, numericDon, selectedReg, collectionType]);

  if (!isOpen) return null;

  const handleSelectRegistration = (reg: FinanceHandCashSearchRegItem) => {
    setSelectedReg(reg);
    setPayerName(reg.full_name);
    setMobileNumber(reg.mobile_number);
    setEmail(reg.email || '');
    setBatchName(reg.batch_name || '');
    if (reg.payment_status !== 'paid') {
      const due = Math.max(
        0,
        (reg.registration_fee || 0) + (reg.parent_fee || 0) - (reg.total_paid || 0)
      );
      if (due > 0 && collectionType !== 'CASH_DONATION') {
        setRegistrationAmount(String(due));
      }
    } else if (collectionType === 'CASH_REGISTRATION') {
      setCollectionType('CASH_DONATION');
      setRegistrationAmount('');
    }
  };

  const handleTypeSwitch = (nextType: FinanceHandCashCollectionType) => {
    setCollectionType(nextType);
    setError('');
    if (nextType === 'CASH_DONATION') {
      setRegistrationAmount('');
    }
    if (nextType === 'CASH_REGISTRATION') {
      setDonationAmount('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (payerName.trim().length < 2) {
      setError(isBn ? 'দাতার / নিবন্ধনকারীর নাম লিখুন।' : 'Please enter payer / donor full name.');
      return;
    }
    const digits = mobileNumber.replace(/\D/g, '');
    if (digits.length < 10) {
      setError(
        isBn
          ? 'ব্যক্তি-ভিত্তিক হিসাবের জন্য সঠিক মোবাইল নম্বর দিন।'
          : 'Please enter a valid 11-digit mobile number for per-person donor aggregation.'
      );
      return;
    }
    if (collectionType !== 'CASH_DONATION' && numericReg <= 0) {
      setError(
        isBn ? 'সঠিক নগদ নিবন্ধন ফি (BDT) লিখুন।' : 'Please enter a valid Registration amount (BDT).'
      );
      return;
    }
    if (collectionType !== 'CASH_REGISTRATION' && numericDon <= 0) {
      setError(
        isBn ? 'সঠিক নগদ অনুদানের পরিমাণ (BDT) লিখুন।' : 'Please enter a valid Donation amount (BDT).'
      );
      return;
    }
    if (
      selectedReg &&
      selectedReg.payment_status === 'paid' &&
      collectionType !== 'CASH_DONATION'
    ) {
      setError(
        isBn
          ? 'এই নিবন্ধনটি ইতিমধ্যেই Paid। ডাবল পেমেন্ট এড়াতে Cash Donation নির্বাচন করুন।'
          : 'Selected registration is already Paid. Choose Cash Donation to record a separate donation.'
      );
      return;
    }

    setSubmitting(true);
    const res = await CentralFinanceService.recordHandCashCollection({
      collectionType,
      payerName: payerName.trim(),
      mobileNumber: mobileNumber.trim(),
      email: email.trim() || null,
      batchName: batchName.trim() || null,
      registrationId: selectedReg?.id || null,
      registrationAmount: numericReg,
      donationAmount: numericDon,
      purpose: purpose.trim() || 'Reunion Patronage & Welfare Fund',
      collectionDate,
      notes: notes.trim() || null,
      isAnonymous,
    });
    setSubmitting(false);

    if (!res.success || !res.collection) {
      setError(res.error || 'Failed to confirm Hand Cash receipt.');
      return;
    }

    setConfirmedResult({
      receiptCode: res.collection.receipt_code,
      totalAmount: res.collection.total_amount,
      donationId: res.donationId,
      donationToken: res.donationToken,
      markedRegistrationPaid: res.markedRegistrationPaid,
    });
    onSaved();
  };

  const TYPE_OPTIONS: Array<{
    id: FinanceHandCashCollectionType;
    titleEn: string;
    titleBn: string;
    descEn: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'CASH_REGISTRATION',
      titleEn: 'Cash Registration',
      titleBn: 'নগদ নিবন্ধন ফি',
      descEn: 'Updates Registration Collection + Cash Balance (0% Fee)',
      icon: UserCheck,
    },
    {
      id: 'CASH_DONATION',
      titleEn: 'Cash Donation',
      titleBn: 'নগদ অনুদান',
      descEn: 'Separate Donor Receipt + Donation Collection + Cash Balance',
      icon: HeartHandshake,
    },
    {
      id: 'CASH_REG_AND_DONATION',
      titleEn: 'Cash Reg + Donation',
      titleBn: 'নিবন্ধন + অনুদান',
      descEn: 'Splits fee & donation cleanly with one cash confirmation',
      icon: Layers,
    },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-emerald-950 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-300 flex items-center justify-center">
              <Banknote className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black">
                {isBn
                  ? 'হ্যান্ড ক্যাশ সংগ্রহ (নগদ জমা নিশ্চিতকরণ)'
                  : 'Hand Cash Collection (Super Admin)'}
              </h3>
              <p className="text-[11px] text-emerald-200">
                {isBn
                  ? '০% গেটওয়ে চার্জ • সরাসরি নগদ ব্যালেন্স ও কালেকশন বাকেটে যুক্ত হবে'
                  : '0% Gateway Charge • Updates Cash Balance & Collection Bucket immediately'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] rounded-xl text-emerald-200 hover:text-white hover:bg-emerald-900 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {confirmedResult ? (
            <div className="p-6 rounded-2xl bg-emerald-50 border-2 border-emerald-300 text-center space-y-4">
              <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
              <div>
                <span className="text-[11px] font-black uppercase tracking-wider text-emerald-700 bg-white px-3 py-1 rounded-full border border-emerald-200">
                  {confirmedResult.receiptCode}
                </span>
                <h4 className="text-lg font-black text-slate-900 mt-2">
                  {isBn ? 'নগদ অর্থ সংগ্রহ সফলভাবে সংরক্ষিত হয়েছে!' : 'Hand Cash Confirmed & Recorded!'}
                </h4>
                <p className="text-sm font-mono font-black text-emerald-800 mt-1">
                  {formatBdtAmount(confirmedResult.totalAmount)} (0% Gateway Fee)
                </p>
              </div>

              <div className="p-3 rounded-xl bg-white border border-emerald-200 text-left space-y-1 text-[11px]">
                <p>
                  <strong>Available Cash Balance:</strong> Immediately increased by{' '}
                  <span className="font-mono font-bold">
                    {formatBdtAmount(confirmedResult.totalAmount)}
                  </span>
                </p>
                <p>
                  <strong>Pending Gateway Settlement:</strong> Unchanged (Hand Cash excluded from PayStation settlement queue)
                </p>
                {confirmedResult.markedRegistrationPaid && (
                  <p className="text-emerald-800 font-bold">
                    ✓ Linked registration automatically marked PAID (no gateway settlement created).
                  </p>
                )}
                {confirmedResult.donationId && (
                  <p className="text-indigo-800 font-bold">
                    ✓ Separate Donation Receipt Created: <span className="font-mono">{confirmedResult.donationId}</span>
                    {confirmedResult.donationToken ? ` (Token: ${confirmedResult.donationToken})` : ''}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-slate-900 text-white font-bold cursor-pointer"
              >
                {isBn ? 'বন্ধ করুন' : 'Done'}
              </button>
            </div>
          ) : (
            <form id="hand-cash-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              {error && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 font-bold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* 1. Three Collection Types */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-black uppercase tracking-wider text-slate-700 block">
                  {isBn ? '১. সংগ্রহের ধরন নির্বাচন করুন *' : '1. Select Hand Cash Collection Type *'}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {TYPE_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = collectionType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleTypeSwitch(opt.id)}
                        className={`p-3 rounded-2xl border text-left transition cursor-pointer flex flex-col gap-1 ${
                          active
                            ? 'bg-emerald-950 text-white border-emerald-900 shadow-xs ring-2 ring-emerald-400'
                            : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-black">
                          <Icon className={`w-4 h-4 ${active ? 'text-emerald-300' : 'text-emerald-700'}`} />
                          <span>{isBn ? opt.titleBn : opt.titleEn}</span>
                        </div>
                        <span className={`text-[10px] leading-snug ${active ? 'text-emerald-200' : 'text-slate-500'}`}>
                          {opt.descEn}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Optional Registration Link Search */}
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                    {isBn
                      ? '২. নিবন্ধন লিংক করুন (ঐচ্ছিক — বকেয়া ফি Paid করতে বা একই ব্যক্তির অনুদান যুক্ত করতে)'
                      : '2. Link Registration ID (Optional — Marks Pending Reg Paid / Aggregates Donor)'}
                  </span>
                  {selectedReg && (
                    <button
                      type="button"
                      onClick={() => setSelectedReg(null)}
                      className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Unlink
                    </button>
                  )}
                </div>

                {selectedReg ? (
                  <div className="p-2.5 rounded-xl bg-white border border-emerald-300 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">
                        <span className="font-mono text-emerald-800">{selectedReg.id}</span> • {selectedReg.full_name}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {selectedReg.mobile_number} • Fee: {formatBdtAmount(selectedReg.registration_fee + selectedReg.parent_fee)} • Status:{' '}
                        <strong className="uppercase">{selectedReg.payment_status}</strong>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={regSearchQuery}
                        onChange={(e) => setRegSearchQuery(e.target.value)}
                        placeholder={
                          isBn
                            ? 'Registration ID, নাম বা মোবাইল দিয়ে খুঁজুন...'
                            : 'Search Registration ID, full name, or mobile...'
                        }
                        className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 bg-white text-xs"
                      />
                    </div>
                    {regSearchQuery.trim() && (
                      <div className="max-h-36 overflow-y-auto space-y-1 rounded-xl border border-slate-200 bg-white p-1.5">
                        {searchingReg ? (
                          <p className="text-[11px] text-slate-400 p-2">Searching...</p>
                        ) : regSearchResults.length === 0 ? (
                          <p className="text-[11px] text-slate-400 p-2">No matching registration found.</p>
                        ) : (
                          regSearchResults.map((r) => (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => handleSelectRegistration(r)}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-mono font-bold text-slate-900">{r.id}</span>{' '}
                                <span className="text-slate-700">{r.full_name}</span>{' '}
                                <span className="text-slate-400">({r.mobile_number})</span>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase shrink-0 ${
                                  r.payment_status === 'paid'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {r.payment_status}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 3. Payer / Donor Info + Split Amounts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    {isBn ? 'দাতার / ব্যক্তির পুরো নাম *' : 'Payer / Donor Full Name *'}
                  </label>
                  <input
                    type="text"
                    value={payerName}
                    onChange={(e) => setPayerName(e.target.value)}
                    required
                    placeholder="e.g. Md. Karim Rahman"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    {isBn ? 'মোবাইল নম্বর (১১ ডিজিট) *' : 'Mobile Number (11 Digits) *'}
                  </label>
                  <input
                    type="tel"
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    required
                    placeholder="e.g. 017XXXXXXXX"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    {isBn ? 'ব্যাচ / শ্রেণি (ঐচ্ছিক)' : 'Batch / Class (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={batchName}
                    onChange={(e) => setBatchName(e.target.value)}
                    placeholder="e.g. SSC 2005"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    {isBn ? 'সংগ্রহের তারিখ *' : 'Collection Date *'}
                  </label>
                  <input
                    type="date"
                    value={collectionDate}
                    onChange={(e) => setCollectionDate(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono"
                  />
                </div>

                {collectionType !== 'CASH_DONATION' && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      {isBn ? 'নগদ নিবন্ধন ফি (BDT) *' : 'Registration Fee Amount (BDT) *'}
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={registrationAmount}
                      onChange={(e) => setRegistrationAmount(e.target.value)}
                      required
                      placeholder="1500"
                      className="w-full px-3 py-2 rounded-xl border border-emerald-400 bg-emerald-50/40 font-mono font-black text-slate-900"
                    />
                  </div>
                )}

                {collectionType !== 'CASH_REGISTRATION' && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      {isBn ? 'নগদ অনুদানের পরিমাণ (BDT) *' : 'Donation Amount (BDT) *'}
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      value={donationAmount}
                      onChange={(e) => setDonationAmount(e.target.value)}
                      required
                      placeholder="5000"
                      className="w-full px-3 py-2 rounded-xl border border-indigo-300 bg-indigo-50/40 font-mono font-black text-slate-900"
                    />
                  </div>
                )}

                {collectionType !== 'CASH_REGISTRATION' && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      {isBn ? 'অনুদানের খাত / উদ্দেশ্য' : 'Donation Purpose'}
                    </label>
                    <input
                      type="text"
                      value={purpose}
                      onChange={(e) => setPurpose(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300"
                    />
                  </div>
                )}

                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    {isBn ? 'মন্তব্য / রসিদ নোট' : 'Notes / Hand Cash Reference'}
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Cash handed over at committee office"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300"
                  />
                </div>
              </div>

              {collectionType !== 'CASH_REGISTRATION' && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isAnonymous}
                    onChange={(e) => setIsAnonymous(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  <span>
                    {isBn
                      ? 'দাতার নাম পাবলিক তালিকায় গোপন রাখুন (Anonymous)'
                      : 'Mask donor name publicly (Anonymous Well-Wisher)'}
                  </span>
                </label>
              )}

              {/* 4. Live Before / After Balance Preview */}
              <div className="p-4 rounded-2xl bg-slate-900 text-white space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {isBn ? 'লাইভ ব্যালেন্স প্রিভিউ (Before → After)' : 'Live Before & After Balance Preview'}
                    </span>
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold">
                    0% Gateway Charge
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2.5 rounded-xl bg-slate-800/80 flex items-center justify-between gap-2">
                    <span className="text-slate-300">Available Cash:</span>
                    <span className="font-mono font-bold">
                      {formatBdtAmount(preview.before.availableCashBalance)}{' '}
                      <ArrowRight className="w-3 h-3 inline text-emerald-400" />{' '}
                      <strong className="text-emerald-300">
                        {formatBdtAmount(preview.after.availableCashBalance)}
                      </strong>
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-800/80 flex items-center justify-between gap-2">
                    <span className="text-slate-300">Pending Gateway Stl:</span>
                    <span className="font-mono font-bold text-amber-300">
                      {formatBdtAmount(preview.before.pendingGatewaySettlement)} (Unchanged)
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-800/80 flex items-center justify-between gap-2">
                    <span className="text-slate-300">Reg Collection:</span>
                    <span className="font-mono font-bold">
                      {formatBdtAmount(preview.before.totalRegistrationCollection)}{' '}
                      <ArrowRight className="w-3 h-3 inline text-sky-400" />{' '}
                      <strong className="text-sky-300">
                        {formatBdtAmount(preview.after.totalRegistrationCollection)}
                      </strong>
                    </span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-800/80 flex items-center justify-between gap-2">
                    <span className="text-slate-300">Donation Collection:</span>
                    <span className="font-mono font-bold">
                      {formatBdtAmount(preview.before.totalDonationCollection)}{' '}
                      <ArrowRight className="w-3 h-3 inline text-indigo-400" />{' '}
                      <strong className="text-indigo-300">
                        {formatBdtAmount(preview.after.totalDonationCollection)}
                      </strong>
                    </span>
                  </div>
                </div>

                {preview.registrationPreview && (
                  <div className="p-2.5 rounded-xl bg-emerald-950/70 border border-emerald-700/60 text-[11px] flex items-center justify-between">
                    <span>
                      Reg <strong>{preview.registrationPreview.id}</strong> (Due:{' '}
                      {formatBdtAmount(
                        Math.max(
                          0,
                          preview.registrationPreview.requiredFee - preview.registrationPreview.currentPaid
                        )
                      )}
                      ):
                    </span>
                    <span className="font-mono font-black uppercase text-emerald-300">
                      {preview.registrationPreview.currentStatus} → {preview.registrationPreview.projectedStatus}
                    </span>
                  </div>
                )}
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        {!confirmedResult && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold cursor-pointer min-h-[42px]"
            >
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              form="hand-cash-form"
              disabled={submitting || totalCash <= 0}
              className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer min-h-[42px]"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {submitting
                  ? isBn
                    ? 'সংরক্ষণ হচ্ছে...'
                    : 'Confirming Hand Cash...'
                  : isBn
                  ? `৳${totalCash.toLocaleString('en-IN')} নগদ গ্রহণ নিশ্চিত করুন`
                  : `Confirm ${formatBdtAmount(totalCash)} Hand Cash Received`}
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
