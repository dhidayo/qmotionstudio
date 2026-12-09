import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseOpenErApi } from '../../server/plans/rates';
import {
  CURRENCIES, QUOTE_HOLD_MS, availableCurrencies, convertCents, currencyFromLocales, formatMoney, formatPrice,
  parseRates, quoteHolds, snapshotQuote, type Rates,
} from './currency';

/** A recorded answer from open.er-api.com, never fetched in a test (D-188). */
const FIXTURE: unknown = JSON.parse(readFileSync(new URL('../../tests/fixtures/open-er-api-usd.json', import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-09T12:00:00Z');
const RATES: Rates = (() => {
  const parsed = parseOpenErApi(FIXTURE, NOW);
  if (!parsed) throw new Error('the fixture did not parse');
  return parsed;
})();

/** Intl puts a no-break space in some currencies; tests read plain spaces. */
const plain = (text: string): string => text.replace(/[\u00a0\u202f]/g, ' ');

describe('currencies (D-188)', () => {
  it('offers the owner’s list at least, US dollars first', () => {
    const codes = CURRENCIES.map((c) => c.code);
    expect(codes[0]).toBe('USD');
    for (const code of ['USD', 'GBP', 'EUR', 'NGN', 'GHS', 'KES', 'ZAR', 'CAD', 'AUD', 'INR']) expect(codes).toContain(code);
  });

  it('offers only US dollars without rates, and every listed currency with them', () => {
    expect(availableCurrencies(null).map((c) => c.code)).toEqual(['USD']);
    expect(availableCurrencies(RATES).map((c) => c.code)).toEqual(CURRENCIES.map((c) => c.code));
    const partial: Rates = { ...RATES, rates: { NGN: 1500 } };
    expect(availableCurrencies(partial).map((c) => c.code)).toEqual(['USD', 'NGN']);
  });

  it('converts US cents at today’s rate, to 2 places or whole naira', () => {
    expect(convertCents(300, 'USD', null)).toBe(3);
    expect(convertCents(300, 'GBP', RATES)).toBe(2.37);
    expect(convertCents(300, 'EUR', RATES)).toBe(2.76);
    // 3 × 1532.4417 = 4597.3251: whole naira.
    expect(convertCents(300, 'NGN', RATES)).toBe(4597);
    expect(convertCents(300, 'KES', RATES)).toBe(388);
    expect(convertCents(300, 'XOF', RATES)).toBe(1810);
    expect(convertCents(300, 'JPY', RATES)).toBeNull();
    expect(convertCents(300, 'NGN', null)).toBeNull();
  });

  it('rounds the whole amount once, so a year is not twelve rounded months', () => {
    // A year of Pro is $30: 30 × 0.7893 = 23.679, so £23.68, not 10 × £2.37 = £23.70.
    expect(convertCents(3000, 'GBP', RATES)).toBe(23.68);
    expect(convertCents(1, 'GBP', { ...RATES, rates: { GBP: 0.5 } })).toBe(0.01);
    expect(convertCents(100, 'GBP', { ...RATES, rates: { GBP: 1.005 } })).toBe(1.01);
  });

  it('writes prices as people read them', () => {
    expect(formatMoney(3, 'USD')).toBe('$3.00');
    expect(formatMoney(2.37, 'GBP')).toBe('£2.37');
    expect(formatMoney(2.76, 'EUR')).toBe('€2.76');
    expect(formatMoney(4597, 'NGN')).toBe('₦4,597');
    expect(formatMoney(22.5, 'USD')).toBe('$22.50');
    expect(plain(formatMoney(4.16, 'CAD'))).toBe('CA$4.16');
    expect(plain(formatMoney(4.59, 'AUD'))).toBe('A$4.59');
    expect(plain(formatMoney(388, 'KES'))).toMatch(/^KES 388$/);
  });

  it('shows US dollars, not a guess, where there is no rate', () => {
    expect(formatPrice(300, 'NGN', null)).toEqual({ text: '$3.00', currency: 'USD', approximate: false });
    expect(formatPrice(300, 'NGN', RATES)).toEqual({ text: '₦4,597', currency: 'NGN', approximate: true });
    expect(formatPrice(300, 'USD', RATES)).toEqual({ text: '$3.00', currency: 'USD', approximate: false });
  });

  it('chooses a currency from the browser’s languages, among those it can price', () => {
    expect(currencyFromLocales(['en-NG'], RATES)).toBe('NGN');
    expect(currencyFromLocales(['en-GB', 'en'], RATES)).toBe('GBP');
    expect(currencyFromLocales(['de-DE'], RATES)).toBe('EUR');
    expect(currencyFromLocales(['fr-CI'], RATES)).toBe('XOF');
    expect(currencyFromLocales(['en_KE'], RATES)).toBe('KES');
    expect(currencyFromLocales(['ja-JP', 'en-IN'], RATES)).toBe('INR');
    // A language alone says nothing about where someone pays.
    expect(currencyFromLocales(['fr', 'en'], RATES)).toBe('USD');
    expect(currencyFromLocales(['en-NG'], null)).toBe('USD');
    expect(currencyFromLocales(['not a tag-ZZ'], RATES)).toBe('USD');
  });

  it('reads only well-formed rates from the server', () => {
    expect(parseRates(JSON.parse(JSON.stringify(RATES)))).toEqual(RATES);
    expect(parseRates(null)).toBeNull();
    expect(parseRates({ base: 'EUR', rates: {}, fetchedAt: 1, updatedAt: 1 })).toBeNull();
    expect(parseRates({ ...RATES, rates: { NGN: -1, GBP: 'x', gbp: 1, EUR: 0.9 } })?.rates).toEqual({ EUR: 0.9 });
  });
});

describe('a quote is fixed for 24 hours (D-188, for D-190)', () => {
  it('snapshots the amount, the rate and its date, and holds for a day', () => {
    const quote = snapshotQuote(2250, 'NGN', RATES, NOW);
    expect(quote).toEqual({
      usdCents: 2250,
      currency: 'NGN',
      amount: 34480,
      rate: 1532.4417,
      fetchedAt: NOW,
      quotedAt: NOW,
      expiresAt: NOW + QUOTE_HOLD_MS,
    });
    if (!quote) throw new Error('no quote');
    expect(QUOTE_HOLD_MS).toBe(86_400_000);
    expect(quoteHolds(quote, NOW + QUOTE_HOLD_MS - 1)).toBe(true);
    expect(quoteHolds(quote, NOW + QUOTE_HOLD_MS)).toBe(false);
    expect(quoteHolds(quote, NOW - 1)).toBe(false);
  });

  it('quotes US dollars without rates, and nothing for a currency it cannot price', () => {
    expect(snapshotQuote(300, 'USD', null, NOW)).toMatchObject({ amount: 3, rate: 1, currency: 'USD' });
    expect(snapshotQuote(300, 'NGN', null, NOW)).toBeNull();
    expect(snapshotQuote(300, 'JPY', RATES, NOW)).toBeNull();
  });
});
