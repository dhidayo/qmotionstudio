import { expect, test, type Page } from '@playwright/test';

/**
 * D-200. Searching the library for an occasion finds the designs that suit it,
 * and a design picked in Video plays from its start.
 */

test.use({ viewport: { width: 1500, height: 940 } });

const search = (page: Page) => page.getByRole('searchbox', { name: 'Search templates' }).or(page.getByLabel('Search templates'));
const cards = (page: Page) => page.locator('[data-design-card], [data-featured-card]');

test('occasion words find designs in Image and in Video', async ({ page }) => {
  await page.goto('/studio');
  await page.waitForSelector('canvas');

  for (const word of ['birthday', 'wedding', 'anniversary', 'date']) {
    await search(page).fill(word);
    await expect(page.getByText('Nothing matches that search.')).toHaveCount(0);
    expect(await cards(page).count(), `Image: ${word}`).toBeGreaterThan(0);
  }

  await page.getByRole('button', { name: 'Video', exact: true }).click();
  for (const word of ['birthday', 'wedding', 'anniversary', 'date']) {
    await search(page).fill(word);
    await expect(page.getByText('Nothing matches that search.')).toHaveCount(0);
    expect(await cards(page).count(), `Video: ${word}`).toBeGreaterThan(0);
  }
  await expect(page.locator('[data-design-card="social-birthday"], [data-featured-card="social-birthday"]').first())
    .toBeAttached();
});

test('a design picked in Video starts from the beginning', async ({ page }) => {
  await page.goto('/?template=launch-story&aspect=9:16');
  await page.waitForSelector('canvas');
  const playhead = async (): Promise<number> => Number(await page.getByLabel('Scrub').getAttribute('aria-valuenow'));

  // Let the first film run well into its middle.
  await expect.poll(playhead, { timeout: 15_000 }).toBeGreaterThan(5_000);

  await search(page).fill('quick pitch');
  await page.locator('[data-design-card="quick-pitch"], [data-featured-card="quick-pitch"]').first().click();

  // From the start, and playing on from there.
  await expect.poll(playhead, { timeout: 5_000 }).toBeLessThan(2_500);
  const early = await playhead();
  await page.waitForTimeout(800);
  expect(await playhead()).toBeGreaterThan(early);
});
