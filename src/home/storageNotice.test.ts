import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StorageRisk } from '@/cloud/storage';
import { NOTICE_KEY, restNotice, restingNotices } from './notice';
import { STORAGE_NOTICE_REST_MS, restStorageNotice, showStorageNotice, storageNoticeResting } from './storageNotice';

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

const risk: StorageRisk = {
  kind: 'plan', plan: 'pro', ended: true, endsAt: 1, trimAt: 2, keepBytes: 1, bytes: 5,
  designs: [{ id: 'd1', name: 'Poster', updatedAt: 1, bytes: 5 }],
};

describe('Home’s notice about designs at risk (D-223)', () => {
  it('shows only when something is at risk', () => {
    expect(showStorageNotice(risk, false)).toBe(true);
    expect(showStorageNotice(null, false)).toBe(false);
    expect(showStorageNotice({ ...risk, designs: [] }, false)).toBe(false);
    expect(showStorageNotice(risk, true)).toBe(false);
  });

  it('rests for a day once put away, beside the other notice’s times', () => {
    const stored = fakeStorage();
    restNotice('back-up', 1_000);
    restStorageNotice(1_000);
    expect(storageNoticeResting(1_000 + STORAGE_NOTICE_REST_MS - 1)).toBe(true);
    expect(storageNoticeResting(1_000 + STORAGE_NOTICE_REST_MS)).toBe(false);
    // The other notice's time is kept.
    expect(restingNotices(2_000).has('back-up')).toBe(true);
    expect(Object.keys(JSON.parse(stored.get(NOTICE_KEY) ?? '{}') as object).sort()).toEqual(['back-up', 'storage']);
  });

  it('shows again where storage cannot be read', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('refused'); }, setItem: () => { throw new Error('refused'); } });
    restStorageNotice(1_000);
    expect(storageNoticeResting(1_000)).toBe(false);
  });
});
