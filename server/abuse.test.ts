import { describe, expect, it, vi } from 'vitest';
import { TEST_SECRETS, TEST_TOKEN, verifyTurnstile } from './turnstile';
import { takeCodeAllowance } from './limits';
import { applyMigrations, memoryD1 } from './test/d1';

describe('Turnstile (D-187)', () => {
  const base = { ip: '203.0.113.9', hostnames: ['localhost'] } as const;

  it('refuses a missing or oversized token without asking anyone', async () => {
    const fetchImpl = vi.fn();
    expect(await verifyTurnstile({ ...base, secret: 'real', token: null, dev: false, fetchImpl })).toEqual({ ok: false, reason: 'missing' });
    expect(await verifyTurnstile({ ...base, secret: 'real', token: ' ', dev: false, fetchImpl })).toMatchObject({ ok: false });
    expect(await verifyTurnstile({ ...base, secret: 'real', token: 'x'.repeat(2049), dev: false, fetchImpl })).toMatchObject({ ok: false });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('gives the test keys their published answers in development, and refuses them in production', async () => {
    expect(await verifyTurnstile({ ...base, secret: TEST_SECRETS.pass, token: TEST_TOKEN, dev: true })).toEqual({ ok: true });
    expect(await verifyTurnstile({ ...base, secret: TEST_SECRETS.fail, token: TEST_TOKEN, dev: true })).toMatchObject({ ok: false });
    expect(await verifyTurnstile({ ...base, secret: TEST_SECRETS.spent, token: TEST_TOKEN, dev: true })).toMatchObject({ ok: false });
    expect(await verifyTurnstile({ ...base, secret: TEST_SECRETS.pass, token: TEST_TOKEN, dev: false })).toEqual({ ok: false, reason: 'test-key' });
  });

  it('asks Cloudflare with a real key, and accepts only success on our own hostname', async () => {
    const answer = (body: unknown) => vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
    const pass = answer({ success: true, hostname: 'localhost' });
    expect(await verifyTurnstile({ ...base, secret: 'real', token: 't', dev: false, fetchImpl: pass })).toEqual({ ok: true });
    const sent = (pass.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(sent.get('secret')).toBe('real');
    expect(sent.get('response')).toBe('t');
    expect(sent.get('remoteip')).toBe('203.0.113.9');

    expect(await verifyTurnstile({ ...base, secret: 'real', token: 't', dev: false, fetchImpl: answer({ success: false, 'error-codes': ['invalid-input-response'] }) }))
      .toEqual({ ok: false, reason: 'invalid-input-response' });
    expect(await verifyTurnstile({ ...base, secret: 'real', token: 't', dev: false, fetchImpl: answer({ success: true, hostname: 'elsewhere.test' }) }))
      .toEqual({ ok: false, reason: 'hostname' });
  });

  it('fails closed when Cloudflare cannot be reached', async () => {
    const down = vi.fn(() => Promise.reject(new Error('offline')));
    expect(await verifyTurnstile({ ...base, secret: 'real', token: 't', dev: false, fetchImpl: down })).toEqual({ ok: false, reason: 'unreachable' });
  });
});

describe('codes per address (D-187)', () => {
  it('allows three in fifteen minutes, then says how long to wait, whatever the case of the address', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const t = 1_000_000_000_000;
    expect(await takeCodeAllowance(db, 'person@example.test', t)).toEqual({ allowed: true });
    expect(await takeCodeAllowance(db, 'Person@Example.test', t + 1000)).toEqual({ allowed: true });
    expect(await takeCodeAllowance(db, 'person@example.test', t + 2000)).toEqual({ allowed: true });
    expect(await takeCodeAllowance(db, 'person@example.test', t + 60_000)).toEqual({ allowed: false, retryAfterSeconds: 840 });
    // Another address is not affected.
    expect(await takeCodeAllowance(db, 'other@example.test', t + 60_000)).toEqual({ allowed: true });
    // A new window, after fifteen minutes.
    expect(await takeCodeAllowance(db, 'person@example.test', t + 15 * 60_000)).toEqual({ allowed: true });
  });

  it('never stores the address itself', async () => {
    const db = memoryD1();
    applyMigrations(db);
    await takeCodeAllowance(db, 'person@example.test');
    const row = await db.prepare('SELECT key FROM code_send_limit').first<{ key: string }>();
    expect(row?.key).toMatch(/^[0-9a-f]{64}$/);
  });
});
