import { expect, test, type Page } from '@playwright/test';
import { join, resolve } from 'node:path';
import { DROPPED_AT_MS, addClip, openProAd, scrubTo } from '../support/customMedia';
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

/**
 * An upright clip of people talking in a café, with the sound fixture's
 * sound: made from one of the app's own sample photos, so the screenshots
 * look like a real video rather than a test pattern.
 */
const CAFE_CLIP = resolve(process.cwd(), 'tests/fixtures/cafe-talk-sound.webm');
/** Placement size at which the clip covers the whole 9:16 frame (an overlay's box is not the clip's shape, so it overflows the sides). */
const COVER_PCT = '520';

/** The development build's performance readout is not something a person sees: kept out of the pictures. */
async function hidePerfReadout(page: Page): Promise<void> {
  await page.addStyleTag({ content: '[data-perf-overlay]{display:none!important}' });
}

/** Adds the café clip, covering the frame. */
async function addCafeClip(page: Page): Promise<void> {
  await addClip(page, CAFE_CLIP);
  await coverFrame(page);
  await page.waitForTimeout(600);
  await hidePerfReadout(page);
}

/** The artboard as a person sees it: nothing selected. Selects the clip again afterwards, for its settings. */
async function cleanShot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.keyboard.press('Escape');
  await drawn(page);
  await shot(page, name);
  const box = await page.locator('canvas').first().boundingBox();
  if (!box) throw new Error('no artboard');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.3);
  await expect(page.getByRole('button', { name: 'Subtitles…' })).toBeVisible();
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
  return (l + 0.05) / 0.05 >= 7 && 1.05 / (l + 0.05) >= 1.3 ? full : '#ffd43b';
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

/** The word "sourdough," is being said at 2.45 s, "baked" (the middle word) at 2.7 s, "every" at 3.0 s. */
const SOURDOUGH_MS = 2_450;
const MIDDLE_MS = 2_700;
const EVERY_MS = 3_000;

