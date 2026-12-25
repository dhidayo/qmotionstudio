import { describe, expect, it } from 'vitest';
import type { AudioClip, Overlay, Project } from '@/document/types';
import { createProject } from '@/document/defaults';
import { SCHEMA_VERSION } from '@/document/types';
import * as actions from '@/document/actions';
import {
  addSubtitleLines,
  deleteSubtitleLine,
  removeSubtitles,
  setSubtitleText,
  setSubtitleTime,
  setSubtitlesShown,
  setSubtitlesStyle,
} from '@/document/actions/subtitles';
import { migrate } from '@/document/migrate';
import { cardTime, linesFromSegments, parseCardTime, readSubtitles, replaceInRange, subtitleAt, toSrt, wordsOf } from './lines';
import { SPEECH_PART_MS, encodeWav, hasSound, readWavInfo, speechParts } from './wav';
import { sourceCost, speechSources } from './sources';
import { fetchSubtitlesStatus, transcribePart } from './api';

/*
 * Subtitles (D-239), the studio's side: what the service heard becomes short
 * timed cards; the cards are read back safely from a saved design; every
 * change is an undoable action; the sound sent is plain 16 kHz WAV in parts;
 * the sources are the design's own sounds, never library music; and the API
 * client trusts nothing it is sent. The service is always a fake.
 */

let ids = 0;
const newId = (): string => `sub_${String(++ids)}`;

function video(): Project {
  const project = createProject({ mode: 'motionAd', aspect: '9:16' });
  const overlay: Overlay = actions.makeOverlay({ kind: 'customMedia', mediaId: 'clip', muted: true, volumeDb: -20 }, { startMs: 2_000, endMs: 9_500, track: 0 });
  return { ...project, overlays: [overlay] };
}

const withLines = (project: Project): Project => addSubtitleLines([
  { id: 'a', startMs: 2_000, endMs: 3_500, text: 'Fresh bread' },
  { id: 'b', startMs: 3_600, endMs: 5_000, text: 'every Friday morning.' },
], 2_000, 9_500, 'en').apply(project, { sceneIndex: 0 });

const apply = (project: Project, action: { apply: (p: Project, s: { sceneIndex: number }) => Project }): Project => action.apply(project, { sceneIndex: 0 });

describe('cards from what was heard (D-239)', () => {
  it('breaks a long segment into short cards at a full stop, a pause or the length', () => {
    const words = 'This is our new sourdough. It is baked fresh every Friday morning and sold out by noon most weeks'.split(' ');
    const lines = linesFromSegments([{
      text: words.join(' '),
      startMs: 0,
      endMs: 9_000,
      words: words.map((text, i) => ({ text, startMs: i * 450 + (i >= 5 ? 900 : 0), endMs: i * 450 + 400 + (i >= 5 ? 900 : 0) })),
    }], { offsetMs: 1_000, rangeStartMs: 1_000, rangeEndMs: 20_000, maxChars: 42, newId });
    expect(lines[0]?.text).toBe('This is our new sourdough.');
    expect(lines.every((line) => line.text.length <= 42)).toBe(true);
    expect(lines.map((line) => line.text).join(' ')).toBe(words.join(' '));
    // On the project clock, in order, never overlapping.
    expect(lines[0]?.startMs).toBe(1_000);
    for (let i = 1; i < lines.length; i++) expect(lines[i]?.startMs).toBeGreaterThanOrEqual(lines[i - 1]?.endMs ?? 0);
  });

  it('shares a segment’s time out by length when there are no word times, and keeps every card inside the stretch', () => {
    expect(wordsOf({ text: ' Hi  there ', startMs: 0, endMs: 900 }).map((w) => w.text)).toEqual(['Hi', 'there']);
    const lines = linesFromSegments([{ text: 'Hello there', startMs: 0, endMs: 300 }], { offsetMs: 5_000, rangeStartMs: 5_000, rangeEndMs: 5_500, maxChars: 42, newId });
    // Held for the shortest readable time, but not past the stretch.
    expect(lines).toEqual([{ id: expect.any(String) as string, startMs: 5_000, endMs: 5_500, text: 'Hello there' }]);
  });

  it('replaces only the lines over the stretch written again', () => {
    const kept = { id: 'k', startMs: 0, endMs: 1_000, text: 'Before' };
    const old = { id: 'o', startMs: 2_000, endMs: 3_000, text: 'Old' };
    const fresh = { id: 'n', startMs: 2_100, endMs: 2_900, text: 'New' };
    expect(replaceInRange([old, kept], [fresh], 1_500, 4_000)).toEqual([kept, fresh]);
  });
});

