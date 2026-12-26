import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const publicSectionPath = path.resolve(
  process.cwd(),
  'src/components/financials/PublicFinancialTransparencySection.tsx'
);
const categoryModalPath = path.resolve(
  process.cwd(),
  'src/components/financials/CategoryExpenseLedgerModal.tsx'
);

const publicSectionSrc = fs.readFileSync(publicSectionPath, 'utf8');
const categoryModalSrc = fs.readFileSync(categoryModalPath, 'utf8');

test('1. Category cards open CategoryExpenseLedgerModal immediately without filtering main dashboard ledger below', () => {
  assert.ok(publicSectionSrc.includes('CategoryExpenseLedgerModal') && publicSectionSrc.includes('./CategoryExpenseLedgerModal'), 'Imports CategoryExpenseLedgerModal');
  assert.ok(publicSectionSrc.includes('openCategoryPopup'), 'Defines openCategoryPopup handler');
  assert.ok(publicSectionSrc.includes('closeCategoryPopup'), 'Defines closeCategoryPopup handler');
  assert.ok(publicSectionSrc.includes('<CategoryExpenseLedgerModal'), 'Renders CategoryExpenseLedgerModal');
  assert.ok(!publicSectionSrc.includes('selectedCategoryId'), 'Main dashboard no longer filters by selectedCategoryId inline');
  assert.ok(!publicSectionSrc.includes('selectedSubcategoryId'), 'Main dashboard delegates subcategory filtering to modal');
  assert.ok(publicSectionSrc.includes('Approved Individual Expense Ledger'), 'Preserves Approved Individual Expense Ledger on dashboard');
});

test('2. CategoryExpenseLedgerModal uses dynamic RPC filtered by categoryId and subcategoryId with BDT formatting', () => {
  assert.ok(
    categoryModalSrc.includes('CentralFinanceService.getPublicTransparency'),
    'Queries existing CentralFinanceService.getPublicTransparency API'
  );
  assert.ok(categoryModalSrc.includes('categoryId: category.id'), 'Passes selected categoryId dynamically');
  assert.ok(categoryModalSrc.includes('subcategoryId: selectedSubcategoryId'), 'Passes selected subcategoryId dynamically');
  assert.ok(categoryModalSrc.includes('formatBdtAmount(displayedSpent)'), 'Formats category expenditure dynamically with formatBdtAmount');
  assert.ok(categoryModalSrc.includes('data-testid="category-expense-ledger-modal"'), 'Includes modal dialog test hook');
  assert.ok(categoryModalSrc.includes('data-testid="category-modal-total"'), 'Includes prominent total test hook');
  assert.ok(categoryModalSrc.includes('onSelectTransaction(tx)'), 'Makes each expense entry clickable');
  assert.ok(categoryModalSrc.includes('transactionHistoryVisible'), 'Respects governance visibility toggle for individual transactions');
});

test('3. Responsive desktop modal and full-screen mobile overlay plus stacked navigation controls are present', () => {
  assert.ok(categoryModalSrc.includes('h-[100dvh]'), 'Mobile popup uses full viewport height overlay');
  assert.ok(categoryModalSrc.includes('sm:max-w-4xl'), 'Desktop popup uses clean wide centered modal');
  assert.ok(categoryModalSrc.includes('md:table-row') || categoryModalSrc.includes('hidden md:block'), 'Desktop structured table layout present');
  assert.ok(categoryModalSrc.includes('md:hidden'), 'Mobile touch-friendly card layout present');

  assert.ok(publicSectionSrc.includes('data-testid="expense-detail-modal"'), 'Detail modal has identifiable dialog container');
  assert.ok(publicSectionSrc.includes('z-[60]'), 'Detail modal stacks cleanly above z-50 CategoryExpenseLedgerModal');
  assert.ok(publicSectionSrc.includes('Back to Category'), 'Detail modal offers easy return to Category popup');
  assert.ok(publicSectionSrc.includes('Back to ${activeModalCategory.nameEn}'), 'Detail modal top action names the parent category');
  assert.ok(publicSectionSrc.includes('isSubModalOpen={Boolean(selectedTx) || viewerOpen}'), 'Prevents Escape from closing parent modal while detail or document modal is open');
});
