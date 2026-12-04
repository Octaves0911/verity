import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';

async function openDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('demo-tile').click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.getByRole('button', { name: 'Skip the tour' }).click();
}

async function scenarioMenu(page: Page) {
  await page.getByTestId('scenario').click();
  return page.getByRole('region', { name: 'Scenarios' });
}

test('a merge conflict summons the ghost; deciding it brings peace, and it drifts away', async ({
  page,
}) => {
  await openDemo(page);
  await (
    await scenarioMenu(page)
  )
    .getByRole('button', { name: 'Merge hiring-push into main' })
    .click();
  const ghost = page.getByTestId('conflict-ghost');
  await expect(ghost).toHaveAttribute('data-mood', 'haunting');
  await expect(ghost).toContainText('Boo! 1 cell is possessed.');
  await expect(ghost).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByTestId('conflict-card')).toHaveClass(/possessed/);
  await expectNoViolations(page, 'The merge screen with its ghost');

  await page.getByLabel("Keep main's").check();
  await expect(ghost).toHaveAttribute('data-mood', 'calm');
  await expect(ghost).toContainText('Peace at last.');
  await expect(page.getByTestId('conflict-card')).not.toHaveClass(/possessed/);
  await expect(ghost).toHaveCount(0, { timeout: 6000 });

  // Taking the decision back summons it again.
  await page.getByLabel('Take hiring-push').check();
  await page.getByLabel("Keep main's").check();
  await page.getByRole('button', { name: 'Cancel merge' }).click();
  await expect(ghost).toHaveCount(0);
});

test('merging releases a swarm of bats that never gets in the way', async ({ page }) => {
  await openDemo(page);
  await (
    await scenarioMenu(page)
  )
    .getByRole('button', { name: 'Merge growth-plan into main' })
    .click();
  const merge = page.getByRole('region', { name: 'Merge growth-plan into main' });
  const tick = merge.getByLabel('I have looked at these and want to go ahead');
  await expect(merge.getByRole('button', { name: 'Move main forward' })).toBeVisible();
  if (await tick.count()) await tick.check();
  await merge.getByRole('button', { name: 'Move main forward' }).click();
  const swarm = page.getByTestId('haunt-merged');
  await expect(swarm).toBeVisible();
  await expect(swarm).toContainText('The spirits are joined.');
  // While the bats fly, the sheet still takes clicks and typing.
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await page.locator('#cell-7-1').click();
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await expect(page.locator('#cell-7-1')).toHaveText('3');
  await expect(swarm).toHaveCount(0, { timeout: 5000 });
});

test('deleting buries it under a tombstone; bringing it back raises it', async ({ page }) => {
  await openDemo(page);
  await (await scenarioMenu(page)).getByRole('button', { name: 'Delete lean-q1' }).click();
  const dialog = page.getByRole('dialog', { name: 'Delete this scenario?' });
  await expect(dialog).toHaveClass(/dialog-danger/);
  await dialog.getByRole('button', { name: 'Delete scenario' }).click();
  await expect(page.getByTestId('haunt-buried')).toContainText('R.I.P. lean-q1');
  await expect(page.getByTestId('haunt-buried')).toHaveCount(0, { timeout: 5000 });

  await (
    await scenarioMenu(page)
  )
    .getByRole('button', { name: 'Bring back office-sublease' })
    .click();
  await expect(page.getByTestId('haunt-risen')).toContainText('office-sublease rises again');
});

test('finding the culprit sweeps a lantern; undoing a version turns back time', async ({
  page,
}) => {
  await openDemo(page);
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Version', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Find what broke it (bisect)' }).click();
  const screen = page.getByRole('region', { name: 'Find what broke it (bisect)' });
  await screen.getByLabel('Cell').fill('Plan!F16');
  await screen.getByLabel('Value').fill('12');
  await screen.getByRole('button', { name: 'Find the version' }).click();
  await expect(page.getByTestId('haunt-found')).toContainText('Found you');
  await screen.getByRole('button', { name: 'Undo this version…' }).click();
  const undo = page.getByRole('region', { name: /Undo a version/ });
  const tick = undo.getByLabel('I have looked at these and want to go ahead');
  await expect(undo.getByTestId('revert-status')).toBeVisible();
  if (await tick.count()) await tick.check();
  await undo.getByRole('button', { name: /^Undo/ }).last().click();
  await expect(page.getByTestId('haunt-rewound')).toContainText('Turning back time');
});

test('no haunting in Daylight', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Halloween theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
  await page.getByTestId('demo-tile').click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.getByRole('button', { name: 'Skip the tour' }).click();
  await (
    await scenarioMenu(page)
  )
    .getByRole('button', { name: 'Merge hiring-push into main' })
    .click();
  await expect(page.getByTestId('merge-status')).toContainText('1 conflict still needs a decision');
  await expect(page.getByTestId('conflict-ghost')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel merge' }).click();
  await (await scenarioMenu(page)).getByRole('button', { name: 'Delete lean-q1' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete scenario' }).click();
  await expect(page.getByText('Deleted the scenario lean-q1.')).toBeVisible();
  await expect(page.getByTestId('haunt-buried')).toHaveCount(0);
});

test('no haunting when the system asks for reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openDemo(page);
  await (
    await scenarioMenu(page)
  )
    .getByRole('button', { name: 'Merge hiring-push into main' })
    .click();
  await expect(page.getByTestId('merge-status')).toContainText('1 conflict still needs a decision');
  await expect(page.getByTestId('conflict-ghost')).toBeHidden();
  await page.getByRole('button', { name: 'Cancel merge' }).click();
  await (await scenarioMenu(page)).getByRole('button', { name: 'Delete lean-q1' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete scenario' }).click();
  await expect(page.getByText('Deleted the scenario lean-q1.')).toBeVisible();
  await expect(page.getByTestId('haunt-buried')).toHaveCount(0);
});

test('the home page watches you: eyes in the dark, a grave for an empty list', async ({ page }) => {
  await page.goto('/');
  const scene = page.getByTestId('halloween-scene');
  await expect(scene.locator('.spook-eyes')).toHaveCount(3);
  await page.mouse.move(10, 10);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--look-x')))
    .not.toBe('');
  await expect(page.locator('.empty-tomb')).toBeVisible();
});
