import { useState, useEffect } from 'react';
import { Clock, AlertTriangle, X, RefreshCw, ChevronRight } from 'lucide-react';
import { Language } from '../types';
import { PayStationService } from '../services/paystation';
import { AppStore } from '../services/store';
import {
  detectAppleWebKitEnvironment,
  getAppleCheckoutNoticeCopy,
} from '../utils/appleBrowserNotice';

/** Maximum age (ms) of a pending session that is still worth recovering */
const MAX_RECOVERY_AGE_MS = 30 * 60 * 1000; // 30 minutes

export interface PaymentRecoveryBannerProps {
  language: Language;
  /** Called when user clicks "Check Status" — should open PaymentModal in verifying step */
  onCheckStatus: (invoiceNumber: string) => void;
  /** Called when banner is dismissed */
  onDismiss?: () => void;
}

/**
 * PaymentRecoveryBanner
 *
 * Shown on app startup when:
 *   1. A pending payment session exists in localStorage (< 30 min old), AND
 *   2. No completed paid registration for that invoice_number is in local AppStore yet, AND
 *   3. Server-side read-only recovery check confirms it has not already been paid or superseded.
 *
 * Distinguishes genuinely unresolved (`processing`) sessions from failed/cancelled
 * gateway attempts so failed payments are not mislabeled as still processing.
 */
