import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DAY_MS } from '../src/plans/trial';
import { ADMIN_API } from './adminApi';
import { AUTH_BASE_PATH } from './auth';
import { handleApi } from './app';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { TEST_TOKEN } from './turnstile';

/*
 * The admin console's API (D-189), through the Worker's own `handleApi`, on
 * Better Auth's real D1 path over an in-memory SQLite: the guard, the fresh
 * sign-in, the audit log, and what each action does.
 */

const ORIGIN = 'http://localhost:8787';
const ADMIN = 'admin@example.test';

type TestEnv = Env & { DB: ReturnType<typeof memoryD1> };

function devEnv(): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  return {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'localhost',
    EMAIL_FROM: 'Test sender <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ADMIN_EMAILS: ADMIN,
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
  };
}

// The network is never reached: the exchange-rate provider is offline here (its rates are tested in server/plans).
beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

function call(env: Env, path: string, init: { method?: string; cookie?: string; body?: unknown; origin?: string | null; type?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': '203.0.113.200' };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.body !== undefined) headers['Content-Type'] = init.type ?? 'application/json';
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  return handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  }), env, runtime);
}

/** Signs in by an emailed code, as each person does, and returns the session cookie. */
async function signIn(env: TestEnv, email: string): Promise<string> {
  visitor += 1;
  const ip = `203.0.113.${String(visitor % 250)}`;
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-dev-client-ip': ip };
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

/**
 * Marks the address's sessions as signed in with a passkey (D-189). The
 * passkey ceremony itself needs a browser; tests/accounts/admin.spec.ts runs
 * it with Chromium's virtual authenticator.
 */
async function signInWithPasskey(env: TestEnv, email: string): Promise<string> {
  const cookie = await signIn(env, email);
  env.DB.sqlite.prepare('UPDATE session SET signInMethod = ? WHERE userId = (SELECT id FROM "user" WHERE email = ?)').run('passkey', email);
  return cookie;
}

async function idOf(env: TestEnv, email: string): Promise<string> {
  return (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<{ id: string }>())?.id ?? '';
}

/** Makes every session older than the 10 minutes a change needs. */
function ageSessions(env: TestEnv, minutes = 20): void {
  env.DB.sqlite.prepare('UPDATE session SET createdAt = ?').run(new Date(Date.now() - minutes * 60_000).toISOString());
}

async function auditActions(env: TestEnv): Promise<{ action: string; actor_id: string | null; target_id: string | null; before: string | null; after: string | null }[]> {
  return (await env.DB.prepare('SELECT action, actor_id, target_id, before, after FROM audit_log ORDER BY at').all<{ action: string; actor_id: string | null; target_id: string | null; before: string | null; after: string | null }>()).results;
}

/** A request for each admin route, with a body for the changes. */
function everyRoute(targetId: string): { path: string; method: 'GET' | 'POST'; body?: unknown }[] {
  return ADMIN_API.map((route) => ({
    path: `/api/admin${route.path.replace(':id', targetId)}`,
    method: route.method,
    ...(route.method === 'POST' ? { body: {} } : {}),
  }));
}

describe('the admin guard (D-189)', () => {
  it('answers 401 signed out and 403 to anyone but an admin, on every admin route, changing nothing', async () => {
    const env = devEnv();
    const someone = await signIn(env, 'someone@example.test');
    const id = await idOf(env, 'someone@example.test');
    const before = (await auditActions(env)).length;
    for (const route of everyRoute(id)) {
      const anonymous = await call(env, route.path, { method: route.method, body: route.body });
      expect(anonymous.status, `${route.method} ${route.path} signed out`).toBe(401);
      const user = await call(env, route.path, { method: route.method, body: route.body, cookie: someone });
      expect(user.status, `${route.method} ${route.path} as a user`).toBe(403);
      expect(user.headers.get('Cache-Control')).toBe('no-store');
    }
    // An unknown admin path tells a stranger nothing either.
    expect((await call(env, '/api/admin/nothing-here', { cookie: someone })).status).toBe(403);
    expect((await auditActions(env)).length).toBe(before);
  });

  it('lets an admin in, every answer no-store, and 404s a path that is not on the list', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const whoami = await call(env, '/api/admin/whoami', { cookie: admin });
    expect(whoami.status).toBe(200);
    expect(await whoami.json()).toMatchObject({ email: ADMIN, role: 'admin', fresh: true });
    expect(whoami.headers.get('Cache-Control')).toBe('no-store');
    expect((await call(env, '/api/admin/nothing-here', { cookie: admin })).status).toBe(404);
    expect((await call(env, '/api/admin/overview', { cookie: admin, method: 'POST', body: {} })).status).toBe(405);
  });

  it('takes admin away when the address leaves the list, at once', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    expect((await call({ ...env, ADMIN_EMAILS: 'other@example.test' }, '/api/admin/overview', { cookie: admin })).status).toBe(403);
  });

  it('refuses a change from another site, or not sent as JSON', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    await signIn(env, 'target@example.test');
    const id = await idOf(env, 'target@example.test');
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'pro' }, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'pro' }, origin: null })).status).toBe(403);
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'pro' }, type: 'text/plain' })).status).toBe(403);
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'pro' } })).status).toBe(200);
  });

  it('asks for a sign-in from the last 10 minutes before any change, and not before reading', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    await signIn(env, 'stale@example.test');
    const id = await idOf(env, 'stale@example.test');
    ageSessions(env);
    expect((await call(env, '/api/admin/users', { cookie: admin })).status).toBe(200);
    const fresh = ADMIN_API.filter((r) => r.fresh).map((r) => `/api/admin${r.path.replace(':id', id)}`);
    expect(fresh.length).toBeGreaterThanOrEqual(9);
    for (const path of fresh) {
      const response = await call(env, path, { cookie: admin, body: { plan: 'pro' } });
      expect(response.status, path).toBe(403);
      expect((await response.json() as { code: string }).code, path).toBe('SESSION_NOT_FRESH');
    }
    // Signing in again ("Confirm it is you") makes a new session that may.
    const again = await signInWithPasskey(env, ADMIN);
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: again, body: { plan: 'pro' } })).status).toBe(200);
  });
});

