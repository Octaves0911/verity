import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';
import { choose } from './menu';

async function signInAs(page: Page, name: string) {
  await page.goto('/');
  const field = page.getByLabel('Your name on saved versions');
  await field.fill(name);
  await field.blur();
}

async function openDemo(page: Page) {
  await signInAs(page, 'Aman');
  await page.getByTestId('demo-tile').click();
  await expect(page.getByRole('heading', { name: 'Startup runway (full demo)' })).toBeVisible();
  await expect(page.getByRole('grid')).toBeVisible();
}

test('the full demo opens with its history, scenarios and a tour of where everything is', async ({
  page,
}) => {
  await openDemo(page);
  await expect(page.getByTestId('role-badge')).toHaveText(/Admin/);
  await expect(page.getByTestId('tour')).toContainText('Tour 1 of 8');
  await expect(page.getByTestId('tour')).toContainText('lean-q1 is already merged');
  await expect(page.getByTestId('scenario')).toHaveAttribute('data-tour-active', 'true');

  // Scenarios: one merged, two waiting, one deleted and recoverable.
  await page.getByTestId('scenario').click();
  const scenarios = page.getByRole('region', { name: 'Scenarios' });
  for (const name of ['main', 'lean-q1', 'hiring-push', 'growth-plan'])
    await expect(scenarios.getByRole('list', { name: 'All scenarios' })).toContainText(name);
  await expect(scenarios.getByRole('list', { name: 'All scenarios' })).toContainText('2 ahead');
  await expect(scenarios.getByRole('region', { name: 'Recently deleted' })).toContainText(
    'office-sublease',
  );
  await expectNoViolations(page, 'The demo’s scenario menu');
  await page.keyboard.press('Escape');

  // The tour walks through the rest and can be finished.
  for (let i = 0; i < 7; i++)
    await page.getByTestId('tour').getByRole('button', { name: 'Next tip' }).click();
  await expect(page.getByTestId('tour')).toContainText('A clone and its pull request');
  await page.getByTestId('tour').getByRole('button', { name: 'Finish the tour' }).click();
  await expect(page.getByTestId('tour')).toHaveCount(0);
});

test('the history graph shows the merge, the undo and three authors', async ({ page }) => {
  await openDemo(page);
  await choose(page, 'Version', 'History');
  const panel = page.getByRole('complementary', { name: 'History', exact: true });
  const list = panel.getByTestId('history-list');
  await expect(list).toContainText('Merge lean-q1 into main');
  await expect(list).toContainText('Revert "Other hires to 9"');
  await expect(list).toContainText('Priya');
  await expect(list).toContainText('Sam');
  await expect(panel.getByTestId('history-graph')).toBeVisible();
  await expectNoViolations(page, 'The demo’s history');
});