describe('subtitles in the design (D-239)', () => {
  it('are added, edited, timed, styled, hidden, deleted and removed as undoable steps', () => {
    let project = withLines(video());
    expect(readSubtitles(project)).toMatchObject({ shown: true, look: 'box', place: 'bottom', size: 'medium', language: 'en' });
    project = apply(project, setSubtitleText('a', 'Fresh\nsourdough'));
    expect(readSubtitles(project)?.lines[0]?.text).toBe('Fresh sourdough');
    project = apply(project, setSubtitleTime('b', 'start', 1_000));
    // Kept in time order.
    expect(readSubtitles(project)?.lines.map((l) => l.id)).toEqual(['b', 'a']);
    // An end before the start keeps the line a fifth of a second long.
    project = apply(project, setSubtitleTime('a', 'end', 0));
    expect(readSubtitles(project)?.lines.find((l) => l.id === 'a')).toMatchObject({ startMs: 2_000, endMs: 2_200 });
    project = apply(project, setSubtitlesStyle({ look: 'outline', place: 'top', size: 'large' }));
    project = apply(project, setSubtitlesShown(false));
    expect(readSubtitles(project)).toMatchObject({ look: 'outline', place: 'top', size: 'large', shown: false });
    project = apply(project, deleteSubtitleLine('b'));
    expect(readSubtitles(project)?.lines.map((l) => l.id)).toEqual(['a']);
    project = apply(project, removeSubtitles());
    expect(project.subtitles).toBeUndefined();
  });

  it('change nothing, and add no step, when nothing changes', () => {
    const project = withLines(video());
    expect(apply(project, setSubtitlesShown(true))).toBe(project);
    expect(apply(project, setSubtitleText('missing', 'x'))).toBe(project);
    const plain = video();
    expect(apply(plain, setSubtitlesShown(false))).toBe(plain);
    expect(apply(plain, removeSubtitles())).toBe(plain);
    // An image design has no subtitles.
    const image = createProject({ mode: 'showcase' });
    expect(apply(image, addSubtitleLines([{ id: 'x', startMs: 0, endMs: 900, text: 'Hi' }], 0, 1_000, null))).toBe(image);
  });

  it('survive saving and opening, and anything malformed is dropped on reading', () => {
    const project = withLines(video());
    const opened = migrate(JSON.parse(JSON.stringify({ ...project, schemaVersion: SCHEMA_VERSION })) as unknown);
    if (!opened.ok) throw new Error(opened.reason);
    expect(readSubtitles(opened.project)?.lines).toHaveLength(2);
    const odd = {
      ...project,
      subtitles: {
        lines: [{ id: 'x', startMs: 'soon', endMs: 1, text: 'no' }, { id: 'y', startMs: 5, endMs: 1, text: 'backwards' }, { id: 'z', startMs: 0, endMs: 900, text: 'x'.repeat(500) }, null],
        shown: 'yes', look: 'neon', place: 'middle', size: 'huge', language: 'ENGLISH<script>',
      },
    } as unknown as Project;
    expect(readSubtitles(odd)).toEqual({ lines: [{ id: 'z', startMs: 0, endMs: 900, text: 'x'.repeat(200) }], shown: true, look: 'box', place: 'bottom', size: 'medium' });
    expect(readSubtitles({ ...odd, subtitles: { lines: [] } } as unknown as Project)).toBeNull();
  });

  it('show the line at each moment, and write a SubRip file', () => {
    const subtitles = readSubtitles(withLines(video()));
    if (subtitles === null) throw new Error('expected subtitles');
    expect(subtitleAt(subtitles, 1_999)).toBeNull();
    expect(subtitleAt(subtitles, 2_000)?.id).toBe('a');
    expect(subtitleAt(subtitles, 3_550)).toBeNull();
    expect(subtitleAt(subtitles, 4_999)?.id).toBe('b');
    expect(toSrt(subtitles.lines)).toBe('1\n00:00:02,000 --> 00:00:03,500\nFresh bread\n\n2\n00:00:03,600 --> 00:00:05,000\nevery Friday morning.\n');
  });

  it('reads and writes the times on a card', () => {
    expect(cardTime(63_240)).toBe('1:03.2');
    expect(cardTime(0)).toBe('0:00.0');
    expect(parseCardTime('1:03.2')).toBe(63_200);
    expect(parseCardTime('63,25')).toBe(63_250);
    expect(parseCardTime(' 4 ')).toBe(4_000);
    expect(parseCardTime('1:75')).toBeNull();
    expect(parseCardTime('soon')).toBeNull();
  });
});

