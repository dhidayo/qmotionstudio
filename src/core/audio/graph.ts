import type { AudioClip } from '@/document/types';
import { clipDurationMs, clipEndMs, envelopeFrom, isLooping, sourceMsAt } from './envelope';
import { duckPoints, duckSpans, isVoiceClip } from './duck';

/**
 * Builds the Web Audio graph for a set of clips (§10).
 *
 * The audio counterpart of §3A's one render function, and for the same reason.
 * Preview schedules into a live `AudioContext`; export renders the identical
 * graph through an `OfflineAudioContext`. Both call this. The moment they
 * stop, an exported mix stops matching what the editor played — which is the
 * audio version of the exact failure decision A exists to prevent (D-052).
 *
 * `BaseAudioContext` is the shared supertype of both, so nothing here needs to
 * know which one it got.
 */

export type AudioBufferLookup = (mediaId: string) => AudioBuffer | null;

export type ScheduleOptions = {
  /** Project time the playhead is at when scheduling begins. */
  readonly fromMs: number;
  /** The context's own clock reading that corresponds to `fromMs`. */
  readonly atContextTime: number;
};

export type ScheduledClip = {
  readonly clip: AudioClip;
  readonly source: AudioBufferSourceNode;
  readonly gain: GainNode;
  /** Lowers this clip under a voice-over (D-240); null when nothing ducks it. */
  readonly duck: GainNode | null;
};

export function scheduleClips(
  ctx: BaseAudioContext,
  destination: AudioNode,
  clips: readonly AudioClip[],
  lookup: AudioBufferLookup,
  options: ScheduleOptions,
): ScheduledClip[] {
  const { fromMs, atContextTime } = options;
  const scheduled: ScheduledClip[] = [];
  /*
   * Where a voice-over lowers everything else (D-240), worked out once for
   * all the clips. Its own automation on a gain node of its own, after the
   * clip's envelope, so a fade and a duck simply multiply.
   */
  const ducking = duckPoints(duckSpans(clips), fromMs);

  for (const clip of clips) {
    const buffer = lookup(clip.mediaId);
    if (!buffer) continue;

    const duration = clipDurationMs(clip);
    if (duration <= 0) continue;

    // Already finished before playback begins.
    if (clipEndMs(clip) <= fromMs) continue;

    /*
     * How far into the clip playback starts. Non-zero whenever the user
     * presses play from the middle of a track, which is most of the time.
     */
    const intoClip = Math.max(0, fromMs - clip.startMs);
    const remainingMs = duration - intoClip;
    if (remainingMs <= 0) continue;

    /*
     * Clamp against the source. A trim can outlive its file — the document
     * survives a media store that was rebuilt from a shorter re-import — and
     * `start()` with an offset past the end plays nothing at all rather than
     * failing usefully.
     */
    const sourceLengthMs = buffer.duration * 1000;
    const plan = isLooping(clip)
      ? loopPlan(clip, intoClip, remainingMs, sourceLengthMs)
      : oncePlan(clip, intoClip, remainingMs, sourceLengthMs);
    if (!plan) continue;

    // Where on the context's clock this clip begins.
    const when = atContextTime + Math.max(0, clip.startMs - fromMs) / 1000;

    const gain = ctx.createGain();
    const points = envelopeFrom(clip, intoClip);

    const first = points[0];
    if (first) gain.gain.setValueAtTime(first.gain, when);

    for (const point of points.slice(1)) {
      // Envelope times are relative to the clip; the graph needs context time.
      const at = when + (point.atMs - intoClip) / 1000;
      gain.gain.linearRampToValueAtTime(point.gain, at);
    }

    const source = ctx.createBufferSource();
    source.buffer = plan.loop && plan.padToMs !== undefined ? paddedBuffer(ctx, buffer, plan.padToMs) : buffer;
    source.connect(gain);
    const duck = ducking.length > 0 && !isVoiceClip(clip) ? ctx.createGain() : null;
    if (duck) {
      // Project time to context time: `fromMs` is `atContextTime`.
      const toContext = (atMs: number): number => atContextTime + (atMs - fromMs) / 1000;
      const [first, ...rest] = ducking;
      if (first) duck.gain.setValueAtTime(first.gain, atContextTime);
      for (const point of rest) duck.gain.linearRampToValueAtTime(point.gain, toContext(point.atMs));
      gain.connect(duck);
      duck.connect(destination);
    } else {
      gain.connect(destination);
    }
    if (plan.loop) {
      /*
       * The node does the repeating, so a loop costs one source however many
       * times it goes round. Stopped explicitly rather than through start()'s
       * duration, which older WebKit ignores on a looping source (D-156).
       */
      source.loop = true;
      source.loopStart = plan.loopStartMs / 1000;
      source.loopEnd = plan.loopEndMs / 1000;
      source.start(when, plan.offsetMs / 1000);
      source.stop(when + plan.playMs / 1000);
    } else {
      source.start(when, plan.offsetMs / 1000, plan.playMs / 1000);
    }

    scheduled.push({ clip, source, gain, duck });
  }

  return scheduled;
}

