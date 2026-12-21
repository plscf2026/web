import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { RegistrationRecord } from '../types';
import { aggregateRegistrationAnalytics, getRegistrationYearGroupKey } from './eventRules';
import {
  canExportRegistrationPdf,
  formatDirectorySerial,
  sanitizeFilenameSegment,
  buildBatchPdfFilename,
  buildCompletePdfFilename,
  fitImageContain,
  deduplicateRegistrations,
  groupRegistrationsByBatch,
  filterRegistrationsByBatch,
  exportBatchRegistrationPdf,
  exportCompleteRegistrationPdf,
  LoadedPdfImage,
} from '../services/registrationPdfExportService';

// Minimal valid 1x1 JPEG data URL for testing embedded image rendering in Node
const SAMPLE_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

const SAMPLE_LOADED_IMAGE: LoadedPdfImage = {
  dataUrl: SAMPLE_JPEG_DATA_URL,
  width: 240,
  height: 300,
  format: 'JPEG',
};

function makeReg(overrides: Partial<RegistrationRecord> = {}): RegistrationRecord {
  const id = overrides.id || 'PLSCF-2027-F1001';
  return {
    id,
    fullName: 'Md. Tariqul Islam',
    photoUrl: 'https://example.supabase.co/storage/v1/object/public/student-photos/2003/PLSCF-2027-F1001/profile.webp',
    photoStoragePath: '2003/PLSCF-2027-F1001/profile.webp',
    mobileNumber: '01712345678',
    email: 'tariqul@example.com',
    address: 'Station Road, Kotwali, Faridpur-7800, Bangladesh',
    category: 'former',
    passingYear: '2003',
    batchName: 'SSC 2003',
    groupOrSection: 'Science',
    rollNumber: '12',
    tShirtSize: 'L',
    registrationFee: 1500,
    donationAmount: 500,
    totalPaid: 2000,
    paymentStatus: 'paid',
    transactionId: 'TRX-001',
    paymentMethod: 'paystation',
    registeredAt: '2026-12-20T10:00:00.000Z',
    qrToken: 'ABC123',
    cardSerialNumber: 450,
    isTShirtCollected: false,
    isCheckedIn: false,
    gender: 'male',
    bloodGroup: 'O+',
    ...overrides,
  };
}

function buildSampleDataset(): RegistrationRecord[] {
  return [
    makeReg({
      id: 'PLSCF-2027-C001',
      fullName: 'Arafat Hossain',
      category: 'current',
      passingYear: undefined,
      currentClass: '10',
      batchName: 'Class 10',
      groupOrSection: 'A',
      studentId: 'STU-1001',
      mobileNumber: '01811223344',
      cardSerialNumber: 451,
    }),
    makeReg({
      id: 'PLSCF-2027-C002',
      fullName: 'Nusrat Jahan',
      category: 'current',
      passingYear: '',
      currentClass: '10',
      batchName: 'Class 10',
      groupOrSection: 'B',
      studentId: 'STU-1002',
      mobileNumber: '01955667788',
      gender: 'female',
      photoUrl: '',
      photoStoragePath: null,
      cardSerialNumber: 452,
    }),
    makeReg({
      id: 'PLSCF-2027-C003',
      fullName: 'Rakibul Hasan',
      category: 'current',
      passingYear: undefined,
      currentClass: '10 (Old Ten)',
      batchName: 'Class 10 Old',
      mobileNumber: '01677889900',
      cardSerialNumber: 453,
    }),
    makeReg({
      id: 'PLSCF-2027-F001',
      fullName: 'Sagar Kumar Saha',
      category: 'former',
      passingYear: '2003',
      batchName: 'SSC 2003',
      mobileNumber: '01700112233',
      email: 'sagar@example.com',
      address: '12/A Mujib Sarak, Goalchamot, Faridpur, Bangladesh',
      cardSerialNumber: 454,
    }),
    makeReg({
      id: 'PLSCF-2027-F002',
      fullName: 'Farhana Akter',
      category: 'former',
      passingYear: '2003',
      batchName: 'SSC 2003',
      mobileNumber: '01511223344',
      email: '',
      address: '',
      gender: 'female',
      hasParent: true,
      parentName: 'Abdul Karim',
      parentRelation: 'Father',
      parentPhone: '01799887766',
      cardSerialNumber: 455,
    }),
    makeReg({
      id: 'PLSCF-2027-C004',
      fullName: 'Unnamed Class Student',
      category: 'current',
      passingYear: undefined,
      currentClass: undefined,
      batchName: 'Current',
      mobileNumber: '01311223344',
      cardSerialNumber: null,
    }),
    makeReg({
      id: 'PLSCF-2027-O001',
      fullName: 'Legacy Attendee',
      category: 'former',
      passingYear: undefined,
      batchName: 'General',
      mobileNumber: '01411223344',
      cardSerialNumber: null,
    }),
  ];
}