describe('the sound sent (D-239)', () => {
  it('is 16-bit mono WAV at 16 kHz, read back the same', () => {
    const wav = encodeWav(new Float32Array(16_000).fill(0.25));
    expect(wav.byteLength).toBe(44 + 32_000);
    expect(readWavInfo(wav)).toEqual({ sampleRate: 16_000, channels: 1, bits: 16, durationMs: 1_000 });
    expect(readWavInfo(new TextEncoder().encode('RIFF....WAVEjunk'))).toBeNull();
    expect(readWavInfo(wav.subarray(0, 60))).toBeNull();
  });

  it('goes in parts of at most two minutes, silent parts not worth sending', () => {
    const fiveMinutes = new Float32Array(5 * 60 * 16_000);
    const parts = speechParts(fiveMinutes);
    expect(parts.map((p) => p.offsetMs)).toEqual([0, 120_000, 240_000]);
    expect(parts.map((p) => p.samples.length / 16)).toEqual([120_000, 120_000, 60_000]);
    expect(hasSound(fiveMinutes)).toBe(false);
    expect(hasSound(new Float32Array(100).fill(0.1))).toBe(true);
  });

  it('costs a credit a started minute', () => {
    expect(sourceCost(30_000, 1, SPEECH_PART_MS)).toBe(1);
    expect(sourceCost(150_000, 1, SPEECH_PART_MS)).toBe(3);
    expect(sourceCost(600_000, 1, SPEECH_PART_MS)).toBe(10);
  });
});

describe('what can be written out (D-239)', () => {
  const lookups = {
    soundOf: (id: string) => (id === 'clip' ? { lengthMs: 3_000 } : null),
    isLibrary: (id: string) => id.startsWith('sound:'),
    nameOf: (id: string) => (id === 'clip' ? 'Interview.mp4' : id === 'voice' ? 'My voice.m4a' : null),
  };

  it('is each video’s sound, muted or not, at full level, and the person’s own sound files, never library music', () => {
    const base = video();
    const clip = (id: string, mediaId: string): AudioClip => ({
      id, mediaId, startMs: 0, trimStartMs: 0, trimEndMs: 4_000, gainDb: -12, fadeInMs: 500, fadeOutMs: 500, loop: false,
    });
    const project = { ...base, audio: [clip('music', 'sound:upbeat'), clip('vo', 'voice')] };
    const sources = speechSources(project, lookups);
    expect(sources.map((s) => [s.id, s.name, s.startMs, s.endMs])).toEqual([
      ['sound:vo', 'My voice.m4a', 0, 4_000],
      ['video:' + (base.overlays[0]?.id ?? ''), 'Interview.mp4', 2_000, 9_500],
    ]);
    expect(sources[1]?.clip).toMatchObject({ gainDb: 0, startMs: 2_000 });
    expect(sources[0]?.clip).toMatchObject({ gainDb: 0, fadeInMs: 0 });
    expect(speechSources(createProject({ mode: 'showcase' }), lookups)).toEqual([]);
  });
});

describe('the subtitles API client (D-239)', () => {
  const credits = { used: 3, allowance: 75, remaining: 72, resetsAt: 1, costs: { design: 10, caption: 1 } };
  const answer = (body: unknown, status = 200): typeof fetch => () => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it('reads the status, and treats anything unexpected as off', async () => {
    expect(await fetchSubtitlesStatus(answer({ enabled: true, signedIn: true, perMinute: 1, credits }))).toEqual({ enabled: true, signedIn: true, perMinute: 1, credits });
    expect(await fetchSubtitlesStatus(answer({ enabled: true, signedIn: true }))).toEqual({ enabled: false });
    expect(await fetchSubtitlesStatus(() => Promise.reject(new Error('offline')))).toEqual({ enabled: false });
    expect(await fetchSubtitlesStatus(() => Promise.resolve(new Response('<html>', { headers: { 'Content-Type': 'text/html' } })))).toEqual({ enabled: false });
  });

  it('sends the sound as WAV with the language, and keeps only well-formed segments', async () => {
    let sent: { url: string; init: RequestInit | undefined } | null = null;
    const fake: typeof fetch = (url, init) => {
      sent = { url: typeof url === 'string' ? url : url instanceof URL ? url.href : url.url, init };
      return answer({ language: 'yo', credits, segments: [{ text: 'Ẹ káàárọ̀', startMs: 0, endMs: 900, words: [{ text: 'Ẹ', startMs: 0, endMs: 100 }, { text: 5 }] }, { text: 'bad' }] })(url, init);
    };
    const result = await transcribePart(encodeWav(new Float32Array(8_000)), 'yo', fake);
    expect(sent).toMatchObject({ url: '/api/ai/subtitles?language=yo', init: { method: 'POST', headers: { 'Content-Type': 'audio/wav' } } });
    expect(result).toEqual({ ok: true, language: 'yo', credits, segments: [{ text: 'Ẹ káàárọ̀', startMs: 0, endMs: 900, words: [{ text: 'Ẹ', startMs: 0, endMs: 100 }] }] });
  });

  it('passes on the service’s refusal, with the credits it reports', async () => {
    const result = await transcribePart(encodeWav(new Float32Array(8_000)), 'auto', answer({ code: 'SUBTITLES_FAILED', message: 'No luck.', credits }, 502));
    expect(result).toEqual({ ok: false, code: 'SUBTITLES_FAILED', message: 'No luck.', credits });
  });
});
