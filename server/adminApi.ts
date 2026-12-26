import { readJsonObject } from './jsonBody';
import { APIError } from 'better-auth/api';
import { parsePlan, type Plan } from '../src/entitlements/plan';
import { DEFAULT_CATALOGUE, OVERRIDE_KEYS, overrideProblem } from '../src/plans/catalogue';
import { RATES_ATTRIBUTION } from '../src/plans/currency';
import { CALCULATOR_RATE_RULES, calculatorRateProblem, customQuote, parseQuoteInput, type CalculatorRates } from '../src/plans/customQuote';
import { DAY_MS } from '../src/plans/trial';
import { Refusal, requireAdmin } from './admin';
import {
  getCalculatorRates, getUser, listQuotes, overview, saveQuote, searchUsers, setCalculatorRates, setPlan, userCounts, type UserRow,
} from './adminData';
import { ADMIN_PASSKEYS_WANTED, adminSecurityEmail, passkeysOf, readSignInMethod, recoveryCodeState, replaceRecoveryCodes } from './adminSecurity';
import { listAudit, recordAudit } from './audit';
import { FRESH_MINUTES, type Auth } from './auth';
import type { AppConfig } from './config';
import type { D1Database } from './env';
import type { EmailSender } from './email/send';
import {
  clearPriceOverride, getRates, listPriceOverrides, listTrials, loadCatalogue, refreshRates, setPriceOverride, setTrialEnd,
  trialListingFor,
} from './plans';
import { API_LIMITS, takeApiAllowance } from './rateLimit';
import { cancelRoute, listOrdersRoute, markPaidRoute, orderDetailRoute, refundRoute, type OrderAdminCall } from './adminOrders';
import { leaveTeam, membershipOf, syncTeam, teamOf } from './orders/team';
import {
  AI_FEATURES, COST_BOUNDS, MONTHLY_BOUNDS, clearAiSettings, costProblem, effectiveFeatures, effectiveNumbers, loadAiSettings,
  monthUseByPlan, monthlyProblem, saveAiSettings, type AiFeature, type AiSettings,
} from './ai/settings';
import { AI_CREDIT_COSTS, AI_MONTHLY_CREDITS, aiMonth, type AiAction } from '../src/plans/aiAllowance';
import { PLANS } from '../src/entitlements/plan';

/**
 * The admin console's API (D-189), under `/api/admin/`.
 *
 * Every route is on the list below, and anything else under `/api/admin/`
 * is 404, so nothing becomes reachable by accident. For each request, in
 * this order:
 *
 * 1. `requireAdmin` (D-187): no session is 401, anyone but an admin 403, and
 *    an admin not signed in with a passkey 403 too (D-189). The console's own
 *    check in the browser is only for what it shows.
 * 2. A limit per admin: reads and changes counted apart (server/rateLimit.ts).
 * 3. A change must come from the site itself (its Origin header) as JSON,
 *    so another site cannot make an admin's browser send one.
 * 4. A change or a deletion needs a passkey sign-in from the last 10
 *    minutes: the console then asks for the passkey again and tries again.
 *    Answered `403 SESSION_NOT_FRESH`.
 * 5. It is written to the audit log: who, what, the target, before and
 *    after, and when.
 *
 * Every answer is `Cache-Control: no-store` (the Worker's API headers).
 */

export type AdminDeps = {
  readonly db: D1Database;
  readonly auth: Auth;
  readonly config: AppConfig;
  readonly now: number;
  readonly fetch: typeof fetch;
  readonly ip: string | null;
  /** For telling an admin about a change to how they get in (D-189). */
  readonly sender: EmailSender;
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /**
   * What the Worker's variables allow for AI (D-242): whether each is "1" and
   * whether the key or binding is there. Never a value. All off when left out.
   */
  readonly aiServer?: AdminAiServer;
};

export type AdminAiServer = {
  /** AI_DESIGN_ENABLED is "1". */
  readonly designVariable: boolean;
  /** ANTHROPIC_API_KEY is set (yes or no only). */
  readonly designKey: boolean;
  /** CAPTIONS_ENABLED is "1". */
  readonly subtitlesVariable: boolean;
  /** The Workers AI binding is there. */
  readonly subtitlesBinding: boolean;
};

const AI_SERVER_OFF: AdminAiServer = { designVariable: false, designKey: false, subtitlesVariable: false, subtitlesBinding: false };

type Session = NonNullable<Awaited<ReturnType<Auth['api']['getSession']>>>;
type Admin = Session['user'];

