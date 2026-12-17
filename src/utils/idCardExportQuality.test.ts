import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  HIGH_RES_CARD_WIDTH,
  HIGH_RES_CARD_HEIGHT,
  prepareSvgForHighResRasterization,
  buildOfficialCardSvg,
} from './officialCardTemplates';
import { renderGuestCardSvg, extractGuestSequenceNumber } from './guestCardTemplate';
import type { GuestCard } from '../types/guest';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const TEMPLATE_FILES = [
  'src/assets/cards/Student_Card.svg',
  'src/assets/cards/Alumni_Card_template.svg',
  'src/assets/cards/parents_card.svg',
  'src/assets/cards/studentCardSvgRaw.ts',
  'src/assets/cards/alumniCardSvgRaw.ts',
  'src/assets/cards/parentCardSvgRaw.ts',
  'src/utils/guestCardTemplate.ts',
  'src/utils/staffCardTemplate.ts',
];

test('1. Golden laurels in all 8 card template sources are unfiltered vectors with shadow-only relief behind them', () => {
  for (const relPath of TEMPLATE_FILES) {
    const rawContent = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    const content = relPath.endsWith('.svg') ? rawContent : rawContent.replace(/\\"/g, '"');

    assert.ok(
      content.includes('id="laurel-relief"'),
      `${relPath} must keep #laurel-relief shadow definition`
    );

    const reliefFilterMatch = content.match(/<filter id="laurel-relief"[\s\S]*?<\/filter>/);
    assert.ok(reliefFilterMatch, `${relPath} must define #laurel-relief filter`);
    assert.ok(
      !reliefFilterMatch[0].includes('SourceGraphic'),
      `${relPath} #laurel-relief filter must be shadow-only (no SourceGraphic merge that rasterizes golden laurels into an offscreen filter bitmap)`
    );

    const reliefGroupMatch = content.match(
      /<g\b[^>]*filter="url\(#laurel-relief\)"[^>]*>([\s\S]*?)<\/g>/
    );
    assert.ok(reliefGroupMatch, `${relPath} must render a dedicated #laurel-relief shadow group`);
    assert.ok(
      !reliefGroupMatch[1].includes('id="laurel-left"') &&
        !reliefGroupMatch[1].includes('id="laurel-right"'),
      `${relPath} must not wrap #laurel-left or #laurel-right inside filter="url(#laurel-relief)"`
    );

    assert.ok(
      content.includes('id="laurel-left"') && content.includes('id="laurel-right"'),
      `${relPath} must still render crisp vector #laurel-left and #laurel-right`
    );
  }
});

test('2. High-res export targets >= 300 DPI equivalent (1800x2700 for 60mm x 90mm) and normalizes physical mm dimensions before rasterization', () => {
  assert.equal(HIGH_RES_CARD_WIDTH, 1800);
  assert.equal(HIGH_RES_CARD_HEIGHT, 2700);

  const dpiX = (HIGH_RES_CARD_WIDTH / 60) * 25.4;
  const dpiY = (HIGH_RES_CARD_HEIGHT / 90) * 25.4;
  assert.ok(dpiX >= 300 && dpiY >= 300, `Expected >= 300 DPI, got ${dpiX.toFixed(1)}x${dpiY.toFixed(1)}`);

  const studentSvg = buildOfficialCardSvg({
    cardType: 'student',
    name: 'Hasib Hossain',
    classOrBatch: '9',
    yearOrSession: '2027',
    mobile: '01712187359',
    token: 'TOK123',
    registrationId: 'PLSCF-2027-C83541',
    cardSerialFormatted: '00450',
    uniqueId: 'student_quality_1',
  });

  assert.ok(studentSvg.includes('width="60mm"'), 'Display SVG preserves original 60mm width');
  assert.ok(studentSvg.includes('height="90mm"'), 'Display SVG preserves original 90mm height');

  const rasterSvg = prepareSvgForHighResRasterization(studentSvg);
  assert.ok(rasterSvg.includes('width="1800"'), 'Raster SVG sets explicit 1800px width');
  assert.ok(rasterSvg.includes('height="2700"'), 'Raster SVG sets explicit 2700px height');
  assert.ok(rasterSvg.includes('viewBox="0 0 900 1350"'), 'Raster SVG preserves card viewBox');
});

test('3. Student, Alumni, and Parent SVGs render clean unfiltered laurel vectors alongside relief shadow', () => {
  const configs = [
    {
      cardType: 'student' as const,
      name: 'Student Test',
      classOrBatch: '10',
      yearOrSession: '2027',
      mobile: '01711111111',
      token: 'TOK1',
      registrationId: 'PLSCF-2027-C11111',
      cardSerialFormatted: '00451',
      uniqueId: 'q_student',
    },
    {
      cardType: 'alumni' as const,
      name: 'Alumni Test',
      classOrBatch: '2010',
      yearOrSession: 'Class 10',
      mobile: '01722222222',
      token: 'TOK2',
      registrationId: 'PLSCF-2027-F22222',
      cardSerialFormatted: '00452',
      uniqueId: 'q_alumni',
    },
    {
      cardType: 'parent' as const,
      name: 'Guardian Test',
      classOrBatch: 'Guardian',
      yearOrSession: '2027',
      mobile: '01733333333',
      token: 'TOK3',
      registrationId: 'PLSCF-2027-G33333',
      cardSerialFormatted: '00453',
      uniqueId: 'q_parent',
    },
  ];

  for (const cfg of configs) {
    const svg = buildOfficialCardSvg(cfg);
    assert.ok(
      svg.includes(`filter="url(#laurel-relief_${cfg.uniqueId})"`),
      `${cfg.cardType} keeps namespaced relief shadow layer`
    );
    assert.ok(svg.includes('id="laurel-left"'), `${cfg.cardType} keeps #laurel-left`);
    assert.ok(svg.includes('id="laurel-right"'), `${cfg.cardType} keeps #laurel-right`);
    assert.ok(
      svg.includes(`>${cfg.cardSerialFormatted}</text>`),
      `${cfg.cardType} renders assigned 5-digit Card Serial No. value`
    );
  }
});

test('4. Guest, Staff, and Official export pipelines await fonts/image decode, rasterize at 1800x2700, and embed lossless SLOW PDF images', () => {
  const officialTs = fs.readFileSync(path.join(ROOT, 'src/utils/officialCardTemplates.ts'), 'utf8');
  const guestTs = fs.readFileSync(path.join(ROOT, 'src/utils/guestCardGenerator.ts'), 'utf8');
  const staffTs = fs.readFileSync(path.join(ROOT, 'src/utils/staffCardGenerator.ts'), 'utf8');
  const badgeTsx = fs.readFileSync(path.join(ROOT, 'src/components/idcard/OfficialCardBadge.tsx'), 'utf8');

  assert.ok(officialTs.includes('generateOfficialCardJpg'), 'Exports lossless/high-quality JPG generator');
  assert.ok(officialTs.includes('fonts?.ready'), 'Official rasterizer awaits document.fonts.ready');
  assert.ok(officialTs.includes("'SLOW'"), 'Official PDF uses lossless SLOW PNG deflate');
  assert.ok(officialTs.includes('imgEl.decode'), 'Print helper awaits image decode before printing');

  assert.ok(guestTs.includes('HIGH_RES_CARD_WIDTH'), 'Guest PNG export uses HIGH_RES_CARD_WIDTH (1800)');
  assert.ok(guestTs.includes('HIGH_RES_CARD_HEIGHT'), 'Guest PNG export uses HIGH_RES_CARD_HEIGHT (2700)');
  assert.ok(guestTs.includes('prepareSvgForHighResRasterization'), 'Guest export normalizes mm SVG size');
  assert.ok(guestTs.includes('fonts?.ready'), 'Guest rasterizer awaits document.fonts.ready');
  assert.ok(!guestTs.includes("'FAST'"), 'Guest PDF must not use FAST compression');

  assert.ok(staffTs.includes('HIGH_RES_CARD_WIDTH'), 'Staff PNG export uses HIGH_RES_CARD_WIDTH (1800)');
  assert.ok(staffTs.includes('HIGH_RES_CARD_HEIGHT'), 'Staff PNG export uses HIGH_RES_CARD_HEIGHT (2700)');
  assert.ok(staffTs.includes('prepareSvgForHighResRasterization'), 'Staff export normalizes mm SVG size');
  assert.ok(staffTs.includes('fonts?.ready'), 'Staff rasterizer awaits document.fonts.ready');
  assert.ok(!staffTs.includes("'FAST'"), 'Staff PDF must not use FAST compression');

  assert.ok(
    badgeTsx.includes("cardData.cardSerialFormatted || ''"),
    'OfficialCardBadge cardAssetSignature invalidates cached exports when serial updates'
  );
});

test('5. Guest Gate Pass shared template renders GUEST PASS heading, dynamic zero-padded Guest Number, and 28–29 JAN 2027 across existing & future passes', () => {
  const sampleQr = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

  const numbers = ['0001', '0002', '0003'];
  for (const seq of numbers) {
    const card: GuestCard = {
      id: `GUEST-${seq}`,
      batchId: 'BATCH-2027-001',
      regNumber: `PLSCF-GST-2027-${seq}`,
      token: `GST-TOK-${seq}`,
      cardSerialNumber: 700 + Number(seq),
      qrPayload: JSON.stringify({ type: 'GUEST', id: `GUEST-${seq}` }),
      category: 'Honorary Guest',
      status: 'ACTIVE',
      isActivated: true,
      generationDate: '2026-12-17T00:00:00Z',
      createdAt: '2026-12-17T00:00:00Z',
    };

    assert.equal(extractGuestSequenceNumber(card), seq);

    const svg = renderGuestCardSvg(card, sampleQr);
    assert.ok(svg.includes('>GUEST PASS</text>'), `GUEST-${seq} heading must be GUEST PASS`);
    assert.ok(!svg.includes(`GUEST-${seq} - GUEST PASS`), `GUEST-${seq} must not show prefixed heading`);
    assert.ok(svg.includes('>Guest Number</text>'), 'Label must be Guest Number');
    assert.ok(!svg.includes('>Guest Type</text>'), 'Guest Type label must be removed from card display');
    assert.ok(svg.includes(`>${seq}</text>`), `Guest Number value ${seq} must preserve leading zeros`);
    assert.ok(!svg.includes('Honorary Guest'), 'Database category stays hidden from card display');
    assert.equal(card.category, 'Honorary Guest', 'Database category property stays untouched');
    assert.ok(svg.includes('>28–29 JAN 2027</text>'), 'Program Date must be 28–29 JAN 2027');
    assert.ok(!svg.includes('22-23 JAN 2027'), 'Legacy Program Date must not appear');
  }

  const guestGenSrc = fs.readFileSync(path.join(ROOT, 'src/utils/guestCardGenerator.ts'), 'utf8');
  const guestTabSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/admin/guest/GuestManagementTab.tsx'),
    'utf8'
  );
  const guestServiceSrc = fs.readFileSync(path.join(ROOT, 'src/services/guestService.ts'), 'utf8');

  assert.ok(guestGenSrc.includes('generateGuestCardJpg'), 'Guest generator exposes high-res JPG export');
  assert.ok(guestGenSrc.includes('printGuestCard'), 'Guest generator exposes decoded print helper');
  assert.ok(guestTabSrc.includes('generateGuestCardSvg'), 'Guest tab renders live SVG preview');
  assert.ok(guestTabSrc.includes('printGuestCard'), 'Guest tab wires Print button');
  assert.ok(
    guestServiceSrc.includes('cardsRes.data.map((c: any) => this.fromDbRow(c))'),
    'Guest syncWithSupabase maps full row including cardSerialNumber via fromDbRow'
  );
});
