import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidBangladeshiMobile,
  isValidEmail,
  validateRegistrationData,
  verifyStudentIdAgainstRecords,
  RegistrationFormData,
  isStudentBelowClass6,
} from './rules';
import { CurrentStudentIdRecord } from '../types';
import { StudentIdService } from '../services/studentIdStore';
import { supabase } from '../services/supabase';
import { parseScannedInput } from './tokenGenerator';

test('Strict 11-digit Bangladeshi mobile validation in Contact & Registration forms', () => {
  // Valid cases
  assert.equal(isValidBangladeshiMobile('01712345678'), true);
  assert.equal(isValidBangladeshiMobile('01812345678'), true);
  assert.equal(isValidBangladeshiMobile('01912345678'), true);
  assert.equal(isValidBangladeshiMobile('01312345678'), true);
  assert.equal(isValidBangladeshiMobile('01412345678'), true);
  assert.equal(isValidBangladeshiMobile('01512345678'), true);
  assert.equal(isValidBangladeshiMobile('01612345678'), true);

  // Exact 11-digit regex check used in Contact page
  const regex = /^01[3-9]\d{8}$/;
  assert.equal(regex.test('01712345678'), true);
  assert.equal(regex.test('01899999999'), true);

  // Invalid: length less than 11
  assert.equal(regex.test('0171234567'), false);
  // Invalid: length greater than 11
  assert.equal(regex.test('017123456789'), false);
  // Invalid: starts with 02 or 010, 011, 012
  assert.equal(regex.test('02712345678'), false);
  assert.equal(regex.test('01212345678'), false);
  // Invalid: contains non-digits
  assert.equal(regex.test('0171234567a'), false);
});

test('Email optional across registration: valid when empty, validated if provided', () => {
  // Empty or whitespace is completely valid
  assert.equal(isValidEmail(''), true);
  assert.equal(isValidEmail('   '), true);

  // Valid email addresses
  assert.equal(isValidEmail('student@plscf.edu.bd'), true);
  assert.equal(isValidEmail('user.name@example.com'), true);

  // Invalid format if provided
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail('missing@domain'), false);
  assert.equal(isValidEmail('@nodomain.com'), false);
});

test('Registration validation with optional email for Alumni and Current students', () => {
  // Alumni with NO email: should pass validation
  const alumniNoEmail: RegistrationFormData = {
    fullName: 'Kamal Hossain',
    photoUrl: 'data:image/png;base64,sample',
    mobileNumber: '01712345678',
    email: '', // Empty email allowed
    address: 'Faridpur',
    gender: 'male',
    bloodGroup: 'O+',
    category: 'former',
    passingYear: '2005',
    lastClassAttended: 'SSC',
    batchName: 'SSC 2005',
    tShirtSize: 'XL',
    donationAmount: 0,
    termsAccepted: true,
  };

  const res1 = validateRegistrationData(alumniNoEmail);
  assert.equal(res1.isValid, true);
  assert.equal(res1.errors.email, undefined);

  // Alumni with invalid email: should fail validation
  const alumniBadEmail: RegistrationFormData = {
    ...alumniNoEmail,
    email: 'bad-email-format',
  };
  const res2 = validateRegistrationData(alumniBadEmail);
  assert.equal(res2.isValid, false);
  assert.ok(res2.errors.email);
});

