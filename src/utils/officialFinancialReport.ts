/**
 * Police Lines School & College, Faridpur — Official Financial Report Engine
 * Generates a print-quality, bilingual (English / Bangla), A4 portrait
 * institutional financial statement from a single authoritative DB snapshot.
 *
 * Security & Integrity Guarantees:
 * - Zero hardcoded financial values or mock records.
 * - Uses exact integer-poisa arithmetic (zero IEEE-754 drift).
 * - Escapes every dynamic string to prevent HTML/XSS injection.
 * - Never fabricates signatures, approvals, or audit certifications.
 * - Renders Bangla conjuncts & Taka symbol (৳) natively via paged HTML/CSS + vector SVG charts.
 */

import { OfficialFinancialReportData } from '../types/centralFinance';
import { formatBdtExact, toPoisa, fromPoisa } from './centralFinanceRules';

export type ReportLanguage = 'en' | 'bn';

export interface OfficialReportBuildOptions {
  logoDataUrl?: string | null;
  includeWatermark?: boolean;
}

export function escapeReportHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildOfficialReportFilename(eventYear: number, dateIso?: string | null): string {
  const safeDate = (dateIso || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
  return `PLSCF_Grand_Reunion_${eventYear}_Official_Financial_Report_${safeDate}.pdf`;
}

function pctOf(part: number, total: number): string {
  const t = toPoisa(total);
  if (t <= 0) return '0.0%';
  return `${((toPoisa(part) / t) * 100).toFixed(1)}%`;
}

function formatDateTimeDhaka(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return escapeReportHtml(iso);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

function formatMonthLabel(monthKey: string, lang: ReportLanguage): string {
  const [y, m] = monthKey.split('-');
  const idx = Number(m) - 1;
  const enMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const bnMonths = ['জানু', 'ফেব্রু', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টে', 'অক্টো', 'নভে', 'ডিসে'];
  const label = lang === 'bn' ? bnMonths[idx] || m : enMonths[idx] || m;
  return `${label} ${y}`;
}

export function buildExecutiveNarrative(
  data: OfficialFinancialReportData,
  lang: ReportLanguage
): string {
  const inc = data.income;
  const exp = data.expenditure;
  const cf = data.cashFlow;
  const rec = data.reconciliation;
  const liab = data.liabilities;

  const topCat = [...exp.categories]
    .filter((c) => c.totalExpenses > 0)
    .sort((a, b) => b.totalExpenses - a.totalExpenses)[0];

  const periodTextEn = data.meta.isAllTime
    ? `up to ${data.meta.dateTo || data.meta.generatedAtDhaka.slice(0, 10)}`
    : `from ${data.meta.dateFrom} to ${data.meta.dateTo}`;
  const periodTextBn = data.meta.isAllTime
    ? `${data.meta.dateTo || data.meta.generatedAtDhaka.slice(0, 10)} তারিখ পর্যন্ত`
    : `${data.meta.dateFrom} থেকে ${data.meta.dateTo} তারিখ পর্যন্ত`;

  const regTotal = fromPoisa(toPoisa(inc.onlineRegBase) + toPoisa(inc.parentFee) + toPoisa(inc.offlineReg));
  const donTotal = fromPoisa(toPoisa(inc.onlineDonRegLinked) + toPoisa(inc.onlineDonStandalone) + toPoisa(inc.offlineDon));

  if (lang === 'bn') {
    const statusClause = rec.isReconciled
      ? 'সকল হিসাব ডাটাবেসের সাথে সফলভাবে মিলানো (Reconciled) হয়েছে এবং কোনো অমীমাংসিত পার্থক্য নেই।'
      : `সতর্কতা: হিসাব মিলানোর ক্ষেত্রে ${formatBdtExact(rec.unexplainedDifference)} পার্থক্য পরিলক্ষিত হয়েছে (Reconciliation Required)।`;
    const topCatClause = topCat
      ? ` সর্বোচ্চ ব্যয় হয়েছে “${topCat.nameBn}” খাতে (${formatBdtExact(topCat.totalExpenses)})।`
      : '';
    const liabClause =
      liab.totalLiabilities > 0
        ? ` এছাড়া বর্তমানে অপরিশোধিত দায় ও পুনর্ভরণ বাবদ ${formatBdtExact(liab.totalLiabilities)} অপেক্ষমাণ রয়েছে।`
        : ' বর্তমানে কোনো অপরিশোধিত পুনর্ভরণ বা অনুমোদনের অপেক্ষমাণ দায় নেই।';

    return `${data.meta.institutionBn}-এর ${data.meta.eventNameBn} উপলক্ষে ${periodTextBn} মোট গ্রস সংগ্রহ (পেমেন্ট গেটওয়ে চার্জসহ) দাঁড়িয়েছে ${formatBdtExact(inc.grossInclGateway)}। এর মধ্যে রেজিস্ট্রেশন বাবদ ${formatBdtExact(regTotal)} (${inc.onlineRegCount + inc.offlineRegCount}টি লেনদেন), অনুদান বাবদ ${formatBdtExact(donTotal)} এবং অন্যান্য যাচাইকৃত আয় ${formatBdtExact(inc.otherCashIncome)}। পেমেন্ট গেটওয়ে চার্জ ও অনুমোদিত কর্তন বাবদ ${formatBdtExact(inc.totalDeductions)} বাদ দিয়ে মোট নিট আয় হয়েছে ${formatBdtExact(inc.netRevenue)}। এ পর্যন্ত অনুমোদিত মোট ব্যয় হয়েছে ${formatBdtExact(exp.approvedTotal)} (নগদ ${formatBdtExact(exp.cashTotal)}, ব্যাংক ${formatBdtExact(exp.bankTotal)})।${topCatClause} বর্তমানে কমিটির হাতে ব্যবহারযোগ্য মোট তহবিল ${formatBdtExact(rec.totalAvailableBalance)}, যার মধ্যে হাতে থাকা নগদ ${formatBdtExact(cf.cashInHand.closingCash)} এবং ব্যাংক ব্যালেন্স ${formatBdtExact(cf.bankAccount.closingBank)}। এর পাশাপাশি ${formatBdtExact(cf.gateway.remainingPendingSettlement)} পেমেন্ট গেটওয়েতে সেটেলমেন্টের অপেক্ষায় রয়েছে, যা বর্তমানে ব্যবহারযোগ্য তহবিলের বাইরে আলাদা রাখা হয়েছে।${liabClause} ${statusClause}`;
  }

  const statusClauseEn = rec.isReconciled
    ? 'All ledger balances genuinely reconcile with zero unexplained difference.'
    : `Attention: An unexplained reconciliation variance of ${formatBdtExact(rec.unexplainedDifference)} requires review (Reconciliation Required).`;
  const topCatClauseEn = topCat
    ? ` The largest expenditure category was ${topCat.nameEn} (${formatBdtExact(topCat.totalExpenses)}).`
    : '';
  const liabClauseEn =
    liab.totalLiabilities > 0
      ? ` Outstanding financial obligations and pending reimbursements currently total ${formatBdtExact(liab.totalLiabilities)}.`
      : ' There are currently no outstanding reimbursements or unpaid pending expenses.';

  return `For ${data.meta.institutionEn} (${data.meta.eventNameEn}), total gross collections ${periodTextEn} (including payer-paid gateway charges) reached ${formatBdtExact(inc.grossInclGateway)}. This comprises ${formatBdtExact(regTotal)} from registrations (${inc.onlineRegCount + inc.offlineRegCount} transactions), ${formatBdtExact(donTotal)} from donations, and ${formatBdtExact(inc.otherCashIncome)} from other verified receipts. After deducting ${formatBdtExact(inc.totalDeductions)} in gateway charges and approved deductions, total net revenue stands at ${formatBdtExact(inc.netRevenue)}. Total approved expenditure amounted to ${formatBdtExact(exp.approvedTotal)} (Cash: ${formatBdtExact(exp.cashTotal)}, Bank: ${formatBdtExact(exp.bankTotal)}).${topCatClauseEn} Total spendable available balance is currently ${formatBdtExact(rec.totalAvailableBalance)}, consisting of ${formatBdtExact(cf.cashInHand.closingCash)} in Cash in Hand and ${formatBdtExact(cf.bankAccount.closingBank)} in the Bank Account. An additional ${formatBdtExact(cf.gateway.remainingPendingSettlement)} remains pending settlement with the payment gateway and is strictly excluded from spendable funds.${liabClauseEn} ${statusClauseEn}`;
}

function buildDonutSvg(
  segments: Array<{ label: string; value: number; color: string }>,
  centerLabel: string,
  centerValue: string
): string {
  const valid = segments.filter((s) => toPoisa(s.value) > 0);
  const totalPoisa = valid.reduce((sum, s) => sum + toPoisa(s.value), 0);
  const size = 136;
  const cx = size / 2;
  const cy = size / 2;
  const r = 46;
  const strokeW = 20;
  const circumference = 2 * Math.PI * r;

  if (totalPoisa <= 0) {
    return `<div style="display:flex;align-items:center;gap:14px;">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#E2E8F0" stroke-width="${strokeW}" />
        <text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central" font-size="10" fill="#64748B">0.00</text>
      </svg>
      <div style="font-size:10px;color:#64748B;">No data</div>
    </div>`;
  }

  let offset = 0;
  const circles = valid
    .map((s) => {
      const frac = toPoisa(s.value) / totalPoisa;
      const dash = frac * circumference;
      const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${strokeW}" stroke-dasharray="${dash.toFixed(2)} ${circumference.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += dash;
      return seg;
    })
    .join('');

  const legend = valid
    .map((s) => {
      const pct = ((toPoisa(s.value) / totalPoisa) * 100).toFixed(1);
      return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px;font-size:9.5px;">
        <span style="display:flex;align-items:center;gap:5px;color:#1E293B;min-width:0;">
          <span style="width:8px;height:8px;border-radius:2px;background:${s.color};display:inline-block;flex-shrink:0;"></span>
          <span>${escapeReportHtml(s.label)}</span>
        </span>
        <span style="font-weight:700;color:#0F2744;white-space:nowrap;font-variant-numeric:tabular-nums;">${escapeReportHtml(formatBdtExact(s.value))} (${pct}%)</span>
      </div>`;
    })
    .join('');

  return `<div style="display:flex;align-items:center;gap:16px;">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="flex-shrink:0;">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#F1F5F9" stroke-width="${strokeW}" />
      ${circles}
      <text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="8" fill="#64748B" font-weight="600">${escapeReportHtml(centerLabel)}</text>
      <text x="${cx}" y="${cy + 7}" text-anchor="middle" font-size="9.5" fill="#0F2744" font-weight="800">${escapeReportHtml(centerValue)}</text>
    </svg>
    <div style="flex:1;min-width:0;">${legend}</div>
  </div>`;
}

function buildHorizontalBarsSvg(
  items: Array<{ label: string; value: number; color: string }>,
  emptyLabel: string
): string {
  const valid = items.filter((i) => toPoisa(i.value) > 0);
  if (valid.length === 0) {
    return `<div style="font-size:10px;color:#64748B;padding:12px 0;">${escapeReportHtml(emptyLabel)}</div>`;
  }
  const total = valid.reduce((s, i) => s + toPoisa(i.value), 0);
  const maxVal = Math.max(...valid.map((i) => toPoisa(i.value)), 1);

  return valid
    .map((item) => {
      const pct = total > 0 ? ((toPoisa(item.value) / total) * 100).toFixed(1) : '0.0';
      const widthPct = Math.max(2, (toPoisa(item.value) / maxVal) * 100).toFixed(1);
      return `<div style="margin-bottom:7px;">
        <div style="display:flex;justify-content:space-between;font-size:9.5px;margin-bottom:2px;gap:8px;">
          <span style="color:#1E293B;font-weight:600;">${escapeReportHtml(item.label)}</span>
          <span style="color:#0F2744;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums;">${escapeReportHtml(formatBdtExact(item.value))} (${pct}%)</span>
        </div>
        <div style="height:8px;background:#F1F5F9;border-radius:4px;overflow:hidden;">
          <div style="height:100%;width:${widthPct}%;background:${item.color};border-radius:4px;"></div>
        </div>
      </div>`;
    })
    .join('');
}

function buildComparisonSvg(
  bars: Array<{ label: string; value: number; color: string }>
): string {
  const width = 300;
  const height = 148;
  const padL = 12;
  const padR = 12;
  const padB = 34;
  const padT = 22;
  const maxVal = Math.max(...bars.map((b) => Math.max(0, toPoisa(b.value))), 1);
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const slotW = chartW / Math.max(bars.length, 1);
  const barW = Math.min(48, slotW * 0.56);

  const svgBars = bars
    .map((b, idx) => {
      const val = Math.max(0, toPoisa(b.value));
      const h = Math.max(val > 0 ? 4 : 0, (val / maxVal) * chartH);
      const x = padL + idx * slotW + (slotW - barW) / 2;
      const y = padT + chartH - h;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${b.color}" />
        <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="8.2" font-weight="700" fill="#0F2744">${escapeReportHtml(formatBdtExact(b.value))}</text>
        <text x="${(x + barW / 2).toFixed(1)}" y="${(height - 12).toFixed(1)}" text-anchor="middle" font-size="8.2" font-weight="600" fill="#334155">${escapeReportHtml(b.label)}</text>`;
    })
    .join('');

  return `<svg width="100%" viewBox="0 0 ${width} ${height}" style="display:block;">
    <line x1="${padL}" y1="${padT + chartH}" x2="${width - padR}" y2="${padT + chartH}" stroke="#CBD5E1" stroke-width="1" />
    ${svgBars}
  </svg>`;
}

function buildMonthlyTrendSvg(
  trend: Array<{ monthKey: string; income: number; expense: number }>,
  lang: ReportLanguage,
  incomeLabel: string,
  expenseLabel: string
): string {
  if (!trend || trend.length === 0) {
    return `<div style="font-size:10px;color:#64748B;padding:12px 0;">${lang === 'bn' ? 'কোনো মাসিক লেনদেন পাওয়া যায়নি।' : 'No monthly activity recorded in this period.'}</div>`;
  }
  const width = 620;
  const height = 165;
  const padL = 18;
  const padR = 18;
  const padT = 24;
  const padB = 34;
  const maxVal = Math.max(
    ...trend.map((t) => Math.max(toPoisa(t.income), toPoisa(t.expense))),
    1
  );
  const chartW = width - padL - padR;
  const chartH = height - padT - padB;
  const slotW = chartW / trend.length;
  const barW = Math.min(34, slotW * 0.28);

  const items = trend
    .map((t, i) => {
      const cx = padL + i * slotW + slotW / 2;
      const incH = Math.max(toPoisa(t.income) > 0 ? 4 : 0, (toPoisa(t.income) / maxVal) * chartH);
      const expH = Math.max(toPoisa(t.expense) > 0 ? 4 : 0, (toPoisa(t.expense) / maxVal) * chartH);
      const incY = padT + chartH - incH;
      const expY = padT + chartH - expH;
      return `<rect x="${(cx - barW - 3).toFixed(1)}" y="${incY.toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" rx="2.5" fill="#0D6E52" />
        <text x="${(cx - barW / 2 - 3).toFixed(1)}" y="${(incY - 4).toFixed(1)}" text-anchor="middle" font-size="8" font-weight="700" fill="#0D6E52">${escapeReportHtml(formatBdtExact(t.income))}</text>
        <rect x="${(cx + 3).toFixed(1)}" y="${expY.toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" rx="2.5" fill="#991B1B" />
        <text x="${(cx + barW / 2 + 3).toFixed(1)}" y="${(expY - 4).toFixed(1)}" text-anchor="middle" font-size="8" font-weight="700" fill="#991B1B">${escapeReportHtml(formatBdtExact(t.expense))}</text>
        <text x="${cx.toFixed(1)}" y="${(height - 12).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#1E293B">${escapeReportHtml(formatMonthLabel(t.monthKey, lang))}</text>`;
    })
    .join('');

  return `<svg width="100%" viewBox="0 0 ${width} ${height}" style="display:block;">
    <line x1="${padL}" y1="${padT + chartH}" x2="${width - padR}" y2="${padT + chartH}" stroke="#CBD5E1" stroke-width="1" />
    ${items}
  </svg>
  <div style="display:flex;justify-content:center;gap:18px;font-size:9.5px;margin-top:4px;color:#334155;">
    <span><span style="display:inline-block;width:9px;height:9px;background:#0D6E52;border-radius:2px;margin-right:4px;"></span>${escapeReportHtml(incomeLabel)}</span>
    <span><span style="display:inline-block;width:9px;height:9px;background:#991B1B;border-radius:2px;margin-right:4px;"></span>${escapeReportHtml(expenseLabel)}</span>
  </div>`;
}

export function buildOfficialFinancialReportHtml(
  data: OfficialFinancialReportData,
  lang: ReportLanguage,
  options: OfficialReportBuildOptions = {}
): string {
  const isBn = lang === 'bn';
  const m = data.meta;
  const inc = data.income;
  const exp = data.expenditure;
  const cf = data.cashFlow;
  const liab = data.liabilities;
  const rec = data.reconciliation;

  const docTitle = buildOfficialReportFilename(m.eventYear, m.dateTo || m.generatedAtDhaka.slice(0, 10)).replace(/\.pdf$/i, '');
  const institution = isBn ? m.institutionBn : m.institutionEn;
  const eventName = isBn ? m.eventNameBn : m.eventNameEn;
  const periodStr = m.isAllTime
    ? isBn
      ? `সর্বকালীন (${m.dateTo || m.generatedAtDhaka.slice(0, 10)} পর্যন্ত)`
      : `All Time (through ${m.dateTo || m.generatedAtDhaka.slice(0, 10)})`
    : `${m.dateFrom || '—'} → ${m.dateTo || '—'}`;

  const reconBadgeText = rec.isReconciled
    ? isBn
      ? 'মিলানো ও যাচাইকৃত (Reconciled)'
      : 'RECONCILED'
    : isBn
    ? 'সমন্বয় প্রয়োজন (Reconciliation Required)'
    : 'RECONCILIATION REQUIRED';

  const L = isBn
    ? {
        docSubtitle: 'অফিশিয়াল আর্থিক বিবরণী',
        docTagline: 'সমন্বিত আয়, ব্যয় ও তহবিল অবস্থান প্রতিবেদন',
        refNo: 'প্রতিবেদন সূত্র নং',
        period: 'প্রতিবেদন সময়কাল',
        generated: 'তৈরির তারিখ ও সময় (বাংলাদেশ)',
        lastSync: 'সর্বশেষ ডাটাবেস সিঙ্ক',
        reconStatus: 'হিসাব মিলানোর অবস্থা',
        sec1: '১. নির্বাহী আর্থিক সারসংক্ষেপ',
        sec1Sub: 'এক নজরে সম্পূর্ণ আর্থিক অবস্থান ও সহজ বিবরণ',
        kOpening: 'প্রারম্ভিক স্থিতি',
        kGross: 'মোট গ্রস সংগ্রহ',
        kGw: 'গেটওয়ে চার্জ',
        kOtherDed: 'অন্যান্য কর্তন',
        kNetRev: 'মোট নিট আয়',
        kExp: 'মোট অনুমোদিত ব্যয়',
        kCash: 'হাতে থাকা নগদ',
        kBank: 'ব্যাংক ব্যালেন্স',
        kPending: 'গেটওয়েতে বকেয়া (অসেটেলড)',
        kTotalAvail: 'মোট ব্যবহারযোগ্য তহবিল',
        kLiab: 'অপরিশোধিত দায় ও পুনর্ভরণ',
        kSurplus: rec.netSurplusOrDeficit >= 0 ? 'নিট উদ্বৃত্ত' : 'নিট ঘাটতি',
        execSummaryTitle: 'আর্থিক অবস্থার সহজ বিবরণ (বাংলা)',
        sec2: '২. বিস্তারিত আয় বিবরণী',
        sec2Sub: 'সকল যাচাইকৃত সংগ্রহের উৎস-ভিত্তিক হিসাব (ডাবল কাউন্টিং মুক্ত)',
        sl: 'ক্র.',
        source: 'আয়ের উৎস',
        txCount: 'লেনদেন',
        gross: 'গ্রস টাকা',
        ded: 'কর্তন',
        net: 'নিট টাকা',
        pct: 'শতাংশ',
        partA: 'ক. রেজিস্ট্রেশন সংগ্রহ',
        partB: 'খ. অনুদান সংগ্রহ',
        partC: 'গ. অন্যান্য আয় ও অনুমোদিত সমন্বয়',
        subtotal: 'উপ-মোট',
        grandTotalIncome: 'সর্বমোট নিট আয়',
        sec3: '৩. বিস্তারিত ব্যয় বিবরণী',
        sec3Sub: 'ক্যাটাগরি-ভিত্তিক সারসংক্ষেপ ও অনুমোদিত ব্যয়ের পূর্ণাঙ্গ তালিকা',
        catName: 'ব্যয়ের খাত / ক্যাটাগরি',
        cashExp: 'নগদ ব্যয়',
        bankExp: 'ব্যাংক ব্যয়',
        totalExp: 'মোট ব্যয়',
        itemizedTitle: 'অনুমোদিত ব্যয়ের পূর্ণাঙ্গ খতিয়ান',
        date: 'তারিখ',
        voucher: 'ভাউচার / সূত্র',
        purpose: 'উদ্দেশ্য ও বিবরণ',
        vendor: 'বিক্রেতা / প্রাপক',
        method: 'মাধ্যম',
        amount: 'পরিমাণ',
        status: 'অবস্থা',
        receipt: 'রসিদ সূত্র',
        noExpense: 'এই সময়কালে কোনো অনুমোদিত ব্যয় রেকর্ড নেই।',
        sec4: '৪. নগদ প্রবাহ ও তহবিল স্থানান্তর',
        sec4Sub: 'হাতে থাকা নগদ, ব্যাংক হিসাব এবং পেমেন্ট গেটওয়ে বিবরণী',
        cashStmt: 'ক. হাতে থাকা নগদ বিবরণী',
        bankStmt: 'খ. ব্যাংক হিসাব বিবরণী',
        gwStmt: 'গ. পেমেন্ট গেটওয়ে বিবরণী',
        stlSchedule: 'যাচাইকৃত ব্যাংক সেটেলমেন্ট তালিকা',
        transferNote: 'দ্রষ্টব্য: ব্যাংক↔নগদ অভ্যন্তরীণ স্থানান্তর কোনো নতুন আয় বা ব্যয় হিসেবে গণনা করা হয়নি।',
        sec5: '৫. আর্থিক মিলান (Reconciliation) বিবরণী',
        sec5Sub: 'প্রতিটি হিসাবের গাণিতিক সংযোগ ও যাচাইকরণ',
        checkLabel: 'হিসাব যাচাইয়ের বিবরণ',
        expected: 'হিসাবকৃত মান',
        actual: 'লেজার মান',
        diff: 'পার্থক্য',
        result: 'অবস্থা',
        pass: 'মিলিত',
        fail: 'অমিল',
        sec6: '৬. অপরিশোধিত দায়, পুনর্ভরণ ও রিফান্ড',
        sec6Sub: 'প্রকৃত পরিশোধিত ব্যয় থেকে সম্পূর্ণ আলাদাভাবে প্রদর্শিত',
        pendingReimb: 'অপেক্ষমাণ পুনর্ভরণ',
        pendingUnpaid: 'অনুমোদনের অপেক্ষায় / অপরিশোধিত ব্যয়',
        refundedList: 'রিফান্ডকৃত লেনদেন (পেইড আয় থেকে বাদ)',
        noneRecorded: 'এই সময়কালে কোনো রেকর্ড নেই।',
        sec7: '৭. আর্থিক চিত্র ও বিশ্লেষণ',
        sec7Sub: 'আয়, ব্যয় ও তহবিল অবস্থানের প্রিন্ট-উপযোগী গ্রাফ',
        chIncome: 'আয়ের উৎস বিভাজন',
        chExpense: 'ব্যয়ের খাত বিভাজন',
        chComp: 'আয় বনাম ব্যয় তুলনা',
        chFunds: 'নগদ, ব্যাংক ও বকেয়া গেটওয়ে',
        chMonthly: 'মাসিক আর্থিক প্রবণতা',
        sec8: '৮. অফিশিয়াল প্রত্যয়ন ও স্বাক্ষর',
        certHeading: 'আর্থিক বিবরণীর প্রত্যয়নপত্র',
        certBody: rec.isReconciled
          ? `এতদ্বারা প্রত্যয়ন করা যাচ্ছে যে, ${institution}-এর ${eventName} উপলক্ষে প্রস্তুতকৃত এই আর্থিক প্রতিবেদনটি সরাসরি ডাটাবেসের যাচাইকৃত লেনদেনের ভিত্তিতে প্রণীত হয়েছে। প্রতিবেদন সময়কালে (${periodStr}) সকল হিসাব গাণিতিকভাবে মিলানো (Reconciled) রয়েছে। কোনো অনুমাননির্ভর তথ্য বা কৃত্রিম সমন্বয় যুক্ত করা হয়নি।`
          : `এই আর্থিক প্রতিবেদনটি ${institution}-এর ${eventName} উপলক্ষে সরাসরি ডাটাবেস থেকে প্রস্তুত করা হয়েছে। বর্তমানে ${formatBdtExact(rec.unexplainedDifference)} পরিমাণ অমীমাংসিত পার্থক্য থাকায় অনুমোদনের পূর্বে প্রয়োজনীয় হিসাব পর্যালোচনা (Reconciliation Required) আবশ্যক।`,
        sigPrepared: 'প্রস্তুতকারী',
        sigTreasurer: 'কোষাধ্যক্ষ / অর্থ সম্পাদক',
        sigMemberSec: 'সদস্য সচিব',
        sigConvener: 'আহ্বায়ক / সভাপতি',
        sigLine: 'স্বাক্ষর',
        sigName: 'পূর্ণ নাম',
        sigDesig: 'পদবি',
        sigDate: 'তারিখ',
        seal: 'অফিশিয়াল সীলমোহর',
        footerLeft: `${institution} • ${eventName} • ${m.reportRef}`,
        footerPage: 'পৃষ্ঠা ',
        footerOf: ' / ',
        confidential: 'অভ্যন্তরীণ ও কমিটি পর্যালোচনার জন্য প্রস্তুত • গোপনীয় ব্যক্তিগত তথ্য সুরক্ষিত',
        notSpendable: 'ব্যবহারযোগ্য নয়',
      }
    : {
        docSubtitle: 'OFFICIAL FINANCIAL STATEMENT',
        docTagline: 'Consolidated Income, Expenditure & Fund Position',
        refNo: 'Report Reference',
        period: 'Reporting Period',
        generated: 'Generated (Bangladesh Time)',
        lastSync: 'Last Database Sync',
        reconStatus: 'Reconciliation Status',
        sec1: '1. Executive Financial Summary',
        sec1Sub: 'Clear overview of verified event collections, expenditure, and fund position',
        kOpening: 'Opening Balance',
        kGross: 'Total Gross Collection',
        kGw: 'Gateway Charges',
        kOtherDed: 'Other Deductions',
        kNetRev: 'Total Net Revenue',
        kExp: 'Total Expenditure',
        kCash: 'Available Cash in Hand',
        kBank: 'Available Bank Balance',
        kPending: 'Pending Gateway Settlement',
        kTotalAvail: 'Total Available Balance',
        kLiab: 'Outstanding Liabilities',
        kSurplus: rec.netSurplusOrDeficit >= 0 ? 'Net Surplus' : 'Net Deficit',
        execSummaryTitle: 'Executive Narrative Summary',
        sec2: '2. Detailed Income Statement',
        sec2Sub: 'Source-wise verified collections (strictly deduplicated, zero double counting)',
        sl: 'SL',
        source: 'Income Source',
        txCount: 'Tx',
        gross: 'Gross Amount',
        ded: 'Deductions',
        net: 'Net Amount',
        pct: '% Share',
        partA: 'A. Registration Collections',
        partB: 'B. Donation Collections',
        partC: 'C. Other Income & Approved Adjustments',
        subtotal: 'Subtotal',
        grandTotalIncome: 'GRAND TOTAL NET REVENUE',
        sec3: '3. Detailed Expenditure Statement',
        sec3Sub: 'Dynamic category summary and complete itemized approved expense ledger',
        catName: 'Expense Category',
        cashExp: 'Cash',
        bankExp: 'Bank',
        totalExp: 'Total Expenditure',
        itemizedTitle: 'Itemized Approved Expense Ledger',
        date: 'Date',
        voucher: 'Voucher / Ref',
        purpose: 'Purpose & Description',
        vendor: 'Vendor / Recipient',
        method: 'Method',
        amount: 'Amount',
        status: 'Status',
        receipt: 'Receipt Ref',
        noExpense: 'No approved expenditure recorded in this period.',
        sec4: '4. Cash Flow & Fund Movement',
        sec4Sub: 'Cash in Hand, Bank Account, and Payment Gateway settlement statements',
        cashStmt: 'A. Cash in Hand Statement',
        bankStmt: 'B. Bank Account Statement',
        gwStmt: 'C. Payment Gateway Statement',
        stlSchedule: 'Verified Bank Settlements Schedule',
        transferNote: 'Note: Internal Bank↔Cash transfers are presented separately and are never counted as income or expenditure.',
        sec5: '5. Financial Reconciliation Statement',
        sec5Sub: 'Transparent mathematical connection between collections, expenses, and closing balances',
        checkLabel: 'Reconciliation Line / Check',
        expected: 'Computed',
        actual: 'Ledger',
        diff: 'Variance',
        result: 'Status',
        pass: 'Reconciled',
        fail: 'Mismatch',
        sec6: '6. Outstanding Payments & Reimbursements',
        sec6Sub: 'Strictly separated from paid expenditure to prevent duplicate recognition',
        pendingReimb: 'Pending Reimbursements',
        pendingUnpaid: 'Pending / Unpaid Expenses',
        refundedList: 'Refunded Records (Already Excluded from Paid Totals)',
        noneRecorded: 'No records in this period.',
        sec7: '7. Financial Visualizations',
        sec7Sub: 'Print-optimized vector charts derived strictly from live database figures',
        chIncome: 'Income Source Distribution',
        chExpense: 'Expense Category Distribution',
        chComp: 'Income vs Expenditure Comparison',
        chFunds: 'Cash, Bank & Pending Settlement',
        chMonthly: 'Monthly Financial Trend',
        sec8: '8. Official Certification & Signatures',
        certHeading: 'Official Financial Declaration',
        certBody: rec.isReconciled
          ? `This official financial statement for ${institution} (${eventName}) has been generated directly from authoritative, verified database records covering ${periodStr}. All mathematical reconciliation checks genuinely pass with zero unexplained variance. No fabricated entries, signatures, or artificial adjustments have been applied.`
          : `This financial statement for ${institution} (${eventName}) has been generated directly from authoritative database records covering ${periodStr}. An unexplained variance of ${formatBdtExact(rec.unexplainedDifference)} requires formal committee review (Reconciliation Required) prior to final certification.`,
        sigPrepared: 'Prepared By',
        sigTreasurer: 'Treasurer / Finance Secretary',
        sigMemberSec: 'Member Secretary',
        sigConvener: 'Convener / President',
        sigLine: 'Signature',
        sigName: 'Full Name',
        sigDesig: 'Designation',
        sigDate: 'Date',
        seal: 'Official Seal',
        footerLeft: `${institution} • ${eventName} • ${m.reportRef}`,
        footerPage: 'Page ',
        footerOf: ' of ',
        confidential: 'Official Committee Review Document • Sensitive personal & banking details protected',
        notSpendable: 'Not Spendable',
      };

  const narrativeText = buildExecutiveNarrative(data, lang);
  const regTotal = fromPoisa(toPoisa(inc.onlineRegBase) + toPoisa(inc.parentFee) + toPoisa(inc.offlineReg));
  const donTotal = fromPoisa(toPoisa(inc.onlineDonRegLinked) + toPoisa(inc.onlineDonStandalone) + toPoisa(inc.offlineDon));
  const otherTotal = fromPoisa(toPoisa(inc.otherCashIncome) + toPoisa(inc.approvedAdjAdd) - toPoisa(inc.approvedAdjDed));
  const otherDed = fromPoisa(toPoisa(inc.approvedAdjDed));

  // Income rows
  const regRows = [
    { sl: 1, name: isBn ? 'অনলাইন রেজিস্ট্রেশন ফি' : 'Online Registration Fees', count: inc.onlineRegCount, gross: inc.onlineRegBase, ded: 0, net: inc.onlineRegBase },
    { sl: 2, name: isBn ? 'অফলাইন রেজিস্ট্রেশন ফি (হ্যান্ড ক্যাশ)' : 'Offline Registration Fees (Hand Cash)', count: inc.offlineRegCount, gross: inc.offlineReg, ded: 0, net: inc.offlineReg },
    { sl: 3, name: isBn ? 'অভিভাবক / প্যারেন্ট পাস ফি' : 'Parent / Guardian Fees', count: inc.parentFeeCount, gross: inc.parentFee, ded: 0, net: inc.parentFee },
    { sl: 4, name: isBn ? 'অন্যান্য রেজিস্ট্রেশন-সংশ্লিষ্ট সংগ্রহ' : 'Other Registration-related Collections', count: 0, gross: inc.otherReg, ded: 0, net: inc.otherReg },
  ];
  const donRows = [
    { sl: 1, name: isBn ? 'রেজিস্ট্রেশন-লিঙ্কড অনলাইন অনুদান' : 'Registration-linked Online Donations', count: inc.onlineDonRegLinkedCount, gross: inc.onlineDonRegLinked, ded: 0, net: inc.onlineDonRegLinked },
    { sl: 2, name: isBn ? 'স্বতন্ত্র অনলাইন অনুদান' : 'Standalone Online Donations', count: inc.onlineDonStandaloneCount, gross: inc.onlineDonStandalone, ded: 0, net: inc.onlineDonStandalone },
    { sl: 3, name: isBn ? 'অফলাইন নগদ অনুদান (হ্যান্ড ক্যাশ)' : 'Offline Cash Donations (Hand Cash)', count: inc.offlineDonCount, gross: inc.offlineDon, ded: 0, net: inc.offlineDon },
    { sl: 4, name: isBn ? 'প্যাট্রন ও স্পনসরশিপ অনুদান' : 'Patron & Sponsorship Contributions', count: 0, gross: inc.patronSponsorship, ded: 0, net: inc.patronSponsorship },
  ];
  const otherRows = [
    { sl: 1, name: isBn ? 'অন্যান্য যাচাইকৃত নগদ আয়' : 'Additional Verified Income / Misc Receipts', count: inc.otherCashIncomeCount, gross: inc.otherCashIncome, ded: 0, net: inc.otherCashIncome },
    { sl: 2, name: isBn ? 'অনুমোদিত আয় সমন্বয় (সংযোজন − কর্তন)' : 'Approved Income Adjustments (Add − Ded)', count: inc.approvedAdjCount, gross: inc.approvedAdjAdd, ded: inc.approvedAdjDed, net: fromPoisa(toPoisa(inc.approvedAdjAdd) - toPoisa(inc.approvedAdjDed)) },
    { sl: 3, name: isBn ? 'পেমেন্ট গেটওয়ে চার্জ (প্রদানকারী কর্তৃক প্রদত্ত)' : 'PayStation Gateway Charges (pass-through)', count: inc.gatewayChargesRegCount, gross: inc.gatewayChargesOnReg, ded: inc.gatewayChargesOnReg, net: 0 },
  ];

  // SVG Charts
  const incomeChart = buildDonutSvg(
    [
      { label: isBn ? 'অনলাইন রেজিস্ট্রেশন' : 'Online Reg.', value: fromPoisa(toPoisa(inc.onlineRegBase) + toPoisa(inc.parentFee)), color: '#0F2744' },
      { label: isBn ? 'অফলাইন রেজিস্ট্রেশন' : 'Offline Reg.', value: inc.offlineReg, color: '#1E40AF' },
      { label: isBn ? 'অনলাইন অনুদান' : 'Online Don.', value: fromPoisa(toPoisa(inc.onlineDonRegLinked) + toPoisa(inc.onlineDonStandalone)), color: '#B08D57' },
      { label: isBn ? 'অফলাইন অনুদান' : 'Offline Don.', value: inc.offlineDon, color: '#0D6E52' },
      { label: isBn ? 'অন্যান্য আয়' : 'Other Income', value: inc.otherCashIncome, color: '#64748B' },
    ],
    isBn ? 'নিট আয়' : 'NET',
    formatBdtExact(inc.netRevenue)
  );

  const expenseBars = exp.categories
    .filter((c) => c.totalExpenses > 0)
    .sort((a, b) => b.totalExpenses - a.totalExpenses)
    .map((c, idx) => {
      const palette = ['#0F2744', '#0D6E52', '#B08D57', '#334155', '#991B1B', '#1D4ED8'];
      return {
        label: isBn ? c.nameBn : c.nameEn,
        value: c.totalExpenses,
        color: palette[idx % palette.length],
      };
    });
  const expenseChart = buildHorizontalBarsSvg(expenseBars, isBn ? 'কোনো অনুমোদিত ব্যয় নেই।' : 'No approved expenditure yet.');

  const comparisonChart = buildComparisonSvg([
    { label: isBn ? 'নিট আয়' : 'Net Revenue', value: inc.netRevenue, color: '#0D6E52' },
    { label: isBn ? 'অনুমোদিত ব্যয়' : 'Expenditure', value: exp.approvedTotal, color: '#991B1B' },
    { label: isBn ? 'ব্যবহারযোগ্য' : 'Available', value: rec.totalAvailableBalance, color: '#0F2744' },
  ]);

  const fundChart = buildDonutSvg(
    [
      { label: isBn ? 'নগদ (হাতে)' : 'Cash in Hand', value: cf.cashInHand.closingCash, color: '#0D6E52' },
      { label: isBn ? 'ব্যাংক ব্যালেন্স' : 'Bank Balance', value: cf.bankAccount.closingBank, color: '#0F2744' },
      { label: `${isBn ? 'গেটওয়ে বকেয়া' : 'Pending GW'} (${L.notSpendable})`, value: cf.gateway.remainingPendingSettlement, color: '#B08D57' },
    ],
    isBn ? 'মোট অবস্থান' : 'TOTAL',
    formatBdtExact(fromPoisa(toPoisa(rec.totalAvailableBalance) + toPoisa(cf.gateway.remainingPendingSettlement)))
  );

  const monthlyChart = buildMonthlyTrendSvg(
    data.monthlyTrend,
    lang,
    isBn ? 'নিট আয়' : 'Net Income',
    isBn ? 'অনুমোদিত ব্যয়' : 'Approved Expense'
  );

  const renderIncomeRows = (rows: typeof regRows) =>
    rows
      .map(
        (r) => `<tr>
          <td class="c">${r.sl}</td>
          <td>${escapeReportHtml(r.name)}</td>
          <td class="c mono">${r.count}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(r.gross))}</td>
          <td class="r mono ${r.ded > 0 ? 'warn' : ''}">${r.ded > 0 ? '-' : ''}${escapeReportHtml(formatBdtExact(r.ded))}</td>
          <td class="r mono b">${escapeReportHtml(formatBdtExact(r.net))}</td>
          <td class="r mono">${escapeReportHtml(pctOf(r.net, inc.netRevenue))}</td>
        </tr>`
      )
      .join('');

  const categoryRowsHtml = exp.categories
    .map(
      (c, i) => `<tr>
        <td class="c">${i + 1}</td>
        <td>${escapeReportHtml(isBn ? c.nameBn : c.nameEn)}</td>
        <td class="c mono">${c.txCount}</td>
        <td class="r mono">${escapeReportHtml(formatBdtExact(c.cashExpenses))}</td>
        <td class="r mono">${escapeReportHtml(formatBdtExact(c.bankExpenses))}</td>
        <td class="r mono b">${escapeReportHtml(formatBdtExact(c.totalExpenses))}</td>
        <td class="r mono">${escapeReportHtml(pctOf(c.totalExpenses, exp.approvedTotal))}</td>
      </tr>`
    )
    .join('');

  const expenseItemsHtml =
    exp.items.length === 0
      ? `<tr><td colspan="10" class="c muted" style="padding:14px;">${escapeReportHtml(L.noExpense)}</td></tr>`
      : exp.items
          .map(
            (item, idx) => `<tr>
              <td class="c">${idx + 1}</td>
              <td class="mono nw">${escapeReportHtml(item.expenseDate)}</td>
              <td class="mono b nw">${escapeReportHtml(item.expenseCode)}${item.reference ? `<div class="sub">${escapeReportHtml(item.reference)}</div>` : ''}</td>
              <td>${escapeReportHtml(isBn ? item.categoryNameBn : item.categoryNameEn)}</td>
              <td><div class="b">${escapeReportHtml(isBn ? item.titleBn : item.title)}</div><div class="sub">${escapeReportHtml(isBn ? item.descriptionBn : item.description)}</div></td>
              <td>${escapeReportHtml(item.vendorName)}</td>
              <td class="c nw">${escapeReportHtml(item.paymentMethod.replace(/_/g, ' '))}</td>
              <td class="r mono b nw">${escapeReportHtml(formatBdtExact(item.amount))}</td>
              <td class="c nw"><span class="pill ok">${escapeReportHtml(item.status)}</span></td>
              <td class="c mono nw">${item.receiptCode ? escapeReportHtml(item.receiptCode) : item.receiptMissing ? (isBn ? 'অনুপস্থিত' : 'Missing') : '—'}</td>
            </tr>`
          )
          .join('');

  const settlementRowsHtml =
    cf.settlementRows.length === 0
      ? `<tr><td colspan="6" class="c muted" style="padding:10px;">${escapeReportHtml(L.noneRecorded)}</td></tr>`
      : cf.settlementRows
          .map(
            (s) => `<tr>
              <td class="mono nw">${escapeReportHtml(s.date)}</td>
              <td class="mono b nw">${escapeReportHtml(s.code)}</td>
              <td>${escapeReportHtml(s.description)}${s.bankAccountLabel ? `<div class="sub">${escapeReportHtml(s.bankAccountLabel)}</div>` : ''}</td>
              <td class="r mono">${escapeReportHtml(formatBdtExact(s.gatewayFeeDeducted))}</td>
              <td class="r mono b">${escapeReportHtml(formatBdtExact(s.amount))}</td>
              <td class="c"><span class="pill ${s.reconciled ? 'ok' : 'warn'}">${s.reconciled ? (isBn ? 'মিলিত' : 'Verified') : (isBn ? 'অমিল' : 'Review')}</span></td>
            </tr>`
          )
          .join('');

  const reconChecks = [
    {
      label: isBn
        ? 'মোট গ্রস সংগ্রহ − মোট কর্তন = মোট নিট আয়'
        : 'Gross Collection − Total Deductions = Net Revenue',
      expected: fromPoisa(toPoisa(inc.grossInclGateway) - toPoisa(inc.totalDeductions)),
      actual: inc.netRevenue,
      diff: rec.revenueIdentityDiff,
    },
    {
      label: isBn
        ? 'হাতে থাকা নগদ (সমাপনী) বনাম অনুমোদিত লেজার'
        : 'Cash in Hand (Closing) vs Authoritative Ledger',
      expected: cf.cashInHand.closingCash,
      actual: rec.authoritative ? rec.authoritative.availableCashBalance : cf.cashInHand.closingCash,
      diff: rec.cashLedgerDiff,
    },
    {
      label: isBn
        ? 'ব্যাংক ব্যালেন্স (সমাপনী) বনাম অনুমোদিত লেজার'
        : 'Bank Balance (Closing) vs Authoritative Ledger',
      expected: cf.bankAccount.closingBank,
      actual: rec.authoritative ? rec.authoritative.availableBankBalance : cf.bankAccount.closingBank,
      diff: rec.bankLedgerDiff,
    },
    {
      label: isBn
        ? 'মোট ব্যবহারযোগ্য তহবিল = নগদ + ব্যাংক'
        : 'Total Available Balance = Cash + Bank',
      expected: fromPoisa(toPoisa(cf.cashInHand.closingCash) + toPoisa(cf.bankAccount.closingBank)),
      actual: rec.totalAvailableBalance,
      diff: rec.availableBalanceDiff,
    },
    {
      label: isBn
        ? 'বকেয়া গেটওয়ে সেটেলমেন্ট (ব্যবহারযোগ্য থেকে আলাদা)'
        : 'Pending Gateway Settlement (Separate from Available)',
      expected: cf.gateway.remainingPendingSettlement,
      actual: rec.authoritative ? rec.authoritative.pendingSettlement : cf.gateway.remainingPendingSettlement,
      diff: rec.pendingGatewayDiff,
    },
  ];

  const reconChecksHtml = reconChecks
    .map((chk) => {
      const ok = Math.abs(chk.diff) <= 0.01;
      return `<tr>
        <td>${escapeReportHtml(chk.label)}</td>
        <td class="r mono">${escapeReportHtml(formatBdtExact(chk.expected))}</td>
        <td class="r mono">${escapeReportHtml(formatBdtExact(chk.actual))}</td>
        <td class="r mono ${ok ? '' : 'err b'}">${escapeReportHtml(formatBdtExact(chk.diff))}</td>
        <td class="c"><span class="pill ${ok ? 'ok' : 'err'}">${ok ? escapeReportHtml(L.pass) : escapeReportHtml(L.fail)}</span></td>
      </tr>`;
    })
    .join('');

  const logoImg = options.logoDataUrl
    ? `<img src="${escapeReportHtml(options.logoDataUrl)}" alt="PLSCF Crest" style="width:54px;height:54px;object-fit:contain;border-radius:8px;border:1px solid #CBD5E1;padding:2px;background:#fff;" />`
    : `<div style="width:54px;height:54px;border-radius:8px;background:#0F2744;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:14px;">PLSCF</div>`;

  const watermarkHtml =
    options.includeWatermark && options.logoDataUrl
      ? `<div class="watermark"><img src="${escapeReportHtml(options.logoDataUrl)}" alt="" /></div>`
      : '';

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<title>${escapeReportHtml(docTitle)}</title>
<style>
  @page {
    size: A4 portrait;
    margin: 13mm 11mm 16mm 11mm;
    @bottom-left {
      content: "${escapeReportHtml(L.footerLeft)}";
      font-size: 7.5pt;
      color: #64748B;
      font-family: "Noto Sans Bengali", "Hind Siliguri", "Kohinoor Bangla", "Nirmala UI", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    @bottom-right {
      content: "${escapeReportHtml(L.footerPage)}" counter(page) "${escapeReportHtml(L.footerOf)}" counter(pages);
      font-size: 7.5pt;
      color: #334155;
      font-weight: 700;
      font-family: "Noto Sans Bengali", "Hind Siliguri", "Kohinoor Bangla", "Nirmala UI", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #0F172A;
    font-family: "Noto Sans Bengali", "Hind Siliguri", "Kohinoor Bangla", "Nirmala UI", "SolaimanLipi", "Kalpurush", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 9.2pt;
    line-height: 1.42;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .page-sheet {
    position: relative;
    padding: 0;
    background: #fff;
  }
  .watermark {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    z-index: 0;
    opacity: 0.04;
  }
  .watermark img {
    width: 300px;
    height: 300px;
    object-fit: contain;
  }
  .content {
    position: relative;
    z-index: 1;
  }
  .letterhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    padding-bottom: 10px;
    border-bottom: 2.5px solid #0F2744;
    margin-bottom: 8px;
  }
  .lh-left { display: flex; align-items: center; gap: 12px; }
  .lh-inst { font-size: 14.5pt; font-weight: 800; color: #0F2744; letter-spacing: -0.01em; line-height: 1.2; }
  .lh-event { font-size: 10.5pt; font-weight: 700; color: #B08D57; margin-top: 2px; }
  .lh-title { font-size: 11.5pt; font-weight: 800; color: #0D6E52; margin-top: 3px; letter-spacing: 0.02em; }
  .lh-sub { font-size: 8.5pt; color: #475569; margin-top: 1px; }
  .badge-recon {
    display: inline-block;
    padding: 5px 10px;
    border-radius: 4px;
    font-size: 8pt;
    font-weight: 800;
    letter-spacing: 0.03em;
    border: 1.5px solid;
    white-space: nowrap;
  }
  .badge-ok { background: #ECFDF5; color: #065F46; border-color: #0D6E52; }
  .badge-warn { background: #FEF2F2; color: #991B1B; border-color: #991B1B; }
  .meta-bar {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
    background: #F8FAFC;
    border: 1px solid #CBD5E1;
    border-left: 3px solid #B08D57;
    padding: 7px 10px;
    border-radius: 3px;
    margin-bottom: 12px;
    font-size: 7.8pt;
  }
  .meta-bar .ml { color: #64748B; font-weight: 600; display: block; text-transform: uppercase; font-size: 6.7pt; }
  .meta-bar .mv { color: #0F2744; font-weight: 700; font-variant-numeric: tabular-nums; }
  .sec-head {
    margin-top: 14px;
    margin-bottom: 7px;
    padding: 5px 9px;
    background: #0F2744;
    color: #fff;
    border-left: 4px solid #B08D57;
    border-radius: 2px;
    break-after: avoid;
    page-break-after: avoid;
  }
  .sec-head h2 { margin: 0; font-size: 10.2pt; font-weight: 800; }
  .sec-head p { margin: 1px 0 0; font-size: 7.5pt; color: #CBD5E1; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 7px;
    margin-bottom: 10px;
  }
  .kpi-card {
    border: 1px solid #CBD5E1;
    border-top: 2.5px solid #0F2744;
    border-radius: 3px;
    padding: 7px 8px;
    background: #fff;
    break-inside: avoid;
  }
  .kpi-card.emerald { border-top-color: #0D6E52; background: #F0FDF4; }
  .kpi-card.navy { border-top-color: #0F2744; background: #F1F5F9; }
  .kpi-card.gold { border-top-color: #B08D57; background: #FFFBEB; }
  .kpi-card.crimson { border-top-color: #991B1B; background: #FEF2F2; }
  .kpi-label { font-size: 6.9pt; font-weight: 700; color: #475569; text-transform: uppercase; line-height: 1.25; }
  .kpi-val { font-size: 11.2pt; font-weight: 800; color: #0F2744; font-variant-numeric: tabular-nums; margin-top: 2px; white-space: nowrap; }
  .narrative {
    border: 1px solid #CBD5E1;
    border-left: 3.5px solid #0D6E52;
    background: #F8FAFC;
    padding: 10px 12px;
    border-radius: 3px;
    margin-bottom: 11px;
    break-inside: avoid;
  }
  .narrative-title { font-size: 8.5pt; font-weight: 800; color: #0F2744; margin-bottom: 4px; text-transform: uppercase; }
  .narrative p { margin: 0; font-size: 8.7pt; color: #1E293B; line-height: 1.55; text-align: justify; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin-bottom: 9px;
    font-size: 8pt;
  }
  thead { display: table-header-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  th {
    background: #E2E8F0;
    color: #0F2744;
    font-weight: 800;
    border: 1px solid #CBD5E1;
    padding: 5px 6px;
    text-align: left;
    font-size: 7.4pt;
  }
  td {
    border: 1px solid #E2E8F0;
    padding: 4.5px 6px;
    vertical-align: top;
    color: #1E293B;
  }
  tbody tr:nth-child(even) { background: #F8FAFC; }
  tr.subrow td { background: #F1F5F9 !important; font-weight: 700; color: #0F2744; border-top: 1px solid #94A3B8; }
  tr.totalrow td { background: #0F2744 !important; color: #fff !important; font-weight: 800; font-size: 8.5pt; border-color: #0F2744; }
  tr.parthead td { background: #EFF6FF !important; color: #0F2744; font-weight: 800; font-size: 7.9pt; border-left: 3px solid #0F2744; }
  .r { text-align: right; }
  .c { text-align: center; }
  .b { font-weight: 700; }
  .nw { white-space: nowrap; }
  .mono { font-variant-numeric: tabular-nums; }
  .sub { font-size: 6.9pt; color: #64748B; margin-top: 1px; font-weight: 400; }
  .muted { color: #64748B; }
  .warn { color: #92400E; }
  .err { color: #991B1B; }
  .pill { display: inline-block; padding: 1.5px 5px; border-radius: 3px; font-size: 6.7pt; font-weight: 800; border: 1px solid; }
  .pill.ok { background: #ECFDF5; color: #065F46; border-color: #A7F3D0; }
  .pill.warn { background: #FFFBEB; color: #92400E; border-color: #FDE68A; }
  .pill.err { background: #FEF2F2; color: #991B1B; border-color: #FECACA; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 9px; margin-bottom: 8px; }
  .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; margin-bottom: 8px; }
  .chart-card {
    border: 1px solid #CBD5E1;
    border-radius: 4px;
    padding: 9px 10px;
    background: #fff;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .chart-title {
    font-size: 8.2pt;
    font-weight: 800;
    color: #0F2744;
    border-bottom: 1px solid #E2E8F0;
    padding-bottom: 4px;
    margin-bottom: 7px;
  }
  .note-box {
    font-size: 7.5pt;
    color: #475569;
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-left: 3px solid #B08D57;
    padding: 6px 9px;
    border-radius: 2px;
    margin: 6px 0 10px;
    break-inside: avoid;
  }
  .page-break { page-break-before: always; break-before: page; }
  .cert-box {
    border: 1.5px solid #0F2744;
    background: #F8FAFC;
    padding: 13px 16px;
    border-radius: 4px;
    margin-top: 10px;
    break-inside: avoid;
  }
  .sig-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 18px 24px;
    margin-top: 26px;
    break-inside: avoid;
  }
  .sig-box {
    border: 1px solid #CBD5E1;
    border-radius: 4px;
    padding: 10px 12px;
    background: #fff;
    break-inside: avoid;
  }
  .sig-space { height: 42px; border-bottom: 1px dashed #64748B; margin-bottom: 5px; }
  .sig-role { font-size: 8.8pt; font-weight: 800; color: #0F2744; margin-bottom: 4px; }
  .sig-meta { font-size: 7.5pt; color: #475569; line-height: 1.55; }
  .seal-box {
    margin-top: 20px;
    border: 1.5px dashed #94A3B8;
    border-radius: 6px;
    height: 78px;
    width: 190px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 8pt;
    font-weight: 700;
    color: #64748B;
    margin-left: auto;
    margin-right: auto;
  }
  .doc-footer-note {
    margin-top: 14px;
    padding-top: 8px;
    border-top: 1px solid #CBD5E1;
    font-size: 7.3pt;
    color: #64748B;
    text-align: center;
  }
  @media screen {
    body { background: #E2E8F0; padding: 14px; }
    .page-sheet {
      max-width: 210mm;
      margin: 0 auto;
      padding: 12mm 11mm;
      box-shadow: 0 4px 20px rgba(15, 39, 68, 0.14);
      border-radius: 4px;
    }
  }
</style>
</head>
<body>
${watermarkHtml}
<div class="page-sheet">
  <div class="content">
    <!-- INSTITUTIONAL LETTERHEAD -->
    <div class="letterhead">
      <div class="lh-left">
        ${logoImg}
        <div>
          <div class="lh-inst">${escapeReportHtml(institution)}</div>
          <div class="lh-event">${escapeReportHtml(eventName)}</div>
          <div class="lh-title">${escapeReportHtml(L.docSubtitle)}</div>
          <div class="lh-sub">${escapeReportHtml(L.docTagline)}</div>
        </div>
      </div>
      <div style="text-align:right;">
        <span class="badge-recon ${rec.isReconciled ? 'badge-ok' : 'badge-warn'}">${escapeReportHtml(reconBadgeText)}</span>
        <div style="font-size:7pt;color:#64748B;margin-top:4px;font-variant-numeric:tabular-nums;">${escapeReportHtml(m.reportRef)}</div>
      </div>
    </div>

    <!-- REPORT METADATA BAR -->
    <div class="meta-bar">
      <div><span class="ml">${escapeReportHtml(L.refNo)}</span><span class="mv">${escapeReportHtml(m.reportRef)}</span></div>
      <div><span class="ml">${escapeReportHtml(L.period)}</span><span class="mv">${escapeReportHtml(periodStr)}</span></div>
      <div><span class="ml">${escapeReportHtml(L.generated)}</span><span class="mv">${escapeReportHtml(formatDateTimeDhaka(m.generatedAt))}</span></div>
      <div><span class="ml">${escapeReportHtml(L.lastSync)}</span><span class="mv">${escapeReportHtml(formatDateTimeDhaka(m.lastSyncAt))}</span></div>
    </div>

    <!-- SECTION 1: EXECUTIVE FINANCIAL SUMMARY -->
    <div class="sec-head" style="margin-top:4px;">
      <h2>${escapeReportHtml(L.sec1)}</h2>
      <p>${escapeReportHtml(L.sec1Sub)}</p>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">${escapeReportHtml(L.kOpening)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(data.opening.totalOpeningBalance))}</div></div>
      <div class="kpi-card navy"><div class="kpi-label">${escapeReportHtml(L.kGross)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(inc.grossInclGateway))}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${escapeReportHtml(L.kGw)}</div><div class="kpi-val">-${escapeReportHtml(formatBdtExact(inc.gatewayChargesOnReg))}</div></div>
      <div class="kpi-card"><div class="kpi-label">${escapeReportHtml(L.kOtherDed)}</div><div class="kpi-val">${otherDed > 0 ? '-' : ''}${escapeReportHtml(formatBdtExact(otherDed))}</div></div>
      <div class="kpi-card emerald"><div class="kpi-label">${escapeReportHtml(L.kNetRev)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(inc.netRevenue))}</div></div>
      <div class="kpi-card crimson"><div class="kpi-label">${escapeReportHtml(L.kExp)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(exp.approvedTotal))}</div></div>
      <div class="kpi-card emerald"><div class="kpi-label">${escapeReportHtml(L.kCash)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(cf.cashInHand.closingCash))}</div></div>
      <div class="kpi-card navy"><div class="kpi-label">${escapeReportHtml(L.kBank)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(cf.bankAccount.closingBank))}</div></div>
      <div class="kpi-card gold"><div class="kpi-label">${escapeReportHtml(L.kPending)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(cf.gateway.remainingPendingSettlement))}</div></div>
      <div class="kpi-card emerald"><div class="kpi-label">${escapeReportHtml(L.kTotalAvail)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(rec.totalAvailableBalance))}</div></div>
      <div class="kpi-card"><div class="kpi-label">${escapeReportHtml(L.kLiab)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(liab.totalLiabilities))}</div></div>
      <div class="kpi-card ${rec.netSurplusOrDeficit >= 0 ? 'emerald' : 'crimson'}"><div class="kpi-label">${escapeReportHtml(L.kSurplus)}</div><div class="kpi-val">${escapeReportHtml(formatBdtExact(rec.netSurplusOrDeficit))}</div></div>
    </div>

    <div class="narrative">
      <div class="narrative-title">${escapeReportHtml(L.execSummaryTitle)}</div>
      <p>${escapeReportHtml(narrativeText)}</p>
    </div>

    <div class="grid-2">
      <div class="chart-card">
        <div class="chart-title">${escapeReportHtml(L.chIncome)}</div>
        ${incomeChart}
      </div>
      <div class="chart-card">
        <div class="chart-title">${escapeReportHtml(L.chFunds)}</div>
        ${fundChart}
      </div>
    </div>

    <!-- SECTION 2: DETAILED INCOME STATEMENT -->
    <div class="sec-head page-break">
      <h2>${escapeReportHtml(L.sec2)}</h2>
      <p>${escapeReportHtml(L.sec2Sub)}</p>
    </div>

    <table>
      <thead>
        <tr>
          <th class="c" style="width:6%;">${escapeReportHtml(L.sl)}</th>
          <th style="width:36%;">${escapeReportHtml(L.source)}</th>
          <th class="c" style="width:9%;">${escapeReportHtml(L.txCount)}</th>
          <th class="r" style="width:14%;">${escapeReportHtml(L.gross)}</th>
          <th class="r" style="width:12%;">${escapeReportHtml(L.ded)}</th>
          <th class="r" style="width:14%;">${escapeReportHtml(L.net)}</th>
          <th class="r" style="width:9%;">${escapeReportHtml(L.pct)}</th>
        </tr>
      </thead>
      <tbody>
        <tr class="parthead"><td colspan="7">${escapeReportHtml(L.partA)}</td></tr>
        ${renderIncomeRows(regRows)}
        <tr class="subrow">
          <td colspan="2">${escapeReportHtml(L.subtotal)} — ${escapeReportHtml(L.partA)}</td>
          <td class="c mono">${inc.onlineRegCount + inc.offlineRegCount}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(regTotal))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(0))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(regTotal))}</td>
          <td class="r mono">${escapeReportHtml(pctOf(regTotal, inc.netRevenue))}</td>
        </tr>

        <tr class="parthead"><td colspan="7">${escapeReportHtml(L.partB)}</td></tr>
        ${renderIncomeRows(donRows)}
        <tr class="subrow">
          <td colspan="2">${escapeReportHtml(L.subtotal)} — ${escapeReportHtml(L.partB)}</td>
          <td class="c mono">${inc.onlineDonRegLinkedCount + inc.onlineDonStandaloneCount + inc.offlineDonCount}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(donTotal))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(0))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(donTotal))}</td>
          <td class="r mono">${escapeReportHtml(pctOf(donTotal, inc.netRevenue))}</td>
        </tr>

        <tr class="parthead"><td colspan="7">${escapeReportHtml(L.partC)}</td></tr>
        ${renderIncomeRows(otherRows)}
        <tr class="subrow">
          <td colspan="2">${escapeReportHtml(L.subtotal)} — ${escapeReportHtml(L.partC)}</td>
          <td class="c mono">${inc.otherCashIncomeCount + inc.approvedAdjCount}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(fromPoisa(toPoisa(inc.otherCashIncome) + toPoisa(inc.approvedAdjAdd) + toPoisa(inc.gatewayChargesOnReg))))}</td>
          <td class="r mono warn">-${escapeReportHtml(formatBdtExact(inc.totalDeductions))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(otherTotal))}</td>
          <td class="r mono">${escapeReportHtml(pctOf(otherTotal, inc.netRevenue))}</td>
        </tr>

        <tr class="totalrow">
          <td colspan="3">${escapeReportHtml(L.grandTotalIncome)}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(inc.grossInclGateway))}</td>
          <td class="r mono">-${escapeReportHtml(formatBdtExact(inc.totalDeductions))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(inc.netRevenue))}</td>
          <td class="r mono">100.0%</td>
        </tr>
      </tbody>
    </table>
    <div class="note-box">
      ${isBn
        ? 'নোট: রেজিস্ট্রেশন-লিঙ্কড অনলাইন অনুদান রেজিস্ট্রেশন ফি থেকে আলাদাভাবে প্রদর্শিত হয়েছে এবং কোনো অনুদান বা লেনদেন দুইবার গণনা করা হয়নি। পেমেন্ট গেটওয়ে চার্জ প্রদানকারী কর্তৃক প্রদত্ত এবং নিট আয় থেকে কর্তন করা হয়েছে (একবার মাত্র)।'
        : 'Note: Registration-linked online donations are strictly separated from registration fees with zero double counting. Payer-paid PayStation gateway charges are deducted exactly once to arrive at Total Net Revenue.'}
    </div>

    <!-- SECTION 3: DETAILED EXPENDITURE STATEMENT -->
    <div class="sec-head">
      <h2>${escapeReportHtml(L.sec3)}</h2>
      <p>${escapeReportHtml(L.sec3Sub)}</p>
    </div>

    <table>
      <thead>
        <tr>
          <th class="c" style="width:6%;">${escapeReportHtml(L.sl)}</th>
          <th style="width:36%;">${escapeReportHtml(L.catName)}</th>
          <th class="c" style="width:10%;">${escapeReportHtml(L.txCount)}</th>
          <th class="r" style="width:13%;">${escapeReportHtml(L.cashExp)}</th>
          <th class="r" style="width:13%;">${escapeReportHtml(L.bankExp)}</th>
          <th class="r" style="width:13%;">${escapeReportHtml(L.totalExp)}</th>
          <th class="r" style="width:9%;">${escapeReportHtml(L.pct)}</th>
        </tr>
      </thead>
      <tbody>
        ${categoryRowsHtml}
        <tr class="totalrow">
          <td colspan="2">${escapeReportHtml(L.totalExp)}</td>
          <td class="c mono">${exp.items.length}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(exp.cashTotal))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(exp.bankTotal))}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(exp.approvedTotal))}</td>
          <td class="r mono">${exp.approvedTotal > 0 ? '100.0%' : '0.0%'}</td>
        </tr>
      </tbody>
    </table>

    <h3 style="font-size:9pt;font-weight:800;color:#0F2744;margin:10px 0 5px;">${escapeReportHtml(L.itemizedTitle)}</h3>
    <table style="font-size:7.3pt;">
      <thead>
        <tr>
          <th class="c" style="width:4%;">${escapeReportHtml(L.sl)}</th>
          <th style="width:9%;">${escapeReportHtml(L.date)}</th>
          <th style="width:10%;">${escapeReportHtml(L.voucher)}</th>
          <th style="width:12%;">${escapeReportHtml(L.catName)}</th>
          <th style="width:21%;">${escapeReportHtml(L.purpose)}</th>
          <th style="width:12%;">${escapeReportHtml(L.vendor)}</th>
          <th class="c" style="width:7%;">${escapeReportHtml(L.method)}</th>
          <th class="r" style="width:10%;">${escapeReportHtml(L.amount)}</th>
          <th class="c" style="width:7%;">${escapeReportHtml(L.status)}</th>
          <th class="c" style="width:8%;">${escapeReportHtml(L.receipt)}</th>
        </tr>
      </thead>
      <tbody>
        ${expenseItemsHtml}
      </tbody>
    </table>

    <!-- SECTION 4: CASH FLOW & FUND MOVEMENT -->
    <div class="sec-head page-break">
      <h2>${escapeReportHtml(L.sec4)}</h2>
      <p>${escapeReportHtml(L.sec4Sub)}</p>
    </div>

    <div class="grid-3">
      <table style="margin-bottom:0;font-size:7.6pt;">
        <thead><tr><th colspan="2">${escapeReportHtml(L.cashStmt)}</th></tr></thead>
        <tbody>
          <tr><td>${isBn ? 'প্রারম্ভিক নগদ' : 'Opening Cash'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.cashInHand.openingCash))}</td></tr>
          <tr><td>${isBn ? '+ অফলাইন সংগ্রহ' : '+ Offline Collections'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.cashInHand.offlineCollections))}</td></tr>
          <tr><td>${isBn ? '+ অন্যান্য নগদ প্রাপ্তি' : '+ Other Cash Receipts'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.cashInHand.otherCashReceipts))}</td></tr>
          <tr><td>${isBn ? '+ ব্যাংক থেকে উত্তোলন' : '+ Bank→Cash Withdrawals'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.cashInHand.bankToCash))}</td></tr>
          <tr><td>${isBn ? '− নগদ ব্যয়' : '− Cash Expenses'}</td><td class="r mono err">-${escapeReportHtml(formatBdtExact(cf.cashInHand.cashExpenses))}</td></tr>
          <tr><td>${isBn ? '− ব্যাংকে জমা' : '− Cash→Bank Deposits'}</td><td class="r mono warn">-${escapeReportHtml(formatBdtExact(cf.cashInHand.cashToBank))}</td></tr>
          <tr class="subrow"><td>${isBn ? 'সমাপনী নগদ স্থিতি' : 'Closing Cash Balance'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.cashInHand.closingCash))}</td></tr>
        </tbody>
      </table>

      <table style="margin-bottom:0;font-size:7.6pt;">
        <thead><tr><th colspan="2">${escapeReportHtml(L.bankStmt)}</th></tr></thead>
        <tbody>
          <tr><td>${isBn ? 'প্রারম্ভিক ব্যাংক' : 'Opening Bank'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.bankAccount.openingBank))}</td></tr>
          <tr><td>${isBn ? '+ গেটওয়ে সেটেলমেন্ট' : '+ Gateway Settlements'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.bankAccount.gatewaySettlements))}</td></tr>
          <tr><td>${isBn ? '+ নগদ জমা (Cash→Bank)' : '+ Cash Deposits'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.bankAccount.cashToBank))}</td></tr>
          <tr><td>${isBn ? '+ অন্যান্য ব্যাংক ক্রেডিট' : '+ Other Bank Credits'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.bankAccount.otherBankCredits))}</td></tr>
          <tr><td>${isBn ? '− ব্যাংক ব্যয়' : '− Bank Payments'}</td><td class="r mono err">-${escapeReportHtml(formatBdtExact(cf.bankAccount.bankExpenses))}</td></tr>
          <tr><td>${isBn ? '− ব্যাংক থেকে উত্তোলন' : '− Bank→Cash Withdrawals'}</td><td class="r mono warn">-${escapeReportHtml(formatBdtExact(cf.bankAccount.bankToCash))}</td></tr>
          <tr class="subrow"><td>${isBn ? 'সমাপনী ব্যাংক স্থিতি' : 'Closing Bank Balance'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.bankAccount.closingBank))}</td></tr>
        </tbody>
      </table>

      <table style="margin-bottom:0;font-size:7.6pt;">
        <thead><tr><th colspan="2">${escapeReportHtml(L.gwStmt)}</th></tr></thead>
        <tbody>
          <tr><td>${isBn ? 'প্রারম্ভিক অসেটেলড' : 'Opening Unsettled'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.gateway.openingUnsettled))}</td></tr>
          <tr><td>${isBn ? '+ অনলাইন সংগ্রহ (নিট)' : '+ Online Collections (Net)'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.gateway.onlineCollections))}</td></tr>
          <tr><td>${isBn ? 'গেটওয়ে চার্জ (তথ্যসূত্র)' : 'Gateway Fees (Memo)'}</td><td class="r mono muted">${escapeReportHtml(formatBdtExact(cf.gateway.gatewayCharges))}</td></tr>
          <tr><td>${isBn ? 'রিফান্ড ও সমন্বয় (বাদ)' : 'Refunds & Adj (Excl.)'}</td><td class="r mono muted">${escapeReportHtml(formatBdtExact(cf.gateway.refundsAndAdj))}</td></tr>
          <tr><td>${isBn ? '− ব্যাংকে সেটেলড' : '− Settled into Bank'}</td><td class="r mono">-${escapeReportHtml(formatBdtExact(cf.gateway.settledIntoBank))}</td></tr>
          <tr class="subrow"><td>${isBn ? 'বকেয়া সেটেলমেন্ট' : 'Pending Settlement'}</td><td class="r mono">${escapeReportHtml(formatBdtExact(cf.gateway.remainingPendingSettlement))}</td></tr>
        </tbody>
      </table>
    </div>
    <div class="note-box">${escapeReportHtml(L.transferNote)}</div>

    <h3 style="font-size:9pt;font-weight:800;color:#0F2744;margin:8px 0 5px;">${escapeReportHtml(L.stlSchedule)}</h3>
    <table style="font-size:7.8pt;">
      <thead>
        <tr>
          <th style="width:13%;">${escapeReportHtml(L.date)}</th>
          <th style="width:14%;">${escapeReportHtml(L.voucher)}</th>
          <th style="width:33%;">${escapeReportHtml(L.purpose)}</th>
          <th class="r" style="width:13%;">${escapeReportHtml(L.kGw)}</th>
          <th class="r" style="width:15%;">${escapeReportHtml(L.amount)}</th>
          <th class="c" style="width:12%;">${escapeReportHtml(L.status)}</th>
        </tr>
      </thead>
      <tbody>${settlementRowsHtml}</tbody>
    </table>

    <!-- SECTION 5: RECONCILIATION -->
    <div class="sec-head">
      <h2>${escapeReportHtml(L.sec5)}</h2>
      <p>${escapeReportHtml(L.sec5Sub)}</p>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:44%;">${escapeReportHtml(L.checkLabel)}</th>
          <th class="r" style="width:15%;">${escapeReportHtml(L.expected)}</th>
          <th class="r" style="width:15%;">${escapeReportHtml(L.actual)}</th>
          <th class="r" style="width:13%;">${escapeReportHtml(L.diff)}</th>
          <th class="c" style="width:13%;">${escapeReportHtml(L.result)}</th>
        </tr>
      </thead>
      <tbody>
        ${reconChecksHtml}
        <tr class="totalrow">
          <td colspan="3">${isBn ? 'সামগ্রিক হিসাব মিলানোর অবস্থা (অমীমাংসিত পার্থক্য)' : 'Overall Reconciliation Status (Unexplained Variance)'}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(rec.unexplainedDifference))}</td>
          <td class="c">${escapeReportHtml(rec.isReconciled ? L.pass : L.fail)}</td>
        </tr>
      </tbody>
    </table>

    <!-- SECTION 6: LIABILITIES & REIMBURSEMENTS -->
    <div class="sec-head">
      <h2>${escapeReportHtml(L.sec6)}</h2>
      <p>${escapeReportHtml(L.sec6Sub)}</p>
    </div>

    <table style="font-size:7.8pt;">
      <thead>
        <tr>
          <th style="width:42%;">${escapeReportHtml(isBn ? 'দায়ের ধরন' : 'Obligation Category')}</th>
          <th class="c" style="width:16%;">${escapeReportHtml(L.txCount)}</th>
          <th class="r" style="width:22%;">${escapeReportHtml(L.amount)}</th>
          <th class="c" style="width:20%;">${escapeReportHtml(L.status)}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${escapeReportHtml(L.pendingReimb)}</td>
          <td class="c mono">${liab.pendingReimbursements.length}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(liab.outstandingReimbursements))}</td>
          <td class="c">${liab.outstandingReimbursements > 0 ? (isBn ? 'অপেক্ষমাণ' : 'Pending') : (isBn ? 'নেই' : 'None')}</td>
        </tr>
        <tr>
          <td>${escapeReportHtml(L.pendingUnpaid)}</td>
          <td class="c mono">${liab.pendingExpenses.length}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(liab.pendingExpensesTotal))}</td>
          <td class="c">${liab.pendingExpensesTotal > 0 ? (isBn ? 'অপরিশোধিত' : 'Pending') : (isBn ? 'নেই' : 'None')}</td>
        </tr>
        <tr>
          <td>${escapeReportHtml(L.refundedList)}</td>
          <td class="c mono">${liab.refunds.length}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(liab.refundsTotal))}</td>
          <td class="c">${isBn ? 'বাদ দেওয়া হয়েছে' : 'Excluded'}</td>
        </tr>
        <tr class="subrow">
          <td>${escapeReportHtml(L.kLiab)}</td>
          <td class="c mono">${liab.pendingReimbursements.length + liab.pendingExpenses.length}</td>
          <td class="r mono">${escapeReportHtml(formatBdtExact(liab.totalLiabilities))}</td>
          <td class="c">—</td>
        </tr>
      </tbody>
    </table>

    <!-- SECTION 7: VISUAL ANALYTICS -->
    <div class="sec-head page-break">
      <h2>${escapeReportHtml(L.sec7)}</h2>
      <p>${escapeReportHtml(L.sec7Sub)}</p>
    </div>

    <div class="grid-2" style="margin-bottom:10px;">
      <div class="chart-card">
        <div class="chart-title">${escapeReportHtml(L.chExpense)}</div>
        ${expenseChart}
      </div>
      <div class="chart-card">
        <div class="chart-title">${escapeReportHtml(L.chComp)}</div>
        ${comparisonChart}
      </div>
    </div>

    <div class="chart-card" style="margin-bottom:12px;">
      <div class="chart-title">${escapeReportHtml(L.chMonthly)}</div>
      ${monthlyChart}
    </div>

    <!-- SECTION 8: CERTIFICATION & SIGNATURES -->
    <div class="sec-head">
      <h2>${escapeReportHtml(L.sec8)}</h2>
      <p>${escapeReportHtml(L.certHeading)}</p>
    </div>

    <div class="cert-box">
      <div style="font-size:9pt;font-weight:800;color:#0F2744;margin-bottom:5px;">${escapeReportHtml(L.certHeading)}</div>
      <p style="margin:0;font-size:8.6pt;color:#1E293B;line-height:1.6;">${escapeReportHtml(L.certBody)}</p>
      <div style="margin-top:8px;font-size:7.6pt;color:#475569;">
        <strong>${escapeReportHtml(L.refNo)}:</strong> ${escapeReportHtml(m.reportRef)} &nbsp;|&nbsp;
        <strong>${escapeReportHtml(L.period)}:</strong> ${escapeReportHtml(periodStr)} &nbsp;|&nbsp;
        <strong>${escapeReportHtml(L.reconStatus)}:</strong> ${escapeReportHtml(reconBadgeText)}
      </div>
    </div>

    <div class="sig-grid">
      ${[L.sigPrepared, L.sigTreasurer, L.sigMemberSec, L.sigConvener]
        .map(
          (role) => `<div class="sig-box">
            <div class="sig-role">${escapeReportHtml(role)}</div>
            <div class="sig-space"></div>
            <div class="sig-meta">
              <div><strong>${escapeReportHtml(L.sigLine)}:</strong> ____________________________</div>
              <div><strong>${escapeReportHtml(L.sigName)}:</strong> ____________________________</div>
              <div><strong>${escapeReportHtml(L.sigDesig)}:</strong> ____________________________</div>
              <div><strong>${escapeReportHtml(L.sigDate)}:</strong> ____________________________</div>
            </div>
          </div>`
        )
        .join('')}
    </div>

    <div class="seal-box">${escapeReportHtml(L.seal)}</div>

    <div class="doc-footer-note">
      ${escapeReportHtml(L.confidential)} • ${escapeReportHtml(m.reportRef)} • ${escapeReportHtml(formatDateTimeDhaka(m.generatedAt))}
    </div>
  </div>
</div>
</body>
</html>`;
}
