import { AI_API } from '../../src/ai/api';
import {
  CAPTION_SYSTEM_PROMPT, CHANGE_SYSTEM_PROMPT, DESIGN_SYSTEM_PROMPT, captionUserMessage, changeUserMessage, designUserMessage,
  parseCaptionRequest, parseChangeRequest, parseDesignRequest,
} from '../../src/ai/prompt';
import { CAPTION_RESPONSE_SCHEMA, CHANGE_RESPONSE_SCHEMA, PLAN_RESPONSE_SCHEMA } from '../../src/ai/schema';
import { aiCost, type AiAction, type AiAllowanceOverrides } from '../../src/plans/aiAllowance';
import type { PlanId } from '../../src/plans/catalogue';
import { tierOfPlan } from '../../src/plans/limits';
import type { AppConfig } from '../config';
import type { D1Database } from '../env';
import { readCapped } from '../cloud/routes';
import { API_LIMITS, takeApiAllowance } from '../rateLimit';
import type { AiModel, ModelCall, ModelResult } from './model';
import { creditsReport, creditsUsed, poolOf, returnCredits, takeCredits, type AiPool } from './usage';

/**
 * The AI API (D-230): "Describe your design", "Write a caption" and
 * "Change it by asking" (D-238).
 *
 *   GET  /api/ai/status    whether AI is on, and the account's credits this month
 *   POST /api/ai/design    three design plans for a description   (10 credits)
 *   POST /api/ai/caption   a caption for a design                 (1 credit)
 *   POST /api/ai/change    the open design's plan, changed        (3 credits)
 *
 * Off unless the Worker has both `AI_DESIGN_ENABLED=1` and a key; while off,
 * status says so and the studio shows nothing of it. Each POST needs a
 * signed-in session, comes from the site itself as JSON, and is limited per
 * account a minute; then its credits are taken from the month's allowance.
 *
 * The model is asked once, and once more when it refuses or its answer does
 * not match the schema. If the second try fails too, or the answer is cut
 * short or empty, a design request is told to fall back to templates (the
 * studio picks the best ones for the purpose). Once the model has answered,
 * whatever it answered, the credits are kept (D-232): otherwise a request
 * written to be refused, or to run out of room, would be free, and the
 * allowance would not cap what is spent. They are given back only when the
 * service failed without answering: no connection, a 5xx, 429 or overloaded.
 * A request the model declines as deceptive or harmful is answered 422 and
 * its credits are kept too.
 *
 * Nothing the person sends is stored or logged: only the credit count.
 */

export type AiDeps = {
  readonly db: D1Database;
  readonly config: AppConfig;
  readonly now: number;
  /** `AI_DESIGN_ENABLED` is "1". */
  readonly enabled: boolean;
  /** The model, or null when no key is set. */
  readonly model: AiModel | null;
  readonly account: () => Promise<{ readonly id: string; readonly paidPlan: PlanId } | null>;
  /** The admin's own numbers (D-242), when set; the defaults otherwise. */
  readonly overrides?: AiAllowanceOverrides;
  /** Which of the three the admin has on (D-242); all, when left out. `enabled` still has to be true. */
  readonly features?: Readonly<Record<'design' | 'caption' | 'change', boolean>>;
};

const MAX_BODY_BYTES = 16 * 1024;
const DESIGN_MAX_TOKENS = 16_000;
const CAPTION_MAX_TOKENS = 4_000;
const CHANGE_MAX_TOKENS = 12_000;
/** Stop reasons that mean "try once more" (D-232): never max_tokens, which a request can be written to reach. */
export const RETRY_ON: ReadonlySet<string> = new Set(['refusal', 'schema_enforcement_failed']);

/**
 * Whether a thrown error means the service failed without answering, so
 * nothing was made and the credits go back (D-232): no connection or a
 * timeout (no status), 429, 5xx, or overloaded (529).
 */
