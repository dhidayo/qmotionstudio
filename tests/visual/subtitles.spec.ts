import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { DROPPED_AT_MS, SOUND_FIXTURE, addClip, openProAd, scrubTo } from '../support/customMedia';
import { fakeSubtitles, type Sent } from '../support/subtitles';

/**
 * Subtitles (D-239) in the studio, with the subtitles API faked: nothing here
 * reaches the speech service. A video with sound offers "Add subtitles…";
 * the window says what is sent before sending it; the sound goes as 16 kHz
 * mono WAV; the answer becomes timed lines drawn over the video, which can
 * be edited, restyled, hidden and undone.
 *
 * SUBTITLE_SHOTS=<folder> also saves the owner's screenshots there.
 */

const SHOTS = process.env['SUBTITLE_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, name) });
}

/**
 * The artboard's pixels in the band where subtitles sit on a tall frame
 * (70–80% of the height, the middle 60% across), as brightness values.
 */
async function band(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) throw new Error('no artboard');
    const data = ctx.getImageData(Math.round(canvas.width * 0.2), Math.round(canvas.height * 0.7), Math.round(canvas.width * 0.6), Math.round(canvas.height * 0.1)).data;
    const out: number[] = [];
    for (let i = 0; i < data.length; i += 4) out.push(0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0));
    return out;
  });
}

/** How far apart two samples of the band are, on average. */
function difference(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / Math.max(1, a.length);
}

/** Two animation frames: whatever was changed has been drawn. */
async function drawn(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));
  await page.waitForTimeout(300);
}

test.describe('subtitles (D-239)', () => {
  test.skip(process.env['PW_PROD'] === '1', 'Videos are Pro, reached through the development switch the public build does not have (D-093).');
  test.use({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: 2 });

  test('are offered only while switched on', async ({ page }) => {
    // No API in the development server: status reads as off, and nothing is shown.
    await openProAd(page, DROPPED_AT_MS);
    await addClip(page, SOUND_FIXTURE);
    await expect(page.locator('[data-video-sound="on"]')).toBeVisible();
    await expect(page.locator('[data-subtitles-entry]')).toHaveCount(0);
  });

  test('a video’s words are written out, drawn over it, edited, styled and undone', async ({ page }) => {
    test.setTimeout(120_000);
    const sent: Sent[] = [];
    await fakeSubtitles(page, sent);
    await openProAd(page, DROPPED_AT_MS);
    await addClip(page, SOUND_FIXTURE);
    const entry = page.locator('[data-subtitles-entry]');
    await expect(entry.getByRole('button', { name: 'Add subtitles…' })).toBeVisible();
    await entry.scrollIntoViewIfNeeded();
    await shot(page, '1-add-subtitles-computer.png');

    await entry.getByRole('button', { name: 'Add subtitles…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Subtitles' });
    await expect(dialog.locator('[data-subtitles-privacy]')).toContainText('sent to Cloudflare');
    await expect(dialog.locator('[data-subtitles-credits]')).toContainText('Uses up to 1 credit');
    await expect(dialog.locator('[data-subtitles-language] option')).toHaveText(['Find it for me', 'English', 'French', 'Yoruba', 'Hausa']);
    await shot(page, '2-write-subtitles-computer.png');
    await dialog.getByRole('button', { name: 'Write subtitles' }).click();

    await expect(dialog.locator('[data-subtitles-editor]')).toBeVisible({ timeout: 20_000 });
    // One part: three seconds of 16-bit mono at 16 kHz, as WAV, the language left to the service.
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: 'audio/wav', bytes: 44 + 3 * 16_000 * 2, head: 'RIFF' });
    expect(sent[0]?.url).toMatch(/\/api\/ai\/subtitles\?language=auto$/);
    await expect(dialog.locator('[data-subtitles-credits]')).toHaveCount(0);
    const lines = dialog.locator('[data-subtitle-line]');
    await expect(lines).toHaveCount(2);
    await expect(lines.nth(0).getByLabel('Line 1 words')).toHaveValue('Fresh sourdough, baked every morning.');
    await expect(lines.nth(0).getByLabel('Line 1 starts')).toHaveValue('0:02.1');
    await expect(lines.nth(1).getByLabel('Line 2 starts')).toHaveValue('0:03.6');

    // A word fixed, a time typed.
    await lines.nth(1).getByLabel('Line 2 words').fill('Order yours before noon on Friday.');
    await lines.nth(1).getByLabel('Line 2 ends').fill('0:04.9');
    await lines.nth(1).getByLabel('Line 2 ends').press('Enter');
    await expect(lines.nth(1).getByLabel('Line 2 ends')).toHaveValue('0:04.9');
    await shot(page, '3-subtitle-editor-computer.png');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);

    // Drawn over the video while a line is on, low in the tall frame: hiding them changes that band, and only while a line is on.
    await scrubTo(page, 2_600);
    await drawn(page);
    const shown = await band(page);
    await shot(page, '4-subtitles-on-video-computer.png');
    await page.getByRole('button', { name: 'Subtitles…' }).click();
    await dialog.locator('[data-subtitles-shown]').click();
    await expect(dialog.locator('[data-subtitles-shown]')).toHaveAttribute('data-subtitles-shown', 'off');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await drawn(page);
    const hidden = await band(page);
    expect(difference(shown, hidden), 'the subtitle line is drawn over the video').toBeGreaterThan(8);
    // Between lines nothing is drawn, shown or not.
    await scrubTo(page, 3_500);
    await drawn(page);
    const gapHidden = await band(page);
    await page.keyboard.press('ControlOrMeta+z');
    await drawn(page);
    expect(difference(await band(page), gapHidden), 'nothing between lines').toBeLessThan(2);

    // Undone like anything else (hiding was undone above): the edits, then the subtitles themselves.
    for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+z');
    await expect(page.getByRole('button', { name: 'Add subtitles…' })).toBeVisible();
  });

  test('download as .srt, change the look, and remove', async ({ page }) => {
    test.setTimeout(120_000);
    await fakeSubtitles(page, []);
    await page.addInitScript(() => {
      const store = globalThis as unknown as { __srt?: { name: string; text: string } };
      HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
        if (!this.download) return;
        const name = this.download;
        void fetch(this.href).then((r) => r.text()).then((text) => { store.__srt = { name, text }; });
      };
    });
    await openProAd(page, DROPPED_AT_MS);
    await addClip(page, SOUND_FIXTURE);
    await page.getByRole('button', { name: 'Add subtitles…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Subtitles' });
    await dialog.getByRole('button', { name: 'Write subtitles' }).click();
    await expect(dialog.locator('[data-subtitle-line]')).toHaveCount(2, { timeout: 20_000 });

    await dialog.locator('[data-subtitles-srt]').click();
    const srt = await page.waitForFunction(() => (globalThis as unknown as { __srt?: { name: string; text: string } }).__srt);
    const file = await srt.jsonValue() as { name: string; text: string };
    expect(file.name).toMatch(/\.srt$/);
    expect(file.text).toBe('1\n00:00:02,100 --> 00:00:03,360\nFresh sourdough, baked every morning.\n\n2\n00:00:03,600 --> 00:00:04,860\nOrder yours before noon.\n');

    await dialog.getByRole('group', { name: 'Look' }).getByRole('button', { name: 'Outline' }).click();
    await dialog.getByRole('group', { name: 'Size' }).getByRole('button', { name: 'Large' }).click();
    await expect(dialog.getByRole('group', { name: 'Look' }).getByRole('button', { name: 'Outline' })).toHaveAttribute('aria-pressed', 'true');
    await dialog.getByRole('button', { name: 'Delete line 1' }).click();
    await expect(dialog.locator('[data-subtitle-line]')).toHaveCount(1);
    await dialog.locator('[data-subtitles-remove]').click();
    await expect(dialog.locator('[data-subtitles-write]')).toBeVisible();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('button', { name: 'Add subtitles…' })).toBeVisible();
  });
});

