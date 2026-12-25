import type { AudioClip } from '@/document/types';
import { clipEndMs, dbToGain } from './envelope';

/**
 * Lowering the other sounds while a voice-over plays (D-240).
 *
 * A voice laid over music at the music's own level is hard to follow, so
 * while a voice-over take plays, everything else (the music, library sounds,
 * a video layer's own sound) is turned down by `DUCK_DB`, and back up when it
 * ends. The take's whole span counts, pauses included: the person chose where
 * to start and stop speaking, and music that bobs up and down in every pause
 * sounds like a fault.
 *
 * The music starts going down a little before the voice begins and comes back
 * a little after it ends, so the first word is never spoken over full music.
 * Two takes close together are treated as one span, rather than letting the
 * music rise for a moment between them.
 *
 * Pure: the preview and the export both build their gain automation from
 * these points (`scheduleClips`), so the export ducks exactly as the preview
 * did.
 */

/** How far the other sounds go down under a voice. About a quarter of the level. */
export const DUCK_DB = -12;
/** How long the other sounds take to go down, ending as the voice begins. */
export const DUCK_ATTACK_MS = 250;
/** How long they take to come back up once the voice ends. */
export const DUCK_RELEASE_MS = 500;

export type VoiceSpan = { readonly startMs: number; readonly endMs: number };

/** Whether a clip is a voice-over take (D-240). */
export function isVoiceClip(clip: AudioClip): boolean {
  return clip.voice === true;
}

/** Whether a voice-over lowers the other sounds: yes, unless it was turned off for that take. */
export function voiceDucks(clip: AudioClip): boolean {
  return clip.voice === true && clip.duck !== false;
}

/**
 * Where the other sounds are lowered, on the project clock: the spans of the
 * takes that duck, sorted and merged wherever the music would otherwise come
 * back up for less than its own attack and release.
 */
export function duckSpans(clips: readonly AudioClip[]): readonly VoiceSpan[] {
  const spans = clips
    .filter(voiceDucks)
    .map((clip) => ({ startMs: clip.startMs, endMs: clipEndMs(clip) }))
    .filter((span) => span.endMs > span.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  const merged: { startMs: number; endMs: number }[] = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.startMs - last.endMs <= DUCK_ATTACK_MS + DUCK_RELEASE_MS) {
      last.endMs = Math.max(last.endMs, span.endMs);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/** The ducking gain (1 is untouched) at a moment on the project clock. */
export function duckGainAt(spans: readonly VoiceSpan[], atMs: number): number {
  const low = dbToGain(DUCK_DB);
  let gain = 1;
  for (const span of spans) {
    const downFrom = span.startMs - DUCK_ATTACK_MS;
    const upBy = span.endMs + DUCK_RELEASE_MS;
    let here = 1;
    if (atMs >= span.startMs && atMs <= span.endMs) here = low;
    else if (atMs > downFrom && atMs < span.startMs) here = 1 - (1 - low) * ((atMs - downFrom) / DUCK_ATTACK_MS);
    else if (atMs > span.endMs && atMs < upBy) here = low + (1 - low) * ((atMs - span.endMs) / DUCK_RELEASE_MS);
    gain = Math.min(gain, here);
  }
  return gain;
}

export type DuckPoint = { readonly atMs: number; readonly gain: number };

/**
 * The automation for a ducking gain node from `fromMs` on, in project time:
 * the gain already in effect at `fromMs`, then a linear ramp to each corner.
 * Empty when nothing ducks from there on, so a project without a voice-over
 * builds the same graph it always did.
 */
export function duckPoints(spans: readonly VoiceSpan[], fromMs: number): readonly DuckPoint[] {
  const later = spans.filter((span) => span.endMs + DUCK_RELEASE_MS > fromMs);
  if (later.length === 0) return [];
  const low = dbToGain(DUCK_DB);
  const points: DuckPoint[] = [{ atMs: fromMs, gain: duckGainAt(spans, fromMs) }];
  const push = (atMs: number, gain: number): void => {
    if (atMs <= fromMs) return;
    points.push({ atMs, gain });
  };
  for (const span of later) {
    push(span.startMs - DUCK_ATTACK_MS, 1);
    push(span.startMs, low);
    push(span.endMs, low);
    push(span.endMs + DUCK_RELEASE_MS, 1);
  }
  return points;
}
