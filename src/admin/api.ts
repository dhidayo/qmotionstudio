import { getAccountState } from '@/account/account';

/**
 * The admin console's calls to `/api/admin/` (D-189).
 *
 * The server decides everything: who is an admin, what may change, and
 * whether the sign-in is recent enough. When it answers SESSION_NOT_FRESH,
 * the console asks the admin to confirm it is them with their passkey (only
 * a passkey will do) and sends the change once more.
 */

export type AdminResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
      /** Per field, for a form the server refused. */
      readonly problems?: Readonly<Record<string, string>>;
    };

export const ADMIN_API = '/api/admin';

async function send<T>(path: string, init: RequestInit): Promise<AdminResult<T>> {
  let response: Response;
  try {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    response = await fetch(`${ADMIN_API}${path}`, { credentials: 'same-origin', ...init, headers });
  } catch {
    return { ok: false, status: 0, code: 'OFFLINE', message: navigator.onLine ? 'The account service could not be reached. Try again.' : 'You are offline.' };
  }
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('application/json')) {
    return { ok: false, status: response.status, code: 'UNREACHABLE', message: 'The account service is not running here.' };
  }
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (response.ok) return { ok: true, data: body as T };
  const b = (typeof body === 'object' && body !== null ? body : {}) as { code?: unknown; message?: unknown; problems?: unknown };
  return {
    ok: false,
    status: response.status,
    code: typeof b.code === 'string' ? b.code : 'ERROR',
    message: typeof b.message === 'string' ? b.message : 'That did not work. Try again.',
    ...(typeof b.problems === 'object' && b.problems !== null ? { problems: b.problems as Record<string, string> } : {}),
  };
}

export function adminGet<T>(path: string): Promise<AdminResult<T>> {
  return send<T>(path, { method: 'GET' });
}

/**
 * A change. `what` finishes the sentence "To …, use your passkey again",
 * for the confirm-it-is-you window: "change this account's plan".
 */
export async function adminChange<T>(path: string, body: unknown, what: string): Promise<AdminResult<T>> {
  const post = (): Promise<AdminResult<T>> => send<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const first = await post();
  if (first.ok || first.code !== 'SESSION_NOT_FRESH') return first;
  const me = getAccountState().account;
  if (me === null) return first;
  const { confirmWithPasskey } = await import('./passkeyConfirm');
  if (!await confirmWithPasskey(what)) {
    return { ok: false, status: 403, code: 'NOT_CONFIRMED', message: 'Nothing was changed. Confirm it is you to make changes.' };
  }
  // A passkey of another account would have signed that one in: change nothing.
  if (getAccountState().account?.id !== me.id) {
    return { ok: false, status: 403, code: 'OTHER_ACCOUNT', message: 'That signed in another account. Nothing was changed.' };
  }
  return post();
}
