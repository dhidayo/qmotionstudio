/**
 * The quick switcher's search (D-222): which designs and actions show for
 * what has been typed, and in what order. Pure and free of the DOM, so the
 * rules are tested on their own; the window gathers the designs (as Home
 * does, src/home/designs.ts) and draws what this returns.
 *
 * - Nothing typed: the most recently changed designs first, then the team's
 *   most recently changed shared designs, then every action.
 * - Something typed: each list keeps only what matches, best match first,
 *   and the more recent of two equal matches first.
 *
 * Matching ignores capitals, accents and curly quotes. A name that is the
 * words typed beats one that starts with them, which beats one with a word
 * that starts with them, which beats one that merely contains them. Several
 * words match in any order. Last, the letters typed in order with gaps
 * ("smr" finds "Summer sale"), so a slip of the finger still finds it.
 */

export type SearchEntry = {
  /** Unique within its list. */
  readonly key: string;
  /** What people read and search: a design's name, an action's label. */
  readonly name: string;
  /** When it last changed, for recency; 0 for actions. */
  readonly at: number;
  /** Other words it answers to (an action's), searched as its name is. */
  readonly keywords?: readonly string[];
};

/** How many of each show with nothing typed, and with something typed. */
export const RECENT_DESIGNS = 6;
export const RECENT_SHARED = 4;
export const FOUND_DESIGNS = 12;
export const FOUND_SHARED = 8;

/** Lower case, accents off, curly quotes straight, spaces single and trimmed. */
export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The words of a normalised text, split at anything that is not a letter or a digit. */
function wordsOf(text: string): string[] {
  return text.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);
}

/**
 * How well `text` matches `query` (both as typed): higher is better, null
 * for no match. An empty query matches everything equally.
 */
export function matchScore(text: string, query: string): number | null {
  const q = normalise(query);
  if (q.length === 0) return 0;
  const t = normalise(text);
  if (t.length === 0) return null;
  if (t === q) return 1000;
  if (t.startsWith(q)) return 800;
  const words = wordsOf(t);
  if (words.some((word) => word.startsWith(q))) return 600;
  if (t.includes(q)) return 400;
  const parts = wordsOf(q);
  if (parts.length > 1) {
    if (parts.every((part) => words.some((word) => word.startsWith(part)))) return 300;
    if (parts.every((part) => t.includes(part))) return 200;
  }
  return subsequenceScore(t, q.replace(/\s/g, ''));
}

/**
 * The letters of `q` in order somewhere in `t`: from 100 down, less for
 * every letter skipped between them, so tight matches come first. At least
 * two letters, or a single letter would match nearly everything.
 */
function subsequenceScore(t: string, q: string): number | null {
  if (q.length < 2) return null;
  let at = 0;
  let gaps = 0;
  let last = -1;
  for (const letter of q) {
    const found = t.indexOf(letter, at);
    if (found === -1) return null;
    if (last !== -1) gaps += found - last - 1;
    last = found;
    at = found + 1;
  }
  return Math.max(1, 100 - gaps);
}

/** An entry's best score over its name and its other words. */
export function entryScore(entry: SearchEntry, query: string): number | null {
  let best = matchScore(entry.name, query);
  for (const word of entry.keywords ?? []) {
    const score = matchScore(word, query);
    // Another word for it ranks just below the same match on its name.
    if (score !== null && (best === null || score - 1 > best)) best = score - 1;
  }
  return best;
}

/**
 * The entries that match, best first; equal matches most recent first, then
 * by name. With nothing typed, all of them, most recent first. At most `limit`.
 */
export function rank<T extends SearchEntry>(entries: readonly T[], query: string, limit = Infinity): T[] {
  const scored: { readonly entry: T; readonly score: number }[] = [];
  for (const entry of entries) {
    const score = entryScore(entry, query);
    if (score !== null) scored.push({ entry, score });
  }
  scored.sort((a, b) => b.score - a.score || b.entry.at - a.entry.at || a.entry.name.localeCompare(b.entry.name, 'en-GB'));
  return scored.slice(0, limit).map((item) => item.entry);
}

export type SwitcherLists<D extends SearchEntry, S extends SearchEntry, A extends SearchEntry> = {
  readonly designs: readonly D[];
  readonly shared: readonly S[];
  readonly actions: readonly A[];
};

export type SwitcherGroup<E> = { readonly id: 'designs' | 'shared' | 'actions'; readonly label: string; readonly entries: readonly E[] };

/**
 * What the switcher shows, in groups, empty groups left out. `currentKey` is
 * the design open now: with nothing typed it is left out (Enter then opens
 * the one worked on before it, as switching back usually wants), and found
 * by name it shows like any other.
 */
export function switcherGroups<D extends SearchEntry, S extends SearchEntry, A extends SearchEntry>(
  lists: SwitcherLists<D, S, A>,
  query: string,
  currentKey: string | null = null,
): SwitcherGroup<D | S | A>[] {
  const typed = normalise(query).length > 0;
  const designs = typed ? lists.designs : lists.designs.filter((design) => design.key !== currentKey);
  const groups: SwitcherGroup<D | S | A>[] = [
    { id: 'designs', label: typed ? 'Your designs' : 'Recent designs', entries: rank(designs, query, typed ? FOUND_DESIGNS : RECENT_DESIGNS) },
    { id: 'shared', label: 'Shared with your team', entries: rank(lists.shared, query, typed ? FOUND_SHARED : RECENT_SHARED) },
    // Actions keep their own order with nothing typed: they are a menu, not a history.
    { id: 'actions', label: 'Create and go to', entries: typed ? rank(lists.actions, query) : [...lists.actions] },
  ];
  return groups.filter((group) => group.entries.length > 0);
}

/**
 * Ctrl+K, or ⌘K on a Mac, iPhone or iPad: the switcher's keys (D-222). On
 * Apple, Ctrl+K is left alone: in a text field there it deletes to the end
 * of the line, and someone who uses that expects it to keep working. Never
 * with Shift or Alt, which other keys may mean, nor while composing text
 * (an input method's own keys), nor once something closer has handled it.
 */
export function isSwitcherChord(event: {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
  readonly defaultPrevented?: boolean;
}, apple: boolean): boolean {
  if (event.defaultPrevented === true || event.isComposing === true) return false;
  if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey) return false;
  return apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** The next option for a key in the list (wrapping), or null for a key the list does not use. */
export function moveActive(key: string, active: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown': return active < 0 ? 0 : (active + 1) % count;
    case 'ArrowUp': return active <= 0 ? count - 1 : active - 1;
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'PageDown': return Math.min(count - 1, Math.max(0, active) + 5);
    case 'PageUp': return Math.max(0, active - 5);
    default: return null;
  }
}

/**
 * Where the option in hand is now, found by its key rather than its place:
 * the list grows as the account's designs and the team's arrive, and the
 * highlight must stay on what it was on. The first option when nothing is in
 * hand yet or the one in hand has gone; -1 for an empty list.
 */
export function activeIndex(keys: readonly string[], activeKey: string | null): number {
  if (keys.length === 0) return -1;
  const at = activeKey === null ? -1 : keys.indexOf(activeKey);
  return at === -1 ? 0 : at;
}
