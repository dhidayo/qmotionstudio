import { expect, test } from '@playwright/test';
import { fakeTeamDesigns } from '../support/fakeTeamDesigns';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';

/**
 * Private notes (D-210): Comments is on every design. On one that is not
 * shared, the panel says only this person can see its notes, on this device,
 * with Share; a note is written, kept across a reload, resolved and deleted;
 * typing @ says to share the design instead of listing people. On a shared
 * design, "Who can see this" offers Team (the default) or Only me.
 */

const DESKTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const IMAGE = '/studio?template=pop-float&aspect=1:1&frozen=3000';

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

test('signed out on a computer: write, keep, resolve and delete a private note', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(IMAGE);
  await page.waitForSelector('canvas');

  const button = page.locator('header [data-comments-button]');
  await expect(button).toHaveAttribute('data-comments-button', 'notes');
  await button.click();
  const panel = page.locator('[data-comments-panel]');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Private notes' })).toBeFocused();
  await expect(panel.locator('[data-notes-notice]')).toContainText('Only you can see these notes, on this device. Share this design with your team to tag members and work on it together.');
  await expect(panel.locator('[data-notes-share]')).toHaveText('Share');

  // @ says how to tag people, with no picker.
  const input = panel.locator('[data-comment-input]');
  await input.fill('');
  await input.pressSequentially('Ask @');
  await expect(panel.locator('[data-notes-share-hint]')).toContainText('Share this design with your team');
  await expect(panel.locator('[data-mention-picker]')).toHaveCount(0);

  await input.fill('Check the logo timing');
  await panel.locator('[data-post-comment]').click();
  await expect(panel.locator('[data-note-body]')).toHaveText(['Check the logo timing']);
  await expect(button.locator('[data-comments-count]')).toHaveText('1');

  // Kept on this device in a database of its own, keyed by the project, and never in the project itself.
  const kept = await page.evaluate(async () => {
    const read = async (name: string, store: string): Promise<unknown[]> => {
      // Not made yet: nothing is stored there. An untouched design is not saved (D-234), so this can happen;
      // opening it here would make an empty database the studio could not use.
      if (!(await indexedDB.databases()).some((d) => d.name === name)) return [];
      return readStore(name, store);
    };
    const readStore = (name: string, store: string): Promise<unknown[]> => new Promise((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => { reject(open.error ?? new Error('open')); };
      open.onsuccess = () => {
        const all = open.result.transaction(store).objectStore(store).getAll();
        all.onsuccess = () => { resolve(all.result); };
        all.onerror = () => { reject(all.error ?? new Error('read')); };
      };
    });
    const handle = globalThis as unknown as { __motionStudio: { editor: { getState: () => { project: { id: string } } } } };
    return {
      notes: JSON.stringify(await read('motion-studio-notes', 'notes')),
      projects: JSON.stringify(await read('motion-studio-projects', 'projects')),
      project: JSON.stringify(handle.__motionStudio.editor.getState().project),
    };
  });
  expect(kept.notes).toContain('Check the logo timing');
  expect(kept.projects).not.toContain('Check the logo timing');
  expect(kept.project).not.toContain('Check the logo timing');

  await panel.locator('[data-resolve-note]').click();
  await expect(panel.locator('[data-notes-empty]')).toHaveText('Every note is resolved.');
  await expect(button.locator('[data-comments-count]')).toHaveCount(0);
  await panel.locator('[data-show-resolved]').check();
  await panel.getByRole('button', { name: 'Delete your note' }).click();
  await panel.locator('[data-delete-note]').click();
  await expect(panel.locator('[data-note]')).toHaveCount(0);

  // Escape closes, and focus goes back to the button.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('on a phone: the notes open as a sheet', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto(IMAGE);
  await page.waitForSelector('canvas');
  await page.locator('header [data-comments-button]').click();
  const sheet = page.getByRole('dialog', { name: 'Private notes' });
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-notes-notice]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('on a shared design: Team by default; an Only me note stays on this device, marked Only you', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await fakeTeamDesigns(page, { role: 'editor' });
  // A new comment sent to the server, or the note's words in any request: an Only me note must make neither.
  // (Marking Grace's mention read, POST …/comments/read, is the team's and expected.)
  const sent: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    const posted = request.method() !== 'GET' && /\/comments(\/[^/]+)?$/.test(path) && !path.endsWith('/comments/read');
    if (posted || (request.postData() ?? '').includes('logo size')) sent.push(`${request.method()} ${path}`);
  });
  await page.goto(IMAGE);
  await page.waitForSelector('canvas');
  const share = page.locator('header [data-share-button]');
  await expect(share).toHaveAttribute('data-share-button', 'share', { timeout: 20_000 });
  await share.click();
  const button = page.locator('header [data-comments-button]');
  await expect(button).toHaveAttribute('data-comments-button', 'team', { timeout: 20_000 });
  await button.click();
  const panel = page.locator('[data-comments-panel]');
  await expect(panel.locator('[data-comment-id="o1"]')).toBeVisible({ timeout: 20_000 });

  // A comment's picture shows with Save; a team comment can carry files, a private note cannot (D-234).
  await expect(panel.locator('[data-comment-id="o1"] [data-attachment] img')).toHaveAttribute('alt', 'larger logo.webp');
  await expect(panel.locator('[data-comment-id="o1"] [data-attachment-save]')).toHaveAttribute('href', '/api/team/attachments/f-logo?download=1');
  await expect(panel.locator('[data-comment-composer] [data-attach-button]')).toHaveCount(1);
  if (process.env['INBOX_SHOTS'] !== undefined) await page.screenshot({ path: `${process.env['INBOX_SHOTS']}/comments-attachment.png` });

  const choice = panel.getByRole('group', { name: 'Who can see this' });
  await expect(choice.getByRole('radio', { name: 'Team' })).toBeChecked();
  await choice.getByText('Only me').click();
  await expect(panel.locator('[data-attach-button]')).toHaveCount(0);
  await expect(choice.getByRole('radio', { name: 'Only me' })).toBeChecked();

  const input = panel.locator('[data-comment-input]');
  await input.pressSequentially('Ask @');
  await expect(panel.locator('[data-notes-share-hint]')).toHaveText('Switch to Team to tag someone.');
  await expect(panel.locator('[data-mention-picker]')).toHaveCount(0);
  await input.fill('Check the logo size before Friday');
  await panel.locator('[data-post-comment]').click();

  const note = panel.locator('[data-note]');
  await expect(note.locator('[data-note-body]')).toHaveText('Check the logo size before Friday');
  await expect(note.locator('[data-only-you]')).toHaveText('Only you');
  await expect(panel.locator('[data-open-threads]')).toContainText('1 private note');
  // One open thread and one open note.
  await expect(button).toHaveAttribute('title', /2 open items/);
  expect(sent).toEqual([]);

  // Closed and opened again: Team once more.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await button.click();
  await expect(panel.getByRole('radio', { name: 'Team' })).toBeChecked();
  expect(sent).toEqual([]);
});
