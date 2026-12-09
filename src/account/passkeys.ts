import { createAuthClient } from 'better-auth/client';
import { passkeyClient } from '@better-auth/passkey/client';
import { AUTH, explain, type Outcome } from './api';

/**
 * Passkeys (D-187), through Better Auth's own client: it runs the browser's
 * WebAuthn ceremony (via SimpleWebAuthn) against the server's challenge, which
 * is the part not to write twice. Loaded with the sign-in sheet.
 */
const client = createAuthClient({ baseURL: `${location.origin}${AUTH}`, plugins: [passkeyClient()] });

type BetterAuthError = { readonly status?: number; readonly code?: string; readonly message?: string } | null | undefined;

function outcome(error: BetterAuthError): Outcome<null> {
  if (!error) return { ok: true, data: null };
  const status = error.status ?? 400;
  const code = error.code ?? '';
  // Cancelled at the browser's own prompt: said plainly, as nothing went wrong.
  if (code === 'AUTH_CANCELLED' || code === 'ERROR_CEREMONY_ABORTED' || /cancel/i.test(error.message ?? '')) {
    return { ok: false, status, code: 'CANCELLED', message: 'Passkey cancelled. Try again, or use a code instead.' };
  }
  if (code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return { ok: false, status, code, message: 'This device already has a passkey for your account.' };
  }
  return { ok: false, status, code, message: explain(status, code) };
}

export function passkeysSupported(): boolean {
  return typeof window.PublicKeyCredential === 'function';
}

export async function signInWithPasskey(): Promise<Outcome<null>> {
  if (!navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: explain(0, 'OFFLINE') };
  const result = await client.signIn.passkey();
  return outcome(result.error as BetterAuthError);
}

export async function addPasskey(name: string): Promise<Outcome<null>> {
  if (!navigator.onLine) return { ok: false, status: 0, code: 'OFFLINE', message: explain(0, 'OFFLINE') };
  const result = await client.passkey.addPasskey({ name });
  return outcome(result.error as BetterAuthError);
}
