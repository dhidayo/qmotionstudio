import type { AudioClip, Project } from '@/document/types';
import { resolvedAudio } from '@/document/select/timeline';
import { videoSoundClips, type VideoSoundLookup } from '@/document/select/videoSound';
import { clipDurationMs } from '@/core/audio/envelope';
import { SPEECH_MAX_MS } from './wav';

/**
 * What can be written out as subtitles (D-239): any sound in the design that
 * may hold speech. Each source is one clip, at its place in the design, so
 * the sound sent is exactly what plays there.
 *
 *   video   a video layer's own sound, muted or not: a muted video is the
 *           commonest reason to want subtitles;
 *   sound   a sound file of the person's own on the sound track, which is
 *           where a recorded voice-over goes too. Music and effects from the
 *           library are never sent.
 *
 * Pure, so it is tested without a browser.
 */

export type SpeechSource = {
  /** `video:<layer id>` or `sound:<clip id>`. */
  readonly id: string;
  readonly kind: 'video' | 'sound';
  /** The file's name, for the picker. */
  readonly name: string;
  /** The stretch of the design it plays in, at most `SPEECH_MAX_MS` long. */
  readonly startMs: number;
  readonly endMs: number;
  /** True when the clip runs on past the ten minutes that are written out. */
  readonly cut: boolean;
  /** The clip, as played, but at full level: a quiet or muted clip is still heard clearly. */
  readonly clip: AudioClip;
};

export type SourceLookups = {
  readonly soundOf: VideoSoundLookup;
  /** True for a library track or effect, which is never sent. */
  readonly isLibrary: (mediaId: string) => boolean;
  readonly nameOf: (mediaId: string) => string | null;
};

function span(startMs: number, lengthMs: number): { startMs: number; endMs: number; cut: boolean } {
  const length = Math.min(lengthMs, SPEECH_MAX_MS);
  return { startMs, endMs: startMs + length, cut: lengthMs > SPEECH_MAX_MS };
}

export function speechSources(project: Project, lookups: SourceLookups): SpeechSource[] {
  if (project.mode !== 'motionAd') return [];
  const sources: SpeechSource[] = [];
  for (const overlay of project.overlays) {
    if (overlay.content.kind !== 'customMedia') continue;
    const loud = { ...overlay, content: { ...overlay.content, muted: false, volumeDb: 0 } };
    const clip = videoSoundClips([loud], lookups.soundOf)[0];
    if (clip === undefined) continue;
    sources.push({
      id: `video:${overlay.id}`,
      kind: 'video',
      name: lookups.nameOf(overlay.content.mediaId) ?? 'Video',
      ...span(overlay.startMs, overlay.endMs - overlay.startMs),
      clip,
    });
  }
  for (const clip of resolvedAudio(project)) {
    if (lookups.isLibrary(clip.mediaId)) continue;
    const length = clipDurationMs(clip);
    if (!(length > 0)) continue;
    sources.push({
      id: `sound:${clip.id}`,
      kind: 'sound',
      name: lookups.nameOf(clip.mediaId) ?? 'Sound',
      ...span(clip.startMs, length),
      clip: { ...clip, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 },
    });
  }
  return sources.sort((a, b) => a.startMs - b.startMs);
}

/** Credits to write a source out: one for each started minute of each two-minute part (D-239). */
export function sourceCost(lengthMs: number, perMinute: number, partMs: number): number {
  let credits = 0;
  for (let at = 0; at < lengthMs; at += partMs) {
    credits += Math.max(1, Math.ceil(Math.min(partMs, lengthMs - at) / 60_000)) * perMinute;
  }
  return credits;
}
