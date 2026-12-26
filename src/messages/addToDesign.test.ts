import { describe, expect, it } from 'vitest';
import {
  PENDING_KEY,
  PENDING_MAX_AGE_MS,
  newModeFor,
  openedTarget,
  savePending,
  takePending,
  targetHref,
  targetTakes,
  type PendingAttachment,
} from './addToDesign';

function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => { map.clear(); },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

const pending: PendingAttachment = {
  attachment: { id: '3f6c1d2e-8a4b-4c1e-9f00-1a2b3c4d5e6f', name: 'shop front.jpg', type: 'image/jpeg' },
  target: { kind: 'design', id: 'prj_abc' },
  at: 1_000_000,
};

describe('Add to a design (D-244)', () => {
  it('offers clips and sounds to videos only, pictures to any design', () => {
    expect(targetTakes('image', 'showcase')).toBe(true);
    expect(targetTakes('image', 'motionAd')).toBe(true);
    expect(targetTakes('video', 'showcase')).toBe(false);
    expect(targetTakes('audio', 'showcase')).toBe(false);
    expect(targetTakes('video', 'motionAd')).toBe(true);
    expect(targetTakes('audio', null)).toBe(false);
    expect(newModeFor('image')).toBe('showcase');
    expect(newModeFor('audio')).toBe('motionAd');
  });

  it('opens the studio on the design, with nothing about the file in the address', () => {
    expect(targetHref({ kind: 'design', id: 'prj abc' })).toBe('/studio?project=prj%20abc');
    expect(targetHref({ kind: 'new', mode: 'motionAd' })).toBe('/studio?new=video');
    expect(targetHref({ kind: 'new', mode: 'showcase' })).toBe('/studio?new=image');
  });

  it('carries the note once: read, then gone', () => {
    const store = memory();
    expect(savePending(pending, store)).toBe(true);
    // Only which file and which design: no contents.
    expect(Object.keys(JSON.parse(store.getItem(PENDING_KEY) ?? '{}') as object).sort()).toEqual(['at', 'attachment', 'target']);
    expect(takePending(pending.at + 5_000, store)).toEqual(pending);
    expect(takePending(pending.at + 5_000, store)).toBeNull();
  });

  it('ignores a note that is old, from the future, or not well formed', () => {
    const store = memory();
    savePending(pending, store);
    expect(takePending(pending.at + PENDING_MAX_AGE_MS + 1, store)).toBeNull();
    savePending({ ...pending, at: pending.at + 120_000 }, store);
    expect(takePending(pending.at, store)).toBeNull();
    savePending({ ...pending, attachment: { ...pending.attachment, id: '../../api/admin' } }, store);
    expect(takePending(pending.at, store)).toBeNull();
    store.setItem(PENDING_KEY, '{not json');
    expect(takePending(pending.at, store)).toBeNull();
    store.setItem(PENDING_KEY, JSON.stringify({ ...pending, target: { kind: 'new', mode: 'poster' } }));
    expect(takePending(pending.at, store)).toBeNull();
    expect(takePending(pending.at, null)).toBeNull();
  });

  it('checks the studio opened the design that was asked for', () => {
    expect(openedTarget({ kind: 'design', id: 'a' }, { id: 'a', mode: 'showcase' })).toBe(true);
    expect(openedTarget({ kind: 'design', id: 'a' }, { id: 'b', mode: 'showcase' })).toBe(false);
    expect(openedTarget({ kind: 'new', mode: 'motionAd' }, { id: 'n', mode: 'motionAd' })).toBe(true);
    expect(openedTarget({ kind: 'new', mode: 'motionAd' }, { id: 'n', mode: 'showcase' })).toBe(false);
  });
});
