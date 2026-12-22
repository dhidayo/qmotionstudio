import { expect, test, type Page } from '@playwright/test';
import { SIGNED_IN, SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { fakeTeamMember, fakeTeamOwner } from '../support/fakeTeam';
import { BRAND } from '../../src/brand';

/**
 * Navigation that takes people where they expect (D-231).
 *
 * An address the app does not have is "Page not found", at the address as
 * typed, with the site's bar and footer, signed in or out: never the studio,
 * which made a new design from a typing mistake. Unknown team sections and
 * order references say "not found" with a way back. Help is a page of its
 * own. The legal pages wear the site's own bar and footer. The sign-in sheet
 * gives focus back to the button that opened it. The account sessions are
 * stand-ins (tests/support/fakeTeam.ts); every address is an example.test one.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1366, height: 900 };
const PHONE = { width: 390, height: 844 };

/** The browser's mark that it was signed in, as route-boot.js reads it, before the page opens. */
async function markSignedIn(page: Page): Promise<void> {
  await page.addInitScript((mark) => { localStorage.setItem(mark.name, mark.value); }, SIGNED_IN);
}

async function expectNotFound(page: Page, path: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found', { timeout: 15_000 });
  expect(new URL(page.url()).pathname).toBe(path);
  await expect(page.locator('html')).toHaveAttribute('data-route', 'landing');
  // The site's bar and footer, and never the studio.
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await expect(page.locator('[data-site-footer]')).toBeVisible();
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
}

test.describe('Page not found', () => {
  for (const [where, viewport] of [['a computer', DESKTOP], ['a phone', PHONE]] as const) {
    test(`signed out, at the address typed, with the ways on, on ${where}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/no-such-page');
      await expectNotFound(page, '/no-such-page');
      const places = page.getByRole('navigation', { name: 'Where to go next' });
      const links = await places.locator('[data-not-found-place]').evaluateAll((all) => all.map((a) => [a.getAttribute('data-not-found-place'), a.getAttribute('href')]));
      expect(links).toEqual([['landing', '/'], ['designs', '/designs'], ['pricing', '/pricing'], ['help', '/help']]);
      // The logo goes to the landing page, named for what it shows.
      await expect(page.locator('[data-site-brand]')).toHaveAccessibleName(BRAND.name);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test(`signed in, never a new design, on ${where}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await markSignedIn(page);
      await fakeTeamOwner(page);
      await page.goto('/studoi?project=prj_typo');
      await expectNotFound(page, '/studoi');
      await expect(page.locator('[data-profile-button]').first()).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-site-brand]')).toHaveAccessibleName(`${BRAND.name}, Home`);
      const links = await page.locator('[data-not-found-place]').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
      expect(links).toEqual(['/home', '/designs', '/pricing', '/help']);
      // Nothing was saved as a design: the studio's store was never opened.
      const stores = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name));
      expect(stores.filter((name) => name !== undefined && /project|design/i.test(name))).toEqual([]);
    });
  }

  test('the admin console says the same to anyone but an admin, with the bar and footer', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/admin');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found', { timeout: 15_000 });
    await expect(page.locator('[data-site-footer]')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
    // The console's own "noindex, nofollow", once.
    await expect(page.locator('meta[name="robots"]')).toHaveCount(1);
  });
});

test.describe('unknown places under a page', () => {
  test('a team section that does not exist says so, with the way back to the overview', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/team/nope');
    await expect(page.locator('[data-team-section-missing]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-team-section-title]')).toHaveText('Page not found');
    await expect(page.getByRole('navigation', { name: 'Team sections' }).locator('[aria-current="page"]')).toHaveCount(0);
    await page.locator('[data-team-overview-link]').click();
    await expect(page).toHaveURL(/\/team$/);
    await expect(page.locator('[data-team-section="overview"]')).toBeVisible();
  });

  test('a section only managers have is not found for a member', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamMember(page);
    await page.goto('/team/invitations');
    await expect(page.locator('[data-team-section-missing]')).toBeVisible({ timeout: 15_000 });
  });

  test('an order reference the account does not have says "Order not found", with Pricing and Home', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.route('**/api/orders/QMS-ZZZZZ', (route) => route.fulfill({
      status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'ORDER_NOT_FOUND', message: 'There is no order with that reference on this account.' }),
    }));
    await page.goto('/order?ref=QMS-ZZZZZ');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Order not found', { timeout: 15_000 });
    await expect(page.locator('[data-order-not-found="pricing"]')).toHaveAttribute('href', '/pricing');
    await expect(page.locator('[data-order-not-found="home"]')).toHaveAttribute('href', '/home');
  });

  test('a reference that is not one at all is not found either, never the order form', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/order?ref=nonsense');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Order not found', { timeout: 15_000 });
  });
});

test.describe('Help and the legal pages', () => {
  test('Help has the site’s bar and footer, the shortcuts and how to get in touch', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/help');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Help with ${BRAND.name}`, { timeout: 15_000 });
    await expect(page.locator('#keys dt').first()).toHaveText('Click');
    await expect(page.locator('[data-help-contact]')).toContainText('Our contact email address will be listed here soon.');
    await expect(page.locator('[data-site-footer] a[href="/help"]')).toBeVisible();
  });

  test('a legal page has the site’s bar, signed out, and the footer’s product links', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/terms');
    const bar = page.getByRole('navigation', { name: 'Main' });
    await expect(bar.locator('.lp-links [data-site-nav="templates"]')).toBeVisible({ timeout: 15_000 });
    await expect(bar.locator('.lp-links [data-site-nav="pricing"]')).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Open Studio' })).toBeVisible();
    const footer = page.getByRole('navigation', { name: 'Footer' });
    await expect(footer.getByRole('link')).toHaveText(['Templates', 'How it works', 'Pricing', 'Help']);
  });

  test('signed in, a legal page’s logo goes to Home', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await fakeTeamOwner(page);
    await page.goto('/privacy');
    await expect(page.locator('[data-profile-button]').first()).toBeVisible({ timeout: 15_000 });
    const logo = page.locator('header [data-site-brand]');
    await expect(logo).toHaveAccessibleName(`${BRAND.name}, Home`);
    await expect(logo).toHaveAttribute('href', '/home');
  });

  test('closing the sign-in sheet gives focus back to Sign in', async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.goto('/privacy');
    const signIn = page.locator('header [data-sign-in]');
    await signIn.click();
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Sign in' })).toHaveCount(0);
    await expect(signIn).toBeFocused();
  });
});

test('the studio has a way past its bar', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/studio?template=pop-float&aspect=1:1&frozen=1500');
  await page.waitForSelector('canvas', { timeout: 20_000 });
  await page.keyboard.press('Tab');
  const skip = page.locator('[data-studio-skip]');
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#studio-main')).toBeFocused();
});
