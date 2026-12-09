/**
 * Prices in other currencies (D-188).
 *
 * Every price is set in US dollars; other currencies are today's rate applied
 * to it, for reading only, and say so. The rates come from ExchangeRate-API's
 * open access (open.er-api.com), which the server fetches at most once a day
 * and keeps in D1 (server/plans/rates.ts). It is free, needs no key, and
 * unlike the European Central Bank's rates it includes the naira.
 *
 * When an order is placed, the price in the person's currency is fixed for
 * 24 hours (`snapshotQuote`), so the order form (D-190) has one figure to
 * confirm by hand.
 */

export const BASE_CURRENCY = 'USD';

export type CurrencyInfo = {
  readonly code: string;
  readonly name: string;
  /** Places after the point: none where the smallest coin is not used in prices. */
  readonly decimals: 0 | 2;
  /**
   * 'narrow' where the short sign is plain on its own ($, £, €, ₦, ₹), and the
   * longer sign where it is shared, so Canadian and Australian dollars read
   * as CA$ and A$, never a bare $ beside the US dollar.
   */
  readonly sign: 'narrow' | 'full';
};

/** The currencies offered, US dollars first. */
export const CURRENCIES: readonly CurrencyInfo[] = [
  { code: 'USD', name: 'US dollar', decimals: 2, sign: 'narrow' },
  { code: 'GBP', name: 'Pound sterling', decimals: 2, sign: 'narrow' },
  { code: 'EUR', name: 'Euro', decimals: 2, sign: 'narrow' },
  { code: 'NGN', name: 'Nigerian naira', decimals: 0, sign: 'narrow' },
  { code: 'GHS', name: 'Ghanaian cedi', decimals: 2, sign: 'narrow' },
  { code: 'KES', name: 'Kenyan shilling', decimals: 0, sign: 'full' },
  { code: 'ZAR', name: 'South African rand', decimals: 2, sign: 'narrow' },
  { code: 'EGP', name: 'Egyptian pound', decimals: 2, sign: 'full' },
  { code: 'XOF', name: 'West African CFA franc', decimals: 0, sign: 'full' },
  { code: 'CAD', name: 'Canadian dollar', decimals: 2, sign: 'full' },
  { code: 'AUD', name: 'Australian dollar', decimals: 2, sign: 'full' },
  { code: 'INR', name: 'Indian rupee', decimals: 2, sign: 'narrow' },
];

export function currencyInfo(code: string): CurrencyInfo | null {
  return CURRENCIES.find((c) => c.code === code) ?? null;
}

/** US dollars to each currency, as of `updatedAt` (the provider's time) and `fetchedAt` (ours). */
export type Rates = {
  readonly base: 'USD';
  readonly rates: Readonly<Record<string, number>>;
  /** When the server last fetched them, ms since 1970. */
  readonly fetchedAt: number;
  /** When the provider last updated them, ms since 1970. */
  readonly updatedAt: number;
};

/** The attribution ExchangeRate-API's open access asks for, shown beside converted prices. */
export const RATES_ATTRIBUTION = { text: 'Rates by ExchangeRate-API', href: 'https://www.exchangerate-api.com' } as const;

/** Fixed for this long once an order is placed (D-188). */
export const QUOTE_HOLD_MS = 24 * 60 * 60 * 1000;

/** The currencies on offer that today's rates can price: always US dollars, and the rest only with a rate. */
export function availableCurrencies(rates: Rates | null): readonly CurrencyInfo[] {
  return CURRENCIES.filter((c) => c.code === BASE_CURRENCY || rateFor(rates, c.code) !== null);
}

