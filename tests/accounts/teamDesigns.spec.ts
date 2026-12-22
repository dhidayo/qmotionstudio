import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { ORIGIN, asNewVisitor, openAccountMenu, openStudio, sessionOf, signInByApi, uniqueEmail } from './helpers';

/**
 * Team designs and comments (D-202), against the real Worker, Better Auth and
 * D1: the owner shares a design, an editor opens it, changes it and it is
 * saved to the owner's account with the editor's name on the version; a viewer
 * opens it read-only and leaves a comment mentioning the owner; the owner sees
 * the mention and its link takes them to the pinned moment.
 *
 * The Team plan comes from the dev build's stand-in (`/api/dev/team-plan`), as
 * in team.spec.ts. Every address is an example.test one.
 */

test.describe.configure({ mode: 'serial' });

const DESIGN = '/studio?template=pop-float&aspect=1:1&frozen=1500';
const SHOTS = process.env['TEAM_SHOTS'];

type Mail = { id: string; at: number; recipient: string; subject: string; text: string };

async function mailTo(request: APIRequestContext, to: string, subject: string): Promise<Mail> {
  const find = async (): Promise<Mail | undefined> => {
    const response = await request.get(`/api/dev/mailbox?to=${encodeURIComponent(to)}`);
    const { messages } = await response.json() as { messages: Mail[] };
    return messages.find((m) => m.subject.includes(subject));
  };
  await expect.poll(async () => (await find())?.subject ?? '', { timeout: 10_000 }).toContain(subject);
  const found = await find();
  if (found === undefined) throw new Error(`No email to ${to} about ${subject}`);
  return found;
}

async function person(browser: Browser, email: string): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({
    baseURL: ORIGIN,
    storageState: seededState(SIGNED_OUT_STORAGE, ORIGIN),
    serviceWorkers: 'block',
    viewport: { width: 1280, height: 800 },
  });
  await asNewVisitor(context);
  const page = await context.newPage();
  await page.goto('/');
  await signInByApi(page, email);
  return { page, context };
}

/** The owner invites `email` as `role`, and they accept by the email's link. */
async function join(owner: Page, member: Page, email: string, role: 'editor' | 'viewer'): Promise<void> {
  await owner.goto('/team/invitations');
  await owner.locator('[data-invite-email]').fill(email);
  await owner.locator('[data-invite-role]').selectOption(role);
  await owner.locator('[data-send-invite]').click();
  await expect(owner.locator('[data-team-status]')).toContainText(`Invitation sent to ${email}`);
  const mail = await mailTo(owner.request, email, 'You are invited to a team');
  const link = /\/team\?invite=[A-Za-z0-9_-]+/.exec(mail.text)?.[0];
  if (link === undefined) throw new Error('No invitation link');
  await member.goto(link);
  await member.locator('[data-accept-invite]').click();
  await expect(member.locator('[data-invite-accepted]')).toBeVisible();
}