describe('what the admin can do, each recorded (D-189)', () => {
  it('changes a plan, and the account’s session shows it', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const person = await signIn(env, 'team@example.test');
    const id = await idOf(env, 'team@example.test');
    const ends = new Date(Date.now() + 40 * DAY_MS).toISOString();
    const changed = await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'team', seats: 10, endsAt: ends } });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toMatchObject({ user: { plan: 'team', planSeats: 10, planEndsAt: Date.parse(ends) } });
    const session = await (await call(env, `${AUTH_BASE_PATH}/get-session`, { cookie: person })).json() as { user: { plan: string; planSeats: number } };
    expect(session.user).toMatchObject({ plan: 'team', planSeats: 10 });

    const entry = (await auditActions(env)).find((e) => e.action === 'admin.user.plan-changed');
    expect(entry).toMatchObject({ actor_id: await idOf(env, ADMIN), target_id: id });
    expect(JSON.parse(entry?.before ?? '{}')).toEqual({ plan: 'free', planEndsAt: null, planSeats: null });
    expect(JSON.parse(entry?.after ?? '{}')).toEqual({ plan: 'team', planEndsAt: ends, planSeats: 10 });

    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'gold' } })).status).toBe(400);
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'team', seats: 0 } })).status).toBe(400);
    expect((await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'pro', endsAt: '2000-01-01' } })).status).toBe(400);
    // Free clears the end date and the size.
    await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'free', seats: 3, endsAt: ends } });
    expect(await env.DB.prepare('SELECT plan, planEndsAt, planSeats FROM "user" WHERE id = ?').bind(id).first()).toEqual({ plan: 'free', planEndsAt: null, planSeats: null });
  });

  it('suspends (no more sign-ins, sessions ended) and reinstates, with a reason', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const person = await signIn(env, 'banned@example.test');
    const id = await idOf(env, 'banned@example.test');
    expect((await call(env, `/api/admin/users/${id}/suspend`, { cookie: admin, body: { reason: '' } })).status).toBe(400);
    const suspended = await call(env, `/api/admin/users/${id}/suspend`, { cookie: admin, body: { reason: 'Spam' } });
    expect(suspended.status).toBe(200);
    expect(await suspended.json()).toMatchObject({ user: { banned: true, banReason: 'Spam' } });
    expect(await (await call(env, `${AUTH_BASE_PATH}/get-session`, { cookie: person })).json()).toBeNull();
    await expect(signIn(env, 'banned@example.test')).rejects.toThrow();
    // Not themselves.
    expect((await call(env, `/api/admin/users/${await idOf(env, ADMIN)}/suspend`, { cookie: admin, body: { reason: 'x' } })).status).toBe(400);

    expect((await call(env, `/api/admin/users/${id}/reinstate`, { cookie: admin, body: {} })).status).toBe(200);
    await signIn(env, 'banned@example.test');
    const actions = (await auditActions(env)).map((e) => e.action);
    expect(actions).toContain('admin.user.suspended');
    expect(actions).toContain('admin.user.reinstated');
  });

  it('signs an account out everywhere, and deletes it only with its address typed', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const one = await signIn(env, 'gone@example.test');
    const two = await signIn(env, 'gone@example.test');
    const id = await idOf(env, 'gone@example.test');
    const out = await call(env, `/api/admin/users/${id}/sign-out`, { cookie: admin, body: {} });
    expect(await out.json()).toEqual({ ok: true, ended: 2 });
    for (const cookie of [one, two]) expect(await (await call(env, `${AUTH_BASE_PATH}/get-session`, { cookie })).json()).toBeNull();

    expect((await call(env, `/api/admin/users/${id}/delete`, { cookie: admin, body: { confirm: 'wrong@example.test' } })).status).toBe(400);
    expect((await call(env, `/api/admin/users/${id}/delete`, { cookie: admin, body: { confirm: 'GONE@example.test ' } })).status).toBe(200);
    expect(await idOf(env, 'gone@example.test')).toBe('');
    const deleted = (await auditActions(env)).find((e) => e.action === 'admin.user.deleted');
    expect(deleted?.target_id).toBe(id);
    // The entry keeps no address.
    expect(JSON.stringify(deleted)).not.toContain('gone@');
    expect((await call(env, `/api/admin/users/${id}`, { cookie: admin })).status).toBe(404);
  });

  it('extends and ends a trial', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const person = await signIn(env, 'trial@example.test');
    const id = await idOf(env, 'trial@example.test');
    expect((await call(env, `/api/admin/users/${id}/trial`, { cookie: admin, body: { action: 'extend', days: 3 } })).status).toBe(404);
    expect((await call(env, '/api/plans/trial', { cookie: person, body: {} })).status).toBe(201);
    const started = await env.DB.prepare('SELECT ends_at FROM plan_trial WHERE user_id = ?').bind(id).first<{ ends_at: number }>();
    const extended = await call(env, `/api/admin/users/${id}/trial`, { cookie: admin, body: { action: 'extend', days: 3 } });
    expect(await extended.json()).toMatchObject({ trial: { endsAt: (started?.ends_at ?? 0) + 3 * DAY_MS, state: 'active' } });
    expect((await call(env, `/api/admin/users/${id}/trial`, { cookie: admin, body: { action: 'extend', days: 400 } })).status).toBe(400);
    const ended = await call(env, `/api/admin/users/${id}/trial`, { cookie: admin, body: { action: 'end' } });
    expect(await ended.json()).toMatchObject({ trial: { state: 'ended' } });
    const trial = await (await call(env, '/api/plans/trial', { cookie: person })).json() as { trial: { state: string } };
    expect(trial.trial.state).toBe('ended');
    const actions = (await auditActions(env)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['admin.trial.extended', 'admin.trial.ended']));
  });

  it('searches and pages accounts, and shows one with its history; looking is recorded', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    await signIn(env, 'alpha@example.test');
    await signIn(env, 'beta@example.test');
    const found = await (await call(env, '/api/admin/users?q=ALPHA', { cookie: admin })).json() as { users: { email: string; plan: string; trial: string; lastSignInAt: number | null }[]; total: number };
    expect(found.total).toBe(1);
    expect(found.users[0]).toMatchObject({ email: 'alpha@example.test', plan: 'free', trial: 'none' });
    expect(found.users[0]?.lastSignInAt).toBeGreaterThan(Date.now() - 60_000);
    // LIKE's own characters are only characters.
    expect((await (await call(env, '/api/admin/users?q=%25', { cookie: admin })).json() as { total: number }).total).toBe(0);
    const id = await idOf(env, 'alpha@example.test');
    const detail = await (await call(env, `/api/admin/users/${id}`, { cookie: admin })).json() as { sessions: number; storageUsedBytes: null };
    expect(detail).toMatchObject({ sessions: 1, storageUsedBytes: null });
    expect((await auditActions(env)).some((e) => e.action === 'admin.user.viewed' && e.target_id === id)).toBe(true);
    const overview = await (await call(env, '/api/admin/overview', { cookie: admin })).json() as { overview: { users: number; byPlan: Record<string, number>; newLast7Days: number } };
    expect(overview.overview).toMatchObject({ users: 3, byPlan: { free: 3, pro: 0, team: 0 }, newLast7Days: 3 });
  });

  it('changes prices with checks, shows them on the public catalogue, and resets them', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const bad = await call(env, '/api/admin/pricing', { cookie: admin, body: { set: { 'pro.monthlyCents': -5, 'team.7.monthlyCents': 100, 'yearly.monthsCharged': 13 } } });
    expect(bad.status).toBe(400);
    expect(Object.keys((await bad.json() as { problems: Record<string, string> }).problems).sort()).toEqual(['pro.monthlyCents', 'team.7.monthlyCents', 'yearly.monthsCharged']);
    expect((await call(env, '/api/admin/pricing', { cookie: admin, body: { set: { 'pro.monthlyCents': 400, 'yearly.monthsCharged': 11 } } })).status).toBe(200);
    const plans = await (await call(env, '/api/plans')).json() as { catalogue: { pro: { monthlyCents: number }; yearly: { monthsCharged: number } } };
    expect(plans.catalogue.pro.monthlyCents).toBe(400);
    expect(plans.catalogue.yearly.monthsCharged).toBe(11);
    const changed = (await auditActions(env)).find((e) => e.action === 'pricing.changed');
    expect(JSON.parse(changed?.before ?? '{}')).toEqual({ 'pro.monthlyCents': null, 'yearly.monthsCharged': null });
    expect(JSON.parse(changed?.after ?? '{}')).toEqual({ 'pro.monthlyCents': 400, 'yearly.monthsCharged': 11 });

    expect((await call(env, '/api/admin/pricing/reset', { cookie: admin, body: {} })).status).toBe(200);
    expect((await (await call(env, '/api/plans')).json() as { catalogue: { pro: { monthlyCents: number } } }).catalogue.pro.monthlyCents).toBe(300);
  });

  it('keeps the calculator’s rates, and saves a quote worked out on the server', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    expect((await call(env, '/api/admin/calculator-rates', { cookie: admin, body: { rates: { paymentFeePercent: 50 } } })).status).toBe(400);
    expect((await call(env, '/api/admin/calculator-rates', { cookie: admin, body: { rates: { prioritySupportMonthlyCents: 7500 } } })).status).toBe(200);
    const input = { people: 80, storageGb: 3000, xPosts: 150, xLinkPosts: 50, support: 'priority', billing: 'yearly', discountPercent: 10, currency: 'USD' };
    const saved = await call(env, '/api/admin/quotes', { cookie: admin, body: { label: 'Example Co', input } });
    expect(saved.status).toBe(201);
    const quote = (await saved.json() as { quote: { monthly: { supportCents: number } } }).quote;
    expect(quote.monthly.supportCents).toBe(7500);
    const listed = await (await call(env, '/api/admin/quotes', { cookie: admin })).json() as { quotes: { label: string }[] };
    expect(listed.quotes.map((q) => q.label)).toEqual(['Example Co']);
    expect((await call(env, '/api/admin/quotes', { cookie: admin, body: { label: '', input } })).status).toBe(400);
    const actions = (await auditActions(env)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['pricing.calculator-rates-changed', 'quote.saved']));
  });

  it('reads the audit log newest first, filtered by action, actor or target', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    await signIn(env, 'logged@example.test');
    const id = await idOf(env, 'logged@example.test');
    await call(env, `/api/admin/users/${id}/plan`, { cookie: admin, body: { plan: 'pro' } });
    await call(env, '/api/admin/pricing', { cookie: admin, body: { set: { 'pro.monthlyCents': 350 } } });
    type Log = { entries: { action: string; actorEmail: string | null; targetEmail: string | null; after: Record<string, unknown> | null }[] };
    const all = await (await call(env, '/api/admin/audit', { cookie: admin })).json() as Log;
    expect(all.entries[0]?.action).toBe('pricing.changed');
    const plan = await (await call(env, '/api/admin/audit?action=admin.user', { cookie: admin })).json() as Log;
    expect(plan.entries.map((e) => e.action)).toEqual(['admin.user.plan-changed']);
    expect(plan.entries[0]).toMatchObject({ actorEmail: ADMIN, targetEmail: 'logged@example.test', after: { plan: 'pro' } });
    expect((await (await call(env, '/api/admin/audit?target=logged@', { cookie: admin })).json() as Log).entries).toHaveLength(1);
    expect((await (await call(env, '/api/admin/audit?actor=nobody', { cookie: admin })).json() as Log).entries).toHaveLength(0);
  });

  it('limits an admin’s changes per minute', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    let last = 200;
    for (let i = 0; i < 61; i++) last = (await call(env, '/api/admin/pricing/reset', { cookie: admin, body: {} })).status;
    expect(last).toBe(429);
  });
});

