import { apiHeaders } from '../deploy/securityHeaders';
import { effectivePlan } from '../src/entitlements/plan';
import { PLANS_API } from '../src/plans/api';
import { PICTURE_PATH_PATTERN } from '../src/cloud/pictures';
import { PASSKEY_REQUIRED, Refusal, isAdmin, requireAdmin } from './admin';
import { ADMIN_PASSKEYS_WANTED, adminSecurityEmail, passkeysOf, readSignInMethod, type SecurityEvent } from './adminSecurity';
import { handleAdminApi } from './adminApi';
import { handleAccountApi, isAvatarPath } from './account/routes';
import { recordAudit } from './audit';
import { AUTH_BASE_PATH, createAuth, ipHeaders, type Auth } from './auth';
import { readConfig, type AppConfig } from './config';
import { devRoutes } from './dev';
import { devMailboxSender, resendSender, type EmailSender } from './email/send';
import type { Env, Runtime } from './env';
import { takeCodeAllowance } from './limits';
import { NO_CLOUD_STORAGE, handlePlansApi, runDailyPlanJobs, type Account, type JobReport } from './plans';
import { runDailyOrderJobs, type OrderJobReport } from './orders/jobs';
import { handleOrdersApi } from './orders/routes';
import { handleCloudApi } from './cloud/routes';
import { handleFoldersApi } from './cloud/folderRoutes';
import { handleAiApi } from './ai/routes';
import { handleSubtitlesApi } from './ai/subtitles';
import { DEFAULT_AI_SETTINGS, loadAiSettings } from './ai/settings';
import { workersAiTranscriber } from './ai/transcriber';
import { claudeModel } from './ai/model';
import { handleMessagesApi } from './messages/routes';
import { handleAttachmentsApi, sweepAttachments } from './attachments';
import { ATTACHMENTS_API } from '../src/messages/attachmentRules';
import { r2CloudStorage } from './cloud/store';
import { purgeBin, type BinPurge } from './cloud/bin';
import { API_LIMITS, takeApiAllowance } from './rateLimit';
import { verifyTurnstile } from './turnstile';
import { SIGN_IN_PAUSED, clearWrongCodes, lockedFor, noteWrongCode } from './lockout';
import { readJsonObject } from './jsonBody';
import { handleSocialApi } from './social/routes';
import { socialSettings } from './social/settings';
import { forgetSocialOf, runDailySocialJobs, type SocialJobReport } from './social/store';

/**
 * Everything under `/api` (D-187). The Worker is only run for these paths
 * (wrangler.jsonc `run_worker_first`); the app's pages and files are served
 * by Cloudflare's asset layer without running any code, which keeps them off
 * the free plan's daily request count.
 *
 * Small on purpose: a list of the account routes it passes to Better Auth
 * (anything else is 404, so a route a plugin adds is never public by
 * accident), the checks in front of "Email me a code", the plans API (D-188),
 * the admin console's API behind its guard (D-189, server/adminApi.ts), and in
 * the development build the dev mailbox.
 */

type Setup = { readonly config: AppConfig; readonly auth: Auth; readonly sender: EmailSender; readonly waitUntil: (promise: Promise<unknown>) => void };

/** Built once per Worker instance, not per request: reading the settings and Better Auth's set-up are not free. */
const setups = new WeakMap<Env, Setup>();

const log = (line: string): void => { console.log(line); };

function senderFor(env: Env, runtime: Runtime, config: AppConfig): EmailSender {
  return runtime.dev ? devMailboxSender(env.DB, log) : resendSender(config.resendApiKey ?? '', config.emailFrom);
}

function setup(env: Env, runtime: Runtime): Setup {
  const known = setups.get(env);
  if (known) return known;
  const config = readConfig(env, runtime.dev);
  const sender = senderFor(env, runtime, config);
  const auth = createAuth(config, {
    db: env.DB, media: env.MEDIA, sender, waitUntil: runtime.waitUntil, log, fetch: (input, init) => fetch(input, init),
    // Connected social media accounts go with the account (D-226), withdrawn at each platform where it allows.
    forgetSocial: (userId) => forgetSocialOf({ db: env.DB, bucket: env.MEDIA, settings: socialSettings(env), fetch: (input, init) => fetch(input, init) }, userId),
  });
  const made = { config, auth, sender, waitUntil: runtime.waitUntil };
  setups.set(env, made);
  return made;
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } });
}

