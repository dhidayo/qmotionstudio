import { describe, expect, it } from 'vitest';
import {
  FOUND_DESIGNS, activeIndex, RECENT_DESIGNS, RECENT_SHARED, entryScore, isSwitcherChord, matchScore, moveActive, normalise, rank, switcherGroups,
  type SearchEntry,
} from './search';

const entry = (name: string, at = 0, key = name, keywords?: readonly string[]): SearchEntry => (keywords === undefined ? { key, name, at } : { key, name, at, keywords });

describe('normalise (D-222)', () => {
  it('ignores capitals, accents, curly quotes and extra spaces', () => {
    expect(normalise('  Café   Ad  ')).toBe('cafe ad');
    expect(normalise('Mía’s “Spring”')).toBe('mia\'s "spring"');
  });
});

describe('matchScore (D-222)', () => {
  it('matches everything equally with nothing typed', () => {
    expect(matchScore('Summer sale', '')).toBe(0);
    expect(matchScore('Summer sale', '   ')).toBe(0);
  });

  it('ranks the whole name, then its start, then a word start, then anywhere', () => {
    const exact = matchScore('Sale', 'sale');
    const start = matchScore('Sale poster', 'sale');
    const word = matchScore('Summer sale', 'sale');
    const inside = matchScore('Wholesale list', 'sale');
    expect(exact).not.toBeNull();
    expect(exact).toBeGreaterThan(start ?? 0);
    expect(start).toBeGreaterThan(word ?? 0);
    expect(word).toBeGreaterThan(inside ?? 0);
  });

  it('matches several words in any order', () => {
    expect(matchScore('Summer sale poster', 'poster summer')).not.toBeNull();
    expect(matchScore('Summer sale poster', 'post sum')).not.toBeNull();
    expect(matchScore('Summer sale poster', 'poster winter')).toBeNull();
  });

  it('finds the letters typed in order, tight matches first', () => {
    const tight = matchScore('Summer sale', 'smr');
    const loose = matchScore('Spring market reel', 'smr');
    expect(tight).not.toBeNull();
    expect(loose).not.toBeNull();
    expect(tight).toBeGreaterThan(loose ?? 0);
    expect(matchScore('Summer sale', 'rms')).toBeNull();
  });

  it('never matches on a single stray letter', () => {
    expect(matchScore('Summer sale', 'z')).toBeNull();
    expect(matchScore('Brand video', 'q')).toBeNull();
  });

  it('ignores accents in the name and in what is typed', () => {
    expect(matchScore('Café opening', 'cafe')).toBe(800);
    expect(matchScore('Cafe opening', 'café')).toBe(800);
  });
});

describe('entryScore (D-222)', () => {
  it('finds an action by its other words, just below its own name', () => {
    const home = entry('Go to Home', 0, 'home', ['dashboard']);
    expect(entryScore(home, 'dashboard')).toBe(999);
    expect(entryScore(home, 'dash')).toBe(799);
    expect(entryScore(home, 'go to home')).toBe(1000);
    expect(entryScore(home, 'invoice')).toBeNull();
  });
});

describe('rank (D-222)', () => {
  const list = [entry('Spring poster', 30), entry('Summer sale', 10), entry('Sale poster', 20), entry('Brand video', 40)];

  it('puts the most recent first with nothing typed', () => {
    expect(rank(list, '').map((e) => e.name)).toEqual(['Brand video', 'Spring poster', 'Sale poster', 'Summer sale']);
  });

  it('puts the best match first, then the more recent of two equal matches', () => {
    expect(rank(list, 'poster').map((e) => e.name)).toEqual(['Spring poster', 'Sale poster']);
    expect(rank(list, 'sale').map((e) => e.name)).toEqual(['Sale poster', 'Summer sale']);
  });

  it('keeps to the limit', () => {
    expect(rank(list, '', 2)).toHaveLength(2);
  });

  it('orders equal matches of equal age by name', () => {
    expect(rank([entry('Beta', 5), entry('Alpha', 5)], '').map((e) => e.name)).toEqual(['Alpha', 'Beta']);
  });
});

