import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fakeFolders } from '../support/fakeFolders';

/**
 * Folders (D-224), on their harness page (tests/harness/folders.html) until
 * the designs library is built: the rail on a computer and the picker on a
 * phone, making, renaming and deleting folders by keyboard, moving a design
 * in and out, the message that says who will see a design before it goes
 * into a Team folder, and what a viewer may not do. The API is a stand-in
 * (tests/support/fakeFolders.ts); the real one is tested in
 * server/folders.test.ts.
 */

const HARNESS = '/tests/harness/folders.html';
const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const rail = (page: Page) => page.locator('[data-folder-rail]');
const designs = (page: Page) => page.locator('[data-designs] [data-design]');
const option = (page: Page, section: 'personal' | 'team', name: RegExp | string) =>
  page.locator(`[data-folder-section="${section}"]`).getByRole('button', { name, exact: false }).first();

async function open(page: Page): Promise<void> {
  await page.goto(HARNESS);
  await expect(rail(page).getByRole('heading', { name: 'My folders' })).toBeVisible();
}

test.describe('folders on a computer', () => {
  test.use({ viewport: DESKTOP });

  test('lists My folders and Team folders with counts, and every design under All designs', async ({ page }) => {
    await fakeFolders(page, 'editor');
    await open(page);
    await expect(designs(page)).toHaveCount(6);
    await expect(rail(page).getByRole('heading', { name: 'Team folders' })).toBeVisible();
    await expect(rail(page).getByText('Grace’s team · 6 people')).toBeVisible();
    // An editor files team designs but does not make Team folders.
    await expect(rail(page).getByRole('button', { name: 'New folder in My folders' })).toBeVisible();
    await expect(rail(page).getByRole('button', { name: 'New folder in Team folders' })).toHaveCount(0);
    await expect(option(page, 'personal', /^Clients\s+1 design$/)).toBeVisible();
    await option(page, 'personal', /^Clients/).click();
    await expect(designs(page)).toHaveCount(1);
    await expect(designs(page).first()).toContainText('Summer poster');
    await option(page, 'team', /^No folder/).click();
    await expect(designs(page)).toHaveCount(2);
    await rail(page).getByRole('button', { name: 'All designs' }).click();
    await expect(designs(page)).toHaveCount(6);
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations).toEqual([]);
  });

  test('makes, renames and deletes a folder with the keyboard alone, and deleting returns its designs to No folder', async ({ page }) => {
    const fake = await fakeFolders(page, 'editor');
    await open(page);
    await rail(page).getByRole('button', { name: 'New folder in My folders' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Spring work');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Made “Spring work”.' })).toBeAttached();
    // A new folder is chosen at once, and empty.
    await expect(option(page, 'personal', /^Spring work\s+0 designs$/)).toHaveAttribute('aria-current', 'true');
    await expect(designs(page)).toHaveCount(0);

    // F2 renames the focused folder; Escape gives it up, Enter keeps it.
    await option(page, 'personal', /^Spring work/).focus();
    await page.keyboard.press('F2');
    await page.keyboard.type('Gone');
    await page.keyboard.press('Escape');
    await expect(option(page, 'personal', /^Spring work/)).toBeVisible();
    await option(page, 'personal', /^Spring work/).focus();
    await page.keyboard.press('F2');
    await page.keyboard.type('Summer work');
    await page.keyboard.press('Enter');
    await expect(option(page, 'personal', /^Summer work/)).toBeVisible();

    // The arrows move between folders; Delete asks first, and says no design is deleted.
    await option(page, 'personal', /^Clients/).focus();
    await page.keyboard.press('ArrowUp');
    await expect(option(page, 'personal', /^No folder/)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Delete');
    const ask = page.locator('[data-confirm-dialog="delete-folder"]');
    await expect(ask).toContainText('Delete “Clients”?');
    await expect(ask).toContainText('Its design goes back to No folder. No design is deleted.');
    await ask.getByRole('button', { name: 'Delete folder' }).click();
    await expect(option(page, 'personal', /^Clients/)).toHaveCount(0);
    await expect(option(page, 'personal', /^No folder\s+4 designs$/)).toBeVisible();
    await rail(page).getByRole('button', { name: 'All designs' }).click();
    await expect(designs(page)).toHaveCount(6);
    expect(fake.sent.map((s) => `${s.method} ${s.path}`)).toEqual(['POST ', 'PATCH /new-1', 'DELETE /p-clients']);
  });

  test('opens Rename and Delete from a folder’s More menu, by keyboard', async ({ page }) => {
    await fakeFolders(page, 'editor');
    await open(page);
    await rail(page).getByRole('button', { name: 'More for “Ideas”' }).focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: '“Ideas”' });
    await expect(menu.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Delete…' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(rail(page).getByRole('button', { name: 'More for “Ideas”' })).toBeFocused();
  });

  test('moves a design into one of My folders and out again', async ({ page }) => {
    await fakeFolders(page, 'editor');
    await open(page);
    await page.getByRole('button', { name: 'Move “Café menu board” to folder…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Move to a folder' });
    await dialog.locator('[data-choices="personal"]').getByRole('radio', { name: 'Ideas' }).check();
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Moved to “Ideas”.' })).toBeVisible();
    await option(page, 'personal', /^Ideas/).click();
    await expect(designs(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Move “Café menu board” to folder…' }).click();
    await dialog.locator('[data-choices="personal"]').getByRole('radio', { name: 'No folder' }).check();
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await expect(designs(page)).toHaveCount(0);
  });

  test('says who will see a design before it goes into a Team folder, and shares it only then', async ({ page }) => {
    const fake = await fakeFolders(page, 'editor');
    await open(page);
    await page.getByRole('button', { name: 'Move “Café menu board” to folder…' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('[data-choices="team"]').getByRole('radio', { name: 'Brand' }).check();
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    // Nothing sent yet: first, who will see it.
    await expect(dialog).toHaveAttribute('data-move-to-folder', 'confirm');
    await expect(dialog.getByRole('heading', { name: 'Share with Grace’s team?' })).toBeVisible();
    await expect(dialog.locator('[data-who-will-see]')).toContainText('Everyone on the team will see it (Grace’s team: 6 people).');
    expect(fake.sent).toEqual([]);
    // Back changes nothing.
    await dialog.getByRole('button', { name: 'Back' }).click();
    await dialog.getByRole('button', { name: 'Move', exact: true }).click();
    await dialog.getByRole('button', { name: 'Share and move' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(fake.sent).toEqual([{ method: 'PUT', path: '/items', body: { space: 'team', ownerId: 'me', projectId: 'menu', folderId: 't-brand', share: true } }]);
    await option(page, 'team', /^Brand/).click();
    await expect(designs(page).first()).toContainText('Café menu board');

    // A design already shared is still introduced with who sees it.
    await rail(page).getByRole('button', { name: 'All designs' }).click();
    await page.getByRole('button', { name: 'Move “Product reel” to folder…' }).click();
    await page.getByRole('dialog').locator('[data-choices="team"]').getByRole('radio', { name: 'Campaigns' }).check();
    await page.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Move to “Campaigns”?' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(fake.sent).toHaveLength(1);
  });

  test('lets a viewer see Team folders but change nothing in them', async ({ page }) => {
    await fakeFolders(page, 'viewer');
    await open(page);
    await expect(rail(page).locator('[data-team-folders-note]')).toContainText('see the team’s folders but not change them');
    await expect(rail(page).getByRole('button', { name: 'New folder in Team folders' })).toHaveCount(0);
    await expect(rail(page).getByRole('button', { name: 'More for “Campaigns”' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Move “Launch teaser” to folder…' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-team-move-note]')).toContainText('only people who can change this design can move it');
    await expect(dialog.locator('[data-choices="team"]')).toHaveCount(0);
  });

  test('lets the owner make a Team folder', async ({ page }) => {
    const fake = await fakeFolders(page, 'owner');
    await open(page);
    await rail(page).getByRole('button', { name: 'New folder in Team folders' }).click();
    await page.getByRole('textbox', { name: 'New folder’s name' }).fill('Campaigns');
    await page.keyboard.press('Enter');
    // A name the team already has is refused, in words beside the field.
    await expect(page.getByRole('alert')).toHaveText('There is already a folder called “Campaigns”.');
    await page.getByRole('textbox', { name: 'New folder’s name' }).fill('Events');
    await page.keyboard.press('Enter');
    await expect(option(page, 'team', /^Events/)).toBeVisible();
    expect(fake.sent.filter((s) => s.method === 'POST').map((s) => s.body)).toEqual([{ space: 'team', name: 'Campaigns' }, { space: 'team', name: 'Events' }]);
  });
});

test.describe('folders on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test('chooses a folder from the compact picker', async ({ page }) => {
    await fakeFolders(page, 'editor');
    await page.goto(HARNESS);
    const picker = page.locator('[data-folder-picker]').getByRole('button', { name: /Folder: All designs/ });
    await expect(picker).toBeVisible();
    expect((await picker.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await picker.click();
    const sheet = page.getByRole('dialog', { name: 'Folders' });
    await sheet.getByRole('button', { name: /^Campaigns/ }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('[data-folder-picker]').getByRole('button', { name: /Folder: Campaigns/ })).toBeVisible();
    await expect(designs(page)).toHaveCount(1);
    await expect(designs(page).first()).toContainText('Launch teaser');
  });
});
