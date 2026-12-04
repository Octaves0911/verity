/**
 * The two-minute hackathon demo (docs/DEMO-SCRIPT.md), step by step, in the same order. If this
 * passes, every click in the script works on a fresh browser.
 */
import { expect, test } from '@playwright/test';
import { choose } from './menu';

test('the two-minute demo runs end to end', async ({ page }) => {
  test.setTimeout(120_000);
  const cell = (row: number, col: number) => page.locator(`#cell-${row}-${col}`);
  const scenarios = async () => {
    await page.getByTestId('scenario').click();
    return page.getByRole('region', { name: 'Scenarios' });
  };

  // 0:00 Home, signed in as Aman.
  await page.goto('/');
  const name = page.getByLabel('Your name on saved versions');
  await name.fill('Aman');
  await name.blur();
  await expect(page.getByTestId('halloween-scene')).toBeVisible();

  // 0:10 Open the full demo.
  await page.getByTestId('demo-tile').click();
  await expect(page.getByRole('heading', { name: 'Startup runway (full demo)' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip the tour' }).click();
  await expect(page.getByTestId('role-badge')).toHaveText(/Admin/);
  const menu = await scenarios();
  await expect(menu.getByRole('list', { name: 'All scenarios' })).toContainText('hiring-push');
  await expect(menu.getByRole('region', { name: 'Recently deleted' })).toContainText(
    'office-sublease',
  );
  await page.keyboard.press('Escape');

  // 0:18 Edit, compare, save.
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await cell(5, 1).click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await choose(page, 'Version', 'Compare (diff)');
  await expect(page.getByTestId('compare-summary')).toContainText('1 cell edited');
  await expect(page.getByTestId('narration-text')).toContainText('Engineers (Inputs!B6)');
  await expect(page.getByTestId('narration-text')).toContainText('moves from 11 to 9');
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await save.getByLabel('Message').fill('Hire two more engineers');
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();
  await expect(page.locator('.spook-ghost-rise')).toHaveCount(1);

  // 0:34 History and guard rules.
  await choose(page, 'Version', 'History');
  await expect(page.getByTestId('history-list')).toContainText('Merge lean-q1 into main');
  await choose(page, 'Tools', 'Guard rules');
  const rules = page.getByRole('dialog', { name: 'Guard rules' });
  await expect(rules.getByTestId('rule-list')).toContainText('fails');
  await rules.getByRole('button', { name: 'Done' }).click();

  // 0:44 Proposal #2 → merge with a conflict → the ghost → decide → merge → bats.
  await choose(page, 'Version', 'Proposals');
  const proposals = page.getByRole('region', { name: 'Change proposals (pull requests)' });
  await proposals.getByRole('button', { name: /#2 Hire two senior engineers/ }).click();
  await expect(proposals.getByTestId('comment-list')).toContainText('Inputs!B7');
  await proposals.getByRole('button', { name: 'Merge…' }).click();
  const merge = page.getByRole('region', { name: 'Merge hiring-push into main' });
  await expect(page.getByTestId('conflict-ghost')).toContainText('Boo! 1 cell is possessed.');
  await merge.getByLabel('Take hiring-push').check();
  await expect(page.getByTestId('conflict-ghost')).toContainText('Peace at last.');
  await merge.getByLabel('I have looked at these and want to go ahead').check();
  await merge.getByRole('button', { name: 'Merge (creates a merge version)' }).click();
  await expect(page.getByTestId('haunt-merged')).toBeVisible();
  await expect(cell(6, 1)).toHaveText('12,000');

  // 1:04 Bisect → lantern → blame → undo → rewind.
  await choose(page, 'Version', 'Find what broke it (bisect)');
  const bisect = page.getByRole('region', { name: 'Find what broke it (bisect)' });
  await bisect.getByLabel('Cell').fill('Plan!F16');
  await bisect.getByLabel('Value').fill('12');
  await bisect.getByRole('button', { name: 'Find the version' }).click();
  await expect(page.getByTestId('haunt-found')).toBeVisible();
  await expect(bisect.getByTestId('bisect-found')).toContainText(
    'It broke in “New office: base costs 63,000”',
  );
  await bisect.getByRole('button', { name: 'Who changed it? (Inputs!B5)' }).click();
  const blame = page.getByRole('complementary', { name: 'Cell history' });
  const office = blame
    .getByTestId('cell-history-list')
    .getByRole('listitem')
    .filter({ hasText: 'New office: base costs 63,000' });
  await expect(office).toContainText('49000 → 63000');
  await office.getByRole('button', { name: 'Undo this version' }).click();
  const undo = page.getByRole('region', { name: /Undo a version/ });
  await expect(undo.getByTestId('revert-status')).toBeVisible();
  const tick = undo.getByLabel('I have looked at these and want to go ahead');
  if (await tick.count()) await tick.check();
  await undo.getByRole('button', { name: 'Undo this version' }).click();
  await expect(page.getByTestId('haunt-rewound')).toBeVisible();
  await expect(cell(4, 1)).toHaveText('49,000');

  // 1:22 Delete → tombstone; bring back → rises.
  await (await scenarios()).getByRole('button', { name: 'Delete lean-q1' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete scenario' }).click();
  await expect(page.getByTestId('haunt-buried')).toContainText('R.I.P. lean-q1');
  await (await scenarios()).getByRole('button', { name: 'Bring back office-sublease' }).click();
  await expect(page.getByTestId('haunt-risen')).toContainText('office-sublease rises again');

  // 1:32 The clone pulls upstream changes.
  await page.goBack();
  await page
    .getByRole('link', { name: 'Startup runway (full demo) (my clone)', exact: true })
    .click();
  const bar = page.getByTestId('clone-bar');
  await expect(bar).toContainText('new versions you do not have yet');
  await expect(bar).toContainText('Pull request #4 is open.');
  await bar.getByRole('button', { name: 'Pull upstream changes…' }).click();
  const pull = page.getByRole('region', { name: 'Merge upstream/main into main' });
  await expect(pull.getByTestId('merge-status')).toContainText('without conflicts');
  const pullTick = pull.getByLabel('I have looked at these and want to go ahead');
  if (await pullTick.count()) await pullTick.check();
  await pull.getByRole('button', { name: 'Merge (creates a merge version)' }).click();
  await expect(page.getByTestId('haunt-merged')).toBeVisible();
  await expect(bar).toContainText('You have everything from the original.');

  // 1:46 Command search, right-click a sheet tab.
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Search commands' });
  await palette.getByRole('combobox').fill('history');
  await expect(palette.getByRole('option').first()).toContainText('History');
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Plan' }).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Actions for sheet Plan' })).toBeVisible();
  await page.keyboard.press('Escape');

  // 1:54 Daylight.
  await page.getByRole('button', { name: 'Halloween theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
});
