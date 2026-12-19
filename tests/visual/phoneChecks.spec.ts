import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Phone checks (D-193): the problems found on small phones, held from coming
 * back. Each width is a real phone's: the first iPhone SE at 320, small
 * Androids at 360, the iPhone 8 at 375, the iPhone 13 at 390, a Pixel at 412
 * and the largest iPhones at 430; then a phone on its side and a tablet.
 */

const PHONES = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 430, height: 932 },
] as const;
const OTHERS = [{ width: 844, height: 390 }, { width: 768, height: 1024 }] as const;
const STUDIO_ROUTES = ['/studio', '/privacy', '/terms', '/cookies', '/refunds', '/accessibility'] as const;
const SIGNED_OUT = { cookies: [], origins: [] };

async function openStudio(page: Page, url = '/studio?template=pop-float&aspect=9:16&frozen=1500'): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas', { timeout: 20_000 });
  await page.waitForTimeout(400);
}

/** How far the page reaches past the screen's own width, which `isMobile` would otherwise widen to fit. */
async function sidewaysOverflow(page: Page, width: number): Promise<number> {
  return page.evaluate((w) => document.documentElement.scrollWidth - w, width);
}

type Box = { name: string; x: number; y: number; width: number; height: number };

async function boxesOf(controls: Locator): Promise<Box[]> {
  return controls.evaluateAll((els) => els.flatMap((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return [];
    const name = (el.getAttribute('aria-label') ?? el.textContent).trim();
    return [{ name, x: r.x, y: r.y, width: r.width, height: r.height }];
  }));
}

function overlaps(boxes: readonly Box[]): string[] {
  const found: string[] = [];
  boxes.forEach((a, i) => {
    boxes.slice(i + 1).forEach((b) => {
      const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (across > 0.5 && down > 0.5) found.push(`${a.name} / ${b.name}`);
    });
  });
  return found;
}

test.describe('no page scrolls sideways on a phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const viewport of [...PHONES, ...OTHERS]) {
    test(`${viewport.width}×${viewport.height}: the studio and the legal pages`, async ({ page }) => {
      await page.setViewportSize(viewport);
      for (const route of STUDIO_ROUTES) {
        if (route === '/studio') await openStudio(page);
        else {
          await page.goto(route);
          await page.locator('h1').first().waitFor();
        }
        expect(await sidewaysOverflow(page, viewport.width), route).toBeLessThanOrEqual(1);
      }
    });
  }

  test.describe('the landing page, signed out', () => {
    test.use({ storageState: SIGNED_OUT });
    for (const viewport of PHONES) {
      test(`${viewport.width}×${viewport.height}`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/studio');
        await page.locator('h1').first().waitFor();
        expect(await sidewaysOverflow(page, viewport.width)).toBeLessThanOrEqual(1);
      });
    }
  });

  test('nor while a sheet or the Export window is open, at 320', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openStudio(page);
    for (const opener of ['[data-phone-menu]', '[data-phone-tool="designs"]', '[data-phone-tool="photos"]', '[data-phone-elements]', 'header [data-tour="export"]']) {
      await page.locator(opener).click();
      const dialog = page.getByRole('dialog').last();
      await expect(dialog).toBeVisible();
      expect(await sidewaysOverflow(page, 320), opener).toBeLessThanOrEqual(1);
      const box = await dialog.boundingBox();
      expect(box?.width ?? 999, opener).toBeLessThanOrEqual(320);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
  });
});

