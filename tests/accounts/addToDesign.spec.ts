import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { ORIGIN, asNewVisitor, openStudio, signInByApi, uniqueEmail } from './helpers';

/**
 * "Add to a design" (D-244), against the real Worker, Better Auth and D1: on
 * the Inbox page, where no design is open, a picture in the team chat goes
 * into one of the person's recent designs, and a sound into a new video. The
 * studio opens the design and adds the file by Use in design's own path; the
 * file never travels in the address.
 *
 * The Team plan comes from the dev build's stand-in (`/api/dev/team-plan`).
 * Every address is an example.test one. ADD_SHOTS=<folder> saves the
 * pictures for the owner, at twice the pixels.
 */

test.describe.configure({ mode: 'serial' });

const DESIGN = '/studio?template=pop-float&aspect=1:1&frozen=1500';
const SHOTS = process.env['ADD_SHOTS'];

async function person(browser: Browser, email: string, phone = false): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    storageState: seededState(SIGNED_OUT_STORAGE, ORIGIN),
    serviceWorkers: 'block',
    viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    deviceScaleFactor: SHOTS === undefined ? 1 : 2,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
  });
  await asNewVisitor(context);
  const page = await context.newPage();
  await page.goto('/');
  await signInByApi(page, email);
  const plan = await page.request.post('/api/dev/team-plan?seats=5', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);
  return { page, context };
}

/** A small PNG of one colour, made by the browser. */
async function picture(page: Page, colour: string, name: string): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const base64 = await page.evaluate((fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 160;
    const cx = canvas.getContext('2d');
    if (!cx) throw new Error('no context');
    cx.fillStyle = fill;
    cx.fillRect(0, 0, 160, 160);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  }, colour);
  return { name, mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') };
}

