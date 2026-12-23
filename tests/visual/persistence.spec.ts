import { expect, test, type Page } from '@playwright/test';

/**
 * §13: "Reloading the tab must not lose work."
 *
 * These use a plain URL on purpose. `?template=` and `?scene=` are deep links
 * that deliberately start fresh — they are how the thumbnail job and the rest
 * of the visual suite drive the app — so persistence can only be tested the
 * way a person meets it, by opening the editor and reloading it.
 *
 * Playwright gives each test its own browser context, so each one gets its own
 * empty IndexedDB and they cannot leak into each other.
 */

test.use({ viewport: { width: 1500, height: 940 } });

const MARKER = 'PERSISTENCE CHECK 42';

async function openEditor(page: Page): Promise<void> {
  await page.goto('/studio');
  await page.waitForSelector('canvas');
  await page.waitForTimeout(2_500);
}

/** Types into a field the way React's own onChange expects. */
async function setOverlayText(page: Page, text: string): Promise<void> {
  const field = page.getByLabel('Overlay text');
  await field.fill(text);
}

const saveState = (page: Page) => page.locator('[data-save-state]');

/**
 * Waits until the *latest* edit is on disk, not merely until the badge has
 * said "saved" at some point.
 *
 * The badge cannot distinguish versions: it reads "saved" from the previous
 * write while the newest change is still inside the debounce, so asserting on
 * it alone and reloading immediately reliably tests the wrong thing. Sitting
 * out the debounce first is what makes this about persistence rather than
 * about timing.
 */
async function settled(page: Page): Promise<void> {
  await page.waitForTimeout(1_200);
  await expect(saveState(page)).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 });
}

test.describe('autosave', () => {
  test('reports saved rather than failing forever', async ({ page }) => {
    /*
     * The regression this exists for: all three IndexedDB stores were created
     * against one database name, so the first to open created it holding a
     * single store and every transaction against the other two threw. The save
     * failed on the very first attempt and then on every attempt after it, and
     * the badge read "Not saved" for the rest of the session.
     */
    await openEditor(page);
    await page.getByRole('button', { name: 'Video', exact: true }).click();
    await page.getByTitle('Add a text overlay').click();
    await setOverlayText(page, MARKER);

    await expect(saveState(page)).toHaveAttribute('data-save-state', 'saved', { timeout: 10_000 });
  });

  test('a reload brings the work back', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Video', exact: true }).click();
    await page.getByTitle('Add a text overlay').click();
    await setOverlayText(page, MARKER);
    await settled(page);

    await page.reload();
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_500);

    /*
     * The clip is labelled with its own text, so finding it is already proof
     * the overlay came back intact. What is deliberately *not* restored is the
     * selection — which panel was open is a property of a session, not of the
     * document — so the panel has to be reopened before its field exists.
     */
    await expect(page.getByTitle(MARKER)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Video', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await page.getByTitle(MARKER).click();
    await expect(page.getByLabel('Overlay text')).toHaveValue(MARKER);
  });

  test('a photograph comes back with it, decoded', async ({ page }) => {
    // Blobs are stored separately and re-decoded on restore, so this checks
    // the other half of the save: the thumbnail is drawn from a real bitmap.
    await openEditor(page);
    // One of "yours", in place of the first sample (D-150).
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 200;
      canvas.height = 200;
      const cx = canvas.getContext('2d');
      if (!cx) throw new Error('no context');
      cx.fillStyle = '#c0392b';
      cx.fillRect(0, 0, 200, 200);
      return canvas.toDataURL('image/png').split(',')[1] ?? '';
    });
    await page.getByLabel('Add your photos').setInputFiles({ name: 'mine.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    const mine = page.locator('[data-design-photos] [data-media-id]:not([data-media-id^="sample:"])');
    await expect(mine).toHaveCount(1, { timeout: 10_000 });
    await settled(page);

    await page.reload();
    await page.waitForSelector('canvas');
    await page.waitForTimeout(3_000);

    // Blob-backed, i.e. the tile is showing a bitmap this session decoded
    // from the stored file — not a placeholder and not a stale reference.
    await expect(mine).toHaveCount(1);
    await expect.poll(async () => mine.locator('img').getAttribute('src')).toMatch(/^blob:/);
  });
});

