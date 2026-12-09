import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyOverrides } from '../../server/plans/catalogue';
import { parseOpenErApi } from '../../server/plans/rates';
import { DEFAULT_CATALOGUE } from './catalogue';
import {
  DEFAULT_CALCULATOR_RATES, calculatorRateProblem, customQuote, defaultQuoteInput, parseCalculatorRates, parseQuoteInput,
  paymentFeeCents, perPersonCentsFor, type CustomQuoteInput,
} from './customQuote';

/**
 * The custom plan calculator (D-189), with worked examples whose figures are
 * written out by hand below, so a change to the maths shows up as a number.
 */

const RATES = parseOpenErApi(JSON.parse(readFileSync(new URL('../../tests/fixtures/open-er-api-usd.json', import.meta.url), 'utf8')), 0);

const EXAMPLE: CustomQuoteInput = {
  people: 80,
  storageGb: 3_000,
  xPosts: 150,
  xLinkPosts: 50,
  support: 'standard',
  billing: 'yearly',
  discountPercent: 10,
  currency: 'GBP',
};

describe('the price a person continues the approved scale', () => {
  it('is $2.00 at 50 people and over, and the bundle’s price a person below', () => {
    expect(perPersonCentsFor(50)).toBe(200);
    expect(perPersonCentsFor(80)).toBe(200);
    expect(perPersonCentsFor(5_000)).toBe(200);
    // 20 to 49 people: Team of 20's $55 / 20 = $2.75.
    expect(perPersonCentsFor(30)).toBe(275);
    // 10 to 19: $35 / 10.
    expect(perPersonCentsFor(12)).toBe(350);
    // Fewer than the smallest bundle: the smallest bundle's ($15 / 3).
    expect(perPersonCentsFor(1)).toBe(500);
  });

  it('follows the admin’s prices', () => {
    const changed = applyOverrides(DEFAULT_CATALOGUE, [{ key: 'custom.perPersonCentsFrom', value: 180 }]);
    expect(perPersonCentsFor(80, changed)).toBe(180);
  });
});

describe('a worked example: 80 people, 3 TB, 200 X posts, yearly, 10% off, in pounds', () => {
  const quote = customQuote(EXAMPLE, DEFAULT_CATALOGUE, DEFAULT_CALCULATOR_RATES, RATES);

  it('prices the month line by line', () => {
    // 80 × $2.00 = $160.00.
    expect(quote.monthly.peopleCents).toBe(16_000);
    // 80 × 25 GB = 2,000 GB included; 1,000 GB more is 10 blocks of 100 GB at $3 = $30.00.
    expect(quote.monthly.includedGb).toBe(2_000);
    expect(quote.monthly.extraGb).toBe(1_000);
    expect(quote.monthly.extraBlocks).toBe(10);
    expect(quote.monthly.storageCents).toBe(3_000);
    expect(quote.monthly.supportCents).toBe(0);
    // $190.00, less 10% = $19.00.
    expect(quote.monthly.planCents).toBe(19_000);
    expect(quote.monthly.discountCents).toBe(1_900);
    // 150 × $0.015 = $2.25, and 50 × $0.20 = $10.00: $12.25, at cost, not discounted.
    expect(quote.monthly.xCents).toBe(1_225);
  });

  it('bills a year: ten months of the plan, twelve of posts, and the fee allowance', () => {
    // ($190.00 − $19.00) × 10 = $1,710.00; $12.25 × 12 = $147.00; $1,857.00 before fees.
    expect(quote.payment).toMatchObject({ paymentsPerYear: 1, planCents: 171_000, xCents: 14_700, netCents: 185_700 });
    // ($1,857.00 + $0.30) / 0.971 = $1,912.77 (rounded), so the allowance is $55.77.
    expect(quote.payment.totalCents).toBe(191_277);
    expect(quote.payment.feeAllowanceCents).toBe(5_577);
    // The processor's cut of $1,912.77 is $55.47 + $0.30: the allowance covers it to the cent.
    expect(paymentFeeCents(191_277, DEFAULT_CALCULATOR_RATES)).toBe(5_577);
    expect(quote.totalPerYearCents).toBe(191_277);
    // $1,912.77 / 12 = $159.40 a month.
    expect(quote.totalPerMonthCents).toBe(15_940);
  });

  it('works out our cost and the margin', () => {
    // R2: 3,000 GB × $0.015 × 12 = $540.00. X: $147.00. Fees: $55.77. In all $742.77.
    expect(quote.cost).toEqual({ storageGb: 3_000, r2Cents: 54_000, xCents: 14_700, feesCents: 5_577, totalCents: 74_277 });
    // $1,912.77 − $742.77 = $1,170.00, which is 61.2% of the total.
    expect(quote.marginPerYearCents).toBe(117_000);
    expect(quote.marginPercent).toBe(61.2);
  });

  it('shows the totals in pounds at today’s rate (0.7893)', () => {
    // $159.40 × 0.7893 = £125.81; $1,912.77 × 0.7893 = £1,509.75.
    expect(quote.local).toEqual({ currency: 'GBP', perMonth: 125.81, perYear: 1_509.75 });
  });
});

