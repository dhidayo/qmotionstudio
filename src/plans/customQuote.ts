import { DEFAULT_CATALOGUE, largestTeam, type Billing, type Catalogue } from './catalogue';
import { CURRENCIES, convertCents, type Rates } from './currency';

/**
 * The custom plan calculator (D-189): a price for a team larger than the
 * biggest bundle, worked out in the admin console and saved as a quote for
 * the order form (D-190).
 *
 * Plain maths with no imports from the app, shared by the console (which
 * shows it as the admin types) and the server (which works it out again
 * before saving a quote, so a saved quote is never the browser's say-so).
 *
 * Everything is in US cents; each line is rounded to a whole cent once, and
 * the totals are sums of rounded lines, so the figures on screen add up.
 *
 * The formula, a month:
 * - people: the price a person continues the approved team scale, $2.00 a
 *   person at 50 and over (`catalogue.custom.perPersonCentsFrom`);
 * - storage: 25 GB a person is included; above that, whole 100 GB blocks at
 *   the extra-storage rate ($3 a block);
 * - support: priority adds a monthly fee (a rate the admin sets);
 * - the discount takes a percentage off those three, never off X posts;
 * - X posts are passed on at cost ($0.015 a post, $0.20 with a link).
 * A year charges the catalogue's months for the plan (10 for 12) and twelve
 * months of posts. Then a payment fee allowance is added to each payment so
 * that, after the processor takes 2.9% + $0.30, what is left is the price:
 * total = (net + fixed) / (1 − percent).
 *
 * Our cost, a year: R2 storage at $0.015 a GB a month as if the storage were
 * full, the X posts, and the processor's fees. The margin is the total less
 * that cost.
 */

export type SupportLevel = 'standard' | 'priority';

/** The calculator's rates, editable in the console's Pricing section and kept in D1. */
export type CalculatorRates = {
  /** X: one post without a link, in US cents ($0.015 is 1.5). */
  readonly xPostCents: number;
  /** X: one post with a link, in US cents ($0.20 is 20). */
  readonly xLinkPostCents: number;
  /** Priority support, a month, in US cents. */
  readonly prioritySupportMonthlyCents: number;
  /** The payment processor's share of each payment, in per cent (2.9). */
  readonly paymentFeePercent: number;
  /** And its fixed fee a payment, in US cents (30). */
  readonly paymentFeeFixedCents: number;
  /** What cloud storage costs us: Cloudflare R2, a GB a month, in US cents ($0.015 is 1.5). */
  readonly r2CentsPerGbMonth: number;
};

export const DEFAULT_CALCULATOR_RATES: CalculatorRates = {
  xPostCents: 1.5,
  xLinkPostCents: 20,
  prioritySupportMonthlyCents: 5_000,
  paymentFeePercent: 2.9,
  paymentFeeFixedCents: 30,
  r2CentsPerGbMonth: 1.5,
};

type RateRule = { readonly label: string; readonly max: number };

/** Each rate's name and its upper bound, for checking and for the console's fields. */
export const CALCULATOR_RATE_RULES: Readonly<Record<keyof CalculatorRates, RateRule>> = {
  xPostCents: { label: 'X post without a link (cents)', max: 1_000 },
  xLinkPostCents: { label: 'X post with a link (cents)', max: 10_000 },
  prioritySupportMonthlyCents: { label: 'Priority support a month (cents)', max: 10_000_000 },
  paymentFeePercent: { label: 'Payment fee (%)', max: 20 },
  paymentFeeFixedCents: { label: 'Payment fee a payment (cents)', max: 1_000 },
  r2CentsPerGbMonth: { label: 'R2 storage a GB a month (cents)', max: 100 },
};

/** Why a rate cannot be used, or null. */
export function calculatorRateProblem(key: string, value: unknown): string | null {
  const rule = (CALCULATOR_RATE_RULES as Record<string, RateRule | undefined>)[key];
  if (rule === undefined) return 'That is not one of the calculator’s rates.';
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Enter a number.';
  if (value < 0) return 'It cannot be less than nothing.';
  if (value > rule.max) return `At most ${String(rule.max)}.`;
  // Cents to a thousandth are enough for any per-post price.
  if (Math.round(value * 1000) !== value * 1000) return 'Use at most three decimal places.';
  return null;
}

/** Stored or sent rates, checked; anything missing or wrong is the default for that rate. */
export function parseCalculatorRates(value: unknown): CalculatorRates {
  const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  const out: Record<string, number> = { ...DEFAULT_CALCULATOR_RATES };
  for (const key of Object.keys(CALCULATOR_RATE_RULES)) {
    const given = v[key];
    if (calculatorRateProblem(key, given) === null) out[key] = given as number;
  }
  return out as CalculatorRates;
}

