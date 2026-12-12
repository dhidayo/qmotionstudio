import { expect, type Page, type Route } from '@playwright/test';

/**
 * A stand-in for the account service (D-187), for the specs that run against
 * Vite alone, where nothing answers `/api`. It answers just enough of Better
 * Auth's routes for the sign-in sheet's code path: send a code, sign in with
 * `123456`, and the session after. The real service is tested against
 * `wrangler dev` (tests/accounts).
 */

export const FAKE_CODE = '123456';

export type FakeAuth = {
  /** Whether a session exists now. */
  readonly signedIn: () => boolean;
  /** The codes asked for, by address. */
  readonly codesSentTo: string[];
};

function json(route: Route, status: number, body: unknown): Promise<void> {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

export async function fakeAuth(page: Page, options: { signedIn?: boolean; email?: string } = {}): Promise<FakeAuth> {
  let session = options.signedIn === true ? (options.email ?? 'tester@example.test') : null;
  const codesSentTo: string[] = [];
  await page.route('**/api/auth/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/auth', '');
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    switch (path) {
      case '/get-session':
        return json(route, 200, session === null ? null : {
          session: { id: 's1', expiresAt: new Date(Date.now() + 864e5).toISOString() },
          user: { id: 'u1', email: session, name: '', plan: 'free', planEndsAt: null, role: 'user' },
        });
      case '/email-otp/send-verification-otp':
        codesSentTo.push(String(body['email']));
        return json(route, 200, { success: true });
      case '/sign-in/email-otp':
        if (body['otp'] !== FAKE_CODE) return json(route, 400, { code: 'INVALID_OTP', message: 'Invalid OTP' });
        session = String(body['email']);
        return json(route, 200, { token: 't', user: { id: 'u1', email: session } });
      case '/sign-out':
      case '/revoke-sessions':
        session = null;
        return json(route, 200, { success: true });
      default:
        return json(route, 404, { code: 'NOT_FOUND' });
    }
  });
  return { signedIn: () => session !== null, codesSentTo };
}

/**
 * Signs in through the sheet that is open, by email and code. This stand-in's
 * account has no name, so the sheet then asks for one (D-205): skipped here,
 * where the name is not the point (landing.spec.ts tests the step itself).
 */
export async function signInByCode(page: Page, email = 'tester@example.test'): Promise<void> {
  const sheet = page.locator('[data-sign-in-sheet]');
  await sheet.getByLabel('Email').fill(email);
  await sheet.locator('[data-send-code]').click();
  await sheet.getByLabel('Code').fill(FAKE_CODE);
  await sheet.locator('[data-verify-code]').click();
  await skipNameStep(page);
}

/** After a sign-in: the sheet's "What should we call you?" skipped, if it asked. */
export async function skipNameStep(page: Page): Promise<void> {
  const sheet = page.locator('[data-sign-in-sheet]');
  const step = sheet.locator('[data-name-step]');
  await expect.poll(async () => await sheet.count() === 0 || await step.count() > 0, { timeout: 10_000 }).toBe(true);
  if (await step.count() > 0) await step.locator('[data-name-step-skip]').click();
}
