import { expect, test, type CDPSession, type Page } from '@playwright/test';

const DEV_ONLY = 'Reads the dev-only editor handle, which the production build rightly omits.';
const chromiumOnly = 'Drives fingers through the Chrome DevTools protocol.';

/**
 * The phone layout (D-109) and touch on the canvas (D-110).
 *
 * Asked for as a separate design for phones, the way CapCut does it: one-row
 * top bar, one frame-shape button, clear "Choose a design" / "Add your
 * photos", designs that move, a select-then-move rule for fingers, pinch to
 * zoom the view, and Corporate Ads with its timeline folded.
 *
 * Touch is driven through the DevTools protocol, which is the only way to put
 * real fingers — and two of them — on the page.
 */

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

const LIFESTYLE = '/?template=pop-float&aspect=1:1&frozen=3000';
const AD = '/?template=quick-pitch&aspect=9:16&frozen=2000';
const PHOTO = { x: 0.5, y: 0.5 };
const EMPTY = { x: 0.06, y: 0.94 };

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(2_500);
}

async function at(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const box = await page.locator('canvas').boundingBox();
  if (!box) throw new Error('no canvas');
  return { x: box.x + box.width * fx, y: box.y + box.height * fy };
}

type Finger = { x: number; y: number };

async function fingers(page: Page): Promise<CDPSession> {
  return page.context().newCDPSession(page);
}

async function touchDrag(cdp: CDPSession, from: Finger, to: Finger): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= 10; i++) {
    const t = i / 10;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function pinchOut(cdp: CDPSession, centre: Finger, from: number, to: number): Promise<void> {
  const pair = (d: number): Finger[] => [{ x: centre.x - d / 2, y: centre.y }, { x: centre.x + d / 2, y: centre.y }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pair(from) });
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pair(from + ((to - from) * i) / 10) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** A tap, then long enough that the next one is not a double-tap. */
async function tap(page: Page, point: Finger): Promise<void> {
  await page.touchscreen.tap(point.x, point.y);
  await page.waitForTimeout(400);
}

type Snapshot = { slot: string | null; transforms: string };

async function state(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const handle = (globalThis as unknown as {
      __motionStudio: { editor: { getState: () => { selectedSlot: string | null; project: { scenes: { inputs: { slotTransforms: unknown } }[] } } } };
    }).__motionStudio;
    const s = handle.editor.getState();
    return { slot: s.selectedSlot, transforms: JSON.stringify(s.project.scenes[0]?.inputs.slotTransforms ?? {}) };
  });
}