/**
 * Every `/api` answer carries the API's security headers and is never cached,
 * but for a profile picture (D-204): each has an address of its own that is
 * never reused, so it keeps its own private, long caching; and for a
 * design's picture (D-221), which a browser may keep for itself only.
 */
function finish(response: Response, path = ''): Response {
  // Better Auth's answers can have immutable headers (a redirect); copy them first.
  const out = new Response(response.body, response);
  // The dev mailbox's email page sets a policy of its own, as strict but for the email's inline styles.
  const own = response.headers.get('Content-Security-Policy');
  const cache = response.headers.get('Cache-Control');
  for (const [name, value] of Object.entries(apiHeaders())) out.headers.set(name, value);
  if (own !== null) out.headers.set('Content-Security-Policy', own);
  if (response.status === 200 && cache !== null && isAvatarPath(path)) out.headers.set('Cache-Control', cache);
  // A design's picture (D-221): private, asked for again each time with its ETag (server/cloud/pictures.ts).
  if ((response.status === 200 || response.status === 304) && cache !== null && PICTURE_PATH_PATTERN.test(path)) out.headers.set('Cache-Control', cache);
  // The price list: the same for everyone, kept by the browser for a few minutes (server/plans/routes.ts).
  if (response.status === 200 && cache !== null && path === PLANS_API.plans) out.headers.set('Cache-Control', cache);
  // A file on a message or comment (D-234): private, never changes, and served as itself, never as a page.
  if (response.status === 200 && path.startsWith(`${ATTACHMENTS_API}/`)) {
    for (const name of ['Cache-Control', 'Content-Security-Policy', 'Content-Disposition']) {
      const value = response.headers.get(name);
      if (value !== null) out.headers.set(name, value);
    }
  }
  return out;
}

type AuthRoute = { readonly method: 'GET' | 'POST'; readonly path: string };

/** The Better Auth routes the app uses. Anything else under /api/auth is 404. */
export const AUTH_ROUTES: readonly AuthRoute[] = [
  { method: 'GET', path: '/get-session' },
  { method: 'GET', path: '/ok' },
  { method: 'GET', path: '/error' },
  { method: 'POST', path: '/sign-out' },
  { method: 'POST', path: '/revoke-sessions' },
  { method: 'POST', path: '/delete-user' },
  { method: 'POST', path: '/email-otp/send-verification-otp' },
  { method: 'POST', path: '/sign-in/email-otp' },
  { method: 'POST', path: '/sign-in/social' },
  // Google answers with a redirect (GET); a form post (POST) is how Apple will.
  { method: 'GET', path: '/callback/google' },
  { method: 'GET', path: '/passkey/generate-register-options' },
  { method: 'POST', path: '/passkey/verify-registration' },
  { method: 'GET', path: '/passkey/generate-authenticate-options' },
  { method: 'POST', path: '/passkey/verify-authentication' },
  { method: 'GET', path: '/passkey/list-user-passkeys' },
  { method: 'POST', path: '/passkey/delete-passkey' },
  { method: 'POST', path: '/passkey/update-passkey' },
  // An admin's recovery code instead of a passkey (D-189): server/adminRecovery.ts.
  { method: 'POST', path: '/admin-recovery/sign-in' },
];

/**
 * The admin plugin's routes an admin may call directly (the guard checks
 * who): reading only. Since the admin console (D-189), every change goes
 * through `/api/admin/` (server/adminApi.ts), which also asks for a recent
 * sign-in and records before and after; so banning, removing and signing
 * people out are closed here, where neither would happen.
 */
export const ADMIN_ROUTES: readonly AuthRoute[] = [
  { method: 'GET', path: '/admin/list-users' },
  { method: 'GET', path: '/admin/get-user' },
  { method: 'POST', path: '/admin/list-user-sessions' },
];

function allowed(routes: readonly AuthRoute[], method: string, path: string): boolean {
  return routes.some((route) => route.method === method && route.path === path);
}

