import { DEFAULT_CATALOGUE, type Catalogue, type TeamBundle } from '../../src/plans/catalogue';
import type { PlansDb } from './db';

/**
 * The catalogue with the admin console's prices (D-188, D-189).
 *
 * The defaults live in src/plans/catalogue.ts. The admin changes a price by
 * writing one row of `plan_price_override`; this lays every known row over
 * the defaults and ignores anything it does not recognise, so a mistyped key
 * can never take a plan off the page. Without the table (a database the
 * migration has not reached), the defaults stand.
 */

/** The settings the admin may change, each a whole number. */
export const OVERRIDE_KEYS: readonly string[] = [
  'free.storageGb',
  'pro.monthlyCents',
  'pro.storageGb',
  ...DEFAULT_CATALOGUE.teams.flatMap((t) => [`team.${t.seats}.monthlyCents`, `team.${t.seats}.storageGb`]),
  'custom.perPersonCentsFrom',
  'custom.storageGbPerPerson',
  'extraStorage.monthlyCents',
  'yearly.monthsCharged',
];

export type Override = { readonly key: string; readonly value: number };

function valid(key: string, value: number): boolean {
  if (!OVERRIDE_KEYS.includes(key) || !Number.isInteger(value) || value < 0 || value > 100_000_000) return false;
  if (key === 'yearly.monthsCharged') return value >= 1 && value <= 12;
  if (key.endsWith('storageGb') || key.endsWith('PerPerson')) return value >= 1;
  return true;
}

export function applyOverrides(base: Catalogue, overrides: readonly Override[]): Catalogue {
  const get = (key: string, fallback: number): number => {
    let value = fallback;
    for (const o of overrides) if (o.key === key && valid(o.key, o.value)) value = o.value;
    return value;
  };
  return {
    free: { monthlyCents: 0, storageGb: get('free.storageGb', base.free.storageGb) },
    pro: { monthlyCents: get('pro.monthlyCents', base.pro.monthlyCents), storageGb: get('pro.storageGb', base.pro.storageGb) },
    teams: base.teams.map((t): TeamBundle => ({
      seats: t.seats,
      monthlyCents: get(`team.${t.seats}.monthlyCents`, t.monthlyCents),
      storageGb: get(`team.${t.seats}.storageGb`, t.storageGb),
    })),
    custom: {
      perPersonCentsFrom: get('custom.perPersonCentsFrom', base.custom.perPersonCentsFrom),
      storageGbPerPerson: get('custom.storageGbPerPerson', base.custom.storageGbPerPerson),
    },
    extraStorage: { blockGb: base.extraStorage.blockGb, monthlyCents: get('extraStorage.monthlyCents', base.extraStorage.monthlyCents) },
    yearly: { monthsCharged: get('yearly.monthsCharged', base.yearly.monthsCharged) },
  };
}

export async function loadCatalogue(db: PlansDb): Promise<Catalogue> {
  try {
    const { results } = await db.prepare('select "key", "value" from "plan_price_override"').all<Override>();
    return applyOverrides(DEFAULT_CATALOGUE, results);
  } catch {
    return DEFAULT_CATALOGUE;
  }
}

/** For the admin console (D-189): change one price. Refuses a key or value the catalogue does not take. */
export async function setPriceOverride(db: PlansDb, key: string, value: number, by: string | null, now: number): Promise<boolean> {
  if (!valid(key, value)) return false;
  await db.prepare(
    'insert into "plan_price_override" ("key", "value", "updated_at", "updated_by") values (?, ?, ?, ?) '
    + 'on conflict ("key") do update set "value" = excluded."value", "updated_at" = excluded."updated_at", "updated_by" = excluded."updated_by"',
  ).bind(key, value, now, by).run();
  return true;
}

/** For the admin console (D-189): back to the default price. */
export async function clearPriceOverride(db: PlansDb, key: string): Promise<void> {
  await db.prepare('delete from "plan_price_override" where "key" = ?').bind(key).run();
}
