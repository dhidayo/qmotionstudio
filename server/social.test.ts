import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCIAL_PART_BYTES } from '../src/social/rules';
import { AUTH_BASE_PATH } from './auth';
import { handleApi, runScheduled } from './app';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Posting to connected social media accounts (D-226), through the Worker's
 * own `handleApi` on an in-memory D1 and R2, with every platform's API a
 * stand-in `fetch`: off is 404 for everyone; signed out is refused; another
 * person's accounts, files and posts are not found; tokens are stored sealed
 * and never sent to the browser; and everything goes with the account. Every
 * address is an example.test one.
 */

const ORIGIN = 'http://localhost:8787';
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i * 7 + 3)));
type TestEnv = Env & { DB: ReturnType<typeof memoryD1>; MEDIA: MemoryR2 };

function devEnv(extra: Partial<Record<keyof Env, string>> = {}): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  return {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'localhost',
    EMAIL_FROM: 'Test sender <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
    MEDIA: memoryR2(),
    ...extra,
  } as TestEnv;
}

const ON = { SOCIAL_POSTING: 'on', SOCIAL_TOKEN_KEY: KEY, X_CLIENT_ID: 'x-client', X_CLIENT_SECRET: 'x-secret' };

/** Every request to a platform comes here; anything not handled is refused, so nothing reaches the network. */
type Platform = (url: string, init: RequestInit) => Response | null;
let platform: Platform = () => null;
const platformCalls: string[] = [];

beforeEach(() => {
  platform = () => null;
  platformCalls.length = 0;
  vi.stubGlobal('fetch', (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    platformCalls.push(`${init.method ?? 'GET'} ${url}`);
    const answer = platform(url, init);
    return answer === null ? Promise.reject(new TypeError('offline in tests')) : Promise.resolve(answer);
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array; origin?: string | null };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.77' };
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  if (origin !== null) headers['Origin'] = origin;
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) headers['Content-Type'] = 'application/octet-stream';
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes !== undefined ? new Uint8Array(init.bytes) : undefined;
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'), headers, ...(body === undefined ? {} : { body }),
  }), env, runtime);
  await Promise.all(pending.splice(0));
  return response;
}

async function signIn(env: TestEnv, email: string): Promise<string> {
  visitor += 1;
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-dev-client-ip': `198.51.100.${String(visitor % 250)}` };
  await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/email-otp/send-verification-otp`, {
    method: 'POST', headers: { ...headers, 'x-captcha-response': TEST_TOKEN }, body: JSON.stringify({ email, type: 'sign-in' }),
  }), env, runtime);
  await Promise.all(pending.splice(0));
  const mail = await env.DB.prepare('SELECT subject FROM dev_mailbox WHERE recipient = ? ORDER BY at DESC').bind(email).first<{ subject: string }>();
  const otp = /^(\d{6}) /.exec(mail?.subject ?? '')?.[1] ?? '';
  const response = await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/sign-in/email-otp`, { method: 'POST', headers, body: JSON.stringify({ email, otp }) }), env, runtime);
  expect(response.status, await response.clone().text()).toBe(200);
  return (response.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';
}

const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** X, as far as connecting and posting a picture go. */
function fakeX(user = { id: 'x-user-1', username: 'ada_example' }): Platform {
  return (url) => {
    if (url === 'https://api.x.com/2/oauth2/token') return json({ access_token: 'x-access-SECRET', refresh_token: 'x-refresh-SECRET', expires_in: 7200 });
    if (url === 'https://api.x.com/2/users/me') return json({ data: user });
    if (url === 'https://api.x.com/2/oauth2/revoke') return json({ revoked: true });
    if (url.endsWith('/media/upload/initialize')) return json({ data: { id: 'media-77' } });
    if (url.endsWith('/append')) return new Response(null, { status: 204 });
    if (url.endsWith('/finalize')) return json({ data: { id: 'media-77' } });
    if (url === 'https://api.x.com/2/tweets') return json({ data: { id: 'tweet-5' } });
    return null;
  };
}

/** Connects an X account for the cookie's person, the whole way round. */
async function connectX(env: TestEnv, cookie: string): Promise<string> {
  platform = fakeX();
  const started = await call(env, '/api/social/connect/x', { method: 'POST', cookie });
  expect(started.status, await started.clone().text()).toBe(200);
  const { url } = await started.json() as { url: string };
  const state = new URL(url).searchParams.get('state') ?? '';
  const back = await call(env, `/api/social/callback/x?state=${encodeURIComponent(state)}&code=the-code`, { cookie, origin: null });
  expect(back.status).toBe(302);
  expect(back.headers.get('Location')).toBe(`${ORIGIN}/account?social=connected#connected-accounts`);
  const list = await (await call(env, '/api/social/accounts', { cookie })).json() as { accounts: { id: string }[] };
  return list.accounts.at(-1)?.id ?? '';
}