/** What one clip asks of its buffer source: where to begin and how long to sound. */
export type SourcePlan =
  | { readonly loop: false; readonly offsetMs: number; readonly playMs: number }
  | {
      readonly loop: true;
      readonly offsetMs: number;
      readonly playMs: number;
      readonly loopStartMs: number;
      readonly loopEndMs: number;
      /** The source is shorter than an exact window: play it padded with silence to this length (D-172). */
      readonly padToMs?: number;
    };

/** A window shorter than this cannot loop usefully; it would buzz rather than repeat. */
export const MIN_LOOP_WINDOW_MS = 20;

/** A clip that plays its window once: the source runs out, or the clip does. */
export function oncePlan(
  clip: AudioClip,
  intoClip: number,
  remainingMs: number,
  sourceLengthMs: number,
): SourcePlan | null {
  const offsetMs = Math.min(clip.trimStartMs + intoClip, sourceLengthMs);
  const playMs = Math.max(0, Math.min(remainingMs, sourceLengthMs - offsetMs));
  return playMs > 0 ? { loop: false, offsetMs, playMs } : null;
}

/**
 * A clip that repeats its window (D-156).
 *
 * The window is clamped to the source like a one-shot's trim, and the
 * starting offset always falls inside it, wherever in the clip playback
 * begins. The clip, not the source, decides when it stops.
 */
export function loopPlan(
  clip: AudioClip,
  intoClip: number,
  remainingMs: number,
  sourceLengthMs: number,
): SourcePlan | null {
  const loopStartMs = Math.min(clip.trimStartMs, sourceLengthMs);
  /*
   * An exact window (a video's sound, D-172) is not cut to the source: a
   * sound a few milliseconds shorter than its picture would otherwise come
   * round that much early every time, and drift out of step with it. The
   * source is padded with silence to the window instead; a longer one is
   * cut to it, as any window is.
   */
  const exact = clip.exactWindow === true && clip.trimEndMs > sourceLengthMs && loopStartMs < sourceLengthMs;
  const loopEndMs = exact ? clip.trimEndMs : Math.min(clip.trimEndMs, sourceLengthMs);
  if (loopEndMs - loopStartMs < MIN_LOOP_WINDOW_MS || remainingMs <= 0) return null;
  const offsetMs = sourceMsAt({ ...clip, trimStartMs: loopStartMs, trimEndMs: loopEndMs }, intoClip);
  return { loop: true, offsetMs, playMs: remainingMs, loopStartMs, loopEndMs, ...(exact ? { padToMs: loopEndMs } : {}) };
}

/**
 * A copy of `buffer` padded with silence to at least `lengthMs` (D-172), so a
 * source node can loop a window longer than the sound itself — its loop end
 * is otherwise clamped to the buffer. Whole sample-frames, rounded up, so the
 * window's end always falls inside it. Made once per sound and length, and
 * shared by the preview and the export: a buffer belongs to no one context.
 */
const padded = new WeakMap<AudioBuffer, Map<number, AudioBuffer>>();

export function paddedBuffer(ctx: BaseAudioContext, buffer: AudioBuffer, lengthMs: number): AudioBuffer {
  const frames = Math.ceil((lengthMs / 1000) * buffer.sampleRate);
  if (frames <= buffer.length) return buffer;
  let byLength = padded.get(buffer);
  if (!byLength) {
    byLength = new Map();
    padded.set(buffer, byLength);
  }
  const hit = byLength.get(frames);
  if (hit) return hit;
  const out = ctx.createBuffer(buffer.numberOfChannels, frames, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    out.copyToChannel(buffer.getChannelData(channel), channel);
  }
  byLength.set(frames, out);
  return out;
}

/** Stops and disconnects everything a `scheduleClips` call produced. */
export function stopScheduled(scheduled: readonly ScheduledClip[]): void {
  for (const { source, gain, duck } of scheduled) {
    try {
      source.stop();
    } catch {
      // Already stopped, or never started because the context went away.
      // Neither is worth surfacing; the disconnect below is what matters.
    }
    source.disconnect();
    gain.disconnect();
    duck?.disconnect();
  }
}
