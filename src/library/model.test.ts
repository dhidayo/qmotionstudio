import { describe, expect, it } from 'vitest';
import type { CloudProjectSummary } from '@/cloud/rules';
import type { TeamDesignSummary } from '@/cloud/teamDesigns';
import type { HomeDesign } from '@/home/designs';
import type { DesignSummary } from '@/persist/summaries';
import {
  applyQuery, buildLibrary, DEFAULT_QUERY, fold, isNarrowed, planCarry, readQuery, searchTerms, sortDesigns, viewCounts, writeQuery,
  type LibraryDesign, type LibraryFacts, type LibraryQuery,
} from './model';

const summary = (id: string, over: Partial<DesignSummary> = {}): DesignSummary => ({
  id, name: id, mode: 'showcase', aspect: '9:16', scenes: 1, createdAt: 100, savedAt: 200, ...over,
});

const home = (id: string, name: string, at: number, s: DesignSummary | null = summary(id)): HomeDesign => ({
  id, name, at, where: s === null ? 'account' : 'device-only', summary: s, account: null,
});

const cloud = (id: string, starredAt: number | null = null): CloudProjectSummary => ({ id, name: id, updatedAt: 1, size: 1, currentVersion: 3, starredAt });

const teamDesign = (ownerId: string, projectId: string, name: string, updatedAt = 50): TeamDesignSummary => ({
  ownerId, ownerName: 'Ada Example', projectId, name, updatedAt, currentVersion: 2, sharedAt: 1, openThreads: 0, unread: 0,
});

function facts(over: Partial<LibraryFacts> = {}): LibraryFacts {
  return {
    own: [], account: null, sharedIds: new Set(), team: null, me: 'me', viewer: false,
    deviceById: new Map(), deviceStars: new Map(), pendingStars: new Map(), ...over,
  };
}

const query = (over: Partial<LibraryQuery> = {}): LibraryQuery => ({ ...DEFAULT_QUERY, ...over });
const names = (list: readonly LibraryDesign[]): string[] => list.map((d) => d.name);

describe('the address (D-219)', () => {
  it('reads every choice from the address, and anything unknown as the default', () => {
    expect(readQuery('')).toEqual(DEFAULT_QUERY);
    expect(readQuery('?view=starred&q=spring+sale&sort=name&kind=video&shape=16x9&owner=mine&layout=list')).toEqual({
      view: 'starred', q: 'spring sale', sort: 'name', kind: 'video', shape: '16:9', owner: 'mine', layout: 'list',
    });
    expect(readQuery('?view=everything&sort=size&kind=gif&shape=2x1&owner=them&layout=tiles')).toEqual(DEFAULT_QUERY);
    expect(readQuery(`?q=${'a'.repeat(300)}`).q).toHaveLength(100);
  });

  it('writes the choices back with the defaults left out, so the two agree', () => {
    expect(writeQuery(DEFAULT_QUERY)).toBe('');
    const chosen = query({ view: 'shared', q: 'café', sort: 'created', kind: 'image', shape: '4:5', owner: 'shared', layout: 'list' });
    expect(readQuery(writeQuery(chosen))).toEqual(chosen);
    expect(writeQuery(query({ view: 'bin' }))).toBe('?view=bin');
    expect(writeQuery(query({ q: '   ' }))).toBe('');
  });

  it('says when a search or a filter narrows the list', () => {
    expect(isNarrowed(DEFAULT_QUERY)).toBe(false);
    expect(isNarrowed(query({ sort: 'name', layout: 'list', view: 'starred' }))).toBe(false);
    expect(isNarrowed(query({ q: 'x' }))).toBe(true);
    expect(isNarrowed(query({ shape: '1:1' }))).toBe(true);
  });
});

describe('the designs (D-219)', () => {
  it('lists the person’s own designs and teammates’ shared ones, each once', () => {
    const list = buildLibrary(facts({
      own: [home('a', 'Mine', 10), home('b', 'Shared by me', 5)],
      sharedIds: new Set(['b']),
      team: [teamDesign('me', 'b', 'Shared by me'), teamDesign('ada', 'c', 'Hers')],
      deviceById: new Map([['c', summary('c', { mode: 'motionAd', aspect: '1:1' })]]),
      viewer: true,
    }));
    expect(list.map((d) => d.key)).toEqual(['a', 'b', 'ada.c']);
    expect(list[1]?.shared).toBe(true);
    expect(list[2]).toMatchObject({ mine: false, ownerName: 'Ada Example', mode: 'motionAd', aspect: '1:1', viewOnly: true, href: '/studio?design=ada.c' });
    expect(list[0]?.href).toBe('/studio?project=a');
  });

  it('takes a star from the account for a design there, from this device otherwise, and a change made here at once', () => {
    const own = [home('a', 'A', 1), home('b', 'B', 1), home('c', 'C', 1), home('d', 'D', 1)];
    const list = buildLibrary(facts({
      own,
      account: [cloud('a', 99), cloud('b'), cloud('d', 5)],
      deviceStars: new Map([['c', 1], ['b', 1]]),
      pendingStars: new Map([['d', false]]),
    }));
    expect(list.map((d) => [d.id, d.starred])).toEqual([['a', true], ['b', true], ['c', true], ['d', false]]);
    expect(list.map((d) => d.inAccount)).toEqual([true, true, false, true]);
    // Signed out: only this device's stars.
    const out = buildLibrary(facts({ own, deviceStars: new Map([['c', 1]]) }));
    expect(out.filter((d) => d.starred).map((d) => d.id)).toEqual(['c']);
  });
});

