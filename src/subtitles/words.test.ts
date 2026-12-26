import { describe, expect, it } from 'vitest';
import type { Project, SubtitleLine, SubtitleWord, Subtitles } from '@/document/types';
import { createProject } from '@/document/defaults';
import { migrate } from '@/document/migrate';
import { addSubtitleLines, setSubtitleText, setSubtitleTime, setSubtitlesStyle } from '@/document/actions/subtitles';
import { recorder, type Call } from '@/core/test/recorder';
import { TextMeasurer } from '@/core/text/measure';
import { drawSubtitles, spokenAt } from '@/core/render/subtitles';
import type { DrawContext } from '@/core/render/drawContext';
import { linesFromSegments, readSubtitles, toSrt } from './lines';
import {
  DEFAULT_HIGHLIGHT,
  MIN_WORD_MS,
  bigGroupAt,
  bigGroups,
  highlightColour,
  retimeWords,
  scaleWords,
  spreadWords,
  timedWords,
  tokensOf,
  wordIndexAt,
} from './words';

/*
 * Word-by-word subtitles (D-243): each word's time is kept from what the
 * service heard, read back safely, shared out when there is none, kept
 * sensible through edits, and drawn lit at exactly the moment it is said.
 */

const LINE: SubtitleLine = {
  id: 'a',
  startMs: 1_000,
  endMs: 2_000,
  text: 'Fresh bread every morning',
  words: [
    { text: 'Fresh', startMs: 1_000, endMs: 1_200 },
    { text: 'bread', startMs: 1_250, endMs: 1_450 },
    { text: 'every', startMs: 1_500, endMs: 1_700 },
    { text: 'morning', startMs: 1_720, endMs: 1_980 },
  ],
};

const apply = (project: Project, action: { apply: (p: Project, s: { sceneIndex: number }) => Project }): Project => action.apply(project, { sceneIndex: 0 });

function withLine(line: SubtitleLine, look: Subtitles['look'] = 'words'): Project {
  const project = apply(createProject({ mode: 'motionAd', aspect: '9:16' }), addSubtitleLines([line], 0, 10_000, 'en'));
  return apply(project, setSubtitlesStyle({ look }));
}

