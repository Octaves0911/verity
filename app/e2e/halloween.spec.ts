import { expect, test } from '@playwright/test';
import { expectNoViolations } from './axe';

test('the Halloween clipart is on by default, the pumpkin button hides it, and the choice is remembered', async ({
  page,
}) => {
  await page.goto('/');
  const scene = page.getByTestId('halloween-scene');
  await expect(scene).toBeVisible();
  // Decorations are hidden from assistive technology and never take clicks.
  await expect(scene).toHaveAttribute('aria-hidden', 'true');
  expect(await scene.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
  await expectNoViolations(page, 'Home with the Halloween theme');

  const toggle = page.getByRole('button', { name: 'Halloween theme' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await toggle.click();
  // Daylight: the light theme, no clipart, and still readable.
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
  await expectNoViolations(page, 'Home in Daylight');
  await expect(scene).toHaveCount(0);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
  await expect(page.getByTestId('halloween-scene')).toHaveCount(0);
  await page.getByRole('button', { name: 'Halloween theme' }).click();
  await expect(page.getByTestId('halloween-scene')).toBeVisible();
});

test('saving a version sends up a ghost; with reduced motion nothing flies', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await page.locator('#cell-5-1').click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await expect(save.getByTestId('change-list')).toBeVisible();
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();
  await expect(page.locator('.spook-ghost-rise')).toHaveCount(1);
  await expect(page.locator('.spook-ghost-rise')).toHaveCount(0, { timeout: 5000 });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.getByTestId('halloween-scene')).toBeVisible();
  await expect(page.locator('.spook-bat').first()).toBeHidden();
  expect(
    await page.locator('.spook-ghost').evaluate((el) => getComputedStyle(el).animationName),
  ).toBe('none');
});

test('the editor passes the accessibility checks in Daylight too', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Halloween theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'day');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await page.locator('#cell-5-1').click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Version', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Compare (diff)' }).click();
  await expect(page.getByTestId('narration-text')).toBeVisible();
  await expectNoViolations(page, 'The editor in Daylight');
});
