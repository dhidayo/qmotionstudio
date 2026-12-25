import { expect, test, type Page } from '@playwright/test';
import { addMusic, RMS_SOURCE } from '../support/audio';

/**
 * Voice-over in the exported video (D-240): the take is mixed in where it was
 * recorded, and the music is lowered under it, by the same graph the preview
 * plays.
 *
 * Chrome's fake microphone sends a beep. Runs with the other encodes (the
 * `export` project), one at a time.
 */

test.use({
  viewport: { width: 1500, height: 940 },
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const EXPORT_TIMEOUT_MS = 330_000;

type Handle = { clock: { seek: (ms: number) => void } };
type Rms = (b: Blob, p: number[], w: number) => Promise<{ durationS: number; channels: number; levels: number[] }>;

async function captureDownloads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store = globalThis as unknown as { __exported?: { blob: Blob; name: string } };
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      if (!this.download) return;
      const href = this.href;
      const name = this.download;
      void fetch(href).then((r) => r.blob()).then((blob) => { store.__exported = { blob, name }; });
    };
  });
}

async function holdAt(page: Page, ms: number): Promise<void> {
  await page.evaluate((at) => {
    const { clock } = (globalThis as unknown as { __motionStudio: Handle }).__motionStudio;
    // The handle's seek stops the preview first.
    clock.seek(at);
  }, ms);
}

async function recordTake(page: Page, seconds: number): Promise<void> {
  await page.locator('[data-add="voice"]').first().click();
  const take = page.getByRole('dialog', { name: /voice-over/ });
  await expect(take.getByRole('status')).toHaveText('Recording', { timeout: 10_000 });
  await page.waitForTimeout(seconds * 1000);
  await take.getByRole('button', { name: 'Stop' }).click();
  await expect(take).toBeHidden({ timeout: 15_000 });
  await expect(page.locator('[aria-label="Timeline"] [data-row="voice"]')).toHaveCount(1);
}

async function exportWebm(page: Page): Promise<void> {
  await page.getByTitle(/^Export \(/).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await expect(dialog).toBeVisible();
  const saveAs = dialog.getByRole('group', { name: 'Save as' });
  if (await saveAs.count() > 0) await saveAs.getByRole('button', { name: 'Video', exact: true }).click();
  await page.getByRole('button', { name: 'WebM · VP9' }).click();
  await page.getByRole('button', { name: /^Export( again)?$/ }).last().click();
  await page.waitForFunction(
    () => (globalThis as unknown as { __exported?: unknown }).__exported !== undefined,
    undefined,
    { timeout: 200_000 },
  );
}

async function levelsAt(page: Page, points: number[]): Promise<{ durationS: number; channels: number; levels: number[] }> {
  return page.evaluate(async (at: number[]) => {
    const { blob } = (globalThis as unknown as { __exported: { blob: Blob } }).__exported;
    const rms = (globalThis as unknown as { __rmsAt: Rms }).__rmsAt;
    return rms(blob, at, 0.2);
  }, points);
}

test.describe('voice-over in the export (D-240)', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(EXPORT_TIMEOUT_MS);
    await captureDownloads(page);
    await page.addInitScript({ content: RMS_SOURCE });
  });

  test('the take is in the exported sound, where it was recorded, and nowhere else', async ({ page }) => {
    await page.goto('/?template=quick-pitch&aspect=9:16');
    await page.waitForSelector('canvas');
    await page.waitForTimeout(1_500);
    await holdAt(page, 1_000);
    await recordTake(page, 3.2);
    await exportWebm(page);

    // Every 0.1s across the take (the beep comes and goes), then well after it.
    const during = Array.from({ length: 26 }, (_, i) => 1.3 + i * 0.1);
    const after = [8, 10, 12, 14];
    const analysis = await levelsAt(page, [...during, ...after]);
    expect(analysis.channels).toBeGreaterThan(0);
    expect(analysis.durationS).toBeGreaterThan(16);
    const loudest = Math.max(...analysis.levels.slice(0, during.length));
    const quietest = Math.max(...analysis.levels.slice(during.length));
    console.log(`voice-over export: loudest in the take ${loudest.toFixed(4)}, loudest after ${quietest.toFixed(4)}`);
    expect(loudest, 'the take is in the export').toBeGreaterThan(0.01);
    expect(quietest, 'nothing after the take').toBeLessThan(0.003);
  });

  test('the music is lowered under the voice in the export', async ({ page }) => {
    await page.goto('/?template=quick-pitch&aspect=9:16');
    await page.waitForSelector('canvas');
    await page.waitForTimeout(1_500);
    // Music with a 440Hz burst every other second: loud at 0.5s, 2.5s, 4.5s, 6.5s…
    await addMusic(page);
    await holdAt(page, 1_000);
    await recordTake(page, 3.2);
    // The voice all but silent, so only the music is measured.
    await page.getByLabel('Volume').fill('-40');
    await exportWebm(page);

    const analysis = await levelsAt(page, [2.5, 6.5, 8.5]);
    const [under = 0, clear = 0, later = 0] = analysis.levels;
    console.log(`music under the voice ${under.toFixed(4)}, clear of it ${clear.toFixed(4)} and ${later.toFixed(4)}`);
    expect(clear).toBeGreaterThan(0.05);
    expect(later).toBeGreaterThan(0.05);
    // About a quarter of the level (−12 dB), give or take the codec.
    expect(under / clear).toBeGreaterThan(0.15);
    expect(under / clear).toBeLessThan(0.4);
  });
});
