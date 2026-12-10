import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { effectivePlan } from '../src/entitlements/plan';
import { DAY_MS } from '../src/plans/trial';
import { AUTH_BASE_PATH } from './auth';
import { handleApi, runScheduled } from './app';
import type { Env } from './env';
import { parseOpenErApi, storeRates } from './plans/rates';
import { PAYMENT_DETAILS_PLACEHOLDER, DETAILS_TO_FOLLOW } from './orders/payment';
import { applyMigrations, memoryD1 } from './test/d1';
import { TEST_TOKEN } from './turnstile';

/*
 * Orders by hand and team seats (D-190), through the Worker's own
 * `handleApi`, on Better Auth's real D1 path over an in-memory SQLite: the
 * price worked out on the server, consent, the guard on each route, every
 * change of status, expiry, renewal and the seat limit.
 */

const ORIGIN = 'http://localhost:8787';
const ADMIN = 'admin@example.test';

type TestEnv = Env & { DB: ReturnType<typeof memoryD1> };

const REAL_DETAILS = JSON.stringify({
  GBP: { bankName: 'Test Bank plc', accountName: 'Q Motion Studio Ltd', accountNumber: '12345678', sortCode: '12-34-56' },
});

function devEnv(paymentDetails?: string): TestEnv {
  const db = memoryD1();
  applyMigrations(db);
  return {
    APP_URL: ORIGIN,
    PASSKEY_RP_ID: 'localhost',
    EMAIL_FROM: 'Q Motion Studio <sign-in@example.test>',
    BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production',
    TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
    ADMIN_EMAILS: ADMIN,
    ...(paymentDetails === undefined ? {} : { PAYMENT_DETAILS: paymentDetails }),
    DB: db,
    ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
  };
}

beforeAll(() => { vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests'))); });

const pending: Promise<unknown>[] = [];
const runtime = { dev: true, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); } };
let visitor = 0;

async function settle(): Promise<void> { await Promise.all(pending.splice(0)); }

type Init = { method?: string; cookie?: string; body?: unknown; origin?: string | null; captcha?: string | null; ip?: string };