describe('switcherGroups (D-222)', () => {
  const designs = Array.from({ length: 20 }, (_, i) => entry(`Design ${String(i + 1)}`, i + 1, `d${String(i + 1)}`));
  const shared = Array.from({ length: 6 }, (_, i) => entry(`Team piece ${String(i + 1)}`, i + 1, `t${String(i + 1)}`));
  const actions = [entry('New image', 0, 'new-image'), entry('New video', 0, 'new-video'), entry('Go to Home', 0, 'home', ['dashboard'])];

  it('shows recent designs, then shared ones, then the actions in their own order, with nothing typed', () => {
    const groups = switcherGroups({ designs, shared, actions }, '');
    expect(groups.map((g) => g.label)).toEqual(['Recent designs', 'Shared with your team', 'Create and go to']);
    expect(groups[0]?.entries).toHaveLength(RECENT_DESIGNS);
    expect(groups[0]?.entries[0]?.name).toBe('Design 20');
    expect(groups[1]?.entries).toHaveLength(RECENT_SHARED);
    expect(groups[2]?.entries.map((e) => e.key)).toEqual(['new-image', 'new-video', 'home']);
  });

  it('leaves the open design out of the recent ones, and finds it by name', () => {
    const recent = switcherGroups({ designs, shared: [], actions: [] }, '', 'd20');
    expect(recent[0]?.entries.map((e) => e.key)).not.toContain('d20');
    expect(recent[0]?.entries[0]?.key).toBe('d19');
    const found = switcherGroups({ designs, shared: [], actions: [] }, 'design 20', 'd20');
    expect(found[0]?.entries[0]?.key).toBe('d20');
  });

  it('keeps only what matches once something is typed, and drops empty groups', () => {
    const groups = switcherGroups({ designs, shared, actions }, 'video');
    expect(groups.map((g) => g.id)).toEqual(['actions']);
    expect(groups[0]?.entries.map((e) => e.key)).toEqual(['new-video']);
  });

  it('calls the designs found "Your designs" and shows more of them', () => {
    const groups = switcherGroups({ designs, shared, actions }, 'design');
    expect(groups[0]?.label).toBe('Your designs');
    expect(groups[0]?.entries).toHaveLength(FOUND_DESIGNS);
  });

  it('shows nothing when nothing matches', () => {
    expect(switcherGroups({ designs, shared, actions }, 'xylophone')).toEqual([]);
  });
});

describe('isSwitcherChord (D-222)', () => {
  const press = (over: Partial<Parameters<typeof isSwitcherChord>[0]>): Parameters<typeof isSwitcherChord>[0] => ({
    key: 'k', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...over,
  });

  it('is Ctrl+K off Apple, and ⌘K on Apple', () => {
    expect(isSwitcherChord(press({ ctrlKey: true }), false)).toBe(true);
    expect(isSwitcherChord(press({ key: 'K', ctrlKey: true }), false)).toBe(true);
    expect(isSwitcherChord(press({ metaKey: true }), true)).toBe(true);
  });

  it('leaves Ctrl+K alone on Apple, where a text field deletes to the end of the line with it', () => {
    expect(isSwitcherChord(press({ ctrlKey: true }), true)).toBe(false);
    expect(isSwitcherChord(press({ metaKey: true }), false)).toBe(false);
  });

  it('never with Shift or Alt, another key, while composing, or once handled', () => {
    expect(isSwitcherChord(press({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isSwitcherChord(press({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isSwitcherChord(press({ key: 'j', ctrlKey: true }), false)).toBe(false);
    expect(isSwitcherChord(press({ key: 'k' }), false)).toBe(false);
    expect(isSwitcherChord(press({ ctrlKey: true, isComposing: true }), false)).toBe(false);
    expect(isSwitcherChord(press({ ctrlKey: true, defaultPrevented: true }), false)).toBe(false);
  });
});

describe('moveActive (D-222)', () => {
  it('goes down and up, round the ends', () => {
    expect(moveActive('ArrowDown', -1, 3)).toBe(0);
    expect(moveActive('ArrowDown', 2, 3)).toBe(0);
    expect(moveActive('ArrowUp', 0, 3)).toBe(2);
    expect(moveActive('ArrowUp', -1, 3)).toBe(2);
    expect(moveActive('ArrowUp', 2, 3)).toBe(1);
  });

  it('goes to the first and the last', () => {
    expect(moveActive('Home', 2, 3)).toBe(0);
    expect(moveActive('End', 0, 3)).toBe(2);
  });

  it('pages by five without going past the ends', () => {
    expect(moveActive('PageDown', 0, 12)).toBe(5);
    expect(moveActive('PageDown', 9, 12)).toBe(11);
    expect(moveActive('PageUp', 3, 12)).toBe(0);
  });

  it('does nothing in an empty list or for other keys', () => {
    expect(moveActive('ArrowDown', -1, 0)).toBeNull();
    expect(moveActive('Enter', 0, 3)).toBeNull();
  });
});

describe('activeIndex (D-222)', () => {
  it('stays on the same option when the list grows in front of it', () => {
    // Before the account answers: only the actions. The arrow moved to New video.
    expect(activeIndex(['action:new-image', 'action:new-video'], 'action:new-video')).toBe(1);
    // The designs arrive above: the highlight is still New video, now further down.
    expect(activeIndex(['design:a', 'design:b', 'action:new-image', 'action:new-video'], 'action:new-video')).toBe(3);
  });

  it('starts at the first option, and goes back there if the one in hand has gone', () => {
    expect(activeIndex(['design:a', 'design:b'], null)).toBe(0);
    expect(activeIndex(['design:a', 'design:b'], 'design:gone')).toBe(0);
    expect(activeIndex([], 'design:a')).toBe(-1);
  });
});
