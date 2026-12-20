import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, PenSquare, RotateCcw, SearchCheck, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { Language } from '../types';
import { syncDocumentSeo } from '../utils/seo';
import { SOUVENIR_WRITE_MEMORIES_PATH } from '../utils/navigation';
import {
  DEFAULT_SOUVENIR_FEATURE_FLAGS,
  DEFAULT_SOUVENIR_MEDIA_POLICY,
  DEFAULT_SOUVENIR_READER_SETTINGS,
  SouvenirBookPresentationConfig,
  SouvenirCategory,
  SouvenirChapterModel,
  SouvenirFeatureFlags,
  SouvenirMediaPolicy,
  SouvenirPageAssignmentMeta,
  SouvenirPageModel,
  SouvenirReaderSettings,
  SouvenirSubmission,
  SouvenirVerificationChallenge,
} from '../types/souvenir';
import { SouvenirService } from '../services/souvenirService';
import {
  initSouvenirBook,
  SouvenirBookController,
} from './souvenir/initSouvenirBook';
import { SouvenirMagazineReader } from './souvenir/SouvenirMagazineReader';
import { SouvenirSubmitAndTrack } from './souvenir/SouvenirSubmitAndTrack';
import './souvenir/souvenirBook.css';

const SouvenirStaffLogin = React.lazy(() =>
  import('./souvenir/SouvenirStaffLogin').then((m) => ({ default: m.SouvenirStaffLogin }))
);
const SouvenirStaffPortal = React.lazy(() =>
  import('./souvenir/SouvenirStaffPortal').then((m) => ({ default: m.SouvenirStaffPortal }))
);

export interface SouvenirLocationState {
  subRoute: 'public' | 'staff-login' | 'staff';
  section: 'read' | 'submit' | 'track';
}

export function detectSouvenirLocationState(): SouvenirLocationState {
  if (typeof window === 'undefined') {
    return { subRoute: 'public', section: 'read' };
  }
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  const sp = new URLSearchParams(window.location.search);
  const tabParam = (sp.get('tab') || '').trim().toLowerCase();

  if (
    path.endsWith('/souvenir/staff-login') ||
    path.endsWith('/souvenir-book/staff-login') ||
    tabParam === 'staff-login'
  ) {
    return { subRoute: 'staff-login', section: 'read' };
  }
  if (
    path.endsWith('/souvenir/staff') ||
    path.endsWith('/souvenir-book/staff') ||
    tabParam === 'staff'
  ) {
    return { subRoute: 'staff', section: 'read' };
  }
  if (
    path.endsWith('/souvenir/write-your-memories') ||
    path.endsWith('/souvenir-book/write-your-memories') ||
    tabParam === 'write-your-memories'
  ) {
    return { subRoute: 'public', section: 'submit' };
  }
  if (tabParam === 'track') {
    return { subRoute: 'public', section: 'track' };
  }
  return { subRoute: 'public', section: 'read' };
}

interface SouvenirPageProps {
  language: Language;
  onLanguageChange?: (lang: Language) => void;
}

