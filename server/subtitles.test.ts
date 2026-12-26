import { beforeEach, describe, expect, it } from 'vitest';
import { SUBTITLES_API } from '../src/subtitles/api';
import { SPEECH_PART_MS, encodeWav } from '../src/subtitles/wav';
import type { PlanId } from '../src/plans/catalogue';
import { handleSubtitlesApi, partCost, type SubtitlesDeps } from './ai/subtitles';
import { TranscriberBusyError, WHISPER_MODEL, isBusyError, readWhisper, workersAiTranscriber, type Transcriber, type Transcript } from './ai/transcriber';
import { handleApi } from './app';
import type { AppConfig } from './config';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';
import { saveAiSettings } from './ai/settings';

/*
 * Subtitles (D-239) with a fake in the transcriber's place: the real service
 * is never called. Covers the switch and the binding, the session, the
 * same-site rule, the sound's format and length, credits per started minute
 * (taken, given back when the service fails), the language, and that the
 * service's answer is checked before it reaches the studio.
 */

const ORIGIN = 'http://localhost:8787';
const NOW = Date.UTC(2026, 11, 25, 12);
const config = { origins: [ORIGIN] } as unknown as AppConfig;

type Db = ReturnType<typeof memoryD1>;
let db: Db;
beforeEach(() => { db = memoryD1(); applyMigrations(db); });

class FakeTranscriber implements Transcriber {
  readonly calls: { bytes: number; language: string | null }[] = [];
  constructor(private readonly answer: Transcript | Error = { segments: [{ text: 'Hello there.', startMs: 0, endMs: 1200 }], language: 'en' }) {}
  transcribe(wav: Uint8Array, language: string | null): Promise<Transcript> {
    this.calls.push({ bytes: wav.byteLength, language });
    return this.answer instanceof Error ? Promise.reject(this.answer) : Promise.resolve(this.answer);
  }
}

function deps(over: Partial<SubtitlesDeps> & { plan?: PlanId; signedIn?: boolean } = {}): SubtitlesDeps {
  const { plan = 'pro', signedIn = true, ...rest } = over;
  return {
    db, config, now: NOW, enabled: true, transcriber: new FakeTranscriber(),
    account: () => Promise.resolve(signedIn ? { id: 'user_1', paidPlan: plan } : null),
    ...rest,
  };
}

/** `seconds` of a quiet tone as the studio sends it. */
function sound(seconds: number, sampleRate = 16_000): Uint8Array<ArrayBuffer> {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  for (let i = 0; i < samples.length; i++) samples[i] = 0.1 * Math.sin(i / 10);
  return encodeWav(samples, sampleRate);
}

