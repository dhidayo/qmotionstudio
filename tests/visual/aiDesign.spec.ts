import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * AI design (D-230) with the AI service mocked: the API's answers are
 * written here, so no request leaves the browser. A description becomes
 * three pictured designs; picking one opens it as an ordinary editable
 * project, and nothing is saved before. "Write a caption" in Export fills
 * the caption box. With AI switched off, neither shows at all.
 *
 * Set AI_SHOTS to a folder to keep pictures of the prompt box and picker.
 */

const SHOTS = process.env['AI_SHOTS'];
const IMAGE = '/?template=type-typewriter&aspect=4:5';
const credits = (used: number): Record<string, unknown> => ({ used, allowance: 30, remaining: 30 - used, resetsAt: Date.UTC(2027, 0, 1), costs: { design: 10, caption: 1, change: 3 } });

const scene = (templateId: string, texts: Record<string, string>): Record<string, unknown> => ({
  templateId, durationMs: 5000, transition: 'cut', photos: 'samples', photoCount: 1,
  texts: Object.entries(texts).map(([slot, text]) => ({ slot, text })),
});
const plan = (name: string, templateId: string, lookId: string, texts: Record<string, string>): Record<string, unknown> => ({
  name, mode: 'image', aspect: '4:5', purpose: 'Products', filmId: '', lookId, fontHeadline: 'design', fontBody: 'design',
  useLogo: false, musicId: '', caption: 'Fresh sourdough, every Friday morning in Yaba.', hashtags: ['sourdough', 'lagosbakery'],
  scenes: [scene(templateId, texts)],
});
const VARIATIONS = [
  plan('Sourdough Friday', 'pd-new-arrival', 'cream', { headline: 'Fresh sourdough', badge: 'Every Friday', subline: 'Baked this morning in Yaba' }),
  plan('Friday loaf spotlight', 'pd-spotlight', 'navy', { headline: 'Our Friday loaf', subline: 'Slow-risen, baked at dawn' }),
  plan('Sourdough close up', 'pd-detail-lens', 'design', { headline: 'Crackling crust', subline: 'Order before Thursday night' }),
];

const json = (route: Route, body: unknown, status = 200): Promise<void> =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

type Handle = { __motionStudio: { editor: { getState: () => { project: { id: string; name: string; caption?: string; scenes: { templateId: string; inputs: { texts: Record<string, string> } }[] } } } } };
const project = (page: Page): Promise<{ id: string; name: string; caption: string | undefined; templateId: string | undefined; texts: Record<string, string> | undefined }> =>
  page.evaluate(() => {
    const p = (globalThis as unknown as Handle).__motionStudio.editor.getState().project;
    return { id: p.id, name: p.name, caption: p.caption, templateId: p.scenes[0]?.templateId, texts: p.scenes[0]?.inputs.texts };
  });

async function aiOn(page: Page, asked: string[]): Promise<void> {
  let used = 0;
  await page.route('**/api/ai/status', (route) => json(route, { enabled: true, signedIn: true, credits: credits(used) }));
  await page.route('**/api/ai/design', async (route) => {
    asked.push(route.request().postData() ?? '');
    used += 10;
    // A moment's wait, as the real service takes, so "Making designs…" is seen.
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    await json(route, { variations: VARIATIONS, fallback: false, credits: credits(used) });
  });
  await page.route('**/api/ai/caption', (route) => {
    used += 1;
    return json(route, { caption: { caption: 'Warm sourdough, fresh every Friday. Come early, it goes fast.', hashtags: ['sourdough', 'lagos'] }, credits: credits(used) });
  });
}

async function open(page: Page): Promise<void> {
  await page.goto(IMAGE);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_200);
}

test.describe.configure({ timeout: 120_000 });
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