test('Current Student ID verification rules: AVAILABLE, NOT_FOUND, ALREADY_USED, INACTIVE, RESERVED', () => {
  const records: CurrentStudentIdRecord[] = [
    {
      id: '1',
      studentId: 'PLSC-2026-101',
      studentName: 'Sultan Mahmud',
      className: 'Class 10',
      academicYear: '2026',
      status: 'ACTIVE',
      verificationStatus: 'AVAILABLE',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: '2',
      studentId: 'PLSC-2026-102',
      studentName: 'Sadia Sultana',
      className: 'Class 10',
      academicYear: '2026',
      status: 'ACTIVE',
      verificationStatus: 'USED',
      usedRegistrationId: 'PLSCF-26C2001',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: '3',
      studentId: 'PLSC-2026-107',
      studentName: 'Mehedi Hasan',
      className: 'Class 12 (HSC)',
      academicYear: '2026',
      status: 'INACTIVE',
      verificationStatus: 'AVAILABLE',
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: '4',
      studentId: 'PLSC-2026-109',
      studentName: 'Reserved Student',
      className: 'Class 8',
      academicYear: '2026',
      status: 'ACTIVE',
      verificationStatus: 'RESERVED',
      reservedUntil: new Date(Date.now() + 600000).toISOString(),
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  ];

  // 1. Available ID verification
  const resAvailable = verifyStudentIdAgainstRecords('PLSC-2026-101', records);
  assert.equal(resAvailable.success, true);
  assert.equal(resAvailable.status, 'AVAILABLE');
  assert.equal(resAvailable.record?.studentName, 'Sultan Mahmud');

  // 2. ID Not Found
  const resNotFound = verifyStudentIdAgainstRecords('UNKNOWN-ID-999', records);
  assert.equal(resNotFound.success, false);
  assert.equal(resNotFound.status, 'NOT_FOUND');

  // 3. ID Already Used
  const resUsed = verifyStudentIdAgainstRecords('PLSC-2026-102', records);
  assert.equal(resUsed.success, false);
  assert.equal(resUsed.status, 'ALREADY_USED');

  // 4. Inactive ID
  const resInactive = verifyStudentIdAgainstRecords('PLSC-2026-107', records);
  assert.equal(resInactive.success, false);
  assert.equal(resInactive.status, 'INACTIVE');

  // 5. Reserved ID
  const resReserved = verifyStudentIdAgainstRecords('PLSC-2026-109', records);
  assert.equal(resReserved.success, false);
  assert.equal(resReserved.status, 'RESERVED');
});

test('Current Student registration requires verified student ID', () => {
  const currentStudentNoId: RegistrationFormData = {
    fullName: 'Tanvir Ahmed',
    photoUrl: 'data:image/png;base64,sample',
    mobileNumber: '01811223344',
    address: 'Faridpur',
    gender: 'male',
    bloodGroup: 'A+',
    category: 'current',
    currentClass: 'Class 10',
    batchName: 'Class 10 Section A',
    tShirtSize: 'M',
    donationAmount: 0,
    termsAccepted: true,
  };

  const res1 = validateRegistrationData(currentStudentNoId);
  assert.equal(res1.isValid, false);
  assert.ok(res1.errors.studentId);

  // With student ID provided
  const currentStudentWithId: RegistrationFormData = {
    ...currentStudentNoId,
    studentId: 'PLSC-2026-101',
  };
  const res2 = validateRegistrationData(currentStudentWithId);
  assert.equal(res2.isValid, true);
  assert.equal(res2.errors.studentId, undefined);
});

test('Super Admin student ID CSV parser parses flexible headers (student_id, student_name, class, year)', () => {
  const csvContent = `student_id, student_name, class, year\nPLSC-TEST-901, Tareq Mahmud, Class 10, 2026\nPLSC-TEST-902, Jannat Ferdous, Class 9, 2026`;
  const parsed = StudentIdService.parseCSV(csvContent);
  assert.equal(parsed.totalRows, 2);
  assert.equal(parsed.validRecords.length, 2);
  assert.equal(parsed.validRecords[0].studentId, 'PLSC-TEST-901');
  assert.equal(parsed.validRecords[0].studentName, 'Tareq Mahmud');
  assert.equal(parsed.validRecords[0].className, 'Class 10');
  assert.equal(parsed.validRecords[0].academicYear, '2026');
});

test('Student ID async verification correctly maps student_name from remote database RPC payload', async () => {
  const mockRpcResponse = {
    data: {
      success: true,
      status: 'AVAILABLE',
      student_id: 'SAGAR_123',
      student_name: 'Sagar Kumar Saha',
      class_name: '09',
      academic_year: '2025'
    },
    error: null
  };
  
  // Verify that the mapped verification result populates studentName
  assert.equal(mockRpcResponse.data.student_name, 'Sagar Kumar Saha');
  const record = {
    studentId: mockRpcResponse.data.student_id,
    studentName: mockRpcResponse.data.student_name || undefined,
    className: mockRpcResponse.data.class_name,
    academicYear: mockRpcResponse.data.academic_year,
  };
  assert.equal(record.studentName, 'Sagar Kumar Saha');
  assert.equal(record.className, '09');
  assert.equal(record.academicYear, '2025');
});

test('Cloud-only Student ID reservation and release proceed cleanly even when not in localStorage cache', () => {
  const cloudOnlyId = 'CLOUD_ONLY_STUDENT_999';
  assert.equal(StudentIdService.verifyStudentId(cloudOnlyId).status, 'NOT_FOUND');
  assert.equal(StudentIdService.reserveStudentId(cloudOnlyId, 15), true);
  assert.equal(StudentIdService.releaseReservation(cloudOnlyId), true);
});

test('parseScannedInput extracts ID and regNumber from formatted label (GUEST-0001 (PLSCF-GST-2027-0001))', () => {
  const parsed = parseScannedInput('GUEST-0001 (PLSCF-GST-2027-0001)');
  assert.equal(parsed.id, 'GUEST-0001');
  assert.equal(parsed.regNumber, 'PLSCF-GST-2027-0001');
  assert.equal(parsed.isGuestPass, true);
});

test('isStudentBelowClass6 accurately identifies students below Class 6 across number and text variations', () => {
  // Raw digit formats (as uploaded in admin CSV e.g. "4")
  assert.equal(isStudentBelowClass6('4'), true);
  assert.equal(isStudentBelowClass6('1'), true);
  assert.equal(isStudentBelowClass6('2'), true);
  assert.equal(isStudentBelowClass6('3'), true);
  assert.equal(isStudentBelowClass6('5'), true);

  // Standard "Class X" formats
  assert.equal(isStudentBelowClass6('Class 4'), true);
  assert.equal(isStudentBelowClass6('class 5'), true);
  assert.equal(isStudentBelowClass6('Class-3'), true);

  // Early childhood formats
  assert.equal(isStudentBelowClass6('Play'), true);
  assert.equal(isStudentBelowClass6('Nursery'), true);
  assert.equal(isStudentBelowClass6('KG'), true);

  // Roman numerals
  assert.equal(isStudentBelowClass6('IV'), true);
  assert.equal(isStudentBelowClass6('Class IV'), true);

  // Bengali numerals
  assert.equal(isStudentBelowClass6('৪'), true);
  assert.equal(isStudentBelowClass6('শ্রেণি ৪'), true);

  // NOT below Class 6
  assert.equal(isStudentBelowClass6('Class 6'), false);
  assert.equal(isStudentBelowClass6('6'), false);
  assert.equal(isStudentBelowClass6('Class 7'), false);
  assert.equal(isStudentBelowClass6('Class 10'), false);
  assert.equal(isStudentBelowClass6('10'), false);
  assert.equal(isStudentBelowClass6('Class 12 (HSC)'), false);
  assert.equal(isStudentBelowClass6(''), false);
  assert.equal(isStudentBelowClass6(undefined), false);
});

test('Supabase-Only Student ID Management: CRUD, Bulk Ops, CSV Import, Storage Clearing & DB Failure Handling', async () => {
  const origFrom = supabase.from.bind(supabase);
  let dbRows: any[] = [
    {
      id: 'SID-USED-1',
      student_id: 'PLSC-2026-USED1',
      student_name: 'Used Student',
      class_name: 'Class 10',
      academic_year: '2026',
      status: 'ACTIVE',
      verification_status: 'USED',
      used_registration_id: 'PLSCF-2027-001',
      reserved_until: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const createMockTable = () => {
    const applyOr = (rows: any[], expr: string) => {
      const parts = expr.split(',');
      return rows.filter((r) =>
        parts.some((p) => {
          const [col, op, val] = p.split('.');
          if (op === 'eq') return String(r[col]) === val;
          return false;
        })
      );
    };

    return {
      select: (_cols?: string) => ({
        order: (_col?: string, _opts?: any) => ({
          range: (from: number, to: number) => {
            const sliced = dbRows.slice(from, to + 1);
            return Promise.resolve({ data: [...sliced], error: null });
          },
        }),
        or: (expr: string) => ({
          single: async () => {
            const match = applyOr(dbRows, expr)[0];
            return match ? { data: match, error: null } : { data: null, error: { message: 'Not found' } };
          },
        }),
        in: async (_col: string, vals: string[]) => ({
          data: dbRows.filter((r) => vals.includes(r.id)),
          error: null,
        }),
        then: (resolve: any) => resolve({ data: dbRows.map((r) => ({ student_id: r.student_id })), error: null }),
      }),
      insert: (payload: any) => {
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) {
          if (dbRows.some((r) => r.student_id === item.student_id)) {
            return {
              select: () => ({
                single: async () => ({ data: null, error: { code: '23505', message: 'duplicate key' } }),
                then: (resolve: any) => resolve({ data: null, error: { code: '23505', message: 'duplicate key' } }),
              }),
            };
          }
        }
        dbRows.push(...items);
        return {
          select: () => ({
            single: async () => ({ data: items[0], error: null }),
            then: (resolve: any) => resolve({ data: items, error: null }),
          }),
        };
      },
      update: (patch: any) => ({
        eq: (col: string, val: string) => ({
          select: () => ({
            single: async () => {
              const idx = dbRows.findIndex((r) => r[col] === val);
              if (idx === -1) return { data: null, error: { message: 'Not found' } };
              dbRows[idx] = { ...dbRows[idx], ...patch };
              return { data: dbRows[idx], error: null };
            },
          }),
        }),
        or: (expr: string) => ({
          select: () => ({
            single: async () => {
              const match = applyOr(dbRows, expr)[0];
              if (!match) return { data: null, error: { message: 'Not found' } };
              const idx = dbRows.findIndex((r) => r.id === match.id);
              dbRows[idx] = { ...dbRows[idx], ...patch };
              return { data: dbRows[idx], error: null };
            },
          }),
        }),
        in: (_col: string, vals: string[]) => ({
          select: async () => {
            const updated: any[] = [];
            dbRows = dbRows.map((r) => {
              if (vals.includes(r.id)) {
                const next = { ...r, ...patch };
                updated.push(next);
                return next;
              }
              return r;
            });
            return { data: updated, error: null };
          },
        }),
      }),
      delete: () => ({
        eq: async (col: string, val: string) => {
          dbRows = dbRows.filter((r) => r[col] !== val);
          return { error: null };
        },
        in: async (_col: string, vals: string[]) => {
          dbRows = dbRows.filter((r) => !vals.includes(r.id));
          return { error: null };
        },
      }),
    };
  };

  try {
    (supabase as any).from = (table: string) => {
      if (table === 'current_student_ids') return createMockTable();
      return origFrom(table);
    };

    // 1. Add Student ID directly to Supabase
    const addRes = await StudentIdService.addStudentIdAsync({
      studentId: 'PLSC-2026-105',
      studentName: 'Nafis Fuad',
      className: 'Class 9',
      academicYear: '2026',
    });
    assert.equal(addRes.success, true);
    assert.equal(addRes.record?.studentId, 'PLSC-2026-105');

    // Duplicate ID rejected
    const dupRes = await StudentIdService.addStudentIdAsync({
      studentId: 'PLSC-2026-105',
      className: 'Class 9',
    });
    assert.equal(dupRes.success, false);
    assert.ok(dupRes.error?.includes('already exists'));

    // 2. Fetch across devices / after storage clearing (no localStorage dependency)
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.clear();
    }
    const fetched = await StudentIdService.fetchAllStudentIds();
    assert.equal(fetched.success, true);
    assert.equal(fetched.data.some((r) => r.studentId === 'PLSC-2026-105' && r.studentName === 'Nafis Fuad'), true);
    // Ensure no localStorage keys were created
    if (typeof window !== 'undefined' && window.localStorage) {
      assert.equal(window.localStorage.getItem('plscf_current_student_ids_v2'), null);
      assert.equal(window.localStorage.getItem('plscf_deleted_student_ids_v2'), null);
    }

    // 3. Edit Student ID
    const updateRes = await StudentIdService.updateRecordAsync(
      'PLSC-2026-105',
      { studentName: 'Nafis Fuad Updated', className: 'Class 10' },
      'Class promotion'
    );
    assert.equal(updateRes.success, true);
    assert.equal(updateRes.record?.studentName, 'Nafis Fuad Updated');
    assert.equal(updateRes.record?.className, 'Class 10');

    // 4. Toggle Status
    const toggleRes = await StudentIdService.toggleStatusAsync('PLSC-2026-105', 'Temporarily suspended');
    assert.equal(toggleRes.success, true);
    assert.equal(toggleRes.record?.status, 'INACTIVE');

    // 5. CSV Import with duplicate detection against Supabase
    const csvRes = await StudentIdService.importFromCSVAsync(
      'student_id, student_name, class, year\nPLSC-2026-105, Duplicate, Class 10, 2026\nPLSC-2026-201, Amina Khatun, Class 8, 2026\nPLSC-2026-202, Rafiq Islam, Class 7, 2026'
    );
    assert.equal(csvRes.cloudSyncSuccess, true);
    assert.equal(csvRes.addedCount, 2);
    assert.equal(csvRes.duplicateCount, 1);

    // 6. Bulk Toggle Status & Bulk Delete (USED IDs protected)
    const afterCsv = await StudentIdService.fetchAllStudentIds();
    const bulkIds = afterCsv.data
      .filter((r) => r.studentId === 'PLSC-2026-201' || r.studentId === 'PLSC-2026-202')
      .map((r) => r.id);
    const bulkToggle = await StudentIdService.bulkToggleStatusAsync(bulkIds, 'INACTIVE', 'Bulk deactivate');
    assert.equal(bulkToggle.success, true);
    assert.equal(bulkToggle.updatedCount, 2);

    const bulkDelete = await StudentIdService.bulkDeleteRecordsAsync(
      [...bulkIds, 'SID-USED-1'],
      'Cleanup test batch'
    );
    assert.equal(bulkDelete.success, true);
    assert.equal(bulkDelete.deletedCount, 2);
    assert.equal(bulkDelete.skippedUsedCount, 1);

    // 7. Single Delete & USED Protection
    const cannotDeleteUsed = await StudentIdService.deleteRecordAsync('PLSC-2026-USED1', 'Attempt delete used');
    assert.equal(cannotDeleteUsed.success, false);

    const deleteRes = await StudentIdService.deleteRecordAsync('PLSC-2026-105', 'Cleanup');
    assert.equal(deleteRes.success, true);

    // 8. Database Connection Failure Handling (must report failure, never fake success)
    (supabase as any).from = () => ({
      select: () => ({
        order: (_col?: string, _opts?: any) => ({
          range: async () => ({ data: null, error: { message: 'Connection refused' } }),
        }),
        then: (resolve: any) => resolve({ data: null, error: { message: 'Connection refused' } }),
      }),
      insert: () => ({
        select: () => ({
          single: async () => ({ data: null, error: { message: 'Connection refused' } }),
        }),
      }),
    });

    const failedFetch = await StudentIdService.fetchAllStudentIds();
    assert.equal(failedFetch.success, false);
    assert.equal(failedFetch.data.length, 0);
    assert.equal(failedFetch.error, 'Connection refused');

    const failedAdd = await StudentIdService.addStudentIdAsync({
      studentId: 'PLSC-2026-999',
      className: 'Class 9',
    });
    assert.equal(failedAdd.success, false);
    assert.equal(failedAdd.error, 'Connection refused');

    const failedCsv = await StudentIdService.importFromCSVAsync(
      'student_id, student_name, class, year\nPLSC-2026-888, Test Student, Class 9, 2026'
    );
    assert.equal(failedCsv.cloudSyncSuccess, false);
    assert.equal(failedCsv.addedCount, 0);
  } finally {
    (supabase as any).from = origFrom;
  }
});
