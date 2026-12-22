import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CLOUD_PICTURE_MAX_BYTES } from '../src/cloud/pictures';
import { DAY_MS } from '../src/plans/trial';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import { pictureKey } from './cloud/pictures';
import { r2CloudStorage } from './cloud/store';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Design pictures in the account (D-221), through the Worker's own
 * `handleApi` on an in-memory D1 and R2: only the owner sends one; it must
 * be a real WebP, JPEG or PNG and small; the owner reads it, the team reads
 * it only while the design is shared with them, and nobody else at all; it
 * is never cached for anyone but this browser; the list of designs says the
 * kind, shape and picture; and the picture goes with the design, however
 * the design goes. Every address is an example.test one.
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

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array; type?: string; headers?: Record<string, string> };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.21', Origin: ORIGIN, ...init.headers };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) headers['Content-Type'] = init.type ?? 'image/webp';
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

const idOf = (env: TestEnv, email: string): string => (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;

async function teamOwner(env: TestEnv, email: string): Promise<string> {
  const cookie = await signIn(env, email);
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planSeats = ?, planEndsAt = ? WHERE email = ?')
    .run('team', 10, new Date(Date.now() + 30 * DAY_MS).toISOString(), email);
  return cookie;
}

async function join(env: TestEnv, by: string, email: string, role: 'editor' | 'viewer'): Promise<string> {
  const sent = await call(env, '/api/team/invites', { cookie: by, json: { email, role } });
  expect(sent.status, await sent.clone().text()).toBe(201);
  const { results } = await env.DB.prepare('SELECT subject, text FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string }>();
  const token = /invite=([A-Za-z0-9_-]+)/.exec(results.filter((m) => m.subject.startsWith('You are invited')).pop()?.text ?? '')?.[1] ?? '';
  const cookie = await signIn(env, email);
  expect((await call(env, '/api/team/accept', { cookie, json: { token } })).status).toBe(200);
  return cookie;
}

function doc(id: string, name: string, baseVersion: number | null, look: { mode?: string; aspect?: string } = { mode: 'motionAd', aspect: '9:16' }) {
  return { baseVersion, schemaVersion: 7, project: { id, name, ...look, scenes: [{ id: 's1' }] }, media: [] };
}

/** A tiny file that starts as a WebP does. */
function webp(seed = 1, size = 600): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 '));
  for (let i = 16; i < size; i += 1) bytes[i] = (i * 13 + seed) % 256;
  return bytes;
}

const png = (): Uint8Array => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

const codeOf = async (response: Response): Promise<string> => (await response.clone().json() as { code: string }).code;

type Listed = { id: string; mode?: string | null; aspect?: string | null; picture?: string | null };

async function listed(env: TestEnv, cookie: string): Promise<Listed[]> {
  return (await (await call(env, '/api/cloud/projects', { cookie })).json() as { projects: Listed[] }).projects;
}

describe('design pictures: sending (D-221)', () => {
  it('takes the owner’s WebP, JPEG or PNG, checked by its bytes, small, once each time it changes', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    expect((await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp() })).status).toBe(404);
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', null) });

    const sent = await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp() });
    expect(sent.status, await sent.clone().text()).toBe(201);
    expect(env.MEDIA.objects.has(pictureKey(idOf(env, 'maker@example.test'), 'd1'))).toBe(true);
    const again = await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp() });
    expect(await again.json()).toMatchObject({ ok: true, changed: false });

    // Not what it says it is, not a picture type at all, an SVG or HTML posing as one, empty, or too large.
    expect(await codeOf(await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: png(), type: 'image/webp' }))).toBe('UNSUPPORTED_MEDIA');
    expect(await codeOf(await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp(), type: 'image/svg+xml' }))).toBe('UNSUPPORTED_MEDIA');
    expect(await codeOf(await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: new TextEncoder().encode('<html><script>alert(1)</script>'), type: 'image/png' }))).toBe('UNSUPPORTED_MEDIA');
    expect(await codeOf(await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: new Uint8Array(0), type: 'image/png' }))).toBe('UNSUPPORTED_MEDIA');
    expect((await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp(2, CLOUD_PICTURE_MAX_BYTES + 1) })).status).toBe(413);
    expect((await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: png(), type: 'image/png' })).status).toBe(201);

    // From the site only, and signed in.
    expect((await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp(), headers: { Origin: 'https://elsewhere.example.test' } })).status).toBe(403);
    expect((await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', bytes: webp() })).status).toBe(401);
    expect((await call(env, '/api/cloud/projects/d1/picture')).status).toBe(401);
  });

  it('counts towards the account’s storage', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', null) });
    const storage = r2CloudStorage(env.DB, env.MEDIA);
    const before = await storage.usedBytes(idOf(env, 'maker@example.test'));
    await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp(1, 900) });
    expect(await storage.usedBytes(idOf(env, 'maker@example.test'))).toBe(before + 900);
  });
});