type Call = {
  readonly request: Request;
  readonly deps: AdminDeps;
  readonly session: Session;
  readonly admin: Admin;
  readonly url: URL;
  /** The id in the path, for the routes that have one. */
  readonly id: string;
  readonly body: Record<string, unknown>;
};

type Handler = (call: Call) => Promise<Response>;

type Route = {
  readonly method: 'GET' | 'POST';
  /** `:id` stands for an account's id, or an order's under /orders. */
  readonly path: string;
  /** Changes or deletes something: needs a sign-in from the last 10 minutes. */
  readonly fresh: boolean;
  /** Open to a session from a recovery code, which must add a new passkey first (D-189). */
  readonly recovery?: boolean;
  readonly handle: Handler;
};

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

const refuse = (status: number, code: string, message: string, extra: Record<string, unknown> = {}): Response => json({ code, message, ...extra }, status);

/** An account id as Better Auth makes them: letters, digits, - and _. */
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A passkey sign-in from the last 10 minutes: an emailed code or a recovery code is never enough (D-189). */
function isFresh(session: Session, now: number): boolean {
  if (readSignInMethod(session.session) !== 'passkey') return false;
  const created = new Date(session.session.createdAt).getTime();
  return Number.isFinite(created) && now - created < FRESH_MINUTES * 60_000;
}

/** Facts about a plan for the audit log: never the person's details. */
function planFacts(user: UserRow): Record<string, string | number | null> {
  return { plan: user.storedPlan, planEndsAt: user.planEndsAt === null ? null : new Date(user.planEndsAt).toISOString(), planSeats: user.planSeats };
}

async function audit(call: Call, entry: { action: string; targetType?: string | null; targetId?: string | null; detail?: Record<string, string | number | boolean | null>; before?: Record<string, string | number | boolean | null> | null; after?: Record<string, string | number | boolean | null> | null }): Promise<void> {
  await recordAudit(call.deps.db, { ...entry, actorId: call.admin.id, ip: call.deps.ip }, call.deps.now);
}

/** Better Auth's own admin calls, as this admin, with this request's cookie. */
async function viaBetterAuth(run: () => Promise<unknown>): Promise<Response | null> {
  try {
    await run();
    return null;
  } catch (error) {
    if (error instanceof APIError) {
      const body = error.body as { code?: string; message?: string } | undefined;
      return refuse(error.statusCode, body?.code ?? 'REFUSED', body?.message ?? 'That could not be done.');
    }
    throw error;
  }
}

async function targetUser(call: Call): Promise<UserRow | Response> {
  const user = await getUser(call.deps.db, call.id, call.deps.now);
  return user ?? refuse(404, 'USER_NOT_FOUND', 'There is no account with that id.');
}

/* ── Reads ──────────────────────────────────────────────────────────────── */

const whoami: Handler = async (call) => {
  const [passkeys, codes] = await Promise.all([passkeysOf(call.deps.db, call.admin.id), recoveryCodeState(call.deps.db, call.admin.id)]);
  return json({
    id: call.admin.id,
    email: call.admin.email,
    role: 'admin',
    fresh: isFresh(call.session, call.deps.now),
    signInMethod: readSignInMethod(call.session.session),
    passkeys: passkeys.length,
    passkeysWanted: ADMIN_PASSKEYS_WANTED,
    recoveryCodesLeft: codes.left,
  });
};

/** The admin's own passkeys and recovery codes (D-189). */
const getSecurity: Handler = async (call) => {
  const [passkeys, codes] = await Promise.all([passkeysOf(call.deps.db, call.admin.id), recoveryCodeState(call.deps.db, call.admin.id)]);
  return json({ passkeys, passkeysWanted: ADMIN_PASSKEYS_WANTED, recoveryCodesLeft: codes.left, recoveryCodesCreatedAt: codes.createdAt });
};

/** Ten new recovery codes, replacing the old: shown this once, kept only as hashes. */
const newRecoveryCodes: Handler = async (call) => {
  const before = await recoveryCodeState(call.deps.db, call.admin.id);
  const codes = await replaceRecoveryCodes(call.deps.db, call.deps.config.secret, call.admin.id, call.deps.now);
  await audit(call, { action: 'admin.recovery-codes.created', targetType: 'user', targetId: call.admin.id, before: { left: before.left }, after: { left: codes.length } });
  call.deps.waitUntil(call.deps.sender.send(adminSecurityEmail(call.admin.email, 'recovery-codes-created', call.deps.now)).catch(() => undefined));
  return json({ codes, createdAt: call.deps.now }, 201);
};

const getOverview: Handler = async (call) => json({ overview: await overview(call.deps.db, call.deps.now), at: call.deps.now });

