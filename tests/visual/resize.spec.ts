import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * One design, every frame size; a caption for the share sheet (D-191).
 *
 * The owner: "Resize for every platform: one design, four frame sizes;
 * caption copied for the share sheet." Export lists each frame shape with the
 * places it suits; the ticked ones are saved together, each named by its
 * shape or size, and the project keeps the shape it is edited in. A shape the
 * design is not made for is shown unavailable, with the reason. The caption
 * is saved with the project, warned about past a ticked platform's limit,
 * passed to the share sheet as its text and copied with a notice.
 *
 * The videos' own encodes are in `resize-export.spec.ts`, with the other
 * exports, so they do not compete with this suite for the machine.
 */

test.use({ viewport: { width: 1440, height: 960 } });
// Pictures in several sizes take a while on a busy machine.
test.describe.configure({ timeout: 120_000 });

type Download = { name: string; buffer: ArrayBuffer; type: string };

async function captureDownloads(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const store = globalThis as unknown as { __downloads?: Download[] };
    store.__downloads = [];
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      if (!this.download) return;
      const name = this.download;
      void fetch(this.href).then((r) => r.blob()).then(async (blob) => {
        store.__downloads?.push({ name, buffer: await blob.arrayBuffer(), type: blob.type });
      });
    };
  });
}

const downloads = (page: Page) => page.evaluate(() =>
  (globalThis as unknown as { __downloads: Download[] }).__downloads.map((d) => ({ name: d.name, size: d.buffer.byteLength })));

/** The width and height each download decodes to. */
const decodedSizes = (page: Page) => page.evaluate(async () => Promise.all(
  (globalThis as unknown as { __downloads: Download[] }).__downloads.map(async (d) => {
    const bitmap = await createImageBitmap(new Blob([d.buffer], { type: d.type }));
    return `${d.name}:${bitmap.width}x${bitmap.height}`;
  }),
));

const editorState = (page: Page) => page.evaluate(() => {
  const state = (globalThis as unknown as {
    __motionStudio: { editor: { getState: () => { project: { aspect: string; caption?: string; updatedAt: number } } } };
  }).__motionStudio.editor.getState();
  return { aspect: state.project.aspect, caption: state.project.caption ?? '' };
});

const exportDialog = (page: Page) => page.getByRole('dialog', { name: 'Export' });
const sizeBox = (page: Page, aspect: string) => exportDialog(page).getByRole('checkbox', { name: new RegExp(`^${aspect} `) });

async function openExport(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_200);
  await page.getByTitle(/^Export \(/).click();
  await expect(exportDialog(page)).toBeVisible();
}

/** A touch screen that shares files, as a phone's browser does; what is shared and copied is kept. */
async function phoneThatShares(page: Page, together = true): Promise<void> {
  await page.addInitScript((several) => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query: string): MediaQueryList => (query === '(pointer: coarse)'
      ? { matches: true, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }
      : real(query));
    const store = globalThis as unknown as { __shared: { files: string[]; text: string | null }[]; __copied: string[] };
    store.__shared = [];
    store.__copied = [];
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (data?: ShareData) => {
        const count = data?.files?.length ?? 0;
        return count > 0 && (several || count === 1);
      },
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (data: ShareData) => {
        store.__shared.push({ files: (data.files ?? []).map((f) => f.name), text: data.text ?? null });
        return Promise.resolve();
      },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => { store.__copied.push(text); return Promise.resolve(); } },
    });
  }, together);
}

const shared = (page: Page) => page.evaluate(() => (globalThis as unknown as { __shared: { files: string[]; text: string | null }[] }).__shared);
const copied = (page: Page) => page.evaluate(() => (globalThis as unknown as { __copied: string[] }).__copied);

test('Sizes lists every frame shape with its platforms; the shape being edited is ticked', async ({ page }) => {
  await openExport(page, '/?template=type-typewriter&aspect=1:1');
  const sizes = exportDialog(page).locator('[data-export-sizes]');
  await expect(sizes.getByText('Reels, TikTok, Shorts, Stories')).toBeVisible();
  await expect(sizes.getByText('YouTube, X, LinkedIn video')).toBeVisible();
  await expect(sizeBox(page, '1:1')).toBeChecked();
  await expect(sizeBox(page, '1:1')).toHaveAccessibleName(/the size you are editing/);
  for (const other of ['9:16', '4:5', '16:9', '4:3']) await expect(sizeBox(page, other)).not.toBeChecked();
  // A ticked size shows the design in it, drawn; an unticked one only its outline.
  await expect(sizes.locator('[data-size-preview]')).toHaveCount(1);
  await sizeBox(page, '9:16').check();
  await expect(sizes.locator('[data-size-preview="9:16"]')).toBeVisible();
  await expect(exportDialog(page).getByRole('button', { name: 'Export 2 images' })).toBeEnabled();
});

