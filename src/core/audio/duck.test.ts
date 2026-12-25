import { describe, expect, it } from 'vitest';
import type { AudioClip } from '@/document/types';
import { dbToGain } from './envelope';
import { DUCK_ATTACK_MS, DUCK_DB, DUCK_RELEASE_MS, duckGainAt, duckPoints, duckSpans, isVoiceClip, voiceDucks } from './duck';
import { scheduleClips } from './graph';

/** Lowering the other sounds under a voice-over (D-240). */

function clip(patch: Partial<AudioClip> = {}): AudioClip {
  return { id: 'a', mediaId: 'm', startMs: 0, trimStartMs: 0, trimEndMs: 4_000, gainDb: 0, fadeInMs: 0, fadeOutMs: 0, ...patch };
}

const low = dbToGain(DUCK_DB);

describe('which clips duck', () => {
  it('is a voice-over, unless ducking was turned off for that take', () => {
    expect(isVoiceClip(clip())).toBe(false);
    expect(voiceDucks(clip())).toBe(false);
    expect(voiceDucks(clip({ voice: true }))).toBe(true);
    expect(voiceDucks(clip({ voice: true, duck: false }))).toBe(false);
    // `duck` alone means nothing on music.
    expect(voiceDucks(clip({ duck: true }))).toBe(false);
  });

  it('spans each take, sorted, and joins takes too close for the music to come back', () => {
    const spans = duckSpans([
      clip({ id: 'music', trimEndMs: 30_000 }),
      clip({ id: 'b', voice: true, startMs: 10_000, trimEndMs: 2_000 }),
      clip({ id: 'a', voice: true, startMs: 1_000, trimEndMs: 2_000 }),
      // Starts 500ms after the first ends: under attack + release, so one span.
      clip({ id: 'c', voice: true, startMs: 3_500, trimEndMs: 1_000 }),
      clip({ id: 'off', voice: true, duck: false, startMs: 20_000, trimEndMs: 2_000 }),
    ]);
    expect(spans).toEqual([{ startMs: 1_000, endMs: 4_500 }, { startMs: 10_000, endMs: 12_000 }]);
  });
});

describe('the ducking gain', () => {
  const spans = [{ startMs: 2_000, endMs: 5_000 }];

  it('goes down before the voice, stays down under it, and comes back after', () => {
    expect(duckGainAt(spans, 0)).toBe(1);
    expect(duckGainAt(spans, 2_000 - DUCK_ATTACK_MS)).toBe(1);
    expect(duckGainAt(spans, 2_000 - DUCK_ATTACK_MS / 2)).toBeCloseTo((1 + low) / 2, 6);
    expect(duckGainAt(spans, 2_000)).toBeCloseTo(low, 6);
    expect(duckGainAt(spans, 4_000)).toBeCloseTo(low, 6);
    expect(duckGainAt(spans, 5_000 + DUCK_RELEASE_MS / 2)).toBeCloseTo((1 + low) / 2, 6);
    expect(duckGainAt(spans, 5_000 + DUCK_RELEASE_MS)).toBe(1);
  });

  it('gives the automation from any point, starting at the level already in effect', () => {
    expect(duckPoints(spans, 0)).toEqual([
      { atMs: 0, gain: 1 },
      { atMs: 2_000 - DUCK_ATTACK_MS, gain: 1 },
      { atMs: 2_000, gain: low },
      { atMs: 5_000, gain: low },
      { atMs: 5_000 + DUCK_RELEASE_MS, gain: 1 },
    ]);
    // Played from the middle of the take: already down.
    const middle = duckPoints(spans, 3_000);
    expect(middle[0]).toEqual({ atMs: 3_000, gain: low });
    expect(middle.slice(1)).toEqual([{ atMs: 5_000, gain: low }, { atMs: 5_000 + DUCK_RELEASE_MS, gain: 1 }]);
    // Nothing left to duck: no automation at all.
    expect(duckPoints(spans, 6_000)).toEqual([]);
    expect(duckPoints([], 0)).toEqual([]);
  });
});

describe('in the graph the preview and export share', () => {
  type Ramp = { node: number; kind: 'set' | 'ramp'; value: number; at: number };

  function fakeContext(): { ctx: BaseAudioContext; ramps: Ramp[]; links: [number, string][]; gains: number } {
    const ramps: Ramp[] = [];
    const links: [number, string][] = [];
    let gains = 0;
    const ctx = {
      createGain: () => {
        const node = gains++;
        const param = {
          setValueAtTime: (value: number, at: number) => { ramps.push({ node, kind: 'set', value, at }); return param; },
          linearRampToValueAtTime: (value: number, at: number) => { ramps.push({ node, kind: 'ramp', value, at }); return param; },
        };
        return {
          id: node,
          gain: param,
          connect: (to: { id?: number }) => { links.push([node, to.id === undefined ? 'out' : `gain${String(to.id)}`]); },
          disconnect: () => undefined,
        };
      },
      createBufferSource: () => ({ buffer: null, connect: () => undefined, disconnect: () => undefined, start: () => undefined, stop: () => undefined }),
    } as unknown as BaseAudioContext;
    return { ctx, ramps, links, get gains() { return gains; } };
  }

  const buffer = { duration: 30 } as AudioBuffer;

  it('puts the music through a ducking gain and leaves the voice alone', () => {
    const { ctx, ramps, links } = fakeContext();
    const scheduled = scheduleClips(ctx, {} as AudioNode, [
      clip({ id: 'music', trimEndMs: 20_000 }),
      clip({ id: 'voice', voice: true, startMs: 2_000, trimEndMs: 3_000 }),
    ], () => buffer, { fromMs: 0, atContextTime: 10 });
    expect(scheduled.map((s) => [s.clip.id, s.duck !== null])).toEqual([['music', true], ['voice', false]]);
    // Music: envelope gain 0 → duck gain 1 → out. Voice: its gain 2 → out.
    expect(links).toEqual([[0, 'gain1'], [1, 'out'], [2, 'out']]);
    const duck = ramps.filter((r) => r.node === 1);
    expect(duck[0]).toEqual({ node: 1, kind: 'set', value: 1, at: 10 });
    expect(duck.map((r) => [r.at, r.value])).toEqual([
      [10, 1],
      [10 + (2_000 - DUCK_ATTACK_MS) / 1000, 1],
      [12, low],
      [15, low],
      [15 + DUCK_RELEASE_MS / 1000, 1],
    ]);
  });

  it('builds the graph it always did when nothing ducks', () => {
    const { ctx, links } = fakeContext();
    const scheduled = scheduleClips(ctx, {} as AudioNode, [
      clip({ id: 'music', trimEndMs: 20_000 }),
      clip({ id: 'voice', voice: true, duck: false, startMs: 2_000, trimEndMs: 3_000 }),
    ], () => buffer, { fromMs: 0, atContextTime: 0 });
    expect(scheduled.every((s) => s.duck === null)).toBe(true);
    expect(links).toEqual([[0, 'out'], [1, 'out']]);
  });
});
