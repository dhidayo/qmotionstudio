import type { Rates } from '../../src/plans/currency';
import { CURRENCIES } from '../../src/plans/currency';
import { forget, remembered } from '../memo';
import type { PlansDb } from './db';

/**
 * Today's exchange rates (D-188): fetched at most once a day, kept in D1.
 *
 * Source: ExchangeRate-API's open access, https://open.er-api.com/v6/latest/USD.
 * Free, no key, updated daily, and it carries the Nigerian naira, which the
 * European Central Bank's reference rates (and Frankfurter, built on them) do
 * not. Its terms ask for the attribution the pricing page shows.
 *
 * - Rates younger than a day are served from D1 without a fetch.
 * - Older, a fetch is tried, at most once an hour however many visitors come.
 * - A failed fetch serves the last good rates, marked stale, with their date.
 * - With none at all, the page shows US dollars only.
 */

export const RATES_URL = 'https://open.er-api.com/v6/latest/USD';
export const RATES_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const RATES_RETRY_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5_000;

/** Only the currencies the page offers are kept: the provider sends 160. */
const KEPT = new Set(CURRENCIES.map((c) => c.code));

/**
 * The provider's answer, checked, as `Rates`. Null for anything else, an
 * answer with `"result": "error"` included.
 */
export function parseOpenErApi(body: unknown, fetchedAt: number): Rates | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b['result'] !== 'success' || b['base_code'] !== 'USD') return null;
  const updated = b['time_last_update_unix'];
  const table = b['rates'];
  if (typeof updated !== 'number' || typeof table !== 'object' || table === null) return null;
  const rates: Record<string, number> = {};
  for (const [code, rate] of Object.entries(table as Record<string, unknown>)) {
    if (KEPT.has(code) && code !== 'USD' && typeof rate === 'number' && Number.isFinite(rate) && rate > 0) rates[code] = rate;
  }
  if (Object.keys(rates).length === 0) return null;
  return { base: 'USD', rates, fetchedAt, updatedAt: updated * 1000 };
}

type Row = { rates: string; provider_updated_at: number; fetched_at: number; attempted_at: number };

export type RatesAnswer = { readonly rates: Rates | null; readonly stale: boolean };

async function readCached(db: PlansDb): Promise<{ rates: Rates | null; attemptedAt: number } | null> {
  try {
    const row = await db.prepare('select "rates", "provider_updated_at", "fetched_at", "attempted_at" from "exchange_rates" where "base" = ?').bind('USD').first<Row>();
    if (!row) return null;
    const table = JSON.parse(row.rates) as Record<string, number>;
    // A row with no rates records only a failed first attempt.
    const rates: Rates | null = Object.keys(table).length > 0
      ? { base: 'USD', rates: table, fetchedAt: row.fetched_at, updatedAt: row.provider_updated_at }
      : null;
    return { rates, attemptedAt: row.attempted_at };
  } catch {
    return null;
  }
}

async function fetchFresh(fetcher: typeof fetch, now: number): Promise<Rates | null> {
  try {
    const response = await fetcher(RATES_URL, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!response.ok) return null;
    return parseOpenErApi(await response.json() as unknown, now);
  } catch {
    return null;
  }
}

/**
 * The rates to show now, fetching only when the kept ones are a day old.
 * `fetcher` is the Worker's `fetch`; tests pass a recorded answer and never
 * reach the network.
 */
const RATES_MEMO = 'plans.rates';

export async function getRates(db: PlansDb, fetcher: typeof fetch, now: number): Promise<RatesAnswer> {
  // The stored row, from this Worker's short-lived copy (server/memo.ts) when it has one.
  const cached = await remembered(db, RATES_MEMO, now, () => readCached(db));
  const last = cached?.rates ?? null;
  if (last && now - last.fetchedAt < RATES_MAX_AGE_MS) return { rates: last, stale: false };
  if (cached && now - cached.attemptedAt < RATES_RETRY_MS) return { rates: last, stale: last !== null };
  return refreshRates(db, fetcher, now, last);
}

/**
 * Keeps rates as if just fetched. For the development build's stand-in for
 * the network (server/dev.ts: the browser tests post the recorded answer in
 * tests/fixtures), never reached in production.
 */
export async function storeRates(db: PlansDb, rates: Rates, now: number): Promise<void> {
  await db.prepare(
    'insert into "exchange_rates" ("base", "rates", "provider_updated_at", "fetched_at", "attempted_at") values (?, ?, ?, ?, ?) '
    + 'on conflict ("base") do update set "rates" = excluded."rates", "provider_updated_at" = excluded."provider_updated_at", '
    + '"fetched_at" = excluded."fetched_at", "attempted_at" = excluded."attempted_at"',
  ).bind('USD', JSON.stringify(rates.rates), rates.updatedAt, rates.fetchedAt, now).run();
  forget(db, RATES_MEMO);
}

/** Fetches now and keeps the answer; for the daily job, and for `getRates` when the rates are old. */
export async function refreshRates(db: PlansDb, fetcher: typeof fetch, now: number, previous: Rates | null = null): Promise<RatesAnswer> {
  const fresh = await fetchFresh(fetcher, now);
  try {
    if (fresh) {
      await db.prepare(
        'insert into "exchange_rates" ("base", "rates", "provider_updated_at", "fetched_at", "attempted_at") values (?, ?, ?, ?, ?) '
        + 'on conflict ("base") do update set "rates" = excluded."rates", "provider_updated_at" = excluded."provider_updated_at", '
        + '"fetched_at" = excluded."fetched_at", "attempted_at" = excluded."attempted_at"',
      ).bind('USD', JSON.stringify(fresh.rates), fresh.updatedAt, fresh.fetchedAt, now).run();
    } else {
      // The attempt is noted, so the next one waits an hour; the last good rates stay.
      await db.prepare(
        'insert into "exchange_rates" ("base", "rates", "provider_updated_at", "fetched_at", "attempted_at") values (?, ?, 0, 0, ?) '
        + 'on conflict ("base") do update set "attempted_at" = excluded."attempted_at"',
      ).bind('USD', '{}', now).run();
    }
  } catch {
    // Not kept this time; the answer still stands for this request.
  }
  forget(db, RATES_MEMO);
  if (fresh) return { rates: fresh, stale: false };
  const last = previous ?? (await readCached(db))?.rates ?? null;
  return { rates: last, stale: last !== null };
}
