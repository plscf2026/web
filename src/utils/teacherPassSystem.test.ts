import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TeacherService } from '../services/teacherService';
import {
  renderTeacherCardFrontSvg,
  renderTeacherCardBackSvg,
  buildTeacherQrPayload,
} from './teacherCardTemplate';
import { parseScannedInput } from './tokenGenerator';
import { TeacherEnrichedRow, TeacherMealSession, TeacherInventoryTx } from '../types/teacher';

test('Teacher QR payload parser recognizes TCH- passes and JSON payloads', () => {
  const payload = buildTeacherQrPayload('TCH-2027-0001', 'TCH-ABCDEF1234567890');
  const parsed = parseScannedInput(payload);
  assert.equal(parsed.isTeacherPass, true);
  assert.equal(parsed.id, 'TCH-2027-0001');
  assert.equal(parsed.token, 'TCH-ABCDEF1234567890');

  const direct = parseScannedInput('TCH-2027-0042');
  assert.equal(direct.isTeacherPass, true);
});

test('Teacher card SVG front & back render Bangla, English, placeholder, and QR cleanly', () => {
  const teacher = {
    id: 't1',
    teacherCode: 'TCHR-0001',
    fullName: 'জনাব মোঃ রফিকুল ইসলাম',
    designation: 'Senior Teacher',
    department: 'Mathematics',
    category: 'Current Teacher',
    mobileNumber: '01711-000001',
    bloodGroup: 'B+',
    photoTransform: { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 },
    isDeleted: false,
    createdAt: new Date().toISOString(),
  };
  const pass = {
    id: 'p1',
    teacherId: 't1',
    passId: 'TCH-2027-0001',
    token: 'TCH-1234',
    qrPayload: buildTeacherQrPayload('TCH-2027-0001', 'TCH-1234'),
    status: 'ACTIVE' as const,
    isCurrent: true,
    createdAt: new Date().toISOString(),
  };
  const front = renderTeacherCardFrontSvg(teacher, pass, 'data:image/png;base64,AA==');
  assert.ok(front.includes('TCH-2027-0001'));
  assert.ok(front.includes('TEACHER'));
  assert.ok(front.includes('FACULTY MEMBER'));
  assert.ok(front.includes('জনাব মোঃ রফিকুল ইসলাম'));
  assert.ok(front.includes('t-silhouette')); // Placeholder rendered when no photo

  const back = renderTeacherCardBackSvg(teacher, pass);
  assert.ok(back.toUpperCase().includes('GRAND REUNION 2027'));
  assert.ok(back.includes('TCH-2027-0001'));
});

test('Smart duplicate detection catches same phone and same name without auto-merging', () => {
  const existing: TeacherEnrichedRow[] = [
    {
      teacher: {
        id: 't1',
        teacherCode: 'TCHR-0001',
        fullName: 'Prof. Abdul Karim',
        designation: 'Principal',
        department: 'Admin',
        mobileNumber: '01711-000001',
        photoTransform: { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 },
        isDeleted: false,
        createdAt: new Date().toISOString(),
      },
      pass: {
        id: 'p1',
        teacherId: 't1',
        passId: 'TCH-2027-0001',
        token: 'TCH-1',
        qrPayload: '{}',
        status: 'ACTIVE',
        isCurrent: true,
        createdAt: new Date().toISOString(),
      },
      allPasses: [],
      attendance: null,
      mealEntitlements: {},
      mealRedemptions: {},
    },
  ];
  const byPhone = TeacherService.findDuplicateCandidate({ fullName: 'Other Name', mobileNumber: '01711000001' }, existing);
  assert.ok(byPhone);
  assert.ok(byPhone?.reason.includes('mobile'));

  const byName = TeacherService.findDuplicateCandidate({ fullName: 'prof. abdul  karim' }, existing);
  assert.ok(byName);
  assert.equal(byName?.passId, 'TCH-2027-0001');
});

