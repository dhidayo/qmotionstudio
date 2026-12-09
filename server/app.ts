import { apiHeaders } from '../deploy/securityHeaders';
import { Refusal, requireAdmin } from './admin';
import { recordAudit } from './audit';
import { AUTH_BASE_PATH, createAuth, ipHeaders, type Auth } from './auth';
import { readConfig, type AppConfig } from './config';
import { devRoutes } from './dev';
import { devMailboxSender, resendSender, type EmailSender } from './email/send';
import type { Env, Runtime } from './env';
import { takeCodeAllowance } from './limits';
import { verifyTurnstile } from './turnstile';

/**
 * Everything under `/api` (D-187). The Worker is only run for these paths
 * (wrangler.jsonc `run_worker_first`); the app's pages and files are served
 * by Cloudflare's asset layer without running any code, which keeps them off
 * the free plan's daily request count.
 *
 * Small on purpose: a list of the account routes it passes to Better Auth
 * (anything else is 404, so a route a plugin adds is never public by
 * accident), the checks in front of "Email me a code", the admin guard, and in
 * the development build the dev mailbox.
 */

type Setup = { readonly config: AppConfig; readonly auth: Auth };

/** Built once per Worker instance, not per request: reading the settings and Better Auth's set-up are not free. */
const setups = new WeakMap<Env, Setup>();

function setup(env: Env, runtime: Runtime): Setup {
  const known = setups.get(env);
  if (known) return known;
  const config = readConfig(env, runtime.dev);
  const log = (line: string): void => { console.log(line); };
  const sender: EmailSender = runtime.dev
    ? devMailboxSender(env.DB, log)
    : resendSender(config.resendApiKey ?? '', config.emailFrom);
  const auth = createAuth(config, { db: env.DB, sender, waitUntil: runtime.waitUntil, log });
  const made = { config, auth };
  setups.set(env, made);
  return made;
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...extra } });
}

/** Every `/api` answer carries the API's security headers and is never cached. */
function finish(response: Response): Response {
  // Better Auth's answers can have immutable headers (a redirect); copy them first.
  const out = new Response(response.body, response);
  // The dev mailbox's email page sets a policy of its own, as strict but for the email's inline styles.
  const own = response.headers.get('Content-Security-Policy');
  for (const [name, value] of Object.entries(apiHeaders())) out.headers.set(name, value);
  if (own !== null) out.headers.set('Content-Security-Policy', own);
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
];

/** The admin plugin's routes an admin may call (the guard checks who); the rest stay closed. */
export const ADMIN_ROUTES: readonly AuthRoute[] = [
  { method: 'GET', path: '/admin/list-users' },
  { method: 'GET', path: '/admin/get-user' },
  { method: 'POST', path: '/admin/ban-user' },
  { method: 'POST', path: '/admin/unban-user' },
  { method: 'POST', path: '/admin/remove-user' },
  { method: 'POST', path: '/admin/update-user' },
  { method: 'POST', path: '/admin/list-user-sessions' },
  { method: 'POST', path: '/admin/revoke-user-session' },
  { method: 'POST', path: '/admin/revoke-user-sessions' },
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

/** The checks before a code is emailed: a person asked (Turnstile), and this address has not had too many. */
async function guardCodeRequest(request: Request, env: Env, config: AppConfig): Promise<Response | null> {
  let body: { email?: unknown; type?: unknown };
  try {
    body = await request.clone().json() as { email?: unknown; type?: unknown };
  } catch {
    return json({ code: 'BAD_REQUEST', message: 'Send an email address.' }, 400);
  }
  if (body.type !== 'sign-in' || typeof body.email !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email) || body.email.length > 254) {
    return json({ code: 'INVALID_EMAIL', message: 'That does not look like an email address.' }, 400);
  }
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
  const limit = await takeCodeAllowance(env.DB, body.email);
  if (!limit.allowed) {
    return json(
      { code: 'TOO_MANY_CODES', message: 'Too many codes for this address. Please wait and try again.' },
      429,
      { 'Retry-After': String(limit.retryAfterSeconds), 'X-Retry-After': String(limit.retryAfterSeconds) },
    );
  }
  return null;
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
  if (path === '/email-otp/send-verification-otp') {
    const refused = await guardCodeRequest(request, env, config);
    if (refused) return refused;
  }
  return auth.handler(request);
}

export async function handleApi(request: Request, env: Env, runtime: Runtime): Promise<Response> {
  const url = new URL(request.url);
  try {
    if (url.pathname === '/api/health') return finish(json({ ok: true }));
    if (runtime.dev && url.pathname.startsWith('/api/dev/')) {
      return finish(await devRoutes(request, env, url));
    }
    const made = setup(env, runtime);
    if (url.pathname.startsWith(`${AUTH_BASE_PATH}/`)) {
      return finish(await handleAuth(request, env, made, url.pathname.slice(AUTH_BASE_PATH.length)));
    }
    if (url.pathname === '/api/admin/whoami') {
      // The guard on its own, for the admin console to build on (D-190).
      const session = await made.auth.api.getSession({ headers: request.headers });
      const user = requireAdmin(session, made.config.adminEmails);
      return finish(json({ id: user.id, email: user.email, role: 'admin' }));
    }
    return finish(json({ code: 'NOT_FOUND' }, 404));
  } catch (error) {
    if (error instanceof Refusal) return finish(json({ code: error.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN', message: error.message }, error.status));
    console.error('API error', error instanceof Error ? error.message : error);
    return finish(json({ code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong on our side.' }, 500));
  }
}
