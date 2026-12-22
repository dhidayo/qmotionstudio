import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Cookie, type Page } from '@playwright/test';
import { ADMIN_EMAIL, ORIGIN, asNewVisitor, sessionOf, signInByApi, signInBySheet, uniqueEmail } from './helpers';

/**
 * Orders by hand (D-190), the whole journey, against the real Worker,
 * Better Auth and D1: a buyer orders a team on the order form (signing in
 * from it), both admins are emailed, an admin marks the order paid in the
 * console, the plan is on, the buyer invites someone, they accept, and the
 * owner removes them again.
 *
 * The console needs a passkey sign-in (D-189), so the admin here is the dev
 * settings' second one, orders-admin@example.test: the console spec uses up
 * the first one's three codes in fifteen minutes.
 */

test.describe.configure({ mode: 'serial' });

const ORDERS_ADMIN = 'orders-admin@example.test';
let adminCookies: Cookie[] = [];

type Mail = { id: string; at: number; recipient: string; subject: string; text: string };

/** The newest email to `to` whose subject contains `subject`, waiting for it to arrive. */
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

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await signInByApi(page, ORDERS_ADMIN);
  await page.goto('/admin');
  await page.locator('[data-add-first-passkey]').click();
  await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 20_000 });
  adminCookies = await context.cookies();
  // Today's rates from the recorded answer: nothing here reaches the provider.
  const rates = await context.request.post('/api/dev/rates', { data: JSON.parse(readFileSync('tests/fixtures/open-er-api-usd.json', 'utf8')) as unknown });
  expect(rates.status()).toBe(200);
  await context.close();
});

/** A page in a context of its own, as a new visitor. */
async function newPage(browser: Browser, cookies: Cookie[] = []): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  if (cookies.length > 0) await context.addCookies(cookies);
  return { page: await context.newPage(), context };
}

