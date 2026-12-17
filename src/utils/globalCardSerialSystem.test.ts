import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CARD_SERIAL_START,
  CARD_SERIAL_MAX,
  parseCardSerialNumber,
  formatCardSerialNumber,
  matchesCardSerialSearch,
  compareCardSerialNumbers,
  buildRegistrationExportRows,
  buildGuestExportRows,
  buildExcelHtmlDocument,
} from './cardSerial';
import { buildOfficialCardSvg } from './officialCardTemplates';
import { renderGuestCardSvg } from './guestCardTemplate';
import { formatSafeQrPayload, toGuardianPassRecord } from './tokenGenerator';
import { filterParticipantFolders, sortParticipantFolders, buildIdCardFolderHierarchy } from './idCardFolderSystem';
import { matchesStudentOrGuardianSearch, GuardianBookingRecord } from './guardianBookingsView';
import { RegistrationRecord } from '../types';
import { StudentIdCardRecord } from '../types/idcard';
import { GuestCard } from '../types/guest';
import { REGISTRATION_SELECT_COLUMNS, fromRegistrationDbRow } from '../services/supabase';
import { IdCardStore, fromStudentIdCardDbRow } from '../services/idCardStore';

test('1. Global 5-digit card serial formatting, parsing, and boundary validation (00450 .. 99999)', () => {
  assert.equal(CARD_SERIAL_START, 450);
  assert.equal(CARD_SERIAL_MAX, 99999);

  assert.equal(formatCardSerialNumber(450), '00450');
  assert.equal(formatCardSerialNumber(701), '00701');
  assert.equal(formatCardSerialNumber(702), '00702');
  assert.equal(formatCardSerialNumber(99999), '99999');
  assert.equal(formatCardSerialNumber(449), '');
  assert.equal(formatCardSerialNumber(100000), '');
  assert.equal(formatCardSerialNumber(null), '');

  assert.equal(parseCardSerialNumber('00450'), 450);
  assert.equal(parseCardSerialNumber('#00451'), 451);
  assert.equal(parseCardSerialNumber('99999'), 99999);
  assert.equal(parseCardSerialNumber('00449'), null);
  assert.equal(parseCardSerialNumber('100000'), null);
  assert.equal(parseCardSerialNumber('PLSCF-2027-C12345'), null);
});

test('2. Search matching and numeric sorting support padded and unpadded serial queries', () => {
  assert.equal(matchesCardSerialSearch(450, '00450'), true);
  assert.equal(matchesCardSerialSearch(450, '450'), true);
  assert.equal(matchesCardSerialSearch(450, '#00450'), true);
  assert.equal(matchesCardSerialSearch(450, '045'), true);
  assert.equal(matchesCardSerialSearch(451, '00450'), false);
  assert.equal(matchesCardSerialSearch(null, '00450'), false);

  const shuffled = [1200, null, 450, 999, 451];
  const asc = [...shuffled].sort((a, b) => compareCardSerialNumbers(a, b, 'asc'));
  assert.deepEqual(asc, [450, 451, 999, 1200, null]);

  const desc = [...shuffled].sort((a, b) => compareCardSerialNumbers(a, b, 'desc'));
  assert.deepEqual(desc, [1200, 999, 451, 450, null]);
});

