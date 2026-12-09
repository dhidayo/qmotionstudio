import { describe, expect, it } from 'vitest';
import {
  adminSecurityEmail, hashRecoveryCode, newRecoveryCode, normaliseRecoveryCode, readSignInMethod, signInMethodFor,
} from './adminSecurity';

describe('how a session was signed in (D-189)', () => {
  it('reads the method from the endpoint that made the session', () => {
    expect(signInMethodFor('/passkey/verify-authentication')).toBe('passkey');
    expect(signInMethodFor('/sign-in/email-otp')).toBe('email-code');
    expect(signInMethodFor('/callback/:id')).toBe('google');
    expect(signInMethodFor('/admin-recovery/sign-in')).toBe('recovery');
    expect(signInMethodFor(undefined)).toBe('other');
    expect(signInMethodFor('/update-session')).toBe('other');
  });

  it('treats anything unknown as not a passkey', () => {
    expect(readSignInMethod({ signInMethod: 'passkey' })).toBe('passkey');
    expect(readSignInMethod({ signInMethod: 'Passkey' })).toBe('other');
    expect(readSignInMethod({})).toBe('other');
    expect(readSignInMethod(null)).toBe('other');
  });
});

describe('recovery codes (D-189)', () => {
  it('are twelve characters from 32, at least 10, written in fours, and differ', () => {
    const codes = Array.from({ length: 200 }, newRecoveryCode);
    for (const code of codes) {
      expect(code).toMatch(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
      expect(code.replace(/-/g, '').length).toBeGreaterThanOrEqual(10);
    }
    expect(new Set(codes).size).toBe(200);
  });

  it('are read however they are typed, and refused when they cannot be one', () => {
    expect(normaliseRecoveryCode('k7qm-2xpa-9rtd')).toBe('K7QM2XPA9RTD');
    expect(normaliseRecoveryCode(' K7QM 2XPA 9RTD ')).toBe('K7QM2XPA9RTD');
    expect(normaliseRecoveryCode('K7QM-2XPA-9RT')).toBeNull();
    // 0, 1, I and O are never in a code: easy to misread.
    expect(normaliseRecoveryCode('K7QM-2XPA-9RT0')).toBeNull();
    expect(normaliseRecoveryCode('')).toBeNull();
  });

  it('are hashed with the secret and the account, so the same code differs between admins', async () => {
    const a = await hashRecoveryCode('secret', 'u1', 'K7QM2XPA9RTD');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashRecoveryCode('secret', 'u1', 'K7QM2XPA9RTD')).toBe(a);
    expect(await hashRecoveryCode('secret', 'u2', 'K7QM2XPA9RTD')).not.toBe(a);
    expect(await hashRecoveryCode('other', 'u1', 'K7QM2XPA9RTD')).not.toBe(a);
  });
});

describe('the security email (D-189)', () => {
  it('says what happened and when, and what to do if it was not them, with no links', () => {
    const email = adminSecurityEmail('admin@example.test', 'passkey-removed', Date.UTC(2026, 11, 9, 10, 30), 'You now have 1 passkey.');
    expect(email.subject).toBe('A passkey was removed from your admin account');
    expect(email.text).toContain('Wednesday, 9 December 2026 at 10:30 (UTC)');
    expect(email.text).toContain('You now have 1 passkey.');
    expect(email.text).toContain('If it was not, sign in to the admin console with a passkey now');
    expect(email.html).not.toContain('href');
  });
});
