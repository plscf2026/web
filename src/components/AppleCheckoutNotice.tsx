import React from 'react';
import { Info } from 'lucide-react';
import type { Language } from '../types';
import {
  detectAppleWebKitEnvironment,
  getAppleCheckoutNoticeCopy,
} from '../utils/appleBrowserNotice';

export interface AppleCheckoutNoticeProps {
  language: Language;
  variant?: 'tip' | 'failure';
  className?: string;
}

export const AppleCheckoutNotice: React.FC<AppleCheckoutNoticeProps> = ({
  language,
  variant = 'tip',
  className = '',
}) => {
  const env = detectAppleWebKitEnvironment();
  const copy = getAppleCheckoutNoticeCopy(env, language, variant);
  if (!copy) return null;

  const isFailure = variant === 'failure';

  return (
    <div
      className={`rounded-xl border p-3 text-left text-xs leading-relaxed flex items-start gap-2.5 ${
        isFailure
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-sky-50 border-sky-200 text-sky-900'
      } ${className}`}
    >
      <Info
        className={`w-4 h-4 shrink-0 mt-0.5 ${
          isFailure ? 'text-amber-600' : 'text-sky-600'
        }`}
        aria-hidden
      />
      <div className="space-y-0.5">
        <p className="font-bold">{copy.title}</p>
        <p className={isFailure ? 'text-amber-800' : 'text-sky-800'}>
          {copy.body}
        </p>
      </div>
    </div>
  );
};
