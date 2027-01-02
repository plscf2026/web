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

  // Portrait 60mm x 90mm (900 x 1350) matching Teacher_Card.svg
  const qrBoxX = 642 + (cfg.qrOffsetX || 0);
  const qrBoxY = 847 + (cfg.qrOffsetY || 0);
  const rowStartY = 861;
  const rowGap = infoRows.length > 5 ? 38 : 44;

  const rowsMarkup = infoRows
    .map((row, idx) => {
      const y = rowStartY + idx * rowGap;
      return `
        <text x="104" y="${y}" font-size="${infoRows.length > 5 ? 25 : 27}">${escapeXml(row.label)}</text>
        <text x="320" y="${y}" font-size="${infoRows.length > 5 ? 25 : 27}">:</text>
        <text x="345" y="${y}" font-weight="700" font-size="${row.label === 'Teacher ID' ? 22 : infoRows.length > 5 ? 23 : 25}">${row.value}</text>
        ${idx < infoRows.length - 1 ? `<path d="M106 ${y + 15}H563" fill="none" stroke="url(#t-divider)" stroke-width="1"/>` : ''}
      `;
    })
    .join('');

  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="90mm" viewBox="0 0 900 1350" role="img" aria-label="পুলিশ লাইন্স স্কুল অ্যান্ড কলেজ, ফরিদপুর — Teacher ID">
  <defs>
    <linearGradient id="t-gold" x1="0" y1="0" x2="1" y2=".65">
      <stop stop-color="#9f5e0b"/><stop offset=".19" stop-color="#f4c64f"/><stop offset=".38" stop-color="#fff0a5"/><stop offset=".55" stop-color="${pal.accent}"/><stop offset=".79" stop-color="#ffdb66"/><stop offset="1" stop-color="#aa6e0c"/>
    </linearGradient>
    <linearGradient id="t-gold-edge" x1="0" y1="0" x2="0" y2="1">
      <stop stop-color="#fff1a2"/><stop offset=".34" stop-color="#e9ac26"/><stop offset=".73" stop-color="#9c5a0a"/><stop offset="1" stop-color="#f5c74c"/>
    </linearGradient>
    <radialGradient id="t-navy" cx=".47" cy=".14" r=".92">
      <stop stop-color="${pal.headerTop}"/><stop offset=".47" stop-color="${pal.headerMid}"/><stop offset=".77" stop-color="${pal.accent}"/><stop offset="1" stop-color="${pal.headerDark}"/>
    </radialGradient>
    <linearGradient id="t-blue" x1="0" y1=".4" x2=".55" y2="1">
      <stop stop-color="${pal.stripeA}"/><stop offset=".47" stop-color="${pal.headerTop}"/><stop offset=".74" stop-color="${pal.stripeB}"/><stop offset="1" stop-color="${pal.stripeA}"/>
    </linearGradient>
    <radialGradient id="t-paper" cx=".48" cy=".57" r=".66">
      <stop stop-color="${pal.paperTop}"/><stop offset=".69" stop-color="${pal.paperTop}"/><stop offset="1" stop-color="${pal.paperBottom}"/>
    </radialGradient>
    <linearGradient id="t-divider"><stop stop-color="#c68d26"/><stop offset="1" stop-color="#c68d26" stop-opacity="0"/></linearGradient>
    <linearGradient id="t-qr-divider" x1="0" x2="0" y1="0" y2="1">
      <stop stop-color="#d5a437" stop-opacity="0"/><stop offset=".16" stop-color="#d5a437"/><stop offset=".84" stop-color="#d5a437"/><stop offset="1" stop-color="#d5a437" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="t-crest-halo"><stop offset=".45" stop-color="${pal.stripeB}" stop-opacity=".66"/><stop offset="1" stop-color="${pal.stripeB}" stop-opacity="0"/></radialGradient>
    <radialGradient id="t-portrait-paper"><stop stop-color="#fff"/><stop offset="1" stop-color="#f0f1f0"/></radialGradient>
    <linearGradient id="t-silhouette" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="#c7cdd0"/><stop offset="1" stop-color="#a9b4bf"/></linearGradient>
    <pattern id="t-header-pattern" width="54" height="48" patternUnits="userSpaceOnUse">
      <path d="M0 12 13.5 0 27 12 40.5 0 54 12V36L40.5 48 27 36 13.5 48 0 36ZM0 12l13.5 12L27 12l13.5 12L54 12M0 36l13.5-12L27 36l13.5-12L54 36M27 12v24" fill="none" stroke="#d4a03a" stroke-width="1.25"/>
    </pattern>
    <pattern id="t-guilloche" width="44" height="30" patternUnits="userSpaceOnUse">
      <path d="M0 15Q11 0 22 15T44 15M0 30Q11 15 22 30T44 30M0 0Q11-15 22 0T44 0" fill="none" stroke="#c68d26" stroke-width=".9"/>
    </pattern>
    <clipPath id="t-card-edge"><rect x="6" y="6" width="888" height="1338" rx="67"/></clipPath>
    <clipPath id="t-crest-edge"><circle cx="450" cy="140" r="106.5"/></clipPath>
    <clipPath id="t-portrait-edge"><rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${pr}"/></clipPath>
  </defs>

  <g clip-path="url(#t-card-edge)">
    <rect width="900" height="1350" fill="url(#t-paper)"/>
    <rect x="6" y="430" width="888" height="620" fill="url(#t-guilloche)" opacity=".14"/>
    ${bgImageLayer}

    <!-- Bottom decorative gold sweeps -->
    <path d="M0 1210C180 1160 360 1265 560 1235 720 1210 830 1165 900 1120V1350H0Z" fill="url(#t-gold)" opacity=".35"/>
    <path d="M642 1346C772 1328 853 1247 905 1178V1350H642Z" fill="url(#t-gold)"/>
    <path d="M670 1346C782 1328 864 1254 905 1212V1350H670Z" fill="url(#t-navy)"/>
    <path d="M673 1346C782 1333 856 1267 905 1224V1249C844 1313 769 1342 673 1346Z" fill="url(#t-blue)"/>
    <text x="64" y="1282" fill="${pal.primary}" opacity=".75" font-family="Arial,sans-serif" font-size="20" font-weight="700" letter-spacing="2">GRAND REUNION 2027</text>
    <text x="64" y="1308" fill="${pal.primary}" opacity=".55" font-family="Arial,sans-serif" font-size="14" font-weight="600">OFFICIAL PERSONALIZED FACULTY PASS</text>

    <!-- Header waves -->
    <path d="M0 0H900V436C743 529 613 591 487 607 302 630 117 592 0 490Z" fill="url(#t-gold)"/>
    <path d="M0 0H900V423C735 527 613 581 483 599 298 623 108 574 0 474Z" fill="url(#t-blue)"/>
    <path d="M0 0H900V400C761 494 616 563 476 583 295 610 106 557 0 437Z" fill="url(#t-navy)"/>
    <path d="M635 0H900V263C843 154 747 50 635 0Z" fill="url(#t-header-pattern)" opacity=".45"/>
    <path d="M0 154C58 75 121 30 222 0H269C143 49 67 118 0 221Z" fill="url(#t-blue)"/>
    <path d="M0 170C72 67 152 26 231 0H258C129 55 51 132 0 246Z" fill="url(#t-gold)"/>
    <path d="M0 452C106 572 295 625 476 598 616 578 761 509 900 415" fill="none" stroke="#fff3b8" stroke-width="1.2" opacity=".75"/>

    <!-- Institution Crest -->
    <circle cx="450" cy="140" r="143" fill="url(#t-crest-halo)"/>
    <circle cx="450" cy="140" r="108" fill="#fff" stroke="url(#t-gold)" stroke-width="3"/>
    <image href="${logoSrc}" x="339" y="29" width="222" height="222" clip-path="url(#t-crest-edge)" preserveAspectRatio="xMidYMid slice"/>

    <!-- School Name Bangla & English -->
    <text x="450" y="308" text-anchor="middle" fill="#2b1d00" font-family="'Kohinoor Bangla','Noto Serif Bengali','Noto Sans Bengali',Arial,sans-serif" font-weight="800" font-size="40">পুলিশ লাইন্স স্কুল অ্যান্ড কলেজ, ফরিদপুর</text>
    <text x="450" y="356" text-anchor="middle" fill="#3b2a00" font-family="Arial,sans-serif" font-weight="700" font-size="26" letter-spacing="3">POLICE LINES SCHOOL &amp; COLLEGE</text>
    <path d="M146 385H754" stroke="#e9ba49" stroke-width="1.5"/>
    <path d="m303 385 17-19h260l17 19-17 19H320Z" fill="url(#t-gold)" stroke="#ffdb6f" stroke-width="1.2"/>
    <text x="450" y="395" text-anchor="middle" fill="#2b1d00" font-family="Arial,sans-serif" font-weight="700" font-size="26" letter-spacing="3">FARIDPUR</text>

    <!-- Portrait Frame -->
    <rect x="${px - 9}" y="${py - 9}" width="${pw + 18}" height="${ph + 18}" rx="${pr + 9}" fill="url(#t-gold)" stroke="#be861d" stroke-width="1.4"/>
    <rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="${pr}" fill="url(#t-portrait-paper)"/>
    ${photoMarkup}

    <!-- Role Badge Icon Circle -->
    <g transform="translate(${px + pw - 7} ${py + ph - 10})">
      <circle r="35" fill="#000" opacity=".25" cy="5"/>
      <circle r="34" fill="url(#t-gold)"/>
      <circle r="28.5" fill="${pal.badgeBg}" stroke="url(#t-gold-edge)" stroke-width="2"/>
      <g fill="#ffe48d">
        <path d="M0-14 19-6 0 2-19-6Z"/>
        <path d="M-11 0 0 4.6 11 0V9Q0 16-11 9Z"/>
        <path d="M15-4V9" fill="none" stroke="#ffe48d" stroke-width="1.8"/>
        <circle cx="15" cy="11" r="2.6"/>
      </g>
    </g>

    <!-- Divider & Name -->
    <g fill="url(#t-gold)"><path d="M356 709H436M464 709H544" stroke="#c89624" stroke-width="1.2"/><path d="m441 709 9-7 9 7-9 7Z"/></g>
    <text x="450" y="751" fill="${pal.primary}" text-anchor="middle" font-family="${escapeXml(cfg.fontFamily || 'Georgia, serif')}" font-size="${nameSize}" font-weight="700">${fullName}</text>

    <!-- Prominent TEACHER Ribbon -->
    <g>
      <path d="M153 789H747M196 781h109m290 0h109m-508 16h109m290 0h109" fill="none" stroke="#d4a03a" stroke-width="1.25"/>
      <path d="m305 789 19-22h252l19 22-19 22H324Z" fill="${pal.badgeBg}" stroke="${pal.headerTop}" stroke-width="3"/>
      <text x="450" y="798" text-anchor="middle" fill="${pal.badgeText}" font-family="Arial,sans-serif" font-size="23" font-weight="700" letter-spacing="5">${badgeLabel}</text>
    </g>

    <!-- Details & Vertical Divider -->
    <path d="M590 833V1065" fill="none" stroke="url(#t-qr-divider)" stroke-width="1.6"/>
    <g fill="${pal.primary}" font-family="Arial,'Kohinoor Bangla','Noto Sans Bengali',sans-serif">
      ${rowsMarkup}
    </g>

    <!-- QR Code Frame -->
    <rect x="${qrBoxX}" y="${qrBoxY}" width="${qrSize + 16}" height="${qrSize + 16}" rx="18" fill="url(#t-gold)" stroke="#c79323" stroke-width="1.2"/>
    <g transform="translate(${qrBoxX + 8} ${qrBoxY + 8})">
      <rect width="${qrSize}" height="${qrSize}" rx="10" fill="#fff"/>
      ${qrMarkup}
    </g>

    ${cfg.showVerticalLabel !== false ? `<text transform="translate(60 935) rotate(-90)" text-anchor="middle" fill="#c68d26" opacity=".75" font-family="Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="5">${verticalLabel}</text>` : ''}
  </g>

  <rect x="6" y="6" width="888" height="1338" rx="67" fill="none" stroke="url(#t-gold-edge)" stroke-width="${cfg.borderWidth || 8}"/>
  <rect x="10.5" y="10.5" width="879" height="1329" rx="63" fill="none" stroke="#f7d778" stroke-opacity=".72" stroke-width="1.4"/>
  <rect x="19" y="19" width="862" height="1312" rx="55" fill="none" stroke="url(#t-gold)" stroke-width="1.6" opacity=".8"/>
</svg>`;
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
