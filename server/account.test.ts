import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { AVATAR_MAX_BYTES } from '../src/account/profileRules';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * The profile (D-204), through the Worker's own `handleApi` on an in-memory
 * D1 and R2: the display name, the picture (put, replaced, removed, served),
 * who may see a picture, and the picture going with the account. Every
 * address is an example.test one.
 */

const ORIGIN = 'http://localhost:8787';
type TestEnv = Env & { DB: ReturnType<typeof memoryD1>; MEDIA: MemoryR2 };

function devEnv(): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  return {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'localhost',
    EMAIL_FROM: 'Test sender <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ADMIN_EMAILS: 'admin@example.test',
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
    MEDIA: memoryR2(),
  };
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

type Init = { method?: string; cookie?: string; json?: unknown; text?: string; bytes?: Uint8Array; type?: string; origin?: string | null };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.88' };
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  if (origin !== null) headers['Origin'] = origin;
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined || init.text !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) headers['Content-Type'] = init.type ?? 'image/webp';
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.text ?? (init.bytes !== undefined ? new Uint8Array(init.bytes) : undefined);
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    ...(body === undefined ? {} : { body }),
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

function userOf(env: TestEnv, email: string): { id: string; name: string; email: string; image: string | null } {
  return env.DB.sqlite.prepare('SELECT id, name, email, image FROM "user" WHERE email = ?').get(email) as { id: string; name: string; email: string; image: string | null };
}

async function mailTo(env: TestEnv, email: string): Promise<{ subject: string; text: string }[]> {
  return (await env.DB.prepare('SELECT subject, text FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string }>()).results;
}

/** A WebP's first bytes, and something after them: the server reads the signature, not the picture. */
function webp(seed = 1, size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0x52, 0x49, 0x46, 0x46, size - 8, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20]);
  for (let i = 16; i < size; i += 1) bytes[i] = (i * 31 + seed) % 256;
  return bytes;
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

async function upload(env: TestEnv, cookie: string, bytes = webp(), type = 'image/webp'): Promise<string> {
  const response = await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes, type });
  expect(response.status, await response.clone().text()).toBe(201);
  return (await response.json() as { image: string }).image;
}

/** Grace owns a Team of 10; Ada joins it. */
async function team(env: TestEnv): Promise<{ grace: string; ada: string }> {
  const grace = await signIn(env, 'grace@example.test');
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
    .run('team', 10, new Date(Date.now() + 30 * DAY_MS).toISOString(), 'grace@example.test');
  const sent = await call(env, '/api/team/invites', { cookie: grace, json: { email: 'ada@example.test', role: 'editor' } });
  expect(sent.status, await sent.clone().text()).toBe(201);
  const invite = (await mailTo(env, 'ada@example.test')).filter((m) => m.subject.startsWith('You are invited')).pop();
  const token = /invite=([A-Za-z0-9_-]+)/.exec(invite?.text ?? '')?.[1] ?? '';
  const ada = await signIn(env, 'ada@example.test');
  const accepted = await call(env, '/api/team/accept', { cookie: ada, json: { token } });
  expect(accepted.status, await accepted.clone().text()).toBe(200);
  return { grace, ada };
}

describe('the display name (D-204)', () => {
  it('needs a session, the site as its origin, and a JSON body', async () => {
    const env = devEnv();
    expect((await call(env, '/api/account/profile', { method: 'PATCH', json: { name: 'Ada' } })).status).toBe(401);
    const cookie = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: 'Ada' }, origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect((await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: 'Ada' }, origin: null })).status).toBe(403);
    expect((await call(env, '/api/account/profile', { method: 'POST', cookie, json: { name: 'Ada' } })).status).toBe(405);
    expect(userOf(env, 'ada@example.test').name).toBe('');
  });

  it('is trimmed and kept, and the session says so', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    const response = await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: '  Ada Lovelace  ' } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, name: 'Ada Lovelace' });
    const session = await (await call(env, `${AUTH_BASE_PATH}/get-session`, { cookie })).json() as { user: { name: string } };
    expect(session.user.name).toBe('Ada Lovelace');
  });

  it('refuses an empty name, one too long, control characters, and anything but the name', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    for (const name of ['', '   ', 'A'.repeat(81), 'Ada\nLovelace', 'Ada\u0000', 42]) {
      const response = await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name } });
      expect(response.status, JSON.stringify(name)).toBe(400);
    }
    expect((await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: 'A'.repeat(80) } })).status).toBe(200);
    // The email can never be changed here, even beside a good name.
    const sneaky = await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: 'Ada', email: 'someone@example.test' } });
    expect(sneaky.status).toBe(400);
    expect(userOf(env, 'ada@example.test').email).toBe('ada@example.test');
    expect((await call(env, '/api/account/profile', { method: 'PATCH', cookie, text: 'not json' })).status).toBe(400);
  });

  it('refuses a body too large to be a name', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    const response = await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: 'A'.repeat(5000) } });
    expect(response.status).toBe(413);
  });

  it('is limited: thirty changes in ten minutes', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    let last = 200;
    for (let i = 0; i < 31; i += 1) last = (await call(env, '/api/account/profile', { method: 'PATCH', cookie, json: { name: `Ada ${String(i)}` } })).status;
    expect(last).toBe(429);
  });
});

