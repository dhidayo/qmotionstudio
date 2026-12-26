import type { Aspect } from '@/core/types';
import type { Project, SubtitleLine, SubtitleLook, SubtitlePlace, SubtitleSize, SubtitleWord, Subtitles } from '@/document/types';
import { fitWords, tokensOf } from './words';

/**
 * Subtitles (D-239): turning what the transcription service heard into cards
 * that read well on a phone, and reading them back safely.
 *
 * The service answers with segments (a sentence or so, with times) and,
 * usually, each word's own times. A segment can run for ten seconds and two
 * lines of a phone screen, which nobody can read at once, so the words are
 * regrouped here into short cards: at most `maxChars` characters, at most
 * five seconds, a new card after a full stop or a pause. When the service
 * gives no word times, they are shared out over the segment by length.
 *
 * Pure: no DOM and no audio, so it is tested in Node and shared with nothing
 * else's state.
 */

/** A segment of speech as the service heard it, in ms from the start of the audio sent. */
export type HeardWord = { readonly text: string; readonly startMs: number; readonly endMs: number };
export type HeardSegment = {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly words?: readonly HeardWord[];
};

export const SUBTITLE_LIMITS = {
  /** The longest a card stays up. */
  maxMs: 5_000,
  /** The shortest, so a single word can still be read. */
  minMs: 700,
  /** A silence this long starts a new card. */
  pauseMs: 700,
  /** At most this many lines, and this much text, in one design. */
  maxLines: 2_000,
  maxText: 200,
} as const;

/** Characters on one card: fewer on a tall frame, where a line of text is shorter. */
export function maxCharsFor(aspect: Aspect): number {
  return aspect === '16:9' ? 70 : 42;
}

export const DEFAULT_SUBTITLES: Omit<Subtitles, 'lines'> = { shown: true, look: 'box', place: 'bottom', size: 'medium' };

const LOOKS: readonly SubtitleLook[] = ['box', 'outline', 'words', 'big'];
const PLACES: readonly SubtitlePlace[] = ['bottom', 'top'];
const SIZES: readonly SubtitleSize[] = ['small', 'medium', 'large'];

/** Words with the service's spacing removed; empty words dropped. */
function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Each segment's words with times: the service's own when it gave them, otherwise shared out by length. */
export function wordsOf(segment: HeardSegment): HeardWord[] {
  const given = (segment.words ?? [])
    .map((word) => ({ text: clean(word.text), startMs: word.startMs, endMs: word.endMs }))
    .filter((word) => word.text.length > 0 && Number.isFinite(word.startMs) && Number.isFinite(word.endMs));
  if (given.length > 0) return given.map((word) => ({ ...word, endMs: Math.max(word.startMs, word.endMs) }));

  const parts = clean(segment.text).split(' ').filter((part) => part.length > 0);
  if (parts.length === 0) return [];
  const span = Math.max(0, segment.endMs - segment.startMs);
  const total = parts.reduce((sum, part) => sum + part.length + 1, 0);
  const words: HeardWord[] = [];
  let at = segment.startMs;
  for (const part of parts) {
    const length = (span * (part.length + 1)) / total;
    words.push({ text: part, startMs: at, endMs: at + length });
    at += length;
  }
  return words;
}

