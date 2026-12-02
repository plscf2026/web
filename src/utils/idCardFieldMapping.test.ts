import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildOfficialCardSvg, resolveCardType } from './officialCardTemplates';
import { IdCardStore } from '../services/idCardStore';
import { fromRegistrationDbRow } from '../services/supabase';
import { RegistrationRecord } from '../types';

test('1. Alumni ID Card SVG template has Batch and Last Class Attended labels (not Passing Year)', () => {
  const svg = buildOfficialCardSvg({
    cardType: 'alumni',
    name: 'Rahim Uddin',
    classOrBatch: '2012',
    yearOrSession: 'Class 10',
    mobile: '01711000000',
    token: 'ALM123',
    registrationId: 'PLSCF-2027-F1001',
    uniqueId: 'alumni_test_1',
  });

  assert.ok(svg.includes('>Batch</text>'), 'Alumni card must keep Batch label');
  assert.ok(svg.includes('>Last Class Attended</text>'), 'Alumni card must show Last Class Attended label');
  assert.ok(!svg.includes('>Passing Year</text>'), 'Alumni card must not show Passing Year label');
  assert.ok(svg.includes('>2012</text>'), 'Batch value must show Graduation / Last Attended Year');
  assert.ok(svg.includes('>Class 10</text>'), 'Last Class Attended value must show saved lastClassAttended');
});

test('2. Alumni ID Card mapping uses passingYear for Batch (not old batchName) and lastClassAttended', () => {
  const alumniReg: RegistrationRecord = {
    id: 'PLSCF-2027-F2001',
    fullName: 'Karim Ahmed',
    photoUrl: 'https://example.com/photo.jpg',
    mobileNumber: '01711111111',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2005',
    lastClassAttended: 'Class 9',
    batchName: 'SSC 2005 (Old)',
    tShirtSize: 'L',
    registrationFee: 1500,
    donationAmount: 0,
    totalPaid: 1500,
    paymentStatus: 'paid',
    transactionId: 'TRX123',
    paymentMethod: 'bkash',
    registeredAt: '2026-05-01T00:00:00Z',
    qrToken: 'KRM005',
    isTShirtCollected: false,
    year: 2027,
  };

  const card = IdCardStore.getOrBuildCardForRegistration(alumniReg);
  assert.equal(resolveCardType(card), 'alumni');
  assert.equal(card.passingYear, '2005');
  assert.equal(card.lastClassAttended, 'Class 9');

  // Verify OfficialCardBadge maps alumni fields to passingYear & lastClassAttended (not batchName)
  const badgeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/idcard/OfficialCardBadge.tsx'),
    'utf8'
  );
  assert.match(badgeSrc, /resolvedAlumniBatch/);
  assert.match(badgeSrc, /student\.lastClassAttended/);
});

test('3. Current Student ID Card separates Class and Year without brackets or duplication', () => {
  const studentReg: RegistrationRecord = {
    id: 'PLSCF-2027-C3001',
    fullName: 'Nusrat Jahan',
    photoUrl: 'https://example.com/student.jpg',
    mobileNumber: '01811111111',
    address: 'Faridpur',
    category: 'current',
    studentId: 'PLSC-2026-001',
    currentClass: '10',
    passingYear: '2026',
    batchName: '10 (2027)', // Legacy/combined batchName that previously leaked "(2027)"
    tShirtSize: 'M',
    registrationFee: 1000,
    donationAmount: 0,
    totalPaid: 1000,
    paymentStatus: 'paid',
    transactionId: 'TRX456',
    paymentMethod: 'bkash',
    registeredAt: '2026-05-01T00:00:00Z',
    qrToken: 'NSR010',
    isTShirtCollected: false,
    year: 2027,
  };

  const card = IdCardStore.getOrBuildCardForRegistration(studentReg);
  assert.equal(resolveCardType(card), 'student');
  assert.equal(card.currentClass, '10');
  assert.equal(card.academicYear, '2026');

  // Also test fallback when currentClass is missing and batchName had "(2026)"
  const legacyStudentReg: RegistrationRecord = {
    ...studentReg,
    id: 'PLSCF-2027-C3002',
    studentId: undefined,
    currentClass: undefined,
    batchName: '9 (2026)',
  };
  const legacyCard = IdCardStore.getOrBuildCardForRegistration(legacyStudentReg);
  assert.equal(legacyCard.currentClass, '9');
  assert.equal(legacyCard.academicYear, '2026');

  const svg = buildOfficialCardSvg({
    cardType: 'student',
    name: card.studentName,
    classOrBatch: card.currentClass,
    yearOrSession: card.academicYear,
    mobile: card.contactNumber,
    token: card.qrToken,
    registrationId: card.idNumber,
    uniqueId: 'student_test_1',
  });

  assert.ok(svg.includes('>Class</text>'));
  assert.ok(svg.includes('>Year</text>'));
  assert.ok(svg.includes('>10</text>'), 'Class must be 10 without year');
  assert.ok(svg.includes('>2026</text>'), 'Year must be 2026 from academicYear');
  assert.ok(!svg.includes('10 (2027)'), 'Class must not include year in brackets');
});