test.describe('undo has a floor', () => {
  test('cannot walk back past the document it opened', async ({ page }) => {
    /*
     * A project opens as a placeholder and only becomes an ad once its
     * template has been fetched and expanded — and that expansion went through
     * the ordinary undoable pipeline. Enough presses of ⌘Z therefore walked
     * back *through* it and left the editor showing the bare M0 test card,
     * which reads as the application having broken. Opening a document is not
     * an edit to it.
     */
    await page.goto('/?template=quick-pitch&aspect=9:16&frozen=1600');
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_500);

    await expect(page.locator('[data-scene-clip]')).toHaveCount(5);

    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('ControlOrMeta+z');
      await page.waitForTimeout(60);
    }

    await expect(page.locator('[data-scene-clip]'), 'still the ad it opened').toHaveCount(5);
    await expect(page.getByText('__placeholder__')).toHaveCount(0);
  });

  test('still undoes ordinary edits', async ({ page }) => {
    // The floor must not cost the undo people actually want.
    await page.goto('/?template=quick-pitch&aspect=9:16&frozen=1600');
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_500);

    await page.getByTitle('Add a text overlay').click();
    await expect(page.locator('[data-selection-box]')).toBeVisible();

    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('[data-selection-box]')).toHaveCount(0);
    await expect(page.locator('[data-scene-clip]')).toHaveCount(5);
  });
});

test.describe('the project list (§13)', () => {
  // Renaming, copying and deleting are in Manage designs, which Find a design opens (D-222).
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'Manage designs' });
  const rows = (page: Page) => page.locator('[data-project]');

  async function openList(page: Page): Promise<void> {
    await page.locator('[data-app-menu]').click();
    await page.getByRole('menuitem', { name: /^Find a design/ }).click();
    await page.getByRole('dialog', { name: 'Find a design' }).getByRole('option', { name: /^Manage designs/ }).click();
    await expect(dialog(page)).toBeVisible();
  }

  test('lists the open project and lets it be renamed', async ({ page }) => {
    await openEditor(page);
    await settled(page);
    await openList(page);

    await expect(rows(page)).toHaveCount(1);
    await expect(dialog(page)).toContainText('Open now');

    await page.getByLabel('Design name').fill('Autumn campaign');
    await expect(page.getByLabel('Design name')).toHaveValue('Autumn campaign');

    // The name is document state, so it survives a reload like anything else.
    await page.getByRole('button', { name: 'Close Manage designs' }).click();
    await settled(page);
    await page.reload();
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_500);
    await openList(page);
    await expect(page.getByLabel('Design name')).toHaveValue('Autumn campaign');
  });

  test('a new project starts clean and leaves the old one alone', async ({ page }) => {
    await openEditor(page);
    await page.getByRole('button', { name: 'Video', exact: true }).click();
    await page.getByTitle('Add a text overlay').click();
    await setOverlayText(page, MARKER);
    await settled(page);

    // New image is in Find a design now (D-222).
    await page.locator('[data-app-menu]').click();
    await page.getByRole('menuitem', { name: /^Find a design/ }).click();
    const find = page.getByRole('dialog', { name: 'Find a design' });
    await find.getByRole('option', { name: /^New image/ }).click();
    await expect(find).toHaveCount(0);

    // The new one has none of the old one's work …
    await expect(page.getByTitle(MARKER)).toHaveCount(0);

    // … it is not saved until it is changed (D-234), so the list holds only the old one, still there to go back to.
    await page.waitForTimeout(1_200);
    await expect(saveState(page)).toHaveAttribute('data-save-state', 'idle');
    await openList(page);
    await expect(rows(page)).toHaveCount(1);
  });

  test('copies, and moves a design to the Bin with Undo (D-220)', async ({ page }) => {
    await openEditor(page);
    await settled(page);
    await openList(page);

    await page.getByLabel('Design name').fill('Original');
    // A copy is saved alongside; you stay in the original (D-099). "Save as"
    // in the project menu is the one that opens the copy.
    await page.getByRole('button', { name: 'Make a copy of Original', exact: true }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByLabel('Design name')).toHaveValue('Original');

    // Moving to the Bin deletes nothing, so it does not ask: it goes at once, and the notice offers Undo.
    // Exact names: "Move Original to the Bin" must not match the copy's.
    await page.getByRole('button', { name: 'Move Original copy to the Bin', exact: true }).click();
    await expect(rows(page)).toHaveCount(1);
    const notice = page.locator('[data-toast]');
    await expect(notice).toContainText('Moved “Original copy” to the Bin.');
    await expect(notice).toHaveAttribute('role', 'status');
    await notice.getByRole('button', { name: 'Undo' }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.locator('[data-toast]')).toContainText('“Original copy” is back where it was.');

    // Binned again, it stays out of the list, after a reload too.
    await page.getByRole('button', { name: 'Move Original copy to the Bin', exact: true }).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByLabel('Design name')).toHaveValue('Original');
    await page.getByRole('button', { name: 'Close Manage designs' }).click();
    await page.reload();
    await page.waitForSelector('canvas');
    await page.waitForTimeout(2_000);
    await openList(page);
    await expect(rows(page)).toHaveCount(1);
    await expect(page.getByLabel('Design name')).toHaveValue('Original');
  });
});
