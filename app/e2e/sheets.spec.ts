import { expect, test, type Page } from '@playwright/test';
import { expectNoViolations } from './axe';

async function openSample(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
}

test('right-click a sheet tab to rename or delete it; there are no buttons for either', async ({
  page,
}) => {
  await openSample(page);
  await expect(page.getByRole('button', { name: 'Rename sheet' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete sheet' })).toHaveCount(0);

  // Right-click selects the tab and opens its menu where the pointer is.
  const plan = page.getByRole('tab', { name: 'Plan' });
  await plan.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Actions for sheet Plan' });
  await expect(menu).toBeVisible();
  await expect(plan).toHaveAttribute('aria-selected', 'true');
  await expectNoViolations(page, 'The sheet tab menu');

  // Rename.
  await menu.getByRole('menuitem', { name: 'Rename sheet' }).click();
  const input = page.getByLabel('New name for sheet Plan');
  await expect(input).toBeFocused();
  await input.fill('Costs');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Costs' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Plan' })).toHaveCount(0);

  // Delete, after confirming.
  await page.getByRole('tab', { name: 'Costs' }).click({ button: 'right' });
  await page
    .getByRole('menu', { name: 'Actions for sheet Costs' })
    .getByRole('menuitem', { name: 'Delete sheet' })
    .click();
  const confirm = page.getByRole('dialog', { name: 'Delete this sheet?' });
  await expect(confirm).toContainText('“Costs”');
  await confirm.getByRole('button', { name: 'Delete sheet' }).click();
  await expect(page.getByRole('tab')).toHaveCount(1);

  // The last sheet cannot be deleted.
  await page.getByRole('tab', { name: 'Inputs' }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Delete sheet' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Inputs' })).toBeFocused();
});

test('the same actions work from the keyboard, and a double-click renames', async ({ page }) => {
  await openSample(page);
  const inputs = page.getByRole('tab', { name: 'Inputs' });
  await inputs.focus();

  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'Actions for sheet Inputs' });
  await expect(menu.getByRole('menuitem', { name: 'Rename sheet' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Delete sheet' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await page.getByLabel('New name for sheet Inputs').fill('Assumptions');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Assumptions' })).toBeVisible();

  // F2 renames straight away.
  await page.getByRole('tab', { name: 'Assumptions' }).focus();
  await page.keyboard.press('F2');
  await expect(page.getByLabel('New name for sheet Assumptions')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: 'Assumptions' })).toBeVisible();

  // Double-click, as before.
  await page.getByRole('tab', { name: 'Plan' }).dblclick();
  await expect(page.getByLabel('New name for sheet Plan')).toBeVisible();
});

test('a click elsewhere closes the menu', async ({ page }) => {
  await openSample(page);
  await page.getByRole('tab', { name: 'Plan' }).click({ button: 'right' });
  await expect(page.getByRole('menu')).toBeVisible();
  await page.getByRole('grid').click({ position: { x: 300, y: 200 } });
  await expect(page.getByRole('menu')).toHaveCount(0);
});
