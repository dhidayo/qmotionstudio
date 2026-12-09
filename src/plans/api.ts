import { DEFAULT_CATALOGUE, parseCatalogue, type Catalogue } from './catalogue';
import { parseRates, type Rates } from './currency';
import { parseTrialStatus, type TrialStatus } from './trial';

/**
 * The plans API's addresses (D-188), shared by the page and the Worker
 * (server/plans/routes.ts), and the page's side of each call.
 *
 * Every call here survives the API not being there: before the accounts
 * service is deployed (D-187) the site's host answers `/api/...` with the page
 * itself or a 404, and the pricing page then shows the default prices in US
 * dollars only, which is what it would say anyway.
 */
export const PLANS_API = {
  /** GET: the catalogue (with the admin's prices) and today's rates. */
  plans: '/api/plans',
  /** GET: the signed-in person's trial. POST: start it. */
  trial: '/api/plans/trial',
  /** POST: fix a price in a currency for 24 hours, for an order (D-190). */
  quote: '/api/plans/quote',
} as const;

export type PlansPayload = {
  readonly catalogue: Catalogue;
  readonly rates: Rates | null;
  /** True when the rates are the last good ones, older than a day, because a fetch failed. */
  readonly ratesStale: boolean;
};

async function readJson(response: Response): Promise<unknown> {
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('application/json')) return null;
  try {
    return await response.json() as unknown;
  } catch {
    return null;
  }
}

export async function fetchPlans(fetcher: typeof fetch = fetch): Promise<PlansPayload> {
  const fallback: PlansPayload = { catalogue: DEFAULT_CATALOGUE, rates: null, ratesStale: false };
  try {
    const response = await fetcher(PLANS_API.plans, { headers: { Accept: 'application/json' } });
    if (!response.ok) return fallback;
    const body = await readJson(response) as Record<string, unknown> | null;
    if (body === null || typeof body !== 'object') return fallback;
    return {
      catalogue: parseCatalogue(body['catalogue']) ?? DEFAULT_CATALOGUE,
      rates: parseRates(body['rates']),
      ratesStale: body['ratesStale'] === true,
    };
  } catch {
    return fallback;
  }
}

export type TrialStart =
  | { readonly ok: true; readonly status: TrialStatus }
  | { readonly ok: false; readonly reason: 'signed-out' | 'already-paid' | 'trial-used' | 'unavailable' };

/** Starts the signed-in person's trial. "unavailable" where the accounts service is not there yet. */
export async function startTrial(fetcher: typeof fetch = fetch): Promise<TrialStart> {
  try {
    const response = await fetcher(PLANS_API.trial, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    const body = await readJson(response) as Record<string, unknown> | null;
    if (response.ok) {
      const status = parseTrialStatus(body?.['trial']);
      return status ? { ok: true, status } : { ok: false, reason: 'unavailable' };
    }
    const code = body?.['code'];
    if (response.status === 401) return { ok: false, reason: 'signed-out' };
    if (code === 'ALREADY_PAID') return { ok: false, reason: 'already-paid' };
    if (code === 'TRIAL_USED') return { ok: false, reason: 'trial-used' };
    return { ok: false, reason: 'unavailable' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

/** The signed-in person's trial, or null where there is no answer (signed out, offline, no service). */
export async function fetchTrialStatus(fetcher: typeof fetch = fetch): Promise<TrialStatus | null> {
  try {
    const response = await fetcher(PLANS_API.trial, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const body = await readJson(response) as Record<string, unknown> | null;
    return parseTrialStatus(body?.['trial']);
  } catch {
    return null;
  }
}