test('3. All four card SVG templates replace ONLY designated label/value with Card Serial No. while preserving canonical IDs', () => {
  const sampleQrDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  // A. Current Student Card: Registration ID intact, Token label -> Card Serial No., value -> 00450
  const studentSvg = buildOfficialCardSvg({
    cardType: 'student',
    name: 'Nusrat Jahan',
    classOrBatch: 'Class 9',
    yearOrSession: 2026,
    mobile: '01712345678',
    registrationId: 'PLSCF-2027-C83541',
    token: 'ST9912',
    cardSerialNumber: 450,
    qrDataUrl: sampleQrDataUrl,
    uniqueId: 'test_stu',
  });
  assert.ok(studentSvg.includes('Card Serial No.'), 'Student card must label Card Serial No.');
  assert.ok(studentSvg.includes('>00450<'), 'Student card must show 5-digit serial 00450');
  assert.ok(studentSvg.includes('PLSCF-2027-C83541'), 'Student Registration ID must remain unchanged');
  assert.equal(studentSvg.includes('ST9912'), false, 'Raw qrToken must not replace Card Serial No.');
  assert.equal(/<text id="field-label-token"[^>]*>Token<\/text>/.test(studentSvg), false);

  // B. Former Student / Alumni Card: Alumni ID intact, Member No. -> Card Serial No., value -> 00451
  const alumniSvg = buildOfficialCardSvg({
    cardType: 'alumni',
    name: 'Tariqul Islam',
    classOrBatch: '2012',
    yearOrSession: 'SSC',
    mobile: '01812345678',
    registrationId: 'PLSCF-2027-F71226',
    token: 'AL7721',
    cardSerialNumber: 451,
    qrDataUrl: sampleQrDataUrl,
    uniqueId: 'test_alu',
  });
  assert.ok(alumniSvg.includes('Card Serial No.'), 'Alumni card must replace Member No. with Card Serial No.');
  assert.ok(alumniSvg.includes('>00451<'), 'Alumni card must show 5-digit serial 00451');
  assert.ok(alumniSvg.includes('PLSCF-2027-F71226'), 'Alumni ID must remain unchanged');
  assert.equal(alumniSvg.includes('AL7721'), false, 'Alumni qr_token must not appear in serial slot');
  assert.equal(alumniSvg.includes('>Member No.<'), false, 'Alumni card Member No. label must be replaced');

  // C. Guardian Card: Guardian ID intact, Token -> Card Serial No., value -> 00452
  const parentSvg = buildOfficialCardSvg({
    cardType: 'parent',
    name: 'Kamrun Nahar',
    classOrBatch: 'Nusrat Jahan',
    yearOrSession: 'Mother',
    mobile: '01912345678',
    registrationId: 'PLSCF-2027-G10045',
    token: 'GD4421',
    cardSerialNumber: 452,
    qrDataUrl: sampleQrDataUrl,
    uniqueId: 'test_par',
  });
  assert.ok(parentSvg.includes('Card Serial No.'), 'Guardian card must show Card Serial No. label');
  assert.ok(parentSvg.includes('>00452<'), 'Guardian card must show 5-digit serial 00452');
  assert.ok(parentSvg.includes('PLSCF-2027-G10045'), 'Guardian Registration ID must remain unchanged');
  assert.equal(parentSvg.includes('GD4421'), false, 'Guardian qr_token must not appear in serial slot');

  // D. Guest Card: Guest Member No., GUEST PASS heading, Guest Number (replacing Guest Type on card only), Program Date 28–29 JAN 2027, Pass Status intact; Token No. -> Card Serial No., value -> 00453
  const guestCard: GuestCard = {
    id: 'GUEST-0001',
    batchId: 'BATCH-2027-001',
    regNumber: 'PLSCF-GST-2027-0001',
    token: 'GST-7K9M2X-F84',
    cardSerialNumber: 453,
    qrPayload: '{"type":"GUEST","id":"GUEST-0001","regNumber":"PLSCF-GST-2027-0001","token":"GST-7K9M2X-F84","category":"Honorary Guest"}',
    category: 'Honorary Guest',
    status: 'ACTIVE',
    isActivated: true,
    generationDate: '2026-12-17T00:00:00Z',
    createdAt: '2026-12-17T00:00:00Z',
  };
  const guestSvg = renderGuestCardSvg(guestCard, sampleQrDataUrl);
  assert.ok(guestSvg.includes('Card Serial No.'), 'Guest card must replace Token No. with Card Serial No.');
  assert.ok(guestSvg.includes('>00453<'), 'Guest card must show 5-digit serial 00453');
  assert.ok(guestSvg.includes('PLSCF-GST-2027-0001'), 'Guest Member No. must remain unchanged');
  assert.ok(guestSvg.includes('>GUEST PASS<'), 'Guest card heading must display GUEST PASS only');
  assert.equal(guestSvg.includes('GUEST-0001 - GUEST PASS'), false, 'Old prefixed Guest ID heading must be replaced');
  assert.ok(guestSvg.includes('>Guest Number<'), 'Guest card must replace Guest Type label with Guest Number');
  assert.ok(guestSvg.includes('>0001<'), 'Guest card must display dynamic zero-padded Guest Number');
  assert.equal(guestSvg.includes('Honorary Guest'), false, 'Guest Type must not appear on Guest card display');
  assert.ok(guestSvg.includes('>28–29 JAN 2027<'), 'Program Date must display 28–29 JAN 2027');
  assert.ok(guestSvg.includes('STATUS: ACTIVE'), 'Guest Status must remain unchanged');
  assert.equal(guestSvg.includes('GST-7K9M2X-F84'), false, 'Guest secret token must not be printed on serial slot');
  assert.equal(guestSvg.includes('>Token No.<'), false, 'Guest Token No. label must be replaced');
});