describe('word times (D-243)', () => {
  it('are kept from what the service heard, on the project clock', () => {
    const words = ['Order', 'yours', 'before', 'noon.'];
    const lines = linesFromSegments([{
      text: words.join(' '),
      startMs: 0,
      endMs: 2_000,
      words: words.map((text, i) => ({ text, startMs: i * 500, endMs: i * 500 + 400 })),
    }], { offsetMs: 3_000, rangeStartMs: 3_000, rangeEndMs: 9_000, maxChars: 42, newId: () => 'x' });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.words).toEqual([
      { text: 'Order', startMs: 3_000, endMs: 3_400 },
      { text: 'yours', startMs: 3_500, endMs: 3_900 },
      { text: 'before', startMs: 4_000, endMs: 4_400 },
      { text: 'noon.', startMs: 4_500, endMs: 4_900 },
    ]);
  });

  it('are shared out by length when the service gave none, and on lines from before D-243', () => {
    const lines = linesFromSegments([{ text: 'a bb ccc', startMs: 0, endMs: 900 }], { offsetMs: 0, rangeStartMs: 0, rangeEndMs: 9_000, maxChars: 42, newId: () => 'x' });
    const line = lines[0];
    if (line === undefined) throw new Error('no line');
    // Shared out by the cards' own reading, so kept.
    const { words: _given, ...plain } = line;
    const words = timedWords(plain);
    expect(words.map((word) => word.text)).toEqual(['a', 'bb', 'ccc']);
    expect(words[0]?.startMs).toBe(line.startMs);
    expect(words[2]?.endMs).toBe(line.endMs);
    // Longer words get longer.
    const spans = words.map((word) => word.endMs - word.startMs);
    expect(spans[2]).toBeGreaterThan(spans[1] ?? 0);
    expect(spans[1]).toBeGreaterThan(spans[0] ?? 0);
  });

  it('spread whole milliseconds, in order, ending exactly at the end', () => {
    const words = spreadWords(['one', 'two', 'three'], 0, 1_001);
    expect(words.every((word) => Number.isInteger(word.startMs) && Number.isInteger(word.endMs))).toBe(true);
    expect(words[0]?.startMs).toBe(0);
    expect(words[2]?.endMs).toBe(1_001);
    for (let i = 1; i < words.length; i++) expect(words[i]?.startMs).toBe(words[i - 1]?.endMs);
    expect(spreadWords([], 0, 100)).toEqual([]);
  });

  it('light the last word to have started, and nothing before the first', () => {
    const words = timedWords(LINE);
    expect(wordIndexAt(words, 999)).toBe(-1);
    expect(wordIndexAt(words, 1_000)).toBe(0);
    expect(wordIndexAt(words, 1_249)).toBe(0);
    expect(wordIndexAt(words, 1_250)).toBe(1);
    // A pause keeps the word lit rather than flicker.
    expect(wordIndexAt(words, 1_470)).toBe(1);
    expect(wordIndexAt(words, 1_999)).toBe(3);
  });

  it('are read back safely: kept when one per word, otherwise shared out', () => {
    const saved = (words: unknown): Project => ({
      ...createProject({ mode: 'motionAd', aspect: '9:16' }),
      subtitles: { lines: [{ id: 'a', startMs: 1_000, endMs: 2_000, text: 'Fresh bread', words }], shown: true, look: 'words', place: 'bottom', size: 'medium' } as unknown as Subtitles,
    });
    const good = readSubtitles(saved([{ text: 'Fresh', startMs: 1_000, endMs: 1_400 }, { text: 'bread', startMs: 1_500, endMs: 1_900 }]));
    expect(good?.look).toBe('words');
    expect(good?.lines[0]?.words).toHaveLength(2);
    // Out of the line, backwards or not numbers: clamped into it, or dropped.
    const clamped = readSubtitles(saved([{ text: 'Fresh', startMs: 500, endMs: 1_400 }, { text: 'bread', startMs: 1_200, endMs: 9_000 }]));
    expect(clamped?.lines[0]?.words).toEqual([{ text: 'Fresh', startMs: 1_000, endMs: 1_400 }, { text: 'bread', startMs: 1_200, endMs: 2_000 }]);
    for (const bad of [[{ text: 'Fresh', startMs: 1_000, endMs: 1_400 }], [{ text: 'Fresh', startMs: 'x', endMs: 1 }, {}], 'words', [null, null]]) {
      expect(readSubtitles(saved(bad))?.lines[0]?.words).toBeUndefined();
    }
    // A look from a newer or broken file falls back to the box.
    const odd = { ...saved(undefined), subtitles: { ...(saved(undefined).subtitles as Subtitles), look: 'sparkle' } } as unknown as Project;
    expect(readSubtitles(odd)?.look).toBe('box');
  });

  it('survive migrate(): a design from before D-243 opens unchanged and draws with shared-out times', () => {
    const old = withLine({ id: 'a', startMs: 1_000, endMs: 2_000, text: 'Fresh bread' }, 'box');
    const result = migrate(JSON.parse(JSON.stringify(old)) as unknown);
    if (!result.ok) throw new Error(result.reason);
    expect(result.project.subtitles).toEqual(old.subtitles);
    const line = readSubtitles(result.project)?.lines[0];
    expect(line?.words).toBeUndefined();
    expect(timedWords(line as SubtitleLine)).toHaveLength(2);
  });

  it('stay line by line in the .srt', () => {
    expect(toSrt([LINE])).toBe('1\n00:00:01,000 --> 00:00:02,000\nFresh bread every morning\n');
  });
});

