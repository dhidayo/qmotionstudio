import { resolve } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { ORIGIN, asNewVisitor, openAccountMenu, openStudio, signInByApi, uniqueEmail } from './helpers';

/**
 * "Use in design" (D-237), against the real Worker, Better Auth and D1: a
 * picture sent in the team chat and one on a comment each go straight into
 * the design open in the studio, in place of a sample photo, as + Photos
 * would put them. The Inbox page, with no design open, has Save only.
 *
 * The Team plan comes from the dev build's stand-in (`/api/dev/team-plan`).
 * Every address is an example.test one. USE_SHOTS=<folder> saves the
 * pictures for the owner, at twice the pixels.
 */

test.describe.configure({ mode: 'serial' });

const DESIGN = '/studio?template=pop-float&aspect=1:1&frozen=1500';
const SHOTS = process.env['USE_SHOTS'];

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

/** Sends a message with a picture in the open conversation, and waits for it. */
async function sendPicture(page: Page, text: string, colour: string, name: string): Promise<void> {
  const pane = page.locator('[data-conversation]');
  await pane.locator('[data-attach-input]').setInputFiles(await picture(page, colour, name));
  await expect(pane.locator('[data-attach-draft="ready"]')).toHaveCount(1, { timeout: 20_000 });
  await pane.locator('[data-message-input]').fill(text);
  await pane.locator('[data-send-message]').click();
  const last = pane.locator('[data-message-id]').last();
  await expect(last).toContainText(text, { timeout: 15_000 });
  await expect(last.locator('[data-attachment]')).toHaveCount(1);
}

/** How many of the design's photo spots hold a photo of the person's own. */
async function ownPhotos(page: Page): Promise<number> {
  await page.getByRole('tab', { name: 'Photos' }).click();
  return page.locator('[data-design-photos] [data-media-id^="upload:"]').count();
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('a picture in the team chat and one on a comment go into the open design; the Inbox page has Save only', async ({ browser }) => {
  test.setTimeout(300_000);
  const email = uniqueEmail('useindesign');
  const name = `Logo launch ${Date.now().toString(36)}`;
  const owner = await person(browser, email);
  const page = owner.page;

  // The Inbox page: the team chat, a picture sent. No design is open here, so the file has Save only.
  await page.goto('/inbox');
  await expect(page.locator('[data-conversation-link][data-conversation-kind="team"]')).toHaveAttribute('aria-current', 'page', { timeout: 20_000 });
  await sendPicture(page, 'Our new logo, for the spring designs.', '#e4572e', 'logo.png');
  const onPage = page.locator('[data-conversation] [data-message-id]').last();
  await expect(onPage.locator('[data-attachment-save]')).toBeVisible();
  await expect(onPage.locator('[data-attachment-use]')).toHaveCount(0);

  // The studio, a design open, and the Inbox in its window: the picture can be used in the design.
  await openStudio(page, DESIGN);
  await page.locator('[data-project-title]').click();
  await page.getByRole('textbox', { name: 'Rename design' }).fill(name);
  await page.keyboard.press('Enter');
  expect(await ownPhotos(page)).toBe(0);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-account-place="inbox"]').click();
  const inbox = page.locator('[data-inbox-window]');
  await expect(inbox).toBeVisible({ timeout: 30_000 });
  const message = inbox.locator('[data-message-id]').last();
  await expect(message).toContainText('Our new logo', { timeout: 20_000 });
  const use = message.getByRole('button', { name: 'Use in design: logo.png' });
  await expect(use).toBeVisible();
  await shot(page, 'computer-inbox-window');
  await use.click();
  await expect(message.locator('[data-attachment-use-status="added"]')).toHaveText('Added to your design.', { timeout: 20_000 });
  await shot(page, 'computer-inbox-window-added');
  await inbox.locator('[data-inbox-window-close]').click();
  await expect(inbox).toHaveCount(0);
  // In place of a sample photo, as + Photos puts it, and one step to undo.
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(1);
  await shot(page, 'computer-design-with-picture');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(0);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(1);

  // Shared with the team, the design has comments; a picture on a comment can be used the same way.
  let saved = false;
  await expect.poll(async () => {
    const listed = await (await page.request.get('/api/cloud/projects')).json() as { projects: { name: string }[] };
    saved = listed.projects.some((p) => p.name === name);
    return saved;
  }, { timeout: 40_000 }).toBe(true);
  const share = page.locator('header [data-share-button]');
  await expect(share).toHaveAttribute('data-share-button', 'share', { timeout: 20_000 });
  await share.click();
  await expect(share).toHaveAttribute('data-share-button', 'shared', { timeout: 30_000 });
  const panel = page.locator('[data-comments-panel]');
  if (!await panel.isVisible()) await page.locator('[data-comments-button]').click();
  await expect(panel).toBeVisible();
  await panel.locator('[data-attach-input]').setInputFiles(await picture(page, '#2e86ab', 'shop-front.png'));
  await expect(panel.locator('[data-attach-draft="ready"]')).toHaveCount(1, { timeout: 20_000 });
  await panel.locator('[data-comment-input]').fill('Try this shop front in the second spot.');
  await panel.locator('[data-post-comment]').click();
  const card = panel.locator('[data-comment-id]').first();
  await expect(card).toContainText('Try this shop front', { timeout: 15_000 });
  // Shown at once while it sends (D-235); the server's copy then takes its place.
  await expect(panel.locator('[data-comment-pending]')).toHaveCount(0, { timeout: 15_000 });
  const fromComment = card.getByRole('button', { name: 'Use in design: shop-front.png' });
  await expect(fromComment).toBeVisible();
  await shot(page, 'computer-comments');
  await fromComment.click();
  await expect(card.locator('[data-attachment-use-status="added"]')).toHaveText('Added to your design.', { timeout: 20_000 });
  await shot(page, 'computer-comments-added');
  // The panel sits over the Photos tab: closed, the design shows both pictures in its spots.
  await panel.getByRole('button', { name: 'Close comments' }).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(() => ownPhotos(page), { timeout: 10_000 }).toBe(2);

  await owner.context.close();
});

