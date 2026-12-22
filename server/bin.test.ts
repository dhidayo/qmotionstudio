import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { BIN_KEEP_MS, DAY_MS } from '../src/cloud/binRules';
import { AUTH_BASE_PATH } from './auth';
import { handleApi, runScheduled } from './app';
import { purgeBin } from './cloud/bin';
import { pictureKey } from './cloud/pictures';
import { mediaKey, r2CloudStorage } from './cloud/store';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * The Bin (D-220), through the Worker's own `handleApi` on an in-memory D1
 * and R2: binning hides a design from the account's list and shuts it, its
 * storage still counts, restoring puts it back exactly as it was, a shared
 * design stops being shared, deleting for good and emptying free the media
 * no other design needs, and the daily job deletes designs binned 30 days
 * ago. Every address is an example.test one.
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

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array; origin?: string | null };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.40' };
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) { headers['Content-Type'] = 'image/png'; headers['X-Media-Kind'] = 'image'; }
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes !== undefined ? new Uint8Array(init.bytes) : undefined;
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

function idOf(env: TestEnv, email: string): string {
  return (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;
}

const hashOf = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function photo(seed: number): Uint8Array {
  const bytes = new Uint8Array(1024);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = (i * 13 + seed) % 256;
  return bytes;
}

async function upload(env: TestEnv, cookie: string, bytes: Uint8Array): Promise<string> {
  const hash = hashOf(bytes);
  const response = await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes });
  expect(response.status, await response.clone().text()).toBeLessThan(300);
  return hash;
}

function doc(id: string, name: string, baseVersion: number | null, hashes: string[] = []) {
  return {
    baseVersion, schemaVersion: 7, project: { id, name, scenes: [{ id: 's1' }] },
    media: hashes.map((hash, i) => ({ id: `m${String(i)}`, hash, kind: 'image', name: 'photo.png', type: 'image/png' })),
  };
}

async function save(env: TestEnv, cookie: string, id: string, name: string, hashes: string[] = []): Promise<void> {
  const response = await call(env, `/api/cloud/projects/${id}`, { method: 'PUT', cookie, json: doc(id, name, null, hashes) });
  expect(response.status, await response.clone().text()).toBe(200);
}

const listed = async (env: TestEnv, cookie: string): Promise<string[]> =>
  ((await (await call(env, '/api/cloud/projects', { cookie })).json()) as { projects: { id: string }[] }).projects.map((p) => p.id);

type Binned = { id: string; name: string; binnedAt: number; purgeAt: number; size: number; wasShared: boolean };

const bin = async (env: TestEnv, cookie: string): Promise<Binned[]> =>
  ((await (await call(env, '/api/cloud/bin', { cookie })).json()) as { designs: Binned[] }).designs;

const usage = async (env: TestEnv, cookie: string): Promise<number> =>
  ((await (await call(env, '/api/cloud/usage', { cookie })).json()) as { usedBytes: number }).usedBytes;

const codeOf = async (response: Response): Promise<string> => (await response.clone().json() as { code: string }).code;

