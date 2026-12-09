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