test('a description becomes three designs; the one picked opens, editable', async ({ page }) => {
  const asked: string[] = [];
  await aiOn(page, asked);
  await open(page);
  const before = await project(page);

  await page.getByRole('button', { name: 'Menu' }).first().click();
  await page.getByRole('menuitem', { name: /^Describe your design/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Describe your design' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-ai-credits]')).toHaveText('Uses 10 credits · 30 credits left this month, more on 1 Jan');
  await expect(dialog.locator('[data-ai-privacy]')).toContainText('Anthropic');
  await expect(dialog.locator('[data-ai-privacy]')).toContainText('Your photos are not sent');

  await dialog.getByLabel('What is it for?').fill('A poster for my bakery’s sourdough, baked every Friday morning in Yaba. Warm and homely.');
  await expect(dialog.getByRole('button', { name: 'Portrait 4:5' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByRole('button', { name: 'Image' })).toHaveAttribute('aria-pressed', 'true');
  if (SHOTS !== undefined) await dialog.locator('.ui-dialog').screenshot({ path: `${SHOTS}/ai-design-1-prompt-box.png` });

  await dialog.getByRole('button', { name: 'Make three designs' }).click();
  const picker = page.getByRole('dialog', { name: 'Pick a design' });
  await expect(picker.locator('[data-ai-variation]')).toHaveCount(3);
  await expect(picker.locator('[data-ai-preview]')).toHaveCount(3, { timeout: 30_000 });
  // Every picture drawn, not blank.
  for (const img of await picker.locator('[data-ai-preview]').all()) {
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(100);
  }

  // Only what a plan needs was sent: the words, Image, the shape, a photo count and no photos.
  const sent = JSON.parse(asked[0] ?? '{}') as Record<string, unknown>;
  expect(Object.keys(sent).sort()).toEqual(['aspect', 'brand', 'mode', 'photoCount', 'prompt']);
  expect(sent).toMatchObject({ mode: 'image', aspect: '4:5', photoCount: 0 });

  // Nothing saved or opened yet: the design open before is still the one open.
  expect((await project(page)).id).toBe(before.id);
  if (SHOTS !== undefined) await picker.locator('.ui-dialog').screenshot({ path: `${SHOTS}/ai-design-2-picker.png` });

  await picker.getByRole('button', { name: 'Open Friday loaf spotlight' }).click();
  await expect(picker).toBeHidden();
  const opened = await project(page);
  expect(opened.id).not.toBe(before.id);
  expect(opened).toMatchObject({ name: 'Friday loaf spotlight', templateId: 'pd-spotlight' });
  expect(opened.texts).toMatchObject({ headline: 'Our Friday loaf', subline: 'Slow-risen, baked at dawn' });
  expect(opened.caption).toBe('Fresh sourdough, every Friday morning in Yaba.\n\n#sourdough #lagosbakery');

  // Editable as any design: undo-able edits go through the studio's own panels.
  await expect(page.locator('canvas').first()).toBeVisible();
});

test('Write a caption fills Export’s caption box', async ({ page }) => {
  await aiOn(page, []);
  await open(page);
  await page.getByRole('button', { name: 'Export', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const button = dialog.getByRole('button', { name: 'Write a caption' });
  await expect(button).toBeVisible();
  await button.click();
  await expect(dialog.getByLabel('Caption')).toHaveValue('Warm sourdough, fresh every Friday. Come early, it goes fast.\n\n#sourdough #lagos');
  if (SHOTS !== undefined) await dialog.locator('[data-caption]').screenshot({ path: `${SHOTS}/ai-design-3-caption.png` });
});

test('with AI switched off, none of it shows', async ({ page }) => {
  await page.route('**/api/ai/status', (route) => json(route, { enabled: false }));
  await open(page);
  await page.getByRole('button', { name: 'Menu' }).first().click();
  await expect(page.getByRole('menuitem', { name: /^New image/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Describe your design/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Export', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Export' }).locator('[data-caption]')).toBeVisible();
  await expect(page.locator('[data-ai-caption]')).toHaveCount(0);
});
