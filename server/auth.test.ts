import { describe, expect, it } from 'vitest';
import { getMigrations } from 'better-auth/db/migration';
import { AUTH_BASE_PATH, authOptions, createAuth } from './auth';
import { handleApi } from './app';
import { ConfigError, readConfig } from './config';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { testConfig, testDeps } from './test/fixtures';
import { TEST_TOKEN } from './turnstile';

/*
 * Better Auth itself, run in Node on SQLite through the D1 interface (D-187):
 * the same configuration and the same D1 path as the Worker, without starting
 * one. The browser tests (tests/accounts) run the real Worker.
 */

const DEV_ENV = {
  APP_URL: 'http://localhost:8787',
  PASSKEY_RP_ID: 'localhost',
  EMAIL_FROM: 'Test sender <sign-in@example.test>',
  BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
  TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
  ADMIN_EMAILS: 'admin@example.test',
};

function devEnv(): Env & { DB: ReturnType<typeof memoryD1> } {
  const db = memoryD1();
  applyMigrations(db);
  return { ...DEV_ENV, DB: db, ASSETS: { fetch: () => Promise.resolve(new Response('page')) } };
}

describe('the migrations (D-187)', () => {
  it('are exactly the schema Better Auth expects for this configuration', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const { toBeCreated, toBeAdded } = await getMigrations(authOptions(testConfig(), testDeps(db)));
    expect(toBeCreated).toEqual([]);
    expect(toBeAdded).toEqual([]);
  });
});

describe('the settings (D-187)', () => {
  it('start in development with the example values', () => {
    const config = readConfig(devEnv(), true);
    expect(config.origins).toEqual(['http://localhost:8787']);
    expect([...config.adminEmails]).toEqual(['admin@example.test']);
    expect(config.google).toBeNull();
  });

  it('refuse to start production half-configured', () => {
    const env = devEnv();
    expect(() => readConfig({ ...env, BETTER_AUTH_SECRET: 'short' }, true)).toThrow(ConfigError);
    expect(() => readConfig(env, false)).toThrow(/https/);
    const real = { ...env, APP_URL: 'https://studio.example.com', PASSKEY_RP_ID: 'studio.example.com' };
    expect(() => readConfig(real, false)).toThrow(/placeholder/);
    const named = { ...env, APP_URL: 'https://qmotion.app', PASSKEY_RP_ID: 'qmotion.app' };
    expect(() => readConfig(named, false)).toThrow(/RESEND_API_KEY/);
    expect(() => readConfig({ ...named, RESEND_API_KEY: 're_x' }, false)).toThrow(/test key/);
    expect(readConfig({ ...named, RESEND_API_KEY: 're_x', TURNSTILE_SECRET_KEY: '0x4AAAA-real' }, false).appUrl).toBe('https://qmotion.app');
  });
});

