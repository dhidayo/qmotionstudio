import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const updates = vi.hoisted(() => ({ reloadIntoNewVersion: vi.fn(), nothingToLose: vi.fn(() => true) }));
vi.mock('@/update/updates', () => updates);

import {
  KEPT_EMAIL_KEY,
  KEPT_EMAIL_MS,
  SECURITY_RELOAD_KEY,
  SECURITY_RELOAD_WINDOW_MS,
  claimSecurityReload,
  forgetKeptEmail,
  keepEmail,
  keptEmail,
  reloadKeepingEmail,
} from './securityReload';

function memoryStore(): Storage {
  const items = new Map<string, string>();
  return {
    get length() { return items.size; },
    clear: () => { items.clear(); },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); },
  };
}

const refusing = {
  getItem: () => { throw new Error('SecurityError'); },
  setItem: () => { throw new Error('SecurityError'); },
  removeItem: () => { throw new Error('SecurityError'); },
};

const T0 = 1_800_000_000_000;

describe('the automatic reload past a security check (D-209)', () => {
  it('happens at most once in two minutes', () => {
    const store = memoryStore();
    expect(claimSecurityReload(T0, store)).toBe(true);
    expect(store.getItem(SECURITY_RELOAD_KEY)).toBe(String(T0));
    expect(claimSecurityReload(T0 + 1_000, store)).toBe(false);
    expect(claimSecurityReload(T0 + SECURITY_RELOAD_WINDOW_MS - 1, store)).toBe(false);
    expect(claimSecurityReload(T0 + SECURITY_RELOAD_WINDOW_MS, store)).toBe(true);
    expect(claimSecurityReload(T0 + SECURITY_RELOAD_WINDOW_MS + 1, store)).toBe(false);
  });

  it('treats a clock moved backwards, or a mark it cannot read, as long ago', () => {
    const store = memoryStore();
    store.setItem(SECURITY_RELOAD_KEY, String(T0));
    expect(claimSecurityReload(T0 - 5_000, store)).toBe(true);
    store.setItem(SECURITY_RELOAD_KEY, 'not a time');
    expect(claimSecurityReload(T0, store)).toBe(true);
  });

  it('does not happen when storage is unavailable', () => {
    expect(claimSecurityReload(T0, null)).toBe(false);
    expect(claimSecurityReload(T0, refusing)).toBe(false);
  });

  it('does not happen when the tab’s storage is missing or refused', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(claimSecurityReload(T0)).toBe(false);
    vi.unstubAllGlobals();
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => { throw new Error('SecurityError'); } });
    try {
      expect(claimSecurityReload(T0)).toBe(false);
      expect(keepEmail('ada@example.test', T0)).toBe(false);
      expect(keptEmail(T0)).toBeNull();
      expect(() => { forgetKeptEmail(); }).not.toThrow();
    } finally {
      Reflect.deleteProperty(globalThis, 'sessionStorage');
    }
  });
});

describe('the address typed in the sign-in sheet, across a reload (D-209)', () => {
  it('comes back once kept, until it is forgotten', () => {
    const store = memoryStore();
    expect(keepEmail('ada@example.test', T0, store)).toBe(true);
    expect(keptEmail(T0 + 5_000, store)).toBe('ada@example.test');
    forgetKeptEmail(store);
    expect(keptEmail(T0 + 6_000, store)).toBeNull();
  });

  it('is not filled in after a few minutes, or when what is kept is not an address', () => {
    const store = memoryStore();
    keepEmail('ada@example.test', T0, store);
    expect(keptEmail(T0 + KEPT_EMAIL_MS + 1, store)).toBeNull();
    store.setItem(KEPT_EMAIL_KEY, '{not json');
    expect(keptEmail(T0, store)).toBeNull();
    store.setItem(KEPT_EMAIL_KEY, JSON.stringify({ email: 42, at: T0 }));
    expect(keptEmail(T0, store)).toBeNull();
    keepEmail('   ', T0, store);
    expect(keptEmail(T0, store)).toBeNull();
  });

  it('is never kept where storage is refused', () => {
    expect(keepEmail('ada@example.test', T0, null)).toBe(false);
    expect(keepEmail('ada@example.test', T0, refusing)).toBe(false);
    expect(keptEmail(T0, refusing)).toBeNull();
  });
});

describe('the sign-in sheet’s own reload (D-209)', () => {
  let store: Storage;
  beforeEach(() => {
    store = memoryStore();
    vi.stubGlobal('sessionStorage', store);
    updates.reloadIntoNewVersion.mockClear();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps the address and reloads once, then leaves it to the Reload button', () => {
    expect(reloadKeepingEmail(' grace@example.test ')).toBe(true);
    expect(updates.reloadIntoNewVersion).toHaveBeenCalledTimes(1);
    expect(keptEmail()).toBe('grace@example.test');

    // The check is still there after the reload: no second automatic reload, and nothing kept for one.
    expect(reloadKeepingEmail('grace@example.test')).toBe(false);
    expect(updates.reloadIntoNewVersion).toHaveBeenCalledTimes(1);
    expect(keptEmail()).toBeNull();
  });

  it('does not reload where the tab’s storage is missing', () => {
    vi.stubGlobal('sessionStorage', undefined);
    expect(reloadKeepingEmail('grace@example.test')).toBe(false);
    expect(updates.reloadIntoNewVersion).not.toHaveBeenCalled();
  });
});
