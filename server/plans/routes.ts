import { readJsonObject } from '../jsonBody';
import { PLANS_API } from '../../src/plans/api';
import { priceOf, type Billing, type OrderChoice } from '../../src/plans/catalogue';
import { RATES_ATTRIBUTION, snapshotQuote } from '../../src/plans/currency';
import { trialStatus } from '../../src/plans/trial';
import { loadCatalogue } from './catalogue';
import { json, type PlansDb } from './db';
import { getRates } from './rates';
import { startTrial, statusFor, type Account } from './trials';

/**
 * The plans API (D-188), for the accounts service's Worker (D-187) to mount:
 *
 *   GET  /api/plans         the catalogue with the admin's prices, and today's rates
 *   GET  /api/plans/trial   the signed-in person's trial
 *   POST /api/plans/trial   start it
 *   POST /api/plans/quote   fix a price in a currency for 24 hours (D-190)
 *
 * `handlePlansApi` answers these and returns null for any other path, so it
 * sits in front of the Worker's own 404. It takes the signed-in account as
 * the Worker found it; it reads no cookies itself.
 */

export type PlansContext = {
  readonly db: PlansDb;
  readonly now: number;
  readonly fetch: typeof fetch;
  /** The signed-in account, or null. */
  readonly account: Account | null;
};

const REFUSALS = {
  'signed-out': { status: 401, code: 'UNAUTHORIZED', message: 'Sign in to start your free trial.' },
  'already-paid': { status: 409, code: 'ALREADY_PAID', message: 'Your account already has a paid plan.' },
  'trial-used': { status: 409, code: 'TRIAL_USED', message: 'This account has already had its free trial.' },
} as const;

/** A POST from another site is refused: the trial and the quote act for the signed-in person. */
function crossSite(request: Request): boolean {
  const origin = request.headers.get('Origin');
  return origin !== null && origin !== new URL(request.url).origin;
}

/** How long a browser keeps the price list. A price the admin changes shows everywhere within this. */
export const PLANS_CACHE = 'public, max-age=300';

export async function handlePlansApi(request: Request, ctx: PlansContext): Promise<Response | null> {
  const path = new URL(request.url).pathname.replace(/\/+$/, '');
  const method = request.method;

  if (path === PLANS_API.plans) {
    if (method !== 'GET') return json({ code: 'METHOD_NOT_ALLOWED' }, 405);
    const [catalogue, rates] = await Promise.all([loadCatalogue(ctx.db, ctx.now), getRates(ctx.db, ctx.fetch, ctx.now)]);
    const answer = json({ catalogue, rates: rates.rates, ratesStale: rates.stale, attribution: RATES_ATTRIBUTION });
    // The same for everyone and rarely changed: a browser keeps it for a few minutes (the Worker lets this through).
    answer.headers.set('Cache-Control', PLANS_CACHE);
    return answer;
  }

  if (path === PLANS_API.trial) {
    if (method === 'GET') {
      if (ctx.account === null) return json({ code: 'UNAUTHORIZED' }, 401);
      return json({ trial: await statusFor(ctx.db, ctx.account, ctx.now) });
    }
    if (method === 'POST') {
      if (crossSite(request)) return json({ code: 'FORBIDDEN' }, 403);
      const result = await startTrial(ctx.db, ctx.account, ctx.now);
      if (!result.ok) {
        const refusal = REFUSALS[result.reason];
        return json({ code: refusal.code, message: refusal.message }, refusal.status);
      }
      return json({ trial: trialStatus(result.trial, false, ctx.now) }, 201);
    }
    return json({ code: 'METHOD_NOT_ALLOWED' }, 405);
  }

  if (path === PLANS_API.quote) {
    if (method !== 'POST') return json({ code: 'METHOD_NOT_ALLOWED' }, 405);
    if (crossSite(request)) return json({ code: 'FORBIDDEN' }, 403);
    const read = await readJsonObject(request, 2048);
    if (!read.ok) return json({ code: 'BAD_REQUEST', message: 'Send the plan as JSON.' }, 400);
    const body: unknown = read.value;
    const parsed = parseQuoteRequest(body);
    if (!parsed) return json({ code: 'BAD_REQUEST', message: 'That is not a plan we sell.' }, 400);
    const catalogue = await loadCatalogue(ctx.db);
    const priced = priceOf(parsed.choice, catalogue);
    if (!priced) return json({ code: 'CUSTOM_PRICE', message: 'A team of this size is priced by hand.' }, 422);
    const rates = await getRates(ctx.db, ctx.fetch, ctx.now);
    const quote = snapshotQuote(priced.totalCents, parsed.currency, rates.rates, ctx.now);
    if (!quote) return json({ code: 'NO_RATE', message: 'There is no rate for that currency today. Prices in US dollars still apply.' }, 422);
    return json({ quote, priced, choice: parsed.choice });
  }

  return null;
}

/** An order form's choice (D-190), checked. */
export function parseQuoteRequest(body: unknown): { readonly choice: OrderChoice; readonly currency: string } | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const billing = b['billing'];
  const currency = typeof b['currency'] === 'string' ? b['currency'].toUpperCase() : 'USD';
  if (billing !== 'monthly' && billing !== 'yearly') return null;
  const blocks = b['extraStorageBlocks'] ?? 0;
  if (typeof blocks !== 'number' || !Number.isInteger(blocks) || blocks < 0 || blocks > 10_000) return null;
  const bill: Billing = billing;
  if (b['plan'] === 'pro') return { choice: { plan: 'pro', billing: bill, extraStorageBlocks: blocks }, currency };
  if (b['plan'] === 'team') {
    const seats = b['seats'];
    if (typeof seats !== 'number' || !Number.isInteger(seats) || seats < 1) return null;
    return { choice: { plan: 'team', seats, billing: bill, extraStorageBlocks: blocks }, currency };
  }
  return null;
}
