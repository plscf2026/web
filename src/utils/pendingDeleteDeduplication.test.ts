import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const ROOT = path.resolve(process.cwd());

interface SimPendingRow {
  invoice_number: string;
  member_key: string;
  registration_id: string;
  status: 'pending' | 'paid';
  gateway_status: string;
  transaction_id: string | null;
  promoted_registration_id: string | null;
  age_minutes: number;
  is_deleted: boolean;
  is_trash_superseded: boolean;
}

class SimPendingTrashEngine {
  rows: SimPendingRow[];
  auditLogs: Array<{ action: string; invoice_number: string; affected: string[] }> = [];

  constructor(initialRows: SimPendingRow[]) {
    this.rows = initialRows.map((r) => ({ ...r }));
  }

  private assertSingleTrashPerMember() {
    const primaryTrashCounts = new Map<string, number>();
    for (const r of this.rows) {
      if (r.is_deleted && !r.is_trash_superseded) {
        primaryTrashCounts.set(r.member_key, (primaryTrashCounts.get(r.member_key) || 0) + 1);
      }
    }
    for (const [k, cnt] of primaryTrashCounts.entries()) {
      assert.ok(cnt <= 1, `Member ${k} has ${cnt} primary trash rows (expected <= 1)`);
    }
  }

  getActiveMembers(): SimPendingRow[] {
    const seen = new Set<string>();
    const res: SimPendingRow[] = [];
    for (const r of this.rows) {
      if (!r.is_deleted && r.status !== 'paid' && !r.promoted_registration_id) {
        if (!seen.has(r.member_key)) {
          seen.add(r.member_key);
          res.push(r);
        }
      }
    }
    return res;
  }

  getTrashEntries(): SimPendingRow[] {
    return this.rows.filter((r) => r.is_deleted && !r.is_trash_superseded);
  }

  softDelete(invoiceNumber: string): { success: boolean; idempotent?: boolean; deletedCount?: number; error?: string } {
    const target = this.rows.find((r) => r.invoice_number === invoiceNumber);
    if (!target) return { success: false, error: 'ORDER_NOT_FOUND' };

    const siblings = this.rows.filter(
      (r) =>
        r.invoice_number === invoiceNumber ||
        r.member_key === target.member_key ||
        r.registration_id === target.registration_id
    );

    for (const sib of siblings) {
      if (sib.status === 'paid' || sib.promoted_registration_id) {
        return { success: false, error: 'CANNOT_DELETE_PAID_BOOKING' };
      }
      if (sib.transaction_id) {
        return { success: false, error: 'CANNOT_DELETE_WITH_TRANSACTION_ID' };
      }
      if (!sib.is_deleted && sib.gateway_status === 'processing' && sib.age_minutes < 15) {
        return { success: false, error: 'PAYMENT_PROCESSING_WAIT_REQUIRED' };
      }
    }

    const activeSiblings = siblings.filter((s) => !s.is_deleted);
    if (target.is_deleted && activeSiblings.length === 0) {
      return { success: true, idempotent: true, deletedCount: 0 };
    }

    const existingPrimary = siblings.find((s) => s.is_deleted && !s.is_trash_superseded);
    const affected: string[] = [];
    for (const sib of activeSiblings) {
      sib.is_deleted = true;
      sib.is_trash_superseded = existingPrimary ? true : sib.invoice_number !== target.invoice_number;
      affected.push(sib.invoice_number);
    }

    this.assertSingleTrashPerMember();
    this.auditLogs.push({
      action: 'SOFT_DELETE_PENDING_BOOKING',
      invoice_number: invoiceNumber,
      affected,
    });
    return { success: true, idempotent: false, deletedCount: affected.length };
  }

  restore(invoiceNumber: string): { success: boolean; idempotent?: boolean; restoredCount?: number } {
    const target = this.rows.find((r) => r.invoice_number === invoiceNumber);
    if (!target) return { success: false };
    const deletedSiblings = this.rows.filter(
      (r) => r.is_deleted && (r.member_key === target.member_key || r.registration_id === target.registration_id)
    );
    if (deletedSiblings.length === 0) {
      return { success: true, idempotent: true, restoredCount: 0 };
    }
    for (const sib of deletedSiblings) {
      sib.is_deleted = false;
      sib.is_trash_superseded = false;
    }
    this.assertSingleTrashPerMember();
    this.auditLogs.push({
      action: 'RESTORE_PENDING_BOOKING',
      invoice_number: invoiceNumber,
      affected: deletedSiblings.map((d) => d.invoice_number),
    });
    return { success: true, idempotent: false, restoredCount: deletedSiblings.length };
  }
}

