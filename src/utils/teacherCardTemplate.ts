/**
 * Teacher ID Card Vector SVG Template Engine
 * Matches the official luxury gold design of `Teacher_Card.svg`
 * Police Lines School & College, Faridpur – Grand Reunion 2027
 *
 * Supports:
 * - Portrait (60mm x 90mm / 900x1350) & Landscape (90mm x 60mm / 1350x900)
 * - Front and Back card designs
 * - Global template config + individual teacher overrides
 * - Optional teacher photo with zoom, offsetX, offsetY, rotation
 * - Professional silhouette placeholder when photo is missing
 * - Crisp quiet-zone QR code + accurate Bangla & English typography
 */

import {
  TeacherCardBackConfig,
  TeacherCardTemplate,
  TeacherCardTemplateConfig,
  TeacherEnrichedRow,
  TeacherPassRecord,
  TeacherRecord,
} from '../types/teacher';
import { teacherCardSvgRaw } from '../assets/cards/teacherCardSvgRaw';

export const DEFAULT_TEACHER_TEMPLATE_CONFIG: TeacherCardTemplateConfig = {
  theme: 'gold',
  primaryColor: '#2b1d00',
  accentColor: '#e3aa29',
  badgeBg: '#1a1300',
  badgeText: '#ffe14d',
  paperTop: '#fffef8',
  paperBottom: '#fff3b0',
  showCategory: false,
  showBloodGroup: true,
  showMobile: true,
  showDepartment: true,
  showDesignation: true,
  showVerticalLabel: true,
  verticalLabel: 'FACULTY MEMBER',
  badgeLabel: 'TEACHER',
  fontFamily: "Georgia, 'Kohinoor Bangla', 'Noto Serif Bengali', 'Noto Sans Bengali', serif",
  nameFontSize: 48,
  qrSize: 170,
  qrOffsetX: 0,
  qrOffsetY: 0,
  photoWidth: 240,
  photoHeight: 248,
  photoRadius: 22,
  photoOffsetX: 0,
  photoOffsetY: 0,
  backgroundImageUrl: null,
  borderWidth: 8,
  footerText: 'Grand Reunion 2027 • Police Lines School & College, Faridpur',
};

export const DEFAULT_TEACHER_BACK_CONFIG: TeacherCardBackConfig = {
  title: 'FACULTY & TEACHER EVENT PASS',
  subtitle: 'Police Lines School & College, Faridpur',
  eventTitle: 'Grand Reunion 2027',
  instructions: [
    'This personalized pass is strictly non-transferable.',
    'Present the front QR code at the Main Gate and Meal Counters.',
    'Lost cards must be reported to the Super Admin desk for reissue.',
  ],
  footer: 'Official Cloud-Verified Credential • PLSCF 2027',
  showSignature: true,
  signatureLabel: 'Principal / Convener',
  emergencyPhone: '01309-026240',
};

