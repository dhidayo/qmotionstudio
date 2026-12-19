import { expect, test, type Page } from '@playwright/test';
import { fakeTeamDesigns } from '../support/fakeTeamDesigns';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * Commenting can be found (D-205). Team comments live only on a design shared
 * with the team (any other design's Comments holds private notes, D-210), and
 * "Share with team" was two menus deep. Now the studio's top
 * bar has Share, on a computer and on a phone, for anyone on a team who may
 * share; once shared it says Shared and offers Stop sharing, and Comments is
 * beside it with the unread count. The API is the stand-in in
 * tests/support/fakeTeamDesigns.ts (the real journey: tests/accounts/teamDesigns.spec.ts).
 */

const DESKTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const IMAGE = '/studio?template=pop-float&aspect=1:1&frozen=3000';
const SHOTS = process.env['D205_SHOTS'];

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

for (const [where, viewport] of [['a computer', DESKTOP], ['a phone', PHONE]] as const) {
  test(`an editor shares the open design from the top bar, sees Comments with the unread count, and stops sharing, on ${where}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await fakeTeamDesigns(page, { role: 'editor' });
    await page.goto(IMAGE);
    await page.waitForSelector('canvas');

    const share = page.locator('header [data-share-button]');
    await expect(share).toHaveAttribute('data-share-button', 'share', { timeout: 20_000 });
    await expect(share).toHaveAccessibleName('Share with your team');
    await expect(share).toBeInViewport();
    // Comments is on every design (D-210): before sharing, it holds private notes.
    await expect(page.locator('header [data-comments-button]')).toHaveAttribute('data-comments-button', 'notes');
    if (viewport === DESKTOP) await expect(share).toHaveText('Share');

    await share.click();
    await expect(share).toHaveAttribute('data-share-button', 'shared', { timeout: 20_000 });
    await expect(share).toHaveAccessibleName('Shared with your team. Options');
    await expect(page.locator('[data-toast]')).toContainText('is shared with your team');
    const comments = page.locator('header [data-comments-button]');
    await expect(comments).toHaveAttribute('data-comments-button', 'team');
    await expect(comments).toBeInViewport();
    // The unread count, in the accent; said in words too.
    await expect(comments.locator('[data-comments-unread]')).toHaveText('1', { timeout: 20_000 });
    await expect(comments).toHaveAttribute('title', /1 unread/);
    await shot(page, `studio-share-comments-${viewport === DESKTOP ? 'computer' : 'phone'}`);

    // Shared: pressing it offers Stop sharing.
    await share.click();
    await page.getByRole('menuitem', { name: /Stop sharing/ }).click();
    await expect(share).toHaveAttribute('data-share-button', 'share', { timeout: 20_000 });
    await expect(comments).toHaveAttribute('data-comments-button', 'notes');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test('a viewer has no Share, since they cannot share', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await fakeTeamDesigns(page, { role: 'viewer' });
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/cloud/team');
  await page.goto(IMAGE);
  await page.waitForSelector('canvas');
  await answered;
  await expect(page.locator('[data-profile-button]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-share-button]')).toHaveCount(0);
});
