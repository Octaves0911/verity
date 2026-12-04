import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function setEngineers(page: Page, value: string) {
  await cell(page, 5, 1).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText(value);
}

test('a guard rule warns on save and merge, and finds the version that broke it', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('button', { name: 'Guard rules' }).click();
  const dialog = page.getByRole('dialog', { name: 'Guard rules' });
  await expect(dialog.getByTestId('rules-empty')).toBeVisible();
  await dialog.getByLabel('Name').fill('Cash never negative');
  await dialog.getByLabel('Cells').fill('Plan!F2:F13');
  await dialog.getByLabel('must be').selectOption('>=');
  await dialog.getByLabel('Limit').fill('0');
  await dialog.getByRole('button', { name: 'Add rule' }).click();
  const list = dialog.getByTestId('rule-list');
  await expect(list).toContainText('Cash never negative');
  await expect(list).toContainText('passes');
  await expectNoViolations(page, 'Guard rules dialog');
  await dialog.getByRole('button', { name: 'Done' }).click();

  // A scenario that breaks it: the save dialog says so.
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill('More hiring');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await setEngineers(page, '7');
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(save.getByTestId('save-rule-warnings')).toContainText(
    'Guard rule “Cash never negative” fails: Plan!F11 is -2,746',
  );
  await save.getByLabel('Message').fill('Hire three more');
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();

  // The rule now fails; find where it broke.
  await page.getByRole('button', { name: 'Guard rules' }).click();
  await expect(list).toContainText('fails');
  await expect(list.getByRole('button', { name: 'Plan!F11 = -2,746' })).toBeVisible();
  await list.getByRole('button', { name: 'Find the version that broke it' }).click();
  await expect(dialog.getByTestId('rule-origin')).toContainText('It broke in “Hire three more”');
  await dialog.getByRole('button', { name: 'Done' }).click();

  // Merging it into main needs a tick because of the rule.
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Switch to main' }).click();
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Merge More hiring into main' }).click();
  const merge = page.getByRole('region', { name: 'Merge More hiring into main' });
  await expect(merge.getByTestId('outcome-risks')).toContainText(
    'Guard rule “Cash never negative” fails',
  );
  const go = merge.getByRole('button', { name: 'Move main forward' });
  await expect(go).toBeDisabled();
  await merge.getByLabel('I have looked at these and want to go ahead').check();
  await expect(go).toBeEnabled();
});