describe('passkeys and recovery codes for admins (D-189, the owner’s addition)', () => {
  type Mail = { recipient: string; subject: string };
  async function mailTo(env: TestEnv, email: string): Promise<Mail[]> {
    await Promise.all(pending.splice(0));
    return (await env.DB.prepare('SELECT recipient, subject FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<Mail>()).results;
  }
  function addPasskeyRow(env: TestEnv, userId: string, id: string): void {
    env.DB.sqlite.prepare('INSERT INTO passkey (id, name, publicKey, userId, credentialID, counter, deviceType, backedUp, createdAt) VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?)')
      .run(id, `Key ${id}`, 'pk', userId, `cred-${id}`, 'singleDevice', new Date().toISOString());
  }
  /** Says how every one of the address's sessions was signed in. */
  function markSessions(env: TestEnv, email: string, method: string): void {
    env.DB.sqlite.prepare('UPDATE session SET signInMethod = ? WHERE userId = (SELECT id FROM "user" WHERE email = ?)').run(method, email);
  }
  function recover(env: TestEnv, cookie: string, code: string, ip = '203.0.113.240'): Promise<Response> {
    return handleApi(new Request(`${ORIGIN}${AUTH_BASE_PATH}/admin-recovery/sign-in`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Cookie: cookie, 'x-dev-client-ip': ip },
      body: JSON.stringify({ code }),
    }), env, runtime);
  }
  const cookieOf = (response: Response): string => (response.headers.getSetCookie().find((l) => l.startsWith('qms.session_token=')) ?? '').split(';')[0] ?? '';

  it('refuses every admin route to an admin signed in by an emailed code, with PASSKEY_REQUIRED', async () => {
    const env = devEnv();
    const byCode = await signIn(env, ADMIN);
    const id = await idOf(env, ADMIN);
    for (const route of everyRoute(id)) {
      const response = await call(env, route.path, { method: route.method, body: route.body, cookie: byCode });
      expect(response.status, route.path).toBe(403);
      expect((await response.json() as { code: string }).code, route.path).toBe('PASSKEY_REQUIRED');
    }
    // Better Auth's own admin routes too.
    expect((await call(env, `${AUTH_BASE_PATH}/admin/list-users`, { cookie: byCode })).status).toBe(403);
  });

  it('makes ten codes shown once, kept as hashes; one works once, for a session that can only add a passkey', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const made = await call(env, '/api/admin/recovery-codes', { cookie: admin, body: {} });
    expect(made.status).toBe(201);
    const { codes } = await made.json() as { codes: string[] };
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    // Only hashes are kept, and the console never shows the codes again.
    const stored = env.DB.sqlite.prepare('SELECT code_hash FROM admin_recovery_code').all() as { code_hash: string }[];
    expect(stored).toHaveLength(10);
    for (const row of stored) for (const code of codes) expect(row.code_hash).not.toContain(code.replace(/-/g, ''));
    const security = await (await call(env, '/api/admin/security', { cookie: admin })).json() as Record<string, unknown>;
    expect(security).toMatchObject({ recoveryCodesLeft: 10, passkeysWanted: 2 });
    expect(JSON.stringify(security)).not.toContain(codes[0]);

    // The passkey is lost: in by an emailed code, which reaches nothing…
    const byCode = await signIn(env, ADMIN);
    expect((await call(env, '/api/admin/overview', { cookie: byCode })).status).toBe(403);
    // …until a recovery code, typed any old way.
    expect((await recover(env, byCode, 'AAAA-AAAA-AAAA')).status).toBe(403);
    const used = await recover(env, byCode, (codes[3] ?? '').toLowerCase().replace(/-/g, ' '));
    expect(used.status, await used.clone().text()).toBe(200);
    const recovered = cookieOf(used);
    expect(recovered).not.toBe(byCode);
    // The old session is gone; the new one is marked, and may only say who it is.
    expect(await (await call(env, `${AUTH_BASE_PATH}/get-session`, { cookie: byCode })).json()).toBeNull();
    const who = await call(env, '/api/admin/whoami', { cookie: recovered });
    expect(who.status).toBe(200);
    expect(await who.json()).toMatchObject({ signInMethod: 'recovery', fresh: false, recoveryCodesLeft: 9 });
    const overview = await call(env, '/api/admin/overview', { cookie: recovered });
    expect(overview.status).toBe(403);
    expect((await overview.json() as { code: string }).code).toBe('NEW_PASSKEY_REQUIRED');
    expect((await call(env, '/api/admin/recovery-codes', { cookie: recovered, body: {} })).status).toBe(403);

    // Spent: the same code does not work twice.
    markSessions(env, ADMIN, 'email-code');
    expect((await recover(env, admin, codes[3] ?? '')).status).toBe(403);
    // Making new codes replaces every old one.
    markSessions(env, ADMIN, 'passkey');
    expect((await call(env, '/api/admin/recovery-codes', { cookie: admin, body: {} })).status).toBe(201);
    markSessions(env, ADMIN, 'email-code');
    expect((await recover(env, admin, codes[0] ?? '')).status).toBe(403);

    const actions = (await auditActions(env)).map((e) => e.action);
    expect(actions.filter((a) => a === 'admin.recovery-codes.created')).toHaveLength(2);
    expect(actions).toContain('admin.recovery-code.used');
    expect(actions).toContain('admin.recovery-code.refused');
    const subjects = (await mailTo(env, ADMIN)).map((m) => m.subject);
    expect(subjects).toContain('A recovery code was used on your admin account');
    expect(subjects.filter((s) => s === 'New admin recovery codes were made')).toHaveLength(2);
  });

  it('limits recovery-code tries strictly: five an hour for the account', async () => {
    const env = devEnv();
    const byCode = await signIn(env, ADMIN);
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await recover(env, byCode, 'AAAA-BBBB-CCCC', `203.0.113.${String(100 + i)}`)).status);
    expect(statuses.slice(0, 5)).toEqual([403, 403, 403, 403, 403]);
    expect(statuses.slice(5)).toEqual([429, 429]);
  });

  it('is not for anyone but an admin', async () => {
    const env = devEnv();
    const someone = await signIn(env, 'someone@example.test');
    expect((await recover(env, someone, 'AAAA-BBBB-CCCC')).status).toBe(403);
    expect((await recover(env, '', 'AAAA-BBBB-CCCC')).status).toBe(401);
  });

  it('refuses to remove an admin’s last passkey, and records and emails each change', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const id = await idOf(env, ADMIN);
    addPasskeyRow(env, id, 'p1');
    const remove = (key: string): Promise<Response> => call(env, `${AUTH_BASE_PATH}/passkey/delete-passkey`, { cookie: admin, body: { id: key } });
    const last = await remove('p1');
    expect(last.status).toBe(403);
    expect((await last.json() as { code: string }).code).toBe('LAST_PASSKEY');
    addPasskeyRow(env, id, 'p2');
    const removed = await remove('p1');
    expect(removed.status, await removed.clone().text()).toBe(200);
    expect((await remove('p2')).status).toBe(403);
    const who = await (await call(env, '/api/admin/whoami', { cookie: admin })).json() as { passkeys: number };
    expect(who.passkeys).toBe(1);
    expect((await auditActions(env)).map((e) => e.action)).toContain('admin.passkey.removed');
    expect((await mailTo(env, ADMIN)).map((m) => m.subject)).toContain('A passkey was removed from your admin account');
  });

  it('lets an admin with a passkey add another only from a passkey session', async () => {
    const env = devEnv();
    await signInWithPasskey(env, ADMIN);
    addPasskeyRow(env, await idOf(env, ADMIN), 'p1');
    const byCode = await signIn(env, ADMIN);
    const options = await call(env, `${AUTH_BASE_PATH}/passkey/generate-register-options`, { cookie: byCode });
    expect(options.status).toBe(403);
    expect((await options.json() as { code: string }).code).toBe('PASSKEY_REQUIRED');
    // Anyone else adds passkeys as before.
    const someone = await signIn(env, 'someone@example.test');
    expect((await call(env, `${AUTH_BASE_PATH}/passkey/generate-register-options`, { cookie: someone })).status).toBe(200);
  });
});

