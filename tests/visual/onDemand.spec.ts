import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Effects and stickers drawn on demand (D-180).
 *
 * Their drawing downloads when a design first needs it. What a person must
 * never see is a frame drawn without it: a sticker just added that is not
 * there, snow that is missing, then appears. These hold a download back on
 * a cold page and check that the picture waits for it — keeping the frame
 * before the edit — then draws exactly what a page that already had it
 * draws; and that a download that fails says so, with Reload (D-171).
 */

test.skip(process.env['PW_PROD'] === '1', 'Reads the dev-only editor handle, which the production build rightly omits.');

test.use({ viewport: { width: 1366, height: 768 } });

type Handle = {
  editor: { getState(): { dispatch(action: unknown): void } };
  actions: { addOverlay(overlay: unknown): unknown; addSceneEffect(clip: unknown): unknown };
  art: { loaded(group: string): boolean; misses(): number };
};

/** A sticker, still, so the frame does not depend on when it is read. */
const STICKER = {
  id: 'ovl_cold', track: 0, startMs: 0, endMs: 60_000, kind: 'sticker',
  content: { kind: 'sticker', sticker: 'like', play: 'still', speed: 1 },
  transform: { x: 0.5, y: 0.5 }, enterAnim: 'none', exitAnim: 'none',
};

const SNOW = { id: 'fx_cold', effectId: 'snow', startMs: 0, endMs: 60_000, intensity: 1, params: {} };

const SOCIAL = /\/(src\/core\/stickers\/social\.ts|assets\/social-[^/]+\.js)(\?|$)/;
const ATMOSPHERE = /\/(src\/core\/effects\/frame\/atmosphere\.ts|assets\/atmosphere-[^/]+\.js)(\?|$)/;

const frame = (page: Page): Promise<string> => page.evaluate(() => document.querySelector('canvas')?.toDataURL('image/png') ?? '');

const art = (page: Page): Promise<{ social: boolean; atmosphere: boolean; misses: number }> => page.evaluate(() => {
  const handle = (globalThis as unknown as { __motionStudio: Handle }).__motionStudio;
  return { social: handle.art.loaded('social'), atmosphere: handle.art.loaded('atmosphere'), misses: handle.art.misses() };
});

async function open(page: Page): Promise<void> {
  await page.goto('/?template=el-cta-button&aspect=1:1&frozen=3000');
  await page.waitForSelector('canvas');
  await expect(page.locator('[data-canvas-loading]')).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(800);
}

async function add(page: Page, what: 'sticker' | 'snow'): Promise<void> {
  await page.evaluate(({ kind, sticker, snow }) => {
    const handle = (globalThis as unknown as { __motionStudio: Handle }).__motionStudio;
    const action = kind === 'sticker' ? handle.actions.addOverlay(sticker) : handle.actions.addSceneEffect(snow);
    handle.editor.getState().dispatch(action);
  }, { kind: what, sticker: STICKER, snow: SNOW });
}

/** What a page that already had the drawing shows once the same thing is added. */
async function warm(page: Page, what: 'sticker' | 'snow'): Promise<string> {
  await open(page);
  await add(page, what);
  let last = '';
  await expect.poll(async () => {
    const now = await frame(page);
    const settled = now === last;
    last = now;
    return settled;
  }, { intervals: [400] }).toBe(true);
  return last;
}

for (const [what, pattern, group] of [['sticker', SOCIAL, 'social'], ['snow', ATMOSPHERE, 'atmosphere']] as const) {
  test(`a ${what} added on a cold page waits for its drawing, then draws exactly as it should`, async ({ page, browser }) => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route(pattern, async (route: Route) => { await held; await route.fallback(); });

    await open(page);
    expect((await art(page))[group]).toBe(false);
    const before = await frame(page);

    await add(page, what);
    // Held back: the picture stays the design as it was, never the design without it.
    await page.waitForTimeout(1_000);
    expect(await frame(page)).toBe(before);
    expect((await art(page)).misses).toBe(0);

    release();
    await expect.poll(async () => (await art(page))[group]).toBe(true);
    await expect.poll(() => frame(page)).not.toBe(before);

    const other = await browser.newPage();
    const expected = await warm(other, what);
    await other.close();
    await expect.poll(() => frame(page)).toBe(expected);
    expect((await art(page)).misses).toBe(0);
  });
}

test('a drawing that cannot be downloaded says so, with Reload, and draws nothing wrong', async ({ page }) => {
  await page.route(SOCIAL, (route) => route.abort('internetdisconnected'));
  await open(page);
  const before = await frame(page);
  await add(page, 'sticker');
  const toast = page.locator('[data-toast]');
  await expect(toast).toContainText(/That design (could not be downloaded|is not on this device yet)/, { timeout: 15_000 });
  await expect(toast.getByRole('button', { name: 'Reload' })).toBeVisible();
  expect(await frame(page)).toBe(before);
  expect((await art(page)).misses).toBe(0);
});
