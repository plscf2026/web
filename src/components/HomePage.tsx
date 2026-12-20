import { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  MapPin,
  ArrowRight,
  CheckCircle2,
  Sparkles,
  Shirt,
  Bell,
  Camera,
  Video,
  Award,
  Clock,
  Search,
  CheckCircle,
  AlertTriangle,
  QrCode,
  FileText,
  Play,
  Users,
  GraduationCap,
  User,
  Image as ImageIcon,
  Megaphone,
  BookOpen,
  PenLine,
  X,
  RefreshCw,
} from 'lucide-react';
import {
  Language,
  FeeSettings,
  GovernanceLoadStatus,
  RegistrationRecord,
  DonationRecord,
  HomePageSectionId,
  HomePageSectionSetting,
  reconcileHomePageSections,
} from '../types';
import { translations } from '../i18n/translations';
import {
  AppStore,
  normalizeRegistrationStatsFilters,
  normalizeManualRegistrationStats,
} from '../services/store';
import { SupabaseService, isDevTestBypassAllowed } from '../services/supabase';
import { ReunionStatsService, ReunionStatsSnapshot } from '../services/reunionStatsService';
import { FinancialTransparencyDashboard } from './financials/FinancialTransparencyDashboard';
import { PublicFinancialTransparencySection } from './financials/PublicFinancialTransparencySection';
import { CentralFinanceService } from '../services/centralFinanceService';
import { resolveFinancialHomepageOrder } from '../utils/centralFinanceRules';
import type { FinancePublicProjection } from '../types/centralFinance';
import { ThankYouCardModal } from './ThankYouCardModal';
import { CommitteeSection } from './committee/CommitteeSection';
import { GovernanceClosureNoticeCard } from './common/GovernanceClosureNoticeCard';
import {
  isGlobalRegistrationOpen,
  isAlumniRegistrationOpen,
  isCurrentStudentRegistrationOpen,
  isDonationOpen,
  getStructuredClosureNotice,
} from '../utils/rules';

interface HomePageProps {
  language: Language;
  feeSettings: FeeSettings;
  onNavigate: (view: string, replace?: boolean, extraParams?: Record<string, string>) => void;
  onSelectTicket?: (reg: RegistrationRecord) => void;
  governanceStatus?: GovernanceLoadStatus;
  governanceError?: string | null;
  onRetryGovernance?: () => void;
}

interface TimeLeft {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isOver: boolean;
}

