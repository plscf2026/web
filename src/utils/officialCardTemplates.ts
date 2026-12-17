/**
 * Police Lines School & College, Faridpur - Grand Reunion Platform
 * Official Vector SVG Card Engine
 * 
 * Supports 3 authoritative institution designs:
 * 1. Current Student Card (Student_Card.svg) - Deep Navy & Azure Blue Theme
 * 2. Parent / Guardian Pass Card (parents_card.svg) - Emerald & Forest Green Theme
 * 3. Alumni Member Card (Alumni_Card_template.svg) - Royal Maroon & Burgundy Wine Theme
 * 
 * Features:
 * - Deterministic SVG defs namespacing (prevents gradient / clipPath collisions when multiple cards are on screen)
 * - Dynamic photo embedding into the official gold frame
 * - Scannable cryptographic QR code embedding
 * - Long name automatic font scaling
 * - 300+ DPI Canvas rasterization
 * - Standalone individual PDF generation
 * - Isolated iframe high-resolution printing
 */

import { jsPDF } from 'jspdf';
import { studentCardSvgRaw } from '../assets/cards/studentCardSvgRaw';
import { formatCardSerialNumber } from './cardSerial';
import { parentCardSvgRaw } from '../assets/cards/parentCardSvgRaw';
import { alumniCardSvgRaw } from '../assets/cards/alumniCardSvgRaw';
import { StudentIdCardRecord } from '../types/idcard';
import { sanitizeImageUrl } from './security';

export type CardType = 'student' | 'alumni' | 'parent';

export interface OfficialCardData {
  cardType?: CardType;
  name: string;
  classOrBatch?: string;
  yearOrSession?: string | number;
  mobile?: string;
  gender?: 'male' | 'female' | string | null;
  token?: string;
  cardSerialNumber?: number | null;
  cardSerialFormatted?: string | null;
  registrationId?: string;
  photoUrl?: string | null;
  qrDataUrl?: string | null;
  uniqueId?: string;
  isPreview?: boolean;
}

const MOBILE_PLACEHOLDERS = new Set(['01XXX XXXXXX', '01XXXXXXXXX', 'N/A', 'Verified Pass']);

/**
 * Formats a mobile number for the Identity Details section of an ID card.
 * Female registrants display only the last 4 digits with preceding characters masked as `*`.
 * Male registrants, missing/invalid gender values, and preview placeholders pass through safely.
 */
export function formatMobileForIdCard(
  mobile?: string | null,
  gender?: string | null
): string {
  if (mobile === undefined || mobile === null) return '';
  const trimmed = String(mobile).trim();
  if (!trimmed || MOBILE_PLACEHOLDERS.has(trimmed)) return trimmed;

  const normalizedGender = typeof gender === 'string' ? gender.trim().toLowerCase() : '';
  if (normalizedGender === 'female') {
    if (trimmed.length <= 4) return '*'.repeat(trimmed.length);
    return '*'.repeat(trimmed.length - 4) + trimmed.slice(-4);
  }

  return trimmed;
}

/**
 * Convert any remote or blob image URL into a standalone Base64 Data URL.
 * Required because modern web browsers isolate SVG Blob URLs during canvas rasterization
 * and refuse to load external HTTPS subresources inside SVG <img> elements.
 */
export async function convertImageUrlToDataUrl(url?: string | null): Promise<string> {
  if (!url || typeof url !== 'string' || !url.trim()) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('data:image/')) return trimmed;

  // 1. Browser/Node fetch with CORS
  if (typeof fetch !== 'undefined') {
    try {
      const response = await fetch(trimmed, { mode: 'cors' });
      if (response.ok) {
        if (typeof FileReader !== 'undefined') {
          const blob = await response.blob();
          return await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve((reader.result as string) || trimmed);
            reader.onerror = () => resolve(trimmed);
            reader.readAsDataURL(blob);
          });
        } else if (typeof Buffer !== 'undefined') {
          const arrayBuffer = await response.arrayBuffer();
          const buffer = Buffer.from(arrayBuffer);
          const mime = response.headers.get('content-type') || 'image/webp';
          return `data:${mime};base64,${buffer.toString('base64')}`;
        }
      }
    } catch {
      // Fetch failed (network or CORS block), proceed to Image canvas fallback
    }
  }

  // 2. Offscreen Canvas fallback for browser context
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    try {
      const dataUri = await new Promise<string>((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width || 400;
            canvas.height = img.naturalHeight || img.height || 400;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0);
              resolve(canvas.toDataURL('image/jpeg', 0.95));
              return;
            }
          } catch {}
          resolve(trimmed);
        };
        img.onerror = () => resolve(trimmed);
        img.src = trimmed;
      });
      return dataUri;
    } catch {}
  }

  return trimmed;
}

