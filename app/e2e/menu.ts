import { expect, type Locator, type Page } from '@playwright/test';

/** The command in an open menu, whichever kind of item it is (plain, toggle or choice). */
function command(popup: Locator, name: string): Locator {
  return popup
    .getByRole('menuitem', { name, exact: true })
    .or(popup.getByRole('menuitemcheckbox', { name, exact: true }))
    .or(popup.getByRole('menuitemradio', { name, exact: true }));
}

/** Opens a menu of the menu bar (File, Edit, Insert, Format, Version, Tools) and returns it. */
export async function openMenu(page: Page, menu: string): Promise<Locator> {
  await page.getByRole('menubar').getByRole('menuitem', { name: menu, exact: true }).click();
  const popup = page.getByRole('menu', { name: menu });
  await expect(popup).toBeVisible();
  return popup;
}

/** Opens a menu and chooses a command in it. */
export async function choose(page: Page, menu: string, name: string): Promise<void> {
  const popup = await openMenu(page, menu);
  await command(popup, name).click();
}

/** Opens a menu and returns one of its commands, for checking whether it is available. */
export async function menuCommand(page: Page, menu: string, name: string): Promise<Locator> {
  return command(await openMenu(page, menu), name);
}