describe('AI settings (D-242)', () => {
  const on = (env: TestEnv): TestEnv => ({ ...env, AI_DESIGN_ENABLED: '1', ANTHROPIC_API_KEY: 'test-key-not-real' });
  type Report = {
    server: Record<string, boolean>;
    effective: { features: Record<string, boolean>; costs: Record<string, number>; monthly: Record<string, number> };
    use: { month: string; byPlan: Record<string, { pools: number; credits: number }> };
  };

  it('shows the server switches as yes or no only, and the effective values', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const off = await (await call(env, '/api/admin/ai', { cookie: admin })).json() as Report;
    expect(off.server).toEqual({ designVariable: false, designKey: false, subtitlesVariable: false, subtitlesBinding: false });
    expect(off.effective.features).toEqual({ design: false, change: false, caption: false, subtitles: false });
    const response = await call(on(env), '/api/admin/ai', { cookie: admin });
    const text = await response.text();
    // Never the key itself.
    expect(text).not.toContain('test-key-not-real');
    const report = JSON.parse(text) as Report;
    expect(report.server).toMatchObject({ designVariable: true, designKey: true });
    expect(report.effective.features).toMatchObject({ design: true, change: true, caption: true, subtitles: false });
    expect(report.effective.costs).toEqual({ design: 10, caption: 1, change: 3, subtitles: 1 });
    expect(report.use.byPlan.free).toEqual({ pools: 0, credits: 0 });
  });

  it('checks every value before keeping any, and keeps none of a bad change', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const bad = await call(env, '/api/admin/ai', { cookie: admin, body: { features: { design: 'off', voice: false }, costs: { design: 0, caption: 2 }, monthly: { pro: 2.5, gold: 1 } } });
    expect(bad.status).toBe(400);
    expect(Object.keys((await bad.json() as { problems: Record<string, string> }).problems).sort())
      .toEqual(['cost.design', 'feature.design', 'feature.voice', 'monthly.gold', 'monthly.pro']);
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: { features: [] } })).status).toBe(400);
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: { other: 1 } })).status).toBe(400);
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: {} })).status).toBe(400);
    expect((await auditActions(env)).some((e) => e.action.startsWith('ai.settings'))).toBe(false);
  });

  it('refuses a change from another site, too big, or without a recent passkey sign-in', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    const change = { features: { design: false } };
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: change, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: change, type: 'text/plain' })).status).toBe(403);
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: { features: { design: false }, pad: 'x'.repeat(70 * 1024) } })).status).toBe(413);
    const someone = await signIn(env, 'someone@example.test');
    expect((await call(env, '/api/admin/ai', { cookie: someone, body: change })).status).toBe(403);
    ageSessions(env);
    const stale = await call(env, '/api/admin/ai', { cookie: admin, body: change });
    expect(stale.status).toBe(403);
    expect((await stale.json() as { code: string }).code).toBe('SESSION_NOT_FRESH');
    // An admin who signed in with an emailed code only must use a passkey first.
    const emailed = await signIn(env, ADMIN);
    expect((await call(env, '/api/admin/ai', { cookie: emailed, body: change })).status).toBe(403);
    expect((await auditActions(env)).some((e) => e.action.startsWith('ai.settings'))).toBe(false);
  });

  it('saves a change, logs only what changed with before and after, and the studio sees it at once', async () => {
    const env = on(devEnv());
    const admin = await signInWithPasskey(env, ADMIN);
    const user = await signIn(env, 'maker@example.test');
    const saved = await call(env, '/api/admin/ai', { cookie: admin, body: { features: { caption: false }, costs: { design: 12 }, monthly: { free: 40 } } });
    expect(saved.status).toBe(200);
    expect((await saved.json() as Report).effective).toMatchObject({ features: { caption: false, design: true }, costs: { design: 12 }, monthly: { free: 40 } });
    const entry = (await auditActions(env)).find((e) => e.action === 'ai.settings.changed');
    expect(JSON.parse(entry?.before ?? '{}')).toEqual({ 'feature.caption': true, 'cost.design': null, 'monthly.free': null });
    expect(JSON.parse(entry?.after ?? '{}')).toEqual({ 'feature.caption': false, 'cost.design': 12, 'monthly.free': 40 });
    // The status the studio reads: no wait for the minute's copy to run out.
    const status = await (await call(env, '/api/ai/status', { cookie: user })).json() as { features: Record<string, boolean>; credits: { allowance: number; costs: Record<string, number> } };
    expect(status.features).toEqual({ design: true, caption: false, change: true });
    expect(status.credits.allowance).toBe(40);
    expect(status.credits.costs.design).toBe(12);
    // A caption is refused while it is off.
    const caption = await call(env, '/api/ai/caption', { cookie: user, body: { texts: ['Hello'] } });
    expect(caption.status).toBe(503);
    // Back to the default: the number is taken away, not stored again.
    expect((await call(env, '/api/admin/ai', { cookie: admin, body: { costs: { design: null } } })).status).toBe(200);
    const row = await env.DB.prepare("SELECT value FROM admin_setting WHERE key = 'ai.settings'").first<{ value: string }>();
    expect(JSON.parse(row?.value ?? '{}')).toEqual({ features: { design: true, change: true, caption: false, subtitles: true }, overrides: { monthly: { free: 40 } } });
  });

  it('resets every setting, logged', async () => {
    const env = on(devEnv());
    const admin = await signInWithPasskey(env, ADMIN);
    await call(env, '/api/admin/ai', { cookie: admin, body: { features: { design: false }, monthly: { team: 90 } } });
    const reset = await call(env, '/api/admin/ai/reset', { cookie: admin, body: {} });
    expect(reset.status).toBe(200);
    expect((await reset.json() as Report).effective).toMatchObject({ features: { design: true }, monthly: { team: 75 } });
    const entry = (await auditActions(env)).find((e) => e.action === 'ai.settings.reset');
    expect(JSON.parse(entry?.before ?? '{}')).toEqual({ 'feature.design': false, 'monthly.team': 90 });
    expect(JSON.parse(entry?.after ?? '{}')).toEqual({ 'feature.design': true, 'monthly.team': null });
  });

  it('counts this month’s credits by plan, with no person named', async () => {
    const env = devEnv();
    const admin = await signInWithPasskey(env, ADMIN);
    await signIn(env, 'maker@example.test');
    const id = await idOf(env, 'maker@example.test');
    const month = new Date().toISOString().slice(0, 7);
    env.DB.sqlite.prepare('INSERT INTO ai_usage (pool, month, credits, updated_at) VALUES (?, ?, 17, 1)').run(id, month);
    const text = await (await call(env, '/api/admin/ai', { cookie: admin })).text();
    expect(text).not.toContain(id);
    expect(text).not.toContain('maker@');
    expect((JSON.parse(text) as Report).use.byPlan.free).toEqual({ pools: 1, credits: 17 });
  });
});
