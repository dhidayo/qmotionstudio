import { expect, test, type Page } from '@playwright/test';
import { BRAND } from '../../src/brand';

/**
 * The legal pages, the consent notices and the accessibility fixes (D-194).
 *
 * The legal pages are client routes like `/studio`, opened for everyone,
 * signed in or not. They never show a placeholder business detail (also
 * checked in src/legal/legal.test.ts), and are linked from the landing
 * page's footer and the studio's notice and account menu. The accessibility
 * audit of these pages is in a11y.spec.ts; this file checks behaviour.
 */

const SIGNED_OUT = { cookies: [], origins: [] };
const PAGES = [
  { path: '/privacy', title: 'Privacy policy' },
  { path: '/terms', title: 'Terms and conditions' },
  { path: '/cookies', title: 'Cookie and storage policy' },
  { path: '/refunds', title: 'Refund and cancellation policy' },
  { path: '/accessibility', title: 'Accessibility statement' },
] as const;

/** Every focusable thing on the page, tabbed through: none may be hidden under the sticky header (WCAG 2.4.11). */
async function obscuredByTab(page: Page, stops: number): Promise<string[]> {
  const hidden: string[] = [];
  // Instant scrolling, so each check sees where focus has landed rather than a scroll on its way.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const result = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const box = el.getBoundingClientRect();
      const points = [
        [box.left + box.width / 2, box.top + box.height / 2],
        [box.left + 2, box.top + 2],
        [box.right - 2, box.bottom - 2],
      ] as const;
      const seen = points.some(([x, y]) => {
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
        const top = document.elementFromPoint(x, y);
        return top !== null && (el === top || el.contains(top) || top.contains(el));
      });
      return seen ? null : `${el.localName} "${el.textContent.trim().slice(0, 30)}"`;
    });
    if (result !== null) hidden.push(result);
  }
  return hidden;
}

test.describe('the legal pages (D-194)', () => {
  test.use({ storageState: SIGNED_OUT });

  for (const { path, title } of PAGES) {
    test(`${path} is its own page, with a title, one heading and no placeholder`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page).toHaveTitle(`${title} | ${BRAND.name}`);
      await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      await expect(page.getByRole('heading', { name: 'In short' })).toBeVisible();
      await expect(page.locator('[data-legal-review]')).toContainText('A lawyer will review it');
      const text = await page.locator('body').innerText();
      expect(text).not.toContain('PLACEHOLDER');
      expect(text).not.toMatch(/example\.invalid/);
      // The current page is marked in the row of legal pages.
      await expect(page.locator('.lg-pages [aria-current="page"]')).toHaveAttribute('href', path);
      // No editor drawn.
      await expect(page.locator('[data-app-menu], [data-phone-menu]')).toHaveCount(0);
    });
  }

  test('a signed-in visit still opens the legal page, not the studio', async ({ page }) => {
    // The mark a signed-in account leaves (D-187), which sends `/` straight to the studio.
    await page.addInitScript(() => { localStorage.setItem('ms.account', '1'); });
    await page.goto('/terms');
    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Terms and conditions');
  });

  test('the landing page footer links every legal page, in the same place as on the legal pages', async ({ page }) => {
    await page.goto('/');
    const legal = page.getByRole('navigation', { name: 'Legal', exact: true });
    await expect(legal.getByRole('link')).toHaveText(['Privacy', 'Terms', 'Cookies', 'Refunds', 'Accessibility']);
    await expect(page.locator('[data-footer-notice]')).toContainText('You use it at your own risk');
    await expect(page.locator('[data-footer-notice]').getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    await legal.getByRole('link', { name: 'Accessibility' }).click();
    await expect(page).toHaveURL(/\/accessibility$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Accessibility statement');
    // The same footer, the same links, in the same order (WCAG 3.2.6).
    await expect(page.getByRole('navigation', { name: 'Legal', exact: true }).getByRole('link')).toHaveText(['Privacy', 'Terms', 'Cookies', 'Refunds', 'Accessibility']);
  });

  test('a keyboard reaches the content first, and the sticky header never hides what has focus', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/privacy');
    await page.waitForSelector('[data-legal-page]');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    expect(await obscuredByTab(page, 60)).toEqual([]);
  });

  test('reflows at 320 pixels and at 200% zoom, and keeps working with wider text spacing', async ({ page }) => {
    for (const { path } of PAGES) {
      // 320 CSS pixels is a 1280-pixel screen at 400% zoom (WCAG 1.4.10); 640 is 200% (1.4.4).
      for (const width of [320, 640]) {
        await page.setViewportSize({ width, height: 700 });
        await page.goto(path);
        await page.waitForSelector('[data-legal-page]');
        const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(over, `${path} at ${width}`).toBeLessThanOrEqual(0);
      }
      // WCAG 1.4.12's spacing: nothing may overflow sideways or be cut off.
      await page.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }' });
      await page.waitForTimeout(100);
      const spaced = await page.evaluate(() => ({
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        clipped: [...document.querySelectorAll('.lg-article p, .lg-article li, .lp-footer a')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'hidden').length,
      }));
      expect(spaced, path).toEqual({ over: 0, clipped: 0 });
    }
  });

  test('a link to a section lands on it, clear of the header', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/privacy#rights');
    await page.waitForSelector('[data-legal-page]');
    await page.waitForTimeout(400);
    const top = await page.locator('#rights-title').evaluate((el) => el.getBoundingClientRect().top);
    const header = await page.locator('.lp-header').evaluate((el) => el.getBoundingClientRect().bottom);
    expect(top).toBeGreaterThanOrEqual(header - 1);
  });
});