const getUsers: Handler = async (call) => {
  const q = call.url.searchParams.get('q') ?? '';
  const page = Number(call.url.searchParams.get('page') ?? '1');
  return json(await searchUsers(call.deps.db, q, page, call.deps.now));
};

const getUserDetail: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const [counts, trial, history, team, membership] = await Promise.all([
    userCounts(call.deps.db, user.id, call.deps.now),
    trialListingFor(call.deps.db, user.id, call.deps.now),
    listAudit(call.deps.db, { target: user.id, limit: 20 }),
    // Team seats (D-190): the team this account owns, or the one it is in.
    teamOf(call.deps.db, user.id, call.deps.now),
    membershipOf(call.deps.db, user.id),
  ]);
  // Looking at someone's account is recorded too.
  await audit(call, { action: 'admin.user.viewed', targetType: 'user', targetId: user.id });
  // Cloud storage does not exist yet: null is shown as "not yet".
  return json({ user, sessions: counts.sessions, passkeys: counts.passkeys, trial, storageUsedBytes: null, history: history.entries, team, membership });
};

const getTrials: Handler = async (call) => {
  const wanted = call.url.searchParams.get('state');
  const state = wanted === 'ended' || wanted === 'all' ? wanted : 'active';
  const page = Math.max(1, Math.floor(Number(call.url.searchParams.get('page') ?? '1')) || 1);
  const trials = await listTrials(call.deps.db, { state, now: call.deps.now, limit: 51, offset: (page - 1) * 50 });
  return json({ trials: trials.slice(0, 50), more: trials.length > 50, page, state });
};

const getPricing: Handler = async (call) => {
  const [catalogue, overrides, rates, calculator] = await Promise.all([
    loadCatalogue(call.deps.db),
    listPriceOverrides(call.deps.db),
    getRates(call.deps.db, call.deps.fetch, call.deps.now),
    getCalculatorRates(call.deps.db),
  ]);
  return json({
    defaults: DEFAULT_CATALOGUE,
    catalogue,
    overrides,
    keys: OVERRIDE_KEYS,
    rates: rates.rates,
    ratesStale: rates.stale,
    attribution: RATES_ATTRIBUTION,
    calculatorRates: calculator.rates,
    calculatorRatesUpdatedAt: calculator.updatedAt,
  });
};

const getQuotes: Handler = async (call) => json({ quotes: await listQuotes(call.deps.db) });

const getAuditLog: Handler = async (call) => {
  const p = call.url.searchParams;
  const time = (name: string): number | undefined => {
    const value = p.get(name);
    if (value === null || value === '') return undefined;
    const ms = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
    return Number.isFinite(ms) ? ms : undefined;
  };
  const page = Math.max(1, Math.floor(Number(p.get('page') ?? '1')) || 1);
  const from = time('from');
  const to = time('to');
  const result = await listAudit(call.deps.db, {
    action: (p.get('action') ?? '').trim().slice(0, 80),
    actor: (p.get('actor') ?? '').trim().slice(0, 200),
    target: (p.get('target') ?? '').trim().slice(0, 200),
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    limit: 50,
    offset: (page - 1) * 50,
  });
  return json({ ...result, page });
};

/* ── Changes to an account ──────────────────────────────────────────────── */

/** The largest change the admin console sends (the calculator rates are the biggest): well under this. */
const ADMIN_BODY_MAX = 64 * 1024;

const MAX_SEATS = 100_000;

const changePlan: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const b = call.body;
  const plan: Plan | null = b['plan'] === 'free' || b['plan'] === 'pro' || b['plan'] === 'team' ? parsePlan(b['plan']) : null;
  if (plan === null) return refuse(400, 'BAD_PLAN', 'Choose Free, Pro or Team.');
  let seats: number | null = null;
  if (plan === 'team') {
    const given = b['seats'];
    if (typeof given !== 'number' || !Number.isInteger(given) || given < 1 || given > MAX_SEATS) {
      return refuse(400, 'BAD_SEATS', 'A team needs a whole number of people, from 1.');
    }
    seats = given;
  }
  let endsAt: number | null = null;
  if (plan !== 'free' && b['endsAt'] !== null && b['endsAt'] !== undefined && b['endsAt'] !== '') {
    const parsed = typeof b['endsAt'] === 'string' ? Date.parse(b['endsAt']) : Number.NaN;
    if (!Number.isFinite(parsed)) return refuse(400, 'BAD_DATE', 'That end date cannot be read.');
    if (parsed <= call.deps.now) return refuse(400, 'BAD_DATE', 'The end date must be in the future.');
    endsAt = parsed;
  }
  const before = planFacts(user);
  // A plan of their own takes a team member off the team (D-190); an owner's members follow the owner's plan.
  const leftTeam = await leaveTeam(call.deps.db, user.id, call.deps.now, { keepPlan: true }) !== null;
  await setPlan(call.deps.db, user.id, { plan, seats, endsAt }, call.deps.now);
  const members = await syncTeam(call.deps.db, user.id, call.deps.now);
  const after = await getUser(call.deps.db, user.id, call.deps.now);
  await audit(call, {
    action: 'admin.user.plan-changed', targetType: 'user', targetId: user.id, before, after: after ? planFacts(after) : null,
    ...(leftTeam || members > 0 ? { detail: { leftTeam, membersUpdated: members } } : {}),
  });
  return json({ user: after });
};