test.describe('the phone layout', () => {
  test('one-row top bar, nothing off the edge, and the frame shape behind one button', async ({ page }) => {
    await open(page, LIFESTYLE);
    const bar = await page.locator('header').first().boundingBox();
    expect(bar?.height ?? 0, 'one row').toBeLessThanOrEqual(60);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'no horizontal scroll').toBeLessThanOrEqual(1);
    await expect(page.getByRole('button', { name: 'Export' })).toBeInViewport();

    await page.locator('[data-phone-aspect]').tap();
    const sheet = page.getByRole('dialog', { name: 'Frame shape' });
    await expect(sheet).toBeVisible();
    await sheet.getByRole('button', { name: /^16:9/ }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('[data-phone-aspect]')).toContainText('16:9');
    const canvas = await page.locator('canvas').boundingBox();
    expect((canvas?.width ?? 0) / (canvas?.height ?? 1)).toBeCloseTo(16 / 9, 1);
  });

  test('"Choose a design": designs play by themselves, and a tap previews before it changes anything', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', DEV_ONLY);
    // Tall, the shape most loops were recorded in: a card only plays its loop in its own shape (D-160).
    await open(page, LIFESTYLE.replace('aspect=1:1', 'aspect=9:16'));
    const before = await page.evaluate(() =>
      (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { scenes: { templateId: string }[] } } } } })
        .__motionStudio.editor.getState().project.scenes[0]?.templateId);

    // The toolbar's first tool: the row of start buttons went (D-162).
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Designs', exact: true }).tap();
    const sheet = page.getByRole('dialog', { name: 'Choose a design' });
    await expect(sheet).toBeVisible();

    // Point 4: no hover on a phone, so the cards on screen play on their own.
    await expect.poll(() => page.evaluate(() =>
      [...document.querySelectorAll<HTMLVideoElement>('[data-autoplay-preview]')].filter((v) => !v.paused).length,
    )).toBeGreaterThan(0);

    const card = sheet.locator('[data-design-card][aria-pressed="false"]').first();
    await card.tap();
    const preview = page.getByRole('dialog', { name: /^Preview of / });
    await expect(preview).toBeVisible();
    await preview.getByRole('button', { name: 'Use this design' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => page.evaluate(() =>
      (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { scenes: { templateId: string }[] } } } } })
        .__motionStudio.editor.getState().project.scenes[0]?.templateId)).not.toBe(before);
  });

  /*
   * "When I click choose a design, it should take the aspect ratio when it is
   * telling me to select it" (D-160). At 4:5 — where every purpose opens —
   * cards show their still in that shape rather than a tall loop boxed in it,
   * and the large preview draws the design live in the 4:5 frame.
   */
  test('"Choose a design" at 4:5: cards and the large preview take the project\'s frame shape (D-160)', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', DEV_ONLY);
    await open(page, LIFESTYLE.replace('aspect=1:1', 'aspect=4:5'));
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Designs', exact: true }).tap();
    const sheet = page.getByRole('dialog', { name: 'Choose a design' });
    await expect(sheet).toBeVisible();

    const card = sheet.locator('[data-design-card][aria-pressed="false"]').first();
    await expect(card.locator('[data-card-shape="4:5"]')).toHaveCount(1);
    await expect(card.locator('img').first()).toHaveAttribute('src', /\.4x5\.webp/);
    // No loop of another shape plays boxed inside a 4:5 card.
    const boxed = await sheet.evaluate((root) => [...root.querySelectorAll<HTMLVideoElement>('video')]
      .filter((video) => !video.paused && video.closest('[data-card-shape="4:5"]') !== null)
      .filter((video) => Math.abs(video.videoWidth / Math.max(1, video.videoHeight) - 0.8) > 0.02).length);
    expect(boxed).toBe(0);

    await card.tap();
    const preview = page.getByRole('dialog', { name: /^Preview of / });
    await expect(preview).toBeVisible();
    await expect(preview.locator('[data-design-preview-shape="4:5"]')).toBeVisible();
    const live = preview.locator('canvas[data-live-preview="4:5"]');
    await expect(live).toBeVisible({ timeout: 15_000 });
    await expect.poll(async () => {
      const box = await live.boundingBox();
      return box ? box.width / box.height : 0;
    }).toBeCloseTo(0.8, 1);
    // Drawn, not a blank canvas: the still steps away once the first frame lands.
    await expect.poll(() => live.evaluate((canvas) => getComputedStyle(canvas).opacity)).toBe('1');

    await preview.getByRole('button', { name: 'Use this design' }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('[data-phone-aspect]')).toContainText('4:5');
  });

  test('a selection keeps the main tools and adds its own row above them, with no Done (D-169)', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', DEV_ONLY);
    await open(page, LIFESTYLE);
    const main = page.locator('[data-phone-toolbar="main"]');
    await expect(main).toBeVisible();
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    const tools = page.getByRole('toolbar', { name: /^Photo \d actions$/ });
    await expect(tools).toBeVisible();
    await expect(tools).toHaveAttribute('data-phone-toolbar', 'selection');
    // "Motion", once "Animate": it adds a motion at once, as "+ Motion" does (D-153).
    for (const name of ['Replace', 'Crop', 'Effects', 'Motion', 'Delete']) {
      await expect(tools.getByRole('button', { name, exact: true })).toBeVisible();
    }
    // The main tools stay, below the row, and nothing anywhere says Done.
    await expect(main.getByRole('button')).toHaveCount(6);
    const row = await tools.boundingBox();
    const bar = await main.boundingBox();
    expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual((bar?.y ?? 0) + 1);
    await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);
    // No floating toolbar over the picture on a phone: the row is it.
    await expect(page.locator('[data-selection-toolbar]')).toHaveCount(0);
    // The quiet × puts it down.
    await tools.getByRole('button', { name: 'Deselect' }).tap();
    await expect(tools).toHaveCount(0);
    await expect(main).toBeVisible();
    expect((await state(page)).slot).toBeNull();
    // So does tapping it again, once it is clearly not a double tap.
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    await expect(tools).toBeVisible();
    await page.waitForTimeout(400);
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    await expect(tools).toHaveCount(0);
    expect((await state(page)).slot).toBeNull();
  });

  test('Replace photo: no samples, a clear upload, and a sheet that closes', async ({ page }) => {
    await open(page, LIFESTYLE);
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Replace' }).tap();
    const sheet = page.getByRole('dialog', { name: 'Replace photo' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-photo-choice^="sample:"]')).toHaveCount(0);
    await expect(sheet.getByRole('button', { name: /Choose from your phone/ })).toBeVisible();
    const box = await sheet.locator(':scope > div').first().boundingBox();
    expect(box?.height ?? 999, 'not the whole screen').toBeLessThan(844 * 0.7);
    await sheet.getByRole('button', { name: 'Close replace photo' }).tap();
    await expect(sheet).toHaveCount(0);
  });
});