describe('editing a line keeps its word times sensible (D-243)', () => {
  const span = { startMs: LINE.startMs, endMs: LINE.endMs };
  const old = LINE.words as readonly SubtitleWord[];

  it('keeps the times of words left alone, and a word put in place of another takes its time', () => {
    const fixed = retimeWords(old, 'Fresh bread every Friday', span);
    expect(fixed.slice(0, 3)).toEqual(old.slice(0, 3));
    expect(fixed[3]).toEqual({ text: 'Friday', startMs: 1_720, endMs: 1_980 });
    const middle = retimeWords(old, 'Fresh rolls every morning', span);
    expect(middle[1]).toEqual({ text: 'rolls', startMs: 1_250, endMs: 1_450 });
    // A word taken out leaves the others where they were.
    expect(retimeWords(old, 'Fresh bread morning', span)).toEqual([old[0], old[1], old[3]]);
  });

  it('shares the time around a new word between its neighbours when there is no gap', () => {
    const more = retimeWords(old, 'Fresh warm bread every morning', span);
    expect(more.map((word) => word.text)).toEqual(tokensOf('Fresh warm bread every morning'));
    for (let i = 1; i < more.length; i++) expect(more[i]?.startMs).toBeGreaterThanOrEqual(more[i - 1]?.startMs ?? 0);
    expect(more.every((word) => word.startMs >= span.startMs && word.endMs <= span.endMs)).toBe(true);
    // The words away from the change keep their times.
    expect(more[3]).toEqual(old[2]);
    expect(more[4]).toEqual(old[3]);
    expect((more[1]?.endMs ?? 0) - (more[1]?.startMs ?? 0)).toBeGreaterThanOrEqual(MIN_WORD_MS);
  });

  it('shares the whole line out again when everything changed', () => {
    const all = retimeWords(old, 'Something else entirely', span);
    expect(all).toEqual(spreadWords(['Something', 'else', 'entirely'], 1_000, 2_000));
    expect(retimeWords(old, '   ', span)).toEqual([]);
  });

  it('moves and stretches the words with their line', () => {
    const moved = scaleWords(old, span, { startMs: 3_000, endMs: 5_000 });
    expect(moved[0]).toEqual({ text: 'Fresh', startMs: 3_000, endMs: 3_400 });
    expect(moved[3]?.endMs).toBe(4_960);
  });

  it('through the document actions, undoably', () => {
    let project = withLine(LINE);
    project = apply(project, setSubtitleText('a', 'Fresh bread every Friday'));
    expect(readSubtitles(project)?.lines[0]?.words?.[3]).toEqual({ text: 'Friday', startMs: 1_720, endMs: 1_980 });
    project = apply(project, setSubtitleTime('a', 'end', 3_000));
    const words = readSubtitles(project)?.lines[0]?.words ?? [];
    expect(words[3]?.endMs).toBe(2_960);
    // A line without times keeps none: it goes on sharing them out.
    let plain = withLine({ id: 'a', startMs: 1_000, endMs: 2_000, text: 'Fresh bread' });
    plain = apply(plain, setSubtitleText('a', 'Fresh rolls'));
    expect(readSubtitles(plain)?.lines[0]?.words).toBeUndefined();
  });
});

describe('Big words (D-243)', () => {
  const said = (text: string): SubtitleWord[] => spreadWords(tokensOf(text), 0, 3_000);

  it('groups one to three words, ending at punctuation or before it gets long', () => {
    const groups = (text: string): string[] => {
      const words = said(text);
      return bigGroups(words).map((group) => words.slice(group.from, group.to + 1).map((word) => word.text).join(' '));
    };
    expect(groups('Fresh sourdough, baked every single morning.')).toEqual(['Fresh sourdough,', 'baked every', 'single morning.']);
    expect(groups('Unbelievably extraordinary bread')).toEqual(['Unbelievably', 'extraordinary', 'bread']);
    expect(groups('a b c d e f g')).toEqual(['a b c', 'd e f', 'g']);
  });

  it('shows the group being said, the first until the speaking starts', () => {
    const words = said('one two three four');
    const groups = bigGroups(words);
    expect(bigGroupAt(groups, -1)).toEqual({ from: 0, to: 2 });
    expect(bigGroupAt(groups, 3)).toEqual({ from: 3, to: 3 });
    expect(bigGroupAt([], 0)).toBeNull();
  });

  it('draws what spokenAt says, for both looks', () => {
    expect(spokenAt(LINE, 1_300, false)).toEqual({ words: ['Fresh', 'bread', 'every', 'morning'], lit: 1 });
    // "Fresh bread every" would be too long to read at that size.
    expect(spokenAt(LINE, 1_300, true)).toEqual({ words: ['Fresh', 'bread'], lit: 1 });
    expect(spokenAt(LINE, 1_800, true)).toEqual({ words: ['every', 'morning'], lit: 1 });
    expect(spokenAt(LINE, 900, true)).toEqual({ words: ['Fresh', 'bread'], lit: -1 });
  });
});

