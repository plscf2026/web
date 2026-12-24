import assert from 'node:assert/strict';
import test from 'node:test';
import { generateStudentQrCodeDataUrl } from './studentQrCode';
import {
  BUILT_IN_EXPORT_PRESETS,
  buildOfficialCardBackSvg,
  buildOfficialCardSvg,
  buildUnifiedCardPool,
  buildUnifiedPdfFilename,
  canAccessIdCardExports,
  canManageGlobalIdCardSettings,
  computeExpectedPageCount,
  computePrintSheetLayout,
  computeYearWiseSummaries,
  DEFAULT_UNIFIED_EXPORT_SETTINGS,
  parseExportSerialNumber,
  resolveCardPhysicalDimensionsMm,
  selectAndSortCardsForExport,
  sortCardsByGlobalSerial,
  toOfficialCardDataFromUnified,
  validateCardsBeforeExport,
} from './unifiedIdCardExport';
import { generateUnifiedIdCardsPdf } from '../services/unifiedIdCardPdfService';
import { RegistrationRecord } from '../types';
import { GuardianBookingRecord } from './guardianBookingsView';
import { UnifiedExportCardItem, UnifiedExportSettings } from '../types/unifiedIdCardExport';

function makeReg(overrides: Partial<RegistrationRecord> & { id: string }): RegistrationRecord {
  return {
    fullName: 'Test Participant',
    photoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    mobileNumber: '01711111111',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2003',
    batchName: 'SSC 2003',
    tShirtSize: 'L',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1500,
    paymentStatus: 'paid',
    transactionId: 'TRX-1',
    paymentMethod: 'bkash',
    registeredAt: '2026-12-01T10:00:00Z',
    qrToken: 'TOKEN123',
    isTShirtCollected: false,
    year: 2027,
    registrationApprovalStatus: 'approved',
    ...overrides,
  };
}

function makeGuardian(
  overrides: Partial<GuardianBookingRecord> & { id: string; student_registration_id: string }
): GuardianBookingRecord {
  return {
    year: 2027,
    guardian_name: 'Guardian Name',
    mobile_number: '01799999999',
    photo_url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    qr_token: 'GTOK123',
    payment_status: 'paid',
    registration_approval_status: 'approved',
    ...overrides,
  };
}

let cachedSamplePng: string | null = null;

// Fast deterministic renderer for PDF structure / scale tests in Node (generates PNG once)
const fastMockRenderer = async (
  _item: UnifiedExportCardItem,
  _side: 'front' | 'back'
) => {
  if (!cachedSamplePng) {
    cachedSamplePng = await generateStudentQrCodeDataUrl('https://www.plscf65.online/verify-test');
  }
  return { dataUrl: cachedSamplePng, format: 'PNG' as const };
};

