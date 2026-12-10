import { beforeAll, describe, expect, it, vi } from 'vitest';
import { STORED_COOKIES } from '../src/legal/content/cookies';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { TEST_TOKEN } from './turnstile';

/*
 * Every cookie the server sets is on the Cookies page (D-194, D-187): signed
 * in by a code, asked for a passkey challenge, started signing in with
 * Google, signed out. A cookie the page
 * does not list fails here, so the policy and the server cannot drift apart.
 */

const ORIGIN = 'https://studio.example.test';
const EMAIL = 'cookies@example.test';

type TestEnv = Env & { DB: ReturnType<typeof memoryD1> };

function env(): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  return {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'studio.example.test',
    EMAIL_FROM: 'Q Motion Studio <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ADMIN_EMAILS: 'admin@example.test',
    // Only so Google sign-in starts: its address is built here, and Google is never reached.
    GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-secret',
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
  };
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };

function call(e: Env, path: string, init: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}): Promise<Response> {
  const headers: Record<string, string> = { Origin: ORIGIN, 'x-dev-client-ip': '203.0.113.77', ...init.headers };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  return handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}${path}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  }), e, runtime);
}

/**
 * The cookies a response keeps in the browser, named as the Cookies page
 * names them: without the `__Secure-` a secure connection adds. A cookie
 * sent only to be removed (`Max-Age=0`, as signing out does) keeps nothing.
 */
function names(response: Response): string[] {
  return response.headers.getSetCookie()
    .filter((line) => !/;\s*Max-Age=0(;|$)/i.test(line))
    .map((line) => (line.split('=')[0] ?? '').replace(/^__Secure-/, ''));
}

describe('the cookies the server sets (D-187, D-194)', () => {
  it('are all listed on the Cookies page as strictly necessary', async () => {
    const e = env();
    const seen = new Set<string>();
    await call(e, '/email-otp/send-verification-otp', { body: { email: EMAIL, type: 'sign-in' }, headers: { 'x-captcha-response': TEST_TOKEN } });
    await Promise.all(pending.splice(0));
    const mail = await e.DB.prepare('SELECT subject FROM dev_mailbox WHERE recipient = ? ORDER BY at DESC').bind(EMAIL).first<{ subject: string }>();
    const otp = /^(\d{6}) /.exec(mail?.subject ?? '')?.[1] ?? '';
    const signedIn = await call(e, '/sign-in/email-otp', { body: { email: EMAIL, otp } });
    expect(signedIn.status, await signedIn.clone().text()).toBe(200);
    for (const name of names(signedIn)) seen.add(name);
    const session = signedIn.headers.getSetCookie().map((line) => line.split(';')[0] ?? '').join('; ');

    const challenge = await call(e, '/passkey/generate-authenticate-options');
    expect(challenge.status).toBe(200);
    for (const name of names(challenge)) seen.add(name);
    expect(seen.has('qms.better-auth-passkey')).toBe(true);
    const google = await call(e, '/sign-in/social', { body: { provider: 'google', callbackURL: '/studio' } });
    expect(google.status, await google.clone().text()).toBe(200);
    for (const name of names(google)) seen.add(name);
    expect(seen.has('qms.state')).toBe(true);
    for (const name of names(await call(e, '/sign-out', { body: {}, cookie: session }))) seen.add(name);

    expect(seen.has('qms.session_token')).toBe(true);
    const listed = new Set(STORED_COOKIES.map((cookie) => cookie.name));
    expect([...seen].filter((name) => !listed.has(name))).toEqual([]);
    // httpOnly and Secure on https: scripts on the page can never read the sign-in.
    for (const line of signedIn.headers.getSetCookie()) {
      expect(line.toLowerCase()).toContain('httponly');
      expect(line).toMatch(/^__Secure-/);
    }
  });
});
