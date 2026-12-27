import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { validateStudentImage } from '../services/studentPhotoStorageService';

const ROOT = path.resolve(process.cwd());

describe('Photo Auto-Resize & All Bookings Photo Change Fixes', () => {
  it('validateStudentImage preserves 5 MB default cap while allowing >5 MB JPEG/PNG/WebP when allowOversizedForCompression is true', async () => {
    const sixMb = new Uint8Array(6 * 1024 * 1024);
    sixMb[0] = 0xff;
    sixMb[1] = 0xd8;
    sixMb[2] = 0xff;
    sixMb[3] = 0xe0;
    const largeJpeg = new Blob([sixMb], { type: 'image/jpeg' });

    const strictRes = await validateStudentImage(largeJpeg);
    assert.equal(strictRes.valid, false);
    assert.match(strictRes.error || '', /5 MB/i);

    const resizableRes = await validateStudentImage(largeJpeg, {
      allowOversizedForCompression: true,
    });
    assert.equal(resizableRes.valid, true);

    const twentySixMb = new Uint8Array(26 * 1024 * 1024);
    twentySixMb[0] = 0xff;
    twentySixMb[1] = 0xd8;
    twentySixMb[2] = 0xff;
    const hugeJpeg = new Blob([twentySixMb], { type: 'image/jpeg' });
    const hugeRes = await validateStudentImage(hugeJpeg, {
      allowOversizedForCompression: true,
    });
    assert.equal(hugeRes.valid, false);
    assert.match(hugeRes.error || '', /25 MB/i);
  });

  it('fileValidation auto-resizes oversized registration photos instead of failing at 5 MB', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/utils/fileValidation.ts'), 'utf8');
    assert.ok(src.includes('AUTO_RESIZE_TRIGGER_BYTES'));
    assert.ok(src.includes('renderResizedDataUrl'));
    assert.ok(!src.includes('Image files must be smaller than 5 MB.'));
  });

  it('Migration 20270608000000 fixes rpc_update_student_photo admin_audit_logs target_type/target_id and syncs manual_registrations', () => {
    const sql = fs.readFileSync(
      path.join(ROOT, 'supabase/migrations/20270608000000_fix_rpc_update_student_photo_and_audit_logs.sql'),
      'utf8'
    );
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.rpc_update_student_photo\(/);
    assert.match(sql, /target_type,\s*target_id/);
    assert.match(sql, /'registrations_2027'/);
    assert.match(sql, /UPDATE public\.manual_registrations/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.rpc_update_student_photo\(TEXT, TEXT, TEXT, TEXT\) TO authenticated, service_role;/);
  });

  it('AdminStudentPhotoModal, AdminEditAttendeeModal, and StudentPhotoStorageService handle errors, cache clearing, and row switching cleanly', () => {
    const modalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/admin/photos/AdminStudentPhotoModal.tsx'),
      'utf8'
    );
    const editModalSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/admin/AdminEditAttendeeModal.tsx'),
      'utf8'
    );
    const serviceSrc = fs.readFileSync(
      path.join(ROOT, 'src/services/studentPhotoStorageService.ts'),
      'utf8'
    );
    const dashboardSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/AdminDashboard.tsx'),
      'utf8'
    );

    assert.ok(modalSrc.includes('useEffect'));
    assert.ok(modalSrc.includes('allowOversizedForCompression: true'));
    assert.ok(editModalSrc.includes('allowOversizedForCompression: true'));
    assert.ok(editModalSrc.includes('skipCompression: true'));
    assert.ok(serviceSrc.includes('rpcData.success === false'));
    assert.ok(serviceSrc.includes('SupabaseService.clearRegistrationCache()'));
    assert.ok(dashboardSrc.includes('key={selectedStudentForPhoto.id}'));
  });
});
