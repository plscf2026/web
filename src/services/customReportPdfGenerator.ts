/**
 * PLSCF-2027 Grand Reunion — Dynamic Custom PDF Report Generator
 *
 * Uses jsPDF (vector text, crisp shapes, embedded logo, bar charts, KPI cards, tables).
 * Guarantees:
 * - Renders ONLY the selected sections.
 * - Zero empty pages, zero irrelevant headings.
 * - Dynamic titles & filenames for single, combined, and complete executive reports.
 * - Consistent PLSCF-2027 branding (Navy #0F172A, Emerald #059669, Gold #F59E0B).
 * - Print-friendly, lightweight A4 Portrait layout readable within 2–3 minutes.
 * - Accurate `Page X of Y` footers added in a final pass.
 */

import { jsPDF } from 'jspdf';
import {
  CustomReportDataset,
  GeneratedCustomReportPdf,
  LabelValueCount,
  ReportSectionId,
  ReportSectionMeta,
} from '../types/customReport';
import {
  buildCustomReportFilename,
  buildCustomReportTitle,
  getOrderedSelectedSections,
  getReportMode,
} from '../utils/customReportBuilder';
import { fitImageContain } from './registrationPdfExportService';

// ==========================================
// A4 PORTRAIT LAYOUT CONSTANTS (mm)
// ==========================================
const PAGE_W = 210;
const MX = 12;
const CW = PAGE_W - MX * 2; // 186 mm
const HEADER_H = 24;
const CONTENT_TOP = HEADER_H + 8; // 32 mm
const CONTENT_BOTTOM = 280; // 17 mm footer breathing space
const FOOTER_Y = 287;

// Brand Palette
const NAVY: [number, number, number] = [15, 23, 42];
const SLATE_800: [number, number, number] = [30, 41, 59];
const SLATE_600: [number, number, number] = [71, 85, 105];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_100: [number, number, number] = [241, 245, 249];
const SLATE_50: [number, number, number] = [248, 250, 252];
const EMERALD: [number, number, number] = [5, 150, 105];
const EMERALD_LIGHT: [number, number, number] = [236, 253, 245];
const GOLD: [number, number, number] = [245, 158, 11];
const AMBER: [number, number, number] = [217, 119, 6];
const AMBER_LIGHT: [number, number, number] = [254, 243, 199];
const SKY: [number, number, number] = [2, 132, 199];
const INDIGO: [number, number, number] = [79, 70, 229];
const TEAL: [number, number, number] = [13, 148, 136];
const PURPLE: [number, number, number] = [147, 51, 234];
const ROSE: [number, number, number] = [225, 29, 72];
const WHITE: [number, number, number] = [255, 255, 255];

export interface PdfLogoAsset {
  dataUrl: string;
  width: number;
  height: number;
  format: 'PNG' | 'JPEG';
}

export interface GenerateCustomReportPdfOptions {
  selectedSections: ReportSectionId[];
  logo?: PdfLogoAsset | null;
  triggerDownload?: boolean;
  dateStr?: string;
}