test.describe('the landing page, for the keyboard (D-194)', () => {
  test.use({ storageState: SIGNED_OUT });

  test('the sticky header never hides what has focus', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
    await page.waitForSelector('.lp-hero');
    expect(await obscuredByTab(page, 40)).toEqual([]);
  });

  test('reflows at 320 pixels', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    await page.waitForSelector('.lp-hero');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe('the studio (D-194)', () => {
  test('its own title, and its notice links the terms', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await expect(page).toHaveTitle(`Studio | ${BRAND.name}`);
    const notice = page.locator('[data-disclaimer]');
    await expect(notice).toContainText('Use it at your own risk');
    await expect(notice.getByRole('link', { name: /Terms/ })).toHaveAttribute('href', '/terms');
    await expect(notice.getByRole('link', { name: /Accessibility/ })).toHaveAttribute('target', '_blank');
  });

  test('the account menu links the legal pages and pauses previews', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.getByRole('button', { name: 'Account' }).click();
    const menu = page.getByRole('dialog', { name: 'Account' });
    const links = menu.getByRole('list', { name: 'Legal and accessibility' }).getByRole('link');
    await expect(links).toHaveCount(5);
    await expect(links.first()).toHaveAttribute('target', '_blank');
    const pause = menu.getByRole('switch', { name: 'Pause moving previews' });
    await expect(pause).toHaveAttribute('aria-checked', 'false');
    await pause.click();
    await expect(pause).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => localStorage.getItem('ms.previews'))).toBe('paused');
  });

  test('signed out, Sign in shows the notice with the Terms and Privacy policy, and no box is ticked for anyone', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    // Signed out (D-187): no account mark and no development account.
    await page.addInitScript(() => { localStorage.removeItem('ms.account'); localStorage.removeItem('ms.devAccount'); });
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.getByRole('button', { name: 'Account' }).click();
    const notice = page.getByRole('dialog', { name: 'Account' }).locator('[data-consent-notice]');
    await expect(notice).toHaveText('By continuing you agree to the Terms (opens in a new tab) and confirm you have read the Privacy policy (opens in a new tab).');
    await expect(notice.getByRole('link', { name: /Terms/ })).toHaveAttribute('href', '/terms');
    await expect(notice.getByRole('link', { name: /Privacy policy/ })).toHaveAttribute('href', '/privacy');
    await expect(page.locator('input[type="checkbox"]:checked')).toHaveCount(0);
  });
});

test.describe('the phone library (D-194)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('cards that play by themselves can be paused (WCAG 2.2.2)', async ({ page }) => {
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Designs', exact: true }).tap();
    const pause = page.locator('[data-pause-previews]');
    await expect(pause).toBeVisible();
    await expect(pause).toHaveAttribute('aria-pressed', 'false');
    await pause.tap();
    await expect(pause).toHaveAttribute('aria-pressed', 'true');
    await page.waitForTimeout(500);
    // Nothing plays by itself once paused.
    expect(await page.evaluate(() => [...document.querySelectorAll('video[data-autoplay-preview]')].filter((v) => !(v as HTMLVideoElement).paused).length)).toBe(0);
  });

  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 320, height: 568 }]) {
    test(`the studio notice has its own strip under the stage, and no transport control is under 24 pixels or overlaps another, at ${size.width} by ${size.height}`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto('/studio');
      await page.waitForSelector('canvas');
      const notice = page.locator('[data-disclaimer]');
      await expect(notice).toBeVisible();
      const stage = await page.locator('main').boundingBox();
      const canvas = await page.locator('main canvas').first().boundingBox();
      const strip = await notice.boundingBox();
      const link = await notice.getByRole('link', { name: /Terms/ }).boundingBox();
      if (!stage || !canvas || !strip || !link) throw new Error('missing a box');
      expect(strip.y).toBeGreaterThanOrEqual(stage.y + stage.height - 0.5);
      expect(strip.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 0.5);
      expect(link.height).toBeGreaterThanOrEqual(24);
      expect(link.x + link.width).toBeLessThanOrEqual(size.width);
      // The transport bar starts below it, so nothing sits on top of anything else.
      const transport = await page.getByRole('button', { name: /Play|Pause/ }).first().boundingBox();
      if (transport) expect(transport.y).toBeGreaterThanOrEqual(strip.y + strip.height - 0.5);

      // Every control on the transport line is at least 24 pixels, on screen, and clear of the others (WCAG 2.5.8).
      const boxes = await page.locator('[data-phone-transport] button').evaluateAll((els) =>
        els.map((el) => {
          // A button's visible part: its pill if it has one, so a 44px touch area around a slim pill is judged by the pill.
          const r = (el.firstElementChild instanceof HTMLElement && el.firstElementChild.localName === 'span' ? el.firstElementChild : el).getBoundingClientRect();
          const hit = el.getBoundingClientRect();
          return { name: el.getAttribute('aria-label') ?? el.textContent.trim(), x: r.x, y: r.y, w: r.width, h: r.height, hw: hit.width, hh: hit.height, right: r.right, bottom: r.bottom };
        }));
      expect(boxes.length).toBeGreaterThanOrEqual(4);
      for (const b of boxes) {
        expect(b.hw, `${b.name} width`).toBeGreaterThanOrEqual(24);
        expect(b.hh, `${b.name} height`).toBeGreaterThanOrEqual(24);
        expect(b.x, `${b.name} on screen`).toBeGreaterThanOrEqual(0);
        expect(b.right, `${b.name} on screen`).toBeLessThanOrEqual(size.width);
      }
      for (const [i, a] of boxes.entries()) {
        for (const c of boxes.slice(i + 1)) {
          const overlap = a.x < c.right - 0.5 && c.x < a.right - 0.5 && a.y < c.bottom - 0.5 && c.y < a.bottom - 0.5;
          expect(overlap, `${a.name} overlaps ${c.name}`).toBe(false);
        }
      }
    });
  }
});
