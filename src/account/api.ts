/**
 * The account calls the app makes (D-187), to the Worker's `/api/auth`.
 *
 * Plain `fetch` for everything but passkeys, which need the browser's WebAuthn
 * ceremony and use Better Auth's own client for it (`passkeys.ts`). Loaded
 * with the sign-in sheet, not with the studio: nobody who never signs in
 * downloads any of it.
 *
 * Every failure is turned into one plain sentence here, so the sheet and the
 * account menu never show a server's error code to a person.
 */

import { toPasskeys, type PasskeySummary } from './passkeyList';
import { SECURITY_CHECK, SECURITY_CHECK_MESSAGE, answerProblem, thrownProblem } from './securityCheck';

export const AUTH = '/api/auth';

export type Outcome<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string };

const OFFLINE = "You're offline. Signing in needs a connection; everything else in the studio works offline.";

// What a security check looks like is in ./securityCheck.ts (D-209); passed on from here for the code that has always asked this file.
export { SECURITY_CHECK, SECURITY_CHECK_MESSAGE, answerProblem, thrownProblem } from './securityCheck';

/** The words for what went wrong, by the server's code or status. */
export function explain(status: number, code: string): string {
  switch (code) {
    case 'OFFLINE': return OFFLINE;
    case SECURITY_CHECK: return SECURITY_CHECK_MESSAGE;
    case 'INVALID_OTP': return 'That code is not right. Check the latest email and try again.';
    case 'OTP_EXPIRED': return 'That code has run out. Send a new one.';
    case 'TOO_MANY_ATTEMPTS': return 'Too many wrong tries for that code. Send a new one.';
    case 'TOO_MANY_CODES': return 'Too many codes for this address. Wait a few minutes, then send a new one.';
    case 'SIGN_IN_PAUSED': return 'For your safety, signing in with an emailed code is paused for this address after too many wrong codes. Try again tomorrow, or sign in with a passkey or Google.';
    case 'TOO_LARGE': return 'That is more than signing in needs. Reload the page and try again.';
    case 'CAPTCHA_FAILED': return 'We could not check that it is you asking. Try again.';
    case 'INVALID_EMAIL': return 'That does not look like an email address.';
    case 'SESSION_NOT_FRESH':
    case 'SESSION_EXPIRED': return 'For your safety, confirm it is you first.';
    case 'UNAUTHORIZED': return 'You are signed out. Sign in again.';
    // The admin console's passkeys and recovery codes (D-189).
    case 'PASSKEY_REQUIRED': return 'Sign in with one of your passkeys to do that.';
    case 'LAST_PASSKEY': return 'This is your last passkey. Add another before removing it: the admin console needs one.';
    case 'RECOVERY_CODE_REFUSED': return 'That recovery code does not work. Check it, or use another.';
    case 'TOO_MANY_REQUESTS': return 'Too many tries. Wait an hour, then try again.';
    default: break;
  }
  if (status === 429) return 'Too many tries. Wait a minute, then try again.';
  if (status === 0 || status >= 500) return 'We could not reach the account service. Try again in a moment.';
  return 'That did not work. Try again.';
}

function failed(status: number, code: string): Outcome<never> {
  return { ok: false, status, code, message: explain(status, code) };
}

/** Read afresh each time: it can change while a request is out. */
function isOnline(): boolean {
  return navigator.onLine;
}

export async function call<T>(path: string, options: { method?: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string> } = {}): Promise<Outcome<T>> {
  if (!navigator.onLine) return failed(0, 'OFFLINE');
  let response: Response;
  try {
    response = await fetch(`${AUTH}${path}`, {
      method: options.method ?? 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...options.headers },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  } catch {
    const thrown = thrownProblem(isOnline());
    return failed(thrown.status, thrown.code);
  }
  // Not the account service's own answer: a security check in front of it, or no service at all in development.
  const problem = answerProblem({
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get('Content-Type') ?? '',
    redirected: response.redirected,
    url: response.url,
  }, location.origin, import.meta.env.DEV);
  if (problem !== null) return failed(problem.status, problem.code);
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const code = typeof body === 'object' && body !== null && typeof (body as { code?: unknown }).code === 'string'
      ? (body as { code: string }).code
      : '';
    return failed(response.status, code);
  }
  return { ok: true, data: body as T };
}

export function sendCode(email: string, captcha: string): Promise<Outcome<{ success: boolean }>> {
  return call('/email-otp/send-verification-otp', { body: { email, type: 'sign-in' }, headers: { 'x-captcha-response': captcha } });
}

export function signInWithCode(email: string, otp: string): Promise<Outcome<unknown>> {
  return call('/sign-in/email-otp', { body: { email, otp } });
}

/** Starts Google: the server answers with Google's address, carrying state and the PKCE challenge. */
export function startGoogle(callbackURL: string): Promise<Outcome<{ url: string; redirect: boolean }>> {
  return call('/sign-in/social', { body: { provider: 'google', callbackURL, errorCallbackURL: callbackURL, disableRedirect: true } });
}

export function signOut(): Promise<Outcome<unknown>> {
  return call('/sign-out', { body: {} });
}

/** Ends every session, this one included: every device is signed out. */
export function signOutEverywhere(): Promise<Outcome<unknown>> {
  return call('/revoke-sessions', { body: {} });
}

/** Needs a sign-in in the last few minutes (server/auth.ts `FRESH_MINUTES`). */
export function deleteAccount(): Promise<Outcome<{ success: boolean }>> {
  return call('/delete-user', { body: {} });
}

/** The account's own passkeys (D-192), oldest first. */
export async function listPasskeys(): Promise<Outcome<PasskeySummary[]>> {
  const result = await call<unknown>('/passkey/list-user-passkeys', { method: 'GET' });
  return result.ok ? { ok: true, data: toPasskeys(result.data) } : result;
}

export function renamePasskey(id: string, name: string): Promise<Outcome<unknown>> {
  return call('/passkey/update-passkey', { body: { id, name } });
}

/** An admin's last passkey is refused by the server (`LAST_PASSKEY`, server/app.ts). */
export function removePasskey(id: string): Promise<Outcome<unknown>> {
  return call('/passkey/delete-passkey', { body: { id } });
}