/**
 * Preload all external assets (specifically student photo and QR code)
 * into Base64 Data URIs so that rasterization never encounters cross-origin or SVG sandboxing issues.
 */
export async function preloadCardAssets(data: OfficialCardData): Promise<OfficialCardData> {
  const cloned: OfficialCardData = { ...data };
  if (cloned.photoUrl && !cloned.photoUrl.startsWith('data:image/')) {
    try {
      const converted = await convertImageUrlToDataUrl(cloned.photoUrl);
      if (converted && converted.startsWith('data:image/')) {
        cloned.photoUrl = converted;
      }
    } catch (err) {
      console.warn('[OfficialCard] Error preloading photo to dataUrl:', err);
    }
  }
  return cloned;
}

const REFERENCED_DEF_IDS = [
  'blue',
  'book',
  'building-lettering-softness',
  'campus-edge',
  'campus-mask',
  'campus-soft-edge',
  'card-edge',
  'crest-edge',
  'crest-halo',
  'divider',
  'gold',
  'gold-edge',
  'guil-fade',
  'guil-mask',
  'guilloche',
  'header-pattern',
  'laurel',
  'laurel-fold',
  'laurel-gold',
  'laurel-leaf',
  'laurel-leaf-narrow',
  'laurel-relief',
  'laurel-stem',
  'navy',
  'paper',
  'portrait-edge',
  'portrait-paper',
  'portrait-shadow',
  'portrait-silhouette',
  'qr-divider',
  'school-name-lettering',
];

