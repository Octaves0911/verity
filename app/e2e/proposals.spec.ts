import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

test('propose a scenario, review it, comment on a cell, and merge it', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill('More hiring');
  await page.getByRole('button', { name: 'Create' }).click();
  await cell(page, 5, 1).click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText('7');
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(save.getByTestId('change-list')).toBeVisible();
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();

  await page.getByRole('button', { name: 'Proposals' }).click();
  const screen = page.getByRole('region', { name: 'Change proposals (pull requests)' });
  await expect(screen.getByTestId('proposals-empty')).toBeVisible();
  await screen.getByRole('button', { name: 'New proposal' }).click();
  await expect(screen.getByLabel('Merge the scenario')).toHaveValue('More hiring');
  await expect(screen.getByLabel('into')).toHaveValue('main');
  await screen.getByLabel('Title').fill('Hire three more engineers');
  await screen.getByLabel('What and why (optional)').fill('We need them for the Q1 launch.');
  await screen.getByRole('button', { name: 'Create proposal' }).click();

  const detail = screen.getByTestId('proposal-detail');
  await expect(detail).toContainText('#1 Hire three more engineers');
  await expect(detail).toContainText('Open');
  await expect(screen.getByTestId('proposal-review')).toContainText(
    '1 version to bring in. It combines without conflicts.',
  );
  await expect(screen.getByTestId('outcome-impact')).toContainText('Plan!F16: 14 → 10');
  // Reviewing shows the warnings but does not ask for the merge tick.
  await expect(screen.getByTestId('outcome-risks')).toContainText('positive to negative');
  await expect(screen.getByLabel('I have looked at these and want to go ahead')).toHaveCount(0);

  await screen.getByLabel('Add a comment').fill('Can we afford seven?');
  await screen.getByLabel('About a cell (optional)').fill('Inputs!B6');
  await screen.getByRole('button', { name: 'Comment' }).click();
  const comments = screen.getByTestId('comment-list');
  await expect(comments).toContainText('Can we afford seven?');
  await expect(comments).toContainText('Inputs!B6 = 7');
  await comments.getByRole('button', { name: 'Resolve' }).click();
  await expect(comments).toContainText('resolved');

  // The pinned cell opens on the grid.
  await comments.getByRole('button', { name: 'Show Inputs!B6 on the grid' }).click();
  await expect(page.locator('#address-box')).toHaveValue('B6');
  await page.getByRole('button', { name: 'Proposals' }).click();
  await screen.getByRole('button', { name: /#1 Hire three more engineers/ }).click();

  // Merge switches to main and records the proposal.
  await screen.getByRole('button', { name: 'Merge…' }).click();
  const merge = page.getByRole('region', { name: 'Merge More hiring into main' });
  await expect(merge.getByTestId('merge-status')).toContainText('simply moves main forward');
  // Seven engineers turn cash negative, so the warnings need a tick first.
  await expect(merge.getByTestId('outcome-risks')).toContainText('positive to negative');
  await merge.getByLabel('I have looked at these and want to go ahead').check();
  await merge.getByRole('button', { name: 'Move main forward' }).click();
  await expect(page.getByTestId('scenario')).toContainText('main');
  await expect(cell(page, 5, 1)).toHaveText('7');

  await page.getByRole('button', { name: 'Proposals' }).click();
  await expect(screen.getByTestId('proposal-list')).toContainText('Merged');
});
