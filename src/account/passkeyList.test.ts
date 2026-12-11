import { describe, expect, it } from 'vitest';
import {
  PASSKEY_ALREADY, PASSKEY_CANCELLED, PASSKEY_NAME_MAX, PASSKEY_UNSUPPORTED,
  checkPasskeyName, deviceLabel, newPasskeyName, passkeyCount, passkeyDetail, passkeyLabel, passkeyProblem, removalNote, toPasskeys,
} from './passkeyList';

describe('the passkeys list in the account menu (D-192)', () => {
  it('reads the server list, oldest first, leaving out anything odd', () => {
    const list = toPasskeys([
      { id: 'b', name: 'Laptop', createdAt: '2026-12-09T10:00:00.000Z', backedUp: false, deviceType: 'singleDevice', publicKey: 'x' },
      { id: 'a', name: '  ', createdAt: Date.UTC(2026, 11, 1), backedUp: true },
      { name: 'no id' },
      null,
      { id: 'c', name: 'Phone', createdAt: 'not a date', deviceType: 'multiDevice' },
    ]);
    expect(list.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(list[0]).toEqual({ id: 'c', name: 'Phone', createdAt: null, synced: true });
    expect(list[1]).toMatchObject({ name: null, synced: true });
    expect(list[2]).toMatchObject({ name: 'Laptop', synced: false });
    expect(toPasskeys({ not: 'a list' })).toEqual([]);
  });

  it('names and describes each passkey in plain words', () => {
    const [unnamed, named] = toPasskeys([
      { id: 'a', name: 'Laptop', createdAt: Date.UTC(2026, 11, 9, 12), backedUp: false },
      { id: 'b', createdAt: 'unknown' },
    ]);
    expect(named && passkeyLabel(named)).toBe('Laptop');
    expect(named && passkeyDetail(named)).toBe('Added 9 Dec 2026 · This device only');
    expect(unnamed && passkeyLabel(unnamed)).toBe('Passkey');
    expect(unnamed && passkeyDetail(unnamed)).toBe('Added on an unknown day · This device only');
  });

  it('counts them beside the row', () => {
    expect(passkeyCount(null)).toBe('…');
    expect(passkeyCount(0)).toBe('None yet');
    expect(passkeyCount(3)).toBe('3');
  });

  it('checks a new name before it is sent', () => {
    expect(checkPasskeyName('  My   phone ')).toEqual({ ok: true, name: 'My phone' });
    expect(checkPasskeyName('   ')).toMatchObject({ ok: false });
    expect(checkPasskeyName('x'.repeat(PASSKEY_NAME_MAX + 1))).toMatchObject({ ok: false });
    expect(checkPasskeyName('x'.repeat(PASSKEY_NAME_MAX))).toMatchObject({ ok: true });
  });

  it('says what removing one means, the server keeping an admin’s last', () => {
    expect(removalNote(1, true)).toMatch(/admin console needs one/);
    expect(removalNote(1, false)).toMatch(/code sent to your email/);
    expect(removalNote(2, true)).toMatch(/other passkeys still will/);
  });

  it('turns the browser’s passkey errors into one plain sentence', () => {
    expect(passkeyProblem('ERROR_CEREMONY_ABORTED', 'Registration was cancelled')).toEqual({ code: 'CANCELLED', message: PASSKEY_CANCELLED });
    expect(passkeyProblem('ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY', 'The operation either timed out or was not allowed.')?.code).toBe('CANCELLED');
    expect(passkeyProblem('AUTH_CANCELLED', '')?.code).toBe('CANCELLED');
    expect(passkeyProblem('ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED', '')).toEqual({ code: 'ALREADY_REGISTERED', message: PASSKEY_ALREADY });
    expect(passkeyProblem('UNKNOWN_ERROR', 'WebAuthn is not supported in this browser')).toEqual({ code: 'UNSUPPORTED', message: PASSKEY_UNSUPPORTED });
    // The server's own refusals are explained by the server's code.
    expect(passkeyProblem('PASSKEY_REQUIRED', 'Sign in with one of your passkeys to add another.')).toBeNull();
    expect(passkeyProblem('LAST_PASSKEY', 'This is your last passkey.')).toBeNull();
  });

  it('names a new passkey by its device and day', () => {
    const day = Date.UTC(2026, 11, 10, 12);
    expect(newPasskeyName(day, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15')).toBe('iPhone, 10 Dec 2026');
    expect(newPasskeyName(day, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36')).toBe('Mac, 10 Dec 2026');
    expect(newPasskeyName(day, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows PC, 10 Dec 2026');
    expect(newPasskeyName(day, '')).toBe('Passkey, 10 Dec 2026');
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36')).toBe('Android phone');
    expect(deviceLabel('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)')).toBe('Chromebook');
  });
});