test.describe('fingers on the canvas', () => {
  test.skip(process.env['PW_PROD'] === '1', DEV_ONLY);
  test.skip(({ browserName }) => browserName !== 'chromium', chromiumOnly);

  test('a drag on something not selected moves nothing; select first, then it moves', async ({ page }) => {
    await open(page, LIFESTYLE);
    const cdp = await fingers(page);
    const photo = await at(page, PHOTO.x, PHOTO.y);
    const start = await state(page);

    await touchDrag(cdp, photo, { x: photo.x + 60, y: photo.y + 40 });
    await page.waitForTimeout(400);
    const untouched = await state(page);
    expect(untouched.transforms, 'an unselected element does not move').toBe(start.transforms);
    expect(untouched.slot, 'and a drag is not a tap: nothing selected').toBeNull();

    await tap(page, photo);
    expect((await state(page)).slot).toMatch(/^photo:/);
    await touchDrag(cdp, photo, { x: photo.x + 60, y: photo.y + 40 });
    expect((await state(page)).transforms, 'the selected element moves').not.toBe(start.transforms);
  });

  test('a tap on the empty picture puts the selection down; a tap on another element selects it', async ({ page }) => {
    await open(page, LIFESTYLE);
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    expect((await state(page)).slot).toMatch(/^photo:/);
    await tap(page, await at(page, EMPTY.x, EMPTY.y));
    expect((await state(page)).slot).toBeNull();

    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    // Clicks always select (D-116): the headline is picked straight away.
    await tap(page, await at(page, 0.5, 0.08));
    expect((await state(page)).slot).toMatch(/^text:/);
  });

  test('a second tap puts it down and nothing more; press and hold brings the menu', async ({ page }) => {
    await open(page, LIFESTYLE);
    const photo = await at(page, PHOTO.x, PHOTO.y);
    await tap(page, photo);
    expect((await state(page)).slot).toMatch(/^photo:/);
    // Tapping the thing in hand again puts it down, as tapping a scene again does (D-169).
    await page.waitForTimeout(400);
    await tap(page, photo);
    await page.waitForTimeout(500);
    await expect(page.getByRole('menu'), 'no menu from a plain tap').toHaveCount(0);
    expect((await state(page)).slot).toBeNull();

    const cdp = await fingers(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [photo] });
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /^Replace photo/ })).toBeVisible();
  });

  test('press and hold where nothing is offers the background (D-120)', async ({ page }) => {
    await open(page, LIFESTYLE);
    const bare = await at(page, 0.03, 0.03);
    const cdp = await fingers(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [bare] });
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    // The lift of the long press is not a tap on the menu (the ghost-click guard); a real tap comes after it.
    await page.waitForTimeout(600);
    await menu.getByRole('menuitem', { name: /^Change background/ }).click();
    // Style, on its Background tab.
    await expect(page.getByRole('button', { name: 'Background', expanded: true })).toBeVisible();
  });

  test('pinch zooms the view, not the element, and Fit puts it back', async ({ page }) => {
    await open(page, LIFESTYLE);
    const cdp = await fingers(page);
    const start = await state(page);
    await pinchOut(cdp, await at(page, 0.5, 0.5), 80, 240);
    const fit = page.getByRole('button', { name: 'Fit the picture to the screen' });
    await expect(fit).toBeVisible();
    await expect(fit).not.toHaveText(/^100%/);
    const after = await state(page);
    expect(after.transforms, 'the document is untouched').toBe(start.transforms);
    expect(after.slot, 'and nothing was selected').toBeNull();
    await fit.tap();
    await expect(fit).toHaveCount(0);
  });
});