describe('design pictures: the list says kind, shape and picture (D-221)', () => {
  it('copies kind and shape from each save that becomes current, keeping only values the studio makes', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', null) });
    await call(env, '/api/cloud/projects/d2', { method: 'PUT', cookie, json: doc('d2', 'Odd', null, { mode: 'poster', aspect: '3:7' }) });
    let list = await listed(env, cookie);
    expect(list.find((p) => p.id === 'd1')).toMatchObject({ mode: 'motionAd', aspect: '9:16', picture: null });
    expect(list.find((p) => p.id === 'd2')).toMatchObject({ mode: null, aspect: null });
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', 1, { mode: 'showcase', aspect: '1:1' }) });
    const sent = await (await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp() })).json() as { picture: string };
    list = await listed(env, cookie);
    expect(list.find((p) => p.id === 'd1')).toMatchObject({ mode: 'showcase', aspect: '1:1', picture: sent.picture });
    // A restore brings the old kind and shape back.
    expect((await call(env, '/api/cloud/projects/d1/versions/1/restore', { method: 'POST', cookie, json: {} })).status).toBe(200);
    expect((await listed(env, cookie)).find((p) => p.id === 'd1')).toMatchObject({ mode: 'motionAd', aspect: '9:16' });
  });
});

describe('design pictures: who may see one (D-221)', () => {
  it('serves the owner privately, with an ETag and nosniff, and answers 304 when the browser has it', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', null) });
    expect((await call(env, '/api/cloud/projects/d1/picture', { cookie })).status).toBe(404);
    const bytes = webp(4);
    const { picture } = await (await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes })).json() as { picture: string };
    const got = await call(env, '/api/cloud/projects/d1/picture', { cookie });
    expect(got.status).toBe(200);
    expect(got.headers.get('Content-Type')).toBe('image/webp');
    expect(got.headers.get('Cache-Control')).toBe('private, no-cache');
    expect(got.headers.get('ETag')).toBe(`"${picture}"`);
    expect(got.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    const kept = await call(env, '/api/cloud/projects/d1/picture', { cookie, headers: { 'If-None-Match': `"${picture}"` } });
    expect(kept.status).toBe(304);
    expect(kept.headers.get('Cache-Control')).toBe('private, no-cache');
  });

  it('never serves another account, and the team only while the design is shared with it', async () => {
    const env = devEnv();
    const owner = await teamOwner(env, 'owner@studio.example.test');
    const editor = await join(env, owner, 'editor@studio.example.test', 'editor');
    const viewer = await join(env, owner, 'viewer@studio.example.test', 'viewer');
    const stranger = await signIn(env, 'stranger@elsewhere.example.test');
    const sharerId = idOf(env, 'editor@studio.example.test');
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie: editor, json: doc('d1', 'Spring', null) });
    await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie: editor, bytes: webp() });
    const team = `/api/cloud/team/${sharerId}/d1/picture`;

    // Not shared yet: nobody but the owner, and the owner's own address names nothing in anyone else's account.
    for (const who of [owner, viewer, stranger]) {
      expect((await call(env, team, { cookie: who })).status).toBe(404);
      expect((await call(env, '/api/cloud/projects/d1/picture', { cookie: who })).status).toBe(404);
    }
    expect((await call(env, '/api/cloud/projects/d1', { method: 'POST', cookie: editor, json: {} })).status).toBe(405);
    expect((await call(env, '/api/cloud/projects/d1/share', { method: 'POST', cookie: editor, json: {} })).status).toBe(200);

    // Shared: the team sees it, and the list of team designs says it.
    for (const who of [owner, viewer, editor]) expect((await call(env, team, { cookie: who })).status).toBe(200);
    expect((await call(env, team, { cookie: stranger })).status).toBe(404);
    const listedTeam = await (await call(env, '/api/cloud/team', { cookie: viewer })).json() as { designs: Listed[] };
    expect(listedTeam.designs[0]).toMatchObject({ mode: 'motionAd', aspect: '9:16' });
    expect(listedTeam.designs[0]?.picture).toMatch(/^[0-9a-f]{64}$/);
    // Only the owner sends one: never through the team's address.
    expect((await call(env, team, { method: 'PUT', cookie: owner, bytes: webp(9) })).status).toBe(405);

    // No longer shared: gone for the team at once, even with the ETag it had.
    expect((await call(env, '/api/cloud/projects/d1/share', { method: 'DELETE', cookie: editor })).status).toBe(200);
    const etag = (await call(env, '/api/cloud/projects/d1/picture', { cookie: editor })).headers.get('ETag') ?? '';
    for (const who of [owner, viewer]) expect((await call(env, team, { cookie: who, headers: { 'If-None-Match': etag } })).status).toBe(404);
  });
});

