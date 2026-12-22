import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AI_API } from '../src/ai/api';
import { aiResetsAt } from '../src/plans/aiAllowance';
import type { PlanId } from '../src/plans/catalogue';
import { handleAiApi, type AiDeps } from './ai/routes';
import type { AiModel, ModelCall, ModelResult } from './ai/model';
import { handleApi } from './app';
import type { AppConfig } from './config';
import type { Env } from './env';
import { applyMigrations, memoryD1 } from './test/d1';

/** The value, or the test fails here rather than later. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

/*
 * The AI API (D-230) with a recorded fake in the model's place: the real
 * service is never called. Covers the switch and the key, the session, the
 * same-site rule, the per-minute limit, the monthly credits (taken, kept,
 * given back only when the service failed without answering, pooled for a
 * team), refusals and schema failures retried once,
 * the fall back to templates, declines, and that nothing typed is stored.
 */

const ORIGIN = 'http://localhost:8787';
const NOW = Date.UTC(2026, 11, 22, 12);
const config = { origins: [ORIGIN] } as unknown as AppConfig;

const plan = {
  name: 'Bread Friday', mode: 'image', aspect: '4:5', purpose: 'Products', filmId: '', lookId: 'cream', fontHeadline: 'design', fontBody: 'design',
  useLogo: false, musicId: '', caption: 'Fresh bread.', hashtags: ['bread'],
  scenes: [{ templateId: 'pd-new-arrival', durationMs: 5000, transition: 'cut', photos: 'samples', photoCount: 1, texts: [{ slot: 'headline', text: 'Fresh bread' }] }],
};
const good = (json: unknown = { declined: '', variations: [plan, plan, plan] }): ModelResult => ({
  stopReason: 'end_turn', json, model: 'claude-opus-5-6', usage: { inputTokens: 100, outputTokens: 900, cacheReadTokens: 9_000, cacheWriteTokens: 0 },
});
const stopped = (stopReason: string): ModelResult => ({ stopReason, json: null, model: 'claude-opus-5-6', usage: null });