// ==========================================
// TEXT & NUMBER FORMATTERS (PDF-SAFE ASCII/LATIN-1)
// ==========================================
function safePdfText(value: unknown, fallback: string = '—'): string {
  if (value === null || value === undefined) return fallback;
  const cleaned = String(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/৳/g, 'BDT ')
    .replace(/—|–/g, '-')
    .replace(/[^\x20-\xFF]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || fallback;
}

function fmtInt(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-IN');
}

function fmtBdt(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return 'BDT 0';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const hasDec = Math.round(abs * 100) % 100 !== 0;
  return `${sign}BDT ${abs.toLocaleString('en-IN', {
    minimumFractionDigits: hasDec ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function truncateText(doc: jsPDF, text: string, maxWidthMm: number): string {
  const s = safePdfText(text, '');
  if (!s) return '-';
  if (doc.getTextWidth(s) <= maxWidthMm) return s;
  let cut = s.length;
  while (cut > 1 && doc.getTextWidth(`${s.slice(0, cut)}...`) > maxWidthMm) {
    cut--;
  }
  return `${s.slice(0, cut)}...`;
}

// ==========================================
// DRAWING PRIMITIVES
// ==========================================
class PdfCursor {
  doc: jsPDF;
  y: number;
  logo: PdfLogoAsset | null;
  reportTitle: string;
  eventYear: number;
  generatedAt: string;
  generatedBy: string;
  modeLabel: string;

  constructor(
    doc: jsPDF,
    params: {
      logo: PdfLogoAsset | null;
      reportTitle: string;
      eventYear: number;
      generatedAt: string;
      generatedBy: string;
      modeLabel: string;
    }
  ) {
    this.doc = doc;
    this.y = CONTENT_TOP;
    this.logo = params.logo;
    this.reportTitle = params.reportTitle;
    this.eventYear = params.eventYear;
    this.generatedAt = params.generatedAt;
    this.generatedBy = params.generatedBy;
    this.modeLabel = params.modeLabel;
    this.drawHeader(true);
  }

  getPageNumber(): number {
    return this.doc.getNumberOfPages();
  }

  ensureSpace(requiredMm: number): void {
    if (this.y + requiredMm > CONTENT_BOTTOM) {
      this.doc.addPage();
      this.drawHeader(false);
      this.y = CONTENT_TOP;
    }
  }

  drawHeader(isFirstPage: boolean): void {
    const doc = this.doc;
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, PAGE_W, HEADER_H, 'F');
    doc.setFillColor(...GOLD);
    doc.rect(0, HEADER_H, PAGE_W, 0.9, 'F');

    let tx = MX;
    if (this.logo) {
      try {
        const box = fitImageContain(this.logo.width, this.logo.height, 14, 14);
        doc.setFillColor(...WHITE);
        doc.circle(MX + 7.5, HEADER_H / 2, 8, 'F');
        doc.addImage(
          this.logo.dataUrl,
          this.logo.format,
          MX + 0.5 + box.offsetX,
          5 + box.offsetY,
          box.drawW,
          box.drawH,
          undefined,
          'FAST'
        );
        tx = MX + 19;
      } catch {
        tx = MX;
      }
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(251, 191, 36);
    doc.text(
      `POLICE LINES SCHOOL & COLLEGE, FARIDPUR  |  PLSCF-${this.eventYear}`,
      tx,
      8.2
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isFirstPage ? 12.2 : 10.5);
    doc.setTextColor(...WHITE);
    doc.text(truncateText(doc, this.reportTitle, 118), tx, 14.3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    doc.setTextColor(203, 213, 225);
    doc.text(
      truncateText(doc, `Generated: ${this.generatedAt} (Asia/Dhaka)  |  By: ${this.generatedBy}`, 118),
      tx,
      19.6
    );

    // Right badge pill
    const badgeW = 40;
    const badgeX = PAGE_W - MX - badgeW;
    doc.setFillColor(...EMERALD);
    doc.roundedRect(badgeX, 6.2, badgeW, 11.4, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(...WHITE);
    doc.text(this.modeLabel, badgeX + badgeW / 2, 11.4, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(220, 252, 231);
    doc.text('ADMIN AUDIT COPY', badgeX + badgeW / 2, 15.2, { align: 'center' });
  }

  drawSectionBanner(
    sectionIndex: number,
    meta: ReportSectionMeta,
    sourceLabel?: string
  ): void {
    this.ensureSpace(24);
    const doc = this.doc;
    const h = 11;

    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.3);
    doc.roundedRect(MX, this.y, CW, h, 2, 2, 'FD');

    // Colored left accent stripe
    doc.setFillColor(...meta.accentRgb);
    doc.roundedRect(MX, this.y, 2.8, h, 1.2, 1.2, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...meta.accentRgb);
    doc.text(`SECTION ${sectionIndex}`, MX + 5.8, this.y + 4.3);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...NAVY);
    doc.text(safePdfText(meta.title), MX + 5.8, this.y + 8.9);

    if (sourceLabel) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(...SLATE_500);
      doc.text(
        truncateText(doc, `Source: ${sourceLabel}`, 72),
        MX + CW - 3,
        this.y + 6.7,
        { align: 'right' }
      );
    }

    this.y += h + 4;
  }

  drawSubHeading(title: string): void {
    this.ensureSpace(10);
    const doc = this.doc;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_800);
    doc.text(safePdfText(title), MX, this.y + 3);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.25);
    doc.line(MX, this.y + 4.4, MX + CW, this.y + 4.4);
    this.y += 7;
  }

  drawKpiRow(
    cards: Array<{
      label: string;
      value: string;
      sub?: string;
      accent?: [number, number, number];
    }>
  ): void {
    if (cards.length === 0) return;
    const h = 18.5;
    this.ensureSpace(h + 3);
    const doc = this.doc;
    const gap = 3;
    const cardW = (CW - gap * (cards.length - 1)) / cards.length;

    cards.forEach((c, i) => {
      const x = MX + i * (cardW + gap);
      const accent = c.accent || NAVY;
      doc.setFillColor(...WHITE);
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.3);
      doc.roundedRect(x, this.y, cardW, h, 1.8, 1.8, 'FD');

      doc.setFillColor(...accent);
      doc.rect(x, this.y, cardW, 1.2, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(...SLATE_500);
      doc.text(truncateText(doc, c.label.toUpperCase(), cardW - 5), x + 2.8, this.y + 5.6);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(c.value.length > 14 ? 9.2 : 11.4);
      doc.setTextColor(...NAVY);
      doc.text(truncateText(doc, c.value, cardW - 5), x + 2.8, this.y + 12.2);

      if (c.sub) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.1);
        doc.setTextColor(...SLATE_500);
        doc.text(truncateText(doc, c.sub, cardW - 5), x + 2.8, this.y + 16.2);
      }
    });

    this.y += h + 4;
  }

  drawNoteBox(text: string, tone: 'info' | 'warning' = 'info'): void {
    const doc = this.doc;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    const lines = doc.splitTextToSize(safePdfText(text), CW - 8);
    const h = Math.max(8.5, lines.length * 3.8 + 4);
    this.ensureSpace(h + 2);

    const bg = tone === 'warning' ? AMBER_LIGHT : EMERALD_LIGHT;
    const stripe = tone === 'warning' ? AMBER : EMERALD;
    const textCol: [number, number, number] = tone === 'warning' ? [146, 64, 14] : [6, 95, 70];

    doc.setFillColor(...bg);
    doc.roundedRect(MX, this.y, CW, h, 1.5, 1.5, 'F');
    doc.setFillColor(...stripe);
    doc.rect(MX, this.y, 1.8, h, 'F');

    doc.setTextColor(...textCol);
    doc.text(lines, MX + 4.5, this.y + 4.6);
    this.y += h + 3.5;
  }

  drawHorizontalBarChart(
    items: Array<{ label: string; value: number; displayValue: string; color?: [number, number, number] }>,
    options: { maxItems?: number; defaultColor?: [number, number, number]; emptyText?: string } = {}
  ): void {
    const maxItems = options.maxItems ?? 10;
    const visible = items.slice(0, maxItems);
    if (visible.length === 0) {
      this.drawNoteBox(options.emptyText || 'No records available for this chart.', 'info');
      return;
    }

    const rowH = 6.2;
    const maxVal = Math.max(...visible.map((i) => Math.max(0, i.value)), 1);
    const labelW = 54;
    const valW = 34;
    const barMaxW = CW - labelW - valW - 4;
    const doc = this.doc;

    this.ensureSpace(visible.length * rowH + 2);

    visible.forEach((item) => {
      const y = this.y;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...SLATE_800);
      doc.text(truncateText(doc, item.label, labelW - 2), MX, y + 4);

      // Track
      const trackX = MX + labelW;
      doc.setFillColor(...SLATE_100);
      doc.roundedRect(trackX, y + 1.2, barMaxW, 3.6, 1, 1, 'F');

      // Bar fill
      const ratio = Math.max(0, item.value) / maxVal;
      const fillW = Math.max(item.value > 0 ? 1.5 : 0, barMaxW * ratio);
      if (fillW > 0) {
        doc.setFillColor(...(item.color || options.defaultColor || EMERALD));
        doc.roundedRect(trackX, y + 1.2, fillW, 3.6, 1, 1, 'F');
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(...NAVY);
      doc.text(safePdfText(item.displayValue), MX + CW, y + 4, { align: 'right' });
      this.y += rowH;
    });

    this.y += 2.5;
  }

  drawStackedBar(
    segments: Array<{ label: string; value: number; color: [number, number, number] }>
  ): void {
    const total = segments.reduce((s, seg) => s + Math.max(0, seg.value), 0);
    if (total <= 0) return;

    this.ensureSpace(14);
    const doc = this.doc;
    const barH = 5.5;
    let cx = MX;

    doc.setFillColor(...SLATE_100);
    doc.roundedRect(MX, this.y, CW, barH, 1.5, 1.5, 'F');

    segments.forEach((seg) => {
      if (seg.value <= 0) return;
      const w = (seg.value / total) * CW;
      doc.setFillColor(...seg.color);
      doc.rect(cx, this.y, w, barH, 'F');
      cx += w;
    });

    this.y += barH + 3.5;

    // Legend row
    let lx = MX;
    doc.setFontSize(6.8);
    segments.forEach((seg) => {
      const pct = ((seg.value / total) * 100).toFixed(1);
      const txt = `${seg.label}: ${fmtInt(seg.value)} (${pct}%)`;
      const tw = doc.getTextWidth(txt) + 8;
      if (lx + tw > MX + CW) {
        lx = MX;
        this.y += 4.2;
        this.ensureSpace(6);
      }
      doc.setFillColor(...seg.color);
      doc.circle(lx + 1.5, this.y - 0.8, 1.2, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(...SLATE_600);
      doc.text(txt, lx + 4, this.y);
      lx += tw;
    });

    this.y += 4;
  }

  drawTable(
    headers: string[],
    rows: Array<Array<string>>,
    colWidths: number[],
    aligns: Array<'left' | 'right' | 'center'> = [],
    options: { emptyText?: string; compact?: boolean } = {}
  ): void {
    const doc = this.doc;
    const headerH = 6.8;
    const rowH = options.compact ? 5.2 : 5.9;
    const fontSize = options.compact ? 6.6 : 7.0;

    if (rows.length === 0) {
      this.drawNoteBox(options.emptyText || 'No matching records found in the database.', 'info');
      return;
    }

    const drawHeaderRow = () => {
      doc.setFillColor(...NAVY);
      doc.rect(MX, this.y, CW, headerH, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(...WHITE);
      let x = MX;
      headers.forEach((h, i) => {
        const w = colWidths[i];
        const align = aligns[i] || 'left';
        const tx = align === 'right' ? x + w - 2 : align === 'center' ? x + w / 2 : x + 2;
        doc.text(truncateText(doc, h.toUpperCase(), w - 3), tx, this.y + 4.5, { align });
        x += w;
      });
      this.y += headerH;
    };

    // Ensure at least header + 2 rows fit before starting table
    this.ensureSpace(headerH + rowH * Math.min(2, rows.length) + 2);
    drawHeaderRow();

    rows.forEach((row, rIdx) => {
      if (this.y + rowH > CONTENT_BOTTOM) {
        doc.addPage();
        this.drawHeader(false);
        this.y = CONTENT_TOP;
        drawHeaderRow();
      }

      if (rIdx % 2 === 1) {
        doc.setFillColor(...SLATE_50);
        doc.rect(MX, this.y, CW, rowH, 'F');
      }
      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.15);
      doc.line(MX, this.y + rowH, MX + CW, this.y + rowH);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(fontSize);
      doc.setTextColor(...SLATE_800);

      let x = MX;
      row.forEach((cell, i) => {
        const w = colWidths[i];
        const align = aligns[i] || 'left';
        const tx = align === 'right' ? x + w - 2 : align === 'center' ? x + w / 2 : x + 2;
        doc.text(truncateText(doc, cell, w - 3), tx, this.y + rowH - 1.8, { align });
        x += w;
      });
      this.y += rowH;
    });

    this.y += 4;
  }

  spacer(mm: number = 3): void {
    this.y += mm;
  }
}

// ==========================================
// INDIVIDUAL SECTION RENDERERS
// ==========================================

function renderLabelCountRows(items: LabelValueCount[]): Array<Array<string>> {
  return items.map((i) => [
    i.label,
    fmtInt(i.count),
    i.percent != null ? `${i.percent.toFixed(1)}%` : '-',
    ...(i.amount != null ? [fmtBdt(i.amount)] : []),
  ]);
}

function renderRegistrationOverview(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.registrationOverview;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, dataset.dataSources.registration_overview);

  cursor.drawKpiRow([
    { label: 'Total Attendees', value: fmtInt(data.totalAttendees), sub: 'Students + Guardians', accent: NAVY },
    { label: 'Alumni (Former)', value: fmtInt(data.formerStudents), sub: `${data.batchesRepresented} groups total`, accent: SKY },
    { label: 'Current Students', value: fmtInt(data.currentStudents), sub: 'Enrolled classes', accent: INDIGO },
    { label: 'Guardians', value: fmtInt(data.confirmedGuardians), sub: `${fmtInt(data.totalGuardianRows)} total rows`, accent: EMERALD },
  ]);

  cursor.drawSubHeading('Attendee Composition');
  cursor.drawStackedBar([
    { label: 'Alumni', value: data.formerStudents, color: SKY },
    { label: 'Current Students', value: data.currentStudents, color: INDIGO },
    { label: 'Confirmed Guardians', value: data.confirmedGuardians, color: EMERALD },
  ]);

  cursor.drawKpiRow([
    { label: 'Paid Students', value: fmtInt(data.paidStudents), sub: 'Payment confirmed', accent: EMERALD },
    { label: 'Pending Payment', value: fmtInt(data.pendingStudents), sub: 'Awaiting payment', accent: AMBER },
    { label: 'Failed / Refunded', value: fmtInt(data.failedStudents + data.refundedStudents), sub: `${fmtInt(data.failedStudents)} failed, ${fmtInt(data.refundedStudents)} refunded`, accent: ROSE },
    { label: 'Pending Approval', value: fmtInt(data.approvalPending), sub: `${fmtInt(data.approvalRejected)} rejected`, accent: SLATE_600 },
  ]);

  cursor.drawSubHeading('Registration Channels');
  cursor.drawHorizontalBarChart(
    data.registrationChannels.map((c) => ({
      label: c.label,
      value: c.count,
      displayValue: `${fmtInt(c.count)} (${(c.percent ?? 0).toFixed(1)}%)`,
      color: SKY,
    }))
  );

  if (data.genderBreakdown.length > 0) {
    cursor.drawSubHeading('Gender & Blood Group Snapshot');
    cursor.drawTable(
      ['Gender', 'Count', 'Share'],
      renderLabelCountRows(data.genderBreakdown),
      [106, 40, 40],
      ['left', 'right', 'right'],
      { compact: true }
    );
  }

  if (data.bloodGroupBreakdown.length > 0) {
    cursor.drawHorizontalBarChart(
      data.bloodGroupBreakdown.map((b) => ({
        label: `Blood Group ${b.label}`,
        value: b.count,
        displayValue: `${fmtInt(b.count)}`,
        color: ROSE,
      })),
      { maxItems: 8 }
    );
  }

  cursor.spacer(3);
}

function renderBatchYearRegistration(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.batchYearRegistration;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, dataset.dataSources.batch_year_registration);

  cursor.drawKpiRow([
    { label: 'Total Students', value: fmtInt(data.totalStudents), sub: 'Across all batches', accent: INDIGO },
    { label: 'Total Groups', value: fmtInt(data.totalGroups), sub: 'Passing years & classes', accent: NAVY },
    { label: 'Alumni Batches', value: fmtInt(data.alumniGroups), sub: 'Former student years', accent: SKY },
    { label: 'Current Classes', value: fmtInt(data.currentGroups), sub: 'Current enrolled', accent: TEAL },
  ]);

  cursor.drawSubHeading('Top Batches & Classes (Visual Share)');
  cursor.drawHorizontalBarChart(
    data.rows.slice(0, 12).map((r) => ({
      label: r.groupKey,
      value: r.totalCount,
      displayValue: `${fmtInt(r.totalCount)} (${r.sharePercent.toFixed(1)}%)`,
      color: r.categoryType === 'Current Student' ? TEAL : INDIGO,
    })),
    { maxItems: 12, emptyText: 'No batch or year data recorded yet.' }
  );

  cursor.drawSubHeading(`Complete Batch-wise & Year-wise Table (${data.rows.length} Groups)`);
  cursor.drawTable(
    ['Batch / Class', 'Category', 'Total', 'Paid', 'Pending', 'Share', 'Paid Amount'],
    data.rows.map((r) => [
      r.groupKey,
      r.categoryType,
      fmtInt(r.totalCount),
      fmtInt(r.paidCount),
      fmtInt(r.pendingCount),
      `${r.sharePercent.toFixed(1)}%`,
      fmtBdt(r.paidAmount),
    ]),
    [42, 28, 18, 18, 18, 18, 44],
    ['left', 'left', 'right', 'right', 'right', 'right', 'right'],
    { compact: true, emptyText: 'No batch-wise registrations recorded.' }
  );

  cursor.spacer(3);
}

function renderIdCardStatistics(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.idCardStatistics;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, dataset.dataSources.id_card_statistics);

  cursor.drawKpiRow([
    { label: 'Total Required', value: fmtInt(data.totalRequired), sub: `${fmtInt(data.studentRequired)} students + ${fmtInt(data.guardianPassesRequired)} guardians`, accent: NAVY },
    { label: 'Generated', value: fmtInt(data.generated), sub: `${fmtInt(data.regenerated)} regenerated`, accent: EMERALD },
    { label: 'Pending', value: fmtInt(data.pending), sub: `${fmtInt(data.flaggedReview)} flagged review`, accent: AMBER },
    { label: 'Printed', value: 'Not Tracked', sub: 'No print column in DB', accent: SLATE_500 },
  ]);

  cursor.drawNoteBox(
    data.printedNote +
      (data.downloadLogsCount != null
        ? ` Download log records found: ${fmtInt(data.downloadLogsCount)} (${fmtInt(data.totalCardsDownloaded)} card exports recorded — downloads are NOT counted as printed).`
        : ''),
    'warning'
  );

  cursor.drawSubHeading('Student ID Card Generation Progress');
  cursor.drawStackedBar([
    { label: 'Generated', value: Math.max(0, data.generated - data.regenerated), color: EMERALD },
    { label: 'Regenerated', value: data.regenerated, color: TEAL },
    { label: 'Pending', value: data.pending, color: AMBER },
    { label: 'Flagged Review', value: data.flaggedReview, color: ROSE },
  ]);

  cursor.drawSubHeading('Category-wise ID Card Breakdown');
  cursor.drawTable(
    ['Category', 'Required', 'Generated / Issued', 'Pending', 'Flagged', 'Printed'],
    data.categoryBreakdown.map((c) => [
      c.category,
      fmtInt(c.required),
      fmtInt(c.generated),
      fmtInt(c.pending),
      fmtInt(c.flagged),
      c.printedTracked ? 'Tracked' : 'Not Tracked',
    ]),
    [60, 22, 32, 22, 20, 30],
    ['left', 'right', 'right', 'right', 'right', 'center']
  );

  cursor.drawKpiRow([
    { label: 'Photo Ready', value: fmtInt(data.photoReadyCount), sub: 'Eligible students with photo', accent: TEAL },
    { label: 'Missing Photo', value: fmtInt(data.missingPhotoCount), sub: 'Needs photo upload', accent: ROSE },
    {
      label: 'Download Exports',
      value: data.totalCardsDownloaded != null ? fmtInt(data.totalCardsDownloaded) : 'N/A',
      sub: data.downloadLogsCount != null ? `${fmtInt(data.downloadLogsCount)} log entries` : 'Logs unavailable',
      accent: SKY,
    },
  ]);

  cursor.spacer(3);
}

function renderTShirtDistribution(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.tshirtDistribution;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, dataset.dataSources.tshirt_distribution);

  cursor.drawKpiRow([
    { label: 'Total Quantity', value: fmtInt(data.totalQuantity), sub: 'All registered students', accent: PURPLE },
    { label: 'Paid Orders', value: fmtInt(data.totalPaidQuantity), sub: 'Payment confirmed', accent: NAVY },
    { label: 'Collected', value: fmtInt(data.totalCollected), sub: 'Distributed to attendees', accent: EMERALD },
    { label: 'Remaining', value: fmtInt(data.totalRemaining), sub: `${fmtInt(data.returnedRecords)} returned logs`, accent: AMBER },
  ]);

  cursor.drawSubHeading('Distribution Status');
  cursor.drawStackedBar([
    { label: 'Collected', value: data.totalCollected, color: EMERALD },
    { label: 'Remaining', value: data.totalRemaining, color: AMBER },
  ]);

  cursor.drawSubHeading('Size-wise Demand (Chart)');
  cursor.drawHorizontalBarChart(
    data.sizes.map((s) => ({
      label: `Size ${s.size}`,
      value: s.total,
      displayValue: `${fmtInt(s.total)} (Paid: ${fmtInt(s.paidCount)})`,
      color: PURPLE,
    })),
    { maxItems: 10 }
  );

  cursor.drawSubHeading('Size-wise & Category-wise Inventory Table');
  cursor.drawTable(
    ['Size', 'Total Qty', 'Paid Qty', 'Alumni', 'Current', 'Collected', 'Remaining'],
    data.sizes.map((s) => [
      s.size,
      fmtInt(s.total),
      fmtInt(s.paidCount),
      fmtInt(s.alumniCount),
      fmtInt(s.currentCount),
      fmtInt(s.collectedCount),
      fmtInt(s.pendingCount),
    ]),
    [28, 26, 26, 26, 26, 27, 27],
    ['left', 'right', 'right', 'right', 'right', 'right', 'right'],
    { compact: true }
  );

  cursor.drawSubHeading('Category-wise Distribution Summary');
  cursor.drawTable(
    ['Category', 'Total Qty', 'Collected', 'Remaining'],
    data.categoryBreakdown.map((c) => [
      c.category,
      fmtInt(c.total),
      fmtInt(c.collected),
      fmtInt(c.remaining),
    ]),
    [76, 36, 37, 37],
    ['left', 'right', 'right', 'right'],
    { compact: true }
  );

  cursor.drawNoteBox(data.guardianNote, 'info');
  cursor.spacer(3);
}

function renderFinanceRevenueOverview(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.financeRevenueOverview;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, data.sourceLabel);

  cursor.drawKpiRow([
    { label: 'Registration Income', value: fmtBdt(data.registrationIncome), sub: 'Verified reg fees', accent: SKY },
    { label: 'Donation Income', value: fmtBdt(data.donationIncome), sub: 'Verified donations', accent: ROSE },
    { label: 'Confirmed Collection', value: fmtBdt(data.totalConfirmedCollection), sub: 'Registration + Donation', accent: EMERALD },
  ]);

  cursor.drawKpiRow([
    { label: 'Approved Expenses', value: fmtBdt(data.totalApprovedExpenses), sub: data.source === 'DIRECT_RECORDS' ? 'Ledger unavailable' : 'Verified spend', accent: AMBER },
    { label: 'Available Balance', value: fmtBdt(data.availableBalance), sub: data.availableBankBalance != null ? 'Bank + Cash' : 'Collection - Expenses', accent: NAVY },
    {
      label: 'Pending Settlement',
      value: data.pendingSettlement != null ? fmtBdt(data.pendingSettlement) : 'Not Tracked',
      sub: data.gatewayCharges != null ? `Gateway fees: ${fmtBdt(data.gatewayCharges)}` : 'Central ledger only',
      accent: SLATE_600,
    },
  ]);

  cursor.drawSubHeading('Collection Mix & Outflow Comparison');
  cursor.drawHorizontalBarChart([
    { label: 'Registration Income', value: data.registrationIncome, displayValue: fmtBdt(data.registrationIncome), color: SKY },
    { label: 'Donation Income', value: data.donationIncome, displayValue: fmtBdt(data.donationIncome), color: ROSE },
    { label: 'Total Confirmed', value: data.totalConfirmedCollection, displayValue: fmtBdt(data.totalConfirmedCollection), color: EMERALD },
    { label: 'Approved Expenses', value: data.totalApprovedExpenses, displayValue: fmtBdt(data.totalApprovedExpenses), color: AMBER },
    { label: 'Available Balance', value: Math.max(0, data.availableBalance), displayValue: fmtBdt(data.availableBalance), color: NAVY },
  ]);

  if (data.availableBankBalance != null || data.availableCashBalance != null) {
    cursor.drawSubHeading('Bank & Cash Breakdown (Central Finance Ledger)');
    cursor.drawTable(
      ['Account / Metric', 'Amount'],
      [
        ['Available Bank Balance', fmtBdt(data.availableBankBalance)],
        ['Available Cash Balance', fmtBdt(data.availableCashBalance)],
        ['Total Bank Settlements', data.totalBankSettlement != null ? fmtBdt(data.totalBankSettlement) : 'N/A'],
        ['Online Registration Income', data.gatewayRegistrationIncome != null ? fmtBdt(data.gatewayRegistrationIncome) : 'N/A'],
        ['Cash Registration Income', data.cashRegistrationIncome != null ? fmtBdt(data.cashRegistrationIncome) : 'N/A'],
        ['Online Donation Income', data.gatewayDonationIncome != null ? fmtBdt(data.gatewayDonationIncome) : 'N/A'],
        ['Cash Donation Income', data.cashDonationIncome != null ? fmtBdt(data.cashDonationIncome) : 'N/A'],
        ['Outstanding Reimbursements', data.outstandingReimbursements != null ? fmtBdt(data.outstandingReimbursements) : 'N/A'],
        ['Category Budget Allocated', data.categoryBudgetAllocated != null ? fmtBdt(data.categoryBudgetAllocated) : 'N/A'],
      ],
      [116, 70],
      ['left', 'right'],
      { compact: true }
    );
  }

  if (data.monthlyExpenses.length > 0) {
    cursor.drawSubHeading('Monthly Approved Expenses');
    cursor.drawHorizontalBarChart(
      data.monthlyExpenses.map((m) => ({
        label: m.month,
        value: m.amount,
        displayValue: `${fmtBdt(m.amount)} (${m.count} tx)`,
        color: AMBER,
      })),
      { maxItems: 12 }
    );
  }

  data.notes.forEach((n) => cursor.drawNoteBox(n, data.source === 'DIRECT_RECORDS' ? 'warning' : 'info'));
  cursor.spacer(3);
}

function renderDonationReport(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.donationReport;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, dataset.dataSources.donation_report);

  cursor.drawKpiRow([
    { label: 'Confirmed Amount', value: fmtBdt(data.confirmedAmount), sub: `${fmtInt(data.confirmedCount)} paid donations`, accent: EMERALD },
    { label: 'Average Donation', value: fmtBdt(data.averageConfirmedDonation), sub: `${fmtInt(data.anonymousCount)} anonymous`, accent: ROSE },
    { label: 'Pending Donations', value: fmtBdt(data.pendingAmount), sub: `${fmtInt(data.pendingCount)} pending records`, accent: AMBER },
    { label: 'Failed / Refunded', value: fmtInt(data.failedCount + data.refundedCount), sub: fmtBdt(data.failedAmount + data.refundedAmount), accent: SLATE_600 },
  ]);

  cursor.drawSubHeading('Confirmed Donations by Purpose');
  cursor.drawHorizontalBarChart(
    data.byPurpose.map((p) => ({
      label: p.label,
      value: p.amount ?? p.count,
      displayValue: `${fmtBdt(p.amount)} (${fmtInt(p.count)})`,
      color: ROSE,
    })),
    { maxItems: 10, emptyText: 'No confirmed donations recorded yet.' }
  );

  if (data.byPaymentMethod.length > 0) {
    cursor.drawSubHeading('Confirmed Donations by Payment Method');
    cursor.drawTable(
      ['Method', 'Count', 'Share', 'Confirmed Amount'],
      data.byPaymentMethod.map((m) => [
        m.label,
        fmtInt(m.count),
        `${(m.percent ?? 0).toFixed(1)}%`,
        fmtBdt(m.amount),
      ]),
      [68, 28, 30, 60],
      ['left', 'right', 'right', 'right'],
      { compact: true }
    );
  }

  if (data.recentConfirmedTransactions.length > 0) {
    cursor.drawSubHeading(
      `Recent Confirmed Transactions (Showing ${data.recentConfirmedTransactions.length} of ${fmtInt(data.confirmedCount)})`
    );
    cursor.drawTable(
      ['Date', 'Donor', 'Purpose', 'Method', 'Amount', 'Reference'],
      data.recentConfirmedTransactions.map((t) => [
        t.date,
        t.donorName,
        t.purpose,
        t.paymentMethod,
        fmtBdt(t.amount),
        t.reference,
      ]),
      [22, 38, 36, 22, 28, 40],
      ['left', 'left', 'left', 'left', 'right', 'left'],
      { compact: true }
    );
  }

  cursor.spacer(3);
}

function renderExpenseReport(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.expenseReport;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, data.sourceLabel);

  if (data.source === 'UNAVAILABLE') {
    cursor.drawNoteBox(
      'Expense data could not be retrieved from Supabase. Verify your account has Central Finance or Transparency access.',
      'warning'
    );
    return;
  }

  cursor.drawKpiRow([
    { label: 'Approved Spend', value: fmtBdt(data.approvedAmount), sub: `${fmtInt(data.approvedCount)} approved tx`, accent: EMERALD },
    { label: 'In Pipeline', value: fmtBdt(data.pendingAmount), sub: `${fmtInt(data.pendingCount)} draft/pending`, accent: AMBER },
    { label: 'Rejected / Voided', value: fmtInt(data.rejectedOrVoidedCount), sub: 'Excluded from spend', accent: SLATE_600 },
    { label: 'Missing Receipts', value: fmtInt(data.missingReceiptCount), sub: fmtBdt(data.missingReceiptAmount), accent: ROSE },
  ]);

  cursor.drawSubHeading('Category-wise Expense Breakdown');
  cursor.drawHorizontalBarChart(
    data.categoryBreakdown.filter((c) => c.finalSpent > 0).map((c) => ({
      label: c.categoryName,
      value: c.finalSpent,
      displayValue: `${fmtBdt(c.finalSpent)} (${c.txCount} tx)`,
      color: AMBER,
    })),
    { maxItems: 10, emptyText: 'No approved category expenses recorded yet.' }
  );

  if (data.categoryBreakdown.length > 0) {
    cursor.drawTable(
      ['Category', 'Budget', 'DB Approved', 'Adj. Net', 'Final Spend', 'Tx'],
      data.categoryBreakdown.map((c) => [
        c.categoryName,
        fmtBdt(c.budgetAllocated),
        fmtBdt(c.approvedSpent),
        fmtBdt(c.adjustmentsNet),
        fmtBdt(c.finalSpent),
        fmtInt(c.txCount),
      ]),
      [54, 30, 30, 26, 30, 16],
      ['left', 'right', 'right', 'right', 'right', 'right'],
      { compact: true }
    );
  }

  if (data.paymentSourceBreakdown.length > 0) {
    cursor.drawSubHeading('Approved Expenses by Payment Source');
    cursor.drawTable(
      ['Payment Source', 'Count', 'Share', 'Amount'],
      data.paymentSourceBreakdown.map((p) => [
        p.label,
        fmtInt(p.count),
        `${(p.percent ?? 0).toFixed(1)}%`,
        fmtBdt(p.amount),
      ]),
      [76, 28, 28, 54],
      ['left', 'right', 'right', 'right'],
      { compact: true }
    );
  }

  if (data.recentTransactions.length > 0) {
    cursor.drawSubHeading(
      `Recent Expense Transactions (Showing ${data.recentTransactions.length} of ${fmtInt(data.totalRecords)})`
    );
    cursor.drawTable(
      ['Date', 'Code', 'Title / Category', 'Source', 'Status', 'Receipt', 'Amount'],
      data.recentTransactions.slice(0, 20).map((e) => [
        e.date,
        e.code,
        `${e.title} (${e.category})`,
        e.paymentSource,
        e.status,
        e.receiptStatus,
        fmtBdt(e.amount),
      ]),
      [20, 22, 50, 20, 24, 24, 26],
      ['left', 'left', 'left', 'left', 'left', 'left', 'right'],
      { compact: true }
    );
  }

  if (data.truncatedNote) {
    cursor.drawNoteBox(data.truncatedNote, 'info');
  }
  cursor.spacer(3);
}

function renderPaymentStatusReport(
  cursor: PdfCursor,
  dataset: CustomReportDataset,
  meta: ReportSectionMeta,
  sectionIndex: number
): void {
  const data = dataset.paymentStatusReport;
  if (!data) return;

  cursor.drawSectionBanner(sectionIndex, meta, dataset.dataSources.payment_status_report);

  const paidRow = data.statusBreakdown.find((s) => s.label === 'Paid');
  const pendingRow = data.statusBreakdown.find((s) => s.label === 'Pending');

  cursor.drawKpiRow([
    { label: 'Paid Registrations', value: fmtInt(paidRow?.count || 0), sub: fmtBdt(data.paidStudentAmount), accent: EMERALD },
    { label: 'Pending Payments', value: fmtInt(pendingRow?.count || 0), sub: fmtBdt(pendingRow?.amount || 0), accent: AMBER },
    { label: 'Paid w/ Donation', value: fmtInt(data.paidWithDonationCount), sub: fmtBdt(data.regLinkedDonationPaidAmount), accent: ROSE },
    { label: 'Guardians Paid', value: fmtInt(data.guardianPaidCount), sub: fmtBdt(data.guardianPaidAmount), accent: SKY },
  ]);

  cursor.drawSubHeading('Registration Payment Status Distribution');
  cursor.drawStackedBar(
    data.statusBreakdown.map((s) => ({
      label: s.label,
      value: s.count,
      color:
        s.label === 'Paid'
          ? EMERALD
          : s.label === 'Pending'
          ? AMBER
          : s.label === 'Failed'
          ? ROSE
          : SLATE_500,
    }))
  );

  cursor.drawTable(
    ['Status', 'Registrations', 'Share', 'Recorded Amount'],
    data.statusBreakdown.map((s) => [
      s.label,
      fmtInt(s.count),
      `${(s.percent ?? 0).toFixed(1)}%`,
      fmtBdt(s.amount),
    ]),
    [66, 34, 28, 58],
    ['left', 'right', 'right', 'right'],
    { compact: true }
  );

  if (data.paymentMethods.length > 0) {
    cursor.drawSubHeading('Confirmed Payment Methods / Gateways');
    cursor.drawHorizontalBarChart(
      data.paymentMethods.map((m) => ({
        label: m.label,
        value: m.amount ?? m.count,
        displayValue: `${fmtBdt(m.amount)} (${fmtInt(m.count)})`,
        color: EMERALD,
      })),
      { maxItems: 10 }
    );
  }

  cursor.drawSubHeading('Channel & Approval Summary');
  cursor.drawTable(
    ['Breakdown', 'Count', 'Share', 'Confirmed Amount'],
    [
      ...data.manualVsOnline.map((c) => [
        c.label,
        fmtInt(c.count),
        `${(c.percent ?? 0).toFixed(1)}%`,
        fmtBdt(c.amount),
      ]),
      ...data.approvalBreakdown.map((a) => [
        `Approval: ${a.label}`,
        fmtInt(a.count),
        `${(a.percent ?? 0).toFixed(1)}%`,
        '-',
      ]),
    ],
    [76, 26, 26, 58],
    ['left', 'right', 'right', 'right'],
    { compact: true }
  );

  if (data.topBatchesByRevenue.length > 0) {
    cursor.drawSubHeading('Top Batches by Paid Collection');
    cursor.drawTable(
      ['Batch / Class', 'Paid Count', 'Collected Amount'],
      data.topBatchesByRevenue.map((b) => [b.batch, fmtInt(b.paidCount), fmtBdt(b.amount)]),
      [86, 40, 60],
      ['left', 'right', 'right'],
      { compact: true }
    );
  }

  cursor.spacer(3);
}

// ==========================================
// MAIN DYNAMIC PDF GENERATOR
// ==========================================

export function generateCustomReportPdf(
  dataset: CustomReportDataset,
  options: GenerateCustomReportPdfOptions
): GeneratedCustomReportPdf {
  const ordered = getOrderedSelectedSections(options.selectedSections);
  if (ordered.length === 0) {
    throw new Error('Select at least one report section to generate a PDF.');
  }

  const reportMode = getReportMode(ordered.map((s) => s.id));
  const reportTitle = buildCustomReportTitle(
    ordered.map((s) => s.id),
    dataset.eventYear
  );
  const filename = buildCustomReportFilename(
    ordered.map((s) => s.id),
    options.dateStr,
    dataset.eventYear
  );
  const modeLabel =
    reportMode === 'complete'
      ? 'COMPLETE REPORT'
      : reportMode === 'single'
      ? 'DEDICATED REPORT'
      : `${ordered.length} SECTIONS`;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  doc.setProperties({
    title: reportTitle,
    subject: `PLSCF-${dataset.eventYear} Custom Report (${ordered.map((s) => s.shortTitle).join(', ')})`,
    author: `PLSCF-${dataset.eventYear} Super Admin Portal`,
    creator: 'PLSCF-2027 Custom PDF Report Builder',
  });

  const cursor = new PdfCursor(doc, {
    logo: options.logo || null,
    reportTitle,
    eventYear: dataset.eventYear,
    generatedAt: dataset.generatedAtDhaka,
    generatedBy: dataset.generatedBy,
    modeLabel,
  });

  // Compact "Included Sections" strip for Combined / Complete reports (NO wasted empty cover page!)
  if (ordered.length > 1) {
    const pillsText = ordered.map((s, idx) => `${idx + 1}. ${s.shortTitle}`).join('   |   ');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    const wrapped = doc.splitTextToSize(pillsText, CW - 8);
    const stripH = Math.max(9.5, wrapped.length * 3.6 + 5.2);

    doc.setFillColor(...SLATE_50);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.25);
    doc.roundedRect(MX, cursor.y, CW, stripH, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.1);
    doc.setTextColor(...EMERALD);
    doc.text(
      `INCLUDED SECTIONS (${ordered.length} SELECTED)`,
      MX + 3.5,
      cursor.y + 3.6
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...SLATE_800);
    doc.text(wrapped, MX + 3.5, cursor.y + 7.2);
    cursor.y += stripH + 4;
  }

  const sectionPages: Partial<Record<ReportSectionId, number>> = {};

  ordered.forEach((meta, idx) => {
    const sectionNum = idx + 1;
    // Record the page where this section begins (after ensuring header fits)
    cursor.ensureSpace(26);
    sectionPages[meta.id] = cursor.getPageNumber();

    switch (meta.id) {
      case 'registration_overview':
        renderRegistrationOverview(cursor, dataset, meta, sectionNum);
        break;
      case 'batch_year_registration':
        renderBatchYearRegistration(cursor, dataset, meta, sectionNum);
        break;
      case 'id_card_statistics':
        renderIdCardStatistics(cursor, dataset, meta, sectionNum);
        break;
      case 'tshirt_distribution':
        renderTShirtDistribution(cursor, dataset, meta, sectionNum);
        break;
      case 'finance_revenue_overview':
        renderFinanceRevenueOverview(cursor, dataset, meta, sectionNum);
        break;
      case 'donation_report':
        renderDonationReport(cursor, dataset, meta, sectionNum);
        break;
      case 'expense_report':
        renderExpenseReport(cursor, dataset, meta, sectionNum);
        break;
      case 'payment_status_report':
        renderPaymentStatusReport(cursor, dataset, meta, sectionNum);
        break;
    }
  });

  // Final pass: draw consistent branded footer with accurate `Page X of Y`
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.25);
    doc.line(MX, FOOTER_Y - 3.2, PAGE_W - MX, FOOTER_Y - 3.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(...SLATE_500);
    doc.text(
      `PLSCF-${dataset.eventYear} Grand Reunion  |  Confidential Administrative Report`,
      MX,
      FOOTER_Y
    );
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...SLATE_800);
    doc.text(`Page ${p} of ${totalPages}`, PAGE_W - MX, FOOTER_Y, { align: 'right' });
  }

  const blob = doc.output('blob');

  if (options.triggerDownload !== false && typeof window !== 'undefined') {
    doc.save(filename);
  }

  return {
    blob,
    filename,
    reportTitle,
    reportMode,
    selectedSections: ordered.map((s) => s.id),
    pageCount: totalPages,
    sectionPages,
  };
}
