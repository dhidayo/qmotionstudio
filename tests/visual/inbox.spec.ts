import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { SIGNED_OUT_STORAGE, seededState } from '../support/storage';
import { fakeTeamOwner } from '../support/fakeTeam';
import { fakeAuth } from '../support/fakeAuth';
import { fakeMessages, fakeNoTeamMessages } from '../support/fakeMessages';

/**
 * The Inbox (D-206): the team chat and direct messages, the composer, Mentions
 * and comments, the phone's list and conversation, the account menu's badge,
 * and someone on no team. The API is the stand-in in
 * tests/support/fakeMessages.ts; the real one is tested in
 * server/teamMessages.test.ts and tests/accounts/teamMessages.spec.ts.
 *
 * With INBOX_SHOTS set to a folder, it also saves the review pictures there.
 */

test.use({ storageState: async ({ baseURL }, use) => { await use(seededState(SIGNED_OUT_STORAGE, baseURL ?? '')); } });

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env['INBOX_SHOTS'];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS !== undefined) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function asGrace(page: Page, theme: 'light' | 'dark' = 'light'): Promise<void> {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript((t) => { localStorage.setItem('ms.theme', t); }, theme);
  await fakeTeamOwner(page);
  await fakeMessages(page);
}

test.describe('the Inbox on a computer', () => {
  test.use({ viewport: DESKTOP });

  test('opens the team chat, sends with Enter, keeps the words when sending fails, and switches conversations', async ({ page }) => {
    await asGrace(page);
    await page.goto('/inbox');
    const pane = page.locator('[data-conversation="c-team"]');
    await expect(pane).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-conversation-link]').first()).toHaveAttribute('data-conversation-kind', 'team');
    await expect(page.locator('[data-conversation-link="c-team"]')).toHaveAttribute('aria-current', 'page');
    // The messages: oldest at the top, the deleted one says so, yours say "You", a web address is a plain link.
    await expect(pane.locator('[data-message-id]')).toHaveCount(5);
    await expect(pane.locator('[data-message-id="t3"] [data-message-deleted]')).toHaveText('Message deleted');
    await expect(pane.locator('[data-message-id="t2"]')).toContainText('You');
    await expect(pane.locator('[data-message-id="t2"] [data-message-edited]')).toHaveText('edited');
    const link = pane.locator('[data-message-id="t4"] a');
    await expect(link).toHaveAttribute('href', 'https://brand.example.test/colours');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow');
    await expect(pane.locator('[data-message-id="t5"] [data-mention]')).toHaveText('@Grace Example');
    // A design shared in a message is a card, outlined in the accent (D-208).
    const card = pane.locator('[data-message-id="t1"] [data-shared-design="m1.prj_menuboard"]');
    await expect(card).toHaveAttribute('href', /\/studio\?design=m1\.prj_menuboard$/);
    await expect(card).toContainText('Café menu board');
    await expect(card).toContainText('Shared by Ada Example');
    await expect(pane.locator('[data-load-earlier]')).toBeVisible();
    await shot(page, 'inbox-computer-team-chat');

    const input = pane.locator('[data-message-input]');
    await input.fill('First line');
    await input.press('Shift+Enter');
    await input.pressSequentially('second line');
    await expect(input).toHaveValue('First line\nsecond line');
    await input.press('Enter');
    await expect(pane.locator('[data-message-id]').last()).toContainText('First line');
    await expect(input).toHaveValue('');
    // A message that cannot be sent stays in the box, with the reason.
    await input.fill('This will fail to send');
    await input.press('Enter');
    await expect(pane.locator('[data-message-problem]')).toContainText('could not send');
    await expect(input).toHaveValue('This will fail to send');

    // A mention by keyboard.
    await input.fill('');
    await input.pressSequentially('Thanks @jo');
    await expect(pane.locator('[data-mention-picker]')).toBeVisible();
    await input.press('Enter');
    await expect(input).toHaveValue('Thanks @Joan Example ');

    // Another conversation: its heading has focus, and its unread count shows in the list first.
    await expect(page.locator('[data-conversation-link="c-ada"] [data-unread-count]')).toHaveText('2');
    await page.locator('[data-conversation-link="c-ada"]').click();
    await expect(page).toHaveURL(/\/inbox\?c=c-ada$/);
    await expect(page.locator('[data-conversation-title]')).toBeFocused();
    await expect(page.locator('[data-conversation="c-ada"] [data-message-id="a2"]')).toContainText('It reads much better on a phone now.');
    await expect(page.locator('[data-conversation-link="c-ada"] [data-unread-count]')).toHaveCount(0, { timeout: 15_000 });
    await shot(page, 'inbox-computer-direct-message');
  });

  test('attaches a picture, shows it in the message, and offers Save (D-234)', async ({ page }) => {
    await asGrace(page);
    await page.goto('/inbox');
    const pane = page.locator('[data-conversation="c-team"]');
    await expect(pane).toBeVisible({ timeout: 15_000 });
    // A picture, chosen through the paperclip.
    const picture = readFileSync('public/thumbs/social-weekend-recap.webp');
    await expect(pane.locator('[data-attach-button]')).toHaveAccessibleName('Attach a picture, video or sound');
    await pane.locator('[data-attach-input]').setInputFiles({ name: 'cover photo.webp', mimeType: 'image/webp', buffer: picture });
    await expect(pane.locator('[data-attach-draft="ready"]')).toContainText('cover photo.webp');
    // A file the studio cannot use is turned away before it is sent, with the reason.
    await pane.locator('[data-attach-input]').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') });
    await expect(pane.locator('[data-attach-draft="failed"]')).toContainText('cannot be attached');
    await pane.locator('[data-attach-draft="failed"] button').click();
    await expect(pane.locator('[data-attach-draft="failed"]')).toHaveCount(0);
    // A picture alone can be sent: no words needed.
    await expect(pane.locator('[data-send-message]')).toBeEnabled();
    await shot(page, 'inbox-attach-draft');
    await pane.locator('[data-send-message]').click();
    const sent = pane.locator('[data-message-id]').last();
    await expect(sent.locator('[data-attachment] img')).toHaveAttribute('alt', 'cover photo.webp');
    // It loads, and the conversation stays with it at the bottom.
    await expect.poll(() => sent.locator('[data-attachment] img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(1);
    await expect(sent.locator('[data-attachment-save]')).toBeInViewport();
    await expect(sent.locator('[data-attachment-save]')).toHaveAttribute('href', /\/api\/team\/attachments\/[^?]+\?download=1$/);
    await expect(pane.locator('[data-attach-drafts]')).toHaveCount(0);
    await shot(page, 'inbox-attach-sent');
  });

  test('lists mentions and comments, and a new message to a teammate', async ({ page }) => {
    await asGrace(page);
    await page.goto('/inbox?view=mentions');
    const feed = page.locator('[data-inbox-mentions]');
    await expect(feed.locator('[data-inbox-item]')).toHaveCount(4, { timeout: 15_000 });
    await expect(feed.locator('[data-inbox-item="comment-mention"]')).toHaveAttribute('href', /\/studio\?design=m1\.prj_menuboard&comment=c1r$/);
    await expect(feed.locator('[data-inbox-item="comment-on-yours"]').first()).toContainText('commented on your design “Spring sale”');
    await expect(feed.locator('.is-unread').first()).toContainText('New');
    await shot(page, 'inbox-computer-mentions');
    await feed.locator('[data-inbox-item="message-mention"]').click();
    await expect(page.locator('[data-conversation="c-team"]')).toBeVisible();

    await page.locator('[data-new-message]').click();
    await page.locator('[data-new-message-to="joan@freelance.example.test"]').click();
    await expect(page.locator('[data-conversation="c-joan"]')).toBeVisible();
    await expect(page).toHaveURL(/\?c=c-joan$/);
  });

  test('sends an old /mentions link to the Inbox’s mentions', async ({ page }) => {
    await asGrace(page);
    await page.goto('/mentions');
    await expect(page).toHaveURL(/\/inbox\?view=mentions$/);
    await expect(page.locator('[data-inbox-mentions]')).toBeVisible({ timeout: 15_000 });
  });

  test('shows the unread count on the inbox button and on the menu’s Inbox', async ({ page }) => {
    await asGrace(page);
    await page.goto('/team');
    // D-208: the count is on Messages in the bar, one press from the Inbox, and no longer on the avatar too.
    const inboxButton = page.locator('[data-inbox-button]').first();
    await expect(inboxButton.locator('[data-unread-badge]')).toHaveText('5', { timeout: 15_000 });
    await expect(inboxButton).toHaveAccessibleName('Inbox, 5 unread');
    await expect(inboxButton).toHaveAttribute('href', '/inbox');
    const button = page.locator('[data-profile-button]').first();
    await expect(button.locator('[data-unread-badge]')).toHaveCount(0);
    await expect(button).toHaveAccessibleName(/^Account: Grace$/);
    await button.click();
    const menu = page.getByRole('dialog', { name: 'Account' });
    const inbox = menu.locator('[data-account-place="inbox"]');
    await expect(inbox).toHaveAttribute('href', '/inbox');
    await expect(inbox.locator('[data-inbox-unread]')).toHaveText('5');
    await expect(inbox).toContainText('5 unread');
    await shot(page, 'menu-unread-badge');
    // The team console links the Inbox (named Inbox since D-231).
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-team-messages-link]')).toHaveAttribute('href', '/inbox');
  });

  test('explains the Inbox to someone on no team', async ({ page }) => {
    await fakeAuth(page, { signedIn: true, email: 'solo@example.test' });
    await fakeNoTeamMessages(page);
    await page.goto('/inbox');
    const empty = page.locator('[data-inbox-no-team]');
    await expect(empty).toBeVisible({ timeout: 15_000 });
    await expect(empty).toContainText('You are not on a team');
    await expect(empty.locator('[data-inbox-team-plan]')).toHaveAttribute('href', '/pricing#team');
    await shot(page, 'inbox-not-on-a-team');
  });

  test('lists groups between the team chat and direct messages, and manages them in a window (D-211)', async ({ page }) => {
    await asGrace(page);
    await page.goto('/inbox');
    const kinds = page.locator('[data-conversation-link]');
    await expect(kinds.first()).toBeVisible({ timeout: 15_000 });
    expect(await kinds.evaluateAll((links) => links.map((a) => a.getAttribute('data-conversation-kind')))).toEqual(['team', 'group', 'direct', 'direct']);
    // Grace is not in Print suppliers, so it is not in her list.
    await expect(page.locator('[data-conversation-link="c-print"]')).toHaveCount(0);
    await page.locator('[data-conversation-link="c-launch"]').click();
    const pane = page.locator('[data-conversation="c-launch"]');
    await expect(pane.locator('[data-conversation-readers]')).toHaveText('Only Ada Example, alan@acme.example.test and you can read this.');
    await expect(pane.locator('[data-message-event="created"]')).toContainText('Grace Example created the group');
    // Mentions offer the group's people only.
    const input = pane.locator('[data-message-input]');
    await input.pressSequentially('@jo');
    await expect(pane.locator('[data-mention-picker]')).toHaveCount(0);
    await input.fill('');

    // Edit group: name and people, labelled; Escape closes it and focus goes back.
    const editButton = pane.locator('[data-manage-group]');
    await editButton.click();
    const edit = page.getByRole('dialog', { name: 'Edit group' });
    await expect(edit.getByLabel('Name')).toHaveValue('Launch crew');
    await expect(edit.getByRole('group', { name: 'People' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(edit).toHaveCount(0);
    await expect(editButton).toBeFocused();

    // New group: Grace, who makes it, is ticked to begin with, with no warning about adding herself.
    await page.locator('[data-new-group]').click();
    const fresh = page.getByRole('dialog', { name: 'New group' });
    await expect(fresh.locator('[data-group-member="owner@acme.example.test"]')).toBeChecked();
    await expect(fresh.locator('[data-group-member="ada@acme.example.test"]')).not.toBeChecked();
    await expect(fresh.locator('[data-self-add-note]')).toHaveCount(0);
    await fresh.getByLabel('Name').fill('Social media');
    await fresh.locator('[data-group-member="ada@acme.example.test"]').check();
    await fresh.locator('[data-save-group]').click();
    await expect(fresh).toHaveCount(0);
    const made = page.locator('[data-conversation-link][data-conversation-kind="group"]').filter({ hasText: 'Social media' });
    await expect(made).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('[data-conversation] [data-message-event="created"]')).toBeVisible();
    await expect(page.locator('[data-conversation] [data-message-event="self-added"]')).toHaveCount(0);

    // Groups lists every group, Print suppliers too; adding herself is announced to her first.
    await page.locator('[data-manage-groups]').click();
    const manage = page.getByRole('dialog', { name: 'Groups' });
    await expect(manage.locator('[data-group-admin="c-print"]')).toContainText('You are not in this group');
    await manage.locator('[data-group-admin="c-print"] [data-edit-group]').click();
    const form = page.getByRole('dialog', { name: 'Edit group' });
    await expect(form.locator('[data-self-add-note]')).toHaveCount(0);
    await form.locator('[data-group-member="owner@acme.example.test"]').check();
    await expect(form.locator('[data-self-add-note]')).toBeVisible();
    await form.locator('[data-save-group]').click();
    await expect(form).toHaveCount(0);
    await expect(page.locator('[data-conversation="c-print"] [data-message-event="self-added"]')).toContainText('Grace Example added themselves to the group');
  });
});

test.describe('the Inbox on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test('shows the list, then a conversation full screen with Back, and Send', async ({ page }) => {
    await asGrace(page);
    await page.goto('/inbox');
    await expect(page.locator('[data-conversation-list]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-conversation]')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, 'inbox-phone-list');
    await page.locator('[data-conversation-link="c-ada"]').click();
    const pane = page.locator('[data-conversation="c-ada"]');
    await expect(pane).toBeVisible();
    await expect(page.locator('[data-conversation-list]')).toBeHidden();
    await expect(page.locator('[data-conversation-title]')).toBeFocused();
    // On a touch screen Enter is a new line; Send sends.
    const input = pane.locator('[data-message-input]');
    await input.fill('On my way');
    await input.press('Enter');
    await expect(input).toHaveValue('On my way\n');
    await pane.locator('[data-send-message]').click();
    await expect(pane.locator('[data-message-id]').last()).toContainText('On my way');
    for (const target of ['[data-send-message]', '[data-inbox-back]']) {
      const box = await page.locator(target).boundingBox();
      expect(box?.height ?? 0, target).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await shot(page, 'inbox-phone-conversation');
    await page.locator('[data-inbox-back]').click();
    await expect(page.locator('[data-conversation-list]')).toBeVisible();
    await expect(page.locator('[data-conversation-link="c-ada"]')).toBeFocused();
  });
});