describe('the highlight colour (D-243)', () => {
  it('is the accent only when it has 7:1 on the black outline, otherwise a strong yellow', () => {
    expect(highlightColour('#22D3EE')).toBe('#22d3ee');
    expect(highlightColour('#a3e635')).toBe('#a3e635');
    // A mid purple has 4.5:1 on black but is hard to read over a photo: not used.
    expect(highlightColour('#7c5cff')).toBe(DEFAULT_HIGHLIGHT);
    expect(highlightColour('#e11d48')).toBe(DEFAULT_HIGHLIGHT);
    // Too dark on black, and too close to the white words.
    expect(highlightColour('#1a237e')).toBe(DEFAULT_HIGHLIGHT);
    expect(highlightColour('#fafafa')).toBe(DEFAULT_HIGHLIGHT);
    expect(highlightColour('not a colour')).toBe(DEFAULT_HIGHLIGHT);
    expect(highlightColour(undefined)).toBe(DEFAULT_HIGHLIGHT);
  });

  it('the default itself has 7:1 on black', () => {
    expect(highlightColour(DEFAULT_HIGHLIGHT)).toBe(DEFAULT_HIGHLIGHT);
  });
});

describe('drawing the moving looks (D-243)', () => {
  const DESIGN = { w: 1080, h: 1920 };

  /** The words written at a moment, and the fill each was written in. */
  function drawnAt(project: Project, timeMs: number, still = false): { text: string; fill: unknown }[] {
    const log: Call[] = [];
    const ctx = recorder(log, DESIGN);
    const dc: DrawContext = { ctx, palette: project.brand.palette, media: { getBitmap: () => null, getVideoFrame: () => null }, measurer: new TextMeasurer(ctx, new Map()), depth: 0 };
    drawSubtitles(dc, project, DESIGN, timeMs, still);
    const out: { text: string; fill: unknown }[] = [];
    let fill: unknown = null;
    for (const call of log) {
      if (call[0] === 'set' && call[1] === 'fillStyle') fill = call[2];
      if (call[0] === 'fillText') out.push({ text: String(call[1]), fill });
    }
    return out;
  }

  const accentProject = (look: Subtitles['look']): Project => {
    const project = withLine(LINE, look);
    return { ...project, brand: { ...project.brand, palette: { ...project.brand.palette, accent: '#22d3ee' } } };
  };

  it('lights the word being said in the accent, exactly from its first millisecond', () => {
    const project = accentProject('words');
    const lit = (ms: number): string[] => drawnAt(project, ms).filter((each) => each.fill === '#22d3ee').map((each) => each.text);
    expect(drawnAt(project, 1_100).map((each) => each.text)).toEqual(['Fresh', 'bread', 'every', 'morning']);
    expect(lit(1_249)).toEqual(['Fresh']);
    expect(lit(1_250)).toEqual(['bread']);
    expect(lit(1_999)).toEqual(['morning']);
    expect(drawnAt(project, 2_000)).toEqual([]);
  });

  it('draws Big words a few at a time, in capitals, and the whole line when held still', () => {
    const project = accentProject('big');
    expect(drawnAt(project, 1_300).map((each) => each.text)).toEqual(['FRESH', 'BREAD']);
    expect(drawnAt(project, 1_800).filter((each) => each.fill === '#22d3ee').map((each) => each.text)).toEqual(['MORNING']);
    expect(drawnAt(project, 1_300, true).map((each) => each.text)).toEqual(['Fresh', 'bread', 'every', 'morning']);
  });

  it('leaves Box and Outline as they were: the line in one piece', () => {
    expect(drawnAt(accentProject('box'), 1_300).map((each) => each.text)).toEqual(['Fresh bread every morning']);
  });
});
