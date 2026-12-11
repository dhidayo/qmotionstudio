import { PALETTE_ROLES, type Palette } from '@/core/types';
import type { LogoSettings } from '@/document/types';
import { checkKit, kitFromDesign, type BrandKit } from './kit';

/**
 * Where brand kits are kept (D-196): the one module that reads and writes
 * them. Everything else asks here, so a later account can sync kits by
 * replacing what this file talks to and calling `mergeKits` with what the
 * server holds — newest `updatedAt` wins, per kit.
 *
 * On this device for now, in browser storage under the key the saved brand
 * of D-134 used (`ms.brand`, listed in the cookie notice): a few colours,
 * font names and media ids. A logo's picture is in the media store with every
 * photo, never here (§5: no image data in localStorage). A brand saved before
 * kits existed is read as the first kit, so nobody loses theirs.
 */

export type KitState = {
  readonly kits: readonly BrandKit[];
  /** The kit the Style tab shows and applies. */
  readonly active: string | null;
  /** Whether a design picked from the library arrives in the active kit. */
  readonly forNew: boolean;
};

const KEY = 'ms.brand';
const EMPTY: KitState = { kits: [], active: null, forNew: false };
const listeners = new Set<() => void>();
let cached: KitState | undefined;

/** D-134's saved brand: a look and a logo, without an id or a name. */
function fromLegacy(value: Record<string, unknown>): BrandKit | null {
  const look = value.look as { palette?: Partial<Palette> } | undefined;
  const palette = look?.palette;
  if (!palette || !PALETTE_ROLES.every((role) => typeof palette[role] === 'string')) return null;
  const savedAt = typeof value.savedAt === 'number' ? value.savedAt : Date.now();
  const kit = kitFromDesign(palette as Palette, (value.logo as LogoSettings | null | undefined) ?? null, 'My brand', savedAt);
  const checked = checkKit(kit);
  return checked.ok ? checked.kit : null;
}

/** Whatever is in storage, made into a state: anything unreadable is left out, never half-used. */
export function parseKitState(raw: string | null): KitState {
  if (raw === null) return EMPTY;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY;
  }
  if (typeof value !== 'object' || value === null) return EMPTY;
  const record = value as Record<string, unknown>;
  if (record.version !== 2) {
    const legacy = fromLegacy(record);
    return legacy ? { kits: [legacy], active: legacy.id, forNew: false } : EMPTY;
  }
  const kits: BrandKit[] = [];
  for (const item of Array.isArray(record.kits) ? (record.kits as unknown[]) : []) {
    const checked = checkKit(item);
    if (checked.ok && !kits.some((kit) => kit.id === checked.kit.id)) kits.push(checked.kit);
  }
  const active = typeof record.active === 'string' && kits.some((kit) => kit.id === record.active) ? record.active : kits[0]?.id ?? null;
  return { kits, active, forNew: record.forNew === true && active !== null };
}

export function readKits(): KitState {
  if (cached !== undefined) return cached;
  try {
    cached = parseKitState(localStorage.getItem(KEY));
  } catch {
    cached = EMPTY;
  }
  return cached;
}

function write(state: KitState): void {
  cached = state;
  try {
    localStorage.setItem(KEY, JSON.stringify({ version: 2, ...state }));
  } catch {
    // Kept for this visit; a private window forgets it.
  }
  for (const listener of listeners) listener();
}

export function subscribeKits(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function activeKit(state: KitState = readKits()): BrandKit | null {
  return state.kits.find((kit) => kit.id === state.active) ?? null;
}

/** The kit new designs arrive in, or null when that is off. */
export function newDesignKit(): BrandKit | null {
  const state = readKits();
  return state.forNew ? activeKit(state) : null;
}

/**
 * A kit added or changed, and made the active one. Its `updatedAt` always
 * moves forward, so a sync can tell this copy is newer.
 */
export function saveKit(kit: BrandKit, now = Date.now()): BrandKit {
  const state = readKits();
  const before = state.kits.find((k) => k.id === kit.id);
  const saved: BrandKit = { ...kit, updatedAt: Math.max(now, (before?.updatedAt ?? 0) + 1, kit.updatedAt) };
  const kits = before ? state.kits.map((k) => (k.id === kit.id ? saved : k)) : [...state.kits, saved];
  write({ ...state, kits, active: saved.id });
  return saved;
}

export function deleteKit(id: string): void {
  const state = readKits();
  const kits = state.kits.filter((kit) => kit.id !== id);
  const active = state.active === id ? kits[0]?.id ?? null : state.active;
  write({ kits, active, forNew: state.forNew && active !== null });
}

export function setActiveKit(id: string): void {
  const state = readKits();
  if (!state.kits.some((kit) => kit.id === id) || state.active === id) return;
  write({ ...state, active: id });
}

export function setStartWithKit(on: boolean): void {
  const state = readKits();
  write({ ...state, forNew: on && state.active !== null });
}

/**
 * Kits from elsewhere — later, an account — merged in: a kit this device does
 * not have is added, and one it has is replaced only by a newer copy.
 */
export function mergeKits(incoming: readonly BrandKit[]): void {
  const state = readKits();
  const kits = [...state.kits];
  for (const kit of incoming) {
    const at = kits.findIndex((k) => k.id === kit.id);
    if (at < 0) kits.push(kit);
    else if ((kits[at]?.updatedAt ?? 0) < kit.updatedAt) kits[at] = kit;
  }
  write({ ...state, kits, active: state.active ?? kits[0]?.id ?? null });
}

/** Whether one more kit fits the plan (§12 via `maxBrandKits`). Never takes away kits already kept. */
export function canAddKit(count: number, maxBrandKits: number): boolean {
  return count < maxBrandKits;
}

/** For tests: forget the cached state so the next read goes to storage. */
export function resetKitCache(): void {
  cached = undefined;
}
