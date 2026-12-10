import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CLOUD_PART_BYTES } from '../src/cloud/rules';
import { GB } from '../src/plans/catalogue';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import { mediaKey, r2CloudStorage } from './cloud/store';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Cloud save (D-195), through the Worker's own `handleApi` on Better Auth's
 * real D1 path, with R2 in memory: the session on every route, the owner on
 * every row and object, the plan's storage and versions, conflicts kept on
 * both sides, and deleting a project or the whole account.
 */

const ORIGIN = 'http://localhost:8787';
const USER = 'user@example.test';
const OTHER = 'other.user@example.test';

type TestEnv = Env & { DB: ReturnType<typeof memoryD1>; MEDIA: MemoryR2 };

function devEnv(withBucket = true): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  const env = {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'localhost',
    EMAIL_FROM: 'Q Motion Studio <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ADMIN_EMAILS: 'admin@example.test',
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
    ...(withBucket ? { MEDIA: memoryR2() } : {}),
  };
  return env as TestEnv;
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;
async function settle(): Promise<void> { await Promise.all(pending.splice(0)); }

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array; type?: string; kind?: string; origin?: string | null };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.10' };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) headers['Content-Type'] = init.type ?? 'image/png';
  if (init.kind !== undefined) headers['X-Media-Kind'] = init.kind;
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes !== undefined ? new Uint8Array(init.bytes) : undefined;
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (body === undefined ? 'GET' : 'POST'),
    headers,
    ...(body === undefined ? {} : { body }),
  }), env, runtime);
  await settle();
  return response;
}

async function signIn(env: TestEnv, email: string): Promise<string> {
  visitor += 1;
  const ip = `198.51.100.${String(visitor % 250)}`;
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-dev-client-ip': ip };
  await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/email-otp/send-verification-otp`, {
    method: 'POST', headers: { ...headers, 'x-captcha-response': TEST_TOKEN }, body: JSON.stringify({ email, type: 'sign-in' }),
  }), env, runtime);
  await settle();
  const mail = await env.DB.prepare('SELECT subject FROM dev_mailbox WHERE recipient = ? ORDER BY at DESC').bind(email).first<{ subject: string }>();
  const otp = /^(\d{6}) /.exec(mail?.subject ?? '')?.[1] ?? '';
  const response = await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/sign-in/email-otp`, {
    method: 'POST', headers, body: JSON.stringify({ email, otp }),
  }), env, runtime);
  expect(response.status, await response.clone().text()).toBe(200);
  return (response.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';
}

function userId(env: TestEnv, email: string): string {
  return (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;
}

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function photo(seed: number, size = 2048): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) bytes[i] = (i * 31 + seed) % 256;
  return bytes;
}

async function upload(env: TestEnv, cookie: string, bytes: Uint8Array, type = 'image/png', kind = 'image'): Promise<string> {
  const hash = hashOf(bytes);
  const response = await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes, type, kind });
  expect(response.status, await response.clone().text()).toBeLessThan(300);
  return hash;
}

function save(id: string, name: string, baseVersion: number | null, media: { id: string; hash: string }[] = []) {
  return {
    baseVersion,
    schemaVersion: 7,
    project: { id, name, scenes: [{ id: 's1' }] },
    media: media.map((m) => ({ ...m, kind: 'image', name: 'photo.png', type: 'image/png' })),
  };
}

async function put(env: TestEnv, cookie: string, id: string, body: unknown): Promise<Response> {
  return call(env, `/api/cloud/projects/${id}`, { method: 'PUT', cookie, json: body });
}

