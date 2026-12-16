/**
 * Committee CSV Template, UTF-8 Parser, Validation & Duplicate Analysis
 * Supports Bangla & English text, preserves phone numbers with leading zeros,
 * identifies unique sub-committees for automatic creation, and flags duplicates.
 */

import { CommitteeMember, OrganizingSubCommittee } from '../types';

export const COMMITTEE_CSV_HEADERS = [
  'full_name',
  'batch',
  'year',
  'phone_number',
  'sub_committee',
  'designation',
  'responsibility',
] as const;

export type CsvDuplicateAction = 'insert' | 'skip' | 'update';

export interface ParsedCommitteeCsvRow {
  rowIndex: number;
  full_name: string;
  batch: string;
  year: string;
  phone_number: string;
  sub_committee: string;
  designation: string;
  responsibility: string;
}

export interface AnalyzedCommitteeCsvRow extends ParsedCommitteeCsvRow {
  errors: string[];
  isValid: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  matchedMemberId?: string;
  matchedMemberName?: string;
  subCommitteeStatus: 'none' | 'existing' | 'new';
  matchedSubCommitteeId?: string;
  action: CsvDuplicateAction;
}

export interface CommitteeCsvAnalysis {
  rows: AnalyzedCommitteeCsvRow[];
  totalRows: number;
  validCount: number;
  errorCount: number;
  duplicateCount: number;
  newSubCommittees: string[];
  existingSubCommitteesMatched: string[];
}

/**
 * Generates a UTF-8 BOM CSV template preserving Bangla characters and leading zeros in Excel.
 */
export function generateCommitteeCsvTemplate(): string {
  const header = COMMITTEE_CSV_HEADERS.join(',');
  const sampleRows = [
    [
      '"Md. Tariqul Islam"',
      '"SSC 2005"',
      '"2005"',
      '"01711000001"',
      '"Food & Refreshment Sub-Committee"',
      '"Sub-Committee Convenor"',
      '"Coordinate alumni lunch, snacks, and hydration distribution"',
    ].join(','),
    [
      '"মোঃ রাসেল আহমেদ"',
      '"SSC 2012"',
      '"2012"',
      '"01812000002"',
      '"Stage & Cultural Sub-Committee"',
      '"Coordinator"',
      '"সাংস্কৃতিক অনুষ্ঠান ও মঞ্চ ব্যবস্থাপনা পরিচালনা"',
    ].join(','),
  ];

  return `\uFEFF${header}\n${sampleRows.join('\n')}\n`;
}

/**
 * Normalizes Bangladeshi mobile numbers cleanly for duplicate matching
 * while leaving display text untouched.
 */
export function normalizeCommitteePhone(phone?: string | null): string {
  if (!phone) return '';
  const cleaned = String(phone).trim().replace(/^'+/, '');
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('8801') && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `0${digits}`;
  }
  return digits;
}

/**
 * Cleans an imported phone cell while strictly preserving leading zeros as text.
 */
export function sanitizeImportedPhoneText(raw?: string | null): string {
  if (!raw) return '';
  let text = String(raw).trim();
  // Strip single leading apostrophe often added by Excel to force text formatting
  if (text.startsWith("'") && text.length > 1) {
    text = text.slice(1).trim();
  }
  return text;
}

/**
 * RFC-4180 compliant UTF-8 CSV parser (handles quoted commas, newlines inside quotes, and BOM).
 */
