import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ORIGIN, asNewVisitor, sessionOf, signInByApi, uniqueEmail } from './helpers';

/**
 * The profile (D-204), against the real Worker, Better Auth, D1 and the
 * local R2: sign in, set the name, upload a picture, see it in the header on
 * the home page and in the team console, then remove it. The routes' refusals
 * are tested in server/account.test.ts. Every address is an example.test one.
 */

test.describe.configure({ mode: 'serial' });

/** A 64 by 48 PNG, drawn by the browser itself, so the page cuts it square and sends a WebP. */
async function pictureFile(page: Page): Promise<Buffer> {
  const data = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(64, 48);
    const g = canvas.getContext('2d');
    if (g === null) throw new Error('No canvas');
    g.fillStyle = '#3d5a80';
    g.fillRect(0, 0, 64, 48);
    g.fillStyle = '#f2c14e';
    g.fillRect(16, 8, 32, 32);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  return Buffer.from(data);
}

async function newPage(browser: Browser): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  return { page: await context.newPage(), context };
}

test('a person sets their name and picture, sees them in the header and the team console, and removes the picture', async ({ browser }) => {
  test.setTimeout(120_000);
  const email = uniqueEmail('profile');
  const { page, context } = await newPage(browser);
  await page.goto('/');
  await signInByApi(page, email);
  // A Team plan of their own, so the team console has them as its owner.
  const plan = await page.request.post('/api/dev/team-plan?seats=3', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);

  // The name.
  await page.goto('/account');
  await expect(page.locator('[data-profile-email]')).toHaveText(email);
  await page.locator('[data-profile-name]').fill('  Ada Example ');
  await page.locator('[data-profile-save-name]').click();
  await expect(page.locator('[data-profile-name-status]')).toHaveText('Your name has been saved.');
  const button = page.locator('[data-profile-button]').first();
  await expect(button).toHaveAccessibleName('Account: Ada');
  await expect(button.locator('[data-avatar="initials"]')).toHaveText('AE');
  expect((await sessionOf(page.request))?.user).toMatchObject({ email });

  // The picture: cut square and sent as a WebP, stored, and served back to its owner.
  await page.locator('[data-profile-file]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: await pictureFile(page) });
  await expect(page.locator('[data-profile-picture-status]')).toHaveText('Your picture has been saved.', { timeout: 15_000 });
  const picture = button.locator('[data-avatar="picture"]');
  await expect(picture).toBeVisible();
  const src = await picture.getAttribute('src') ?? '';
  expect(src).toMatch(/^\/api\/account\/avatar\/[A-Za-z0-9_-]+\/[0-9a-f]{32}\.(webp|png)$/);
  const served = await page.request.get(src);
  expect(served.status()).toBe(200);
  expect(served.headers()['content-type']).toMatch(/^image\/(webp|png)$/);
  expect(served.headers()['x-content-type-options']).toBe('nosniff');
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);

  // Someone else cannot fetch it.
  const stranger = await newPage(browser);
  await stranger.page.goto('/');
  await signInByApi(stranger.page, uniqueEmail('stranger'));
  expect((await stranger.page.request.get(src)).status()).toBe(404);
  await stranger.context.close();

  // Home, by the logo: still signed in, with the picture (the logo goes to Home signed in, D-231).
  await page.locator('[data-site-brand]').first().click();
  await expect(page).toHaveURL(`${ORIGIN}/home`);
  await expect(page.locator('[data-home-page]')).toBeVisible();
  await expect(page.locator('[data-profile-button] [data-avatar="picture"]').first()).toHaveAttribute('src', src);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);

  // The team console: in the header, and beside their name in People.
  await page.goto('/team/people');
  await expect(page.locator('[data-team-section="people"]')).toBeVisible();
  await expect(page.locator('[data-profile-button] [data-avatar="picture"]').first()).toHaveAttribute('src', src);
  await expect(page.locator(`[data-team-members] img[src="${src}"]`)).toBeVisible();

  // Removed: the initials again, and the stored picture is gone.
  await page.goto('/account');
  await page.locator('[data-profile-remove]').click();
  await expect(page.locator('[data-profile-picture-status]')).toContainText('Your picture has been removed.');
  await expect(page.locator('[data-profile-button] [data-avatar="initials"]').first()).toHaveText('AE');
  expect((await page.request.get(src)).status()).toBe(404);

  await context.close();
});
