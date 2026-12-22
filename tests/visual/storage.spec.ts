import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { SIGNED_IN, SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * The Storage panel on the account page, Home's notice about designs at risk
 * when a plan lapses, and "Can't find a design?" (D-223), at a computer's and
 * a phone's width. The API is a stand-in answered here; every address is an
 * example.test one.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const DAY = 24 * 3_600_000;
const GB = 1_000_000_000;

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) });
}

async function signedIn(page: Page): Promise<void> {
  await page.addInitScript((mark) => { localStorage.setItem(mark.name, mark.value); }, SIGNED_IN);
  await page.route('**/api/auth/get-session', (route) => json(route, {
    session: { id: 's1', expiresAt: new Date(Date.now() + 30 * DAY).toISOString() },
    user: { id: 'u1', email: 'grace@acme.example.test', name: 'Grace Example', plan: 'free', planEndsAt: null, planSeats: null, role: 'user', image: null },
  }));
  await page.route('**/api/cloud/usage', (route) => json(route, { usedBytes: 1_400_000_000, limitBytes: GB, canUpload: false, canRead: true, versionsKept: 5 }));
  await page.route('**/api/cloud/projects', (route) => json(route, { projects: [] }));
}

const NOW = Date.now();
const designs = [
  { id: 'prj_launch', name: 'Launch teaser', updatedAt: NOW - 2 * DAY, bytes: 610_000_000 },
  { id: 'prj_menu', name: 'Café menu board', updatedAt: NOW - 9 * DAY, bytes: 420_000_000 },
  { id: 'prj_spring', name: 'Spring sale', updatedAt: NOW - DAY, bytes: 310_000_000 },
  { id: 'prj_cover', name: 'Podcast cover', updatedAt: NOW - 20 * DAY, bytes: 60_000_000 },
];
const ENDED = NOW - 6 * DAY;
const TRIM = ENDED + 30 * DAY;

async function fakeStorage(page: Page, risk: boolean): Promise<void> {
  await page.route('**/api/cloud/storage', (route) => json(route, {
    usedBytes: 1_400_000_000, limitBytes: GB, ownBytes: 1_400_000_000, sharedAllowance: false, designCount: 4,
    largest: designs,
    risk: risk
      ? { kind: 'plan', plan: 'pro', ended: true, endsAt: ENDED, trimAt: TRIM, keepBytes: GB, designs: [designs[1], designs[3]], bytes: 480_000_000 }
      : null,
  }));
}

const longDate = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

async function noSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