function clientIp(request: Request, dev: boolean): string | null {
  for (const name of ipHeaders(dev)) {
    const value = request.headers.get(name);
    if (value) return value;
  }
  return null;
}

/** The largest body a sign-in step sends (a passkey's answer is the biggest, a few kilobytes). */
const AUTH_BODY_MAX = 64 * 1024;

/** Signing in with a code is paused for this address (server/lockout.ts). Says when, and what still works. */
function paused(seconds: number): Response {
  return json(
    { code: SIGN_IN_PAUSED, message: 'For your safety, signing in with an emailed code is paused for this address after too many wrong codes. Try again later, or sign in with a passkey or Google.' },
    429,
    { 'Retry-After': String(seconds), 'X-Retry-After': String(seconds) },
  );
}

/** The email address a sign-in step is for, read from a copy of its body; null when there is none. */
async function emailOf(request: Request): Promise<string | null> {
  const read = await readJsonObject(request.clone(), AUTH_BODY_MAX);
  const email = read.ok ? read.value['email'] : null;
  return typeof email === 'string' && email.length <= 254 ? email : null;
}

/** The checks before a code is emailed: a person asked (Turnstile), and this address has not had too many. */
async function guardCodeRequest(request: Request, env: Env, config: AppConfig): Promise<Response | null> {
  const read = await readJsonObject(request.clone(), AUTH_BODY_MAX);
  if (!read.ok) return json({ code: 'BAD_REQUEST', message: 'Send an email address.' }, 400);
  const body = read.value;
  if (body['type'] !== 'sign-in' || typeof body['email'] !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body['email']) || body['email'].length > 254) {
    return json({ code: 'INVALID_EMAIL', message: 'That does not look like an email address.' }, 400);
  }
  const email = body['email'];
  // No code is sent while codes are paused for the address: it could not be used.
  const lock = await lockedFor(env.DB, email);
  if (lock > 0) return paused(lock);
  const verdict = await verifyTurnstile({
    secret: config.turnstileSecret,
    token: request.headers.get('x-captcha-response'),
    ip: clientIp(request, config.dev),
    dev: config.dev,
    hostnames: config.origins.map((origin) => new URL(origin).hostname),
  });
  if (!verdict.ok) {
    return json({ code: 'CAPTCHA_FAILED', message: 'We could not check that a person asked. Please try again.' }, 403);
  }
  const limit = await takeCodeAllowance(env.DB, email);
  if (!limit.allowed) {
    return json(
      { code: 'TOO_MANY_CODES', message: 'Too many codes for this address. Please wait and try again.' },
      429,
      { 'Retry-After': String(limit.retryAfterSeconds), 'X-Retry-After': String(limit.retryAfterSeconds) },
    );
  }
  return null;
}

/**
 * The session token stays in its cookie only (security pass, 24 December
 * 2026). Better Auth also puts it in the JSON of a sign-in and of
 * get-session, where the browser's developer tools and any script on the
 * page could read it; the cookie is httpOnly so that none can. The app never
 * reads it there, so it is taken out of every account answer.
 */
async function withoutSessionToken(response: Response): Promise<Response> {
  if (!(response.headers.get('Content-Type') ?? '').includes('application/json')) return response;
  const text = await response.clone().text();
  if (!text.includes('"token"')) return response;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return response;
  }
  if (typeof body !== 'object' || body === null) return response;
  const record = body as Record<string, unknown>;
  delete record['token'];
  const session = record['session'];
  if (typeof session === 'object' && session !== null) delete (session as Record<string, unknown>)['token'];
  const out = new Response(JSON.stringify(record), response);
  out.headers.delete('Content-Length');
  return out;
}

