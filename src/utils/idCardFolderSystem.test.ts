import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  buildGuardianOfficialCardData,
  buildIdCardFolderHierarchy,
  buildStudentOfficialCardData,
  exportBatchZip,
  exportCategoryZip,
  exportParticipantBundleZip,
  filterParticipantFolders,
  PdfRenderFn,
} from './idCardFolderSystem';
import { StudentIdCardRecord } from '../types/idcard';
import { GuardianBookingRecord } from './guardianBookingsView';
import { parseScannedInput } from './tokenGenerator';

function makeCard(overrides: Partial<StudentIdCardRecord> = {}): StudentIdCardRecord {
  return {
    id: 'IDC-PLSCF-2027-C1001',
    registrationId: 'PLSCF-2027-C1001',
    eventYear: 2027,
    studentName: 'Nadia Islam',
    batchYear: 'Class_8',
    batchName: 'Class 8',
    idNumber: 'PLSCF-2027-C1001',
    contactNumber: '01711111111',
    hasPhoto: true,
    photoUrl: 'https://example.com/s.jpg',
    qrToken: 'STU101',
    verificationUrl: 'https://www.plscf65.online/verify-student-id?id=PLSCF-2027-C1001&token=STU101',
    cardStatus: 'ELIGIBLE',
    category: 'current',
    cardDimensions: '54x86mm',
    version: 1,
    createdAt: '2026-11-28T00:00:00Z',
    updatedAt: '2026-11-28T00:00:00Z',
    ...overrides,
  };
}

function makeGuardian(overrides: Partial<GuardianBookingRecord> = {}): GuardianBookingRecord {
  return {
    id: 'PLSCF-2027-G1001',
    registration_id: 'PLSCF-2027-G1001',
    student_registration_id: 'PLSCF-2027-C1001',
    event_id: 'PLSCF-2027',
    year: 2027,
    guardian_name: 'Kamrul Islam',
    mobile_number: '01911111111',
    guardian_phone: '01911111111',
    relation: 'Father',
    guardian_relation: 'Father',
    qr_token: 'GRD101',
    payment_status: 'paid',
    registration_approval_status: 'approved',
    ...overrides,
  };
}

const mockPdfRender: PdfRenderFn = async (data) => {
  const bytes = new TextEncoder().encode(`PDF:${data.cardType}:${data.registrationId}:${data.token}`);
  return {
    pdfBlob: new Blob([bytes], { type: 'application/pdf' }),
    pdfDataUri: 'data:application/pdf;base64,MOCK',
    fileSizeBytes: bytes.byteLength,
  };
};