describe('cloud save: the session', () => {
  it('refuses every route signed out', async () => {
    const env = devEnv();
    const hash = 'a'.repeat(64);
    const routes: [string, string][] = [
      ['GET', '/api/cloud/usage'], ['GET', '/api/cloud/projects'], ['GET', '/api/cloud/projects/p1'], ['PUT', '/api/cloud/projects/p1'],
      ['DELETE', '/api/cloud/projects/p1'], ['GET', '/api/cloud/projects/p1/versions'], ['POST', '/api/cloud/projects/p1/versions/1/restore'],
      ['HEAD', `/api/cloud/media/${hash}`], ['GET', `/api/cloud/media/${hash}`], ['PUT', `/api/cloud/media/${hash}`],
      ['POST', `/api/cloud/media/${hash}/uploads`], ['PUT', `/api/cloud/media/${hash}/uploads/u1/1`],
      ['POST', `/api/cloud/media/${hash}/uploads/u1/complete`], ['DELETE', `/api/cloud/media/${hash}/uploads/u1`],
    ];
    for (const [method, path] of routes) {
      const response = await call(env, path, { method });
      expect(response.status, `${method} ${path}`).toBe(401);
    }
  });

  it('says it is not available without the bucket, and refuses changes from elsewhere', async () => {
    const without = devEnv(false);
    const cookie = await signIn(without, USER);
    expect((await call(without, '/api/cloud/projects', { cookie })).status).toBe(503);

    const env = devEnv();
    const mine = await signIn(env, USER);
    const response = await call(env, '/api/cloud/projects/p1', { method: 'PUT', cookie: mine, json: save('p1', 'A', null), origin: 'https://elsewhere.example' });
    expect(response.status).toBe(403);
    expect((await call(env, '/api/cloud/nothing', { cookie: mine })).status).toBe(404);
    expect((await call(env, '/api/cloud/projects', { method: 'POST', cookie: mine, json: {} })).status).toBe(405);
  });

  it('limits each account', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    let last = 0;
    for (let i = 0; i < 121; i += 1) last = (await call(env, '/api/cloud/projects/gone', { method: 'DELETE', cookie })).status;
    expect(last).toBe(429);
    // Reading is limited apart.
    expect((await call(env, '/api/cloud/projects', { cookie })).status).toBe(200);
  });
});

