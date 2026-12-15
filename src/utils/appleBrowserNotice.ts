import type { Language } from '../types';

export type AppleWebKitEnvironment = 'ios' | 'mac_safari' | null;

/**
 * Detects browsers subject to Apple WebKit / Safari cross-site tracking (ITP)
 * cookie partitioning, which can disrupt third-party gateway return hops
 * (such as bKash -> PayStation) after OTP verification.
 */
export function detectAppleWebKitEnvironment(
  userAgent?: string,
  maxTouchPoints?: number
): AppleWebKitEnvironment {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
      ? navigator.userAgent || ''
      : '';

  if (!ua) return null;

  const touches =
    typeof maxTouchPoints === 'number'
      ? maxTouchPoints
      : typeof navigator !== 'undefined'
      ? Number(navigator.maxTouchPoints || 0)
      : 0;

  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touches > 1)) {
    return 'ios';
  }

  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const hasSafari = /Safari\//i.test(ua);
  const isOtherBrowser = /(Chrome|CriOS|Chromium|Edg|EdgA|EdgiOS|OPR|FxiOS|Firefox|SamsungBrowser|Brave)/i.test(ua);

  if (isMac && hasSafari && !isOtherBrowser) {
    return 'mac_safari';
  }

  return null;
}

export interface AppleCheckoutNoticeCopy {
  title: string;
  body: string;
}

export function getAppleCheckoutNoticeCopy(
  env: AppleWebKitEnvironment,
  language: Language,
  variant: 'tip' | 'failure' = 'tip'
): AppleCheckoutNoticeCopy | null {
  if (!env) return null;
  const isBn = language === 'bn';

  if (env === 'ios') {
    if (variant === 'failure') {
      return {
        title: isBn
          ? 'iPhone / iPad ব্যবহারকারীদের জন্য পরামর্শ'
          : 'Tip for iPhone / iPad Users',
        body: isBn
          ? 'bKash বা OTP যাচাই সফল হওয়ার পরও যদি PayStation গেটওয়েতে পেমেন্ট ব্যর্থ দেখায় (এবং টাকা না কাটে), অনুগ্রহ করে আপনার রেজিস্ট্রেশন তথ্য অক্ষুণ্ণ রেখে Android ফোন বা কম্পিউটারের Chrome ব্রাউজার দিয়ে পেমেন্ট সম্পন্ন করুন — অথবা iPhone Settings → Safari থেকে সাময়িকভাবে "Prevent Cross-Site Tracking" বন্ধ করে পুনরায় চেষ্টা করুন।'
          : 'If PayStation showed "Payment Failed" right after bKash/OTP verification (with no money debited), your entered details remain saved. Please complete payment from an Android device or Desktop Google Chrome — or temporarily turn off "Prevent Cross-Site Tracking" under iPhone Settings → Safari and try again.',
      };
    }
    return {
      title: isBn
        ? 'iPhone / Safari পেমেন্ট নির্দেশনা'
        : 'iPhone / Safari Checkout Note',
      body: isBn
        ? 'iPhone-এর সিকিউরিটি সেটিংসের কারণে কখনো কখনো bKash OTP যাচাইয়ের পর PayStation রিডাইরেক্ট ব্যর্থ হতে পারে। সমস্যা হলে Android বা কম্পিউটার Chrome ব্যবহার করুন (অথবা iPhone Settings → Safari → Prevent Cross-Site Tracking সাময়িকভাবে বন্ধ করুন)।'
        : 'Apple WebKit on iPhone may occasionally block the cross-site redirect from bKash back to PayStation after OTP verification. If checkout fails without debiting, retry on Android/Desktop Chrome or temporarily turn off "Prevent Cross-Site Tracking" in Settings → Safari.',
    };
  }

  // mac_safari
  if (variant === 'failure') {
    return {
      title: isBn
        ? 'Mac Safari ব্যবহারকারীদের জন্য পরামর্শ'
        : 'Tip for Mac Safari Users',
      body: isBn
        ? 'bKash বা OTP যাচাইয়ের পর PayStation গেটওয়েতে পেমেন্ট ব্যর্থ দেখালে (এবং টাকা না কাটলে), আপনার তথ্য সংরক্ষিত রেখে Mac-এ Google Chrome ব্যবহার করে পেমেন্ট করুন — অথবা Safari → Settings → Privacy থেকে সাময়িকভাবে "Prevent cross-site tracking" বন্ধ করে আবার চেষ্টা করুন।'
        : 'If PayStation showed "Payment Failed" right after bKash/OTP verification (with no money debited), your registration details are saved. Try completing payment in Google Chrome on your Mac, or temporarily uncheck "Prevent cross-site tracking" in Safari → Settings → Privacy.',
    };
  }

  return {
    title: isBn
      ? 'Mac Safari পেমেন্ট নির্দেশনা'
      : 'Mac Safari Checkout Note',
    body: isBn
      ? 'Safari ব্রাউজারে bKash OTP যাচাইয়ের পর PayStation রিডাইরেক্ট সমস্যা হলে Google Chrome ব্যবহার করুন অথবা Safari → Settings → Privacy থেকে "Prevent cross-site tracking" সাময়িকভাবে বন্ধ রাখুন।'
      : 'If PayStation fails right after bKash/OTP verification in Safari, switch to Google Chrome on your Mac or temporarily uncheck "Prevent cross-site tracking" in Safari → Settings → Privacy.',
  };
}