async function upload(env: TestEnv, cookie: string, bytes: Uint8Array, type = 'image/png'): Promise<string> {
  const started = await call(env, '/api/social/media', { cookie, json: { type, size: bytes.byteLength } });
  expect(started.status, await started.clone().text()).toBe(201);
  const { id } = await started.json() as { id: string };
  const parts: unknown[] = [];
  for (let n = 1, at = 0; at < bytes.byteLength; n += 1, at += SOCIAL_PART_BYTES) {
    const put = await call(env, `/api/social/media/${id}/parts/${String(n)}`, { method: 'PUT', cookie, bytes: bytes.slice(at, at + SOCIAL_PART_BYTES) });
    expect(put.status).toBe(200);
    parts.push(await put.json());
  }
  const done = await call(env, `/api/social/media/${id}/complete`, { cookie, json: { parts } });
  expect(done.status, await done.clone().text()).toBe(201);
  return id;
}

describe('the switch (D-226)', () => {
  it('is 404 for everyone, signed in or not, until SOCIAL_POSTING is "on"', async () => {
    const env = devEnv({ SOCIAL_TOKEN_KEY: KEY, X_CLIENT_ID: 'x', X_CLIENT_SECRET: 'y' });
    expect((await call(env, '/api/social/status')).status).toBe(404);
    const cookie = await signIn(env, 'ada@example.test');
    for (const [path, method] of [['/api/social/status', 'GET'], ['/api/social/accounts', 'GET'], ['/api/social/connect/x', 'POST'], ['/api/social/posts', 'POST']] as const) {
      expect((await call(env, path, { method, cookie })).status).toBe(404);
    }
  });

  it('is 404 with "on" but no token key, or no platform with both its id and secret', async () => {
    for (const extra of [{ SOCIAL_POSTING: 'on', X_CLIENT_ID: 'x', X_CLIENT_SECRET: 'y' }, { SOCIAL_POSTING: 'on', SOCIAL_TOKEN_KEY: KEY, X_CLIENT_ID: 'x' }, { ...ON, SOCIAL_POSTING: 'yes' }]) {
      const env = devEnv(extra);
      const cookie = await signIn(env, 'ada@example.test');
      expect((await call(env, '/api/social/status', { cookie })).status).toBe(404);
    }
  });

  it('when on, says which platforms can be connected, and only those', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const status = await call(env, '/api/social/status', { cookie });
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ on: true, platforms: ['x'] });
    expect((await call(env, '/api/social/connect/linkedin', { method: 'POST', cookie })).status).toBe(404);
  });

  it('while SOCIAL_TESTERS is set, answers testers only; everyone else gets 404', async () => {
    const env = devEnv({ ...ON, SOCIAL_TESTERS: ' Tester@Example.test , other@example.test' });
    const tester = await signIn(env, 'tester@example.test');
    const stranger = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/social/status', { cookie: tester })).status).toBe(200);
    expect((await call(env, '/api/social/status', { cookie: stranger })).status).toBe(404);
    expect((await call(env, '/api/social/accounts', { cookie: stranger })).status).toBe(404);
  });
});

describe('signed out (D-226)', () => {
  it('is refused on every route', async () => {
    const env = devEnv(ON);
    expect((await call(env, '/api/social/status')).status).toBe(401);
    expect((await call(env, '/api/social/accounts')).status).toBe(401);
    expect((await call(env, '/api/social/connect/x', { method: 'POST' })).status).toBe(401);
    expect((await call(env, '/api/social/callback/x?state=abc&code=def', { origin: null })).status).toBe(401);
    expect((await call(env, '/api/social/posts', { json: {} })).status).toBe(401);
    expect(platformCalls).toEqual([]);
  });

  it('changes need the site as their origin', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/social/connect/x', { method: 'POST', cookie, origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect((await call(env, '/api/social/connect/x', { method: 'POST', cookie, origin: null })).status).toBe(403);
  });
});