test('1-6 & 7-9: Multi-year & multi-category selection merges into ONE array sorted strictly by Card Serial No without duplicates', () => {
  const regs: RegistrationRecord[] = [
    // Inserted intentionally out of serial order across 2027, 2026, 2025
    makeReg({ id: 'REG-2027-A', category: 'former', year: 2027, cardSerialNumber: 453 }),
    makeReg({ id: 'REG-2027-C', category: 'current', year: 2027, currentClass: '10', batchName: 'Class 10', cardSerialNumber: 451 }),
    // Duplicate ID must never appear twice
    makeReg({ id: 'REG-2027-C', category: 'current', year: 2027, currentClass: '10', batchName: 'Class 10', cardSerialNumber: 451 }),
    makeReg({ id: 'REG-2026-A', category: 'former', year: 2026, cardSerialNumber: 455 }),
    makeReg({ id: 'REG-2025-C', category: 'current', year: 2025, currentClass: '9', batchName: 'Class 9', cardSerialNumber: 450 }),
    // Unpaid registration must NOT enter eligible card pool
    makeReg({ id: 'REG-UNPAID', category: 'former', year: 2027, paymentStatus: 'pending', cardSerialNumber: 499 }),
  ];

  const guardians: GuardianBookingRecord[] = [
    makeGuardian({ id: 'G-452', student_registration_id: 'REG-2027-C', year: 2027, card_serial_number: 452 }),
    makeGuardian({ id: 'G-454', student_registration_id: 'REG-2027-A', year: 2027, card_serial_number: 454 }),
  ];

  const pool = buildUnifiedCardPool({ registrations: regs, guardians });
  // 4 unique paid students + 2 confirmed guardians = 6 cards total
  assert.equal(pool.length, 6);
  assert.deepEqual(
    pool.map((c) => c.cardSerialNumeric),
    [450, 451, 452, 453, 454, 455]
  );

  // 2027 only (Alumni + Current + Guardians): 451 (Current), 452 (Guardian), 453 (Alumni), 454 (Guardian)
  const y2027All = selectAndSortCardsForExport({
    allCards: pool,
    yearScope: 2027,
    categories: ['alumni', 'current', 'guardian'],
  });
  assert.deepEqual(
    y2027All.map((c) => `${c.cardSerialFormatted}:${c.cardCategory}`),
    ['00451:current', '00452:guardian', '00453:alumni', '00454:guardian']
  );

  // Alumni only across all years preserves original serials (00453 -> 00455)
  const alumniOnly = selectAndSortCardsForExport({
    allCards: pool,
    yearScope: 'ALL',
    categories: ['alumni'],
  });
  assert.deepEqual(
    alumniOnly.map((c) => c.cardSerialFormatted),
    ['00453', '00455']
  );

  // Guardians only preserves original serials (00452 -> 00454)
  const guardiansOnly = selectAndSortCardsForExport({
    allCards: pool,
    yearScope: 2027,
    categories: ['guardian'],
  });
  assert.deepEqual(
    guardiansOnly.map((c) => c.cardSerialFormatted),
    ['00452', '00454']
  );

  // Year summaries dynamically discover 2027, 2026, 2025
  const { metrics, years } = computeYearWiseSummaries(pool);
  assert.equal(metrics.totalEligibleRegistrants, 4);
  assert.equal(metrics.totalIdCards, 6);
  assert.deepEqual(metrics.availableYears, [2027, 2026, 2025]);
  assert.equal(years.find((y) => y.year === 2027)?.totalCards, 4);
});

test('8: Handles zero-padded serial numbers ("001", "002", "0010", "00450") accurately', () => {
  assert.equal(parseExportSerialNumber('001'), 1);
  assert.equal(parseExportSerialNumber('#00450'), 450);

  const mk = (raw: string): UnifiedExportCardItem => ({
    uniqueKey: `student:${raw}`,
    cardCategory: 'alumni',
    eventYear: 2027,
    registrationId: `ID-${raw}`,
    participantName: `User ${raw}`,
    batchLabel: 'SSC 2003',
    contactNumber: '01711111111',
    photoUrl: 'data:image/png;base64,abc',
    hasPhoto: true,
    qrToken: 'TOK123',
    verificationUrl: 'https://www.plscf65.online/v/1',
    cardSerialRaw: raw,
    cardSerialNumeric: parseExportSerialNumber(raw),
    cardSerialFormatted: raw,
    cardStatus: 'ELIGIBLE',
    isPaidAndApproved: true,
  });

  const sorted = sortCardsByGlobalSerial([mk('00450'), mk('0010'), mk('002'), mk('001')]);
  assert.deepEqual(
    sorted.map((c) => c.cardSerialFormatted),
    ['001', '002', '0010', '00450']
  );
});

