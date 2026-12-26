import type { Aspect, Palette } from '@/core/types';
import type { CaptionResponse, DesignPlan } from './schema';
import type { BrandSummary } from './prompt';

/**
 * The AI API's addresses (D-230), shared by the studio and the Worker
 * (server/ai/routes.ts), and the studio's side of each call.
 *
 * Every call survives the API not being there — before the Worker is
 * deployed, or while AI is switched off — by saying AI is off, so the studio
 * shows nothing of it.
 */
export const AI_API = {
  /** GET: whether AI is on, and the account's credits this month. */
  status: '/api/ai/status',
  /** POST: three design plans for a description. */
  design: '/api/ai/design',
  /** POST: a caption for a design. */
  caption: '/api/ai/caption',
  /** POST: the open design's plan, changed as the person asked (D-238). */
  change: '/api/ai/change',
} as const;

/** The longest description or caption request, in characters. */
export const MAX_PROMPT_CHARS = 2_000;
/** The words on a design sent for a caption: at most this many, each at most so long. */
export const MAX_CAPTION_TEXTS = 20;
export const MAX_CAPTION_TEXT_CHARS = 200;
/** The longest "Change it by asking" request, in characters (D-238). */
export const MAX_CHANGE_CHARS = 1_000;
/** The most scenes a described design may have: a video can grow past the eight a new one starts with. */
export const MAX_CHANGE_SCENES = 20;

export type AiCredits = {
  readonly used: number;
  readonly allowance: number;
  readonly remaining: number;
  /** When the count starts again, ms since 1970. */
  readonly resetsAt: number;
  /** What one use of each takes. */
  readonly costs: { readonly design: number; readonly caption: number; readonly change: number };
};

/** Which of the three the admin has on (D-242). */
export type AiFeatures = { readonly design: boolean; readonly caption: boolean; readonly change: boolean };

export const ALL_AI_FEATURES: AiFeatures = { design: true, caption: true, change: true };

export type AiStatus =
  | { readonly enabled: false }
  | { readonly enabled: true; readonly signedIn: false; readonly features: AiFeatures }
  | { readonly enabled: true; readonly signedIn: true; readonly features: AiFeatures; readonly credits: AiCredits };

export type DesignAnswer =
  /** `fallback`: the model could not plan this time; the studio offers templates instead, at no cost. */
  | { readonly ok: true; readonly variations: readonly DesignPlan[]; readonly fallback: boolean; readonly credits: AiCredits }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly credits?: AiCredits };

export type CaptionAnswer =
  | { readonly ok: true; readonly caption: CaptionResponse; readonly credits: AiCredits }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly credits?: AiCredits };

export type ChangeAnswer =
  | { readonly ok: true; readonly plan: DesignPlan; readonly credits: AiCredits }
  | { readonly ok: false; readonly code: string; readonly message: string; readonly credits?: AiCredits };

/**
 * What "Change it by asking" sends (D-238): the request, the open design
 * described as a plan, its colours now, the brand kit's summary and how many
 * photos of their own the person has. Never the photos, videos, sounds or logo.
 */
export type ChangeAsk = {
  readonly request: string;
  readonly plan: DesignPlan;
  readonly colours: Palette;
  readonly photoCount: number;
  readonly brand: BrandSummary | null;
};

export type DesignAsk = {
  readonly prompt: string;
  readonly mode: 'image' | 'video';
  readonly aspect: Aspect;
  readonly photoCount: number;
  readonly brand: BrandSummary | null;
};

export type CaptionAsk = {
  readonly prompt: string;
  readonly mode: 'image' | 'video';
  readonly aspect: Aspect;
  readonly texts: readonly string[];
  readonly handle: string;
};

const OFF: AiStatus = { enabled: false };

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  if (!(response.headers.get('Content-Type') ?? '').includes('application/json')) return null;
  try {
    const body = await response.json() as unknown;
    return body !== null && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function credits(value: unknown): AiCredits | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const c = value as Record<string, unknown>;
  const costs = (c['costs'] ?? {}) as Record<string, unknown>;
  const n = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return {
    used: n(c['used']), allowance: n(c['allowance']), remaining: n(c['remaining']), resetsAt: n(c['resetsAt']),
    costs: { design: n(costs['design']), caption: n(costs['caption']), change: n(costs['change']) },
  };
}

