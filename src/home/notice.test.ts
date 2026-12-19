import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOTICE_KEY, NOTICE_REST_MS, restNotice, restingNotices, whichNotice } from './notice';

function fakeStorage(): Map<string, string> {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  });
  return map;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('the Protect your work notice (D-216)', () => {
  it('asks someone signed out with designs here to sign in', () => {
    expect(whichNotice({ status: 'signed-out', deviceDesigns: 2, toBackUp: 0, resting: new Set() })).toBe('sign-in');
    expect(whichNotice({ status: 'signed-out', deviceDesigns: 0, toBackUp: 0, resting: new Set() })).toBeNull();
  });

  it('offers Back up now signed in when designs are only here, and nothing while the account is unknown', () => {
    expect(whichNotice({ status: 'signed-in', deviceDesigns: 3, toBackUp: 2, resting: new Set() })).toBe('back-up');
    expect(whichNotice({ status: 'signed-in', deviceDesigns: 3, toBackUp: 0, resting: new Set() })).toBeNull();
    expect(whichNotice({ status: 'checking', deviceDesigns: 3, toBackUp: 3, resting: new Set() })).toBeNull();
  });

  it('rests for seven days once put away, remembered on this device', () => {
    const stored = fakeStorage();
    restNotice('sign-in', 1_000);
    expect(JSON.parse(stored.get(NOTICE_KEY) ?? '{}')).toEqual({ 'sign-in': 1_000 + NOTICE_REST_MS });
    expect(restingNotices(2_000).has('sign-in')).toBe(true);
    expect(restingNotices(1_000 + NOTICE_REST_MS + 1).has('sign-in')).toBe(false);
    expect(whichNotice({ status: 'signed-out', deviceDesigns: 2, toBackUp: 0, resting: restingNotices(2_000) })).toBeNull();
  });

  it('shows the notice again where storage cannot be read', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(() => { restNotice('back-up', 1); }).not.toThrow();
    expect(restingNotices(1).size).toBe(0);
  });
});
