import { expect, test, type Page } from '@playwright/test';

/**
 * Share from the device (D-225). After an export, "Share…" opens the
 * device's own share menu where the browser takes files, with the caption as
 * its text; "Share to…" lists the platforms with honest steps, a caption
 * helper counted against the chosen platform's limit, optional hashtags
 * remembered for the design on this device, and the platform's own site
 * opened with `noopener noreferrer`. No platform's site is reached: the
 * links are answered here.
 */

test.use({ viewport: { width: 1280, height: 800 } });
test.describe.configure({ timeout: 120_000 });

const exportDialog = (page: Page) => page.getByRole('dialog', { name: 'Export' });

type Store = { __shared: { files: string[]; text: string | null }[]; __copied: string[]; __downloads: string[] };

/** Keeps what is copied and downloaded; optionally a share menu that takes files, or one the person closes. */
async function device(page: Page, options: { share?: 'yes' | 'cancel'; touch?: boolean } = {}): Promise<void> {
  await page.addInitScript(({ share, touch }) => {
    const store = globalThis as unknown as Store;
    store.__shared = [];
    store.__copied = [];
    store.__downloads = [];
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      if (this.download) store.__downloads.push(this.download);
    };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => { store.__copied.push(text); return Promise.resolve(); } },
    });
    if (touch === true) {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query: string): MediaQueryList => (query === '(pointer: coarse)'
        ? { matches: true, media: query, onchange: null, addListener: () => undefined, removeListener: () => undefined, addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => false }
        : real(query));
    }
    if (share !== undefined) {
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: (data?: ShareData) => (data?.files?.length ?? 0) > 0 });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: (data: ShareData) => {
          if (share === 'cancel') return Promise.reject(new DOMException('Share canceled', 'AbortError'));
          store.__shared.push({ files: (data.files ?? []).map((f) => f.name), text: data.text ?? null });
          return Promise.resolve();
        },
      });
    } else {
      // A computer's browser without file sharing, as most are.
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
    }
  }, options);
}

const store = (page: Page) => page.evaluate(() => {
  const s = globalThis as unknown as Store;
  return { shared: s.__shared, copied: s.__copied, downloads: s.__downloads };
});

/** Export, from the studio's bar on a computer and the phone's top bar on a phone. */
async function openExport(page: Page): Promise<void> {
  const phone = (page.viewportSize()?.width ?? 1280) < 640;
  await (phone ? page.getByRole('button', { name: 'Export', exact: true }) : page.getByTitle(/^Export \(/)).click();
  await expect(exportDialog(page)).toBeVisible();
}

async function exportPicture(page: Page, url = '/?template=type-typewriter&aspect=1:1'): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_200);
  await openExport(page);
  await exportDialog(page).getByRole('button', { name: 'Export image' }).click();
  await expect(exportDialog(page).locator('[data-share-step]')).toBeVisible({ timeout: 60_000 });
}