const changeTrial: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const trial = await trialListingFor(call.deps.db, user.id, call.deps.now);
  if (trial === null) return refuse(404, 'NO_TRIAL', 'This account has not had a trial.');
  const now = call.deps.now;
  let endsAt: number;
  if (call.body['action'] === 'extend') {
    const days = call.body['days'];
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > 90) return refuse(400, 'BAD_DAYS', 'Extend by 1 to 90 days.');
    endsAt = Math.max(trial.endsAt, now) + days * DAY_MS;
  } else if (call.body['action'] === 'end') {
    if (trial.state !== 'active') return refuse(409, 'TRIAL_NOT_ACTIVE', 'This trial has already ended.');
    endsAt = now;
  } else {
    return refuse(400, 'BAD_ACTION', 'Extend or end the trial.');
  }
  await setTrialEnd(call.deps.db, user.id, endsAt, now);
  await audit(call, {
    action: call.body['action'] === 'end' ? 'admin.trial.ended' : 'admin.trial.extended',
    targetType: 'user',
    targetId: user.id,
    before: { trialEndsAt: new Date(trial.endsAt).toISOString() },
    after: { trialEndsAt: new Date(endsAt).toISOString() },
  });
  return json({ trial: await trialListingFor(call.deps.db, user.id, now) });
};

const suspend: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const reason = typeof call.body['reason'] === 'string' ? call.body['reason'].trim() : '';
  if (reason === '' || reason.length > 500) return refuse(400, 'BAD_REASON', 'Give a reason, up to 500 characters.');
  if (user.id === call.admin.id) return refuse(400, 'SELF', 'You cannot suspend your own account.');
  const refused = await viaBetterAuth(() => call.deps.auth.api.banUser({ body: { userId: user.id, banReason: reason }, headers: call.request.headers }));
  if (refused) return refused;
  await audit(call, { action: 'admin.user.suspended', targetType: 'user', targetId: user.id, before: { banned: user.banned }, after: { banned: true, reason } });
  return json({ user: await getUser(call.deps.db, user.id, call.deps.now) });
};

const reinstate: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const refused = await viaBetterAuth(() => call.deps.auth.api.unbanUser({ body: { userId: user.id }, headers: call.request.headers }));
  if (refused) return refused;
  await audit(call, { action: 'admin.user.reinstated', targetType: 'user', targetId: user.id, before: { banned: user.banned, reason: user.banReason }, after: { banned: false } });
  return json({ user: await getUser(call.deps.db, user.id, call.deps.now) });
};

const signOutEverywhere: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const { sessions } = await userCounts(call.deps.db, user.id, call.deps.now);
  const refused = await viaBetterAuth(() => call.deps.auth.api.revokeUserSessions({ body: { userId: user.id }, headers: call.request.headers }));
  if (refused) return refused;
  await audit(call, { action: 'admin.user.signed-out', targetType: 'user', targetId: user.id, before: { sessions }, after: { sessions: 0 } });
  return json({ ok: true, ended: sessions });
};

const deleteAccount: Handler = async (call) => {
  const user = await targetUser(call);
  if (user instanceof Response) return user;
  const typed = typeof call.body['confirm'] === 'string' ? call.body['confirm'].trim().toLowerCase() : '';
  if (typed !== user.email.toLowerCase()) return refuse(400, 'CONFIRM_MISMATCH', 'Type the account’s email address exactly to delete it.');
  if (user.id === call.admin.id) return refuse(400, 'SELF', 'Delete your own account from the studio’s account menu.');
  const refused = await viaBetterAuth(() => call.deps.auth.api.removeUser({ body: { userId: user.id }, headers: call.request.headers }));
  if (refused) return refused;
  // The entry says it happened without keeping who they were (D-187): the plan, not the address.
  await audit(call, { action: 'admin.user.deleted', targetType: 'user', targetId: user.id, before: { ...planFacts(user), banned: user.banned }, after: null });
  return json({ ok: true });
};