async function call(env: Env, path: string, init: Init = {}): Promise<Response> {
  const headers: Record<string, string> = { 'x-dev-client-ip': init.ip ?? '203.0.113.200' };
  if (init.cookie !== undefined) headers['Cookie'] = init.cookie;
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (init.origin !== null) headers['Origin'] = init.origin ?? ORIGIN;
  if (init.captcha !== null) headers['x-captcha-response'] = init.captcha ?? TEST_TOKEN;
  const response = await handleApi(new Request(`${ORIGIN}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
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

async function adminSession(env: TestEnv): Promise<string> {
  const cookie = await signIn(env, ADMIN);
  env.DB.sqlite.prepare('UPDATE session SET signInMethod = ? WHERE userId = (SELECT id FROM "user" WHERE email = ?)').run('passkey', ADMIN);
  return cookie;
}

async function idOf(env: TestEnv, email: string): Promise<string> {
  return (await env.DB.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<{ id: string }>())?.id ?? '';
}

type UserPlan = { plan: string; planEndsAt: string | null; planSeats: number | null };
async function planOf(env: TestEnv, email: string): Promise<UserPlan> {
  return (await env.DB.prepare('SELECT plan, planEndsAt, planSeats FROM "user" WHERE email = ?').bind(email).first<UserPlan>()) ?? { plan: '', planEndsAt: null, planSeats: null };
}

async function mailTo(env: TestEnv, email: string): Promise<{ subject: string; text: string; html: string }[]> {
  return (await env.DB.prepare('SELECT subject, text, html FROM dev_mailbox WHERE recipient = ? ORDER BY at').bind(email).all<{ subject: string; text: string; html: string }>()).results;
}

function orderBody(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    plan: 'pro', billing: 'monthly', extraStorageBlocks: 0, currency: 'USD', name: 'Ada Buyer', email: 'ada@example.test',
    organisation: 'Ada & Co', country: 'GB', note: 'Invoice please', consentTerms: true, consentStartNow: true, consentNews: false,
    shownUsdCents: 300, ...over,
  };
}

type OrderAnswer = { order: { reference: string; status: string; usdCents: number; currency: string; currencyAmount: number }; payment: { ready: boolean; message?: string; lines?: { label: string; value: string }[] } };

async function placeOrder(env: TestEnv, cookie: string, over: Record<string, unknown> = {}): Promise<OrderAnswer> {
  const response = await call(env, '/api/orders', { cookie, body: orderBody(over) });
  expect(response.status, await response.clone().text()).toBe(201);
  return await response.json() as OrderAnswer;
}

async function orderIdOf(env: TestEnv, reference: string): Promise<string> {
  return (await env.DB.prepare('SELECT id FROM plan_order WHERE reference = ?').bind(reference).first<{ id: string }>())?.id ?? '';
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

describe('placing an order (D-190)', () => {
  it('works the price out again and never takes the browser\'s figure', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'buyer1@example.test');
    // Team of 5, yearly (10 months), with 2 blocks of 100 GB: 22,500 + 6,000 cents.
    const placed = await placeOrder(env, cookie, { plan: 'team', seats: 5, billing: 'yearly', extraStorageBlocks: 2, shownUsdCents: 28_500, usdCents: 1 });
    expect(placed.order.usdCents).toBe(28_500);
    expect(placed.order.reference).toMatch(/^QMS-[2-9A-HJKMNP-Z]{5}$/);
    expect(placed.order.status).toBe('awaiting-payment');
    const row = await env.DB.prepare('SELECT usd_cents, storage_gb, seats FROM plan_order').first<{ usd_cents: number; storage_gb: number; seats: number }>();
    expect(row).toEqual({ usd_cents: 28_500, storage_gb: 325, seats: 5 });

    // A price the page showed that is not the price: refused, with the real one.
    const changed = await call(env, '/api/orders', { cookie, body: orderBody({ shownUsdCents: 1 }) });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: 'PRICE_CHANGED', usdCents: 300 });

    // A team size with no bundle is Custom, priced by the calculator only.
    const custom = await call(env, '/api/orders', { cookie, body: orderBody({ plan: 'team', seats: 7 }) });
    expect(custom.status).toBe(400);
    expect((await custom.json() as { problems: Record<string, string> }).problems).toHaveProperty('plan');
  });

  it('fixes the buyer\'s currency at today\'s rate, with US dollars as the binding price', async () => {
    const env = devEnv();
    const rates = parseOpenErApi(JSON.parse(readFileSync('tests/fixtures/open-er-api-usd.json', 'utf8')) as unknown, Date.now());
    if (rates === null) throw new Error('fixture');
    await storeRates(env.DB, rates, Date.now());
    const cookie = await signIn(env, 'buyer2@example.test');
    const placed = await placeOrder(env, cookie, { currency: 'GBP' });
    expect(placed.order.usdCents).toBe(300);
    expect(placed.order.currency).toBe('GBP');
    expect(placed.order.currencyAmount).toBeCloseTo(3 * (rates.rates['GBP'] ?? 0), 2);
  });

  it('needs both consent boxes and records each with its time and the wording\'s version', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'buyer3@example.test');
    const missing = await call(env, '/api/orders', { cookie, body: orderBody({ consentTerms: false, consentStartNow: undefined }) });
    expect(missing.status).toBe(400);
    expect(Object.keys((await missing.json() as { problems: Record<string, string> }).problems).sort()).toEqual(['consentStartNow', 'consentTerms']);
    const before = Date.now();
    await placeOrder(env, cookie, { consentNews: true });
    const row = await env.DB.prepare('SELECT consent_version, consent_terms_at, consent_start_now_at, consent_news, consent_news_at FROM plan_order')
      .first<{ consent_version: string; consent_terms_at: number; consent_start_now_at: number; consent_news: number; consent_news_at: number }>();
    expect(row?.consent_version).toBe('2026-12-09');
    expect(row?.consent_terms_at).toBeGreaterThanOrEqual(before);
    expect(row?.consent_start_now_at).toBeGreaterThanOrEqual(before);
    expect(row?.consent_news).toBe(1);
    expect(row?.consent_news_at).toBeGreaterThanOrEqual(before);
    const consent = await env.DB.prepare('SELECT opted_in, at FROM marketing_consent').first<{ opted_in: number; at: number }>();
    expect(consent?.opted_in).toBe(1);
  });

  it('needs a session, the site\'s own origin and a Turnstile pass', async () => {
    const env = devEnv();
    expect((await call(env, '/api/orders', { body: orderBody() })).status).toBe(401);
    const cookie = await signIn(env, 'buyer4@example.test');
    expect((await call(env, '/api/orders', { cookie, body: orderBody(), origin: 'https://evil.example' })).status).toBe(403);
    const noCaptcha = await call(env, '/api/orders', { cookie, body: orderBody(), captcha: null });
    expect(noCaptcha.status).toBe(403);
    expect((await noCaptcha.json() as { code: string }).code).toBe('CAPTCHA_FAILED');
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM plan_order').first<{ n: number }>())?.n).toBe(0);
  });

  it('limits orders per account and per visitor', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'buyer5@example.test');
    for (let i = 0; i < 5; i++) await placeOrder(env, cookie);
    expect((await call(env, '/api/orders', { cookie, body: orderBody() })).status).toBe(429);
    // Another account from the same visitor: allowed until the visitor's ten.
    const other = await signIn(env, 'buyer6@example.test');
    for (let i = 0; i < 4; i++) await placeOrder(env, other);
    expect((await call(env, '/api/orders', { cookie: other, body: orderBody() })).status).toBe(429);
  });

  it('emails the buyer how to pay, and every admin the order with a link to it', async () => {
    const env = devEnv();
    const cookie = await signIn(env, 'buyer7@example.test');
    const placed = await placeOrder(env, cookie, { email: 'billing@example.test', note: '<script>alert(1)</script>' });
    const buyer = await mailTo(env, 'billing@example.test');
    expect(buyer).toHaveLength(1);
    expect(buyer[0]?.subject).toContain(placed.order.reference);
    expect(buyer[0]?.text).toContain('$3.00');
    expect(buyer[0]?.text).toContain(DETAILS_TO_FOLLOW);
    const admin = await mailTo(env, ADMIN);
    const newOrder = admin.find((m) => m.subject.startsWith('New order'));
    expect(newOrder?.text).toContain(`/admin#orders/${await orderIdOf(env, placed.order.reference)}`);
    expect(newOrder?.html).not.toContain('<script>');
    expect(newOrder?.html).toContain('&#60;script&#62;');
  });
});

