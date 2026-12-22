import { describe, expect, it } from 'vitest';
import { applyMigrations, memoryD1 } from '../test/d1';
import { pkceChallenge, pkceVerifier, randomToken, seal, signMedia, socialKeys, unseal, verifyMedia, SocialKeyError } from './crypto';
import { STATE_TTL_MS, saveState, takeState } from './store';

/*
 * The secrets of posting to social media (D-226): tokens sealed with AES-GCM,
 * PKCE, the OAuth state bound to its account and session, and the signed
 * file address.
 */

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i + 1)));
const OTHER_KEY = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => 200 - i)));

describe('the token key', () => {
  it('must be 32 bytes of base64', async () => {
    await expect(socialKeys(undefined)).rejects.toBeInstanceOf(SocialKeyError);
    await expect(socialKeys('c2hvcnQ=')).rejects.toBeInstanceOf(SocialKeyError);
    await expect(socialKeys('not base64 at all!')).rejects.toBeInstanceOf(SocialKeyError);
    await expect(socialKeys(KEY)).resolves.toBeDefined();
  });
});

describe('sealing tokens (AES-GCM)', () => {
  it('opens what it sealed, and the sealed text holds nothing of the token', async () => {
    const keys = await socialKeys(KEY);
    const sealed = await seal(keys, '{"accessToken":"token-abc"}', 'tokens:owner:x:1');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('token-abc');
    expect(await unseal(keys, sealed, 'tokens:owner:x:1')).toBe('{"accessToken":"token-abc"}');
  });

  it('uses a fresh IV each time', async () => {
    const keys = await socialKeys(KEY);
    expect(await seal(keys, 'same', 'c')).not.toBe(await seal(keys, 'same', 'c'));
  });

  it('refuses another context, another key, or a changed value', async () => {
    const keys = await socialKeys(KEY);
    const sealed = await seal(keys, 'secret', 'tokens:ada:x:1');
    expect(await unseal(keys, sealed, 'tokens:grace:x:1')).toBeNull();
    expect(await unseal(await socialKeys(OTHER_KEY), sealed, 'tokens:ada:x:1')).toBeNull();
    const [v, iv, body = ''] = sealed.split('.');
    const flipped = `${v ?? ''}.${iv ?? ''}.${(body[0] === 'A' ? 'B' : 'A') + body.slice(1)}`;
    expect(await unseal(keys, flipped, 'tokens:ada:x:1')).toBeNull();
    expect(await unseal(keys, 'v2.abc.def', 'tokens:ada:x:1')).toBeNull();
    expect(await unseal(keys, 'rubbish', 'tokens:ada:x:1')).toBeNull();
  });
});

describe('PKCE (RFC 7636)', () => {
  it('matches the RFC example challenge', async () => {
    expect(await pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('makes verifiers of the allowed length and characters, each different', () => {
    const one = pkceVerifier();
    expect(one).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    expect(pkceVerifier()).not.toBe(one);
    expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('the OAuth state', () => {
  async function setUp(): Promise<{ db: ReturnType<typeof memoryD1>; keys: Awaited<ReturnType<typeof socialKeys>> }> {
    const db = memoryD1();
    applyMigrations(db);
    return { db, keys: await socialKeys(KEY) };
  }
  const base = { state: randomToken(), ownerId: 'owner-a', sessionId: 'session-a', platform: 'x' as const };

  it('is kept as a hash, gives back its verifier once, and only once', async () => {
    const { db, keys } = await setUp();
    await saveState(db, keys, { ...base, verifier: 'verifier-1', now: 1000 });
    const row = db.sqlite.prepare('SELECT state_hash, verifier FROM social_oauth_state').get() as { state_hash: string; verifier: string };
    expect(row.state_hash).not.toBe(base.state);
    expect(row.verifier).not.toContain('verifier-1');
    expect(await takeState(db, keys, { ...base, now: 2000 })).toBe('verifier-1');
    expect(await takeState(db, keys, { ...base, now: 2000 })).toBeNull();
  });

  it('is refused for another account, another session, another platform, or after ten minutes; and is used up', async () => {
    const { db, keys } = await setUp();
    for (const wrong of [{ ownerId: 'owner-b' }, { sessionId: 'session-b' }, { platform: 'linkedin' as const }]) {
      const state = randomToken();
      await saveState(db, keys, { ...base, state, verifier: 'v', now: 1000 });
      expect(await takeState(db, keys, { ...base, state, ...wrong, now: 2000 })).toBeNull();
      expect(await takeState(db, keys, { ...base, state, now: 2000 })).toBeNull();
    }
    const late = randomToken();
    await saveState(db, keys, { ...base, state: late, verifier: 'v', now: 1000 });
    expect(await takeState(db, keys, { ...base, state: late, now: 1000 + STATE_TTL_MS + 1 })).toBeNull();
    expect(await takeState(db, keys, { ...base, state: 'short', now: 1000 })).toBeNull();
  });
});

describe('the signed file address', () => {
  it('works until it expires, for that file only', async () => {
    const keys = await socialKeys(KEY);
    const signature = await signMedia(keys, 'media-1', 5000);
    expect(await verifyMedia(keys, 'media-1', 5000, signature, 4000)).toBe(true);
    expect(await verifyMedia(keys, 'media-1', 5000, signature, 5001)).toBe(false);
    expect(await verifyMedia(keys, 'media-2', 5000, signature, 4000)).toBe(false);
    expect(await verifyMedia(keys, 'media-1', 6000, signature, 4000)).toBe(false);
    expect(await verifyMedia(await socialKeys(OTHER_KEY), 'media-1', 5000, signature, 4000)).toBe(false);
    expect(await verifyMedia(keys, 'media-1', 5000, '!!!', 4000)).toBe(false);
    expect(await verifyMedia(keys, 'media-1', Number.NaN, signature, 4000)).toBe(false);
  });
});
