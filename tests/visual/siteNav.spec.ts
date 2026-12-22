import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { fakeTeamOwner } from '../support/fakeTeam';
import { fakeMessages } from '../support/fakeMessages';

/**
 * The site's bar by who is looking (D-208, revised): the shop window signed
 * out, under Menu on a phone; signed in, actions only (Open Studio, the inbox
 * button on a team, the profile last), with one Upgrade link on Free and no
 * Menu. The API is the stand-in in tests/support/. Every address is an
 * example.test one.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

async function signedInOn(page: Page, plan: 'free' | 'pro'): Promise<void> {
  await page.route('**/api/auth/get-session', (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      session: { id: 's1', expiresAt: new Date(Date.now() + 864e5).toISOString() },
      user: { id: 'u1', email: 'tester@example.test', name: 'Tess Example', plan, planEndsAt: null, role: 'user', image: null },
    }),
  }));
}

const links = (page: Page): Promise<string[]> => page.locator('.lp-links a').allInnerTexts();

test.describe('the site’s bar on a computer', () => {
  test.use({ viewport: DESKTOP });

  test('signed out, the shop window and Sign in', async ({ page }) => {
    await page.goto('/pricing');
    await expect(page.locator('[data-sign-in]')).toBeVisible({ timeout: 15_000 });
    expect(await links(page)).toEqual(['Templates', 'How it works', 'Pricing']);
    await expect(page.locator('[data-inbox-button]')).toHaveCount(0);
  });

  test('signed in on Free, Upgrade and no shop window', async ({ page }) => {
    await signedInOn(page, 'free');
    await page.goto('/pricing');
    await expect(page.locator('[data-profile-button]')).toBeVisible({ timeout: 15_000 });
    expect(await links(page)).toEqual(['Upgrade']);
    await expect(page.locator('.lp-links [data-site-nav="upgrade"]')).toHaveAttribute('href', '/pricing');
    await expect(page.locator('[data-inbox-button]')).toHaveCount(0);
  });

  test('signed in on Pro, no links at all', async ({ page }) => {
    await signedInOn(page, 'pro');
    await page.goto('/pricing');
    await expect(page.locator('[data-profile-button]')).toBeVisible({ timeout: 15_000 });
    expect(await links(page)).toEqual([]);
  });

  test('on a team, no links: Messages with the unread count, the profile last', async ({ page }) => {
    await fakeTeamOwner(page);
    await fakeMessages(page);
    // The site's bar: /account is inside the app shell now (D-229), so the pricing page, which keeps the bar.
    await page.goto('/pricing');
    const inbox = page.locator('[data-inbox-button]');
    await expect(inbox.locator('[data-unread-badge]')).toHaveText('5', { timeout: 15_000 });
    await expect(inbox).toHaveAccessibleName('Messages, 5 unread');
    expect(await links(page)).toEqual([]);
    const last = await page.locator('.lp-nav-end > :not([hidden])').evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent !== null).map((el) => (el.hasAttribute('data-profile-button') ? 'profile' : el.hasAttribute('data-inbox-button') ? 'inbox' : 'other')));
    expect(last.slice(-2)).toEqual(['inbox', 'profile']);
    // Messages opens the Inbox in a window over the page (D-218); Escape closes it and gives focus back.
    await inbox.click();
    const window = page.getByRole('dialog', { name: 'Inbox' });
    await expect(window).toBeVisible();
    await expect(page).toHaveURL(/\/pricing$/);
    await expect(window.locator('[data-conversation-list]')).toBeVisible({ timeout: 15_000 });
    await expect(window.locator('[data-inbox-window-page]')).toHaveAttribute('href', '/inbox');
    await page.keyboard.press('Escape');
    await expect(window).toHaveCount(0);
    await expect(inbox).toBeFocused();
  });
});

test.describe('the site’s bar on a phone', () => {
  test.use({ viewport: PHONE });

  test('signed out, the shop window is under Menu', async ({ page }) => {
    await page.goto('/pricing');
    const button = page.locator('[data-site-menu-button]');
    await expect(button).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(await page.locator('[data-site-menu] a').allInnerTexts()).toEqual(['Templates', 'How it works', 'Pricing']);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-site-menu]')).toBeHidden();
    await expect(button).toBeFocused();
  });

  test('on a team, no Menu and Messages in the bar', async ({ page }) => {
    await fakeTeamOwner(page);
    await fakeMessages(page);
    // The site's bar: /account is inside the app shell now (D-229), so the pricing page, which keeps the bar.
    await page.goto('/pricing');
    await expect(page.locator('[data-inbox-button] [data-unread-badge]')).toHaveText('5', { timeout: 15_000 });
    await expect(page.locator('[data-site-menu-button]')).toHaveCount(0);
    await expect(page.locator('.lp-links a')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  test('on Free, Upgrade stays in the bar on one line, with no Menu', async ({ page }) => {
    await signedInOn(page, 'free');
    await page.goto('/');
    await expect(page.locator('[data-profile-button]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-site-menu-button]')).toHaveCount(0);
    const upgrade = page.locator('.lp-links [data-site-nav="upgrade"]');
    await expect(upgrade).toBeVisible();
    // One line, inside the bar, and the bar's height unchanged by it.
    const box = await upgrade.boundingBox();
    expect(box?.height ?? 0).toBeLessThanOrEqual(44);
    const nav = await page.locator('.lp-nav').boundingBox();
    expect(nav?.height ?? 0).toBeLessThanOrEqual(60);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
