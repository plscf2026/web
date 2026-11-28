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
