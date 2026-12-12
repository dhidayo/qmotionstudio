import { createAuthClient } from 'better-auth/client';
import { passkeyClient } from '@better-auth/passkey/client';
import { AUTH, answerProblem, explain, thrownProblem, type Outcome } from './api';
import { PASSKEY_UNSUPPORTED, passkeyProblem } from './passkeyList';

/**
 * Passkeys (D-187), through Better Auth's own client: it runs the browser's
 * WebAuthn ceremony (via SimpleWebAuthn) against the server's challenge, which
 * is the part not to write twice. Loaded with the sign-in sheet.
 *
 * Its requests go through `checkedFetch` (D-204): an answer that is not the
 * account service's own (a security check in front of it, a redirect
 * elsewhere), or one that never comes, stops the wait with the same words
 * as the sheet's other ways in, rather than leaving "Waiting for your
 * passkey…" on screen for ever.
 */

/** How long the server's half may take; the person's own time at the passkey prompt is not counted. */
export const PASSKEY_REQUEST_MS = 20_000;

class NotTheService extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

/** `fetch`, refusing what is not the account service's own answer, and giving up after a while. */
export async function checkedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(PASSKEY_REQUEST_MS) });
  } catch {
    const thrown = thrownProblem(navigator.onLine);
    throw new NotTheService(thrown.status, thrown.code);
  }
  const problem = answerProblem({
    ok: response.ok,
    status: response.status,
    contentType: response.headers.get('Content-Type') ?? '',
    redirected: response.redirected,
    url: response.url,
  }, location.origin, import.meta.env.DEV);
  if (problem !== null) throw new NotTheService(problem.status, problem.code);
  return response;
}

const client = createAuthClient({
  baseURL: `${location.origin}${AUTH}`,
  plugins: [passkeyClient()],
  fetchOptions: { customFetchImpl: checkedFetch },
});

type BetterAuthError = { readonly status?: number; readonly code?: string; readonly message?: string } | null | undefined;

function outcome(error: BetterAuthError): Outcome<null> {
  if (!error) return { ok: true, data: null };
  const status = error.status ?? 400;
  const code = error.code ?? '';
  // Cancelled at the browser's own prompt, a device that cannot, or one already added: said plainly (D-192).
  const said = passkeyProblem(code, error.message ?? '');
  if (said !== null) return { ok: false, status, code: said.code, message: said.message };
  return { ok: false, status, code, message: explain(status, code) };
}

/** Whatever went wrong on the way, as an outcome: a passkey's wait always ends (D-204). */
function caught(error: unknown): Outcome<null> {
  const { status, code } = error instanceof NotTheService ? error : thrownProblem(navigator.onLine);
  return { ok: false, status, code, message: explain(status, code) };
}

/** Better Auth's client keeps a failed request's error in `error.error` when the fetch itself threw. */
function fromResult(result: { error?: unknown }): Outcome<null> {
  const error = result.error as (BetterAuthError & { error?: unknown }) | null | undefined;
  if (error?.error instanceof NotTheService) return caught(error.error);
  return outcome(error);
}

export function passkeysSupported(): boolean {
  return typeof window.PublicKeyCredential === 'function';
}

export async function signInWithPasskey(): Promise<Outcome<null>> {
  if (!navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: explain(0, 'OFFLINE') };
  if (!passkeysSupported()) return { ok: false, status: 0, code: 'UNSUPPORTED', message: PASSKEY_UNSUPPORTED };
  try {
    return fromResult(await client.signIn.passkey());
  } catch (error) {
    return caught(error);
  }
}

export async function addPasskey(name: string): Promise<Outcome<null>> {
  if (!navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: explain(0, 'OFFLINE') };
  if (!passkeysSupported()) return { ok: false, status: 0, code: 'UNSUPPORTED', message: PASSKEY_UNSUPPORTED };
  try {
    return fromResult(await client.passkey.addPasskey({ name }));
  } catch (error) {
    return caught(error);
  }
}
