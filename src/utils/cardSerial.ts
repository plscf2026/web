/**
 * Global Five-Digit Card Serial Number Utilities (00450 .. 99999)
 * Shared across Current Student, Former Student / Alumni, Guardian, and Guest cards.
 */

export const CARD_SERIAL_START = 450;
export const CARD_SERIAL_MAX = 99999;

/**
 * Parse a raw integer, numeric string, or formatted label (e.g. "00450", "#00450",
 * "Card Serial No. : 00450") into a valid card serial integer, or null if invalid.
 */
export function parseCardSerialNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value < CARD_SERIAL_START || value > CARD_SERIAL_MAX) {
      return null;
    }
    return value;
  }
  const str = String(value).trim();
  if (!str) return null;
  const cleaned = str.replace(/^#/, '').trim();
  if (!/^\d{1,5}$/.test(cleaned)) return null;
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isInteger(parsed) || parsed < CARD_SERIAL_START || parsed > CARD_SERIAL_MAX) {
    return null;
  }
  return parsed;
}

/**
 * Format an assigned card serial integer as a 5-digit zero-padded string ("00450").
 * Returns empty string if unassigned/invalid.
 */
export function formatCardSerialNumber(value: unknown): string {
  const num = parseCardSerialNumber(value);
  if (num === null) return '';
  return String(num).padStart(5, '0');
}

/**
 * Match a search query against a record's assigned card serial number.
 * Supports leading-zero queries ("00450"), unpadded ("450"), "#00450",
 * or partial substring matching on the 5-digit padded string ("045").
 */
export function matchesCardSerialSearch(
  serialValue: unknown,
  query: string
): boolean {
  const formatted = formatCardSerialNumber(serialValue);
  if (!formatted) return false;
  const rawQuery = String(query || '').trim().replace(/^#/, '');
  if (!rawQuery) return false;
  if (!/^\d+$/.test(rawQuery)) return false;

  const paddedQuery = rawQuery.length <= 5 ? rawQuery.padStart(5, '0') : rawQuery;
  const strippedSerial = String(Number.parseInt(formatted, 10));
  const strippedQuery = rawQuery.replace(/^0+/, '') || '0';

  return (
    formatted.includes(rawQuery) ||
    formatted === paddedQuery ||
    strippedSerial === strippedQuery
  );
}

/**
 * Numeric comparator for sorting cards by assigned serial number.
 * Unassigned serials always sort to the bottom regardless of ASC/DESC order.
 */
export function compareCardSerialNumbers(
  a: unknown,
  b: unknown,
  direction: 'asc' | 'desc' = 'asc'
): number {
  const numA = parseCardSerialNumber(a);
  const numB = parseCardSerialNumber(b);
  if (numA === null && numB === null) return 0;
  if (numA === null) return 1;
  if (numB === null) return -1;
  return direction === 'asc' ? numA - numB : numB - numA;
}

/**
 * Format a Card Serial No. for CSV exports so Excel does not strip leading zeros
 * when opened (or preserves text via clean quoted 5-digit string).
 */
export function formatCardSerialForCsv(value: unknown): string {
  const formatted = formatCardSerialNumber(value);
  return formatted || '';
}

function escapeHtmlCell(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function csvEscapeCell(value: unknown): string {
  let raw = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(raw)) {
    raw = `'${raw}`;
  }
  return `"${raw.replace(/"/g, '""')}"`;
}

export function buildRegistrationExportRows<
  T extends Record<string, any> & {
    cardSerialNumber?: number | null;
    guardianCardSerialNumber?: number | null;
  }
>(rows: T[]): Record<string, any>[] {
  return rows.map((r) => ({
    ...r,
    cardSerialNo: formatCardSerialForCsv(r.cardSerialNumber),
    guardianCardSerialNo: formatCardSerialForCsv(r.guardianCardSerialNumber),
  }));
}

export function buildGuestExportRows<
  T extends {
    id: string;
    cardSerialNumber?: number | null;
    regNumber: string;
    category: string;
    status: string;
    batchId: string;
    isActivated: boolean;
    generationDate: string;
  }
>(cards: T[]): Record<string, any>[] {
  return cards.map((c) => ({
    cardSerialNo: formatCardSerialForCsv(c.cardSerialNumber),
    guestId: c.id,
    regNumber: c.regNumber,
    category: c.category,
    status: c.status,
    batchId: c.batchId,
    isActivated: c.isActivated ? 'YES' : 'NO',
    generationDate: c.generationDate,
  }));
}

/**
 * Build an Excel-compatible HTML table workbook (.xls) preserving leading zeros
 * on text-formatted columns via mso-number-format:'\@'.
 */
export function buildExcelHtmlDocument(
  rows: Record<string, any>[],
  sheetName: string = 'Cards',
  textColumns: string[] = [
    'cardSerialNo',
    'guardianCardSerialNo',
    'id',
    'guestId',
    'regNumber',
    'mobileNumber',
    'parentPhone',
    'studentId',
  ]
): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const textSet = new Set(textColumns);

  const thHtml = headers
    .map((h) => `<th style="background:#f1f5f9;font-weight:bold;">${escapeHtmlCell(h)}</th>`)
    .join('');

  const bodyHtml = rows
    .map((row) => {
      const tds = headers
        .map((h) => {
          const val = row[h] ?? '';
          const styleAttr = textSet.has(h) ? ` style="mso-number-format:'\\@';"` : '';
          return `<td${styleAttr}>${escapeHtmlCell(val)}</td>`;
        })
        .join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>${escapeHtmlCell(sheetName)}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head><body><table border="1"><thead><tr>${thHtml}</tr></thead><tbody>${bodyHtml}</tbody></table></body></html>`;
}

export function triggerCsvTextDownload(rows: Record<string, any>[], filenamePrefix: string): void {
  if (rows.length === 0 || typeof document === 'undefined') return;
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.map(csvEscapeCell).join(','),
    ...rows.map((r) => headers.map((h) => csvEscapeCell(r[h])).join(',')),
  ];
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function triggerExcelDownload(
  rows: Record<string, any>[],
  filenamePrefix: string,
  sheetName: string = 'Cards',
  textColumns?: string[]
): void {
  if (rows.length === 0 || typeof document === 'undefined') return;
  const html = buildExcelHtmlDocument(rows, sheetName, textColumns);
  const blob = new Blob(['\ufeff' + html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filenamePrefix}_${new Date().toISOString().split('T')[0]}.xls`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