test.describe('the studio on a small phone', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [320, 360, 390] as const) {
    test(`${width} wide: no control lies over another, and each is at least 24 pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 640 });
      await openStudio(page);
      const controls = page.locator('header button, [data-phone-transport] button, [data-phone-toolbar] button, [data-purpose-bar] [role="radio"]');
      const boxes = await boxesOf(controls);
      expect(boxes.length).toBeGreaterThan(12);
      expect(overlaps(boxes)).toEqual([]);
      for (const box of boxes) {
        expect(box.width, box.name).toBeGreaterThanOrEqual(24);
        expect(box.height, box.name).toBeGreaterThanOrEqual(24);
        expect(box.x, box.name).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, box.name).toBeLessThanOrEqual(width + 0.5);
      }
    });
  }

  test('the project\'s name stays readable at 320: several letters, then an ellipsis', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openStudio(page);
    const title = page.locator('[data-phone-title]');
    const shown = await title.evaluate((el) => {
      const style = getComputedStyle(el);
      const text = el.textContent;
      // The share of the name that is in view, in letters.
      const letters = Math.floor((el.clientWidth / el.scrollWidth) * text.length);
      return { letters, ellipsis: style.textOverflow, width: el.clientWidth, full: el.scrollWidth <= el.clientWidth };
    });
    expect(shown.width).toBeGreaterThanOrEqual(56);
    expect(shown.full || shown.letters >= 6).toBe(true);
    expect(shown.ellipsis).toBe('ellipsis');
  });

  test('every Purpose can be reached, whole, at 320 and in a narrow column', async ({ page }) => {
    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
      await page.setViewportSize(viewport);
      await openStudio(page);
      const bar = page.locator('[data-purpose-bar]');
      for (const id of ['social', 'business', 'news', 'both']) {
        const part = bar.locator(`[data-workspace="${id}"]`);
        await part.scrollIntoViewIfNeeded();
        await expect(part, `${id} at ${viewport.width}`).toBeInViewport({ ratio: 1 });
        // Not cut mid-word inside its own pill.
        expect(await part.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), id).toBe(true);
      }
      const row = bar.locator('[data-purpose-row]');
      const scrolls = await row.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      // Where the row has to scroll, it says so with a faded edge and an arrow.
      if (scrolls) await expect(bar.locator('[data-side-scroll]').first()).toBeVisible();
      if (viewport.width === 320) expect(scrolls, 'all four fit at 320').toBe(false);
    }
  });

  test('every phone sheet\'s Close is at least 44 by 44 pixels', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openStudio(page);
    for (const opener of ['[data-phone-menu]', '[data-phone-tool="designs"]', '[data-phone-tool="add"]', '[data-phone-tool="text"]', '[data-phone-aspect]']) {
      await page.locator(opener).click();
      const close = page.locator('[data-bottom-sheet] button[aria-label^="Close"]');
      await expect(close).toBeVisible();
      const box = await close.boundingBox();
      expect(box?.width ?? 0, opener).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0, opener).toBeGreaterThanOrEqual(44);
      await close.click();
      await expect(page.locator('[data-bottom-sheet]')).toHaveCount(0);
    }
  });

  test.describe('signed out', () => {
    test.use({ storageState: SIGNED_OUT });

    test('the sign-in sheet\'s Close is at least 44 by 44 pixels too (D-192)', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 568 });
      await page.goto('/studio');
      await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Sign in' }).click();
      const close = page.locator('[data-sign-in-sheet] button[aria-label="Close"]');
      await expect(close).toBeVisible();
      const box = await close.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await close.click();
      await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0);
    });
  });

  test('Export\'s Image and Video choices are at least 24 pixels tall', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await openStudio(page);
    await page.locator('header [data-tour="export"]').click();
    const group = page.getByRole('group', { name: 'Save as' });
    for (const name of ['Image', 'Video']) {
      const box = await group.getByRole('button', { name }).boundingBox();
      expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(24);
    }
  });

  test('the page can be pinch-zoomed, but not from the picture', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStudio(page);
    // WCAG 1.4.4: the page itself zooms; a pinch on the stage zooms the picture's view instead (D-110).
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe('manipulation');
    expect(await page.locator('[data-phone-stage]').evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
    await page.goto('/privacy');
    await page.locator('h1').first().waitFor();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction)).toBe('manipulation');
  });

  test('turning the phone keeps the project', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openStudio(page);
    const read = (): Promise<string> => page.evaluate(() => {
      const editor = (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: unknown } } } }).__motionStudio.editor;
      return JSON.stringify(editor.getState().project);
    });
    const before = await read();
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.locator('[data-layout="phone"]')).toBeVisible();
    await page.waitForTimeout(400);
    expect(await read()).toBe(before);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    expect(await read()).toBe(before);
  });
});

test.describe('a phone on its side', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const viewport of [{ width: 844, height: 390 }, { width: 667, height: 375 }, { width: 568, height: 320 }]) {
    test(`${viewport.width}×${viewport.height}: the picture, the transport line and the tools all fit and work`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openStudio(page);
      // No window in the way: the layout is made for it.
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const canvas = await page.locator('canvas').boundingBox();
      expect(canvas?.height ?? 0).toBeGreaterThanOrEqual(200);
      expect(canvas?.width ?? 0).toBeGreaterThanOrEqual(110);
      for (const part of ['[data-phone-transport]', '[data-phone-toolbar="main"]', '[data-purpose-bar]']) {
        await expect(page.locator(part), part).toBeInViewport({ ratio: 1 });
      }
      const controls = page.locator('header button, [data-phone-transport] button, [data-phone-toolbar] button');
      const boxes = await boxesOf(controls);
      expect(overlaps(boxes)).toEqual([]);
      for (const box of boxes) expect(box.height, box.name).toBeGreaterThanOrEqual(24);
      // The picture lies beside the controls, never under them.
      const side = await page.locator('[data-phone-side]').boundingBox();
      expect((canvas?.x ?? 0) + (canvas?.width ?? 0)).toBeLessThanOrEqual(side?.x ?? 0);
      // And they work: Play plays, and a tool opens its sheet.
      const play = page.locator('[data-play-button]');
      const label = await play.getAttribute('aria-label');
      await play.click();
      await expect(play).not.toHaveAttribute('aria-label', label ?? '');
      await page.locator('[data-phone-tool="text"]').click();
      await expect(page.locator('[data-bottom-sheet]')).toBeVisible();
      expect(await sidewaysOverflow(page, viewport.width)).toBeLessThanOrEqual(1);
    });
  }
});

test.describe('the on-screen keyboard', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('a window stands above the keyboard while its caption is typed', async ({ page }) => {
    // A visual viewport this test can shrink, as a phone's keyboard does.
    await page.addInitScript(() => {
      const target = new EventTarget();
      const state = { height: window.innerHeight, offsetTop: 0 };
      // Defined, not assigned: `Object.assign` would read each getter once and keep the number.
      const fake = Object.defineProperties(target, {
        height: { get: () => state.height },
        width: { get: () => window.innerWidth },
        offsetTop: { get: () => state.offsetTop },
        offsetLeft: { value: 0 },
        scale: { value: 1 },
      });
      Object.defineProperty(window, 'visualViewport', { get: () => fake });
      (window as unknown as { __keyboard: (px: number) => void }).__keyboard = (px: number) => {
        state.height = window.innerHeight - px;
        target.dispatchEvent(new Event('resize'));
      };
    });
    await openStudio(page);
    await page.locator('header [data-tour="export"]').click();
    const caption = page.locator('[data-caption] textarea');
    await caption.scrollIntoViewIfNeeded();
    await caption.focus();
    await page.evaluate(() => { (window as unknown as { __keyboard: (px: number) => void }).__keyboard(336); });
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--keyboard-inset').trim())).toBe('336px');
    const above = 844 - 336;
    const scrim = await page.locator('.scrim').last().boundingBox();
    expect((scrim?.y ?? 0) + (scrim?.height ?? 999)).toBeLessThanOrEqual(above + 1);
    await expect.poll(async () => {
      const box = await caption.boundingBox();
      return (box?.y ?? 999) + (box?.height ?? 0) <= above + 1;
    }).toBe(true);
    // The keyboard goes when the field lets go of the focus.
    await caption.blur();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--keyboard-inset').trim())).toBe('');
  });
});
