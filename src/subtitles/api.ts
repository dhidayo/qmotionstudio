import type { AiCredits } from '@/ai/api';
import type { HeardSegment } from './lines';

/**
 * The subtitles API (D-239), shared by the studio and the Worker
 * (server/ai/subtitles.ts), and the studio's side of each call.
 *
 * Like AI design, every call survives the API not being there by saying
 * subtitles are off, so the studio shows nothing of them.
 */
export const SUBTITLES_API = {
  /** GET: whether subtitles are on, and the account's AI credits. */
  status: '/api/ai/subtitles/status',
  /** POST, `audio/wav`: one part of the sound, written out. `?language=` as below. */
  transcribe: '/api/ai/subtitles',
} as const;

/**
 * The languages offered (D-239). The service recognises English, French,
 * Yoruba and Hausa by name; Igbo and Nigerian Pidgin are not among its
 * languages, so they are not offered: Pidgin is usually written out well
 * enough as English, and Automatic finds the rest.
 */
export const SUBTITLE_LANGUAGES = [
  { code: 'auto', label: 'Find it for me' },
  { code: 'en', label: 'English' },
  { code: 'fr', label: 'French' },
  { code: 'yo', label: 'Yoruba' },
  { code: 'ha', label: 'Hausa' },
] as const;

export type SubtitleLanguage = (typeof SUBTITLE_LANGUAGES)[number]['code'];

export function isSubtitleLanguage(value: unknown): value is SubtitleLanguage {
  return typeof value === 'string' && SUBTITLE_LANGUAGES.some((language) => language.code === value);
}

export type SubtitlesStatus =
  | { readonly enabled: false }
  | { readonly enabled: true; readonly signedIn: false }
  | {
    readonly enabled: true;
    readonly signedIn: true;
    readonly credits: AiCredits;
    /** Credits a started minute of sound takes. */
    readonly perMinute: number;
  };

export type TranscribeAnswer =
  | { readonly ok: true; readonly segments: readonly HeardSegment[]; readonly language: string | null; readonly credits: AiCredits }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly credits?: AiCredits };

const OFF: SubtitlesStatus = { enabled: false };
const OFFLINE = 'You’re offline. Subtitles need a connection.';

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  if (!(response.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  try {
    const body = await response.json() as unknown;
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function isCredits(value: unknown): value is AiCredits {
  if (value === null || typeof value !== 'object') return false;
  const c = value as Record<string, unknown>;
  return typeof c['used'] === 'number' && typeof c['allowance'] === 'number' && typeof c['remaining'] === 'number' && typeof c['resetsAt'] === 'number';
}

export async function fetchSubtitlesStatus(fetchImpl: typeof fetch = fetch): Promise<SubtitlesStatus> {
  try {
    const response = await fetchImpl(SUBTITLES_API.status, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) return OFF;
    const body = await readJson(response);
    if (body === null || body['enabled'] !== true) return OFF;
    if (body['signedIn'] !== true) return { enabled: true, signedIn: false };
    const credits = body['credits'];
    const perMinute = body['perMinute'];
    if (!isCredits(credits) || typeof perMinute !== 'number') return OFF;
    return { enabled: true, signedIn: true, credits, perMinute };
  } catch {
    return OFF;
  }
}

/** Times and words as the studio may trust them: numbers that are numbers, words that are text. */
function segmentsOf(value: unknown): HeardSegment[] {
  if (!Array.isArray(value)) return [];
  const out: HeardSegment[] = [];
  for (const item of value as unknown[]) {
    if (item === null || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (typeof s['text'] !== 'string' || typeof s['startMs'] !== 'number' || typeof s['endMs'] !== 'number') continue;
    const words = Array.isArray(s['words'])
      ? (s['words'] as unknown[]).flatMap((w) => {
        if (w === null || typeof w !== 'object') return [];
        const word = w as Record<string, unknown>;
        return typeof word['text'] === 'string' && typeof word['startMs'] === 'number' && typeof word['endMs'] === 'number'
          ? [{ text: word['text'], startMs: word['startMs'], endMs: word['endMs'] }]
          : [];
      })
      : [];
    out.push({ text: s['text'], startMs: s['startMs'], endMs: s['endMs'], ...(words.length > 0 ? { words } : {}) });
  }
  return out;
}

/** Sends one part of the sound and returns what was heard in it, in ms from the part's start. */
export async function transcribePart(
  wav: Uint8Array<ArrayBuffer>,
  language: SubtitleLanguage,
  fetchImpl: typeof fetch = fetch,
): Promise<TranscribeAnswer> {
  if (typeof navigator !== 'undefined' && 'onLine' in navigator && !navigator.onLine) return { ok: false, code: 'OFFLINE', message: OFFLINE };
  let response: Response;
  try {
    response = await fetchImpl(`${SUBTITLES_API.transcribe}?language=${encodeURIComponent(language)}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'audio/wav', Accept: 'application/json' },
      body: wav,
    });
  } catch {
    return { ok: false, code: 'OFFLINE', message: 'We could not reach the subtitles service. Check your connection and try again.' };
  }
  const body = await readJson(response);
  const credits = isCredits(body?.['credits']) ? body['credits'] : undefined;
  if (!response.ok || body === null) {
    const message = typeof body?.['message'] === 'string' ? body['message'] : 'Subtitles could not be written this time. Try again in a moment.';
    const code = typeof body?.['code'] === 'string' ? body['code'] : 'FAILED';
    return { ok: false, code, message, ...(credits === undefined ? {} : { credits }) };
  }
  if (credits === undefined) return { ok: false, code: 'FAILED', message: 'Subtitles could not be written this time. Try again in a moment.' };
  const heard = typeof body['language'] === 'string' && /^[a-z]{2,3}$/.test(body['language']) ? body['language'] : null;
  return { ok: true, segments: segmentsOf(body['segments']), language: heard, credits };
}
