import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CATALOGUE, GB } from '../../src/plans/catalogue';
import { DAY_MS } from '../../src/plans/trial';
import { memoryDb } from './_test/memoryDb';
import { applyOverrides, clearPriceOverride, loadCatalogue, setPriceOverride } from './catalogue';
import type { Email } from './emails';
import { trialReminderEmail } from './emails';
import { runDailyPlanJobs } from './jobs';
import { RATES_URL, getRates, parseOpenErApi } from './rates';
import { handlePlansApi, type PlansContext } from './routes';
import { emailKey, getTrial, listTrials, startTrial, statusFor, type Account } from './trials';

/**
 * The plans service (D-188) against a real SQLite with the real migration.
 * The network is never reached: `fetch` is a recorded answer or a failure.
 */

const FIXTURE = readFileSync(new URL('../../tests/fixtures/open-er-api-usd.json', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-09T12:00:00Z');
const HOUR = 60 * 60 * 1000;

type Calls = { count: number; urls: string[] };

function recorded(calls: Calls = { count: 0, urls: [] }): typeof fetch {
  return (input) => {
    calls.count += 1;
    calls.urls.push(input instanceof Request ? input.url : input.toString());
    return Promise.resolve(new Response(FIXTURE, { status: 200, headers: { 'Content-Type': 'application/json' } }));
  };
}

function failing(calls: Calls = { count: 0, urls: [] }): typeof fetch {
  return () => {
    calls.count += 1;
    return Promise.reject(new TypeError('network blocked'));
  };
}

const ADA: Account = { id: 'user-ada', email: 'ada@example.com', paidPlan: 'free' };

describe('prices the admin has changed (D-189)', () => {
  it('lays overrides over the defaults and ignores anything unknown or unreasonable', () => {
    const changed = applyOverrides(DEFAULT_CATALOGUE, [
      { key: 'pro.monthlyCents', value: 400 },
      { key: 'team.10.monthlyCents', value: 3900 },
      { key: 'yearly.monthsCharged', value: 11 },
      { key: 'team.7.monthlyCents', value: 1 },
      { key: 'pro.storageGb', value: 0 },
      { key: 'yearly.monthsCharged', value: 20 },
      { key: 'free.monthlyCents', value: 999 },
    ]);
    expect(changed.pro).toEqual({ monthlyCents: 400, storageGb: 20 });
    expect(changed.teams.find((t) => t.seats === 10)?.monthlyCents).toBe(3900);
    expect(changed.yearly.monthsCharged).toBe(11);
    expect(changed.teams.map((t) => t.seats)).toEqual([3, 5, 10, 20, 50]);
    expect(changed.free.monthlyCents).toBe(0);
  });

  it('reads them from D1, and falls back to the defaults without the table', async () => {
    const db = memoryDb();
    expect(await loadCatalogue(db)).toEqual(DEFAULT_CATALOGUE);
    expect(await setPriceOverride(db, 'pro.monthlyCents', 350, 'admin-1', NOW)).toBe(true);
    expect(await setPriceOverride(db, 'pro.monthlyCents', 375, 'admin-1', NOW + 1)).toBe(true);
    expect(await setPriceOverride(db, 'nonsense', 1, 'admin-1', NOW)).toBe(false);
    expect((await loadCatalogue(db)).pro.monthlyCents).toBe(375);
    await clearPriceOverride(db, 'pro.monthlyCents');
    expect((await loadCatalogue(db)).pro.monthlyCents).toBe(300);
    expect(await loadCatalogue(memoryDb(false))).toEqual(DEFAULT_CATALOGUE);
  });
});

describe('exchange rates, at most once a day (D-188)', () => {
  it('reads the provider’s answer, keeping only the currencies offered', () => {
    const rates = parseOpenErApi(JSON.parse(FIXTURE), NOW);
    expect(rates?.rates['NGN']).toBe(1532.4417);
    expect(rates?.rates['JPY']).toBeUndefined();
    expect(rates?.rates['USD']).toBeUndefined();
    expect(rates?.updatedAt).toBe(1796774401 * 1000);
    expect(parseOpenErApi({ result: 'error', 'error-type': 'unsupported-code' }, NOW)).toBeNull();
    expect(parseOpenErApi('<html>', NOW)).toBeNull();
  });

  it('fetches once, then serves D1’s copy for a day', async () => {
    const db = memoryDb();
    const calls: Calls = { count: 0, urls: [] };
    const first = await getRates(db, recorded(calls), NOW);
    expect(first.stale).toBe(false);
    expect(first.rates?.rates['GBP']).toBe(0.7893);
    expect(calls).toEqual({ count: 1, urls: [RATES_URL] });
    await getRates(db, recorded(calls), NOW + 23 * HOUR);
    expect(calls.count).toBe(1);
    const next = await getRates(db, recorded(calls), NOW + 25 * HOUR);
    expect(calls.count).toBe(2);
    expect(next.rates?.fetchedAt).toBe(NOW + 25 * HOUR);
  });

  it('serves the last good rates, marked stale, when a fetch fails, and tries again an hour later', async () => {
    const db = memoryDb();
    await getRates(db, recorded(), NOW);
    const calls: Calls = { count: 0, urls: [] };
    const later = NOW + 2 * DAY_MS;
    const stale = await getRates(db, failing(calls), later);
    expect(stale.stale).toBe(true);
    expect(stale.rates?.fetchedAt).toBe(NOW);
    expect(stale.rates?.rates['NGN']).toBe(1532.4417);
    await getRates(db, failing(calls), later + 10 * 60_000);
    expect(calls.count).toBe(1);
    await getRates(db, failing(calls), later + HOUR + 1);
    expect(calls.count).toBe(2);
  });

  it('has no rates at all, US dollars only, when the first fetch fails', async () => {
    const db = memoryDb();
    const calls: Calls = { count: 0, urls: [] };
    expect(await getRates(db, failing(calls), NOW)).toEqual({ rates: null, stale: false });
    // Not again within the hour, however many people open the page.
    expect(await getRates(db, failing(calls), NOW + 60_000)).toEqual({ rates: null, stale: false });
    expect(calls.count).toBe(1);
    expect((await getRates(db, recorded(calls), NOW + HOUR + 1)).rates?.rates['GBP']).toBe(0.7893);
  });
});

describe('trials in D1 (D-188)', () => {
  it('starts one per account', async () => {
    const db = memoryDb();
    const started = await startTrial(db, ADA, NOW);
    expect(started).toEqual({ ok: true, trial: { userId: ADA.id, startedAt: NOW, endsAt: NOW + 7 * DAY_MS, reminderSentAt: null } });
    expect(await startTrial(db, ADA, NOW + 1)).toEqual({ ok: false, reason: 'trial-used' });
    // Still refused long after it has ended.
    expect(await startTrial(db, ADA, NOW + 90 * DAY_MS)).toEqual({ ok: false, reason: 'trial-used' });
  });

  it('starts one per email address, however it is written, on a new account', async () => {
    const db = memoryDb();
    await startTrial(db, ADA, NOW);
    expect(await startTrial(db, { id: 'user-ada-2', email: ' ADA+again@Example.com', paidPlan: 'free' }, NOW)).toEqual({ ok: false, reason: 'trial-used' });
    expect((await startTrial(db, { id: 'user-bo', email: 'bo@example.com', paidPlan: 'free' }, NOW)).ok).toBe(true);
  });

  it('keeps a hash of the address, not the address', async () => {
    const db = memoryDb();
    await startTrial(db, ADA, NOW);
    const row = db.sqlite.prepare('select * from "plan_trial"').get() as Record<string, unknown>;
    expect(JSON.stringify(row)).not.toContain('ada@');
    expect(row['email_key']).toBe(await emailKey('ADA@example.com'));
    expect(String(row['email_key'])).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses the signed out and paid plans; there are no team trials', async () => {
    const db = memoryDb();
    expect(await startTrial(db, null, NOW)).toEqual({ ok: false, reason: 'signed-out' });
    expect(await startTrial(db, { ...ADA, paidPlan: 'team' }, NOW)).toEqual({ ok: false, reason: 'already-paid' });
    expect(await startTrial(db, { ...ADA, paidPlan: 'pro' }, NOW)).toEqual({ ok: false, reason: 'already-paid' });
  });

  it('tells the studio its state, and that a second account on the address cannot start one', async () => {
    const db = memoryDb();
    expect(await statusFor(db, ADA, NOW)).toEqual({ state: 'none', canStart: true });
    await startTrial(db, ADA, NOW);
    expect(await statusFor(db, ADA, NOW + 5 * DAY_MS)).toMatchObject({ state: 'active', daysLeft: 2, reminderDue: true });
    expect(await statusFor(db, ADA, NOW + 7 * DAY_MS)).toMatchObject({ state: 'ended', reminderDue: false });
    expect(await statusFor(db, { id: 'other', email: 'ada@example.com', paidPlan: 'free' }, NOW)).toEqual({ state: 'none', canStart: false });
  });

  it('lists who is on a trial for the admin (D-189)', async () => {
    const db = memoryDb();
    db.sqlite.exec(`insert into "user" ("id", "name", "email") values ('user-ada', 'Ada', 'ada@example.com'), ('user-bo', 'Bo', 'bo@example.com')`);
    await startTrial(db, ADA, NOW - 10 * DAY_MS);
    await startTrial(db, { id: 'user-bo', email: 'bo@example.com', paidPlan: 'free' }, NOW - DAY_MS);
    const active = await listTrials(db, { now: NOW });
    expect(active.map((t) => [t.userId, t.email, t.name, t.state])).toEqual([['user-bo', 'bo@example.com', 'Bo', 'active']]);
    expect((await listTrials(db, { state: 'ended', now: NOW })).map((t) => t.userId)).toEqual(['user-ada']);
    expect((await listTrials(db, { state: 'all', now: NOW })).map((t) => t.userId)).toEqual(['user-bo', 'user-ada']);
    expect(await listTrials(db, { state: 'all', now: NOW, limit: 1, offset: 1 })).toHaveLength(1);
  });
});

describe('the daily job (D-188)', () => {
  it('emails the day-5 reminder once, and settles ended trials with a 30-day read-only grace over 1 GB', async () => {
    const db = memoryDb();
    await startTrial(db, ADA, NOW);
    await startTrial(db, { id: 'user-bo', email: 'bo@example.com', paidPlan: 'free' }, NOW);
    const sent: { userId: string; email: Email }[] = [];
    const deps = {
      fetch: recorded(),
      appUrl: 'https://studio.example.test/',
      sendEmail: (userId: string, email: Email) => { sent.push({ userId, email }); return Promise.resolve(); },
      storedBytes: (userId: string) => Promise.resolve(userId === ADA.id ? 3 * GB : 0.2 * GB),
    };

    expect(await runDailyPlanJobs(db, { ...deps, now: NOW + 4 * DAY_MS })).toMatchObject({ remindersSent: 0, trialsSettled: 0, ratesFetched: true });
    expect(await runDailyPlanJobs(db, { ...deps, now: NOW + 5 * DAY_MS })).toMatchObject({ remindersSent: 2 });
    expect(sent.map((s) => s.userId).sort()).toEqual(['user-ada', 'user-bo']);
    expect(sent[0]?.email.subject).toBe('Your Pro trial ends in two days');
    expect(sent[0]?.email.text).toContain('https://studio.example.test/order?plan=pro');
    expect(await runDailyPlanJobs(db, { ...deps, now: NOW + 6 * DAY_MS })).toMatchObject({ remindersSent: 0 });
    expect((await getTrial(db, ADA.id))?.reminderSentAt).toBe(NOW + 5 * DAY_MS);

    expect(await runDailyPlanJobs(db, { ...deps, now: NOW + 7 * DAY_MS })).toMatchObject({ trialsSettled: 2 });
    const rows = db.sqlite.prepare('select "user_id", "stored_bytes_at_end", "read_only_until" from "plan_trial" order by "user_id"').all();
    expect(rows).toEqual([
      { user_id: 'user-ada', stored_bytes_at_end: 3 * GB, read_only_until: NOW + 37 * DAY_MS },
      { user_id: 'user-bo', stored_bytes_at_end: 0.2 * GB, read_only_until: null },
    ]);
    expect(await runDailyPlanJobs(db, { ...deps, now: NOW + 8 * DAY_MS })).toMatchObject({ trialsSettled: 0 });
  });

  it('tries a failed email again the next day', async () => {
    const db = memoryDb();
    await startTrial(db, ADA, NOW);
    const deps = { fetch: failing(), appUrl: 'https://studio.example.test', now: NOW + 5 * DAY_MS };
    expect(await runDailyPlanJobs(db, { ...deps, sendEmail: () => Promise.reject(new Error('mail down')) }))
      .toMatchObject({ remindersSent: 0, reminderFailures: 1, ratesFetched: false });
    expect(await runDailyPlanJobs(db, { ...deps, now: NOW + 6 * DAY_MS, sendEmail: () => Promise.resolve() }))
      .toMatchObject({ remindersSent: 1 });
  });

  it('writes the reminder in plain words with one link', () => {
    const email = trialReminderEmail({ endsAt: NOW + 7 * DAY_MS, appUrl: 'https://studio.example.test' });
    expect(email.text).toContain('ends in two days, on Wednesday 16 December');
    expect(email.text).toContain('goes back to Free by itself');
    expect(email.html).toContain('href="https://studio.example.test/order?plan=pro&amp;billing=monthly&amp;from=trial"');
    expect(email.html).not.toMatch(/<script/i);
  });
});

describe('the plans API (D-188)', () => {
  const ctx = (over: Partial<PlansContext> = {}): PlansContext => ({ db: memoryDb(), now: NOW, fetch: recorded(), account: null, ...over });
  const call = (path: string, init: RequestInit = {}): Request => new Request(`https://studio.example.test${path}`, init);

  it('leaves other paths to the Worker', async () => {
    expect(await handlePlansApi(call('/api/auth/get-session'), ctx())).toBeNull();
    expect(await handlePlansApi(call('/api/plansx'), ctx())).toBeNull();
  });

  it('GET /api/plans: the catalogue, today’s rates and the attribution', async () => {
    const response = await handlePlansApi(call('/api/plans'), ctx());
    expect(response?.status).toBe(200);
    const body = await response?.json() as Record<string, unknown>;
    expect(body['catalogue']).toEqual(DEFAULT_CATALOGUE);
    expect((body['rates'] as { rates: Record<string, number> }).rates['NGN']).toBe(1532.4417);
    expect(body['ratesStale']).toBe(false);
    expect(body['attribution']).toEqual({ text: 'Rates by ExchangeRate-API', href: 'https://www.exchangerate-api.com' });
    const offline = await handlePlansApi(call('/api/plans'), ctx({ fetch: failing() }));
    expect(await offline?.json()).toMatchObject({ rates: null, ratesStale: false });
  });

  it('the trial: 401 signed out, 201 on start, 409 the second time', async () => {
    const db = memoryDb();
    expect((await handlePlansApi(call('/api/plans/trial', { method: 'POST' }), ctx({ db })))?.status).toBe(401);
    const started = await handlePlansApi(call('/api/plans/trial', { method: 'POST' }), ctx({ db, account: ADA }));
    expect(started?.status).toBe(201);
    expect(await started?.json()).toMatchObject({ trial: { state: 'active', daysLeft: 7, endsAt: NOW + 7 * DAY_MS } });
    const again = await handlePlansApi(call('/api/plans/trial', { method: 'POST' }), ctx({ db, account: ADA }));
    expect(again?.status).toBe(409);
    expect(await again?.json()).toEqual({ code: 'TRIAL_USED', message: 'This account has already had its free trial.' });
    const status = await handlePlansApi(call('/api/plans/trial'), ctx({ db, account: ADA, now: NOW + 5 * DAY_MS }));
    expect(await status?.json()).toMatchObject({ trial: { state: 'active', reminderDue: true, daysLeft: 2 } });
    expect((await handlePlansApi(call('/api/plans/trial'), ctx({ db })))?.status).toBe(401);
  });

  it('refuses a trial started from another site', async () => {
    const response = await handlePlansApi(call('/api/plans/trial', { method: 'POST', headers: { Origin: 'https://elsewhere.example' } }), ctx({ account: ADA }));
    expect(response?.status).toBe(403);
  });

  it('POST /api/plans/quote: a price fixed for 24 hours', async () => {
    const post = (body: unknown): Request => call('/api/plans/quote', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    const response = await handlePlansApi(post({ plan: 'team', seats: 5, billing: 'monthly', currency: 'ngn' }), ctx());
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      quote: { usdCents: 2250, currency: 'NGN', amount: 34480, rate: 1532.4417, quotedAt: NOW, expiresAt: NOW + DAY_MS },
      priced: { totalCents: 2250, storageGb: 125 },
    });
    const yearly = await handlePlansApi(post({ plan: 'pro', billing: 'yearly', extraStorageBlocks: 1, currency: 'USD' }), ctx({ fetch: failing() }));
    expect(await yearly?.json()).toMatchObject({ quote: { usdCents: 6000, amount: 60, currency: 'USD' } });
    expect((await handlePlansApi(post({ plan: 'team', seats: 60, billing: 'monthly' }), ctx()))?.status).toBe(422);
    expect((await handlePlansApi(post({ plan: 'free', billing: 'monthly' }), ctx()))?.status).toBe(400);
    expect((await handlePlansApi(post({ plan: 'pro', billing: 'weekly' }), ctx()))?.status).toBe(400);
    expect((await handlePlansApi(post({ plan: 'pro', billing: 'monthly', currency: 'NGN' }), ctx({ fetch: failing() })))?.status).toBe(422);
  });
});