describe('the Bin: who may use it (D-220)', () => {
  it('needs a session, the site’s own origin, and the design to be the caller’s', async () => {
    const env = devEnv();
    for (const [method, path] of [['GET', '/api/cloud/bin'], ['POST', '/api/cloud/bin/empty'], ['POST', '/api/cloud/projects/p1/bin'], ['POST', '/api/cloud/projects/p1/bin/restore']] as const) {
      expect((await call(env, path, { method })).status, `${method} ${path}`).toBe(401);
    }
    const mine = await signIn(env, 'bin.owner@example.test');
    const theirs = await signIn(env, 'bin.other@example.test');
    await save(env, mine, 'p1', 'Poster');
    expect((await call(env, '/api/cloud/projects/p1/bin', { method: 'POST', cookie: mine, origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await call(env, '/api/cloud/projects/p1/bin', { method: 'POST', cookie: mine, origin: null })).status).toBe(403);
    // Someone else's id names nothing of theirs.
    expect((await call(env, '/api/cloud/projects/p1/bin', { method: 'POST', cookie: theirs })).status).toBe(404);
    expect(await listed(env, mine)).toEqual(['p1']);
    expect((await call(env, '/api/cloud/projects/bad.id/bin', { method: 'POST', cookie: mine })).status).toBe(404);
    // Not reachable as a team design's route.
    expect((await call(env, `/api/cloud/team/${idOf(env, 'bin.owner@example.test')}/p1/bin`, { method: 'POST', cookie: mine })).status).toBe(404);
  });
});

describe('the Bin: binning and restoring (D-220)', () => {
  it('hides a binned design from the list, shuts it, counts its storage, and restores it as it was', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'bin.owner@example.test');
    const hash = await upload(env, cookie, photo(1));
    await save(env, cookie, 'p1', 'Spring sale', [hash]);
    await save(env, cookie, 'p2', 'Summer sale');
    const before = await usage(env, cookie);
    const opened = await (await call(env, '/api/cloud/projects/p1', { cookie })).json() as { currentVersion: number };

    const binned = await call(env, '/api/cloud/projects/p1/bin', { method: 'POST', cookie });
    expect(binned.status, await binned.clone().text()).toBe(200);
    const answer = await binned.json() as { binnedAt: number; purgeAt: number; unshared: boolean };
    expect(answer.purgeAt - answer.binnedAt).toBe(BIN_KEEP_MS);
    expect(answer.unshared).toBe(false);

    expect(await listed(env, cookie)).toEqual(['p2']);
    const inBin = await bin(env, cookie);
    expect(inBin).toEqual([expect.objectContaining({ id: 'p1', name: 'Spring sale', wasShared: false })]);
    expect(inBin[0]?.size).toBeGreaterThan(1024);
    // Still counts until it is deleted for good.
    expect(await usage(env, cookie)).toBe(before);

    // Shut: not opened, saved, restored to a version or shared; a second bin changes nothing.
    expect(await codeOf(await call(env, '/api/cloud/projects/p1', { cookie }))).toBe('IN_BIN');
    expect(await codeOf(await call(env, '/api/cloud/projects/p1', { method: 'PUT', cookie, json: doc('p1', 'Brought back', 1) }))).toBe('IN_BIN');
    expect(await codeOf(await call(env, '/api/cloud/projects/p1/versions', { cookie }))).toBe('IN_BIN');
    expect(await codeOf(await call(env, '/api/cloud/projects/p1/versions/1/restore', { method: 'POST', cookie, json: {} }))).toBe('IN_BIN');
    expect(await codeOf(await call(env, '/api/cloud/projects/p1/share', { method: 'POST', cookie, json: {} }))).toBe('IN_BIN');
    const again = await (await call(env, '/api/cloud/projects/p1/bin', { method: 'POST', cookie })).json() as { binnedAt: number };
    expect(again.binnedAt).toBe(answer.binnedAt);

    const restored = await call(env, '/api/cloud/projects/p1/bin/restore', { method: 'POST', cookie });
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({ ok: true, wasShared: false });
    expect((await listed(env, cookie)).sort()).toEqual(['p1', 'p2']);
    expect(await bin(env, cookie)).toEqual([]);
    const back = await (await call(env, '/api/cloud/projects/p1', { cookie })).json() as { name: string; currentVersion: number; document: { media: { hash: string }[] } };
    expect(back).toMatchObject({ name: 'Spring sale', currentVersion: opened.currentVersion });
    expect(back.document.media[0]?.hash).toBe(hash);
    expect(env.MEDIA.objects.has(mediaKey(idOf(env, 'bin.owner@example.test'), hash))).toBe(true);
  });

  it('deletes a binned design for good, and empties the Bin, freeing only media nothing else uses', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'bin.owner@example.test');
    const owner = idOf(env, 'bin.owner@example.test');
    const own = await upload(env, cookie, photo(2));
    const common = await upload(env, cookie, photo(3));
    const other = await upload(env, cookie, photo(4));
    await save(env, cookie, 'a', 'A', [own, common]);
    await save(env, cookie, 'b', 'B', [common]);
    await save(env, cookie, 'c', 'C', [other]);
    for (const id of ['a', 'c']) await call(env, `/api/cloud/projects/${id}/bin`, { method: 'POST', cookie });
    // Each design's small picture (D-221), as the studio stores it.
    for (const id of ['a', 'b', 'c']) await env.MEDIA.put(pictureKey(owner, id), new Uint8Array([1, 2, 3]));

    const gone = await call(env, '/api/cloud/projects/c', { method: 'DELETE', cookie });
    expect(gone.status).toBe(200);
    expect(env.MEDIA.objects.has(mediaKey(owner, other))).toBe(false);
    expect(env.MEDIA.objects.has(pictureKey(owner, 'c'))).toBe(false);
    expect((await bin(env, cookie)).map((d) => d.id)).toEqual(['a']);

    const emptied = await call(env, '/api/cloud/bin/empty', { method: 'POST', cookie });
    expect(await emptied.json()).toMatchObject({ ok: true, deleted: 1, freedBytes: 1024 });
    expect(await bin(env, cookie)).toEqual([]);
    expect(await listed(env, cookie)).toEqual(['b']);
    expect(env.MEDIA.objects.has(mediaKey(owner, own))).toBe(false);
    expect(env.MEDIA.objects.has(mediaKey(owner, common))).toBe(true);
    // Emptying the Bin takes the pictures of what it deleted, and only those (D-232).
    expect(env.MEDIA.objects.has(pictureKey(owner, 'a'))).toBe(false);
    expect(env.MEDIA.objects.has(pictureKey(owner, 'b'))).toBe(true);
  });

  it('stops sharing a shared design, says so, and does not share it again on restore', async () => {
    const env = devEnv();
    const owner = await signIn(env, 'bin.team.owner@example.test');
    env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
      .run('team', 5, new Date(Date.now() + 30 * DAY_MS).toISOString(), 'bin.team.owner@example.test');
    await save(env, owner, 'shared-1', 'Team poster');
    const shared = await call(env, '/api/cloud/projects/shared-1/share', { method: 'POST', cookie: owner, json: {} });
    expect(shared.status, await shared.clone().text()).toBe(200);
    const teamList = async (): Promise<string[]> => ((await (await call(env, '/api/cloud/team', { cookie: owner })).json()) as { designs: { projectId: string }[] }).designs.map((d) => d.projectId);
    expect(await teamList()).toEqual(['shared-1']);

    const binned = await (await call(env, '/api/cloud/projects/shared-1/bin', { method: 'POST', cookie: owner })).json() as { unshared: boolean };
    expect(binned.unshared).toBe(true);
    expect(await teamList()).toEqual([]);
    expect((await bin(env, owner))[0]?.wasShared).toBe(true);
    const ownerId = idOf(env, 'bin.team.owner@example.test');
    expect((await call(env, `/api/cloud/team/${ownerId}/shared-1`, { cookie: owner })).status).toBe(409);

    const restored = await (await call(env, '/api/cloud/projects/shared-1/bin/restore', { method: 'POST', cookie: owner })).json() as { wasShared: boolean };
    expect(restored.wasShared).toBe(true);
    expect(await teamList()).toEqual([]);
    expect(await listed(env, owner)).toEqual(['shared-1']);
  });
});

