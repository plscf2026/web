/**
 * PLSCF-2027 — Unified Single-PDF Generation Engine
 *
 * Produces ONE SINGLE PDF FILE containing all selected cards sorted strictly
 * by existing Card Serial No across all selected years and categories.
 *
 * Supports:
 * - Mode 1: Individual Card Page (1 card per PDF page at configured physical dimensions)
 * - Mode 2: Print Sheet (multiple cards per A4 / A5 / Letter / Custom sheet with margins, gaps, crop marks)
 * - Front-only and Front + Back duplex layouts
 * - Memory-safe chunked rasterization with immediate canvas disposal for 5,000+ card exports
 * - Strict final page-count verification before completing export
 */

import { jsPDF } from 'jspdf';
import {
  UnifiedCardCategory,
  UnifiedExportCardItem,
  UnifiedExportProgress,
  UnifiedExportSettings,
  UnifiedPdfExportResult,
} from '../types/unifiedIdCardExport';
import {
  buildOfficialCardBackSvg,
  buildOfficialCardSvg,
  buildUnifiedPdfFilename,
  computeExpectedPageCount,
  computePrintSheetLayout,
  computeSerialRangeLabel,
  resolveCardPhysicalDimensionsMm,
  sortCardsByGlobalSerial,
  toOfficialCardDataFromUnified,
} from '../utils/unifiedIdCardExport';
import { convertImageUrlToDataUrl, rasterizeSvgToCanvas } from '../utils/officialCardTemplates';
import { generateStudentQrCodeDataUrl } from '../utils/studentQrCode';
import { triggerBlobDownload } from '../utils/officialCardTemplates';

export interface GenerateUnifiedPdfOptions {
  cards: UnifiedExportCardItem[];
  yearScope: 'ALL' | number;
  categories: UnifiedCardCategory[];
  settings: UnifiedExportSettings;
  signal?: AbortSignal;
  triggerDownload?: boolean;
  onProgress?: (progress: UnifiedExportProgress) => void;
  /** Optional custom card renderer override (mainly for deterministic Node tests). */
  cardRenderer?: (
    item: UnifiedExportCardItem,
    side: 'front' | 'back',
    quality: UnifiedExportSettings['quality']
  ) => Promise<{ dataUrl: string; format: 'JPEG' | 'PNG' } | null>;
}

const CHUNK_SIZE = 8;

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error('Unified PDF export was cancelled.');
    err.name = 'AbortError';
    throw err;
  }
}

function getRasterResolution(
  quality: UnifiedExportSettings['quality'],
  totalCards: number
): { widthPx: number; heightPx: number; jpegQuality: number; format: 'JPEG' | 'PNG' } {
  // Automatically scale raster buffer for massive exports (>600 cards) when on standard
  // so 5,000+ cards stay well within browser heap budgets while maintaining ~300 DPI at CR80.
  const effectiveQuality: UnifiedExportSettings['quality'] =
    quality === 'standard' && totalCards > 600 ? 'compact' : quality;

  if (effectiveQuality === 'high') {
    return { widthPx: 1200, heightPx: 1800, jpegQuality: 0.94, format: 'JPEG' };
  }
  if (effectiveQuality === 'compact') {
    return { widthPx: 640, heightPx: 960, jpegQuality: 0.85, format: 'JPEG' };
  }
  return { widthPx: 900, heightPx: 1350, jpegQuality: 0.9, format: 'JPEG' };
}

function drawCropMarks(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.12);
  doc.rect(x, y, w, h, 'S');

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.2);
  const tick = 2.2;
  const gap = 0.5;
  // Top-left
  doc.line(x - tick - gap, y, x - gap, y);
  doc.line(x, y - tick - gap, x, y - gap);
  // Top-right
  doc.line(x + w + gap, y, x + w + tick + gap, y);
  doc.line(x + w, y - tick - gap, x + w, y - gap);
  // Bottom-left
  doc.line(x - tick - gap, y + h, x - gap, y + h);
  doc.line(x, y + h + gap, x, y + h + tick + gap);
  // Bottom-right
  doc.line(x + w + gap, y + h, x + w + tick + gap, y + h);
  doc.line(x + w, y + h + gap, x + w, y + h + tick + gap);
}