function escapeXml(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getThemePalette(cfg: TeacherCardTemplateConfig) {
  switch (cfg.theme) {
    case 'navy':
      return {
        headerTop: '#1e3a8a',
        headerMid: '#1e40af',
        headerDark: '#0f172a',
        stripeA: '#3b82f6',
        stripeB: '#93c5fd',
        paperTop: cfg.paperTop || '#f8fbff',
        paperBottom: cfg.paperBottom || '#dbeafe',
        primary: cfg.primaryColor || '#0f172a',
        accent: cfg.accentColor || '#d97706',
        badgeBg: cfg.badgeBg || '#0f172a',
        badgeText: cfg.badgeText || '#fde047',
      };
    case 'emerald':
      return {
        headerTop: '#059669',
        headerMid: '#047857',
        headerDark: '#064e3b',
        stripeA: '#10b981',
        stripeB: '#6ee7b7',
        paperTop: cfg.paperTop || '#f8fffc',
        paperBottom: cfg.paperBottom || '#d1fae5',
        primary: cfg.primaryColor || '#064e3b',
        accent: cfg.accentColor || '#ca8a04',
        badgeBg: cfg.badgeBg || '#064e3b',
        badgeText: cfg.badgeText || '#fef08a',
      };
    case 'maroon':
      return {
        headerTop: '#9f1239',
        headerMid: '#881337',
        headerDark: '#4c0519',
        stripeA: '#e11d48',
        stripeB: '#fda4af',
        paperTop: cfg.paperTop || '#fff8f9',
        paperBottom: cfg.paperBottom || '#ffe4e6',
        primary: cfg.primaryColor || '#4c0519',
        accent: cfg.accentColor || '#eab308',
        badgeBg: cfg.badgeBg || '#4c0519',
        badgeText: cfg.badgeText || '#fef08a',
      };
    default:
      // Official Gold theme matching Teacher_Card.svg
      return {
        headerTop: '#facc15',
        headerMid: '#eab308',
        headerDark: '#3b2a00',
        stripeA: '#713f12',
        stripeB: '#fef08a',
        paperTop: cfg.paperTop || '#fffef8',
        paperBottom: cfg.paperBottom || '#fff3b0',
        primary: cfg.primaryColor || '#2b1d00',
        accent: cfg.accentColor || '#e3aa29',
        badgeBg: cfg.badgeBg || '#1a1300',
        badgeText: cfg.badgeText || '#ffe14d',
      };
  }
}

export function mergeTeacherCardConfig(
  template?: TeacherCardTemplate | null,
  override?: Partial<TeacherCardTemplateConfig> | null
): TeacherCardTemplateConfig {
  return {
    ...DEFAULT_TEACHER_TEMPLATE_CONFIG,
    ...(template?.configJson || {}),
    ...(override || {}),
  };
}

function fitNameFontSize(name: string, base: number): number {
  const len = (name || '').trim().length;
  if (len > 34) return Math.max(26, base - 18);
  if (len > 26) return Math.max(30, base - 12);
  if (len > 20) return Math.max(34, base - 6);
  return base;
}

export function renderTeacherCardFrontSvg(
  teacher: TeacherRecord,
  pass: TeacherPassRecord | null,
  qrDataUrl: string,
  options: {
    template?: TeacherCardTemplate | null;
    override?: Partial<TeacherCardTemplateConfig> | null;
    photoDataUrl?: string | null;
    logoDataUrl?: string | null;
  } = {}
): string {
  const cfg = mergeTeacherCardConfig(options.template, options.override);
  const orientation = options.template?.orientation || 'portrait';
  const pal = getThemePalette(cfg);
  const logoSrc = options.logoDataUrl || '/assets/school_logo.png';
  const photoSrc = options.photoDataUrl || teacher.signedPhotoUrl || null;
  const pt = teacher.photoTransform || { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 };

  const fullName = escapeXml(teacher.fullName || 'TEACHER NAME');
  const designation = escapeXml(teacher.designation || '—');
  const department = escapeXml(teacher.department || '—');
  const category = escapeXml(teacher.category || 'Teacher');
  const mobile = escapeXml(teacher.mobileNumber || '—');
  const bloodGroup = escapeXml(teacher.bloodGroup || '—');
  const passId = escapeXml(pass?.passId || teacher.teacherCode || 'TCH-2027-0000');
  const badgeLabel = escapeXml(cfg.badgeLabel || 'TEACHER');
  const verticalLabel = escapeXml(cfg.verticalLabel || 'FACULTY MEMBER');
  const nameSize = fitNameFontSize(teacher.fullName, cfg.nameFontSize || 48);

  const infoRows: Array<{ label: string; value: string }> = [];
  if (cfg.showDesignation !== false) infoRows.push({ label: 'Designation', value: designation });
  if (cfg.showDepartment !== false) infoRows.push({ label: 'Department', value: department });
  if (cfg.showCategory) infoRows.push({ label: 'Category', value: category });
  if (cfg.showMobile !== false) infoRows.push({ label: 'Mobile Number', value: mobile });
  if (cfg.showBloodGroup !== false) infoRows.push({ label: 'Blood Group', value: bloodGroup });
  infoRows.push({ label: 'Teacher ID', value: passId });

  const pw = Math.max(160, Math.min(340, cfg.photoWidth || 240));
  const ph = Math.max(160, Math.min(340, cfg.photoHeight || 248));
  const pr = Math.max(0, Math.min(120, cfg.photoRadius ?? 22));
  const px = (orientation === 'portrait' ? 450 : 250) - pw / 2 + (cfg.photoOffsetX || 0);
  const py = (orientation === 'portrait' ? 434 : 330) + (cfg.photoOffsetY || 0);
  const qrSize = Math.max(120, Math.min(230, cfg.qrSize || 170));

  const bgImageLayer = cfg.backgroundImageUrl
    ? `<image href="${escapeXml(cfg.backgroundImageUrl)}" x="0" y="0" width="${orientation === 'portrait' ? 900 : 1350}" height="${orientation === 'portrait' ? 1350 : 900}" preserveAspectRatio="xMidYMid slice" opacity="0.22" />`
    : '';

  const photoMarkup = photoSrc
    ? `<g clip-path="url(#t-portrait-edge)">
         <g transform="translate(${px + pw / 2 + (pt.offsetX || 0)} ${py + ph / 2 + (pt.offsetY || 0)}) rotate(${pt.rotation || 0}) scale(${Math.max(0.5, Math.min(3, pt.zoom || 1))})">
           <image href="${escapeXml(photoSrc)}" x="${-pw / 2}" y="${-ph / 2}" width="${pw}" height="${ph}" preserveAspectRatio="xMidYMid slice" />
         </g>
       </g>`
    : `<g clip-path="url(#t-portrait-edge)" fill="url(#t-silhouette)">
         <circle cx="${px + pw / 2}" cy="${py + ph * 0.36}" r="${Math.min(pw, ph) * 0.22}" />
         <path d="M${px + pw * 0.08} ${py + ph + 8}v-12c0-${ph * 0.2} ${pw * 0.19}-${ph * 0.36} ${pw * 0.42}-${ph * 0.36}s${pw * 0.42} ${ph * 0.16} ${pw * 0.42} ${ph * 0.36}v12Z" />
       </g>`;

  const qrMarkup = qrDataUrl
    ? `<image href="${qrDataUrl}" x="8" y="8" width="${qrSize - 16}" height="${qrSize - 16}" preserveAspectRatio="xMidYMid meet" />`
    : `<rect x="12" y="12" width="${qrSize - 24}" height="${qrSize - 24}" rx="6" fill="none" stroke="#c9a24a" stroke-width="2" stroke-dasharray="6 5" />
       <text x="${qrSize / 2}" y="${qrSize / 2 + 8}" text-anchor="middle" fill="#a88a45" font-family="Arial,sans-serif" font-size="22" font-weight="700">QR</text>`;

  if (orientation === 'landscape') {
    const qx = 1090 + (cfg.qrOffsetX || 0);
    const qy = 580 + (cfg.qrOffsetY || 0);
    const rowsMarkup = infoRows
      .slice(0, 6)
      .map((row, idx) => {
        const y = 410 + idx * 52;
        return `
          <text x="430" y="${y}" font-weight="600">${escapeXml(row.label)}</text>
          <text x="665" y="${y}">:</text>
          <text x="690" y="${y}" font-weight="700" font-size="24">${row.value}</text>
          ${idx < infoRows.length - 1 ? `<line x1="430" y1="${y + 18}" x2="1040" y2="${y + 18}" stroke="url(#t-divider)" stroke-width="1" />` : ''}
        `;
      })
      .join('');

    return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 1350 900" role="img" aria-label="Teacher ID Card">
  <defs>
    <linearGradient id="t-gold" x1="0" y1="0" x2="1" y2=".65">
      <stop stop-color="#9f5e0b"/><stop offset=".2" stop-color="#f4c64f"/><stop offset=".45" stop-color="#fff0a5"/><stop offset=".75" stop-color="${pal.accent}"/><stop offset="1" stop-color="#aa6e0c"/>
    </linearGradient>
    <radialGradient id="t-header" cx=".3" cy=".1" r=".95">
      <stop stop-color="${pal.headerTop}"/><stop offset=".55" stop-color="${pal.headerMid}"/><stop offset="1" stop-color="${pal.headerDark}"/>
    </radialGradient>
    <radialGradient id="t-paper" cx=".5" cy=".55" r=".72">
      <stop stop-color="${pal.paperTop}"/><stop offset="1" stop-color="${pal.paperBottom}"/>
    </radialGradient>
    <linearGradient id="t-divider"><stop stop-color="#c68d26"/><stop offset="1" stop-color="#c68d26" stop-opacity="0"/></linearGradient>
    <linearGradient id="t-silhouette" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#c7cdd0"/><stop offset="1" stop-color="#a9b4bf"/></linearGradient>
    <clipPath id="t-card-edge"><rect x="6" y="6" width="1338" height="888" rx="48"/></clipPath>
    <clipPath id="t-crest"><circle cx="115" cy="115" r="76"/></clipPath>
    <clipPath id="t-portrait-edge"><rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${pr}"/></clipPath>
  </defs>
  <g clip-path="url(#t-card-edge)">
    <rect width="1350" height="900" fill="url(#t-paper)"/>
    ${bgImageLayer}
    <path d="M0 0H1350V220C1060 280 540 250 0 215Z" fill="url(#t-gold)"/>
    <path d="M0 0H1350V204C1060 264 540 234 0 198Z" fill="url(#t-header)"/>
    <circle cx="115" cy="115" r="79" fill="#fff" stroke="url(#t-gold)" stroke-width="3"/>
    <image href="${logoSrc}" x="38" y="38" width="154" height="154" clip-path="url(#t-crest)" preserveAspectRatio="xMidYMid slice"/>
    <text x="230" y="96" fill="#2b1d00" font-family="Arial,'Noto Sans Bengali',sans-serif" font-weight="800" font-size="38">পুলিশ লাইন্স স্কুল অ্যান্ড কলেজ, ফরিদপুর</text>
    <text x="230" y="142" fill="#3b2a00" font-family="Arial,sans-serif" font-weight="700" font-size="25" letter-spacing="2.5">POLICE LINES SCHOOL &amp; COLLEGE, FARIDPUR</text>
    <text x="230" y="182" fill="#1a1300" font-family="Arial,sans-serif" font-weight="700" font-size="22" letter-spacing="2">${escapeXml(cfg.footerText || 'GRAND REUNION 2027')}</text>

    <rect x="${px - 9}" y="${py - 9}" width="${pw + 18}" height="${ph + 18}" rx="${pr + 8}" fill="url(#t-gold)" stroke="#be861d" stroke-width="1.5"/>
    <rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${pr}" fill="#ffffff"/>
    ${photoMarkup}
    <g transform="translate(${px + pw / 2} ${py + ph + 44})">
      <rect x="-118" y="-22" width="236" height="44" rx="22" fill="${pal.badgeBg}" stroke="${pal.headerTop}" stroke-width="2.5"/>
      <text y="8" text-anchor="middle" fill="${pal.badgeText}" font-family="Arial,sans-serif" font-size="22" font-weight="800" letter-spacing="4">${badgeLabel}</text>
    </g>

    <text x="430" y="348" fill="${pal.primary}" font-family="${escapeXml(cfg.fontFamily || 'Georgia, serif')}" font-size="${nameSize}" font-weight="700">${fullName}</text>
    <g fill="${pal.primary}" font-family="Arial,'Kohinoor Bangla','Noto Sans Bengali',sans-serif" font-size="24">
      ${rowsMarkup}
    </g>

    <rect x="${qx - 8}" y="${qy - 8}" width="${qrSize + 16}" height="${qrSize + 16}" rx="18" fill="url(#t-gold)" stroke="#c79323" stroke-width="1.5"/>
    <g transform="translate(${qx} ${qy})">
      <rect width="${qrSize}" height="${qrSize}" rx="10" fill="#fff"/>
      ${qrMarkup}
    </g>
    <text x="${qx + qrSize / 2}" y="${qy + qrSize + 32}" text-anchor="middle" fill="${pal.primary}" font-family="monospace" font-size="18" font-weight="700">${passId}</text>

    <rect x="0" y="838" width="1350" height="62" fill="${pal.headerDark}"/>
    <text x="675" y="877" text-anchor="middle" fill="#ffe48d" font-family="Arial,sans-serif" font-size="20" font-weight="700" letter-spacing="2">GRAND REUNION 2027 • OFFICIAL FACULTY PASS</text>
  </g>
  <rect x="6" y="6" width="1338" height="888" rx="48" fill="none" stroke="url(#t-gold)" stroke-width="${cfg.borderWidth || 8}"/>
</svg>`;
  }

  // Portrait 60mm x 90mm (900 x 1350) using official teacher_card-3.svg vector template
  let svg = teacherCardSvgRaw;

  // 1. Portrait Photo or Silhouette Placeholder (exact clipPath #portrait-edge: x=330, y=434, w=240, h=248)
  const officialPhotoMarkup = photoSrc
    ? `<g clip-path="url(#portrait-edge)">
         <g transform="translate(${450 + (pt.offsetX || 0)} ${558 + (pt.offsetY || 0)}) rotate(${pt.rotation || 0}) scale(${Math.max(0.5, Math.min(3, pt.zoom || 1))})">
           <image href="${escapeXml(photoSrc)}" x="-120" y="-124" width="240" height="248" preserveAspectRatio="xMidYMid slice" />
         </g>
       </g>`
    : `<g id="t-silhouette" clip-path="url(#portrait-edge)" fill="url(#portrait-silhouette)">
      <circle cx="450" cy="524" r="55" />
      <path d="M348 691v-12c0-49 46-89 102-89s102 40 102 89v12Z" />
    </g>`;

  svg = svg.replace(
    /<g clip-path="url\(#portrait-edge\)" fill="url\(#portrait-silhouette\)">[\s\S]*?<\/g>/,
    officialPhotoMarkup
  );

  // 2. Teacher Name (auto-fitted font size)
  const officialNameSize = fitNameFontSize(teacher.fullName, cfg.nameFontSize || 50);
  svg = svg.replace(
    /<text id="teacher-name"[^>]*>[\s\S]*?<\/text>/,
    `<text id="teacher-name" x="450" y="751" fill="#2b1a02" text-anchor="middle" font-family="${escapeXml(cfg.fontFamily || "Georgia, 'Kohinoor Bangla', 'Noto Serif Bengali', 'Noto Sans Bengali', serif")}" font-size="${officialNameSize}" font-weight="700">${fullName}</text>`
  );

  // 3. Card Status / Role Badge Ribbon
  svg = svg.replace(
    /<text id="card-status"[^>]*>[\s\S]*?<\/text>/,
    `<text id="card-status" x="450" y="798" text-anchor="middle" fill="#ffe89c" font-family="Arial, sans-serif" font-size="23" font-weight="700" letter-spacing="1.25">${badgeLabel}</text>`
  );

  // 4. QR Code (inside 170x170 white rounded square at #qr-code)
  if (qrDataUrl) {
    svg = svg.replace(
      /<g id="qr-placeholder"[\s\S]*?<\/g>/,
      `<image href="${escapeXml(qrDataUrl)}" x="6" y="6" width="158" height="158" preserveAspectRatio="xMidYMid meet" />`
    );
  }

  // 5. Teacher Info Fields
  const desigSize = (teacher.designation || '').length > 22 ? 20 : 24;
  svg = svg.replace(
    /<text id="designation"[^>]*>[\s\S]*?<\/text>/,
    `<text id="designation" x="345" y="861" font-size="${desigSize}">${designation}</text>`
  );

  const subjSize = (teacher.department || '').length > 22 ? 20 : 26;
  svg = svg.replace(
    /<text id="subject"[^>]*>[\s\S]*?<\/text>/,
    `<text id="subject" x="345" y="905" font-size="${subjSize}">${department}</text>`
  );

  svg = svg.replace(
    /<text id="teacher-id"[^>]*>[\s\S]*?<\/text>/,
    `<text id="teacher-id" x="345" y="949" font-size="21">${passId}</text>`
  );

  svg = svg.replace(
    /<text id="blood-group"[^>]*>[\s\S]*?<\/text>/,
    `<text id="blood-group" x="345" y="993" font-size="28">${bloodGroup}</text>`
  );

  svg = svg.replace(
    /<text id="mobile-number"[^>]*>[\s\S]*?<\/text>/,
    `<text id="mobile-number" x="345" y="1037" font-size="23.5">${mobile}</text>`
  );

  // 6. Optional Vertical Label
  if (cfg.showVerticalLabel === false) {
    svg = svg.replace(/<text transform="translate\(60 915\) rotate\(-90\)"[^>]*>[\s\S]*?<\/text>/, '');
  } else {
    svg = svg.replace(
      /<text transform="translate\(60 915\) rotate\(-90\)"[^>]*>[\s\S]*?<\/text>/,
      `<text transform="translate(60 915) rotate(-90)" text-anchor="middle" fill="#8a5c08" font-family="Arial, sans-serif" font-size="14" font-weight="700" letter-spacing="5">${verticalLabel}</text>`
    );
  }

  return svg;
}

export function renderTeacherCardBackSvg(
  teacher: TeacherRecord,
  pass: TeacherPassRecord | null,
  options: {
    template?: TeacherCardTemplate | null;
    override?: Partial<TeacherCardTemplateConfig> | null;
    logoDataUrl?: string | null;
  } = {}
): string {
  const cfg = mergeTeacherCardConfig(options.template, options.override);
  const back: TeacherCardBackConfig = {
    ...DEFAULT_TEACHER_BACK_CONFIG,
    ...(options.template?.backConfigJson || {}),
  };
  const pal = getThemePalette(cfg);
  const orientation = options.template?.orientation || 'portrait';
  const w = orientation === 'portrait' ? 900 : 1350;
  const h = orientation === 'portrait' ? 1350 : 900;
  const logoSrc = options.logoDataUrl || '/assets/school_logo.png';
  const passId = escapeXml(pass?.passId || teacher.teacherCode || 'TCH-2027-0000');

  const instructions = (back.instructions || DEFAULT_TEACHER_BACK_CONFIG.instructions || [])
    .slice(0, 5)
    .map((line, i) => {
      const y = orientation === 'portrait' ? 560 + i * 56 : 390 + i * 48;
      return `<text x="${orientation === 'portrait' ? 110 : 120}" y="${y}" fill="${pal.primary}" font-family="Arial,'Noto Sans Bengali',sans-serif" font-size="25">• ${escapeXml(line)}</text>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${orientation === 'portrait' ? 60 : 90}mm" height="${orientation === 'portrait' ? 90 : 60}mm" viewBox="0 0 ${w} ${h}" role="img" aria-label="Teacher Pass Back">
  <defs>
    <linearGradient id="tb-gold" x1="0" y1="0" x2="1" y2=".65">
      <stop stop-color="#9f5e0b"/><stop offset=".25" stop-color="#f4c64f"/><stop offset=".55" stop-color="#fff0a5"/><stop offset="1" stop-color="#aa6e0c"/>
    </linearGradient>
    <radialGradient id="tb-paper" cx=".5" cy=".45" r=".7">
      <stop stop-color="${pal.paperTop}"/><stop offset="1" stop-color="${pal.paperBottom}"/>
    </radialGradient>
    <clipPath id="tb-edge"><rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="${orientation === 'portrait' ? 67 : 48}"/></clipPath>
    <clipPath id="tb-crest"><circle cx="${w / 2}" cy="${orientation === 'portrait' ? 200 : 130}" r="76"/></clipPath>
  </defs>
  <g clip-path="url(#tb-edge)">
    <rect width="${w}" height="${h}" fill="url(#tb-paper)"/>
    <rect x="0" y="0" width="${w}" height="${orientation === 'portrait' ? 110 : 80}" fill="${pal.headerDark}"/>
    <text x="${w / 2}" y="${orientation === 'portrait' ? 68 : 50}" text-anchor="middle" fill="#ffe48d" font-family="Arial,sans-serif" font-size="26" font-weight="800" letter-spacing="4">${escapeXml(back.eventTitle || 'GRAND REUNION 2027')}</text>
    <circle cx="${w / 2}" cy="${orientation === 'portrait' ? 200 : 130}" r="80" fill="#fff" stroke="url(#tb-gold)" stroke-width="3"/>
    <image href="${logoSrc}" x="${w / 2 - 76}" y="${(orientation === 'portrait' ? 200 : 130) - 76}" width="152" height="152" clip-path="url(#tb-crest)" preserveAspectRatio="xMidYMid slice"/>
    <text x="${w / 2}" y="${orientation === 'portrait' ? 340 : 250}" text-anchor="middle" fill="${pal.primary}" font-family="Arial,sans-serif" font-size="34" font-weight="800">${escapeXml(back.title || 'FACULTY & TEACHER EVENT PASS')}</text>
    <text x="${w / 2}" y="${orientation === 'portrait' ? 390 : 292}" text-anchor="middle" fill="${pal.primary}" opacity=".75" font-family="Arial,'Noto Sans Bengali',sans-serif" font-size="25">${escapeXml(back.subtitle || 'Police Lines School & College, Faridpur')}</text>
    <line x1="120" y1="${orientation === 'portrait' ? 440 : 322}" x2="${w - 120}" y2="${orientation === 'portrait' ? 440 : 322}" stroke="url(#tb-gold)" stroke-width="3"/>
    <text x="${orientation === 'portrait' ? 110 : 120}" y="${orientation === 'portrait' ? 500 : 352}" fill="${pal.primary}" font-family="Arial,sans-serif" font-size="24" font-weight="800" letter-spacing="1.5">GUIDELINES &amp; TERMS</text>
    ${instructions}
    ${back.emergencyPhone ? `<text x="${w / 2}" y="${orientation === 'portrait' ? 930 : 665}" text-anchor="middle" fill="${pal.primary}" font-family="Arial,sans-serif" font-size="24" font-weight="700">Help Desk: ${escapeXml(back.emergencyPhone)}</text>` : ''}
    <text x="${w / 2}" y="${orientation === 'portrait' ? 985 : 705}" text-anchor="middle" fill="${pal.primary}" font-family="monospace" font-size="24" font-weight="700">PASS ID: ${passId}</text>
    ${back.showSignature !== false ? `
      <line x1="${w / 2 - 170}" y1="${orientation === 'portrait' ? 1140 : 770}" x2="${w / 2 + 170}" y2="${orientation === 'portrait' ? 1140 : 770}" stroke="${pal.primary}" stroke-width="2"/>
      <text x="${w / 2}" y="${orientation === 'portrait' ? 1180 : 802}" text-anchor="middle" fill="${pal.primary}" font-family="Arial,sans-serif" font-size="22" font-weight="700">${escapeXml(back.signatureLabel || 'Principal / Convener')}</text>
    ` : ''}
    <rect x="0" y="${h - 72}" width="${w}" height="72" fill="${pal.headerDark}"/>
    <text x="${w / 2}" y="${h - 28}" text-anchor="middle" fill="#ffe48d" font-family="Arial,sans-serif" font-size="18" font-weight="700" letter-spacing="1.5">${escapeXml(back.footer || 'Official Cloud-Verified Credential')}</text>
  </g>
  <rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="${orientation === 'portrait' ? 67 : 48}" fill="none" stroke="url(#tb-gold)" stroke-width="${cfg.borderWidth || 8}"/>
</svg>`;
}

export function buildTeacherQrPayload(passId: string, token: string): string {
  return JSON.stringify({ type: 'TEACHER', id: passId, token });
}

export function extractTeacherRowCardProps(
  row: TeacherEnrichedRow,
  templates: TeacherCardTemplate[]
) {
  const defaultTemplate = templates.find((t) => t.isDefault) || templates[0] || null;
  const assignedTemplate =
    (row.pass?.templateId && templates.find((t) => t.id === row.pass?.templateId)) ||
    (row.customization?.templateId && templates.find((t) => t.id === row.customization?.templateId)) ||
    defaultTemplate;
  return {
    template: assignedTemplate,
    override: row.customization?.overrideJson || null,
  };
}