describe('search, filters and sort (D-219)', () => {
  const designs = buildLibrary(facts({
    own: [
      home('1', 'Spring sale', 300, summary('1', { mode: 'showcase', aspect: '9:16', createdAt: 10 })),
      home('2', 'Café opening', 200, summary('2', { mode: 'motionAd', aspect: '16:9', createdAt: 30 })),
      home('3', 'summer SALE video', 100, summary('3', { mode: 'motionAd', aspect: '9:16', createdAt: 20 })),
      home('4', 'Account only', 250, null),
    ],
    sharedIds: new Set(['2']),
    deviceStars: new Map([['1', 1], ['3', 1]]),
    team: [teamDesign('ada', '9', 'Team poster', 400)],
  }));

  it('folds case, accents and spaces, and needs every word', () => {
    expect(fold('  Café   OPENING ')).toBe('cafe opening');
    expect(searchTerms('Sale  spring')).toEqual(['sale', 'spring']);
    expect(names(applyQuery(designs, query({ q: 'sale' })))).toEqual(['Spring sale', 'summer SALE video']);
    expect(names(applyQuery(designs, query({ q: 'cafe' })))).toEqual(['Café opening']);
    expect(names(applyQuery(designs, query({ q: 'sale spring' })))).toEqual(['Spring sale']);
    // Who shared it counts too.
    expect(names(applyQuery(designs, query({ q: 'ada' })))).toEqual(['Team poster']);
    expect(applyQuery(designs, query({ q: 'nothing like it' }))).toEqual([]);
  });

  it('sorts by last edited, by when started, or by name', () => {
    expect(names(applyQuery(designs, query()))).toEqual(['Team poster', 'Spring sale', 'Account only', 'Café opening', 'summer SALE video']);
    expect(names(applyQuery(designs, query({ sort: 'name' })))).toEqual(['Account only', 'Café opening', 'Spring sale', 'summer SALE video', 'Team poster']);
    // Started: unknown starts go by their last edit.
    expect(names(applyQuery(designs, query({ sort: 'created' })))).toEqual(['Team poster', 'Account only', 'Café opening', 'summer SALE video', 'Spring sale']);
  });

  it('sorts names as people read them: numbers in order, case ignored', () => {
    const list = buildLibrary(facts({ own: [home('a', 'Post 10', 1), home('b', 'post 9', 1), home('c', 'Post 1', 1)] }));
    expect(names(sortDesigns(list, 'name'))).toEqual(['Post 1', 'post 9', 'Post 10']);
  });

  it('combines the view, the filters and the search', () => {
    expect(names(applyQuery(designs, query({ view: 'starred' })))).toEqual(['Spring sale', 'summer SALE video']);
    expect(names(applyQuery(designs, query({ view: 'shared' })))).toEqual(['Team poster', 'Café opening']);
    expect(names(applyQuery(designs, query({ kind: 'video' })))).toEqual(['Café opening', 'summer SALE video']);
    expect(names(applyQuery(designs, query({ kind: 'image' })))).toEqual(['Spring sale']);
    expect(names(applyQuery(designs, query({ shape: '9:16' })))).toEqual(['Spring sale', 'summer SALE video']);
    expect(names(applyQuery(designs, query({ owner: 'mine' })))).not.toContain('Team poster');
    expect(names(applyQuery(designs, query({ owner: 'shared' })))).toEqual(['Team poster', 'Café opening']);
    expect(names(applyQuery(designs, query({ view: 'starred', kind: 'video', shape: '9:16', q: 'sale', sort: 'name' })))).toEqual(['summer SALE video']);
    expect(names(applyQuery(designs, query({ view: 'bin' })))).toEqual([]);
  });

  it('counts each view', () => {
    expect(viewCounts(designs)).toEqual({ all: 5, starred: 2, shared: 2 });
  });

  it('stays quick with a thousand designs', () => {
    const many = buildLibrary(facts({
      own: Array.from({ length: 1000 }, (_, i) => home(`p${String(i)}`, `Design ${String(i)} ${i % 3 === 0 ? 'sale' : 'post'}`, i, summary(`p${String(i)}`, { mode: i % 2 === 0 ? 'showcase' : 'motionAd' }))),
    }));
    const started = performance.now();
    for (let i = 0; i < 20; i += 1) applyQuery(many, query({ q: 'sale', kind: 'image', sort: 'name' }));
    // Twenty searches over a thousand designs, well within a keystroke each.
    expect((performance.now() - started) / 20).toBeLessThan(25);
    expect(applyQuery(many, query({ q: 'sale', kind: 'image' }))).toHaveLength(167);
  });
});

describe('carrying a device’s stars into the account (D-219)', () => {
  it('sends the stars of designs in the account, forgets those already starred there, and keeps the rest', () => {
    const stars = new Map([['a', 1], ['b', 2], ['c', 3]]);
    expect(planCarry(stars, [cloud('a'), cloud('b', 9)])).toEqual({ send: ['a'], drop: ['b'] });
    expect(planCarry(stars, [])).toEqual({ send: [], drop: [] });
  });
});
