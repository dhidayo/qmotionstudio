import { describe, expect, it } from 'vitest';
import type { CloudProjectSummary } from '@/cloud/rules';
import type { StoredProject } from '@/persist/db';
import { addressFor, findLinkedDesign, studioLinkOf, type FindDeps } from './studioLink';

/* An address for each design (D-214). */

describe('reading a studio address', () => {
  it('finds a design, a new image or a new video', () => {
    expect(studioLinkOf('?project=prj_1a2b3c4d')).toEqual({ kind: 'project', id: 'prj_1a2b3c4d' });
    expect(studioLinkOf('?new=image')).toEqual({ kind: 'new', mode: 'showcase' });
    expect(studioLinkOf('?new=video')).toEqual({ kind: 'new', mode: 'motionAd' });
    expect(studioLinkOf('')).toBeNull();
    expect(studioLinkOf('?new=gif')).toBeNull();
    expect(studioLinkOf('?project=../../x')).toBeNull();
    expect(studioLinkOf(`?project=${'a'.repeat(65)}`)).toBeNull();
  });

  it('leaves template, scene and team design links to their own code', () => {
    expect(studioLinkOf('?template=cover&project=prj_1')).toBeNull();
    expect(studioLinkOf('?scene=demo&new=image')).toBeNull();
    expect(studioLinkOf('?design=u1.prj_1&comment=c1')).toBeNull();
  });
});

describe('keeping the address honest', () => {
  const at = (search: string, hash = '') => ({ pathname: '/studio', search, hash });

  it('names the person’s own open design, and never keeps new=', () => {
    expect(addressFor(at(''), 'prj_1')).toBe('/studio?project=prj_1');
    expect(addressFor(at('?new=video'), 'prj_2')).toBe('/studio?project=prj_2');
    expect(addressFor(at('?project=prj_1'), 'prj_3')).toBe('/studio?project=prj_3');
    expect(addressFor(at('?perf=1', '#x'), 'prj_1')).toBe('/studio?perf=1&project=prj_1#x');
    // Already right: nothing to do.
    expect(addressFor(at('?project=prj_1'), 'prj_1')).toBeNull();
  });

  it('names no design for a team design someone else shared', () => {
    expect(addressFor(at('?project=prj_1'), null)).toBe('/studio');
    expect(addressFor(at(''), null)).toBeNull();
  });

  it('does not touch template, scene or team design links', () => {
    expect(addressFor(at('?template=cover'), 'prj_1')).toBeNull();
    expect(addressFor(at('?scene=demo'), 'prj_1')).toBeNull();
    expect(addressFor(at('?design=u1.prj_1&comment=c1'), 'prj_1')).toBeNull();
  });
});

describe('finding a linked design', () => {
  const stored = (id: string): StoredProject => ({ schemaVersion: 1, project: { id } as StoredProject['project'], savedAt: 1 });
  const summary = (id: string, currentVersion = 3): CloudProjectSummary => ({ id, name: id, updatedAt: 1, size: 1, currentVersion });

  function deps(change: Partial<FindDeps> & { onDevice?: string[]; inAccount?: CloudProjectSummary[] | 'offline'; links?: Record<string, string> } = {}): FindDeps & { asked: string[] } {
    const asked: string[] = [];
    return {
      asked,
      readProject: (id) => Promise.resolve((change.onDevice ?? []).includes(id) ? stored(id) : null),
      account: () => Promise.resolve('me'),
      teamOwnerOf: (_account, id) => Promise.resolve(change.links?.[id] ?? null),
      accountDesigns: () => { asked.push('list'); return Promise.resolve(change.inAccount ?? []); },
      accountIsNewer: () => Promise.resolve(false),
      ...change,
    };
  }

  it('opens one on this device', async () => {
    expect(await findLinkedDesign('a', deps({ onDevice: ['a'], inAccount: [summary('a')] }))).toEqual({ where: 'device', stored: stored('a') });
    // Signed out, the account is not asked.
    const out = deps({ onDevice: ['a'], account: () => Promise.resolve(null) });
    expect(await findLinkedDesign('a', out)).toEqual({ where: 'device', stored: stored('a') });
    expect(out.asked).toEqual([]);
    // Offline, this device's copy still opens.
    expect((await findLinkedDesign('a', deps({ onDevice: ['a'], inAccount: 'offline' }))).where).toBe('device');
  });

  it('brings one down from the account when it is only there, or newer there', async () => {
    expect(await findLinkedDesign('b', deps({ inAccount: [summary('b')] }))).toEqual({ where: 'account', summary: summary('b') });
    const newer = deps({ onDevice: ['b'], inAccount: [summary('b', 9)], accountIsNewer: (_id, version) => Promise.resolve(version === 9) });
    expect(await findLinkedDesign('b', newer)).toEqual({ where: 'account', summary: summary('b', 9) });
  });

  it('finds nothing it may not open: unknown, signed out with none here, or someone else’s team design', async () => {
    expect(await findLinkedDesign('x', deps())).toEqual({ where: 'missing' });
    expect(await findLinkedDesign('x', deps({ account: () => Promise.resolve(null) }))).toEqual({ where: 'missing' });
    expect(await findLinkedDesign('x', deps({ inAccount: 'offline' }))).toEqual({ where: 'offline' });
    // A copy on this device of a design a teammate shared is theirs, not this person's.
    expect(await findLinkedDesign('t', deps({ onDevice: ['t'], links: { t: 'teammate' } }))).toEqual({ where: 'missing' });
    // Their own shared design is theirs.
    expect((await findLinkedDesign('s', deps({ onDevice: ['s'], links: { s: 'me' } }))).where).toBe('device');
  });

  it('says a design is in the Bin rather than opening it (D-220)', async () => {
    const inBin = (id: string): Promise<{ name: string; binnedAt: number } | null> => Promise.resolve(id === 'b' ? { name: 'Poster', binnedAt: 5 } : null);
    expect(await findLinkedDesign('b', deps({ onDevice: ['b'], inAccount: [summary('b')], inBin }))).toEqual({ where: 'bin', name: 'Poster', binnedAt: 5 });
    expect(await findLinkedDesign('b', deps({ account: () => Promise.resolve(null), onDevice: ['b'], inBin }))).toEqual({ where: 'bin', name: 'Poster', binnedAt: 5 });
    // Someone else's team design is still not found, Bin or not.
    expect(await findLinkedDesign('b', deps({ onDevice: ['b'], links: { b: 'teammate' }, inBin }))).toEqual({ where: 'missing' });
    expect((await findLinkedDesign('a', deps({ onDevice: ['a'], inBin }))).where).toBe('device');
  });
});