/* ── Prices, rates and quotes ───────────────────────────────────────────── */

const changePricing: Handler = async (call) => {
  const set = call.body['set'];
  if (typeof set !== 'object' || set === null || Array.isArray(set)) return refuse(400, 'BAD_REQUEST', 'Send the changes as { set: { key: value } }.');
  const changes = Object.entries(set as Record<string, unknown>);
  if (changes.length === 0) return refuse(400, 'NOTHING_TO_CHANGE', 'There is nothing to change.');
  const problems: Record<string, string> = {};
  for (const [key, value] of changes) {
    // null puts the default back.
    const problem = value === null ? (OVERRIDE_KEYS.includes(key) ? null : 'That is not a setting the catalogue has.') : overrideProblem(key, value);
    if (problem !== null) problems[key] = problem;
  }
  if (Object.keys(problems).length > 0) return refuse(400, 'INVALID', 'Some values cannot be used.', { problems });
  const stored = new Map((await listPriceOverrides(call.deps.db)).map((o) => [o.key, o.value]));
  const before: Record<string, number | null> = {};
  const after: Record<string, number | null> = {};
  for (const [key, value] of changes) {
    before[key] = stored.get(key) ?? null;
    if (value === null) await clearPriceOverride(call.deps.db, key);
    else await setPriceOverride(call.deps.db, key, value as number, call.admin.id, call.deps.now);
    after[key] = value as number | null;
  }
  await audit(call, { action: 'pricing.changed', targetType: 'catalogue', targetId: null, before, after });
  return json({ catalogue: await loadCatalogue(call.deps.db), overrides: await listPriceOverrides(call.deps.db) });
};

const resetPricing: Handler = async (call) => {
  const stored = await listPriceOverrides(call.deps.db);
  for (const o of stored) await clearPriceOverride(call.deps.db, o.key);
  await audit(call, {
    action: 'pricing.reset',
    targetType: 'catalogue',
    before: Object.fromEntries(stored.map((o) => [o.key, o.value])),
    after: Object.fromEntries(stored.map((o) => [o.key, null])),
  });
  return json({ catalogue: await loadCatalogue(call.deps.db), overrides: [] });
};

/** The AI settings page (D-242): the switches, the numbers, and this month's credits by plan (counts only). */
async function aiReport(call: Call): Promise<Record<string, unknown>> {
  const server = call.deps.aiServer ?? AI_SERVER_OFF;
  const stored = await loadAiSettings(call.deps.db, call.deps.now);
  const month = aiMonth(call.deps.now);
  const runs = { design: server.designVariable && server.designKey, subtitles: server.subtitlesVariable && server.subtitlesBinding };
  return {
    server,
    settings: { features: stored.features, overrides: stored.overrides },
    updatedAt: stored.updatedAt,
    effective: { features: effectiveFeatures(runs, stored), ...effectiveNumbers(stored.overrides) },
    defaults: { costs: AI_CREDIT_COSTS, monthly: AI_MONTHLY_CREDITS },
    bounds: { costs: COST_BOUNDS, monthly: MONTHLY_BOUNDS },
    use: { month, byPlan: await monthUseByPlan(call.deps.db, month, call.deps.now) },
  };
}

const getAiSettings: Handler = async (call) => json(await aiReport(call));

type AiAuditValues = Record<string, string | number | boolean | null>;

/** The settings flattened for the audit log: "feature.design", "cost.design", "monthly.free". */
function aiAuditValues(settings: AiSettings): AiAuditValues {
  const out: AiAuditValues = {};
  for (const f of AI_FEATURES) out[`feature.${f}`] = settings.features[f];
  for (const a of Object.keys(AI_CREDIT_COSTS) as AiAction[]) out[`cost.${a}`] = settings.overrides.costs?.[a] ?? null;
  for (const p of PLANS) out[`monthly.${p}`] = settings.overrides.monthly?.[p] ?? null;
  return out;
}

