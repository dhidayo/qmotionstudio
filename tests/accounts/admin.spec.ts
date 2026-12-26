import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type BrowserContext, type CDPSession, type Cookie, type Page } from '@playwright/test';
import {
  ADMIN_EMAIL, ORIGIN, askForCode, asNewVisitor, codeFor, openAccountMenu, openStudio, sessionOf, signInByApi, uniqueEmail,
} from './helpers';

/**
 * The admin console (D-189) against the real Worker, Better Auth and D1.
 *
 * The console needs a passkey (the owner's addition to D-189). So the admin
 * signs in once by an emailed code, meets the passkey screen, adds a passkey
 * on Chromium's virtual authenticator and signs in with it; every test then
 * borrows those cookies, and the last borrows the passkey too. The dev build
 * allows three codes an address in fifteen minutes: that is one, the sign-in
 * tests use one, and the recovery-code test the third.
 */

test.describe.configure({ mode: 'serial' });

let adminCookies: Cookie[] = [];
/** The admin's passkey, as the virtual authenticator holds it, to put into another page's. */
let adminCredential: unknown = null;
/** The recovery codes made in the console, for the test that uses one. */
let recoveryCodes: string[] = [];

/** Chromium's stand-in for the device's own passkey store. */
async function authenticator(context: BrowserContext, page: Page): Promise<{ cdp: CDPSession; authenticatorId: string }> {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { cdp, authenticatorId };
}

/** Every admin API route, with an id where the path takes one. */
const ROUTES: readonly { readonly method: 'GET' | 'POST'; readonly path: string }[] = [
  { method: 'GET', path: '/whoami' },
  { method: 'GET', path: '/security' },
  { method: 'POST', path: '/recovery-codes' },
  { method: 'GET', path: '/overview' },
  { method: 'GET', path: '/users' },
  { method: 'GET', path: '/users/abc' },
  { method: 'POST', path: '/users/abc/plan' },
  { method: 'POST', path: '/users/abc/trial' },
  { method: 'POST', path: '/users/abc/suspend' },
  { method: 'POST', path: '/users/abc/reinstate' },
  { method: 'POST', path: '/users/abc/sign-out' },
  { method: 'POST', path: '/users/abc/delete' },
  { method: 'GET', path: '/trials' },
  { method: 'GET', path: '/pricing' },
  { method: 'POST', path: '/pricing' },
  { method: 'POST', path: '/pricing/reset' },
  { method: 'POST', path: '/calculator-rates' },
  { method: 'GET', path: '/ai' },
  { method: 'POST', path: '/ai' },
  { method: 'POST', path: '/ai/reset' },
  { method: 'POST', path: '/rates/refresh' },
  { method: 'GET', path: '/quotes' },
  { method: 'POST', path: '/quotes' },
  { method: 'GET', path: '/audit' },
  { method: 'GET', path: '/orders' },
  { method: 'GET', path: '/orders/abc' },
  { method: 'POST', path: '/orders/abc/mark-paid' },
  { method: 'POST', path: '/orders/abc/cancel' },
  { method: 'POST', path: '/orders/abc/refund' },
];

test.beforeAll(async ({ browser }) => {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  const page = await context.newPage();
  const { cdp, authenticatorId } = await authenticator(context, page);
  await signInByApi(page, ADMIN_EMAIL);
  // The way the owner goes (D-192): the studio's account menu has the Admin console item.
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await expect(menu).toContainText('Signed in, admin');
  const item = menu.locator('[data-admin-console-link]');
  await expect(item).toHaveAttribute('href', '/admin');
  await expect(item).toContainText('Admin console');
  await item.click();
  await expect(page).toHaveURL(/\/admin$/);
  // Signed in by a code: the console asks for a passkey, and the API refuses.
  await expect(page.locator('[data-admin-gate="passkey-required"]')).toContainText('The admin console needs a passkey. Sign in with your passkey.');
  const refused = await page.request.get('/api/admin/whoami');
  expect(refused.status()).toBe(403);
  expect((await refused.json() as { code: string }).code).toBe('PASSKEY_REQUIRED');
  // The first passkey, added here, then a sign-in with it.
  await page.locator('[data-add-first-passkey]').click();
  await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 20_000 });
  const session = await page.request.get('/api/auth/get-session');
  expect((await session.json() as { session: { signInMethod: string } }).session.signInMethod).toBe('passkey');
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials).toHaveLength(1);
  adminCredential = credentials[0];
  adminCookies = await context.cookies();
  // Today's rates from the recorded answer: nothing here reaches the provider.
  const rates = await context.request.post('/api/dev/rates', { data: JSON.parse(readFileSync('tests/fixtures/open-er-api-usd.json', 'utf8')) as unknown });
  expect(rates.status()).toBe(200);
  await context.close();
});