async function handleAuth(request: Request, env: Env, made: Setup, path: string): Promise<Response> {
  const { auth, config } = made;
  const method = request.method;

  if (path.startsWith('/admin/')) {
    if (!allowed(ADMIN_ROUTES, method, path)) return json({ code: 'NOT_FOUND' }, 404);
    const session = await auth.api.getSession({ headers: request.headers });
    const user = requireAdmin(session, config.adminEmails);
    const response = await auth.handler(request);
    if (response.ok) {
      await recordAudit(env.DB, { action: `admin.${path.slice('/admin/'.length)}`, actorId: user.id, ip: clientIp(request, config.dev) });
    }
    return response;
  }

  if (!allowed(AUTH_ROUTES, method, path)) return json({ code: 'NOT_FOUND' }, 404);
  // Nothing in signing in is large: a bigger body is refused before anything reads it.
  if (method === 'POST') {
    const declared = Number(request.headers.get('Content-Length') ?? NaN);
    if (Number.isFinite(declared) && declared > AUTH_BODY_MAX) return json({ code: 'TOO_LARGE', message: 'That is more than signing in needs.' }, 413);
  }
  if (path === '/email-otp/send-verification-otp') {
    const refused = await guardCodeRequest(request, env, config);
    if (refused) return refused;
  }
  if (path === '/sign-in/email-otp') return signInWithCode(request, env, made);
  if (PASSKEY_CHANGES.has(path)) return adminPasskeyChange(request, env, made, path);
  return auth.handler(request);
}

/** Whether a sign-in code that has not run out is waiting for this address. */
async function codeWaiting(auth: Auth, email: string): Promise<boolean> {
  const context = await auth.$context;
  const row = await context.internalAdapter.findVerificationValue(`sign-in-otp-${email.toLowerCase()}`);
  return row !== null && new Date(row.expiresAt).getTime() > Date.now();
}

/**
 * Trying an emailed code, with the account lockout around it
 * (server/lockout.ts): refused while the address is paused, and a right code
 * clears the count. Only a real guess counts as a wrong code: a code was
 * waiting and the guess did not match it. Tries when no code was sent guess
 * nothing, so they cannot be used to lock someone out.
 */
async function signInWithCode(request: Request, env: Env, made: Setup): Promise<Response> {
  const email = await emailOf(request);
  if (email === null) return made.auth.handler(request);
  const lock = await lockedFor(env.DB, email);
  if (lock > 0) return paused(lock);
  const waiting = await codeWaiting(made.auth, email);
  const response = await made.auth.handler(request);
  if (response.ok) {
    await clearWrongCodes(env.DB, email);
  } else if (waiting && response.status === 400 && await answerCode(response) === 'INVALID_OTP') {
    if (await noteWrongCode(env.DB, email)) {
      await recordAudit(env.DB, { action: 'auth.code.paused', actorId: null, ip: clientIp(request, made.config.dev) });
    }
  }
  return response;
}

/** The error code in an account answer, read from a copy. */
async function answerCode(response: Response): Promise<string | null> {
  try {
    const body = await response.clone().json() as { code?: unknown };
    return typeof body.code === 'string' ? body.code : null;
  } catch {
    return null;
  }
}

const PASSKEY_CHANGES = new Set(['/passkey/generate-register-options', '/passkey/verify-registration', '/passkey/delete-passkey']);

/**
 * An admin's passkeys (D-189, the owner's addition). For anyone else these
 * pass straight through. For an admin:
 * - once they have a passkey, another is added only from a session signed in
 *   with one (or with a recovery code, which is for exactly that), so an
 *   emailed code alone can never add a way into the console;
 * - the last passkey cannot be removed;
 * - each change is written to the audit log and emailed to them.
 */
