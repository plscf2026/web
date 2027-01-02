import React, { useCallback, useEffect, useState } from 'react';
import {
  CreditCard,
  Crown,
  GraduationCap,
  Heart,
  Shield,
  Users,
  UserCheck,
  Download,
  FileArchive,
  RefreshCw,
  ArrowRight,
  AlertTriangle,
} from 'lucide-react';
import { supabase } from '../../../services/supabase';
import { GuestService } from '../../../services/guestService';
import { StaffCardService } from '../../../services/staffCardService';
import { TeacherService } from '../../../services/teacherService';
import { GuestCard } from '../../../types/guest';
import { StaffCard } from '../../../types/staffCard';
import { TeacherCardTemplate, TeacherEnrichedRow } from '../../../types/teacher';
import { UnifiedCardCategory } from '../../../types/unifiedIdCardExport';
import {
  downloadGuestBatchPdf,
  downloadGuestBatchZip,
} from '../../../utils/guestCardGenerator';
import {
  downloadStaffBatchPdf,
  downloadStaffBatchZip,
} from '../../../utils/staffCardGenerator';
import {
  downloadCombinedTeacherA4Pdf,
  downloadTeacherCardsZip,
} from '../../../utils/teacherCardGenerator';
import {
  ThankYouCardData,
  downloadThankYouCardPng,
  downloadThankYouCardSvg,
  generateThankYouCardPdf,
} from '../../../utils/thankYouCardGenerator';
import { triggerBlobDownload } from '../../../utils/officialCardTemplates';
import JSZip from 'jszip';

