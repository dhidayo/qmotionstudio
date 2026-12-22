import { useSyncExternalStore } from 'react';

/**
 * Stars kept on this device (D-219): signed out, and for a design not yet in
 * the account. Kept in `localStorage` as `ms.stars`, the design ids and when
 * each was starred, nothing else. Once a starred design is in the account
 * the star is carried there and forgotten here (`planCarry`, ./model.ts).
 * Every read and write is wrapped: a browser that refuses storage simply
 * keeps no stars between visits.
 */

const KEY = 'ms.stars';
/** Far more than anyone stars; the oldest go first past it, so the record stays small. */
const MAX_STARS = 2000;

const EMPTY: ReadonlyMap<string, number> = new Map();
let cached: ReadonlyMap<string, number> | null = null;
const listeners = new Set<() => void>();

function read(): ReadonlyMap<string, number> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return EMPTY;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return EMPTY;
    const entries = Object.entries(parsed as Record<string, unknown>).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]));
    return new Map(entries);
  } catch {
    return EMPTY;
  }
}

export function deviceStars(): ReadonlyMap<string, number> {
  cached ??= read();
  return cached;
}

function write(next: ReadonlyMap<string, number>): void {
  const kept = [...next].sort((a, b) => b[1] - a[1]).slice(0, MAX_STARS);
  cached = new Map(kept);
  try {
    if (kept.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Kept for this visit only.
  }
  for (const listener of listeners) listener();
}

export function setDeviceStar(id: string, starred: boolean, at = Date.now()): void {
  const next = new Map(deviceStars());
  if (starred) next.set(id, next.get(id) ?? at);
  else next.delete(id);
  write(next);
}

export function forgetDeviceStars(ids: readonly string[]): void {
  if (ids.length === 0) return;
  const next = new Map(deviceStars());
  for (const id of ids) next.delete(id);
  write(next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab starred something.
  const changed = (event: StorageEvent): void => {
    if (event.key !== KEY && event.key !== null) return;
    cached = null;
    listener();
  };
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', changed);
  };
}

export function useDeviceStars(): ReadonlyMap<string, number> {
  return useSyncExternalStore(subscribe, deviceStars, () => EMPTY);
}