function escapeXml(unsafe?: string | number | null): string {
  if (unsafe === null || unsafe === undefined) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Determine the appropriate card type based on record fields
 */
export function resolveCardType(
  student?: Partial<StudentIdCardRecord> | null,
  isParentPass = false
): CardType {
  if (isParentPass) return 'parent';
  if (!student) return 'student';

  // Explicit category check
  if (student.category === 'current') return 'student';
  if (student.category === 'former') return 'alumni';

  // Batch name or passing year inference
  const batchStr = (student.batchName || student.batchYear || '').toLowerCase();
  if (batchStr.includes('class') || batchStr.includes('student') || batchStr.includes('শ্রেণী')) {
    return 'student';
  }

  return 'alumni';
}

/**
 * Build a sanitized, namespaced SVG string for the specified card
 */
export function buildOfficialCardSvg(data: OfficialCardData): string {
  const cardType: CardType = data.cardType || 'student';

  // 1. Select the base SVG template
  let svg =
    cardType === 'parent'
      ? parentCardSvgRaw
      : cardType === 'alumni'
      ? alumniCardSvgRaw
      : studentCardSvgRaw;

  // 2. Namespace all internal gradient, mask, and clipPath IDs to avoid collision
  const uid = (data.uniqueId || `card_${Math.random().toString(36).substring(2, 9)}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );

  for (const rid of REFERENCED_DEF_IDS) {
    const namespacedId = `${rid}_${uid}`;
    // Replace definitions id="..."
    svg = svg.split(`id="${rid}"`).join(`id="${namespacedId}"`);
    // Replace url(#...) references
    svg = svg.split(`url(#${rid})`).join(`url(#${namespacedId})`);
    // Replace xlink:href="#..." references
    svg = svg.split(`xlink:href="#${rid}"`).join(`xlink:href="#${namespacedId}"`);
    svg = svg.split(`href="#${rid}"`).join(`href="#${namespacedId}"`);
  }

  // 3. Format and scale the attendee / guardian name
  const rawName = data.name.trim() || (cardType === 'parent' ? 'GUARDIAN NAME' : cardType === 'alumni' ? 'ALUMNI NAME' : 'STUDENT NAME');
  const safeName = escapeXml(rawName);
  const nameLen = rawName.length;
  const nameFontSize = nameLen > 28 ? 32 : nameLen > 22 ? 38 : nameLen > 16 ? 44 : 50;

  svg = svg.replace(
    /<text id="student-name"[^>]*>.*?<\/text>/,
    `<text id="student-name_${uid}" x="450" y="751" fill="${
      cardType === 'parent' ? '#07251c' : cardType === 'alumni' ? '#2b0a17' : '#091e3f'
    }" text-anchor="middle" font-family="Georgia, 'Kohinoor Bangla', 'Noto Serif Bengali', 'Noto Sans Bengali', serif" font-size="${nameFontSize}" font-weight="700">${safeName}</text>`
  );

  const getAlumniFieldFontSize = (value: string): number => {
    const len = value.length;
    if (len > 24) return 17;
    if (len > 20) return 19;
    return 22;
  };

  // 4. Class / Batch / Linked Student Name field
  const rawClass = (data.classOrBatch ?? '').toString().trim() || (cardType === 'parent' ? 'STUDENT NAME' : cardType === 'alumni' ? '2018' : 'X');
  const safeClass = escapeXml(rawClass);
  const classFontSize =
    cardType === 'alumni'
      ? getAlumniFieldFontSize(rawClass)
      : rawClass.length > 24 ? 17 : rawClass.length > 18 ? 20 : rawClass.length > 14 ? 23 : 28;
  svg = svg.replace(
    /<text id="student-class"[^>]*>.*?<\/text>/,
    `<text id="student-class_${uid}" x="345" y="861" font-size="${classFontSize}">${safeClass}</text>`
  );

  // 5. Year / Last Class Attended / Relation with Student field
  const rawYear = (data.yearOrSession ?? '').toString().trim() || (cardType === 'parent' ? 'Guardian' : cardType === 'alumni' ? 'SSC' : '2026');
  const safeYear = escapeXml(rawYear);
  const yearFontSize =
    cardType === 'alumni'
      ? getAlumniFieldFontSize(rawYear)
      : rawYear.length > 24 ? 17 : rawYear.length > 18 ? 20 : rawYear.length > 14 ? 23 : 28;
  svg = svg.replace(
    /<text id="year"[^>]*>.*?<\/text>/,
    `<text id="year_${uid}" x="345" y="905" font-size="${yearFontSize}">${safeYear}</text>`
  );

  // 6. Mobile Number field (Gender-masked cleanly ONLY inside ID Card display)
  const rawInputMobile = (data.mobile ?? '').toString().trim();
  const formattedMobile = rawInputMobile
    ? formatMobileForIdCard(rawInputMobile, data.gender)
    : '01XXX XXXXXX';
  const safeMobile = escapeXml(formattedMobile);
  const mobileFontSize = cardType === 'alumni' ? getAlumniFieldFontSize(formattedMobile) : '23.49';
  svg = svg.replace(
    /<text id="mobile-number"[^>]*>.*?<\/text>/,
    `<text id="mobile-number_${uid}" x="345" y="949" font-size="${mobileFontSize}">${safeMobile}</text>`
  );

  // 7. Card Serial No. field (falls back to data.token when legacy callers omit cardSerial fields)
  const resolvedSerial =
    formatCardSerialNumber(data.cardSerialNumber) ||
    (data.cardSerialFormatted !== undefined && data.cardSerialFormatted !== null
      ? String(data.cardSerialFormatted).trim()
      : '');
  const rawToken = (
    resolvedSerial ||
    data.token ||
    (cardType === 'parent' ? '00450' : cardType === 'alumni' ? '00450' : '00450')
  ).toString().trim();
  const safeToken = escapeXml(rawToken);
  const tokenFontSize = cardType === 'alumni' ? getAlumniFieldFontSize(rawToken) : '19.62';
  svg = svg.replace(
    /<text id="token-number"[^>]*>.*?<\/text>/,
    `<text id="token-number_${uid}" x="345" y="993" font-size="${tokenFontSize}">${safeToken}</text>`
  );

  // 8. Registration ID field
  const rawRegId = (
    data.registrationId || (cardType === 'parent' ? 'PAR-REG-0000' : cardType === 'alumni' ? 'ALM-DEMO-0045' : 'REG-DEMO-0045')
  ).toString().trim();
  const safeRegId = escapeXml(rawRegId);
  const regIdFontSize = cardType === 'alumni' ? getAlumniFieldFontSize(rawRegId) : '21.27';
  svg = svg.replace(
    /<text id="registration-id"[^>]*>.*?<\/text>/,
    `<text id="registration-id_${uid}" x="345" y="1037" font-size="${regIdFontSize}">${safeRegId}</text>`
  );

  // 9. Photo integration (strict URL scheme validation)
  const sanitizedPhoto = data.photoUrl ? sanitizeImageUrl(data.photoUrl.trim()) : '';
  if (sanitizedPhoto && !sanitizedPhoto.startsWith('data:image/svg+xml')) {
    const safePhoto = escapeXml(sanitizedPhoto);
    const photoTag = `<image id="student-photo_${uid}" x="330" y="434" width="240" height="248" preserveAspectRatio="xMidYMid slice" clip-path="url(#portrait-edge_${uid})" xlink:href="${safePhoto}" href="${safePhoto}" />`;
    // Inject right after the silhouette group
    svg = svg.replace(
      new RegExp(`(<g clip-path="url\\(#portrait-edge_${uid}\\)"[^>]*>.*?<\\/g>)`, 's'),
      `$1\n    ${photoTag}`
    );
  }

  // 10. QR Code integration
  if (data.qrDataUrl && data.qrDataUrl.trim()) {
    const safeQr = escapeXml(data.qrDataUrl.trim());
    const qrImageTag = `<image id="qr-image_${uid}" x="8" y="8" width="154" height="154" preserveAspectRatio="xMidYMid meet" xlink:href="${safeQr}" href="${safeQr}" />`;
    // Replace the default placeholder inside qr-code
    svg = svg.replace(
      /<path id="qr-modules[^"]*"[^>]*\/>\s*<g id="qr-placeholder[^"]*"[^>]*>.*?<\/g>\s*<\/g>/s,
      `${qrImageTag}\n    </g>`
    );
  }

  return svg;
}

export const HIGH_RES_CARD_WIDTH = 1800;
export const HIGH_RES_CARD_HEIGHT = 2700;

/**
 * Rewrite root <svg> physical units (e.g. width="60mm" height="90mm") to explicit
 * high-resolution pixel dimensions (1800x2700 = 762 DPI at 60x90mm) when rasterizing
 * via offscreen Image + Canvas so Safari/WebKit and mobile browsers do not allocate
 * low-DPI (~227x340px) offscreen buffers for vector shapes, gradients, or shadows.
 */
export function prepareSvgForHighResRasterization(
  svgString: string,
  width = HIGH_RES_CARD_WIDTH,
  height = HIGH_RES_CARD_HEIGHT
): string {
  return svgString.replace(/<svg\b([^>]*)>/i, (_fullMatch, attrs) => {
    let updatedAttrs = attrs
      .replace(/\s+width="[^"]*"/i, '')
      .replace(/\s+height="[^"]*"/i, '');
    updatedAttrs = ` width="${width}" height="${height}"${updatedAttrs}`;
    return `<svg${updatedAttrs}>`;
  });
}

/**
 * Convert an SVG string into a high-resolution HTML5 Canvas
 */
export function rasterizeSvgToCanvas(
  svgString: string,
  width = HIGH_RES_CARD_WIDTH,
  height = HIGH_RES_CARD_HEIGHT
): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Window context is required for canvas rasterization'));
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Failed to create canvas 2D rendering context'));
      return;
    }

    const startLoad = () => {
      const sizedSvg = prepareSvgForHighResRasterization(svgString, width, height);
      const svgBlob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
      const URLObj: typeof URL =
        (typeof window !== 'undefined' && ((window as any).URL || (window as any).webkitURL)) || URL;
      const blobUrl = URLObj.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        const drawToCanvas = () => {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);
          URLObj.revokeObjectURL(blobUrl);
          resolve(canvas);
        };
        // Wait for nested base64 <image> elements inside the SVG to decode before drawing (Safari/WebKit fix)
        if (typeof img.decode === 'function') {
          img.decode().then(drawToCanvas, drawToCanvas);
        } else {
          drawToCanvas();
        }
      };
      img.onerror = (e) => {
        URLObj.revokeObjectURL(blobUrl);
        reject(new Error(`Failed to load SVG into image element: ${e}`));
      };
      img.src = blobUrl;
    };

    const fontsReady = (document as any)?.fonts?.ready;
    if (fontsReady && typeof fontsReady.then === 'function') {
      fontsReady.then(startLoad, startLoad);
    } else {
      startLoad();
    }
  });
}