describe('the picture (D-204)', () => {
  it('needs a session and the site as its origin, to put or remove', async () => {
    const env = devEnv();
    expect((await call(env, '/api/account/avatar', { method: 'PUT', bytes: webp() })).status).toBe(401);
    expect((await call(env, '/api/account/avatar', { method: 'DELETE' })).status).toBe(401);
    const cookie = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes: webp(), origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect((await call(env, '/api/account/avatar', { method: 'DELETE', cookie, origin: 'https://elsewhere.example.test' })).status).toBe(403);
    expect(env.MEDIA.objects.size).toBe(0);
  });

  it('refuses a picture over 512 KB, a type it does not take, and bytes that are not what they say', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes: webp(1, AVATAR_MAX_BYTES + 1) })).status).toBe(413);
    expect((await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes: webp(), type: 'image/svg+xml' })).status).toBe(415);
    expect((await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes: webp(), type: 'text/html' })).status).toBe(415);
    // A PNG said to be a WebP, and text said to be a PNG: the bytes decide.
    expect((await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes: PNG, type: 'image/webp' })).status).toBe(400);
    expect((await call(env, '/api/account/avatar', { method: 'PUT', cookie, bytes: new TextEncoder().encode('<svg onload=alert(1)>'), type: 'image/png' })).status).toBe(400);
    expect(env.MEDIA.objects.size).toBe(0);
    expect(userOf(env, 'ada@example.test').image).toBeNull();
  });

  it('is kept in R2 under the account, its address in the session, and served to its owner', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    const image = await upload(env, cookie);
    const id = userOf(env, 'ada@example.test').id;
    expect(image).toMatch(new RegExp(`^/api/account/avatar/${id}/[0-9a-f]{32}\\.webp$`));
    expect([...env.MEDIA.objects.keys()]).toEqual([`avatars/${id}/${image.split('/').pop() ?? ''}`]);
    const session = await (await call(env, `${AUTH_BASE_PATH}/get-session`, { cookie })).json() as { user: { image: string } };
    expect(session.user.image).toBe(image);
    const served = await call(env, image, { cookie });
    expect(served.status).toBe(200);
    expect(served.headers.get('Content-Type')).toBe('image/webp');
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(served.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(webp());
    // A PNG is kept as a PNG.
    const png = await upload(env, cookie, PNG, 'image/png');
    expect(png).toMatch(/\.png$/);
    expect((await call(env, png, { cookie })).headers.get('Content-Type')).toBe('image/png');
  });

  it('replacing it deletes the old one, whose address then shows nothing', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    const first = await upload(env, cookie, webp(1));
    const second = await upload(env, cookie, webp(2));
    expect(second).not.toBe(first);
    expect(env.MEDIA.objects.size).toBe(1);
    expect((await call(env, first, { cookie })).status).toBe(404);
    expect((await call(env, second, { cookie })).status).toBe(200);
  });

  it('removing it goes back to the default avatar, and deletes it', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    const image = await upload(env, cookie);
    const removed = await call(env, '/api/account/avatar', { method: 'DELETE', cookie });
    expect(removed.status).toBe(200);
    expect(userOf(env, 'ada@example.test').image).toBeNull();
    expect(env.MEDIA.objects.size).toBe(0);
    expect((await call(env, image, { cookie })).status).toBe(404);
    // Removing again is fine.
    expect((await call(env, '/api/account/avatar', { method: 'DELETE', cookie })).status).toBe(200);
  });

  it('never deletes someone else\'s picture, whatever address an account holds', async () => {
    const env = devEnv();
    const ada = await signIn(env, 'ada@example.test');
    const grace = await signIn(env, 'grace@example.test');
    const adaImage = await upload(env, ada);
    // Better Auth's own route for changing the name or picture is switched off.
    const direct = await call(env, `${AUTH_BASE_PATH}/update-user`, { method: 'POST', cookie: grace, json: { image: adaImage } });
    expect(direct.status).toBe(404);
    // Even an address pointing at Ada's picture leaves it alone when Grace removes or replaces hers.
    env.DB.sqlite.prepare('UPDATE "user" SET image = ? WHERE email = ?').run(adaImage, 'grace@example.test');
    expect((await call(env, '/api/account/avatar', { method: 'DELETE', cookie: grace })).status).toBe(200);
    env.DB.sqlite.prepare('UPDATE "user" SET image = ? WHERE email = ?').run(adaImage, 'grace@example.test');
    await upload(env, grace);
    expect((await call(env, adaImage, { cookie: ada })).status).toBe(200);
    expect(env.MEDIA.objects.size).toBe(2);
  });

  it('replaces a Google picture left by a Google sign-in, and never deletes anything for it', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    env.DB.sqlite.prepare('UPDATE "user" SET image = ? WHERE email = ?').run('https://lh3.googleusercontent.com/a/example', 'ada@example.test');
    await upload(env, cookie);
    expect(env.MEDIA.objects.size).toBe(1);
    expect(userOf(env, 'ada@example.test').image).toMatch(/^\/api\/account\/avatar\//);
  });

  it('says where it came from, and remembers an upload or a removal so the Google one is not copied after it (D-212)', async () => {
    const env = devEnv();
    const fetches = vi.fn(() => Promise.reject(new TypeError('offline in tests')));
    vi.stubGlobal('fetch', fetches);
    const cookie = await signIn(env, 'ada@example.test');
    const source = async (): Promise<unknown> => (await (await call(env, '/api/account/profile', { cookie })).json() as { picture: unknown }).picture;
    const chosen = (): unknown => env.DB.sqlite.prepare('SELECT source FROM avatar_source WHERE user_id = ?').get(userOf(env, 'ada@example.test').id);
    expect((await call(env, '/api/account/profile')).status).toBe(401);
    // A Google picture left in `image` is not ours: none. And signing in with a code never copies it.
    env.DB.sqlite.prepare('UPDATE "user" SET image = ? WHERE email = ?').run('https://lh3.googleusercontent.com/a/example', 'ada@example.test');
    await signIn(env, 'ada@example.test');
    expect(fetches).not.toHaveBeenCalled();
    expect(await source()).toBeNull();
    await upload(env, cookie);
    expect(await source()).toBe('upload');
    expect(chosen()).toEqual({ source: 'upload' });
    expect((await call(env, '/api/account/avatar', { method: 'DELETE', cookie })).status).toBe(200);
    expect(await source()).toBeNull();
    expect(chosen()).toEqual({ source: 'removed' });
    // A picture copied from Google says so.
    env.DB.sqlite.prepare('DELETE FROM avatar_source').run();
    const image = await upload(env, cookie);
    env.DB.sqlite.prepare("UPDATE avatar_source SET source = 'google'").run();
    expect(await source()).toBe('google');
    expect(userOf(env, 'ada@example.test').image).toBe(image);
    // The account's choice goes with the account.
    expect((await call(env, `${AUTH_BASE_PATH}/delete-user`, { cookie, json: {} })).status).toBe(200);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM avatar_source').get()).toEqual({ n: 0 });
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests')));
  });

  it('is shown to the team and admins, and to nobody else', async () => {
    const env = devEnv();
    const { grace, ada } = await team(env);
    const image = await upload(env, ada);
    const stranger = await signIn(env, 'stranger@example.test');
    const admin = await signIn(env, 'admin@example.test');
    expect((await call(env, image)).status).toBe(401);
    expect((await call(env, image, { cookie: grace })).status).toBe(200);
    expect((await call(env, image, { cookie: admin })).status).toBe(200);
    const refused = await call(env, image, { cookie: stranger });
    expect(refused.status).toBe(404);
    expect(refused.headers.get('Content-Type')).toContain('application/json');
    // Someone on another team cannot either.
    const other = await signIn(env, 'other-owner@example.test');
    env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
      .run('team', 3, new Date(Date.now() + 30 * DAY_MS).toISOString(), 'other-owner@example.test');
    expect((await call(env, image, { cookie: other })).status).toBe(404);
    // And the team's people carry it, for the team page and the comments panel.
    const answer = await (await call(env, '/api/team', { cookie: grace })).json() as { team: { members: { email: string; image: string | null }[] } };
    expect(answer.team.members.find((m) => m.email === 'ada@example.test')?.image).toBe(image);
  });

  it('goes with the account when the account is deleted', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    await upload(env, cookie);
    expect(env.MEDIA.objects.size).toBe(1);
    const deleted = await call(env, `${AUTH_BASE_PATH}/delete-user`, { cookie, json: {} });
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    expect(env.MEDIA.objects.size).toBe(0);
  });

  it('answers an address that is not a picture with 404', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'ada@example.test');
    expect((await call(env, '/api/account/avatar/abc/not-a-file.svg', { cookie })).status).toBe(404);
    expect((await call(env, '/api/account/elsewhere', { cookie })).status).toBe(404);
  });
});
