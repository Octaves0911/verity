import { expect, test, type Page } from '@playwright/test';
import { choose } from './menu';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page).toHaveURL(/\/w\//);
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await expect(cell(page, 5, 1)).toHaveText('4');
}

async function setEngineers(page: Page, value: string) {
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await cell(page, 5, 1).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText(value);
}

async function saveVersion(page: Page, expectMessage?: string) {
  const dialog = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(dialog).toBeVisible();
  if (expectMessage) await expect(dialog.getByLabel('Message')).toHaveValue(expectMessage);
  await dialog.getByRole('button', { name: 'Save version' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('save-status')).toHaveText('All changes saved as a version');
}

async function openScenarios(page: Page) {
  await page.getByTestId('scenario').click();
  return page.getByRole('region', { name: 'Scenarios' });
}

test('save a version with the suggested message', async ({ page }) => {
  await openSample(page);
  const save = page.getByRole('button', { name: 'Save version (commit)' });
  await expect(save).toBeDisabled();
  await setEngineers(page, '7');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByTestId('change-list')).toContainText('Inputs: 1 cell changed');
  await saveVersion(page, 'Change Inputs!B6 from 4 to 7');
  await expect(page.getByRole('status').filter({ hasText: 'Saved version' })).toContainText(
    'Change Inputs!B6 from 4 to 7',
  );
  await expect(save).toBeDisabled();
});

test('regression: Ctrl/Cmd+S right after typing, or while still typing, saves that edit', async ({
  page,
}) => {
  await openSample(page);
  // No waiting between Enter and the shortcut.
  await cell(page, 5, 1).click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+s');
  await saveVersion(page, 'Change Inputs!B6 from 4 to 7');

  // The shortcut while the cell editor is still open commits the cell first.
  await cell(page, 6, 1).click();
  await page.keyboard.type('12000');
  await page.keyboard.press('ControlOrMeta+s');
  await saveVersion(page, 'Change Inputs!B7 from 11000 to 12000');
  await expect(cell(page, 6, 1)).toHaveText('12,000');
});

test('a scenario keeps its own numbers: create, edit, save, switch back and forth', async ({
  page,
}) => {
  await openSample(page);
  const menu = await openScenarios(page);
  await menu.getByLabel('New scenario from the current version').fill('More hiring');
  await menu.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('scenario')).toContainText('More hiring');

  await setEngineers(page, '7');
  await page.keyboard.press('ControlOrMeta+s');
  await saveVersion(page, 'Change Inputs!B6 from 4 to 7');

  // Back on main, the original numbers.
  await (await openScenarios(page)).getByRole('button', { name: 'Switch to main' }).click();
  await expect(page.getByTestId('scenario')).toContainText('main');
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await expect(cell(page, 5, 1)).toHaveText('4');
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(cell(page, 15, 5)).toHaveText('14');

  // The scenario is one version ahead of main, and still has its own numbers.
  const again = await openScenarios(page);
  await expect(again).toContainText('1 ahead of main');
  await again.getByRole('button', { name: 'Switch to More hiring' }).click();
  await expect(cell(page, 15, 5)).toHaveText('10');
});

test('unsaved changes come along to a new scenario', async ({ page }) => {
  await openSample(page);
  await setEngineers(page, '6');
  const menu = await openScenarios(page);
  await menu.getByLabel('New scenario from the current version').fill('Try six');
  await menu.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('scenario')).toContainText('Try six');
  await expect(cell(page, 5, 1)).toHaveText('6');
  await expect(page.getByTestId('save-status')).toContainText('Unsaved changes');
});

test('switching with unsaved changes asks first: discard, or save a version first', async ({
  page,
}) => {
  await openSample(page);
  // A scenario that has moved on.
  const menu = await openScenarios(page);
  await menu.getByLabel('New scenario from the current version').fill('Lean');
  await menu.getByRole('button', { name: 'Create' }).click();
  await setEngineers(page, '3');
  await page.keyboard.press('ControlOrMeta+s');
  await saveVersion(page);
  await (await openScenarios(page)).getByRole('button', { name: 'Switch to main' }).click();
  await expect(cell(page, 5, 1)).toHaveText('4');

  // Unsaved edit on main, then try to switch: discard it.
  await setEngineers(page, '9');
  await (await openScenarios(page)).getByRole('button', { name: 'Switch to Lean' }).click();
  const prompt = page.getByRole('dialog', { name: 'You have unsaved changes' });
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Discard and switch' }).click();
  await expect(page.getByTestId('scenario')).toContainText('Lean');
  await expect(cell(page, 5, 1)).toHaveText('3');

  // Unsaved edit on Lean, then switch: save a version first.
  await setEngineers(page, '2');
  await (await openScenarios(page)).getByRole('button', { name: 'Switch to main' }).click();
  await page
    .getByRole('dialog', { name: 'You have unsaved changes' })
    .getByRole('button', { name: 'Save version first' })
    .click();
  await saveVersion(page, 'Change Inputs!B6 from 3 to 2');
  await expect(page.getByTestId('scenario')).toContainText('main');
  await expect(cell(page, 5, 1)).toHaveText('4');
  await (await openScenarios(page)).getByRole('button', { name: 'Switch to Lean' }).click();
  await expect(cell(page, 5, 1)).toHaveText('2');
});

test('deleting a scenario with unmerged work asks twice; discarding asks once', async ({
  page,
}) => {
  await openSample(page);
  const menu = await openScenarios(page);
  await menu.getByLabel('New scenario from the current version').fill('Scratch');
  await menu.getByRole('button', { name: 'Create' }).click();
  await setEngineers(page, '5');
  await page.keyboard.press('ControlOrMeta+s');
  await saveVersion(page);
  await (await openScenarios(page)).getByRole('button', { name: 'Switch to main' }).click();

  await (await openScenarios(page)).getByRole('button', { name: 'Delete Scratch' }).click();
  await page
    .getByRole('dialog', { name: 'Delete this scenario?' })
    .getByRole('button', { name: 'Delete scenario' })
    .click();
  const warning = page.getByRole('dialog', { name: 'This scenario has work nowhere else' });
  await expect(warning).toBeVisible();
  await warning.getByRole('button', { name: 'Delete anyway' }).click();
  const after = await openScenarios(page);
  // Gone from the scenarios, and kept under Recently deleted.
  await expect(after.getByRole('list', { name: 'All scenarios' })).not.toContainText('Scratch');
  await expect(after.getByRole('region', { name: 'Recently deleted' })).toContainText('Scratch');
  await page.keyboard.press('Escape');

  await setEngineers(page, '8');
  await choose(page, 'Edit', 'Discard changes');
  await page
    .getByRole('dialog', { name: 'Discard unsaved changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(cell(page, 5, 1)).toHaveText('4');
  await expect(page.getByTestId('save-status')).toHaveText('All changes saved as a version');
});