async function rasterizeOfficialCardCanvas(data: OfficialCardData): Promise<HTMLCanvasElement> {
  const readyData = await preloadCardAssets(data);
  const svgString = buildOfficialCardSvg(readyData);
  // Render all official cards (Student, Guardian, Alumni) at 1800x2700 (~762 DPI on 60x90mm)
  // so small facade lettering, laurel branches, and details remain razor-sharp in all exports.
  return rasterizeSvgToCanvas(svgString, 1800, 2700);
}

async function renderOfficialCardPngDataUrl(data: OfficialCardData): Promise<string> {
  const canvas = await rasterizeOfficialCardCanvas(data);
  return canvas.toDataURL('image/png', 1.0);
}

/**
 * Generate a standalone high-resolution individual ID Card Photo (PNG)
 */
export async function generateOfficialCardImage(
  data: OfficialCardData
): Promise<{ dataUrl: string; blob: Blob }> {
  const canvas = await rasterizeOfficialCardCanvas(data);

  const dataUrl = canvas.toDataURL('image/png', 1.0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Canvas toBlob returned null'));
    }, 'image/png', 1.0);
  });

  return { dataUrl, blob };
}

/**
 * Generate a standalone high-resolution individual ID Card Photo (JPG, 762 DPI)
 */
export async function generateOfficialCardJpg(
  data: OfficialCardData,
  quality = 0.98
): Promise<{ dataUrl: string; blob: Blob }> {
  const canvas = await rasterizeOfficialCardCanvas(data);
  const safeQuality = Math.min(1, Math.max(0.85, quality));
  const dataUrl = canvas.toDataURL('image/jpeg', safeQuality);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Canvas toBlob returned null'));
    }, 'image/jpeg', safeQuality);
  });
  return { dataUrl, blob };
}