describe('payment details', () => {
  it('never shows a placeholder: until they are real, the details follow by email', async () => {
    const env = devEnv(JSON.stringify(PAYMENT_DETAILS_PLACEHOLDER));
    const cookie = await signIn(env, 'payer1@example.test');
    const placed = await placeOrder(env, cookie, { currency: 'USD' });
    expect(placed.payment).toEqual({ ready: false, currency: 'USD', message: DETAILS_TO_FOLLOW });
    const [mail] = await mailTo(env, 'ada@example.test');
    expect(mail?.text).not.toMatch(/PLACEHOLDER/i);
    expect(mail?.html).not.toMatch(/PLACEHOLDER/i);
  });

  it('shows the account for the buyer\'s currency once it is set, and US dollars for the rest', async () => {
    const env = devEnv(REAL_DETAILS);
    const rates = parseOpenErApi(JSON.parse(readFileSync('tests/fixtures/open-er-api-usd.json', 'utf8')) as unknown, Date.now());
    if (rates === null) throw new Error('fixture');
    await storeRates(env.DB, rates, Date.now());
    const cookie = await signIn(env, 'payer2@example.test');
    const gbp = await placeOrder(env, cookie, { currency: 'GBP' });
    expect(gbp.payment.ready).toBe(true);
    expect(gbp.payment.lines).toContainEqual({ label: 'Sort code', value: '12-34-56' });
    const [mail] = await mailTo(env, 'ada@example.test');
    expect(mail?.text).toContain('12345678');
    expect(mail?.text).toContain(gbp.order.reference);
    // No US dollar account set: euros pay into it, so the details follow.
    const eur = await placeOrder(env, cookie, { currency: 'EUR' });
    expect(eur.payment).toMatchObject({ ready: false, currency: 'USD' });
    // The buyer reads their own order, not anyone else's.
    expect((await call(env, `/api/orders/${gbp.order.reference}`, { cookie })).status).toBe(200);
    const stranger = await signIn(env, 'stranger@example.test');
    expect((await call(env, `/api/orders/${gbp.order.reference}`, { cookie: stranger })).status).toBe(404);
  });
});

