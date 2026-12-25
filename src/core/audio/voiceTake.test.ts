import { describe, expect, it } from 'vitest';
import { MIN_TAKE_MS, clockText, micErrorMessage, recordingType, takeStartMs, takeWindow } from './voiceTake';

/** The timing of a voice-over take (D-240). */

describe('where a take starts', () => {
  it('is the playhead, or the beginning when the playhead is at the end', () => {
    expect(takeStartMs(2_345.6, 10_000)).toBe(2_346);
    expect(takeStartMs(0, 10_000)).toBe(0);
    expect(takeStartMs(9_600, 10_000)).toBe(0);
    expect(takeStartMs(10_000, 10_000)).toBe(0);
    expect(takeStartMs(Number.NaN, 10_000)).toBe(0);
  });
});

describe('the part of the recording kept', () => {
  const base = { recorderStartedAt: 1_000, playbackStartedAt: 4_000, stoppedAt: 9_000, recordedMs: 8_200, startMs: 2_000, videoMs: 15_000 };

  it('cuts the count-in off the front and keeps what was said while the video played', () => {
    expect(takeWindow(base)).toEqual({ offsetMs: 3_000, durationMs: 5_000 });
  });

  it('never runs past the end of the video', () => {
    expect(takeWindow({ ...base, startMs: 12_000 })).toEqual({ offsetMs: 3_000, durationMs: 3_000 });
  });

  it('never runs past the end of the recording', () => {
    // The recorder delivered less than the wall clock says: keep what there is.
    expect(takeWindow({ ...base, recordedMs: 7_000 })).toEqual({ offsetMs: 3_000, durationMs: 4_000 });
  });

  it('keeps nothing from a take too short to be one', () => {
    expect(takeWindow({ ...base, stoppedAt: 4_000 + MIN_TAKE_MS - 1 })).toBeNull();
    expect(takeWindow({ ...base, stoppedAt: 4_000 + MIN_TAKE_MS })).toEqual({ offsetMs: 3_000, durationMs: MIN_TAKE_MS });
    expect(takeWindow({ ...base, recordedMs: 2_000 })).toBeNull();
  });

  it('starts at the beginning of the recording if the recorder started late', () => {
    expect(takeWindow({ ...base, recorderStartedAt: 4_500 })).toEqual({ offsetMs: 0, durationMs: 5_000 });
  });
});

describe('the recording format', () => {
  it('prefers Opus in WebM, then AAC in MP4 for Safari', () => {
    expect(recordingType(() => true)).toBe('audio/webm;codecs=opus');
    expect(recordingType((type) => type.startsWith('audio/mp4'))).toBe('audio/mp4;codecs=mp4a.40.2');
    expect(recordingType((type) => type === 'audio/mp4')).toBe('audio/mp4');
    expect(recordingType(() => false)).toBe('');
    expect(recordingType(() => { throw new Error('unknown'); })).toBe('');
  });
});

describe('when the microphone does not start', () => {
  it('says plainly what happened and what to do', () => {
    const named = (name: string): unknown => Object.assign(new Error(name), { name });
    expect(micErrorMessage(named('NotAllowedError'))).toMatch(/not allowed.*allow the microphone/);
    expect(micErrorMessage(named('NotFoundError'))).toMatch(/No microphone was found/);
    expect(micErrorMessage(named('NotReadableError'))).toMatch(/in use by another app/);
    expect(micErrorMessage({ name: 'SecurityError' })).toMatch(/not allowed/);
    expect(micErrorMessage('odd')).toMatch(/could not be started, so nothing was recorded/);
  });
});

describe('times on screen', () => {
  it('reads as minutes and seconds', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(4_999)).toBe('0:04');
    expect(clockText(65_000)).toBe('1:05');
  });
});