/**
 * Build a print-ready 60 × 90 mm PDF Blob from an already-rasterized PNG Data URL
 * so mobile callers can reuse a single canvas pass for both Photo and PDF.
 */
export function buildPdfFromCardDataUrl(
  dataUrl: string,
  options?: { includeDataUri?: boolean }
): { pdfBlob: Blob; pdfDataUri: string; fileSizeBytes: number } {
  // Standard CR80 / 60 × 90 mm card size
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [60, 90],
    compress: true,
  });

  doc.addImage(dataUrl, 'PNG', 0, 0, 60, 90, undefined, 'SLOW');

  const arrayBuffer = doc.output('arraybuffer');
  const pdfBlob = new Blob([arrayBuffer], { type: 'application/pdf' });
  const pdfDataUri = options?.includeDataUri === false ? '' : doc.output('datauristring');

  return {
    pdfBlob,
    pdfDataUri,
    fileSizeBytes: arrayBuffer.byteLength,
  };
}

/**
 * Generate a standalone individual print-ready PDF (60 × 90 mm) matching physical card format
 */
export async function generateOfficialCardPdf(
  data: OfficialCardData,
  options?: { includeDataUri?: boolean }
): Promise<{ pdfBlob: Blob; pdfDataUri: string; fileSizeBytes: number }> {
  const dataUrl = await renderOfficialCardPngDataUrl(data);
  return buildPdfFromCardDataUrl(dataUrl, options);
}

/**
 * Dedicated isolated high-resolution print routine via hidden iframe
 */