test('RBAC: only authorized roles with dailyAnalytics access can export PDFs', () => {
  assert.equal(canExportRegistrationPdf('super_admin'), true);
  assert.equal(canExportRegistrationPdf('admin'), true);
  assert.equal(canExportRegistrationPdf('finance_manager'), true);

  assert.equal(canExportRegistrationPdf('moderator'), false);
  assert.equal(canExportRegistrationPdf('registration_officer'), false);
  assert.equal(canExportRegistrationPdf('scanner_staff'), false);
  assert.equal(canExportRegistrationPdf(null), false);
  assert.equal(canExportRegistrationPdf(undefined), false);
  assert.equal(canExportRegistrationPdf(''), false);
});

test('Grouping parity: groupRegistrationsByBatch matches aggregateRegistrationAnalytics keys & counts', () => {
  const dataset = buildSampleDataset();
  const analytics = aggregateRegistrationAnalytics(dataset, '2026-12-21');
  const groups = groupRegistrationsByBatch(dataset);

  const analyticsMap = new Map(analytics.yearBreakdown.map((x) => [x.year, x.count]));
  const groupMap = new Map(groups.map((g) => [g.batchKey, g.count]));

  assert.deepEqual(groupMap, analyticsMap);
  assert.equal(groupMap.get('Current (10)'), 2);
  assert.equal(groupMap.get('Current (10 (Old Ten))'), 1);
  assert.equal(groupMap.get('2003'), 2);
  assert.equal(groupMap.get('Current (Enrolled)'), 1);
  assert.equal(groupMap.get('Other'), 1);

  const totalGrouped = groups.reduce((s, g) => s + g.count, 0);
  assert.equal(totalGrouped, dataset.length);
});

test('Batch isolation: filterRegistrationsByBatch never leaks students from other batches', () => {
  const dataset = buildSampleDataset();

  const current10 = filterRegistrationsByBatch(dataset, 'Current (10)');
  assert.equal(current10.length, 2);
  assert.ok(current10.every((r) => getRegistrationYearGroupKey(r) === 'Current (10)'));
  assert.deepEqual(
    current10.map((r) => r.id),
    ['PLSCF-2027-C001', 'PLSCF-2027-C002']
  );

  const oldTen = filterRegistrationsByBatch(dataset, 'Current (10 (Old Ten))');
  assert.equal(oldTen.length, 1);
  assert.equal(oldTen[0].id, 'PLSCF-2027-C003');

  const y2003 = filterRegistrationsByBatch(dataset, '2003');
  assert.equal(y2003.length, 2);
  assert.ok(y2003.every((r) => r.passingYear === '2003'));
});

test('Deduplication removes duplicate IDs while preserving unique students', () => {
  const base = makeReg({ id: 'DUP-1' });
  const other = makeReg({ id: 'DUP-2' });
  const deduped = deduplicateRegistrations([base, other, base, other]);
  assert.equal(deduped.length, 2);
  assert.deepEqual(
    deduped.map((r) => r.id),
    ['DUP-1', 'DUP-2']
  );
});

test('Serial formatting and filename sanitization handle edge cases cleanly', () => {
  assert.equal(formatDirectorySerial(1), '001');
  assert.equal(formatDirectorySerial(12), '012');
  assert.equal(formatDirectorySerial(123), '123');
  assert.equal(formatDirectorySerial(1050), '1050');

  assert.equal(sanitizeFilenameSegment('Current (10 (Old Ten))'), 'Current_10_Old_Ten');
  assert.equal(buildBatchPdfFilename('2003', '2026-12-21'), 'PLSCF_2027_Batch_2003_2026-12-21.pdf');
  assert.equal(
    buildBatchPdfFilename('Current (10)', '2026-12-21'),
    'PLSCF_2027_Batch_Current_10_2026-12-21.pdf'
  );
  assert.equal(
    buildCompletePdfFilename('2026-12-21'),
    'PLSCF_2027_Complete_Student_Directory_2026-12-21.pdf'
  );
});

