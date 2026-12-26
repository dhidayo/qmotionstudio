import type { AudioClip } from '@/document/types';

/**
 * What is heard while a voice-over take is being recorded (D-244).
 *
 * Silence, unless the person said they are wearing headphones: through
 * speakers the design's sound would be recorded along with the voice. With
 * headphones, the design plays as it will once the take is in: the take
 * being recorded again is left out, and a stand-in for the new take, from
 * where it starts to the end of the video, lowers the other sounds exactly as
 * the finished take will (`duckSpans` counts it; it has no media of its own,
 * so nothing is played for it).
 */

/** The stand-in's media id. Never in the media store, so it is never played. */
export const TAKE_STANDIN_MEDIA = 'take:in-progress';

export type TakeInProgress = {
  readonly startMs: number;
  readonly videoMs: number;
  /** The take being recorded again, if Re-record was pressed. */
  readonly replaceId: string | null;
};

const SILENT: readonly AudioClip[] = [];

export function heardDuringTake(
  played: readonly AudioClip[],
  take: TakeInProgress,
  headphones: boolean,
): readonly AudioClip[] {
  if (!headphones) return SILENT;
  const replacing = take.replaceId !== null ? played.find((c) => c.id === take.replaceId) : undefined;
  const length = Math.max(1, Math.round(take.videoMs - take.startMs));
  const standIn: AudioClip = {
    id: 'take-in-progress',
    mediaId: TAKE_STANDIN_MEDIA,
    startMs: Math.max(0, Math.round(take.startMs)),
    trimStartMs: 0,
    trimEndMs: length,
    gainDb: 0,
    fadeInMs: 0,
    fadeOutMs: 0,
    voice: true,
    // Re-recording keeps the take's own music setting.
    ...(replacing?.duck === false ? { duck: false } : {}),
  };
  return [...played.filter((c) => c !== replacing), standIn];
}