for (const [where, viewport] of [['computer', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`Storage on a ${where}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 });

    test('the account page shows space used, the largest designs and the designs at risk', async ({ page }) => {
      await signedIn(page);
      await fakeStorage(page, true);
      await page.goto('/account');
      const panel = page.locator('[data-storage-panel]');
      await expect(panel.locator('[data-storage-used]')).toHaveText('1.4 GB of 1 GB used (400.0 MB over)', { timeout: 15_000 });
      await expect(panel.getByRole('heading', { name: 'Storage', level: 2 })).toBeVisible();

      const largest = panel.locator('[data-storage-list="large"]');
      await expect(largest).toHaveCount(4);
      await expect(largest.first().getByRole('link', { name: 'Launch teaser' })).toHaveAttribute('href', '/studio?project=prj_launch');
      await expect(largest.first()).toContainText('610.0 MB');

      const risk = panel.locator('[data-storage-risk="ended"]');
      await expect(risk).toContainText(`Your plan ended on ${longDate(ENDED)}.`);
      await expect(risk.locator('[data-storage-trim-date]')).toHaveText(longDate(TRIM));
      expect(await risk.locator('[data-storage-list="at-risk"]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-storage-design')))).toEqual(['prj_menu', 'prj_cover']);
      await expect(risk.locator('[data-storage-renew]')).toHaveAttribute('href', '/pricing');
      await expect(risk).toContainText('Copies on your devices are not touched.');
      await noSidewaysScroll(page);

      const axe = await new AxeBuilder({ page }).include('[data-storage-panel]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(axe.violations).toEqual([]);
    });

    test('the panel, the notice and the help read clearly in the dark theme', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await signedIn(page);
      await fakeStorage(page, true);
      await page.goto('/account');
      await expect(page.locator('[data-storage-risk]')).toBeVisible({ timeout: 15_000 });
      const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
      expect((await new AxeBuilder({ page }).include('[data-storage-panel]').withTags(tags).analyze()).violations).toEqual([]);
      await page.goto('/home');
      await expect(page.locator('[data-home-notice="storage"]')).toBeVisible({ timeout: 15_000 });
      await page.locator('[data-find-help] summary').click();
      expect((await new AxeBuilder({ page }).include('[data-home-notice="storage"]').include('[data-find-help]').withTags(tags).analyze()).violations).toEqual([]);
    });

    test('Home warns calmly when designs are at risk, links to the list, and rests for a day', async ({ page }) => {
      await signedIn(page);
      await fakeStorage(page, true);
      await page.goto('/home');
      const notice = page.locator('[data-home-notice="storage"]');
      await expect(notice).toBeVisible({ timeout: 15_000 });
      await expect(notice.getByRole('heading', { name: 'Your plan has ended' })).toBeVisible();
      await expect(notice).toContainText(`2 designs in your account don’t fit in Free’s 1 GB and will be removed from your account on ${longDate(TRIM)}.`);
      await expect(notice.locator('[data-home-storage-see]')).toHaveAttribute('href', '/account#storage');
      await noSidewaysScroll(page);

      await notice.locator('[data-home-storage-dismiss]').click();
      await expect(notice).toHaveCount(0);
      await page.reload();
      await expect(page.locator('[data-home-create]')).toBeVisible();
      await page.waitForTimeout(500);
      await expect(page.locator('[data-home-notice="storage"]')).toHaveCount(0);
    });

    test('Home says nothing when nothing is at risk', async ({ page }) => {
      await signedIn(page);
      let asked = 0;
      await page.route('**/api/cloud/storage', (route) => {
        asked += 1;
        return json(route, { usedBytes: 1, limitBytes: GB, ownBytes: 1, sharedAllowance: false, designCount: 0, largest: [], risk: null });
      });
      await page.goto('/home');
      await expect.poll(() => asked, { timeout: 15_000 }).toBeGreaterThan(0);
      await expect(page.locator('[data-home-notice="storage"]')).toHaveCount(0);
    });

    test('an empty Home offers “Can’t find a design?”, with the Bin, Shared, other devices and the account signed in', async ({ page }) => {
      await signedIn(page);
      await fakeStorage(page, false);
      await page.goto('/home');
      const help = page.locator('[data-find-help="home"]');
      await expect(help).toBeVisible({ timeout: 15_000 });
      await expect(help.locator('[data-find-help-reason="bin"]')).toBeHidden();
      // Folded until asked, then opened from the keyboard.
      await help.locator('summary').focus();
      await page.keyboard.press('Enter');
      await expect(help).toHaveAttribute('open', '');
      expect(await help.locator('[data-find-help-reason]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-find-help-reason')))).toEqual(['bin', 'shared', 'device', 'account']);
      await expect(help.getByRole('link', { name: 'Open the Bin' })).toHaveAttribute('href', '/designs?view=bin');
      await expect(help.getByRole('link', { name: 'Open Shared' })).toHaveAttribute('href', '/designs?view=shared');
      await expect(help.locator('[data-find-help-account]')).toHaveText('Grace Example (grace@acme.example.test)');
      await noSidewaysScroll(page);
      const axe = await new AxeBuilder({ page }).include('[data-find-help]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(axe.violations).toEqual([]);
    });

    test('signed out, “Can’t find a design?” offers to sign in', async ({ page }) => {
      await page.route('**/api/auth/get-session', (route) => json(route, null));
      await page.goto('/home');
      const help = page.locator('[data-find-help="home"]');
      await expect(help).toBeVisible({ timeout: 15_000 });
      await help.locator('summary').click();
      await expect(help.locator('[data-find-help-sign-in]')).toBeVisible();
      await expect(help.locator('[data-find-help-account]')).toHaveCount(0);
    });
  });
}