test('4. Guardian ID Card has GUARDIAN title, Student Name label, and Relation with Student label', () => {
  const svg = buildOfficialCardSvg({
    cardType: 'parent',
    name: 'Abdul Karim',
    classOrBatch: 'Tanvir Karim',
    yearOrSession: 'Father',
    mobile: '01911111111',
    token: 'GRD001',
    registrationId: 'PLSCF-2027-G1001',
    uniqueId: 'guardian_test_1',
  });

  assert.ok(svg.includes('>GUARDIAN</text>'), 'Card title must be GUARDIAN');
  assert.ok(!svg.includes('>PARENTS</text>'), 'Old PARENTS title must be replaced');
  assert.ok(svg.includes('>Student Name</text>'), 'Label must be Student Name');
  assert.ok(svg.includes('>Relation with Student</text>'), 'Label must be Relation with Student');
  assert.ok(!svg.includes('>Class</text>'), 'Old Class label must be replaced');
  assert.ok(!svg.includes('>Session</text>'), 'Old Session label must be replaced');
  assert.ok(svg.includes('>Tanvir Karim</text>'), 'Student Name value must show linked student name');
  assert.ok(svg.includes('>Father</text>'), 'Relation with Student value must show saved relationship');
});

test('5. Guardian ID Card resolves linkedStudentName from both student registration and direct guardian lookup', () => {
  const guardianLookupRow = fromRegistrationDbRow({
    id: 'PLSCF-2027-G5001',
    participant_type: 'guardian',
    student_registration_id: 'PLSCF-2027-C5001',
    linked_student_name: 'Ayaan Rahman',
    full_name: 'Salma Begum',
    category: 'current',
    current_class: 'Class 4',
    batch_name: 'Class 4',
    parent_name: 'Salma Begum',
    parent_relation: 'Mother',
    parent_phone: '01755555555',
    qr_token: 'SLM501',
    payment_status: 'paid',
    year: 2027,
  });

  assert.equal(guardianLookupRow.linkedStudentName, 'Ayaan Rahman');

  const card = IdCardStore.getOrBuildCardForRegistration(guardianLookupRow);
  assert.equal(card.parentName, 'Salma Begum');
  assert.equal(card.linkedStudentName, 'Ayaan Rahman');
  assert.equal(card.parentRelation, 'Mother');
});

