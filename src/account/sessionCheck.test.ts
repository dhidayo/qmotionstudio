import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AccountModule from './account';

const reload = vi.hoisted(() => ({ onSecurityCheck: vi.fn(() => 'reloaded' as const), clearReloadNotice: vi.fn() }));
vi.mock('./securityReload', () => reload);
vi.mock('@/plans/trialNotice', () => ({ getTrialStatus: () => null, refreshTrialStatus: () => Promise.resolve(), setTrialStatus: () => undefined }));

const ORIGIN = 'https://stovida.example.test';

type Answer = { status?: number; type?: string; url?: string; redirected?: boolean; body?: unknown };

function answer({ status = 200, type = 'application/json', url = `${ORIGIN}/api/auth/get-session`, redirected = false, body = null }: Answer): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    redirected,
    url,
    headers: new Headers({ 'Content-Type': type }),
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

async function freshAccount(): Promise<typeof AccountModule> {
  vi.resetModules();
  return import('./account');
}

describe('the session check (D-209)', () => {
  beforeEach(() => {
    reload.onSecurityCheck.mockClear();
    reload.clearReloadNotice.mockClear();
    const items = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => { items.set(key, value); },
      removeItem: (key: string) => { items.delete(key); },
    });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('location', { origin: ORIGIN });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reads a security check as unknown, not signed out, and reloads past it', async () => {
    // Cloudflare Access's sign-in page, reached by a redirect away from the site.
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(answer({ type: 'text/html', url: 'https://team.cloudflareaccess.example.test/login', redirected: true }))));
    const account = await freshAccount();
    const state = await account.refreshAccount();
    expect(state.status).toBe('checking');
    expect(account.isSignedIn()).toBe(false);
    expect(reload.onSecurityCheck).toHaveBeenCalledTimes(1);
  });

  it('reads a request stopped on the way, while online, as a security check too', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    const account = await freshAccount();
    expect((await account.askSession()).kind).toBe('security-check');
    expect((await account.refreshAccount()).status).toBe('checking');
  });

  it('keeps the last known account when the check steps in later', async () => {
    const fetch = vi.fn(() => Promise.resolve(answer({ body: { user: { id: 'u1', email: 'ada@example.test', name: 'Ada' } } })));
    vi.stubGlobal('fetch', fetch);
    const account = await freshAccount();
    expect((await account.refreshAccount()).status).toBe('signed-in');
    fetch.mockImplementation(() => Promise.resolve(answer({ status: 403, type: 'text/html', redirected: true })));
    const state = await account.refreshAccount();
    expect(state.status).toBe('signed-in');
    expect(state.account?.email).toBe('ada@example.test');
    expect(reload.onSecurityCheck).toHaveBeenCalledTimes(1);
  });

  it('still reads the service’s own answer of nobody as signed out', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(answer({ body: null }))));
    const account = await freshAccount();
    expect((await account.refreshAccount()).status).toBe('signed-out');
    expect(reload.onSecurityCheck).not.toHaveBeenCalled();
    expect(reload.clearReloadNotice).toHaveBeenCalled();
  });

  it('offline, is signed out for now without a reload', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    const account = await freshAccount();
    expect((await account.refreshAccount()).status).toBe('signed-out');
    expect(reload.onSecurityCheck).not.toHaveBeenCalled();
  });
});