test('a computer without file sharing: Share to… with steps, the caption counted for X, and X opened with it', async ({ page, context }) => {
  await device(page);
  // X is answered here, never reached.
  await context.route('https://x.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>X</title>' }));
  await exportPicture(page);
  const dialog = exportDialog(page);
  await expect(dialog.locator('[data-share-device]')).toHaveCount(0);
  const toggle = dialog.getByRole('button', { name: 'Share to…' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // One caption box: Export's own gives way to the helper's while it is open.
  await expect(dialog.locator('[data-caption]')).toHaveCount(0);

  const panel = dialog.locator('[data-share-panel]');
  const where = panel.getByRole('radiogroup', { name: 'Where to' });
  // A square picture: Instagram is offered first, and it suits.
  await expect(where.getByRole('radio', { name: 'Instagram', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(panel.locator('[data-share-shape]')).toHaveText('✓ Your 1:1 Square picture suits Instagram.');
  // The arrows move through the platforms.
  await where.getByRole('radio', { name: 'Instagram', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(where.getByRole('radio', { name: 'TikTok', exact: true })).toBeFocused();
  await expect(panel.locator('[data-share-shape]')).toHaveText('TikTok suits 9:16 Story best. Tick it under Sizes above and export again.');
  // A computer is given the website's steps only.
  await expect(panel.locator('[data-share-steps]')).toContainText('On TikTok’s upload page, choose the file.');
  await expect(panel.locator('[data-share-steps]')).not.toContainText('tap +');
  await where.getByRole('radio', { name: 'X', exact: true }).click();

  await panel.getByRole('textbox', { name: 'Caption' }).fill('Out now.');
  await panel.getByRole('textbox', { name: /^Hashtags/ }).fill('launch, #NewIn launch');
  await expect(panel.locator('[data-share-count]')).toContainText('24 of 280');
  await expect(panel.locator('[data-share-steps]')).toContainText('Your picture is in your downloads.');
  await expect(panel.locator('[data-share-steps]')).toContainText('Your caption is copied when you open X.');

  const open = panel.getByRole('link', { name: /^Open X with your caption/ });
  await expect(open).toHaveAttribute('href', 'https://x.com/intent/tweet?text=Out%20now.%0A%0A%23launch%20%23NewIn');
  await expect(open).toHaveAttribute('target', '_blank');
  await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
  const popup = page.waitForEvent('popup');
  await open.click();
  await (await popup).close();
  expect((await store(page)).copied).toEqual(['Out now.\n\n#launch #NewIn']);

  // Past X's 280: said, by how much.
  await panel.getByRole('textbox', { name: 'Caption' }).fill('a'.repeat(275));
  await expect(panel.locator('[data-share-warning]')).toHaveText('11 characters too long for X. Shorten it before you post.');
  await expect(panel.getByRole('textbox', { name: 'Caption' })).toHaveAttribute('aria-invalid', 'true');
  // Download again saves the file once more.
  await panel.getByRole('button', { name: 'Download again' }).click();
  expect((await store(page)).downloads).toHaveLength(2);
});

test('the platform and hashtags are remembered for the design on this device', async ({ page }) => {
  await device(page);
  await exportPicture(page);
  const dialog = exportDialog(page);
  await dialog.getByRole('button', { name: 'Share to…' }).click();
  await dialog.getByRole('radio', { name: 'LinkedIn', exact: true }).click();
  await dialog.getByRole('textbox', { name: /^Hashtags/ }).fill('design');
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.getByTitle(/^Export \(/).click();
  await exportDialog(page).getByRole('button', { name: 'Export image' }).click();
  await expect(exportDialog(page).locator('[data-share-step]')).toBeVisible({ timeout: 60_000 });
  await exportDialog(page).getByRole('button', { name: 'Share to…' }).click();
  const panel = exportDialog(page).locator('[data-share-panel]');
  await expect(panel).toHaveAttribute('data-share-panel', 'linkedin');
  await expect(panel.getByRole('textbox', { name: /^Hashtags/ })).toHaveValue('design');
  await expect(panel.getByRole('link', { name: /^Open LinkedIn/ })).toHaveAttribute('href', 'https://www.linkedin.com/feed/');
  await expect(panel.locator('[data-share-count]')).toContainText('7 of 3,000');
});

test('the caption can start from the words typed on the design', async ({ page }) => {
  await device(page);
  await page.goto('/?template=type-typewriter&aspect=1:1');
  await page.waitForSelector('canvas');
  // The person's own words on the design's first text.
  await page.evaluate(() => {
    const editor = (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { scenes: { inputs: { texts: Record<string, string> } }[] } }; setState: (s: object) => void } } }).__motionStudio.editor;
    const project = editor.getState().project;
    const [first, ...rest] = project.scenes;
    if (first === undefined) return;
    editor.setState({ project: { ...project, scenes: [{ ...first, inputs: { ...first.inputs, texts: { ...first.inputs.texts, headline: 'Spring  collection' } } }, ...rest] } });
  });
  await page.waitForTimeout(800);
  await page.getByTitle(/^Export \(/).click();
  await exportDialog(page).getByRole('button', { name: 'Export image' }).click();
  await expect(exportDialog(page).locator('[data-share-step]')).toBeVisible({ timeout: 60_000 });
  await exportDialog(page).getByRole('button', { name: 'Share to…' }).click();
  await exportDialog(page).getByRole('button', { name: 'Use the words in your design' }).click();
  await expect(exportDialog(page).getByRole('textbox', { name: 'Caption' })).toHaveValue(/Spring collection/);
  await expect(exportDialog(page).getByRole('button', { name: 'Use the words in your design' })).toHaveCount(0);
});

test('a computer that shares files: Share… opens its share menu with the caption', async ({ page }) => {
  await device(page, { share: 'yes' });
  await page.goto('/?template=type-typewriter&aspect=1:1');
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_200);
  await page.getByTitle(/^Export \(/).click();
  await exportDialog(page).getByRole('textbox', { name: 'Caption' }).fill('Out now.');
  await exportDialog(page).getByRole('button', { name: 'Export image' }).click();
  const share = exportDialog(page).getByRole('button', { name: 'Share…' });
  await expect(share).toBeVisible({ timeout: 60_000 });
  // A computer still downloads: the share menu is offered beside it.
  expect((await store(page)).downloads).toHaveLength(1);
  await share.click();
  await expect(exportDialog(page).locator('[data-shared]')).toHaveText('✓ Sent where you chose.');
  const { shared, copied } = await store(page);
  expect(shared).toHaveLength(1);
  expect(shared[0]?.files[0]).toMatch(/-1080x1080\.png$/);
  expect(shared[0]?.text).toBe('Out now.');
  expect(copied).toEqual(['Out now.']);
});

test('closing the share menu is not an error', async ({ page }) => {
  await device(page, { share: 'cancel' });
  await exportPicture(page);
  await exportDialog(page).getByRole('button', { name: 'Share…' }).click();
  await page.waitForTimeout(300);
  await expect(exportDialog(page).locator('[data-share-step] [role="alert"]')).toHaveCount(0);
  await expect(exportDialog(page).locator('[data-shared]')).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test('the share menu is the one above; Share to… adds the steps, WhatsApp opened with the caption', async ({ page, context }) => {
    await device(page, { share: 'yes', touch: true });
    await context.route('https://wa.me/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>WhatsApp</title>' }));
    await exportPicture(page, '/?template=type-typewriter&aspect=9:16');
    const dialog = exportDialog(page);
    await expect(dialog.locator('[data-save-to-photos]')).toBeVisible();
    // Not offered twice.
    await expect(dialog.locator('[data-share-device]')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Share to…' }).click();
    const panel = dialog.locator('[data-share-panel]');
    await expect(panel).toHaveAttribute('data-share-panel', 'instagram');
    await expect(panel.locator('[data-share-steps]')).toContainText('Save the picture to your phone with the button above.');
    // A phone is given the app's steps only.
    await expect(panel.locator('[data-share-steps]')).toContainText('Open Instagram, tap + and choose the file.');
    await expect(panel.locator('[data-share-steps]')).not.toContainText('website');
    await panel.getByRole('radio', { name: 'WhatsApp', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Caption' }).fill('Hello');
    const open = panel.getByRole('link', { name: /^Open WhatsApp with your caption/ });
    await expect(open).toHaveAttribute('href', 'https://wa.me/?text=Hello');
    await expect(open).toHaveAttribute('rel', 'noopener noreferrer');
  });
});
