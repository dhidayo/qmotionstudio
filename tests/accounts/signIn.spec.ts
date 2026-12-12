import { expect, test } from '@playwright/test';
import {
  ADMIN_EMAIL, ORIGIN, TEST_TOKEN, askForCode, asNewVisitor, codeFor, openAccountMenu, openStudio, sessionOf,
  signInByApi, signInBySheet, skipNameStep, uniqueEmail,
} from './helpers';

/**
 * Signing in, and out, against the Worker (D-187): Better Auth on a local
 * D1, the built app, the dev mailbox for the code.
 */

test.beforeEach(async ({ context }) => { await asNewVisitor(context); });

test('signs in with a code from the email, through the sheet, and the cookie is locked down', async ({ page, context }) => {
  const email = uniqueEmail('code');
  await openStudio(page);
  let menu = await openAccountMenu(page);
  await expect(menu).toContainText('Not signed in');
  await menu.locator('[data-account-sign-in]').click();
  const sheet = page.getByRole('dialog', { name: 'Sign in' });
  await expect(sheet.locator('[data-google]')).toBeVisible();
  await expect(sheet.locator('[data-passkey]')).toBeVisible();
  await signInBySheet(page, email);

  // The menu, still open, now shows the account.
  menu = page.getByRole('dialog', { name: 'Account' });
  await expect(menu).toContainText(email);
  await expect(menu.locator('[data-plan]')).toContainText('Free');
  // The production build has no developer switch.
  await expect(menu.getByRole('button', { name: /test switch/ })).toHaveCount(0);

  const cookie = (await context.cookies(ORIGIN)).find((c) => c.name === 'qms.session_token');
  expect(cookie, 'the session cookie').toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Lax');
  // Plain http locally; on https the cookie is Secure and named __Secure- (server/auth.test.ts).
  expect(cookie?.secure).toBe(false);
  expect(cookie?.path).toBe('/');
  // It expires: thirty days, not a forever cookie.
  expect(cookie?.expires ?? 0).toBeGreaterThan(Date.now() / 1000 + 29 * 86400);
  expect(cookie?.expires ?? Infinity).toBeLessThan(Date.now() / 1000 + 31 * 86400);
  // Script on the page cannot read it.
  expect(await page.evaluate(() => document.cookie)).not.toContain('session_token');

  const session = await sessionOf(page.request);
  expect(session?.user.email).toBe(email);
  expect(session?.user.plan).toBe('free');
  expect(session?.user.role).toBe('user');

  // A reload keeps the session, and `/` goes straight to the studio.
  await page.goto('/');
  await expect(page).toHaveURL(/\/studio/);
});

test('a new account is asked what to call it, and the name is saved to the account (D-205)', async ({ page }) => {
  const email = uniqueEmail('named');
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  const sheet = page.locator('[data-sign-in-sheet]');
  await sheet.getByLabel('Email').fill(email);
  await sheet.locator('[data-send-code]').click();
  await expect(sheet).toHaveAttribute('data-step', 'code');
  await expect(sheet.locator('[data-code-sent-to]')).toHaveText(email);
  // Send a new code: the page and the sheet stay (D-205).
  await sheet.locator('[data-resend]').click();
  await expect(sheet.getByRole('status').filter({ hasText: `A new code is on its way to ${email}.` })).toBeVisible();
  const code = await codeFor(page.request, email, Date.now() - 500);
  expect(code).toMatch(/^\d{6}$/);
  await sheet.getByLabel('Code').fill(code);
  await sheet.locator('[data-verify-code]').click();
  await expect(sheet).toHaveAttribute('data-step', 'name');
  await sheet.getByLabel('Your name').fill('Grace Example');
  await sheet.locator('[data-name-step-save]').click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => (await sessionOf(page.request) as { user: { name?: string } } | null)?.user.name ?? '').toBe('Grace Example');
  await expect(page.locator('[data-profile-button]').first()).toHaveAccessibleName('Account: Grace');
});

