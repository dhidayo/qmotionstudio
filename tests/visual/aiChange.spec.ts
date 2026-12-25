import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * "Change it by asking" (D-238) with the AI service mocked: the API's
 * answers are written here, so no request leaves the browser. The open
 * design is described as a plan; the faked answer changes its colours,
 * rewords a headline and adds a scene; the studio makes that one undoable
 * step, lists what changed, and Undo puts the design back as it was. The
 * person's own layers stay. With AI switched off the menu has no entry.
 *
 * Set AI_SHOTS to a folder to keep pictures of the window and the result,
 * on a computer and on a 390-wide phone.
 */

const SHOTS = process.env['AI_SHOTS'];
const credits = (used: number): Record<string, unknown> => ({ used, allowance: 30, remaining: 30 - used, resetsAt: Date.UTC(2027, 0, 1), costs: { design: 10, caption: 1, change: 3 } });

const json = (route: Route, body: unknown, status = 200): Promise<void> =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

type PlanScene = { templateId: string; durationMs: number; transition: string; photos: string; photoCount: number; texts: { slot: string; text: string }[] };
type Plan = { name: string; mode: string; lookId: string; scenes: PlanScene[]; caption: string; hashtags: string[] } & Record<string, unknown>;

const scene = (templateId: string, durationMs: number, transition: string, texts: Record<string, string>): PlanScene => ({
  templateId, durationMs, transition, photos: 'samples', photoCount: 1, texts: Object.entries(texts).map(([slot, text]) => ({ slot, text })),
});

/** A video Describe your design might make: three scenes, in a look. */
const VIDEO: Plan = {
  name: 'Sourdough Friday', mode: 'video', aspect: '9:16', purpose: 'Products', filmId: '', lookId: 'navy', fontHeadline: 'design', fontBody: 'design',
  useLogo: false, musicId: '', caption: 'Fresh sourdough, every Friday morning in Yaba.', hashtags: ['sourdough'],
  scenes: [
    scene('pd-new-arrival', 5000, 'cut', { headline: 'Fresh sourdough every Friday', badge: 'New this week', subline: 'Slow-risen and baked at dawn' }),
    scene('pd-spotlight', 5000, 'crossFade', { headline: 'Crackling crust', subline: 'Soft and open inside' }),
    scene('bp-product-launch', 6000, 'crossFade', { headline: 'Order before Thursday', eyebrow: 'Mama Tee Bakes', subline: 'Send us a message to reserve your loaf', button: 'Order now' }),
  ],
};

/** The change the faked AI makes to whatever plan it is sent: warmer colours, a shorter headline, a scene about delivery. */
function changed(plan: Plan): Plan {
  const [first, ...rest] = plan.scenes;
  const delivery = scene('pd-spotlight', 5000, 'push', { headline: 'We deliver across Lagos', subline: 'Order by Thursday, at your door on Friday' });
  return {
    ...plan,
    lookId: 'ember',
    scenes: [
      ...(first === undefined ? [] : [{ ...first, texts: first.texts.map((t) => (t.slot === 'headline' ? { ...t, text: 'Fresh every Friday' } : t)) }]),
      ...(plan.mode === 'video' ? [...rest.slice(0, 1), delivery, ...rest.slice(1)] : rest),
    ],
  };
}

async function aiOn(page: Page, sent: Record<string, unknown>[]): Promise<void> {
  let used = 0;
  await page.route('**/api/ai/status', (route) => json(route, { enabled: true, signedIn: true, credits: credits(used) }));
  await page.route('**/api/ai/design', async (route) => {
    used += 10;
    await json(route, { variations: [VIDEO, { ...VIDEO, name: 'Second' }, { ...VIDEO, name: 'Third' }], fallback: false, credits: credits(used) });
  });
  await page.route('**/api/ai/change', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as Record<string, unknown> & { plan: Plan };
    sent.push(body);
    used += 3;
    // A moment's wait, as the real service takes, so "Changing…" is seen.
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    await json(route, { plan: changed(body.plan), credits: credits(used) });
  });
}

type Handle = { __motionStudio: { editor: { getState: () => { project: Snapshot } } } };
type Snapshot = {
  id: string;
  name: string;
  overlays: unknown[];
  audio: unknown[];
  scenes: { id: string; templateId: string; inputs: { texts: Record<string, string>; look: { palette: { bg: string } } } }[];
};
const project = (page: Page): Promise<Snapshot> =>
  page.evaluate(() => JSON.parse(JSON.stringify((globalThis as unknown as Handle).__motionStudio.editor.getState().project)) as Snapshot);

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('canvas');
  await page.waitForTimeout(1_200);
}

test.describe.configure({ timeout: 150_000 });