function post(body: BodyInit, query = '?language=auto', headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${SUBTITLES_API.transcribe}${query}`, {
    method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'audio/wav', ...headers }, body,
  });
}

async function call(request: Request, d: SubtitlesDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await handleSubtitlesApi(request, new URL(request.url).pathname, d);
  if (response === null) throw new Error('not a subtitles path');
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

const used = (): number => (db.sqlite.prepare('SELECT credits FROM ai_usage').get() as { credits: number } | undefined)?.credits ?? 0;

describe('subtitles status (D-239)', () => {
  it('says off without the switch or the binding, and says nothing more', async () => {
    const get = new Request(`${ORIGIN}${SUBTITLES_API.status}`);
    expect((await call(get, deps({ enabled: false }))).body).toEqual({ enabled: false });
    expect((await call(new Request(`${ORIGIN}${SUBTITLES_API.status}`), deps({ transcriber: null }))).body).toEqual({ enabled: false });
  });

  it('says to sign in, or gives the credits and the price of a minute', async () => {
    expect((await call(new Request(`${ORIGIN}${SUBTITLES_API.status}`), deps({ signedIn: false }))).body).toEqual({ enabled: true, signedIn: false });
    const { body } = await call(new Request(`${ORIGIN}${SUBTITLES_API.status}`), deps());
    expect(body).toMatchObject({ enabled: true, signedIn: true, perMinute: 1, credits: { used: 0, allowance: 75, remaining: 75 } });
  });

  it('leaves every other path alone', async () => {
    expect(await handleSubtitlesApi(new Request(`${ORIGIN}/api/ai/status`), '/api/ai/status', deps())).toBeNull();
  });
});

describe('writing out the sound (D-239)', () => {
  it('writes out a part, and takes a credit for each started minute', async () => {
    const transcriber = new FakeTranscriber();
    const first = await call(post(sound(5)), deps({ transcriber }));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ segments: [{ text: 'Hello there.', startMs: 0, endMs: 1200 }], language: 'en', credits: { used: 1 } });
    expect(transcriber.calls).toEqual([{ bytes: 44 + 5 * 16_000 * 2, language: null }]);
    // Ninety seconds: two started minutes.
    expect((await call(post(sound(90), '?language=yo'), deps({ transcriber }))).body).toMatchObject({ credits: { used: 3 } });
    expect(transcriber.calls[1]?.language).toBe('yo');
    expect(used()).toBe(3);
    expect(partCost(60_000, 1)).toBe(1);
    expect(partCost(60_001, 1)).toBe(2);
    expect(partCost(1, 2)).toBe(2);
  });

  it('is off, or asks to sign in, before reading anything', async () => {
    expect((await call(post(sound(1)), deps({ enabled: false }))).status).toBe(503);
    expect((await call(post(sound(1)), deps({ transcriber: null }))).body).toMatchObject({ code: 'SUBTITLES_NOT_CONFIGURED' });
    expect((await call(post(sound(1)), deps({ signedIn: false }))).status).toBe(401);
  });

  it('takes sound only from the studio, as WAV', async () => {
    expect((await call(post(sound(1), '?language=auto', { Origin: 'https://elsewhere.example.test' }), deps())).status).toBe(403);
    expect((await call(post(sound(1), '?language=auto', { 'Content-Type': 'application/json' }), deps())).status).toBe(403);
    expect((await call(post('not sound at all'), deps())).body).toMatchObject({ code: 'BAD_REQUEST' });
    // 44.1 kHz, or too short: refused without a credit.
    expect((await call(post(sound(2, 44_100)), deps())).status).toBe(400);
    expect((await call(post(sound(0.1)), deps())).status).toBe(400);
    expect((await call(post(sound(1), '?language=de'), deps())).body).toMatchObject({ message: 'That language is not one subtitles offer.' });
    expect(used()).toBe(0);
  });

  it('refuses a part longer than two minutes, before it is read whole', async () => {
    const long = sound(SPEECH_PART_MS / 1000 + 5);
    const answer = await call(post(long), deps());
    expect(answer.status).toBe(413);
    expect(used()).toBe(0);
  });

  it('gives the credits back when the service fails, and says so', async () => {
    const answer = await call(post(sound(30)), deps({ transcriber: new FakeTranscriber(new Error('down')) }));
    expect(answer.status).toBe(502);
    expect(answer.body).toMatchObject({ code: 'SUBTITLES_FAILED', credits: { used: 0 } });
    expect(String(answer.body['message'])).toContain('no credits were used');
  });

  it('says it is busy, and gives the credits back, when the service is full or the day’s free use is spent', async () => {
    const answer = await call(post(sound(90)), deps({ transcriber: new FakeTranscriber(new TranscriberBusyError()) }));
    expect(answer.status).toBe(503);
    expect(answer.body).toMatchObject({
      code: 'SUBTITLES_BUSY',
      message: 'Subtitles are busy at the moment. Please try again later.',
      credits: { used: 0, remaining: 75 },
    });
    expect(used()).toBe(0);
    // The same through the real binding's wrapper, with Workers AI's own wording.
    const binding = workersAiTranscriber({ run: () => Promise.reject(new Error('AiError: 3036: Account limited to 10000 daily neurons.')) });
    const viaBinding = await call(post(sound(5)), deps({ transcriber: binding }));
    expect(viaBinding.status).toBe(503);
    expect(viaBinding.body).toMatchObject({ code: 'SUBTITLES_BUSY', credits: { used: 0 } });
  });

  it('stops at the month’s allowance', async () => {
    db.sqlite.prepare("INSERT INTO ai_usage (pool, month, credits, updated_at) VALUES ('user_1', '2026-12', 75, 0)").run();
    const answer = await call(post(sound(10)), deps());
    expect(answer.status).toBe(403);
    expect(answer.body).toMatchObject({ code: 'AI_ALLOWANCE_USED', credits: { remaining: 0 } });
  });

  it('is limited per account a minute', async () => {
    const d = deps();
    for (let i = 0; i < 12; i++) expect((await call(post(sound(1)), d)).status).toBe(200);
    expect((await call(post(sound(1)), d)).status).toBe(429);
  });
});

describe('the speech service’s answer (D-239)', () => {
  it('becomes segments in ms, with words, leaving out what is probably not speech', () => {
    const read = readWhisper({
      text: 'Hello there. Music.',
      transcription_info: { language: 'en', duration: 4 },
      segments: [
        { start: 0.2, end: 1.4, text: ' Hello there.', no_speech_prob: 0.01, words: [{ word: ' Hello', start: 0.2, end: 0.6 }, { word: ' there.', start: 0.7, end: 1.4 }] },
        { start: 2, end: 4, text: ' Music.', no_speech_prob: 0.9 },
        { start: 'x', end: 1, text: 'bad' },
      ],
    });
    expect(read).toEqual({
      language: 'en',
      segments: [{ text: 'Hello there.', startMs: 200, endMs: 1400, words: [{ text: 'Hello', startMs: 200, endMs: 600 }, { text: 'there.', startMs: 700, endMs: 1400 }] }],
    });
    expect(readWhisper(null)).toEqual({ segments: [], language: null });
    expect(readWhisper({ text: 'Only text', transcription_info: { duration: 2.5 } })).toEqual({ segments: [{ text: 'Only text', startMs: 0, endMs: 2500 }], language: null });
  });

  it('tells a busy or used-up service from a fault', async () => {
    for (const message of ['3040: Capacity temporarily exceeded, please try again.', 'Too Many Requests', 'HTTP 429', 'Rate limit reached', 'Daily quota used', '3036: Account limited to 10000 daily neurons']) {
      expect(isBusyError(new Error(message))).toBe(true);
    }
    expect(isBusyError(new Error('Internal error'))).toBe(false);
    expect(isBusyError(new Error('Invalid input: audio'))).toBe(false);
    expect(isBusyError(null)).toBe(false);
    const broken = workersAiTranscriber({ run: () => Promise.reject(new Error('Internal error')) });
    await expect(broken.transcribe(new Uint8Array([1]), null)).rejects.toThrow('Internal error');
    const full = workersAiTranscriber({ run: () => Promise.reject(new Error('3040: Capacity temporarily exceeded')) });
    await expect(full.transcribe(new Uint8Array([1]), null)).rejects.toBeInstanceOf(TranscriberBusyError);
  });

  it('asks Workers AI’s Whisper for a transcription, with silence skipped', async () => {
    const asked: { model: string; inputs: Record<string, unknown> }[] = [];
    const transcriber = workersAiTranscriber({
      run: (model, inputs) => { asked.push({ model, inputs }); return Promise.resolve({ text: '', segments: [] }); },
    });
    await transcriber.transcribe(new Uint8Array([1, 2, 3]), 'ha');
    expect(asked).toEqual([{ model: WHISPER_MODEL, inputs: { audio: 'AQID', task: 'transcribe', language: 'ha', vad_filter: true, condition_on_previous_text: false } }]);
    await transcriber.transcribe(new Uint8Array([1]), null);
    expect(asked[1]?.inputs).not.toHaveProperty('language');
  });
});

describe('in the Worker (D-239)', () => {
  it('is off when the switch is not "1", even with the binding', async () => {
    const env = {
      APP_URL: ORIGIN, PASSKEY_RP_ID: 'localhost', EMAIL_FROM: 'Test sender <sign-in@example.test>',
      BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      DB: db, ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
      AI: { run: () => Promise.reject(new Error('never called')) },
    } as unknown as Env;
    const response = await handleApi(new Request(`${ORIGIN}${SUBTITLES_API.status}`), env, { dev: true, waitUntil: () => undefined });
    expect(await response.json()).toEqual({ enabled: false });
    const on = await handleApi(new Request(`${ORIGIN}${SUBTITLES_API.status}`), { ...env, CAPTIONS_ENABLED: '1' }, { dev: true, waitUntil: () => undefined });
    expect(await on.json()).toEqual({ enabled: true, signedIn: false });
  });

  it('is off when the admin switched subtitles off, even with the switch at "1" (D-242)', async () => {
    const env = {
      APP_URL: ORIGIN, PASSKEY_RP_ID: 'localhost', EMAIL_FROM: 'Test sender <sign-in@example.test>',
      BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      DB: db, ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
      AI: { run: () => Promise.reject(new Error('never called')) },
      CAPTIONS_ENABLED: '1',
    } as unknown as Env;
    await saveAiSettings(db, { features: { design: true, change: true, caption: true, subtitles: false }, overrides: {} }, 'admin', Date.now());
    const response = await handleApi(new Request(`${ORIGIN}${SUBTITLES_API.status}`), env, { dev: true, waitUntil: () => undefined });
    expect(await response.json()).toEqual({ enabled: false });
  });
});
