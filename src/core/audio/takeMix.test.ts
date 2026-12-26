import { describe, expect, it } from 'vitest';
import type { AudioClip } from '@/document/types';
import { duckGainAt, duckSpans, DUCK_DB } from './duck';
import { dbToGain } from './envelope';
import { heardDuringTake, TAKE_STANDIN_MEDIA } from './takeMix';

const clip = (over: Partial<AudioClip>): AudioClip => ({
  id: 'music', mediaId: 'lib:music', startMs: 0, trimStartMs: 0, trimEndMs: 20_000, gainDb: 0, fadeInMs: 0, fadeOutMs: 0, ...over,
});

describe('what is heard during a take (D-244)', () => {
  const music = clip({});
  const oldTake = clip({ id: 'take', mediaId: 'upload:a:v1', startMs: 4_000, trimEndMs: 3_000, voice: true, duck: false });

  it('is silent without headphones', () => {
    expect(heardDuringTake([music], { startMs: 2_000, videoMs: 17_000, replaceId: null }, false)).toEqual([]);
  });

  it('with headphones plays the design, lowered from where the take starts', () => {
    const heard = heardDuringTake([music], { startMs: 2_000, videoMs: 17_000, replaceId: null }, true);
    expect(heard[0]).toBe(music);
    const standIn = heard[1];
    expect(standIn).toMatchObject({ mediaId: TAKE_STANDIN_MEDIA, startMs: 2_000, trimEndMs: 15_000, voice: true });
    const spans = duckSpans(heard);
    expect(duckGainAt(spans, 1_000)).toBe(1);
    expect(duckGainAt(spans, 5_000)).toBeCloseTo(dbToGain(DUCK_DB));
  });

  it('leaves out the take being recorded again, and keeps its music setting', () => {
    const heard = heardDuringTake([music, oldTake], { startMs: 4_000, videoMs: 17_000, replaceId: 'take' }, true);
    expect(heard.map((c) => c.id)).toEqual(['music', 'take-in-progress']);
    expect(heard[1]?.duck).toBe(false);
    expect(duckSpans(heard)).toEqual([]);
  });
});