const ENDS_SENTENCE = /[.!?…]["”’)]?$/;

/**
 * The cards for what was heard, on the project clock: `offsetMs` is where the
 * audio sent starts in the design, and every card is kept inside
 * `[rangeStartMs, rangeEndMs)`, the stretch the audio came from.
 */
export function linesFromSegments(
  segments: readonly HeardSegment[],
  options: { readonly offsetMs: number; readonly rangeStartMs: number; readonly rangeEndMs: number; readonly maxChars: number; readonly newId: () => string },
): SubtitleLine[] {
  // `heard`: the service gave this word's own time, rather than it being shared out here.
  const words = segments
    .flatMap((segment) => {
      const heard = (segment.words ?? []).some((word) => clean(word.text).length > 0 && Number.isFinite(word.startMs) && Number.isFinite(word.endMs));
      return wordsOf(segment).map((word) => ({ ...word, heard }));
    })
    .map((word) => ({ ...word, startMs: word.startMs + options.offsetMs, endMs: word.endMs + options.offsetMs }))
    .sort((a, b) => a.startMs - b.startMs);

  type Card = { words: (HeardWord & { readonly heard: boolean })[]; text: string };
  const cards: Card[] = [];
  let card: Card | null = null;
  for (const word of words) {
    if (card !== null) {
      const first = card.words[0];
      const last = card.words[card.words.length - 1];
      const longer = `${card.text} ${word.text}`;
      const tooLong = longer.length > options.maxChars;
      const tooSlow = first !== undefined && word.endMs - first.startMs > SUBTITLE_LIMITS.maxMs;
      const paused = last !== undefined && word.startMs - last.endMs >= SUBTITLE_LIMITS.pauseMs;
      const sentence = last !== undefined && ENDS_SENTENCE.test(last.text) && card.words.length >= 3;
      if (tooLong || tooSlow || paused || sentence) {
        cards.push(card);
        card = null;
      }
    }
    if (card === null) card = { words: [word], text: word.text.slice(0, SUBTITLE_LIMITS.maxText) };
    else {
      card.words.push(word);
      card.text = `${card.text} ${word.text}`;
    }
  }
  if (card !== null) cards.push(card);

  const lines: SubtitleLine[] = [];
  cards.forEach((each, index) => {
    const first = each.words[0];
    const last = each.words[each.words.length - 1];
    if (first === undefined || last === undefined) return;
    const next = cards[index + 1]?.words[0];
    const start = Math.max(options.rangeStartMs, Math.round(first.startMs));
    // Held for the shortest readable time, but never over the next card or past the stretch.
    const wanted = Math.max(Math.round(last.endMs), start + SUBTITLE_LIMITS.minMs);
    const end = Math.min(wanted, next === undefined ? options.rangeEndMs : Math.max(start + 1, Math.round(next.startMs)), options.rangeEndMs);
    if (end <= start) return;
    const text = each.text.slice(0, SUBTITLE_LIMITS.maxText);
    // Each word's own time, kept for the Word by word looks (D-243): only when every word on the card has one.
    const tokens = tokensOf(text);
    const words = each.words.every((word) => word.heard) ? fitWords(each.words.slice(0, tokens.length), tokens, { startMs: start, endMs: end }) : null;
    lines.push({ id: options.newId(), startMs: start, endMs: end, text, ...(words === null ? {} : { words }) });
  });
  return lines;
}

/** Puts new lines in place of the old ones that overlap their stretch, keeping the rest, in time order. */
export function replaceInRange(existing: readonly SubtitleLine[], fresh: readonly SubtitleLine[], rangeStartMs: number, rangeEndMs: number): SubtitleLine[] {
  const kept = existing.filter((line) => line.endMs <= rangeStartMs || line.startMs >= rangeEndMs);
  return [...kept, ...fresh].sort((a, b) => a.startMs - b.startMs).slice(0, SUBTITLE_LIMITS.maxLines);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A saved line's word times (D-243), or null to share its words out instead:
 * dropped whole when they are not one plain time per word of the line, as
 * after an edit made somewhere that did not keep them.
 */
function readWords(raw: unknown, text: string, line: Pick<SubtitleLine, 'startMs' | 'endMs'>): SubtitleWord[] | null {
  if (!Array.isArray(raw)) return null;
  const tokens = tokensOf(text);
  if (raw.length !== tokens.length) return null;
  const words: SubtitleWord[] = [];
  for (const item of raw as unknown[]) {
    if (!isRecord(item)) return null;
    const { text: said, startMs, endMs } = item;
    if (typeof said !== 'string' || typeof startMs !== 'number' || typeof endMs !== 'number') return null;
    words.push({ text: said, startMs, endMs });
  }
  return fitWords(words, tokens, line);
}

/**
 * A design's subtitles as the renderer and the editor may trust them, or
 * null when it has none. A design can come from a file or another device, so
 * nothing is taken on faith: lines without words or time are dropped, text
 * is cut to its limit, and anything unknown falls back to the defaults.
 */
export function readSubtitles(project: Pick<Project, 'subtitles' | 'mode'>): Subtitles | null {
  if (project.mode !== 'motionAd') return null;
  const raw: unknown = project.subtitles;
  if (!isRecord(raw) || !Array.isArray(raw['lines'])) return null;
  const lines: SubtitleLine[] = [];
  for (const item of raw['lines'] as unknown[]) {
    if (!isRecord(item)) continue;
    const { id, startMs, endMs, text } = item;
    if (typeof id !== 'string' || typeof text !== 'string' || typeof startMs !== 'number' || typeof endMs !== 'number') continue;
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || startMs < 0) continue;
    const words = text.slice(0, SUBTITLE_LIMITS.maxText);
    if (words.trim().length === 0) continue;
    const timed = readWords(item['words'], words, { startMs, endMs });
    lines.push({ id, startMs, endMs, text: words, ...(timed === null ? {} : { words: timed }) });
    if (lines.length >= SUBTITLE_LIMITS.maxLines) break;
  }
  if (lines.length === 0) return null;
  lines.sort((a, b) => a.startMs - b.startMs);
  const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : fallback;
  const language = typeof raw['language'] === 'string' && /^[a-z]{2,3}$/.test(raw['language']) ? raw['language'] : undefined;
  return {
    lines,
    shown: raw['shown'] !== false,
    look: pick(raw['look'], LOOKS, DEFAULT_SUBTITLES.look),
    place: pick(raw['place'], PLACES, DEFAULT_SUBTITLES.place),
    size: pick(raw['size'], SIZES, DEFAULT_SUBTITLES.size),
    ...(language === undefined ? {} : { language }),
  };
}

/** The card on screen at `timeMs`, or null. Lines are in time order; the first that covers the moment wins. */
export function subtitleAt(subtitles: Subtitles, timeMs: number): SubtitleLine | null {
  for (const line of subtitles.lines) {
    if (line.startMs > timeMs) return null;
    if (timeMs < line.endMs) return line;
  }
  return null;
}

/** "00:01:02,345", SubRip's way of writing a time. */
function srtTime(ms: number): string {
  const whole = Math.max(0, Math.round(ms));
  const hours = Math.floor(whole / 3_600_000);
  const minutes = Math.floor((whole % 3_600_000) / 60_000);
  const seconds = Math.floor((whole % 60_000) / 1000);
  const rest = whole % 1000;
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(hours)}:${two(minutes)}:${two(seconds)},${String(rest).padStart(3, '0')}`;
}

/** The lines as a SubRip (.srt) file, the subtitle format every platform takes. */
export function toSrt(lines: readonly SubtitleLine[]): string {
  return lines
    .map((line, index) => `${String(index + 1)}\n${srtTime(line.startMs)} --> ${srtTime(line.endMs)}\n${line.text.replace(/\r?\n/g, ' ').trim()}\n`)
    .join('\n');
}

/** "0:03.2": a time on a subtitle card, to a tenth of a second. */
export function cardTime(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = (tenths % 600) / 10;
  return `${String(minutes)}:${seconds.toFixed(1).padStart(4, '0')}`;
}

/** A time as typed on a card ("1:03.2", "63.2" or "63"), in ms, or null when it is not one. */
export function parseCardTime(text: string): number | null {
  const typed = text.trim().replace(',', '.');
  const match = /^(?:(\d{1,3}):)?(\d{1,4}(?:\.\d{0,3})?)$/.exec(typed);
  if (match === null) return null;
  const minutes = match[1] === undefined ? 0 : Number(match[1]);
  const seconds = Number(match[2]);
  if (match[1] !== undefined && seconds >= 60) return null;
  const ms = Math.round((minutes * 60 + seconds) * 1000);
  return Number.isFinite(ms) ? ms : null;
}