export type CustomQuoteInput = {
  /** People on the plan. */
  readonly people: number;
  /** Cloud storage for the whole team, in GB (1 TB is 1,000 GB). */
  readonly storageGb: number;
  /** X posts a month without a link. */
  readonly xPosts: number;
  /** X posts a month with a link. */
  readonly xLinkPosts: number;
  readonly support: SupportLevel;
  readonly billing: Billing;
  /** Off the plan, storage and support; 0 to 90. */
  readonly discountPercent: number;
  /** For showing the totals beside US dollars. */
  readonly currency: string;
};

export const MAX_PEOPLE = 100_000;
export const MAX_STORAGE_GB = 10_000_000;
export const MAX_POSTS = 1_000_000;
export const MAX_DISCOUNT = 90;

/** The calculator's starting point: a team just past the largest bundle, 25 GB each. */
export function defaultQuoteInput(catalogue: Catalogue = DEFAULT_CATALOGUE): CustomQuoteInput {
  const people = largestTeam(catalogue) + 10;
  return {
    people,
    storageGb: people * catalogue.custom.storageGbPerPerson,
    xPosts: 0,
    xLinkPosts: 0,
    support: 'standard',
    billing: 'monthly',
    discountPercent: 0,
    currency: 'USD',
  };
}

function wholeIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

/** The inputs as sent to the server, checked: the input, or the first problem in plain words. */
export function parseQuoteInput(value: unknown): { readonly ok: true; readonly input: CustomQuoteInput } | { readonly ok: false; readonly problem: string } {
  if (typeof value !== 'object' || value === null) return { ok: false, problem: 'Send the calculator’s inputs.' };
  const v = value as Record<string, unknown>;
  if (!wholeIn(v['people'], 1, MAX_PEOPLE)) return { ok: false, problem: `People must be a whole number from 1 to ${String(MAX_PEOPLE)}.` };
  if (typeof v['storageGb'] !== 'number' || !Number.isFinite(v['storageGb']) || v['storageGb'] < 0 || v['storageGb'] > MAX_STORAGE_GB) {
    return { ok: false, problem: 'Storage must be between 0 and 10,000 TB.' };
  }
  if (!wholeIn(v['xPosts'], 0, MAX_POSTS) || !wholeIn(v['xLinkPosts'], 0, MAX_POSTS)) {
    return { ok: false, problem: 'X posts must be whole numbers, at most a million a month.' };
  }
  if (v['support'] !== 'standard' && v['support'] !== 'priority') return { ok: false, problem: 'Support is standard or priority.' };
  if (v['billing'] !== 'monthly' && v['billing'] !== 'yearly') return { ok: false, problem: 'Billing is monthly or yearly.' };
  const discount = v['discountPercent'];
  if (typeof discount !== 'number' || !Number.isFinite(discount) || discount < 0 || discount > MAX_DISCOUNT) {
    return { ok: false, problem: `The discount is from 0 to ${String(MAX_DISCOUNT)}%.` };
  }
  const currency = typeof v['currency'] === 'string' ? v['currency'].toUpperCase() : 'USD';
  if (!CURRENCIES.some((c) => c.code === currency)) return { ok: false, problem: 'That currency is not offered.' };
  return {
    ok: true,
    input: {
      people: v['people'],
      storageGb: v['storageGb'],
      xPosts: v['xPosts'],
      xLinkPosts: v['xLinkPosts'],
      support: v['support'],
      billing: v['billing'],
      discountPercent: discount,
      currency,
    },
  };
}

/**
 * The price a person a month for a team of this size: the approved scale
 * continued. At or above the largest bundle (50), the custom rate ($2.00);
 * below it, the per-person price of the largest bundle the team fills; below
 * the smallest bundle, the smallest bundle's.
 */
export function perPersonCentsFor(people: number, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  if (people >= largestTeam(catalogue)) return catalogue.custom.perPersonCentsFrom;
  const teams = [...catalogue.teams].sort((a, b) => a.seats - b.seats);
  const filled = teams.filter((t) => t.seats <= people).pop() ?? teams[0];
  if (!filled) return catalogue.custom.perPersonCentsFrom;
  return Math.round(filled.monthlyCents / filled.seats);
}

