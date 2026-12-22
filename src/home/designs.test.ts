import { describe, expect, it } from 'vitest';
import type { DesignSummary } from '@/persist/summaries';
import type { CloudProjectSummary } from '@/cloud/rules';
import { designHref, designsToBackUp, mergeDesigns, teamAccountLook, teamDesignHref } from './designs';

const summary = (id: string, savedAt: number): DesignSummary => ({
  id, name: `Design ${id}`, mode: 'showcase', aspect: '1:1', scenes: 1, createdAt: 0, savedAt,
});
const cloud = (id: string, updatedAt: number): CloudProjectSummary => ({ id, name: `Cloud ${id}`, updatedAt, size: 1, currentVersion: 1 });

describe('mergeDesigns (D-216)', () => {
  it('merges this device and the account in true time order, not account-only last', () => {
    const merged = mergeDesigns({
      signedIn: true,
      device: [summary('a', 100), summary('b', 300)],
      account: [cloud('a', 100), cloud('c', 400), cloud('d', 50)],
      synced: new Map([['a', 100]]),
      shared: new Set(),
    });
    expect(merged.map((d) => d.id)).toEqual(['c', 'b', 'a', 'd']);
    expect(merged.find((d) => d.id === 'c')?.summary).toBeNull();
    expect(merged.find((d) => d.id === 'c')?.where).toBe('account');
    expect(merged.find((d) => d.id === 'b')?.where).toBe('device-only');
  });

  it('uses the later of the two times for a design in both places', () => {
    const merged = mergeDesigns({
      signedIn: true, device: [summary('a', 100), summary('b', 200)], account: [cloud('a', 500)], synced: new Map([['a', 100]]), shared: new Set(),
    });
    expect(merged.map((d) => [d.id, d.at])).toEqual([['a', 500], ['b', 200]]);
  });

  it('lists only this device signed out, all "On this device only"', () => {
    const merged = mergeDesigns({ signedIn: false, device: [summary('a', 1), summary('b', 2)], account: null, synced: new Map(), shared: new Set() });
    expect(merged.map((d) => [d.id, d.where])).toEqual([['b', 'device-only'], ['a', 'device-only']]);
  });

  it('marks shared and newer-here designs, and backs up only those on this device alone', () => {
    const merged = mergeDesigns({
      signedIn: true,
      device: [summary('a', 100), summary('b', 900), summary('c', 50)],
      account: [cloud('a', 100), cloud('b', 500), cloud('z', 10)],
      synced: new Map([['a', 100], ['b', 500]]),
      shared: new Set(['a']),
    });
    expect(Object.fromEntries(merged.map((d) => [d.id, d.where]))).toEqual({ a: 'shared', b: 'device-newer', c: 'device-only', z: 'account' });
    expect(designsToBackUp(merged).map((d) => d.id)).toEqual(['b', 'c']);
  });

  it('links each design into the studio by its address', () => {
    expect(designHref('prj_1')).toBe('/studio?project=prj_1');
    expect(teamDesignHref('m1', 'prj_2')).toBe('/studio?design=m1.prj_2');
  });
});

describe('accountLook (D-221)', () => {
  it('says the account’s kind, shape and picture, and where the picture is', () => {
    const merged = mergeDesigns({
      signedIn: true,
      device: [summary('a', 100)],
      account: [{ ...cloud('a', 100), mode: 'motionAd', aspect: '9:16', picture: 'f'.repeat(64) }, { ...cloud('b', 50) }],
      synced: new Map([['a', 100]]),
      shared: new Set(),
    });
    expect(merged.find((d) => d.id === 'a')?.account).toEqual({ mode: 'motionAd', aspect: '9:16', picture: { address: '/api/cloud/projects/a/picture', hash: 'f'.repeat(64) } });
    expect(merged.find((d) => d.id === 'b')?.account).toEqual({ mode: null, aspect: null, picture: null });
  });

  it('reads a team design’s picture through the team’s address', () => {
    expect(teamAccountLook({
      ownerId: 'u2', ownerName: 'Ada', projectId: 'p 1', name: 'Board', updatedAt: 1, currentVersion: 1, sharedAt: 1, openThreads: 0, unread: 0,
      mode: 'showcase', aspect: '4:5', picture: 'a'.repeat(64),
    }).picture?.address).toBe('/api/cloud/team/u2/p%201/picture');
  });
});
