import { afterEach, describe, expect, it, vi } from 'vitest';
import { SECURITY_CHECK, SECURITY_CHECK_MESSAGE } from './api';
import type * as Passkeys from './passkeys';

/**
 * The passkey button's wait always ends (D-204): when getting the server's
 * options fails, the sign-in answers with the reason instead of waiting for a
 * passkey prompt that never comes.
 */

const ORIGIN = 'https://stovida.example.test';

async function load(answer: () => Promise<Response>): Promise<typeof Passkeys> {
  vi.resetModules();
  // As built for the site: in development a page from Vite means no service is running.
  vi.stubEnv('DEV', false);
  vi.stubGlobal('location', new URL(`${ORIGIN}/`));
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('window', { PublicKeyCredential: function PublicKeyCredential() { /* present */ } });
  vi.stubGlobal('fetch', vi.fn(answer));
  return import('./passkeys');
}

function answered(body: string, type: string, url = `${ORIGIN}/api/auth/passkey/generate-authenticate-options`): Response {
  const response = new Response(body, { status: 200, headers: { 'Content-Type': type } });
  Object.defineProperty(response, 'url', { value: url });
  return response;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('signing in with a passkey when the options cannot be had', () => {
  it('stops waiting when a security check answers with a page of its own', async () => {
    const passkeys = await load(() => Promise.resolve(answered('<!doctype html><title>Just a moment</title>', 'text/html')));
    await expect(passkeys.signInWithPasskey()).resolves.toMatchObject({ ok: false, code: SECURITY_CHECK, message: SECURITY_CHECK_MESSAGE });
  });

  it('stops waiting when the request is redirected to another site', async () => {
    const passkeys = await load(() => Promise.resolve(answered('{}', 'application/json', 'https://login.example.test/')));
    await expect(passkeys.signInWithPasskey()).resolves.toMatchObject({ ok: false, code: SECURITY_CHECK });
  });

  it('stops waiting when the request throws while online', async () => {
    const passkeys = await load(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(passkeys.signInWithPasskey()).resolves.toMatchObject({ ok: false, code: SECURITY_CHECK });
  });

  it('says offline before asking at all', async () => {
    const passkeys = await load(() => Promise.reject(new TypeError('Failed to fetch')));
    vi.stubGlobal('navigator', { onLine: false });
    await expect(passkeys.signInWithPasskey()).resolves.toMatchObject({ ok: false, code: 'OFFLINE' });
  });
});