async function sendCode(env: Env, email: string, ip: string, token: string | null = TEST_TOKEN): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: 'http://localhost:8787', 'x-dev-client-ip': ip };
  if (token !== null) headers['x-captcha-response'] = token;
  return handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/email-otp/send-verification-otp`, {
    method: 'POST', headers, body: JSON.stringify({ email, type: 'sign-in' }),
  }), env, { dev: true, waitUntil: () => undefined });
}

describe('the Worker’s API, in Node (D-187)', () => {
  const pending: Promise<unknown>[] = [];
  const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };

  it('signs in with an emailed code, makes the account on the Free plan, and gives admin from the list', async () => {
    const env = devEnv();
    const send = await handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/email-otp/send-verification-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787', 'x-captcha-response': TEST_TOKEN, 'x-dev-client-ip': '203.0.113.1' },
      body: JSON.stringify({ email: 'admin@example.test', type: 'sign-in' }),
    }), env, runtime);
    expect(send.status).toBe(200);
    expect(send.headers.get('Cache-Control')).toBe('no-store');
    await Promise.all(pending.splice(0));
    const mail = await env.DB.prepare('SELECT subject FROM dev_mailbox WHERE recipient = ?').bind('admin@example.test').first<{ subject: string }>();
    const code = /^(\d{6}) /.exec(mail?.subject ?? '')?.[1] ?? '';
    expect(code).toMatch(/^\d{6}$/);

    const signIn = await handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/sign-in/email-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787', 'x-dev-client-ip': '203.0.113.1' },
      body: JSON.stringify({ email: 'admin@example.test', otp: code }),
    }), env, runtime);
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    // http locally: not Secure (the https case is below).
    expect(cookie).not.toMatch(/Secure/i);

    const session = await handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/get-session`, {
      headers: { Cookie: cookie.split(';')[0] ?? '' },
    }), env, runtime);
    const body = await session.json() as { user: { email: string; plan: string; role: string; emailVerified: boolean }; session: Record<string, unknown> };
    expect(body.user).toMatchObject({ email: 'admin@example.test', plan: 'free', role: 'admin', emailVerified: true });
    // The session token is in its httpOnly cookie only: never in an answer the page or its developer tools can read.
    expect(body.session).not.toHaveProperty('token');
    expect(await signIn.clone().json()).not.toHaveProperty('token');

    // An admin, but signed in by an emailed code: the console needs a passkey (D-189), and the session says how it began.
    const whoami = await handleApi(new Request('http://localhost:8787/api/admin/whoami', { headers: { Cookie: cookie.split(';')[0] ?? '' } }), env, runtime);
    expect(whoami.status).toBe(403);
    expect(await whoami.json()).toMatchObject({ code: 'PASSKEY_REQUIRED', message: 'The admin console needs a passkey. Sign in with your passkey.' });
    const stored = await env.DB.prepare('SELECT signInMethod FROM session').first<{ signInMethod: string }>();
    expect(stored?.signInMethod).toBe('email-code');
  });

  it('refuses a code request without Turnstile, and the routes it does not use', async () => {
    const env = devEnv();
    expect((await sendCode(env, 'person@example.test', '203.0.113.2', null)).status).toBe(403);
    for (const path of ['/sign-up/email', '/sign-in/email', '/admin/impersonate-user', '/admin/set-role', '/email-otp/reset-password', '/reset-password/abc']) {
      const response = await handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' }, body: '{}',
      }), env, runtime);
      expect(response.status, path).toBe(404);
    }
  });

  it('limits codes per address, and per IP address', async () => {
    const env = devEnv();
    for (let i = 0; i < 3; i++) expect((await sendCode(env, 'limited@example.test', `203.0.113.${10 + i}`)).status).toBe(200);
    const refused = await sendCode(env, 'limited@example.test', '203.0.113.20');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(0);

    for (let i = 0; i < 5; i++) expect((await sendCode(env, `ip${i}@example.test`, '198.51.100.7')).status).toBe(200);
    expect((await sendCode(env, 'ip9@example.test', '198.51.100.7')).status).toBe(429);
    await Promise.all(pending.splice(0));
  });

  it('pauses codes for an address after ten wrong ones in a day, whoever tries them, and a right code clears the count', async () => {
    const env = devEnv();
    const tryCode = (email: string, otp: string, ip: string) => handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/sign-in/email-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787', 'x-dev-client-ip': ip }, body: JSON.stringify({ email, otp }),
    }), env, runtime);
    const codeFor = async (email: string): Promise<string> => {
      await Promise.all(pending.splice(0));
      const mail = await env.DB.prepare('SELECT subject FROM dev_mailbox WHERE recipient = ? ORDER BY at DESC').bind(email).first<{ subject: string }>();
      return /^(\d{6}) /.exec(mail?.subject ?? '')?.[1] ?? '';
    };
    // Tries when no code was sent guess nothing, and do not count.
    for (let i = 0; i < 12; i++) expect((await tryCode('target@example.test', '000000', `198.51.100.${60 + i}`)).status).toBe(400);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sign_in_failure').get()).toEqual({ n: 0 });
    // Real guesses: three wrong tries on each of four codes, from different network addresses.
    let tries = 0;
    for (let round = 0; round < 4 && tries < 10; round++) {
      // A new window for the three-codes-per-address limit each round.
      env.DB.sqlite.prepare('DELETE FROM code_send_limit').run();
      expect((await sendCode(env, 'target@example.test', `198.51.100.${10 + round}`)).status).toBe(200);
      const code = await codeFor('target@example.test');
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < 3 && tries < 10; i++, tries++) expect((await tryCode('target@example.test', wrong, `198.51.100.${30 + tries}`)).status).toBe(400);
    }
    const refused = await tryCode('target@example.test', '000000', '198.51.100.99');
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: 'SIGN_IN_PAUSED' });
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(23 * 3600);
    // No code is sent while paused; another address is not affected.
    env.DB.sqlite.prepare('DELETE FROM code_send_limit').run();
    expect((await sendCode(env, 'target@example.test', '198.51.100.98')).status).toBe(429);
    expect((await sendCode(env, 'other@example.test', '198.51.100.97')).status).toBe(200);
    // The address itself is never stored, only its hash.
    const rows = env.DB.sqlite.prepare('SELECT * FROM sign_in_failure').all() as Record<string, unknown>[];
    expect(JSON.stringify(rows)).not.toContain('target');
    const audit = env.DB.sqlite.prepare("SELECT action FROM audit_log WHERE action = 'auth.code.paused'").all();
    expect(audit).toHaveLength(1);

    // A right code clears the count for an address that was not paused.
    expect((await sendCode(env, 'person@example.test', '192.0.2.50')).status).toBe(200);
    const code = await codeFor('person@example.test');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 2; i++) expect((await tryCode('person@example.test', wrong, `192.0.2.${10 + i}`)).status).toBe(400);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sign_in_failure').get()).toEqual({ n: 2 });
    expect((await tryCode('person@example.test', code, '192.0.2.51')).status).toBe(200);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM sign_in_failure').get()).toEqual({ n: 1 });
  });

  it('refuses a sign-in body larger than signing in needs, before reading it', async () => {
    const env = devEnv();
    const big = await handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/sign-in/email-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787', 'Content-Length': String(200_000) }, body: 'x'.repeat(200_000),
    }), env, runtime);
    expect(big.status).toBe(413);
  });

  it('starts Google with state and PKCE, back to its own callback', async () => {
    const env = { ...devEnv(), GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'secret' };
    const response = await handleApi(new Request(`http://localhost:8787${AUTH_BASE_PATH}/sign-in/social`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
      body: JSON.stringify({ provider: 'google', callbackURL: '/studio' }),
    }), env, runtime);
    const body = await response.json() as { url: string };
    const url = new URL(body.url);
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('state')).toBeTruthy();
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:8787/api/auth/callback/google');
  });
});

