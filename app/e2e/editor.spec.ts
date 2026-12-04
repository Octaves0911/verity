import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);
const addressBox = (page: Page) => page.locator('#address-box');

async function openBlank(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Blank workbook' }).click();
  await expect(page).toHaveURL(/\/w\//);
  await expect(page.getByRole('grid')).toBeVisible();
  await cell(page, 0, 0).click();
}

/** Types into the active cell like a person: the first key starts editing. */
async function typeInto(page: Page, row: number, col: number, text: string) {
  await cell(page, row, col).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

test('the sample model: edit an input, the runway recalculates, and it survives a reload', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page).toHaveURL(/\/w\//);
  await expect(page.getByTestId('import-report')).toContainText('Nothing was dropped or changed');
  await expect(page.getByTestId('scenario')).toContainText('main');

  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(cell(page, 15, 0)).toHaveText('Runway (months)');
  await expect(cell(page, 15, 5)).toHaveText('14');

  await page.getByRole('tab', { name: 'Inputs' }).click();
  await expect(cell(page, 5, 0)).toHaveText('Engineers');
  await typeInto(page, 5, 1, '7');
  await expect(cell(page, 5, 1)).toHaveText('7');
  await expect(addressBox(page)).toHaveValue('B7'); // Enter moved down
  await expect(page.getByTestId('save-status')).toContainText('Unsaved changes');

  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(cell(page, 15, 5)).toHaveText('10');
  await expect(cell(page, 1, 2)).toHaveText('92,000'); // payroll, with its number format

  await page.reload();
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(cell(page, 15, 5)).toHaveText('10');
  await expect(page.getByTestId('save-status')).toContainText('Unsaved changes');
});

test('keyboard editing, the formula bar, formula errors and undo', async ({ page }) => {
  await openBlank(page);
  await page.keyboard.type('1');
  await page.keyboard.press('Enter');
  await page.keyboard.type('=A1*2');
  await page.keyboard.press('Enter');
  await expect(cell(page, 1, 0)).toHaveText('2');

  await page.keyboard.press('ArrowUp');
  await expect(addressBox(page)).toHaveValue('A2');
  await expect(page.getByTestId('formula-bar')).toHaveValue('=A1*2');

  // Shift+arrows select a range; the status bar sums it.
  await page.keyboard.press('Shift+ArrowUp');
  await expect(addressBox(page)).toHaveValue('A1:A2');
  await expect(page.getByTestId('selection-stats')).toContainText('Sum 3');

  // Escape cancels an edit.
  await page.keyboard.press('ArrowDown');
  await expect(addressBox(page)).toHaveValue('A3');
  await page.keyboard.type('5');
  await page.keyboard.press('Escape');
  await expect(cell(page, 2, 0)).toHaveText('');

  // A formula with a mistake is not saved; what was typed stays so it can be fixed.
  await page.keyboard.type('=SUM(A1');
  await page.keyboard.press('Enter');
  await expect(page.locator('#formula-error')).toContainText('A3');
  await page.keyboard.type(')');
  await page.keyboard.press('Enter');
  await expect(cell(page, 2, 0)).toHaveText('1');

  // Undo twice: the SUM, then the doubled value.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 2, 0)).toHaveText('');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(cell(page, 1, 0)).toHaveText('');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(cell(page, 1, 0)).toHaveText('2');

  // Typing in the formula bar edits the active cell.
  await cell(page, 0, 1).click();
  await page.getByTestId('formula-bar').fill('hello');
  await page.getByTestId('formula-bar').press('Enter');
  await expect(cell(page, 0, 1)).toHaveText('hello');

  // Delete clears the selection.
  await cell(page, 0, 1).click();
  await page.keyboard.press('Delete');
  await expect(cell(page, 0, 1)).toHaveText('');
});

test('fill down, copy and paste move formulas; inserted rows keep them pointing at the right cells', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openBlank(page);
  await typeInto(page, 0, 0, '1');
  await typeInto(page, 1, 0, '2');
  await typeInto(page, 2, 0, '3');
  await typeInto(page, 0, 1, '=A1*10');

  // Select B1:B3 and fill down.
  await cell(page, 0, 1).click();
  await cell(page, 2, 1).click({ modifiers: ['Shift'] });
  await page.keyboard.press('ControlOrMeta+d');
  await expect(cell(page, 2, 1)).toHaveText('30');
  await cell(page, 2, 1).click();
  await expect(page.getByTestId('formula-bar')).toHaveValue('=A3*10');

  // Copy B1 and paste into D5: the reference moves with it.
  await cell(page, 0, 1).click();
  await page.keyboard.press('ControlOrMeta+c');
  await cell(page, 4, 3).click();
  await page.keyboard.press('ControlOrMeta+v');
  await cell(page, 4, 3).click();
  await expect(page.getByTestId('formula-bar')).toHaveValue('=C5*10');

  // Insert a row above row 1: everything shifts down and formulas follow.
  await cell(page, 0, 0).click();
  await page.getByRole('button', { name: 'Insert row above' }).click();
  await expect(cell(page, 3, 1)).toHaveText('30');
  await cell(page, 3, 1).click();
  await expect(page.getByTestId('formula-bar')).toHaveValue('=A4*10');
  await expect(cell(page, 0, 0)).toHaveText('');

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(cell(page, 2, 1)).toHaveText('30');
});

test('freeze panes keep the top row in view, and the grid is announced as a grid', async ({
  page,
}) => {
  await openBlank(page);
  await typeInto(page, 0, 0, 'Header');
  const grid = page.getByRole('grid');
  await expect(grid).toHaveAttribute('aria-rowcount', '101');
  await expect(grid).toHaveAttribute('aria-colcount', '27');
  await expect(cell(page, 0, 0)).toHaveAttribute('aria-label', 'A1, Header');

  await page.getByLabel('Freeze').selectOption('row');
  await grid.evaluate((el) => (el.scrollTop = 1500));
  await expect(cell(page, 0, 0)).toBeInViewport();
  await expect(cell(page, 0, 0)).toHaveText('Header');
  // Rows far down are rendered as the grid scrolls.
  await expect(page.getByRole('rowheader', { name: '80', exact: true })).toBeVisible();
});

test('workbooks are listed on the home page and can be deleted after confirming', async ({
  page,
}) => {
  await openBlank(page);
  await page.getByRole('link', { name: 'Back to workbooks' }).click();
  await expect(page.getByTestId('workbook-list')).toContainText('Untitled workbook');
  await page.getByRole('button', { name: 'More actions for Untitled workbook' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('dialog')).toContainText('cannot be undone');
  await page.getByRole('button', { name: 'Delete workbook' }).click();
  await expect(page.getByText('No workbooks yet')).toBeVisible();
});