test.describe('the background and the plan (D-120, D-122)', () => {
  test('Background is in Style, and every tool fits whole in the toolbar', async ({ page }) => {
    await open(page, LIFESTYLE);
    const toolbar = page.locator('[data-phone-toolbar="main"]');
    // Each action once (D-162): Backdrop was Style opened at Background, so Style is the way in.
    await expect(toolbar.getByRole('button', { name: 'Backdrop' })).toHaveCount(0);
    // The whole word shows: no tool's label is cut off.
    const clipped = await toolbar.locator('button span').evaluateAll((spans) => spans.some((s) => s.scrollWidth > s.clientWidth + 1));
    expect(clipped).toBe(false);
    await toolbar.getByRole('button', { name: 'Style', exact: true }).tap();
    await page.getByRole('dialog', { name: 'Style' }).getByRole('button', { name: 'Background' }).first().tap();
    await expect(page.getByRole('button', { name: 'Your picture' })).toBeVisible();
  });

  test('the menu carries the Free/Pro test switch', async ({ page }) => {
    await open(page, LIFESTYLE);
    await page.locator('[data-phone-menu]').click();
    const tier = page.getByRole('button', { name: /^Free \/ Pro test switch/ });
    await expect(tier).toBeVisible();
    const before = await tier.getAttribute('aria-label');
    await tier.click();
    await expect(tier).not.toHaveAttribute('aria-label', before ?? '');
  });
});

test.describe('nothing pushed off a short phone screen (D-136)', () => {
  test.use({ viewport: { width: 375, height: 600 } });

  // The library tool is Designs in Image and Templates in Video (D-155).
  for (const [mode, card, tool] of [['Image', 'type-typewriter', 'Designs'], ['Video', 'story-big-news', 'Templates']] as const) {
    test(`"Use this design" stays on screen — ${mode}`, async ({ page }) => {
      await page.goto(mode === 'Video' ? '/?template=story-big-news&aspect=9:16' : '/studio');
      await page.waitForSelector('canvas');
      await page.waitForTimeout(800);
      await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: tool }).click();
      await page.locator(`[data-design-card="${card}"]`).click();
      // A film's button says what it is (D-160): a whole video template, not one design.
      const use = page.getByRole('button', { name: mode === 'Video' ? 'Use this video template' : 'Use this design' });
      await expect(use).toBeVisible();
      const box = await use.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(600);
      // A film says what it replaces, under its button and on screen too (D-160).
      const replaces = page.locator('[data-design-preview-replaces]');
      if (mode === 'Video') {
        await expect(replaces).toHaveText(/^Replaces your \d+ scenes$/);
        await expect(replaces).toBeInViewport({ ratio: 1 });
      } else {
        await expect(replaces).toHaveCount(0);
      }
      // And the picture never covers it.
      const picture = await page.locator('[data-design-preview-actions]').evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + 8);
        return el.contains(top);
      });
      expect(picture).toBe(true);
    });
  }
});

