import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';
import { choose } from './menu';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

/** Sets the name on the home page, as signing in as that person. */
async function signInAs(page: Page, name: string) {
  await page.goto('/');
  const field = page.getByLabel('Your name on saved versions');
  await field.fill(name);
  await field.blur();
}

async function save(page: Page, message: string) {
  await page.keyboard.press('ControlOrMeta+s');
  const dialog = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(dialog.getByTestId('change-list')).toBeVisible();
  await dialog.getByLabel('Message').fill(message);
  await dialog.getByRole('button', { name: 'Save version' }).click();
  await expect(dialog).toBeHidden();
}

async function type(page: Page, row: number, col: number, value: string) {
  await cell(page, row, col).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(cell(page, row, col)).toHaveText(value);
}

async function openCard(page: Page, name: string) {
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('grid')).toBeVisible();
}

test('admins change a workbook; others clone it, raise a pull request, and pull upstream', async ({
  page,
}) => {
  // 1. Aman creates a workbook and is its admin.
  await signInAs(page, 'Aman');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByTestId('role-badge')).toHaveText(/Admin/);
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await type(page, 7, 1, '5');
  await save(page, 'Five other hires');

  // 2. Priya can look at it, but not change it.
  await signInAs(page, 'Priya');
  const card = page.getByTestId('workbook-card').filter({ hasText: 'Startup runway (sample)' });
  await expect(card).toContainText('View only');
  await expect(card).toContainText('by Aman');
  await card.getByRole('button', { name: /More actions/ }).click();
  await expect(page.getByRole('menuitem', { name: 'Clone' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await openCard(page, 'Startup runway (sample)');
  await expect(page.getByTestId('role-badge')).toHaveText(/View only/);
  await expect(page.getByTestId('read-only-banner')).toContainText('belongs to Aman');
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await cell(page, 5, 1).click();
  await page.keyboard.type('9');
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText('4');
  await expect(page.getByRole('button', { name: 'Save version (commit)' })).toBeDisabled();
  // No sheet actions either: no add button, and right-clicking a tab offers nothing to change.
  await expect(page.getByRole('button', { name: 'Add sheet' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Plan' }).click({ button: 'right' });
  await expect(page.getByRole('menu')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await expect(page.getByTestId('scenario')).toBeVisible();
  await expectNoViolations(page, 'A read-only workbook');

  // 3. She clones it and works freely in her copy.
  await page.getByRole('button', { name: 'Clone to edit' }).click();
  const cloneDialog = page.getByRole('dialog', { name: 'Clone this workbook' });
  await expect(cloneDialog.getByLabel('Name of your copy')).toHaveValue(
    'Startup runway (sample) (clone)',
  );
  await cloneDialog.getByRole('button', { name: 'Clone' }).click();
  await expect(
    page.getByRole('heading', { name: 'Startup runway (sample) (clone)' }),
  ).toBeVisible();
  await expect(page.getByTestId('role-badge')).toHaveText(/Admin/);
  await expect(page.getByTestId('clone-bar')).toContainText(
    'Clone of Startup runway (sample). You have everything from the original.',
  );
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await type(page, 5, 1, '7');
  await save(page, 'Hire three more engineers');

  // 4. She raises a pull request into the original.
  await choose(page, 'Version', 'Raise pull request…');
  const pr = page.getByRole('dialog', { name: 'Raise pull request' });
  await expect(pr.getByTestId('pr-ahead')).toContainText('1 version is not in the original yet');
  await pr.getByLabel('Title').fill('Hire three more engineers');
  await pr.getByRole('button', { name: 'Raise pull request' }).click();
  await expect(page.getByText('Pull request #1 raised in Startup runway (sample)')).toBeVisible();
  await expect(page.getByTestId('clone-bar')).toContainText('Pull request #1 is open.');

  // 5. Aman reviews and merges it. Priya cannot.
  await signInAs(page, 'Priya');
  await openCard(page, 'Startup runway (sample)');
  await choose(page, 'Version', 'Proposals');
  const screen = page.getByRole('region', { name: 'Change proposals (pull requests)' });
  await screen.getByRole('button', { name: /#1 Hire three more engineers/ }).click();
  await expect(screen.getByTestId('proposal-detail')).toContainText(
    'Startup runway (sample) (clone) (main) into main',
  );
  await expect(screen.getByRole('button', { name: 'Merge…' })).toBeDisabled();
  await screen.getByRole('button', { name: '← All proposals' }).click();
  await expect(screen.getByRole('button', { name: 'New proposal' })).toBeDisabled();

  await signInAs(page, 'Aman');
  await openCard(page, 'Startup runway (sample)');
  await choose(page, 'Version', 'Proposals');
  await screen.getByRole('button', { name: /#1 Hire three more engineers/ }).click();
  await expect(screen.getByTestId('proposal-review')).toContainText('1 version to bring in');
  await screen.getByRole('button', { name: 'Merge…' }).click();
  const merge = page.getByRole('region', { name: 'Merge pr/1 into main' });
  await merge.getByLabel('I have looked at these and want to go ahead').check();
  await merge.getByRole('button', { name: 'Move main forward' }).click();
  await expect(cell(page, 5, 1)).toHaveText('7');

  // 6. Aman carries on; Priya pulls the new work into her clone.
  await type(page, 7, 1, '3');
  await save(page, 'Three other hires');
  await signInAs(page, 'Priya');
  await openCard(page, 'Startup runway (sample) (clone)');
  const bar = page.getByTestId('clone-bar');
  await expect(bar).toContainText('The original has 1 new version you do not have yet.');
  await bar.getByRole('button', { name: 'Pull upstream changes…' }).click();
  const pull = page.getByRole('region', { name: 'Merge upstream/main into main' });
  const tick = pull.getByLabel('I have looked at these and want to go ahead');
  if (await tick.count()) await tick.check();
  await pull.getByRole('button', { name: 'Move main forward' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await expect(cell(page, 7, 1)).toHaveText('3');
  await expect(bar).toContainText('You have everything from the original.');
  await expect(bar).toContainText('Pull request #1 is merged.');
});

test('a workbook with no named owner has no roles', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Blank workbook' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByTestId('role-badge')).toHaveCount(0);
  await type(page, 0, 0, 'anyone');
});

test('admins can make others admins', async ({ page }) => {
  await signInAs(page, 'Aman');
  await page.getByRole('button', { name: 'Blank workbook' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await choose(page, 'File', 'People and access…');
  const dialog = page.getByRole('dialog', { name: 'People and access' });
  await expect(dialog.getByTestId('admin-list')).toContainText('Aman (owner)');
  await dialog.getByLabel('Make someone an admin').fill('Priya');
  await dialog.getByRole('button', { name: 'Add' }).click();
  await expect(dialog.getByTestId('admin-list')).toContainText('Priya');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved who can change this workbook.')).toBeVisible();

  await signInAs(page, 'priya');
  await openCard(page, 'Untitled workbook');
  await expect(page.getByTestId('role-badge')).toHaveText(/Admin/);
  await type(page, 0, 0, 'allowed');
});
