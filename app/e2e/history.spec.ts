import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function setEngineers(page: Page, value: string) {
  await cell(page, 5, 1).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText(value);
}

async function saveVersion(page: Page) {
  await page.keyboard.press('ControlOrMeta+s');
  const dialog = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(dialog.getByTestId('change-list')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save version' }).click();
  await expect(dialog).toBeHidden();
}

/** Sample model with: start, 4→5, 5→6 on main, and a "Lean" scenario with 6→3. */
async function buildHistory(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await setEngineers(page, '5');
  await saveVersion(page);
  await setEngineers(page, '6');
  await saveVersion(page);
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill('Lean');
  await page.getByRole('button', { name: 'Create' }).click();
  await setEngineers(page, '3');
  await saveVersion(page);
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Switch to main' }).click();
  await expect(cell(page, 5, 1)).toHaveText('6');
}

test('the history shows every version, scenarios in their own lane, and filters', async ({
  page,
}) => {
  await buildHistory(page);
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'History', exact: true });
  const list = panel.getByTestId('history-list').getByRole('button');
  await expect(panel.getByTestId('history-count')).toHaveText('4 versions');
  await expect(list).toHaveCount(4);
  await expect(list.nth(0)).toContainText('Change Inputs!B6 from 6 to 3');
  await expect(list.nth(0)).toContainText('Lean');
  await expect(list.nth(0)).toHaveAttribute('data-lane', '1');
  await expect(list.nth(1)).toContainText('main');
  await expect(list.nth(1)).toContainText('open now');
  await expect(list.nth(1)).toHaveAttribute('data-lane', '0');
  await expect(list.nth(3)).toContainText('Start tracking startup-runway.xlsx');
  await expect(panel.getByTestId('history-graph').locator('circle[data-lane="1"]')).toHaveCount(1);

  // Only what is in main's history.
  await panel.getByLabel('Scenario').selectOption('main');
  await expect(panel.getByTestId('history-count')).toHaveText('3 versions');
  await panel.getByLabel('Scenario').selectOption('');

  // A date range that nothing falls in dims everything and says so.
  await panel.getByLabel('From date', { exact: true }).fill('2099-01-01');
  await expect(panel.getByTestId('history-count')).toHaveText('0 of 4 versions match');
  await panel.getByLabel('From date', { exact: true }).fill('');
  await expect(panel.getByTestId('history-count')).toHaveText('4 versions');
});

test('open an older version read-only, then go back to the latest', async ({ page }) => {
  await buildHistory(page);
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'History', exact: true });
  await panel.getByRole('button', { name: /^Change Inputs!B6 from 4 to 5/ }).click();
  const detail = panel.getByTestId('version-detail');
  await expect(detail).toContainText('Inputs: 1 cell changed');
  await expect(detail).toContainText('Lean, main');
  await detail.getByRole('button', { name: 'Open this version (read-only)' }).click();

  await expect(
    page.getByRole('status').filter({ hasText: 'looking at an old version' }),
  ).toBeVisible();
  await expect(page.getByTestId('scenario')).toContainText('Viewing an old version');
  await expect(cell(page, 5, 1)).toHaveText('5');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(cell(page, 15, 5)).toHaveText('12');
  await page.getByRole('tab', { name: 'Inputs' }).click();

  // Read-only: typing does nothing, and there is nothing to save.
  await cell(page, 5, 1).click();
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText('5');
  await expect(page.getByRole('button', { name: 'Save version (commit)' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Insert row above' })).toBeDisabled();

  await page.getByRole('button', { name: 'Back to main' }).click();
  await expect(page.getByTestId('scenario')).toContainText('main');
  await expect(cell(page, 5, 1)).toHaveText('6');
});

test('opening a version with unsaved changes asks first', async ({ page }) => {
  await buildHistory(page);
  await setEngineers(page, '8');
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'History', exact: true });
  await panel.getByRole('button', { name: /^Start tracking/ }).click();
  await panel.getByRole('button', { name: 'Open this version (read-only)' }).click();
  const prompt = page.getByRole('dialog', { name: 'You have unsaved changes' });
  await expect(prompt).toContainText('Opening an old version');
  await prompt.getByRole('button', { name: 'Discard and open' }).click();
  await expect(cell(page, 5, 1)).toHaveText('4');
  // The discarded edit is gone from main too.
  await page.getByRole('button', { name: 'Back to main' }).click();
  await expect(cell(page, 5, 1)).toHaveText('6');
});
