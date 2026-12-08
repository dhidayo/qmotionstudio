import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * Play in the Export colour (D-182): "the Play button should be a color that
 * is easily seen. So, do color you used for Export button." Same fill as
 * Export in every state and both themes, words that clear 4.5:1, the same
 * accessible names, and a 44px target on a phone.
 */

type RGB = readonly [number, number, number];

function parse(css: string): RGB {
  const m = css.match(/rgba?\(([^)]+)\)/);
  if (!m?.[1]) throw new Error(`not a colour: ${css}`);
  const [r = 0, g = 0, b = 0] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  return [r, g, b];
}

function contrast(a: RGB, b: RGB): number {
  const lum = ([r, g, b]: RGB): number => {
    const ch = (v: number): number => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const colours = (button: Locator): Promise<{ bg: string; ink: string }> =>
  button.evaluate((el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, ink: s.color }; });

async function exportFill(page: Page): Promise<string> {
  return page.locator('[data-tour="export"]').first().evaluate((el) => {
    const pill = el.classList.contains('ui-btn--cta') ? el : el.querySelector('.ui-btn--cta');
    return pill ? getComputedStyle(pill).backgroundColor : '';
  });
}

/** The studio plays a design once as it opens: wait until it has stopped. */
async function settled(play: Locator): Promise<void> {
  await expect(play).toHaveAccessibleName(/^(Play|Replay)$/, { timeout: 30_000 });
}

type Handle = { __motionStudio: { editor: { getState: () => { setTheme: (t: string) => void } } } };

async function open(page: Page, theme: 'light' | 'dark', url = '/studio'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.evaluate((t) => { (globalThis as unknown as Handle).__motionStudio.editor.getState().setTheme(t); }, theme);
  await page.waitForTimeout(600);
}

/** Its colour at rest: the pointer moved off, the hover's fade finished. */
async function rest(page: Page, button: Locator): Promise<{ bg: string; ink: string }> {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(300);
  return colours(button);
}

const LIGHT_CTA = 'rgb(173, 72, 36)';

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme`, () => {
    test('on a computer: Play, Pause and Replay wear Export\'s fill, in Image and in Video', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      for (const url of ['/studio', '/studio?template=story-big-news&aspect=9:16']) {
        await open(page, theme, url);
        const play = page.locator('[data-play-button]').first();
        const fill = await exportFill(page);
        expect(fill).not.toBe('');
        if (theme === 'dark') expect(fill, 'the dark theme\'s own terracotta').not.toBe(LIGHT_CTA);
        // A video plays round as it opens; an image plays once and rests on Replay.
        const before = await rest(page, play);
        expect(before.bg, 'as it opens').toBe(fill);
        expect(contrast(parse(before.ink), parse(before.bg))).toBeGreaterThanOrEqual(4.5);
        for (let turn = 0; turn < 2; turn++) {
          const was = await play.getAttribute('aria-label');
          await play.click();
          await expect(play).not.toHaveAccessibleName(was ?? '');
          await expect(play).toHaveAccessibleName(/^(Play|Pause|Replay)$/);
          expect((await rest(page, play)).bg, `after ${was ?? ''}`).toBe(fill);
        }
        // Reached by keyboard, it shows the focus ring.
        await play.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(play).toBeFocused();
        const ring = await play.evaluate((el) => getComputedStyle(el).outlineStyle);
        expect(ring).not.toBe('none');
      }
    });

    test('Replay once an image has played to its rest, still in Export\'s fill', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, theme);
      const play = page.locator('[data-control-row] [data-play-button]');
      await expect(play).toHaveAccessibleName('Replay', { timeout: 30_000 });
      expect((await colours(play)).bg).toBe(await exportFill(page));
    });
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  for (const theme of ['light', 'dark'] as const) {
    test(`a round 44px Play in Export's fill (${theme})`, async ({ page }) => {
      await open(page, theme);
      const play = page.locator('[data-play-button]');
      await expect(play).toHaveCount(1);
      await settled(play);
      const box = await play.boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      const { bg, ink } = await colours(play);
      expect(bg).toBe(await exportFill(page));
      expect(contrast(parse(ink), parse(bg))).toBeGreaterThanOrEqual(4.5);
      await play.tap();
      await expect(play).toHaveAccessibleName('Pause');
      expect((await rest(page, play)).bg).toBe(bg);
    });
  }
});