export async function printOfficialCard(
  data: OfficialCardData,
  title = 'Official ID Card'
): Promise<void> {
  const { dataUrl } = await generateOfficialCardImage(data);

  let iframe = document.getElementById('official-card-print-iframe') as HTMLIFrameElement;
  if (!iframe) {
    iframe = document.createElement('iframe');
    iframe.id = 'official-card-print-iframe';
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.style.visibility = 'hidden';
    document.body.appendChild(iframe);
  }

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    window.print();
    return;
  }

  let hasPrinted = false;
  const triggerPrintOnce = () => {
    if (hasPrinted) return;
    hasPrinted = true;
    setTimeout(() => {
      iframe?.contentWindow?.focus();
      iframe?.contentWindow?.print();
    }, 150);
  };
  iframe.onload = null;

  doc.open();
  doc.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${escapeXml(title)}</title>
        <style>
          @page {
            size: auto;
            margin: 0;
          }
          body {
            margin: 0;
            padding: 8mm 0;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            font-family: system-ui, -apple-system, sans-serif;
            background: #ffffff;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .card-container {
            width: 60mm;
            height: 90mm;
            border-radius: 4mm;
            overflow: hidden;
            box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            page-break-inside: avoid;
          }
          .card-container img {
            width: 100%;
            height: 100%;
            display: block;
            object-fit: cover;
          }
        </style>
      </head>
      <body>
        <div class="card-container">
          <img src="${escapeXml(sanitizeImageUrl(dataUrl))}" alt="ID Card" />
        </div>
      </body>
    </html>
  `);
  doc.close();

  const imgEl = doc.querySelector('img');
  if (imgEl && typeof imgEl.decode === 'function') {
    await imgEl.decode().catch(() => {});
  }
  triggerPrintOnce();
}

export interface MobileDownloadContext {
  isMobile: boolean;
  isIOS: boolean;
  isInAppWebView: boolean;
  canShareFiles: boolean;
}

/**
 * Inspect userAgent & Web Share Level 2 capability without mutating globals.
 */
export function detectMobileDownloadContext(userAgentOverride?: string): MobileDownloadContext {
  const ua =
    typeof userAgentOverride === 'string'
      ? userAgentOverride
      : typeof navigator !== 'undefined' && navigator.userAgent
      ? navigator.userAgent
      : '';
  const isIPadDesktopUA =
    typeof userAgentOverride !== 'string' &&
    typeof navigator !== 'undefined' &&
    /Macintosh/i.test(ua) &&
    Number((navigator as any).maxTouchPoints || 0) > 1;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPadDesktopUA;
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) || isIOS;
  const isInAppWebView =
    /FBAN|FBAV|FBIOS|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger|WhatsApp|Snapchat|BytedanceWebview|TikTok|; wv\)/i.test(
      ua
    ) ||
    (isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua));
  const canShareFiles =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function';

  return { isMobile, isIOS, isInAppWebView, canShareFiles };
}

/**
 * Trigger a browser file download using an Object URL (`blob:`) instead of a raw
 * multi-megabyte `data:` URI (which hits Chrome/Android DownloadManager URL limits
 * and fails silently on mobile browsers). Delays DOM node & Object URL cleanup so
 * mobile browsers finish reading the Blob stream asynchronously.
 */
export function triggerBlobDownload(
  blob: Blob,
  filename: string,
  options?: {
    revokeDelayMs?: number;
    skipAutoRevoke?: boolean;
  }
): { blobUrl: string } {
  const URLObj: typeof URL =
    (typeof window !== 'undefined' && ((window as any).URL || (window as any).webkitURL)) || URL;
  const blobUrl = URLObj.createObjectURL(blob);

  if (typeof document !== 'undefined') {
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = filename;
    link.rel = 'noopener';
    if (typeof link.setAttribute === 'function') {
      link.setAttribute('aria-hidden', 'true');
    }
    link.style.position = 'fixed';
    link.style.left = '-9999px';
    link.style.top = '-9999px';
    link.style.opacity = '0';
    link.style.pointerEvents = 'none';
    document.body.appendChild(link);
    link.click();

    // Defer DOM removal & Object URL revocation so mobile browsers/WebKit can complete the read
    setTimeout(() => {
      try {
        if (link.parentNode) {
          link.parentNode.removeChild(link);
        }
      } catch {}
    }, 1500);
  }

  if (!options?.skipAutoRevoke) {
    const delay = typeof options?.revokeDelayMs === 'number' ? options.revokeDelayMs : 60000;
    setTimeout(() => {
      try {
        URLObj.revokeObjectURL(blobUrl);
      } catch {}
    }, delay);
  }

  return { blobUrl };
}