test('proposals: one merged, one with a conflict, one ready, one from a clone', async ({
  page,
}) => {
  await openDemo(page);
  await choose(page, 'Version', 'Proposals');
  const screen = page.getByRole('region', { name: 'Change proposals (pull requests)' });
  const list = screen.getByTestId('proposal-list');
  await expect(list).toContainText('#1');
  await expect(list).toContainText('Merged');
  await expect(list).toContainText('from Startup runway (full demo) (my clone) (main)');

  await screen.getByRole('button', { name: /#2 Hire two senior engineers/ }).click();
  await expect(screen.getByTestId('proposal-review')).toContainText(
    '1 conflict will need a decision',
  );
  const comments = screen.getByTestId('comment-list');
  await expect(comments).toContainText('Is 12,000 a month realistic for seniors?');
  await expect(comments).toContainText('Inputs!B7 = 12000');
  await expect(comments).toContainText('resolved');

  await screen.getByRole('button', { name: '← All proposals' }).click();
  await screen.getByRole('button', { name: /#3 Fix the cash shortfall/ }).click();
  await expect(screen.getByTestId('proposal-review')).toContainText(
    'It combines without conflicts',
  );
  await expectNoViolations(page, 'The demo’s proposals');
});

test('the waiting merge shows its conflict, and the ready one fixes the failing rules', async ({
  page,
}) => {
  await openDemo(page);
  // Rules: two fail, and the version that broke them is one click away.
  await choose(page, 'Tools', 'Guard rules');
  const rules = page.getByRole('dialog', { name: 'Guard rules' });
  const list = rules.getByTestId('rule-list');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list).toContainText('Cash never negative');
  await expect(list).toContainText('fails');
  await expect(list).toContainText('Revenue growth stays under 10%');
  await list
    .getByRole('listitem')
    .filter({ hasText: 'Runway at least 12 months' })
    .getByRole('button', { name: 'Find the version that broke it' })
    .click();
  await expect(rules.getByTestId('rule-origin')).toContainText(
    'It broke in “New office: base costs 63,000”',
  );
  await rules.getByRole('button', { name: 'Done' }).click();

  // hiring-push cannot merge until the conflict has a decision.
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Merge hiring-push into main' }).click();
  const conflict = page.getByRole('region', { name: 'Merge hiring-push into main' });
  await expect(conflict.getByTestId('merge-status')).toContainText(
    '1 conflict still needs a decision',
  );
  await expect(conflict.getByRole('button', { name: /Merge/ }).last()).toBeDisabled();
  await conflict.getByRole('button', { name: 'Cancel merge' }).click();

  // growth-plan moves main forward, and the rules pass again.
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Merge growth-plan into main' }).click();
  const ready = page.getByRole('region', { name: 'Merge growth-plan into main' });
  await expect(ready.getByTestId('merge-status')).toContainText('simply moves main forward');
  const tick = ready.getByLabel('I have looked at these and want to go ahead');
  if (await tick.count()) await tick.check();
  await ready.getByRole('button', { name: 'Move main forward' }).click();
  await choose(page, 'Tools', 'Guard rules');
  await expect(page.getByTestId('rule-list')).not.toContainText('fails');
});

test('the demo comes with a clone that is behind, with a pull request open', async ({ page }) => {
  await openDemo(page);
  await page.goBack();
  const card = page.getByTestId('workbook-card').filter({ hasText: '(my clone)' });
  await expect(card).toContainText('Clone of Startup runway (full demo)');
  await card.locator('.wb-card-link').click();
  await expect(page.getByRole('grid')).toBeVisible();
  const bar = page.getByTestId('clone-bar');
  await expect(bar).toContainText('The original has 4 new versions you do not have yet.');
  await expect(bar).toContainText('Pull request #4 is open.');
  await bar.getByRole('button', { name: 'Pull upstream changes…' }).click();
  const pull = page.getByRole('region', { name: 'Merge upstream/main into main' });
  await expect(pull.getByTestId('merge-status')).toContainText('4 versions');
  await expect(pull.getByTestId('merge-status')).toContainText('without conflicts');
});

test('someone else can look at the demo but not change it', async ({ page }) => {
  await openDemo(page);
  await page.goBack();
  await signInAs(page, 'Visitor');
  await page.getByRole('link', { name: 'Startup runway (full demo)', exact: true }).click();
  await expect(page.getByTestId('role-badge')).toHaveText(/View only/);
  await expect(page.getByTestId('read-only-banner')).toContainText('belongs to Aman');
});

test('opening the full demo again offers a clean retake', async ({ page }) => {
  await openDemo(page);
  await page.goBack();
  await expect(page.getByTestId('workbook-card')).toHaveCount(2);
  await page.getByTestId('demo-tile').click();
  const ask = page.getByRole('dialog', { name: 'Start the full demo again?' });
  await expect(ask).toContainText('replaced with fresh copies');
  await ask.getByRole('button', { name: 'Start again' }).click();
  await expect(page.getByRole('heading', { name: 'Startup runway (full demo)' })).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('workbook-card')).toHaveCount(2);
});
