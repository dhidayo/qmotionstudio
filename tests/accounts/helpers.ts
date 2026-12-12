import { expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';

/**
 * Shared steps for the accounts tests (D-187), against `wrangler dev`.
 *
 * Every test is its own visitor: the dev build reads `x-dev-client-ip` as
 * the caller's address, so the per-visitor limits of one test never reach
 * another. And its own address, from `uniqueEmail`, for the per-address one.
 */

export const ORIGIN = `http://localhost:${process.env['ACCOUNTS_PORT'] ?? '8787'}`;
/** Cloudflare's dummy token, which the dev build's test secret passes. */
export const TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';
export const ADMIN_EMAIL = 'admin@example.test';

let visitors = 0;

/** A new visitor's address for this context's requests. */
export async function asNewVisitor(context: BrowserContext): Promise<string> {
  visitors += 1;
  const ip = `198.51.100.${String((Date.now() / 1000 + visitors) % 250 | 0)}`;
  await context.setExtraHTTPHeaders({ 'x-dev-client-ip': ip });
  return ip;
}

export function uniqueEmail(label: string): string {
  return `${label}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.test`;
}

type MailboxMessage = { id: string; at: number; recipient: string; subject: string; text: string; code: string | null };

/** The newest code sent to `email` after `since` (ms), waiting for the email to arrive. */
export async function codeFor(request: APIRequestContext, email: string, since = 0): Promise<string> {
  const latest = async (): Promise<string> => {
    const response = await request.get(`/api/dev/mailbox?to=${encodeURIComponent(email)}`);
    const { messages } = await response.json() as { messages: MailboxMessage[] };
    return messages.find((message) => message.at >= since)?.code ?? '';
  };
  await expect.poll(latest, { timeout: 10_000 }).toMatch(/^\d{6}$/);
  return latest();
}

/** Asks for a code by the API, as the sheet does. */
export function askForCode(request: APIRequestContext, email: string, token: string | null = TEST_TOKEN) {
  return request.post('/api/auth/email-otp/send-verification-otp', {
    headers: { Origin: ORIGIN, ...(token === null ? {} : { 'x-captcha-response': token }) },
    data: { email, type: 'sign-in' },
  });
}

/** Signs in by the API, sharing the page's cookies: quicker than the sheet where the sheet is not the point. */
export async function signInByApi(page: Page, email: string): Promise<void> {
  const since = Date.now() - 1000;
  const sent = await askForCode(page.request, email);
  expect(sent.status(), await sent.text()).toBe(200);
  const otp = await codeFor(page.request, email, since);
  const signedIn = await page.request.post('/api/auth/sign-in/email-otp', { headers: { Origin: ORIGIN }, data: { email, otp } });
  expect(signedIn.status(), await signedIn.text()).toBe(200);
}

/** Signs in through the open sheet: email, then the code from the dev mailbox. */
export async function signInBySheet(page: Page, email: string): Promise<void> {
  const sheet = page.locator('[data-sign-in-sheet]');
  await expect(sheet).toBeVisible();
  const since = Date.now() - 1000;
  if (await sheet.getByLabel('Email').count() > 0) await sheet.getByLabel('Email').fill(email);
  await sheet.locator('[data-send-code]').click();
  await expect(sheet).toHaveAttribute('data-step', 'code');
  await expect(sheet.locator('[data-code-sent-to]')).toHaveText(email);
  const code = await codeFor(page.request, email, since);
  await sheet.getByLabel('Code').fill(code);
  await sheet.locator('[data-verify-code]').click();
  await skipNameStep(page);
  await expect(sheet).toHaveCount(0);
}

/** A new account has no name, so the sheet asks for one after a code (D-205): skipped where it is not the point. */
export async function skipNameStep(page: Page): Promise<void> {
  const sheet = page.locator('[data-sign-in-sheet]');
  const step = sheet.locator('[data-name-step]');
  await expect.poll(async () => await sheet.count() === 0 || await step.count() > 0, { timeout: 15_000 }).toBe(true);
  if (await step.count() > 0) await step.locator('[data-name-step-skip]').click();
}

export type SessionBody = { session: { id: string }; user: { id: string; email: string; role: string; plan: string } } | null;

export async function sessionOf(request: APIRequestContext): Promise<SessionBody> {
  const response = await request.get('/api/auth/get-session');
  expect(response.status()).toBe(200);
  return await response.json() as SessionBody;
}

export async function openStudio(page: Page, url = '/studio'): Promise<void> {
  await page.goto(url);
  await expect(page).toHaveURL(/\/studio/);
  await page.waitForSelector('canvas', { timeout: 30_000 });
}

export async function openAccountMenu(page: Page) {
  await page.getByRole('button', { name: 'Account' }).click();
  const menu = page.getByRole('dialog', { name: 'Account' });
  await expect(menu).toBeVisible();
  return menu;
}

/** Collects every Content-Security-Policy refusal on the page, its workers included (they report to the console). */
export function watchCsp(page: Page): string[] {
  const refusals: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (/Content Security Policy|Refused to/i.test(text)) refusals.push(text);
  });
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      console.error(`Refused to load: CSP ${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return refusals;
}