export function serviceFailed(error: unknown): boolean {
  const status = error !== null && typeof error === 'object' ? (error as { status?: unknown }).status : undefined;
  if (typeof status !== 'number') return true;
  return status === 429 || status >= 500;
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response => json({ code, message, ...extra }, status);

function fromSite(request: Request, config: AppConfig): boolean {
  const origin = request.headers.get('Origin');
  if (origin === null || !config.origins.includes(origin)) return false;
  return (request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json');
}

async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const bytes = await readCapped(request, MAX_BODY_BYTES);
  if (bytes === null) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

type Usable = { readonly ok: true; readonly answer: Record<string, unknown> } | { readonly ok: false };

/** An answer that ended normally and has the shape asked for; anything else is a failure. */
function usable(result: ModelResult, shape: (answer: Record<string, unknown>) => boolean): Usable {
  if (result.stopReason !== 'end_turn' || result.json === null || typeof result.json !== 'object' || Array.isArray(result.json)) return { ok: false };
  const answer = result.json as Record<string, unknown>;
  return shape(answer) ? { ok: true, answer } : { ok: false };
}

/**
 * Asks, and asks once more only on a refusal or a schema failure. An answer
 * cut short (max_tokens) or complete but empty is not asked again: the
 * caller falls back, and the credits stay spent (D-232).
 */
async function askTwice(model: AiModel, call: ModelCall, shape: (answer: Record<string, unknown>) => boolean): Promise<Usable> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await model.call(call);
    const checked = usable(result, shape);
    if (checked.ok) return checked;
    if (result.stopReason === null || !RETRY_ON.has(result.stopReason)) break;
  }
  return { ok: false };
}

/** Plans, or a reason to decline; an answer with neither is unusable, and falls back without a refund (D-232). */
const isDesignAnswer = (a: Record<string, unknown>): boolean =>
  typeof a['declined'] === 'string' && Array.isArray(a['variations']) && (a['variations'].length > 0 || a['declined'].trim().length > 0);
const isCaptionAnswer = (a: Record<string, unknown>): boolean => typeof a['declined'] === 'string' && typeof a['caption'] === 'string' && Array.isArray(a['hashtags']);
/** A changed plan with at least one scene, or a reason to decline (D-238). */
const isChangeAnswer = (a: Record<string, unknown>): boolean => {
  if (typeof a['declined'] !== 'string') return false;
  if (a['declined'].trim().length > 0) return true;
  const plan = a['plan'];
  return plan !== null && typeof plan === 'object' && !Array.isArray(plan) && Array.isArray((plan as Record<string, unknown>)['scenes'])
    && ((plan as Record<string, unknown>)['scenes'] as unknown[]).length > 0;
};

/** The model's call for each action: its prompt, schema, room to answer and shape of a usable answer. */
function callFor(action: AiAction, value: unknown): { readonly call: ModelCall; readonly shape: (answer: Record<string, unknown>) => boolean } {
  if (action === 'design') {
    return {
      call: { system: DESIGN_SYSTEM_PROMPT, cacheSystem: true, schema: PLAN_RESPONSE_SCHEMA, maxTokens: DESIGN_MAX_TOKENS, user: designUserMessage(value as Parameters<typeof designUserMessage>[0]) },
      shape: isDesignAnswer,
    };
  }
  if (action === 'change') {
    return {
      call: { system: CHANGE_SYSTEM_PROMPT, cacheSystem: true, schema: CHANGE_RESPONSE_SCHEMA, maxTokens: CHANGE_MAX_TOKENS, user: changeUserMessage(value as Parameters<typeof changeUserMessage>[0]) },
      shape: isChangeAnswer,
    };
  }
  return {
    call: { system: CAPTION_SYSTEM_PROMPT, cacheSystem: false, schema: CAPTION_RESPONSE_SCHEMA, maxTokens: CAPTION_MAX_TOKENS, user: captionUserMessage(value as Parameters<typeof captionUserMessage>[0]) },
    shape: isCaptionAnswer,
  };
}

type Spend = { readonly pool: AiPool; readonly cost: number; readonly used: number };

