import { DEFAULT_CATALOGUE, OVERRIDE_KEYS, applyOverrides, overrideProblem, type Catalogue, type Override } from '../../src/plans/catalogue';
import { forget, remembered } from '../memo';
import type { PlansDb } from './db';

export { OVERRIDE_KEYS, applyOverrides };
export type { Override };

/** The same rule the console checks against (src/plans/catalogue.ts `overrideProblem`). */
function valid(key: string, value: number): boolean {
  return overrideProblem(key, value) === null;
}

/**
 * The catalogue with the admin console's prices (D-188, D-189).
 *
 * The defaults live in src/plans/catalogue.ts. The admin changes a price by
 * writing one row of `plan_price_override`; this lays every known row over
 * the defaults and ignores anything it does not recognise, so a mistyped key
 * can never take a plan off the page. Without the table (a database the
 * migration has not reached), the defaults stand.
 */

const CATALOGUE_MEMO = 'plans.catalogue';

/** The price list, from this Worker's short-lived copy (server/memo.ts) when it has one. */
export function loadCatalogue(db: PlansDb, now: number = Date.now()): Promise<Catalogue> {
  return remembered(db, CATALOGUE_MEMO, now, () => readCatalogue(db));
}

async function readCatalogue(db: PlansDb): Promise<Catalogue> {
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
  forget(db, CATALOGUE_MEMO);
  return true;
}

/** For the admin console (D-189): back to the default price. */
export async function clearPriceOverride(db: PlansDb, key: string): Promise<void> {
  await db.prepare('delete from "plan_price_override" where "key" = ?').bind(key).run();
  forget(db, CATALOGUE_MEMO);
}

export type StoredOverride = Override & { readonly updatedAt: number; readonly updatedBy: string | null };

/** Every stored change, for the admin console (D-189), known keys only. */
export async function listPriceOverrides(db: PlansDb): Promise<StoredOverride[]> {
  try {
    const { results } = await db.prepare('select "key", "value", "updated_at", "updated_by" from "plan_price_override" order by "key"')
      .all<{ key: string; value: number; updated_at: number; updated_by: string | null }>();
    return results.filter((r) => OVERRIDE_KEYS.includes(r.key))
      .map((r) => ({ key: r.key, value: r.value, updatedAt: r.updated_at, updatedBy: r.updated_by }));
  } catch {
    return [];
  }
}