describe('the Bin: the daily job (D-220)', () => {
  it('deletes designs binned 30 days ago or more, with media nothing else needs', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'bin.owner@example.test');
    const owner = idOf(env, 'bin.owner@example.test');
    const old = await upload(env, cookie, photo(5));
    const kept = await upload(env, cookie, photo(6));
    await save(env, cookie, 'old', 'Old', [old, kept]);
    await save(env, cookie, 'recent', 'Recent', [kept]);
    await save(env, cookie, 'live', 'Live');
    await call(env, '/api/cloud/projects/old/bin', { method: 'POST', cookie });
    await call(env, '/api/cloud/projects/recent/bin', { method: 'POST', cookie });
    const now = Date.now();
    // "old" was binned 31 days ago.
    env.DB.sqlite.prepare('UPDATE cloud_project SET binned_at = ? WHERE owner_id = ? AND id = ?').run(now - 31 * DAY_MS, owner, 'old');
    env.DB.sqlite.prepare('UPDATE cloud_media SET created_at = ? WHERE owner_id = ?').run(now - 31 * DAY_MS, owner);
    for (const id of ['old', 'recent', 'live']) await env.MEDIA.put(pictureKey(owner, id), new Uint8Array([1, 2, 3]));

    const purged = await purgeBin(env.DB, env.MEDIA, now);
    expect(purged).toEqual({ designs: 1, freedBytes: 1024 });
    expect((await bin(env, cookie)).map((d) => d.id)).toEqual(['recent']);
    expect(await listed(env, cookie)).toEqual(['live']);
    expect(env.MEDIA.objects.has(mediaKey(owner, old))).toBe(false);
    expect(env.MEDIA.objects.has(mediaKey(owner, kept))).toBe(true);
    // The purge takes the design's picture with it (D-232); the others keep theirs.
    expect(env.MEDIA.objects.has(pictureKey(owner, 'old'))).toBe(false);
    expect(env.MEDIA.objects.has(pictureKey(owner, 'recent'))).toBe(true);
    expect(env.MEDIA.objects.has(pictureKey(owner, 'live'))).toBe(true);
    expect(env.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM cloud_version WHERE owner_id = ? AND project_id = ?').get(owner, 'old')).toEqual({ n: 0 });

    // The scheduled run does the same, and reports it.
    const report = await runScheduled(env, runtime, now + 30 * DAY_MS);
    expect(report.bin.designs).toBe(1);
    expect(await bin(env, cookie)).toEqual([]);
  });

  it('deletes binned designs first when a lapsed plan’s storage must shrink', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'bin.owner@example.test');
    const owner = idOf(env, 'bin.owner@example.test');
    await save(env, cookie, 'older', 'Older');
    await save(env, cookie, 'newer', 'Newer');
    await call(env, '/api/cloud/projects/newer/bin', { method: 'POST', cookie });
    const one = (env.DB.sqlite.prepare('SELECT size FROM cloud_project WHERE owner_id = ? AND id = ?').get(owner, 'older') as { size: number }).size;
    await r2CloudStorage(env.DB, env.MEDIA).deleteAbove(owner, one);
    expect(await listed(env, cookie)).toEqual(['older']);
    expect(await bin(env, cookie)).toEqual([]);
  });
});
