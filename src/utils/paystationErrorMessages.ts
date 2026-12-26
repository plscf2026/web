import { Language } from '../types';

/**
 * Formats upstream PayStation / bKash / MFS gateway failure reasons into clear
 * bilingual guidance so users understand when a rapid same-amount retry cooldown
 * blocked checkout without deducting funds.
 */
export function formatPayStationGatewayFailureMessage(
  rawReason: string | null | undefined,
  language: Language = 'en',
  outcomeStatus: 'failed' | 'cancelled' | 'expired' = 'failed'
): string {
  const clean = (rawReason || '').trim();
  const normalized = clean.toLowerCase();
  const isBn = language === 'bn';

  if (normalized.includes('duplicate for all transactions') || normalized.includes('duplicate transaction')) {
    return isBn
      ? 'একই পরিমাণের পেমেন্ট পরপর দ্রুত করার কারণে bKash/PayStation সাময়িকভাবে এটি আটকেছে (কোনো টাকা কাটা হয়নি)। অনুগ্রহ করে ৩০–৬০ সেকেন্ড অপেক্ষা করে "আবার চেষ্টা করুন" চাপুন অথবা অন্য পেমেন্ট মাধ্যম ব্যবহার করুন। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে।'
      : 'PayStation/bKash temporarily blocked a rapid back-to-back payment of the same amount (no money was charged). Please wait 30–60 seconds and click "Try Again", or choose another payment method. All your entered details are preserved.';
  }

  if (normalized.includes('incoming token has expired') || normalized.includes('session expired') || outcomeStatus === 'expired') {
    return isBn
      ? 'সময় শেষ হওয়ায় PayStation চেকআউট সেশনটি বাতিল হয়েছে (কোনো টাকা কাটা হয়নি)। আপনার সব তথ্য সংরক্ষিত রয়েছে — অনুগ্রহ করে "আবার চেষ্টা করুন" চাপুন।'
      : 'Your PayStation checkout session expired before completion (no money was charged). All your entered details are preserved — please click "Try Again".';
  }

  if (clean) {
    return isBn
      ? `PayStation গেটওয়েতে পেমেন্ট সম্পন্ন হয়নি (${clean})। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে — অনুগ্রহ করে আবার চেষ্টা করুন।`
      : `Payment was not completed on PayStation gateway (${clean}). All your entered details are preserved — please try again.`;
  }

  if (outcomeStatus === 'cancelled') {
    return isBn
      ? 'PayStation গেটওয়েতে পেমেন্ট বাতিল করা হয়েছে। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে — অনুগ্রহ করে আবার চেষ্টা করুন।'
      : 'Payment was cancelled on PayStation gateway. All your entered details are preserved — please try again.';
  }

  return isBn
    ? 'PayStation গেটওয়েতে পেমেন্ট সম্পন্ন হয়নি বা বাতিল হয়েছে। আপনার পূরণকৃত সব তথ্য সংরক্ষিত রয়েছে — অনুগ্রহ করে আবার চেষ্টা করুন।'
    : 'Payment was not completed or was cancelled on PayStation gateway. All your entered details are preserved — please try again.';
}
