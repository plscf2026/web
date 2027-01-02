/**
 * Teacher ID Card Rendering, Export & A4 Print Layout Engine
 * Explicit user-triggered downloads only (no auto-saving to user device).
 */

import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import {
  TeacherCardTemplate,
  TeacherCardTemplateConfig,
  TeacherEnrichedRow,
} from '../types/teacher';
import {
  buildTeacherQrPayload,
  extractTeacherRowCardProps,
  renderTeacherCardBackSvg,
  renderTeacherCardFrontSvg,
} from './teacherCardTemplate';
import { triggerBlobDownload } from './officialCardTemplates';

const cachedLogoDataUrl: { value: string | null } = { value: null };

async function getSchoolLogoDataUrl(): Promise<string> {
  if (cachedLogoDataUrl.value) return cachedLogoDataUrl.value;
  if (typeof window === 'undefined') return '/assets/school_logo.png';
  try {
    const res = await fetch('/assets/school_logo.png', { cache: 'force-cache' });
    if (!res.ok) return '/assets/school_logo.png';
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || '/assets/school_logo.png'));
      reader.onerror = () => resolve('/assets/school_logo.png');
      reader.readAsDataURL(blob);
    });
    cachedLogoDataUrl.value = dataUrl;
    return dataUrl;
  } catch {
    return '/assets/school_logo.png';
  }
}

async function fetchImageAsDataUrl(url?: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to encode photo'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function generateTeacherQrDataUrl(payload: string): Promise<string> {
  try {
    return await QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 512,
      color: { dark: '#07121f', light: '#ffffff' },
    });
  } catch {
    return '';
  }
}

export async function generateTeacherCardSvg(
  row: TeacherEnrichedRow,
  templates: TeacherCardTemplate[],
  side: 'front' | 'back' = 'front',
  customOverride?: Partial<TeacherCardTemplateConfig> | null,
  customTemplate?: TeacherCardTemplate | null
): Promise<string> {
  const { template, override } = extractTeacherRowCardProps(row, templates);
  const useTemplate = customTemplate ?? template;
  const useOverride = customOverride ?? override;
  const logoDataUrl = await getSchoolLogoDataUrl();

  if (side === 'back') {
    return renderTeacherCardBackSvg(row.teacher, row.pass, {
      template: useTemplate,
      override: useOverride,
      logoDataUrl,
    });
  }

  const qrPayload =
    row.pass?.qrPayload ||
    buildTeacherQrPayload(row.pass?.passId || row.teacher.teacherCode, row.pass?.token || 'PENDING');
  const [qrDataUrl, photoDataUrl] = await Promise.all([
    generateTeacherQrDataUrl(qrPayload),
    fetchImageAsDataUrl(row.teacher.signedPhotoUrl),
  ]);

  return renderTeacherCardFrontSvg(row.teacher, row.pass, qrDataUrl, {
    template: useTemplate,
    override: useOverride,
    photoDataUrl,
    logoDataUrl,
  });
}

