import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Lock,
  LogIn,
  ShieldCheck,
} from 'lucide-react';
import { SouvenirService } from '../../services/souvenirService';

interface SouvenirStaffLoginProps {
  language: 'bn' | 'en';
  onLoginSuccess: () => void;
  onBackToSouvenir: () => void;
}

export const SouvenirStaffLogin: React.FC<SouvenirStaffLoginProps> = ({
  language,
  onLoginSuccess,
  onBackToSouvenir,
}) => {
  const isBn = language === 'bn';
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!loginId.trim() || !password) {
      setError(isBn ? 'লগইন আইডি এবং পাসওয়ার্ড দিন।' : 'Please enter your Login ID and password.');
      return;
    }
    setBusy(true);
    try {
      await SouvenirService.staffLogin(loginId.trim(), password);
      onLoginSuccess();
    } catch (err: any) {
      setError(
        err?.message ||
          (isBn
            ? 'লগইন সম্পন্ন করা যায়নি। লগইন আইডি ও পাসওয়ার্ড যাচাই করুন।'
            : 'Unable to sign in. Verify your Login ID and password.')
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-10 bg-gradient-to-b from-[#2b150c] via-[#3c1e12] to-[#1e0f09]">
      <div className="w-full max-w-md bg-[#faf0dc] border-2 border-[#8c5d37] rounded-3xl p-6 sm:p-8 shadow-2xl text-[#352116] space-y-6">
        {/* Branding */}
        <div className="text-center space-y-2 border-b border-[#c9ae87] pb-5">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#732824] text-amber-200 flex items-center justify-center shadow-lg">
            <BookOpen className="w-7 h-7" />
          </div>
          <p className="text-[11px] font-black uppercase tracking-widest text-[#732824]">
            {isBn ? 'পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর • ৬৫ বছর পূর্তি' : 'PLSC Faridpur • 65 Years Reunion'}
          </p>
          <h1 className="text-xl sm:text-2xl font-black text-[#352116]">
            {isBn ? 'স্মরণিকা সম্পাদনা পোর্টাল লগইন' : 'Souvenir Editorial Staff Portal'}
          </h1>
          <p className="text-xs text-[#69523f]">
            {isBn
              ? 'সুপার অ্যাডমিন কর্তৃক প্রদত্ত শিক্ষক ও শিক্ষার্থী কর্মীদের নিরাপদ প্রবেশপথ'
              : 'Dedicated workspace for authorized teacher and student souvenir reviewers'}
          </p>
        </div>

        {error && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs font-bold flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block space-y-1.5 text-xs font-black text-[#352116]">
            <span>{isBn ? 'লগইন আইডি / ইমেইল *' : 'Login ID or Email *'}</span>
            <input
              type="text"
              autoComplete="username"
              required
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              placeholder={isBn ? 'যেমন: teacher.farhana' : 'e.g. teacher.farhana'}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#b89b77] bg-white text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#732824]"
            />
          </label>

          <label className="block space-y-1.5 text-xs font-black text-[#352116]">
            <span>{isBn ? 'পাসওয়ার্ড *' : 'Password *'}</span>
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-[#b89b77] bg-white text-sm font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#732824]"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-2.5 text-[#69523f] hover:text-[#352116] p-0.5"
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl bg-[#732824] hover:bg-[#5c1e1a] text-amber-50 text-sm font-black shadow-lg disabled:opacity-50 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>{busy ? (isBn ? 'যাচাই হচ্ছে...' : 'Signing in...') : isBn ? 'সম্পাদনা পোর্টালে প্রবেশ করুন' : 'Sign In to Editorial Workspace'}</span>
          </button>
        </form>

        <div className="pt-3 border-t border-[#d8be98] space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => setShowHelp((v) => !v)}
              className="inline-flex items-center gap-1 font-bold text-[#732824] hover:underline cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              {isBn ? 'পাসওয়ার্ড ভুলে গেছেন?' : 'Need password reset help?'}
            </button>
            <button
              type="button"
              onClick={onBackToSouvenir}
              className="font-bold text-[#69523f] hover:text-[#352116] hover:underline cursor-pointer"
            >
              {isBn ? '← স্মরণিকা পাতায় ফিরুন' : '← Back to Souvenir'}
            </button>
          </div>

          {showHelp && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-[11px] text-[#4a2f1d] space-y-1">
              <p className="font-bold flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5 text-[#732824]" />
                {isBn ? 'পাসওয়ার্ড রিসেট সহায়তা' : 'Password Reset Assistance'}
              </p>
              <p>
                {isBn
                  ? 'নিরাপত্তার স্বার্থে স্মরণিকা কর্মীদের পাসওয়ার্ড শুধুমাত্র সুপার অ্যাডমিন রিসেট করতে পারেন। অনুগ্রহ করে রিইউনিয়ন সুপার অ্যাডমিনের কাছ থেকে নতুন অস্থায়ী পাসওয়ার্ড সংগ্রহ করুন।'
                  : 'For security, only the Reunion Super Admin can issue a temporary password reset for editorial staff accounts. Please contact the committee Super Admin.'}
              </p>
            </div>
          )}

          <div className="flex items-center justify-center gap-1.5 text-[10px] text-[#69523f] pt-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
            <span>
              {isBn
                ? 'সুরক্ষিত ও সীমিত অ্যাক্সেস — শুধুমাত্র স্মরণিকা সম্পাদনা অনুমোদিত'
                : 'Isolated Editorial Auth — Protected by Database RBAC'}
            </span>
          </div>
          <p className="text-[10px] text-center text-slate-500 flex items-center justify-center gap-1">
            <Lock className="w-3 h-3" />
            {isBn ? 'প্রথমবার লগইনের পর পাসওয়ার্ড পরিবর্তন বাধ্যতামূলক।' : 'Password update required on initial temporary login.'}
          </p>
        </div>
      </div>
    </div>
  );
};