describe('cloud save: projects', () => {
  it('saves, lists, reads, and keeps both sides of a conflict', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const hash = await upload(env, cookie, photo(1));

    const first = await put(env, cookie, 'p1', save('p1', 'Launch', null, [{ id: 'm1', hash }]));
    expect(first.status, await first.clone().text()).toBe(200);
    expect(await first.json()).toMatchObject({ version: 1 });

    const second = await put(env, cookie, 'p1', save('p1', 'Launch two', 1, [{ id: 'm1', hash }]));
    expect(await second.json()).toMatchObject({ version: 2 });

    // A device that last saw version 1 saves: version 2 stays current, its save is kept as version 3.
    const stale = await put(env, cookie, 'p1', save('p1', 'From the phone', 1));
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: 'CONFLICT', savedAs: 3, currentVersion: 2 });

    const list = await (await call(env, '/api/cloud/projects', { cookie })).json() as { projects: { id: string; name: string; currentVersion: number }[] };
    expect(list.projects).toEqual([expect.objectContaining({ id: 'p1', name: 'Launch two', currentVersion: 2 })]);

    const latest = await (await call(env, '/api/cloud/projects/p1', { cookie })).json() as { version: number; document: { media: { hash: string }[] } };
    expect(latest.version).toBe(2);
    expect(latest.document.media[0]?.hash).toBe(hash);
    const kept = await (await call(env, '/api/cloud/projects/p1?version=3', { cookie })).json() as { kind: string; name: string };
    expect(kept).toMatchObject({ kind: 'conflict', name: 'From the phone' });

    const versions = await (await call(env, '/api/cloud/projects/p1/versions', { cookie })).json() as { versions: { version: number; current: boolean }[]; versionsKept: number };
    expect(versions.versions.map((v) => [v.version, v.current])).toEqual([[3, false], [2, true], [1, false]]);
    expect(versions.versionsKept).toBe(5);
  });

  it('refuses a project whose media has not arrived, or whose id does not match', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const missing = 'b'.repeat(64);
    const response = await put(env, cookie, 'p1', save('p1', 'A', null, [{ id: 'm1', hash: missing }]));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'MISSING_MEDIA', missing: [missing] });
    expect((await put(env, cookie, 'p1', save('p2', 'A', null))).status).toBe(400);
    expect((await put(env, cookie, 'bad.id', save('bad.id', 'A', null))).status).toBe(404);
  });

  it('restores a version as a new current one', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await put(env, cookie, 'p1', save('p1', 'One', null));
    await put(env, cookie, 'p1', save('p1', 'Two', 1));
    const restored = await call(env, '/api/cloud/projects/p1/versions/1/restore', { method: 'POST', cookie, json: {} });
    expect(restored.status, await restored.clone().text()).toBe(200);
    expect(await restored.json()).toMatchObject({ version: 3, name: 'One' });
    const latest = await (await call(env, '/api/cloud/projects/p1', { cookie })).json() as { version: number; kind: string; name: string };
    expect(latest).toMatchObject({ version: 3, kind: 'restore', name: 'One' });
    const audit = env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'cloud.version.restored'").get() as { n: number };
    expect(audit.n).toBe(1);
    expect((await call(env, '/api/cloud/projects/p1/versions/9/restore', { method: 'POST', cookie, json: {} })).status).toBe(404);
  });

  it('trims to the plan’s versions: five on Free, thirty on Pro, never the current one', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    for (let v = 0; v < 8; v += 1) await put(env, cookie, 'p1', save('p1', `v${String(v + 1)}`, v === 0 ? null : v));
    let versions = await (await call(env, '/api/cloud/projects/p1/versions', { cookie })).json() as { versions: { version: number }[] };
    expect(versions.versions.map((v) => v.version)).toEqual([8, 7, 6, 5, 4]);

    // An old current one survives being older than the newest five (conflicts pile up beside it).
    for (let i = 0; i < 6; i += 1) await put(env, cookie, 'p1', save('p1', 'stale', 2));
    versions = await (await call(env, '/api/cloud/projects/p1/versions', { cookie })).json() as { versions: { version: number }[] };
    expect(versions.versions.map((v) => v.version)).toContain(8);
    expect(versions.versions).toHaveLength(6);

    env.DB.sqlite.prepare("UPDATE \"user\" SET plan = 'pro' WHERE email = ?").run(USER);
    for (let v = 0; v < 40; v += 1) await put(env, cookie, 'p2', save('p2', 'p', v === 0 ? null : v));
    versions = await (await call(env, '/api/cloud/projects/p2/versions', { cookie })).json() as { versions: { version: number }[] };
    expect(versions.versions).toHaveLength(30);
  });

  it('keeps each account to its own rows and files', async () => {
    const env = devEnv();
    const mine = await signIn(env, USER);
    const theirs = await signIn(env, OTHER);
    const hash = await upload(env, mine, photo(2));
    await put(env, mine, 'p1', save('p1', 'Mine', null, [{ id: 'm1', hash }]));

    expect((await call(env, '/api/cloud/projects/p1', { cookie: theirs })).status).toBe(404);
    expect((await call(env, '/api/cloud/projects/p1/versions', { cookie: theirs })).status).toBe(404);
    expect((await call(env, '/api/cloud/projects/p1/versions/1/restore', { method: 'POST', cookie: theirs, json: {} })).status).toBe(404);
    expect((await call(env, '/api/cloud/projects/p1', { method: 'DELETE', cookie: theirs })).status).toBe(404);
    expect((await call(env, `/api/cloud/media/${hash}`, { cookie: theirs })).status).toBe(404);
    expect((await call(env, `/api/cloud/media/${hash}`, { method: 'HEAD', cookie: theirs })).status).toBe(404);
    // Naming someone else's file in a project does not reach it.
    const borrowed = await put(env, theirs, 'p9', save('p9', 'Theirs', null, [{ id: 'm1', hash }]));
    expect(borrowed.status).toBe(409);
    // The same id is a different project for them.
    expect((await put(env, theirs, 'p1', save('p1', 'Theirs too', null))).status).toBe(200);
    const mineNow = await (await call(env, '/api/cloud/projects/p1', { cookie: mine })).json() as { name: string };
    expect(mineNow.name).toBe('Mine');
    expect((await (await call(env, '/api/cloud/projects', { cookie: theirs })).json() as { projects: unknown[] }).projects).toHaveLength(1);
  });
});

