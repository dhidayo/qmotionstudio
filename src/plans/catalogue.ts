/**
 * The plan catalogue (D-188): what each plan costs and how much it stores.
 *
 * Kept as data so the admin console (D-189) can change prices later without
 * a release: the server reads overrides from D1 (`plan_price_override`,
 * server/plans/catalogue.ts) and lays them over this default, and the
 * pricing page and the order form (D-190) are given the result. Everything
 * here is in US cents a month; other currencies are worked out from it
 * (currency.ts), never stored.
 *
 * Plain values and pure functions with no imports from the app, so the
 * Worker (server/plans) and the page both use this one file.
 */

export type PlanId = 'free' | 'pro' | 'team';
export type Billing = 'monthly' | 'yearly';

/** A team bundle: a fixed number of people, one price, storage shared between them. */
export type TeamBundle = {
  readonly seats: number;
  readonly monthlyCents: number;
  readonly storageGb: number;
};

export type Catalogue = {
  readonly free: { readonly monthlyCents: number; readonly storageGb: number };
  readonly pro: { readonly monthlyCents: number; readonly storageGb: number };
  /** Smallest first. */
  readonly teams: readonly TeamBundle[];
  /** More people than the largest bundle: priced by the admin calculator (D-189), from this a person. */
  readonly custom: { readonly perPersonCentsFrom: number; readonly storageGbPerPerson: number };
  readonly extraStorage: { readonly blockGb: number; readonly monthlyCents: number };
  /** Yearly billing charges this many months for twelve (two months free). */
  readonly yearly: { readonly monthsCharged: number };
};

/** The owner's prices (D-188), in US cents a month. */
export const DEFAULT_CATALOGUE: Catalogue = {
  free: { monthlyCents: 0, storageGb: 1 },
  pro: { monthlyCents: 300, storageGb: 20 },
  teams: [
    { seats: 3, monthlyCents: 1_500, storageGb: 75 },
    { seats: 5, monthlyCents: 2_250, storageGb: 125 },
    { seats: 10, monthlyCents: 3_500, storageGb: 250 },
    { seats: 20, monthlyCents: 5_500, storageGb: 500 },
    { seats: 50, monthlyCents: 10_000, storageGb: 1_250 },
  ],
  custom: { perPersonCentsFrom: 200, storageGbPerPerson: 25 },
  extraStorage: { blockGb: 100, monthlyCents: 300 },
  yearly: { monthsCharged: 10 },
};

/** A month's price, or a year's at the yearly rate. */
export function forBilling(monthlyCents: number, billing: Billing, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return billing === 'yearly' ? monthlyCents * catalogue.yearly.monthsCharged : monthlyCents;
}

/** What yearly billing saves against twelve monthly payments. */
export function yearlySavingCents(monthlyCents: number, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return monthlyCents * 12 - forBilling(monthlyCents, 'yearly', catalogue);
}

export function teamBundle(seats: number, catalogue: Catalogue = DEFAULT_CATALOGUE): TeamBundle | null {
  return catalogue.teams.find((bundle) => bundle.seats === seats) ?? null;
}

/** The largest bundle's size: more people than this is Custom. */
export function largestTeam(catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return catalogue.teams.reduce((most, bundle) => Math.max(most, bundle.seats), 0);
}

/** A team's price for one person, rounded to the cent. */
export function perPersonCents(bundle: TeamBundle, billing: Billing, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return Math.round(forBilling(bundle.monthlyCents, billing, catalogue) / bundle.seats);
}

/** The least a custom team of this many people costs; the admin calculator (D-189) sets the real price. */
export function customFromCents(seats: number, billing: Billing, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return forBilling(seats * catalogue.custom.perPersonCentsFrom, billing, catalogue);
}

export function customStorageGb(seats: number, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return seats * catalogue.custom.storageGbPerPerson;
}

/** Extra storage, bought in whole blocks (100 GB). */
export function extraStorageCents(blocks: number, billing: Billing, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  const whole = Math.max(0, Math.floor(blocks));
  return forBilling(whole * catalogue.extraStorage.monthlyCents, billing, catalogue);
}

/** The blocks needed to add at least this many gigabytes. */
export function blocksFor(extraGb: number, catalogue: Catalogue = DEFAULT_CATALOGUE): number {
  return Math.max(0, Math.ceil(extraGb / catalogue.extraStorage.blockGb));
}

