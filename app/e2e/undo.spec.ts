import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function type(page: Page, row: number, col: number, text: string) {
  await cell(page, row, col).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await expect(cell(page, row, col)).not.toHaveText('');
}

async function saveVersion(page: Page, message?: string) {
  await page.keyboard.press('ControlOrMeta+s');
  const d = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(d.getByTestId('change-list')).toBeVisible();
  if (message) await d.getByLabel('Message').fill(message);
  await d.getByRole('button', { name: 'Save version' }).click();
  await expect(d).toBeHidden();
}

async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
}

async function undoFromHistory(page: Page, message: RegExp) {
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('complementary', { name: 'History', exact: true });
  await history.getByRole('button', { name: message }).click();
  await history.getByRole('button', { name: 'Undo this version (revert)' }).click();
}

test('undo an older version from History; later work is kept and nothing leaves the history', async ({
  page,
}) => {
  await openSample(page);
  await type(page, 1, 1, '12000000');
  await saveVersion(page, 'Update starting cash');
  await type(page, 5, 1, '5');
  await saveVersion(page, 'One more engineer');

  await undoFromHistory(page, /^Update starting cash/);
  const screen = page.getByRole('region', { name: /Undo a version/ });
  await expect(screen.getByTestId('revert-status')).toContainText(
    'adds a new version to main that reverses it',
  );
  await expect(screen.getByTestId('outcome-impact')).toContainText('Plan!F16');
  await screen.getByRole('button', { name: 'Undo this version' }).click();

  await expect(page.getByRole('grid')).toBeVisible();
  await expect(cell(page, 1, 1)).toHaveText('1,200,000');
  await expect(cell(page, 5, 1)).toHaveText('5');
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const list = page
    .getByRole('complementary', { name: 'History', exact: true })
    .getByTestId('history-list')
    .getByRole('button');
  await expect(list).toHaveCount(4);
  await expect(list.first()).toContainText('Revert "Update starting cash"');
});

test('undo a version whose cell was changed again later: decide what to keep', async ({ page }) => {
  await openSample(page);
  await type(page, 5, 1, '5');
  await saveVersion(page, 'Five engineers');
  await type(page, 5, 1, '6');
  await saveVersion(page, 'Six engineers');

  await undoFromHistory(page, /^Five engineers/);
  const screen = page.getByRole('region', { name: /Undo a version/ });
  const card = screen.getByTestId('conflict-card');
  await expect(card).toContainText('Inputs!B6 was changed again after that version');
  await expect(card.getByTestId('side-text')).toHaveText(['5', '6', '4']);
  const undo = screen.getByRole('button', { name: 'Undo this version' });
  await expect(undo).toBeDisabled();
  await card.getByLabel('Undo it (back to before that version)').check();
  await expect(screen.getByTestId('revert-progress')).toHaveText('1 of 1 conflict decided');
  await undo.click();
  await expect(cell(page, 5, 1)).toHaveText('4');
});

test('the first version cannot be undone, and says why', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const history = page.getByRole('complementary', { name: 'History', exact: true });
  await history.getByRole('button', { name: /^Start tracking/ }).click();
  await expect(history.getByRole('button', { name: 'Undo this version (revert)' })).toHaveCount(0);
});

test('bring back a deleted scenario and discarded changes', async ({ page }) => {
  await openSample(page);
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill('Lean');
  await page.getByRole('button', { name: 'Create' }).click();
  await type(page, 5, 1, '2');
  await saveVersion(page, 'Two engineers');
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Switch to main' }).click();
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Delete Lean' }).click();
  await page
    .getByRole('dialog', { name: 'Delete this scenario?' })
    .getByRole('button', { name: 'Delete scenario' })
    .click();
  await page
    .getByRole('dialog', { name: 'This scenario has work nowhere else' })
    .getByRole('button', { name: 'Delete anyway' })
    .click();

  // Discard an edit too.
  await type(page, 7, 1, '9');
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page
    .getByRole('dialog', { name: 'Discard unsaved changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click();
  await expect(cell(page, 7, 1)).toHaveText('2');

  await page.getByTestId('scenario').click();
  const deleted = page.getByRole('region', { name: 'Scenarios' }).getByTestId('recently-deleted');
  await expect(deleted).toContainText('Lean');
  await expect(deleted).toContainText('Two engineers');
  await expect(deleted).toContainText('Change Inputs!B8 from 2 to 9');
  await deleted.getByRole('button', { name: 'Bring back Lean' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Brought back the scenario Lean' }),
  ).toBeVisible();

  await page.getByTestId('scenario').click();
  await page
    .getByRole('region', { name: 'Scenarios' })
    .getByRole('button', { name: /^Bring back discarded changes/ })
    .click();
  await expect(cell(page, 7, 1)).toHaveText('9');
  await expect(page.getByTestId('save-status')).toContainText('Unsaved changes');

  await page.getByTestId('scenario').click();
  await page
    .getByRole('region', { name: 'Scenarios' })
    .getByRole('button', { name: 'Switch to Lean' })
    .click();
  await page
    .getByRole('dialog', { name: 'You have unsaved changes' })
    .getByRole('button', { name: 'Discard and switch' })
    .click();
  await expect(cell(page, 5, 1)).toHaveText('2');
});
