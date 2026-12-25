/**
 * The timing of a voice-over take (D-240), kept apart from the browser so it
 * can be tested.
 *
 * Recording starts as the count-in starts, so the microphone is already
 * running when the video begins and the first word is never lost to a
 * recorder still warming up. The count-in is then cut off the front: what is
 * kept is exactly what was said while the video played, laid on the timeline
 * from where it started.
 */

/** Three, two, one. */
export const COUNT_IN_SECONDS = 3;

/** A take shorter than this is a slip of the finger, not a voice-over. */
export const MIN_TAKE_MS = 300;

/** Voice is stored mono at this rate: a voice's full range, at a quarter of a CD's size. */
export const VOICE_SAMPLE_RATE = 32_000;

/** Within this much of the end, Record starts from the beginning instead. */
export const NEAR_END_MS = 500;

/**
 * Where a new take starts on the video: the playhead, unless it is at (or all
 * but at) the end, where there would be nothing left to speak over.
 */
export function takeStartMs(playheadMs: number, videoMs: number): number {
  if (!Number.isFinite(playheadMs) || playheadMs < 0) return 0;
  if (playheadMs >= videoMs - NEAR_END_MS) return 0;
  return Math.round(playheadMs);
}

export type TakeTiming = {
  /** `performance.now()` when the recorder started, during the count-in. */
  readonly recorderStartedAt: number;
  /** When the video began playing from `startMs`. */
  readonly playbackStartedAt: number;
  /** When Stop was pressed, or the video reached its end. */
  readonly stoppedAt: number;
  /** The length of the decoded recording. */
  readonly recordedMs: number;
  /** Where on the video the take starts. */
  readonly startMs: number;
  /** The video's length: nothing is kept past its end. */
  readonly videoMs: number;
};

/**
 * The part of the recording to keep: from where the video started playing,
 * for as long as it played, and never past the end of the video or of the
 * recording itself. Null when that is too short to keep.
 */
export function takeWindow(timing: TakeTiming): { offsetMs: number; durationMs: number } | null {
  const { recorderStartedAt, playbackStartedAt, stoppedAt, recordedMs, startMs, videoMs } = timing;
  const offsetMs = Math.max(0, Math.min(playbackStartedAt - recorderStartedAt, recordedMs));
  const playedMs = stoppedAt - playbackStartedAt;
  const durationMs = Math.floor(Math.min(playedMs, recordedMs - offsetMs, videoMs - startMs));
  if (!Number.isFinite(durationMs) || durationMs < MIN_TAKE_MS) return null;
  return { offsetMs: Math.round(offsetMs), durationMs };
}

/**
 * The format to record in: the first the browser can record, from those
 * every browser this studio supports can play back. Opus in WebM on Chrome,
 * Edge, Firefox and Android; AAC in MP4 on Safari. Empty when none is
 * offered, which lets the browser choose. Whatever it is, the take is turned
 * into WAV before it is kept (`encodeWav`), so it opens anywhere.
 */
export const RECORDING_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/ogg;codecs=opus',
] as const;

export function recordingType(supported: (type: string) => boolean): string {
  for (const type of RECORDING_TYPES) {
    try {
      if (supported(type)) return type;
    } catch {
      // An older browser that throws for an unknown type: try the next.
    }
  }
  return '';
}

/** Said when the browser has no way to record sound at all. */
export const CANNOT_RECORD = 'This browser cannot record sound. Try a current version of Chrome, Edge, Firefox or Safari.';

/**
 * What to tell the person when the microphone does not start, in plain words,
 * with what to do next. Nothing was recorded in any of these cases.
 */
export function micErrorMessage(error: unknown): string {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'The microphone was not allowed, so nothing was recorded. To record a voice-over, allow the microphone for this site in your browser’s settings, then press Record again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Connect one, or use a device that has one, then press Record again.';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'The microphone could not be started. It may be in use by another app: close that app, then press Record again.';
    default:
      return 'The microphone could not be started, so nothing was recorded. Please try again.';
  }
}

/** m:ss, for where a take starts and how long it has run. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes)}:${seconds.toString().padStart(2, '0')}`;
}
