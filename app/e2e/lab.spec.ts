import { expect, test } from '@playwright/test';

test('a saved version and an unsaved edit both survive a reload', async ({ page }) => {
  await page.goto('/lab');
  const status = page.getByTestId('status');
  await expect(status).toContainText('All changes saved as a version');

  // Edit: the formula is calculated in the worker.
  await page.getByTestId('a1-input').fill('=2+3');
  await page.getByRole('button', { name: 'Set A1' }).click();
  await expect(page.getByTestId('a1-value')).toHaveText('= 5');
  await expect(status).toContainText('Unsaved changes');

  // Save a version.
  await page.getByTestId('message-input').fill('Set A1 to a formula');
  await page.getByRole('button', { name: 'Save version (commit)' }).click();
  await expect(page.getByTestId('history')).toContainText('Set A1 to a formula');
  await expect(status).toContainText('All changes saved as a version');

  // Reload: the history and the cell come back from IndexedDB.
  await page.reload();
  await expect(page.getByTestId('history')).toContainText('Set A1 to a formula');
  await expect(page.getByTestId('history')).toContainText('Start tracking');
  await expect(page.getByTestId('a1-input')).toHaveValue('=2+3');
  await expect(page.getByTestId('a1-value')).toHaveText('= 5');

  // An edit that was never saved as a version is still restored after a reload.
  await page.getByTestId('a1-input').fill('41');
  await page.getByRole('button', { name: 'Set A1' }).click();
  await expect(page.getByTestId('a1-value')).toHaveText('= 41');
  await page.reload();
  await expect(page.getByTestId('a1-input')).toHaveValue('41');
  await expect(status).toContainText('Unsaved changes');
});

test('the engine runs in a worker, so the page stays responsive', async ({ page }) => {
  await page.goto('/lab');
  await expect(page.getByTestId('status')).toBeVisible();
  const workers = page.workers().map((w) => w.url());
  expect(workers.some((url) => url.includes('/_next/static/'))).toBe(true);
  // The main thread is free: a timer keeps firing while the engine works on an edit.
  const ticks = await page.evaluate(async () => {
    let count = 0;
    const timer = setInterval(() => count++, 5);
    const input = document.querySelector<HTMLInputElement>('[data-testid="a1-input"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '=SUM(1,2,3)');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    clearInterval(timer);
    return count;
  });
  expect(ticks).toBeGreaterThan(20);
  await expect(page.getByTestId('a1-value')).toHaveText('= 6');
});