describe('the admin\'s changes (D-190)', () => {
  it('marks an order paid: the plan, the end date, the audit log and the buyer\'s email', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'paid1@example.test');
    const placed = await placeOrder(env, buyer, { plan: 'team', seats: 3, shownUsdCents: 1_500, email: 'paid1@example.test' });
    const id = await orderIdOf(env, placed.order.reference);
    const admin = await adminSession(env);

    // Signed in as anyone else: refused.
    expect((await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: buyer, body: { paymentReference: 'x', paidOn: today() } })).status).toBe(403);
    // A future date is refused.
    const future = new Date(Date.now() + 3 * DAY_MS).toISOString().slice(0, 10);
    expect((await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: admin, body: { paymentReference: 'BANK-1', paidOn: future } })).status).toBe(400);

    const paid = await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: admin, body: { paymentReference: 'BANK-1', paidOn: today() } });
    expect(paid.status, await paid.clone().text()).toBe(200);
    const plan = await planOf(env, 'paid1@example.test');
    expect(plan.plan).toBe('team');
    expect(plan.planSeats).toBe(3);
    const ends = new Date(Date.parse(`${today()}T00:00:00Z`));
    ends.setUTCMonth(ends.getUTCMonth() + 1);
    expect(plan.planEndsAt?.slice(0, 10)).toBe(ends.toISOString().slice(0, 10));
    const actions = (await env.DB.prepare('SELECT action FROM audit_log ORDER BY at').all<{ action: string }>()).results.map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['order.placed', 'admin.order.paid', 'admin.user.plan-changed']));
    expect((await mailTo(env, 'paid1@example.test')).some((m) => m.subject.startsWith('Payment received'))).toBe(true);

    // Twice is refused: it has moved on.
    expect((await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: admin, body: { paymentReference: 'BANK-1', paidOn: today() } })).status).toBe(409);
    // Paid is refunded, not cancelled.
    expect((await call(env, `/api/admin/orders/${id}/cancel`, { cookie: admin, body: {} })).status).toBe(409);
  });

  it('needs a passkey sign-in from the last 10 minutes for every change', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'fresh1@example.test');
    const placed = await placeOrder(env, buyer);
    const id = await orderIdOf(env, placed.order.reference);
    const admin = await adminSession(env);
    env.DB.sqlite.prepare('UPDATE session SET createdAt = ?').run(new Date(Date.now() - 20 * 60_000).toISOString());
    for (const action of ['mark-paid', 'cancel', 'refund']) {
      const response = await call(env, `/api/admin/orders/${id}/${action}`, { cookie: admin, body: {} });
      expect(response.status, action).toBe(403);
      expect((await response.json() as { code: string }).code).toBe('SESSION_NOT_FRESH');
    }
    // Reading still works.
    expect((await call(env, `/api/admin/orders/${id}`, { cookie: admin })).status).toBe(200);
  });

  it('cancels an unpaid order and refunds a paid one back to Free', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'refund1@example.test');
    const admin = await adminSession(env);
    const first = await orderIdOf(env, (await placeOrder(env, buyer, { email: 'refund1@example.test' })).order.reference);
    const cancelled = await call(env, `/api/admin/orders/${first}/cancel`, { cookie: admin, body: { reason: 'Ordered twice' } });
    expect(cancelled.status).toBe(200);
    expect((await call(env, `/api/admin/orders/${first}/mark-paid`, { cookie: admin, body: { paymentReference: 'x', paidOn: today() } })).status).toBe(409);

    const second = await orderIdOf(env, (await placeOrder(env, buyer, { email: 'refund1@example.test' })).order.reference);
    expect((await call(env, `/api/admin/orders/${second}/refund`, { cookie: admin, body: { amountCents: 300, reason: 'x' } })).status).toBe(409);
    await call(env, `/api/admin/orders/${second}/mark-paid`, { cookie: admin, body: { paymentReference: 'BANK-2', paidOn: today() } });
    expect((await planOf(env, 'refund1@example.test')).plan).toBe('pro');
    expect((await call(env, `/api/admin/orders/${second}/refund`, { cookie: admin, body: { amountCents: 301, reason: 'Too much' } })).status).toBe(400);
    expect((await call(env, `/api/admin/orders/${second}/refund`, { cookie: admin, body: { amountCents: 300, reason: '' } })).status).toBe(400);
    const refunded = await call(env, `/api/admin/orders/${second}/refund`, { cookie: admin, body: { amountCents: 300, reason: 'Changed their mind' } });
    expect(refunded.status).toBe(200);
    expect(await planOf(env, 'refund1@example.test')).toEqual({ plan: 'free', planEndsAt: null, planSeats: null });
    const subjects = (await mailTo(env, 'refund1@example.test')).map((m) => m.subject);
    expect(subjects.some((s) => s.includes('has been cancelled'))).toBe(true);
    expect(subjects.some((s) => s.startsWith('Your refund'))).toBe(true);
    const audit = (await env.DB.prepare("SELECT action, detail FROM audit_log WHERE action LIKE 'admin.order.%' AND action <> 'admin.order.viewed' ORDER BY at").all<{ action: string; detail: string }>()).results;
    expect(audit.map((a) => a.action)).toEqual(['admin.order.cancelled', 'admin.order.paid', 'admin.order.refunded']);
    expect(audit[2]?.detail).toContain('"refundUsdCents":300');
  });

  it('lists orders by status and search, with both amounts', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'list1@example.test');
    const placed = await placeOrder(env, buyer, { organisation: 'Findable Ltd' });
    await placeOrder(env, buyer);
    const admin = await adminSession(env);
    const all = await (await call(env, '/api/admin/orders', { cookie: admin })).json() as { total: number; counts: Record<string, number> };
    expect(all.total).toBe(2);
    expect(all.counts['awaiting-payment']).toBe(2);
    const found = await (await call(env, '/api/admin/orders?q=findable', { cookie: admin })).json() as { orders: { reference: string; currency: string; usdCents: number }[] };
    expect(found.orders.map((o) => o.reference)).toEqual([placed.order.reference]);
    const paid = await (await call(env, '/api/admin/orders?status=paid', { cookie: admin })).json() as { total: number };
    expect(paid.total).toBe(0);
  });
});

