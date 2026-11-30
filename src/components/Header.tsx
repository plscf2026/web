import { useState, useEffect } from 'react';
import {
  Home,
  UserPlus,
  Globe,
  Menu,
  X,
  HeartHandshake,
  Search,
  Bell,
  Image as ImageIcon,
  Info,
} from 'lucide-react';
import { Language, FeeSettings, GovernanceLoadStatus } from '../types';
import { translations } from '../i18n/translations';
import { AppStore } from '../services/store';
import { isGlobalRegistrationOpen, isDonationOpen } from '../utils/rules';

interface HeaderProps {
  language: Language;
  onLanguageChange: (lang: Language) => void;
  activeView: string;
  onNavigate: (view: string) => void;
  feeSettings?: FeeSettings;
  governanceStatus?: GovernanceLoadStatus;
}

export const Header: React.FC<HeaderProps> = ({
  language,
  onLanguageChange,
  activeView,
  onNavigate,
  feeSettings: initialFeeSettings,
  governanceStatus = 'ready',
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [feeSettings, setFeeSettings] = useState<FeeSettings>(
    () => initialFeeSettings || AppStore.getFeeSettings()
  );

  useEffect(() => {
    if (initialFeeSettings) {
      setFeeSettings(initialFeeSettings);
    }
  }, [initialFeeSettings]);

  useEffect(() => {
    const handleSync = (e: any) => {
      if (e.detail) {
        setFeeSettings(e.detail);
      }
    };
    window.addEventListener('plscf_fee_settings_updated', handleSync);
    return () => window.removeEventListener('plscf_fee_settings_updated', handleSync);
  }, []);

  const t = translations[language];

  const handleNav = (view: string) => {
    onNavigate(view);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  interface NavItem {
    id: string;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    highlight?: boolean;
  }

  const isGovernanceReady = governanceStatus === 'ready';

  const rawNavItems: NavItem[] = [
    { id: 'home', label: t.navHome, icon: Home },
    ...(isGovernanceReady && isGlobalRegistrationOpen(feeSettings)
      ? [{ id: 'register', label: t.navRegister, icon: UserPlus, highlight: true }]
      : []),
    ...(isGovernanceReady
      ? [
          {
            id: 'donate',
            label: isDonationOpen(feeSettings)
              ? t.navDonate
              : language === 'bn'
                ? `${t.navDonate} (বন্ধ)`
                : `${t.navDonate} (Closed)`,
            icon: HeartHandshake,
          },
        ]
      : []),
    { id: 'find-ticket', label: t.navFindTicket, icon: Search },
    { id: 'notices', label: t.navNotices, icon: Bell },
    { id: 'gallery', label: t.navGallery, icon: ImageIcon },
    { id: 'about', label: t.navAbout, icon: Info },
  ];

  const navItems = rawNavItems;

  return (
    <header className="sticky top-0 z-50 bg-white/95 backdrop-blur-md border-b border-slate-200/80 shadow-2xs">
      {/* Main Institution Branding Navigation */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between min-h-[4.25rem] py-2 sm:py-0 sm:h-20 gap-3">
          {/* Logo & School Crest */}
          <button
            type="button"
            onClick={() => handleNav('home')}
            aria-label={language === 'bn' ? 'হোম পেজে ফিরুন' : 'Go to home page'}
            className="flex items-center gap-2.5 sm:gap-3.5 cursor-pointer select-none group min-w-0 text-left bg-transparent border-0 p-0"
          >
            <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-full overflow-hidden bg-white p-0.5 shadow-sm group-hover:scale-105 transition-transform duration-200 border border-[#0D2545]/20 ring-2 ring-[#A6824B]/20 shrink-0 flex items-center justify-center">
              <img
                src="/assets/school_logo.png"
                alt="Police Lines School & College Faridpur Crest"
                className="w-full h-full object-contain rounded-full"
                onError={(e) => {
                  (e.target as HTMLImageElement).src = '/assets/school_logo.jpg';
                }}
              />
            </div>

            <div className="min-w-0 pr-1 sm:pr-3">
              <h1 className="text-[13px] sm:text-[15px] font-bold text-[#0D2545] tracking-tight leading-tight group-hover:text-[#0284C7] transition-colors line-clamp-2 sm:line-clamp-none">
                {t.institutionName}
              </h1>
              <p className="text-[10px] sm:text-xs text-[#5B6E87] font-medium flex items-center gap-1.5 mt-0.5 truncate">
                <span>{language === 'bn' ? 'ফরিদপুর • স্থাপিত ১৯৬২' : 'Faridpur • Est. 1962'}</span>
              </p>
            </div>
          </button>

          {/* Desktop Navigation Links */}
          <nav className="hidden lg:flex items-center gap-0.5 xl:gap-1.5 shrink-0">
            {navItems.map((item) => {
              const isActive = activeView === item.id;

              return (
                <button
                  key={item.id}
                  onClick={() => handleNav(item.id)}
                  className={`relative flex items-center gap-1.5 px-2.5 xl:px-3 py-2 text-[12.5px] xl:text-[13px] font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    isActive
                      ? 'text-[#9E7B43] font-bold'
                      : item.highlight
                      ? 'bg-[#0D2545] text-white hover:bg-[#163661] rounded-lg px-3.5 xl:px-4 shadow-2xs'
                      : 'text-[#0D2545] hover:text-[#9E7B43] rounded-lg hover:bg-slate-50'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive && (
                    <span className="absolute bottom-0.5 left-3 right-3 h-[2px] rounded-full bg-[#A6824B]" />
                  )}
                </button>
              );
            })}

            {/* Bilingual Switcher */}
            <button
              onClick={() => onLanguageChange(language === 'en' ? 'bn' : 'en')}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white hover:bg-slate-50 text-[#0D2545] border border-[#0D2545]/30 font-semibold transition-all cursor-pointer text-xs ml-2 hover:border-[#0D2545]"
              aria-label="Toggle language between Bangla and English"
            >
              <Globe className="w-3.5 h-3.5 text-[#0D2545]/80" />
              <span>{t.switchLanguage}</span>
            </button>
          </nav>

          {/* Mobile controls (Language toggle & Hamburger) */}
          <div className="flex lg:hidden items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => onLanguageChange(language === 'en' ? 'bn' : 'en')}
              className="min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-full bg-slate-50 text-[#0D2545] border border-[#0D2545]/25 cursor-pointer whitespace-nowrap active:scale-95 flex items-center gap-1"
            >
              <Globe className="w-3.5 h-3.5 text-[#0D2545]/75" />
              <span>{t.switchLanguage}</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center p-2 rounded-xl text-[#0D2545] hover:bg-slate-100 transition-colors cursor-pointer active:scale-95"
              aria-label="Toggle mobile menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden bg-white border-b border-slate-200 px-4 pt-3 pb-8 space-y-2 shadow-xl animate-in slide-in-from-top-2 duration-150 max-h-[calc(100vh-4.5rem)] overflow-y-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => handleNav(item.id)}
              className={`w-full flex items-center justify-between px-4 py-3 rounded-xl text-left text-sm font-semibold transition-all cursor-pointer ${
                activeView === item.id
                  ? 'bg-[#0D2545] text-white font-bold shadow-xs'
                  : item.highlight
                  ? 'bg-[#0284C7] text-white font-bold'
                  : 'text-[#0D2545] hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {item.icon && <item.icon className="w-4 h-4" />}
                <span>{item.label}</span>
              </div>
              {item.highlight && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white text-[#0284C7] shadow-2xs">
                  {language === 'bn' ? 'যোগ দিন' : 'Join'}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </header>
  );
};
