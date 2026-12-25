import type { HeardSegment } from '../../src/subtitles/lines';
import type { WorkersAi } from '../env';

/**
 * Speech to words for subtitles (D-239), behind one small interface so the
 * provider can change without touching the route.
 *
 * Today: Cloudflare Workers AI's Whisper (large v3, turbo), through the
 * Worker's `AI` binding. The sound stays with Cloudflare, which already
 * hosts the app; there is no key to keep and no new dependency. Its answer
 * is checked field by field here and turned into segments in milliseconds;
 * anything it says that is not a number or text is dropped.
 */

export type Transcript = { readonly segments: readonly HeardSegment[]; readonly language: string | null };

export interface Transcriber {
  /** `wav` is 16-bit mono WAV; `language` an ISO 639-1 code, or null to let the service find it. */
  transcribe(wav: Uint8Array, language: string | null): Promise<Transcript>;
}

export const WHISPER_MODEL = '@cf/openai/whisper-large-v3-turbo';

/**
 * The service is full or the day's free use has run out (D-239). On the
 * Workers Free plan, calls fail once the day's free allowance is used, until
 * 00:00 UTC; Workers AI also turns calls away when it is out of capacity or
 * a rate is passed. The route answers these with "busy, try later" and gives
 * the credits back, rather than calling them a failure.
 */
export class TranscriberBusyError extends Error {
  constructor(options?: ErrorOptions) {
    super('The speech service is busy.', options);
    this.name = 'TranscriberBusyError';
  }
}

/*
 * How Workers AI words these: "3036: Account limited to 10000 daily neurons",
 * "3040: Capacity temporarily exceeded", "429 Too Many Requests", quota and
 * rate-limit messages. Read from the error's name and message only.
 */
const BUSY = /capacity|quota|rate.?limit|too many requests|neurons|daily (?:limit|allocation)|\b429\b|\b3036\b|\b3040\b/i;

/** True when an error from the binding means "full or used up for today", not a fault. */
export function isBusyError(error: unknown): boolean {
  if (error instanceof TranscriberBusyError) return true;
  if (!(error instanceof Error)) return typeof error === 'string' && BUSY.test(error);
  return BUSY.test(`${error.name} ${error.message}`);
}

/** Segments the service thinks are probably not speech (music, noise) are left out: Whisper tends to invent words for them. */
const NO_SPEECH_ABOVE = 0.6;

function base64(bytes: Uint8Array): string {
  let out = '';
  const step = 0x8000;
  for (let at = 0; at < bytes.length; at += step) {
    out += String.fromCharCode(...bytes.subarray(at, at + step));
  }
  return btoa(out);
}

const seconds = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value * 1000) : null);

/** The service's answer as segments, or none when it is not the shape expected. */
export function readWhisper(answer: unknown): Transcript {
  if (answer === null || typeof answer !== 'object') return { segments: [], language: null };
  const a = answer as Record<string, unknown>;
  const info = a['transcription_info'];
  const language = info !== null && typeof info === 'object' && typeof (info as Record<string, unknown>)['language'] === 'string'
    ? String((info as Record<string, unknown>)['language']).toLowerCase().slice(0, 3)
    : null;
  const segments: HeardSegment[] = [];
  for (const raw of Array.isArray(a['segments']) ? a['segments'] as unknown[] : []) {
    if (raw === null || typeof raw !== 'object') continue;
    const s = raw as Record<string, unknown>;
    const start = seconds(s['start']);
    const end = seconds(s['end']);
    const text = typeof s['text'] === 'string' ? s['text'].trim() : '';
    if (start === null || end === null || end < start || text.length === 0) continue;
    if (typeof s['no_speech_prob'] === 'number' && s['no_speech_prob'] > NO_SPEECH_ABOVE) continue;
    const words = (Array.isArray(s['words']) ? s['words'] as unknown[] : []).flatMap((w) => {
      if (w === null || typeof w !== 'object') return [];
      const word = w as Record<string, unknown>;
      const ws = seconds(word['start']);
      const we = seconds(word['end']);
      const wt = typeof word['word'] === 'string' ? word['word'].trim() : '';
      return ws === null || we === null || wt.length === 0 ? [] : [{ text: wt.slice(0, 100), startMs: ws, endMs: Math.max(ws, we) }];
    });
    segments.push({ text: text.slice(0, 1_000), startMs: start, endMs: end, ...(words.length > 0 ? { words } : {}) });
  }
  // Text but no segments: one segment over the whole of it, so nothing heard is lost.
  if (segments.length === 0 && typeof a['text'] === 'string' && a['text'].trim().length > 0) {
    const duration = info !== null && typeof info === 'object' ? seconds((info as Record<string, unknown>)['duration']) : null;
    segments.push({ text: a['text'].trim().slice(0, 1_000), startMs: 0, endMs: duration ?? 0 });
  }
  return { segments, language: language !== null && /^[a-z]{2,3}$/.test(language) ? language : null };
}

export function workersAiTranscriber(ai: WorkersAi): Transcriber {
  return {
    async transcribe(wav, language) {
      let answer: unknown;
      try {
        answer = await ai.run(WHISPER_MODEL, {
          audio: base64(wav),
          task: 'transcribe',
          ...(language === null ? {} : { language }),
          // Silence and music are skipped rather than written out as invented words.
          vad_filter: true,
          condition_on_previous_text: false,
        });
      } catch (error: unknown) {
        throw isBusyError(error) ? new TranscriberBusyError({ cause: error }) : error;
      }
      return readWhisper(answer);
    },
  };
}