test('6. Alumni ID Card uses uniform typography across all 5 info fields and removes blur filter on building name', () => {
  const alumniSvg = buildOfficialCardSvg({
    cardType: 'alumni',
    name: 'Md. Tariqul Islam',
    classOrBatch: '2003',
    yearOrSession: 'Class 10',
    mobile: '01712345678',
    token: 'KRM005',
    registrationId: 'PLSCF-2027-F64129',
    uniqueId: 'alumni_typo_1',
  });

  // Uniform font-size="22" on wrapper & all 5 value fields; no legacy mixed sizes
  assert.ok(alumniSvg.includes('font-family="Arial, \'Kohinoor Bangla\', \'Noto Sans Bengali\', sans-serif" font-size="22"'));
  assert.ok(alumniSvg.includes('<text x="104" y="905">Last Class Attended</text>'));
  assert.ok(!alumniSvg.includes('font-size="21">Last Class Attended'));
  assert.ok(alumniSvg.includes('<text id="student-class_alumni_typo_1" x="345" y="861" font-size="22">2003</text>'));
  assert.ok(alumniSvg.includes('<text id="year_alumni_typo_1" x="345" y="905" font-size="22">Class 10</text>'));
  assert.ok(alumniSvg.includes('<text id="mobile-number_alumni_typo_1" x="345" y="949" font-size="22">01712345678</text>'));
  assert.ok(alumniSvg.includes('<text id="token-number_alumni_typo_1" x="345" y="993" font-size="22">KRM005</text>'));
  assert.ok(alumniSvg.includes('<text id="registration-id_alumni_typo_1" x="345" y="1037" font-size="22">PLSCF-2027-F64129</text>'));

  // School name on building has no Gaussian blur filter
  const buildingGroupMatch = alumniSvg.match(/<g id="building-school-name"[^>]*>/);
  assert.ok(buildingGroupMatch, 'building-school-name group must exist');
  assert.ok(!buildingGroupMatch[0].includes('building-lettering-softness'), 'building-school-name must not apply Gaussian blur');

  // Current Student & Guardian cards remain untouched
  const studentSvg = buildOfficialCardSvg({
    cardType: 'student',
    name: 'Nusrat Jahan',
    classOrBatch: '10',
    yearOrSession: '2026',
    mobile: '01811111111',
    token: 'NSR010',
    registrationId: 'PLSCF-2027-C3001',
    uniqueId: 'student_untouched_1',
  });
  assert.ok(studentSvg.includes('font-size="23.49">01811111111</text>'));
  assert.ok(studentSvg.includes('font-size="19.62">NSR010</text>'));
});

test('7. Current Student & Guardian ID Cards remove Gaussian blur filter on building school name and export at 1800x2700', () => {
  for (const cardType of ['student', 'parent'] as const) {
    const svg = buildOfficialCardSvg({
      cardType,
      name: cardType === 'parent' ? 'Salma Begum' : 'Nusrat Jahan',
      classOrBatch: cardType === 'parent' ? 'Nusrat Jahan' : '10',
      yearOrSession: cardType === 'parent' ? 'Mother' : '2026',
      mobile: '01811111111',
      token: cardType === 'parent' ? 'P-010' : 'NSR010',
      registrationId: cardType === 'parent' ? 'PLSCF-2027-G10' : 'PLSCF-2027-C3001',
      uniqueId: `sharp_building_${cardType}`,
    });

    const buildingGroupMatch = svg.match(/<g id="building-school-name"[^>]*>/);
    assert.ok(buildingGroupMatch, `${cardType} building-school-name group must exist`);
    assert.ok(
      !buildingGroupMatch[0].includes('building-lettering-softness'),
      `${cardType} building-school-name must not apply Gaussian blur`
    );
    assert.ok(
      buildingGroupMatch[0].includes('fill="#1d2b33"') && buildingGroupMatch[0].includes('opacity=".98"'),
      `${cardType} building-school-name must use sharp dark fill and opacity .98`
    );
  }

  const tplSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/utils/officialCardTemplates.ts'),
    'utf8'
  );
  assert.match(tplSrc, /rasterizeSvgToCanvas\(svgString,\s*1800,\s*2700\)/);
});

test('8. QR verification, Edge Function, and App deep-link recovery preserve lastClassAttended for Alumni ID Cards', () => {
  const supabaseSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/services/supabase.ts'),
    'utf8'
  );
  assert.match(
    supabaseSrc,
    /lastClassAttended:\s*s\.lastClassAttended\s*\|\|\s*s\.last_class_attended\s*\|\|\s*undefined/
  );

  const appSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/App.tsx'),
    'utf8'
  );
  assert.match(
    appSrc,
    /!\(local\.category === 'former' && !local\.lastClassAttended\?\.trim\(\)\)/
  );

  const verifyEdgeSrc = fs.readFileSync(
    path.join(process.cwd(), 'supabase/functions/verify-student-id/index.ts'),
    'utf8'
  );
  assert.match(verifyEdgeSrc, /last_class_attended/);
  assert.match(verifyEdgeSrc, /lastClassAttended:\s*registration\.last_class_attended\s*\|\|\s*null/);

  const migrationSrc = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20270507000000_include_last_class_in_verify_qr.sql'),
    'utf8'
  );
  assert.match(migrationSrc, /'lastClassAttended',\s*v_student\.last_class_attended/);
});