test.describe('on a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  test('offered after a design opens; the change is one step that Undo takes back', async ({ page }) => {
    const sent: Record<string, unknown>[] = [];
    await aiOn(page, sent);
    await open(page, '/?template=type-typewriter&aspect=4:5');

    // Describe your design opens a video, then offers to change it.
    await page.getByRole('button', { name: 'Menu' }).first().click();
    await page.getByRole('menuitem', { name: /^Describe your design/ }).click();
    const describe = page.getByRole('dialog', { name: 'Describe your design' });
    await describe.getByLabel('What is it for?').fill('A short video for my bakery’s Friday sourdough.');
    await describe.getByRole('button', { name: 'Video' }).click();
    await describe.getByRole('button', { name: 'Make three designs' }).click();
    const picker = page.getByRole('dialog', { name: 'Pick a design' });
    await expect(picker.locator('[data-ai-preview]')).toHaveCount(3, { timeout: 30_000 });
    await picker.getByRole('button', { name: 'Open Sourdough Friday' }).click();
    await expect(picker).toBeHidden();
    await page.locator('[data-toast]').getByRole('button', { name: 'Change it by asking' }).click();

    const dialog = page.getByRole('dialog', { name: 'Change it by asking' });
    await expect(dialog.locator('[data-ai-request]')).toBeVisible();
    await expect(dialog.locator('[data-ai-credits]')).toHaveText('Uses 3 credits · 20 credits left this month, more on 1 Jan');
    await expect(dialog.locator('[data-ai-privacy]')).toContainText('Anthropic');
    await expect(dialog.locator('[data-ai-privacy]')).toContainText('Your photos, videos, logo and recordings are not sent');

    const before = await project(page);
    expect(before.scenes.map((s) => s.templateId)).toEqual(['pd-new-arrival', 'pd-spotlight', 'bp-product-launch']);
    await dialog.getByLabel('What should change?').fill('Warmer colours, a shorter first headline, and add a scene about delivery');
    if (SHOTS !== undefined) await dialog.locator('.ui-dialog').screenshot({ path: `${SHOTS}/change-1-window-computer.png` });

    await dialog.getByRole('button', { name: 'Change it' }).click();
    const done = page.getByRole('dialog', { name: 'Changed' });
    await expect(done.locator('[data-ai-changes] li')).toHaveCount(4);
    await expect(done.locator('[data-ai-changes]')).toContainText('Added scene 3: ');
    await expect(done.locator('[data-ai-changes]')).toContainText('Length: about 21 seconds (was about 16 seconds)');
    await expect(done.locator('[data-ai-changes]')).toContainText('Scene 1: Headline reworded');
    await expect(done.locator('[data-ai-changes]')).toContainText('Colours: ');

    // Only what a change needs was sent: the request, the design as a plan, its colours, a photo count and the brand summary.
    const asked = sent[0] ?? {};
    expect(Object.keys(asked).sort()).toEqual(['brand', 'colours', 'photoCount', 'plan', 'request']);
    expect((asked['plan'] as Plan).scenes.map((s) => s.templateId)).toEqual(['pd-new-arrival', 'pd-spotlight', 'bp-product-launch']);
    expect(JSON.stringify(asked)).not.toContain('media_');

    const after = await project(page);
    expect(after.id).toBe(before.id);
    expect(after.scenes.map((s) => s.templateId)).toEqual(['pd-new-arrival', 'pd-spotlight', 'pd-spotlight', 'bp-product-launch']);
    expect(after.scenes[0]?.id).toBe(before.scenes[0]?.id);
    expect(after.scenes[0]?.inputs.texts['headline']).toBe('Fresh every Friday');
    expect(after.scenes[2]?.inputs.texts['headline']).toBe('We deliver across Lagos');
    expect(after.scenes[0]?.inputs.look.palette.bg).not.toBe(before.scenes[0]?.inputs.look.palette.bg);
    expect(new Set(after.scenes.map((s) => s.inputs.look.palette.bg)).size).toBe(1);
    await page.waitForTimeout(800);
    if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/change-2-result-computer.png` });

    await done.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('dialog', { name: 'Change undone' })).toBeVisible();
    expect(await project(page)).toEqual(before);
    await page.getByRole('dialog', { name: 'Change undone' }).getByRole('button', { name: 'Done' }).click();
    await expect(page.locator('[data-change-by-asking]')).toHaveCount(0);
  });

  test('with AI switched off, the menu has no entry', async ({ page }) => {
    await page.route('**/api/ai/status', (route) => json(route, { enabled: false }));
    await open(page, '/?template=type-typewriter&aspect=4:5');
    await page.getByRole('button', { name: 'Menu' }).first().click();
    await expect(page.getByRole('menuitem', { name: /^New image/ })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /^Change it by asking/ })).toHaveCount(0);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

  test('from the menu: the window, the change and the list of changes', async ({ page }) => {
    const sent: Record<string, unknown>[] = [];
    await aiOn(page, sent);
    await open(page, '/?template=pd-new-arrival&aspect=4:5');
    const before = await project(page);

    await page.getByRole('button', { name: 'Menu' }).first().click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await menu.getByRole('button', { name: /^Change it by asking/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Change it by asking' });
    await expect(dialog.locator('[data-ai-credits]')).toHaveText('Uses 3 credits · 30 credits left this month, more on 1 Jan');
    await dialog.getByRole('button', { name: 'Warmer colours' }).click();
    await expect(dialog.getByLabel('What should change?')).toHaveValue('Warmer colours');
    const box = await dialog.locator('.ui-dialog').boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
    if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/change-3-window-phone.png` });

    await dialog.getByRole('button', { name: 'Change it' }).click();
    const done = page.getByRole('dialog', { name: 'Changed' });
    await expect(done.locator('[data-ai-changes]')).toContainText('Colours: ');
    await expect(done.locator('[data-ai-changes]')).toContainText('Headline reworded');
    const after = await project(page);
    expect(after.scenes).toHaveLength(1);
    expect(after.scenes[0]?.id).toBe(before.scenes[0]?.id);
    expect(after.overlays).toEqual(before.overlays);
    await page.waitForTimeout(600);
    if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/change-4-result-phone.png` });
  });
});
