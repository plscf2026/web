import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  COMMITTEE_CSV_HEADERS,
  analyzeCommitteeCsvRows,
  generateCommitteeCsvTemplate,
  normalizeCommitteePhone,
  parseCommitteeCsv,
} from './committeeCsv';
import { rowToMember } from '../services/committeeService';
import { CommitteeMember, OrganizingSubCommittee } from '../types';

test('1. CSV Template includes UTF-8 BOM and exact required column headers', () => {
  const tpl = generateCommitteeCsvTemplate();
  assert.ok(tpl.startsWith('\uFEFF'));
  const firstLine = tpl.replace(/^\uFEFF/, '').split('\n')[0];
  assert.equal(firstLine, COMMITTEE_CSV_HEADERS.join(','));
  // Verify parsing template yields both English & Bangla sample rows with intact leading zeros
  const parsed = parseCommitteeCsv(tpl);
  assert.equal(parsed.headerError, undefined);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].phone_number, '01711000001');
  assert.equal(parsed.rows[1].full_name, 'মোঃ রাসেল আহমেদ');
  assert.equal(parsed.rows[1].phone_number, '01812000002');
});

test('2. CSV Parser preserves Excel leading apostrophe phone numbers, quoted commas, and UTF-8 Bangla', () => {
  const csv = [
    '\uFEFFfull_name,batch,year,phone_number,sub_committee,designation,responsibility',
    '"Sadia Afrin","SSC 2010",2010,\'01911223344,"Food & Refreshment","Member","Handles lunch, water, and tea"',
    '"তানভীর হাসান","SSC 2014",2014,+8801712345678,"Media & PR","Coordinator","ফটোগ্রাফি এবং প্রচার কার্যক্রম"',
  ].join('\n');

  const parsed = parseCommitteeCsv(csv);
  assert.equal(parsed.headerError, undefined);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].phone_number, '01911223344');
  assert.equal(parsed.rows[0].responsibility, 'Handles lunch, water, and tea');
  assert.equal(parsed.rows[1].phone_number, '+8801712345678');
  assert.equal(parsed.rows[1].sub_committee, 'Media & PR');
});

test('3. Phone normalization unifies BD formats consistently', () => {
  assert.equal(normalizeCommitteePhone('01712345678'), '01712345678');
  assert.equal(normalizeCommitteePhone('+8801712345678'), '01712345678');
  assert.equal(normalizeCommitteePhone('8801712345678'), '01712345678');
  assert.equal(normalizeCommitteePhone('01712-345678'), '01712345678');
});

test('4. CSV Analyzer detects auto-created sub-committees, reuses case-insensitive existing ones, and flags duplicates', () => {
  const existingSubs: OrganizingSubCommittee[] = [
    {
      id: 'SUB-FOOD',
      committeeId: 'ORG-CENTRAL',
      name: 'Food & Refreshment',
      description: '',
      order: 1,
      isVisible: true,
      isActive: true,
    },
  ];

  const existingMembers: CommitteeMember[] = [
    {
      id: 'COM-101',
      committeeId: 'ORG-CENTRAL',
      subCommitteeId: 'SUB-FOOD',
      name: 'Karim Uddin',
      role: 'Member',
      designation: 'Member',
      desc: 'Existing',
      img: '',
      order: 1,
      phone: '01711000001',
      isActive: true,
      isVisible: true,
    },
  ];

  const parsed = parseCommitteeCsv(
    [
      'full_name,batch,year,phone_number,sub_committee,designation,responsibility',
      'Karim Uddin,2005,2005,+8801711000001,food & refreshment,Convenor,Food ops',
      'Nusrat Jahan,2015,2015,01822000009,Stage & Cultural,Lead,Stage coordination',
      'Rafiq Islam,2008,2008,01933000008,STAGE & CULTURAL,Member,Sound check',
      ',2010,2010,01611000007,Media,Member,Missing name should fail',
    ].join('\n')
  );

  const analysis = analyzeCommitteeCsvRows(
    parsed.rows,
    existingMembers,
    existingSubs,
    'ORG-CENTRAL',
    'skip'
  );

  assert.equal(analysis.totalRows, 4);
  assert.equal(analysis.duplicateCount, 1);
  assert.equal(analysis.errorCount, 1);
  assert.equal(analysis.validCount, 3);
  assert.deepEqual(analysis.existingSubCommitteesMatched, ['Food & Refreshment']);
  assert.deepEqual(analysis.newSubCommittees, ['Stage & Cultural', 'Media']);
  assert.equal(analysis.rows[0].isDuplicate, true);
  assert.equal(analysis.rows[0].action, 'skip');
  assert.equal(analysis.rows[0].matchedSubCommitteeId, 'SUB-FOOD');
  assert.equal(analysis.rows[3].isValid, false);
});

test('5. rowToMember strips private phone/email PII when includePrivate=false for public API views', () => {
  const dbRow = {
    id: 'COM-900',
    committee_id: 'ORG-CENTRAL',
    sub_committee_id: 'SUB-1',
    name: 'Test Leader',
    role: 'Secretary',
    designation: 'Secretary',
    description: 'Logistics',
    responsibility: 'Logistics',
    batch: '2004',
    year: '2004',
    phone: '01799999999',
    email: 'secret@example.com',
    image_url: '',
    display_order: 1,
    is_active: true,
    is_featured: false,
    is_visible: true,
  };

  const publicMember = rowToMember(dbRow, false);
  assert.equal(publicMember.phone, undefined);
  assert.equal(publicMember.email, undefined);

  const adminMember = rowToMember(dbRow, true);
  assert.equal(adminMember.phone, '01799999999');
  assert.equal(adminMember.email, 'secret@example.com');
});

test('6. Migration 20270518000000 & rollback enforce PII privacy, hierarchy FKs, RLS, and atomic CSV RPC', () => {
  const migrationPath = path.resolve(
    process.cwd(),
    'supabase/migrations/20270518000000_advanced_committee_management.sql'
  );
  const rollbackPath = path.resolve(
    process.cwd(),
    'supabase/rollback/20270518000000_rollback.sql'
  );

  const sql = fs.readFileSync(migrationPath, 'utf8');
  const rollbackSql = fs.readFileSync(rollbackPath, 'utf8');

  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.organizing_committees'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.organizing_sub_committees'));
  assert.ok(sql.includes('uq_organizing_sub_committees_parent_name'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "organizing_committee_members_select_all"'));
  assert.ok(sql.includes('DROP POLICY IF EXISTS "organizing_committee_members_write_all"'));
  assert.ok(sql.includes('CREATE OR REPLACE VIEW public.organizing_committee_members_public'));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_get_public_committee_directory()'));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_admin_bulk_import_committee_members('));
  assert.ok(sql.includes('public.current_admin_role() IS NOT NULL'));

  assert.ok(rollbackSql.includes('DROP FUNCTION IF EXISTS public.rpc_admin_bulk_import_committee_members'));
  assert.ok(rollbackSql.includes('DROP TABLE IF EXISTS public.organizing_sub_committees CASCADE'));
  assert.ok(rollbackSql.includes('DROP TABLE IF EXISTS public.organizing_committees CASCADE'));
});
