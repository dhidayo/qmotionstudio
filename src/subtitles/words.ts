import type { SubtitleLine, SubtitleWord } from '@/document/types';
import { luminance } from '@/core/render/paint';

/**
 * Word timings on subtitle lines (D-243), for the "Word by word" and "Big
 * words" looks: which word is being said at a moment, and how the times are
 * kept sensible when the person edits a line.
 *
 * A line may carry each word's own start and end, from the transcription
 * service. A line without them (written before D-243, or by hand) still
 * works: its words are shared out over the line by length, so a long word
 * stays lit for longer than a short one.
 *
 * Pure: no DOM, so the preview, the export and the tests share it.
 */

/** The shortest time a word is lit for when times have to be made up. */
export const MIN_WORD_MS = 80;
/** At most this many words, and this many characters, in one group of Big words. */
export const BIG_WORDS = { maxWords: 3, maxChars: 16 } as const;
/** The highlight when the brand's accent does not read on the words' dark outline. */
export const DEFAULT_HIGHLIGHT = '#ffd43b';
/**
 * How much the accent must stand out from the black outline to be used: 7:1,
 * WCAG's enhanced level. A mid-tone accent passes 4.5:1 yet is hard to read
 * over a busy video, so only light, bright accents are used.
 */
export const HIGHLIGHT_MIN_CONTRAST = 7;

/** A line's words as they are drawn: the text split on spaces. */
export function tokensOf(text: string): string[] {
  return text.trim().split(/\s+/).filter((token) => token.length > 0);
}

/** `tokens` shared out over `[fromMs, toMs]` by length, in whole milliseconds. */
export function spreadWords(tokens: readonly string[], fromMs: number, toMs: number): SubtitleWord[] {
  if (tokens.length === 0) return [];
  const span = Math.max(0, toMs - fromMs);
  const total = tokens.reduce((sum, token) => sum + token.length + 1, 0);
  const words: SubtitleWord[] = [];
  let used = 0;
  tokens.forEach((token, index) => {
    const startMs = fromMs + Math.round((span * used) / total);
    used += token.length + 1;
    const endMs = index === tokens.length - 1 ? toMs : fromMs + Math.round((span * used) / total);
    words.push({ text: token, startMs, endMs: Math.max(startMs, endMs) });
  });
  return words;
}

/**
 * Times that are safe to draw with: whole, inside the line, in order, one per
 * word of `tokens`. Null when they cannot be made so.
 */
export function fitWords(words: readonly SubtitleWord[], tokens: readonly string[], line: Pick<SubtitleLine, 'startMs' | 'endMs'>): SubtitleWord[] | null {
  if (words.length !== tokens.length || words.length === 0) return null;
  const out: SubtitleWord[] = [];
  let floor = line.startMs;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const token = tokens[i];
    if (word === undefined || token === undefined || !Number.isFinite(word.startMs) || !Number.isFinite(word.endMs)) return null;
    const startMs = Math.min(line.endMs, Math.max(floor, Math.round(word.startMs)));
    const endMs = Math.min(line.endMs, Math.max(startMs, Math.round(word.endMs)));
    out.push({ text: token, startMs, endMs });
    floor = startMs;
  }
  return out;
}

/** Each word of a line with its time: its own when it has them, otherwise shared out over the line. */
export function timedWords(line: SubtitleLine): SubtitleWord[] {
  const tokens = tokensOf(line.text);
  const own = line.words === undefined ? null : fitWords(line.words, tokens, line);
  return own ?? spreadWords(tokens, line.startMs, line.endMs);
}

/**
 * The word being said at `timeMs`: the last one to have started. -1 before
 * the first, so nothing is lit until the speaking does start; a pause keeps
 * the last word lit rather than flicker off and on.
 */
export function wordIndexAt(words: readonly SubtitleWord[], timeMs: number): number {
  let index = -1;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === undefined || word.startMs > timeMs) break;
    index = i;
  }
  return index;
}

/**
 * A line's words in groups of one to three for Big words: a group ends at
 * three words, at a comma or a full stop, or before it would get too long
 * to read at that size. Each group is index ranges into the line's words.
 */