test('10-12: Pre-export validation detects missing serials, duplicate serials, missing photos, invalid QR, and never silently drops cards', () => {
  const regs: RegistrationRecord[] = [
    makeReg({ id: 'OK-1', cardSerialNumber: 450 }),
    makeReg({ id: 'MISSING-SER', cardSerialNumber: null }),
    makeReg({ id: 'DUP-A', cardSerialNumber: 451 }),
    makeReg({ id: 'DUP-B', cardSerialNumber: 451, photoUrl: '', qrToken: 'TOKEN' }),
  ];

  const pool = buildUnifiedCardPool({ registrations: regs, guardians: [] });
  assert.equal(pool.length, 4, 'No card may be silently omitted from pool');

  const known = new Set(pool.map((c) => c.registrationId.toUpperCase()));
  const report = validateCardsBeforeExport(pool, known);

  assert.equal(report.totalSelected, 4);
  assert.equal(report.readyToExport, 1);
  assert.equal(report.missingSerialCount, 1);
  assert.equal(report.duplicateSerialCount, 1);
  assert.equal(report.canExportCleanly, false);
  assert.ok(report.issues.some((i) => i.code === 'MISSING_SERIAL' && i.registrationId === 'MISSING-SER'));
  assert.ok(report.issues.some((i) => i.code === 'DUPLICATE_SERIAL' && i.cardSerialFormatted === '00451'));
  assert.ok(report.issues.some((i) => i.code === 'MISSING_PHOTO' && i.registrationId === 'DUP-B'));
  assert.ok(report.issues.some((i) => i.code === 'INVALID_QR' && i.registrationId === 'DUP-B'));
});

test('13-14 & 20: Single PDF generation supports Individual Custom Dimensions, A4 Print Sheet (9/page), and Front+Back duplex layout', async () => {
  const regs = Array.from({ length: 10 }, (_, idx) =>
    makeReg({
      id: `PLSCF-2027-F${1000 + idx}`,
      fullName: `Student ${idx + 1}`,
      cardSerialNumber: 450 + idx,
    })
  );
  const pool = buildUnifiedCardPool({ registrations: regs, guardians: [] });

  // Mode 1: Custom dimensions in inches (2.5 x 3.5 in) + Front & Back -> 10 * 2 = 20 pages in ONE PDF
  const customSettings: UnifiedExportSettings = {
    ...DEFAULT_UNIFIED_EXPORT_SETTINGS,
    cardFormat: 'CUSTOM',
    cardWidth: 2.5,
    cardHeight: 3.5,
    unit: 'in',
    layoutMode: 'individual_page',
    sideLayout: 'front_and_back',
  };
  const dimsMm = resolveCardPhysicalDimensionsMm(customSettings);
  assert.equal(dimsMm.widthMm, 63.5);
  assert.equal(dimsMm.heightMm, 88.9);

  const resIndividual = await generateUnifiedIdCardsPdf({
    cards: pool,
    yearScope: 2027,
    categories: ['alumni', 'current', 'guardian'],
    settings: customSettings,
    triggerDownload: false,
    cardRenderer: fastMockRenderer,
  });

  assert.equal(resIndividual.success, true, resIndividual.error);
  assert.equal(resIndividual.totalCardsExported, 10);
  assert.equal(resIndividual.totalPages, 20);
  assert.equal(resIndividual.serialRange, '#00450 - #00459');
  const bytes1 = Buffer.from(await resIndividual.blob!.arrayBuffer());
  assert.ok(bytes1.toString('latin1').startsWith('%PDF-'));

  // Mode 2: Office A4 Print Sheet (9 cards/page) + Front & Back -> ceil(10/9)*2 = 4 pages
  const a4Preset = BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'preset_office_a4')!.settings;
  const a4Duplex: UnifiedExportSettings = { ...a4Preset, sideLayout: 'front_and_back' };
  const layout = computePrintSheetLayout(a4Duplex);
  assert.equal(layout.perPage, 9);
  assert.equal(computeExpectedPageCount(10, a4Duplex), 4);

  const resSheet = await generateUnifiedIdCardsPdf({
    cards: pool,
    yearScope: 'ALL',
    categories: ['alumni', 'current', 'guardian'],
    settings: a4Duplex,
    triggerDownload: false,
    cardRenderer: fastMockRenderer,
  });

  assert.equal(resSheet.success, true);
  assert.equal(resSheet.filename, 'PLSCF_All_Years_All_ID_Cards.pdf');
  assert.equal(resSheet.totalPages, 4);
  assert.equal(resSheet.expectedPages, 4);
});