async function adminPasskeyChange(request: Request, env: Env, made: Setup, path: string): Promise<Response> {
  const { auth, config } = made;
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null || !isAdmin(session.user, config.adminEmails)) return auth.handler(request);
  const user = session.user;
  const before = await passkeysOf(env.DB, user.id);
  const how = readSignInMethod(session.session);
  if (path !== '/passkey/delete-passkey' && before.length > 0 && how !== 'passkey' && how !== 'recovery') {
    return json({ code: PASSKEY_REQUIRED, message: 'Sign in with one of your passkeys to add another.' }, 403);
  }
  if (path === '/passkey/delete-passkey' && before.length <= 1) {
    return json({ code: 'LAST_PASSKEY', message: 'This is your last passkey. Add another before removing it: the admin console needs one.' }, 403);
  }
  const response = await auth.handler(request);
  if (!response.ok || path === '/passkey/generate-register-options') return response;
  const after = await passkeysOf(env.DB, user.id);
  if (after.length === before.length) return response;
  const event: SecurityEvent = path === '/passkey/delete-passkey' ? 'passkey-removed' : 'passkey-added';
  const now = Date.now();
  await recordAudit(env.DB, {
    action: event === 'passkey-added' ? 'admin.passkey.added' : 'admin.passkey.removed',
    actorId: user.id, targetType: 'user', targetId: user.id, ip: clientIp(request, config.dev),
    before: { passkeys: before.length }, after: { passkeys: after.length },
  }, now);
  const extra = after.length < ADMIN_PASSKEYS_WANTED ? `You now have ${String(after.length)} passkey${after.length === 1 ? '' : 's'}. Keep at least ${String(ADMIN_PASSKEYS_WANTED)}, on different devices.` : null;
  made.waitUntil(made.sender.send(adminSecurityEmail(user.email, event, now, extra)).catch((error: unknown) => {
    log(`Could not send a security email: ${error instanceof Error ? error.message : 'unknown error'}`);
  }));
  return response;
}

/** The signed-in account as the plans API needs it (D-188, D-189), or null. */
export async function plansAccount(auth: Auth, request: Request, now: number): Promise<Account | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (session === null) return null;
  const user = session.user as typeof session.user & { plan?: unknown; planEndsAt?: unknown };
  const ends = user.planEndsAt instanceof Date || typeof user.planEndsAt === 'string' || typeof user.planEndsAt === 'number' ? user.planEndsAt : null;
  return { id: user.id, email: user.email, paidPlan: effectivePlan(user.plan, ends, now) };
}

/**
 * The plans API (D-188): the catalogue and rates for anyone, the trial and a
 * quote for the signed-in person. Limited per visitor where it writes.
 */
async function handlePlans(request: Request, env: Env, made: Setup, path: string): Promise<Response | null> {
  if (path !== PLANS_API.plans && path !== PLANS_API.trial && path !== PLANS_API.quote) return null;
  const now = Date.now();
  if (request.method === 'POST' && (path === PLANS_API.trial || path === PLANS_API.quote)) {
    const who = clientIp(request, made.config.dev) ?? 'unknown';
    const verdict = await takeApiAllowance(env.DB, path === PLANS_API.trial ? API_LIMITS.trialStart : API_LIMITS.quote, who, now);
    if (!verdict.allowed) {
      return json({ code: 'TOO_MANY_REQUESTS', message: 'Too many tries. Wait a minute, then try again.' }, 429, { 'Retry-After': String(verdict.retryAfterSeconds) });
    }
  }
  // Reading the catalogue needs no session: it is every visit to the pricing page.
  const account = path === PLANS_API.plans ? null : await plansAccount(made.auth, request, now);
  return handlePlansApi(request, { db: env.DB, now, fetch: (input, init) => fetch(input, init), account });
}