describe('connecting an account (D-226)', () => {
  it('stores the tokens sealed, and never sends them to the browser', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const id = await connectX(env, cookie);
    const row = env.DB.sqlite.prepare('SELECT tokens, name FROM social_account WHERE id = ?').get(id) as { tokens: string; name: string };
    expect(row.name).toBe('@ada_example');
    expect(row.tokens).not.toContain('SECRET');
    const listed = await (await call(env, '/api/social/accounts', { cookie })).text();
    expect(listed).toContain('@ada_example');
    expect(listed).not.toContain('SECRET');
    expect(listed).not.toContain('tokens');
    // The PKCE verifier went with the code.
    const token = platformCalls.find((line) => line.includes('/oauth2/token'));
    expect(token).toBeDefined();
  });

  it('refuses a state started by someone else, and keeps nothing', async () => {
    const env = devEnv(ON);
    const ada = await signIn(env, 'ada@example.test');
    const grace = await signIn(env, 'grace@example.test');
    platform = fakeX();
    const { url } = await (await call(env, '/api/social/connect/x', { method: 'POST', cookie: ada })).json() as { url: string };
    const state = new URL(url).searchParams.get('state') ?? '';
    const back = await call(env, `/api/social/callback/x?state=${encodeURIComponent(state)}&code=c`, { cookie: grace, origin: null });
    expect(back.headers.get('Location')).toContain('social=failed');
    // Used up: not even its own person can use it now.
    const again = await call(env, `/api/social/callback/x?state=${encodeURIComponent(state)}&code=c`, { cookie: ada, origin: null });
    expect(again.headers.get('Location')).toContain('social=failed');
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM social_account').get()).toEqual({ n: 0 });
    expect(platformCalls.some((line) => line.includes('oauth2/token'))).toBe(false);
  });

  it('says "cancelled" when the person said no at the platform', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const { url } = await (await call(env, '/api/social/connect/x', { method: 'POST', cookie })).json() as { url: string };
    const state = new URL(url).searchParams.get('state') ?? '';
    const back = await call(env, `/api/social/callback/x?state=${encodeURIComponent(state)}&error=access_denied`, { cookie, origin: null });
    expect(back.headers.get('Location')).toBe(`${ORIGIN}/account?social=cancelled#connected-accounts`);
  });
});

describe('another person’s accounts, files and posts (D-226)', () => {
  it('are not found', async () => {
    const env = devEnv(ON);
    const ada = await signIn(env, 'ada@example.test');
    const grace = await signIn(env, 'grace@example.test');
    const adaAccount = await connectX(env, ada);
    const adaMedia = await upload(env, ada, new Uint8Array(100).fill(7));
    expect((await (await call(env, '/api/social/accounts', { cookie: grace })).json() as { accounts: unknown[] }).accounts).toEqual([]);
    expect((await call(env, `/api/social/accounts/${adaAccount}`, { method: 'DELETE', cookie: grace })).status).toBe(404);
    expect((await call(env, `/api/social/media/${adaMedia}`, { method: 'DELETE', cookie: grace })).status).toBe(404);
    // Grace's own account, Ada's file; and Ada's account, Grace's post.
    const graceAccount = await connectX(env, grace);
    expect((await call(env, '/api/social/posts', { cookie: grace, json: { mediaId: adaMedia, accountIds: [graceAccount], caption: 'Hi' } })).status).toBe(404);
    const graceMedia = await upload(env, grace, new Uint8Array(50).fill(1));
    expect((await call(env, '/api/social/posts', { cookie: grace, json: { mediaId: graceMedia, accountIds: [adaAccount], caption: 'Hi' } })).status).toBe(404);
    const posted = await call(env, '/api/social/posts', { cookie: ada, json: { mediaId: adaMedia, accountIds: [adaAccount], caption: 'Hi' } });
    const { posts } = await posted.json() as { posts: { id: string }[] };
    expect((await call(env, `/api/social/posts/${posts[0]?.id ?? ''}`, { cookie: grace })).status).toBe(404);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM social_account').get()).toEqual({ n: 2 });
  });
});