describe('cookies on https (D-187)', () => {
  it('are Secure, httpOnly and SameSite=Lax, under the __Secure- prefix', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const deps = testDeps(db);
    const origin = 'https://studio.example.test';
    const auth = createAuth(testConfig({ appUrl: origin, origins: [origin], dev: false }), deps);
    await auth.handler(new Request(`${origin}${AUTH_BASE_PATH}/email-otp/send-verification-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'cf-connecting-ip': '203.0.113.30' },
      body: JSON.stringify({ email: 'secure@example.test', type: 'sign-in' }),
    }));
    await deps.settle();
    const code = /^(\d{6}) /.exec(deps.sent[0]?.subject ?? '')?.[1] ?? '';
    const response = await auth.handler(new Request(`${origin}${AUTH_BASE_PATH}/sign-in/email-otp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'cf-connecting-ip': '203.0.113.30' },
      body: JSON.stringify({ email: 'secure@example.test', otp: code }),
    }));
    expect(response.status).toBe(200);
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('__Secure-qms.session_token=')) ?? '';
    expect(cookie).toMatch(/; Secure/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=2592000/);
  });

  it('a wrong code three times ends the code', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const deps = testDeps(db);
    const auth = createAuth(testConfig(), deps);
    const post = (path: string, body: unknown, ip: string) => auth.handler(new Request(`http://localhost:8787${AUTH_BASE_PATH}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787', 'x-dev-client-ip': ip }, body: JSON.stringify(body),
    }));
    await post('/email-otp/send-verification-otp', { email: 'tries@example.test', type: 'sign-in' }, '203.0.113.40');
    await deps.settle();
    const code = /^(\d{6}) /.exec(deps.sent[0]?.subject ?? '')?.[1] ?? '';
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 3; i++) expect((await post('/sign-in/email-otp', { email: 'tries@example.test', otp: wrong }, `203.0.113.${41 + i}`)).status).toBe(400);
    const late = await post('/sign-in/email-otp', { email: 'tries@example.test', otp: code }, '203.0.113.50');
    expect(late.status).toBe(403);
  });
});