test.beforeEach(async ({ context }) => { await asNewVisitor(context); });

/** A page signed in as the admin, in its own context. */
async function adminPage(browser: Browser, hash = ''): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  await context.addCookies(adminCookies);
  const page = await context.newPage();
  await page.goto(`/admin${hash}`);
  await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 20_000 });
  return { page, context };
}

/** A new account, signed in in this page; its email. */
async function member(page: Page, label: string): Promise<string> {
  const email = uniqueEmail(label);
  await signInByApi(page, email);
  return email;
}

/** Finds an account by search and opens it. */
async function openUser(page: Page, email: string): Promise<void> {
  await page.locator('[data-admin-nav="users"]').click();
  await page.locator('[data-user-search]').fill(email);
  await page.getByRole('button', { name: 'Search accounts' }).click();
  const row = page.locator(`[data-user-row="${email}"]`);
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: email }).click();
  await expect(page.locator(`[data-user-detail="${email}"]`)).toBeVisible();
}

test('the admin, signed in with a passkey, goes from the account menu straight into the console', async ({ browser }) => {
  for (const viewport of [{ width: 1366, height: 768 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ baseURL: ORIGIN, viewport });
    await asNewVisitor(context);
    await context.addCookies(adminCookies);
    const page = await context.newPage();
    await openStudio(page);
    const menu = await openAccountMenu(page);
    // The admin's passkey is in the menu's list too.
    await expect(menu.locator('[data-passkey-count]')).toHaveText('1');
    await menu.locator('[data-admin-console-link]').click();
    await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-admin-email]')).toHaveText(ADMIN_EMAIL);
    for (const section of ['orders', 'users', 'security'] as const) {
      await page.locator(`[data-admin-nav="${section}"]`).click();
      await expect(page.locator(`[data-admin-section="${section}"]`)).toBeVisible();
    }
    // The way back to the studio: the same account menu as everywhere else (D-204); on a phone, the app shell's You tab holds it (D-229).
    if (viewport.width < 600) {
      await page.locator('[data-shell-tab="you"]').click();
      await page.locator('.sh-you [data-account-place="studio"]').click();
    } else {
      await page.locator('[data-profile-button]').click();
      await page.locator('[data-site-account-menu] [data-account-place="studio"]').click();
    }
    await expect(page).toHaveURL(/\/studio/);
    await context.close();
  }
});

test('a non-admin gets Page not found at /admin and a refusal from every admin API', async ({ page }) => {
  // Signed out.
  await page.goto('/admin');
  await expect(page.locator('[data-not-found]')).toBeVisible();
  // The site's own "Page not found", bar and footer and all (D-231).
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page.locator('[data-site-footer]')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  for (const route of ROUTES) {
    const response = route.method === 'GET'
      ? await page.request.get(`/api/admin${route.path}`)
      : await page.request.post(`/api/admin${route.path}`, { headers: { Origin: ORIGIN }, data: {} });
    expect(response.status(), `${route.method} ${route.path} signed out`).toBe(401);
  }

  // Signed in as anyone else.
  await member(page, 'nonadmin');
  await page.goto('/admin');
  await expect(page.locator('[data-not-found]')).toBeVisible();
  await expect(page.locator('[data-admin-console]')).toHaveCount(0);
  for (const route of ROUTES) {
    const response = route.method === 'GET'
      ? await page.request.get(`/api/admin${route.path}`)
      : await page.request.post(`/api/admin${route.path}`, { headers: { Origin: ORIGIN }, data: {} });
    expect(response.status(), `${route.method} ${route.path}`).toBe(403);
    expect(response.headers()['cache-control']).toContain('no-store');
  }
});

