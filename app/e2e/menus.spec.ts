import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';
import { choose, menuCommand, openMenu } from './menu';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function openBlank(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Blank workbook' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
}

test('the header has menus instead of a button per option', async ({ page }) => {
  await openBlank(page);
  const bar = page.getByRole('menubar', { name: 'Workbook menus' });
  await expect(bar.getByRole('menuitem')).toHaveText([
    'File',
    'Edit',
    'Insert',
    'Format',
    'Version',
    'Tools',
  ]);
  // What used to be a row of buttons now lives in the menus.
  for (const name of [
    'History',
    'Compare (diff)',
    'Proposals',
    'Guard rules',
    'Insert row above',
  ]) {
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  }
  const version = await openMenu(page, 'Version');
  await expect(version.getByRole('menuitem', { name: 'Save version (commit)…' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(
    version.getByRole('menuitemcheckbox', { name: 'History', exact: true }),
  ).toHaveAttribute('aria-checked', 'false');
  await expectNoViolations(page, 'The Version menu');
});

test('menus work from the keyboard, and Escape returns to the sheet', async ({ page }) => {
  await openBlank(page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Edit', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  const edit = page.getByRole('menu', { name: 'Edit' });
  await expect(edit).toBeVisible();
  // Nothing to undo yet, so the first available command is deleting the row.
  await expect(edit.getByRole('menuitem', { name: 'Delete row' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const insert = page.getByRole('menu', { name: 'Insert' });
  await expect(insert).toBeVisible();
  await expect(edit).toBeHidden();
  await expect(insert.getByRole('menuitem', { name: 'Row above' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(insert.getByRole('menuitem', { name: 'Row below' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(insert).toBeHidden();
  await expect(page.getByRole('grid')).toBeFocused();

  // Choosing with the keyboard works too: insert a row below row 1.
  await cell(page, 0, 0).click();
  await page.keyboard.type('top');
  await page.keyboard.press('Enter');
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Insert', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(cell(page, 0, 0)).toHaveText('top');
  await expect(page.getByRole('grid')).toHaveAttribute('aria-rowcount', '102');
});

test('format choices are shown as the current choice', async ({ page }) => {
  await openBlank(page);
  await choose(page, 'Format', 'Freeze top row');
  const format = await openMenu(page, 'Format');
  await expect(format.getByRole('menuitemradio', { name: 'Freeze top row' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(format.getByRole('menuitemradio', { name: 'Nothing frozen' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});

test('Ctrl or ⌘ + K searches every command', async ({ page }) => {
  await openBlank(page);
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Search commands' });
  await expect(palette).toBeVisible();
  const input = palette.getByRole('combobox', { name: 'Search commands' });
  await expect(input).toBeFocused();
  await expectNoViolations(page, 'The command palette');

  await input.fill('hist');
  const options = palette.getByRole('option');
  await expect(options.first()).toContainText('History');
  await expect(options.first()).toContainText('Version');
  await input.fill('zzzz');
  await expect(palette).toContainText('No command matches');

  // Words match in any order, and unavailable commands (nothing to undo) are not offered.
  await input.fill('row insert');
  await expect(options.first()).toContainText('Row above');
  await input.fill('undo');
  await expect(palette).toContainText('No command matches');

  await input.fill('guard');
  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Guard rules' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The same commands open from the button, and Escape closes the palette.
  await page.getByRole('button', { name: /Search commands/ }).click();
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
});

test('Ctrl+K opens the palette without typing a "k" into the selected cell', async ({ page }) => {
  await openBlank(page);
  await cell(page, 0, 0).click();
  // Control explicitly, as on a Mac where the usual key is ⌘: the grid must not take the "k".
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Search commands' });
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(cell(page, 0, 0)).toHaveText('');
  await expect(page.getByTestId('formula-bar')).toHaveValue('');
});

test('commands that cannot run are shown as unavailable in their menu', async ({ page }) => {
  await openBlank(page);
  await expect(await menuCommand(page, 'Edit', 'Undo')).toHaveAttribute('aria-disabled', 'true');
});
