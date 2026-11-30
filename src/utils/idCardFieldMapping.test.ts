import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildOfficialCardSvg, resolveCardType } from './officialCardTemplates';
import { IdCardStore } from '../services/idCardStore';
import { StudentIdService } from '../services/studentIdStore';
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
  StudentIdService.addStudentId({
    studentId: 'PLSC-2026-001',
    studentName: 'Nusrat Jahan',
    className: '10',
    academicYear: '2026',
  });

  const studentReg: RegistrationRecord = {
    id: 'PLSCF-2027-C3001',
    fullName: 'Nusrat Jahan',
    photoUrl: 'https://example.com/student.jpg',
    mobileNumber: '01811111111',
    address: 'Faridpur',
    category: 'current',
    studentId: 'PLSC-2026-001',
    currentClass: '10',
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