test('on a phone, Use in design in the Inbox window is a full-size target', async ({ browser }) => {
  test.setTimeout(240_000);
  const email = uniqueEmail('useindesignphone');
  const owner = await person(browser, email, true);
  const page = owner.page;

  await page.goto('/inbox');
  await expect(page.locator('[data-conversation-link][data-conversation-kind="team"]')).toHaveCount(1, { timeout: 20_000 });
  await page.locator('[data-conversation-link][data-conversation-kind="team"]').click();
  await sendPicture(page, 'The new menu board.', '#3b8d5a', 'menu-board.png');

  await openStudio(page, DESIGN);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-account-place="inbox"]').click();
  const inbox = page.locator('[data-inbox-window]');
  await expect(inbox).toBeVisible({ timeout: 30_000 });
  // A phone shows the list first, like a messenger: the team chat opens with a tap.
  await inbox.locator('[data-conversation-link][data-conversation-kind="team"]').click();
  const message = inbox.locator('[data-message-id]').last();
  await expect(message).toContainText('The new menu board.', { timeout: 20_000 });
  const use = message.getByRole('button', { name: 'Use in design: menu-board.png' });
  await expect(use).toBeVisible();
  const box = await use.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await shot(page, 'phone-inbox-window');
  await use.click();
  await expect(message.locator('[data-attachment-use-status="added"]')).toHaveText('Added to your design.', { timeout: 20_000 });
  await shot(page, 'phone-inbox-window-added');
  await inbox.locator('[data-inbox-window-close]').click();
  await expect(inbox).toHaveCount(0);
  await shot(page, 'phone-design-with-picture');

  // Shared from the menu (below 440 pixels Share is there), the design's comments take a picture too.
  await expect.poll(async () => {
    const listed = await (await page.request.get('/api/cloud/projects')).json() as { projects: unknown[] };
    return listed.projects.length;
  }, { timeout: 40_000 }).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Menu' });
  await sheet.getByRole('button', { name: /^Share with your team/ }).click();
  await expect(sheet.getByRole('button', { name: /^Shared with your team/ })).toBeVisible({ timeout: 30_000 });
  await sheet.getByRole('button', { name: 'Close menu' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('[data-comments-button]')).toBeVisible();
  // On a phone the comments open as a sheet over the design.
  await page.locator('[data-comments-button]').click();
  const panel = page.getByRole('dialog', { name: 'Comments' });
  await expect(panel.getByRole('radio', { name: 'Team' })).toBeChecked({ timeout: 30_000 });
  await panel.locator('[data-attach-input]').setInputFiles(await picture(page, '#7b4fd6', 'window-sticker.png'));
  await expect(panel.locator('[data-attach-draft="ready"]')).toHaveCount(1, { timeout: 20_000 });
  await panel.locator('[data-comment-input]').fill('The window sticker, for the second photo.');
  await panel.locator('[data-post-comment]').click();
  const card = panel.locator('[data-comment-id]').first();
  await expect(card).toContainText('The window sticker', { timeout: 15_000 });
  await expect(panel.locator('[data-comment-pending]')).toHaveCount(0, { timeout: 15_000 });
  const fromComment = card.getByRole('button', { name: 'Use in design: window-sticker.png' });
  await fromComment.scrollIntoViewIfNeeded();
  expect((await fromComment.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await fromComment.click();
  await expect(card.locator('[data-attachment-use-status="added"]')).toHaveText('Added to your design.', { timeout: 20_000 });
  await shot(page, 'phone-comments-added');

  await owner.context.close();
});

test('in a video, a clip goes in as + Video clip would and a sound as your own sound; a picture design offers neither', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await person(browser, uniqueEmail('useindesignvideo'));
  const page = owner.page;
  const clip = resolve(process.cwd(), 'tests/fixtures/colour-bands.webm');
  const sound = resolve(process.cwd(), 'tests/fixtures/beat-bands.wav');

  await page.goto('/inbox');
  await expect(page.locator('[data-conversation-link][data-conversation-kind="team"]')).toHaveAttribute('aria-current', 'page', { timeout: 20_000 });
  const pane = page.locator('[data-conversation]');
  await pane.locator('[data-attach-input]').setInputFiles([clip, sound]);
  await expect(pane.locator('[data-attach-draft="ready"]')).toHaveCount(2, { timeout: 30_000 });
  await pane.locator('[data-message-input]').fill('The shop clip and our jingle.');
  await pane.locator('[data-send-message]').click();
  await expect(pane.locator('[data-message-id]').last().locator('[data-attachment]')).toHaveCount(2, { timeout: 20_000 });

  // A picture design takes neither a clip nor a sound: Save only.
  await openStudio(page, DESIGN);
  let menu = await openAccountMenu(page);
  await menu.locator('[data-account-place="inbox"]').click();
  let inbox = page.locator('[data-inbox-window]');
  let message = inbox.locator('[data-message-id]').last();
  await expect(message).toContainText('The shop clip and our jingle.', { timeout: 30_000 });
  await expect(message.locator('[data-attachment-save]')).toHaveCount(2);
  await expect(message.locator('[data-attachment-use]')).toHaveCount(0);
  await inbox.locator('[data-inbox-window-close]').click();

  // A video takes both.
  await openStudio(page, '/studio?template=quick-pitch&aspect=9:16&frozen=2000');
  const sounds = await page.locator('[data-audio-clip]').count();
  menu = await openAccountMenu(page);
  await menu.locator('[data-account-place="inbox"]').click();
  inbox = page.locator('[data-inbox-window]');
  message = inbox.locator('[data-message-id]').last();
  await expect(message).toContainText('The shop clip and our jingle.', { timeout: 30_000 });
  const files = message.locator('[data-attachment]');
  await files.nth(0).getByRole('button', { name: 'Use in design: colour-bands.webm' }).click();
  await expect(files.nth(0).locator('[data-attachment-use-status="added"]')).toHaveText('Added to your design.', { timeout: 30_000 });
  await files.nth(1).getByRole('button', { name: 'Use in design: beat-bands.wav' }).click();
  await expect(files.nth(1).locator('[data-attachment-use-status="added"]')).toHaveText('Added to your design.', { timeout: 30_000 });
  await inbox.locator('[data-inbox-window-close]').click();
  await expect(inbox).toHaveCount(0);
  // The sound is a clip on the timeline, selected, as an uploaded track would be.
  await expect(page.locator('[data-audio-clip]')).toHaveCount(sounds + 1);
  await expect(page.getByLabel('Music inspector').or(page.getByLabel('Sound inspector'))).toBeVisible();

  await owner.context.close();
});
