import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { ORIGIN, asNewVisitor, openAccountMenu, sessionOf, signInByApi, uniqueEmail } from './helpers';

/**
 * Team administration (D-201), against the real Worker, Better Auth and D1.
 *
 * The owner's Team plan comes from the dev build's stand-in
 * (`/api/dev/team-plan`), and the company domain's DNS proof from
 * `/api/dev/team-domain-verified`: the order journey and the DNS lookup have
 * tests of their own (orders.spec.ts; server/teamAdmin.test.ts), and nothing
 * here reaches a DNS resolver. Every address is an example.test one.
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

async function newPage(browser: Browser): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  return { page: await context.newPage(), context };
}

/** A signed-in owner of a Team plan, on the team page. */
async function owner(browser: Browser, email: string): Promise<{ page: Page; context: BrowserContext }> {
  const made = await newPage(browser);
  await signInByApi(made.page, email);
  const plan = await made.page.request.post('/api/dev/team-plan?seats=5', { headers: { Origin: ORIGIN } });
  expect(plan.status(), await plan.text()).toBe(200);
  await made.page.goto('/team');
  await expect(made.page.locator('[data-seats-used]')).toHaveText('1 of 5');
  return made;
}

/** The owner invites `email` as `role`; the invitation link from the email. */
async function invite(page: Page, email: string, role: 'admin' | 'editor' | 'viewer' | null = null): Promise<string> {
  // The team console's Invitations section (D-204).
  await page.locator('[data-team-nav="invitations"]').click();
  await expect(page).toHaveURL(/\/team\/invitations$/);
  await page.locator('[data-invite-email]').fill(email);
  if (role !== null) await page.locator('[data-invite-role]').selectOption(role);
  await page.locator('[data-send-invite]').click();
  await expect(page.locator('[data-team-status]')).toContainText(`Invitation sent to ${email}`);
  const mail = await mailTo(page.request, email, 'You are invited to a team');
  const link = /\/team\?invite=[A-Za-z0-9_-]+/.exec(mail.text)?.[0];
  expect(link).toBeDefined();
  return link ?? '/team';
}

/** Signs `email` in, in a context of its own, and accepts the invitation. */
async function accept(browser: Browser, email: string, link: string, role: string): Promise<{ page: Page; context: BrowserContext }> {
  const made = await newPage(browser);
  // Signed out first: the page asks them to sign in, or to make an account with the invited address.
  await made.page.goto(link);
  await expect(made.page.locator('[data-team-sign-in]')).toHaveText('Sign in or create an account');
  await signInByApi(made.page, email);
  await made.page.reload();
  await expect(made.page.getByRole('heading', { level: 1 })).toContainText('Join');
  await expect(made.page.locator('main')).toContainText(`as ${role === 'editor' ? 'an editor' : `a ${role}`}`);
  await made.page.locator('[data-accept-invite]').click();
  await expect(made.page.locator('[data-invite-accepted]')).toBeVisible();
  expect((await sessionOf(made.page.request))?.user.plan).toBe('team');
  return made;
}