test('a size the design is not made for is unavailable, and says why', async ({ page }) => {
  // Card Stack is made for every shape but 16:9.
  await openExport(page, '/?template=depth-stack&aspect=9:16');
  await expect(sizeBox(page, '16:9')).toBeDisabled();
  await expect(sizeBox(page, '16:9')).toHaveAccessibleDescription('Not available. Card Stack is not made for this shape.');
  await expect(sizeBox(page, '4:5')).toBeEnabled();
});

test('several pictures at once: each at its own size, named by it, and the project unchanged', async ({ page }) => {
  await captureDownloads(page);
  await openExport(page, '/?template=type-typewriter&aspect=1:1');
  const before = await editorState(page);
  await sizeBox(page, '9:16').check();
  await sizeBox(page, '16:9').check();
  await exportDialog(page).getByRole('button', { name: 'Export 3 images' }).click();
  await expect.poll(async () => (await downloads(page)).length, { timeout: 60_000 }).toBe(3);
  const made = (await decodedSizes(page)).map((entry) => entry.replace(/^.*-(\d+x\d+\.\w+):/, '$1:')).sort();
  // Free pictures never pass 1080 on the short side, in any shape.
  expect(made).toEqual(['1080x1080.png:1080x1080', '1080x1920.png:1080x1920', '1920x1080.png:1920x1080']);
  const list = exportDialog(page).locator('[data-export-files]');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(list).toContainText('-1080x1920.png');
  expect(await editorState(page)).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: 'Aspect ratio' }).getByRole('button', { name: '1:1' })).toHaveAttribute('aria-pressed', 'true');
});

test('4K stays Pro with several sizes ticked', async ({ page }) => {
  await openExport(page, '/?template=tn-youtube-bold&aspect=16:9');
  await sizeBox(page, '9:16').check();
  await exportDialog(page).getByRole('radio', { name: /^3840 × 2160, .*Pro$/ }).click();
  await expect(exportDialog(page).getByRole('button', { name: 'Export 2 images' })).toBeDisabled();
  await expect(exportDialog(page).locator('[data-image-pro]')).toBeVisible();
});

test.describe('signed out', () => {
  test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

  test('a Pro design asks to sign in once, whatever the number of sizes', async ({ page }) => {
    await captureDownloads(page);
    await openExport(page, '/?template=pop-blowout&aspect=1:1');
    await sizeBox(page, '4:5').check();
    await exportDialog(page).getByRole('button', { name: 'Export 2 images' }).click();
    const prompt = page.getByRole('dialog', { name: 'Sign in to export' });
    await expect(prompt).toBeVisible();
    // The sign-in sheet (D-187): closed without signing in.
    await prompt.getByRole('button', { name: 'Close' }).click();
    await page.waitForTimeout(800);
    expect(await downloads(page)).toEqual([]);
  });
});

/*
 * A team licence that has ended (D-201): the account's plan is still Team,
 * with its end date passed. A Pro design does not export, and the window says
 * why and who can renew it; a design with nothing Pro in it exports as Free's
 * do, with the watermark and the same reason.
 */
test.describe('a team licence that has ended', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('ms.devAccount', JSON.stringify({ email: 'member@example.test', plan: 'team', planSeats: 5, planEndsAt: '2026-01-03T12:00:00.000Z' }));
    });
  });

  test('a Pro design says the licence ended and does not export', async ({ page }) => {
    await captureDownloads(page);
    await openExport(page, '/?template=pop-blowout&aspect=1:1');
    const note = exportDialog(page).locator('[data-team-lapsed="member"]');
    await expect(note).toHaveText('Your team’s licence ended on 3 January 2026, so Pro designs can’t be exported. Ask your team owner to renew it.');
    await expect(exportDialog(page).getByRole('button', { name: 'Export image' })).toBeDisabled();
    expect(await downloads(page)).toEqual([]);
  });

  test('a Free design still exports, with the watermark, and says why', async ({ page }) => {
    await openExport(page, '/?template=type-typewriter&aspect=1:1');
    await expect(exportDialog(page).locator('[data-watermark-note][data-team-lapsed]')).toHaveText('Your team’s licence ended on 3 January 2026, so exports carry the small watermark. Ask your team owner to renew it.');
    await expect(exportDialog(page).getByRole('button', { name: 'Export image' })).toBeEnabled();
  });
});

