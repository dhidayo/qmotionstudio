import type { D1Database } from './env';

/**
 * Account lockout for emailed sign-in codes (security pass, 24 December 2026).
 *
 * Each code allows three tries, and each address three codes in fifteen
 * minutes (server/limits.ts), but someone changing network addresses could
 * keep going all year. So wrong codes are counted per address, whoever tries
 * them: after `LOCKOUT.max` in a day, signing in with a code to that address
 * pauses until the day is out. A right code clears the count. Passkeys and
 * Google are not affected, so nobody can lock the real person out of their
 * account by guessing on purpose.
 */
export const LOCKOUT = { windowMs: 24 * 60 * 60_000, max: 10, lockMs: 24 * 60 * 60_000 } as const;

export const SIGN_IN_PAUSED = 'SIGN_IN_PAUSED';

async function keyFor(email: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`sign-in:${email.trim().toLowerCase()}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Seconds until codes work again for this address, or 0 when they do now. */
export async function lockedFor(db: D1Database, email: string, now: number = Date.now()): Promise<number> {
  const row = await db.prepare('SELECT locked_until FROM sign_in_failure WHERE key = ?').bind(await keyFor(email)).first<{ locked_until: number | null }>();
  if (row === null || row.locked_until === null || row.locked_until <= now) return 0;
  return Math.max(1, Math.ceil((row.locked_until - now) / 1000));
}

/** Counts one wrong code; returns true when this one locks the address. One statement, so tries at once all count. */
export async function noteWrongCode(db: D1Database, email: string, now: number = Date.now()): Promise<boolean> {
  const row = await db.prepare(
    `INSERT INTO sign_in_failure (key, count, window_start, locked_until) VALUES (?1, 1, ?2, NULL)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END,
       locked_until = CASE WHEN locked_until IS NOT NULL AND locked_until > ?2 THEN locked_until ELSE NULL END
     RETURNING count, locked_until`,
  ).bind(await keyFor(email), now, LOCKOUT.windowMs).first<{ count: number; locked_until: number | null }>();
  if (Math.random() < 0.05) await db.prepare('DELETE FROM sign_in_failure WHERE window_start < ? AND (locked_until IS NULL OR locked_until < ?)').bind(now - LOCKOUT.windowMs, now).run();
  if (row === null || row.count < LOCKOUT.max || (row.locked_until !== null && row.locked_until > now)) return false;
  await db.prepare('UPDATE sign_in_failure SET locked_until = ? WHERE key = ?').bind(now + LOCKOUT.lockMs, await keyFor(email)).run();
  return true;
}

/** A right code: the count starts again. */
export async function clearWrongCodes(db: D1Database, email: string): Promise<void> {
  await db.prepare('DELETE FROM sign_in_failure WHERE key = ?').bind(await keyFor(email)).run();
}
