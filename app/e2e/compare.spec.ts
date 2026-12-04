import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page).toHaveURL(/\/w\//);
}

async function type(page: Page, row: number, col: number, text: string) {
  await cell(page, row, col).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

async function saveVersion(page: Page) {
  await page.keyboard.press('ControlOrMeta+s');
  const d = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(d.getByTestId('change-list')).toBeVisible();
  await d.getByRole('button', { name: 'Save version' }).click();
  await expect(d).toBeHidden();
}

test('unsaved changes are highlighted with their kind, and the numbers they moved are listed', async ({
  page,
}) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await type(page, 5, 1, '7');
  await type(page, 10, 0, 'New note');
  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  const panel = page.getByRole('complementary', { name: 'Compare' });
  await expect(panel.getByTestId('compare-summary')).toContainText('2 cells edited');

  // On the grid: a changed and an added cell, each with its own kind (not colour alone).
  await expect(cell(page, 5, 1)).toHaveAttribute('data-diff', 'changed');
  await expect(cell(page, 5, 1)).toHaveAttribute('aria-label', 'B6, 7, changed, was 4');
  await expect(cell(page, 10, 0)).toHaveAttribute('data-diff', 'added');
  await expect(panel.getByTestId('diff-legend')).toContainText('Changed (1)');
  await expect(panel.getByTestId('diff-legend')).toContainText('Added (1)');

  // The table lists the runway falling, and clicking it goes there.
  const runway = panel.getByTestId('impact-table').getByRole('row', { name: /F16/ });
  await expect(runway).toContainText('14');
  await expect(runway).toContainText('10');
  await expect(runway).toContainText('−4');
  await runway.getByRole('button').click();
  await expect(page.getByRole('tab', { name: 'Plan' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#address-box')).toHaveValue('F16');
  await expect(cell(page, 15, 5)).toHaveAttribute('data-diff', 'impacted');

  // Turning highlights off clears the grid; saving leaves nothing to compare.
  await panel.getByLabel('Highlight changes on the grid').uncheck();
  await expect(cell(page, 15, 5)).not.toHaveAttribute('data-diff');
  await panel.getByLabel('Highlight changes on the grid').check();
  await saveVersion(page);
  await expect(panel.getByTestId('compare-empty')).toBeVisible();
  await expect(cell(page, 15, 5)).not.toHaveAttribute('data-diff');
});

test('a formula typed over is flagged as something to check', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Plan' }).click();
  await type(page, 15, 5, '20');
  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  const risks = page.getByRole('complementary', { name: 'Compare' }).getByTestId('risk-list');
  await expect(risks).toContainText('Plan!F16');
  await expect(risks).toContainText('no longer updates');
  const edits = page.getByRole('complementary', { name: 'Compare' }).getByTestId('edit-table');
  await expect(edits).toContainText('=ROUND(Inputs!B2/F15,0)');
  await expect(edits).toContainText('formula replaced by a value');
});

test('compare the current scenario with another one, and a version from history', async ({
  page,
}) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill('Lean');
  await page.getByRole('button', { name: 'Create' }).click();
  await type(page, 5, 1, '2');
  await saveVersion(page);

  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  const panel = page.getByRole('complementary', { name: 'Compare' });
  await panel
    .getByLabel("What's on screen, compared with")
    .selectOption({ label: 'The scenario main' });
  await expect(panel.getByTestId('compare-summary')).toContainText(
    'the scenario main: 1 cell edited',
  );
  await expect(cell(page, 5, 1)).toHaveAttribute('data-diff', 'changed');

  // From history: compare the very first version with what's on screen.
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('complementary', { name: 'History', exact: true });
  await history.getByRole('button', { name: /^Start tracking/ }).click();
  await history.getByRole('button', { name: "Compare with what's on screen" }).click();
  await expect(
    page.getByRole('complementary', { name: 'Compare' }).getByTestId('compare-summary'),
  ).toContainText('Compared with version');
});
