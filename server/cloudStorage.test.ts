import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { LARGEST_LIMIT, parseStorageReport, type StorageReport } from '../src/cloud/storage';
import { GB } from '../src/plans/catalogue';
import { DAY_MS, lapsedSchedule } from '../src/plans/trial';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import { r2CloudStorage } from './cloud/store';
import type { Env } from './env';
import { insertOrder } from './orders/db';
import { applyMigrations, memoryD1 } from './test/d1';
import { memoryR2, type MemoryR2 } from './test/r2';
import { TEST_TOKEN } from './turnstile';

/*
 * The storage panel (D-223), `GET /api/cloud/storage`, through the Worker's
 * own `handleApi`: signed in only, the caller's own designs only, sizes that
 * count each shared file once, and designs at risk listed by the same rule
 * the lapsed-plan trim deletes by, and only while a trial or plan is ending
 * or in its 30 days.
 */

const ORIGIN = 'http://localhost:8787';
const USER = 'storage.user@example.test';
const OTHER = 'storage.other@example.test';

type TestEnv = Env & { DB: ReturnType<typeof memoryD1>; MEDIA: MemoryR2 };

function devEnv(): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  const env = {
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
  return env;
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

type Init = { method?: string; cookie?: string; json?: unknown; bytes?: Uint8Array };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.20', Origin: ORIGIN };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.json !== undefined) headers['Content-Type'] = 'application/json';
  if (init.bytes !== undefined) { headers['Content-Type'] = 'image/png'; headers['X-Media-Kind'] = 'image'; }
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.bytes !== undefined ? new Uint8Array(init.bytes) : undefined;
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? 'GET',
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
  const response = await handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/sign-in/email-otp`, {
    method: 'POST', headers, body: JSON.stringify({ email, otp }),
  }), env, runtime);
  expect(response.status, await response.clone().text()).toBe(200);
  return (response.headers.getSetCookie().find((line) => line.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';
}

function userId(env: TestEnv, email: string): string {
  return (env.DB.sqlite.prepare('SELECT id FROM "user" WHERE email = ?').get(email) as { id: string }).id;
}

function photo(seed: number, size = 2048): Uint8Array {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) bytes[i] = (i * 31 + seed) % 256;
  return bytes;
}

async function upload(env: TestEnv, cookie: string, bytes: Uint8Array): Promise<string> {
  const hash = createHash('sha256').update(bytes).digest('hex');
  const response = await call(env, `/api/cloud/media/${hash}`, { method: 'PUT', cookie, bytes });
  expect(response.status, await response.clone().text()).toBeLessThan(300);
  return hash;
}

async function design(env: TestEnv, cookie: string, id: string, hashes: string[], updatedAt?: number): Promise<void> {
  const response = await call(env, `/api/cloud/projects/${id}`, {
    method: 'PUT',
    cookie,
    json: {
      baseVersion: null,
      schemaVersion: 7,
      project: { id, name: `Design ${id}`, scenes: [{ id: 's1' }] },
      media: hashes.map((hash, i) => ({ id: `m${String(i)}`, hash, kind: 'image', name: 'photo.png', type: 'image/png' })),
    },
  });
  expect(response.status, await response.clone().text()).toBe(200);
  if (updatedAt !== undefined) env.DB.sqlite.prepare('UPDATE cloud_project SET updated_at = ? WHERE id = ?').run(updatedAt, id);
}

/** Makes a stored file count as this many bytes: the allowances are in gigabytes, the test files are not. */
function weigh(env: TestEnv, hash: string, bytes: number): void {
  env.DB.sqlite.prepare('UPDATE cloud_media SET bytes = ? WHERE hash = ?').run(bytes, hash);
}

async function report(env: TestEnv, cookie: string): Promise<StorageReport> {
  const response = await call(env, '/api/cloud/storage', { cookie });
  expect(response.status, await response.clone().text()).toBe(200);
  const parsed = parseStorageReport(await response.json());
  expect(parsed).not.toBeNull();
  return parsed as StorageReport;
}

/** A paid Pro plan for the account, ending at `ends`. */
async function paidPlan(env: TestEnv, email: string, ends: number, lapse: { settled?: number; readOnlyUntil?: number | null; closed?: number } = {}, plan: 'pro' | 'team' = 'pro'): Promise<void> {
  const id = userId(env, email);
  const order = await insertOrder(env.DB, {
    userId: id, plan, seats: plan === 'team' ? 3 : null, billing: 'monthly', extraStorageBlocks: 0, storageGb: 20, quoteId: null, usdCents: 1000,
    currency: 'USD', currencyAmount: 10, rate: 1, rateFetchedAt: Date.now(), buyerName: 'Storage User', buyerEmail: email,
    organisation: null, country: 'GB', note: null, consentVersion: 'test', consentNews: false,
  }, Date.now() - 40 * DAY_MS);
  env.DB.sqlite.prepare(`UPDATE plan_order SET status = 'paid', period_starts_at = ?, period_ends_at = ?, lapse_settled_at = ?,
                           lapse_read_only_until = ?, lapse_closed_at = ? WHERE id = ?`)
    .run(ends - 30 * DAY_MS, ends, lapse.settled ?? null, lapse.readOnlyUntil ?? null, lapse.closed ?? null, order.id);
  const now = Date.now();
  env.DB.sqlite.prepare('UPDATE "user" SET plan = ?, planEndsAt = ? WHERE id = ?').run(ends > now ? plan : 'free', new Date(ends).toISOString(), id);
}

/** Three designs of 600 MB each: more than Free's 1 GB, so a lapse would trim two of them. */
async function threeLarge(env: TestEnv, cookie: string): Promise<void> {
  const now = Date.now();
  const hashes: string[] = [];
  for (const [i, id] of ['newest', 'middle', 'oldest'].entries()) {
    const hash = await upload(env, cookie, photo(40 + i));
    await design(env, cookie, id, [hash], now - (i + 1) * 60_000);
    hashes.push(hash);
  }
  // Weighed once saved: a Free account could not have saved them otherwise.
  for (const hash of hashes) weigh(env, hash, 0.6 * GB);
}

describe('the storage panel: who may see what', () => {
  it('needs a signed-in account', async () => {
    const env = devEnv();
    expect((await call(env, '/api/cloud/storage')).status).toBe(401);
  });

  it('is read-only', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    expect((await call(env, '/api/cloud/storage', { method: 'POST', cookie, json: {} })).status).toBe(405);
    expect((await call(env, '/api/cloud/storage', { method: 'DELETE', cookie })).status).toBe(405);
  });

  it('shows only the caller’s own designs', async () => {
    const env = devEnv();
    const mine = await signIn(env, USER);
    const theirs = await signIn(env, OTHER);
    await design(env, mine, 'mine', [await upload(env, mine, photo(1))]);
    await design(env, theirs, 'theirs', [await upload(env, theirs, photo(2))]);
    const answer = await report(env, mine);
    expect(answer.largest.map((d) => d.id)).toEqual(['mine']);
    expect(answer.designCount).toBe(1);
    expect(answer.limitBytes).toBe(GB);
    expect(answer.usedBytes).toBe(answer.ownBytes);
    expect(answer.sharedAllowance).toBe(false);
  });
});

describe('the storage panel: sizes', () => {
  it('counts a design’s versions and the media only it uses, largest first', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    const own = await upload(env, cookie, photo(3, 9000));
    const shared = await upload(env, cookie, photo(4, 5000));
    await design(env, cookie, 'big', [own, shared]);
    await design(env, cookie, 'small', [shared]);
    const answer = await report(env, cookie);
    expect(answer.largest.map((d) => d.id)).toEqual(['big', 'small']);
    const doc = (id: string): number => (env.DB.sqlite.prepare('SELECT SUM(size) AS s FROM cloud_version WHERE project_id = ?').get(id) as { s: number }).s;
    expect(answer.largest[0]?.bytes).toBe(doc('big') + 9000);
    // The shared photo is in neither: deleting one design alone would not free it.
    expect(answer.largest[1]?.bytes).toBe(doc('small'));
    expect(answer.ownBytes).toBe(doc('big') + doc('small') + 9000 + 5000);
    expect(answer.risk).toBeNull();
  });

  it('lists at most ten', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    for (let i = 0; i < LARGEST_LIMIT + 2; i += 1) await design(env, cookie, `d${String(i)}`, []);
    const answer = await report(env, cookie);
    expect(answer.largest).toHaveLength(LARGEST_LIMIT);
    expect(answer.designCount).toBe(LARGEST_LIMIT + 2);
  });
});

describe('the storage panel: designs at risk when a plan lapses', () => {
  it('says nothing while a paid plan has more than a week to run', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await threeLarge(env, cookie);
    await paidPlan(env, USER, Date.now() + 20 * DAY_MS);
    expect((await report(env, cookie)).risk).toBeNull();
  });

  it('lists, in the last week of a paid plan, exactly the designs the trim then deletes', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await threeLarge(env, cookie);
    const ends = Date.now() + 3 * DAY_MS;
    await paidPlan(env, USER, ends);
    const risk = (await report(env, cookie)).risk;
    expect(risk).toMatchObject({ kind: 'plan', plan: 'pro', ended: false, endsAt: ends, trimAt: lapsedSchedule(ends).deleteAt, keepBytes: GB });
    expect(risk?.designs.map((d) => d.id)).toEqual(['middle', 'oldest']);
    expect(risk?.bytes).toBe((risk?.designs ?? []).reduce((sum, d) => sum + d.bytes, 0));

    // The trim itself, by the same rule.
    await r2CloudStorage(env.DB, env.MEDIA).deleteAbove(userId(env, USER), GB);
    const left = env.DB.sqlite.prepare('SELECT id FROM cloud_project').all() as { id: string }[];
    expect(left.map((r) => r.id)).toEqual(['newest']);
  });

  it('lists them during the 30 days after a paid plan ended, and not once its grace is closed', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await threeLarge(env, cookie);
    const ends = Date.now() - 5 * DAY_MS;
    await paidPlan(env, USER, ends, { settled: ends + 1000, readOnlyUntil: lapsedSchedule(ends).deleteAt });
    const risk = (await report(env, cookie)).risk;
    expect(risk).toMatchObject({ kind: 'plan', ended: true, trimAt: lapsedSchedule(ends).deleteAt });
    expect(risk?.designs).toHaveLength(2);

    env.DB.sqlite.prepare("UPDATE plan_order SET lapse_closed_at = ?, lapse_outcome = 'renewed'").run(Date.now());
    expect((await report(env, cookie)).risk).toBeNull();
  });

  it('says a team plan’s owner bought Team, so the panel can send them to renew the team', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await threeLarge(env, cookie);
    const ends = Date.now() - 2 * DAY_MS;
    await paidPlan(env, USER, ends, { settled: ends + 1000, readOnlyUntil: lapsedSchedule(ends).deleteAt }, 'team');
    expect((await report(env, cookie)).risk).toMatchObject({ kind: 'plan', plan: 'team', ended: true });
  });

  it('says nothing when what is stored fits in Free’s allowance', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await design(env, cookie, 'one', [await upload(env, cookie, photo(5))]);
    await paidPlan(env, USER, Date.now() + 2 * DAY_MS);
    expect((await report(env, cookie)).risk).toBeNull();
  });

  it('lists them from a trial’s reminder day and through its 30 days', async () => {
    const env = devEnv();
    const cookie = await signIn(env, USER);
    await threeLarge(env, cookie);
    const id = userId(env, USER);
    const now = Date.now();
    // Day 2 of 7: too early to warn.
    env.DB.sqlite.prepare('INSERT INTO plan_trial (user_id, email_key, plan, started_at, ends_at) VALUES (?, ?, ?, ?, ?)').run(id, 'key-1', 'pro', now - DAY_MS, now + 6 * DAY_MS);
    expect((await report(env, cookie)).risk).toBeNull();

    // Day 6 of 7.
    env.DB.sqlite.prepare('UPDATE plan_trial SET started_at = ?, ends_at = ? WHERE user_id = ?').run(now - 5 * DAY_MS, now + 2 * DAY_MS, id);
    expect((await report(env, cookie)).risk).toMatchObject({ kind: 'trial', ended: false, trimAt: lapsedSchedule(now + 2 * DAY_MS).deleteAt });

    // Ended ten days ago, in its 30 days.
    const ends = now - 10 * DAY_MS;
    env.DB.sqlite.prepare('UPDATE plan_trial SET started_at = ?, ends_at = ?, ended_at = ?, read_only_until = ? WHERE user_id = ?')
      .run(ends - 7 * DAY_MS, ends, ends, lapsedSchedule(ends).deleteAt, id);
    const risk = (await report(env, cookie)).risk;
    expect(risk).toMatchObject({ kind: 'trial', plan: 'pro', ended: true, trimAt: lapsedSchedule(ends).deleteAt });
    expect(risk?.designs.map((d) => d.id)).toEqual(['middle', 'oldest']);

    // Closed: deleted already, or upgraded.
    env.DB.sqlite.prepare("UPDATE plan_trial SET grace_closed_at = ?, grace_outcome = 'upgraded' WHERE user_id = ?").run(now, id);
    expect((await report(env, cookie)).risk).toBeNull();
  });
});
