import { expect, test } from '@playwright/test';

test('the sample opens with a short tour that outlines each control and does not come back', async ({
  page,
}) => {
  // A workbook link opened directly (or reloaded) is rendered without a server error.
  expect((await page.request.get('/w/not-a-workbook')).status()).toBe(200);
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  const tour = page.getByRole('region', { name: 'Guided tour' });
  await expect(tour).toContainText('Tour 1 of 4');
  await expect(tour).toContainText('change Engineers (B6)');
  await expect(page.getByRole('tablist', { name: 'Sheets' })).toHaveAttribute(
    'data-tour-active',
    'true',
  );

  await tour.getByRole('button', { name: 'Next tip' }).click();
  await expect(tour).toContainText('Scenario (branch)');
  await expect(page.getByTestId('scenario')).toHaveAttribute('data-tour-active', 'true');
  await expect(page.getByRole('tablist', { name: 'Sheets' })).not.toHaveAttribute(
    'data-tour-active',
  );
  await tour.getByRole('button', { name: 'Back' }).click();
  await expect(tour).toContainText('Tour 1 of 4');
  for (let i = 0; i < 3; i++) await tour.getByRole('button', { name: 'Next tip' }).click();
  await expect(tour).toContainText('Save version (commit)');
  await tour.getByRole('button', { name: 'Finish the tour' }).click();
  await expect(tour).toBeHidden();

  await page.reload();
  await expect(page.getByRole('grid')).toBeVisible();
  await expect(page.getByTestId('tour')).toHaveCount(0);
});