function objectOrAbsent(value: unknown): Record<string, unknown> | null | undefined {
  if (value === undefined) return undefined;
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * Changes the AI settings: `{ features?: { design: false }, costs?: { design: 12 }, monthly?: { free: 20 } }`.
 * A number of null puts the default back. Everything is checked before anything is kept.
 */
const changeAiSettings: Handler = async (call) => {
  const features = objectOrAbsent(call.body['features']);
  const costs = objectOrAbsent(call.body['costs']);
  const monthly = objectOrAbsent(call.body['monthly']);
  const unknown = Object.keys(call.body).filter((k) => k !== 'features' && k !== 'costs' && k !== 'monthly');
  if (features === null || costs === null || monthly === null || unknown.length > 0) {
    return refuse(400, 'BAD_REQUEST', 'Send the changes as { features, costs, monthly }.');
  }
  const changes = [features, costs, monthly].reduce((n, part) => n + Object.keys(part ?? {}).length, 0);
  if (changes === 0) return refuse(400, 'NOTHING_TO_CHANGE', 'There is nothing to change.');
  const problems: Record<string, string> = {};
  for (const [key, value] of Object.entries(features ?? {})) {
    if (!(AI_FEATURES as readonly string[]).includes(key)) problems[`feature.${key}`] = 'That is not an AI feature.';
    else if (typeof value !== 'boolean') problems[`feature.${key}`] = 'Use on or off.';
  }
  for (const [key, value] of Object.entries(costs ?? {})) {
    const problem = value === null ? (Object.keys(AI_CREDIT_COSTS).includes(key) ? null : 'That is not an AI action.') : costProblem(key, value);
    if (problem !== null) problems[`cost.${key}`] = problem;
  }
  for (const [key, value] of Object.entries(monthly ?? {})) {
    const problem = value === null ? ((PLANS as readonly string[]).includes(key) ? null : 'That is not a plan.') : monthlyProblem(key, value);
    if (problem !== null) problems[`monthly.${key}`] = problem;
  }
  if (Object.keys(problems).length > 0) return refuse(400, 'INVALID', 'Some values cannot be used.', { problems });

  const current = await loadAiSettings(call.deps.db, call.deps.now);
  // The stored numbers with these laid over them; null takes a number away, back to its default.
  const merge = <K extends string>(kept: Partial<Record<K, number>> | undefined, given: Record<string, unknown> | undefined): Partial<Record<K, number>> => {
    const both: Record<string, unknown> = { ...kept, ...given };
    return Object.fromEntries(Object.entries(both).filter(([, v]) => v !== null)) as Partial<Record<K, number>>;
  };
  const nextCosts = merge<AiAction>(current.overrides.costs, costs);
  const nextMonthly = merge<Plan>(current.overrides.monthly, monthly);
  const next: AiSettings = {
    features: { ...current.features, ...(features as Partial<Record<AiFeature, boolean>> | undefined) },
    overrides: {
      ...(Object.keys(nextCosts).length > 0 ? { costs: nextCosts } : {}),
      ...(Object.keys(nextMonthly).length > 0 ? { monthly: nextMonthly } : {}),
    },
  };
  const before = aiAuditValues(current);
  const after = aiAuditValues(next);
  // Only what changed goes in the log.
  const changed = Object.keys(after).filter((k) => before[k] !== after[k]);
  if (changed.length === 0) return json(await aiReport(call));
  await saveAiSettings(call.deps.db, next, call.admin.id, call.deps.now);
  await audit(call, {
    action: 'ai.settings.changed',
    targetType: 'ai-settings',
    targetId: null,
    before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])),
    after: Object.fromEntries(changed.map((k) => [k, after[k] ?? null])),
  });
  return json(await aiReport(call));
};

/** Every feature on and every number back to its default. */
const resetAiSettings: Handler = async (call) => {
  const current = await loadAiSettings(call.deps.db, call.deps.now);
  const before = aiAuditValues(current);
  await clearAiSettings(call.deps.db);
  const after = aiAuditValues(await loadAiSettings(call.deps.db, call.deps.now));
  const changed = Object.keys(after).filter((k) => before[k] !== after[k]);
  if (changed.length > 0) {
    await audit(call, {
      action: 'ai.settings.reset',
      targetType: 'ai-settings',
      before: Object.fromEntries(changed.map((k) => [k, before[k] ?? null])),
      after: Object.fromEntries(changed.map((k) => [k, after[k] ?? null])),
    });
  }
  return json(await aiReport(call));
};

const changeCalculatorRates: Handler = async (call) => {
  const given = call.body['rates'];
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return refuse(400, 'BAD_REQUEST', 'Send the rates as { rates: { … } }.');
  const current = await getCalculatorRates(call.deps.db);
  const next: Record<string, number> = { ...current.rates };
  const problems: Record<string, string> = {};
  for (const [key, value] of Object.entries(given as Record<string, unknown>)) {
    const problem = calculatorRateProblem(key, value);
    if (problem !== null) problems[key] = problem;
    else next[key] = value as number;
  }
  if (Object.keys(problems).length > 0) return refuse(400, 'INVALID', 'Some rates cannot be used.', { problems });
  const before: Record<string, number> = {};
  const after: Record<string, number> = {};
  for (const key of Object.keys(CALCULATOR_RATE_RULES) as (keyof CalculatorRates)[]) {
    if (current.rates[key] !== next[key]) { before[key] = current.rates[key]; after[key] = next[key] ?? 0; }
  }
  await setCalculatorRates(call.deps.db, next as CalculatorRates, call.admin.id, call.deps.now);
  await audit(call, { action: 'pricing.calculator-rates-changed', targetType: 'calculator', before, after });
  return json({ calculatorRates: (await getCalculatorRates(call.deps.db)).rates });
};

