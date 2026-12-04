import { expect, test, type Page } from '@playwright/test';
import { choose } from './menu';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function scenarioWith(page: Page, name: string, engineers: string) {
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await cell(page, 5, 1).click();
  await page.keyboard.type(engineers);
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText(engineers);
  await page.keyboard.press('ControlOrMeta+s');
  const d = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(d.getByTestId('change-list')).toBeVisible();
  await d.getByRole('button', { name: 'Save version' }).click();
  await expect(d).toBeHidden();
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Switch to main' }).click();
  await expect(cell(page, 5, 1)).toHaveText('4');
}

test('compare three scenarios side by side on the key results, and add a cell', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await scenarioWith(page, 'Lean', '2');
  await scenarioWith(page, 'Aggressive', '9');

  await choose(page, 'Version', 'Compare scenarios');
  const screen = page.getByRole('region', { name: 'Compare scenarios' });
  const table = screen.getByTestId('scenario-table');
  await expect(table.getByRole('columnheader')).toHaveText([
    'Result',
    'main',
    'Aggressive',
    'Lean',
    'Remove',
  ]);
  const runway = table.getByRole('row', { name: /Runway \(months\)/ });
  await expect(runway).toContainText('14');
  await expect(runway).toContainText('19');
  await expect(runway).toContainText('+5');
  await expect(runway).toContainText('9');
  await expect(runway).toContainText('−5');
  await expect(screen.getByTestId('scenario-chart')).toBeVisible();

  await screen.getByLabel('Add a cell to compare').fill('Inputs!B6');
  await screen.getByRole('button', { name: 'Add' }).click();
  await expect(table.getByRole('row', { name: /Engineers/ })).toContainText('2');
  await screen.getByLabel('Add a cell to compare').fill('nonsense');
  await screen.getByRole('button', { name: 'Add' }).click();
  await expect(screen.getByRole('alert')).toContainText('Plan!F16');

  // Down to two scenarios.
  await screen.getByLabel('Aggressive').uncheck();
  await expect(table.getByRole('columnheader')).toHaveText(['Result', 'main', 'Lean', 'Remove']);
  await screen.getByRole('button', { name: 'Back to the sheet' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
});
