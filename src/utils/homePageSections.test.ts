import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HOME_PAGE_SECTIONS,
  reconcileHomePageSections,
  HomePageSectionSetting,
} from '../types';
import { normalizeFeeSettings } from '../services/store';

test('reconcileHomePageSections preserves custom display order and hidden visibility flags', () => {
  const custom: HomePageSectionSetting[] = [
    { id: 'committee', visible: true },
    { id: 'hero', visible: false },
    { id: 'fees', visible: true },
  ];

  const reconciled = reconcileHomePageSections(custom);

  assert.equal(reconciled.length, DEFAULT_HOME_PAGE_SECTIONS.length);
  assert.deepEqual(reconciled[0], { id: 'committee', visible: true });
  assert.deepEqual(reconciled[1], { id: 'hero', visible: false });
  assert.deepEqual(reconciled[2], { id: 'fees', visible: true });
  // Remaining default sections are appended as visible without losing custom items
  const remaining = reconciled.slice(3);
  assert.equal(remaining.every((item) => item.visible === true), true);
});

test('normalizeFeeSettings preserves homePageSections persisted in Supabase system_settings', () => {
  const customSections = DEFAULT_HOME_PAGE_SECTIONS.map((s) =>
    s.id === 'countdown' || s.id === 'gallery' ? { ...s, visible: false } : s
  );

  const normalized = normalizeFeeSettings({
    homePageSections: customSections,
  });

  const countdown = normalized.homePageSections?.find((s) => s.id === 'countdown');
  const gallery = normalized.homePageSections?.find((s) => s.id === 'gallery');
  const hero = normalized.homePageSections?.find((s) => s.id === 'hero');

  assert.equal(countdown?.visible, false);
  assert.equal(gallery?.visible, false);
  assert.equal(hero?.visible, true);
});

test('Individual Public Visibility & Receipt Controls toggle is completely independent from Financial Transparency Dashboard', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { resolveFinancialHomepageOrder } = await import('./centralFinanceRules');

  // Legacy saved settings where financials was turned off must still reconcile individualPublicVisibility as visible: true
  const legacySaved: HomePageSectionSetting[] = [
    { id: 'hero', visible: true },
    { id: 'financials', visible: false },
  ];
  const reconciledLegacy = reconcileHomePageSections(legacySaved);
  assert.equal(reconciledLegacy.find((s) => s.id === 'financials')?.visible, false);
  assert.equal(reconciledLegacy.find((s) => s.id === 'individualPublicVisibility')?.visible, true);

  // Toggling financials vs individualPublicVisibility preserves independent state through normalizeFeeSettings
  const mixedSections = DEFAULT_HOME_PAGE_SECTIONS.map((s) => {
    if (s.id === 'financials') return { ...s, visible: true };
    if (s.id === 'individualPublicVisibility') return { ...s, visible: false };
    return s;
  });
  const normalized = normalizeFeeSettings({ homePageSections: mixedSections });
  assert.equal(normalized.homePageSections?.find((s) => s.id === 'financials')?.visible, true);
  assert.equal(
    normalized.homePageSections?.find((s) => s.id === 'individualPublicVisibility')?.visible,
    false
  );

  // Reordering individualPublicVisibility independently updates REPLACE_FINANCIALS_SLOT order without affecting financials
  const reordered = mixedSections.filter((s) => s.id !== 'individualPublicVisibility');
  reordered.splice(1, 0, { id: 'individualPublicVisibility', visible: false });
  assert.equal(resolveFinancialHomepageOrder('REPLACE_FINANCIALS_SLOT', reordered), 1);

  const adminSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/AdminDashboard.tsx'), 'utf8');
  const homeSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/HomePage.tsx'), 'utf8');

  assert.ok(adminSrc.includes("individualPublicVisibility:"));
  assert.ok(adminSrc.includes('Individual Public Visibility & Receipt Controls'));
  assert.ok(homeSrc.includes("section.id === 'individualPublicVisibility'"));

  // Confirm PublicFinancialTransparencySection is no longer nested inside the 'financials' div
  const financialsIdx = homeSrc.indexOf("getHomePageSectionStyle('financials')");
  const nextSectionIdx = homeSrc.indexOf('LATEST NOTICES PREVIEW', financialsIdx);
  const financialsBlock = homeSrc.slice(financialsIdx, nextSectionIdx);
  assert.ok(financialsBlock.includes('<FinancialTransparencyDashboard'));
  assert.equal(financialsBlock.includes('<PublicFinancialTransparencySection'), false);
});