export async function handleApi(request: Request, env: Env, runtime: Runtime): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (url.pathname === '/api/health') return finish(json({ ok: true }));
    if (runtime.dev && url.pathname.startsWith('/api/dev/')) {
      if (request.method === 'POST' && url.pathname === '/api/dev/daily-jobs' && ['localhost', '127.0.0.1'].includes(url.hostname)) {
        // The daily job on demand, at a pretend time (?now=ms), for trying the schedule locally.
        const now = Number(url.searchParams.get('now') ?? Date.now());
        return finish(json({ report: await runScheduled(env, runtime, Number.isFinite(now) ? now : Date.now()) }));
      }
      return finish(await devRoutes(request, env, url));
    }
    const made = setup(env, runtime);
    if (url.pathname.startsWith(`${AUTH_BASE_PATH}/`)) {
      return finish(await withoutSessionToken(await handleAuth(request, env, made, url.pathname.slice(AUTH_BASE_PATH.length))));
    }
    const path = url.pathname.replace(/\/+$/, '');
    const plans = await handlePlans(request, env, made, path);
    if (plans) return finish(plans);
    // Folders (D-224): My folders and Team folders, kept with the account.
    const folders = await handleFoldersApi(request, path, {
      db: env.DB,
      config: made.config,
      now: Date.now(),
      ip: clientIp(request, made.config.dev),
      account: async () => {
        const account = await plansAccount(made.auth, request, Date.now());
        return account === null ? null : { id: account.id };
      },
    });
    if (folders) return finish(folders);
    // Cloud save (D-195): projects, versions and media kept with the account.
    const cloud = await handleCloudApi(request, path, {
      db: env.DB,
      bucket: env.MEDIA,
      config: made.config,
      now: Date.now(),
      ip: clientIp(request, made.config.dev),
      account: async () => {
        const account = await plansAccount(made.auth, request, Date.now());
        return account === null ? null : { id: account.id, paidPlan: account.paidPlan };
      },
      // Mention emails (D-202), after the answer; a failure is noted without the address or the words.
      send: (to, email) => {
        made.waitUntil(made.sender.send({ to, ...email }).catch((error: unknown) => {
          log(`Could not send a mention email: ${error instanceof Error ? error.message : 'unknown error'}`);
        }));
      },
    });
    if (cloud) return finish(cloud, path);
    // The admin's AI settings (D-242), read only for the AI paths, and remembered for a minute.
    const aiSettings = path === '/api/ai' || path.startsWith('/api/ai/') ? await loadAiSettings(env.DB, Date.now()) : DEFAULT_AI_SETTINGS;
    // Subtitles (D-239): off unless switched on and the Worker has the Workers AI binding,
    // and the admin has not switched them off (D-242).
    const subtitles = await handleSubtitlesApi(request, path, {
      db: env.DB,
      config: made.config,
      now: Date.now(),
      enabled: env.CAPTIONS_ENABLED === '1' && aiSettings.features.subtitles,
      overrides: aiSettings.overrides,
      transcriber: env.AI ? workersAiTranscriber(env.AI) : null,
      account: async () => {
        const account = await plansAccount(made.auth, request, Date.now());
        return account === null ? null : { id: account.id, paidPlan: account.paidPlan };
      },
    });
    if (subtitles) return finish(subtitles, path);
    // AI design and captions (D-230): off unless switched on and given a key.
    const ai = await handleAiApi(request, path, {
      db: env.DB,
      config: made.config,
      now: Date.now(),
      enabled: env.AI_DESIGN_ENABLED === '1',
      model: env.ANTHROPIC_API_KEY ? claudeModel(env.ANTHROPIC_API_KEY) : null,
      overrides: aiSettings.overrides,
      features: { design: aiSettings.features.design, caption: aiSettings.features.caption, change: aiSettings.features.change },
      account: async () => {
        const account = await plansAccount(made.auth, request, Date.now());
        return account === null ? null : { id: account.id, paidPlan: account.paidPlan };
      },
    });
    if (ai) return finish(ai, path);
    // The profile (D-204): the display name and the picture.
    const account = await handleAccountApi(request, path, {
      db: env.DB,
      bucket: env.MEDIA,
      auth: made.auth,
      config: made.config,
      now: Date.now(),
      ip: clientIp(request, made.config.dev),
    });
    if (account) return finish(account, path);
    // Posting to connected social media accounts (D-226): 404 throughout until switched on.
    const social = await handleSocialApi(request, path, {
      db: env.DB,
      bucket: env.MEDIA,
      settings: socialSettings(env),
      auth: made.auth,
      config: made.config,
      now: Date.now(),
      fetch: (input, init) => fetch(input, init),
    });
    if (social) return finish(social);
    // Files on team messages and comments (D-234), before the team's own routes too.
    const attachments = await handleAttachmentsApi(request, path, {
      db: env.DB,
      bucket: env.MEDIA,
      config: made.config,
      now: Date.now(),
      account: async () => {
        const account = await plansAccount(made.auth, request, Date.now());
        return account === null ? null : { id: account.id };
      },
    });
    if (attachments) return finish(attachments, path);
    // Team messages (D-206), before the team's own routes, which answer the rest of /api/team.
    const messages = await handleMessagesApi(request, path, {
      db: env.DB,
      config: made.config,
      now: Date.now(),
      ip: clientIp(request, made.config.dev),
      account: async () => {
        const account = await plansAccount(made.auth, request, Date.now());
        return account === null ? null : { id: account.id };
      },
      // Message emails, after the answer; a failure is noted without the address or the words.
      send: (to, email) => {
        made.waitUntil(made.sender.send({ to, ...email }).catch((error: unknown) => {
          log(`Could not send a message email: ${error instanceof Error ? error.message : 'unknown error'}`);
        }));
      },
    });
    if (messages) return finish(messages);
    // Orders by hand and team seats (D-190).
    const orders = await handleOrdersApi(request, {
      db: env.DB,
      auth: made.auth,
      config: made.config,
      now: Date.now(),
      fetch: (input, init) => fetch(input, init),
      ip: clientIp(request, made.config.dev),
      sender: made.sender,
      waitUntil: made.waitUntil,
      log,
      ...(runtime.lookupTxt === undefined ? {} : { lookupTxt: runtime.lookupTxt }),
    });
    if (orders) return finish(orders);
    const admin = await handleAdminApi(request, {
      db: env.DB,
      auth: made.auth,
      config: made.config,
      now: Date.now(),
      fetch: (input, init) => fetch(input, init),
      ip: clientIp(request, made.config.dev),
      sender: made.sender,
      waitUntil: made.waitUntil,
      // Only whether each is set, never a value (D-242).
      aiServer: {
        designVariable: env.AI_DESIGN_ENABLED === '1',
        designKey: typeof env.ANTHROPIC_API_KEY === 'string' && env.ANTHROPIC_API_KEY !== '',
        subtitlesVariable: env.CAPTIONS_ENABLED === '1',
        subtitlesBinding: env.AI !== undefined,
      },
    });
    if (admin) return finish(admin);
    return finish(json({ code: 'NOT_FOUND' }, 404));
  } catch (error) {
    if (error instanceof Refusal) return finish(json({ code: error.code, message: error.message }, error.status));
    console.error('API error', error instanceof Error ? error.message : error);
    return finish(json({ code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong on our side. Please try again in a moment.' }, 500));
  }
}

/**
 * The daily job (D-188, D-189), from the Worker's scheduled handler: today's
 * rates, the trial's day-5 email, ended trials recorded, and the lapsed
 * trials' emails and deletions. Then the orders' (D-190): the unpaid
 * orders' reminder and expiry, renewal reminders, and paid plans that ended.
 * Emails go by the same sender as sign-in codes. Last, designs in the Bin
 * for 30 days are deleted for good (D-220).
 */
export async function runScheduled(env: Env, runtime: Runtime, now: number = Date.now()): Promise<JobReport & OrderJobReport & SocialJobReport & { readonly bin: BinPurge }> {
  const made = setup(env, runtime);
  const sender = senderFor(env, runtime, made.config);
  // The online copies (D-195) once R2 is bound; before that, nothing is stored online.
  const storage = env.MEDIA === undefined ? NO_CLOUD_STORAGE : r2CloudStorage(env.DB, env.MEDIA, () => now);
  const report = await runDailyPlanJobs(env.DB, {
    fetch: (input, init) => fetch(input, init),
    now,
    appUrl: made.config.appUrl,
    sendEmail: async (userId, email) => {
      const user = await env.DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(userId).first<{ email: string }>();
      // No account, no email; the job moves on.
      if (user === null) return;
      await sender.send({ to: user.email, ...email });
    },
    storage,
  });
  const orders = await runDailyOrderJobs(env.DB, {
    now,
    appUrl: made.config.appUrl,
    paymentDetails: made.config.paymentDetails,
    send: (to, email) => sender.send({ to, ...email }),
    storage,
  });
  const bin = env.MEDIA === undefined ? { designs: 0, freedBytes: 0 } : await purgeBin(env.DB, env.MEDIA, now);
  // Files sent up to be posted to social media (D-226): gone after posting, an hour unused, or a day at most.
  const social = await runDailySocialJobs(env.DB, env.MEDIA, now);
  // Files on deleted messages and comments, and uploads never sent (D-234).
  const files = await sweepAttachments(env.DB, env.MEDIA, now);
  console.log(`Daily plan jobs: ${JSON.stringify({ ...report, ...orders, ...social, bin, ...files })}`);
  return { ...report, ...orders, ...social, bin, ...files };
}
