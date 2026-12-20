import { expect, test, type Locator, type Page } from '@playwright/test';
import { FAKE_DESIGN_ID, FAKE_DESIGN_OPEN, fakeTeamDesigns } from '../support/fakeTeamDesigns';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { SCHEMA_VERSION } from '../../src/document/types';

/**
 * D-203: a team design this person cannot change shows its editing controls
 * as unavailable, rather than letting changes that never save be made. As a
 * viewer: the inspector is inert under a line that says why, the row of
 * actions and the frame shape are inert, picking a design leaves the project
 * as it was, and Play, Comments and Make a copy work; the copy is theirs to
 * change. As an editor nothing is turned off. The API is the stand-in in
 * tests/support/fakeTeamDesigns.ts.
 */

const DESKTOP = { width: 1366, height: 768 };
const PHONE = { width: 390, height: 844 };
const IMAGE = '/?template=pop-float&aspect=1:1&frozen=3000';

type Handle = { __motionStudio: { editor: { getState: () => { project: Record<string, unknown> & { id: string; scenes: { templateId: string }[] } } } } };

test.skip(process.env['PW_PROD'] === '1', 'Reads the dev-only editor handle, which the production build rightly omits.');
test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

function project(page: Page): Promise<{ id: string; templateId: string }> {
  return page.evaluate(() => {
    const p = (globalThis as unknown as Handle).__motionStudio.editor.getState().project;
    return { id: p.id, templateId: p.scenes[0]?.templateId ?? '' };
  });
}

/** The studio plays a design once as it opens: once that has stopped, Play plays it again, and pauses. */
async function playsAndPauses(play: Locator): Promise<void> {
  await expect(play).toHaveAccessibleName(/^(Play|Replay)$/, { timeout: 30_000 });
  await play.click();
  await expect(play).toHaveAccessibleName('Pause');
  await play.click();
  await expect(play).toHaveAccessibleName(/^(Play|Replay)$/);
}

/** Opens Grace's shared design, which is the image the page first opened, served as hers. */
async function openShared(page: Page, role: 'viewer' | 'editor'): Promise<void> {
  const fake = await fakeTeamDesigns(page, { role });
  await page.goto(IMAGE);
  await page.waitForSelector('canvas');
  fake.serve(await page.evaluate(() => (globalThis as unknown as Handle).__motionStudio.editor.getState().project), SCHEMA_VERSION);
  await page.goto(FAKE_DESIGN_OPEN);
  await page.waitForSelector('canvas');
  await expect.poll(async () => (await project(page)).id).toBe(FAKE_DESIGN_ID);
}

test('a viewer on a computer: editing is unavailable, Play, Comments and Make a copy work', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openShared(page, 'viewer');
  await expect(page.locator('[data-team-banner="view-only"]')).toContainText('View only. You can comment; make a copy to change it.');

  // The inspector: dimmed, inert, and says why.
  await expect(page.locator('[data-inspector-view-only] [data-view-only-note]')).toHaveText('View only. Make a copy to change this design.');
  await expect(page.locator('[data-inspector-inert]')).toHaveAttribute('inert', '');
  // The row of actions under the picture, and the mode, frame shape and history at the top.
  const actions = page.locator('[data-edit-actions]');
  await expect(actions).toHaveCount(2);
  for (const area of await actions.all()) await expect(area).toHaveAttribute('inert', '');
  // Image and Video too, but never Home beside them (D-217).
  await expect(page.getByRole('group', { name: 'Mode', exact: true })).toHaveAttribute('inert', '');
  await expect(page.locator('[data-studio-home]')).not.toHaveAttribute('inert', /.*/);
  await expect(page.locator('[data-place-switch]')).not.toHaveAttribute('inert', /.*/);

  // Picking a design leaves the project as it was, and says to make a copy.
  const before = await project(page);
  const other = page.locator(`[data-design-card]:not([data-design-card="${before.templateId}"])`).first();
  await other.click();
  await expect(page.locator('[data-toast]')).toContainText('View only. Make a copy to change this design.');
  await expect(page.locator('[data-library-header] [data-view-only-note]')).toBeVisible();
  expect(await project(page)).toEqual(before);

  // Keys that change the design do nothing.
  await page.locator('canvas').first().click({ position: { x: 5, y: 5 }, force: true });
  await page.keyboard.press('ControlOrMeta+d');
  await page.keyboard.press('Delete');
  expect(await project(page)).toEqual(before);

  // Play still plays.
  const play = page.locator('[data-play-button]').first();
  await playsAndPauses(play);

  // Comments still opens (put away first if a thread opened it already).
  const comments = page.locator('[data-comments-panel]');
  if (await comments.isVisible()) { await page.locator('[data-comments-button]').click(); await expect(comments).toHaveCount(0); }
  await page.locator('[data-comments-button]').click();
  await expect(comments).toBeVisible();
  await page.locator('[data-comments-button]').click();
  await expect(comments).toHaveCount(0);

  // Make a copy: the copy is this person's own, and editable.
  await page.locator('[data-team-make-copy]').click();
  await expect.poll(async () => (await project(page)).id).not.toBe(FAKE_DESIGN_ID);
  await expect(page.locator('[data-team-banner]')).toHaveCount(0);
  await expect(page.locator('[data-inspector-inert]')).toHaveCount(0);
  for (const area of await page.locator('[data-edit-actions]').all()) await expect(area).not.toHaveAttribute('inert', /.*/);
});

test('an editor on a computer: nothing is turned off', async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openShared(page, 'editor');
  await expect(page.locator('[data-team-banner]')).toHaveCount(0);
  await expect(page.locator('[data-inspector-inert]')).toHaveCount(0);
  await expect(page.locator('[data-view-only-note]')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible();
  await expect(page.locator('[data-edit-actions]')).toHaveCount(2);
  for (const area of await page.locator('[data-edit-actions]').all()) await expect(area).not.toHaveAttribute('inert', /.*/);
  await expect(page.getByRole('group', { name: 'Mode', exact: true })).not.toHaveAttribute('inert', /.*/);
});

test('a viewer on a phone: the tools are inert, Play, Comments and the menu work', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openShared(page, 'viewer');
  await expect(page.locator('[data-team-banner="view-only"]')).toBeVisible();
  await expect(page.locator('[data-phone-toolbar="main"]')).toHaveAttribute('inert', '');
  await expect(page.locator('[data-phone-aspect]')).toHaveAttribute('inert', '');
  await expect(page.locator('[data-phone-elements]')).toHaveAttribute('inert', '');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  // Opened with an open thread, Comments may already be showing: put it away first.
  const comments = page.getByRole('dialog', { name: 'Comments' });
  if (await comments.isVisible()) { await page.keyboard.press('Escape'); await expect(comments).toHaveCount(0); }

  await playsAndPauses(page.locator('[data-phone-transport] [data-play-button]'));

  await page.locator('[data-comments-button]').click();
  await expect(comments).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(comments).toHaveCount(0);

  // The menu opens, its mode inert; the banner's Make a copy makes one this person can change.
  await page.locator('[data-phone-menu]').click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('group', { name: 'Mode' })).toHaveAttribute('inert', '');
  await menu.getByRole('button', { name: 'Close' }).first().click();
  await expect(menu).toHaveCount(0);
  await page.locator('[data-team-make-copy]').click();
  await expect.poll(async () => (await project(page)).id).not.toBe(FAKE_DESIGN_ID);
  await expect(page.locator('[data-phone-toolbar="main"]')).not.toHaveAttribute('inert', /.*/);
});
