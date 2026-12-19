import { describe, expect, it } from 'vitest';
import { WHERE_WORDS, needsBackUp, whereSaved, type WhereFacts } from './where';

const base: WhereFacts = { signedIn: true, savedAt: 1_000, syncedAt: 1_000, inAccountList: true, shared: false };

describe('whereSaved (D-216)', () => {
  it('says "On this device only" for everything signed out', () => {
    expect(whereSaved({ ...base, signedIn: false })).toBe('device-only');
    expect(WHERE_WORDS['device-only']).toBe('On this device only');
  });

  it('says "On this device only" for a design never sent and not in the account', () => {
    expect(whereSaved({ ...base, syncedAt: null, inAccountList: false })).toBe('device-only');
    // No list (no connection) and no mark: still only here, as far as this device knows.
    expect(whereSaved({ ...base, syncedAt: null, inAccountList: null })).toBe('device-only');
  });

  it('says "In your account" when sent and up to date, or only in the account', () => {
    expect(whereSaved(base)).toBe('account');
    expect(whereSaved({ ...base, savedAt: null, syncedAt: null })).toBe('account');
    expect(whereSaved({ ...base, syncedAt: null, inAccountList: true })).toBe('account');
    expect(WHERE_WORDS.account).toBe('In your account');
  });

  it('says "Latest changes on this device only" when saved here after the last send, even if shared', () => {
    expect(whereSaved({ ...base, savedAt: 2_000 })).toBe('device-newer');
    expect(whereSaved({ ...base, savedAt: 2_000, shared: true })).toBe('device-newer');
    expect(WHERE_WORDS['device-newer']).toBe('Latest changes on this device only');
  });

  it('says "Shared with your team" for an own design that is shared and up to date', () => {
    expect(whereSaved({ ...base, shared: true })).toBe('shared');
    expect(whereSaved({ ...base, savedAt: null, shared: true })).toBe('shared');
    expect(WHERE_WORDS.shared).toBe('Shared with your team');
  });

  it('backs up only what is on this device alone', () => {
    expect(needsBackUp('device-only')).toBe(true);
    expect(needsBackUp('device-newer')).toBe(true);
    expect(needsBackUp('account')).toBe(false);
    expect(needsBackUp('shared')).toBe(false);
  });
});
