import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeFeeSettings,
  normalizeRegistrationStatsFilters,
  normalizeManualRegistrationStats,
} from '../services/store';
import { normalizePublicReunionStats } from '../services/reunionStatsService';

test('Registration Stats Governance: normalizeFeeSettings provides safe defaults', () => {
  const settings = normalizeFeeSettings({});
  assert.equal(settings.registrationStatsVisible, true);
  assert.equal(settings.registrationStatsMode, 'automatic');
  assert.deepEqual(settings.registrationStatsFilters, {
    totalRegistered: true,
    paidParticipants: false,
    totalStudents: true,
    formerStudents: true,
    currentStudents: true,
    guardians: true,
    batchesRepresented: true,
  });
  assert.deepEqual(settings.manualRegistrationStats, {
    totalRegistered: 0,
    paidParticipants: 0,
    totalStudents: 0,
    formerStudents: 0,
    currentStudents: 0,
    guardians: 0,
    batchesRepresented: 0,
  });
});

test('Registration Stats Governance: manual & automatic modes are mutually exclusive', () => {
  const manualSettings = normalizeFeeSettings({
    registrationStatsVisible: false,
    registrationStatsMode: 'manual',
    manualRegistrationStats: {
      totalRegistered: 250,
      paidParticipants: 210,
      totalStudents: 220,
      formerStudents: 150,
      currentStudents: 70,
      guardians: 30,
      batchesRepresented: 42,
    },
  });
  assert.equal(manualSettings.registrationStatsVisible, false);
  assert.equal(manualSettings.registrationStatsMode, 'manual');
  assert.equal(manualSettings.manualRegistrationStats?.totalRegistered, 250);
  assert.equal(manualSettings.manualRegistrationStats?.paidParticipants, 210);

  const invalidMode = normalizeFeeSettings({
    registrationStatsMode: 'both' as any,
  });
  assert.equal(invalidMode.registrationStatsMode, 'automatic');
});

test('Registration Stats Governance: manual stats sanitize negative/non-integer inputs', () => {
  const sanitized = normalizeManualRegistrationStats({
    totalRegistered: -5,
    paidParticipants: 12.9,
    totalStudents: Number.NaN,
    formerStudents: 999999999,
  });
  assert.equal(sanitized.totalRegistered, 0);
  assert.equal(sanitized.paidParticipants, 12);
  assert.equal(sanitized.totalStudents, 0);
  assert.equal(sanitized.formerStudents, 10000000);

  const filters = normalizeRegistrationStatsFilters({
    paidParticipants: true,
    guardians: false,
  });
  assert.equal(filters.paidParticipants, true);
  assert.equal(filters.guardians, false);
  assert.equal(filters.totalRegistered, true);
});

test('Registration Stats Governance: ReunionStatsService normalizes paid_participants and unpaid_participants', () => {
  const stats = normalizePublicReunionStats({
    total_registered: 20,
    paid_participants: 20,
    unpaid_participants: 3,
    total_students: 18,
    former_students: 15,
    current_students: 3,
    guardians: 2,
    batches_represented: 11,
    updated_at: '2026-11-30T00:00:00Z',
  });
  assert.ok(stats);
  assert.equal(stats.paidParticipants, 20);
  assert.equal(stats.unpaidParticipants, 3);
  assert.equal(stats.totalRegistered, 20);
});

test('Registration Stats Governance: SQL migration enforces Super Admin auth and isolated settings storage', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20270411000000_registration_stats_governance_control.sql'),
    'utf8'
  );
  assert.match(sql, /rpc_get_public_reunion_stats/);
  assert.match(sql, /paid_participants/);
  assert.match(sql, /unpaid_participants/);
  assert.match(sql, /registrationStatsVisible/);
  assert.match(sql, /registrationStatsMode/);
  assert.match(sql, /registrationStatsFilters/);
  assert.match(sql, /manualRegistrationStats/);
  assert.match(sql, /super_admin/);
  assert.match(sql, /v_stats_mode NOT IN \('automatic', 'manual'\)/);
});

test('Registration Stats Governance: incomplete stats payloads are rejected to prevent temporary zero flickers', () => {
  assert.equal(normalizePublicReunionStats({}), null);
  assert.equal(normalizePublicReunionStats({ updated_at: '2026-11-30T00:00:00Z' }), null);
  assert.equal(normalizePublicReunionStats({ guardians: 2 }), null);
});

test('Registration Stats Governance: HomePage waits for governance & automatic stats and isolates Manual Mode', () => {
  const homeSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/components/HomePage.tsx'),
    'utf8'
  );
  assert.match(homeSrc, /if \(!isGovernanceReady\)/);
  assert.match(homeSrc, /if \(!isManualMode && !autoStats\)/);
  assert.match(homeSrc, /formatStatCount\(card\.value, isManualMode\)/);

  const govSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/services/governanceSettingsService.ts'),
    'utf8'
  );
  assert.match(govSrc, /fetchVersion < this\.stateVersion/);

  const statsSrc = fs.readFileSync(
    path.join(process.cwd(), 'src/services/reunionStatsService.ts'),
    'utf8'
  );
  assert.match(statsSrc, /seq < this\.latestAppliedSeq/);
});