describe('Pending Booking Soft Delete Deduplication & Idempotency', () => {
  it('Migration 20270517000000 enforces DB unique trash constraint, advisory locks, and sibling safety gates', () => {
    const sqlPath = path.join(
      ROOT,
      'supabase/migrations/20270517000000_fix_pending_soft_delete_deduplication.sql'
    );
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /ADD COLUMN IF NOT EXISTS is_trash_superseded BOOLEAN NOT NULL DEFAULT FALSE/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.fn_pending_member_key\(/);
    assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_orders_single_active_trash_member/);
    assert.match(sql, /pg_advisory_xact_lock\(/);
    assert.match(sql, /'already_deleted', true/);
    assert.match(sql, /CANNOT_DELETE_WITH_TRANSACTION_ID/);
    assert.match(sql, /PAYMENT_PROCESSING_WAIT_REQUIRED/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_admin_restore_pending_order\(/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_admin_list_pending_bookings\(/);
    assert.doesNotMatch(sql, /DELETE FROM public\.pending_orders/i);
  });

  it('Frontend service & panel guard duplicate delete/restore calls cleanly', () => {
    const svcSrc = fs.readFileSync(path.join(ROOT, 'src/services/pendingBookingService.ts'), 'utf8');
    const panelSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/PendingPaymentsPanel.tsx'), 'utf8');

    assert.ok(svcSrc.includes('idempotent?: boolean'));
    assert.ok(svcSrc.includes('deletedCount?: number'));
    assert.ok(panelSrc.includes('isDeletingRef'));
    assert.ok(panelSrc.includes('isRestoringRef'));
    assert.ok(panelSrc.includes('1 grouped Trash entry'));
  });

  it('RegistrationSupportBar renders required contacts, heading, tel: and wa.me links cleanly', () => {
    const barSrc = fs.readFileSync(path.join(ROOT, 'src/components/RegistrationSupportBar.tsx'), 'utf8');
    const regSrc = fs.readFileSync(path.join(ROOT, 'src/components/RegistrationPage.tsx'), 'utf8');

    assert.ok(barSrc.includes('For any registration help, contact'));
    assert.ok(barSrc.includes('Sagar Kumar Saha'));
    assert.ok(barSrc.includes('01309-026240'));
    assert.ok(barSrc.includes('tel:+8801309026240'));
    assert.ok(barSrc.includes('https://wa.me/8801309026240'));
    assert.ok(barSrc.includes('Shahriar Rafin'));
    assert.ok(barSrc.includes('01869-793519'));
    assert.ok(barSrc.includes('tel:+8801869793519'));
    assert.ok(barSrc.includes('https://wa.me/8801869793519'));
    assert.ok(barSrc.includes('/assets/support/sagar-kumar-saha.jpg'));
    assert.ok(barSrc.includes('/assets/support/shahriar-rafin.jpg'));
    assert.ok(fs.existsSync(path.join(ROOT, 'public/assets/support/sagar-kumar-saha.jpg')));
    assert.ok(fs.existsSync(path.join(ROOT, 'public/assets/support/shahriar-rafin.jpg')));
    assert.ok(regSrc.includes('<RegistrationSupportBar language={language} />'));
  });

  it('Eliminates multi-attempt Pending reappearance and duplicate Trash rows (PLSCF-2027-F15842 scenario)', () => {
    const engine = new SimPendingTrashEngine([
      {
        invoice_number: 'PLSCF27-MXOFYU20-2689',
        member_key: 'registration:FRM:01734110641:mehnaz',
        registration_id: 'PLSCF-2027-F15842',
        status: 'pending',
        gateway_status: 'processing',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 120,
        is_deleted: true,
        is_trash_superseded: true, // Backfilled duplicate
      },
      {
        invoice_number: 'PLSCF27-MXO98BU0-6562',
        member_key: 'registration:FRM:01734110641:mehnaz',
        registration_id: 'PLSCF-2027-F15842',
        status: 'pending',
        gateway_status: 'processing',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 300,
        is_deleted: true,
        is_trash_superseded: false, // Primary trash row
      },
      {
        invoice_number: 'PLSCF27-MXO8X5X5-4194',
        member_key: 'registration:FRM:01734110641:mehnaz',
        registration_id: 'PLSCF-2027-F15842',
        status: 'pending',
        gateway_status: 'processing',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 310,
        is_deleted: false,
        is_trash_superseded: false,
      },
      {
        invoice_number: 'PLSCF27-MXO8N3T2-1734',
        member_key: 'registration:FRM:01734110641:mehnaz',
        registration_id: 'PLSCF-2027-F15842',
        status: 'pending',
        gateway_status: 'processing',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 320,
        is_deleted: false,
        is_trash_superseded: false,
      },
    ]);

    // Initially: 1 grouped active entry and 1 grouped trash entry
    assert.equal(engine.getActiveMembers().length, 1);
    assert.equal(engine.getTrashEntries().length, 1);

    // Deleting active row moves remaining 2 attempts into Trash without creating a 2nd Trash entry
    const del1 = engine.softDelete('PLSCF27-MXO8X5X5-4194');
    assert.equal(del1.success, true);
    assert.equal(del1.idempotent, false);
    assert.equal(del1.deletedCount, 2);
    assert.equal(engine.getActiveMembers().length, 0);
    assert.equal(engine.getTrashEntries().length, 1);
    assert.equal(engine.auditLogs.length, 1);

    // Repeated delete on same or sibling invoice is strictly idempotent with zero new Trash/audit rows
    const delRepeat = engine.softDelete('PLSCF27-MXO98BU0-6562');
    assert.equal(delRepeat.success, true);
    assert.equal(delRepeat.idempotent, true);
    assert.equal(delRepeat.deletedCount, 0);
    assert.equal(engine.getTrashEntries().length, 1);
    assert.equal(engine.auditLogs.length, 1);

    // Restore cleanly restores all 4 attempts and empties Trash for that member
    const rest = engine.restore('PLSCF27-MXO98BU0-6562');
    assert.equal(rest.success, true);
    assert.equal(rest.restoredCount, 4);
    assert.equal(engine.getTrashEntries().length, 0);
    assert.equal(engine.getActiveMembers().length, 1);
  });

  it('Blocks delete if any sibling attempt is paid, has trx_id, or is actively processing (<15m)', () => {
    const withPaidSibling = new SimPendingTrashEngine([
      {
        invoice_number: 'INV-OLD',
        member_key: 'registration:CUR:S-100',
        registration_id: 'PLSCF-2027-C100',
        status: 'pending',
        gateway_status: 'failed',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 60,
        is_deleted: false,
        is_trash_superseded: false,
      },
      {
        invoice_number: 'INV-PAID',
        member_key: 'registration:CUR:S-100',
        registration_id: 'PLSCF-2027-C100',
        status: 'paid',
        gateway_status: 'successful',
        transaction_id: 'TRX-1',
        promoted_registration_id: 'PLSCF-2027-C100',
        age_minutes: 55,
        is_deleted: false,
        is_trash_superseded: false,
      },
    ]);
    assert.deepEqual(withPaidSibling.softDelete('INV-OLD'), {
      success: false,
      error: 'CANNOT_DELETE_PAID_BOOKING',
    });

    const withActiveProcessingSibling = new SimPendingTrashEngine([
      {
        invoice_number: 'INV-OLD-2',
        member_key: 'registration:CUR:S-101',
        registration_id: 'PLSCF-2027-C101',
        status: 'pending',
        gateway_status: 'cancelled',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 60,
        is_deleted: false,
        is_trash_superseded: false,
      },
      {
        invoice_number: 'INV-ACTIVE-NEW',
        member_key: 'registration:CUR:S-101',
        registration_id: 'PLSCF-2027-C101',
        status: 'pending',
        gateway_status: 'processing',
        transaction_id: null,
        promoted_registration_id: null,
        age_minutes: 3,
        is_deleted: false,
        is_trash_superseded: false,
      },
    ]);
    assert.deepEqual(withActiveProcessingSibling.softDelete('INV-OLD-2'), {
      success: false,
      error: 'PAYMENT_PROCESSING_WAIT_REQUIRED',
    });
  });
});