/** What the server says is on; a Worker from before D-242 sends none, which means all three. */
function features(value: unknown): AiFeatures {
  if (value === null || typeof value !== 'object') return ALL_AI_FEATURES;
  const f = value as Record<string, unknown>;
  return { design: f['design'] !== false, caption: f['caption'] !== false, change: f['change'] !== false };
}

export async function fetchAiStatus(fetcher: typeof fetch = fetch): Promise<AiStatus> {
  try {
    const response = await fetcher(AI_API.status, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!response.ok) return OFF;
    const body = await readJson(response);
    if (body?.['enabled'] !== true) return OFF;
    const on = features(body['features']);
    if (body['signedIn'] !== true) return { enabled: true, signedIn: false, features: on };
    const c = credits(body['credits']);
    return c === undefined ? OFF : { enabled: true, signedIn: true, features: on, credits: c };
  } catch {
    return OFF;
  }
}

const UNREACHABLE = { ok: false as const, code: 'UNREACHABLE', message: 'Could not reach the AI service. Check your connection and try again.' };

async function post(path: string, body: unknown, fetcher: typeof fetch): Promise<{ status: number; body: Record<string, unknown> } | null> {
  try {
    const response = await fetcher(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    const parsed = await readJson(response);
    return parsed === null ? null : { status: response.status, body: parsed };
  } catch {
    return null;
  }
}

function failure(body: Record<string, unknown>): { ok: false; code: string; message: string; credits?: AiCredits } {
  const c = credits(body['credits']);
  return {
    ok: false,
    code: typeof body['code'] === 'string' ? body['code'] : 'FAILED',
    message: typeof body['message'] === 'string' ? body['message'] : 'That did not work. Try again in a moment.',
    ...(c === undefined ? {} : { credits: c }),
  };
}

export async function askForDesigns(ask: DesignAsk, fetcher: typeof fetch = fetch): Promise<DesignAnswer> {
  const answer = await post(AI_API.design, ask, fetcher);
  if (answer === null) return UNREACHABLE;
  if (answer.status !== 200) return failure(answer.body);
  const c = credits(answer.body['credits']);
  const variations = answer.body['variations'];
  if (c === undefined || !Array.isArray(variations)) return failure({});
  return { ok: true, variations: variations as DesignPlan[], fallback: answer.body['fallback'] === true, credits: c };
}

export async function askForChange(ask: ChangeAsk, fetcher: typeof fetch = fetch): Promise<ChangeAnswer> {
  const answer = await post(AI_API.change, ask, fetcher);
  if (answer === null) return UNREACHABLE;
  if (answer.status !== 200) return failure(answer.body);
  const c = credits(answer.body['credits']);
  const plan = answer.body['plan'];
  if (c === undefined || plan === null || typeof plan !== 'object' || Array.isArray(plan)) return failure({});
  return { ok: true, plan: plan as DesignPlan, credits: c };
}

export async function askForCaption(ask: CaptionAsk, fetcher: typeof fetch = fetch): Promise<CaptionAnswer> {
  const answer = await post(AI_API.caption, ask, fetcher);
  if (answer === null) return UNREACHABLE;
  if (answer.status !== 200) return failure(answer.body);
  const c = credits(answer.body['credits']);
  const caption = answer.body['caption'];
  if (c === undefined || caption === null || typeof caption !== 'object') return failure({});
  const raw = caption as Record<string, unknown>;
  return {
    ok: true,
    caption: {
      declined: '',
      caption: typeof raw['caption'] === 'string' ? raw['caption'] : '',
      hashtags: Array.isArray(raw['hashtags']) ? raw['hashtags'].filter((t): t is string => typeof t === 'string') : [],
    },
    credits: c,
  };
}