const refreshExchangeRates: Handler = async (call) => {
  const before = await getRates(call.deps.db, () => Promise.reject(new Error('not now')), call.deps.now);
  const answer = await refreshRates(call.deps.db, call.deps.fetch, call.deps.now, before.rates);
  const fetched = answer.rates !== null && answer.rates.fetchedAt === call.deps.now;
  await audit(call, {
    action: 'rates.refreshed',
    targetType: 'rates',
    detail: { fetched },
    before: { updatedAt: before.rates ? new Date(before.rates.updatedAt).toISOString() : null },
    after: { updatedAt: answer.rates ? new Date(answer.rates.updatedAt).toISOString() : null },
  });
  return json({ rates: answer.rates, ratesStale: !fetched && answer.rates !== null, fetched });
};

const saveCustomQuote: Handler = async (call) => {
  const parsed = parseQuoteInput(call.body['input']);
  if (!parsed.ok) return refuse(400, 'BAD_INPUT', parsed.problem);
  const label = typeof call.body['label'] === 'string' ? call.body['label'].trim() : '';
  if (label === '' || label.length > 120) return refuse(400, 'BAD_LABEL', 'Name the quote, up to 120 characters: who it is for.');
  // Worked out again here, with the stored prices and rates: a saved quote is never the browser's say-so.
  const [catalogue, calculator, rates] = await Promise.all([
    loadCatalogue(call.deps.db),
    getCalculatorRates(call.deps.db),
    getRates(call.deps.db, call.deps.fetch, call.deps.now),
  ]);
  const result = customQuote(parsed.input, catalogue, calculator.rates, rates.rates);
  const id = await saveQuote(call.deps.db, { label, result }, call.admin.id, call.deps.now);
  await audit(call, {
    action: 'quote.saved',
    targetType: 'quote',
    targetId: id,
    after: { people: result.input.people, billing: result.input.billing, currency: result.input.currency, totalPerYearUsdCents: result.totalPerYearCents },
  });
  return json({ id, quote: result }, 201);
};

/* ── Orders (D-190) ─────────────────────────────────────────────────────── */

function orderCall(call: Call): OrderAdminCall {
  return {
    db: call.deps.db,
    config: call.deps.config,
    now: call.deps.now,
    adminId: call.admin.id,
    id: call.id,
    url: call.url,
    body: call.body,
    sender: call.deps.sender,
    waitUntil: call.deps.waitUntil,
    audit: (entry) => audit(call, entry),
  };
}

const getOrders: Handler = (call) => listOrdersRoute(orderCall(call));
const getOrderDetail: Handler = (call) => orderDetailRoute(orderCall(call));
const markOrderPaid: Handler = (call) => markPaidRoute(orderCall(call));
const cancelOrder: Handler = (call) => cancelRoute(orderCall(call));
const refundOrder: Handler = (call) => refundRoute(orderCall(call));