test('order a team, mark it paid, invite, accept and remove', async ({ browser }) => {
  test.setTimeout(180_000);
  const buyerEmail = uniqueEmail('buyer');
  const memberEmail = uniqueEmail('member');
  const buyer = await newPage(browser);
  const page = buyer.page;

  // The form, signed out: the choices from the pricing page, then the details.
  await page.goto('/order?plan=team&seats=3&billing=monthly&currency=GBP');
  await expect(page.locator('[data-order-signed-out]')).toBeVisible();
  await expect(page.locator('[data-order-plan="team-3"] input')).toBeChecked();
  await expect(page.locator('[data-total-binding]')).toContainText('in US dollars is the price you pay');
  for (const box of await page.locator('[data-consent-box]').all()) await expect(box).not.toBeChecked();

  // Sent with nothing agreed: every problem listed, each field marked and described by its error.
  await page.locator('[data-place-order]').click();
  await expect(page.locator('[data-error-summary] [role="alert"]')).toBeVisible();
  const terms = page.locator('[data-consent-box="consentTerms"]');
  await expect(terms).toHaveAttribute('aria-invalid', 'true');
  const described = await terms.getAttribute('aria-describedby') ?? '';
  expect(described).not.toBe('');
  await expect(page.locator(`[id="${described.split(' ').pop() ?? ''}"]`)).toHaveText('Tick this box to agree to the Terms and the Refund policy.');

  await page.locator('[data-order-field="name"]').fill('Grace Example');
  await page.locator('[data-order-field="organisation"]').fill('Example Agency');
  await page.locator('[data-order-country]').selectOption('GB');
  await terms.check();
  await page.locator('[data-consent-box="consentStartNow"]').check();
  await page.locator('[data-consent-box="consentNews"]').check();

  // Signing in from the form keeps every choice; the order goes on the second press.
  await page.locator('[data-place-order]').click();
  await signInBySheet(page, buyerEmail);
  await expect(page.locator('[data-order-status]')).toHaveText('You are signed in. Check your details, then place the order.');
  await expect(page.locator('[data-order-plan="team-3"] input')).toBeChecked();
  await expect(page.locator('[data-order-field="email"]')).toHaveValue(buyerEmail);
  await expect(terms).toBeChecked();
  await page.locator('[data-place-order]').click();

  const confirmation = page.locator('[data-order-confirmation="awaiting-payment"]');
  await expect(confirmation).toBeVisible();
  const reference = (await page.locator('[data-order-reference]').textContent())?.trim() ?? '';
  expect(reference).toMatch(/^QMS-[2-9A-HJKMNP-Z]{5}$/);
  await expect(page).toHaveURL(`/order?ref=${reference}`);
  // No bank details are set in the dev settings: the buyer is told they follow, never shown a made-up number.
  await expect(page.locator('[data-payment-details="to-follow"] [data-details-to-follow]')).toHaveText('Payment details will be sent to you by email within one working day.');
  await expect(page.locator('body')).not.toContainText('PLACEHOLDER');

  // The buyer's email, and one to each admin with a link to the order in the console.
  const toBuyer = await mailTo(page.request, buyerEmail, `Your order ${reference}`);
  expect(toBuyer.text).toContain(reference);
  expect(toBuyer.text).toContain('Payment details will be sent to you by email within one working day.');
  expect(toBuyer.text).not.toContain('PLACEHOLDER');
  for (const admin of [ADMIN_EMAIL, ORDERS_ADMIN]) {
    const toAdmin = await mailTo(page.request, admin, `New order ${reference}`);
    expect(toAdmin.text).toContain(buyerEmail);
    expect(toAdmin.text).toMatch(/\/admin#orders\/[0-9a-f-]{36}/);
  }

  // Not yet paid: still on Free.
  expect((await sessionOf(page.request))?.user.plan).toBe('free');

  // The admin finds the order and marks it paid.
  const admin = await newPage(browser, adminCookies);
  await admin.page.goto('/admin#orders');
  await expect(admin.page.locator('[data-orders-list]')).toBeVisible({ timeout: 20_000 });
  await admin.page.locator('[data-order-search]').fill(reference);
  await admin.page.getByRole('button', { name: 'Search orders' }).click();
  const row = admin.page.locator(`[data-order-row="${reference}"]`);
  await expect(row).toContainText('Team of 3');
  await expect(row).toContainText('£');
  await row.getByRole('link', { name: reference }).click();
  const detail = admin.page.locator(`[data-order-detail="${reference}"]`);
  await expect(detail).toBeVisible();
  await expect(detail.locator('[data-order-status]').first()).toHaveText('Awaiting payment');
  await admin.page.locator('[data-action="mark-paid"]').click();
  const dialog = admin.page.getByRole('dialog', { name: 'Mark as paid' });
  await dialog.locator('[data-paid-reference]').fill(`Bank transfer ${reference}`);
  await dialog.locator('[data-confirm-paid]').click();
  await expect(admin.page.locator('[data-admin-status="order"]')).toContainText('Marked as paid.');
  await expect(detail.locator('[data-order-status]').first()).toHaveText('Paid');
  await expect(detail.locator('[data-fact="period"]')).toBeVisible();
  await expect(admin.page.locator('[data-order-history]')).toContainText('Marked an order as paid');

  // The plan is on, and the buyer is told.
  await expect.poll(async () => (await sessionOf(page.request))?.user.plan).toBe('team');
  await mailTo(page.request, buyerEmail, 'Payment received');

  // The owner invites someone; the seats count them.
  await page.goto('/team');
  await expect(page.locator('[data-seats-used]')).toHaveText('1 of 3');
  // The team console's Invitations section (D-204).
  await page.locator('[data-team-nav="invitations"]').click();
  await page.locator('[data-invite-email]').fill(memberEmail);
  await page.locator('[data-send-invite]').click();
  await expect(page.locator('[data-team-status]')).toContainText(`Invitation sent to ${memberEmail}, as an editor.`);
  await page.locator('[data-team-nav="overview"]').click();
  await expect(page.locator('[data-seats-used]')).toHaveText('2 of 3');
  const invitation = await mailTo(page.request, memberEmail, 'You are invited to a team');
  const link = /\/team\?invite=[A-Za-z0-9_-]+/.exec(invitation.text)?.[0];
  expect(link).toBeDefined();

  // They sign in with the invited address and accept.
  const member = await newPage(browser);
  await signInByApi(member.page, memberEmail);
  await member.page.goto(link ?? '/team');
  await member.page.locator('[data-accept-invite]').click();
  await expect(member.page.locator('[data-invite-accepted]')).toBeVisible();
  expect((await sessionOf(member.page.request))?.user.plan).toBe('team');
  await member.page.goto('/team');
  await expect(member.page.locator('[data-team-membership]')).toContainText(buyerEmail);

  // The admin sees them on the order's team.
  await admin.page.reload();
  await expect(admin.page.locator(`[data-admin-team-member="${memberEmail}"]`)).toBeVisible({ timeout: 20_000 });

  // The owner takes them off the team, in People: back to Free, and told.
  await page.goto('/team/people');
  await expect(page.locator(`[data-team-member="${memberEmail}"]`)).toBeVisible();
  page.once('dialog', (d) => { void d.accept(); });
  await page.locator(`[data-remove-member="${memberEmail}"]`).click();
  await expect(page.locator('[data-team-status]')).toContainText(`${memberEmail} has been removed.`);
  await page.locator('[data-team-nav="overview"]').click();
  await expect(page.locator('[data-seats-used]')).toHaveText('1 of 3');
  expect((await sessionOf(member.page.request))?.user.plan).toBe('free');
  await mailTo(page.request, memberEmail, 'You have left a team');

  await Promise.all([buyer.context.close(), admin.context.close(), member.context.close()]);
});
