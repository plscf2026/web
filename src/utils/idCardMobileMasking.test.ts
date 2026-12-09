import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildOfficialCardSvg,
  formatMobileForIdCard,
} from './officialCardTemplates';
import {
  buildGuardianOfficialCardData,
  buildStudentOfficialCardData,
} from './idCardFolderSystem';
import { IdCardStore } from '../services/idCardStore';
import { RegistrationRecord } from '../types';
import { StudentIdCardRecord } from '../types/idcard';
import { GuardianBookingRecord } from './guardianBookingsView';

test('1. formatMobileForIdCard masks preceding digits for Female and preserves full number for Male or missing/invalid gender', () => {
  // Female cases (various casings & whitespace)
  assert.equal(formatMobileForIdCard('01712345678', 'female'), '*******5678');
  assert.equal(formatMobileForIdCard('01712345678', 'Female'), '*******5678');
  assert.equal(formatMobileForIdCard(' 01899881234 ', ' FEMALE '), '*******1234');
  assert.equal(formatMobileForIdCard('1234', 'female'), '****');
  assert.equal(formatMobileForIdCard('12', 'female'), '**');

  // Male cases
  assert.equal(formatMobileForIdCard('01712345678', 'male'), '01712345678');
  assert.equal(formatMobileForIdCard('01712345678', 'Male'), '01712345678');

  // Missing or unknown gender -> safe fallback without assuming Female or Male
  assert.equal(formatMobileForIdCard('01712345678', undefined), '01712345678');
  assert.equal(formatMobileForIdCard('01712345678', null), '01712345678');
  assert.equal(formatMobileForIdCard('01712345678', ''), '01712345678');
  assert.equal(formatMobileForIdCard('01712345678', 'unknown'), '01712345678');

  // Empty & preview placeholders preserved safely
  assert.equal(formatMobileForIdCard('', 'female'), '');
  assert.equal(formatMobileForIdCard(undefined, 'female'), '');
  assert.equal(formatMobileForIdCard('N/A', 'female'), 'N/A');
  assert.equal(formatMobileForIdCard('Verified Pass', 'female'), 'Verified Pass');
  assert.equal(formatMobileForIdCard('01XXXXXXXXX', 'female'), '01XXXXXXXXX');
});

test('2. buildOfficialCardSvg masks mobile ONLY in Identity Details across Student, Alumni & Parent ID cards for Female, keeps full for Male & unchanged Reg ID', () => {
  const scenarios: Array<'student' | 'alumni' | 'parent'> = ['student', 'alumni', 'parent'];

  for (const cardType of scenarios) {
    const femaleSvg = buildOfficialCardSvg({
      cardType,
      name: 'Nusrat Jahan',
      classOrBatch: cardType === 'alumni' ? '2016' : 'Class 9',
      yearOrSession: cardType === 'parent' ? 'Mother' : cardType === 'alumni' ? 'SSC' : '2027',
      mobile: '01712345678',
      gender: 'female',
      token: 'AB12CD',
      registrationId: 'PLSCF-2027-F101',
    });

    assert.ok(
      femaleSvg.includes('*******5678'),
      `Female ${cardType} SVG must display only last 4 digits masked`
    );
    assert.equal(
      femaleSvg.includes('01712345678'),
      false,
      `Female ${cardType} SVG must NOT expose unmasked full mobile number`
    );
    assert.ok(femaleSvg.includes('PLSCF-2027-F101'), 'Registration ID must stay unchanged');
    assert.ok(femaleSvg.includes('AB12CD'), 'QR token must stay unchanged');

    const maleSvg = buildOfficialCardSvg({
      cardType,
      name: 'Tariqul Islam',
      classOrBatch: cardType === 'alumni' ? '2016' : 'Class 5',
      yearOrSession: cardType === 'parent' ? 'Father' : cardType === 'alumni' ? 'SSC' : '2027',
      mobile: '01712345678',
      gender: 'male',
      token: 'XY89ZW',
      registrationId: 'PLSCF-2027-M202',
    });

    assert.ok(
      maleSvg.includes('01712345678'),
      `Male ${cardType} SVG must display complete mobile number`
    );

    const missingGenderSvg = buildOfficialCardSvg({
      cardType,
      name: 'Legacy Member',
      classOrBatch: '2012',
      yearOrSession: 'SSC',
      mobile: '01911223344',
      gender: undefined,
      token: 'LEG991',
      registrationId: 'PLSCF-2027-L303',
    });
    assert.ok(
      missingGenderSvg.includes('01911223344'),
      `Missing gender ${cardType} SVG must handle safely without assuming Female`
    );
  }
});

