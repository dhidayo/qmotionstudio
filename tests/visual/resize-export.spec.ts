import { expect, test, type Page } from '@playwright/test';

/**
 * One video in several frame sizes (D-191): each ticked size encoded in turn
 * through the same worker, saved under a name that says its shape, at that
 * shape's own size, and the project left in the shape it is edited in. In
 * the export project, with the other encodes (D-042).
 */

test.use({ viewport: { width: 1440, height: 960 } });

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

/** Each download's name, and the width and height its video says it is. */
const videoSizes = (page: Page) => page.evaluate(async () => Promise.all(
  (globalThis as unknown as { __downloads: Download[] }).__downloads.map(async (d) => {
    const video = document.createElement('video');
    video.muted = true;
    const url = URL.createObjectURL(new Blob([d.buffer], { type: d.type }));
    video.src = url;
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => { resolve(); };
      video.onerror = () => { reject(new Error(`${d.name} would not play`)); };
    });
    URL.revokeObjectURL(url);
    return `${d.name}:${video.videoWidth}x${video.videoHeight}`;
  }),
));

const projectAspect = (page: Page) => page.evaluate(() =>
  (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { aspect: string; name: string } } } } })
    .__motionStudio.editor.getState().project.aspect);

test('a video in two sizes: two files, named by shape, each its own size; the project unchanged', async ({ page }) => {
  test.setTimeout(300_000);
  await captureDownloads(page);
  await page.goto('/?template=type-typewriter&aspect=1:1');
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_500);
  await page.getByTitle(/^Export \(/).click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('group', { name: 'Save as' }).getByRole('button', { name: 'Video', exact: true }).click();
  await dialog.getByRole('button', { name: '720p' }).click();
  await dialog.getByRole('checkbox', { name: /^9:16 / }).check();
  await expect(dialog.locator('[data-export-summary]')).toContainText('2 sizes · 720p');

  await dialog.getByRole('button', { name: 'Export 2 sizes' }).click();
  await expect(dialog.locator('[data-export-step]')).toContainText(/Size [12] of 2/);
  await expect(dialog.locator('[data-export-files]')).toBeVisible({ timeout: 240_000 });
  await expect(dialog.locator('[data-export-files]').getByRole('listitem')).toHaveCount(2);

  const made = (await videoSizes(page)).map((entry) => entry.replace(/^.*?-(\d+x\d+\.mp4):/, '$1:')).sort();
  expect(made).toEqual(['1x1.mp4:720x720', '9x16.mp4:720x1280']);
  expect(await projectAspect(page)).toBe('1:1');
});