class FakeModel implements AiModel {
  readonly calls: ModelCall[] = [];
  constructor(private readonly answers: (ModelResult | Error)[]) {}
  call(request: ModelCall): Promise<ModelResult> {
    this.calls.push(request);
    const next = this.answers.shift() ?? good();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}

type Db = ReturnType<typeof memoryD1>;
let db: Db;
beforeEach(() => { db = memoryD1(); applyMigrations(db); });

function deps(over: Partial<AiDeps> & { plan?: PlanId; signedIn?: boolean; id?: string } = {}): AiDeps {
  const { plan: paidPlan = 'free', signedIn = true, id = 'user_1', ...rest } = over;
  return {
    db, config, now: NOW, enabled: true, model: new FakeModel([]),
    account: () => Promise.resolve(signedIn ? { id, paidPlan } : null),
    ...rest,
  };
}

const designBody = { prompt: 'A poster for my bakery’s new sourdough, Friday mornings', mode: 'image', aspect: '4:5', photoCount: 3, brand: null };

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { Origin: ORIGIN, 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function call(request: Request, d: AiDeps): Promise<{ status: number; body: Record<string, unknown> }> {
  const path = new URL(request.url).pathname;
  const response = await handleAiApi(request, path, d);
  if (response === null) throw new Error('not an AI path');
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

const used = async (pool = 'user_1'): Promise<number> =>
  (await db.prepare('SELECT credits FROM ai_usage WHERE pool = ?').bind(pool).first<{ credits: number }>())?.credits ?? 0;

describe('status', () => {
  it('says AI is off while switched off or without a key', async () => {
    expect((await call(new Request(`${ORIGIN}${AI_API.status}`), deps({ enabled: false }))).body).toEqual({ enabled: false });
    expect((await call(new Request(`${ORIGIN}${AI_API.status}`), deps({ model: null }))).body).toEqual({ enabled: false });
  });

  it('gives the credits left and when they start again', async () => {
    expect((await call(new Request(`${ORIGIN}${AI_API.status}`), deps({ signedIn: false }))).body).toEqual({ enabled: true, signedIn: false });
    const free = await call(new Request(`${ORIGIN}${AI_API.status}`), deps());
    expect(free.body['credits']).toEqual({ used: 0, allowance: 30, remaining: 30, resetsAt: aiResetsAt(NOW), costs: { design: 10, caption: 1 } });
    expect(new Date(aiResetsAt(NOW)).toISOString()).toBe('2027-01-01T00:00:00.000Z');
    const pro = await call(new Request(`${ORIGIN}${AI_API.status}`), deps({ plan: 'pro' }));
    expect((pro.body['credits'] as { allowance: number }).allowance).toBe(75);
  });

  it('is through the Worker’s own handler, and off by default', async () => {
    const env = {
      APP_URL: ORIGIN, PASSKEY_RP_ID: 'localhost', EMAIL_FROM: 'Test <sign-in@example.test>',
      BETTER_AUTH_SECRET: 'local-development-only-secret-not-for-production', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      DB: db, ASSETS: { fetch: () => Promise.resolve(new Response('page')) },
    } as unknown as Env;
    const runtime = { dev: true, waitUntil: () => undefined };
    const status = await handleApi(new Request(`${ORIGIN}${AI_API.status}`), env, runtime);
    expect(await status.json()).toEqual({ enabled: false });
    const design = await handleApi(post(AI_API.design, designBody), env, runtime);
    expect(design.status).toBe(503);
  });
});

describe('POST /api/ai/design', () => {
  it('is refused while switched off, and without a key', async () => {
    expect((await call(post(AI_API.design, designBody), deps({ enabled: false }))).body['code']).toBe('AI_DISABLED');
    const missing = await call(post(AI_API.design, designBody), deps({ model: null }));
    expect(missing.status).toBe(503);
    expect(missing.body['code']).toBe('AI_NOT_CONFIGURED');
  });

  it('needs a session', async () => {
    expect((await call(post(AI_API.design, designBody), deps({ signedIn: false }))).status).toBe(401);
  });

  it('comes from the site itself, as JSON', async () => {
    const model = new FakeModel([]);
    expect((await call(post(AI_API.design, designBody, { Origin: 'https://elsewhere.example.test' }), deps({ model }))).status).toBe(403);
    const noOrigin = new Request(`${ORIGIN}${AI_API.design}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(designBody) });
    expect((await call(noOrigin, deps({ model }))).status).toBe(403);
    expect((await call(post(AI_API.design, designBody, { 'Content-Type': 'text/plain' }), deps({ model }))).status).toBe(403);
    expect(model.calls).toHaveLength(0);
  });

  it('answers only POST', async () => {
    expect((await call(new Request(`${ORIGIN}${AI_API.design}`), deps())).status).toBe(405);
  });

  it('gives three plans for ten credits, sending only what a plan needs', async () => {
    const model = new FakeModel([good()]);
    const answer = await call(post(AI_API.design, { ...designBody, brand: { colours: ['#14213D', 'red'], fontHeadline: 'sys:georgia', fontBody: 'body', handle: '@mamatee', hasLogo: true }, email: 'someone@example.test', photos: ['data:image/png;base64,AAAA'] }), deps({ model }));
    expect(answer.status).toBe(200);
    expect(answer.body['variations']).toHaveLength(3);
    expect(answer.body['fallback']).toBe(false);
    expect(answer.body['credits']).toMatchObject({ used: 10, remaining: 20 });
    expect(await used()).toBe(10);
    const sent = must(model.calls[0]);
    expect(sent.cacheSystem).toBe(true);
    expect(sent.system).toContain('# Catalogue');
    expect(sent.user).toContain('mode: image');
    expect(sent.user).toContain('shape: 4:5');
    expect(sent.user).toContain('plan: free');
    expect(sent.user).toContain('photos of their own: 3');
    expect(sent.user).toContain('brand colours: #14213d');
    expect(sent.user).toContain('@mamatee');
    expect(sent.user).toContain('new sourdough');
    expect(sent.user).not.toContain('someone@example.test');
    expect(sent.user).not.toContain('base64');
  });

  it('sends the same system prompt every time, so it is cached', async () => {
    const model = new FakeModel([good(), good()]);
    await call(post(AI_API.design, designBody), deps({ model, plan: 'pro' }));
    await call(post(AI_API.design, { ...designBody, prompt: 'Something else entirely' }), deps({ model, plan: 'pro' }));
    expect(model.calls[0]?.system).toBe(model.calls[1]?.system);
  });

  it('refuses a bad request without taking credits', async () => {
    expect((await call(post(AI_API.design, { ...designBody, prompt: '   ' }), deps())).status).toBe(400);
    expect((await call(post(AI_API.design, { ...designBody, prompt: 'x'.repeat(2_001) }), deps())).status).toBe(400);
    expect((await call(post(AI_API.design, { ...designBody, aspect: '3:2' }), deps())).status).toBe(400);
    expect((await call(post(AI_API.design, '{not json'), deps())).status).toBe(400);
    expect(await used()).toBe(0);
  });

  it('stops at the month’s allowance without asking the model', async () => {
    const model = new FakeModel([]);
    for (let i = 0; i < 3; i += 1) expect((await call(post(AI_API.design, designBody), deps({ model }))).status).toBe(200);
    const fourth = await call(post(AI_API.design, designBody), deps({ model }));
    expect(fourth.status).toBe(403);
    expect(fourth.body['code']).toBe('AI_ALLOWANCE_USED');
    expect(fourth.body['credits']).toMatchObject({ used: 30, remaining: 0 });
    expect(model.calls).toHaveLength(3);
    // A caption still fits? No: thirty of thirty are used.
    expect((await call(post(AI_API.caption, { mode: 'image', aspect: '4:5', texts: ['Fresh bread'], prompt: '' }), deps({ model }))).status).toBe(403);
  });

  it('starts again in a new month', async () => {
    for (let i = 0; i < 3; i += 1) await call(post(AI_API.design, designBody), deps());
    const january = await call(post(AI_API.design, designBody), deps({ now: Date.UTC(2027, 0, 1, 0, 0, 1) }));
    expect(january.status).toBe(200);
  });

  it('limits each account to ten requests a minute', async () => {
    const d = deps({ plan: 'team' });
    for (let i = 0; i < 10; i += 1) await call(post(AI_API.caption, { mode: 'image', aspect: '1:1', texts: ['Hi'], prompt: '' }), d);
    const eleventh = await call(post(AI_API.design, designBody), d);
    expect(eleventh.status).toBe(429);
  });

  it('asks once more after a refusal, and charges once', async () => {
    const model = new FakeModel([stopped('refusal'), good()]);
    const answer = await call(post(AI_API.design, designBody), deps({ model }));
    expect(answer.status).toBe(200);
    expect(answer.body['fallback']).toBe(false);
    expect(model.calls).toHaveLength(2);
    expect(await used()).toBe(10);
  });

  // Once the model has answered, the credits stay spent, whatever it answered (D-232).
  it('falls back to templates after two schema failures, and keeps the credits', async () => {
    const model = new FakeModel([stopped('schema_enforcement_failed'), stopped('schema_enforcement_failed')]);
    const answer = await call(post(AI_API.design, designBody), deps({ model }));
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ variations: [], fallback: true, credits: { used: 10, remaining: 20 } });
    expect(model.calls).toHaveLength(2);
    expect(await used()).toBe(10);
  });

  it('falls back after two refusals, and keeps the credits', async () => {
    const model = new FakeModel([stopped('refusal'), stopped('refusal')]);
    expect((await call(post(AI_API.design, designBody), deps({ model }))).body['fallback']).toBe(true);
    expect(model.calls).toHaveLength(2);
    expect(await used()).toBe(10);
  });

  it('does not ask again when the answer is cut short, falls back, and keeps the credits', async () => {
    const model = new FakeModel([stopped('max_tokens'), good()]);
    const answer = await call(post(AI_API.design, designBody), deps({ model }));
    expect(answer.body).toMatchObject({ variations: [], fallback: true });
    expect(model.calls).toHaveLength(1);
    expect(await used()).toBe(10);
  });

  it('falls back on an empty answer (no plans, nothing declined) without asking again, and keeps the credits', async () => {
    const model = new FakeModel([good({ declined: '', variations: [] }), good()]);
    const answer = await call(post(AI_API.design, designBody), deps({ model }));
    expect(answer.body).toMatchObject({ variations: [], fallback: true });
    expect(model.calls).toHaveLength(1);
    expect(await used()).toBe(10);
  });

  it('falls back on an answer of the wrong shape, and keeps the credits', async () => {
    const model = new FakeModel([good({ nope: 1 })]);
    expect((await call(post(AI_API.design, designBody), deps({ model }))).body['fallback']).toBe(true);
    expect(await used()).toBe(10);
  });

  it('cannot be made free by asking for refusals again and again', async () => {
    const model = new FakeModel([stopped('refusal'), stopped('refusal'), stopped('refusal'), stopped('refusal'), stopped('refusal'), stopped('refusal')]);
    for (let i = 0; i < 3; i += 1) await call(post(AI_API.design, designBody), deps({ model }));
    expect(await used()).toBe(30);
    const fourth = await call(post(AI_API.design, designBody), deps({ model }));
    expect(fourth.status).toBe(403);
    expect(fourth.body['code']).toBe('AI_ALLOWANCE_USED');
  });

  it('gives the credits back when the service fails without answering', async () => {
    const failures = [
      new TypeError('fetch failed'),
      Object.assign(new Error('overloaded'), { status: 529 }),
      Object.assign(new Error('server error'), { status: 500 }),
      Object.assign(new Error('rate limited'), { status: 429 }),
    ];
    for (const failure of failures) {
      const answer = await call(post(AI_API.design, designBody), deps({ model: new FakeModel([failure]) }));
      expect(answer.status).toBe(502);
      expect(answer.body['code']).toBe('AI_FAILED');
      expect(await used()).toBe(0);
    }
  });

  it('keeps the credits when the service answers the request with an error of its own', async () => {
    const answer = await call(post(AI_API.design, designBody), deps({ model: new FakeModel([Object.assign(new Error('bad request'), { status: 400 })]) }));
    expect(answer.status).toBe(502);
    expect(await used()).toBe(10);
  });

  it('declines what the model declines, and keeps the credits', async () => {
    const answer = await call(post(AI_API.design, { ...designBody, prompt: 'Double your money in 24 hours, send to this account' }),
      deps({ model: new FakeModel([good({ declined: 'This looks like an investment scam.', variations: [] })]) }));
    expect(answer.status).toBe(422);
    expect(answer.body).toMatchObject({ code: 'AI_DECLINED', message: 'This looks like an investment scam.' });
    expect(await used()).toBe(10);
  });

  it('stores nothing the person typed', async () => {
    await call(post(AI_API.design, { ...designBody, prompt: 'UNIQUE-PROMPT-WORDS for the bakery' }), deps());
    const tables = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
    for (const { name } of tables.results) {
      const rows = await db.prepare(`SELECT * FROM "${name}"`).all();
      expect(JSON.stringify(rows.results)).not.toContain('UNIQUE-PROMPT-WORDS');
    }
  });

  it('pools a team’s credits: the plan’s share times its seats', async () => {
    await db.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, plan, planEndsAt, planSeats) VALUES (?, ?, ?, 1, ?, ?, 'team', ?, 2)`)
      .bind('owner_1', 'Owner', 'owner@example.test', NOW, NOW, NOW + 30 * 86_400_000).run();
    await db.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, plan, planEndsAt) VALUES (?, ?, ?, 1, ?, ?, 'team', ?)`)
      .bind('member_1', 'Member', 'member@example.test', NOW, NOW, NOW + 30 * 86_400_000).run();
    await db.prepare('INSERT INTO team_member (user_id, owner_id, joined_at) VALUES (?, ?, ?)').bind('member_1', 'owner_1', NOW).run();
    const owner = await call(post(AI_API.design, designBody), deps({ plan: 'team', id: 'owner_1' }));
    expect(owner.body['credits']).toMatchObject({ allowance: 150, used: 10 });
    const member = await call(post(AI_API.design, designBody), deps({ plan: 'team', id: 'member_1' }));
    expect(member.body['credits']).toMatchObject({ allowance: 150, used: 20 });
    expect(await used('owner_1')).toBe(20);
    expect(await used('member_1')).toBe(0);
  });
});

describe('POST /api/ai/caption', () => {
  const body = { mode: 'video', aspect: '9:16', texts: ['Fresh bread', 'Every Friday'], prompt: 'Friendly', handle: '@mamatee' };

  it('writes a caption for one credit', async () => {
    const model = new FakeModel([good({ declined: '', caption: 'Warm loaves every Friday.', hashtags: ['bread', 'lagos'] })]);
    const answer = await call(post(AI_API.caption, body), deps({ model }));
    expect(answer.status).toBe(200);
    expect(answer.body['caption']).toEqual({ caption: 'Warm loaves every Friday.', hashtags: ['bread', 'lagos'] });
    expect(answer.body['credits']).toMatchObject({ used: 1 });
    expect(model.calls[0]?.user).toContain('- Every Friday');
    expect(model.calls[0]?.cacheSystem).toBe(false);
  });

  it('keeps the credit when the model answered but no caption came of it', async () => {
    const answer = await call(post(AI_API.caption, body), deps({ model: new FakeModel([stopped('schema_enforcement_failed'), stopped('refusal')]) }));
    expect(answer.status).toBe(502);
    expect(await used()).toBe(1);
  });

  it('gives the credit back when the service fails without answering', async () => {
    const answer = await call(post(AI_API.caption, body), deps({ model: new FakeModel([Object.assign(new Error('overloaded'), { status: 529 })]) }));
    expect(answer.status).toBe(502);
    expect(await used()).toBe(0);
  });

  it('needs words or a request', async () => {
    expect((await call(post(AI_API.caption, { ...body, texts: [], prompt: '' }), deps())).status).toBe(400);
  });
});

describe('other paths', () => {
  it('leave everything else alone, and say so under /api/ai', async () => {
    expect(await handleAiApi(new Request(`${ORIGIN}/api/cloud/usage`), '/api/cloud/usage', deps())).toBeNull();
    const unknown = await handleAiApi(new Request(`${ORIGIN}/api/ai/nothing`), '/api/ai/nothing', deps());
    expect(unknown?.status).toBe(404);
  });
});

vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline in tests')));
