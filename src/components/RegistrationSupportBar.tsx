import React from 'react';
import { Headphones, Phone } from 'lucide-react';
import type { Language } from '../types';

export interface SupportContact {
  id: string;
  name: string;
  displayPhone: string;
  telHref: string;
  whatsappHref: string;
  photoSrc: string;
}

export const REGISTRATION_SUPPORT_CONTACTS: readonly SupportContact[] = [
  {
    id: 'sagar',
    name: 'Sagar Kumar Saha',
    displayPhone: '01309-026240',
    telHref: 'tel:+8801309026240',
    whatsappHref: 'https://wa.me/8801309026240',
    photoSrc: '/assets/support/sagar-kumar-saha.jpg',
  },
  {
    id: 'shahriar',
    name: 'Shahriar Rafin',
    displayPhone: '01869-793519',
    telHref: 'tel:+8801869793519',
    whatsappHref: 'https://wa.me/8801869793519',
    photoSrc: '/assets/support/shahriar-rafin.jpg',
  },
] as const;

const WhatsAppGlyph: React.FC<{ className?: string }> = ({ className = 'w-3.5 h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M3 21l1.65-3.8a9 9 0 1 1 3.4 2.9L3 21" />
    <path d="M9 10a.5.5 0 0 0 1 0V9a.5.5 0 0 0-1 0v1a5 5 0 0 0 5 5h1a.5.5 0 0 0 0-1h-1a.5.5 0 0 0 0 1" />
  </svg>
);

export interface RegistrationSupportBarProps {
  language: Language;
}

/**
 * Compact, single-strip registration help contact bar placed cleanly between
 * the registration heading and category selector without adding vertical bloat.
 */
export const RegistrationSupportBar: React.FC<RegistrationSupportBarProps> = ({ language }) => {
  const isBn = language === 'bn';

  return (
    <section
      aria-label={isBn ? 'নিবন্ধন সহায়তা যোগাযোগ' : 'Registration support contacts'}
      className="mb-5 rounded-2xl border border-[#BAE6FD] bg-white/95 px-4 py-2.5 shadow-xs sm:px-5 sm:py-3"
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E2EEF8] text-[#0284C7] shrink-0">
            <Headphones className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="text-xs font-bold leading-snug text-[#0F172A] sm:max-w-[145px]">
            {isBn ? 'নিবন্ধনের যেকোনো সাহায্যের জন্য যোগাযোগ করুন' : 'For any registration help, contact'}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-[#E2EEF8] pt-2.5 sm:grid-cols-2 md:flex md:flex-1 md:items-center md:justify-end md:gap-5 md:border-t-0 md:pt-0">
          {REGISTRATION_SUPPORT_CONTACTS.map((contact, idx) => (
            <React.Fragment key={contact.id}>
              <div
                className={`hidden md:block h-9 w-px bg-[#BAE6FD]/80 shrink-0 ${idx === 0 ? '' : ''}`}
                aria-hidden="true"
              />
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-16 w-14 shrink-0 overflow-hidden rounded-xl border border-[#BAE6FD] bg-white shadow-2xs ring-1 ring-[#E2EEF8]">
                  <img
                    src={contact.photoSrc}
                    alt={contact.name}
                    width={56}
                    height={64}
                    loading="eager"
                    decoding="async"
                    className="h-full w-full object-cover object-top"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div>
                    <div className="text-xs font-extrabold leading-tight text-[#0F172A]">
                      {contact.name}
                    </div>
                    <div className="text-[11px] font-medium text-slate-600 tabular-nums">
                      {isBn ? 'ফোন:' : 'Phone:'}{' '}
                      <span className="font-mono font-semibold text-slate-700">{contact.displayPhone}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <a
                      href={contact.telHref}
                      className="inline-flex items-center gap-1 rounded-full bg-[#0284C7] px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-[#0369A1]"
                    >
                      <Phone className="h-3 w-3" aria-hidden="true" />
                      <span>{isBn ? 'কল করুন' : 'Call'}</span>
                    </a>
                    <a
                      href={contact.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-full bg-[#16A34A] px-2.5 py-1 text-[11px] font-bold text-white shadow-2xs transition-colors hover:bg-[#15803D]"
                    >
                      <WhatsAppGlyph className="h-3 w-3" />
                      <span>WhatsApp</span>
                    </a>
                  </div>
                </div>
              </div>
            </React.Fragment>
          ))}
        </div>
      </div>
    </section>
  );
};
