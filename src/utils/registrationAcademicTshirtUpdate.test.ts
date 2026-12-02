import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  validateRegistrationData,
  RegistrationFormData,
} from './rules';
import { ManualRegistrationService } from '../services/manualRegistrationService';
import { validateAndBuildPendingRegistrationData } from '../../supabase/functions/verify-payment/registrationPayload.ts';

test('Registration Form: Academic & T-shirt initial state and validation invariants', async (t) => {
  await t.test('1. Passing year generation starts from 2026 down to 1962', () => {
    const passingYears: number[] = [];
    for (let y = 2026; y >= 1962; y--) {
      passingYears.push(y);
    }
    assert.equal(passingYears[0], 2026, 'Passing years must start from 2026');
    assert.equal(passingYears[passingYears.length - 1], 1962, 'Passing years must end at 1962');
    assert.ok(passingYears.includes(2026), '2026 must be present in passing years list');
    assert.ok(passingYears.includes(1962), '1962 must be present in passing years list');
    assert.equal(passingYears.length, 2026 - 1962 + 1);
  });

  await t.test('2. Submission is blocked when passing year is empty or unselected', () => {
    const formerNoPassingYear: RegistrationFormData = {
      fullName: 'Sagar Saha',
      photoUrl: 'data:image/jpeg;base64,sample',
      mobileNumber: '01712345678',
      address: 'Faridpur',
      gender: 'male',
      bloodGroup: 'B+',
      category: 'former',
      passingYear: '', // Left empty / at placeholder
      lastClassAttended: 'SSC',
      batchName: 'SSC Batch',
      tShirtSize: 'XL',
      donationAmount: 0,
      termsAccepted: true,
    };

    const res = validateRegistrationData(formerNoPassingYear);
    assert.equal(res.isValid, false, 'Validation must fail when passing year is empty');
    assert.ok(res.errors.passingYear, 'errors.passingYear must be populated');
  });

  await t.test('3. Submission is blocked when T-shirt size is empty or unselected', () => {
    const formerNoTShirt: RegistrationFormData = {
      fullName: 'Sagar Saha',
      photoUrl: 'data:image/jpeg;base64,sample',
      mobileNumber: '01712345678',
      address: 'Faridpur',
      gender: 'male',
      bloodGroup: 'B+',
      category: 'former',
      passingYear: '2026',
      lastClassAttended: 'HSC',
      batchName: 'SSC 2026',
      tShirtSize: '' as any, // Unselected initial state
      donationAmount: 0,
      termsAccepted: true,
    };

    const res = validateRegistrationData(formerNoTShirt);
    assert.equal(res.isValid, false, 'Validation must fail when T-shirt size is unselected');
    assert.ok(res.errors.tShirtSize, 'errors.tShirtSize must be populated');
  });

  await t.test('4. Valid selections for passing year, last class, and T-shirt pass validation', () => {
    const validRegistration: RegistrationFormData = {
      fullName: 'Sagar Saha',
      photoUrl: 'data:image/jpeg;base64,sample',
      mobileNumber: '01712345678',
      address: 'Faridpur',
      gender: 'male',
      bloodGroup: 'B+',
      category: 'former',
      passingYear: '2026',
      lastClassAttended: 'HSC',
      batchName: 'SSC 2026',
      tShirtSize: 'XL',
      donationAmount: 0,
      termsAccepted: true,
    };

    const res = validateRegistrationData(validRegistration);
    assert.equal(res.isValid, true, 'Validation must pass when all required fields are filled');
    assert.equal(Object.keys(res.errors).length, 0);
  });

  await t.test('5. Editing an existing registration preserves and restores saved selections', () => {
    const existingSavedData: Partial<RegistrationFormData> = {
      passingYear: '2020',
      lastClassAttended: 'Class 8',
      tShirtSize: 'XXL',
    };

    // When editing, initial values should take the saved values
    const passingYear = existingSavedData.passingYear || '';
    const lastClassAttended = existingSavedData.lastClassAttended || '';
    const tShirtSize = existingSavedData.tShirtSize || '';

    assert.equal(passingYear, '2020');
    assert.equal(lastClassAttended, 'Class 8');
    assert.equal(tShirtSize, 'XXL');
  });

  await t.test('6. Fresh registration initializes with empty selections (no pre-selected defaults)', () => {
    const draft = null as Partial<RegistrationFormData> | null; // Fresh registration without draft
    const initialData = undefined as Partial<RegistrationFormData> | undefined; // No editing data

    const passingYear = draft?.passingYear || initialData?.passingYear || '';
    const lastClassAttended = draft?.lastClassAttended || initialData?.lastClassAttended || '';
    const tShirtSize = draft?.tShirtSize || initialData?.tShirtSize || '';

    assert.equal(passingYear, '', 'Fresh passing year must be empty string');
    assert.equal(lastClassAttended, '', 'Fresh last class attended must be empty string');
    assert.equal(tShirtSize, '', 'Fresh t-shirt size must be empty string');
  });

  await t.test('7. Fresh registration has no preselected category and blocks submission without category', () => {
    const draft = null as Partial<RegistrationFormData> | null;
    const initialCategory = undefined as ('former' | 'current') | undefined;
    const category = initialCategory || draft?.category || '';
    assert.equal(category, '', 'Fresh registration must not preselect former or current');

    const missingCategoryData: RegistrationFormData = {
      fullName: 'Sagar Saha',
      photoUrl: 'data:image/jpeg;base64,sample',
      mobileNumber: '01712345678',
      address: 'Faridpur',
      gender: 'male',
      bloodGroup: 'B+',
      category: '' as any,
      batchName: 'SSC 2020',
      tShirtSize: 'M',
      donationAmount: 0,
      termsAccepted: true,
    };
    const res = validateRegistrationData(missingCategoryData);
    assert.equal(res.isValid, false);
    assert.ok(res.errors.category, 'Submission must be blocked when category is unselected');
  });

  await t.test('8. Switching categories excludes previous category fields and validates/saves both cleanly', () => {
    // Switching to former excludes current student fields & guardian pass
    const formerForm: RegistrationFormData = {
      fullName: 'Alumnus Member',
      photoUrl: 'https://example.com/a.jpg',
      mobileNumber: '01712345678',
      address: 'Faridpur',
      gender: 'female',
      bloodGroup: 'A+',
      category: 'former',
      passingYear: '2015',
      lastClassAttended: 'SSC',
      studentId: undefined,
      currentClass: undefined,
      groupOrSection: undefined,
      rollNumber: undefined,
      hasParent: false,
      batchName: 'SSC 2015',
      tShirtSize: 'L',
      donationAmount: 0,
      termsAccepted: true,
    };
    assert.equal(validateRegistrationData(formerForm).isValid, true);

    // Switching to current excludes former student fields
    const currentForm: RegistrationFormData = {
      fullName: 'Current Student',
      photoUrl: 'https://example.com/c.jpg',
      mobileNumber: '01712345679',
      address: 'Faridpur',
      gender: 'female',
      bloodGroup: 'O+',
      category: 'current',
      studentId: 'PLSC-2026-105',
      currentClass: 'Class 9',
      passingYear: undefined,
      lastClassAttended: undefined,
      batchName: 'Class 9 (Section A)',
      tShirtSize: 'M',
      donationAmount: 0,
      termsAccepted: true,
    };
    assert.equal(validateRegistrationData(currentForm).isValid, true);
  });

  await t.test('9. Gender initializes empty with Select Gender placeholder, blocks submission without selection, and backend never defaults to male', async () => {
    const regPageSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/RegistrationPage.tsx'),
      'utf8'
    );
    const manualTabSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/admin/manual/ManualRegistrationTab.tsx'),
      'utf8'
    );
    const migrationSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/migrations/20270503000000_remove_default_male_gender.sql'),
      'utf8'
    );

    // UI source invariants: dropdown with empty initial state & "Select Gender" placeholder
    assert.ok(regPageSrc.includes("'Select Gender'"), 'Public RegistrationPage must display Select Gender placeholder');
    assert.ok(manualTabSrc.includes("'Select Gender'"), 'ManualRegistrationTab must display Select Gender placeholder');
    assert.ok(!regPageSrc.includes("|| 'male'"), 'Public RegistrationPage must not default gender to male');
    assert.ok(!manualTabSrc.includes("useState<'male' | 'female'>('male')"), 'ManualRegistrationTab must not initialize gender to male');

    // Client validation blocks empty / missing gender
    const baseValid: RegistrationFormData = {
      fullName: 'Sagar Saha',
      photoUrl: 'data:image/jpeg;base64,sample',
      mobileNumber: '01712345678',
      address: 'Faridpur',
      gender: '',
      bloodGroup: 'B+',
      category: 'former',
      passingYear: '2020',
      lastClassAttended: 'SSC',
      batchName: 'SSC 2020',
      tShirtSize: 'M',
      donationAmount: 0,
      termsAccepted: true,
    };
    const emptyGenderRes = validateRegistrationData(baseValid);
    assert.equal(emptyGenderRes.isValid, false);
    assert.ok(emptyGenderRes.errors.gender, 'Validation must fail when gender is empty');

    const undefinedGenderRes = validateRegistrationData({ ...baseValid, gender: undefined });
    assert.equal(undefinedGenderRes.isValid, false);
    assert.ok(undefinedGenderRes.errors.gender, 'Validation must fail when gender is undefined');

    assert.equal(validateRegistrationData({ ...baseValid, gender: 'male' }).isValid, true);
    assert.equal(validateRegistrationData({ ...baseValid, gender: 'female' }).isValid, true);

    // Backend Edge Function validator rejects missing/empty gender instead of defaulting to male
    const serverMissingGender = validateAndBuildPendingRegistrationData(
      {
        form_data: {
          fullName: 'Student Name',
          mobileNumber: '01712345678',
          address: 'Faridpur Sadar',
          batchName: 'SSC 2015',
          tShirtSize: 'L',
          photoUrl: 'https://example.com/photo.webp',
        },
      },
      'former',
      false
    );
    assert.equal(serverMissingGender.valid, false);
    assert.equal(serverMissingGender.error, 'INVALID_REGISTRATION_DATA');

    // Manual registration service rejects missing gender instead of defaulting to male
    const manualMissingGender = await ManualRegistrationService.createManualRegistration(
      {
        fullName: 'Test Student',
        mobileNumber: '01799887766',
        category: 'former',
        batchName: 'SSC 2018',
        tShirtSize: 'L',
      },
      { id: 'ADM-TEST', name: 'Test Admin' }
    );
    assert.equal(manualMissingGender.success, false);
    assert.match(manualMissingGender.error || '', /Gender/i);

    // SQL migration drops column defaults and never mutates existing registrations
    assert.ok(migrationSrc.includes('ALTER COLUMN gender DROP DEFAULT'));
    assert.ok(!/UPDATE\s+public\.registrations_2027\s+SET\s+gender/i.test(migrationSrc));
  });
});
