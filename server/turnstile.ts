/**
 * Cloudflare Turnstile, checked before a sign-in code is emailed (D-187).
 *
 * "Email me a code" is the one request that costs something every time (an
 * email, and a little of the sender's reputation), so it is the one that
 * proves a person asked. The token comes in the `x-captcha-response` header.
 *
 * Cloudflare publishes test keys whose answers are fixed: the secret
 * 1x…AA passes every token, 2x…AA fails every one, 3x…AA reports it spent.
 * In the development build those answers are given here, without a request to
 * Cloudflare, so the local suite runs offline and the same; production always
 * asks Cloudflare, and refuses to start with a test key at all
 * (server/config.ts).
 */

export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export const TEST_SECRETS = {
  pass: '1x0000000000000000000000000000000AA',
  fail: '2x0000000000000000000000000000000AA',
  spent: '3x0000000000000000000000000000000AA',
} as const;

/** What Cloudflare's test site key 1x00000000000000000000AA hands the page. */
export const TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

export type TurnstileVerdict = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export async function verifyTurnstile(options: {
  readonly secret: string;
  readonly token: string | null;
  readonly ip: string | null;
  readonly dev: boolean;
  /** Where the widget must have run: the site's own hostnames. */
  readonly hostnames: readonly string[];
  readonly fetchImpl?: typeof fetch;
}): Promise<TurnstileVerdict> {
  const { secret, token, ip, dev, hostnames } = options;
  // Cloudflare's tokens are at most 2048 characters.
  if (token === null || token.trim() === '') return { ok: false, reason: 'missing' };
  if (token.length > 2048) return { ok: false, reason: 'malformed' };

  const test = Object.entries(TEST_SECRETS).find(([, value]) => value === secret)?.[0];
  if (test !== undefined) {
    if (!dev) return { ok: false, reason: 'test-key' };
    return test === 'pass' ? { ok: true } : { ok: false, reason: test === 'spent' ? 'timeout-or-duplicate' : 'invalid-input-response' };
  }

  const body = new FormData();
  body.set('secret', secret);
  body.set('response', token);
  if (ip !== null) body.set('remoteip', ip);
  let result: { success?: unknown; hostname?: unknown; 'error-codes'?: unknown };
  try {
    const response = await (options.fetchImpl ?? fetch)(SITEVERIFY_URL, { method: 'POST', body });
    if (!response.ok) return { ok: false, reason: `siteverify-${response.status}` };
    result = await response.json() as typeof result;
  } catch {
    // Unreachable is a refusal: the check fails closed.
    return { ok: false, reason: 'unreachable' };
  }
  if (result.success !== true) {
    const codes = Array.isArray(result['error-codes']) ? result['error-codes'].join(',') : 'failed';
    return { ok: false, reason: codes || 'failed' };
  }
  if (hostnames.length > 0 && (typeof result.hostname !== 'string' || !hostnames.includes(result.hostname))) {
    return { ok: false, reason: 'hostname' };
  }
  return { ok: true };
}
