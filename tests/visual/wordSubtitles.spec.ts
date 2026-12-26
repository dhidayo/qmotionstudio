import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { DROPPED_AT_MS, SOUND_FIXTURE, addClip, openProAd, scrubTo } from '../support/customMedia';
import { fakeSubtitles } from '../support/subtitles';

/**
 * Word-by-word subtitles (D-243) in the studio, with the subtitles API faked:
 * nothing here reaches the speech service. The fake hears "Fresh sourdough,
 * baked every morning." with each word's own time; on the design's clock its
 * five words are said 260 ms apart from 2.1 s (the clip starts at 2 s).
 *
 * SUBTITLE_SHOTS=<folder> also saves the owner's screenshots there.
 */

const SHOTS = process.env['SUBTITLE_SHOTS'];
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, name) });
}

/** Two animation frames and a moment: whatever was changed has been drawn. */
async function drawn(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));
  await page.waitForTimeout(300);
}

/** WCAG luminance of #rrggbb. */
function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

/** The colour the spoken word should light in, by D-243's rule, for the open design's accent. */
async function highlight(page: Page): Promise<string> {
  const accent = await page.evaluate(() => {
    const handle = globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { brand: { palette: { accent: string } } } } } } };
    return handle.__motionStudio.editor.getState().project.brand.palette.accent;
  });
  const full = /^#[0-9a-f]{3}$/i.test(accent) ? accent.replace(/[0-9a-f]/gi, (c) => c + c) : accent.toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(full)) return '#ffd43b';
  const l = luminance(full);
  return (l + 0.05) / 0.05 >= 4.5 && 1.05 / (l + 0.05) >= 1.3 ? full : '#ffd43b';
}

/**
 * The lit word in the subtitle band of the artboard (60–80% down): how many
 * pixels are the highlight colour, and the middle of them across the frame,
 * from 0 to 1.
 */
async function lit(page: Page): Promise<{ count: number; centreX: number }> {
  const colour = await highlight(page);
  return page.evaluate((hex) => {
    const want = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const canvas = document.querySelector('canvas');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) throw new Error('no artboard');
    const top = Math.round(canvas.height * 0.6);
    const data = ctx.getImageData(0, top, canvas.width, Math.round(canvas.height * 0.2)).data;
    let count = 0;
    let sumX = 0;
    for (let i = 0; i < data.length; i += 4) {
      const off = Math.abs((data[i] ?? 0) - (want[0] ?? 0)) + Math.abs((data[i + 1] ?? 0) - (want[1] ?? 0)) + Math.abs((data[i + 2] ?? 0) - (want[2] ?? 0));
      if (off < 24) {
        count++;
        sumX += (i / 4) % canvas.width;
      }
    }
    return { count, centreX: count === 0 ? 0 : sumX / count / canvas.width };
  }, colour);
}

/** Brightness of the subtitle band, to compare two looks drawn at the same moment. */
async function band(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) throw new Error('no artboard');
    const data = ctx.getImageData(Math.round(canvas.width * 0.1), Math.round(canvas.height * 0.6), Math.round(canvas.width * 0.8), Math.round(canvas.height * 0.2)).data;
    const out: number[] = [];
    for (let i = 0; i < data.length; i += 16) out.push(0.2126 * (data[i] ?? 0) + 0.7152 * (data[i + 1] ?? 0) + 0.0722 * (data[i + 2] ?? 0));
    return out;
  });
}

function difference(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / Math.max(1, a.length);
}

/** The word "sourdough," is being said at 2.45 s, "every" at 3.0 s, and the line is off at 3.5 s. */
const SOURDOUGH_MS = 2_450;
const EVERY_MS = 3_000;