describe('cloud save: media', () => {
  it('stores a file once per account, checks it and gives it back', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const bytes = photo(3);
    const hash = await upload(env, cookie, bytes);
    const again = await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes, type: 'image/png', kind: 'image' });
    expect(await again.json()).toMatchObject({ existed: true });
    expect(env.MEDIA.objects.size).toBe(1);
    expect(env.MEDIA.objects.has(mediaKey(userId(env, USER), hash))).toBe(true);

    expect((await call(env, `/api/cloud/media/${hash}`, { method: 'HEAD', cookie })).status).toBe(200);
    const back = await call(env, `/api/cloud/media/${hash}`, { cookie });
    expect(back.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await back.arrayBuffer())).toEqual(bytes);

    const usage = await (await call(env, '/api/cloud/usage', { cookie })).json() as { usedBytes: number; limitBytes: number };
    expect(usage).toMatchObject({ usedBytes: bytes.byteLength, limitBytes: 1 * GB });
  });

  it('refuses the wrong hash, type, kind or size', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const bytes = photo(4);
    const wrong = await call(env, `/api/cloud/media/${'c'.repeat(64)}`, { method: 'PUT', cookie, bytes, type: 'image/png', kind: 'image' });
    expect(wrong.status).toBe(400);
    const hash = hashOf(bytes);
    expect((await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes, type: 'text/html', kind: 'image' })).status).toBe(415);
    expect((await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes, type: 'image/png', kind: 'font' })).status).toBe(415);
    expect((await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes, type: 'video/mp4', kind: 'image' })).status).toBe(415);
    const big = new Uint8Array(CLOUD_PART_BYTES + 1);
    expect((await call(env, `/api/cloud/media/${hashOf(big)}`, { method: 'PUT', cookie, bytes: big, type: 'image/png', kind: 'image' })).status).toBe(413);
    const start = await call(env, `/api/cloud/media/${hash}/uploads`, { cookie, json: { kind: 'video', type: 'video/mp4', bytes: 81 * 1024 * 1024 } });
    expect(start.status).toBe(415);
    expect(env.MEDIA.objects.size).toBe(0);
  });

  it('takes a large video in parts', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const size = CLOUD_PART_BYTES * 2 + 1000;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i += 4096) bytes[i] = i % 251;
    const hash = hashOf(bytes);
    const started = await call(env, `/api/cloud/media/${hash}/uploads`, { cookie, json: { kind: 'video', type: 'video/mp4', bytes: size } });
    expect(started.status, await started.clone().text()).toBe(201);
    const { uploadId } = await started.json() as { uploadId: string };
    // A part of the wrong size is refused.
    expect((await call(env, `/api/cloud/media/${hash}/uploads/${uploadId}/1`, { method: 'PUT', cookie, bytes: bytes.slice(0, 10), type: 'video/mp4' })).status).toBe(400);
    const parts: { partNumber: number; etag: string }[] = [];
    for (let n = 1; n <= 3; n += 1) {
      const chunk = bytes.slice((n - 1) * CLOUD_PART_BYTES, n * CLOUD_PART_BYTES);
      const response = await call(env, `/api/cloud/media/${hash}/uploads/${uploadId}/${String(n)}`, { method: 'PUT', cookie, bytes: chunk, type: 'video/mp4' });
      expect(response.status).toBe(200);
      parts.push(await response.json() as { partNumber: number; etag: string });
    }
    // Someone else cannot finish it.
    const theirs = await signIn(env, OTHER);
    expect((await call(env, `/api/cloud/media/${hash}/uploads/${uploadId}/complete`, { cookie: theirs, json: { parts } })).status).toBe(404);
    const done = await call(env, `/api/cloud/media/${hash}/uploads/${uploadId}/complete`, { cookie, json: { parts } });
    expect(done.status, await done.clone().text()).toBe(201);
    const back = await call(env, `/api/cloud/media/${hash}`, { cookie });
    expect(back.headers.get('Content-Type')).toBe('video/mp4');
    expect((await back.arrayBuffer()).byteLength).toBe(size);
  });

  it('stops uploads at the plan’s storage', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const id = userId(env, USER);
    // Fill Free's 1 GB but for a hundred bytes.
    env.DB.sqlite.prepare("INSERT INTO cloud_media (owner_id, hash, kind, type, bytes, created_at) VALUES (?, ?, 'image', 'image/png', ?, ?)")
      .run(id, 'f'.repeat(64), GB - 100, Date.now());
    const response = await call(env, `/api/cloud/media/${hashOf(photo(5))}`, { method: 'PUT', cookie, bytes: photo(5), type: 'image/png', kind: 'image' });
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ code: 'STORAGE_FULL', limitBytes: GB });
    const big = await call(env, `/api/cloud/media/${'d'.repeat(64)}/uploads`, { cookie, json: { kind: 'video', type: 'video/mp4', bytes: 9 * 1024 * 1024 } });
    expect(big.status).toBe(413);
    // Pro has 20 GB.
    env.DB.sqlite.prepare("UPDATE \"user\" SET plan = 'pro' WHERE id = ?").run(id);
    await upload(env, cookie, photo(5));
    const usage = await (await call(env, '/api/cloud/usage', { cookie })).json() as { limitBytes: number; versionsKept: number };
    expect(usage).toMatchObject({ limitBytes: 20 * GB, versionsKept: 30 });
  });
});