describe('the daily job (D-190)', () => {
  it('reminds on day 5 and marks the order expired on day 8', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'expire1@example.test');
    const placed = await placeOrder(env, buyer, { email: 'expire1@example.test' });
    const created = Date.now();
    const day = (n: number): number => Math.floor(created / DAY_MS) * DAY_MS + (n - 1) * DAY_MS + 6 * 3_600_000;
    await runScheduled(env, runtime, day(4));
    await settle();
    expect((await mailTo(env, 'expire1@example.test')).map((m) => m.subject).filter((s) => s.startsWith('Reminder'))).toHaveLength(0);
    const report = await runScheduled(env, runtime, day(5));
    expect(report.orderReminders).toBe(1);
    await runScheduled(env, runtime, day(6));
    expect((await mailTo(env, 'expire1@example.test')).filter((m) => m.subject.startsWith('Reminder'))).toHaveLength(1);
    await runScheduled(env, runtime, day(7));
    expect((await env.DB.prepare('SELECT status FROM plan_order').first<{ status: string }>())?.status).toBe('awaiting-payment');
    const expired = await runScheduled(env, runtime, day(8));
    expect(expired.ordersExpired).toBe(1);
    expect((await env.DB.prepare('SELECT status FROM plan_order WHERE reference = ?').bind(placed.order.reference).first<{ status: string }>())?.status).toBe('expired');
    expect((await mailTo(env, 'expire1@example.test')).some((m) => m.subject.includes('has closed'))).toBe(true);
  });

  it('sends renewal reminders 7 days and 1 day before the end, then the plan returns to Free', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'renew1@example.test');
    const admin = await adminSession(env);
    const id = await orderIdOf(env, (await placeOrder(env, buyer, { email: 'renew1@example.test' })).order.reference);
    await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: admin, body: { paymentReference: 'BANK-3', paidOn: today() } });
    const ends = Date.parse((await planOf(env, 'renew1@example.test')).planEndsAt ?? '');
    expect(Number.isFinite(ends)).toBe(true);

    expect((await runScheduled(env, runtime, ends - 10 * DAY_MS)).renewalReminders).toBe(0);
    expect((await runScheduled(env, runtime, ends - 6 * DAY_MS)).renewalReminders).toBe(1);
    expect((await runScheduled(env, runtime, ends - 5 * DAY_MS)).renewalReminders).toBe(0);
    expect((await runScheduled(env, runtime, ends - DAY_MS / 2)).renewalReminders).toBe(1);
    await settle();
    const subjects = (await mailTo(env, 'renew1@example.test')).map((m) => m.subject);
    expect(subjects).toEqual(expect.arrayContaining(['Your plan ends in 7 days', 'Your plan ends tomorrow']));
    const reminder = (await mailTo(env, 'renew1@example.test')).find((m) => m.subject === 'Your plan ends tomorrow');
    expect(reminder?.text).toContain('/order?plan=pro&billing=monthly');

    const after = await runScheduled(env, runtime, ends + DAY_MS / 4);
    expect(after.plansEnded).toBe(1);
    await settle();
    expect((await mailTo(env, 'renew1@example.test')).some((m) => m.subject === 'Your plan has ended')).toBe(true);
    // Worked out from the end date: Free without any job changing the row.
    expect(effectivePlan('pro', ends, ends + DAY_MS / 4)).toBe('free');
    // Nothing is sent twice.
    expect((await runScheduled(env, runtime, ends + DAY_MS)).plansEnded).toBe(0);
  });

  it('continues a renewal paid early from the current end, so no days are lost', async () => {
    const env = devEnv();
    const buyer = await signIn(env, 'renew2@example.test');
    const admin = await adminSession(env);
    const first = await orderIdOf(env, (await placeOrder(env, buyer)).order.reference);
    await call(env, `/api/admin/orders/${first}/mark-paid`, { cookie: admin, body: { paymentReference: 'A', paidOn: today() } });
    const firstEnd = (await planOf(env, 'renew2@example.test')).planEndsAt ?? '';
    const second = await orderIdOf(env, (await placeOrder(env, buyer)).order.reference);
    await call(env, `/api/admin/orders/${second}/mark-paid`, { cookie: admin, body: { paymentReference: 'B', paidOn: today() } });
    const secondEnd = new Date((await planOf(env, 'renew2@example.test')).planEndsAt ?? '');
    const expected = new Date(firstEnd);
    expected.setUTCMonth(expected.getUTCMonth() + 1);
    expect(secondEnd.toISOString().slice(0, 10)).toBe(expected.toISOString().slice(0, 10));
  });
});

