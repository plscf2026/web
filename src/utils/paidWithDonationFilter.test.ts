import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildLinkedDonationByRegId,
  isPaidRegistrationWithDonation,
} from './eventRules';
import { buildRegistrationExportRows } from './cardSerial';

test('1. Includes paid production registrations with donation > 0', () => {
  const rows = [
    { id: 'PLSCF-2027-F82378', paymentStatus: 'paid' as const, donationAmount: 500 },
    { id: 'PLSCF-2027-F75112', paymentStatus: 'paid' as const, donationAmount: 1 },
  ];
  const lookup = buildLinkedDonationByRegId([]);
  assert.equal(isPaidRegistrationWithDonation(rows[0], lookup), true);
  assert.equal(isPaidRegistrationWithDonation(rows[1], lookup), true);
});

test('2. Excludes registration-only, pending, failed, refunded, sandbox, and unapproved manual entries', () => {
  const lookup = buildLinkedDonationByRegId([]);
  const cases = [
    { name: 'registration-only paid', reg: { id: 'R1', paymentStatus: 'paid' as const, donationAmount: 0 } },
    { name: 'negative donation', reg: { id: 'R2', paymentStatus: 'paid' as const, donationAmount: -10 } },
    { name: 'pending with donation', reg: { id: 'R3', paymentStatus: 'pending' as const, donationAmount: 500 } },
    { name: 'failed with donation', reg: { id: 'R4', paymentStatus: 'failed' as const, donationAmount: 500 } },
    { name: 'refunded with donation', reg: { id: 'R5', paymentStatus: 'refunded' as const, donationAmount: 500 } },
    { name: 'sandbox with donation', reg: { id: 'R6', paymentStatus: 'paid' as const, donationAmount: 500, gatewayEnvironment: 'sandbox' } },
    { name: 'unapproved manual registration', reg: { id: 'R7', paymentStatus: 'paid' as const, donationAmount: 500, isManualRegistration: true, financialApprovalStatus: 'pending' as const } },
  ];
  for (const c of cases) {
    assert.equal(
      isPaidRegistrationWithDonation(c.reg, lookup),
      false,
      `Expected ${c.name} to be excluded`
    );
  }
});

test('3. Excludes paid registrations whose linked DON-<id> record is refunded, pending, failed, or 0', () => {
  const lookup = buildLinkedDonationByRegId([
    { id: 'DON-PLSCF-2027-R1', paymentStatus: 'refunded', amount: 500 },
    { id: 'DON-PLSCF-2027-R2', paymentStatus: 'pending', amount: 500 },
    { id: 'DON-PLSCF-2027-R3', paymentStatus: 'failed', amount: 500 },
    { id: 'DON-PLSCF-2027-R4', paymentStatus: 'paid', amount: 0 },
    { id: 'DON-PLSCF-2027-R5', paymentStatus: 'paid', amount: 500 },
    // Standalone hand-cash donation (different ID pattern) must not affect lookup
    { id: 'DON-HC-20261214-007F7', paymentStatus: 'paid', amount: 5500 },
  ]);

  assert.equal(isPaidRegistrationWithDonation({ id: 'PLSCF-2027-R1', paymentStatus: 'paid', donationAmount: 500 }, lookup), false);
  assert.equal(isPaidRegistrationWithDonation({ id: 'PLSCF-2027-R2', paymentStatus: 'paid', donationAmount: 500 }, lookup), false);
  assert.equal(isPaidRegistrationWithDonation({ id: 'PLSCF-2027-R3', paymentStatus: 'paid', donationAmount: 500 }, lookup), false);
  assert.equal(isPaidRegistrationWithDonation({ id: 'PLSCF-2027-R4', paymentStatus: 'paid', donationAmount: 500 }, lookup), false);
  assert.equal(isPaidRegistrationWithDonation({ id: 'PLSCF-2027-R5', paymentStatus: 'paid', donationAmount: 500 }, lookup), true);
  // Hand-cash donation without reg donationAmount stays excluded from "Paid with Donation" booking rows
  assert.equal(isPaidRegistrationWithDonation({ id: 'PLSCF-2027-F2340', paymentStatus: 'paid', donationAmount: 0 }, lookup), false);
});

test('4. CSV/Excel export builder preserves donationAmount for filtered rows', () => {
  const filtered = [
    {
      id: 'PLSCF-2027-F82378',
      fullName: 'MD Rakibul Islam',
      paymentStatus: 'paid',
      donationAmount: 500,
      totalPaid: 2040,
      cardSerialNumber: 626,
    },
  ];
  const exportRows = buildRegistrationExportRows(filtered);
  assert.equal(exportRows.length, 1);
  assert.equal(exportRows[0].donationAmount, 500);
  assert.equal(exportRows[0].totalPaid, 2040);
  assert.equal(exportRows[0].cardSerialNo, '00626');
});

test('5. AdminDashboard embeds Paid with Donation directly inside All Payment Statuses dropdown', () => {
  const src = fs.readFileSync(path.resolve('src/components/AdminDashboard.tsx'), 'utf8');
  assert.ok(src.includes('<option value="all">All Payment Statuses (সকল পেমেন্ট স্ট্যাটাস)</option>'));
  assert.ok(src.includes('<option value="paid">PAID & VERIFIED (পরিশোধিত)</option>'));
  assert.ok(src.includes('<option value="paid_with_donation">Paid with Donation (ডোনেশনসহ পেমেন্ট)</option>'));
  assert.ok(src.includes('<option value="pending">PENDING (অপেক্ষমান)</option>'));
  assert.ok(src.includes('<option value="refunded">REFUNDED / CANCELLED (বাতিল)</option>'));
  assert.ok(src.includes('(+৳{reg.donationAmount} Donation)'), 'Individual donation display must stay preserved');
  assert.ok(src.includes("table: 'donations'"), 'Realtime donations sync must be subscribed');
});
