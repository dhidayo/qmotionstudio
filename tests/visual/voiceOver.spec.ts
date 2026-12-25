import { expect, test, type Page } from '@playwright/test';
import { addMusic } from '../support/audio';

/**
 * Voice-over (D-240): Record, a 3-2-1, the video plays silent while the
 * microphone records, Stop, and the take is on the timeline's Voice row.
 *
 * Chrome's fake microphone stands in for a person: it answers the permission
 * prompt by itself and sends a steady beep. The export half, that the take is
 * in the exported sound, is in voiceOver.export.spec.ts, which runs with the
 * other encodes.
 */

test.use({
  viewport: { width: 1500, height: 940 },
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

const voiceRow = (page: Page) => page.locator('[aria-label="Timeline"] [data-row="voice"]');

type Handle = { clock: { seek: (ms: number) => void; playing: () => boolean; audioMastered: () => boolean } };
const clockOf = (page: Page) => page.evaluate(() => {
  const { clock } = (globalThis as unknown as { __motionStudio: Handle }).__motionStudio;
  return { playing: clock.playing(), sounding: clock.audioMastered() };
});

/** Stops the preview at a moment, so a take starts from a known place. */
async function holdAt(page: Page, ms: number): Promise<void> {
  await page.evaluate((at) => {
    const { clock } = (globalThis as unknown as { __motionStudio: Handle }).__motionStudio;
    // The handle's seek stops the preview first.
    clock.seek(at);
  }, ms);
}

async function openVideo(page: Page): Promise<void> {
  await page.goto('/?template=quick-pitch&aspect=9:16');
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_500);
}

/** Records a take of about `seconds` from wherever the playhead is. */
async function recordTake(page: Page, seconds: number): Promise<void> {
  await page.locator('[data-add="voice"]').click();
  const take = page.getByRole('dialog', { name: /voice-over/ });
  await expect(take).toBeVisible();
  await expect(take.getByRole('status')).toHaveText(/Recording in [123]|Allow the microphone/);
  await expect(take.getByRole('status')).toHaveText('Recording', { timeout: 10_000 });
  await page.waitForTimeout(seconds * 1000);
  await take.getByRole('button', { name: 'Stop' }).click();
  await expect(take).toBeHidden({ timeout: 15_000 });
}

test.describe('voice-over (D-240)', () => {
  test('a take lands on its own Voice row, from where it started, with its controls', async ({ page }) => {
    await openVideo(page);
    await expect(voiceRow(page)).toHaveCount(0);
    await holdAt(page, 2_000);

    await recordTake(page, 2.5);

    await expect(voiceRow(page)).toHaveCount(1);
    // Not mixed in with the music: the Audio row is still absent.
    await expect(page.locator('[aria-label="Timeline"] [data-row="audio"]')).toHaveCount(0);
    const clip = voiceRow(page).getByRole('button', { name: /^Voice-over, \d+\.\d seconds/ });
    await expect(clip).toBeVisible();
    const seconds = Number(/(\d+\.\d) seconds/.exec((await clip.getAttribute('aria-label')) ?? '')?.[1]);
    // The count-in is not in it: about the 2.5s spoken, not 5.5s.
    expect(seconds).toBeGreaterThan(1.8);
    expect(seconds).toBeLessThan(4);
    // Its waveform drew, so the WAV decoded.
    await expect(clip.getByText('Decoding…')).toBeHidden();
    expect(await clip.locator('line').count()).toBeGreaterThan(50);

    // Selected, with its own panel.
    await expect(page.getByText(/^From 0:02 · \d+\.\ds$/)).toBeVisible();
    // On the timeline from there: its left edge sits at 2s of the 17s video.
    const lane = await voiceRow(page).locator('[data-lane]').first().boundingBox();
    const box = await clip.boundingBox();
    const startS = ((box?.x ?? 0) - (lane?.x ?? 0)) / (lane?.width ?? 1) * 17;
    expect(startS).toBeGreaterThan(1.5);
    expect(startS).toBeLessThan(2.5);
    await expect(page.getByRole('button', { name: 'Re-record' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete voice-over' })).toBeVisible();
    const duck = page.getByRole('switch', { name: 'Lower other sounds while I speak' })
      .or(page.getByRole('checkbox', { name: 'Lower other sounds while I speak' }));
    await expect(duck).toBeChecked();
    await duck.click();
    await expect(duck).not.toBeChecked();
    await expect(clip).toHaveAttribute('title', /Voice-over/);

    // One undoable step per take: the toggle, then the take itself.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(duck).toBeChecked();
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => undefined);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(voiceRow(page)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(voiceRow(page)).toHaveCount(1);
  });

  test('the studio is silent while recording, and Cancel keeps nothing', async ({ page }) => {
    await openVideo(page);
    await addMusic(page);
    // With music, playing means the audio engine is sounding and keeping time.
    // A real press of Play, from a stop: the gesture an AudioContext needs.
    await holdAt(page, 0);
    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(async () => (await clockOf(page)).sounding, { timeout: 10_000 }).toBe(true);
    await holdAt(page, 0);

    await page.locator('[data-add="voice"]').click();
    const take = page.getByRole('dialog', { name: /voice-over/ });
    await expect(take.getByRole('status')).toHaveText(/Recording in [123]/, { timeout: 10_000 });
    await expect(take).toContainText('only your voice is recorded');
    await expect(take.getByRole('status')).toHaveText('Recording', { timeout: 10_000 });
    // The video plays, but nothing sounds: the music would reach the microphone.
    await page.waitForTimeout(500);
    expect(await clockOf(page)).toEqual({ playing: true, sounding: false });
    await take.getByRole('button', { name: 'Discard' }).click();
    await expect(take).toBeHidden();
    await expect(voiceRow(page)).toHaveCount(0);
  });

  test('Escape stops and keeps the take; the buttons are reachable by keyboard', async ({ page }) => {
    await openVideo(page);
    await page.locator('[data-add="voice"]').focus();
    await page.keyboard.press('Enter');
    const take = page.getByRole('dialog', { name: /voice-over/ });
    await expect(take.getByRole('status')).toHaveText('Recording', { timeout: 10_000 });
    // Focus is on Stop once recording starts.
    await expect(take.getByRole('button', { name: 'Stop' })).toBeFocused();
    await expect(take.getByRole('timer')).toBeVisible();
    await page.waitForTimeout(1_200);
    await page.keyboard.press('Escape');
    await expect(take).toBeHidden({ timeout: 15_000 });
    await expect(voiceRow(page)).toHaveCount(1);
  });

  test('a take is saved with the design on this device, and is there after a reload', async ({ page }) => {
    // The studio as a person opens it: a template in the address would start afresh on reload.
    await page.goto('/studio');
    await page.waitForSelector('canvas');
    await page.getByRole('button', { name: 'Video', exact: true }).click();
    await page.waitForTimeout(1_500);
    await holdAt(page, 1_000);
    await recordTake(page, 1.5);
    await expect(voiceRow(page)).toHaveCount(1);
    // Past the autosave's wait, then saved: the take's media and the clip are both written.
    await page.waitForTimeout(1_200);
    await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 });
    await page.reload();
    await page.waitForSelector('canvas');
    await expect(voiceRow(page)).toHaveCount(1, { timeout: 15_000 });
    const clip = voiceRow(page).getByRole('button', { name: /^Voice-over, / });
    await expect(clip.getByText('Decoding…')).toBeHidden({ timeout: 15_000 });
    expect(await clip.locator('line').count()).toBeGreaterThan(50);
  });

  test('a design (Image) has no voice-over', async ({ page }) => {
    await page.goto('/?scene=demo');
    await page.waitForSelector('canvas');
    // The add bar is there, without the things only a video has.
    await expect(page.locator('[data-add="effect"]').first()).toBeVisible();
    await expect(page.locator('[data-add="sound"]')).toHaveCount(0);
    await expect(page.locator('[data-add="voice"]')).toHaveCount(0);
  });
});

test.describe('voice-over on a phone (D-240)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the Add sheet records, and the controls are big enough to tap', async ({ page }) => {
    await openVideo(page);
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Add', exact: true }).tap();
    const record = page.getByRole('group', { name: 'Add' }).locator('[data-add="voice"]');
    await expect(record).toBeVisible();
    await record.tap();
    const take = page.getByRole('dialog', { name: /voice-over/ });
    await expect(take.getByRole('status')).toHaveText('Recording', { timeout: 10_000 });
    const stop = take.getByRole('button', { name: 'Stop' });
    const box = await stop.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
    await page.waitForTimeout(1_200);
    await stop.tap();
    await expect(take).toBeHidden({ timeout: 15_000 });
    // The phone's toolbar has the take in hand: Re-record is there.
    await expect(page.getByRole('button', { name: 'Re-record' }).first()).toBeVisible();
  });
});