test.describe('subtitles on a phone (D-239)', () => {
  test.skip(process.env['PW_PROD'] === '1', 'Videos are Pro, reached through the development switch the public build does not have (D-093).');
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('are added from the video’s settings and edited in a window that fits', async ({ page }) => {
    test.setTimeout(120_000);
    await fakeSubtitles(page, []);
    await openProAd(page, DROPPED_AT_MS);
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Add', exact: true }).tap();
    await page.getByLabel('Add a video overlay').setInputFiles(SOUND_FIXTURE);
    const adding = page.getByRole('dialog', { name: 'Add' });
    if (await adding.isVisible()) await adding.getByRole('button', { name: 'Close add' }).tap();
    await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Settings', exact: true }).tap({ timeout: 15_000 });
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('button', { name: 'Sound', exact: true }).tap();
    const add = settings.getByRole('button', { name: 'Add subtitles…' });
    await expect(add).toBeVisible({ timeout: 15_000 });
    await add.scrollIntoViewIfNeeded();
    await shot(page, '5-add-subtitles-phone.png');
    await add.tap();

    const dialog = page.getByRole('dialog', { name: 'Subtitles' });
    await dialog.getByRole('button', { name: 'Write subtitles' }).tap();
    await expect(dialog.locator('[data-subtitle-line]')).toHaveCount(2, { timeout: 20_000 });
    const width = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(width, 'no sideways scrolling').toBeLessThanOrEqual(1);
    await shot(page, '6-subtitle-editor-phone.png');
    // Choosing a line's number stops the preview on it.
    await dialog.getByRole('button', { name: /^Play line 1 from/ }).tap();
    await expect(dialog.locator('[data-subtitle-line][aria-current="true"]')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Done' }).tap();
    if (await settings.isVisible()) await settings.getByRole('button', { name: 'Close settings' }).tap();
    await shot(page, '7-subtitles-on-video-phone.png');
  });
});