describe('design pictures: deleted with the design (D-221)', () => {
  it('goes when the owner deletes the design', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    const id = idOf(env, 'maker@example.test');
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', null) });
    await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie, bytes: webp() });
    expect((await call(env, '/api/cloud/projects/d1', { method: 'DELETE', cookie })).status).toBe(200);
    expect(env.MEDIA.objects.has(pictureKey(id, 'd1'))).toBe(false);
    // Saved again under the same id: no picture comes back with it.
    await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie, json: doc('d1', 'Launch', null) });
    expect((await call(env, '/api/cloud/projects/d1/picture', { cookie })).status).toBe(404);
  });

  it('goes with the whole account, leaving other accounts’ alone', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    const theirs = await signIn(env, 'other.maker@example.test');
    for (const who of [cookie, theirs]) {
      await call(env, '/api/cloud/projects/d1', { method: 'PUT', cookie: who, json: doc('d1', 'Launch', null) });
      await call(env, '/api/cloud/projects/d1/picture', { method: 'PUT', cookie: who, bytes: webp() });
    }
    const otherId = idOf(env, 'other.maker@example.test');
    expect((await call(env, `${AUTH_BASE_PATH}/delete-user`, { cookie, json: {} })).status).toBe(200);
    expect([...env.MEDIA.objects.keys()]).toEqual([pictureKey(otherId, 'd1')]);
  });

  it('goes with a design the plans’ daily job trims', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'maker@example.test');
    const id = idOf(env, 'maker@example.test');
    for (const p of ['old', 'new']) {
      await call(env, `/api/cloud/projects/${p}`, { method: 'PUT', cookie, json: doc(p, p, null) });
      await call(env, `/api/cloud/projects/${p}/picture`, { method: 'PUT', cookie, bytes: webp(p.length, 3000) });
    }
    env.DB.sqlite.prepare("UPDATE cloud_project SET updated_at = 1 WHERE id = 'old'").run();
    await r2CloudStorage(env.DB, env.MEDIA).deleteAbove(id, 2000);
    expect(env.MEDIA.objects.has(pictureKey(id, 'old'))).toBe(false);
  });
});

describe('design pictures: the migration (D-221)', () => {
  it('fills in the kind and shape of designs saved before it, from their current version', () => {
    const db = memoryD1();
    const dir = new URL('./migrations/', import.meta.url);
    const files = readdirSync(dir).filter((name) => name.endsWith('.sql')).sort();
    const run = (name: string): void => { db.sqlite.exec(readFileSync(new URL(name, dir), 'utf8')); };
    for (const name of files.filter((f) => f < '0960')) run(name);
    const save = db.sqlite.prepare('INSERT INTO cloud_version (owner_id, project_id, version, created_at, kind, name, schema_version, size, document) VALUES (?, ?, ?, 1, ?, ?, 7, 10, ?)');
    db.sqlite.prepare("INSERT INTO cloud_project (owner_id, id, name, created_at, updated_at, size, current_version, last_version) VALUES ('u', 'a', 'A', 1, 1, 10, 2, 2), ('u', 'b', 'B', 1, 1, 10, 1, 1)").run();
    save.run('u', 'a', 1, 'save', 'A', JSON.stringify({ project: { mode: 'showcase', aspect: '1:1' } }));
    save.run('u', 'a', 2, 'save', 'A', JSON.stringify({ project: { mode: 'motionAd', aspect: '4:5' } }));
    save.run('u', 'b', 1, 'save', 'B', JSON.stringify({ project: { mode: 'poster', aspect: '<b>' } }));
    run(files.find((f) => f.startsWith('0960')) ?? '');
    expect(db.sqlite.prepare('SELECT id, mode, aspect, picture_hash, picture_bytes FROM cloud_project ORDER BY id').all()).toEqual([
      { id: 'a', mode: 'motionAd', aspect: '4:5', picture_hash: null, picture_bytes: 0 },
      { id: 'b', mode: null, aspect: null, picture_hash: null, picture_bytes: 0 },
    ]);
  });
});