/** Opens a team design with Find a design (D-222): its name typed, then Enter on the shared one. */
async function openTeamDesign(page: Page, name: string, sharedBy: string): Promise<void> {
  await page.locator('[data-app-menu]').click();
  await page.getByRole('menuitem', { name: /^Find a design/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Find a design' });
  await dialog.getByRole('combobox').fill(name);
  const row = dialog.locator(`[data-switcher-kind="shared"][data-switcher-option="${name}"]`);
  await expect(row).toBeVisible({ timeout: 20_000 });
  await expect(row).toContainText(`Shared by ${sharedBy}`);
  await row.click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator('[data-project-title]')).toHaveText(name);
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Where the playhead is, in ms: the scrub slider says (a range input in Image mode, the timeline's lane in Video mode). */
async function playheadMs(page: Page): Promise<number> {
  return page.getByRole('slider', { name: 'Scrub' }).first().evaluate((el) => Number(el instanceof HTMLInputElement ? el.value : el.getAttribute('aria-valuenow')));
}

test('the owner shares a design; an editor changes it, a viewer comments, and the owner follows the mention', async ({ browser }) => {
  test.setTimeout(300_000);
  const ownerEmail = uniqueEmail('designowner');
  const editorEmail = uniqueEmail('designeditor');
  const viewerEmail = uniqueEmail('designviewer');
  const name = `Spring sale ${Date.now().toString(36)}`;

  const boss = await person(browser, ownerEmail);
  const plan = await boss.page.request.post('/api/dev/team-plan?seats=5', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);
  const editor = await person(browser, editorEmail);
  const viewer = await person(browser, viewerEmail);
  await join(boss.page, editor.page, editorEmail, 'editor');
  await join(boss.page, viewer.page, viewerEmail, 'viewer');
  const ownerId = (await sessionOf(boss.page.request))?.user.id ?? '';
  const editorId = (await sessionOf(editor.page.request))?.user.id ?? '';

  // The owner names a design and shares it.
  await openStudio(boss.page, DESIGN);
  await boss.page.locator('[data-project-title]').click();
  await boss.page.getByRole('textbox', { name: 'Rename design' }).fill(name);
  await boss.page.keyboard.press('Enter');
  let projectId = '';
  await expect.poll(async () => {
    const listed = await (await boss.page.request.get('/api/cloud/projects')).json() as { projects: { id: string; name: string }[] };
    projectId = listed.projects.find((p) => p.name === name)?.id ?? '';
    return projectId;
  }, { timeout: 40_000 }).not.toBe('');
  // Share, in the top bar (D-205): Shared, then Comments beside it; Manage designs says so too.
  const share = boss.page.locator('header [data-share-button]');
  await expect(share).toHaveAttribute('data-share-button', 'share', { timeout: 20_000 });
  await share.click();
  await expect(share).toHaveAttribute('data-share-button', 'shared', { timeout: 30_000 });
  await expect(boss.page.locator('header [data-comments-button]')).toBeVisible();
  await boss.page.locator('[data-app-menu]').click();
  await boss.page.getByRole('menuitem', { name: /^Find a design/ }).click();
  await boss.page.getByRole('dialog', { name: 'Find a design' }).getByRole('option', { name: /^Manage designs/ }).click();
  const projects = boss.page.getByRole('dialog', { name: 'Manage designs' });
  await expect(projects.locator(`[data-project="${projectId}"] [data-shared-with-team]`)).toBeVisible({ timeout: 20_000 });
  await projects.getByRole('button', { name: 'Close Manage designs' }).click();

  // The editor opens it with Find a design, changes it, and it is saved to the owner's account under the editor's name.
  await openStudio(editor.page, DESIGN);
  await openTeamDesign(editor.page, name, ownerEmail);
  await expect(editor.page.locator('[data-team-banner]')).toHaveCount(0);
  // An editor's studio is untouched (D-203).
  await expect(editor.page.locator('[data-inspector-inert]')).toHaveCount(0);
  await editor.page.locator('[data-project-title]').click();
  await editor.page.getByRole('textbox', { name: 'Rename design' }).fill(`${name} v2`);
  await editor.page.keyboard.press('Enter');
  const teamPath = `/api/cloud/team/${ownerId}/${projectId}`;
  await expect.poll(async () => {
    const answer = await (await editor.page.request.get(`${teamPath}/versions`)).json() as { versions: { savedBy?: string }[] };
    return answer.versions[0]?.savedBy ?? '';
  }, { timeout: 40_000 }).toBe(editorId);
  await expect.poll(async () => {
    const listed = await (await boss.page.request.get('/api/cloud/projects')).json() as { projects: { id: string; name: string }[] };
    return listed.projects.find((p) => p.id === projectId)?.name ?? '';
  }, { timeout: 20_000 }).toBe(`${name} v2`);

  // The viewer, a member, opens it from the team console's Team designs (D-205), read only: the banner says so,
  // and the server refuses a save.
  // The console links to the one list of team designs, the library's Shared with team (D-219).
  await viewer.page.goto('/team/designs');
  await viewer.page.locator('[data-team-designs-link]').click();
  await expect(viewer.page).toHaveURL(/\/designs\?view=shared$/);
  const listed = viewer.page.locator(`[data-library-name="${name} v2"]`);
  await expect(listed).toBeVisible({ timeout: 20_000 });
  await expect(listed).toContainText('View and comment');
  await listed.getByRole('link', { name: `${name} v2`, exact: true }).click();
  await expect(viewer.page.locator('[data-project-title]')).toHaveText(`${name} v2`, { timeout: 30_000 });
  const banner = viewer.page.locator('[data-team-banner="view-only"]');
  await expect(banner).toContainText('View only. You can comment; make a copy to change it.');
  await expect(banner.locator('[data-team-make-copy]')).toBeVisible();
  // The editing controls are dimmed and inert for a viewer (D-203).
  await expect(viewer.page.locator('[data-inspector-inert]')).toHaveAttribute('inert', '');
  const current = await (await viewer.page.request.get(teamPath)).json() as { version: number };
  const refused = await viewer.page.request.put(teamPath, {
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json' },
    data: { baseVersion: current.version, schemaVersion: 1, project: { id: projectId, name: 'Changed by a viewer' }, media: [] },
  });
  expect(refused.status()).toBe(403);
  expect((await refused.json() as { code: string }).code).toBe('VIEW_ONLY');
  await shot(viewer.page, 'viewer-banner');

  // Opened from a link, the design plays once as it opens: wait until it has stopped, so the pin is where the test put it.
  await expect.poll(async () => {
    const before = await playheadMs(viewer.page);
    await viewer.page.waitForTimeout(400);
    return (await playheadMs(viewer.page)) === before;
  }, { timeout: 30_000 }).toBe(true);

  // The viewer moves the playhead, opens Comments and mentions the owner.
  const scrub = viewer.page.getByRole('slider', { name: 'Scrub' }).first();
  await scrub.focus();
  await scrub.press('PageUp');
  await scrub.press('PageUp');
  // Opened from a link, the design's comments are already open; otherwise Comments opens them.
  const panel = viewer.page.locator('[data-comments-panel]');
  if (!await panel.isVisible()) await viewer.page.locator('[data-comments-button]').click();
  await expect(panel).toBeVisible();
  const input = panel.locator('[data-comment-input]');
  await input.click();
  const pinnedMs = await playheadMs(viewer.page);
  expect(pinnedMs).toBeGreaterThan(0);
  await input.pressSequentially('Can the price land a beat later? @designowner');
  const picker = panel.locator('[data-mention-picker]');
  await expect(picker).toBeVisible();
  await picker.locator(`[data-mention-option="${ownerEmail}"]`).dispatchEvent('pointerdown');
  await panel.locator('[data-post-comment]').click();
  const card = panel.locator('[data-comment-id]').first();
  await expect(card.locator('[data-mention]')).toHaveText(new RegExp(`@${ownerEmail.split('@')[0] ?? ''}`));
  await expect(panel.locator('[data-comment-pin]').first()).toContainText('Scene 1');
  await expect(panel.locator('[data-open-threads]')).toHaveText('1 open thread');
  await expect(viewer.page.locator('[data-comments-count]')).toHaveText('1');

  // The owner is emailed once, with a link to the studio at the comment.
  const mail = await mailTo(boss.page.request, ownerEmail, 'mentioned you on');
  expect(mail.text).toContain('Can the price land a beat later?');
  expect(mail.text).toContain(`/studio?design=${ownerId}.${projectId}&comment=`);

  // The owner: the account menu's Inbox shows something unread (D-206); its
  // Mentions and comments has the mention, and its link opens the design at the pinned moment.
  await openStudio(boss.page, '/studio');
  const menu = await openAccountMenu(boss.page);
  await expect(menu.locator('[data-account-place="inbox"] [data-inbox-unread]')).toBeVisible({ timeout: 20_000 });
  await menu.locator('[data-account-place="inbox"]').click();
  // The Inbox opens in a window over the studio (D-218); its link still leaves for the design.
  await expect(boss.page.locator('[data-inbox-window]')).toBeVisible({ timeout: 30_000 });
  await boss.page.locator('[data-inbox-mentions-link]').click();
  const link = boss.page.locator('[data-inbox-mentions] [data-mention-link]').first();
  await expect(link).toContainText(`${name} v2`);
  await link.click();
  // The owner's own design: the address names it, so a reload opens it again (D-214).
  await expect(boss.page).toHaveURL(new RegExp(`/studio\\?project=${projectId}$`), { timeout: 30_000 });
  await expect(boss.page.locator('[data-project-title]')).toHaveText(`${name} v2`, { timeout: 30_000 });
  const ownerPanel = boss.page.locator('[data-comments-panel]');
  await expect(ownerPanel).toBeVisible({ timeout: 20_000 });
  await expect(ownerPanel.locator('[data-comment-body]').first()).toContainText('Can the price land a beat later?');
  await expect.poll(() => playheadMs(boss.page), { timeout: 10_000 }).toBe(pinnedMs);
  // Reading it marked it read.
  await expect.poll(async () => {
    const answer = await (await boss.page.request.get('/api/cloud/mentions')).json() as { unread: number };
    return answer.unread;
  }, { timeout: 10_000 }).toBe(0);
  await shot(boss.page, 'owner-jumped');

  await Promise.all([boss.context.close(), editor.context.close(), viewer.context.close()]);
});
