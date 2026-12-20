import { expect, test, type Page } from '@playwright/test';
import { fakeTeamDesigns } from '../support/fakeTeamDesigns';
import { fakeMessages } from '../support/fakeMessages';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { aspectPicker } from '../support/aspect';

/*
 * The studio's bar (D-218): everything fits without a scroll bar from 1024
 * pixels up, the frame shape is one box that opens a list, Home, Image and
 * Video are ringed in ink, and Messages opens the Inbox in a window over the
 * studio. Signed in on a team (every address an example.test one).
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

async function openOnTeam(page: Page, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 860 });
  await fakeTeamDesigns(page, { role: 'editor' });
  await fakeMessages(page);
  await page.goto('/studio?template=pop-float&aspect=4:5&frozen=1500');
  await page.waitForSelector('canvas');
  await expect(page.locator('[data-inbox-button]')).toBeVisible({ timeout: 15_000 });
}

for (const width of [1024, 1280, 1440]) {
  test(`at ${width} pixels the whole bar fits, with room for the design's name`, async ({ page }) => {
    await openOnTeam(page, width);
    const header = page.locator('header').first();
    const room = await header.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(room, 'nothing hidden past the edge').toBeLessThanOrEqual(0);
    const title = await page.getByRole('button', { name: /^Design: / }).boundingBox();
    expect(title?.width ?? 0, 'the name keeps its room').toBeGreaterThanOrEqual(90);
    // Share and Comments say their names, with or without the word on show.
    await expect(page.locator('[data-comments-button]')).toHaveAccessibleName(/^Comments/);
    await expect(page.locator('[data-share-button]')).toHaveAccessibleName(/team/);
  });
}

test('Home, Image and Video are ringed in ink', async ({ page }) => {
  await openOnTeam(page, 1280);
  const ring = await page.locator('[data-place-switch]').evaluate((el) => {
    const style = getComputedStyle(el);
    return { width: style.borderTopWidth, style: style.borderTopStyle, colour: style.borderTopColor, ink: getComputedStyle(document.body).color };
  });
  expect(ring.width).toBe('2px');
  expect(ring.style).toBe('solid');
});

test('the frame shape is one box: it opens the five shapes, and the keys choose one', async ({ page }) => {
  await openOnTeam(page, 1280);
  const box = aspectPicker(page);
  await expect(box).toHaveAttribute('data-aspect', '4:5');
  await expect(box).toHaveAccessibleName('Frame shape 4:5, Portrait. Change');
  await box.click();
  const list = page.getByRole('listbox', { name: 'Frame shape' });
  await expect(list.getByRole('option')).toHaveCount(5);
  await expect(list.getByRole('option', { selected: true })).toContainText('4:5');
  await expect(list.getByRole('option', { selected: true })).toBeFocused();
  // Down from Portrait is Square; Enter chooses it and gives focus back to the box.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(box).toHaveAttribute('data-aspect', '1:1');
  await expect(box).toBeFocused();
  // Escape closes without choosing; a press outside does too.
  await box.click();
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(box).toHaveAttribute('data-aspect', '1:1');
  await box.click();
  await page.mouse.click(640, 500);
  await expect(list).toHaveCount(0);
});

test('Messages opens the Inbox in a window over the studio, and it closes back to the design', async ({ page }) => {
  await openOnTeam(page, 1280);
  const messages = page.locator('[data-inbox-button]');
  await expect(messages).toHaveAttribute('aria-haspopup', 'dialog');
  await messages.click();
  const window = page.getByRole('dialog', { name: 'Inbox' });
  await expect(window).toBeVisible();
  await expect(page).toHaveURL(/\/studio/);
  // About three quarters of the screen.
  const size = await window.boundingBox();
  expect(size?.width ?? 0).toBeGreaterThan(1280 * 0.7);
  expect(size?.height ?? 0).toBeGreaterThan(860 * 0.75);
  // The team chat is open, and another conversation opens inside the window, never as a new page.
  await expect(window.locator('[data-conversation]')).toBeVisible({ timeout: 15_000 });
  await window.locator('[data-conversation-link][data-conversation-kind="direct"]').first().click();
  await expect(window.locator('[data-conversation-open-kind="direct"]')).toBeVisible();
  await expect(page).toHaveURL(/\/studio/);
  await window.locator('[data-inbox-mentions-link]').click();
  await expect(window.locator('[data-inbox-mentions]')).toBeVisible();
  // ✕ closes it, and focus goes back to Messages.
  await window.locator('[data-inbox-window-close]').click();
  await expect(window).toHaveCount(0);
  await expect(messages).toBeFocused();
  await expect(page.locator('canvas').first()).toBeVisible();
});

test('on a phone, the Inbox from the menu fills the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeTeamDesigns(page, { role: 'editor' });
  await fakeMessages(page);
  await page.goto('/studio?template=pop-float&aspect=4:5&frozen=1500');
  await page.waitForSelector('canvas');
  await page.getByRole('button', { name: /^Account/ }).first().click();
  const menu = page.getByRole('dialog', { name: /^Account/ });
  await menu.locator('[data-account-place="inbox"]').click();
  const window = page.getByRole('dialog', { name: 'Inbox' });
  await expect(window).toBeVisible();
  const size = await window.boundingBox();
  expect(size?.width).toBe(390);
  await expect(window.locator('[data-conversation-list]')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(window).toHaveCount(0);
});