export const HomePage: React.FC<HomePageProps> = ({
  language,
  feeSettings,
  onNavigate,
  onSelectTicket,
  governanceStatus = 'ready',
  governanceError = null,
  onRetryGovernance,
}) => {
  const isGovernanceReady = governanceStatus === 'ready';
  const t = translations[language];
  const notices = AppStore.getNotices();
  const homePageSections = useMemo(
    () => reconcileHomePageSections(feeSettings.homePageSections),
    [feeSettings.homePageSections]
  );

  const getHomePageSectionStyle = (sectionId: HomePageSectionId): React.CSSProperties => {
    const index = homePageSections.findIndex((section: HomePageSectionSetting) => section.id === sectionId);
    const section = homePageSections[index];
    const order = index < 0 ? homePageSections.length : index;
    if (section?.visible === false) {
      return {
        display: 'none',
        order,
      };
    }
    return {
      order,
    };
  };

  const [statsSnapshot, setStatsSnapshot] = useState<ReunionStatsSnapshot>(() =>
    ReunionStatsService.getSnapshot()
  );
  const [centralFinanceProjection, setCentralFinanceProjection] = useState<FinancePublicProjection | null>(null);

  useEffect(() => {
    let active = true;
    const loadProjection = () => {
      CentralFinanceService.getPublicTransparency({ page: 1, pageSize: 10 }).then((res) => {
        if (active && res.data) setCentralFinanceProjection(res.data);
      });
    };
    loadProjection();
    const unsubFinance = CentralFinanceService.subscribeRealtime(loadProjection);
    return () => {
      active = false;
      unsubFinance();
    };
  }, []);

  useEffect(() => {
    const unsubStats = ReunionStatsService.subscribe((snap) => {
      setStatsSnapshot(snap);
    });
    const cleanupStatsSync = ReunionStatsService.initLiveSync();
    return () => {
      unsubStats();
      cleanupStatsSync();
    };
  }, []);

  const formatStatCount = (val?: number, isManualMode = false): string => {
    if (isManualMode) {
      return typeof val === 'number' && Number.isFinite(val) ? Math.max(0, Math.floor(val)).toLocaleString() : '0';
    }
    if (!statsSnapshot.stats) {
      return statsSnapshot.status === 'error' ? '—' : '...';
    }
    if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
    return Math.max(0, Math.floor(val)).toLocaleString();
  };

  const [isVideoModalOpen, setIsVideoModalOpen] = useState(false);

  // --- 1. COUNTDOWN TIMER STATE & LOGIC ---
  const calculateTimeLeft = (): TimeLeft => {
    // If admin explicitly simulated event completion
    if (feeSettings.simulateEventCompleted) {
      return { days: 0, hours: 0, minutes: 0, seconds: 0, isOver: true };
    }

    const targetDateStr = feeSettings.eventTargetDate || '2027-01-29T09:00:00';
    const configuredTime = new Date(targetDateStr).getTime();
    const targetTime = Number.isFinite(configuredTime)
      ? configuredTime
      : new Date('2027-01-29T09:00:00').getTime();
    const now = new Date().getTime();
    const difference = targetTime - now;

    if (difference <= 0) {
      return { days: 0, hours: 0, minutes: 0, seconds: 0, isOver: true };
    }

    return {
      days: Math.floor(difference / (1000 * 60 * 60 * 24)),
      hours: Math.floor((difference / (1000 * 60 * 60)) % 24),
      minutes: Math.floor((difference / 1000 / 60) % 60),
      seconds: Math.floor((difference / 1000) % 60),
      isOver: false,
    };
  };

  const [timeLeft, setTimeLeft] = useState<TimeLeft>(calculateTimeLeft());

  useEffect(() => {
    const timer = setInterval(() => {
      setTimeLeft(calculateTimeLeft());
    }, 1000);
    return () => clearInterval(timer);
  }, [feeSettings.eventTargetDate, feeSettings.simulateEventCompleted]);

  // --- 2. CHECK REGISTRATION STATUS FORM STATE & LOGIC ---
  const [searchRegId, setSearchRegId] = useState('');
  const [searchMobile, setSearchMobile] = useState('');
  const [searchAttempted, setSearchAttempted] = useState(false);
  const [foundRegistration, setFoundRegistration] = useState<RegistrationRecord | null>(null);
  const [foundRegistrations, setFoundRegistrations] = useState<RegistrationRecord[]>([]);
  const [foundDonation, setFoundDonation] = useState<DonationRecord | null>(null);
  const [selectedCardDonation, setSelectedCardDonation] = useState<DonationRecord | null>(null);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [statusLookupError, setStatusLookupError] = useState('');

  const handleCheckStatus = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    setSearchAttempted(true);
    setFoundRegistration(null);
    setFoundRegistrations([]);
    setFoundDonation(null);
    setStatusLookupError('');

    if (!searchRegId.trim() && !searchMobile.trim()) {
      setStatusLookupError(
        language === 'bn'
          ? 'অনুগ্রহ করে নিবন্ধিত মোবাইল নম্বর অথবা রেজিস্ট্রেশন আইডি দিন।'
          : 'Please enter your Registered Mobile Number OR Registration ID.'
      );
      return;
    }

    setIsCheckingStatus(true);
    try {
      const result = await SupabaseService.lookupVerifiedTicket(
        searchRegId.trim(),
        searchMobile.trim()
      );
      if (result.type === 'donation' && result.donation) {
        setFoundDonation(result.donation);
      } else if (result.registrations && result.registrations.length > 0) {
        setFoundRegistrations(result.registrations);
        if (result.registrations.length === 1) {
          setFoundRegistration(result.registrations[0]);
        }
      } else if (result.registration) {
        setFoundRegistration(result.registration);
        setFoundRegistrations([result.registration]);
      } else if (result.donation) {
        setFoundDonation(result.donation);
      } else {
        setStatusLookupError(result.error || t.statusNotFoundDesc);
      }
    } catch (error) {
      console.error('Registration/Donation status lookup failed:', error);
      setStatusLookupError(
        language === 'bn'
          ? 'যাচাইকরণ সেবা সাময়িকভাবে অনুপলব্ধ। পরে আবার চেষ্টা করুন।'
          : 'Verification is temporarily unavailable. Please try again later.'
      );
    } finally {
      setIsCheckingStatus(false);
    }
  };

  // Registration closed notice text
  const globalClosedNotice = getStructuredClosureNotice(feeSettings, 'global', language);
  const closedNotice = globalClosedNotice.message;

  return (
    <div className="flex flex-col gap-10 sm:gap-14 pb-16 overflow-x-hidden">
      {/* RESPONSIVE HERO SECTION: Photo-first blend on Mobile/Tablet Portrait, 40/60 split on Landscape/Laptop */}
      <section
        className="relative overflow-hidden bg-[#EEF4FA] border-b border-slate-200/70 pb-10 sm:pb-12 lg:py-10 xl:py-14 lg:px-6 xl:px-8"
        style={getHomePageSectionStyle('hero')}
      >
        <div className="max-w-7xl mx-auto relative z-10 w-full flex flex-col lg:grid lg:grid-cols-[40fr_60fr] lg:items-center lg:gap-8 xl:gap-12">
          {/* Campus Photograph: Edge-to-edge top with smooth bottom fade on Mobile/Tablet Portrait; 60% right framed on Landscape/Laptop */}
          <div className="order-1 lg:order-2 w-full">
            <div className="relative w-full h-[250px] sm:h-[380px] md:h-[420px] lg:h-auto lg:aspect-[16/10] overflow-hidden lg:rounded-2xl lg:shadow-[0_20px_50px_-12px_rgba(13,37,69,0.2)] lg:border lg:border-white/80 bg-[#EEF4FA]">
              <img
                src="/assets/homepage/campus_golden_hour.jpg"
                alt={
                  language === 'bn'
                    ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর ক্যাম্পাস'
                    : 'Police Lines School and College, Faridpur Campus'
                }
                className="w-full h-full object-cover object-[55%_25%] sm:object-[50%_35%] lg:object-center select-none"
                fetchPriority="high"
                decoding="async"
              />
              {/* Smooth bottom fade into pale blue hero background on Mobile & Tablet Portrait */}
              <div
                aria-hidden="true"
                className="lg:hidden absolute inset-x-0 bottom-0 h-28 sm:h-36 bg-gradient-to-t from-[#EEF4FA] via-[#EEF4FA]/85 to-transparent pointer-events-none"
              />
            </div>
          </div>

          {/* Editorial Copy & CTAs: Positioned in the light fade on Mobile/Tablet Portrait; 40% left column on Landscape/Laptop */}
          <div className="order-2 lg:order-1 -mt-10 sm:-mt-12 lg:mt-0 px-4 sm:px-8 lg:px-0 relative z-20 space-y-4 sm:space-y-5 lg:space-y-4 xl:space-y-5 text-left">
            {/* Eyebrow with Muted Gold Accent Rule */}
            <div className="flex items-center gap-3.5">
              <span className="text-[11px] sm:text-xs font-bold tracking-[0.2em] uppercase text-[#0D2545]">
                {language === 'bn' ? '৬৫ বছর • ১৯৬২–২০২৭' : '65 YEARS • 1962–2027'}
              </span>
              <span className="h-[1.5px] w-12 sm:w-16 bg-[#A6824B] rounded-full shrink-0" />
            </div>

            {/* Display Serif Headline (Separate Lines) */}
            <div className="space-y-2 sm:space-y-2.5">
              <h1 className="font-serif text-[2.45rem] sm:text-[3.35rem] lg:text-[2.85rem] xl:text-[3.75rem] font-bold text-[#0D2545] tracking-tight leading-[1.03]">
                {language === 'bn' ? (
                  <>
                    <span className="block">গ্র্যান্ড রিইউনিয়ন</span>
                    <span className="block mt-1">২০২৭</span>
                  </>
                ) : (
                  <>
                    <span className="block">Grand Reunion</span>
                    <span className="block mt-0.5">2027</span>
                  </>
                )}
              </h1>
              <p className="text-[15px] sm:text-xl lg:text-lg xl:text-xl text-[#1E3A5F] font-medium tracking-tight">
                {language === 'bn'
                  ? 'আসুন আমরা সবাই মিলে শৈশবের স্মৃতি রোমন্থন করি, আমাদের বন্ধনকে উদযাপন করি এবং নতুন সম্পর্কের মেলবন্ধন গড়ি!'
                  : "Let's come together to relive our memories, celebrate our bond and build new connections!"}
              </p>
            </div>

            {/* Subtle Divider & Event Metadata */}
            <div className="border-t border-slate-300/80 pt-3.5 sm:pt-4 space-y-2 sm:space-y-2.5 text-[13.5px] sm:text-base lg:text-sm xl:text-base font-medium text-[#1E3A5F]">
              <div className="flex items-center gap-2.5 sm:gap-3">
                <Calendar className="w-4 h-4 sm:w-5 sm:h-5 text-[#0D2545]/75 shrink-0" />
                <span>
                  {language === 'bn' ? '২৮–২৯ জানুয়ারি, ২০২৭' : 'January 28–29, 2027'}
                </span>
              </div>
              <div className="flex items-center gap-2.5 sm:gap-3">
                <MapPin className="w-4 h-4 sm:w-5 sm:h-5 text-[#0D2545]/75 shrink-0" />
                <span>
                  {language === 'bn'
                    ? 'স্কুল ক্যাম্পাস, বড় মাঠ, ফরিদপুর'
                    : 'School Campus, Large Field, Faridpur'}
                </span>
              </div>
            </div>

            {/* Registration Closed Banner if applicable */}
            {isGovernanceReady && !isGlobalRegistrationOpen(feeSettings) && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm shadow-2xs">
                <div className="flex items-center gap-2 font-bold mb-1 text-amber-800">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{globalClosedNotice.title}</span>
                </div>
                <p>{closedNotice}</p>
              </div>
            )}

            {/* Action Buttons: Register Now wider than Donate; stack only below 340px */}
            <div className="flex flex-col min-[340px]:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 pt-1">
              {isGovernanceReady && isGlobalRegistrationOpen(feeSettings) && (
                <button
                  onClick={() => onNavigate('register')}
                  className="flex-[1.55] lg:flex-none min-h-[48px] px-4 sm:px-7 py-3 rounded-xl bg-[#0D2545] hover:bg-[#163661] text-white font-bold text-sm sm:text-base shadow-md hover:shadow-lg transition-all active:scale-[0.99] cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap group"
                >
                  <span>{language === 'bn' ? 'নিবন্ধন করুন' : 'Register Now'}</span>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform shrink-0" />
                </button>
              )}

              {isGovernanceReady && (
                <button
                  onClick={() => onNavigate('donate')}
                  className="flex-1 lg:flex-none min-h-[48px] px-4 sm:px-7 py-3 rounded-xl bg-white/75 hover:bg-white text-[#0D2545] border-[1.5px] border-[#0D2545]/75 font-bold text-sm sm:text-base shadow-2xs hover:shadow-sm transition-all active:scale-[0.99] cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <span>{language === 'bn' ? 'অনুদান দিন' : 'Donate'}</span>
                  {!isDonationOpen(feeSettings) && (
                    <span className="ml-1 px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-black uppercase">
                      {language === 'bn' ? 'বন্ধ' : 'Closed'}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* FLOATING STATS BAR */}
      {(() => {
        // Wait for authoritative governance settings before rendering to prevent initial 20 <-> 83 or layout flicker
        if (!isGovernanceReady) {
          return null;
        }
        if (feeSettings.registrationStatsVisible === false) {
          return null;
        }
        const isManualMode = feeSettings.registrationStatsMode === 'manual';
        const statsFilters = normalizeRegistrationStatsFilters(feeSettings.registrationStatsFilters);
        const manualValues = normalizeManualRegistrationStats(feeSettings.manualRegistrationStats);
        const autoStats = statsSnapshot.stats;

        // In Automatic Mode, do not render incomplete/placeholder statistics while initial DB stats load
        if (!isManualMode && !autoStats) {
          return null;
        }

        const allStatCards = [
          {
            key: 'totalRegistered' as const,
            enabled: statsFilters.totalRegistered,
            testId: 'stat-total-registered',
            value: isManualMode ? manualValues.totalRegistered : autoStats?.totalRegistered,
            label: language === 'bn' ? 'মোট নিবন্ধিত' : 'Total Registered',
            iconBg: 'bg-sky-100/80 border-sky-200/60',
            icon: <Users className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />,
            showPulse: true,
          },
          {
            key: 'paidParticipants' as const,
            enabled: statsFilters.paidParticipants,
            testId: 'stat-paid-participants',
            value: isManualMode
              ? manualValues.paidParticipants
              : autoStats
                ? (autoStats.paidParticipants ?? autoStats.totalRegistered)
                : undefined,
            label: language === 'bn' ? 'পরিশোধিত অংশগ্রহণকারী' : 'Paid Participants',
            iconBg: 'bg-emerald-100/80 border-emerald-200/60',
            icon: <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-600" />,
            showPulse: false,
          },
          {
            key: 'totalStudents' as const,
            enabled: statsFilters.totalStudents,
            testId: 'stat-total-students',
            value: isManualMode ? manualValues.totalStudents : autoStats?.totalStudents,
            label: language === 'bn' ? 'মোট শিক্ষার্থী' : 'Total Students',
            iconBg: 'bg-sky-100/80 border-sky-200/60',
            icon: <Users className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />,
            showPulse: false,
          },
          {
            key: 'formerStudents' as const,
            enabled: statsFilters.formerStudents,
            testId: 'stat-former-students',
            value: isManualMode ? manualValues.formerStudents : autoStats?.formerStudents,
            label: language === 'bn' ? 'প্রাক্তন শিক্ষার্থী' : 'Former Students',
            iconBg: 'bg-sky-100/80 border-sky-200/60',
            icon: <GraduationCap className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />,
            showPulse: false,
          },
          {
            key: 'currentStudents' as const,
            enabled: statsFilters.currentStudents,
            testId: 'stat-current-students',
            value: isManualMode ? manualValues.currentStudents : autoStats?.currentStudents,
            label: language === 'bn' ? 'বর্তমান শিক্ষার্থী' : 'Current Students',
            iconBg: 'bg-sky-100/80 border-sky-200/60',
            icon: <User className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />,
            showPulse: false,
          },
          {
            key: 'guardians' as const,
            enabled: statsFilters.guardians,
            testId: 'stat-guardians',
            value: isManualMode ? manualValues.guardians : autoStats?.guardians,
            label: language === 'bn' ? 'অভিভাবক' : 'Guardians',
            iconBg: 'bg-amber-100/80 border-amber-200/60',
            icon: <Users className="w-4 h-4 sm:w-5 sm:h-5 text-amber-700" />,
            showPulse: false,
          },
          {
            key: 'batchesRepresented' as const,
            enabled: statsFilters.batchesRepresented,
            testId: 'stat-batches-represented',
            value: isManualMode ? manualValues.batchesRepresented : autoStats?.batchesRepresented,
            label: language === 'bn' ? 'ব্যাচ প্রতিনিধিত্বকারী' : 'Batches Represented',
            iconBg: 'bg-sky-100/80 border-sky-200/60',
            icon: <Users className="w-4 h-4 sm:w-5 sm:h-5 text-[#0284C7]" />,
            showPulse: false,
          },
        ];

        const visibleCards = allStatCards.filter((card) => card.enabled);
        if (visibleCards.length === 0) {
          return null;
        }

        const lgGridColsClass: Record<number, string> = {
          1: 'lg:grid-cols-1',
          2: 'lg:grid-cols-2',
          3: 'lg:grid-cols-3',
          4: 'lg:grid-cols-4',
          5: 'lg:grid-cols-5',
          6: 'lg:grid-cols-6',
          7: 'lg:grid-cols-7',
        };

        return (
          <div className="-mt-4 sm:-mt-8 relative z-25 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full">
            <div
              className={`bg-white/95 backdrop-blur-xl rounded-2xl sm:rounded-3xl shadow-[0_12px_40px_-10px_rgba(13,37,69,0.12)] border border-slate-200/80 px-4 py-4 sm:px-6 sm:py-5 grid grid-cols-2 md:grid-cols-3 ${lgGridColsClass[visibleCards.length] || 'lg:grid-cols-6'} gap-2.5 sm:gap-3 lg:divide-x divide-slate-200/80 text-center`}
            >
              {visibleCards.map((card) => (
                <div
                  key={card.key}
                  className="flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-2.5 p-3 sm:p-2 min-h-[82px] sm:min-h-[68px] rounded-2xl sm:rounded-none bg-[#F8FBFE] sm:bg-transparent border border-[#E2EEF8] sm:border-0 min-w-0 transition-transform hover:scale-[1.02]"
                >
                  <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-2xl ${card.iconBg} border flex items-center justify-center shrink-0 shadow-2xs`}>
                    {card.icon}
                  </div>
                  <div className="text-center sm:text-left min-w-0">
                    <div
                      data-testid={card.testId}
                      className={`text-xl sm:text-2xl font-black text-[#0F172A] leading-tight tabular-nums ${card.showPulse ? 'flex items-center justify-center sm:justify-start gap-1' : ''}`}
                    >
                      {card.showPulse && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shrink-0 inline-block" />
                      )}
                      <span>{formatStatCount(card.value, isManualMode)}</span>
                    </div>
                    <div className="text-[11px] sm:text-xs text-slate-600 font-bold leading-snug">
                      {card.label}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {/* THREE MAIN FEATURE CARDS */}
      <section
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full -mt-6"
        style={getHomePageSectionStyle('featureCards')}
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Card 1: Latest Notices */}
          <div className="bg-white rounded-3xl shadow-sm hover:shadow-xl border border-[#E2EEF8] overflow-hidden flex flex-col transition-all duration-300 group hover:-translate-y-1">
            <div className="bg-gradient-to-r from-slate-950 via-[#0F172A] to-slate-950 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
                <Megaphone className="w-4 h-4 text-[#38BDF8]" />
                <span>{language === 'bn' ? 'সর্বশেষ নোটিশ' : 'Latest Notices'}</span>
              </div>
              <button
                onClick={() => onNavigate('notices')}
                className="text-xs text-[#38BDF8] hover:text-white font-medium flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>{language === 'bn' ? 'সবগুলো দেখুন' : 'View All'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-4 space-y-3 flex-1 flex flex-col justify-around">
              {notices.slice(0, 3).map((notice) => {
                const parsedDate = notice.date ? new Date(notice.date) : null;
                const monthLabel =
                  parsedDate && !Number.isNaN(parsedDate.getTime())
                    ? parsedDate.toLocaleDateString('en-US', { month: 'short' })
                    : 'Info';
                const dayLabel =
                  parsedDate && !Number.isNaN(parsedDate.getTime())
                    ? String(parsedDate.getDate()).padStart(2, '0')
                    : '★';
                return (
                  <div
                    key={notice.id}
                    onClick={() => onNavigate('notices')}
                    className="flex items-start gap-3 p-2.5 rounded-2xl hover:bg-[#E2EEF8]/60 transition-colors cursor-pointer group"
                  >
                    <div className="bg-[#E2EEF8] text-[#0284C7] font-bold text-[10px] sm:text-xs px-2.5 py-1.5 rounded-xl text-center shrink-0 leading-tight min-w-[42px] border border-sky-200/50">
                      <div>{monthLabel}</div>
                      <div className="text-sm">{dayLabel}</div>
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-xs sm:text-sm text-[#0F172A] group-hover:text-[#0284C7] transition-colors truncate">
                        {language === 'bn' ? notice.titleBn : notice.titleEn}
                      </div>
                      <div className="text-[11px] sm:text-xs text-slate-500 truncate">
                        {language === 'bn' ? notice.contentBn : notice.contentEn}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Card 2: Our Memories */}
          <div className="bg-white rounded-3xl shadow-sm hover:shadow-xl border border-[#E2EEF8] overflow-hidden flex flex-col transition-all duration-300 group hover:-translate-y-1">
            <div className="bg-gradient-to-r from-slate-950 via-[#0F172A] to-slate-950 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
                <ImageIcon className="w-4 h-4 text-[#38BDF8]" />
                <span>{language === 'bn' ? 'আমাদের স্মৃতিমালা' : 'Our Memories'}</span>
              </div>
              <button
                onClick={() => onNavigate('gallery')}
                className="text-xs text-[#38BDF8] hover:text-white font-medium flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>{language === 'bn' ? 'গ্যালারি দেখুন' : 'View Gallery'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-4 flex-1 flex items-center justify-between gap-2.5">
              <div
                onClick={() => onNavigate('gallery')}
                className="relative flex-1 aspect-square rounded-2xl overflow-hidden border border-[#E2EEF8] hover:shadow-md transition-all cursor-pointer group"
              >
                <img
                  src="/assets/homepage/memory_1.jpg"
                  alt="School Campus Memory"
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/assets/homepage/campus_hero.jpg';
                  }}
                />
              </div>
              <div
                onClick={() => onNavigate('gallery')}
                className="relative flex-1 aspect-square rounded-2xl overflow-hidden border border-[#E2EEF8] hover:shadow-md transition-all cursor-pointer group"
              >
                <img
                  src="/assets/homepage/memory_2.jpg"
                  alt="Students Group Memory"
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/assets/homepage/campus_hero.jpg';
                  }}
                />
              </div>
              <div
                onClick={() => onNavigate('gallery')}
                className="relative flex-1 aspect-square rounded-2xl overflow-hidden border border-[#E2EEF8] hover:shadow-md transition-all cursor-pointer group"
              >
                <img
                  src="/assets/homepage/memory_3.jpg"
                  alt="School Assembly Memory"
                  className="w-full h-full object-cover group-hover:scale-110 transition-transform duration-500"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/assets/homepage/campus_hero.jpg';
                  }}
                />
              </div>
            </div>
          </div>

          {/* Card 3: Our Videos */}
          <div className="bg-white rounded-3xl shadow-sm hover:shadow-xl border border-[#E2EEF8] overflow-hidden flex flex-col transition-all duration-300 group hover:-translate-y-1">
            <div className="bg-gradient-to-r from-slate-950 via-[#0F172A] to-slate-950 text-white px-5 py-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-sm sm:text-base">
                <Play className="w-4 h-4 text-[#38BDF8]" />
                <span>{language === 'bn' ? 'আমাদের ভিডিও' : 'Our Videos'}</span>
              </div>
              <button
                onClick={() => setIsVideoModalOpen(true)}
                className="text-xs text-[#38BDF8] hover:text-white font-medium flex items-center gap-1 transition-colors cursor-pointer"
              >
                <span>{language === 'bn' ? 'সবগুলো দেখুন' : 'View All'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="p-4 flex-1 flex items-center justify-center">
              <div
                onClick={() => setIsVideoModalOpen(true)}
                className="relative w-full rounded-2xl overflow-hidden shadow-xs cursor-pointer group border border-[#E2EEF8]"
              >
                <img
                  src="/assets/homepage/video_thumb.jpg"
                  alt="Reunion Promo Video"
                  className="w-full h-36 sm:h-40 object-cover group-hover:scale-105 transition-transform duration-500"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/assets/homepage/campus_hero.jpg';
                  }}
                />
                {/* Perfectly Centered Play Button */}
                <div className="absolute inset-0 bg-black/35 group-hover:bg-black/25 flex items-center justify-center transition-colors">
                  <div className="w-14 h-14 rounded-full bg-white/95 text-[#0284C7] shadow-2xl flex items-center justify-center transition-all group-hover:scale-110">
                    <Play className="w-7 h-7 fill-current translate-x-0.5" />
                  </div>
                </div>
                {/* Video Info Bottom Overlay */}
                <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-2.5 flex items-center justify-between text-white text-xs">
                  <span className="font-semibold truncate drop-shadow-xs">PLS Reunion 2027 – Official Promo</span>
                  <span className="bg-[#0F172A]/80 px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 ml-2">1:57</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SOUVENIR SHOWCASE BANNER */}
      <section
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full"
        style={getHomePageSectionStyle('pillarsRibbon')}
        data-testid="home-souvenir-banner"
      >
        <div
          className="relative overflow-hidden rounded-3xl sm:rounded-[28px] text-white shadow-[0_20px_50px_-14px_rgba(2,42,110,0.45)] border border-[#38BDF8]/30"
          style={{
            background: 'linear-gradient(105deg, #021f4e 0%, #053b8b 38%, #0952b3 72%, #074396 100%)',
          }}
        >
          {/* Ambient radial highlight behind left emblem */}
          <div
            className="pointer-events-none absolute -top-20 -left-16 w-72 h-72 rounded-full opacity-45"
            style={{
              background: 'radial-gradient(circle, rgba(56,189,248,0.42) 0%, rgba(14,165,233,0.12) 48%, transparent 72%)',
            }}
          />

          {/* Mobile/Small Tablet Top Campus Strip */}
          <div
            className="relative h-44 sm:h-52 w-full md:hidden overflow-hidden pointer-events-none select-none"
            style={{
              WebkitMaskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 55%, rgba(0,0,0,0.28) 84%, transparent 100%)',
              maskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 55%, rgba(0,0,0,0.28) 84%, transparent 100%)',
            }}
          >
            <img
              src="/assets/homepage/souvenir_campus.jpg"
              alt={language === 'bn' ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ ক্যাম্পাস' : 'Police Lines School & College Campus'}
              className="w-full h-full object-cover object-[64%_54%]"
              loading="lazy"
              decoding="async"
            />
          </div>

          {/* Desktop/Tablet Right Campus Photography with Seamless Alpha-Mask Blend */}
          <div
            className="hidden md:block absolute inset-y-0 right-0 w-[52%] lg:w-[47%] xl:w-[45%] pointer-events-none select-none overflow-hidden"
            style={{
              WebkitMaskImage: 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.28) 18%, rgba(0,0,0,0.82) 38%, rgba(0,0,0,1) 56%, rgba(0,0,0,1) 100%)',
              maskImage: 'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.28) 18%, rgba(0,0,0,0.82) 38%, rgba(0,0,0,1) 56%, rgba(0,0,0,1) 100%)',
            }}
          >
            <img
              src="/assets/homepage/souvenir_campus.jpg"
              alt={language === 'bn' ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ ক্যাম্পাস' : 'Police Lines School & College Campus'}
              className="w-full h-full object-cover object-[64%_55%]"
              loading="lazy"
              decoding="async"
            />
            <div
              className="absolute inset-0"
              style={{
                background: 'linear-gradient(180deg, rgba(2,31,78,0.14) 0%, transparent 24%, transparent 78%, rgba(2,31,78,0.24) 100%)',
              }}
            />
          </div>

          {/* Decorative Bottom-Left & Bottom-Right Golden Swooshes */}
          <svg
            aria-hidden="true"
            viewBox="0 0 260 110"
            className="pointer-events-none absolute bottom-0 left-0 w-36 sm:w-44 md:w-52 h-auto opacity-95"
            preserveAspectRatio="none"
          >
            <path d="M0,18 C36,68 95,94 210,110 L0,110 Z" fill="#032660" opacity="0.65" />
            <path d="M0,36 C32,76 82,98 165,110 L0,110 Z" fill="url(#souvenirGoldLeft)" />
            <defs>
              <linearGradient id="souvenirGoldLeft" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#fde047" />
                <stop offset="55%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#d97706" />
              </linearGradient>
            </defs>
          </svg>
          <svg
            aria-hidden="true"
            viewBox="0 0 240 100"
            className="pointer-events-none absolute bottom-0 right-0 w-36 sm:w-44 md:w-48 h-auto z-10 opacity-95"
            preserveAspectRatio="none"
          >
            <path d="M240,20 C196,62 128,84 40,100 L240,100 Z" fill="#04337a" opacity="0.72" />
            <path d="M240,34 C198,70 142,88 76,100 L240,100 Z" fill="url(#souvenirGoldRight)" />
            <defs>
              <linearGradient id="souvenirGoldRight" x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#fde047" />
                <stop offset="55%" stopColor="#f59e0b" />
                <stop offset="100%" stopColor="#d97706" />
              </linearGradient>
            </defs>
          </svg>

          {/* Foreground Interactive Content */}
          <div className="relative z-20 px-5 pb-6 pt-3 sm:px-8 sm:py-7 md:px-10 md:py-7 lg:px-12 flex flex-col md:flex-row items-center gap-5 md:gap-7 lg:gap-9 md:max-w-[74%] lg:max-w-[68%]">
            {/* Left Emblem + Title */}
            <div className="flex flex-col items-center text-center shrink-0">
              {/* Open Book & Golden Feather SVG */}
              <svg
                aria-hidden="true"
                viewBox="0 0 96 70"
                className="w-16 h-12 sm:w-20 sm:h-14 drop-shadow-[0_6px_14px_rgba(0,0,0,0.35)]"
                fill="none"
              >
                {/* Open book base shadow & cover */}
                <path
                  d="M12 52C24 47 36 48 48 56C60 48 72 47 84 52L87 56C74 51 61 52 48 60C35 52 22 51 9 56L12 52Z"
                  fill="#07224f"
                  stroke="#fbbf24"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
                {/* Left page stack */}
                <path
                  d="M15 26C27 23 38 27 47 35V53C37 46 26 44 13 48L15 26Z"
                  fill="#f8fafc"
                  stroke="#1e3a8a"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                {/* Right page stack */}
                <path
                  d="M81 26C69 23 58 27 49 35V53C59 46 70 44 83 48L81 26Z"
                  fill="#e2e8f0"
                  stroke="#1e3a8a"
                  strokeWidth="1.4"
                  strokeLinejoin="round"
                />
                {/* Subtle page lines */}
                <path d="M21 34C29 32 36 34 42 39" stroke="#64748b" strokeWidth="1.3" strokeLinecap="round" />
                <path d="M20 40C28 38 35 40 42 44" stroke="#64748b" strokeWidth="1.3" strokeLinecap="round" />
                <path d="M75 34C67 32 60 34 54 39" stroke="#64748b" strokeWidth="1.3" strokeLinecap="round" />
                <path d="M76 40C68 38 61 40 54 44" stroke="#64748b" strokeWidth="1.3" strokeLinecap="round" />
                {/* Golden Feather / Quill */}
                <path
                  d="M72 6C59 9 50 18 46 31C44 37 43 43 42 48C48 42 54 35 59 29C66 21 71 14 72 6Z"
                  fill="url(#quillGrad)"
                  stroke="#fef08a"
                  strokeWidth="1.1"
                  strokeLinejoin="round"
                />
                <path d="M40 51C47 38 56 23 70 9" stroke="#92400e" strokeWidth="1.4" strokeLinecap="round" />
                <defs>
                  <linearGradient id="quillGrad" x1="42" y1="48" x2="72" y2="6" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#d97706" />
                    <stop offset="50%" stopColor="#fbbf24" />
                    <stop offset="100%" stopColor="#fef08a" />
                  </linearGradient>
                </defs>
              </svg>

              <h2 className="mt-1 text-2xl sm:text-[28px] font-black tracking-tight text-white leading-none drop-shadow-xs">
                {language === 'bn' ? 'স্মরণিকা' : 'SOUVENIR'}
              </h2>

              {/* Curved Gold Swoosh Underline */}
              <svg
                aria-hidden="true"
                viewBox="0 0 110 12"
                className="w-24 sm:w-28 h-2.5 mt-1"
                fill="none"
              >
                <path
                  d="M6 9C34 2 74 2 104 6"
                  stroke="#fbbf24"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
                <path d="M97 2.5L106 6.2L96 8.8" fill="#fbbf24" />
              </svg>
            </div>

            {/* Divider (Vertical on Desktop, Subtle Horizontal on Mobile) */}
            <div className="w-24 h-px md:w-px md:h-24 shrink-0 bg-gradient-to-r md:bg-gradient-to-b from-transparent via-[#fbbf24]/85 to-transparent" />

            {/* Center Editorial Messaging + Dual CTAs */}
            <div className="flex-1 text-center md:text-left space-y-2.5">
              <h3 className="text-lg sm:text-xl lg:text-[22px] font-extrabold text-white leading-snug tracking-tight drop-shadow-xs">
                {language === 'bn'
                  ? 'অতীতের স্মৃতি ফিরে দেখুন—পড়ুন আমাদের স্মরণিকা।'
                  : 'Relive Past School Memories—Read Our Souvenir.'}
              </h3>
              <p className="text-xs sm:text-sm lg:text-[15px] font-medium text-sky-100/95 leading-relaxed">
                {language === 'bn' ? (
                  <>
                    আপনার স্মৃতি, অভিজ্ঞতা ও লেখা দিয়ে সমৃদ্ধ করুন{' '}
                    <span className="font-extrabold text-[#fbbf24]">৬৫ বছরের ইতিহাস।</span>
                  </>
                ) : (
                  <>
                    Enrich our{' '}
                    <span className="font-extrabold text-[#fbbf24]">65-Year Legacy</span>{' '}
                    with your memories, experiences, and writings.
                  </>
                )}
              </p>

              {/* CTA Buttons */}
              <div className="flex flex-wrap items-center justify-center md:justify-start gap-3 pt-1.5">
                <button
                  type="button"
                  onClick={() => onNavigate('souvenir', false, { tab: 'write-your-memories' })}
                  className="px-6 py-2.5 sm:px-7 sm:py-3 rounded-full bg-gradient-to-r from-[#0ea5e9] to-[#0284c7] hover:from-[#38bdf8] hover:to-[#0ea5e9] text-white font-extrabold text-xs sm:text-sm shadow-[0_0_24px_rgba(14,165,233,0.55)] ring-1 ring-sky-300/60 transition-all transform hover:scale-[1.03] active:scale-100 cursor-pointer inline-flex items-center gap-2 shrink-0 whitespace-nowrap"
                >
                  <PenLine className="w-4 h-4 text-white" />
                  <span>{language === 'bn' ? 'লেখা জমা দিন' : 'Submit Writing'}</span>
                  <ArrowRight className="w-4 h-4 text-white" />
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate('souvenir')}
                  className="px-6 py-2.5 sm:px-7 sm:py-3 rounded-full bg-[#03265a]/75 hover:bg-[#05357b]/90 backdrop-blur-xs text-white border-[1.5px] border-white/85 hover:border-white font-bold text-xs sm:text-sm shadow-md transition-all transform hover:scale-[1.03] active:scale-100 cursor-pointer inline-flex items-center gap-2 shrink-0 whitespace-nowrap"
                >
                  <BookOpen className="w-4 h-4 text-white" />
                  <span>{language === 'bn' ? 'বই খুলুন' : 'Open Book'}</span>
                  <ArrowRight className="w-4 h-4 text-white" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Video Modal Preview */}
      {isVideoModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="video-modal-title"
        >
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-3xl w-full overflow-hidden shadow-2xl relative text-white">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <h2 id="video-modal-title" className="font-bold text-sm sm:text-base flex items-center gap-2">
                <Play className="w-4 h-4 text-[#fbb03b]" />
                <span>PLS Reunion 2027 – Official Promo</span>
              </h2>
              <button
                onClick={() => setIsVideoModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors cursor-pointer"
                aria-label="Close video modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-6 flex flex-col items-center justify-center">
              <div className="w-full aspect-video rounded-2xl overflow-hidden bg-black flex items-center justify-center relative">
                <img
                  src="/assets/homepage/video_thumb.jpg"
                  alt="Video Preview"
                  className="w-full h-full object-cover opacity-60"
                
            loading="lazy"
            decoding="async"/>
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                  <div className="w-16 h-16 rounded-full bg-[#fbb03b] text-slate-950 flex items-center justify-center pl-1 shadow-xl">
                    <Play className="w-8 h-8 fill-current" />
                  </div>
                  <span className="text-xs sm:text-sm font-semibold text-slate-200">
                    {language === 'bn' ? 'অফিসিয়াল প্রোমো ভিডিও শীঘ্রই আসছে!' : 'Official Promo Video coming soon!'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2 & 3: COUNTDOWN TIMER / POST-EVENT CELEBRATION */}
      <section
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full mt-6 relative z-20"
        style={getHomePageSectionStyle('countdown')}
      >
        {timeLeft.isOver ? (
          /* AFTER THE EVENT STATE */
          <div className="max-w-4xl mx-auto bg-gradient-to-b from-slate-950 via-[#0F172A] to-slate-950 rounded-3xl p-8 border border-[#0284C7]/40 shadow-2xl text-white text-center space-y-6">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#0284C7]/20 border border-[#38BDF8]/40 text-[#38BDF8] text-xs font-bold uppercase tracking-wider">
              <Sparkles className="w-4 h-4 text-[#38BDF8]" />
              <span>{language === 'bn' ? 'ঐতিহাসিক মুহূর্ত উদযাপিত' : 'Historic Milestone Celebrated'}</span>
            </div>

            <div className="space-y-2 max-w-2xl mx-auto">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-black text-white">
                {t.eventCompletedHeading}
              </h2>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                {t.eventCompletedSubtitle}
              </p>
            </div>

            {/* Post-event action buttons */}
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                onClick={() => onNavigate('gallery')}
                className="px-6 py-3 rounded-full bg-[#0284C7] hover:bg-[#0EA5E9] text-white font-extrabold text-xs sm:text-sm shadow-md transition-all cursor-pointer flex items-center gap-2"
              >
                <Camera className="w-4 h-4" />
                <span>{t.btnViewEventPhotos}</span>
              </button>

              <button
                onClick={() => onNavigate('gallery')}
                className="px-6 py-3 rounded-full bg-[#0F172A] hover:bg-slate-800 text-white border border-slate-700 font-bold text-xs sm:text-sm shadow-md transition-all cursor-pointer flex items-center gap-2"
              >
                <Video className="w-4 h-4" />
                <span>{t.btnWatchVideos}</span>
              </button>

              <button
                onClick={() => onNavigate('notices')}
                className="px-6 py-3 rounded-full bg-[#E2EEF8] hover:bg-white text-[#0F172A] border border-[#0284C7]/30 font-semibold text-xs sm:text-sm transition-all cursor-pointer flex items-center gap-2"
              >
                <FileText className="w-4 h-4 text-[#0284C7]" />
                <span>{t.btnReadSouvenir}</span>
              </button>
            </div>
          </div>
        ) : (
          /* ACTIVE LIVE COUNTDOWN TIMER */
          <div className="max-w-4xl mx-auto bg-white rounded-3xl p-6 sm:p-8 border border-[#E2EEF8] shadow-xl space-y-5 sm:space-y-6">
            <div className="text-center space-y-1.5">
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#E2EEF8] text-xs font-bold text-[#0284C7] uppercase tracking-wider border border-[#0284C7]/20">
                <Clock className="w-4 h-4 text-[#0284C7]" />
                <span>{t.countdownHeading}</span>
              </div>
              <p className="text-xs sm:text-sm text-slate-500 font-medium">{t.countdownSubtitle}</p>
            </div>

            {/* Countdown Solid Cards */}
            <div className="grid grid-cols-4 gap-2 sm:gap-4 max-w-2xl mx-auto text-center">
              {/* Days */}
              <div className="bg-gradient-to-b from-slate-950 to-[#0F172A] text-white rounded-2xl px-2 py-3.5 sm:p-5 shadow-md border border-[#0284C7]/30 min-w-0 transition-transform hover:scale-105">
                <span className="text-2xl sm:text-4xl md:text-5xl font-black text-[#38BDF8] block tabular-nums tracking-tight">
                  {String(timeLeft.days).padStart(2, '0')}
                </span>
                <span className="countdown-unit-label font-bold text-[#E2EEF8] uppercase sm:tracking-wider mt-1.5 block truncate">
                  {t.daysLabel}
                </span>
              </div>

              {/* Hours */}
              <div className="bg-gradient-to-b from-slate-950 to-[#0F172A] text-white rounded-2xl px-2 py-3.5 sm:p-5 shadow-md border border-[#0284C7]/30 min-w-0 transition-transform hover:scale-105">
                <span className="text-2xl sm:text-4xl md:text-5xl font-black text-[#0EA5E9] block tabular-nums tracking-tight">
                  {String(timeLeft.hours).padStart(2, '0')}
                </span>
                <span className="countdown-unit-label font-bold text-[#E2EEF8] uppercase sm:tracking-wider mt-1.5 block truncate">
                  {t.hoursLabel}
                </span>
              </div>

              {/* Minutes */}
              <div className="bg-gradient-to-b from-slate-950 to-[#0F172A] text-white rounded-2xl px-2 py-3.5 sm:p-5 shadow-md border border-[#0284C7]/30 min-w-0 transition-transform hover:scale-105">
                <span className="text-2xl sm:text-4xl md:text-5xl font-black text-[#38BDF8] block tabular-nums tracking-tight">
                  {String(timeLeft.minutes).padStart(2, '0')}
                </span>
                <span className="countdown-unit-label font-bold text-[#E2EEF8] uppercase sm:tracking-wider mt-1.5 block truncate">
                  {t.minutesLabel}
                </span>
              </div>

              {/* Seconds */}
              <div className="bg-gradient-to-b from-slate-950 to-[#0F172A] text-white rounded-2xl px-2 py-3.5 sm:p-5 shadow-md border border-[#0284C7]/30 min-w-0 transition-transform hover:scale-105">
                <span className="text-2xl sm:text-4xl md:text-5xl font-black text-[#0EA5E9] block tabular-nums tracking-tight">
                  {String(timeLeft.seconds).padStart(2, '0')}
                </span>
                <span className="countdown-unit-label font-bold text-[#E2EEF8] uppercase sm:tracking-wider mt-1.5 block truncate">
                  {t.secondsLabel}
                </span>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 4: CHECK REGISTRATION STATUS & TICKET WIDGET */}
      <section
        id="check-status-section"
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full"
        style={getHomePageSectionStyle('status')}
      >
        <div className="max-w-4xl mx-auto bg-white rounded-3xl border border-slate-200/90 shadow-[0_18px_50px_-15px_rgba(13,37,69,0.12)] overflow-hidden">
          <div className="h-1.5 w-full bg-gradient-to-r from-[#0D2545] via-[#1E3A5F] to-[#A6824B]" />

          <div className="p-6 sm:p-9 space-y-6">
            {/* Header */}
            <div className="text-center max-w-2xl mx-auto space-y-2.5">
              <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#EEF4FA] text-[#0D2545] text-xs font-bold border border-slate-200 shadow-2xs">
                <QrCode className="w-3.5 h-3.5 text-[#A6824B]" />
                <span>{language === 'bn' ? 'অনলাইন টিকেট ও আইডি কার্ড সেবা' : 'Online Verification & ID Card Portal'}</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-black text-[#0D2545] tracking-tight">
                {t.checkStatusHeading}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {language === 'bn'
                  ? 'আপনার নিবন্ধিত মোবাইল নম্বর দিয়ে সহজেই পেমেন্ট যাচাই করুন এবং আপনার রিইউনিয়ন আইডি কার্ড ডাউনলোড করুন।'
                  : 'Enter your registered mobile number to instantly verify your registration and download your Reunion ID Card.'}
              </p>

              {/* Simple 3-Step Visual Guide */}
              <div className="pt-1 flex flex-wrap items-center justify-center gap-2 text-[11px] font-bold text-slate-600">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-50 border border-slate-200/80">
                  <span className="w-4 h-4 rounded-full bg-[#0D2545] text-white text-[10px] flex items-center justify-center">1</span>
                  <span>{language === 'bn' ? 'মোবাইল নম্বর লিখুন' : 'Enter Mobile'}</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" />
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-50 border border-slate-200/80">
                  <span className="w-4 h-4 rounded-full bg-[#0D2545] text-white text-[10px] flex items-center justify-center">2</span>
                  <span>{language === 'bn' ? 'স্ট্যাটাস যাচাই করুন' : 'Verify Status'}</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" />
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-50 border border-slate-200/80">
                  <span className="w-4 h-4 rounded-full bg-[#A6824B] text-white text-[10px] flex items-center justify-center">3</span>
                  <span>{language === 'bn' ? 'আইডি কার্ড নিন' : 'Get ID Card'}</span>
                </span>
              </div>
            </div>

            {/* Testing Credentials Banner (Development only) */}
            {isDevTestBypassAllowed() && (
              <div className="max-w-xl mx-auto p-3 bg-[#EEF4FA] border border-slate-200 text-[#0D2545] rounded-2xl text-xs flex flex-wrap items-center justify-between gap-2 shadow-2xs">
                <div className="flex items-center gap-1.5 font-medium flex-wrap">
                  <span className="font-bold text-[#0D2545]">🧪 Testing Credentials:</span>
                  <span className="font-mono bg-white px-2 py-0.5 rounded-lg border border-slate-200 text-[#0D2545] font-bold">PLSCF-2026-F1001</span>
                  <span className="text-slate-400">/</span>
                  <span className="font-mono bg-white px-2 py-0.5 rounded-lg border border-slate-200 text-[#0D2545] font-bold">01712345678</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSearchRegId('PLSCF-2026-F1001');
                    setSearchMobile('01712345678');
                  }}
                  className="text-[10px] text-[#0D2545] bg-white hover:bg-slate-50 border border-slate-300 px-3 py-1 rounded-full font-bold cursor-pointer transition-colors shadow-2xs"
                >
                  Auto-fill
                </button>
              </div>
            )}

            {/* Smart Search Bar */}
            <form
              onSubmit={handleCheckStatus}
              className="max-w-xl mx-auto p-3 sm:p-3.5 rounded-2xl bg-[#F8FAFC] border border-slate-200/90 shadow-inner"
            >
              <label className="block text-xs font-bold text-[#0D2545] mb-2 px-1">
                {language === 'bn' ? 'নিবন্ধিত মোবাইল নম্বর' : 'Registered Mobile Number'}
                <span className="text-[11px] text-[#5B6E87] font-semibold ml-1.5">
                  ({language === 'bn' ? 'উদা: 01711223344' : 'e.g. 01711223344'})
                </span>
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="tel"
                    inputMode="tel"
                    value={searchMobile}
                    onChange={(e) => setSearchMobile(e.target.value)}
                    placeholder={t.inputMobilePlaceholder}
                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-white border border-slate-200 text-sm font-mono text-[#0D2545] placeholder:text-slate-400 focus:border-[#0D2545] focus:ring-2 focus:ring-[#0D2545]/15 focus:outline-hidden transition-all"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isCheckingStatus}
                  className="sm:w-auto px-6 py-3 rounded-xl bg-[#0D2545] hover:bg-[#163661] disabled:opacity-70 text-white font-bold text-xs sm:text-sm shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center justify-center gap-2 shrink-0"
                >
                  {isCheckingStatus ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>{language === 'bn' ? 'খোঁজা হচ্ছে...' : 'Searching...'}</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      <span>{t.btnCheckStatus}</span>
                    </>
                  )}
                </button>
              </div>
            </form>

            {/* ANIMATED WAITING / LOADING STATE WHILE FETCHING ID CARD */}
            {isCheckingStatus && (
              <div
                data-testid="status-lookup-loading"
                className="max-w-xl mx-auto p-5 rounded-2xl bg-gradient-to-br from-sky-50/90 to-white border border-sky-200 shadow-sm space-y-4"
              >
                <div className="flex items-center gap-3.5">
                  <div className="relative w-11 h-11 rounded-2xl bg-sky-100 border border-sky-200 flex items-center justify-center shrink-0">
                    <QrCode className="w-5 h-5 text-[#0284C7] animate-pulse" />
                    <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full border-2 border-[#0284C7] border-t-transparent animate-spin" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-extrabold text-[#0F172A]">
                      {language === 'bn'
                        ? 'আপনার আইডি কার্ড ও নিবন্ধন তথ্য খোঁজা হচ্ছে...'
                        : 'Searching for your verified ID Card & ticket...'}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {language === 'bn'
                        ? 'অনুগ্রহ করে কয়েক মুহূর্ত অপেক্ষা করুন, ডাটাবেজ থেকে তথ্য যাচাই করা হচ্ছে।'
                        : 'Please wait a moment while we securely check the verified registration records.'}
                    </div>
                  </div>
                </div>

                {/* Smooth Skeleton Preview */}
                <div className="p-3.5 rounded-xl bg-white border border-sky-100 flex items-center justify-between gap-3 animate-pulse">
                  <div className="flex items-center gap-3 flex-1 min-w-0">
                    <div className="w-12 h-12 rounded-xl bg-sky-100 shrink-0" />
                    <div className="space-y-2 flex-1">
                      <div className="h-3 w-28 rounded-full bg-sky-100" />
                      <div className="h-3.5 w-44 max-w-full rounded-full bg-slate-200" />
                    </div>
                  </div>
                  <div className="h-9 w-28 rounded-xl bg-sky-100 shrink-0 hidden sm:block" />
                </div>
              </div>
            )}

            {/* MULTI-STUDENT / MULTI-ATTENDEE RESULT CARDS */}
            {!isCheckingStatus && searchAttempted && foundRegistrations.length > 1 && (
              <div className="space-y-4 animate-fade-in">
                <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 text-sky-900 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <Users className="w-5 h-5 text-sky-600 shrink-0" />
                    <div>
                      <h4 className="font-bold text-xs sm:text-sm text-sky-950">
                        {language === 'bn'
                          ? `একাধিক নিবন্ধন পাওয়া গেছে (${foundRegistrations.length} জন)`
                          : `Multiple Registrations Found (${foundRegistrations.length})`}
                      </h4>
                      <p className="text-[11px] sm:text-xs text-sky-700">
                        {language === 'bn'
                          ? 'এই মোবাইল নম্বরে নিবন্ধিত সকল শিক্ষার্থী ও অভিভাবক নিচে দেওয়া হলো। টিকিট দেখতে বা প্রিন্ট করতে নির্বাচন করুন:'
                          : 'All students and parents registered with this mobile number are listed below. Click to view or print ticket:'}
                      </p>
                    </div>
                  </div>
                  <span className="font-bold font-mono text-xs bg-white px-2.5 py-1 rounded-full border border-sky-300 text-sky-800 shrink-0">
                    {foundRegistrations.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-3">
                  {foundRegistrations.map((record) => (
                    <div
                      key={record.id}
                      className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-[#E2EEF8]/70 to-white border-2 border-[#0284C7] shadow-sm hover:shadow-md transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
                        {record.photoUrl ? (
                          <img
                            src={record.photoUrl}
                            alt={record.fullName}
                            className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl object-cover border-2 border-white shadow-sm shrink-0"
                          />
                        ) : (
                          <div
                            aria-label={record.fullName}
                            className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border-2 border-white shadow-sm bg-[#0284C7]/15 text-[#0284C7] font-black text-lg sm:text-xl flex items-center justify-center uppercase shrink-0"
                          >
                            {(record.fullName || 'S').trim().charAt(0)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-[#0284C7] text-white">
                              {record.id}
                            </span>
                            <span className="text-[10px] font-bold uppercase text-[#0284C7] bg-[#E2EEF8] px-2 py-0.5 rounded-full border border-[#0284C7]/30">
                              {record.participantType === 'guardian'
                                ? (language === 'bn' ? 'অভিভাবক পাস' : 'Parent Pass')
                                : `${record.category} Student`}
                            </span>
                          </div>

                          <h4 className="font-extrabold text-[#0F172A] text-sm sm:text-base mt-1 truncate">
                            {record.fullName} {record.fullNameBn ? `(${record.fullNameBn})` : ''}
                          </h4>

                          <div className="text-[11px] sm:text-xs text-slate-600 mt-0.5 flex flex-wrap gap-2">
                            <span>
                              {record.participantType === 'guardian'
                                ? (record.parentRelation || 'Guardian')
                                : (record.batchName || (record.passingYear ? `SSC ${record.passingYear}` : 'Student'))}
                            </span>
                            {record.tShirtSize && (
                              <>
                                <span>•</span>
                                <span>{t.statusTShirtLabel} <strong className="text-[#0F172A]">{record.tShirtSize}</strong></span>
                              </>
                            )}
                            <span>•</span>
                            <span>
                              {t.statusPaymentStatusLabel}{' '}
                              <strong className="text-[#0284C7] uppercase">
                                {record.paymentStatus} (৳{record.totalPaid})
                              </strong>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="w-full sm:w-auto pt-1 sm:pt-0 shrink-0">
                        <button
                          onClick={() => {
                            if (onSelectTicket) {
                              onSelectTicket(record);
                            } else {
                              onNavigate('find-ticket');
                            }
                          }}
                          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white font-bold text-xs sm:text-sm shadow-sm transition-all cursor-pointer flex items-center justify-center gap-2"
                        >
                          <QrCode className="w-4 h-4" />
                          <span>{t.btnOpenTicketDirect}</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* RESULT CARD IF FOUND (SINGLE STUDENT REGISTRATION) */}
            {!isCheckingStatus && searchAttempted && foundRegistrations.length <= 1 && foundRegistration && (
              <div className="p-5 rounded-2xl bg-gradient-to-br from-[#E2EEF8]/70 to-white border-2 border-[#0284C7] shadow-md animate-fade-in">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    {foundRegistration.photoUrl ? (
                      <img
                        src={foundRegistration.photoUrl}
                        alt={foundRegistration.fullName}
                        className="w-16 h-16 rounded-2xl object-cover border-2 border-white shadow-sm shrink-0"
                      />
                    ) : (
                      <div
                        aria-label={foundRegistration.fullName}
                        className="w-16 h-16 rounded-2xl border-2 border-white shadow-sm bg-[#0284C7]/15 text-[#0284C7] font-black text-xl flex items-center justify-center uppercase shrink-0"
                      >
                        {(foundRegistration.fullName || 'P').trim().charAt(0)}
                      </div>
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase bg-[#0284C7] text-white">
                          {foundRegistration.id}
                        </span>
                        <span className="text-[10px] font-bold uppercase text-[#0284C7] bg-[#E2EEF8] px-2.5 py-0.5 rounded-full border border-[#0284C7]/30">
                          {foundRegistration.participantType === 'guardian'
                            ? (language === 'bn' ? 'অভিভাবক পাস' : 'Parent Pass')
                            : `${foundRegistration.category} Student`}
                        </span>
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                          <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                          {t.statusFoundTitle}
                        </span>
                      </div>

                      <h4 className="font-extrabold text-[#0F172A] text-base sm:text-lg mt-1.5">
                        {foundRegistration.fullName}
                      </h4>

                      <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-2">
                        <span>
                          {foundRegistration.participantType === 'guardian'
                            ? (foundRegistration.parentRelation || 'Guardian')
                            : foundRegistration.batchName}
                        </span>
                        <span>•</span>
                        <span>{t.statusTShirtLabel} <strong className="text-[#0F172A]">{foundRegistration.tShirtSize}</strong></span>
                        <span>•</span>
                        <span>
                          {t.statusPaymentStatusLabel}{' '}
                          <strong className="text-[#0284C7] uppercase">
                            {foundRegistration.paymentStatus} (৳{foundRegistration.totalPaid})
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="w-full sm:w-auto pt-2 sm:pt-0">
                    <button
                      onClick={() => {
                        if (onSelectTicket) {
                          onSelectTicket(foundRegistration);
                        } else {
                          onNavigate('find-ticket');
                        }
                      }}
                      className="w-full sm:w-auto px-5 py-3 rounded-xl bg-[#0284C7] hover:bg-[#0EA5E9] text-white font-bold text-xs sm:text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>{t.btnOpenTicketDirect}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* RESULT CARD IF FOUND (PATRON / DONATION) */}
            {!isCheckingStatus && searchAttempted && foundDonation && (
              <div className="p-5 rounded-2xl bg-amber-50/80 border-2 border-amber-500 shadow-md animate-fade-in">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-amber-500/20 text-amber-700 border-2 border-amber-400 flex items-center justify-center shrink-0 shadow-inner">
                      <Award className="w-8 h-8" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-600 text-white">
                          {foundDonation.id}
                        </span>
                        <span className="flex items-center gap-1 text-xs font-bold text-amber-800">
                          <CheckCircle className="w-3.5 h-3.5 text-amber-700" />
                          {language === 'bn' ? 'যাচাইকৃত অনুদাতা' : 'Verified Patron & Donor'}
                        </span>
                      </div>

                      <h4 className="font-extrabold text-[#0F172A] text-base sm:text-lg mt-1">
                        {foundDonation.donorName}
                      </h4>

                      <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap gap-2">
                        <span>Token: <strong className="font-mono text-indigo-700">{foundDonation.token || foundDonation.qrToken || 'N/A'}</strong></span>
                        <span>•</span>
                        <span>{foundDonation.purpose}</span>
                        <span>•</span>
                        <span>
                          <strong className="text-[#0284C7] font-bold">
                            ৳{foundDonation.amount.toLocaleString()} BDT
                          </strong>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="w-full sm:w-auto pt-2 sm:pt-0">
                    <button
                      onClick={() => setSelectedCardDonation(foundDonation)}
                      className="w-full sm:w-auto px-5 py-3 rounded-xl bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white font-bold text-xs sm:text-sm shadow-md transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      <Award className="w-4 h-4" />
                      <span>{language === 'bn' ? 'থ্যাঙ্ক ইউ কার্ড দেখুন' : 'View Thank You Card'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* RESULT ALERT IF NOT FOUND */}
            {!isCheckingStatus && searchAttempted && !foundRegistration && !foundDonation && (
              <div className="max-w-xl mx-auto p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="font-bold text-xs sm:text-sm text-rose-800">
                    {t.statusNotFoundTitle}
                  </h4>
                  <p className="text-xs text-rose-700">
                    {statusLookupError || t.statusNotFoundDesc}
                  </p>
                  {isGovernanceReady && isGlobalRegistrationOpen(feeSettings) && (
                    <div className="pt-2">
                      <button
                        onClick={() => onNavigate('register')}
                        className="text-xs font-bold text-rose-800 underline hover:text-rose-950 cursor-pointer"
                      >
                        {language === 'bn' ? 'নতুন শিক্ষার্থী নিবন্ধন করুন →' : 'Register as New Attendee →'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* REGISTRATION FEE INFORMATION */}
      <section
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full"
        style={getHomePageSectionStyle('fees')}
      >
        <div className="text-center max-w-2xl mx-auto mb-10 space-y-2">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            {t.feeTitle}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600">
            {language === 'bn'
              ? 'সকল সাবেক ও বর্তমান শিক্ষার্থীদের জন্য নির্ধারিত সহজ নিবন্ধন ব্যবস্থা।'
              : 'Transparent, categorized registration fees for former alumni and current students.'}
          </p>
        </div>

        {governanceStatus === 'loading' ? (
          <div className="max-w-2xl mx-auto p-8 bg-white rounded-3xl border border-slate-200 text-center space-y-3 shadow-xs">
            <RefreshCw className="w-7 h-7 text-[#0284C7] animate-spin mx-auto" />
            <h3 className="text-sm font-bold text-slate-900">
              {language === 'bn' ? 'নিবন্ধনের সর্বশেষ অবস্থা যাচাই করা হচ্ছে...' : 'Checking live registration availability...'}
            </h3>
            <p className="text-xs text-slate-500">
              {language === 'bn'
                ? 'অনুগ্রহ করে এক মুহূর্ত অপেক্ষা করুন।'
                : 'Please wait a moment while we load live governance settings.'}
            </p>
          </div>
        ) : governanceStatus === 'error' ? (
          <div className="max-w-2xl mx-auto p-8 bg-white rounded-3xl border border-rose-200 text-center space-y-4 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-slate-900">
                {language === 'bn'
                  ? 'নিবন্ধন সেটিংস লোড করা সম্ভব হয়নি'
                  : 'Unable to Load Registration Status'}
              </h3>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                {governanceError ||
                  (language === 'bn'
                    ? 'সার্ভারের সাথে সংযোগ স্থাপন করা যায়নি। অনুগ্রহ করে পুনরায় চেষ্টা করুন।'
                    : 'Could not reach the portal settings server. Please retry.')}
              </p>
            </div>
            {onRetryGovernance && (
              <button
                type="button"
                onClick={onRetryGovernance}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{language === 'bn' ? 'পুনরায় চেষ্টা করুন' : 'Retry'}</span>
              </button>
            )}
          </div>
        ) : !isGlobalRegistrationOpen(feeSettings) ? (
          <GovernanceClosureNoticeCard
            notice={globalClosedNotice}
            language={language}
            badgeText={language === 'bn' ? 'নিবন্ধন বন্ধ' : 'Registration Closed'}
            onFindTicket={() => onNavigate('find-ticket')}
          />
        ) : (
          <div className="grid gap-8 max-w-4xl mx-auto grid-cols-1 md:grid-cols-2">
            {/* Former Student Card (always visible & clickable when Global is ON) */}
            {(() => {
              const alumniOpen = isAlumniRegistrationOpen(feeSettings);
              return (
                <div
                  className={`bg-white rounded-3xl p-8 shadow-xl relative overflow-hidden flex flex-col justify-between ${
                    alumniOpen ? 'border-2 border-[#0284C7]' : 'border-2 border-amber-300'
                  }`}
                >
                  <div
                    className={`absolute top-0 right-0 text-white text-[10px] font-black uppercase px-4 py-1 rounded-bl-xl tracking-wider ${
                      alumniOpen ? 'bg-[#0284C7]' : 'bg-amber-600'
                    }`}
                  >
                    {alumniOpen
                      ? language === 'bn'
                        ? 'অ্যালামনাই ক্যাটাগরি'
                        : 'Alumni'
                      : language === 'bn'
                        ? 'সাময়িকভাবে বন্ধ'
                        : 'Temporarily Closed'}
                  </div>

                  <div className="space-y-4">
                    <div>
                      <span className="text-xs font-bold text-[#0284C7] uppercase tracking-wider block">
                        {t.feeFormerTitle}
                      </span>
                      <h3 className="text-3xl font-black text-slate-900 mt-1">
                        ৳ {feeSettings.formerStudentFee} BDT
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">{t.feeFormerSubtitle}</p>
                    </div>

                    <div className="space-y-2.5 text-xs text-slate-700 pt-4 border-t border-slate-100">
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#0284C7] shrink-0 mt-0.5" />
                        <span>{t.feeFormerIncludes}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Shirt className="w-4 h-4 text-[#0284C7] shrink-0" />
                        <span>
                          {language === 'bn' ? 'কাস্টম সাইজ টি-শার্ট অন্তর্ভুক্ত' : 'T-shirt Included (S-XXXL)'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Award className="w-4 h-4 text-[#0284C7] shrink-0" />
                        <span>
                          {language === 'bn' ? '৬৪ বছর পূর্তি স্মারক স্মরণিকা' : 'Anniversary Souvenir Magazine'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-8">
                    <button
                      type="button"
                      onClick={() => onNavigate('register', false, { category: 'former' })}
                      className={`w-full py-3.5 rounded-full font-bold text-sm transition-all cursor-pointer flex items-center justify-center gap-2 ${
                        alumniOpen
                          ? 'bg-[#0284C7] hover:bg-[#0EA5E9] text-white shadow-lg shadow-sky-600/30'
                          : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 shadow-xs'
                      }`}
                    >
                      <span>
                        {alumniOpen
                          ? language === 'bn'
                            ? 'প্রাক্তন শিক্ষার্থী নিবন্ধন'
                            : 'Register as Alumni'
                          : language === 'bn'
                            ? 'প্রাক্তন শিক্ষার্থী (বিজ্ঞপ্তি দেখুন)'
                            : 'Alumni Notice & Details'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Current Student Card (always visible & clickable when Global is ON) */}
            {(() => {
              const currentOpen = isCurrentStudentRegistrationOpen(feeSettings);
              return (
                <div
                  className={`bg-white rounded-3xl p-8 shadow-lg relative overflow-hidden flex flex-col justify-between ${
                    currentOpen ? 'border border-[#E2EEF8]' : 'border-2 border-amber-300'
                  }`}
                >
                  {!currentOpen && (
                    <div className="absolute top-0 right-0 bg-amber-600 text-white text-[10px] font-black uppercase px-4 py-1 rounded-bl-xl tracking-wider">
                      {language === 'bn' ? 'সাময়িকভাবে বন্ধ' : 'Temporarily Closed'}
                    </div>
                  )}

                  <div className="space-y-4">
                    <div>
                      <span className="text-xs font-bold text-[#0EA5E9] uppercase tracking-wider block">
                        {t.feeCurrentTitle}
                      </span>
                      <h3 className="text-3xl font-black text-slate-900 mt-1">
                        ৳ {feeSettings.currentStudentFee} BDT
                      </h3>
                      <p className="text-xs text-slate-500 mt-1">{t.feeCurrentSubtitle}</p>
                    </div>

                    <div className="space-y-2.5 text-xs text-slate-700 pt-4 border-t border-slate-100">
                      <div className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#0EA5E9] shrink-0 mt-0.5" />
                        <span>{t.feeCurrentIncludes}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Shirt className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                        <span>
                          {language === 'bn' ? 'পুনর্মিলনী টি-শার্ট অন্তর্ভুক্ত' : 'Reunion T-shirt Included'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                        <span>
                          {language === 'bn' ? 'বিশেষ ছাত্র মধ্যাহ্নভোজ ও কনসার্ট' : 'Student Banquet & Live Concert'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-8">
                    <button
                      type="button"
                      onClick={() => onNavigate('register', false, { category: 'current' })}
                      className={`w-full py-3.5 rounded-full font-bold text-sm transition-all cursor-pointer flex items-center justify-center gap-2 ${
                        currentOpen
                          ? 'bg-[#0F172A] hover:bg-slate-800 text-white shadow-md'
                          : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 shadow-xs'
                      }`}
                    >
                      <span>
                        {currentOpen
                          ? language === 'bn'
                            ? 'বর্তমান শিক্ষার্থী নিবন্ধন'
                            : 'Register as Current Student'
                          : language === 'bn'
                            ? 'বর্তমান শিক্ষার্থী (বিজ্ঞপ্তি দেখুন)'
                            : 'Current Student Notice & Details'}
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </section>

      {/* ── INDIVIDUAL PUBLIC VISIBILITY & RECEIPT CONTROLS SECTION (INDEPENDENT) ── */}
      {(() => {
        const indSection = homePageSections.find(
          (section: HomePageSectionSetting) => section.id === 'individualPublicVisibility'
        );
        const isIndividualSectionVisible = indSection ? indSection.visible !== false : true;
        if (!isIndividualSectionVisible || !centralFinanceProjection?.visible) {
          return null;
        }
        const indOrder =
          centralFinanceProjection.homepagePosition &&
          centralFinanceProjection.homepagePosition !== 'REPLACE_FINANCIALS_SLOT'
            ? resolveFinancialHomepageOrder(
                centralFinanceProjection.homepagePosition,
                homePageSections
              )
            : getHomePageSectionStyle('individualPublicVisibility').order;

        return (
          <div style={{ order: indOrder }}>
            <PublicFinancialTransparencySection language={language} />
          </div>
        );
      })()}

      {/* ── FINANCIAL TRANSPARENCY DASHBOARD (INDEPENDENT) ── */}
      <div style={getHomePageSectionStyle('financials')}>
        <FinancialTransparencyDashboard
          language={language}
          onNavigateDonate={() => onNavigate('donate')}
          feeSettings={feeSettings}
          governanceStatus={governanceStatus}
        />
      </div>

      {/* LATEST NOTICES PREVIEW */}
      <section
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 w-full"
        style={getHomePageSectionStyle('notices')}
      >
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-8">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50 text-sky-700 border border-sky-200/80 text-xs font-bold tracking-wide mb-2">
              <Bell className="w-3.5 h-3.5 text-[#0284C7]" />
              <span>{language === 'bn' ? 'অফিসিয়াল বিজ্ঞপ্তি' : 'Official Circulars'}</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              {t.noticesHeading}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-1">{t.noticesSubtitle}</p>
          </div>

          <button
            onClick={() => onNavigate('notices')}
            className="text-xs font-bold text-[#0284C7] hover:text-[#0EA5E9] flex items-center gap-1.5 cursor-pointer bg-sky-50 hover:bg-sky-100 px-4 py-2 rounded-full border border-sky-200/60 transition-colors shadow-2xs"
          >
            <span>{language === 'bn' ? 'সকল নোটিশ দেখুন' : 'View All Notices'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {notices.slice(0, 3).map((notice) => (
            <div
              key={notice.id}
              className="bg-white rounded-3xl p-6 border border-[#E2EEF8] shadow-xs hover:shadow-lg transition-all duration-300 flex flex-col justify-between space-y-4 hover:-translate-y-1 group"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="px-2.5 py-0.5 rounded-full font-bold uppercase bg-sky-50 text-[#0284C7] border border-sky-200/60">
                    {notice.category}
                  </span>
                  <span className="text-slate-400 font-medium">{notice.date}</span>
                </div>
                <h3 className="font-extrabold text-slate-900 text-sm sm:text-base leading-snug group-hover:text-[#0284C7] transition-colors">
                  {language === 'bn' ? notice.titleBn : notice.titleEn}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 line-clamp-3 leading-relaxed">
                  {language === 'bn' ? notice.contentBn : notice.contentEn}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                <button
                  onClick={() => onNavigate('notices')}
                  className="text-xs font-bold text-[#0284C7] hover:text-sky-600 flex items-center gap-1.5 cursor-pointer"
                >
                  <span>{language === 'bn' ? 'বিস্তারিত পড়ুন' : 'Read Notice'}</span>
                  <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* PHOTO & VIDEO PREVIEW */}
      <section
        className="bg-gradient-to-b from-slate-950 via-[#0F172A] to-slate-950 text-white py-16 px-4 sm:px-6 lg:px-8 relative overflow-hidden"
        style={getHomePageSectionStyle('gallery')}
      >
        <div className="max-w-7xl mx-auto space-y-10 relative z-10">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-950/80 text-sky-300 border border-sky-500/30 text-xs font-bold tracking-wide mb-2">
                <Camera className="w-3.5 h-3.5 text-sky-400" />
                <span>{language === 'bn' ? 'স্মৃতি আর্কাইভ' : 'Historical Archive'}</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white mt-1">
                {t.galleryHeading}
              </h2>
            </div>

            <button
              onClick={() => onNavigate('gallery')}
              className="px-5 py-2.5 rounded-full bg-slate-800/90 hover:bg-slate-700 text-xs font-bold text-white transition-all border border-slate-700 shadow-md cursor-pointer flex items-center gap-1.5 active:scale-95"
            >
              <span>{language === 'bn' ? 'সম্পূর্ণ গ্যালারি দেখুন' : 'Explore Full Archive'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
            {[
              {
                title: 'Campus Heritage 1962',
                year: '1962-1975',
                img: 'https://images.unsplash.com/photo-1541829070764-84a7d30dd3f3?w=500&auto=format&fit=crop&q=80',
              },
              {
                title: 'Golden Jubilee Alumni',
                year: '1985-2000',
                img: 'https://images.unsplash.com/photo-1523050854058-8df90110c9f1?w=500&auto=format&fit=crop&q=80',
              },
              {
                title: 'Science Fair & Lab',
                year: '2005-2015',
                img: 'https://images.unsplash.com/photo-1532094349884-543bc11b234d?w=500&auto=format&fit=crop&q=80',
              },
              {
                title: 'Cultural Gala & Band Show',
                year: '2018-2024',
                img: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=500&auto=format&fit=crop&q=80',
              },
            ].map((item, idx) => (
              <div
                key={idx}
                onClick={() => onNavigate('gallery')}
                className="group relative rounded-3xl overflow-hidden aspect-4/3 cursor-pointer shadow-lg border border-slate-800 hover:border-sky-500/50 transition-all duration-300 hover:-translate-y-1"
              >
                <img
                  src={item.img}
                  alt={item.title}
                  className="w-full h-full object-cover group-hover:scale-108 transition-transform duration-500"
                  loading="lazy"
                  onError={(e) => {
                    (e.target as HTMLImageElement).src = '/assets/homepage/campus_hero.jpg';
                  }}
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950 via-slate-900/90 to-transparent p-3 sm:p-4 flex flex-col justify-end border-t border-sky-500/30">
                  <span className="text-[10px] font-bold text-[#38BDF8] uppercase tracking-wider font-mono">
                    {item.year}
                  </span>
                  <h4 className="font-extrabold text-white text-xs sm:text-sm line-clamp-1">{item.title}</h4>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ORGANIZING COMMITTEE (CMS-driven from CommitteeService) */}
      <div style={getHomePageSectionStyle('committee')}>
        <CommitteeSection language={language} />
      </div>

      {/* Thank You Card Modal for Verified Patron */}
      {selectedCardDonation && (
        <ThankYouCardModal
          donation={selectedCardDonation}
          language={language}
          onClose={() => setSelectedCardDonation(null)}
        />
      )}
    </div>
  );
};
