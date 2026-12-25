import { SUBTITLES_API, isSubtitleLanguage } from '../../src/subtitles/api';
import { SPEECH_MIN_MS, SPEECH_PART_MAX_BYTES, SPEECH_PART_MS, SPEECH_SAMPLE_RATE, readWavInfo } from '../../src/subtitles/wav';
import { aiCost, type AiAllowanceOverrides } from '../../src/plans/aiAllowance';
import type { PlanId } from '../../src/plans/catalogue';
import type { AppConfig } from '../config';
import type { D1Database } from '../env';
import { readCapped } from '../cloud/routes';
import { API_LIMITS, takeApiAllowance } from '../rateLimit';
import { isBusyError, type Transcriber } from './transcriber';
import { creditsReport, creditsUsed, poolOf, returnCredits, takeCredits } from './usage';

/**
 * Subtitles (D-239): the words said in a design's videos, written out.
 *
 *   GET  /api/ai/subtitles/status   whether subtitles are on, and the account's AI credits
 *   POST /api/ai/subtitles          one part of the sound (16-bit mono WAV at 16 kHz,
 *                                   at most two minutes), written out with times
 *
 * The studio takes the sound of a video in the browser, makes it one quiet
 * channel at 16 kHz, and sends it in parts of up to two minutes, so no part
 * is large and a long video shows its progress. Each part takes the AI
 * credits (the same monthly pool as AI design) for each started minute, given
 * back when the service fails. Off unless `CAPTIONS_ENABLED` is "1" and the
 * Worker has the Workers AI binding; while off, status says so and the studio
 * shows nothing of it.
 *
 * The sound and the words are never stored or logged: the sound goes to the
 * transcriber and the words come straight back.
 */

export type SubtitlesDeps = {
  readonly db: D1Database;
  readonly config: AppConfig;
  readonly now: number;
  /** `CAPTIONS_ENABLED` is "1". */
  readonly enabled: boolean;
  /** The speech service, or null when the Worker has no binding for it. */
  readonly transcriber: Transcriber | null;
  readonly account: () => Promise<{ readonly id: string; readonly paidPlan: PlanId } | null>;
  readonly overrides?: AiAllowanceOverrides;
};

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response => json({ code, message, ...extra }, status);

/** From the studio itself, sending sound: a page elsewhere cannot send this kind without asking first. */
function fromSite(request: Request, config: AppConfig): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null || !config.origins.includes(origin)) return false;
  return (request.headers.get('Content-Type') ?? '').toLowerCase().split(';')[0]?.trim() === 'audio/wav';
}

/** Credits for a part: each started minute of its sound. */
export function partCost(durationMs: number, perMinute: number): number {
  return Math.max(1, Math.ceil(durationMs / 60_000)) * perMinute;
}

/** Answers the subtitles paths, or null for any other. */
export async function handleSubtitlesApi(request: Request, path: string, deps: SubtitlesDeps): Promise<Response | null> {
  if (path !== SUBTITLES_API.status && path !== SUBTITLES_API.transcribe) return null;
  const overrides = deps.overrides ?? {};
  const on = deps.enabled && deps.transcriber !== null;
  const perMinute = aiCost('subtitles', overrides);

  if (path === SUBTITLES_API.status) {
    if (request.method !== 'GET') return refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.');
    if (!on) return json({ enabled: false });
    const account = await deps.account();
    if (account === null) return json({ enabled: true, signedIn: false });
    const pool = await poolOf(deps.db, account, deps.now, overrides);
    return json({ enabled: true, signedIn: true, perMinute, credits: creditsReport(await creditsUsed(deps.db, pool.pool, deps.now), pool, deps.now, overrides) });
  }

  if (request.method !== 'POST') return refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.');
  if (!deps.enabled) return refuse(503, 'SUBTITLES_DISABLED', 'Subtitles are not switched on.');
  if (deps.transcriber === null) return refuse(503, 'SUBTITLES_NOT_CONFIGURED', 'Subtitles are not set up yet.');
  const transcriber = deps.transcriber;
  const account = await deps.account();
  if (account === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to add subtitles.');
  if (!fromSite(request, deps.config)) return refuse(403, 'FORBIDDEN', 'Requests come from the studio only.');
  const verdict = await takeApiAllowance(deps.db, API_LIMITS.aiSubtitles, account.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }

  const asked = new URL(request.url).searchParams.get('language') ?? 'auto';
  if (!isSubtitleLanguage(asked)) return refuse(400, 'BAD_REQUEST', 'That language is not one subtitles offer.');
  const bytes = await readCapped(request, SPEECH_PART_MAX_BYTES);
  if (bytes === null) return refuse(413, 'TOO_LARGE', 'That part of the sound is too long. Send at most two minutes at a time.');
  const info = readWavInfo(bytes);
  if (info === null || info.channels !== 1 || info.bits !== 16 || info.sampleRate !== SPEECH_SAMPLE_RATE) {
    return refuse(400, 'BAD_REQUEST', 'Send the sound as 16-bit mono WAV at 16 kHz.');
  }
  if (info.durationMs < SPEECH_MIN_MS) return refuse(400, 'BAD_REQUEST', 'That part of the sound is too short to write out.');
  if (info.durationMs > SPEECH_PART_MS + 500) return refuse(413, 'TOO_LARGE', 'That part of the sound is too long. Send at most two minutes at a time.');

  const pool = await poolOf(deps.db, account, deps.now, overrides);
  const cost = partCost(info.durationMs, perMinute);
  const taken = await takeCredits(deps.db, pool, cost, deps.now);
  if (taken === null) {
    const report = creditsReport(await creditsUsed(deps.db, pool.pool, deps.now), pool, deps.now, overrides);
    return refuse(403, 'AI_ALLOWANCE_USED', 'You have used this month’s AI credits. They start again on the first of the month.', { credits: report });
  }

  try {
    const transcript = await transcriber.transcribe(bytes, asked === 'auto' ? null : asked);
    return json({
      segments: transcript.segments,
      language: transcript.language,
      credits: creditsReport(taken, pool, deps.now, overrides),
    });
  } catch (error: unknown) {
    // Only the kind of failure, never the sound or the words.
    const busy = isBusyError(error);
    console.error(`Subtitles request ${busy ? 'turned away, service busy' : 'failed'}: ${error instanceof Error ? error.name : 'unknown error'}`);
    const used = await returnCredits(deps.db, pool, cost, deps.now);
    const credits = creditsReport(used, pool, deps.now, overrides);
    // Full, or the day's free use spent (until 00:00 UTC): not a fault, so it says to come back later.
    if (busy) return json({ code: 'SUBTITLES_BUSY', message: 'Subtitles are busy at the moment. Please try again later.', credits }, 503, { 'Retry-After': '600' });
    return refuse(502, 'SUBTITLES_FAILED', 'The subtitles service did not answer. Try again in a moment; no credits were used.', { credits });
  }
}