/** Two seconds of a quiet tone as a mono 16-bit WAV. */
function tone(name: string): { name: string; mimeType: string; buffer: Buffer } {
  const rate = 16_000;
  const frames = rate * 2;
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + frames * 2, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) buffer.writeInt16LE(Math.round(3000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return { name, mimeType: 'audio/wav', buffer };
}

/** Sends a message with a file in the open conversation, and waits for it. */
async function sendFile(page: Page, text: string, file: { name: string; mimeType: string; buffer: Buffer }): Promise<void> {
  const pane = page.locator('[data-conversation]');
  await pane.locator('[data-attach-input]').setInputFiles(file);
  await expect(pane.locator('[data-attach-draft="ready"]')).toHaveCount(1, { timeout: 20_000 });
  await pane.locator('[data-message-input]').fill(text);
  await pane.locator('[data-send-message]').click();
  const last = pane.locator('[data-message-id]').last();
  await expect(last).toContainText(text, { timeout: 15_000 });
  await expect(last.locator('[data-attachment]')).toHaveCount(1);
}

async function ownPhotos(page: Page): Promise<number> {
  await page.getByRole('tab', { name: 'Photos' }).click();
  return page.locator('[data-design-photos] [data-media-id^="upload:"]').count();
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function openTeamChat(page: Page): Promise<void> {
  await page.goto('/inbox');
  const team = page.locator('[data-conversation-link][data-conversation-kind="team"]');
  await expect(team).toBeVisible({ timeout: 20_000 });
  // A computer opens on it; a phone shows the list first.
  if (await team.getAttribute('aria-current') !== 'page') await team.click();
  await expect(page.locator('[data-conversation] [data-message-input]')).toBeVisible({ timeout: 20_000 });
}

/** A design of the person's own, named and saved on this device; its id. */
async function namedDesign(page: Page, name: string): Promise<string> {
  await openStudio(page, DESIGN);
  await page.locator('[data-project-title]').click();
  await page.getByRole('textbox', { name: 'Rename design' }).fill(name);
  await page.keyboard.press('Enter');
  // Saved to the account too, so it is listed however the page is left; its id from there.
  let id = '';
  await expect.poll(async () => {
    const listed = await (await page.request.get('/api/cloud/projects')).json() as { projects: { id: string; name: string }[] };
    id = listed.projects.find((p) => p.name === name)?.id ?? '';
    return id;
  }, { timeout: 40_000 }).not.toBe('');
  return id;
}

test('on the Inbox page, a picture goes into a recent design and a sound into a new video', async ({ browser }) => {
  test.setTimeout(300_000);
  const owner = await person(browser, uniqueEmail('addtodesign'));
  const page = owner.page;
  const name = `Spring sale ${Date.now().toString(36)}`;
  const id = await namedDesign(page, name);
  expect(await ownPhotos(page)).toBe(0);

  // The Inbox page: no design open, so the file has Save and Add to a design, not Use in design.
  await openTeamChat(page);
  await sendFile(page, 'The logo for the spring designs.', await picture(page, '#e4572e', 'logo.png'));
  const message = page.locator('[data-conversation] [data-message-id]').last();
  await expect(message.locator('[data-attachment-save]')).toBeVisible();
  await expect(message.locator('[data-attachment-use]')).toHaveCount(0);
  await message.getByRole('button', { name: 'Add to a design: logo.png' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add to a design' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-add-to-design-new]')).toHaveText('+ New image design');
  const pick = dialog.locator(`[data-add-to-design-pick="${id}"]`);
  await expect(pick).toContainText(name, { timeout: 20_000 });
  await shot(page, 'computer-add-to-design');

  // Escape closes it and gives focus back.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(message.getByRole('button', { name: 'Add to a design: logo.png' })).toBeFocused();
  await message.getByRole('button', { name: 'Add to a design: logo.png' }).click();
  await dialog.locator(`[data-add-to-design-pick="${id}"]`).click();

  // The studio opens on that design and adds the picture, in place of a sample photo, as one step.
  await page.waitForURL((url) => url.pathname === '/studio');
  expect(page.url()).not.toContain('attachment');
  await expect(page.getByText('Added to your design.')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(1);
  await expect(page.locator('[data-project-title]')).toHaveText(name);
  expect(await page.evaluate(() => sessionStorage.getItem('ms.addToDesign'))).toBeNull();
  await shot(page, 'computer-added-in-studio');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(1);
  // Opened again, nothing more is added: the note was used once.
  await page.reload();
  await page.waitForSelector('canvas');
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(1);

  // A sound: only video designs are offered (this one is an image), and New design starts a video.
  await openTeamChat(page);
  await sendFile(page, 'A jingle for the advert.', tone('jingle.wav'));
  const soundMessage = page.locator('[data-conversation] [data-message-id]').last();
  await soundMessage.getByRole('button', { name: 'Add to a design: jingle.wav' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('only those are listed');
  await expect(dialog.locator('[data-add-to-design-list]')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
  await expect(dialog.locator(`[data-add-to-design-pick="${id}"]`)).toHaveCount(0);
  await dialog.locator('[data-add-to-design-new]').click();
  await page.waitForURL((url) => url.pathname === '/studio');
  await expect(page.getByText('Added to your design.')).toBeVisible({ timeout: 30_000 });
  // On the timeline as your own sound, named for the file.
  await expect(page.locator('[data-audio-clip][title*="jingle"]')).toHaveCount(1, { timeout: 10_000 });

  await owner.context.close();
});

test('on a phone, Add to a design is a sheet with buttons big enough to press', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await person(browser, uniqueEmail('addphone'), true);
  const page = owner.page;
  const name = `Phone poster ${Date.now().toString(36)}`;
  // Named where the title can be pressed, then back to the phone's size.
  await page.setViewportSize({ width: 1280, height: 800 });
  await namedDesign(page, name);
  await page.setViewportSize({ width: 390, height: 844 });
  await openTeamChat(page);
  await sendFile(page, 'For the poster.', await picture(page, '#2e86ab', 'poster.png'));
  const message = page.locator('[data-conversation] [data-message-id]').last();
  const add = message.getByRole('button', { name: 'Add to a design: poster.png' });
  await expect(add).toBeVisible({ timeout: 15_000 });
  expect((await add.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add to a design' });
  await expect(dialog).toContainText(name, { timeout: 20_000 });
  for (const button of await dialog.getByRole('button').all()) {
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await shot(page, 'phone-add-to-design');
  await owner.context.close();
});