test('a wrong code is refused in plain words, and the right one then works', async ({ page }) => {
  const email = uniqueEmail('wrong');
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  const sheet = page.locator('[data-sign-in-sheet]');
  const since = Date.now() - 1000;
  await sheet.getByLabel('Email').fill(email);
  await sheet.locator('[data-send-code]').click();
  const code = await codeFor(page.request, email, since);
  const wrong = code === '000000' ? '111111' : '000000';
  await sheet.getByLabel('Code').fill(wrong);
  await sheet.locator('[data-verify-code]').click();
  await expect(sheet.locator('[data-sign-in-error]')).toHaveText('That code is not right. Check the latest email and try again.');
  await sheet.getByLabel('Code').fill(code);
  await sheet.locator('[data-verify-code]').click();
  // A new account: the sheet asks for a name (D-205), skipped here.
  await skipNameStep(page);
  await expect(sheet).toHaveCount(0);
  expect((await sessionOf(page.request))?.user.email).toBe(email);
});

test('Sign out ends the session on the server and returns to the landing page', async ({ page }) => {
  const email = uniqueEmail('out');
  await signInByApi(page, email);
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-sign-out]').click();
  await menu.locator('[data-sign-out-confirm="sign-out"]').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.lp-hero')).toBeVisible();
  expect(await sessionOf(page.request)).toBeNull();
});

test('Sign out of every device ends the other sessions too', async ({ browser, page }) => {
  const email = uniqueEmail('everywhere');
  await signInByApi(page, email);
  // The same person on a second device.
  const other = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(other);
  const otherPage = await other.newPage();
  await signInByApi(otherPage, email);
  expect((await sessionOf(other.request))?.user.email).toBe(email);

  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-sign-out-everywhere]').click();
  await expect(menu).toContainText('every device');
  await menu.locator('[data-sign-out-confirm="everywhere"]').click();
  await expect(page).toHaveURL(/\/$/);
  expect(await sessionOf(page.request)).toBeNull();
  expect(await sessionOf(other.request)).toBeNull();
  await other.close();
});

test('Delete my account warns, checks it is you with a fresh code, and deletes', async ({ page }) => {
  const email = uniqueEmail('delete');
  await signInByApi(page, email);
  const before = await sessionOf(page.request);
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-delete-account]').click();
  const confirm = page.locator('[data-confirm-dialog="delete-account"]');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('It cannot be undone.');
  await expect(confirm).toContainText('Projects on this device stay on this device.');
  await confirm.getByRole('button', { name: 'Delete my account' }).click();

  // The check: a code to the account's own address, no Google.
  const sheet = page.locator('[data-sign-in-sheet="confirm"]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-google]')).toHaveCount(0);
  await expect(sheet).toContainText(email);
  await signInBySheet(page, email);

  await expect(page).toHaveURL(/\/$/);
  expect(await sessionOf(page.request)).toBeNull();
  // Signing in again with the address makes a new, empty account.
  await signInByApi(page, email);
  const after = await sessionOf(page.request);
  expect(after?.user.id).not.toBe(before?.user.id);
});

test('admin@example.test gets the admin role, and another address does not', async ({ page, browser }) => {
  await signInByApi(page, ADMIN_EMAIL);
  const admin = await sessionOf(page.request);
  expect(admin?.user.role).toBe('admin');
  // An admin, but by an emailed code: the console and its API need a passkey (D-189, tests/accounts/admin.spec.ts).
  expect((await page.request.get('/api/admin/whoami')).status()).toBe(403);
  expect((await page.request.get('/api/auth/admin/list-users')).status()).toBe(403);

  const other = await browser.newContext({ baseURL: ORIGIN });
  await asNewVisitor(other);
  const otherPage = await other.newPage();
  await signInByApi(otherPage, uniqueEmail('someone'));
  expect((await sessionOf(other.request))?.user.role).toBe('user');
  expect((await other.request.get('/api/admin/whoami')).status()).toBe(403);
  expect((await other.request.get('/api/auth/admin/list-users')).status()).toBe(403);
  await other.close();

  // Signed out: 401.
  const anonymous = await browser.newContext({ baseURL: ORIGIN });
  expect((await anonymous.request.get('/api/admin/whoami')).status()).toBe(401);
  await anonymous.close();
});

