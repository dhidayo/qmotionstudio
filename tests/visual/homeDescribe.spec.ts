import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { DESIGNS, fakeCloud, json, noSidewaysScroll, seedDesigns, signedIn } from '../support/home';

/**
 * "What do you want to make?" on Home (D-241): the studio's Describe your
 * design (D-230), started from the dashboard. The AI service is a stand-in
 * answered here, so no request leaves the browser. Shown only signed in with
 * AI on; the window and its catalogue load only once the box is used; the
 * design picked opens in the studio as a new design.
 *
 * With HOME_DESCRIBE_SHOTS set to a folder, it saves the review pictures there.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });
test.describe.configure({ timeout: 120_000 });

const SHOTS = process.env['HOME_DESCRIBE_SHOTS'];
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };

const credits = (used: number): Record<string, unknown> => ({ used, allowance: 30, remaining: 30 - used, resetsAt: Date.UTC(2027, 0, 1), costs: { design: 10, caption: 1, change: 3, subtitles: 1 } });
const scene = (templateId: string, texts: Record<string, string>): Record<string, unknown> => ({
  templateId, durationMs: 5000, transition: 'cut', photos: 'samples', photoCount: 1,
  texts: Object.entries(texts).map(([slot, text]) => ({ slot, text })),
});
const plan = (name: string, templateId: string, lookId: string, texts: Record<string, string>): Record<string, unknown> => ({
  name, mode: 'image', aspect: '1:1', purpose: 'Products', filmId: '', lookId, fontHeadline: 'design', fontBody: 'design',
  useLogo: false, musicId: '', caption: 'Fresh bread every Friday.', hashtags: ['bread'],
  scenes: [scene(templateId, texts)],
});
const VARIATIONS = [
  plan('Friday bread offer', 'pd-new-arrival', 'cream', { headline: 'Friday bread offer', badge: 'Every Friday', subline: 'Two loaves for the price of one' }),
  plan('Friday loaf spotlight', 'pd-spotlight', 'navy', { headline: 'Our Friday loaf', subline: 'Slow-risen, baked at dawn' }),
  plan('Bread close up', 'pd-detail-lens', 'design', { headline: 'Crackling crust', subline: 'Order before Thursday night' }),
];

type Seen = { status: number; design: string[]; describeCode: number };

async function aiOn(page: Page): Promise<Seen> {
  const seen: Seen = { status: 0, design: [], describeCode: 0 };
  let used = 0;
  page.on('request', (request) => { if (/DescribeDesign|HomeDescribeWindow/.test(request.url())) seen.describeCode += 1; });
  await page.route('**/api/ai/status', (route) => { seen.status += 1; return json(route, { enabled: true, signedIn: true, credits: credits(used) }); });
  await page.route('**/api/ai/design', async (route) => {
    seen.design.push(route.request().postData() ?? '');
    used += 10;
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    await json(route, { variations: VARIATIONS, fallback: false, credits: credits(used) });
  });
  return seen;
}

/** What the person sees on screen, at the size of the window. */
async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

for (const [where, viewport] of [['computer', DESKTOP], ['phone', PHONE]] as const) {
  test.describe(`on a ${where}`, () => {
    test.use({ viewport, deviceScaleFactor: 2 });

    test('a few words become three designs; the one picked opens in the studio as a new design', async ({ page }) => {
      const seen = await aiOn(page);
      await signedIn(page, 'free');
      await fakeCloud(page, []);
      await seedDesigns(page, DESIGNS);
      await page.goto('/home');

      const box = page.locator('[data-home-describe]');
      await expect(box.getByRole('heading', { name: 'What do you want to make?' })).toBeVisible({ timeout: 15_000 });
      await expect(box.locator('[data-home-describe-hint]')).toHaveText('Three designs to choose from · uses 10 credits of your 30 credits');
      // Above the Create tiles.
      const boxTop = (await box.boundingBox())?.y ?? 0;
      const tilesTop = (await page.locator('[data-home-create]').boundingBox())?.y ?? 0;
      expect(boxTop).toBeLessThan(tilesTop);
      // Home's first load does not fetch the Describe window.
      expect(seen.describeCode).toBe(0);
      // Every target at least 44 pixels tall.
      for (const target of await box.locator('input, button').all()) {
        expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await noSidewaysScroll(page);
      await page.mouse.move(0, 0);
      await shot(page, `home-describe-box-${where}`);

      // An example fills the box; the keyboard reaches the button and opens the window.
      await box.getByRole('button', { name: 'A Friday bread offer' }).click();
      const field = box.getByRole('textbox', { name: 'Describe your design' });
      await expect(field).toHaveValue('A Friday bread offer');
      await expect(field).toBeFocused();
      await field.press('End');
      await field.pressSequentially(' at our Yaba bakery');
      await page.keyboard.press('Tab');
      await expect(box.getByRole('button', { name: 'Describe your design' })).toBeFocused();
      await page.keyboard.press('Enter');

      const dialog = page.getByRole('dialog', { name: 'Describe your design' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel('What is it for?')).toHaveValue('A Friday bread offer at our Yaba bakery');
      await expect(dialog.locator('[data-ai-credits]')).toHaveText('Uses 10 credits · 30 credits left this month, more on 1 Jan');
      await expect(dialog.locator('[data-ai-privacy]')).toContainText('Your photos are not sent');
      await expect(dialog.getByRole('button', { name: 'Square 1:1' })).toHaveAttribute('aria-pressed', 'true');
      // Nothing is sent until the person presses Make three designs in the window.
      expect(seen.design).toHaveLength(0);
      await dialog.getByRole('button', { name: 'Make three designs' }).click();

      const picker = page.getByRole('dialog', { name: 'Pick a design' });
      await expect(picker.locator('[data-ai-preview]')).toHaveCount(3, { timeout: 30_000 });
      for (const img of await picker.locator('[data-ai-preview]').all()) {
        await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(100);
      }
      const sent = JSON.parse(seen.design[0] ?? '{}') as Record<string, unknown>;
      expect(sent).toMatchObject({ prompt: 'A Friday bread offer at our Yaba bakery', mode: 'image', aspect: '1:1', photoCount: 0 });
      await shot(page, `home-describe-pictures-${where}`);

      await picker.getByRole('button', { name: 'Open Friday loaf spotlight' }).click();
      await page.waitForURL(/\/studio\?project=prj_/, { timeout: 30_000 });
      await page.waitForSelector('canvas');
      await expect.poll(() => page.evaluate(() => (globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { name: string } } } } }).__motionStudio.editor.getState().project.name), { timeout: 15_000 })
        .toBe('Friday loaf spotlight');
    });
  });
}

test('signed out, Home shows no box and never asks the AI service', async ({ page }) => {
  const seen = await aiOn(page);
  await seedDesigns(page, DESIGNS);
  await page.goto('/home');
  await expect(page.locator('[data-home-design]')).toHaveCount(5, { timeout: 15_000 });
  await page.waitForTimeout(500);
  await expect(page.locator('[data-home-describe]')).toHaveCount(0);
  expect(seen.status).toBe(0);
});

test('signed in with AI switched off, Home shows no box', async ({ page }) => {
  await page.route('**/api/ai/status', (route) => json(route, { enabled: false }));
  await signedIn(page, 'free');
  await fakeCloud(page, []);
  await seedDesigns(page, DESIGNS);
  await page.goto('/home');
  await expect(page.locator('[data-home-design]')).toHaveCount(5, { timeout: 15_000 });
  await page.waitForTimeout(500);
  await expect(page.locator('[data-home-describe]')).toHaveCount(0);
});