/** One line of an order (D-190): a plan, how it is billed, and any extra storage. */
export type OrderChoice =
  | { readonly plan: 'free' | 'pro'; readonly billing: Billing; readonly extraStorageBlocks?: number }
  | { readonly plan: 'team'; readonly seats: number; readonly billing: Billing; readonly extraStorageBlocks?: number };

export type Priced = {
  readonly planCents: number;
  readonly extraStorageCents: number;
  readonly totalCents: number;
  readonly storageGb: number;
};

/**
 * What a choice costs in US cents for its billing period, and the storage it
 * gives. Null for a team size with no bundle: that is Custom, which the
 * admin calculator prices (D-189).
 */
export function priceOf(choice: OrderChoice, catalogue: Catalogue = DEFAULT_CATALOGUE): Priced | null {
  const blocks = Math.max(0, Math.floor(choice.extraStorageBlocks ?? 0));
  const extra = extraStorageCents(blocks, choice.billing, catalogue);
  const extraGb = blocks * catalogue.extraStorage.blockGb;
  if (choice.plan === 'team') {
    const bundle = teamBundle(choice.seats, catalogue);
    if (!bundle) return null;
    const planCents = forBilling(bundle.monthlyCents, choice.billing, catalogue);
    return { planCents, extraStorageCents: extra, totalCents: planCents + extra, storageGb: bundle.storageGb + extraGb };
  }
  const plan = catalogue[choice.plan];
  const planCents = forBilling(plan.monthlyCents, choice.billing, catalogue);
  return { planCents, extraStorageCents: extra, totalCents: planCents + extra, storageGb: plan.storageGb + extraGb };
}

/** "1 GB", "125 GB", "1.25 TB". Decimal units: 1 TB is 1,000 GB. */
export function formatStorage(gb: number): string {
  if (gb >= 1_000) return `${Number((gb / 1_000).toFixed(2))} TB`;
  return `${gb} GB`;
}

/** Bytes in a gigabyte, decimal, as storage is sold. */
export const GB = 1_000_000_000;

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1e9;
}

/**
 * A catalogue that came over the network, checked, or null. The page falls
 * back to the default rather than show prices it cannot read.
 */
export function parseCatalogue(value: unknown): Catalogue | null {
  if (typeof value !== 'object' || value === null) return null;
  const c = value as Record<string, unknown>;
  const pair = (v: unknown, a: string, b: string): boolean => {
    if (typeof v !== 'object' || v === null) return false;
    const r = v as Record<string, unknown>;
    return isCount(r[a]) && isCount(r[b]);
  };
  if (!pair(c['free'], 'monthlyCents', 'storageGb') || !pair(c['pro'], 'monthlyCents', 'storageGb')) return null;
  if (!pair(c['custom'], 'perPersonCentsFrom', 'storageGbPerPerson')) return null;
  if (!pair(c['extraStorage'], 'blockGb', 'monthlyCents')) return null;
  const yearly = c['yearly'] as Record<string, unknown> | null | undefined;
  if (typeof yearly !== 'object' || yearly === null || !isCount(yearly['monthsCharged']) || yearly['monthsCharged'] < 1 || yearly['monthsCharged'] > 12) return null;
  const teams = c['teams'];
  if (!Array.isArray(teams) || teams.length === 0) return null;
  for (const team of teams) {
    if (!pair(team, 'seats', 'monthlyCents') || !pair(team, 'seats', 'storageGb') || (team as TeamBundle).seats < 1) return null;
  }
  const extra = c['extraStorage'] as Catalogue['extraStorage'];
  if (extra.blockGb < 1) return null;
  return {
    free: c['free'] as Catalogue['free'],
    pro: c['pro'] as Catalogue['pro'],
    teams: [...(teams as TeamBundle[])].sort((a, b) => a.seats - b.seats),
    custom: c['custom'] as Catalogue['custom'],
    extraStorage: extra,
    yearly: { monthsCharged: yearly['monthsCharged'] },
  };
}

/* ── The admin's price changes (D-189) ───────────────────────────────────── */

/**
 * The settings the admin console may change, each a whole number: prices in
 * US cents a month, storage in gigabytes, and the months a year charges. The
 * server lays them over `DEFAULT_CATALOGUE` (server/plans/catalogue.ts).
 */
export const OVERRIDE_KEYS: readonly string[] = [
  'free.storageGb',
  'pro.monthlyCents',
  'pro.storageGb',
  ...DEFAULT_CATALOGUE.teams.flatMap((t) => [`team.${String(t.seats)}.monthlyCents`, `team.${String(t.seats)}.storageGb`]),
  'custom.perPersonCentsFrom',
  'custom.storageGbPerPerson',
  'extraStorage.monthlyCents',
  'yearly.monthsCharged',
];