export function parseRawCsvMatrix(csvContent: string): string[][] {
  const cleanText = String(csvContent || '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        currentField += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        currentField += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (char === '\r' && nextChar === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (char === '\n' || char === '\r') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += char;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim() !== ''));
}

const HEADER_ALIASES: Record<string, Exclude<keyof ParsedCommitteeCsvRow, 'rowIndex'>> = {
  full_name: 'full_name',
  fullname: 'full_name',
  name: 'full_name',
  member_name: 'full_name',
  batch: 'batch',
  ssc_batch: 'batch',
  year: 'year',
  passing_year: 'year',
  phone_number: 'phone_number',
  phone: 'phone_number',
  mobile: 'phone_number',
  mobile_number: 'phone_number',
  sub_committee: 'sub_committee',
  subcommittee: 'sub_committee',
  sub_committee_name: 'sub_committee',
  designation: 'designation',
  role: 'designation',
  position: 'designation',
  responsibility: 'responsibility',
  responsibilities: 'responsibility',
  description: 'responsibility',
};

/**
 * Parses CSV string into structured member rows.
 */
export function parseCommitteeCsv(csvContent: string): {
  rows: ParsedCommitteeCsvRow[];
  headerError?: string;
} {
  const matrix = parseRawCsvMatrix(csvContent);
  if (matrix.length === 0) {
    return { rows: [], headerError: 'CSV file is empty.' };
  }

  const rawHeaders = matrix[0].map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_')
  );

  const columnMap: Array<Exclude<keyof ParsedCommitteeCsvRow, 'rowIndex'> | null> = rawHeaders.map(
    (h) => HEADER_ALIASES[h] || null
  );

  const hasNameCol = columnMap.includes('full_name');
  const hasDesignationCol = columnMap.includes('designation');
  if (!hasNameCol || !hasDesignationCol) {
    return {
      rows: [],
      headerError:
        'Missing required CSV headers. Expected columns: full_name,batch,year,phone_number,sub_committee,designation,responsibility',
    };
  }

  const parsedRows: ParsedCommitteeCsvRow[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const rawRow = matrix[r];
    if (!rawRow.some((cell) => cell.trim() !== '')) continue;

    const record: ParsedCommitteeCsvRow = {
      rowIndex: r + 1,
      full_name: '',
      batch: '',
      year: '',
      phone_number: '',
      sub_committee: '',
      designation: '',
      responsibility: '',
    };

    columnMap.forEach((fieldKey, cIdx) => {
      if (!fieldKey) return;
      const val = rawRow[cIdx] ?? '';
      record[fieldKey] =
        fieldKey === 'phone_number' ? sanitizeImportedPhoneText(val) : val.trim();
    });

    parsedRows.push(record);
  }

  return { rows: parsedRows };
}

/**
 * Analyzes parsed/edited CSV rows against existing parent-committee members and sub-committees.
 */