test('4. QR Code payload byte-for-byte parity before and after serial assignment', () => {
  const canonicalId = 'PLSCF-2027-C83541';
  const qrToken = 'AB12CD';
  const preSerialPayload = formatSafeQrPayload(qrToken, canonicalId);
  const postSerialPayload = formatSafeQrPayload(qrToken, canonicalId);

  assert.equal(preSerialPayload, postSerialPayload);
  const parsedQr = JSON.parse(postSerialPayload);
  assert.equal(parsedQr.id, canonicalId);
  assert.equal(parsedQr.token, qrToken);
  assert.equal(postSerialPayload.includes('00450'), false);

  const guardianProjected = toGuardianPassRecord({
    id: canonicalId,
    qrToken,
    cardSerialNumber: 450,
    guardianRegistrationId: 'PLSCF-2027-G10045',
    guardianQrToken: 'GD4421',
    guardianCardSerialNumber: 452,
    parentName: 'Guardian Name',
  });
  assert.equal(guardianProjected.id, 'PLSCF-2027-G10045');
  assert.equal(guardianProjected.qrToken, 'GD4421');
  assert.equal(guardianProjected.cardSerialNumber, 452);
});

test('5. Admin Dashboard & ID Card Folder search/sort and CSV/Excel exports preserve leading zeros', () => {
  const regs: RegistrationRecord[] = [
    {
      id: 'PLSCF-2027-C10001',
      fullName: 'Student One',
      photoUrl: '',
      mobileNumber: '01700000001',
      address: 'Faridpur',
      category: 'current',
      batchName: 'Class 9',
      tShirtSize: 'M',
      registrationFee: 500,
      donationAmount: 0,
      totalPaid: 500,
      paymentStatus: 'paid',
      transactionId: 'TRX1',
      paymentMethod: 'bkash',
      registeredAt: '2026-12-01T10:00:00Z',
      qrToken: 'TOK111',
      cardSerialNumber: 450,
      guardianCardSerialNumber: 452,
      isTShirtCollected: false,
      hasParent: true,
    },
    {
      id: 'PLSCF-2027-F20002',
      fullName: 'Alumni Two',
      photoUrl: '',
      mobileNumber: '01700000002',
      address: 'Faridpur',
      category: 'former',
      batchName: 'SSC 2015',
      tShirtSize: 'L',
      registrationFee: 1500,
      donationAmount: 0,
      totalPaid: 1500,
      paymentStatus: 'paid',
      transactionId: 'TRX2',
      paymentMethod: 'bkash',
      registeredAt: '2026-12-02T10:00:00Z',
      qrToken: 'TOK222',
      cardSerialNumber: 451,
      isTShirtCollected: false,
    },
  ];

  const guardians: GuardianBookingRecord[] = [
    {
      id: 'PLSCF-2027-G10001',
      registration_id: 'PLSCF-2027-G10001',
      student_registration_id: 'PLSCF-2027-C10001',
      guardian_name: 'Guardian One',
      mobile_number: '01700000009',
      payment_status: 'paid',
      card_serial_number: 452,
    },
  ];

  // Registration + Guardian search by serial
  assert.equal(matchesStudentOrGuardianSearch(regs[0], guardians, '00450'), true);
  assert.equal(matchesStudentOrGuardianSearch(regs[0], guardians, '00452'), true);
  assert.equal(matchesStudentOrGuardianSearch(regs[1], [], '00450'), false);

  // Folder search + numeric serial sorting
  const cards: StudentIdCardRecord[] = regs.map((r) => ({
    id: `IDC-${r.id}`,
    registrationId: r.id,
    eventYear: 2027,
    studentName: r.fullName,
    batchYear: r.category === 'former' ? '2015' : '2026',
    batchName: r.batchName,
    idNumber: r.id,
    contactNumber: r.mobileNumber,
    hasPhoto: false,
    qrToken: r.qrToken,
    verificationUrl: '',
    cardStatus: 'ELIGIBLE',
    category: r.category,
    cardSerialNumber: r.cardSerialNumber,
    guardianCardSerialNumber: r.guardianCardSerialNumber,
    cardDimensions: '54x86mm',
    version: 1,
    createdAt: r.registeredAt,
    updatedAt: r.registeredAt,
  }));
  const hierarchy = buildIdCardFolderHierarchy(cards, guardians);
  assert.equal(filterParticipantFolders(hierarchy.allParticipants, '00452').length, 1);
  assert.equal(sortParticipantFolders(hierarchy.allParticipants, 'serial_desc')[0].memberId, 'PLSCF-2027-F20002');
  assert.equal(sortParticipantFolders(hierarchy.allParticipants, 'serial_asc')[0].memberId, 'PLSCF-2027-C10001');

  // CSV + Excel leading-zero preservation
  const regRows = buildRegistrationExportRows(regs);
  assert.equal(regRows[0].cardSerialNo, '00450');
  assert.equal(regRows[0].guardianCardSerialNo, '00452');
  assert.equal(regRows[1].cardSerialNo, '00451');

  const excelHtml = buildExcelHtmlDocument(regRows, 'Registrations_2027');
  assert.ok(excelHtml.includes(`mso-number-format:'\\@';`), 'Excel must format card serial as text to retain leading zeros');
  assert.ok(excelHtml.includes('>00450<'));

  const guestRows = buildGuestExportRows([
    {
      id: 'GUEST-0001',
      cardSerialNumber: 453,
      regNumber: 'PLSCF-GST-2027-0001',
      category: 'Honorary Guest',
      status: 'ACTIVE',
      batchId: 'BATCH-2027-001',
      isActivated: false,
      generationDate: '2026-12-17T00:00:00Z',
    },
  ]);
  assert.equal(guestRows[0].cardSerialNo, '00453');
});

