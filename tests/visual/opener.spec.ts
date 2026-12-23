import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * What a new design opens on (D-234), with the browser tests' plain openers
 * switched off: a first visit lands in Video, upright, on a design picked at
 * random; it is not saved, listed on Home or named in the address until it is
 * changed; and once changed it is kept like any other design.
 */

const REAL_OPENERS = SIGNED_OUT_STORAGE.filter((entry) => entry.name !== 'ms.opener');
test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(REAL_OPENERS, baseURL ?? '')); } });

type Opened = { mode: string; aspect: string; template: string; name: string; playheadMs: number };

async function opened(page: Page): Promise<Opened> {
  return page.evaluate(() => {
    const handle = globalThis as unknown as { __motionStudio: { editor: { getState: () => { playheadMs: number; project: { mode: string; aspect: string; name: string; templateId?: string; scenes?: { templateId?: string }[] } } } } };
    const state = handle.__motionStudio.editor.getState();
    const p = state.project;
    return { mode: p.mode, aspect: p.aspect, template: p.templateId ?? p.scenes?.[0]?.templateId ?? '', name: p.name, playheadMs: state.playheadMs };
  });
}

test('a first visit opens Video on a design picked at random, kept only once it is changed', async ({ page }) => {
  /*
   * Until the design picked at random has loaded, an empty upright video,
   * standing still: never an image that plays and then jumps to the video.
   * Every frame from the first is recorded to see it.
   */
  await page.addInitScript(() => {
    const seen: { mode: string; aspect: string; template: string; playheadMs: number }[] = [];
    (globalThis as unknown as { __opening: typeof seen }).__opening = seen;
    const look = (): void => {
      const handle = (globalThis as unknown as { __motionStudio?: { editor: { getState: () => { playheadMs: number; project: { mode: string; aspect: string; scenes: { templateId: string }[] } } } } }).__motionStudio;
      if (handle !== undefined) {
        const state = handle.editor.getState();
        seen.push({ mode: state.project.mode, aspect: state.project.aspect, template: state.project.scenes[0]?.templateId ?? '', playheadMs: state.playheadMs });
      }
      if (seen.length < 2_000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto('/studio');
  await page.waitForSelector('canvas');
  await expect.poll(async () => (await opened(page)).playheadMs, { timeout: 15_000 }).toBeGreaterThan(0);
  const frames = await page.evaluate(() => (globalThis as unknown as { __opening: { mode: string; aspect: string; template: string; playheadMs: number }[] }).__opening);
  expect(frames.length).toBeGreaterThan(0);
  expect(frames.filter((frame) => frame.mode !== 'motionAd' || frame.aspect !== '9:16'), 'Video at 9:16 from the first frame').toEqual([]);
  expect(frames.filter((frame) => frame.template === 'blank' && frame.playheadMs > 0), 'nothing plays before the design is in').toEqual([]);
  expect(frames.at(-1)?.template).not.toBe('blank');
  const first = await opened(page);
  expect(first.mode).toBe('motionAd');
  expect(first.aspect).toBe('9:16');
  // Untouched: the address names no design, and Home lists none.
  await expect(page).toHaveURL(/\/studio$/);
  await page.goto('/home');
  await expect(page.locator('[data-home-design]')).toHaveCount(0);

  // A new video from Home opens on another design: the last ones picked are skipped.
  await page.goto('/studio?new=video');
  await page.waitForSelector('canvas');
  await expect.poll(async () => (await opened(page)).mode, { timeout: 15_000 }).toBe('motionAd');
  const second = await opened(page);
  expect(second.mode).toBe('motionAd');
  expect(second.template).not.toBe(first.template);

  // Changed, it is kept: named in the address and listed on Home.
  await page.evaluate(() => {
    const handle = globalThis as unknown as { __motionStudio: { editor: { getState: () => { setAspect: (aspect: string) => void } } } };
    handle.__motionStudio.editor.getState().setAspect('1:1');
  });
  await expect(page).toHaveURL(/\/studio\?project=prj_/, { timeout: 15_000 });
  await page.waitForTimeout(1_500);
  await page.goto('/home');
  await expect(page.locator('[data-home-design]')).toHaveCount(1, { timeout: 15_000 });
});
