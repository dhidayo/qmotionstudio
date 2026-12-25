/**
 * The sound sent to be written out as subtitles (D-239): plain 16-bit WAV,
 * one channel at 16 kHz, which is what speech recognition works at. Shared
 * by the studio, which writes it, and the Worker, which checks it before
 * passing it on.
 *
 * A minute is under 2 MB, so a part of two minutes stays well inside a
 * request, and nothing needs a codec the browser may not have.
 */

export const SPEECH_SAMPLE_RATE = 16_000;
/** Each request carries at most this much sound; a longer stretch goes in parts. */
export const SPEECH_PART_MS = 120_000;
/** The longest stretch of sound one "Add subtitles" will write out. */
export const SPEECH_MAX_MS = 10 * 60_000;
/** The shortest worth sending. */
export const SPEECH_MIN_MS = 300;

const HEADER_BYTES = 44;
/** The largest part the Worker accepts: two minutes of 16-bit mono at 16 kHz, its header, and a little room. */
export const SPEECH_PART_MAX_BYTES = HEADER_BYTES + (SPEECH_PART_MS / 1000) * SPEECH_SAMPLE_RATE * 2 + 1024;

/** Samples from −1 to 1 as a 16-bit PCM WAV file. */
export function encodeWav(samples: Float32Array, sampleRate: number = SPEECH_SAMPLE_RATE): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(HEADER_BYTES + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string): void => {
    for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(HEADER_BYTES + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return bytes;
}

export type WavInfo = { readonly sampleRate: number; readonly channels: number; readonly bits: number; readonly durationMs: number };

/**
 * What a WAV file holds, read from its header, or null when it is not the
 * plain kind written above: RIFF/WAVE, PCM, a `data` chunk that fits the file.
 */
export function readWavInfo(bytes: Uint8Array): WavInfo | null {
  if (bytes.byteLength < HEADER_BYTES) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number): string => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
  if (text(0) !== 'RIFF' || text(8) !== 'WAVE') return null;
  let at = 12;
  let format: { channels: number; sampleRate: number; bits: number } | null = null;
  while (at + 8 <= bytes.byteLength) {
    const id = text(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.byteLength) return null;
      if (view.getUint16(body, true) !== 1) return null;
      format = { channels: view.getUint16(body + 2, true), sampleRate: view.getUint32(body + 4, true), bits: view.getUint16(body + 14, true) };
    } else if (id === 'data') {
      if (format === null || body + size > bytes.byteLength) return null;
      const frameBytes = format.channels * (format.bits / 8);
      if (!(frameBytes > 0) || format.sampleRate <= 0) return null;
      return { ...format, durationMs: ((size / frameBytes) / format.sampleRate) * 1000 };
    }
    at = body + size + (size % 2);
  }
  return null;
}

/** The samples cut into parts of at most `SPEECH_PART_MS`, each with where it starts. */
export function speechParts(samples: Float32Array, sampleRate: number = SPEECH_SAMPLE_RATE): { readonly offsetMs: number; readonly samples: Float32Array }[] {
  const per = Math.round((SPEECH_PART_MS / 1000) * sampleRate);
  const parts: { offsetMs: number; samples: Float32Array }[] = [];
  for (let start = 0; start < samples.length; start += per) {
    const slice = samples.subarray(start, Math.min(samples.length, start + per));
    if ((slice.length / sampleRate) * 1000 < SPEECH_MIN_MS) continue;
    parts.push({ offsetMs: (start / sampleRate) * 1000, samples: slice });
  }
  return parts;
}

/** Whether the sound has anything in it: a silent part is not worth sending, or paying for. */
export function hasSound(samples: Float32Array, threshold = 0.004): boolean {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i] ?? 0;
    sum += s * s;
  }
  return samples.length > 0 && Math.sqrt(sum / samples.length) >= threshold;
}