test('Inventory formula computes Remaining Stock and Present-but-Not-Served accurately', () => {
  const sessions: TeacherMealSession[] = [
    {
      sessionKey: 'lunch',
      displayNameEn: 'Lunch',
      displayNameBn: 'দুপুরের খাবার',
      isEnabled: true,
      isCustom: false,
      requireEntryBeforeMeal: false,
      defaultEligible: true,
      openingStock: 100,
      lowStockThreshold: 15,
      sortOrder: 2,
    },
  ];
  const rows: TeacherEnrichedRow[] = [
    {
      teacher: { id: 't1', teacherCode: 'T1', fullName: 'A', photoTransform: { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 }, isDeleted: false, createdAt: '' },
      pass: null,
      allPasses: [],
      attendance: { id: 'a1', teacherId: 't1', passId: 'P1', gateId: 'G1', operatorId: 'O1', operatorName: 'Op', verificationMethod: 'QR_SCAN', status: 'CHECKED_IN', checkedInAt: '' },
      mealEntitlements: { lunch: true },
      mealRedemptions: { lunch: null }, // present, not served
    },
    {
      teacher: { id: 't2', teacherCode: 'T2', fullName: 'B', photoTransform: { zoom: 1, offsetX: 0, offsetY: 0, rotation: 0 }, isDeleted: false, createdAt: '' },
      pass: null,
      allPasses: [],
      attendance: { id: 'a2', teacherId: 't2', passId: 'P2', gateId: 'G1', operatorId: 'O1', operatorName: 'Op', verificationMethod: 'QR_SCAN', status: 'CHECKED_IN', checkedInAt: '' },
      mealEntitlements: { lunch: true },
      mealRedemptions: { lunch: { id: 'r1', teacherId: 't2', sessionKey: 'lunch', passId: 'P2', counterId: 'C1', operatorId: 'O1', operatorName: 'Op', verificationMethod: 'QR_SCAN', status: 'COLLECTED', collectedAt: '' } },
    },
  ];
  const txs: TeacherInventoryTx[] = [
    { id: '1', sessionKey: 'lunch', txType: 'ADDITIONAL', quantity: 20, reason: 'Extra', actorId: 'A', actorName: 'Admin', createdAt: '' },
    { id: '2', sessionKey: 'lunch', txType: 'DISTRIBUTED', quantity: -10, reason: 'Served', actorId: 'A', actorName: 'Admin', createdAt: '' },
    { id: '3', sessionKey: 'lunch', txType: 'WASTAGE', quantity: -5, reason: 'Spilled', actorId: 'A', actorName: 'Admin', createdAt: '' },
    { id: '4', sessionKey: 'lunch', txType: 'ADJUSTMENT', quantity: -2, reason: 'Count fix', actorId: 'A', actorName: 'Admin', createdAt: '' },
  ];
  const [summary] = TeacherService.computeInventorySummaries(sessions, rows, txs);
  // 100 + 20 - 10 - 5 - 2 = 103
  assert.equal(summary.remainingInventory, 103);
  assert.equal(summary.presentNotServed, 1);
  assert.equal(summary.eligibleRemaining, 1);
});

test('Cloud-only verification: Teacher module files use ZERO localStorage/sessionStorage/indexedDB', () => {
  const files = [
    'src/services/teacherService.ts',
    'src/types/teacher.ts',
    'src/utils/teacherCardTemplate.ts',
    'src/utils/teacherCardGenerator.ts',
    'src/components/admin/teacher/TeacherManagementTab.tsx',
    'src/components/admin/teacher/TeacherProfileDrawer.tsx',
    'src/components/admin/teacher/TeacherAddAndImport.tsx',
    'src/components/admin/teacher/TeacherCardDesigner.tsx',
    'src/components/admin/teacher/TeacherReportsAndExport.tsx',
    'src/components/admin/teacher/TeacherDownloadPrint.tsx',
  ];
  for (const rel of files) {
    const raw = fs.readFileSync(path.resolve(rel), 'utf-8');
    // Strip block and line comments so policy comments don't trigger false positives
    const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/\blocalStorage\b/.test(codeOnly), `Forbidden localStorage in ${rel}`);
    assert.ok(!/\bsessionStorage\b/.test(codeOnly), `Forbidden sessionStorage in ${rel}`);
    assert.ok(!/\bindexedDB\b/.test(codeOnly), `Forbidden indexedDB in ${rel}`);
  }
});