describe('more worked examples', () => {
  it('monthly billing pays the fixed fee twelve times', () => {
    const quote = customQuote({ ...EXAMPLE, billing: 'monthly', currency: 'USD' });
    // ($190.00 − $19.00) + $12.25 = $183.25 a month; ($183.25 + $0.30) / 0.971 = $189.03.
    expect(quote.payment).toMatchObject({ paymentsPerYear: 12, netCents: 18_325, totalCents: 18_903, feeAllowanceCents: 578 });
    expect(quote.totalPerMonthCents).toBe(18_903);
    expect(quote.totalPerYearCents).toBe(226_836);
    // Fees: ($5.48 + $0.30) × 12 = $69.36. R2 $540.00, X $147.00.
    expect(quote.cost.feesCents).toBe(6_936);
    expect(quote.marginPerYearCents).toBe(226_836 - 54_000 - 14_700 - 6_936);
    expect(quote.local).toBeNull();
  });

  it('priority support adds its monthly fee, and is discounted with the plan', () => {
    const quote = customQuote({ ...defaultQuoteInput(), people: 100, storageGb: 2_500, support: 'priority', discountPercent: 20 });
    // 100 × $2.00 = $200; 2,500 GB is exactly what is included; priority $50: $250, less 20% = $200.
    expect(quote.monthly).toMatchObject({ peopleCents: 20_000, storageCents: 0, supportCents: 5_000, planCents: 25_000, discountCents: 5_000 });
    // ($200.00 + $0.30) / 0.971 = $206.28.
    expect(quote.payment.totalCents).toBe(20_628);
  });

  it('charges whole 100 GB blocks, and costs storage as full even below what is included', () => {
    const over = customQuote({ ...defaultQuoteInput(), people: 60, storageGb: 1_501 });
    // 60 × 25 = 1,500 GB included; 1 GB more is one whole block.
    expect(over.monthly.extraBlocks).toBe(1);
    const under = customQuote({ ...defaultQuoteInput(), people: 60, storageGb: 10 });
    expect(under.monthly.storageCents).toBe(0);
    // 1,500 GB × $0.015 × 12 = $270.00.
    expect(under.cost.r2Cents).toBe(27_000);
  });

  it('uses the admin’s rates', () => {
    const rates = parseCalculatorRates({ xPostCents: 2, paymentFeePercent: 0, paymentFeeFixedCents: 0 });
    const quote = customQuote({ ...EXAMPLE, billing: 'monthly', currency: 'USD' }, DEFAULT_CATALOGUE, rates);
    expect(quote.monthly.xCents).toBe(150 * 2 + 50 * 20);
    expect(quote.payment.feeAllowanceCents).toBe(0);
  });
});

describe('checking the inputs and the rates', () => {
  it('takes good inputs and refuses bad ones in plain words', () => {
    expect(parseQuoteInput({ ...EXAMPLE, currency: 'gbp' })).toEqual({ ok: true, input: EXAMPLE });
    expect(parseQuoteInput({ ...EXAMPLE, people: 0 })).toMatchObject({ ok: false });
    expect(parseQuoteInput({ ...EXAMPLE, people: 2.5 })).toMatchObject({ ok: false });
    expect(parseQuoteInput({ ...EXAMPLE, storageGb: -1 })).toMatchObject({ ok: false });
    expect(parseQuoteInput({ ...EXAMPLE, xPosts: 1.5 })).toMatchObject({ ok: false });
    expect(parseQuoteInput({ ...EXAMPLE, discountPercent: 95 })).toMatchObject({ ok: false, problem: 'The discount is from 0 to 90%.' });
    expect(parseQuoteInput({ ...EXAMPLE, currency: 'XYZ' })).toMatchObject({ ok: false });
    expect(parseQuoteInput({ ...EXAMPLE, support: 'gold' })).toMatchObject({ ok: false });
    expect(parseQuoteInput(null)).toMatchObject({ ok: false });
  });

  it('checks each rate, and falls back to the default for one that is wrong', () => {
    expect(calculatorRateProblem('xPostCents', 1.5)).toBeNull();
    expect(calculatorRateProblem('xPostCents', -1)).toBe('It cannot be less than nothing.');
    expect(calculatorRateProblem('paymentFeePercent', 25)).toBe('At most 20.');
    expect(calculatorRateProblem('r2CentsPerGbMonth', 1.23456)).toBe('Use at most three decimal places.');
    expect(calculatorRateProblem('somethingElse', 1)).not.toBeNull();
    expect(parseCalculatorRates({ xPostCents: 'lots', xLinkPostCents: 25 })).toEqual({ ...DEFAULT_CALCULATOR_RATES, xLinkPostCents: 25 });
  });
});