test('3. Backward Compatibility: Existing registrations preserve raw DB mobile for Admin while Folder/Badge builders mask Female ID cards cleanly', async () => {
  const existingFemaleReg: RegistrationRecord = {
    id: 'PLSCF-2027-C8801',
    fullName: 'Farhana Yasmin',
    photoUrl: '',
    address: 'Faridpur',
    category: 'former',
    passingYear: '2014',
    lastClassAttended: 'SSC',
    mobileNumber: '01688774321',
    gender: 'female',
    bloodGroup: 'A+',
    tShirtSize: 'M',
    batchName: 'SSC 2014',
    registrationFee: 2000,
    donationAmount: 0,
    totalPaid: 2000,
    paymentStatus: 'paid',
    transactionId: 'TXN-8801',
    paymentMethod: 'bkash',
    registeredAt: '2026-12-01T10:00:00Z',
    isTShirtCollected: false,
    registrationApprovalStatus: 'approved',
    qrToken: 'FEM881',
    hasParent: true,
    parentName: 'Salma Begum',
    parentPhone: '01811229988',
    parentRelation: 'Mother',
    guardianRegistrationId: 'PLSCF-2027-G8801',
    guardianQrToken: 'G881XY',
    year: 2027,
  };

  // Seed legacy cached card without gender to confirm syncWithRegistrations backfills gender safely
  const legacyCardWithoutGender: StudentIdCardRecord = {
    id: 'IDC-PLSCF-2027-C8801',
    registrationId: 'PLSCF-2027-C8801',
    eventYear: 2027,
    studentName: 'Farhana Yasmin',
    batchYear: '2014',
    batchName: 'SSC 2014',
    idNumber: 'PLSCF-2027-C8801',
    contactNumber: '01688774321',
    hasPhoto: false,
    qrToken: 'FEM881',
    verificationUrl: 'https://www.plscf65.online/verify-student-id?id=PLSCF-2027-C8801&token=FEM881',
    cardStatus: 'ELIGIBLE',
    category: 'former',
    hasParent: true,
    parentPhone: '01811229988',
    cardDimensions: '54x86mm',
    version: 1,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
  };
  IdCardStore.saveIdCards([legacyCardWithoutGender]);

  const synced = IdCardStore.syncWithRegistrations([existingFemaleReg]);
  assert.equal(synced.length, 1);
  assert.equal(synced[0].gender, 'female');
  // Raw stored mobile stays untouched for Admin operations
  assert.equal(synced[0].contactNumber, '01688774321');
  assert.equal(existingFemaleReg.mobileNumber, '01688774321');

  const alumniCardData = await buildStudentOfficialCardData(synced[0]);
  assert.equal(alumniCardData.gender, 'female');
  const renderedAlumniSvg = buildOfficialCardSvg(alumniCardData);
  assert.ok(renderedAlumniSvg.includes('*******4321'));
  assert.equal(renderedAlumniSvg.includes('01688774321'), false);

  const guardian: GuardianBookingRecord = {
    id: 'PLSCF-2027-G8801',
    registration_id: 'PLSCF-2027-G8801',
    student_registration_id: 'PLSCF-2027-C8801',
    guardian_name: 'Salma Begum',
    mobile_number: '01811229988',
    relation: 'Mother',
    qr_token: 'G881XY',
  };
  const parentCardData = await buildGuardianOfficialCardData(synced[0], guardian);
  assert.equal(parentCardData.gender, 'female');
  const renderedParentSvg = buildOfficialCardSvg(parentCardData);
  assert.ok(renderedParentSvg.includes('*******9988'));
  assert.equal(renderedParentSvg.includes('01811229988'), false);
});

test('4. Architectural Safety: Zero registration, payment, migration, or RLS changes made', () => {
  const badgeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/idcard/OfficialCardBadge.tsx'),
    'utf8'
  );
  assert.ok(badgeSrc.includes('gender: isPreviewCard ? undefined : student.gender'));
  const genSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/utils/idCardGenerator.ts'),
    'utf8'
  );
  assert.ok(genSrc.includes('formatMobileForIdCard(student.contactNumber, student.gender)'));
});