export function rasterizeSvgToPng(
  svgString: string,
  width = 1200,
  height = 1800
): Promise<{ blob: Blob; dataUrl: string }> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    const blob = new Blob([svgString], { type: 'image/svg+xml' });
    return Promise.resolve({
      blob,
      dataUrl: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgString)}`,
    });
  }

  return new Promise((resolve, reject) => {
    const sized = svgString
      .replace(/width="[^"]*"/, `width="${width}"`)
      .replace(/height="[^"]*"/, `height="${height}"`);
    const blob = new Blob([sized], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();

    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      const dataUrl = canvas.toDataURL('image/png', 1.0);
      canvas.toBlob(
        (pngBlob) => {
          if (pngBlob) resolve({ blob: pngBlob, dataUrl });
          else reject(new Error('Failed to create PNG blob'));
        },
        'image/png',
        1.0
      );
    };

    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(new Error(`SVG rasterization failed: ${String(e)}`));
    };

    img.src = url;
  });
}

export async function downloadTeacherCardSvg(
  row: TeacherEnrichedRow,
  templates: TeacherCardTemplate[],
  side: 'front' | 'back' = 'front'
): Promise<void> {
  const svg = await generateTeacherCardSvg(row, templates, side);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const fileName = `${row.pass?.passId || row.teacher.teacherCode}-${side}.svg`;
  triggerBlobDownload(blob, fileName);
}

export async function downloadTeacherCardPng(
  row: TeacherEnrichedRow,
  templates: TeacherCardTemplate[],
  side: 'front' | 'back' = 'front'
): Promise<void> {
  const { template } = extractTeacherRowCardProps(row, templates);
  const isLandscape = template?.orientation === 'landscape';
  const svg = await generateTeacherCardSvg(row, templates, side);
  const { blob } = await rasterizeSvgToPng(svg, isLandscape ? 1800 : 1200, isLandscape ? 1200 : 1800);
  const fileName = `${row.pass?.passId || row.teacher.teacherCode}-${side}.png`;
  triggerBlobDownload(blob, fileName);
}

export async function downloadTeacherCardPdf(
  row: TeacherEnrichedRow,
  templates: TeacherCardTemplate[],
  includeBack = true
): Promise<void> {
  const { template } = extractTeacherRowCardProps(row, templates);
  const isLandscape = template?.orientation === 'landscape';
  const wMm = Number(template?.widthMm || (isLandscape ? 90 : 60));
  const hMm = Number(template?.heightMm || (isLandscape ? 60 : 90));
  const pxW = isLandscape ? 1800 : 1200;
  const pxH = isLandscape ? 1200 : 1800;

  const frontSvg = await generateTeacherCardSvg(row, templates, 'front');
  const { dataUrl: frontUrl } = await rasterizeSvgToPng(frontSvg, pxW, pxH);

  const doc = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: [wMm, hMm],
    compress: true,
  });
  doc.addImage(frontUrl, 'PNG', 0, 0, wMm, hMm, undefined, 'FAST');

  if (includeBack) {
    const backSvg = await generateTeacherCardSvg(row, templates, 'back');
    const { dataUrl: backUrl } = await rasterizeSvgToPng(backSvg, pxW, pxH);
    doc.addPage([wMm, hMm], isLandscape ? 'landscape' : 'portrait');
    doc.addImage(backUrl, 'PNG', 0, 0, wMm, hMm, undefined, 'FAST');
  }

  doc.save(`${row.pass?.passId || row.teacher.teacherCode}-teacher-pass.pdf`);
}

export async function downloadTeacherCardsZip(
  rows: TeacherEnrichedRow[],
  templates: TeacherCardTemplate[],
  format: 'png' | 'svg' = 'png',
  includeBack = false,
  onProgress?: (current: number, total: number) => void
): Promise<void> {
  const zip = new JSZip();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const base = `${row.pass?.passId || row.teacher.teacherCode}_${row.teacher.fullName.replace(/[^a-zA-Z0-9\u0980-\u09FF_-]+/g, '_').slice(0, 32)}`;
    const { template } = extractTeacherRowCardProps(row, templates);
    const isLandscape = template?.orientation === 'landscape';
    const frontSvg = await generateTeacherCardSvg(row, templates, 'front');

    if (format === 'svg') {
      zip.file(`${base}-front.svg`, frontSvg);
      if (includeBack) {
        zip.file(`${base}-back.svg`, await generateTeacherCardSvg(row, templates, 'back'));
      }
    } else {
      const { blob } = await rasterizeSvgToPng(frontSvg, isLandscape ? 1800 : 1200, isLandscape ? 1200 : 1800);
      zip.file(`${base}-front.png`, blob);
      if (includeBack) {
        const backSvg = await generateTeacherCardSvg(row, templates, 'back');
        const { blob: backBlob } = await rasterizeSvgToPng(backSvg, isLandscape ? 1800 : 1200, isLandscape ? 1200 : 1800);
        zip.file(`${base}-back.png`, backBlob);
      }
    }
    onProgress?.(i + 1, rows.length);
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(zipBlob, `PLSCF-2027-Teacher-Passes-${rows.length}-cards.zip`);
}

export async function downloadCombinedTeacherA4Pdf(
  rows: TeacherEnrichedRow[],
  templates: TeacherCardTemplate[],
  options: {
    cardsPerRow?: number;
    showCutGuides?: boolean;
    includeBack?: boolean;
    onProgress?: (current: number, total: number) => void;
  } = {}
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const pageW = 210;
  const pageH = 297;
  const defaultTpl = templates.find((t) => t.isDefault) || templates[0] || null;
  const isLandscape = defaultTpl?.orientation === 'landscape';
  const cardW = Number(defaultTpl?.widthMm || (isLandscape ? 90 : 60));
  const cardH = Number(defaultTpl?.heightMm || (isLandscape ? 60 : 90));
  const gap = 4;
  const cols = options.cardsPerRow || Math.max(1, Math.floor((pageW - 16 + gap) / (cardW + gap)));
  const rowsPerPage = Math.max(1, Math.floor((pageH - 16 + gap) / (cardH + gap)));
  const perPage = cols * rowsPerPage;
  const marginX = (pageW - (cols * cardW + (cols - 1) * gap)) / 2;
  const marginY = (pageH - (rowsPerPage * cardH + (rowsPerPage - 1) * gap)) / 2;

  const drawCutGuide = (x: number, y: number) => {
    if (!options.showCutGuides) return;
    doc.setDrawColor(180, 180, 180);
    doc.setLineDashPattern([1, 1], 0);
    doc.setLineWidth(0.2);
    doc.rect(x, y, cardW, cardH);
    doc.setLineDashPattern([], 0);
  };

  for (let pageStart = 0; pageStart < rows.length; pageStart += perPage) {
    if (pageStart > 0) doc.addPage('a4', 'portrait');
    const slice = rows.slice(pageStart, pageStart + perPage);
    for (let i = 0; i < slice.length; i++) {
      const col = i % cols;
      const rowIdx = Math.floor(i / cols);
      const x = marginX + col * (cardW + gap);
      const y = marginY + rowIdx * (cardH + gap);
      const frontSvg = await generateTeacherCardSvg(slice[i], templates, 'front');
      const { dataUrl } = await rasterizeSvgToPng(frontSvg, isLandscape ? 1200 : 800, isLandscape ? 800 : 1200);
      doc.addImage(dataUrl, 'PNG', x, y, cardW, cardH, undefined, 'FAST');
      drawCutGuide(x, y);
      options.onProgress?.(pageStart + i + 1, rows.length);
    }

    if (options.includeBack) {
      doc.addPage('a4', 'portrait');
      for (let i = 0; i < slice.length; i++) {
        // Mirror column index horizontally for accurate duplex front/back alignment
        const col = cols - 1 - (i % cols);
        const rowIdx = Math.floor(i / cols);
        const x = marginX + col * (cardW + gap);
        const y = marginY + rowIdx * (cardH + gap);
        const backSvg = await generateTeacherCardSvg(slice[i], templates, 'back');
        const { dataUrl } = await rasterizeSvgToPng(backSvg, isLandscape ? 1200 : 800, isLandscape ? 800 : 1200);
        doc.addImage(dataUrl, 'PNG', x, y, cardW, cardH, undefined, 'FAST');
        drawCutGuide(x, y);
      }
    }
  }

  doc.save(`PLSCF-2027-Teacher-Passes-A4-${rows.length}-cards.pdf`);
}