interface Props {
  studentCount: number;
  alumniCount: number;
  guardianCount: number;
  onJumpToParticipantExport: (category: UnifiedCardCategory) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const AllCardsDownloadHub: React.FC<Props> = ({
  studentCount,
  alumniCount,
  guardianCount,
  onJumpToParticipantExport,
  onNotify,
}) => {
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [progressText, setProgressText] = useState<string>('');

  const [guestCards, setGuestCards] = useState<GuestCard[]>([]);
  const [staffCards, setStaffCards] = useState<StaffCard[]>([]);
  const [teacherRows, setTeacherRows] = useState<TeacherEnrichedRow[]>([]);
  const [teacherTemplates, setTeacherTemplates] = useState<TeacherCardTemplate[]>([]);
  const [donations, setDonations] = useState<ThankYouCardData[]>([]);
  const [teacherError, setTeacherError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setTeacherError(null);
    try {
      await Promise.allSettled([
        GuestService.syncWithSupabase(),
        StaffCardService.syncWithSupabase(),
      ]);
      setGuestCards(GuestService.getGuestCards());
      setStaffCards(StaffCardService.getStaffCards());

      try {
        const snap = await TeacherService.fetchSnapshot();
        setTeacherRows(snap.rows);
        setTeacherTemplates(snap.templates);
      } catch (e: any) {
        setTeacherError(e?.message || 'Unable to load teacher cards.');
      }

      const { data: donRows } = await supabase
        .from('donations_2027')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(1000);

      const mappedDonations: ThankYouCardData[] = (donRows || []).map((d: any) => ({
        donorName: d.donor_name || d.full_name || 'Valued Donor',
        registrationId: d.donation_id || d.receipt_no || d.id || 'DON-2027',
        token: d.verification_token || d.token || undefined,
        qrToken: d.verification_token || d.token || undefined,
        mobileNumber: d.mobile_number || d.phone || '',
        amount: Number(d.amount || d.donation_amount || 0),
        purpose: d.purpose || 'Grand Reunion 2027 Donation',
        date: d.created_at,
      }));
      setDonations(mappedDonations);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const runBusy = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    setProgressText('');
    try {
      await fn();
    } catch (e: any) {
      onNotify('error', e?.message || 'Download failed.');
    } finally {
      setBusyKey(null);
      setProgressText('');
    }
  };

  const handleDownloadThankYouZip = async (format: 'svg' | 'png') => {
    if (donations.length === 0) {
      onNotify('info', 'No donation Thank You cards found.');
      return;
    }
    const zip = new JSZip();
    for (let i = 0; i < donations.length; i++) {
      const d = donations[i];
      const safeName = `${d.registrationId}_${d.donorName.replace(/[^a-zA-Z0-9\u0980-\u09FF_-]+/g, '_').slice(0, 28)}`;
      setProgressText(`Preparing Thank You Card ${i + 1} / ${donations.length}...`);
      if (format === 'svg') {
        const { buildThankYouCardSvg } = await import('../../../utils/thankYouCardGenerator');
        zip.file(`${safeName}.svg`, buildThankYouCardSvg(d));
      } else {
        const { generateThankYouCardImage } = await import('../../../utils/thankYouCardGenerator');
        const dataUrl = await generateThankYouCardImage(d);
        const blob = await (await fetch(dataUrl)).blob();
        zip.file(`${safeName}.png`, blob);
      }
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(zipBlob, `PLSCF-2027-Thank-You-Cards-${donations.length}.zip`);
    onNotify('success', `Downloaded ${donations.length} Thank You cards (${format.toUpperCase()} ZIP).`);
  };

  const handleDownloadThankYouPdf = async () => {
    if (donations.length === 0) {
      onNotify('info', 'No donation Thank You cards found.');
      return;
    }
    const d = donations[0];
    if (donations.length === 1) {
      const blob = await generateThankYouCardPdf(d);
      triggerBlobDownload(blob, `Thank-You-${d.registrationId}.pdf`);
      onNotify('success', 'Downloaded Thank You Card PDF.');
      return;
    }
    const zip = new JSZip();
    for (let i = 0; i < donations.length; i++) {
      const item = donations[i];
      setProgressText(`Generating Thank You PDF ${i + 1} / ${donations.length}...`);
      const blob = await generateThankYouCardPdf(item);
      zip.file(`Thank-You-${item.registrationId}.pdf`, blob);
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(zipBlob, `PLSCF-2027-Thank-You-Cards-PDF-${donations.length}.zip`);
    onNotify('success', `Downloaded ${donations.length} Thank You card PDFs as ZIP.`);
  };

  const cardClasses = 'bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between gap-4';

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">All Card Types — Unified Download Center</h3>
          <p className="text-xs text-slate-500">
            Download all 7 card types from one place: Student, Alumni, Parent/Guardian, VIP Guest, Teacher, Staff & Donation Thank You Cards.
          </p>
        </div>
        <button
          type="button"
          onClick={loadAll}
          disabled={loading || busyKey !== null}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Counts
        </button>
      </div>

      {progressText && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
          <span>{progressText}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* 1. Current Student ID Cards */}
        <div className={cardClasses}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
                <GraduationCap className="w-5 h-5" />
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[11px] font-black tabular-nums">
                {studentCount} cards
              </span>
            </div>
            <h4 className="font-black text-sm text-slate-900">Current Student ID Cards</h4>
            <p className="text-xs text-slate-500">Official QR-enabled student badges (60×90mm portrait). Export as unified A4 PDF or individual cards.</p>
          </div>
          <button
            type="button"
            onClick={() => onJumpToParticipantExport('current')}
            className="w-full py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>Open & Download</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 2. Former Student / Alumni ID Cards */}
        <div className={cardClasses}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center">
                <UserCheck className="w-5 h-5" />
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-black tabular-nums">
                {alumniCount} cards
              </span>
            </div>
            <h4 className="font-black text-sm text-slate-900">Former Student / Alumni ID Cards</h4>
            <p className="text-xs text-slate-500">Official Alumni batch reunion ID cards with batch & passing year details.</p>
          </div>
          <button
            type="button"
            onClick={() => onJumpToParticipantExport('alumni')}
            className="w-full py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>Open & Download</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 3. Parent / Guardian Pass Cards */}
        <div className={cardClasses}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
                <Users className="w-5 h-5" />
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-black tabular-nums">
                {guardianCount} cards
              </span>
            </div>
            <h4 className="font-black text-sm text-slate-900">Parent / Guardian Pass Cards</h4>
            <p className="text-xs text-slate-500">Independent guardian passes linked to registered students with QR entry & meal entitlements.</p>
          </div>
          <button
            type="button"
            onClick={() => onJumpToParticipantExport('guardian')}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>Open & Download</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 4. VIP Guest Pass Cards */}
        <div className={cardClasses}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
                <Crown className="w-5 h-5" />
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-purple-50 border border-purple-200 text-purple-800 text-[11px] font-black tabular-nums">
                {guestCards.length} cards
              </span>
            </div>
            <h4 className="font-black text-sm text-slate-900">VIP Guest Pass Cards</h4>
            <p className="text-xs text-slate-500">Honorary & VIP guest passes (`GUEST-XXXX`) with meal entitlements.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={guestCards.length === 0 || busyKey !== null}
              onClick={() =>
                runBusy('guest-pdf', async () => {
                  setProgressText(`Generating A4 PDF for ${guestCards.length} VIP Guest cards...`);
                  await downloadGuestBatchPdf(guestCards, 'PLSCF_2027_VIP_Guest_Passes');
                  onNotify('success', `Downloaded VIP Guest A4 PDF (${guestCards.length} cards).`);
                })
              }
              className="py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> A4 PDF
            </button>
            <button
              type="button"
              disabled={guestCards.length === 0 || busyKey !== null}
              onClick={() =>
                runBusy('guest-zip', async () => {
                  await downloadGuestBatchZip(
                    {
                      id: 'ALL',
                      batchName: 'All_VIP_Guests',
                      batchNumber: 0,
                      totalCards: guestCards.length,
                      category: 'VIP Guest',
                      createdBy: 'Admin',
                      createdAt: new Date().toISOString(),
                    },
                    guestCards,
                    (cur, tot) => setProgressText(`Zipping VIP Guest card ${cur} / ${tot}...`)
                  );
                  onNotify('success', `Downloaded VIP Guest ZIP (${guestCards.length} cards).`);
                })
              }
              className="py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <FileArchive className="w-3.5 h-3.5" /> ZIP
            </button>
          </div>
        </div>

        {/* 5. Teacher ID Cards & Passes */}
        <div className={cardClasses}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                <CreditCard className="w-5 h-5" />
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-black tabular-nums">
                {teacherRows.length} cards
              </span>
            </div>
            <h4 className="font-black text-sm text-slate-900">Teacher ID Cards & Passes</h4>
            <p className="text-xs text-slate-500">Luxury gold Teacher passes (`TCH-2027-XXXX`) with front & back duplex A4 layout.</p>
            {teacherError && (
              <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 shrink-0" /> {teacherError}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={teacherRows.length === 0 || busyKey !== null}
              onClick={() =>
                runBusy('teacher-pdf', async () => {
                  await downloadCombinedTeacherA4Pdf(teacherRows, teacherTemplates, {
                    includeBack: true,
                    showCutGuides: true,
                    onProgress: (cur, tot) => setProgressText(`Generating Teacher A4 PDF ${cur} / ${tot}...`),
                  });
                  onNotify('success', `Downloaded Teacher A4 PDF (${teacherRows.length} cards).`);
                })
              }
              className="py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> A4 PDF
            </button>
            <button
              type="button"
              disabled={teacherRows.length === 0 || busyKey !== null}
              onClick={() =>
                runBusy('teacher-zip', async () => {
                  await downloadTeacherCardsZip(teacherRows, teacherTemplates, 'png', true, (cur, tot) =>
                    setProgressText(`Zipping Teacher card ${cur} / ${tot}...`)
                  );
                  onNotify('success', `Downloaded Teacher ZIP (${teacherRows.length} cards).`);
                })
              }
              className="py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <FileArchive className="w-3.5 h-3.5" /> ZIP
            </button>
          </div>
        </div>

        {/* 6. Staff Pass Cards */}
        <div className={cardClasses}>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-800 flex items-center justify-center">
                <Shield className="w-5 h-5" />
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-teal-800 text-[11px] font-black tabular-nums">
                {staffCards.length} cards
              </span>
            </div>
            <h4 className="font-black text-sm text-slate-900">Staff Pass Cards</h4>
            <p className="text-xs text-slate-500">Event staff, security, volunteer & catering cards (`STF-XXXX`) with meal flags.</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={staffCards.length === 0 || busyKey !== null}
              onClick={() =>
                runBusy('staff-pdf', async () => {
                  setProgressText(`Generating A4 PDF for ${staffCards.length} Staff cards...`);
                  await downloadStaffBatchPdf(staffCards, 'PLSCF_2027_Staff_Passes');
                  onNotify('success', `Downloaded Staff A4 PDF (${staffCards.length} cards).`);
                })
              }
              className="py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" /> A4 PDF
            </button>
            <button
              type="button"
              disabled={staffCards.length === 0 || busyKey !== null}
              onClick={() =>
                runBusy('staff-zip', async () => {
                  await downloadStaffBatchZip(staffCards, 'PLSCF_2027_Staff_Passes', (cur, tot) =>
                    setProgressText(`Zipping Staff card ${cur} / ${tot}...`)
                  );
                  onNotify('success', `Downloaded Staff ZIP (${staffCards.length} cards).`);
                })
              }
              className="py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <FileArchive className="w-3.5 h-3.5" /> ZIP
            </button>
          </div>
        </div>

        {/* 7. Donation Thank You Cards */}
        <div className={`${cardClasses} md:col-span-2 xl:col-span-3`}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-pink-100 text-pink-700 flex items-center justify-center shrink-0">
                <Heart className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-black text-sm text-slate-900">Donation Thank You Cards</h4>
                  <span className="px-2.5 py-0.5 rounded-full bg-pink-50 border border-pink-200 text-pink-800 text-[11px] font-black tabular-nums">
                    {donations.length} donors
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Official commemorative patron & donor appreciation cards (`Thank_You_Card_Reunion.svg`). Download all as PDF ZIP, PNG ZIP, or SVG ZIP.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                disabled={donations.length === 0 || busyKey !== null}
                onClick={() => runBusy('ty-pdf', handleDownloadThankYouPdf)}
                className="px-4 py-2 rounded-xl bg-pink-600 hover:bg-pink-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> PDF {donations.length > 1 ? 'ZIP' : ''}
              </button>
              <button
                type="button"
                disabled={donations.length === 0 || busyKey !== null}
                onClick={() => runBusy('ty-png', () => handleDownloadThankYouZip('png'))}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileArchive className="w-3.5 h-3.5" /> PNG ZIP
              </button>
              <button
                type="button"
                disabled={donations.length === 0 || busyKey !== null}
                onClick={() => runBusy('ty-svg', () => handleDownloadThankYouZip('svg'))}
                className="px-4 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileArchive className="w-3.5 h-3.5" /> SVG ZIP
              </button>
              {donations[0] && (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={() =>
                    runBusy('ty-sample', async () => {
                      await downloadThankYouCardPng(donations[0]);
                      downloadThankYouCardSvg(donations[0]);
                      onNotify('success', `Downloaded sample card for ${donations[0].donorName}.`);
                    })
                  }
                  className="px-3 py-2 rounded-xl bg-pink-50 hover:bg-pink-100 text-pink-800 border border-pink-200 text-xs font-bold cursor-pointer"
                >
                  Latest Sample
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