test('Aspect-ratio fit preserves exact proportions for portrait, landscape, and square photos', () => {
  const boxW = 26;
  const boxH = 31;

  const portrait = fitImageContain(600, 900, boxW, boxH);
  assert.ok(Math.abs(portrait.drawW / portrait.drawH - 600 / 900) < 0.001);
  assert.ok(portrait.drawW <= boxW + 0.001 && portrait.drawH <= boxH + 0.001);

  const landscape = fitImageContain(1200, 600, boxW, boxH);
  assert.ok(Math.abs(landscape.drawW / landscape.drawH - 2) < 0.001);
  assert.ok(landscape.drawW <= boxW + 0.001 && landscape.drawH <= boxH + 0.001);

  const square = fitImageContain(500, 500, boxW, boxH);
  assert.ok(Math.abs(square.drawW - square.drawH) < 0.001);
});

test('Batch-wise PDF export generates valid PDF, preserves unmasked mobiles, and handles missing photos', async () => {
  const dataset = buildSampleDataset();
  const progressEvents: number[] = [];

  const result = await exportBatchRegistrationPdf('2003', {
    adminRole: 'super_admin',
    preloadedRecords: dataset,
    triggerDownload: false,
    onProgress: (p) => progressEvents.push(p.percent),
    photoLoader: async (rec) => (rec.id === 'PLSCF-2027-F001' ? SAMPLE_LOADED_IMAGE : null),
  });

  assert.equal(result.success, true);
  assert.equal(result.totalStudents, 2);
  assert.equal(result.totalBatches, 1);
  assert.equal(result.photosLoaded, 1);
  assert.equal(result.photosMissing, 1); // Student without photo still included!
  assert.equal(result.pagesCount, 1);
  assert.ok(result.pdfBlob && result.pdfBlob.size > 1000);
  assert.ok(progressEvents.length >= 2);

  const pdfBytes = new Uint8Array(await result.pdfBlob!.arrayBuffer());
  const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
  assert.equal(header, '%PDF-');

  // Inflate compressed PDF content streams and assert actual rendered text
  const rawBin = Buffer.from(pdfBytes);
  const inflatedTexts: string[] = [];
  let searchPos = 0;
  while (true) {
    const start = rawBin.indexOf(Buffer.from('stream\n'), searchPos);
    if (start === -1) break;
    const dataStart = start + 7;
    const end = rawBin.indexOf(Buffer.from('\nendstream'), dataStart);
    if (end === -1) break;
    searchPos = end + 10;
    try {
      inflatedTexts.push(zlib.inflateSync(rawBin.subarray(dataStart, end)).toString('latin1'));
    } catch {
      // Binary image stream (DCTDecode/JPEG), skip
    }
  }
  const combined = inflatedTexts.join('\n');
  assert.ok(combined.includes('01700112233'), 'Full unmasked mobile number must appear in PDF');
  assert.ok(combined.includes('01511223344'), 'Second student full mobile number must appear in PDF');
  assert.ok(combined.includes('sagar@example.com'), 'Email address must appear in PDF');
  assert.ok(combined.includes('Mujib Sarak'), 'Complete address must appear in PDF');
  assert.ok(combined.includes('PHOTO NOT'), 'Missing photo placeholder must render');
  assert.ok(!combined.includes('Arafat Hossain'), 'Students from other batches must NOT appear');
  assert.ok(combined.includes('Page 1 of 1'), 'Page number footer must appear');
});