/** Every admin route: anything else under /api/admin/ is 404. */
export const ADMIN_API: readonly Route[] = [
  { method: 'GET', path: '/whoami', fresh: false, recovery: true, handle: whoami },
  { method: 'GET', path: '/security', fresh: false, handle: getSecurity },
  { method: 'POST', path: '/recovery-codes', fresh: true, handle: newRecoveryCodes },
  { method: 'GET', path: '/overview', fresh: false, handle: getOverview },
  { method: 'GET', path: '/users', fresh: false, handle: getUsers },
  { method: 'GET', path: '/users/:id', fresh: false, handle: getUserDetail },
  { method: 'POST', path: '/users/:id/plan', fresh: true, handle: changePlan },
  { method: 'POST', path: '/users/:id/trial', fresh: true, handle: changeTrial },
  { method: 'POST', path: '/users/:id/suspend', fresh: true, handle: suspend },
  { method: 'POST', path: '/users/:id/reinstate', fresh: true, handle: reinstate },
  { method: 'POST', path: '/users/:id/sign-out', fresh: true, handle: signOutEverywhere },
  { method: 'POST', path: '/users/:id/delete', fresh: true, handle: deleteAccount },
  { method: 'GET', path: '/trials', fresh: false, handle: getTrials },
  { method: 'GET', path: '/pricing', fresh: false, handle: getPricing },
  { method: 'POST', path: '/pricing', fresh: true, handle: changePricing },
  { method: 'POST', path: '/pricing/reset', fresh: true, handle: resetPricing },
  { method: 'POST', path: '/calculator-rates', fresh: true, handle: changeCalculatorRates },
  { method: 'GET', path: '/ai', fresh: false, handle: getAiSettings },
  { method: 'POST', path: '/ai', fresh: true, handle: changeAiSettings },
  { method: 'POST', path: '/ai/reset', fresh: true, handle: resetAiSettings },
  // Fetching today's rates and saving a quote add to what is there; they change and delete nothing.
  { method: 'POST', path: '/rates/refresh', fresh: false, handle: refreshExchangeRates },
  { method: 'GET', path: '/quotes', fresh: false, handle: getQuotes },
  { method: 'POST', path: '/quotes', fresh: false, handle: saveCustomQuote },
  { method: 'GET', path: '/audit', fresh: false, handle: getAuditLog },
  { method: 'GET', path: '/orders', fresh: false, handle: getOrders },
  { method: 'GET', path: '/orders/:id', fresh: false, handle: getOrderDetail },
  { method: 'POST', path: '/orders/:id/mark-paid', fresh: true, handle: markOrderPaid },
  { method: 'POST', path: '/orders/:id/cancel', fresh: true, handle: cancelOrder },
  { method: 'POST', path: '/orders/:id/refund', fresh: true, handle: refundOrder },
];

export const ADMIN_API_BASE = '/api/admin';

function match(method: string, path: string): { readonly route: Route; readonly id: string } | 'wrong-method' | null {
  const parts = path.split('/');
  let wrongMethod = false;
  for (const route of ADMIN_API) {
    const want = route.path.split('/');
    if (want.length !== parts.length) continue;
    let id = '';
    const same = want.every((piece, i) => {
      const part = parts[i] ?? '';
      if (piece === ':id') { id = part; return ID.test(part); }
      return piece === part;
    });
    if (!same) continue;
    if (route.method !== method) { wrongMethod = true; continue; }
    return { route, id };
  }
  return wrongMethod ? 'wrong-method' : null;
}

/** A change must be the site's own, sent as JSON: never a form or another site. */
function sameSite(request: Request, config: AppConfig): boolean {
  const origin = request.headers.get('Origin');
  const type = request.headers.get('Content-Type') ?? '';
  return origin !== null && config.origins.includes(origin) && type.toLowerCase().startsWith('application/json');
}

/**
 * Answers `/api/admin/*`, or null for any other path. Throws `Refusal` for a
 * caller who is not an admin; the Worker turns it into 401 or 403.
 */
export async function handleAdminApi(request: Request, deps: AdminDeps): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith(`${ADMIN_API_BASE}/`)) return null;
  const path = url.pathname.slice(ADMIN_API_BASE.length).replace(/\/+$/, '');
  const found = match(request.method, path);

  // Who is asking comes first, so a stranger learns nothing, not even which paths exist.
  const session = await deps.auth.api.getSession({ headers: request.headers });
  const admin = requireAdmin(session, deps.config.adminEmails, { allowRecovery: found !== null && found !== 'wrong-method' && found.route.recovery === true });
  if (session === null) throw new Refusal(401, 'Sign in first.');

  if (found === null) return refuse(404, 'NOT_FOUND', 'There is nothing here.');
  if (found === 'wrong-method') return refuse(405, 'METHOD_NOT_ALLOWED', 'That method is not used here.');
  const { route, id } = found;
  const write = route.method === 'POST';

  const limit = await takeApiAllowance(deps.db, write ? API_LIMITS.adminWrite : API_LIMITS.adminRead, admin.id, deps.now);
  if (!limit.allowed) {
    return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Wait a moment, then try again.' }, 429, { 'Retry-After': String(limit.retryAfterSeconds) });
  }

  let body: Record<string, unknown> = {};
  if (write) {
    if (!sameSite(request, deps.config)) return refuse(403, 'FORBIDDEN', 'Changes are made from the admin console only.');
    const read = await readJsonObject(request, ADMIN_BODY_MAX);
    if (!read.ok && read.reason === 'too-large') return refuse(413, 'TOO_LARGE', 'That is more than one change can carry.');
    if (!read.ok) return refuse(400, 'BAD_REQUEST', 'Send JSON.');
    body = read.value;
    if (route.fresh && !isFresh(session, deps.now)) {
      return refuse(403, 'SESSION_NOT_FRESH', 'For your safety, confirm it is you first.');
    }
  }
  return route.handle({ request, deps, session, admin, url, id, body });
}
