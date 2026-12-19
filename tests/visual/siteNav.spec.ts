import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { fakeTeamOwner } from '../support/fakeTeam';
import { fakeMessages } from '../support/fakeMessages';

/**
 * The site's bar by who is looking (D-208): the shop window signed out; the
 * app signed in, with Upgrade on Free, the plan when paying, and Team and the
 * inbox button on a team; the same in the phone's menu. The API is the
 * stand-in in tests/support/. Every address is an example.test one.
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
    await expect(page.locator('[data-inbox-button]')).toHaveCount(0);
  });

  test('signed in on Pro, the plan and no Pricing', async ({ page }) => {
    await signedInOn(page, 'pro');
    await page.goto('/pricing');
    await expect(page.locator('[data-profile-button]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.lp-links [data-site-nav="plan"]')).toHaveAccessibleName('Your plan: Pro');
    expect(await links(page)).not.toContain('Pricing');
  });

  test('on a team, Team, the plan and Messages with the unread count, the profile last', async ({ page }) => {
    await fakeTeamOwner(page);
    await fakeMessages(page);
    await page.goto('/account');
    const inbox = page.locator('[data-inbox-button]');
    await expect(inbox.locator('[data-unread-badge]')).toHaveText('5', { timeout: 15_000 });
    await expect(inbox).toHaveAccessibleName('Messages, 5 unread');
    expect(await page.locator('.lp-links a').evaluateAll((els) => els.map((el) => el.getAttribute('data-site-nav')))).toEqual(['team', 'plan']);
    await expect(page.locator('.lp-links [data-site-nav="plan"]')).toHaveAttribute('href', '/team/plan');
    const last = await page.locator('.lp-nav-end > :not([hidden])').evaluateAll((els) => els.filter((el) => (el as HTMLElement).offsetParent !== null).map((el) => (el.hasAttribute('data-profile-button') ? 'profile' : el.hasAttribute('data-inbox-button') ? 'inbox' : 'other')));
    expect(last.slice(-2)).toEqual(['inbox', 'profile']);
    await inbox.click();
    await expect(page).toHaveURL(/\/inbox$/);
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

  test('on a team, the app under Menu and Messages in the bar', async ({ page }) => {
    await fakeTeamOwner(page);
    await fakeMessages(page);
    await page.goto('/account');
    await expect(page.locator('[data-inbox-button] [data-unread-badge]')).toHaveText('5', { timeout: 15_000 });
    await page.locator('[data-site-menu-button]').click();
    const items = page.locator('[data-site-menu] a');
    await expect(items).toHaveCount(3);
    expect(await items.evaluateAll((els) => els.map((el) => el.getAttribute('data-site-nav')))).toEqual(['studio', 'team', 'plan']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});
