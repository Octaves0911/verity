import { expect, test, type Page } from '@playwright/test';
import { choose } from './menu';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function type(page: Page, row: number, col: number, text: string) {
  await cell(page, row, col).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(cell(page, row, col)).not.toHaveText('');
}

async function saveVersion(page: Page) {
  await page.keyboard.press('ControlOrMeta+s');
  const d = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(d.getByTestId('change-list')).toBeVisible();
  await d.getByRole('button', { name: 'Save version' }).click();
  await expect(d).toBeHidden();
}

async function menu(page: Page) {
  await page.getByTestId('scenario').click();
  return page.getByRole('region', { name: 'Scenarios' });
}

/** Sample model; "Lean" sets engineers to 3 and other hires to 1; main sets engineers to 6. */
async function twoScenarios(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  const m = await menu(page);
  await m.getByLabel('New scenario from the current version').fill('Lean');
  await m.getByRole('button', { name: 'Create' }).click();
  await type(page, 5, 1, '3');
  await type(page, 7, 1, '1');
  await saveVersion(page);
  await (await menu(page)).getByRole('button', { name: 'Switch to main' }).click();
  await expect(cell(page, 5, 1)).toHaveText('4');
  await type(page, 5, 1, '6');
  await saveVersion(page);
}

test('merge with a conflict: see the three versions, decide, and merge', async ({ page }) => {
  await twoScenarios(page);
  await (await menu(page)).getByRole('button', { name: 'Merge Lean into main' }).click();

  const screen = page.getByRole('region', { name: 'Merge Lean into main' });
  await expect(screen.getByTestId('merge-status')).toContainText(
    '1 version comes in from Lean. 1 conflict still needs a decision.',
  );
  await expect(page.getByRole('grid')).toBeHidden();
  const card = screen.getByTestId('conflict-card');
  await expect(card).toContainText('Both scenarios changed Inputs!B6');
  await expect(card.getByTestId('side-text')).toHaveText(['4', '6', '3']);
  await expect(screen.getByTestId('merge-progress')).toHaveText('0 of 1 conflict decided');
  const mergeButton = screen.getByRole('button', { name: 'Merge (creates a merge version)' });
  await expect(mergeButton).toBeDisabled();

  await card.getByLabel("Take Lean's").check();
  await expect(screen.getByTestId('merge-progress')).toHaveText('1 of 1 conflict decided');
  await expect(screen.getByTestId('merge-status')).toContainText('Every conflict has a decision.');
  // The effect of the choice is shown before merging.
  await expect(screen.getByTestId('outcome-impact')).toContainText('Plan!F16: 11 → 18');
  await expect(mergeButton).toBeEnabled();
  await mergeButton.click();

  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Merged Lean into main' })).toBeVisible();
  await expect(cell(page, 5, 1)).toHaveText('3');
  await expect(cell(page, 7, 1)).toHaveText('1');
  await choose(page, 'Version', 'History');
  const first = page
    .getByRole('complementary', { name: 'History', exact: true })
    .getByTestId('history-list')
    .getByRole('button')
    .first();
  await expect(first).toContainText('Merge "Lean" into "main"');
  await expect(first).toContainText('merge');
});

test('type your own answer for a conflicting cell; a mistake is explained', async ({ page }) => {
  await twoScenarios(page);
  await (await menu(page)).getByRole('button', { name: 'Merge Lean into main' }).click();
  const screen = page.getByRole('region', { name: 'Merge Lean into main' });
  const answer = screen.getByLabel('Your answer for conflict 1');
  await answer.fill('=MAX(3');
  await expect(screen.getByRole('alert')).toContainText(')');
  await expect(
    screen.getByRole('button', { name: 'Merge (creates a merge version)' }),
  ).toBeDisabled();
  await answer.fill('5');
  await expect(screen.getByTestId('merge-progress')).toHaveText('1 of 1 conflict decided');
  await screen.getByRole('button', { name: 'Merge (creates a merge version)' }).click();
  await expect(cell(page, 5, 1)).toHaveText('5');
});

test('merging with unsaved changes asks to save first; cancel leaves everything as it was', async ({
  page,
}) => {
  await twoScenarios(page);
  await type(page, 2, 1, '20000');
  await (await menu(page)).getByRole('button', { name: 'Merge Lean into main' }).click();
  const prompt = page.getByRole('dialog', { name: 'You have unsaved changes' });
  await expect(prompt).toContainText('works on saved versions only');
  await prompt.getByRole('button', { name: 'Save version first' }).click();
  await page
    .getByRole('dialog', { name: 'Save version (commit)' })
    .getByRole('button', { name: 'Save version' })
    .click();
  const screen = page.getByRole('region', { name: 'Merge Lean into main' });
  await expect(screen.getByTestId('conflict-card')).toBeVisible();
  await screen.getByRole('button', { name: 'Cancel merge' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(cell(page, 5, 1)).toHaveText('6');
});

test('a scenario with nothing of its own just moves forward', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  const m = await menu(page);
  await m.getByLabel('New scenario from the current version').fill('Ahead');
  await m.getByRole('button', { name: 'Create' }).click();
  await type(page, 5, 1, '5');
  await saveVersion(page);
  await (await menu(page)).getByRole('button', { name: 'Switch to main' }).click();
  await (await menu(page)).getByRole('button', { name: 'Merge Ahead into main' }).click();
  const screen = page.getByRole('region', { name: 'Merge Ahead into main' });
  await expect(screen.getByTestId('merge-status')).toContainText(
    'simply moves main forward to include 1 version',
  );
  await screen.getByRole('button', { name: 'Move main forward' }).click();
  await expect(cell(page, 5, 1)).toHaveText('5');
});

test('a merge that brings in a risk must be acknowledged', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Plan' }).click();
  const m = await menu(page);
  await m.getByLabel('New scenario from the current version').fill('Shortcut');
  await m.getByRole('button', { name: 'Create' }).click();
  await type(page, 15, 5, '20'); // types over the runway formula
  await saveVersion(page);
  await (await menu(page)).getByRole('button', { name: 'Switch to main' }).click();
  await type(page, 0, 7, 'note'); // main moves on too, so this is a real merge
  await saveVersion(page);
  await (await menu(page)).getByRole('button', { name: 'Merge Shortcut into main' }).click();
  const screen = page.getByRole('region', { name: 'Merge Shortcut into main' });
  await expect(screen.getByTestId('outcome-risks')).toContainText('Plan!F16');
  const mergeButton = screen.getByRole('button', { name: 'Merge (creates a merge version)' });
  await expect(mergeButton).toBeDisabled();
  await screen.getByLabel('I have looked at these and want to go ahead').check();
  await mergeButton.click();
  await expect(cell(page, 15, 5)).toHaveText('20');
});
