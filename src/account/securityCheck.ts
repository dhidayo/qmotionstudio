/**
 * Telling the account service's own answers from a security check in front
 * of it (D-204). Kept apart from ./api.ts (D-209) so the session check that
 * runs as every page opens (./account.ts) can use it without loading the
 * sign-in code.
 */

/**
 * Something in front of the Worker answered instead of it (D-204): a
 * security check (Cloudflare's browser check, or Cloudflare Access on the
 * test version) sent a page of its own or a redirect elsewhere, which the
 * account service never saw. A reload lets the browser pass the check again.
 */
export const SECURITY_CHECK = 'SECURITY_CHECK';
export const SECURITY_CHECK_MESSAGE = "The site's security check needs refreshing. Reload the page, then try again.";

/**
 * Whether an answer is the account service's own. Not when it was
 * redirected away from this site, or is not JSON: the service always answers
 * in JSON. In a development build a page from this site with no redirect is
 * Vite with no service running (plain `npm run dev`), said as such.
 */
function isElsewhere(url: string, origin: string): boolean {
  try { return url !== '' && new URL(url).origin !== origin; } catch { return true; }
}

export function answerProblem(answer: {
  readonly ok: boolean;
  readonly status: number;
  readonly contentType: string;
  readonly redirected: boolean;
  readonly url: string;
}, origin: string, dev = false): { readonly status: number; readonly code: string } | null {
  if (isElsewhere(answer.url, origin) || answer.status === 0) return { status: 0, code: SECURITY_CHECK };
  if (answer.contentType.toLowerCase().includes('application/json')) return null;
  if (dev && !answer.redirected) return { status: answer.ok ? 503 : answer.status, code: 'UNREACHABLE' };
  return { status: answer.status, code: SECURITY_CHECK };
}

/** A request that threw: offline is offline; online, something between here and the service stopped it. */
export function thrownProblem(online: boolean): { readonly status: number; readonly code: string } {
  return online ? { status: 0, code: SECURITY_CHECK } : { status: 0, code: 'OFFLINE' };
}