export function SouvenirPage({ language, onLanguageChange }: SouvenirPageProps) {
  const [localLanguage, setLocalLanguage] = useState<Language>('bn');
  const prevLanguagePropRef = useRef<Language>(language);
  useEffect(() => {
    if (prevLanguagePropRef.current !== language) {
      prevLanguagePropRef.current = language;
      setLocalLanguage(language);
    }
  }, [language]);

  const activeLang: Language = onLanguageChange ? language : localLanguage;
  const isBn = activeLang === 'bn';
  const shellRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<SouvenirBookController | null>(null);
  const latestLangRef = useRef<Language>(activeLang);
  latestLangRef.current = activeLang;

  const handleBookLanguageChange = useCallback(
    (nextLang: Language) => {
      if (latestLangRef.current !== nextLang) {
        latestLangRef.current = nextLang;
        if (onLanguageChange) {
          onLanguageChange(nextLang);
        } else {
          setLocalLanguage(nextLang);
        }
      }
      controllerRef.current?.setLanguage(nextLang);
    },
    [onLanguageChange]
  );

  const [subRoute, setSubRoute] = useState<'public' | 'staff-login' | 'staff'>(
    () => detectSouvenirLocationState().subRoute
  );
  const [activeSection, setActiveSection] = useState<'read' | 'submit' | 'track'>(
    () => detectSouvenirLocationState().section
  );
  const prevActiveSectionRef = useRef<'read' | 'submit' | 'track'>(activeSection);

  const navigatePublicSection = useCallback((target: 'read' | 'submit' | 'track') => {
    setSubRoute('public');
    setActiveSection(target);
    if (typeof window !== 'undefined') {
      const nextUrl =
        target === 'submit'
          ? SOUVENIR_WRITE_MEMORIES_PATH
          : target === 'track'
            ? '/souvenir?tab=track'
            : '/souvenir';
      const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
      const currentUrl = `${currentPath}${window.location.search}`;
      if (currentUrl !== nextUrl) {
        const currentState = window.history.state as { souvenirReaderOpen?: boolean } | null;
        const nextState = { view: 'souvenir', subRoute: 'public', section: target };
        if (currentState?.souvenirReaderOpen) {
          window.history.replaceState(nextState, '', nextUrl);
        } else {
          window.history.pushState(nextState, '', nextUrl);
        }
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const navigateSouvenirSubRoute = (target: 'public' | 'staff-login' | 'staff') => {
    setSubRoute(target);
    if (target === 'public') {
      setActiveSection('read');
    }
    if (typeof window !== 'undefined') {
      const nextPath =
        target === 'staff-login'
          ? '/souvenir/staff-login'
          : target === 'staff'
            ? '/souvenir/staff'
            : '/souvenir';
      const currentUrl = `${window.location.pathname.replace(/\/+$/, '') || '/'}${window.location.search}`;
      if (currentUrl !== nextPath) {
        window.history.pushState({ view: 'souvenir', subRoute: target }, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    const onPop = () => {
      const next = detectSouvenirLocationState();
      setSubRoute(next.subRoute);
      setActiveSection(next.section);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const seoKey =
      subRoute === 'staff-login' || subRoute === 'staff'
        ? 'souvenir-staff'
        : activeSection === 'submit'
          ? 'souvenir-write'
          : 'souvenir';
    syncDocumentSeo(seoKey, activeLang);
  }, [subRoute, activeSection, activeLang]);
  const [featureFlags, setFeatureFlags] = useState<SouvenirFeatureFlags>(DEFAULT_SOUVENIR_FEATURE_FLAGS);
  const [mediaPolicy, setMediaPolicy] = useState<SouvenirMediaPolicy>(DEFAULT_SOUVENIR_MEDIA_POLICY);
  const [categories, setCategories] = useState<SouvenirCategory[]>([]);
  const [captcha, setCaptcha] = useState<SouvenirVerificationChallenge | null>(null);
  const [captchaLoading, setCaptchaLoading] = useState<boolean>(true);
  const [captchaError, setCaptchaError] = useState<string | null>(null);
  const captchaSeqRef = useRef(0);
  const [publishedCount, setPublishedCount] = useState<number>(0);
  const [publishedSubmissions, setPublishedSubmissions] = useState<SouvenirSubmission[]>([]);
  const [publishedChapters, setPublishedChapters] = useState<SouvenirChapterModel[]>([]);
  const [publishedPages, setPublishedPages] = useState<SouvenirPageModel[]>([]);
  const [publishedAssignments, setPublishedAssignments] = useState<SouvenirPageAssignmentMeta[]>([]);
  const [catalogLoading, setCatalogLoading] = useState<boolean>(true);
  const [forceSamplePreview, setForceSamplePreview] = useState<boolean>(false);
  const [highlightedTrackingId, setHighlightedTrackingId] = useState<string | null>(null);
  const [bookConfig, setBookConfig] = useState<SouvenirBookPresentationConfig | null>(null);
  const [readerSettings, setReaderSettings] = useState<SouvenirReaderSettings>(
    DEFAULT_SOUVENIR_READER_SETTINGS
  );
  const bgFetchAbortRef = useRef<AbortController | null>(null);

  const scrollToMagazine = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      const target = document.getElementById('souvenir-magazine-archive');
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }, []);

  const refreshCaptchaOnly = async (): Promise<SouvenirVerificationChallenge | null> => {
    const reqId = ++captchaSeqRef.current;
    setCaptchaLoading(true);
    setCaptchaError(null);
    try {
      const next = await SouvenirService.refreshCaptchaChallenge();
      if (reqId === captchaSeqRef.current) {
        setCaptcha(next);
      }
      return next;
    } catch (err: any) {
      if (reqId === captchaSeqRef.current) {
        setCaptchaError(err?.message || 'Verification challenge could not be loaded.');
      }
      return null;
    } finally {
      if (reqId === captchaSeqRef.current) {
        setCaptchaLoading(false);
      }
    }
  };

  const refreshConfigAndCatalog = async () => {
    const reqId = ++captchaSeqRef.current;
    setCaptchaLoading(true);
    setCatalogLoading(true);
    setCaptchaError(null);
    bgFetchAbortRef.current?.abort();
    const bgAbort = new AbortController();
    bgFetchAbortRef.current = bgAbort;
    try {
      const [cfg, catalog] = await Promise.all([
        SouvenirService.getPublicConfig(),
        SouvenirService.getPublicCatalog({ page: 1, pageSize: 200 }),
      ]);
      setFeatureFlags(cfg.featureFlags);
      setMediaPolicy(cfg.mediaPolicy);
      setCategories(cfg.categories);
      if (cfg.readerSettings) {
        setReaderSettings(cfg.readerSettings);
        controllerRef.current?.setReaderSettings(cfg.readerSettings);
      }
      if (catalog.bookConfig || cfg.bookConfig) {
        setBookConfig(catalog.bookConfig || cfg.bookConfig || null);
      }
      if (reqId === captchaSeqRef.current) {
        if (cfg.captcha?.token) {
          setCaptcha(cfg.captcha);
          setCaptchaError(null);
        } else {
          setCaptcha(null);
          setCaptchaError('Verification challenge could not be loaded.');
        }
      }
      setPublishedCount(Math.max(catalog.total, catalog.items.length));
      setPublishedChapters(catalog.chapters || []);
      setPublishedPages(catalog.pages || []);
      setPublishedAssignments(catalog.pageAssignments || []);
      setPublishedSubmissions(catalog.items || []);

      controllerRef.current?.setPublishedCatalog(
        catalog,
        cfg.categories,
        cfg.featureFlags.show_sample_demo_when_empty
      );

      // Lazily stream remaining published pages in background when > 200 entries exist
      if (catalog.total > catalog.items.length) {
        const totalPages = Math.ceil(catalog.total / 200);
        void (async () => {
          for (let pg = 2; pg <= Math.min(totalPages, 30); pg += 1) {
            if (bgAbort.signal.aborted) return;
            try {
              const nextBatch = await SouvenirService.getPublicCatalog({ page: pg, pageSize: 200 });
              if (bgAbort.signal.aborted || nextBatch.items.length === 0) break;
              setPublishedSubmissions((prev) => {
                const seen = new Set(prev.map((x) => x.id));
                const additions = nextBatch.items.filter((x) => !seen.has(x.id));
                return additions.length > 0 ? [...prev, ...additions] : prev;
              });
              controllerRef.current?.appendPublishedItems(nextBatch.items);
            } catch {
              break;
            }
          }
        })();
      }

      // Deep link support for sharing or audio QR codes: ?read=SUV-2027-XXXXXX
      // Scroll directly to the full story inline on the page — no popup modal!
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const readId = sp.get('read');
        if (readId) {
          setActiveSection('read');
          setForceSamplePreview(false);
          setHighlightedTrackingId(readId);
        }
      }
    } catch (err: any) {
      if (reqId === captchaSeqRef.current) {
        setCaptcha(null);
        setCaptchaError(err?.message || 'Failed to load Souvenir configuration.');
      }
    } finally {
      if (reqId === captchaSeqRef.current) {
        setCaptchaLoading(false);
        setCatalogLoading(false);
      }
    }
  };

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || subRoute !== 'public') return;

    const controller = initSouvenirBook(shell, latestLangRef.current, {
      onRequestSubmitMode: () => navigatePublicSection('submit'),
      onRequestReadMode: () => {
        setForceSamplePreview(false);
        navigatePublicSection('read');
        scrollToMagazine();
      },
      onRequestSampleMode: () => {
        setForceSamplePreview(true);
        navigatePublicSection('read');
        scrollToMagazine();
      },
      onLanguageChange: (nextLang) => handleBookLanguageChange(nextLang),
    });
    controllerRef.current = controller;

    void refreshConfigAndCatalog();

    return () => {
      bgFetchAbortRef.current?.abort();
      controller.destroy();
      controllerRef.current = null;
    };
  }, [subRoute]);

  useEffect(() => {
    if (subRoute !== 'public') {
      void SouvenirService.getPublicConfig()
        .then((cfg) => {
          setCategories(cfg.categories);
          setMediaPolicy(cfg.mediaPolicy);
          setFeatureFlags(cfg.featureFlags);
        })
        .catch(() => undefined);
    }
  }, [subRoute]);

  useEffect(() => {
    controllerRef.current?.setLanguage(activeLang);
  }, [activeLang, activeSection, featureFlags.souvenir_enabled, publishedCount]);

  useEffect(() => {
    const prevSection = prevActiveSectionRef.current;
    prevActiveSectionRef.current = activeSection;
    if (subRoute === 'public' && activeSection === 'submit' && prevSection !== 'submit') {
      void SouvenirService.getPublicConfig()
        .then((cfg) => {
          setFeatureFlags(cfg.featureFlags);
          setMediaPolicy(cfg.mediaPolicy);
          if (cfg.categories.length) setCategories(cfg.categories);
        })
        .catch(() => undefined);
    }
  }, [subRoute, activeSection]);

  if (subRoute === 'staff-login') {
    return (
      <Suspense fallback={<div className="p-12 text-center text-sm font-bold">Loading Staff Login...</div>}>
        <SouvenirStaffLogin
          language={activeLang === 'bn' ? 'bn' : 'en'}
          onLoginSuccess={() => navigateSouvenirSubRoute('staff')}
          onBackToSouvenir={() => navigateSouvenirSubRoute('public')}
        />
      </Suspense>
    );
  }

  if (subRoute === 'staff') {
    return (
      <Suspense fallback={<div className="p-12 text-center text-sm font-bold">Loading Editorial Workspace...</div>}>
        <SouvenirStaffPortal
          language={activeLang === 'bn' ? 'bn' : 'en'}
          onLanguageChange={(nextLang) => handleBookLanguageChange(nextLang)}
          categories={categories}
          mediaPolicy={mediaPolicy}
          onRequireLogin={() => navigateSouvenirSubRoute('staff-login')}
          onBackToSouvenir={() => navigateSouvenirSubRoute('public')}
        />
      </Suspense>
    );
  }

  const desktopArtUrl = bookConfig?.desktopArtworkUrl || '/assets/souvenir/cover/desktop-bg.webp';
  const mobileArtUrl = bookConfig?.mobileArtworkUrl || '/assets/souvenir/cover/mobile-bg.webp';
  const schoolLogoUrl = bookConfig?.schoolLogoUrl || '/assets/school_logo.png';
  const customCampusUrl =
    bookConfig?.schoolPhotoUrl && bookConfig.schoolPhotoUrl !== '/assets/homepage/hero_panorama.jpg'
      ? bookConfig.schoolPhotoUrl
      : null;

  return (
    <div
      ref={shellRef}
      className="souvenir-book-shell"
      data-book-lang={activeLang}
      style={
        {
          '--cover-desktop-art': `url("${desktopArtUrl}")`,
          '--cover-mobile-art': `url("${mobileArtUrl}")`,
        } as React.CSSProperties
      }
    >
      {/* Top Luxury Navy & Gold Souvenir Portal Navigation */}
      <div className="souvenir-portal-nav">
        <div className="souvenir-portal-nav-inner">
          <div className="souvenir-portal-brand">
            <span className="souvenir-portal-laurel" aria-hidden="true">❧</span>
            <span className="souvenir-portal-badge">
              {isBn
                ? bookConfig?.anniversaryTitleBn || '৬৫ বছর পূর্তি স্মরণিকা'
                : bookConfig?.anniversaryTitleEn || '65 Years Souvenir'}
            </span>
            <span className="souvenir-portal-laurel" aria-hidden="true">❧</span>
            {publishedCount > 0 && (
              <span className="souvenir-portal-live-count">
                {isBn ? `${publishedCount}টি প্রকাশিত লেখা` : `${publishedCount} published`}
              </span>
            )}
          </div>

          <nav className="souvenir-section-tabs" aria-label={isBn ? 'স্মরণিকা বিভাগসমূহ' : 'Souvenir Sections'}>
            <button
              type="button"
              onClick={() => navigatePublicSection('submit')}
              aria-pressed={activeSection === 'submit'}
              className="souvenir-section-pill"
              data-nav-write-memories="true"
            >
              <PenSquare className="w-4 h-4" />
              <span>{isBn ? 'স্মরণিকা জমা দিন' : 'Submit Souvenir'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setForceSamplePreview(false);
                navigatePublicSection('read');
                scrollToMagazine();
              }}
              aria-pressed={activeSection === 'read'}
              className="souvenir-section-pill"
              data-nav-read-souvenir="true"
            >
              <BookOpen className="w-4 h-4" />
              <span>{isBn ? 'স্মরণিকা পড়ুন' : 'Read Souvenir'}</span>
            </button>

            <button
              type="button"
              onClick={() => navigatePublicSection('track')}
              aria-pressed={activeSection === 'track'}
              className="souvenir-section-pill"
              data-nav-track-souvenir="true"
            >
              <SearchCheck className="w-4 h-4" />
              <span>{isBn ? 'অবস্থা ও সম্পাদনা' : 'Track & Edit'}</span>
            </button>

            <button
              type="button"
              onClick={() => navigateSouvenirSubRoute('staff-login')}
              className="souvenir-section-pill"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{isBn ? 'কর্মী লগইন' : 'Staff Login'}</span>
            </button>

            <div
              className="language cover-language nav-language"
              role="group"
              data-label="language"
              aria-label={isBn ? 'বইয়ের ভাষা' : 'Book language'}
            >
              <button
                type="button"
                data-language="bn"
                aria-pressed={activeLang === 'bn'}
                onClick={() => handleBookLanguageChange('bn')}
              >
                বাংলা
              </button>
              <button
                type="button"
                data-language="en"
                aria-pressed={activeLang === 'en'}
                onClick={() => handleBookLanguageChange('en')}
              >
                EN
              </button>
            </div>
          </nav>
        </div>
      </div>

      {!featureFlags.souvenir_enabled ? (
        <div className="max-w-2xl mx-auto my-12 p-8 bg-[#faf0dc] border-2 border-[#8c5d37] rounded-2xl text-center text-[#352116]">
          <h2 className="text-xl font-black mb-2">
            {isBn ? 'স্মরণিকা বিভাগ সাময়িকভাবে রক্ষণাবেক্ষণে রয়েছে' : 'Souvenir Portal Temporarily Paused'}
          </h2>
          <p className="text-sm text-[#69523f]">
            {isBn
              ? 'শীঘ্রই প্রকাশিত স্মরণিকা ও জমা কার্যক্রম পুনরায় চালু হবে। ধন্যবাদ।'
              : 'Public Souvenir access has been temporarily paused by the committee.'}
          </p>
        </div>
      ) : (
        <>
          {activeSection === 'submit' && (
            <div className="px-3 sm:px-6 pb-20">
              <SouvenirSubmitAndTrack
                mode="submit"
                language={activeLang}
                categories={categories}
                mediaPolicy={mediaPolicy}
                featureFlags={featureFlags}
                initialCaptcha={captcha}
                captchaLoading={captchaLoading}
                captchaError={captchaError}
                onRefreshCaptchaOnly={refreshCaptchaOnly}
                onRefreshConfig={refreshConfigAndCatalog}
                onSwitchToRead={() => navigatePublicSection('read')}
              />
            </div>
          )}

          {activeSection === 'track' && (
            <div className="px-3 sm:px-6 pb-20">
              <SouvenirSubmitAndTrack
                mode="track"
                language={activeLang}
                categories={categories}
                mediaPolicy={mediaPolicy}
                featureFlags={featureFlags}
                initialCaptcha={captcha}
                captchaLoading={captchaLoading}
                captchaError={captchaError}
                onRefreshCaptchaOnly={refreshCaptchaOnly}
                onRefreshConfig={refreshConfigAndCatalog}
                onSwitchToRead={() => navigatePublicSection('read')}
              />
            </div>
          )}

          <div className="souvenir-stage-wrap" hidden={activeSection !== 'read'}>
        <section
          data-sb-id="cover"
          className="cover cover-heritage-stage"
          aria-labelledby="souvenir-cover-title"
        >
          {/* Layer 1 & 2: Responsive Textured Parchment + Watercolor Campus Board */}
          <div className="cover-board cover-art-board" aria-hidden="true">
            <div className="cover-art-canvas" />
            {customCampusUrl && (
              <div className="cover-custom-campus">
                <img src={customCampusUrl} alt="" />
              </div>
            )}
          </div>

          {/* Layer 4: Realistic 3D Navy Leather Book Spine (Always visible Desktop & Mobile) */}
          <div className="spine navy-leather-spine" aria-hidden="true">
            <div className="spine-grain" />
            <div className="spine-stitching" />
            <div className="spine-bands">
              <div className="spine-ornament">❖</div>
              <i className="spine-band" />
              <div className="spine-ornament">❦</div>
              <i className="spine-band" />
              <div className="spine-ornament">❖</div>
              <i className="spine-band" />
              <div className="spine-ornament">❦</div>
              <i className="spine-band" />
              <div className="spine-ornament">❖</div>
              <i className="spine-band" />
              <div className="spine-ornament">❦</div>
            </div>
          </div>

          {/* Layer 5–7: Mobile Corner Crest + Original Logo + Live HTML Title & Actions */}
          <div className="cover-content cover-layered-content">
            {/* Mobile-only top-left curved navy corner ribbon crest */}
            <div className="cover-mobile-corner-crest" aria-hidden="true">
              <span className="corner-65">{isBn ? '৬৫' : '65'}</span>
              <span className="corner-sub">{isBn ? 'বছরের স্মরণিকা' : 'Years Souvenir'}</span>
              <span className="corner-est">
                {isBn
                  ? !bookConfig?.anniversaryEstEn || bookConfig.anniversaryEstEn === 'ESTD. 1962'
                    ? 'স্থাপিত ১৯৬২'
                    : bookConfig.anniversaryEstEn
                  : bookConfig?.anniversaryEstEn || 'ESTD. 1962'}
              </span>
            </div>

            {/* Layer 5: Original Unaltered Official School Logo */}
            <div className="cover-official-logo-wrap">
              <img
                src={schoolLogoUrl}
                alt="Police Lines School & College, Faridpur — Official Seal"
                className="cover-official-logo"
              />
            </div>

            {/* Desktop Anniversary Laurel Block */}
            <div className="cover-desktop-anniversary">
              <div className="anniversary-row">
                <span className="laurel-wing" aria-hidden="true">🌿</span>
                <div className="anniversary-text-col">
                  <span className="anniversary-years-headline">
                    {isBn ? '৬৫ বছর' : '65 Years'}
                  </span>
                  <span className="anniversary-years-sub">
                    — (
                    {isBn
                      ? (bookConfig?.reunionYear || '1962 — 2027').replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)])
                      : bookConfig?.reunionYear || '1962 — 2027'}
                    ) —
                  </span>
                </div>
                <span className="laurel-wing flipped" aria-hidden="true">🌿</span>
              </div>
            </div>

            {/* Layer 6: Split Serif + Calligraphy Main Title & Ribbon */}
            <div className="cover-title-stack">
              <h1 id="souvenir-cover-title" className="cover-split-heading">
                <span className="title-line-top">
                  {bookConfig?.coverTitleEn && bookConfig.coverTitleEn !== 'The Grand Souvenir Book'
                    ? bookConfig.coverTitleEn
                    : 'The Grand'}
                </span>
                {(!bookConfig?.coverTitleEn || bookConfig.coverTitleEn === 'The Grand Souvenir Book') && (
                  <span className="title-line-script">Souvenir Book</span>
                )}
              </h1>

              <div className="cover-ribbon-wrap">
                <span className="cover-ribbon-banner">
                  <span aria-hidden="true" className="ribbon-arrow">→</span>
                  <span>{bookConfig?.coverTitleBn || 'স্মরণিকা গ্রন্থ'}</span>
                  <span aria-hidden="true" className="ribbon-arrow">←</span>
                </span>
                <span className="cover-ribbon-quill" aria-hidden="true">✒</span>
              </div>
              <p className="cover-institution-line">
                {isBn
                  ? bookConfig?.coverSubtitleBn || 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ১৯৬২–২০২৭'
                  : bookConfig?.coverSubtitleEn || 'Police Lines School & College, Faridpur'}
              </p>
            </div>

            {/* Clear architectural viewport spacing over campus watercolor & Shaheed Minar */}
            <div className="cover-courtyard-window" aria-hidden="true" />

            {/* Layer 7: Live Memory Counter + Functional Gold & Ivory Action Pills */}
            <div className="cover-lower-interactive">
              <div className="cover-counter-divider">
                <span className="counter-rule" aria-hidden="true" />
                <div className="counter-core">
                  <BookOpen className="w-4 h-4 counter-book-icon" aria-hidden="true" />
                  <p
                    data-sb-id="cover-entry-count"
                    className="cover-count"
                    aria-live="polite"
                  />
                </div>
                <span className="counter-rule" aria-hidden="true" />
              </div>

              <div className="cover-actions">
                <button
                  type="button"
                  className="button cover-primary cover-gold-pill"
                  data-open="reader"
                >
                  <BookOpen className="w-4 h-4" />
                  <span data-t="open">{isBn ? 'বই খুলুন' : 'Open the Book'}</span>
                </button>
                <button
                  type="button"
                  className="button cover-secondary cover-ivory-pill"
                  data-open="writer"
                >
                  <PenSquare className="w-4 h-4" />
                  <span data-t="write">{isBn ? 'স্মৃতি লিখুন' : 'Write a Memory'}</span>
                </button>
              </div>

              <button
                type="button"
                className="sample-link cover-sample-cta"
                data-open="sample"
                data-t="sampleOpen"
              >
                {isBn ? 'নমুনা ২০টি স্মৃতি দেখুন ›' : 'Preview 20 sample memories ›'}
              </button>
            </div>
          </div>

          <button
            type="button"
            className="clasp cover-brass-clasp"
            data-open="reader"
            data-label="unlock"
            aria-label="Unlatch and open the book"
          >
            <span />
          </button>
        </section>

        {/* Full-Content Editorial Magazine Reader — EVERY published story visible directly, no clicking or modal */}
        <SouvenirMagazineReader
          language={activeLang}
          submissions={publishedSubmissions}
          categories={categories}
          chapters={publishedChapters}
          pages={publishedPages}
          pageAssignments={publishedAssignments}
          bookConfig={bookConfig}
          showSampleWhenEmpty={featureFlags.show_sample_demo_when_empty}
          forceSamplePreview={forceSamplePreview}
          isLoading={catalogLoading}
          highlightedTrackingId={highlightedTrackingId}
          onWriteMemory={() => navigatePublicSection('submit')}
          onExitSamplePreview={() => setForceSamplePreview(false)}
        />

        <div
          data-sb-id="interior"
          className="interior"
          data-minimal-controls={readerSettings.minimal_reading_controls ? 'true' : 'false'}
          hidden
        >
          {/* Floating / Safe-Area Top-Right Luxury Navy & Gold Close Book Button */}
          <button
            type="button"
            data-sb-id="immersive-close-x"
            className="immersive-close-x"
            aria-label={isBn ? 'বই বন্ধ করুন' : 'Close Book'}
            title={isBn ? 'বই বন্ধ করুন' : 'Close Book'}
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>

          <header className="toolbar">
            <div className="toolbar-primary-group">
              <button
                type="button"
                data-sb-id="close-book"
                className="button bar-button"
                data-label="close"
                aria-label="Return to the cover"
              >
                <span aria-hidden="true">←</span>
                <span data-t="backCover">Cover</span>
              </button>

              <nav className="view-nav" data-label="bookNav" aria-label="Book views">
                <button
                  type="button"
                  data-sb-id="reader-tab"
                  className="button bar-button"
                  data-tab="reader"
                  aria-pressed="true"
                  data-t="read"
                >
                  Read the book
                </button>
                <button
                  type="button"
                  data-sb-id="writer-tab"
                  className="button bar-button"
                  data-tab="writer"
                  aria-pressed="false"
                  data-t="write"
                >
                  Write a memory
                </button>
              </nav>

              <button
                type="button"
                data-sb-id="reader-controls-toggle"
                className="button bar-button minimal-tools-toggle"
                aria-expanded="false"
                aria-label={isBn ? 'পাঠ্য নিয়ন্ত্রণ' : 'Reader controls'}
                title={isBn ? 'পাঠ্য নিয়ন্ত্রণ' : 'Reader controls'}
              >
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="toolbar-right" data-sb-id="toolbar-secondary-tools">
              <button
                type="button"
                data-sb-id="zoom-out"
                className="button bar-button icon-button"
                aria-label={isBn ? 'জুম কমান' : 'Zoom out'}
                title={isBn ? 'জুম কমান' : 'Zoom out'}
              >
                A-
              </button>
              <button
                type="button"
                data-sb-id="zoom-in"
                className="button bar-button icon-button"
                aria-label={isBn ? 'জুম বাড়ান' : 'Zoom in'}
                title={isBn ? 'জুম বাড়ান' : 'Zoom in'}
              >
                A+
              </button>
              <button
                type="button"
                data-sb-id="zoom-reset"
                className="button bar-button icon-button"
                aria-label={isBn ? 'স্বাভাবিক মাপ' : 'Reset zoom'}
                title={isBn ? 'স্বাভাবিক মাপ' : 'Reset zoom'}
                hidden
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span data-sb-id="zoom-readout">100%</span>
              </button>
              <button
                type="button"
                data-sb-id="fullscreen-btn"
                className="button bar-button toolbar-fullscreen-btn"
                data-t="fullscreenEnter"
                aria-label="Fullscreen"
              >
                Fullscreen
              </button>
              <button
                type="button"
                data-sb-id="sound"
                className="button bar-button icon-button"
                aria-pressed="true"
                data-label="mute"
                aria-label="Mute page sounds"
              >
                ♪
              </button>
              <div
                className="language inner-language"
                role="group"
                data-label="language"
                aria-label={isBn ? 'বইয়ের ভাষা' : 'Book language'}
              >
                <button
                  type="button"
                  data-language="bn"
                  aria-pressed={activeLang === 'bn'}
                  onClick={() => handleBookLanguageChange('bn')}
                >
                  বাংলা
                </button>
                <button
                  type="button"
                  data-language="en"
                  aria-pressed={activeLang === 'en'}
                  onClick={() => handleBookLanguageChange('en')}
                >
                  English
                </button>
              </div>
            </div>
          </header>

          <section data-sb-id="reader" className="reader-el">
            <div
              data-sb-id="continue-reading-banner"
              className="continue-reading-banner"
              role="region"
              aria-live="polite"
              hidden
            >
              <p data-sb-id="continue-reading-msg" className="continue-reading-msg" />
              <div className="continue-reading-actions">
                <button
                  type="button"
                  data-sb-id="continue-reading-resume"
                  className="button parchment-button continue-btn-primary"
                />
                <button
                  type="button"
                  data-sb-id="continue-reading-restart"
                  className="button bar-button continue-btn-secondary"
                />
              </div>
            </div>

            <div
              data-sb-id="sample-notice"
              className="sample-notice"
              tabIndex={-1}
              hidden
            >
              <strong data-t="sampleEdition">Sample edition</strong>
              <span data-t="sampleCount">20 fictional memories across four pages</span>
            </div>

            <div data-sb-id="reader-stage" className="reader-stage">
              <div
                data-sb-id="left-edge-stack"
                className="edge-stack left-edge"
                aria-hidden="true"
              />
              <div data-sb-id="reader-zoom-viewport" className="reader-zoom-viewport">
                <div data-sb-id="reader-zoom-surface" className="reader-zoom-surface">
                  <div data-sb-id="book" data-souvenir-book="true" />
                </div>
              </div>
              <div
                data-sb-id="right-edge-stack"
                className="edge-stack right-edge"
                aria-hidden="true"
              />
              <div
                data-sb-id="page-measurer"
                className="page-measurer"
                aria-hidden="true"
              />
            </div>

            <footer className="reader-footer">
              <div className="reader-footer-left">
                <button
                  type="button"
                  data-sb-id="index-button"
                  className="button parchment-button"
                  data-t="indexShort"
                >
                  Index
                </button>
                <select
                  data-sb-id="jump-to-chapter"
                  className="parchment-button jump-chapter-select"
                  aria-label={isBn ? 'অধ্যায়ে যান' : 'Jump to chapter'}
                  hidden
                />
                <select
                  data-sb-id="jump-to-page"
                  className="parchment-button jump-page-select"
                  data-label="jumpToPage"
                  aria-label="Jump to page"
                />
              </div>
              <nav className="page-nav">
                <button
                  type="button"
                  data-sb-id="previous"
                  className="button parchment-button turn-button"
                  data-label="previous"
                  aria-label="Previous page"
                >
                  <span aria-hidden="true">‹</span>
                  <span className="turn-label" data-t="previous">
                    Previous page
                  </span>
                </button>
                <output data-sb-id="folio" aria-live="polite" />
                <button
                  type="button"
                  data-sb-id="next"
                  className="button parchment-button turn-button"
                  data-label="next"
                  aria-label="Next page"
                >
                  <span className="turn-label" data-t="next">
                    Next page
                  </span>
                  <span aria-hidden="true">›</span>
                </button>
              </nav>
            </footer>
          </section>

          <section data-sb-id="writer" hidden>
            <div className="writer-spread">
              <section className="writer-page parchment preview-page">
                <div className="section-mark" aria-hidden="true">
                  ❦
                </div>
                <h2 data-t="preview">Live Inscription Preview</h2>
                <article
                  data-sb-id="inscription-preview"
                  aria-live="polite"
                />
              </section>

              <section className="writer-page parchment form-page">
                <div className="section-mark" aria-hidden="true">
                  ❦
                </div>
                <h2 data-t="write">Write a memory</h2>
                <form
                  data-sb-id="memory-form"
                  className="memory-form-el"
                  noValidate
                >
                  <div className="field-grid">
                    <label>
                      <span data-t="author">Your name</span>
                      <input
                        name="author"
                        type="text"
                        maxLength={90}
                        required
                      />
                    </label>
                    <label>
                      <span data-t="role">Your role</span>
                      <select name="role" required defaultValue="">
                        <option value="" data-t="choose">
                          Choose an option
                        </option>
                        <option value="teacher" data-t="teacher">
                          Teacher
                        </option>
                        <option value="former" data-t="former">
                          Former student
                        </option>
                        <option value="current" data-t="current">
                          Current student
                        </option>
                      </select>
                    </label>
                    <label data-sb-id="batch-field" hidden>
                      <span data-t="batch">Batch year</span>
                      <select name="batch" />
                    </label>
                    <label data-sb-id="class-field" hidden>
                      <span data-t="classLabel">Class</span>
                      <select name="classYear" />
                    </label>
                  </div>

                  <label>
                    <span data-t="memoryTitle">Memory title</span>
                    <input
                      name="title"
                      type="text"
                      maxLength={120}
                      required
                    />
                  </label>

                  <label>
                    <span data-t="memory">Your memory</span>
                    <textarea name="memory" rows={5} required />
                    <span
                      data-sb-id="character-count"
                      className="form-note"
                    />
                  </label>

                  <fieldset className="voice-field">
                    <legend data-t="voiceRecording">Voice recording</legend>
                    <div className="voice-actions">
                      <button
                        type="button"
                        data-sb-id="voice-record"
                        className="button parchment-button"
                        aria-pressed="false"
                        data-t="voiceStart"
                      >
                        Record voice
                      </button>
                      <button
                        type="button"
                        data-sb-id="voice-remove"
                        className="button parchment-button"
                        data-t="voiceRemove"
                        hidden
                      >
                        Remove recording
                      </button>
                      <span
                        data-sb-id="voice-timer"
                        className="voice-timer"
                      />
                    </div>
                    <audio
                      data-sb-id="voice-preview"
                      className="voice-player"
                      controls
                      preload="metadata"
                      hidden
                    />
                    <p
                      data-sb-id="voice-status"
                      className="form-note voice-status"
                      aria-live="polite"
                    />
                    <p className="form-note" data-t="voiceHint">
                      Optional. Record up to 3 minutes.
                    </p>
                  </fieldset>

                  <fieldset data-sb-id="photo-field" className="photo-field">
                    <legend data-t="photos">Photos</legend>
                    <div className="photo-actions">
                      <label className="button parchment-button upload-button">
                        <span data-t="addPhotos">Add photos</span>
                        <input
                          data-sb-id="photo-input"
                          type="file"
                          accept="image/*"
                          multiple
                        />
                      </label>
                      <span className="form-note" data-t="dropPhotos">
                        or drop photos here
                      </span>
                      <span
                        data-sb-id="photo-count"
                        className="form-note"
                      />
                    </div>
                    <div data-sb-id="photo-slots" className="photo-slots" />
                    <p
                      data-sb-id="photo-order-status"
                      className="visually-hidden"
                      aria-live="polite"
                    />
                    <p className="form-note" data-t="photoHint">
                      Add up to five photos at once. The first photo is the main photo.
                    </p>
                    <p
                      id="souvenir-photo-order-hint"
                      data-sb-id="photo-order-hint"
                      className="form-note"
                      data-t="photoOrderHint"
                      hidden
                    >
                      Drag the handles or use the Left and Right arrow keys on a handle to reorder.
                    </p>
                  </fieldset>

                  <fieldset>
                    <legend data-t="category">Wax seal category</legend>
                    <div
                      data-sb-id="seal-options"
                      className="seal-options"
                    />
                  </fieldset>

                  <p
                    data-sb-id="form-status"
                    className="form-status"
                    aria-live="polite"
                  />
                  <button
                    type="submit"
                    className="button submit-button"
                    data-t="save"
                  >
                    Seal and save
                  </button>
                </form>
              </section>
            </div>
          </section>
        </div>

        <dialog data-sb-id="entry-dialog" className="entry-dialog parchment">
          <form method="dialog">
            <button
              type="submit"
              className="button parchment-button dialog-close"
              data-label="closeDialog"
              aria-label="Close"
            >
              ×
            </button>
          </form>
          <article data-sb-id="entry-full" />
        </dialog>

        <dialog
          data-sb-id="sample-index-dialog"
          className="entry-dialog sample-index-dialog parchment"
          aria-labelledby="souvenir-sample-index-title"
        >
          <div className="index-dialog-head">
            <div>
              <p className="section-kicker" data-t="indexKicker">
                Ex Libris
              </p>
              <h2 id="souvenir-sample-index-title" data-t="index">
                Table of Memories
              </h2>
            </div>
            <div className="index-dialog-head-actions">
              <button
                type="button"
                data-sb-id="index-jump-folio1"
                className="button parchment-button index-folio1-btn"
                data-t="jumpIndexPage"
                hidden
              >
                Book Index (I)
              </button>
              <form method="dialog">
                <button
                  type="submit"
                  className="button parchment-button dialog-close"
                  data-label="closeDialog"
                  aria-label="Close"
                >
                  ×
                </button>
              </form>
            </div>
          </div>

          <section
            data-sb-id="index-filter-bar"
            className="index-filter-bar"
            data-label="filterMemories"
            aria-label="Filter Table of Memories"
          >
            <div className="index-search-wrap">
              <span className="index-search-icon" aria-hidden="true">
                ⌕
              </span>
              <input
                type="search"
                data-sb-id="index-search"
                className="index-search-input"
                autoComplete="off"
              />
              <button
                type="button"
                data-sb-id="index-search-clear"
                className="index-search-clear"
                data-label="clearSearch"
                aria-label="Clear search"
                hidden
              >
                ×
              </button>
            </div>

            <div
              data-sb-id="index-role-pills"
              className="index-role-pills"
              role="group"
            />

            <div className="index-select-row">
              <select
                data-sb-id="index-category-select"
                className="index-filter-select"
              />
              <select
                data-sb-id="index-period-select"
                className="index-filter-select"
              />
              <select
                data-sb-id="index-sort-select"
                className="index-filter-select"
              />
              <button
                type="button"
                data-sb-id="index-voice-toggle"
                className="button parchment-button index-voice-pill"
                aria-pressed="false"
                hidden
              />
            </div>

            <div className="index-status-bar">
              <p
                data-sb-id="index-results-meta"
                className="index-results-meta"
                aria-live="polite"
              />
              <button
                type="button"
                data-sb-id="index-reset-filters"
                className="index-reset-btn"
                data-t="resetFilters"
                hidden
              >
                Reset filters
              </button>
            </div>
          </section>

          <div className="index-dialog-body">
            <div data-sb-id="sample-index-list" className="sample-index-list" />
            <div
              data-sb-id="index-empty-state"
              className="index-empty-state"
              hidden
            >
              <p data-t="noFilterMatch">
                No memories match your current filters.
              </p>
              <button
                type="button"
                data-sb-id="index-empty-reset"
                className="button parchment-button"
                data-t="resetFilters"
              >
                Reset filters
              </button>
            </div>
          </div>
        </dialog>

        <audio
          data-sb-id="page-flip-audio"
          src="/assets/souvenir/audio/page-flip.mp3"
          preload="auto"
          aria-hidden="true"
        />
        <audio
          data-sb-id="cover-open-audio"
          src="/assets/souvenir/audio/cover-open.mp3"
          preload="auto"
          aria-hidden="true"
        />
      </div>
        </>
      )}
    </div>
  );
}
