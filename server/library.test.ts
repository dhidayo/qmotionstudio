import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * Starred designs (D-219), through the Worker's own `handleApi`: a star is
 * the owner's alone, on the owner's own designs, listed with the account's
 * designs, carried from a device in one request, and gone with the design.
 */

const ORIGIN = 'http://localhost:8787';
const USER = 'library.user@example.test';
const OTHER = 'library.other@example.test';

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
  } as unknown as TestEnv;
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;
async function settle(): Promise<void> { await Promise.all(pending.splice(0)); }

type Init = { method?: string; cookie?: string; json?: unknown; origin?: string | null };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.20' };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  const body = init.json !== undefined ? JSON.stringify(init.json) : undefined;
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

async function save(env: TestEnv, cookie: string, id: string, name: string): Promise<void> {
  const response = await call(env, `/api/cloud/projects/${id}`, {
    method: 'PUT', cookie, json: { baseVersion: null, schemaVersion: 7, project: { id, name, scenes: [{ id: 's1' }] }, media: [] },
  });
  expect(response.status, await response.clone().text()).toBe(200);
}

type Listed = { projects: { id: string; name: string; starredAt: number | null }[] };

async function listed(env: TestEnv, cookie: string): Promise<Listed['projects']> {
  return (await (await call(env, '/api/cloud/projects', { cookie })).json() as Listed).projects;
}

const starOf = (list: Listed['projects'], id: string): number | null | undefined => list.find((p) => p.id === id)?.starredAt;

describe('starred designs (D-219)', () => {
  it('refuses every star route signed out', async () => {
    const env = devEnv();
    for (const [method, path] of [['POST', '/api/cloud/projects/p1/star'], ['DELETE', '/api/cloud/projects/p1/star'], ['POST', '/api/cloud/stars']] as const) {
      expect((await call(env, path, { method, json: method === 'POST' && path.endsWith('stars') ? { ids: [] } : undefined })).status, `${method} ${path}`).toBe(401);
    }
  });

  it('stars and unstars one of the owner’s designs, and lists the star with it', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await save(env, cookie, 'prj_a', 'Story, 19 Dec');
    await save(env, cookie, 'prj_b', 'Spring sale');
    expect(starOf(await listed(env, cookie), 'prj_a')).toBeNull();

    expect((await call(env, '/api/cloud/projects/prj_a/star', { method: 'POST', cookie })).status).toBe(200);
    const first = starOf(await listed(env, cookie), 'prj_a');
    expect(typeof first).toBe('number');
    // Starring again keeps the first time.
    expect((await call(env, '/api/cloud/projects/prj_a/star', { method: 'POST', cookie })).status).toBe(200);
    expect(starOf(await listed(env, cookie), 'prj_a')).toBe(first);
    expect(starOf(await listed(env, cookie), 'prj_b')).toBeNull();

    // A save does not take the star away.
    const again = await call(env, '/api/cloud/projects/prj_a', {
      method: 'PUT', cookie, json: { baseVersion: 1, schemaVersion: 7, project: { id: 'prj_a', name: 'Renamed', scenes: [] }, media: [] },
    });
    expect(again.status).toBe(200);
    expect(starOf(await listed(env, cookie), 'prj_a')).toBe(first);

    expect((await call(env, '/api/cloud/projects/prj_a/star', { method: 'DELETE', cookie })).status).toBe(200);
    expect(starOf(await listed(env, cookie), 'prj_a')).toBeNull();
  });

  it('keeps each account’s stars to its own designs', async () => {
    const env = devEnv();
    const mine = await signIn(env, USER);
    const theirs = await signIn(env, OTHER);
    await save(env, mine, 'prj_mine', 'Mine');
    // Another account cannot star, unstar or carry a star onto a design that is not its own.
    expect((await call(env, '/api/cloud/projects/prj_mine/star', { method: 'POST', cookie: theirs })).status).toBe(404);
    await call(env, '/api/cloud/projects/prj_mine/star', { method: 'POST', cookie: mine });
    expect((await call(env, '/api/cloud/projects/prj_mine/star', { method: 'DELETE', cookie: theirs })).status).toBe(404);
    const carried = await call(env, '/api/cloud/stars', { cookie: theirs, json: { ids: ['prj_mine'] } });
    expect(await carried.json()).toEqual({ ok: true, starred: 0 });
    expect(typeof starOf(await listed(env, mine), 'prj_mine')).toBe('number');
    expect(await listed(env, theirs)).toEqual([]);
  });

  it('carries a device’s stars in one request, leaving stars already there alone', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    for (const id of ['prj_1', 'prj_2', 'prj_3']) await save(env, cookie, id, id);
    await call(env, '/api/cloud/projects/prj_1/star', { method: 'POST', cookie });
    const before = starOf(await listed(env, cookie), 'prj_1');
    const response = await call(env, '/api/cloud/stars', { cookie, json: { ids: ['prj_1', 'prj_2', 'prj_2', 'prj_unknown'] } });
    expect(await response.json()).toEqual({ ok: true, starred: 1 });
    const list = await listed(env, cookie);
    expect(starOf(list, 'prj_1')).toBe(before);
    expect(typeof starOf(list, 'prj_2')).toBe('number');
    expect(starOf(list, 'prj_3')).toBeNull();
  });

  it('checks what it is sent: its form, its size and where it came from', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    expect((await call(env, '/api/cloud/stars', { cookie, json: { ids: 'prj_1' } })).status).toBe(400);
    expect((await call(env, '/api/cloud/stars', { cookie, json: { ids: ['bad id!'] } })).status).toBe(400);
    expect((await call(env, '/api/cloud/stars', { cookie, json: { ids: Array.from({ length: 501 }, (_, i) => `prj_${String(i)}`) } })).status).toBe(400);
    expect((await call(env, '/api/cloud/stars', { cookie, json: { ids: ['x'.repeat(70_000)] } })).status).toBe(413);
    expect((await call(env, '/api/cloud/projects/prj_1/star', { method: 'POST', cookie, origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await call(env, '/api/cloud/stars', { cookie, json: { ids: [] }, origin: null })).status).toBe(403);
    expect((await call(env, '/api/cloud/projects/prj_missing/star', { method: 'POST', cookie })).status).toBe(404);
    expect((await call(env, '/api/cloud/projects/prj_1/star', { method: 'GET', cookie })).status).toBe(405);
  });

  it('takes the star away with the design', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await save(env, cookie, 'prj_gone', 'Gone');
    await call(env, '/api/cloud/projects/prj_gone/star', { method: 'POST', cookie });
    expect((await call(env, '/api/cloud/projects/prj_gone', { method: 'DELETE', cookie })).status).toBe(200);
    await save(env, cookie, 'prj_gone', 'Back again');
    expect(starOf(await listed(env, cookie), 'prj_gone')).toBeNull();
  });

  it('is not reachable through a team design’s address', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    expect((await call(env, '/api/cloud/team/owner1/prj_1/star', { method: 'POST', cookie })).status).toBe(404);
  });
});
