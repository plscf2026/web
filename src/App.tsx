import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { HomePage } from './components/HomePage';
import { TicketView } from './components/TicketView';
import {
  Language,
  RegistrationRecord,
  FeeSettings,
  StudentCategory,
  PortalRole,
  PORTAL_ROLE_CONFIGS,
  getPortalRoleFromSlug,
} from './types';
import { AppStore, INITIAL_FEE_SETTINGS } from './services/store';
import { RegistrationFormData } from './utils/rules';
import { StudentIdService } from './services/studentIdStore';
import { findRegistrationByTokenOrId, toGuardianPassRecord } from './utils/tokenGenerator';
import { PayStationService } from './services/paystation';
import { ManualRegistrationService } from './services/manualRegistrationService';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { MobileBottomNav } from './components/common/MobileBottomNav';
import type { ModalStep } from './components/PaymentModal';
import {
  resolveRouteFromLocation,
  syncRouteHistory,
  parseRegistrationCategory,
} from './utils/navigation';
import { syncDocumentSeo } from './utils/seo';
import { SupabaseService } from './services/supabase';
import { PendingBookingService } from './services/pendingBookingService';
import { subscribeToAuthSync } from './services/authSync';
import { AboutContactService } from './services/aboutContactService';
import {
  GovernanceSettingsService,
  GovernanceSettingsSnapshot,
} from './services/governanceSettingsService';
import { PaymentRecoveryBanner } from './components/PaymentRecoveryBanner';