export function PaymentRecoveryBanner({
  language,
  onCheckStatus,
  onDismiss,
}: PaymentRecoveryBannerProps) {
  const isBn = language === 'bn';

  const [bannerInvoice, setBannerInvoice] = useState<string | null>(null);
  const [studentName, setStudentName] = useState<string>('');
  const [gatewayOutcome, setGatewayOutcome] = useState<'processing' | 'failed' | 'cancelled' | 'expired'>('processing');
  const [isChecking, setIsChecking] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  // On mount: check if a recent pending session needs recovery & verify with backend
  useEffect(() => {
    let cancelled = false;
    try {
      if (sessionStorage.getItem('plscf_recovery_banner_dismissed') === '1') return;
    } catch {
      /* ignore */
    }

    const session = PayStationService.getPendingSession();
    if (!session?.invoiceNumber) return;

    const createdAt = session.createdAt ? new Date(session.createdAt).getTime() : 0;
    const ageMs = Date.now() - createdAt;
    if (!createdAt || ageMs < 0 || ageMs > MAX_RECOVERY_AGE_MS) return;

    const invoice = session.invoiceNumber;
    const alreadyPaidLocally = AppStore.getRegistrations().some(
      (r) => r.gatewayInvoiceNumber === invoice && r.paymentStatus === 'paid'
    );
    if (alreadyPaidLocally) {
      PayStationService.clearPendingSession();
      return;
    }

    setBannerInvoice(invoice);
    setStudentName(session.formData?.fullName || session.donationData?.donorName || '');

    // Authoritative non-PII check so cross-device paid or already-failed checkouts update accurately
    PayStationService.checkRecoveryStatus(invoice)
      .then((rec) => {
        if (cancelled || !rec?.success) return;
        if (rec.is_paid || rec.is_superseded_by_later_paid) {
          PayStationService.clearPendingSession();
          setBannerInvoice(null);
          return;
        }
        const gw = String(rec.gateway_status || '').toLowerCase().trim();
        if (gw === 'failed' || gw === 'initiation_failed') {
          setGatewayOutcome('failed');
        } else if (gw === 'cancelled' || gw === 'canceled') {
          setGatewayOutcome('cancelled');
        } else if (gw === 'expired') {
          setGatewayOutcome('expired');
        } else {
          setGatewayOutcome('processing');
        }
      })
      .catch(() => {
        /* Keep banner visible safely when offline */
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheckStatus = () => {
    if (!bannerInvoice) return;
    setIsChecking(true);
    onCheckStatus(bannerInvoice);
    setTimeout(() => setIsChecking(false), 2000);
  };

  const handleDismiss = () => {
    setDismissed(true);
    if (gatewayOutcome !== 'processing') {
      PayStationService.clearPendingSession();
    }
    try {
      sessionStorage.setItem('plscf_recovery_banner_dismissed', '1');
    } catch {
      /* ignore */
    }
    onDismiss?.();
  };

  if (dismissed || !bannerInvoice) return null;

  const isTerminalFailure = gatewayOutcome !== 'processing';
  const appleTipCopy = isTerminalFailure
    ? getAppleCheckoutNoticeCopy(detectAppleWebKitEnvironment(), language, 'failure')
    : null;

  return (
    <div
      role="alert"
      aria-live="polite"
      className="no-print fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-[9000] w-[calc(100%-2rem)] max-w-lg"
    >
      <div
        className={`${
          isTerminalFailure
            ? 'bg-rose-50 border-rose-300 shadow-rose-900/10'
            : 'bg-amber-50 border-amber-300 shadow-amber-900/10'
        } border rounded-xl shadow-lg px-4 py-3 flex items-start gap-3`}
      >
        <div
          className={`flex-shrink-0 mt-0.5 w-8 h-8 rounded-full flex items-center justify-center ${
            isTerminalFailure ? 'bg-rose-100' : 'bg-amber-100'
          }`}
        >
          {isTerminalFailure ? (
            <AlertTriangle className="w-4 h-4 text-rose-600" aria-hidden />
          ) : (
            <Clock className="w-4 h-4 text-amber-600" aria-hidden />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <p
            className={`text-sm font-semibold leading-snug ${
              isTerminalFailure ? 'text-rose-900' : 'text-amber-900'
            }`}
          >
            {isTerminalFailure
              ? isBn
                ? '⚠️ পূর্বের পেমেন্ট সম্পন্ন হয়নি'
                : '⚠️ Previous payment was not completed'
              : isBn
              ? '⏳ আপনার পেমেন্ট যাচাইয়ের অপেক্ষায় রয়েছে'
              : '⏳ Payment verification pending'}
          </p>
          {studentName && (
            <p
              className={`text-xs mt-0.5 truncate ${
                isTerminalFailure ? 'text-rose-700' : 'text-amber-700'
              }`}
            >
              {isBn ? `নিবন্ধন: ${studentName}` : `Registration: ${studentName}`}
            </p>
          )}
          <p
            className={`text-xs mt-1 leading-relaxed ${
              isTerminalFailure ? 'text-rose-700' : 'text-amber-600'
            }`}
          >
            {isTerminalFailure
              ? isBn
                ? 'গেটওয়েতে পেমেন্ট ব্যর্থ বা বাতিল হয়েছে। আপনার তথ্য সংরক্ষিত আছে — আবার চেষ্টা করুন।'
                : 'The gateway attempt failed or was cancelled. Your registration details are saved — click below to check or retry.'
              : isBn
              ? 'পেমেন্ট সম্পন্ন হলে স্ট্যাটাস যাচাই করুন — আপনার রেজিস্ট্রেশন নিশ্চিত হবে।'
              : 'If you completed payment, check status to confirm and generate your Registration ID.'}
          </p>
          {appleTipCopy && (
            <p className="text-[11px] text-rose-800 bg-rose-100/70 border border-rose-200 rounded-lg px-2.5 py-1.5 mt-1.5 leading-relaxed">
              <span className="font-bold">{appleTipCopy.title}:</span> {appleTipCopy.body}
            </p>
          )}
          <button
            type="button"
            onClick={handleCheckStatus}
            disabled={isChecking}
            className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold disabled:opacity-60 px-3 py-1.5 rounded-lg transition-colors ${
              isTerminalFailure
                ? 'text-rose-800 bg-rose-100 hover:bg-rose-200'
                : 'text-amber-700 bg-amber-100 hover:bg-amber-200'
            }`}
          >
            {isChecking ? (
              <>
                <RefreshCw className="w-3 h-3 animate-spin" />
                {isBn ? 'যাচাই হচ্ছে...' : 'Checking...'}
              </>
            ) : (
              <>
                {isTerminalFailure
                  ? isBn
                    ? 'বিস্তারিত দেখুন / আবার চেষ্টা করুন'
                    : 'Review & Try Again'
                  : isBn
                  ? 'স্ট্যাটাস যাচাই করুন'
                  : 'Check Payment Status'}
                <ChevronRight className="w-3 h-3" />
              </>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label={isBn ? 'বন্ধ করুন' : 'Dismiss'}
          className={`flex-shrink-0 p-1 rounded-full transition-colors ${
            isTerminalFailure
              ? 'hover:bg-rose-100 text-rose-500 hover:text-rose-700'
              : 'hover:bg-amber-100 text-amber-500 hover:text-amber-700'
          }`}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