test('1. Mutually exclusive category segregation & FK-only guardian mapping', () => {
  const studentOnly = makeCard({
    id: 'IDC-S1',
    registrationId: 'PLSCF-2027-C1001',
    idNumber: 'PLSCF-2027-C1001',
    studentName: 'Student Solo',
    category: 'current',
    batchYear: 'Class_8',
    batchName: 'Class 8',
  });
  const alumniOnly = makeCard({
    id: 'IDC-A1',
    registrationId: 'PLSCF-2027-F2001',
    idNumber: 'PLSCF-2027-F2001',
    studentName: 'Alumni Solo',
    category: 'former',
    batchYear: '2018',
    batchName: 'SSC 2018',
    qrToken: 'ALM201',
  });
  const alumniWithGuardians = makeCard({
    id: 'IDC-A2',
    registrationId: 'PLSCF-2027-F2002',
    idNumber: 'PLSCF-2027-F2002',
    studentName: 'Alumni With Parents',
    category: 'former',
    batchYear: '2020',
    batchName: 'SSC 2020',
    qrToken: 'ALM202',
    cardStatus: 'GENERATED',
  });

  const g1 = makeGuardian({
    id: 'PLSCF-2027-G5001',
    registration_id: 'PLSCF-2027-G5001',
    student_registration_id: 'PLSCF-2027-F2002',
    guardian_name: 'Father A2',
    qr_token: 'GTOK01',
  });
  const g2 = makeGuardian({
    id: 'PLSCF-2027-G5002',
    registration_id: 'PLSCF-2027-G5002',
    student_registration_id: 'PLSCF-2027-F2002',
    guardian_name: 'Mother A2',
    relation: 'Mother',
    qr_token: 'GTOK02',
  });
  // Unpaid guardian or partial-ID mismatch must NOT attach
  const unpaidG = makeGuardian({
    id: 'PLSCF-2027-G5003',
    student_registration_id: 'PLSCF-2027-C1001',
    payment_status: 'pending',
  });
  const partialFkG = makeGuardian({
    id: 'PLSCF-2027-G5004',
    student_registration_id: 'PLSCF-2027-F200', // partial ID, must not match F2001 or F2002
  });

  const { categories, allParticipants, metrics } = buildIdCardFolderHierarchy(
    [studentOnly, alumniOnly, alumniWithGuardians, alumniWithGuardians], // includes duplicate student card
    [g1, g2, g1, unpaidG, partialFkG]
  );

  // Zero duplicates
  assert.equal(allParticipants.length, 3);
  assert.equal(metrics.totalParticipants, 3);
  assert.equal(metrics.totalCards, 5); // 3 student/alumni + 2 confirmed guardians
  assert.equal(metrics.generatedCards, 3); // alumniWithGuardians (1 + 2 guardians)
  assert.equal(metrics.pendingCards, 2);

  const catMap = Object.fromEntries(categories.map((c) => [c.key, c]));
  assert.equal(catMap.student_only.totalParticipants, 1);
  assert.equal(catMap.alumni_only.totalParticipants, 1);
  assert.equal(catMap.with_guardian.totalParticipants, 1);
  assert.equal(catMap.with_guardian.batches[0].participants[0].guardians.length, 2);
});

test('2. Search by name, Member ID, or Guardian Token ID + QR compatibility', async () => {
  const card = makeCard({
    registrationId: 'PLSCF-2027-F6333',
    idNumber: 'PLSCF-2027-F6333',
    studentName: 'Tania Akter',
    category: 'former',
    batchYear: '2026',
    batchName: 'SSC 2026',
    qrToken: 'JODAEL',
  });
  const guardian = makeGuardian({
    id: 'PLSCF-2027-G9121',
    registration_id: 'PLSCF-2027-G9121',
    student_registration_id: 'PLSCF-2027-F6333',
    guardian_name: 'Md. Karim',
    qr_token: 'D6A69S',
  });

  const { allParticipants } = buildIdCardFolderHierarchy([card], [guardian]);
  assert.equal(filterParticipantFolders(allParticipants, 'D6A69S').length, 1);
  assert.equal(filterParticipantFolders(allParticipants, 'PLSCF-2027-G9121').length, 1);
  assert.equal(filterParticipantFolders(allParticipants, 'Tania').length, 1);
  assert.equal(filterParticipantFolders(allParticipants, 'NOT_FOUND').length, 0);

  const sData = await buildStudentOfficialCardData(card);
  const gData = await buildGuardianOfficialCardData(card, guardian);
  assert.equal(sData.registrationId, 'PLSCF-2027-F6333');
  assert.equal(sData.token, 'JODAEL');
  assert.equal(sData.classOrBatch, '2026');
  assert.equal(sData.yearOrSession, 'N/A');

  const alumniWithLastClass = makeCard({
    registrationId: 'PLSCF-2027-F6334',
    idNumber: 'PLSCF-2027-F6334',
    studentName: 'Kamal Uddin',
    category: 'former',
    passingYear: '2003',
    lastClassAttended: 'Class 10',
    batchYear: '2003',
    batchName: 'SSC 2003',
    qrToken: 'KML003',
  });
  const alumniData = await buildStudentOfficialCardData(alumniWithLastClass);
  assert.equal(alumniData.classOrBatch, '2003');
  assert.equal(alumniData.yearOrSession, 'Class 10');
  assert.equal(gData.registrationId, 'PLSCF-2027-G9121');
  assert.equal(gData.token, 'D6A69S');
  assert.ok(gData.qrDataUrl?.startsWith('data:image/png;base64,'));

  // Verify generated Guardian QR URL parses exclusively to Guardian ID
  const parsedGuard = parseScannedInput(
    `https://www.plscf65.online/verify-parent-pass?id=${gData.registrationId}&studentId=${sData.registrationId}&token=${gData.token}`
  );
  assert.equal(parsedGuard.isGuardianPass, true);
  assert.equal(parsedGuard.id, 'PLSCF-2027-G9121');
  assert.equal(parsedGuard.token, 'D6A69S');
});