test.describe('Corporate Ads on a phone', () => {
  test('the timeline is folded, with a one-time note, and opens in full', async ({ page }) => {
    await open(page, AD);
    const strip = page.locator('[data-phone-timeline]');
    await expect(strip).toBeVisible();
    await expect(strip.locator('[data-phone-scene]')).toHaveCount(5);
    const note = strip.getByRole('note');
    await expect(note).toContainText('larger screen');
    await note.getByRole('button', { name: 'Close tip' }).tap();
    await expect(note).toHaveCount(0);

    await strip.getByRole('button', { name: 'Open the full timeline' }).tap();
    const sheet = page.getByRole('dialog', { name: 'Timeline' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTitle('Add a text overlay')).toBeVisible();
    await expect(sheet.getByLabel('Resize panel')).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Close timeline' }).tap();

    // Once is enough.
    await page.reload();
    await page.waitForSelector('[data-phone-timeline]');
    await expect(page.locator('[data-phone-timeline]').getByRole('note')).toHaveCount(0);
  });

  test('the note closes by itself after ten seconds, and stays closed (D-163)', async ({ page }) => {
    test.slow();
    await open(page, AD);
    const note = page.locator('[data-phone-timeline]').getByRole('note');
    await expect(note).toBeVisible();
    await expect(note).toHaveCount(0, { timeout: 15_000 });
    await page.reload();
    await page.waitForSelector('[data-phone-timeline]');
    await expect(page.locator('[data-phone-timeline]').getByRole('note')).toHaveCount(0);
  });

  test('tapping a scene shows its row above the main tools, at the moment tapped (D-166)', async ({ page }) => {
    await open(page, AD);
    const tile = page.locator('[data-phone-scene="2"]');
    const box = await tile.boundingBox();
    if (!box) throw new Error('no scene tile');
    // Three quarters of the way along scene 3: the playhead goes there, not to its start.
    await tile.tap({ position: { x: box.width * 0.75, y: box.height / 2 } });
    const row = page.getByRole('toolbar', { name: 'Scene 3 actions' });
    await expect(row).toBeVisible();
    for (const name of ['Change design', 'Timing', 'Effects', 'Duplicate', 'Delete']) {
      await expect(row.getByRole('button', { name, exact: true })).toBeAttached();
    }
    // The main tools stay, acting on the scene; there is no Done for a scene.
    const main = page.locator('[data-phone-toolbar="main"]');
    await expect(main.getByRole('button', { name: 'Photos', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Done' })).toHaveCount(0);
    const head = await page.locator('[data-phone-playhead]').boundingBox();
    expect(head).not.toBeNull();
    const x = (head?.x ?? 0) + (head?.width ?? 0) / 2;
    expect(x).toBeGreaterThan(box.x + box.width * 0.6);
    expect(x).toBeLessThan(box.x + box.width * 0.9);

    // Photos' panel says which scene it changes.
    await main.getByRole('button', { name: 'Photos', exact: true }).tap();
    await expect(page.getByRole('dialog', { name: 'Photos · Scene 3' })).toBeVisible();
    await page.getByRole('dialog', { name: 'Photos · Scene 3' }).getByRole('button', { name: /close/i }).first().tap();

    // Tapped again, the row goes; tapped once more, it is back; × puts it away.
    await tile.tap();
    await expect(row).toHaveCount(0);
    await tile.tap();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Hide Scene 3 actions' }).tap();
    await expect(row).toHaveCount(0);
    await expect(main).toBeVisible();
  });
});

/** A small picture of the person's own, unlike any sample. */
async function stripes(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 320;
    const cx = canvas.getContext('2d');
    if (!cx) throw new Error('no context');
    for (let i = 0; i < 8; i++) {
      cx.fillStyle = i % 2 === 0 ? '#ff2d55' : '#ffe600';
      cx.fillRect(i * 40, 0, 40, 320);
    }
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  return Buffer.from(base64, 'base64');
}

const photoIds = (page: Page): Promise<string> => page.evaluate(() =>
  (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { scenes: { inputs: { photos: { mediaId: string }[] } }[] } } } } })
    .__motionStudio.editor.getState().project.scenes[0]?.inputs.photos.map((p) => p.mediaId).join(',') ?? '');

