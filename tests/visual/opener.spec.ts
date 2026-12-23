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

type Opened = { mode: string; aspect: string; template: string; name: string };

async function opened(page: Page): Promise<Opened> {
  return page.evaluate(() => {
    const handle = globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { mode: string; aspect: string; name: string; templateId?: string; scenes?: { templateId?: string }[] } } } } };
    const p = handle.__motionStudio.editor.getState().project;
    return { mode: p.mode, aspect: p.aspect, template: p.templateId ?? p.scenes?.[0]?.templateId ?? '', name: p.name };
  });
}

test('a first visit opens Video on a design picked at random, kept only once it is changed', async ({ page }) => {
  await page.goto('/studio');
  await page.waitForSelector('canvas');
  // The studio first shows its own starting design, then the one picked at random.
  await expect.poll(async () => (await opened(page)).mode, { timeout: 15_000 }).toBe('motionAd');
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