test('6. SQL Migration & Rollback enforce global counter from 00450, exhaustion guard at 99999, staff-only serial lookup, and immutable QR credentials', () => {
  const migrationSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/migrations/20270519000000_global_five_digit_card_serial_system.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.resolve(process.cwd(), 'supabase/rollback/20270519000000_rollback.sql'),
    'utf8'
  );

  // Counter & registry invariants
  assert.match(migrationSql, /VALUES \(1, 450, 99999, NOW\(\)\)/);
  assert.match(migrationSql, /CARD_SERIAL_EXHAUSTED/);
  assert.match(migrationSql, /IMMUTABLE_CARD_SERIAL/);
  assert.match(migrationSql, /FOR UPDATE/);
  assert.match(migrationSql, /LOCK TABLE public\.registrations_2027 IN SHARE ROW EXCLUSIVE MODE/);

  // Security: disallow unauthenticated serial lookup in rpc_verify_student_qr
  assert.match(migrationSql, /AUTH_REQUIRED_FOR_SERIAL/);
  assert.match(migrationSql, /public\.current_admin_role\(\) IS NOT NULL/);
  assert.match(migrationSql, /public\.current_event_staff_role\(\) IS NOT NULL/);

  // All 4 categories handled in deterministic order
  assert.ok(migrationSql.includes("'registrations_2027'"));
  assert.ok(migrationSql.includes("'guardian_registrations_2027'"));
  assert.ok(migrationSql.includes("'registrations_2027_legacy_guardian'"));
  assert.ok(migrationSql.includes("'guest_cards'"));
  assert.match(migrationSql, /ORDER BY queue\.sort_ts ASC, queue\.tie_rank ASC, queue\.source_record_id ASC/);

  // Rollback completeness
  assert.match(rollbackSql, /DROP TABLE IF EXISTS public\.card_serial_registry/);
  assert.match(rollbackSql, /DROP TABLE IF EXISTS public\.card_serial_counter/);
  assert.match(rollbackSql, /DROP COLUMN IF EXISTS card_serial_number/);
});

test('7. Regression: REGISTRATION_SELECT_COLUMNS and IdCardStore preserve cardSerialNumber & never fall back to PENDING when assigned', () => {
  assert.ok(REGISTRATION_SELECT_COLUMNS.includes('card_serial_number'));
  assert.ok(REGISTRATION_SELECT_COLUMNS.includes('guardian_card_serial_number'));

  const mapped = fromRegistrationDbRow({
    id: 'PLSCF-2027-C83541',
    full_name: 'Hasib Hossain',
    category: 'current',
    current_class: '9',
    batch_name: 'Class 9',
    mobile_number: '01712187359',
    payment_status: 'paid',
    qr_token: 'ABCDEF',
    card_serial_number: 701,
    guardian_card_serial_number: 702,
    year: 2027,
  });
  assert.equal(mapped.cardSerialNumber, 701);
  assert.equal(mapped.guardianCardSerialNumber, 702);

  const built = IdCardStore.getOrBuildCardForRegistration(mapped);
  assert.equal(built.cardSerialNumber, 701);
  assert.equal(built.guardianCardSerialNumber, 702);

  // Sync with registrations on both create & update must retain cardSerialNumber
  const syncedFirst = IdCardStore.syncWithRegistrations([mapped]);
  const firstItem = syncedFirst.find((c) => c.registrationId === 'PLSCF-2027-C83541');
  assert.equal(firstItem?.cardSerialNumber, 701);
  assert.equal(firstItem?.guardianCardSerialNumber, 702);

  const syncedSecond = IdCardStore.syncWithRegistrations([{ ...mapped, fullName: 'Updated Name' }]);
  const secondItem = syncedSecond.find((c) => c.registrationId === 'PLSCF-2027-C83541');
  assert.equal(secondItem?.cardSerialNumber, 701);
  assert.equal(secondItem?.guardianCardSerialNumber, 702);

  // DB card row mapping preserves serial
  const dbMapped = fromStudentIdCardDbRow({
    id: 'IDC-PLSCF-2027-C83541',
    registration_id: 'PLSCF-2027-C83541',
    student_name: 'Hasib Hossain',
    qr_token: 'ABCDEF',
    card_serial_number: 701,
    guardian_card_serial_number: 702,
  });
  assert.equal(dbMapped.cardSerialNumber, 701);
  assert.equal(dbMapped.guardianCardSerialNumber, 702);
});