export function analyzeCommitteeCsvRows(
  parsedRows: ParsedCommitteeCsvRow[],
  existingMembers: CommitteeMember[],
  existingSubCommittees: OrganizingSubCommittee[],
  committeeId: string,
  defaultDuplicateAction: 'skip' | 'update' = 'skip',
  previousActions?: Map<number, CsvDuplicateAction>
): CommitteeCsvAnalysis {
  const scopedMembers = existingMembers.filter(
    (m) => !committeeId || committeeId === '__NEW__' || m.committeeId === committeeId
  );
  const scopedSubs = existingSubCommittees.filter(
    (sc) => sc.committeeId === committeeId
  );

  const subByNormName = new Map<string, OrganizingSubCommittee>();
  scopedSubs.forEach((sc) => {
    subByNormName.set(sc.name.trim().toLowerCase(), sc);
  });

  const existingByPhone = new Map<string, CommitteeMember>();
  const existingByComposite = new Map<string, CommitteeMember>();

  scopedMembers.forEach((m) => {
    const pNorm = normalizeCommitteePhone(m.phone);
    if (pNorm) existingByPhone.set(pNorm, m);

    const subName =
      scopedSubs.find((s) => s.id === m.subCommitteeId)?.name.trim().toLowerCase() || '__main__';
    const key = `${subName}::${m.name.trim().toLowerCase()}::${(m.batch || '').trim().toLowerCase()}`;
    existingByComposite.set(key, m);
  });

  const seenCsvPhones = new Set<string>();
  const seenCsvComposite = new Set<string>();
  const seenNewSubs = new Map<string, string>();
  const seenExistingSubs = new Map<string, string>();

  const analyzed: AnalyzedCommitteeCsvRow[] = parsedRows.map((row) => {
    const errors: string[] = [];
    const name = row.full_name.trim();
    const designation = row.designation.trim();
    const batch = row.batch.trim();
    const year = row.year.trim();
    const phoneRaw = sanitizeImportedPhoneText(row.phone_number);
    const phoneNorm = normalizeCommitteePhone(phoneRaw);
    const subName = row.sub_committee.trim();
    const subNorm = subName.toLowerCase();

    if (!name) errors.push('Full name is required');
    if (!designation) errors.push('Designation is required');
    if (year && !/^\d{4}$/.test(year)) {
      errors.push('Year must be a 4-digit year (e.g. 2012)');
    }
    if (phoneRaw && phoneNorm.length < 6) {
      errors.push('Phone number looks too short');
    }

    let subCommitteeStatus: 'none' | 'existing' | 'new' = 'none';
    let matchedSubCommitteeId: string | undefined;

    if (subName) {
      const existingSub = subByNormName.get(subNorm);
      if (existingSub) {
        subCommitteeStatus = 'existing';
        matchedSubCommitteeId = existingSub.id;
        if (!seenExistingSubs.has(subNorm)) {
          seenExistingSubs.set(subNorm, existingSub.name);
        }
      } else {
        subCommitteeStatus = 'new';
        if (!seenNewSubs.has(subNorm)) {
          seenNewSubs.set(subNorm, subName);
        }
      }
    }

    // Check duplicate against DB records or earlier rows in same CSV
    let matchedExisting: CommitteeMember | undefined;
    let duplicateReason: string | undefined;

    const compositeKey = `${subNorm || '__main__'}::${name.toLowerCase()}::${batch.toLowerCase()}`;

    if (phoneNorm && existingByPhone.has(phoneNorm)) {
      matchedExisting = existingByPhone.get(phoneNorm);
      duplicateReason = `Matches existing member phone (${matchedExisting?.name})`;
    } else if (name && existingByComposite.has(compositeKey)) {
      matchedExisting = existingByComposite.get(compositeKey);
      duplicateReason = `Matches existing member name & batch (${matchedExisting?.name})`;
    } else if (phoneNorm && seenCsvPhones.has(phoneNorm)) {
      duplicateReason = `Duplicate phone number within CSV (${phoneRaw})`;
    } else if (name && seenCsvComposite.has(compositeKey)) {
      duplicateReason = `Duplicate member entry within CSV (${name})`;
    }

    if (phoneNorm) seenCsvPhones.add(phoneNorm);
    if (name) seenCsvComposite.add(compositeKey);

    const isDuplicate = Boolean(duplicateReason);
    const prevAction = previousActions?.get(row.rowIndex);
    const action: CsvDuplicateAction = prevAction
      ? prevAction
      : isDuplicate
      ? defaultDuplicateAction
      : 'insert';

    return {
      ...row,
      full_name: name,
      batch,
      year,
      phone_number: phoneRaw,
      sub_committee: subName,
      designation,
      responsibility: row.responsibility.trim(),
      errors,
      isValid: errors.length === 0,
      isDuplicate,
      duplicateReason,
      matchedMemberId: matchedExisting?.id,
      matchedMemberName: matchedExisting?.name,
      subCommitteeStatus,
      matchedSubCommitteeId,
      action,
    };
  });

  return {
    rows: analyzed,
    totalRows: analyzed.length,
    validCount: analyzed.filter((r) => r.isValid).length,
    errorCount: analyzed.filter((r) => !r.isValid).length,
    duplicateCount: analyzed.filter((r) => r.isDuplicate).length,
    newSubCommittees: Array.from(seenNewSubs.values()),
    existingSubCommitteesMatched: Array.from(seenExistingSubs.values()),
  };
}
