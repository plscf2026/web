import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('20270506 RLS hardening migration locks down all 7 permissive tables without breaking public reads or service_role', () => {
  const sql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20270506000000_rls_and_reconciler_security_hardening.sql'),
    'utf8'
  );
  const rollbackSql = fs.readFileSync(
    path.join(ROOT, 'supabase/rollback/20270506000000_rollback.sql'),
    'utf8'
  );

  assert.ok(sql.includes('BEGIN;') && sql.includes('COMMIT;'));
  assert.ok(rollbackSql.includes('BEGIN;') && rollbackSql.includes('COMMIT;'));

  // 1. guardian_registrations_2027 rogue anon/open policies removed
  assert.ok(sql.includes('DROP POLICY IF EXISTS "guardian_reg_anon_all" ON public.guardian_registrations_2027'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "guardian_reg_anon_read" ON public.guardian_registrations_2027'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "guardian_reg_auth_all" ON public.guardian_registrations_2027'));

  // 2. gallery_media writes restricted to admins, anon SELECT preserved (not dropped)
  assert.ok(sql.includes('DROP POLICY IF EXISTS "gallery_media_anon_write" ON public.gallery_media'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "gallery_media_auth_write" ON public.gallery_media'));
  assert.ok(sql.includes('CREATE POLICY "gallery_media_admin_write"'));
  assert.equal(sql.includes('DROP POLICY IF EXISTS "gallery_media_anon_read"'), false);

  // 3. organizing_committee_* writes restricted to admins, public SELECT preserved
  assert.ok(sql.includes('DROP POLICY IF EXISTS "organizing_committee_members_write_all" ON public.organizing_committee_members'));
  assert.ok(sql.includes('CREATE POLICY "organizing_committee_members_admin_write"'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "organizing_committee_settings_write_all" ON public.organizing_committee_settings'));
  assert.ok(sql.includes('CREATE POLICY "organizing_committee_settings_admin_write"'));
  assert.equal(sql.includes('DROP POLICY IF EXISTS "organizing_committee_members_select_all"'), false);

  // 4. staff_accounts anon SELECT removed; scoped to authenticated own row or admin
  assert.ok(sql.includes('DROP POLICY IF EXISTS "staff_profile_read_own_or_admin" ON public.staff_accounts'));
  assert.ok(sql.includes('auth_user_id = auth.uid()'));
  assert.ok(sql.includes('TO authenticated'));

  // 5. donations_2027 direct anon INSERT removed
  assert.ok(sql.includes('DROP POLICY IF EXISTS "donations_insert_2027" ON public.donations_2027'));

  // 6. registrations_2026 public INSERT & broad SELECT removed
  assert.ok(sql.includes('DROP POLICY IF EXISTS "public_insert_registration_2026" ON public.registrations_2026'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "Allow single ticket lookup by ID and Mobile" ON public.registrations_2026'));

  // Zero row deletions in security hardening migration
  assert.equal(/\bDELETE\s+FROM\b/i.test(sql), false, 'Security hardening migration must not delete rows');
});

test('verify-payment Edge Function references admin_accounts rather than nonexistent admin_users', () => {
  const edgeSrc = fs.readFileSync(
    path.join(ROOT, 'supabase/functions/verify-payment/index.ts'),
    'utf8'
  );
  assert.equal(edgeSrc.includes("from('admin_users')"), false, 'Must not query nonexistent admin_users table');
  assert.ok(edgeSrc.includes("from('admin_accounts')"), 'Must verify against admin_accounts');
});