test('Complete PDF export includes all batches, all students, summary page, and resets serials cleanly', async () => {
  const dataset = buildSampleDataset();
  const result = await exportCompleteRegistrationPdf({
    adminRole: 'admin',
    preloadedRecords: dataset,
    triggerDownload: false,
    photoLoader: async (rec) => (rec.photoUrl ? SAMPLE_LOADED_IMAGE : null),
  });

  assert.equal(result.success, true);
  assert.equal(result.totalStudents, dataset.length);
  assert.equal(result.totalBatches, 5);
  assert.ok(result.pagesCount >= 6); // 1 summary page + 1 page per batch section
  assert.equal(result.photosLoaded + result.photosMissing, dataset.length);
  assert.ok(result.pdfBlob && result.pdfBlob.size > 2000);

  const pdfBytes = new Uint8Array(await result.pdfBlob!.arrayBuffer());
  const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
  assert.equal(header, '%PDF-');

  // Inflate content streams to verify cover page, all sections, and serial reset
  const rawBin = Buffer.from(pdfBytes);
  const inflatedTexts: string[] = [];
  let searchPos = 0;
  while (true) {
    const start = rawBin.indexOf(Buffer.from('stream\n'), searchPos);
    if (start === -1) break;
    const dataStart = start + 7;
    const end = rawBin.indexOf(Buffer.from('\nendstream'), dataStart);
    if (end === -1) break;
    searchPos = end + 10;
    try {
      inflatedTexts.push(zlib.inflateSync(rawBin.subarray(dataStart, end)).toString('latin1'));
    } catch {
      // Binary image stream
    }
  }
  const combined = inflatedTexts.join('\n');
  assert.ok(combined.includes('PLSCF-2027 STUDENT REGISTRATION DIRECTORY'));
  assert.ok(combined.includes('SECTION 1:'));
  assert.ok(combined.includes('SECTION 5:'));
  const serial001Count = (combined.match(/#001/g) || []).length;
  assert.equal(serial001Count, 5, 'Serial numbering must reset to #001 in each of the 5 batch sections');
  assert.ok(combined.includes('Arafat Hossain'));
  assert.ok(combined.includes('Sagar Kumar Saha'));
  assert.ok(combined.includes('Legacy Attendee'));
});

test('PDF exports reject unauthorized roles and support AbortController cancellation', async () => {
  const dataset = buildSampleDataset();

  const deniedBatch = await exportBatchRegistrationPdf('2003', {
    adminRole: 'scanner_staff',
    preloadedRecords: dataset,
    triggerDownload: false,
  });
  assert.equal(deniedBatch.success, false);
  assert.match(deniedBatch.error || '', /access denied/i);

  const deniedComplete = await exportCompleteRegistrationPdf({
    adminRole: 'moderator',
    preloadedRecords: dataset,
    triggerDownload: false,
  });
  assert.equal(deniedComplete.success, false);
  assert.match(deniedComplete.error || '', /access denied/i);

  const controller = new AbortController();
  controller.abort();
  const cancelled = await exportCompleteRegistrationPdf({
    adminRole: 'super_admin',
    preloadedRecords: dataset,
    triggerDownload: false,
    signal: controller.signal,
  });
  assert.equal(cancelled.success, false);
  assert.equal(cancelled.cancelled, true);
});

test('Large export stress test (240 students across 8 batches) completes smoothly', async () => {
  const largeDataset: RegistrationRecord[] = [];
  const batches = ['2000', '2001', '2002', '2003', '2004', '2005', '2006', '2007'];
  let serial = 450;
  for (let b = 0; b < batches.length; b++) {
    for (let i = 0; i < 30; i++) {
      largeDataset.push(
        makeReg({
          id: `PLSCF-2027-L${b}-${i}`,
          fullName: `Student ${batches[b]} #${i + 1}`,
          passingYear: batches[b],
          batchName: `SSC ${batches[b]}`,
          mobileNumber: `017${String(b)}${String(i).padStart(7, '0')}`,
          cardSerialNumber: serial++,
        })
      );
    }
  }

  const result = await exportCompleteRegistrationPdf({
    adminRole: 'super_admin',
    preloadedRecords: largeDataset,
    triggerDownload: false,
    photoLoader: async (_rec) => SAMPLE_LOADED_IMAGE,
  });

  assert.equal(result.success, true);
  assert.equal(result.totalStudents, 240);
  assert.equal(result.totalBatches, 8);
  assert.equal(result.photosLoaded, 240);
  assert.equal(result.photosMissing, 0);
  assert.ok(result.pagesCount >= 41); // 1 cover + 8 batches * 5+ pages
  assert.ok(result.pdfBlob && result.pdfBlob.size > 10000);
});

test('Security & regression audit: no service-role keys exposed and CSV export preserved', () => {
  const serviceSrc = fs.readFileSync(
    path.resolve('src/services/registrationPdfExportService.ts'),
    'utf8'
  );
  const tabSrc = fs.readFileSync(
    path.resolve('src/components/admin/DailyAnalyticsTab.tsx'),
    'utf8'
  );

  assert.equal(/SERVICE_ROLE_KEY/i.test(serviceSrc), false);
  assert.equal(/SERVICE_ROLE_KEY/i.test(tabSrc), false);
  assert.equal(/createClient\(/i.test(serviceSrc), false);

  // Confirm existing CSV export remains unchanged in DailyAnalyticsTab
  assert.ok(tabSrc.includes('handleExportRegistrationCSV'));
  assert.ok(tabSrc.includes('Export Registration CSV'));
  assert.ok(tabSrc.includes('Export Registration PDF'));
  assert.ok(tabSrc.includes('Download PDF'));
  assert.ok(tabSrc.includes('handleExportPaymentCSV'));
});