test('the admin searches, changes a plan, and the account has Pro after a refresh', async ({ page, browser }) => {
  const email = await member(page, 'upgrade');
  await openStudio(page);
  let menu = await openAccountMenu(page);
  await expect(menu.locator('[data-plan]')).toHaveText('Free');

  const admin = await adminPage(browser);
  await openUser(admin.page, email);
  const form = admin.page.locator('[data-plan-form]');
  await form.getByLabel('Pro', { exact: true }).check();
  await form.getByRole('button', { name: 'Save plan' }).click();
  await expect(admin.page.locator('[data-admin-status="user"]')).toHaveText('Plan changed to Pro.');
  await expect(admin.page.locator('[data-fact="plan"]')).toContainText('Pro');

  await page.reload();
  await page.waitForSelector('canvas', { timeout: 30_000 });
  menu = await openAccountMenu(page);
  await expect(menu.locator('[data-plan]')).toHaveText('Pro');
  await page.keyboard.press('Escape');
  await page.getByTitle(/^Export \(/).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
  await expect(page.locator('[data-watermark-note]')).toHaveCount(0);
  await admin.context.close();
});

test('a suspended account is signed out and cannot sign in; reinstated, it can', async ({ page, browser }) => {
  const email = await member(page, 'suspend');
  const admin = await adminPage(browser);
  await openUser(admin.page, email);
  await admin.page.locator('[data-action="suspend"]').click();
  const dialog = admin.page.getByRole('dialog', { name: 'Suspend this account?' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Reason').fill('Spam reported by three people');
  await dialog.getByRole('button', { name: 'Suspend' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(admin.page.locator('[data-fact="status"]')).toContainText('Suspended');

  expect(await sessionOf(page.request)).toBeNull();
  const since = Date.now() - 1000;
  await askForCode(page.request, email);
  const otp = await codeFor(page.request, email, since).catch(() => '000000');
  const refused = await page.request.post('/api/auth/sign-in/email-otp', { headers: { Origin: ORIGIN }, data: { email, otp } });
  expect(refused.status()).toBe(403);
  expect(await sessionOf(page.request)).toBeNull();

  await admin.page.locator('[data-action="reinstate"]').click();
  await expect(admin.page.locator('[data-admin-status="user"]')).toHaveText('Reinstated. They can sign in again.');
  await expect(admin.page.locator('[data-fact="status"]')).toHaveText('Active');
  await admin.context.close();
});

test('sign out everywhere ends the account’s sessions', async ({ page, browser }) => {
  const email = await member(page, 'signout');
  expect(await sessionOf(page.request)).not.toBeNull();
  const admin = await adminPage(browser);
  await openUser(admin.page, email);
  await expect(admin.page.locator('[data-fact="sessions"]')).toHaveText('1 device');
  await admin.page.locator('[data-action="sign-out"]').click();
  const dialog = admin.page.getByRole('dialog', { name: 'Sign out everywhere?' });
  await dialog.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(admin.page.locator('[data-admin-status="user"]')).toHaveText('Signed out on every device.');
  await expect(admin.page.locator('[data-fact="sessions"]')).toHaveText('0 devices');
  expect(await sessionOf(page.request)).toBeNull();
  await admin.context.close();
});

test('delete asks for the email typed out, then deletes the account', async ({ page, browser }) => {
  const email = await member(page, 'remove');
  const admin = await adminPage(browser);
  await openUser(admin.page, email);
  await admin.page.locator('[data-action="delete"]').click();
  const dialog = admin.page.getByRole('dialog', { name: 'Delete this account?' });
  const button = dialog.getByRole('button', { name: 'Delete for good' });
  await expect(button).toBeDisabled();
  await dialog.getByLabel('Email address').fill('someone.else@example.test');
  await expect(button).toBeDisabled();
  await dialog.getByLabel('Email address').fill(email);
  await button.click();
  await expect(admin.page.getByRole('heading', { name: 'Account deleted' })).toBeVisible();
  expect(await sessionOf(page.request)).toBeNull();

  await admin.page.locator('[data-admin-nav="users"]').click();
  await admin.page.locator('[data-user-search]').fill(email);
  await admin.page.getByRole('button', { name: 'Search accounts' }).click();
  await expect(admin.page.locator('[data-user-count]')).toHaveText('No accounts match.');
  await admin.context.close();
});

test('the audit log shows the actions, and filters them', async ({ browser }) => {
  const admin = await adminPage(browser, '#audit');
  const log = admin.page.locator('[data-audit-list]');
  await expect(log).toBeVisible();
  for (const action of ['admin.user.plan-changed', 'admin.user.suspended', 'admin.user.reinstated', 'admin.user.signed-out', 'admin.user.deleted']) {
    await expect(log.locator(`[data-audit-row="${action}"]`).first()).toBeVisible();
  }
  const changed = log.locator('[data-audit-row="admin.user.plan-changed"]').first();
  await expect(changed).toContainText(ADMIN_EMAIL);
  await expect(changed).toContainText('plan:');
  await expect(changed).toContainText('pro');
  // The deleted account's entry keeps that it happened, not who it was.
  await expect(log.locator('[data-audit-row="admin.user.deleted"]').first()).toContainText('A deleted account');

  await admin.page.locator('[data-filter="action"]').selectOption('pricing');
  await admin.page.getByRole('button', { name: 'Filter' }).click();
  await expect(log.locator('[data-audit-row^="admin.user"]')).toHaveCount(0);
  await admin.context.close();
});

test('a price changed in the console shows on /pricing, and resets', async ({ page, browser }) => {
  const admin = await adminPage(browser, '#pricing');
  const field = admin.page.locator('[data-key="pro.monthlyCents"]');
  await expect(field).toHaveValue('3.00');
  await field.fill('0');
  await expect(admin.page.locator('[data-pricing-form]')).toContainText('A paid plan needs a price');
  await field.fill('4.50');
  await expect(admin.page.locator('[data-price-preview]')).toContainText('$4.50');
  await admin.page.getByRole('button', { name: 'Save 1 change' }).click();
  await expect(admin.page.locator('[data-admin-status="pricing"]')).toHaveText('Saved 1 change. The pricing page shows them now.');

  await page.goto('/pricing');
  const pro = page.locator('[data-plan="pro"] [data-amount]');
  await expect(pro).toHaveText('$4.50');
  // The currency selector, with the recorded rates.
  await page.locator('[data-currency]').selectOption('GBP');
  await expect(pro).toHaveText(/^£\d/);
  await expect(page.locator('[data-rates-note]')).toBeVisible();

  await admin.page.getByRole('button', { name: 'Reset to defaults…' }).click();
  const dialog = admin.page.getByRole('dialog', { name: 'Reset every price to the default?' });
  await dialog.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(admin.page.locator('[data-admin-status="pricing"]')).toHaveText('Every price is back to the default.');
  await page.locator('[data-currency]').selectOption('USD');
  await page.reload();
  await expect(page.locator('[data-plan="pro"] [data-amount]')).toHaveText('$3.00');
  await admin.context.close();
});

test('the AI page says the server has AI off, checks the numbers, saves with an audit entry, and resets (D-242)', async ({ browser }) => {
  // Pictures for the decision record, only when asked for: a computer and a phone, at twice the pixels.
  const shots = process.env['ADMIN_AI_SHOTS'];
  const context = await browser.newContext({ baseURL: ORIGIN, ...(shots === undefined ? {} : { deviceScaleFactor: 2 }) });
  await asNewVisitor(context);
  await context.addCookies(adminCookies);
  const page = await context.newPage();
  await page.goto('/admin#ai');
  await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-admin-nav="ai"]')).toHaveAttribute('aria-current', 'page');
  // The local Worker has AI_DESIGN_ENABLED and CAPTIONS_ENABLED at "0": the page says so for each feature.
  for (const feature of ['design', 'change', 'caption', 'subtitles']) {
    await expect(page.locator(`[data-ai-feature="${feature}"] [data-ai-server-off]`)).toHaveText('Switched off on the server; ask your developer.');
  }
  await expect(page.locator('[data-ai-use-plan="free"]')).toBeVisible();
  if (shots !== undefined) await page.screenshot({ path: `${shots}/admin-ai-computer.png`, fullPage: true });

  const cost = page.locator('[data-ai-field="cost.design"]');
  await expect(cost).toHaveValue('10');
  await cost.fill('0');
  await expect(page.locator('[data-ai-form]')).toContainText('Use 1 to 100 credits.');
  await cost.fill('12');
  await page.locator('[data-ai-field="monthly.free"]').fill('40');
  await page.getByRole('checkbox', { name: 'Write a caption' }).uncheck();
  await page.getByRole('button', { name: 'Save 3 changes' }).click();
  await expect(page.locator('[data-admin-status="ai"]')).toHaveText('Saved 3 changes. The studio uses them within a minute.');
  await expect(page.getByRole('checkbox', { name: 'Write a caption' })).not.toBeChecked();
  await expect(page.locator('[data-ai-field="cost.design"]')).toHaveValue('12');

  const log = await page.request.get('/api/admin/audit?action=ai.settings');
  const entries = (await log.json() as { entries: { action: string; before: Record<string, unknown>; after: Record<string, unknown> }[] }).entries;
  expect(entries[0]).toMatchObject({
    action: 'ai.settings.changed',
    before: { 'feature.caption': true, 'cost.design': null, 'monthly.free': null },
    after: { 'feature.caption': false, 'cost.design': 12, 'monthly.free': 40 },
  });

  if (shots !== undefined) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.locator('[data-ai-form]')).toBeVisible();
    await page.screenshot({ path: `${shots}/admin-ai-phone.png`, fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
  }

  await page.getByRole('button', { name: 'Reset to defaults…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Put every AI setting back to the default?' });
  await dialog.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(page.locator('[data-admin-status="ai"]')).toHaveText('Every AI setting is back to the default.');
  await expect(page.locator('[data-ai-field="cost.design"]')).toHaveValue('10');
  await expect(page.getByRole('checkbox', { name: 'Write a caption' })).toBeChecked();
  await context.close();
});

test('the trial starts from /pricing and the studio drops the watermark', async ({ page }) => {
  await member(page, 'trial');
  await page.goto('/pricing');
  await expect(page.locator('[data-pricing-loaded]')).toBeVisible();
  await page.locator('[data-start-trial]').click();
  await expect(page.locator('[data-trial-result="started"]')).toBeVisible();

  await openStudio(page, '/studio?template=pop-float&aspect=1:1&frozen=1500');
  const menu = await openAccountMenu(page);
  await expect(menu.locator('[data-plan]')).toHaveText(/^Pro trial, until /);
  await page.keyboard.press('Escape');
  await page.getByTitle(/^Export \(/).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();
  await expect(page.locator('[data-watermark-note]')).toHaveCount(0);
});

test('the passkeys and recovery codes panel: one passkey warns, the last cannot go, codes are shown once', async ({ browser }) => {
  const admin = await adminPage(browser, '#security');
  await expect(admin.page.locator('[data-security-warning]')).toContainText('You have only one passkey.');
  await expect(admin.page.locator('[data-passkey-count]')).toContainText('You have 1 passkey.');
  await expect(admin.page.locator('[data-passkey-row]').getByRole('button', { name: /^Remove/ })).toBeDisabled();
  // The server refuses it too.
  const keys = await (await admin.page.request.get('/api/auth/passkey/list-user-passkeys')).json() as { id: string }[];
  const last = await admin.page.request.post('/api/auth/passkey/delete-passkey', { headers: { Origin: ORIGIN }, data: { id: keys[0]?.id } });
  expect(last.status()).toBe(403);
  expect((await last.json() as { code: string }).code).toBe('LAST_PASSKEY');

  await expect(admin.page.locator('[data-codes-left]')).toHaveText('You have no recovery codes yet.');
  await admin.page.locator('[data-make-codes]').click();
  await admin.page.getByRole('dialog', { name: 'Make recovery codes?' }).getByRole('button', { name: 'Make codes' }).click();
  const shown = admin.page.locator('[data-recovery-codes] li');
  await expect(shown).toHaveCount(10);
  recoveryCodes = await shown.allTextContents();
  for (const code of recoveryCodes) expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
  const download = admin.page.waitForEvent('download');
  await admin.page.locator('[data-download-codes]').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('q-motion-studio-admin-recovery-codes.txt');
  const text = readFileSync(await file.path(), 'utf8');
  for (const code of recoveryCodes) expect(text).toContain(code);
  await admin.page.locator('[data-codes-saved]').click();
  // Never shown again: only how many are left.
  await expect(admin.page.locator('[data-codes-left]')).toContainText('10 of 10 left');
  await expect(admin.page.locator('[data-recovery-codes]')).toHaveCount(0);
  const security = await (await admin.page.request.get('/api/admin/security')).text();
  expect(security).not.toContain(recoveryCodes[0]);

  await admin.page.locator('[data-admin-nav="audit"]').click();
  await expect(admin.page.locator('[data-audit-row="admin.recovery-codes.created"]').first()).toBeVisible();
  const mail = await (await admin.page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(ADMIN_EMAIL)}`)).json() as { messages: { subject: string }[] };
  expect(mail.messages.map((m) => m.subject)).toContain('New admin recovery codes were made');
  await admin.context.close();
});

test('signed in by a code, a recovery code gets in once and asks for a new passkey first', async ({ browser }) => {
  const context = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(context);
  const page = await context.newPage();
  // A new device, with no passkey on it: the old ones are "lost".
  await authenticator(context, page);
  await signInByApi(page, ADMIN_EMAIL);
  await page.goto('/admin');
  const gate = page.locator('[data-admin-gate="passkey-required"]');
  await expect(gate).toBeVisible();
  await gate.locator('[data-recovery-code]').fill('AAAA-BBBB-CCCC');
  await gate.getByRole('button', { name: 'Use recovery code' }).click();
  await expect(gate.getByRole('alert')).toHaveText('That recovery code does not work. Check it, or use another.');
  await gate.locator('[data-recovery-code]').fill((recoveryCodes[0] ?? '').toLowerCase());
  await gate.getByRole('button', { name: 'Use recovery code' }).click();

  const fresh = page.locator('[data-admin-gate="new-passkey"]');
  await expect(fresh).toBeVisible();
  await expect(fresh.locator('[data-codes-left]')).toContainText('9 recovery codes are left.');
  // Nothing else is open to this session.
  const overview = await page.request.get('/api/admin/overview');
  expect((await overview.json() as { code: string }).code).toBe('NEW_PASSKEY_REQUIRED');
  await fresh.locator('[data-add-new-passkey]').click();
  await fresh.locator('[data-passkey-sign-in]').click();
  await expect(page.locator('[data-admin-console]')).toBeVisible({ timeout: 20_000 });
  // Two passkeys now: no more warning.
  await expect(page.locator('[data-security-warning]')).toHaveCount(0);

  await page.locator('[data-admin-nav="audit"]').click();
  await expect(page.locator('[data-audit-row="admin.recovery-code.used"]').first()).toBeVisible();
  await expect(page.locator('[data-audit-row="admin.passkey.added"]').first()).toBeVisible();
  const mail = await (await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(ADMIN_EMAIL)}`)).json() as { messages: { subject: string }[] };
  const subjects = mail.messages.map((m) => m.subject);
  expect(subjects).toContain('A recovery code was used on your admin account');
  expect(subjects).toContain('A passkey was added to your admin account');
  await context.close();
});

test('a sign-in older than 10 minutes is asked for the passkey again before a change', async ({ page, browser }) => {
  const email = await member(page, 'stale');
  const admin = await adminPage(browser);
  const { cdp, authenticatorId } = await authenticator(admin.context, admin.page);
  await cdp.send('WebAuthn.addCredential', { authenticatorId, credential: adminCredential as never });
  const aged = await admin.page.request.post('/api/dev/age-session?minutes=11');
  expect(await aged.json()).toEqual({ ok: true });

  // The server refuses the change itself; the console's check is only for show.
  const id = (await sessionOf(page.request))?.user.id ?? '';
  const direct = await admin.page.request.post(`/api/admin/users/${id}/plan`, { headers: { Origin: ORIGIN }, data: { plan: 'pro' } });
  expect(direct.status()).toBe(403);
  expect((await direct.json() as { code: string }).code).toBe('SESSION_NOT_FRESH');

  await openUser(admin.page, email);
  const form = admin.page.locator('[data-plan-form]');
  await form.getByLabel('Pro', { exact: true }).check();
  await form.getByRole('button', { name: 'Save plan' }).click();
  // Only the passkey will do: no emailed code, no Google.
  const confirm = admin.page.getByRole('dialog', { name: 'Confirm it is you' });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('use your passkey again');
  await expect(admin.page.locator('[data-sign-in-sheet]')).toHaveCount(0);
  await confirm.getByRole('button', { name: 'Use my passkey' }).click();
  await expect(admin.page.locator('[data-admin-status="user"]')).toHaveText('Plan changed to Pro.');
  await admin.context.close();
});