test.describe('word-by-word subtitles (D-243)', () => {
  test.skip(process.env['PW_PROD'] === '1', 'Videos are Pro, reached through the development switch the public build does not have (D-093).');
  test.use({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: 2 });

  test('each word lights up as it is said, and Big words shows a few at a time', async ({ page }) => {
    test.setTimeout(120_000);
    await fakeSubtitles(page, []);
    await openProAd(page, DROPPED_AT_MS);
    await addClip(page, SOUND_FIXTURE);
    await page.getByRole('button', { name: 'Add subtitles…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Subtitles' });
    await dialog.getByRole('button', { name: 'Write subtitles' }).click();
    await expect(dialog.locator('[data-subtitle-line]')).toHaveCount(2, { timeout: 20_000 });

    // Box and Outline light nothing.
    await dialog.getByRole('button', { name: 'Done' }).click();
    await scrubTo(page, SOURDOUGH_MS);
    await drawn(page);
    expect((await lit(page)).count, 'Box lights no word').toBeLessThan(40);

    const looks = (): ReturnType<Page['getByRole']> => dialog.getByRole('group', { name: 'Look' });
    await page.getByRole('button', { name: 'Subtitles…' }).click();
    await expect(looks().getByRole('button')).toHaveText(['Box', 'Outline', 'Word by word', 'Big words']);
    await looks().getByRole('button', { name: 'Word by word' }).click();
    await expect(looks().getByRole('button', { name: 'Word by word' })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('[data-subtitles-look-hint]')).toContainText('accent colour');
    await dialog.locator('[data-subtitles-style]').scrollIntoViewIfNeeded();
    await shot(page, '1-look-picker-computer.png');
    await dialog.getByRole('button', { name: 'Done' }).click();

    // The lit word moves along the line as the words are said.
    await scrubTo(page, SOURDOUGH_MS);
    await drawn(page);
    const second = await lit(page);
    await shot(page, '2-word-lit-computer.png');
    await scrubTo(page, EVERY_MS);
    await drawn(page);
    const fourth = await lit(page);
    expect(second.count, 'a word is lit').toBeGreaterThan(200);
    expect(fourth.count, 'a word is lit').toBeGreaterThan(200);
    expect(fourth.centreX, `the lit word moved right (${second.centreX.toFixed(3)} → ${fourth.centreX.toFixed(3)})`).toBeGreaterThan(second.centreX + 0.05);
    const wordsBand = await band(page);

    // Big words: a different picture at the same moment, still with its word lit.
    await page.getByRole('button', { name: 'Subtitles…' }).click();
    await looks().getByRole('button', { name: 'Big words' }).click();
    await expect(dialog.locator('[data-subtitles-look-hint]')).toContainText('One to three big words');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await drawn(page);
    expect((await lit(page)).count, 'the big word is lit').toBeGreaterThan(400);
    expect(difference(await band(page), wordsBand), 'Big words is drawn differently').toBeGreaterThan(3);
    await scrubTo(page, SOURDOUGH_MS);
    await drawn(page);
    await shot(page, '3-big-words-computer.png');

    // Asking for less motion holds Big words still in the preview: the whole line, as Word by word draws it.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await scrubTo(page, EVERY_MS);
    await drawn(page);
    expect(difference(await band(page), wordsBand), 'held still, it is the whole line').toBeLessThan(1);

    // The .srt is still a line at a time, and an edit keeps the words in step.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.getByRole('button', { name: 'Subtitles…' }).click();
    await dialog.getByLabel('Line 1 words').fill('Fresh sourdough, baked every Friday.');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await page.getByRole('button', { name: 'Subtitles…' }).click();
    await expect(dialog.getByLabel('Line 1 words')).toHaveValue('Fresh sourdough, baked every morning.');
  });
});

test.describe('word-by-word subtitles on a phone (D-243)', () => {
  test.skip(process.env['PW_PROD'] === '1', 'Videos are Pro, reached through the development switch the public build does not have (D-093).');
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('the looks fit, and the lit word and Big words show on the video', async ({ page }) => {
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
    await settings.getByRole('button', { name: 'Add subtitles…' }).tap({ timeout: 15_000 });

    const dialog = page.getByRole('dialog', { name: 'Subtitles' });
    await dialog.getByRole('button', { name: 'Write subtitles' }).tap();
    await expect(dialog.locator('[data-subtitle-line]')).toHaveCount(2, { timeout: 20_000 });
    const looks = dialog.getByRole('group', { name: 'Look' });
    await looks.getByRole('button', { name: 'Word by word' }).tap();
    // Every look's name is readable in full, and nothing scrolls sideways.
    for (const name of ['Box', 'Outline', 'Word by word', 'Big words']) {
      const cut = await looks.getByRole('button', { name }).evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      expect(cut, `"${name}" fits its button`).toBe(false);
    }
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth), 'no sideways scrolling').toBeLessThanOrEqual(1);
    await dialog.locator('[data-subtitles-style]').scrollIntoViewIfNeeded();
    await shot(page, '4-look-picker-phone.png');
    // Stops the preview on line 1, as "Fresh" is said.
    await dialog.getByRole('button', { name: /^Play line 1 from/ }).tap();
    await dialog.getByRole('button', { name: 'Done' }).tap();
    if (await settings.isVisible()) await settings.getByRole('button', { name: 'Close settings' }).tap();
    await drawn(page);
    expect((await lit(page)).count, 'a word is lit').toBeGreaterThan(100);
    await shot(page, '5-word-lit-phone.png');

    await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Settings', exact: true }).tap({ timeout: 15_000 });
    await settings.getByRole('button', { name: 'Sound', exact: true }).tap();
    await settings.getByRole('button', { name: 'Subtitles…' }).tap({ timeout: 15_000 });
    await looks.getByRole('button', { name: 'Big words' }).tap();
    await dialog.getByRole('button', { name: 'Done' }).tap();
    if (await settings.isVisible()) await settings.getByRole('button', { name: 'Close settings' }).tap();
    await drawn(page);
    expect((await lit(page)).count, 'the big word is lit').toBeGreaterThan(200);
    await shot(page, '6-big-words-phone.png');
  });
});
