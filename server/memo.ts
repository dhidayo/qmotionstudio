/**
 * A short-lived copy, in this Worker instance's memory, of data that rarely
 * changes (the price list, today's exchange rates), so busy pages do not
 * read the same rows from the database on every request (performance pass,
 * 24 December 2026).
 *
 * Copies are kept per database object, so each test's database has its
 * own; they last `MEMO_MS` by the request's clock, and anything that writes
 * the data forgets its copy at once. Another Worker instance can keep its
 * old copy until it runs out, at most `MEMO_MS` later.
 */
export const MEMO_MS = 60_000;

type Entry = { readonly at: number; readonly value: Promise<unknown> };
const kept = new WeakMap<object, Map<string, Entry>>();

export function remembered<T>(owner: object, key: string, now: number, load: () => Promise<T>, ttl = MEMO_MS): Promise<T> {
  let entries = kept.get(owner);
  if (entries === undefined) { entries = new Map(); kept.set(owner, entries); }
  const hit = entries.get(key);
  if (hit !== undefined && now >= hit.at && now - hit.at < ttl) return hit.value as Promise<T>;
  const value = load();
  entries.set(key, { at: now, value });
  // A failed load is never kept.
  value.catch(() => { if (entries.get(key)?.value === value) entries.delete(key); });
  return value;
}

export function forget(owner: object, key: string): void {
  kept.get(owner)?.delete(key);
}