export type CustomQuote = {
  readonly input: CustomQuoteInput;
  /** A month, before any discount. */
  readonly monthly: {
    readonly perPersonCents: number;
    readonly peopleCents: number;
    readonly includedGb: number;
    readonly extraGb: number;
    readonly extraBlocks: number;
    readonly storageCents: number;
    readonly supportCents: number;
    /** People, storage and support. */
    readonly planCents: number;
    readonly discountCents: number;
    /** Passed on at cost. */
    readonly xCents: number;
  };
  /** One payment: a month's, or a year's. */
  readonly payment: {
    readonly paymentsPerYear: 1 | 12;
    readonly planCents: number;
    readonly xCents: number;
    readonly netCents: number;
    readonly feeAllowanceCents: number;
    readonly totalCents: number;
  };
  readonly totalPerMonthCents: number;
  readonly totalPerYearCents: number;
  /** What it costs us, a year. */
  readonly cost: {
    readonly storageGb: number;
    readonly r2Cents: number;
    readonly xCents: number;
    readonly feesCents: number;
    readonly totalCents: number;
  };
  readonly marginPerYearCents: number;
  /** Of the year's total, to one decimal place; 0 when the total is nothing. */
  readonly marginPercent: number;
  /** The totals in the chosen currency at today's rate, or null without a rate (or in US dollars). */
  readonly local: { readonly currency: string; readonly perMonth: number; readonly perYear: number } | null;
};

/** The processor's fee on one payment, as it would charge it. */
export function paymentFeeCents(totalCents: number, rates: CalculatorRates): number {
  if (totalCents <= 0) return 0;
  return Math.round(totalCents * rates.paymentFeePercent / 100) + rates.paymentFeeFixedCents;
}

export function customQuote(
  input: CustomQuoteInput,
  catalogue: Catalogue = DEFAULT_CATALOGUE,
  rates: CalculatorRates = DEFAULT_CALCULATOR_RATES,
  exchange: Rates | null = null,
): CustomQuote {
  const perPersonCents = perPersonCentsFor(input.people, catalogue);
  const peopleCents = perPersonCents * input.people;
  const includedGb = input.people * catalogue.custom.storageGbPerPerson;
  const extraGb = Math.max(0, input.storageGb - includedGb);
  const extraBlocks = Math.ceil(extraGb / catalogue.extraStorage.blockGb);
  const storageCents = extraBlocks * catalogue.extraStorage.monthlyCents;
  const supportCents = input.support === 'priority' ? Math.round(rates.prioritySupportMonthlyCents) : 0;
  const planCents = peopleCents + storageCents + supportCents;
  const discountCents = Math.round(planCents * input.discountPercent / 100);
  const xCents = Math.round(input.xPosts * rates.xPostCents + input.xLinkPosts * rates.xLinkPostCents);

  const yearly = input.billing === 'yearly';
  const paymentsPerYear = yearly ? 1 : 12;
  const paymentPlan = (planCents - discountCents) * (yearly ? catalogue.yearly.monthsCharged : 1);
  const paymentX = xCents * (yearly ? 12 : 1);
  const netCents = paymentPlan + paymentX;
  // The allowance grosses the payment up, so the processor's cut comes out of it and not out of the price.
  const share = 1 - rates.paymentFeePercent / 100;
  const totalCents = netCents <= 0 ? 0 : Math.round((netCents + rates.paymentFeeFixedCents) / share);
  const feeAllowanceCents = totalCents - netCents;

  const totalPerYearCents = totalCents * paymentsPerYear;
  const totalPerMonthCents = yearly ? Math.round(totalCents / 12) : totalCents;

  // "If storage is full": what the team may store, which is never less than what is included.
  const costGb = Math.max(input.storageGb, includedGb);
  const r2Cents = Math.round(costGb * rates.r2CentsPerGbMonth * 12);
  const costX = xCents * 12;
  const feesCents = paymentFeeCents(totalCents, rates) * paymentsPerYear;
  const costTotal = r2Cents + costX + feesCents;
  const marginPerYearCents = totalPerYearCents - costTotal;
  const marginPercent = totalPerYearCents === 0 ? 0 : Math.round((marginPerYearCents / totalPerYearCents) * 1000) / 10;

  const perMonth = input.currency === 'USD' ? null : convertCents(totalPerMonthCents, input.currency, exchange);
  const perYear = input.currency === 'USD' ? null : convertCents(totalPerYearCents, input.currency, exchange);

  return {
    input,
    monthly: { perPersonCents, peopleCents, includedGb, extraGb, extraBlocks, storageCents, supportCents, planCents, discountCents, xCents },
    payment: { paymentsPerYear, planCents: paymentPlan, xCents: paymentX, netCents, feeAllowanceCents, totalCents },
    totalPerMonthCents,
    totalPerYearCents,
    cost: { storageGb: costGb, r2Cents, xCents: costX, feesCents, totalCents: costTotal },
    marginPerYearCents,
    marginPercent,
    local: perMonth !== null && perYear !== null ? { currency: input.currency, perMonth, perYear } : null,
  };
}
