import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  SouvenirCategory,
  SouvenirEdition,
  SouvenirPageModel,
  SouvenirSubmission,
} from '../../../types/souvenir';
import { formatBytes, formatDhakaDateTime } from '../../../utils/souvenirMedia';

function csvEscape(value: unknown): string {
  const s = String(value ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildSubmissionsCsvBlob(
  rows: SouvenirSubmission[],
  categories: SouvenirCategory[]
): Blob {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const header = [
    'Tracking ID',
    'Title',
    'Contributor Name',
    'Contributor Type',
    'SSC Batch / Year',
    'Mobile Number',
    'Email',
    'Category (Bn)',
    'Category (En)',
    'Moderation Status',
    'Publication Status',
    'Featured',
    'Revision #',
    'Submitted At (Dhaka)',
    'Approved At (Dhaka)',
    'Published At (Dhaka)',
    'Excerpt',
  ];

  const lines = [header.map(csvEscape).join(',')];
  for (const r of rows) {
    const cat = catMap.get(r.categoryId);
    lines.push(
      [
        r.trackingId,
        r.title,
        r.contributorName,
        r.contributorType,
        r.sscBatch,
        r.mobileNumber || '',
        r.email || '',
        cat?.nameBn || r.categoryId,
        cat?.nameEn || r.categoryId,
        r.moderationStatus,
        r.publicationStatus,
        r.isFeatured ? 'YES' : 'NO',
        r.currentRevisionNumber,
        formatDhakaDateTime(r.createdAt, 'en'),
        formatDhakaDateTime(r.approvedAt, 'en'),
        formatDhakaDateTime(r.publishedAt, 'en'),
        r.excerpt || r.contentPlain.slice(0, 200),
      ]
        .map(csvEscape)
        .join(',')
    );
  }

  return new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
}

export function buildExcelSpreadsheetBlob(
  title: string,
  headers: string[],
  dataRows: Array<Array<string | number | boolean | null | undefined>>
): Blob {
  const escapeXml = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const trHead = `<tr>${headers.map((h) => `<th style="background:#732824;color:#fff;font-weight:bold;padding:6px 10px;border:1px solid #ccc;">${escapeXml(h)}</th>`).join('')}</tr>`;
  const trBody = dataRows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td style="padding:5px 8px;border:1px solid #ddd;">${escapeXml(cell)}</td>`).join('')}</tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"><title>${escapeXml(title)}</title></head>
<body>
<h2>${escapeXml(title)}</h2>
<table border="1" cellspacing="0" cellpadding="4">
<thead>${trHead}</thead>
<tbody>${trBody}</tbody>
</table>
</body>
</html>`;

  return new Blob(['\uFEFF' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8',
  });
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Generates a print-ready Souvenir Book PDF preserving genuine Bangla Unicode
 * typography & conjuncts, editorial page numbers, table of contents, articles,
 * images, and scannable QR codes linking to published audio souvenirs.
 */
export async function generatePrintReadySouvenirPdf(params: {
  edition: SouvenirEdition | null;
  pages: SouvenirPageModel[];
  itemsByPage: Map<string, SouvenirSubmission[]>;
  categories: SouvenirCategory[];
  siteOrigin?: string;
}): Promise<Blob> {
  const { edition, pages, itemsByPage, categories, siteOrigin = 'https://www.plscf65.online' } = params;
  const catMap = new Map(categories.map((c) => [c.id, c]));

  // Render high-DPI A4 pages (1240 x 1754 px -> scaled crisply to A4 210x297mm in jsPDF)
  const PAGE_W = 1240;
  const PAGE_H = 1754;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });

  const makeCanvasPage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    const ctx = canvas.getContext('2d')!;
    // Cream parchment paper with subtle top/bottom ornament bar
    ctx.fillStyle = '#fdfaf2';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    ctx.strokeStyle = '#9c7246';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, PAGE_W - 96, PAGE_H - 96);
    ctx.strokeStyle = '#d4b488';
    ctx.lineWidth = 1;
    ctx.strokeRect(56, 56, PAGE_W - 112, PAGE_H - 112);
    return { canvas, ctx };
  };

  const wrapLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
    const paragraphs = text.split(/\n+/);
    const lines: string[] = [];
    for (const para of paragraphs) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      if (!words.length) continue;
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > maxWidth && current) {
          lines.push(current);
          current = word;
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);
      lines.push('');
    }
    return lines;
  };

  let isFirstPdfPage = true;
  const pushCanvasPage = (canvas: HTMLCanvasElement, folioNum?: number) => {
    if (!isFirstPdfPage) doc.addPage('a4', 'portrait');
    isFirstPdfPage = false;
    if (folioNum) {
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#6b4d33';
      ctx.font = '600 22px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText(`— ${folioNum} —`, PAGE_W / 2, PAGE_H - 72);
    }
    const imgData = canvas.toDataURL('image/jpeg', 0.9);
    doc.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  };

  // 1. Cover Page
  {
    const { canvas, ctx } = makeCanvasPage();
    ctx.fillStyle = '#4f201c';
    ctx.fillRect(58, 58, PAGE_W - 116, PAGE_H - 116);
    ctx.strokeStyle = '#deb56d';
    ctx.lineWidth = 4;
    ctx.strokeRect(86, 86, PAGE_W - 172, PAGE_H - 172);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#f3d28c';
    ctx.font = 'bold 34px "Hind Siliguri", Georgia, sans-serif';
    ctx.fillText('পুলিশ লাইনস স্কুল অ্যান্ড কলেজ, ফরিদপুর', PAGE_W / 2, 340);

    ctx.font = '600 24px Georgia, serif';
    ctx.fillText('POLICE LINES SCHOOL & COLLEGE, FARIDPUR (EST. 1962)', PAGE_W / 2, 395);

    ctx.fillStyle = '#ffe3a3';
    ctx.font = 'bold 64px "Hind Siliguri", Georgia, sans-serif';
    ctx.fillText(edition?.titleBn || 'স্মরণিকা গ্রন্থ ২০২৭', PAGE_W / 2, 720);

    ctx.font = 'bold 36px Georgia, serif';
    ctx.fillText(edition?.titleEn || '65 Years Grand Reunion Souvenir Book', PAGE_W / 2, 795);

    ctx.fillStyle = '#e7c381';
    ctx.font = '500 26px "Hind Siliguri", sans-serif';
    ctx.fillText(`সংস্করণ ${edition?.versionNumber || 1} • প্রিন্ট-রেডি সংস্করণ`, PAGE_W / 2, 1430);
    pushCanvasPage(canvas);
  }

  // 2. Table of Contents Page
  {
    const { canvas, ctx } = makeCanvasPage();
    ctx.fillStyle = '#732824';
    ctx.textAlign = 'left';
    ctx.font = 'bold 40px "Hind Siliguri", sans-serif';
    ctx.fillText('সূচিপত্র | Table of Contents', 96, 150);

    let y = 225;
    for (const pg of pages.filter((p) => p.isVisible)) {
      const items = itemsByPage.get(pg.id) || [];
      ctx.fillStyle = '#352116';
      ctx.font = 'bold 26px "Hind Siliguri", sans-serif';
      ctx.fillText(`পৃষ্ঠা ${pg.pageNumber}: ${pg.titleBn} (${pg.titleEn})`, 96, y);
      y += 38;
      for (const item of items) {
        if (y > PAGE_H - 130) break;
        const cat = catMap.get(item.categoryId);
        ctx.fillStyle = '#5c4433';
        ctx.font = '500 22px "Hind Siliguri", sans-serif';
        ctx.fillText(
          `• ${item.title} — ${item.contributorName}${item.sscBatch ? ` (${item.sscBatch})` : ''} [${cat?.nameBn || item.categoryId}]`,
          120,
          y
        );
        y += 32;
      }
      y += 18;
    }
    pushCanvasPage(canvas, 1);
  }

  // 3. Individual Editorial Pages & Articles
  let pdfFolio = 2;
  for (const pg of pages.filter((p) => p.isVisible)) {
    const items = itemsByPage.get(pg.id) || [];
    if (!items.length) continue;

    let { canvas, ctx } = makeCanvasPage();
    let y = 140;

    const drawPageBanner = (c: CanvasRenderingContext2D) => {
      c.textAlign = 'left';
      c.fillStyle = '#732824';
      c.font = '600 20px "Hind Siliguri", sans-serif';
      c.fillText(`পৃষ্ঠা ${pg.pageNumber} • ${pg.titleEn}`, 96, 110);
      c.font = 'bold 34px "Hind Siliguri", sans-serif';
      c.fillText(pg.titleBn, 96, 152);
      c.strokeStyle = '#c49c6c';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(96, 170);
      c.lineTo(PAGE_W - 96, 170);
      c.stroke();
    };
    drawPageBanner(ctx);
    y = 215;

    for (const item of items) {
      ctx.font = '500 23px "Hind Siliguri", sans-serif';
      const bodyLines = wrapLines(ctx, item.contentPlain || item.excerpt || '', PAGE_W - 210);
      const estimatedHeight = 115 + Math.min(bodyLines.length, 38) * 32;
      if (y + estimatedHeight > PAGE_H - 130 && y > 240) {
        pushCanvasPage(canvas, pdfFolio++);
        ({ canvas, ctx } = makeCanvasPage());
        drawPageBanner(ctx);
        y = 215;
      }

      // Article Title & Meta
      const cat = catMap.get(item.categoryId);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#4e201b';
      ctx.font = 'bold 30px "Hind Siliguri", sans-serif';
      ctx.fillText(item.title, 96, y);
      y += 34;

      ctx.fillStyle = '#69523f';
      ctx.font = '600 20px "Hind Siliguri", sans-serif';
      ctx.fillText(
        `${item.contributorName}${item.sscBatch ? ` • ব্যাচ/বর্ষ: ${item.sscBatch}` : ''} • বিভাগ: ${cat?.nameBn || item.categoryId}`,
        96,
        y
      );
      y += 38;

      // Audio QR code link if attachment contains audio
      const hasAudio = (item.attachments || []).some((a) => a.attachmentRole === 'audio') || item.attachmentStats?.hasAudio;
      let textRightPad = 96;
      if (hasAudio) {
        try {
          const qrUrl = await QRCode.toDataURL(`${siteOrigin}/souvenir?read=${encodeURIComponent(item.trackingId)}`, {
            width: 110,
            margin: 1,
          });
          const qrImg = await new Promise<HTMLImageElement>((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = rej;
            img.src = qrUrl;
          });
          ctx.drawImage(qrImg, PAGE_W - 210, y - 55, 110, 110);
          ctx.fillStyle = '#732824';
          ctx.font = '600 15px "Hind Siliguri", sans-serif';
          ctx.fillText('অডিও শুনতে স্ক্যান করুন', PAGE_W - 218, y + 72);
          textRightPad = 235;
        } catch {
          // ignore QR render error
        }
      }

      // Article Body Text
      ctx.fillStyle = '#2d1c13';
      ctx.font = '500 23px "Hind Siliguri", sans-serif';
      const lines = wrapLines(ctx, item.contentPlain || item.excerpt || '', PAGE_W - 96 - textRightPad);
      for (const line of lines) {
        if (y > PAGE_H - 125) {
          pushCanvasPage(canvas, pdfFolio++);
          ({ canvas, ctx } = makeCanvasPage());
          drawPageBanner(ctx);
          y = 215;
          ctx.fillStyle = '#2d1c13';
          ctx.font = '500 23px "Hind Siliguri", sans-serif';
        }
        if (line) ctx.fillText(line, 96, y);
        y += 32;
      }

      y += 28;
      ctx.strokeStyle = '#dfcca9';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(96, y - 14);
      ctx.lineTo(PAGE_W - 96, y - 14);
      ctx.stroke();
    }

    pushCanvasPage(canvas, pdfFolio++);
  }

  return doc.output('blob');
}

export function buildStorageReportCsv(audit: {
  totalFiles: number;
  totalBytes: number;
  originalBytes: number;
  compressedBytes: number;
  savedBytes: number;
  bucketBreakdown: Record<string, { files: number; bytes: number }>;
}): Blob {
  const rows = [
    ['Metric', 'Value'].map(csvEscape).join(','),
    ['Total Files', audit.totalFiles].map(csvEscape).join(','),
    ['Total Storage Used', formatBytes(audit.totalBytes)].map(csvEscape).join(','),
    ['Original Uploaded Bytes', formatBytes(audit.originalBytes)].map(csvEscape).join(','),
    ['Compressed Bytes', formatBytes(audit.compressedBytes)].map(csvEscape).join(','),
    ['Total Savings', formatBytes(audit.savedBytes)].map(csvEscape).join(','),
  ];
  for (const [bucket, stats] of Object.entries(audit.bucketBreakdown || {})) {
    rows.push([`Bucket: ${bucket}`, `${stats.files} files (${formatBytes(stats.bytes)})`].map(csvEscape).join(','));
  }
  return new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
}