describe('cloud save: deleting', () => {
  it('deletes a project and the files only it used', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const shared = await upload(env, cookie, photo(6));
    const own = await upload(env, cookie, photo(7));
    await put(env, cookie, 'p1', save('p1', 'One', null, [{ id: 'a', hash: shared }, { id: 'b', hash: own }]));
    await put(env, cookie, 'p2', save('p2', 'Two', null, [{ id: 'a', hash: shared }]));
    const response = await call(env, '/api/cloud/projects/p1', { method: 'DELETE', cookie });
    expect(response.status).toBe(200);
    const id = userId(env, USER);
    expect(env.MEDIA.objects.has(mediaKey(id, own))).toBe(false);
    expect(env.MEDIA.objects.has(mediaKey(id, shared))).toBe(true);
    expect((await call(env, '/api/cloud/projects/p1', { cookie })).status).toBe(404);
    const versions = env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM cloud_version WHERE project_id = 'p1'").get() as { n: number };
    expect(versions.n).toBe(0);
    const audit = env.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'cloud.project.deleted'").get() as { n: number };
    expect(audit.n).toBe(1);
  });

  it('deletes every row and file with the account, and leaves other accounts alone', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const theirs = await signIn(env, OTHER);
    const hash = await upload(env, cookie, photo(8));
    await put(env, cookie, 'p1', save('p1', 'One', null, [{ id: 'a', hash }]));
    const otherHash = await upload(env, theirs, photo(9));
    await put(env, theirs, 'p1', save('p1', 'Theirs', null, [{ id: 'a', hash: otherHash }]));

    const deleted = await call(env, `${AUTH_BASE_PATH}/delete-user`, { cookie, json: {} });
    expect(deleted.status, await deleted.clone().text()).toBe(200);
    for (const table of ['cloud_project', 'cloud_version', 'cloud_version_media', 'cloud_media']) {
      const rows = env.DB.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
      expect(rows.n, table).toBeGreaterThan(0);
      const left = env.DB.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE owner_id NOT IN (SELECT id FROM "user")`).get() as { n: number };
      expect(left.n, table).toBe(0);
    }
    expect([...env.MEDIA.objects.keys()]).toEqual([mediaKey(userId(env, OTHER), otherHash)]);
    const audit = env.DB.sqlite.prepare("SELECT detail FROM audit_log WHERE action = 'cloud.account-data.deleted'").get() as { detail: string };
    expect(JSON.parse(audit.detail)).toMatchObject({ projects: 1, media: 1 });
  });

  it('keeps the newest projects that fit for a lapsed plan, oldest deleted first', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const id = userId(env, USER);
    const a = await upload(env, cookie, photo(10, 4000));
    const b = await upload(env, cookie, photo(11, 4000));
    await put(env, cookie, 'old', save('old', 'Old', null, [{ id: 'a', hash: a }]));
    env.DB.sqlite.prepare("UPDATE cloud_project SET updated_at = 1 WHERE id = 'old'").run();
    await put(env, cookie, 'new', save('new', 'New', null, [{ id: 'b', hash: b }]));
    const storage = r2CloudStorage(env.DB, env.MEDIA);
    const before = await storage.usedBytes(id);
    const { deletedBytes } = await storage.deleteAbove(id, 5000);
    expect(deletedBytes).toBeGreaterThan(4000);
    expect(await storage.usedBytes(id)).toBe(before - deletedBytes);
    expect(env.MEDIA.objects.has(mediaKey(id, a))).toBe(false);
    expect(env.MEDIA.objects.has(mediaKey(id, b))).toBe(true);
  });
});