describe('posting (D-226)', () => {
  it('sends the file to X, says where the post is, and deletes the file', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const account = await connectX(env, cookie);
    const media = await upload(env, cookie, new Uint8Array(SOCIAL_PART_BYTES + 10).fill(9));
    const posted = await call(env, '/api/social/posts', { cookie, json: { mediaId: media, accountIds: [account], caption: 'Made it' } });
    expect(posted.status, await posted.clone().text()).toBe(201);
    const { posts } = await posted.json() as { posts: { status: string; url: string }[] };
    expect(posts[0]).toMatchObject({ status: 'posted', url: 'https://x.com/i/web/status/tweet-5', platform: 'x' });
    expect(env.MEDIA.objects.size).toBe(0);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM social_media').get()).toEqual({ n: 0 });
    // The words are not kept once it is posted.
    expect(env.DB.sqlite.prepare('SELECT caption FROM social_post').get()).toEqual({ caption: null });
  });

  it('records a failure as a plain sentence, with nothing of the platform’s answer', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const account = await connectX(env, cookie);
    const media = await upload(env, cookie, new Uint8Array(10));
    platform = (url) => url.includes('/media/upload') ? new Response('{"detail":"x-access-SECRET is bad"}', { status: 400 }) : null;
    const { posts } = await (await call(env, '/api/social/posts', { cookie, json: { mediaId: media, accountIds: [account], caption: 'x' } })).json() as { posts: { status: string; message: string }[] };
    expect(posts[0]?.status).toBe('failed');
    expect(posts[0]?.message).toBe('X did not accept the request.');
  });

  it('checks what is sent: type, size, words and accounts', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/social/media', { cookie, json: { type: 'text/html', size: 10 } })).status).toBe(415);
    expect((await call(env, '/api/social/media', { cookie, json: { type: 'video/mp4', size: 10 ** 12 } })).status).toBe(413);
    expect((await call(env, '/api/social/media', { cookie, json: { type: 'video/mp4', size: -1 } })).status).toBe(400);
    const media = await upload(env, cookie, new Uint8Array(10));
    expect((await call(env, '/api/social/posts', { cookie, json: { mediaId: media, accountIds: [], caption: '' } })).status).toBe(400);
    expect((await call(env, '/api/social/posts', { cookie, json: { mediaId: media, accountIds: ['a'], caption: 'x'.repeat(3000) } })).status).toBe(400);
    expect((await call(env, '/api/social/posts', { cookie, json: { mediaId: media, accountIds: ['a'], privacy: 'friends' } })).status).toBe(400);
  });
});

describe('the signed file address (D-226)', () => {
  it('serves the file without a session while the signature holds, and nothing otherwise', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const media = await upload(env, cookie, new Uint8Array(20).fill(4));
    // The address a post gives Facebook, Instagram or TikTok, made as the post makes it.
    const { signedMediaUrl } = await import('./social/routes');
    const { socialKeys } = await import('./social/crypto');
    const signed = await signedMediaUrl({ appUrl: ORIGIN } as never, await socialKeys(KEY), media, Date.now());
    const path = signed.slice(ORIGIN.length);
    const served = await call(env, path, { origin: null });
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(new Uint8Array(20).fill(4));
    expect((await call(env, path.replace(/s=[^&]+/, 's=AAAA'), { origin: null })).status).toBe(404);
    expect((await call(env, `/api/social/media/${media}/file`, { origin: null })).status).toBe(404);
  });

  it('is 404 when posting is off, even with a good signature', async () => {
    const on = devEnv(ON);
    const cookie = await signIn(on, 'ada@example.test');
    const media = await upload(on, cookie, new Uint8Array(5));
    const { signedMediaUrl } = await import('./social/routes');
    const { socialKeys } = await import('./social/crypto');
    const path = (await signedMediaUrl({ appUrl: ORIGIN } as never, await socialKeys(KEY), media, Date.now())).slice(ORIGIN.length);
    const off = { ...on, SOCIAL_POSTING: undefined } as unknown as TestEnv;
    expect((await call(off, path, { origin: null })).status).toBe(404);
  });
});

describe('disconnecting, and the account going (D-226)', () => {
  it('disconnecting withdraws access at X and deletes the tokens', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    const id = await connectX(env, cookie);
    const gone = await call(env, `/api/social/accounts/${id}`, { method: 'DELETE', cookie });
    expect(await gone.json()).toEqual({ ok: true, revoked: true });
    expect(platformCalls).toContain('POST https://api.x.com/2/oauth2/revoke');
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM social_account').get()).toEqual({ n: 0 });
  });

  it('deleting the person’s own account withdraws access and deletes accounts, files and posts', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    await connectX(env, cookie);
    await upload(env, cookie, new Uint8Array(30));
    platformCalls.length = 0;
    expect((await call(env, `${AUTH_BASE_PATH}/delete-user`, { cookie, json: {} })).status).toBe(200);
    expect(platformCalls).toContain('POST https://api.x.com/2/oauth2/revoke');
    for (const table of ['social_account', 'social_media', 'social_post', 'social_oauth_state']) {
      expect(env.DB.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
    expect(env.MEDIA.objects.size).toBe(0);
    expect(env.MEDIA.uploads.size).toBe(0);
  });

  it('the daily job deletes files left unused for an hour', async () => {
    const env = devEnv(ON);
    const cookie = await signIn(env, 'ada@example.test');
    await upload(env, cookie, new Uint8Array(30));
    await runScheduled(env, runtime, Date.now() + 30 * 60_000);
    expect(env.MEDIA.objects.size).toBe(1);
    const report = await runScheduled(env, runtime, Date.now() + 61 * 60_000);
    expect(report.socialFilesDeleted).toBe(1);
    expect(env.MEDIA.objects.size).toBe(0);
  });
});