test.describe('word-by-word subtitles (D-243)', () => {
  test.skip(process.env['PW_PROD'] === '1', 'Videos are Pro, reached through the development switch the public build does not have (D-093).');
  test.use({ viewport: { width: 1500, height: 940 }, deviceScaleFactor: 2 });

  test('each word lights up as it is said, and Big words shows a few at a time', async ({ page }) => {
    test.setTimeout(120_000);
    await fakeSubtitles(page, []);
    await openProAd(page, DROPPED_AT_MS);
    await addCafeClip(page);
    await page.getByRole('button', { name: 'Add subtitles…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Subtitles' });
    await dialog.getByRole('button', { name: 'Write subtitles' }).click();
    await expect(dialog.locator('[data-subtitle-line]')).toHaveCount(2, { timeout: 20_000 });

    // Box and Outline light nothing.
    await dialog.getByRole('button', { name: 'Done' }).click();
    await scrubTo(page, SOURDOUGH_MS);
    await drawn(page);
    const unlit = (await lit(page)).count;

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
    await scrubTo(page, EVERY_MS);
    await drawn(page);
    const fourth = await lit(page);
    expect(second.count - unlit, 'a word is lit, where Box lit none').toBeGreaterThan(200);
    expect(fourth.count - unlit, 'a word is lit, where Box lit none').toBeGreaterThan(200);
    expect(fourth.centreX, `the lit word moved right (${second.centreX.toFixed(3)} → ${fourth.centreX.toFixed(3)})`).toBeGreaterThan(second.centreX + 0.05);
    const wordsBand = await band(page);
    await scrubTo(page, MIDDLE_MS);
    await cleanShot(page, '2-word-lit-computer.png');
    await scrubTo(page, EVERY_MS);
    await drawn(page);

    // Big words: a different picture at the same moment, still with its word lit.
    await page.getByRole('button', { name: 'Subtitles…' }).click();
    await looks().getByRole('button', { name: 'Big words' }).click();
    await expect(dialog.locator('[data-subtitles-look-hint]')).toContainText('One to three big words');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await drawn(page);
    expect((await lit(page)).count - unlit, 'the big word is lit').toBeGreaterThan(400);
    const bigBand = await band(page);
    expect(difference(bigBand, wordsBand), 'Big words is drawn differently').toBeGreaterThan(3);
    await scrubTo(page, MIDDLE_MS);
    await cleanShot(page, '3-big-words-computer.png');

    // Asking for less motion holds Big words still in the preview: the whole line, as Word by word draws it.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await scrubTo(page, EVERY_MS);
    await drawn(page);
    // A video frame can land a frame either side, so it is compared with both looks rather than matched exactly.
    const still = await band(page);
    const report = `to Word by word ${difference(still, wordsBand).toFixed(2)}, to Big words ${difference(still, bigBand).toFixed(2)}`;
    expect(difference(still, wordsBand), report).toBeLessThan(difference(still, bigBand) / 2);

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

type Hook = {
  __motionStudio: {
    editor: { getState: () => { dispatch: (action: { label: string; apply: (project: { overlays: { transform: Record<string, unknown> }[] }) => unknown }) => void; setPlayhead: (ms: number) => void } };
    clock: { seek: (ms: number) => void };
  };
};

/** Makes every overlay (here, the one clip) cover the frame, as one undoable step. */
async function coverFrame(page: Page): Promise<void> {
  await page.evaluate((scale) => {
    (globalThis as unknown as Hook).__motionStudio.editor.getState().dispatch({
      label: 'Cover the frame',
      apply: (project) => ({ ...project, overlays: project.overlays.map((o) => ({ ...o, transform: { ...o.transform, x: 0.5, y: 0.5, scaleX: scale, scaleY: scale } })) }),
    });
  }, Number(COVER_PCT) / 100);
}

/** Stops the preview at a moment. */
async function seek(page: Page, ms: number): Promise<void> {
  await page.evaluate((at) => {
    const hook = (globalThis as unknown as Hook).__motionStudio;
    hook.clock.seek(at);
    hook.editor.getState().setPlayhead(at);
  }, ms);
  await drawn(page);
}

/** Nothing selected and no tip over the picture, as a person watching would see it. */
async function clearPhone(page: Page): Promise<void> {
  const deselect = page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Deselect' });
  if (await deselect.isVisible()) await deselect.tap();
  const tip = page.getByRole('button', { name: 'Close tip' });
  if (await tip.isVisible()) await tip.tap();
  await drawn(page);
}

test.describe('word-by-word subtitles on a phone (D-243)', () => {
  test.skip(process.env['PW_PROD'] === '1', 'Videos are Pro, reached through the development switch the public build does not have (D-093).');
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('the looks fit, and the lit word and Big words show on the video', async ({ page }) => {
    test.setTimeout(120_000);
    await fakeSubtitles(page, []);
    await openProAd(page, DROPPED_AT_MS);
    await hidePerfReadout(page);
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Add', exact: true }).tap();
    await page.getByLabel('Add a video overlay').setInputFiles(CAFE_CLIP);
    const adding = page.getByRole('dialog', { name: 'Add' });
    if (await adding.isVisible()) await adding.getByRole('button', { name: 'Close add' }).tap();
    const openSubtitles = async (name: string): Promise<void> => {
      await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Settings', exact: true }).tap({ timeout: 15_000 });
      await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Sound', exact: true }).tap();
      await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name }).tap({ timeout: 15_000 });
    };
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await openSubtitles('Add subtitles…');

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
    await dialog.getByRole('button', { name: 'Done' }).tap();
    if (await settings.isVisible()) await settings.getByRole('button', { name: 'Close settings' }).tap();

    // The clip as a person would film it: filling the upright frame.
    await coverFrame(page);
    await clearPhone(page);
    await seek(page, DROPPED_AT_MS + 3_000);
    const unlit = (await lit(page)).count;
    await seek(page, MIDDLE_MS);
    expect((await lit(page)).count - unlit, 'a word is lit').toBeGreaterThan(100);
    await shot(page, '5-word-lit-phone.png');

    // Selected again for its settings, then Big words.
    const box = await page.locator('canvas').first().boundingBox();
    if (!box) throw new Error('no artboard');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height * 0.3);
    await openSubtitles('Subtitles…');
    await looks.getByRole('button', { name: 'Big words' }).tap();
    await dialog.getByRole('button', { name: 'Done' }).tap();
    if (await settings.isVisible()) await settings.getByRole('button', { name: 'Close settings' }).tap();
    await clearPhone(page);
    await seek(page, MIDDLE_MS);
    expect((await lit(page)).count - unlit, 'the big word is lit').toBeGreaterThan(200);
    await shot(page, '6-big-words-phone.png');
  });
});