/**
 * Renders a single card side (front or back) using the official SVG templates
 * and disposes the offscreen canvas immediately to keep heap usage flat.
 */
async function defaultRenderCardSide(
  item: UnifiedExportCardItem,
  side: 'front' | 'back',
  quality: UnifiedExportSettings['quality'],
  totalCards: number,
  photoCache: Map<string, string>
): Promise<{ dataUrl: string; format: 'JPEG' | 'PNG' } | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    // Non-DOM Node fallback for automated unit tests without DOM canvas
    return null;
  }

  const { widthPx, heightPx, jpegQuality, format } = getRasterResolution(quality, totalCards);

  let svgString: string;
  if (side === 'back') {
    svgString = buildOfficialCardBackSvg(item);
  } else {
    const qrDataUrl = await generateStudentQrCodeDataUrl(item.verificationUrl);
    let photoDataUrl = item.photoUrl;
    if (photoDataUrl && !photoDataUrl.startsWith('data:image/')) {
      const cached = photoCache.get(photoDataUrl);
      if (cached !== undefined) {
        photoDataUrl = cached;
      } else {
        const converted = await convertImageUrlToDataUrl(photoDataUrl);
        const usable = converted && converted.startsWith('data:image/') ? converted : '';
        // Cap cache size to prevent unbounded growth across 5,000+ unique photos
        if (photoCache.size > 200) {
          photoCache.clear();
        }
        photoCache.set(item.photoUrl, usable);
        photoDataUrl = usable;
      }
    }
    const officialData = toOfficialCardDataFromUnified(
      { ...item, photoUrl: photoDataUrl },
      qrDataUrl
    );
    svgString = buildOfficialCardSvg(officialData);
  }

  const canvas = await rasterizeSvgToCanvas(svgString, widthPx, heightPx);
  try {
    const mime = format === 'PNG' ? 'image/png' : 'image/jpeg';
    const dataUrl = canvas.toDataURL(mime, jpegQuality);
    return { dataUrl, format };
  } finally {
    // Release backing store immediately so thousands of cards never exhaust browser RAM
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Fallback crisp vector card renderer used ONLY when DOM Canvas is unavailable
 * (e.g., headless Node unit test environments).
 */
async function drawVectorCardFallback(
  doc: jsPDF,
  item: UnifiedExportCardItem,
  side: 'front' | 'back',
  x: number,
  y: number,
  w: number,
  h: number
): Promise<void> {
  const palette: [number, number, number] =
    item.cardCategory === 'guardian'
      ? [6, 78, 59]
      : item.cardCategory === 'current'
      ? [15, 23, 42]
      : [76, 5, 25];

  doc.setFillColor(248, 250, 252);
  doc.rect(x, y, w, h, 'F');
  doc.setFillColor(...palette);
  doc.rect(x, y, w, h * 0.28, 'F');
  doc.setFillColor(245, 158, 11);
  doc.rect(x, y + h * 0.28, w, 0.8, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.max(5.5, w * 0.13));
  doc.text(
    side === 'back' ? `PLSCF-${item.eventYear} (BACK)` : `PLSCF-${item.eventYear}`,
    x + w / 2,
    y + h * 0.12,
    { align: 'center' }
  );

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(Math.max(5.5, w * 0.12));
  doc.text(item.participantName.slice(0, 28) || 'Participant', x + 3, y + h * 0.42);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(Math.max(4.5, w * 0.095));
  doc.text(`ID: ${item.registrationId}`, x + 3, y + h * 0.52);
  doc.text(`Batch: ${item.batchLabel}`, x + 3, y + h * 0.6);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(180, 83, 9);
  doc.text(
    `SERIAL: ${item.cardSerialFormatted || 'UNASSIGNED'}`,
    x + 3,
    y + h * 0.7
  );

  if (side === 'front') {
    try {
      const qrDataUrl = await generateStudentQrCodeDataUrl(item.verificationUrl);
      const qrSize = Math.min(w * 0.28, h * 0.22);
      doc.addImage(qrDataUrl, 'PNG', x + w - qrSize - 3, y + h - qrSize - 4, qrSize, qrSize);
    } catch {
      // Ignore QR fallback error
    }
  }
}

export async function generateUnifiedIdCardsPdf(
  options: GenerateUnifiedPdfOptions
): Promise<UnifiedPdfExportResult> {
  const startTime = Date.now();
  const { settings, yearScope, categories, signal, onProgress } = options;
  const filename = buildUnifiedPdfFilename({ yearScope, categories });

  if (!options.cards || options.cards.length === 0) {
    return {
      success: false,
      filename,
      totalCardsExported: 0,
      totalPages: 0,
      expectedPages: 0,
      serialRange: 'None',
      durationMs: Date.now() - startTime,
      error: 'No cards selected for export.',
    };
  }

  try {
    onProgress?.({
      phase: 'preparing',
      message: `Preparing ${options.cards.length} selected card(s)...`,
      processed: 0,
      total: options.cards.length,
      percent: 4,
    });
    await yieldToUi();
    checkAborted(signal);

    // Enforce global Card Serial No ordering one final time before rendering
    onProgress?.({
      phase: 'validating',
      message: 'Applying global Card Serial No ordering...',
      processed: 0,
      total: options.cards.length,
      percent: 10,
    });
    const sortedCards = sortCardsByGlobalSerial(options.cards);
    const serialRange = computeSerialRangeLabel(sortedCards);
    const expectedPages = computeExpectedPageCount(sortedCards.length, settings);

    const photoCache = new Map<string, string>();
    const cardDims = resolveCardPhysicalDimensionsMm(settings);
    const sheet = computePrintSheetLayout(settings);

    const initFormat: [number, number] =
      settings.layoutMode === 'individual_page'
        ? [cardDims.widthMm, cardDims.heightMm]
        : [sheet.paperWidthMm, sheet.paperHeightMm];
    const initOrientation =
      initFormat[0] > initFormat[1] ? 'landscape' : 'portrait';

    const doc = new jsPDF({
      orientation: initOrientation,
      unit: 'mm',
      format: initFormat,
      compress: true,
    });

    doc.setProperties({
      title: `PLSCF Unified ID Card Export (${yearScope === 'ALL' ? 'All Years' : yearScope})`,
      subject: `Sorted by Card Serial No (${serialRange})`,
      author: 'PLSCF-2027 Unified ID Card Export Engine',
      creator: 'Police Lines School & College, Faridpur',
    });

    const renderSide = async (item: UnifiedExportCardItem, side: 'front' | 'back') => {
      if (options.cardRenderer) {
        return options.cardRenderer(item, side, settings.quality);
      }
      return defaultRenderCardSide(item, side, settings.quality, sortedCards.length, photoCache);
    };

    let pageCreated = false;
    let processedCards = 0;

    if (settings.layoutMode === 'individual_page') {
      // MODE 1: INDIVIDUAL CARD PAGE
      for (let i = 0; i < sortedCards.length; i += CHUNK_SIZE) {
        checkAborted(signal);
        const chunk = sortedCards.slice(i, i + CHUNK_SIZE);

        // Render chunk concurrently in bounded batch while appending to PDF in exact serial order
        const renderedChunk = await Promise.all(
          chunk.map(async (card) => {
            const front = await renderSide(card, 'front');
            const back =
              settings.sideLayout === 'front_and_back'
                ? await renderSide(card, 'back')
                : null;
            return { card, front, back };
          })
        );

        for (const { card, front, back } of renderedChunk) {
          checkAborted(signal);
          if (pageCreated) {
            doc.addPage(initFormat, initOrientation);
          } else {
            pageCreated = true;
          }
          if (front) {
            doc.addImage(front.dataUrl, front.format, 0, 0, cardDims.widthMm, cardDims.heightMm, undefined, 'FAST');
          } else {
            await drawVectorCardFallback(doc, card, 'front', 0, 0, cardDims.widthMm, cardDims.heightMm);
          }

          if (settings.sideLayout === 'front_and_back') {
            doc.addPage(initFormat, initOrientation);
            if (back) {
              doc.addImage(back.dataUrl, back.format, 0, 0, cardDims.widthMm, cardDims.heightMm, undefined, 'FAST');
            } else {
              await drawVectorCardFallback(doc, card, 'back', 0, 0, cardDims.widthMm, cardDims.heightMm);
            }
          }

          processedCards++;
        }

        const pct = 12 + Math.round((processedCards / sortedCards.length) * 76);
        onProgress?.({
          phase: 'generating',
          message: `Generating PDF cards: ${processedCards} / ${sortedCards.length} (Serial ${serialRange})...`,
          processed: processedCards,
          total: sortedCards.length,
          percent: Math.min(88, pct),
          currentPage: doc.getNumberOfPages(),
          expectedPages,
        });
        await yieldToUi();
      }
    } else {
      // MODE 2: PRINT SHEET (Multi-card sheet with margins, spacing & optional duplex back sheet)
      const totalSheets = Math.ceil(sortedCards.length / Math.max(1, sheet.perPage));
      const yearLabel = yearScope === 'ALL' ? 'ALL YEARS' : String(yearScope);

      const drawSheetHeader = (pageNumber: number, sideLabel: string) => {
        if (!settings.showSheetHeader) return;
        const baseY = Math.max(5.5, settings.marginTopMm - 1);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(15, 23, 42);
        doc.text(
          `PLSCF (${yearLabel}) UNIFIED ID CARDS • ${sideLabel} • SORTED BY CARD SERIAL NO (${serialRange})`,
          sheet.startXMm,
          baseY
        );
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(
          `Sheet ${pageNumber} of ${totalSheets} • ${sheet.cols}×${sheet.rows} (${sheet.perPage}/sheet) • Card ${sheet.cardWidthMm}×${sheet.cardHeightMm} mm`,
          sheet.startXMm,
          baseY + 3.8
        );
      };

      for (let sheetIdx = 0; sheetIdx < totalSheets; sheetIdx++) {
        checkAborted(signal);
        const slice = sortedCards.slice(
          sheetIdx * sheet.perPage,
          (sheetIdx + 1) * sheet.perPage
        );

        const renderedSlice = await Promise.all(
          slice.map(async (item) => {
            const front = await renderSide(item, 'front');
            const back =
              settings.sideLayout === 'front_and_back'
                ? await renderSide(item, 'back')
                : null;
            return { item, front, back };
          })
        );

        // Front sheet
        if (pageCreated) {
          doc.addPage(initFormat, initOrientation);
        } else {
          pageCreated = true;
        }
        drawSheetHeader(sheetIdx + 1, 'FRONT');

        for (let idx = 0; idx < renderedSlice.length; idx++) {
          checkAborted(signal);
          const { item, front } = renderedSlice[idx];
          const col = idx % sheet.cols;
          const row = Math.floor(idx / sheet.cols);
          const x = sheet.startXMm + col * (sheet.cardWidthMm + sheet.gapXMm);
          const y = sheet.startYMm + row * (sheet.cardHeightMm + sheet.gapYMm);

          if (front) {
            doc.addImage(front.dataUrl, front.format, x, y, sheet.cardWidthMm, sheet.cardHeightMm, undefined, 'FAST');
          } else {
            await drawVectorCardFallback(doc, item, 'front', x, y, sheet.cardWidthMm, sheet.cardHeightMm);
          }
          if (settings.showCropMarks) {
            drawCropMarks(doc, x, y, sheet.cardWidthMm, sheet.cardHeightMm);
          }

          if (settings.sideLayout === 'front_only') {
            processedCards++;
          }
        }

        // Back sheet (horizontally mirrored columns so duplex printing aligns cleanly!)
        if (settings.sideLayout === 'front_and_back') {
          doc.addPage(initFormat, initOrientation);
          drawSheetHeader(sheetIdx + 1, 'BACK (DUPLEX ALIGNED)');

          for (let idx = 0; idx < renderedSlice.length; idx++) {
            checkAborted(signal);
            const { item, back } = renderedSlice[idx];
            const col = idx % sheet.cols;
            const mirroredCol = sheet.cols - 1 - col;
            const row = Math.floor(idx / sheet.cols);
            const x = sheet.startXMm + mirroredCol * (sheet.cardWidthMm + sheet.gapXMm);
            const y = sheet.startYMm + row * (sheet.cardHeightMm + sheet.gapYMm);

            if (back) {
              doc.addImage(back.dataUrl, back.format, x, y, sheet.cardWidthMm, sheet.cardHeightMm, undefined, 'FAST');
            } else {
              await drawVectorCardFallback(doc, item, 'back', x, y, sheet.cardWidthMm, sheet.cardHeightMm);
            }
            if (settings.showCropMarks) {
              drawCropMarks(doc, x, y, sheet.cardWidthMm, sheet.cardHeightMm);
            }
            processedCards++;
          }
        }

        const pct = 12 + Math.round((processedCards / sortedCards.length) * 76);
        onProgress?.({
          phase: 'generating',
          message: `Generating sheet ${sheetIdx + 1} / ${totalSheets} (${processedCards} / ${sortedCards.length} cards)...`,
          processed: processedCards,
          total: sortedCards.length,
          percent: Math.min(88, pct),
          currentPage: doc.getNumberOfPages(),
          expectedPages,
        });
        await yieldToUi();
      }
    }

    onProgress?.({
      phase: 'merging',
      message: 'Merging all pages into a single unified PDF file...',
      processed: sortedCards.length,
      total: sortedCards.length,
      percent: 92,
    });
    await yieldToUi();
    checkAborted(signal);

    // Final page count verification
    onProgress?.({
      phase: 'verifying',
      message: 'Verifying page count and PDF structure...',
      processed: sortedCards.length,
      total: sortedCards.length,
      percent: 96,
    });
    const actualPages = doc.getNumberOfPages();
    if (actualPages !== expectedPages) {
      throw new Error(
        `Page count verification mismatch: expected ${expectedPages} page(s), generated ${actualPages}.`
      );
    }

    const arrayBuffer = doc.output('arraybuffer');
    const blob = new Blob([arrayBuffer], { type: 'application/pdf' });
    if (blob.size === 0) {
      throw new Error('Generated PDF is empty.');
    }

    if (options.triggerDownload !== false && typeof window !== 'undefined') {
      triggerBlobDownload(blob, filename);
    }

    onProgress?.({
      phase: 'ready',
      message: `Download ready: ${filename} (${actualPages} pages, ${sortedCards.length} cards)`,
      processed: sortedCards.length,
      total: sortedCards.length,
      percent: 100,
      currentPage: actualPages,
      expectedPages,
    });

    return {
      success: true,
      blob,
      filename,
      totalCardsExported: sortedCards.length,
      totalPages: actualPages,
      expectedPages,
      serialRange,
      durationMs: Date.now() - startTime,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      onProgress?.({
        phase: 'cancelled',
        message: 'PDF export cancelled.',
        processed: 0,
        total: options.cards.length,
        percent: 0,
      });
      return {
        success: false,
        cancelled: true,
        filename,
        totalCardsExported: 0,
        totalPages: 0,
        expectedPages: 0,
        serialRange: 'Cancelled',
        durationMs: Date.now() - startTime,
        error: 'Export cancelled by administrator.',
      };
    }

    const msg = err?.message || 'Unexpected error during unified PDF generation.';
    onProgress?.({
      phase: 'error',
      message: msg,
      processed: 0,
      total: options.cards.length,
      percent: 0,
    });
    return {
      success: false,
      filename,
      totalCardsExported: 0,
      totalPages: 0,
      expectedPages: 0,
      serialRange: 'Error',
      durationMs: Date.now() - startTime,
      error: msg,
    };
  }
}