describe('team seats (D-190)', () => {
  it('invites up to the seat count, gives members the plan, and takes it away on removal', async () => {
    const env = devEnv();
    const owner = await signIn(env, 'owner1@example.test');
    const admin = await adminSession(env);
    // No team plan yet: no inviting.
    expect((await call(env, '/api/team/invites', { cookie: owner, body: { email: 'm1@example.test' } })).status).toBe(409);
    const id = await orderIdOf(env, (await placeOrder(env, owner, { plan: 'team', seats: 3, shownUsdCents: 1_500 })).order.reference);
    await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: admin, body: { paymentReference: 'T', paidOn: today() } });

    for (const email of ['m1@example.test', 'm2@example.test']) {
      expect((await call(env, '/api/team/invites', { cookie: owner, body: { email } })).status).toBe(201);
    }
    // Three seats: the owner and two invitations. A fourth person is refused.
    const full = await call(env, '/api/team/invites', { cookie: owner, body: { email: 'm3@example.test' } });
    expect(full.status).toBe(409);
    expect((await full.json() as { code: string }).code).toBe('NO_SEATS');

    const invite = (await mailTo(env, 'm1@example.test')).find((m) => m.subject.startsWith('You are invited'));
    const token = /invite=([A-Za-z0-9_-]+)/.exec(invite?.text ?? '')?.[1] ?? '';
    expect(token).not.toBe('');
    // Only the token's hash is kept.
    expect(JSON.stringify((await env.DB.prepare('SELECT * FROM team_invite').all()).results)).not.toContain(token);
    expect((await (await call(env, `/api/team/invite?token=${token}`)).json() as { invite: { state: string } }).invite.state).toBe('open');

    // Someone else's account cannot take it.
    const wrong = await signIn(env, 'notinvited@example.test');
    expect((await call(env, '/api/team/accept', { cookie: wrong, body: { token } })).status).toBe(409);
    const member = await signIn(env, 'm1@example.test');
    const accepted = await call(env, '/api/team/accept', { cookie: member, body: { token } });
    expect(accepted.status, await accepted.clone().text()).toBe(200);
    const memberPlan = await planOf(env, 'm1@example.test');
    expect(memberPlan.plan).toBe('team');
    expect(memberPlan.planEndsAt).toBe((await planOf(env, 'owner1@example.test')).planEndsAt);
    // Used once.
    expect((await call(env, '/api/team/accept', { cookie: member, body: { token } })).status).toBe(409);

    const team = await (await call(env, '/api/team', { cookie: owner })).json() as { team: { used: number; seats: number; members: { userId: string }[] } };
    expect(team.team.used).toBe(3);
    expect(team.team.seats).toBe(3);
    // The admin sees the members on the owner's account.
    const detail = await (await call(env, `/api/admin/users/${await idOf(env, 'owner1@example.test')}`, { cookie: admin })).json() as { team: { members: { email: string }[] } };
    expect(detail.team.members.map((m) => m.email)).toEqual(['m1@example.test']);

    // Only the owner removes, and only their own members.
    const memberId = await idOf(env, 'm1@example.test');
    expect((await call(env, `/api/team/members/${memberId}/remove`, { cookie: wrong, body: {} })).status).toBe(404);
    expect((await call(env, `/api/team/members/${memberId}/remove`, { cookie: owner, body: {} })).status).toBe(200);
    expect(await planOf(env, 'm1@example.test')).toEqual({ plan: 'free', planEndsAt: null, planSeats: null });
  });

  it('expires invitations after 7 days and moves members with the owner\'s plan', async () => {
    const env = devEnv();
    const owner = await signIn(env, 'owner2@example.test');
    const admin = await adminSession(env);
    const id = await orderIdOf(env, (await placeOrder(env, owner, { plan: 'team', seats: 3, shownUsdCents: 1_500 })).order.reference);
    await call(env, `/api/admin/orders/${id}/mark-paid`, { cookie: admin, body: { paymentReference: 'T', paidOn: today() } });
    await call(env, '/api/team/invites', { cookie: owner, body: { email: 'late@example.test' } });
    await call(env, '/api/team/invites', { cookie: owner, body: { email: 'joins@example.test' } });
    env.DB.sqlite.prepare("UPDATE team_invite SET expires_at = ? WHERE email = 'late@example.test'").run(Date.now() - 1);
    const lateToken = /invite=([A-Za-z0-9_-]+)/.exec((await mailTo(env, 'late@example.test'))[0]?.text ?? '')?.[1] ?? '';
    const late = await signIn(env, 'late@example.test');
    const refused = await call(env, '/api/team/accept', { cookie: late, body: { token: lateToken } });
    expect((await refused.json() as { code: string }).code).toBe('EXPIRED');
    // The expired invitation frees its seat.
    expect(((await (await call(env, '/api/team', { cookie: owner })).json()) as { team: { used: number } }).team.used).toBe(2);

    const joinsToken = /invite=([A-Za-z0-9_-]+)/.exec((await mailTo(env, 'joins@example.test'))[0]?.text ?? '')?.[1] ?? '';
    const joins = await signIn(env, 'joins@example.test');
    expect((await call(env, '/api/team/accept', { cookie: joins, body: { token: joinsToken } })).status).toBe(200);
    // A member cannot place an order of their own while on the team.
    expect((await call(env, '/api/orders', { cookie: joins, body: orderBody() })).status).toBe(409);
    // The owner's refund takes the member back to Free too.
    await call(env, `/api/admin/orders/${id}/refund`, { cookie: admin, body: { amountCents: 1_500, reason: 'Test' } });
    expect((await planOf(env, 'joins@example.test')).plan).toBe('free');
  });
});