export function rateFor(rates: Rates | null, code: string): number | null {
  if (code === BASE_CURRENCY) return 1;
  const rate = rates?.rates[code];
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * US cents in another currency, rounded to what that currency shows: two
 * places, or whole units for the naira and the like. Rounded once, from the
 * whole amount, so a year's price is not twelve rounded months. Null without
 * a rate.
 */
export function convertCents(usdCents: number, code: string, rates: Rates | null): number | null {
  const rate = rateFor(rates, code);
  const info = currencyInfo(code);
  if (rate === null || info === null) return null;
  return roundTo((usdCents / 100) * rate, info.decimals);
}

function roundTo(value: number, decimals: 0 | 2): number {
  const factor = decimals === 2 ? 100 : 1;
  // EPSILON keeps 1.005 from becoming 1.00.
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

const formatters = new Map<string, Intl.NumberFormat>();

/** "$3.00", "£2.37", "₦4,617", "CA$4.11". British English grouping. */
export function formatMoney(amount: number, code: string): string {
  const info = currencyInfo(code);
  const decimals = info?.decimals ?? 2;
  const display = info?.sign === 'full' ? 'symbol' : 'narrowSymbol';
  const key = `${code}:${decimals}:${display}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency: code,
      currencyDisplay: display,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    formatters.set(key, formatter);
  }
  return formatter.format(amount);
}

/** A US-cent price shown in a currency; in US dollars where there is no rate for it. */
export function formatPrice(usdCents: number, code: string, rates: Rates | null): { readonly text: string; readonly currency: string; readonly approximate: boolean } {
  const amount = convertCents(usdCents, code, rates);
  if (amount === null || code === BASE_CURRENCY) {
    return { text: formatMoney(usdCents / 100, BASE_CURRENCY), currency: BASE_CURRENCY, approximate: false };
  }
  return { text: formatMoney(amount, code), currency: code, approximate: true };
}

/** A price fixed for an order (D-190): the figure, the rate behind it, and until when it holds. */
export type Quote = {
  readonly usdCents: number;
  readonly currency: string;
  /** In the currency's own units, rounded as shown. */
  readonly amount: number;
  readonly rate: number;
  /** When the rate was fetched (ms). */
  readonly fetchedAt: number;
  readonly quotedAt: number;
  readonly expiresAt: number;
};

/**
 * Fixes a price in a currency for 24 hours from now. In US dollars the rate
 * is 1 and the rates' age does not matter. Null without a rate for it.
 */
export function snapshotQuote(usdCents: number, code: string, rates: Rates | null, now: number): Quote | null {
  const rate = rateFor(rates, code);
  const amount = convertCents(usdCents, code, rates);
  if (rate === null || amount === null) return null;
  const fetchedAt = code === BASE_CURRENCY ? now : (rates?.fetchedAt ?? now);
  return { usdCents, currency: code, amount, rate, fetchedAt, quotedAt: now, expiresAt: now + QUOTE_HOLD_MS };
}

export function quoteHolds(quote: Quote, now: number): boolean {
  return now >= quote.quotedAt && now < quote.expiresAt;
}

/** Country to currency, for the browser's language tags (en-NG, fr-CI). */
const REGION_CURRENCY: Readonly<Record<string, string>> = {
  US: 'USD', GB: 'GBP', NG: 'NGN', GH: 'GHS', KE: 'KES', ZA: 'ZAR', EG: 'EGP', CA: 'CAD', AU: 'AUD', IN: 'INR',
  // The euro area.
  AT: 'EUR', BE: 'EUR', HR: 'EUR', CY: 'EUR', EE: 'EUR', FI: 'EUR', FR: 'EUR', DE: 'EUR', GR: 'EUR', IE: 'EUR',
  IT: 'EUR', LV: 'EUR', LT: 'EUR', LU: 'EUR', MT: 'EUR', NL: 'EUR', PT: 'EUR', SK: 'EUR', SI: 'EUR', ES: 'EUR',
  // The West African CFA franc.
  BJ: 'XOF', BF: 'XOF', CI: 'XOF', GW: 'XOF', ML: 'XOF', NE: 'XOF', SN: 'XOF', TG: 'XOF',
};

function regionOf(tag: string): string | null {
  try {
    const region = new Intl.Locale(tag).maximize().region;
    return region ?? null;
  } catch {
    return null;
  }
}

/**
 * The currency a visitor most likely uses, from their browser's languages,
 * among those today's rates can price. US dollars otherwise.
 */
export function currencyFromLocales(locales: readonly string[], rates: Rates | null): string {
  const offered = new Set(availableCurrencies(rates).map((c) => c.code));
  for (const tag of locales) {
    // Only a tag that names its country: "en" alone says nothing about where someone pays.
    if (!/[-_][A-Za-z]{2}\b/.test(tag)) continue;
    const region = regionOf(tag.replace('_', '-'));
    const code = region ? REGION_CURRENCY[region] : undefined;
    if (code !== undefined && offered.has(code)) return code;
  }
  return BASE_CURRENCY;
}

/**
 * Rates sent by our own server (`GET /api/plans`), checked. Anything that is
 * not plainly rates is treated as none, and the page shows US dollars only.
 */
export function parseRates(value: unknown): Rates | null {
  if (typeof value !== 'object' || value === null) return null;
  const r = value as Record<string, unknown>;
  if (r['base'] !== 'USD' || typeof r['fetchedAt'] !== 'number' || typeof r['updatedAt'] !== 'number') return null;
  const table = r['rates'];
  if (typeof table !== 'object' || table === null) return null;
  const rates: Record<string, number> = {};
  for (const [code, rate] of Object.entries(table as Record<string, unknown>)) {
    if (/^[A-Z]{3}$/.test(code) && typeof rate === 'number' && Number.isFinite(rate) && rate > 0) rates[code] = rate;
  }
  return { base: 'USD', rates, fetchedAt: r['fetchedAt'], updatedAt: r['updatedAt'] };
}
