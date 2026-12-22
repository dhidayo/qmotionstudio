import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { ORIGIN, asNewVisitor, sessionOf, signInByApi, uniqueEmail } from './helpers';

/**
 * Team messages (D-206), against the real Worker, Better Auth and D1: the
 * owner invites someone and they accept; the owner writes in the team chat;
 * the member sees the unread badge, reads it and replies; a direct message
 * each way, the first one emailed; and a design comment that mentions the
 * owner shows in the owner's Inbox under Mentions and comments.
 *
 * The Team plan comes from the dev build's stand-in (`/api/dev/team-plan`), as
 * in team.spec.ts. Every address is an example.test one.
 */

test.describe.configure({ mode: 'serial' });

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

/** Writes `text` in the open conversation and waits for it to show. */
async function write(page: Page, text: string): Promise<void> {
  const pane = page.locator('[data-conversation]');
  await pane.locator('[data-message-input]').fill(text);
  await pane.locator('[data-send-message]').click();
  await expect(pane.locator('[data-message-id]').last()).toContainText(text, { timeout: 15_000 });
  await expect(pane.locator('[data-message-input]')).toHaveValue('');
}

test('the team chat, a direct message each way, and a design mention in the Inbox', async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerEmail = uniqueEmail('chatowner');
  const memberEmail = uniqueEmail('chatmember');

  // The owner invites a member, who accepts by the email's link.
  const boss = await person(browser, ownerEmail);
  const plan = await boss.page.request.post('/api/dev/team-plan?seats=5', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);
  const member = await person(browser, memberEmail);
  await boss.page.goto('/team/invitations');
  await boss.page.locator('[data-invite-email]').fill(memberEmail);
  await boss.page.locator('[data-invite-role]').selectOption('editor');
  await boss.page.locator('[data-send-invite]').click();
  await expect(boss.page.locator('[data-team-status]')).toContainText(`Invitation sent to ${memberEmail}`);
  const invite = await mailTo(boss.page.request, memberEmail, 'You are invited to a team');
  const link = /\/team\?invite=[A-Za-z0-9_-]+/.exec(invite.text)?.[0];
  if (link === undefined) throw new Error('No invitation link');
  await member.page.goto(link);
  await member.page.locator('[data-accept-invite]').click();
  await expect(member.page.locator('[data-invite-accepted]')).toBeVisible();
  const ownerId = (await sessionOf(boss.page.request))?.user.id ?? '';

  // The team console links to the Inbox; the owner writes in the team chat.
  await boss.page.goto('/team');
  await boss.page.locator('[data-team-messages-link]').click();
  await expect(boss.page).toHaveURL(/\/inbox/);
  const teamLink = boss.page.locator('[data-conversation-link][data-conversation-kind="team"]');
  await expect(teamLink).toHaveAttribute('aria-current', 'page', { timeout: 20_000 });
  await write(boss.page, 'Morning, everyone. The spring designs are ready.');

  // The member sees one unread on Messages in the bar (D-208), reads the team chat and replies.
  await member.page.goto('/team');
  const inboxButton = member.page.locator('[data-inbox-button]');
  await expect(inboxButton.locator('[data-unread-badge]')).toHaveText('1', { timeout: 20_000 });
  await expect(inboxButton).toHaveAccessibleName('Messages, 1 unread');
  const button = member.page.getByRole('button', { name: /^Account/ });
  await button.click();
  const menu = member.page.getByRole('dialog', { name: /^Account/ });
  await expect(menu.locator('[data-account-place="inbox"] [data-inbox-unread]')).toHaveText('1');
  await menu.locator('[data-account-place="inbox"]').click();
  // In a window over the page (D-218).
  await expect(member.page.locator('[data-inbox-window]')).toBeVisible();
  const chat = member.page.locator('[data-conversation]');
  await expect(chat.locator('[data-conversation-title]')).toHaveText('Team chat', { timeout: 20_000 });
  await expect(chat.locator('[data-message-id]').last()).toContainText('The spring designs are ready.');
  await write(member.page, 'Thanks, I will look this afternoon.');
  // Reading it cleared the badge.
  await member.page.reload();
  await expect(member.page.locator('[data-unread-badge]')).toHaveCount(0, { timeout: 20_000 });

  // The owner sees the reply, then starts a direct message to the member.
  await boss.page.reload();
  await expect(boss.page.locator('[data-conversation] [data-message-id]').last()).toContainText('I will look this afternoon.', { timeout: 20_000 });
  await boss.page.locator('[data-new-message]').click();
  await boss.page.locator(`[data-new-message-to="${memberEmail}"]`).click();
  await expect(boss.page.locator('[data-conversation-link][data-conversation-kind="direct"]')).toHaveAttribute('aria-current', 'page', { timeout: 20_000 });
  await expect(boss.page.locator('[data-conversation] [data-conversation-title]')).toHaveText(memberEmail);
  await write(boss.page, 'Could you check the price on the second scene?');

  // The member is emailed about it once, with a link to the Inbox.
  const alert = await mailTo(boss.page.request, memberEmail, 'sent you a message');
  expect(alert.text).toContain('Could you check the price on the second scene?');
  expect(alert.text).toMatch(/\/inbox\?c=[A-Za-z0-9_-]+/);

  // The member opens the direct message from the list, and answers.
  await member.page.goto('/inbox');
  const direct = member.page.locator('[data-conversation-link][data-conversation-kind="direct"]');
  await expect(direct.locator('[data-unread-count]')).toHaveText('1', { timeout: 20_000 });
  await direct.click();
  await expect(member.page.locator('[data-conversation] [data-conversation-title]')).toHaveText(ownerEmail);
  await expect(member.page.locator('[data-conversation] [data-message-id]').last()).toContainText('price on the second scene');
  await write(member.page, 'Done. It now says £12.');

  await boss.page.reload();
  await expect(boss.page.locator('[data-conversation] [data-message-id]').last()).toContainText('It now says £12.', { timeout: 20_000 });

  // A design the owner shares, and a comment on it by the member that mentions the owner.
  const projectId = `chat${Date.now().toString(36)}`;
  const saved = await boss.page.request.put(`/api/cloud/projects/${projectId}`, {
    headers: { Origin: ORIGIN },
    data: { baseVersion: null, schemaVersion: 7, project: { id: projectId, name: 'Café menu board', scenes: [{ id: 's1' }] }, media: [] },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  const shared = await boss.page.request.post(`/api/cloud/projects/${projectId}/share`, { headers: { Origin: ORIGIN }, data: {} });
  expect(shared.status(), await shared.text()).toBe(200);
  const comment = await member.page.request.post(`/api/cloud/team/${ownerId}/${projectId}/comments`, {
    headers: { Origin: ORIGIN },
    data: { body: `<@${ownerId}> the headline wraps on a phone.`, sceneIndex: 0, timeMs: 0 },
  });
  expect(comment.ok(), await comment.text()).toBe(true);

  // The owner's Inbox lists it under Mentions and comments.
  await boss.page.goto('/inbox');
  await boss.page.locator('[data-inbox-mentions-link]').click();
  const item = boss.page.locator('[data-inbox-mentions] [data-inbox-item="comment-mention"]').first();
  await expect(item).toContainText('Café menu board', { timeout: 20_000 });
  await expect(item).toContainText('the headline wraps on a phone.');
  await expect(item).toHaveAttribute('href', new RegExp(`/studio\\?design=${ownerId}\\.${projectId}&comment=`));

  await Promise.all([boss.context.close(), member.context.close()]);
});

test('groups: the owner makes one, its member writes in it, and the owner reads it only after adding themselves (D-211)', async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerEmail = uniqueEmail('groupowner');
  const memberEmail = uniqueEmail('groupmember');
  const boss = await person(browser, ownerEmail);
  const plan = await boss.page.request.post('/api/dev/team-plan?seats=5', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);
  const member = await person(browser, memberEmail);
  const sent = await boss.page.request.post('/api/team/invites', { headers: { Origin: ORIGIN }, data: { email: memberEmail, role: 'viewer' } });
  expect(sent.status(), await sent.text()).toBe(201);
  const invite = await mailTo(boss.page.request, memberEmail, 'You are invited to a team');
  const token = /invite=([A-Za-z0-9_-]+)/.exec(invite.text)?.[1] ?? '';
  const accepted = await member.page.request.post('/api/team/accept', { headers: { Origin: ORIGIN }, data: { token } });
  expect(accepted.status(), await accepted.text()).toBe(200);

  // New group: a window with a name and the team's people; Escape closes it and gives focus back.
  await boss.page.goto('/inbox');
  const newGroup = boss.page.locator('[data-new-group]');
  await expect(newGroup).toBeVisible({ timeout: 20_000 });
  await newGroup.click();
  const dialog = boss.page.getByRole('dialog', { name: 'New group' });
  await expect(dialog).toBeVisible();
  await boss.page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(newGroup).toBeFocused();
  await newGroup.click();
  await dialog.getByLabel('Name').fill('Launch crew');
  // The maker is ticked to begin with; here the owner unticks themselves, to try the audited path later.
  await expect(dialog.locator(`[data-group-member="${ownerEmail}"]`)).toBeChecked();
  await dialog.locator(`[data-group-member="${ownerEmail}"]`).uncheck();
  await dialog.locator(`[data-group-member="${memberEmail}"]`).check();
  await dialog.locator('[data-save-group]').click();
  await expect(dialog).toHaveCount(0);
  // The owner is not in it, so it is not in their list.
  await expect(boss.page.locator('[data-conversation-kind="group"]')).toHaveCount(0);

  // The member sees it between Team chat and Direct messages, and writes in it.
  await member.page.goto('/inbox');
  const groupLink = member.page.locator('[data-conversation-link][data-conversation-kind="group"]');
  await expect(groupLink).toContainText('Launch crew', { timeout: 20_000 });
  await groupLink.click();
  await expect(member.page.locator('[data-conversation] [data-conversation-title]')).toHaveText('Launch crew');
  await expect(member.page.locator('[data-conversation] [data-message-event="created"]')).toContainText('created the group');
  await write(member.page, 'Captions are in the shared folder.');
  const groupId = (await groupLink.getAttribute('data-conversation-link')) ?? '';
  expect((await boss.page.request.get(`/api/team/messages/conversations/${groupId}/messages`)).status()).toBe(404);

  // Groups lists it for the owner with its people, not its messages; adding themselves is shown to the group.
  await boss.page.locator('[data-manage-groups]').click();
  const manage = boss.page.getByRole('dialog', { name: 'Groups' });
  await expect(manage.locator(`[data-group-admin="${groupId}"]`)).toContainText('You are not in this group');
  await manage.locator(`[data-group-admin="${groupId}"] [data-edit-group]`).click();
  const edit = boss.page.getByRole('dialog', { name: 'Edit group' });
  await edit.locator(`[data-group-member="${ownerEmail}"]`).check();
  await expect(edit.locator('[data-self-add-note]')).toContainText('added themselves to the group');
  await edit.locator('[data-save-group]').click();
  await expect(edit).toHaveCount(0);
  const pane = boss.page.locator(`[data-conversation="${groupId}"]`);
  await expect(pane.locator('[data-conversation-title]')).toHaveText('Launch crew', { timeout: 20_000 });
  await expect(pane.locator('[data-message-id]').filter({ hasText: 'Captions are in the shared folder.' })).toHaveCount(1);
  await expect(pane.locator('[data-message-event="self-added"]')).toContainText('added themselves to the group');
  await member.page.reload();
  await expect(member.page.locator('[data-conversation] [data-message-event="self-added"]')).toContainText('added themselves to the group', { timeout: 20_000 });

  await Promise.all([boss.context.close(), member.context.close()]);
});

