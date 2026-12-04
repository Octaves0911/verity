import { expect, test } from '@playwright/test';
import { expectNoViolations } from './axe';

test('workbooks show as cards with a preview, and can be searched, renamed and opened', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Verity' })).toBeVisible();
  await expect(page.getByText('No workbooks yet')).toBeVisible();

  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Blank workbook' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.goBack();

  const cards = page.getByTestId('workbook-card');
  await expect(cards).toHaveCount(2);
  // Newest first; the sample's card shows its first sheet and counts.
  await expect(cards.first()).toContainText('Untitled workbook');
  const sample = cards.filter({ hasText: 'Startup runway (sample)' });
  await expect(sample.locator('.wb-thumb')).toContainText('Starting cash');
  await expect(sample.locator('.wb-thumb')).toContainText('1,200,000');
  await expect(sample).toContainText('2 sheets · 1 scenario');
  await expect(sample).toContainText('1 version');
  await expectNoViolations(page, 'Home with workbook cards');

  // Search and sort.
  await page.getByLabel('Search workbooks').fill('runway');
  await expect(cards).toHaveCount(1);
  await page.getByLabel('Search workbooks').fill('nothing like this');
  await expect(page.getByText('No workbooks match')).toBeVisible();
  await page.getByLabel('Search workbooks').fill('');
  await page.getByLabel('Sort by').selectOption('name');
  await expect(cards.first()).toContainText('Startup runway (sample)');

  // Rename through the card menu, using the keyboard.
  await page.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  const menu = page.getByRole('menu', { name: 'Actions for Untitled workbook' });
  await expect(menu.getByRole('menuitem', { name: 'Clone' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await page.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename workbook' });
  await dialog.getByLabel('New name').fill('Q1 budget');
  await dialog.getByRole('button', { name: 'Rename' }).click();
  await expect(cards.filter({ hasText: 'Q1 budget' })).toHaveCount(1);

  // The whole card opens the workbook.
  await sample.click({ position: { x: 100, y: 70 } });
  await expect(page.getByRole('heading', { name: 'Startup runway (sample)' })).toBeVisible();
});