/** The most any price may be: $10,000 a month. A slip of a few zeros is refused, not published. */
export const MAX_OVERRIDE_CENTS = 1_000_000;
/** The most storage any one setting may give: 1,000 TB. */
export const MAX_OVERRIDE_GB = 1_000_000;

/**
 * Why a change cannot be made, in plain words, or null when it can. The
 * server refuses what this refuses, and the console says so beside the field.
 */
export function overrideProblem(key: string, value: unknown): string | null {
  if (!OVERRIDE_KEYS.includes(key)) return 'That is not a setting the catalogue has.';
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'Enter a number.';
  if (!Number.isInteger(value)) return key.endsWith('Cents') ? 'Use whole cents.' : 'Use a whole number.';
  if (value < 0) return 'It cannot be less than nothing.';
  if (key === 'yearly.monthsCharged') return value >= 1 && value <= 12 ? null : 'Between 1 and 12 months.';
  if (key.endsWith('storageGb') || key.endsWith('PerPerson')) {
    if (value < 1) return 'At least 1 GB.';
    return value <= MAX_OVERRIDE_GB ? null : 'That is more storage than any plan should give.';
  }
  // Every price key that remains is a paid one: Free's price is not a setting.
  if (value < 1) return 'A paid plan needs a price. Use at least 1 cent.';
  return value <= MAX_OVERRIDE_CENTS ? null : 'That is more than $10,000 a month. Check the number.';
}

export type Override = { readonly key: string; readonly value: number };

/**
 * The defaults with the admin's changes laid over them (D-188, D-189). A key
 * it does not know, or a value `overrideProblem` refuses, is ignored, so a
 * mistyped row can never take a plan off the page.
 */
export function applyOverrides(base: Catalogue, overrides: readonly Override[]): Catalogue {
  const get = (key: string, fallback: number): number => {
    let value = fallback;
    for (const o of overrides) if (o.key === key && overrideProblem(o.key, o.value) === null) value = o.value;
    return value;
  };
  return {
    free: { monthlyCents: 0, storageGb: get('free.storageGb', base.free.storageGb) },
    pro: { monthlyCents: get('pro.monthlyCents', base.pro.monthlyCents), storageGb: get('pro.storageGb', base.pro.storageGb) },
    teams: base.teams.map((t): TeamBundle => ({
      seats: t.seats,
      monthlyCents: get(`team.${String(t.seats)}.monthlyCents`, t.monthlyCents),
      storageGb: get(`team.${String(t.seats)}.storageGb`, t.storageGb),
    })),
    custom: {
      perPersonCentsFrom: get('custom.perPersonCentsFrom', base.custom.perPersonCentsFrom),
      storageGbPerPerson: get('custom.storageGbPerPerson', base.custom.storageGbPerPerson),
    },
    extraStorage: { blockGb: base.extraStorage.blockGb, monthlyCents: get('extraStorage.monthlyCents', base.extraStorage.monthlyCents) },
    yearly: { monthsCharged: get('yearly.monthsCharged', base.yearly.monthsCharged) },
  };
}

/**
 * Things worth a second look in a catalogue that is otherwise valid: a
 * bigger team costing no more in all, or more a person, than a smaller one,
 * and custom teams starting above the largest bundle's price a person.
 * Shown in the console's preview; they do not stop a change.
 */
export function catalogueWarnings(catalogue: Catalogue): string[] {
  const warnings: string[] = [];
  const teams = [...catalogue.teams].sort((a, b) => a.seats - b.seats);
  for (let i = 1; i < teams.length; i++) {
    const smaller = teams[i - 1];
    const bigger = teams[i];
    if (!smaller || !bigger) continue;
    if (bigger.monthlyCents <= smaller.monthlyCents) {
      warnings.push(`Team of ${String(bigger.seats)} costs no more than Team of ${String(smaller.seats)}.`);
    }
    if (bigger.monthlyCents / bigger.seats > smaller.monthlyCents / smaller.seats) {
      warnings.push(`Team of ${String(bigger.seats)} costs more a person than Team of ${String(smaller.seats)}.`);
    }
  }
  const largest = teams[teams.length - 1];
  if (largest && catalogue.custom.perPersonCentsFrom > largest.monthlyCents / largest.seats) {
    warnings.push(`Custom teams start above Team of ${String(largest.seats)}'s price a person.`);
  }
  return warnings;
}