export function bigGroups(words: readonly SubtitleWord[]): { readonly from: number; readonly to: number }[] {
  const groups: { from: number; to: number }[] = [];
  let from = 0;
  let chars = 0;
  for (let i = 0; i < words.length; i++) {
    const text = words[i]?.text ?? '';
    const count = i - from;
    if (count > 0 && (count >= BIG_WORDS.maxWords || chars + 1 + text.length > BIG_WORDS.maxChars)) {
      groups.push({ from, to: i - 1 });
      from = i;
      chars = 0;
    }
    chars += (i === from ? 0 : 1) + text.length;
    if (/[,.!?;:…]["”’)]?$/.test(text)) {
      groups.push({ from, to: i });
      from = i + 1;
      chars = 0;
    }
  }
  if (from < words.length) groups.push({ from, to: words.length - 1 });
  return groups;
}

/** The group of Big words on screen at word `index`: the first group until a word is said. */
export function bigGroupAt(groups: readonly { readonly from: number; readonly to: number }[], index: number): { readonly from: number; readonly to: number } | null {
  if (groups.length === 0) return null;
  if (index < 0) return groups[0] ?? null;
  return groups.find((group) => index >= group.from && index <= group.to) ?? groups[groups.length - 1] ?? null;
}

/** Longest common run of equal words, as pairs of (new index, old index). */
function matching(oldTokens: readonly string[], newTokens: readonly string[]): Map<number, number> {
  const n = oldTokens.length;
  const m = newTokens.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const row = table[i] as number[];
      row[j] = oldTokens[i] === newTokens[j] ? (table[i + 1]?.[j + 1] ?? 0) + 1 : Math.max(table[i + 1]?.[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const pairs = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldTokens[i] === newTokens[j]) {
      pairs.set(j, i);
      i++;
      j++;
    } else if ((table[i + 1]?.[j] ?? 0) >= (table[i]?.[j + 1] ?? 0)) i++;
    else j++;
  }
  return pairs;
}

/**
 * Word times for a line whose words were edited. Words left as they were
 * keep their times; new or changed words share the time between the kept
 * words either side of them. When that time is too short for them, the kept
 * words next to it give theirs up too, until there is room or the whole line
 * is shared out again.
 */
export function retimeWords(old: readonly SubtitleWord[], text: string, line: Pick<SubtitleLine, 'startMs' | 'endMs'>): SubtitleWord[] {
  const tokens = tokensOf(text);
  if (tokens.length === 0) return [];
  const pairs = matching(old.map((word) => word.text), tokens);
  const kept: (SubtitleWord | null)[] = tokens.map((token, j) => {
    const from = pairs.get(j);
    const word = from === undefined ? undefined : old[from];
    return word === undefined ? null : { text: token, startMs: word.startMs, endMs: word.endMs };
  });

  for (let guard = 0; guard < tokens.length * 3 + 3; guard++) {
    const run = kept.findIndex((word) => word === null);
    if (run < 0) break;
    let end = run;
    while (end + 1 < kept.length && kept[end + 1] === null) end++;
    const left = run === 0 ? line.startMs : kept[run - 1]?.endMs ?? line.startMs;
    const right = end === kept.length - 1 ? line.endMs : kept[end + 1]?.startMs ?? line.endMs;
    const count = end - run + 1;
    // Words put in place of as many others, between the same kept words, take their times.
    const before = run === 0 ? -1 : pairs.get(run - 1);
    const after = end === kept.length - 1 ? old.length : pairs.get(end + 1);
    const sameNeighbours = (run === 0 || kept[run - 1] !== null) && (end === kept.length - 1 || kept[end + 1] !== null);
    if (sameNeighbours && before !== undefined && after !== undefined && after - before - 1 === count) {
      for (let k = 0; k < count; k++) {
        const was = old[before + 1 + k];
        if (was !== undefined) kept[run + k] = { text: tokens[run + k] ?? was.text, startMs: was.startMs, endMs: was.endMs };
      }
      if (kept.slice(run, end + 1).every((word) => word !== null)) continue;
    }
    if (right - left >= MIN_WORD_MS * count) {
      spreadWords(tokens.slice(run, end + 1), left, right).forEach((word, k) => { kept[run + k] = word; });
      continue;
    }
    // Not room enough: the neighbours give up their times and the stretch is shared out again.
    if (run === 0 && end === kept.length - 1) return spreadWords(tokens, line.startMs, line.endMs);
    if (run > 0) kept[run - 1] = null;
    if (end < kept.length - 1) kept[end + 1] = null;
  }
  const done = kept.filter((word): word is SubtitleWord => word !== null);
  return fitWords(done, tokens, line) ?? spreadWords(tokens, line.startMs, line.endMs);
}

/** Word times moved and stretched with their line when its start or end changes. */
export function scaleWords(words: readonly SubtitleWord[], from: Pick<SubtitleLine, 'startMs' | 'endMs'>, to: Pick<SubtitleLine, 'startMs' | 'endMs'>): SubtitleWord[] {
  const span = from.endMs - from.startMs;
  const ratio = span > 0 ? (to.endMs - to.startMs) / span : 0;
  const at = (ms: number): number => Math.round(to.startMs + (ms - from.startMs) * ratio);
  return words.map((word) => ({ text: word.text, startMs: at(word.startMs), endMs: at(word.endMs) }));
}

/** WCAG contrast of two colours, 1 to 21. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The colour a spoken word lights up in: the brand's accent when it reads at
 * 7:1 on the words' black outline (a light, bright colour) and is plainly not the white of the
 * other words; otherwise a strong yellow that does both.
 */
export function highlightColour(accent: string | undefined): string {
  const hex = typeof accent === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(accent.trim()) ? accent.trim().toLowerCase() : null;
  if (hex === null) return DEFAULT_HIGHLIGHT;
  return contrast(hex, '#000000') >= HIGHLIGHT_MIN_CONTRAST && contrast(hex, '#ffffff') >= 1.3 ? hex : DEFAULT_HIGHLIGHT;
}