test('leaving a group: a member leaves from its conversation and the owner from Edit group, each after a confirm (D-227)', async ({ browser }) => {
  test.setTimeout(240_000);
  const ownerEmail = uniqueEmail('leaveowner');
  const memberEmail = uniqueEmail('leavemember');
  const boss = await person(browser, ownerEmail);
  const plan = await boss.page.request.post('/api/dev/team-plan?seats=5', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);
  const member = await person(browser, memberEmail);
  const sent = await boss.page.request.post('/api/team/invites', { headers: { Origin: ORIGIN }, data: { email: memberEmail, role: 'editor' } });
  expect(sent.status(), await sent.text()).toBe(201);
  const invite = await mailTo(boss.page.request, memberEmail, 'You are invited to a team');
  const token = /invite=([A-Za-z0-9_-]+)/.exec(invite.text)?.[1] ?? '';
  const accepted = await member.page.request.post('/api/team/accept', { headers: { Origin: ORIGIN }, data: { token } });
  expect(accepted.status(), await accepted.text()).toBe(200);
  const memberId = (await sessionOf(member.page.request))?.user.id ?? '';

  // The owner makes a group of the two of them and mentions the member in it.
  const made = await boss.page.request.post('/api/team/messages/groups', { headers: { Origin: ORIGIN }, data: { name: 'Launch crew', memberIds: [(await sessionOf(boss.page.request))?.user.id, memberId] } });
  expect(made.status(), await made.text()).toBe(201);
  const groupId = (await made.json() as { id: string }).id;
  const said = await boss.page.request.post(`/api/team/messages/conversations/${groupId}/messages`, { headers: { Origin: ORIGIN }, data: { body: `<@${memberId}> the brief is ready` } });
  expect(said.status(), await said.text()).toBe(201);

  // The member sees it unread, opens it, and Leave group asks first; Escape stays and gives focus back.
  await member.page.goto('/inbox');
  const groupLink = member.page.locator(`[data-conversation-link="${groupId}"]`);
  await expect(groupLink.locator('[data-unread-count]')).toHaveAttribute('data-unread-count', '1', { timeout: 20_000 });
  await groupLink.click();
  const pane = member.page.locator(`[data-conversation="${groupId}"]`);
  const leave = pane.locator('[data-leave-group]');
  await expect(leave).toBeVisible();
  await leave.click();
  const confirm = member.page.getByRole('dialog', { name: 'Leave “Launch crew”?' });
  await expect(confirm).toContainText('You will stop getting its messages');
  await expect(confirm).toContainText('Your earlier messages stay in the group');
  await expect(confirm).toContainText('can add you back');
  await expect(confirm.getByRole('button', { name: 'Stay in the group' })).toBeFocused();
  await member.page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(leave).toBeFocused();
  expect((await member.page.request.get(`/api/team/messages/conversations/${groupId}/messages`)).status()).toBe(200);

  // Leaving: the group goes from the list, a line says so and takes focus, and it is closed to them.
  await leave.click();
  await confirm.getByRole('button', { name: 'Leave group' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(groupLink).toHaveCount(0);
  const note = member.page.locator('[data-left-group-note]');
  await expect(note).toHaveText('You left “Launch crew”.');
  await expect(note).toBeFocused();
  expect((await member.page.request.get(`/api/team/messages/conversations/${groupId}/messages`)).status()).toBe(404);
  const counts = await (await member.page.request.get('/api/team/messages/unread')).json() as { total: number };
  expect(counts.total).toBe(0);
  const inbox = await (await member.page.request.get('/api/team/messages/inbox')).json() as { items: unknown[] };
  expect(inbox.items).toEqual([]);

  // The owner sees the line in the group, then leaves it from Edit group; it stays in Groups with nobody in it.
  await boss.page.goto(`/inbox?c=${groupId}`);
  const bossPane = boss.page.locator(`[data-conversation="${groupId}"]`);
  await expect(bossPane.locator('[data-message-event="left"]')).toContainText('left the group', { timeout: 20_000 });
  await bossPane.locator('[data-manage-group]').click();
  const edit = boss.page.getByRole('dialog', { name: 'Edit group' });
  await edit.locator('[data-leave-group]').click();
  const last = boss.page.getByRole('dialog', { name: 'Leave “Launch crew”?' });
  await expect(last).toContainText('You are the last person in it');
  await last.getByRole('button', { name: 'Leave group' }).click();
  await expect(last).toHaveCount(0);
  await expect(edit).toHaveCount(0);
  await expect(boss.page.locator('[data-left-group-note]')).toHaveText('You left “Launch crew”.');
  await expect(boss.page.locator(`[data-conversation-link="${groupId}"]`)).toHaveCount(0);
  const groups = await (await boss.page.request.get('/api/team/messages/groups')).json() as { groups: { id: string; memberIds: string[] }[] };
  expect(groups.groups.find((g) => g.id === groupId)?.memberIds).toEqual([]);

  await Promise.all([boss.context.close(), member.context.close()]);
});
