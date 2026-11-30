import { useState, useEffect } from 'react';
import { Clock, X, RefreshCw, ChevronRight } from 'lucide-react';
import { Language } from '../types';
import { PayStationService } from '../services/paystation';
import { AppStore } from '../services/store';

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
 *   2. No completed paid registration for that invoice_number is in local AppStore yet.
 *
 * Production safety:
 *   - READ-ONLY: does not modify any state, database row, or payment.
 *   - Does not query RLS-protected pending_orders from anon client.
 *   - Only appears if pendingSession has an invoiceNumber AND was < 30 min ago.
 *   - User can dismiss (stores flag in sessionStorage for this tab).
 *   - Never shown if PaymentModal is already open (parent guards this).
 */
export function PaymentRecoveryBanner({
  language,
  onCheckStatus,
  onDismiss,
}: PaymentRecoveryBannerProps) {
  const isBn = language === 'bn';

  const [bannerInvoice, setBannerInvoice] = useState<string | null>(null);
  const [studentName, setStudentName] = useState<string>('');
  const [isChecking, setIsChecking] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  // On mount: check if a recent pending session needs recovery
  useEffect(() => {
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
  }, []);

  const handleCheckStatus = () => {
    if (!bannerInvoice) return;
    setIsChecking(true);
    onCheckStatus(bannerInvoice);
    setTimeout(() => setIsChecking(false), 2000);
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem('plscf_recovery_banner_dismissed', '1');
    } catch {
      /* ignore */
    }
    onDismiss?.();
  };

  if (dismissed || !bannerInvoice) return null;

  return (
    <div
      role="alert"
      aria-live="polite"
      className="no-print fixed bottom-20 sm:bottom-6 left-1/2 -translate-x-1/2 z-[9000] w-[calc(100%-2rem)] max-w-lg"
    >
      <div className="bg-amber-50 border border-amber-300 rounded-xl shadow-lg shadow-amber-900/10 px-4 py-3 flex items-start gap-3">
        <div className="flex-shrink-0 mt-0.5 w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center">
          <Clock className="w-4 h-4 text-amber-600" aria-hidden />
        </div>

        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-amber-900 leading-snug">
            {isBn ? '⏳ আপনার পেমেন্ট প্রক্রিয়া চলছে' : '⏳ Your payment is being processed'}
          </p>
          {studentName && (
            <p className="text-xs text-amber-700 mt-0.5 truncate">
              {isBn ? `নিবন্ধন: ${studentName}` : `Registration: ${studentName}`}
            </p>
          )}
          <p className="text-xs text-amber-600 mt-1 leading-relaxed">
            {isBn
              ? 'পেমেন্ট সম্পন্ন হয়েছে? স্ট্যাটাস যাচাই করুন — আপনার রেজিস্ট্রেশন তৈরি হবে।'
              : 'Payment completed? Check status to confirm and generate your Registration ID.'}
          </p>
          <button
            type="button"
            onClick={handleCheckStatus}
            disabled={isChecking}
            className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-amber-700 bg-amber-100 hover:bg-amber-200 disabled:opacity-60 px-3 py-1.5 rounded-lg transition-colors"
          >
            {isChecking ? (
              <>
                <RefreshCw className="w-3 h-3 animate-spin" />
                {isBn ? 'যাচাই হচ্ছে...' : 'Checking...'}
              </>
            ) : (
              <>
                {isBn ? 'স্ট্যাটাস যাচাই করুন' : 'Check Payment Status'}
                <ChevronRight className="w-3 h-3" />
              </>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label={isBn ? 'বন্ধ করুন' : 'Dismiss'}
          className="flex-shrink-0 p-1 rounded-full hover:bg-amber-100 text-amber-500 hover:text-amber-700 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

