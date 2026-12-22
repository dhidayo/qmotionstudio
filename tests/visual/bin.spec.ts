import { expect, test, type Page } from '@playwright/test';

/*
 * The Bin (D-220), signed out on this device: the studio's list moves a
 * design to the Bin with Undo, and the Bin's page lists it with the days
 * left, restores it, deletes it forever only after asking, empties, and
 * clears unused photos and videos. The Bin is a view of the library, at
 * /designs?view=bin.
 */

const BIN = '/designs?view=bin';

// Each test opens the studio, and some open it twice, so each gets the time of three ordinary tests.
test.slow();

async function openStudio(page: Page): Promise<void> {
  await page.goto('/studio');
  await page.waitForSelector('canvas');
  await page.waitForTimeout(2_500);
}

/** The studio's Manage designs, from Find a design in the menu (D-222). */
async function openList(page: Page): Promise<void> {
  await page.locator('[data-app-menu]').click();
  await page.getByRole('menuitem', { name: /^Find a design/ }).click();
  await page.getByRole('dialog', { name: 'Find a design' }).getByRole('option', { name: /^Manage designs/ }).click();
  await expect(page.getByRole('dialog', { name: 'Manage designs' })).toBeVisible();
}

const rows = (page: Page) => page.locator('[data-project]');

/** Two designs, "Poster" open and "Poster copy" beside it, with the copy moved to the Bin. */
async function binACopy(page: Page): Promise<void> {
  await openStudio(page);
  await openList(page);
  await page.getByLabel('Design name').fill('Poster');
  await page.getByRole('button', { name: 'Make a copy of Poster', exact: true }).click();
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Move Poster copy to the Bin', exact: true }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator('[data-toast]')).toContainText('Moved “Poster copy” to the Bin.');
  // Written before leaving, as switching designs writes it.
  await page.waitForTimeout(1_500);
}

test('the Bin lists a binned design with its days left, and Restore puts it back', async ({ page }) => {
  await binACopy(page);
  await page.goto(BIN);
  const bin = page.locator('[data-bin-view]');
  await expect(bin.getByRole('heading', { name: 'Bin' })).toBeVisible();
  await expect(page.locator('[data-bin-rule]')).toContainText('stay here for 30 days, then they are deleted for good');
  const row = page.locator('[data-bin-design]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Poster copy');
  await expect(row).toContainText('Deleted for good in 30 days');
  await expect(row).toContainText('On this device only');

  await page.getByRole('button', { name: 'Restore Poster copy' }).click();
  await expect(page.locator('[data-bin-said]')).toContainText('Restored “Poster copy”.');
  await expect(page.locator('[data-bin-empty]')).toBeVisible();

  await openStudio(page);
  await openList(page);
  await expect(rows(page)).toHaveCount(2);
});

test('Delete forever asks first, and only then deletes', async ({ page }) => {
  await binACopy(page);
  await page.goto(BIN);
  await page.getByRole('button', { name: 'Delete Poster copy forever' }).click();
  const ask = page.getByRole('dialog', { name: 'Delete this design for good?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Keep it' }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.locator('[data-bin-design]')).toHaveCount(1);
  // Escape is the safe answer too.
  await page.getByRole('button', { name: 'Delete Poster copy forever' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-bin-design]')).toHaveCount(1);

  await page.getByRole('button', { name: 'Delete Poster copy forever' }).click();
  await page.getByRole('dialog', { name: 'Delete this design for good?' }).getByRole('button', { name: 'Delete forever' }).click();
  await expect(page.locator('[data-bin-said]')).toContainText('Deleted “Poster copy” for good.');
  await expect(page.locator('[data-bin-empty]')).toBeVisible();

  await openStudio(page);
  await openList(page);
  await expect(rows(page)).toHaveCount(1);
});

test('Empty Bin asks first; clearing unused photos and videos says what it found', async ({ page }) => {
  await binACopy(page);
  await page.goto(BIN);
  await page.locator('[data-empty-bin]').click();
  const ask = page.getByRole('dialog', { name: 'Empty the Bin?' });
  await expect(ask).toContainText('The design in the Bin will be deleted for good');
  await ask.getByRole('button', { name: 'Delete all forever' }).click();
  await expect(page.locator('[data-bin-said]')).toContainText('The Bin is empty.');
  await expect(page.locator('[data-empty-bin]')).toHaveCount(0);

  // The starting designs use the bundled samples only: nothing of the person's own to clear.
  await page.locator('[data-clear-unused]').click();
  await expect(page.locator('[data-bin-said]')).toContainText('Nothing to clear');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('fits without scrolling sideways, with buttons a thumb can press', async ({ page }) => {
    await page.goto(BIN);
    await expect(page.locator('[data-bin-view]')).toBeVisible();
    // A design binned yesterday, written as the studio writes it (the development server serves the source).
    await page.evaluate(async ({ dbAt, binAt }) => {
      const db = await import(dbAt) as { writeProject: (entry: unknown) => Promise<void> };
      const bin = await import(binAt) as { writeBinMark: (mark: unknown) => Promise<void> };
      const project = { id: 'phone-1', name: 'Summer menu with a rather long name', mode: 'showcase', aspect: '4:5', createdAt: Date.now(), scenes: [] };
      await db.writeProject({ schemaVersion: 1, project });
      await bin.writeBinMark({ id: 'phone-1', name: project.name, binnedAt: Date.now() - 86_400_000 });
    }, { dbAt: '/src/persist/db.ts', binAt: '/src/persist/bin.ts' });
    await page.reload();
    const row = page.locator('[data-bin-design]');
    await expect(row).toContainText('Deleted for good in 29 days');
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide).toBeLessThanOrEqual(0);
    for (const name of [/^Restore /, /forever$/]) {
      expect((await page.getByRole('button', { name }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});