/** Answers a path under /api/ai, or null for any other path. */
export async function handleAiApi(request: Request, path: string, deps: AiDeps): Promise<Response | null> {
  if (path !== '/api/ai' && !path.startsWith('/api/ai/')) return null;
  const overrides = deps.overrides ?? {};
  const features = deps.features ?? { design: true, caption: true, change: true };
  const on = deps.enabled && deps.model !== null && (features.design || features.caption || features.change);

  if (path === AI_API.status) {
    if (request.method !== 'GET') return refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.');
    if (!on) return json({ enabled: false });
    const account = await deps.account();
    if (account === null) return json({ enabled: true, signedIn: false, features });
    const pool = await poolOf(deps.db, account, deps.now, overrides);
    return json({ enabled: true, signedIn: true, features, credits: creditsReport(await creditsUsed(deps.db, pool.pool, deps.now), pool, deps.now, overrides) });
  }

  const action: AiAction | null = path === AI_API.design ? 'design' : path === AI_API.caption ? 'caption' : path === AI_API.change ? 'change' : null;
  if (action === null) return refuse(404, 'NOT_FOUND', 'There is nothing here.');
  if (request.method !== 'POST') return refuse(405, 'METHOD_NOT_ALLOWED', 'Not like that.');
  if (!deps.enabled || !features[action]) return refuse(503, 'AI_DISABLED', 'AI design is not switched on.');
  if (deps.model === null) return refuse(503, 'AI_NOT_CONFIGURED', 'AI design is not set up yet.');
  const model = deps.model;
  const account = await deps.account();
  if (account === null) return refuse(401, 'UNAUTHORIZED', 'Sign in to use AI design.');
  if (!fromSite(request, deps.config)) return refuse(403, 'FORBIDDEN', 'Requests come from the studio only.');
  const verdict = await takeApiAllowance(deps.db, API_LIMITS.aiDesign, account.id, deps.now);
  if (!verdict.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
  }
  const body = await jsonBody(request);
  if (body === null) return refuse(400, 'BAD_REQUEST', 'Send the request as JSON, under 16 KB.');

  const tier = tierOfPlan(account.paidPlan);
  const parsed = action === 'design' ? parseDesignRequest(body, tier) : action === 'change' ? parseChangeRequest(body, tier) : parseCaptionRequest(body);
  if (!parsed.ok) return refuse(400, 'BAD_REQUEST', parsed.message);

  const pool = await poolOf(deps.db, account, deps.now, overrides);
  const cost = aiCost(action, overrides);
  const taken = await takeCredits(deps.db, pool, cost, deps.now);
  if (taken === null) {
    const report = creditsReport(await creditsUsed(deps.db, pool.pool, deps.now), pool, deps.now, overrides);
    return refuse(403, 'AI_ALLOWANCE_USED', 'You have used this month’s AI credits. They start again on the first of the month.', { credits: report });
  }
  const spend: Spend = { pool, cost, used: taken };
  const report = (used: number): ReturnType<typeof creditsReport> => creditsReport(used, pool, deps.now, overrides);
  const giveBack = async (): Promise<number> => returnCredits(deps.db, spend.pool, spend.cost, deps.now);

  let result: Usable;
  try {
    const { call, shape } = callFor(action, parsed.value);
    result = await askTwice(model, call, shape);
  } catch (error: unknown) {
    console.error(`AI ${action} request failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    if (serviceFailed(error)) {
      // The service could not be reached, or was busy or broken: nothing was made, so nothing is charged.
      const used = await giveBack();
      return refuse(502, 'AI_FAILED', 'The AI service did not answer. Try again in a moment; no credits were used.', { credits: report(used) });
    }
    return refuse(502, 'AI_FAILED', 'The AI service could not take this request. Try again in a moment.', { credits: report(spend.used) });
  }

  // The model answered, so the credits stay spent, whatever it answered (D-232).
  if (!result.ok) {
    if (action === 'design') return json({ variations: [], fallback: true, credits: report(spend.used) });
    if (action === 'change') return refuse(502, 'AI_FAILED', 'We could not make that change. Nothing was changed. Try saying it another way.', { credits: report(spend.used) });
    return refuse(502, 'AI_FAILED', 'Could not write a caption this time. Try again with other words on the design.', { credits: report(spend.used) });
  }
  const declined = String(result.answer['declined']).trim();
  if (declined.length > 0) {
    return refuse(422, 'AI_DECLINED', declined.slice(0, 300), { credits: report(spend.used) });
  }
  if (action === 'design') {
    return json({ variations: result.answer['variations'], fallback: false, credits: report(spend.used) });
  }
  if (action === 'change') {
    // The studio checks the plan as it checks a new one (validatePlan) before anything in the design changes.
    return json({ plan: result.answer['plan'], credits: report(spend.used) });
  }
  return json({ caption: { caption: result.answer['caption'], hashtags: result.answer['hashtags'] }, credits: report(spend.used) });
}
