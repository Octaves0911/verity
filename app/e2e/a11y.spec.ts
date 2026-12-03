import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** WCAG 2.1 A and AA rules (design-system steering: WCAG AA). */
async function expectNoViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes
        .slice(0, 3)
        .map((n) => n.target.join(' '))
        .join('\n  ')}`,
  );
  expect(summary, `${label} has accessibility violations`).toEqual([]);
}

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  // The first-run tour stays open, so it is scanned too.
  await expect(page.getByTestId('tour')).toBeVisible();
}

test('home screen', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Try the sample model' })).toBeVisible();
  await expectNoViolations(page, 'Home');
});

test('editor, compare and history', async ({ page }) => {
  await openSample(page);
  await expectNoViolations(page, 'Editor');
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await cell(page, 5, 1).click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  await expect(page.getByTestId('narration-text')).toBeVisible();
  await expectNoViolations(page, 'Compare panel');
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(save.getByTestId('change-list')).toBeVisible();
  await expectNoViolations(page, 'Save dialog');
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();
  await page.getByRole('button', { name: 'History' }).click();
  await expect(page.getByTestId('history-list')).toBeVisible();
  await expectNoViolations(page, 'History panel');
});

test('merge with a conflict, and proposals', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Inputs' }).click();
  const saveAs = async (value: string) => {
    await cell(page, 5, 1).click();
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+s');
    const save = page.getByRole('dialog', { name: 'Save version (commit)' });
    await expect(save.getByTestId('change-list')).toBeVisible();
    await save.getByRole('button', { name: 'Save version' }).click();
    await expect(save).toBeHidden();
  };
  await page.getByTestId('scenario').click();
  await page.getByLabel('New scenario from the current version').fill('Lean');
  await page.getByRole('button', { name: 'Create' }).click();
  await saveAs('2');
  await page.getByTestId('scenario').click();
  await page.getByRole('button', { name: 'Switch to main' }).click();
  await saveAs('9');

  await page.getByRole('button', { name: 'Proposals' }).click();
  await page.getByRole('button', { name: 'New proposal' }).click();
  await page.getByLabel('Title').fill('Run lean');
  await page.getByRole('button', { name: 'Create proposal' }).click();
  await expect(page.getByTestId('proposal-detail')).toBeVisible();
  await expect(page.getByTestId('narration-text')).toBeVisible();
  await expectNoViolations(page, 'Proposal');

  await page.getByRole('button', { name: 'Merge…' }).click();
  await expect(page.getByTestId('merge-progress')).toBeVisible();
  await expectNoViolations(page, 'Merge screen');
});