test('codes are limited per address and per visitor', async ({ page, context }) => {
  const email = uniqueEmail('limit');
  for (let i = 0; i < 3; i++) expect((await askForCode(page.request, email)).status()).toBe(200);
  const fourth = await askForCode(page.request, email);
  expect(fourth.status()).toBe(429);
  expect((await fourth.json() as { code: string }).code).toBe('TOO_MANY_CODES');
  expect(Number(fourth.headers()['retry-after'])).toBeGreaterThan(0);

  // A new visitor, many addresses: the per-visitor limit (five in ten minutes).
  await asNewVisitor(context);
  const statuses: number[] = [];
  for (let i = 0; i < 6; i++) statuses.push((await askForCode(page.request, uniqueEmail(`ip${String(i)}`))).status());
  expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
  expect(statuses[5]).toBe(429);

  // And the sheet says so plainly.
  await asNewVisitor(context);
  for (let i = 0; i < 3; i++) await askForCode(page.request, email.replace('limit', 'limit2'));
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  const sheet = page.locator('[data-sign-in-sheet]');
  await sheet.getByLabel('Email').fill(email.replace('limit', 'limit2'));
  await sheet.locator('[data-send-code]').click();
  await expect(sheet.locator('[data-sign-in-error]')).toContainText('Too many codes for this address');
});

test('a code request without a passing Turnstile check is refused', async ({ page }) => {
  const email = uniqueEmail('captcha');
  const missing = await askForCode(page.request, email, null);
  expect(missing.status()).toBe(403);
  expect((await missing.json() as { code: string }).code).toBe('CAPTCHA_FAILED');
  const empty = await askForCode(page.request, email, '');
  expect(empty.status()).toBe(403);
  const oversized = await askForCode(page.request, email, 'x'.repeat(4096));
  expect(oversized.status()).toBe(403);
  // Nothing was sent.
  const mailbox = await (await page.request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`)).json() as { messages: unknown[] };
  expect(mailbox.messages).toHaveLength(0);
  // And the test token passes, for contrast.
  expect((await askForCode(page.request, email, TEST_TOKEN)).status()).toBe(200);
});

test('Continue with Google goes to Google with state and PKCE', async ({ page }) => {
  let googleUrl: URL | null = null;
  await page.route('https://accounts.google.com/**', async (route) => {
    googleUrl = new URL(route.request().url());
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Google stand-in</title>' });
  });
  await openStudio(page);
  const menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  await page.locator('[data-sign-in-sheet] [data-google]').click();
  await expect.poll(() => googleUrl?.href ?? null).not.toBeNull();
  const url = googleUrl as unknown as URL;
  expect(url.hostname).toBe('accounts.google.com');
  const params = url.searchParams;
  expect(params.get('response_type')).toBe('code');
  expect(params.get('client_id')).toBe('local-development.apps.googleusercontent.com');
  expect(params.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`);
  expect(params.get('state')?.length ?? 0).toBeGreaterThanOrEqual(16);
  expect(params.get('code_challenge_method')).toBe('S256');
  expect(params.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(params.get('scope')).toContain('email');
  // The state is tied to this browser by a signed cookie, so a forged return is refused.
  const back = await page.request.get(`/api/auth/callback/google?code=forged&state=${params.get('state') ?? ''}x`, { maxRedirects: 0 });
  expect(back.status()).toBe(302);
  expect(back.headers()['location']).toContain('error');
});

test('offline, the sheet says so and the studio keeps working', async ({ page, context }) => {
  await openStudio(page);
  let menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  await expect(page.locator('[data-sign-in-sheet]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-sign-in-sheet]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await context.setOffline(true);
  menu = await openAccountMenu(page);
  await menu.locator('[data-account-sign-in]').click();
  const sheet = page.locator('[data-sign-in-sheet]');
  await expect(sheet.locator('[data-offline]')).toContainText("You're offline");
  await expect(sheet.locator('[data-send-code]')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  // The studio is still there and responds.
  await expect(page.locator('canvas').first()).toBeVisible();
  await context.setOffline(false);
});