test('15: Front SVG and Back SVG preserve Card Serial No, Registration ID, and QR payload', () => {
  const reg = makeReg({
    id: 'PLSCF-2027-F8888',
    fullName: 'Amina Begum',
    passingYear: '2012',
    cardSerialNumber: 555,
    qrToken: 'QRSEC99',
  });
  const [item] = buildUnifiedCardPool({ registrations: [reg], guardians: [] });
  const frontSvg = buildOfficialCardSvg(
    toOfficialCardDataFromUnified(item, 'data:image/png;base64,QRDATA')
  );
  const backSvg = buildOfficialCardBackSvg(item);

  assert.ok(frontSvg.includes('00555'));
  assert.ok(frontSvg.includes('PLSCF-2027-F8888'));
  assert.ok(frontSvg.includes('data:image/png;base64,QRDATA'));
  assert.ok(backSvg.includes('CARD SERIAL NO: 00555'));
  assert.ok(backSvg.includes('PLSCF-2027-F8888'));
  assert.ok(backSvg.includes('QRSEC99'));
});

test('16: Large scale export (2,500 cards across mixed categories) produces ONE verified PDF cleanly', async () => {
  const regs: RegistrationRecord[] = Array.from({ length: 2500 }, (_, i) =>
    makeReg({
      id: `PLSCF-2027-${i % 2 === 0 ? 'F' : 'C'}${10000 + i}`,
      category: i % 2 === 0 ? 'former' : 'current',
      currentClass: i % 2 === 0 ? undefined : '10',
      batchName: i % 2 === 0 ? 'SSC 2010' : 'Class 10',
      cardSerialNumber: 450 + (2499 - i), // Reverse insertion order to prove sorting at scale
    })
  );

  const pool = buildUnifiedCardPool({ registrations: regs, guardians: [] });
  assert.equal(pool.length, 2500);
  assert.equal(pool[0].cardSerialNumeric, 450);
  assert.equal(pool[2499].cardSerialNumeric, 2949);

  const a4Preset = BUILT_IN_EXPORT_PRESETS.find((p) => p.id === 'preset_office_a4')!.settings;
  const expectedSheets = Math.ceil(2500 / 9); // 278 sheets

  const res = await generateUnifiedIdCardsPdf({
    cards: pool,
    yearScope: 2027,
    categories: ['alumni', 'current', 'guardian'],
    settings: a4Preset,
    triggerDownload: false,
    cardRenderer: fastMockRenderer,
  });

  assert.equal(res.success, true, res.error);
  assert.equal(res.totalCardsExported, 2500);
  assert.equal(res.totalPages, expectedSheets);
  assert.equal(res.serialRange, '#00450 - #02949');
  assert.ok(res.blob && res.blob.size > 10000);
});

test('17-18: RBAC restricts global settings/presets to Super Admin while allowing authorized staff to export', () => {
  assert.equal(canAccessIdCardExports('super_admin'), true);
  assert.equal(canAccessIdCardExports('admin'), true);
  assert.equal(canAccessIdCardExports('moderator'), true);
  assert.equal(canAccessIdCardExports('scanner_staff'), false);
  assert.equal(canAccessIdCardExports(null), false);

  assert.equal(canManageGlobalIdCardSettings('super_admin'), true);
  assert.equal(canManageGlobalIdCardSettings('admin'), false);
  assert.equal(canManageGlobalIdCardSettings('moderator'), false);

  assert.equal(
    buildUnifiedPdfFilename({ yearScope: 2027, categories: ['alumni', 'current', 'guardian'] }),
    'PLSCF_2027_All_ID_Cards.pdf'
  );
  assert.equal(
    buildUnifiedPdfFilename({ yearScope: 2027, categories: ['alumni'] }),
    'PLSCF_2027_Alumni_ID_Cards.pdf'
  );
});
