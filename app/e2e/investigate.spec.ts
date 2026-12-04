import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

async function saveEngineers(page: Page, value: string) {
  await cell(page, 5, 1).click();
  await page.keyboard.type(value);
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText(value);
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(save.getByTestId('change-list')).toBeVisible();
  await save.getByLabel('Message').fill(`Engineers to ${value}`);
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();
}

test('a result looks wrong: bisect finds the version, blame shows who, undo fixes it', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  for (const v of ['5', '6', '7', '8']) await saveEngineers(page, v);

  // Runway should be at least 12 months. Which version broke that?
  await page.getByRole('button', { name: 'Find what broke it (bisect)' }).click();
  const screen = page.getByRole('region', { name: 'Find what broke it (bisect)' });
  await screen.getByLabel('Cell').fill('Plan!F16');
  await screen.getByLabel('should be').selectOption('>=');
  await screen.getByLabel('Value').fill('12');
  await screen.getByRole('button', { name: 'Find the version' }).click();
  const found = screen.getByTestId('bisect-found');
  await expect(found).toContainText(/It broke in “Engineers to \d”/);
  await expect(found).toContainText('Check: Plan!F16 is at least 12.');
  await expect(screen.getByTestId('bisect-steps')).toContainText('passes');
  await expect(screen.getByTestId('bisect-steps')).toContainText('fails');
  const culprit = ((await found.locator('h3').textContent()) ?? '').match(/Engineers to (\d)/)![1]!;
  await expect(screen.getByTestId('bisect-changes')).toContainText(`Engineers (Inputs!B6)`);
  await expectNoViolations(page, 'Bisect result');

  // Who changed the input it edited?
  await screen.getByRole('button', { name: 'Who changed it? (Inputs!B6)' }).click();
  const history = page.getByRole('complementary', { name: 'Cell history' });
  await expect(history.getByTestId('cell-history-address')).toHaveText('Inputs!B6');
  await expect(page.locator('#address-box')).toHaveValue('B6');
  const list = history.getByTestId('cell-history-list');
  await expect(list.getByRole('listitem')).toHaveCount(5);
  await expect(list.getByRole('listitem').first()).toContainText('7 → 8');
  await expect(list).toContainText(`Engineers to ${culprit}`);
  await expectNoViolations(page, 'Cell history panel');

  // Undo the version that broke it.
  await list
    .getByRole('listitem')
    .filter({ hasText: `Engineers to ${culprit}` })
    .getByRole('button', { name: 'Undo this version' })
    .click();
  await expect(page.getByRole('region', { name: /Undo/ })).toBeVisible();
});

test('bisect explains when there is nothing to search', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('button', { name: 'Find what broke it (bisect)' }).click();
  await expect(page.getByTestId('bisect-too-few')).toBeVisible();
});