test('3. Participant Bundle ZIP, Batch ZIP, and Category ZIP preserve folder hierarchy and report failures', async () => {
  const c1 = makeCard({
    registrationId: 'PLSCF-2027-F3001',
    idNumber: 'PLSCF-2027-F3001',
    studentName: 'Farhana Yasmin',
    category: 'former',
    batchYear: '2019',
    batchName: 'SSC 2019',
    qrToken: 'TOK301',
  });
  const g1 = makeGuardian({
    id: 'PLSCF-2027-G3001',
    registration_id: 'PLSCF-2027-G3001',
    student_registration_id: 'PLSCF-2027-F3001',
    guardian_name: 'Guardian One',
    qr_token: 'GTOK31',
  });

  const { categories, allParticipants } = buildIdCardFolderHierarchy([c1], [g1]);
  const participant = allParticipants[0];

  // Participant bundle ZIP
  const bundleRes = await exportParticipantBundleZip(participant, mockPdfRender);
  assert.equal(bundleRes.exportedCount, 2);
  assert.equal(bundleRes.failedCards.length, 0);
  const bundleZip = await JSZip.loadAsync(await bundleRes.blob.arrayBuffer());
  const bundleFiles = Object.keys(bundleZip.files).filter((f) => !bundleZip.files[f].dir);
  assert.ok(bundleFiles.some((f) => f.includes('Farhana_Yasmin_PLSCF-2027-F3001/Alumni_PLSCF-2027-F3001.pdf')));
  assert.ok(bundleFiles.some((f) => f.includes('Farhana_Yasmin_PLSCF-2027-F3001/Guardian_PLSCF-2027-G3001.pdf')));

  // Batch ZIP (skip A4 jsPDF canvas in Node test)
  const withGuardCat = categories.find((c) => c.key === 'with_guardian')!;
  const batchRes = await exportBatchZip(withGuardCat.batches[0], undefined, mockPdfRender, false);
  const batchZip = await JSZip.loadAsync(await batchRes.blob.arrayBuffer());
  const batchFiles = Object.keys(batchZip.files).filter((f) => !batchZip.files[f].dir);
  assert.ok(batchFiles.some((f) => f.startsWith('Batch_2019/Farhana_Yasmin_PLSCF-2027-F3001/')));

  // Category ZIP
  const catRes = await exportCategoryZip(withGuardCat, undefined, mockPdfRender);
  const catZip = await JSZip.loadAsync(await catRes.blob.arrayBuffer());
  const catFiles = Object.keys(catZip.files).filter((f) => !catZip.files[f].dir);
  assert.ok(catFiles.some((f) => f.includes('Student_Alumni_Guardian/Batch_2019/Farhana_Yasmin_PLSCF-2027-F3001/')));

  // Explicit failure handling when a guardian card fails to render
  const partialFailRender: PdfRenderFn = async (data) => {
    if (data.cardType === 'parent') throw new Error('Simulated render failure');
    return mockPdfRender(data);
  };
  const partialRes = await exportParticipantBundleZip(participant, partialFailRender);
  assert.equal(partialRes.exportedCount, 1);
  assert.equal(partialRes.failedCards.length, 1);
  assert.ok(partialRes.failedCards[0].includes('PLSCF-2027-G3001'));
});
