import { expect, test, type Page } from '@playwright/test';

const cell = (page: Page, row: number, col: number) => page.locator(`#cell-${row}-${col}`);

/** Opens the sample and sets Engineers (Inputs!B6) to 7 without saving. */
async function hireSeven(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample model' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await cell(page, 5, 1).click();
  await page.keyboard.type('7');
  await page.keyboard.press('Enter');
  await expect(cell(page, 5, 1)).toHaveText('7');
}

/** Stands in for the server's AI proxy, so no real AI is called. */
async function fakeAi(page: Page, reply: string) {
  const posts: { task: string; facts: unknown }[] = [];
  await page.route('**/api/ai', async (route) => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ json: { available: true } });
    const body = request.postDataJSON() as { task: string; facts: unknown };
    posts.push(body);
    return route.fulfill({ json: { text: reply, model: 'test-model' } });
  });
  return posts;
}

test('without AI set up, the compare panel gives an automatic summary', async ({ page }) => {
  await hireSeven(page);
  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  const narration = page.getByTestId('narration');
  await expect(narration.getByTestId('narration-source')).toHaveText(/Automatic summary/);
  await expect(narration.getByTestId('narration-text')).toContainText(
    'Engineers (Inputs!B6) went from 4 to 7',
  );
  await expect(narration.getByTestId('narration-text')).toContainText(
    'Runway (months) (Plan!F16) moves from 14 to 10',
  );
  await expect(narration).toContainText('AI is not set up on this server.');
});

test('AI text is labelled, and a number the change does not contain is removed', async ({
  page,
}) => {
  const posts = await fakeAi(page, 'Engineers rise from 4 to 7, so runway falls from 14 to 11.');
  await hireSeven(page);
  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  const narration = page.getByTestId('narration');
  await expect(narration.getByTestId('narration-source')).toHaveText(/AI-generated/);
  await expect(narration.getByTestId('narration-text')).toHaveText(
    'Engineers rise from 4 to 7, so runway falls from 14 to [number removed].',
  );
  await expect(narration.getByTestId('narration-removed')).toContainText('Removed 1 number');
  expect(posts[0]!.task).toBe('narrate');
});

test('hiding values sends placeholders; the reply gets the values back', async ({ page }) => {
  const posts = await fakeAi(page, 'Runway moves from [v3] to [v4].');
  await hireSeven(page);
  await page.getByRole('button', { name: 'AI settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'AI settings' });
  await dialog.getByLabel(/Hide cell values from AI/).check();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Compare (diff)' }).click();
  await expect(page.getByTestId('narration-source')).toHaveText(/AI-generated/);
  const sent = JSON.stringify(posts.at(-1)!.facts);
  expect(sent).not.toContain('"7"');
  expect(sent).toContain('[v1]');
  await expect(page.getByTestId('narration-text')).not.toContainText('[v');

  // Switching AI off goes back to the automatic summary without asking the server.
  const before = posts.length;
  await page.getByRole('button', { name: 'AI settings' }).click();
  await dialog.getByLabel(/Use AI for summaries/).uncheck();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByTestId('narration-source')).toHaveText(/Automatic summary/);
  expect(posts.length).toBe(before);
});

test('drafting a version message with AI fills the fields; saving still needs a click', async ({
  page,
}) => {
  await fakeAi(page, 'Hire 7 engineers; runway falls to 10\n\nRaises Engineers from 4 to 7.');
  await hireSeven(page);
  await page.keyboard.press('ControlOrMeta+s');
  const save = page.getByRole('dialog', { name: 'Save version (commit)' });
  await save.getByRole('button', { name: 'Draft with AI' }).click();
  await expect(save.getByLabel('Message')).toHaveValue('Hire 7 engineers; runway falls to 10');
  await expect(save.getByLabel('Details (optional)')).toHaveValue('Raises Engineers from 4 to 7.');
  await expect(save.getByTestId('narration-source')).toHaveText(/AI-generated/);
  // Editing the text makes it the user's own.
  await save.getByLabel('Message').fill('Hire three more engineers');
  await expect(save.getByTestId('narration-source')).toHaveCount(0);
  await save.getByRole('button', { name: 'Save version' }).click();
  await expect(save).toBeHidden();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.getByRole('complementary', { name: /History/ })).toContainText(
    'Hire three more engineers',
  );
});