test.describe('second round (D-111 to D-115)', () => {
  test('the menu is the three-line button, first in the bar', async ({ page }) => {
    await open(page, LIFESTYLE);
    const menu = page.locator('[data-phone-menu]');
    await expect(menu).toHaveAccessibleName('Menu');
    const first = await page.locator('header button').first().getAttribute('data-phone-menu');
    expect(first, 'the menu button comes before the logo and title').not.toBeNull();
    await menu.tap();
    await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
  });

  test('a photo added and reloaded straight away is still there', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', DEV_ONLY);
    await page.goto('/studio');
    await page.waitForSelector('[data-phone-toolbar="main"]');
    await page.waitForTimeout(1_500);
    // From Photos, where a phone adds them (D-162).
    await page.locator('[data-phone-toolbar="main"]').getByRole('button', { name: 'Photos', exact: true }).tap();
    await page.getByLabel('Add your photos').setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: await stripes(page) });
    await expect.poll(() => photoIds(page)).toMatch(/^upload:/);
    // Well inside the autosave debounce: the photo is saved as it arrives.
    await page.waitForTimeout(400);
    const before = await photoIds(page);
    await page.reload();
    await page.waitForSelector('canvas');
    await expect.poll(() => photoIds(page)).toBe(before);
    await expect(page.locator('[data-save-state="failed"]')).toHaveCount(0);
    await expect(page.locator('[data-toast]')).toHaveCount(0);
  });

  test('settings open on the photo\'s own tab and fit without scrolling', async ({ page }) => {
    await open(page, LIFESTYLE);
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Crop' }).tap();
    const sheet = page.getByRole('dialog', { name: 'Settings' });
    await expect(sheet.locator('[data-section] button[aria-expanded="true"]').first()).toHaveText(/Photo \d/);
    const overflow = await sheet.evaluate((dialog) => {
      const body = [...dialog.querySelectorAll('div')].find((el) => getComputedStyle(el).overflowY === 'auto');
      return body ? body.scrollHeight - body.clientHeight : 0;
    });
    expect(overflow, 'no scrolling to reach the controls').toBeLessThanOrEqual(2);
    const close = await sheet.getByRole('button', { name: 'Close settings' }).boundingBox();
    expect(close && close.y >= 0 && close.x + close.width <= 390).toBe(true);
  });

  test('Fill canvas makes the photo fill the whole picture', async ({ page }) => {
    await open(page, LIFESTYLE);
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Crop' }).tap();
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Fill canvas' }).tap();
    await page.getByRole('button', { name: 'Close settings' }).tap();
    const canvas = await page.locator('canvas').boundingBox();
    const box = await page.locator('[data-selection-box]').boundingBox();
    if (!canvas || !box) throw new Error('nothing selected');
    // The 6% push-in starts at 1, so at most a few percent over the picture.
    expect(box.width).toBeGreaterThanOrEqual(canvas.width * 0.99);
    expect(box.height).toBeGreaterThanOrEqual(canvas.height * 0.99);
  });

  test('the effect search waits to be tapped, and Cancel is on screen', async ({ page }) => {
    await open(page, LIFESTYLE);
    await tap(page, await at(page, PHOTO.x, PHOTO.y));
    await page.locator('[data-phone-toolbar="selection"]').getByRole('button', { name: 'Effects' }).tap();
    const picker = page.getByRole('dialog', { name: 'Effects' });
    await expect(picker).toBeVisible();
    const search = picker.getByLabel('Search effects');
    await expect(search).not.toBeFocused();
    // Sixteen pixels, or iOS zooms the page in when it is tapped.
    expect(await search.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    const cancel = await picker.getByRole('button', { name: 'Cancel' }).boundingBox();
    expect(cancel && cancel.x + cancel.width <= 390 && cancel.y >= 0).toBe(true);
    const panel = await picker.locator(':scope > div').first().boundingBox();
    expect(panel && panel.y >= 0 && panel.height <= 844).toBe(true);
  });

  test('the strip\'s playhead moves every frame, not in steps', async ({ page }) => {
    test.skip(process.env['PW_PROD'] === '1', DEV_ONLY);
    await open(page, '/?template=quick-pitch&aspect=9:16');
    const positions = await page.evaluate(async () => {
      const line = document.querySelector<HTMLElement>('[data-phone-playhead]');
      if (!line) throw new Error('no playhead');
      const seen: string[] = [];
      for (let i = 0; i < 30; i++) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        seen.push(line.style.left);
      }
      return seen;
    });
    // Twelve updates a second would show about six different places in thirty frames.
    expect(new Set(positions).size).toBeGreaterThan(20);
  });

});

test.describe('on a 3x phone screen', () => {
  test.use({ deviceScaleFactor: 3 });

  test('the preview draws at no more than twice the screen\'s pixels', async ({ page }) => {
    // Tall, so the canvas is narrow enough that 3x would stay under the 720px ceiling's reach.
    await open(page, '/?template=pop-float&aspect=9:16&frozen=3000');
    const { backing, shown } = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('no canvas');
      return { backing: canvas.width, shown: canvas.getBoundingClientRect().width };
    });
    expect(backing).toBeLessThanOrEqual(Math.ceil(shown * 2) + 2);
  });
});
