import { describe, expect, it } from 'vitest';
import { Refusal, isAdmin, parseAdminEmails, requireAdmin, roleFor } from './admin';
import { applyMigrations, memoryD1 } from './test/d1';
import { syncRole } from './auth';

describe('the admin rule (D-187)', () => {
  const admins = parseAdminEmails(' Admin@Example.test , second@example.test,not-an-address,, ');

  it('reads the list without case, spaces or junk', () => {
    expect([...admins]).toEqual(['admin@example.test', 'second@example.test']);
    expect(parseAdminEmails(undefined).size).toBe(0);
  });

  it('gives admin to a verified address on the list, and to nobody else', () => {
    expect(roleFor({ email: 'ADMIN@example.test', emailVerified: true }, admins)).toBe('admin');
    expect(roleFor({ email: 'admin@example.test', emailVerified: false }, admins)).toBe('user');
    expect(roleFor({ email: 'someone@example.test', emailVerified: true }, admins)).toBe('user');
    expect(roleFor({ email: 'admin@example.test', emailVerified: true }, new Set())).toBe('user');
  });

  it('takes admin away at once when the address leaves the list, even with the role still stored', () => {
    const user = { id: 'u1', email: 'admin@example.test', emailVerified: true, role: 'admin' };
    expect(isAdmin(user, admins)).toBe(true);
    expect(isAdmin(user, parseAdminEmails('second@example.test'))).toBe(false);
    expect(isAdmin({ ...user, role: 'user' }, admins)).toBe(false);
  });

  it('guards: no session is 401, not admin is 403, an admin with a passkey passes', () => {
    const user = { id: 'u1', email: 'admin@example.test', emailVerified: true, role: 'admin' };
    const passkey = { signInMethod: 'passkey' };
    expect(requireAdmin({ user, session: passkey }, admins)).toBe(user);
    expect(() => requireAdmin(null, admins)).toThrow(Refusal);
    try { requireAdmin(null, admins); } catch (error) { expect((error as Refusal).status).toBe(401); }
    try { requireAdmin({ user: { ...user, email: 'x@example.test' }, session: passkey }, admins); } catch (error) { expect((error as Refusal).status).toBe(403); }
  });

  it('lets an admin in only with a passkey; a recovery code only where allowed (D-189)', () => {
    const user = { id: 'u1', email: 'admin@example.test', emailVerified: true, role: 'admin' };
    const refusal = (run: () => unknown): Refusal | null => { try { run(); return null; } catch (error) { return error as Refusal; } };
    for (const method of ['email-code', 'google', 'other', undefined, null, 'PASSKEY']) {
      const r = refusal(() => requireAdmin({ user, session: { signInMethod: method } }, admins));
      expect(r?.status, String(method)).toBe(403);
      expect(r?.code, String(method)).toBe('PASSKEY_REQUIRED');
    }
    expect(refusal(() => requireAdmin({ user }, admins))?.code).toBe('PASSKEY_REQUIRED');
    expect(refusal(() => requireAdmin({ user, session: { signInMethod: 'recovery' } }, admins))?.code).toBe('NEW_PASSKEY_REQUIRED');
    expect(requireAdmin({ user, session: { signInMethod: 'recovery' } }, admins, { allowRecovery: true })).toBe(user);
    // Someone who is not an admin hears only "not an admin", whatever the method.
    expect(refusal(() => requireAdmin({ user: { ...user, role: 'user' }, session: { signInMethod: 'email-code' } }, admins))?.code).toBe('FORBIDDEN');
  });

  it('stores the role at sign-in, records it, and removes it when the list changes', async () => {
    const db = memoryD1();
    applyMigrations(db);
    const now = new Date().toISOString();
    await db.prepare('INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, role) VALUES (?, ?, ?, 1, ?, ?, ?)')
      .bind('u1', '', 'admin@example.test', now, now, 'user').run();

    expect(await syncRole(db, 'u1', admins)).toBe('admin');
    expect((await db.prepare('SELECT role FROM user WHERE id = ?').bind('u1').first<{ role: string }>())?.role).toBe('admin');
    expect(await syncRole(db, 'u1', admins)).toBe('admin');
    expect(await syncRole(db, 'u1', parseAdminEmails(''))).toBe('user');

    const log = await db.prepare('SELECT action, target_id FROM audit_log ORDER BY at').all<{ action: string; target_id: string }>();
    expect(log.results.map((row) => row.action).sort()).toEqual(['role.granted', 'role.removed']);
    expect(await syncRole(db, 'missing', admins)).toBeNull();
  });
});