test('the caption is saved with the project, counted, and warned about past a ticked platform’s limit', async ({ page }) => {
  // The project the studio opens on, so a reload opens it again rather than a new one from a link.
  await openExport(page, '/studio');
  await exportDialog(page).getByRole('checkbox', { checked: true }).first().uncheck();
  await sizeBox(page, '1:1').check();
  const field = exportDialog(page).getByRole('textbox', { name: 'Caption' });
  await expect(exportDialog(page).getByText('Limits: X 280 · Instagram 2,200 · TikTok 2,200 · LinkedIn 3,000')).toBeVisible();
  const long = `New drop on Friday. ${'Made by hand in small batches. '.repeat(9)}`.trim();
  await field.fill(long);
  await expect(exportDialog(page).locator('[data-caption-count]')).toHaveText(`${long.length} characters`);
  // 1:1 is posted to Instagram and LinkedIn: nothing to warn about yet.
  await expect(exportDialog(page).locator('[data-caption-warning]')).toHaveCount(0);
  // 16:9 goes to X, which takes 280.
  await sizeBox(page, '16:9').check();
  await expect(exportDialog(page).locator('[data-caption-warning]')).toHaveText('Too long for X, which takes 280. Shorten it before you post there.');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect((await editorState(page)).caption).toBe(long);

  // Saved with the project: there again after a reload.
  await page.waitForTimeout(1_200);
  await expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 });
  await page.reload();
  await page.waitForSelector('canvas');
  await expect.poll(async () => (await editorState(page)).caption, { timeout: 10_000 }).toBe(long);
  await page.getByTitle(/^Export \(/).click();
  await expect(exportDialog(page).getByRole('textbox', { name: 'Caption' })).toHaveValue(long);
});

test('saved rather than shared: Copy caption copies it, with a notice', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await captureDownloads(page);
  await openExport(page, '/?template=type-typewriter&aspect=1:1');
  await exportDialog(page).getByRole('textbox', { name: 'Caption' }).fill('Out now.');
  await exportDialog(page).getByRole('button', { name: 'Export image' }).click();
  await expect(exportDialog(page).locator('[data-image-done]')).toBeVisible({ timeout: 30_000 });
  await exportDialog(page).getByRole('button', { name: 'Copy caption' }).click();
  await expect(page.locator('[data-toast]')).toHaveText('Caption copied. Paste it into your post.');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Out now.');
});

test('on a phone, several sizes go to the share sheet together, with the caption as text and copied', async ({ page }) => {
  await captureDownloads(page);
  await phoneThatShares(page);
  await openExport(page, '/?template=type-typewriter&aspect=1:1');
  await exportDialog(page).getByRole('textbox', { name: 'Caption' }).fill('Out now. Link in bio.');
  await sizeBox(page, '9:16').check();
  await sizeBox(page, '4:5').check();
  await exportDialog(page).getByRole('button', { name: 'Export 3 images' }).click();
  const offer = page.locator('[data-save-to-photos]');
  await expect(offer).toBeVisible({ timeout: 60_000 });
  expect(await downloads(page)).toEqual([]);
  await offer.getByRole('button', { name: /^(Save to Photos|Save or share)$/ }).click();
  await expect(offer.locator('[data-saved]')).toBeVisible();
  const sent = await shared(page);
  expect(sent).toHaveLength(1);
  expect(sent[0]?.files.map((name) => name.replace(/^.*-/, '')).sort()).toEqual(['1080x1080.png', '1080x1350.png', '1080x1920.png']);
  expect(sent[0]?.text).toBe('Out now. Link in bio.');
  expect(await copied(page)).toEqual(['Out now. Link in bio.']);
  await expect(page.locator('[data-toast]')).toHaveText('Caption copied. Paste it into your post.');
});

test('a phone that shares one file at a time gets one button for each size', async ({ page }) => {
  await phoneThatShares(page, false);
  await openExport(page, '/?template=type-typewriter&aspect=1:1');
  await sizeBox(page, '9:16').check();
  await exportDialog(page).getByRole('button', { name: 'Export 2 images' }).click();
  const each = page.locator('[data-share-each]');
  await expect(each).toBeVisible({ timeout: 60_000 });
  await each.getByRole('button', { name: /9:16/ }).click();
  await expect(each.locator('[data-saved]')).toHaveCount(1);
  await each.getByRole('button', { name: /1:1/ }).click();
  await expect(each.locator('[data-saved]')).toHaveCount(2);
  expect((await shared(page)).map((s) => s.files.length)).toEqual([1, 1]);
});