test('the owner invites an editor, they accept, the owner changes their role, and they leave', async ({ browser }) => {
  test.setTimeout(180_000);
  const ownerEmail = uniqueEmail('teamowner');
  const memberEmail = uniqueEmail('editor');
  const boss = await owner(browser, ownerEmail);

  // Editor is the role a new invitation has unless another is chosen.
  await boss.page.goto('/team/invitations');
  await expect(boss.page.locator('[data-invite-role]')).toHaveValue('editor');
  const link = await invite(boss.page, memberEmail);
  await expect(boss.page.locator(`[data-team-invite="${memberEmail}"]`)).toContainText('invited as editor');

  const member = await accept(browser, memberEmail, link, 'editor');
  await member.page.goto('/team');
  await expect(member.page.locator('[data-my-role="editor"]')).toBeVisible();
  await expect(member.page.locator('[data-team-membership]')).toContainText(ownerEmail);

  // The owner makes them a viewer, in People; they see it.
  await boss.page.goto('/team/people');
  await boss.page.locator(`[data-member-role="${memberEmail}"]`).selectOption('viewer');
  await expect(boss.page.locator('[data-team-status]')).toContainText(`${memberEmail} is a viewer now.`);
  await member.page.reload();
  await expect(member.page.locator('[data-my-role="viewer"]')).toBeVisible();

  // The account menu leads to the team.
  await member.page.goto('/studio');
  await member.page.waitForSelector('canvas', { timeout: 30_000 });
  const menu = await openAccountMenu(member.page);
  await expect(menu.locator('[data-team-link]')).toBeVisible();
  await menu.locator('[data-team-link]').click();
  await expect(member.page).toHaveURL(/\/team$/);

  // Leaving says what they go back to, and asks first.
  await member.page.locator('[data-team-nav="leave"]').click();
  await expect(member.page).toHaveURL(/\/team\/leave$/);
  await member.page.locator('[data-leave-team]').click();
  const confirm = member.page.locator('[data-leave-confirm]');
  await expect(confirm).toBeFocused();
  await expect(confirm).toContainText('goes back to the Free plan');
  await expect(confirm).toContainText('You can then buy Pro of your own, or stay on Free.');
  await member.page.locator('[data-confirm-leave]').click();
  await expect(member.page.locator('[data-team-left]')).toContainText('Your account is on the Free plan now.');
  expect((await sessionOf(member.page.request))?.user.plan).toBe('free');

  // The owner is told, and the seat is free again.
  await mailTo(boss.page.request, ownerEmail, 'Someone has left your team');
  await boss.page.goto('/team');
  await expect(boss.page.locator('[data-seats-used]')).toHaveText('1 of 5');

  await Promise.all([boss.context.close(), member.context.close()]);
});

test('a company domain keeps its members on the team until the owner lets them go', async ({ browser }) => {
  test.setTimeout(180_000);
  const domain = `acme${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.example.test`;
  const ownerEmail = `owner@${domain}`;
  const onDomain = `ada@${domain}`;
  const boss = await owner(browser, ownerEmail);
  const page = boss.page;

  // Claim, in the Company domain section (D-204): the DNS record to add, with its name and value.
  await page.goto('/team/domain');
  const card = page.locator('[data-team-domain]');
  await card.locator('[data-claim-domain]').click();
  await expect(card.locator('[data-record-name]')).toHaveText(new RegExp(`^_[a-z]+-verify\\.${domain.replace(/\./g, '\\.')}$`));
  await expect(card.locator('[data-record-value]')).toHaveText(/^[a-z]+-verify=[0-9a-f]{36}$/);
  // The record is proved (DNS's stand-in), then the lock goes on.
  expect((await (await page.request.post('/api/dev/team-domain-verified', { headers: { Origin: ORIGIN } })).json() as { ok: boolean }).ok).toBe(true);
  await page.reload();
  await expect(card.locator('[data-domain-verified]')).toContainText(domain);
  // A switch whose state is the server's: pressed, then on once the server says so.
  await card.locator('[data-domain-lock]').click();
  await expect(card.locator('[data-domain-lock]')).toBeChecked();
  await expect(card.locator('[data-domain-status]')).toContainText(`People with @${domain} addresses are kept on the team.`);

  // A member on the domain cannot leave, and is told why; the server refuses too.
  const link = await invite(page, onDomain, 'viewer');
  const member = await accept(browser, onDomain, link, 'viewer');
  await member.page.goto('/team/leave');
  await expect(member.page.locator('[data-team-locked]')).toHaveText(`Your organisation, ${domain}, manages your place on this team. Ask your team owner if you need to leave.`);
  await expect(member.page.locator('[data-leave-team]')).toHaveCount(0);
  const refused = await member.page.request.post('/api/team/leave', { headers: { Origin: ORIGIN }, data: {} });
  expect(refused.status()).toBe(409);
  expect((await refused.json() as { code: string }).code).toBe('LOCKED');
  await page.goto('/team/people');
  await expect(page.locator(`[data-team-member="${onDomain}"] [data-member-locked]`)).toBeVisible();

  // The owner turns the lock off: they can leave again.
  await page.goto('/team/domain');
  await card.locator('[data-domain-lock]').click();
  await expect(card.locator('[data-domain-lock]')).not.toBeChecked();
  await expect(card.locator('[data-domain-status]')).toContainText('can leave the team again');
  await member.page.reload();
  await member.page.locator('[data-leave-team]').click();
  await member.page.locator('[data-confirm-leave]').click();
  await expect(member.page.locator('[data-team-left]')).toBeVisible();

  await Promise.all([boss.context.close(), member.context.close()]);
});