// Route-level code-splitting: heavy pages and portals are loaded on-demand
const RegistrationPage = lazy(() => import('./components/RegistrationPage').then((m) => ({ default: m.RegistrationPage })));
const PaymentModal = lazy(() => import('./components/PaymentModal').then((m) => ({ default: m.PaymentModal })));
const TicketLookupModal = lazy(() => import('./components/TicketLookupModal').then((m) => ({ default: m.TicketLookupModal })));
const DonationPage = lazy(() => import('./components/DonationPage').then((m) => ({ default: m.DonationPage })));
const NoticeBoardPage = lazy(() => import('./components/NoticeBoardPage').then((m) => ({ default: m.NoticeBoardPage })));
const GalleryPage = lazy(() => import('./components/GalleryPage').then((m) => ({ default: m.GalleryPage })));
const SouvenirPage = lazy(() => import('./components/SouvenirPage').then((m) => ({ default: m.SouvenirPage })));
const AboutContactPage = lazy(() => import('./components/AboutContactPage').then((m) => ({ default: m.AboutContactPage })));
const InternationalPaymentPage = lazy(() =>
  import('./components/InternationalPaymentPage').then((m) => ({ default: m.InternationalPaymentPage }))
);
const ScannerPortal = lazy(() => import('./components/ScannerPortal').then((m) => ({ default: m.ScannerPortal })));
const AdminDashboard = lazy(() => import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const NotFoundPage = lazy(() => import('./components/common/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

const PageLoadingFallback = () => (
  <div className="min-h-[60vh] flex flex-col items-center justify-center p-8 text-center" role="status" aria-label="Loading page">
    <div className="w-12 h-12 rounded-full border-4 border-[#E2EEF8] border-t-[#0284C7] animate-spin mb-4 shadow-xs" />
    <p className="text-sm font-semibold text-slate-600 animate-pulse tracking-wide">Loading...</p>
  </div>
);

export default function App() {
  // Language preference with localStorage persistence (Souvenir always defaults to Bangla)
  const [language, setLanguage] = useState<Language>(() => {
    try {
      if (resolveRouteFromLocation().view === 'souvenir') {
        return 'bn';
      }
      const saved = localStorage.getItem('plscf_lang');
      return saved === 'en' ? 'en' : 'bn';
    } catch {
      return 'bn';
    }
  });

  const handleLanguageChange = (lang: Language) => {
    setLanguage(lang);
    try {
      localStorage.setItem('plscf_lang', lang);
    } catch (e) {
      console.warn(e);
    }
  };

  // Navigation State - initialized synchronously from current browser location/route
  const [activeView, setActiveView] = useState<string>(() => {
    return resolveRouteFromLocation().view;
  });

  const [currentPortalRole, setCurrentPortalRole] = useState<PortalRole | undefined>(() => {
    return resolveRouteFromLocation().portalRole;
  });

  const [notFoundPath, setNotFoundPath] = useState<string>(() => {
    return resolveRouteFromLocation().notFoundPath || '';
  });

  const [initialRegistrationCategory, setInitialRegistrationCategory] = useState<StudentCategory | undefined>(() => {
    return resolveRouteFromLocation().category;
  });

  const [scannerModule, setScannerModule] = useState<string | undefined>(() => {
    const resolved = resolveRouteFromLocation();
    return resolved.view === 'scanner' ? resolved.tab : undefined;
  });

  // Unified router navigation handler: updates state, syncs HTML5 history and persists session
  const handleNavigate = (view: string, replace = false, extraParams?: Record<string, string>) => {
    if (view === 'register' && activeView === 'ticket') {
      handleStartNewRegistration();
      return;
    }

    // Role-based session isolation: returning to public Home Page terminates administrative/staff sessions
    if (view === 'home' && (activeView === 'dashboard' || activeView === 'admin' || activeView === 'scanner')) {
      SupabaseService.terminateAdministrativeSession({ forceLocal: true }).catch(() => { });
    }

    if (extraParams?.role) {
      const parsedRole = getPortalRoleFromSlug(extraParams.role);
      setCurrentPortalRole(parsedRole || undefined);
    } else if (view !== 'dashboard' && view !== 'admin') {
      setCurrentPortalRole(undefined);
    }

    if (view === 'register') {
      setInitialRegistrationCategory(parseRegistrationCategory(extraParams?.category));
    }
    if (view === 'scanner') {
      setScannerModule(extraParams?.tab);
    }
    if (view === 'souvenir' && activeView !== 'souvenir') {
      setLanguage('bn');
    }
    setActiveView(view);
    syncRouteHistory(view, replace, extraParams);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const prevActiveViewRef = useRef<string>(activeView);
  useEffect(() => {
    if (activeView === 'souvenir' && prevActiveViewRef.current !== 'souvenir') {
      setLanguage('bn');
    }
    prevActiveViewRef.current = activeView;
  }, [activeView]);

  // Synchronize non-visual <head> SEO metadata per route & active language
  useEffect(() => {
    let seoView = activeView;
    if (activeView === 'souvenir' && typeof window !== 'undefined') {
      const pathLower = window.location.pathname.replace(/\/+$/, '').toLowerCase();
      if (pathLower.endsWith('/write-your-memories')) {
        seoView = 'souvenir-write';
      } else if (pathLower.endsWith('/staff-login') || pathLower.endsWith('/staff')) {
        seoView = 'souvenir-staff';
      }
    }
    syncDocumentSeo(seoView, language);
  }, [activeView, language]);

  // Cross-tab authentication synchronization listener
  useEffect(() => {
    const unsubscribe = subscribeToAuthSync((event) => {
      if (event.action === 'LOGOUT') {
        setActiveView((prev) => {
          if (prev === 'dashboard') {
            return 'home';
          }
          return prev;
        });
        setCurrentPortalRole(undefined);
      }
    });
    return () => unsubscribe();
  }, []);

  // Listen to browser Back/Forward navigation buttons
  useEffect(() => {
    const handlePopState = () => {
      const resolved = resolveRouteFromLocation();
      if (resolved.view === 'home') {
        SupabaseService.terminateAdministrativeSession({ forceLocal: true }).catch(() => { });
      }
      setActiveView(resolved.view);
      setCurrentPortalRole(resolved.portalRole);
      setInitialRegistrationCategory(resolved.category);
      if (resolved.notFoundPath) {
        setNotFoundPath(resolved.notFoundPath);
      }
      if (resolved.ticketQuery) {
        const local = findRegistrationByTokenOrId(AppStore.getRegistrations(), resolved.ticketQuery);
        if (local) {
          const finalRecord =
            resolved.isGuardianPass && local.hasParent && local.participantType !== 'guardian'
              ? toGuardianPassRecord(local)
              : local;
          setActiveTicket(finalRecord);
        }
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Active Ticket to display
  const [activeTicket, setActiveTicket] = useState<RegistrationRecord | null>(null);

  // Authoritative Supabase Governance & Fee settings (fails closed while loading / on initial error)
  const [governanceSnapshot, setGovernanceSnapshot] = useState<GovernanceSettingsSnapshot>(() =>
    GovernanceSettingsService.getSnapshot()
  );
  const feeSettings: FeeSettings = governanceSnapshot.settings || INITIAL_FEE_SETTINGS;

  // Payment Modal State
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const [paymentModalStep, setPaymentModalStep] = useState<ModalStep>('processing');
  const [paymentModalInvoice, setPaymentModalInvoice] = useState<string>('');
  const [pendingRegistrationData, setPendingRegistrationData] = useState<RegistrationFormData | null>(null);
  const [preservedRegistrationData, setPreservedRegistrationData] = useState<RegistrationFormData | null>(() => {
    try {
      const raw = localStorage.getItem('plscf_registration_draft');
      if (raw) return JSON.parse(raw);
    } catch { }
    const session = PayStationService.getPendingSession();
    return session?.formData || null;
  });
  const [registrationFormKey, setRegistrationFormKey] = useState(0);
  const [paymentModalError, setPaymentModalError] = useState<string>('');
  const [lastRegisteredName, setLastRegisteredName] = useState<string>('');
  const [pendingFees, setPendingFees] = useState<{
    registrationFee: number;
    donationAmount: number;
    totalPayable: number;
  }>({
    registrationFee: 1500,
    donationAmount: 0,
    totalPayable: 1500,
  });

  // Synchronize registrations, governance settings, and About & Contact CMS bidirectionally with Supabase on startup
  useEffect(() => {
    AppStore.syncWithSupabase(2027).catch(() => { });
    const cleanupAboutSync = AboutContactService.initRealtimeSync();
    const unsubGovernance = GovernanceSettingsService.subscribe((snap) => {
      setGovernanceSnapshot(snap);
    });
    const cleanupGovernanceSync = GovernanceSettingsService.initRealtimeSync();
    return () => {
      cleanupAboutSync();
      unsubGovernance();
      cleanupGovernanceSync();
    };
  }, []);

  // Deep-link routing: auto-handle QR scans, verification URLs, and PayStation payment returns
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const rawHref = window.location.href;
      const rawPathname = window.location.pathname;
      const params = new URLSearchParams(window.location.search);
      const idParam = params.get('id') || params.get('verify') || params.get('ticket');
      const tokenParam = params.get('token');
      const studentIdParam = params.get('studentId') || params.get('student_id');
      const query = tokenParam || idParam;
      const isParentPassDeepLink =
        rawPathname.toLowerCase().includes('verify-parent-pass') ||
        /^PAR-/i.test(idParam || '') ||
        /^PLSCF-\d{4}-G[A-Z0-9]+$/i.test(idParam || '') ||
        /^G-\d{4}-[A-Z0-9]+$/i.test(idParam || '') ||
        /^P-/i.test(tokenParam || '') ||
        Boolean(studentIdParam);

      // ── PayStation payment return callback handling ───────────────────────
      const isPaymentReturn =
        params.get('payment_return') === '1' ||
        params.has('invoice_number') ||
        params.has('trx_status') ||
        params.has('status');

      if (isPaymentReturn) {
        const payType = params.get('type') as 'registration' | 'donation' | 'manual_venue' | null;
        const statusParam = (params.get('status') || params.get('trx_status') || '').toLowerCase();
        const invoiceFromUrl = params.get('invoice') || params.get('invoice_number');
        const trxIdFromUrl = (params.get('trx_id') || params.get('trxId') || '').trim();

        // Clean the URL immediately to prevent re-triggering on refresh
        const cleanUrl = window.location.pathname;
        window.history.replaceState({}, '', cleanUrl);

        const pendingSession = PayStationService.getPendingSession();

        if (payType === 'manual_venue') {
          handleNavigate('admin', true);
          if (invoiceFromUrl && !statusParam.includes('fail') && !statusParam.includes('cancel')) {
            PayStationService.verifyReturnedPayment(
              invoiceFromUrl,
              pendingSession?.amount || 0
            )
              .then(async (verifyRes) => {
                if (verifyRes.verified) {
                  PayStationService.clearPendingSession();
                }
                await ManualRegistrationService.syncFromSupabase();
                await AppStore.syncWithSupabase(2027);
              })
              .catch(() => {});
          }
          return;
        }

        if (pendingSession && pendingSession.type === 'registration' && pendingSession.formData) {
          handleNavigate('register', true, { category: pendingSession.formData.category });
          setPendingRegistrationData(pendingSession.formData);
          setPreservedRegistrationData(pendingSession.formData);

          // Authoritative amount from PayStation redirect or pending session
          const amountFromUrl = params.get('amount') ? Number(params.get('amount')) : null;
          const sessionAmount = amountFromUrl || pendingSession.amount || pendingSession.fees?.totalPayable;
          if (sessionAmount) {
            const regFee =
              pendingSession.fees?.registrationFee ||
              (pendingSession.formData.category === 'current' ? 500 : 1500);
            const parentFeeVal = pendingSession.fees?.parentFee ?? 0;
            const gatewayChargeVal = pendingSession.fees?.gatewayCharge ?? 0;
            const donAmt = Math.max(0, sessionAmount - regFee - parentFeeVal - gatewayChargeVal);
            setPendingFees({
              registrationFee: regFee,
              donationAmount: donAmt,
              totalPayable: sessionAmount,
            });
          } else if (pendingSession.fees) {
            setPendingFees(pendingSession.fees);
          }

          const activeInvoice = invoiceFromUrl || pendingSession.invoiceNumber || '';
          setPaymentModalInvoice(activeInvoice);

          // If gateway reported failure/cancel or user pressed "GO BACK" after an error
          if (statusParam.includes('fail') || statusParam.includes('cancel')) {
            setPaymentModalStep('failed');
            const rawReasonOriginal = (params.get('message') || params.get('error') || params.get('reason') || '').trim();
            if (activeInvoice) {
              void PendingBookingService.recordPaymentOutcome({
                invoiceNumber: activeInvoice,
                outcomeStatus: statusParam.includes('cancel') ? 'cancelled' : 'failed',
                failureReason:
                  rawReasonOriginal ||
                  (statusParam.includes('cancel')
                    ? 'Payment cancelled on PayStation gateway'
                    : 'Payment not completed on PayStation gateway'),
              });
            }
            const rawMsg = rawReasonOriginal.toLowerCase();
            const isInsufficientBalance = rawMsg.includes('balance') || statusParam.includes('balance');
            const isLocalBrowser =
              window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
            const isExplicitSandboxEnv = (import.meta as any)?.env?.VITE_PAYSTATION_ENV === 'sandbox';

            if (isInsufficientBalance && PayStationService.getConfig().isSandbox && (isExplicitSandboxEnv || isLocalBrowser)) {
              setPaymentModalError(
                language === 'bn'
                  ? 'পেমেন্ট ব্যর্থ: বিকাশ স্যান্ডবক্স টেস্ট নম্বরে ব্যালেন্স অপ্রতুল ("Insufficient balance")। অনুগ্রহ করে পর্যাপ্ত ব্যালেন্সযুক্ত সক্রিয় টেস্ট ওয়ালেট 01929918378 বা 01770618576 ব্যবহার করুন (OTP: 123456, PIN: 12121)। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে।'
                  : 'Payment Failed: The test bKash wallet has insufficient sandbox mock balance. Please use active test wallet 01929918378 or 01770618576 (OTP: 123456, PIN: 12121). All your entered data is preserved.'
              );
            } else if (rawReasonOriginal) {
              setPaymentModalError(
                language === 'bn'
                  ? `PayStation গেটওয়েতে পেমেন্ট সম্পন্ন হয়নি (${rawReasonOriginal})। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে — অনুগ্রহ করে আবার চেষ্টা করুন।`
                  : `Payment was not completed on PayStation gateway (${rawReasonOriginal}). All your entered details are preserved — please try again.`
              );
            } else {
              setPaymentModalError(
                language === 'bn'
                  ? 'PayStation গেটওয়েতে পেমেন্ট সম্পন্ন হয়নি বা বাতিল হয়েছে। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে — অনুগ্রহ করে আবার চেষ্টা করুন।'
                  : 'Payment was not completed or was cancelled on PayStation gateway. All your entered details are preserved — please try again.'
              );
            }
          } else {
            // Success or pending callback: immediately verify the transaction
            setPaymentModalStep('verifying');
            setPaymentModalError('');
          }
          setIsPaymentModalOpen(true);
        } else if (
          payType === 'donation' ||
          (pendingSession && pendingSession.type === 'donation') ||
          (!pendingSession && invoiceFromUrl && invoiceFromUrl.toUpperCase().startsWith('INV-DON-'))
        ) {
          if (invoiceFromUrl) {
            sessionStorage.setItem('plscf_returned_donation_invoice', invoiceFromUrl);
          }
          if (trxIdFromUrl) {
            sessionStorage.setItem('plscf_returned_donation_trx_id', trxIdFromUrl);
          }
          if (statusParam) {
            sessionStorage.setItem('plscf_returned_donation_status', statusParam);
          }
          const rawReason = (params.get('message') || params.get('error') || params.get('reason') || '').trim();
          if (rawReason) {
            sessionStorage.setItem('plscf_returned_donation_error', rawReason);
          }
          handleNavigate('donate', true);
        } else if (invoiceFromUrl) {
          // Cross-browser / in-app browser return without local pendingSession:
          // Attempt server-side verification & order promotion first before routing to ticket lookup.
          handleNavigate('find-ticket', true);
          if (!statusParam.includes('fail') && !statusParam.includes('cancel')) {
            PayStationService.recoverOrderByInvoice(invoiceFromUrl, trxIdFromUrl)
              .then(async (rec) => {
                if (!rec.recovered) return;
                if (rec.orderType === 'donation') {
                  sessionStorage.setItem('plscf_returned_donation_invoice', invoiceFromUrl);
                  if (trxIdFromUrl || rec.transactionId) {
                    sessionStorage.setItem('plscf_returned_donation_trx_id', rec.transactionId || trxIdFromUrl);
                  }
                  handleNavigate('donate', true);
                  return;
                }
                const lookupKey = rec.registrationId || rec.qrToken || '';
                if (lookupKey) {
                  // Prefer rpc_lookup_ticket first so the recovered official ID card retains mobileNumber without N/A
                  const ticketRes = await SupabaseService.lookupVerifiedTicket(lookupKey, '').catch(() => null);
                  const recoveredReg =
                    ticketRes?.registrations?.[0] ||
                    ticketRes?.registration ||
                    (await AppStore.findRegistrationAsync(lookupKey));
                  if (recoveredReg) {
                    const current = AppStore.getRegistrations();
                    const existingIdx = current.findIndex((r) => r.id === recoveredReg.id);
                    if (existingIdx >= 0) {
                      const nextList = [...current];
                      nextList[existingIdx] = { ...current[existingIdx], ...recoveredReg };
                      AppStore.saveRegistrations(nextList);
                    } else {
                      AppStore.saveRegistrations([recoveredReg, ...current]);
                    }
                    setActiveTicket(recoveredReg);
                    handleNavigate('ticket', true, { id: recoveredReg.id });
                  }
                }
              })
              .catch(() => { });
          }
        } else {
          handleNavigate('register', true);
        }
        return;
      }

      // ── Standard deep-link handling ──────────────────────────────────────
      const resolved = resolveRouteFromLocation();
      if (query || resolved.ticketQuery) {
        const ticketIdOrToken = idParam || query || resolved.ticketQuery || '';
        const local = findRegistrationByTokenOrId(AppStore.getRegistrations(), rawHref) ||
          findRegistrationByTokenOrId(AppStore.getRegistrations(), ticketIdOrToken);

        const resolveDeepLinkTicket = async (): Promise<RegistrationRecord | null> => {
          // 1. If Parent / Guardian ID card QR was scanned, ALWAYS resolve the Guardian record (never the Student card)
          if (isParentPassDeepLink) {
            if (
              local &&
              (local.participantType === 'guardian' || (local.hasParent && local.guardianRegistrationId)) &&
              (local.guardianCardSerialNumber != null || local.cardSerialNumber != null)
            ) {
              return local.participantType === 'guardian' ? local : toGuardianPassRecord(local);
            }

            // Prefer authoritative rpc_lookup_ticket first (supports guardian ID/token + retains mobileNumber)
            const lookupTarget = idParam || tokenParam || studentIdParam || ticketIdOrToken;
            const lookupRes = await SupabaseService.lookupVerifiedTicket(lookupTarget, '').catch(() => null);
            const candidates = lookupRes?.registrations || (lookupRes?.registration ? [lookupRes.registration] : []);
            const directGuardian = candidates.find((c) => c.participantType === 'guardian');
            if (directGuardian) {
              return directGuardian;
            }
            const withParent = candidates.find((c) => c.hasParent);
            if (withParent) {
              return toGuardianPassRecord(withParent);
            }

            // Fallback: verifyStudentTicket with full URL so guardian identity is preserved cleanly
            const verifyRes = await SupabaseService.verifyStudentTicket(rawHref, tokenParam || undefined).catch(() => null);
            if (verifyRes?.verified && verifyRes.student) {
              if (verifyRes.student.participantType === 'guardian') {
                return verifyRes.student;
              }
              if (verifyRes.student.hasParent) {
                return toGuardianPassRecord(verifyRes.student);
              }
            }

            if (local && local.hasParent) {
              return toGuardianPassRecord(local);
            }
            return null;
          }

          // 2. Standard Student / Alumni ID card scan
          // If locally cached student record lacks lastClassAttended or cardSerialNumber, refresh from Supabase first.
          if (
            local &&
            local.participantType !== 'guardian' &&
            local.cardSerialNumber != null &&
            !(local.category === 'former' && !local.lastClassAttended?.trim())
          ) {
            return local;
          }

          const lookupRes = await SupabaseService.lookupVerifiedTicket(ticketIdOrToken, '').catch(() => null);
          const candidates = lookupRes?.registrations || (lookupRes?.registration ? [lookupRes.registration] : []);
          const studentCandidate = candidates.find((c) => c.participantType !== 'guardian') || candidates[0];
          if (studentCandidate && studentCandidate.participantType !== 'guardian') {
            return studentCandidate;
          }

          const cloudRecord = await AppStore.findRegistrationAsync(rawHref, tokenParam || undefined);
          return cloudRecord || local || null;
        };

        void resolveDeepLinkTicket()
          .then((resolvedRecord) => {
            if (resolvedRecord) {
              if (resolvedRecord.participantType !== 'guardian') {
                const current = AppStore.getRegistrations();
                const existingIdx = current.findIndex((r) => r.id === resolvedRecord.id);
                if (existingIdx >= 0) {
                  const nextList = [...current];
                  nextList[existingIdx] = { ...current[existingIdx], ...resolvedRecord };
                  AppStore.saveRegistrations(nextList);
                } else {
                  AppStore.saveRegistrations([resolvedRecord, ...current]);
                }
              }
              setActiveTicket(resolvedRecord);
              handleNavigate('ticket', true, { id: resolvedRecord.id });
            } else {
              handleNavigate('find-ticket', true);
            }
          })
          .catch(() => {
            handleNavigate('find-ticket', true);
          });
      } else if (resolved.view === '404') {
        setNotFoundPath(resolved.notFoundPath || (typeof window !== 'undefined' ? window.location.pathname : ''));
        setActiveView('404');
      } else {
        const nextParams: Record<string, string> = {};
        if (resolved.tab) nextParams.tab = resolved.tab;
        if (resolved.category) nextParams.category = resolved.category;
        if (resolved.portalRole) {
          nextParams.role = PORTAL_ROLE_CONFIGS[resolved.portalRole]?.slug || resolved.portalRole;
        }
        if (resolved.view === 'scanner') {
          setScannerModule(resolved.tab);
        }
        const readParam = params.get('read');
        if (resolved.view === 'souvenir' && readParam) {
          nextParams.read = readParam;
        }
        syncRouteHistory(
          resolved.view,
          true,
          Object.keys(nextParams).length > 0 ? nextParams : undefined
        );
      }
    } catch (e) {
      console.warn('URL deep-link parsing notice:', e);
    }
  }, [language]);

  // Initiate Payment flow from Registration Page
  const handleInitiatePayment = (
    formData: RegistrationFormData,
    fees: { registrationFee: number; donationAmount: number; totalPayable: number }
  ) => {
    setPendingRegistrationData(formData);
    setPreservedRegistrationData(formData);
    setPendingFees(fees);
    setPaymentModalStep('processing');
    setPaymentModalInvoice('');
    setPaymentModalError('');

    // If current student, reserve the Student ID in atomic state for 15 minutes
    if (formData.category === 'current' && formData.studentId) {
      StudentIdService.reserveStudentId(formData.studentId, 15);
    }

    setIsPaymentModalOpen(true);
  };

  // Handle closing payment modal without completing transaction / clicking GO BACK
  const handleCancelPaymentModal = () => {
    if (pendingRegistrationData?.category === 'current' && pendingRegistrationData.studentId) {
      StudentIdService.releaseReservation(pendingRegistrationData.studentId);
    }
    // Keep preserved registration data intact so the registration form does NOT lose any user input
    if (pendingRegistrationData) {
      setPreservedRegistrationData(pendingRegistrationData);
    }
    setIsPaymentModalOpen(false);
    setPaymentModalError('');
    setPaymentModalInvoice('');
    setPaymentModalStep('processing');
    handleNavigate('register');
  };

  // Start fresh registration (clears saved form data to register a new student)
  const handleStartNewRegistration = () => {
    try {
      localStorage.removeItem('plscf_registration_draft');
    } catch { }
    setPendingRegistrationData(null);
    setPreservedRegistrationData(null);
    setLastRegisteredName('');
    PayStationService.clearPendingSession();
    setRegistrationFormKey((prev) => prev + 1);
    setActiveTicket(null);
    handleNavigate('register');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#f0f6fa] text-[#0f172a] antialiased selection:bg-[#0284c7] selection:text-white font-satoshi">
      {/* Universal Header */}
      <div className="no-print">
        <Header
          language={language}
          onLanguageChange={handleLanguageChange}
          activeView={activeView}
          onNavigate={handleNavigate}
          feeSettings={feeSettings}
          governanceStatus={governanceSnapshot.status}
        />
      </div>

      {/* Main Content Area */}
      <main className="flex-1 main-content">
        <ErrorBoundary
          fallbackTitle={language === 'bn' ? 'পৃষ্ঠা লোড করতে ত্রুটি হয়েছে' : 'Page Load Notice'}
          fallbackMessage={
            language === 'bn'
              ? 'এই পৃষ্ঠাটি লোড করতে একটি ত্রুটি ঘটেছে। দয়া করে পুনরায় চেষ্টা করুন অথবা হোমে ফিরে যান।'
              : 'An unexpected issue occurred while rendering this view. Please try again or return home.'
          }
          showHomeButton
          onNavigateHome={() => handleNavigate('home')}
        >
          <Suspense fallback={<PageLoadingFallback />}>
            {activeView === 'home' && (
              <HomePage
                language={language}
                feeSettings={feeSettings}
                governanceStatus={governanceSnapshot.status}
                governanceError={governanceSnapshot.error}
                onRetryGovernance={() => {
                  GovernanceSettingsService.fetchFromSupabase().catch(() => { });
                }}
                onNavigate={handleNavigate}
                onSelectTicket={(reg) => {
                  setActiveTicket(reg);
                  handleNavigate('ticket');
                }}
              />
            )}

            {activeView === 'register' && (
              <RegistrationPage
                key={`registration-form-${registrationFormKey}`}
                language={language}
                feeSettings={feeSettings}
                governanceStatus={governanceSnapshot.status}
                governanceError={governanceSnapshot.error}
                onRetryGovernance={() => {
                  GovernanceSettingsService.fetchFromSupabase().catch(() => { });
                }}
                initialCategory={initialRegistrationCategory}
                initialData={preservedRegistrationData}
                isProcessingPayment={isPaymentModalOpen}
                onInitiatePayment={handleInitiatePayment}
                onNavigate={handleNavigate}
                lastRegisteredName={lastRegisteredName}
                onViewLastTicket={
                  activeTicket && lastRegisteredName
                    ? () => {
                      setLastRegisteredName('');
                      handleNavigate('ticket');
                    }
                    : undefined
                }
              />
            )}

            {activeView === 'find-ticket' && (
              <TicketLookupModal
                language={language}
                onSelectRegistration={(registration) => {
                  setActiveTicket(registration);
                  handleNavigate('ticket');
                }}
                onNavigateRegister={handleStartNewRegistration}
              />
            )}

            {(activeView === 'ticket' || activeView === 'profile') && (
              activeTicket ? (
                <TicketView
                  registration={activeTicket}
                  language={language}
                  onNavigateHome={() => handleNavigate('home')}
                  onRegisterAnother={handleStartNewRegistration}
                />
              ) : (
                <TicketLookupModal
                  language={language}
                  onSelectRegistration={(registration) => {
                    setActiveTicket(registration);
                    handleNavigate('ticket');
                  }}
                  onNavigateRegister={handleStartNewRegistration}
                />
              )
            )}

            {activeView === 'donate' && (
              <DonationPage
                language={language}
                onNavigate={handleNavigate}
                feeSettings={feeSettings}
                governanceStatus={governanceSnapshot.status}
                governanceError={governanceSnapshot.error}
                onRetryGovernance={() => {
                  GovernanceSettingsService.fetchFromSupabase().catch(() => { });
                }}
              />
            )}

            {activeView === 'international-payment' && (
              <InternationalPaymentPage language={language} onNavigate={handleNavigate} />
            )}

            {activeView === 'notices' && <NoticeBoardPage language={language} />}

            {activeView === 'gallery' && (
              <GalleryPage language={language} onNavigate={handleNavigate} />
            )}

            {activeView === 'souvenir' && (
              <SouvenirPage language={language} onLanguageChange={handleLanguageChange} />
            )}

            {activeView === 'about' && <AboutContactPage language={language} />}

            {activeView === 'scanner' && (
              <ScannerPortal language={language} initialModule={scannerModule} />
            )}

            {(activeView === 'admin' || activeView === 'dashboard' || activeView === 'portal') && (
              <AdminDashboard
                language={language}
                portalRole={currentPortalRole}
                activeView={activeView}
                onSwitchPortal={(targetRole, toDashboard = false) => {
                  setCurrentPortalRole(targetRole);
                  const slug = PORTAL_ROLE_CONFIGS[targetRole]?.slug || targetRole;
                  handleNavigate(toDashboard || activeView === 'dashboard' ? 'dashboard' : 'admin', false, { role: slug });
                }}
                onNavigateHome={() => handleNavigate('home')}
                onNavigateScanner={() => handleNavigate('scanner')}
                onSelectTicket={(reg) => {
                  setActiveTicket(reg);
                  handleNavigate('ticket');
                }}
              />
            )}

            {activeView === '404' && (
              <NotFoundPage
                language={language}
                notFoundPath={notFoundPath || (typeof window !== 'undefined' ? window.location.pathname : '')}
                onNavigate={handleNavigate}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>

      {/* Universal Footer */}
      <div className="no-print">
        <Footer
          language={language}
          onNavigate={handleNavigate}
          feeSettings={feeSettings}
          governanceStatus={governanceSnapshot.status}
        />
      </div>

      {/* Mobile Fixed Bottom Navigation (iOS Safe Area Compliant, hidden on sm+) */}
      <div className="no-print">
        <MobileBottomNav
          language={language}
          activeView={activeView}
          onNavigate={handleNavigate}
          feeSettings={feeSettings}
          governanceStatus={governanceSnapshot.status}
        />
      </div>

      {/* Payment Recovery Banner (shown after page refresh if a recent pending payment exists) */}
      {!isPaymentModalOpen && (
        <PaymentRecoveryBanner
          language={language}
          onCheckStatus={(invoiceNumber) => {
            const session = PayStationService.getPendingSession();
            if (session && session.type === 'registration' && session.formData) {
              handleNavigate('register', true, { category: session.formData.category });
              setPendingRegistrationData(session.formData);
              setPreservedRegistrationData(session.formData);
              if (session.fees) {
                setPendingFees(session.fees);
              }
              setPaymentModalInvoice(invoiceNumber);
              setPaymentModalError('');
              setPaymentModalStep('verifying');
              setIsPaymentModalOpen(true);
            } else if (session && session.type === 'donation') {
              try {
                sessionStorage.setItem('plscf_returned_donation_invoice', invoiceNumber);
              } catch { /* ignore */ }
              handleNavigate('donate', true);
            } else {
              handleNavigate('find-ticket', true);
            }
          }}
        />
      )}

      {/* Secure Payment Gateway Modal */}
      {isPaymentModalOpen && pendingRegistrationData && (
        <Suspense fallback={null}>
          <PaymentModal
            isOpen={isPaymentModalOpen}
            onClose={handleCancelPaymentModal}
            onSuccess={(ticket, targetView = 'register') => {
              setIsPaymentModalOpen(false);
              setPendingRegistrationData(null);
              setPreservedRegistrationData(null);
              setPaymentModalError('');
              setPaymentModalInvoice('');
              setPaymentModalStep('processing');
              PayStationService.clearPendingSession();
              try {
                localStorage.removeItem('plscf_registration_draft');
              } catch { }
              // Store the just-completed ticket so TicketView can be accessed via header or button
              setActiveTicket(ticket);
              // Remember last registered name for the success banner
              setLastRegisteredName(ticket.fullName || '');
              // Reset the registration form with a fresh key so it is blank & ready for the next student
              setRegistrationFormKey((prev) => prev + 1);
              // Navigate to the target view (defaults to 'register' to keep user on Registration Page)
              handleNavigate(targetView);
            }}
            language={language}
            registrationFee={pendingFees.registrationFee}
            donationAmount={pendingFees.donationAmount}
            totalPayable={pendingFees.totalPayable}
            studentName={pendingRegistrationData.fullName}
            registrationData={pendingRegistrationData}
            initialStep={paymentModalStep}
            initialInvoice={paymentModalInvoice}
            initialErrorMessage={paymentModalError}
          />
        </Suspense>
      )}
    </div>
  );
}
