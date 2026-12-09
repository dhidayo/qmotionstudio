import type { D1Database } from './env';

/**
 * How often codes may be sent to one address (D-187).
 *
 * Better Auth limits each path per IP address (server/auth.ts); this limits
 * each email address, whoever asks, so nobody can fill another person's inbox
 * from many addresses. Kept in D1, because each request may land on a
 * different Worker, and keyed by a hash of the address, so the table never
 * holds the address itself.
 */

export type LimitRule = { readonly windowMs: number; readonly max: number };

/** Three codes in fifteen minutes per address: enough for a typo and a resend. */
export const CODES_PER_ADDRESS: LimitRule = { windowMs: 15 * 60_000, max: 3 };

export type LimitVerdict = { readonly allowed: true } | { readonly allowed: false; readonly retryAfterSeconds: number };

async function keyFor(email: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`code:${email.trim().toLowerCase()}`));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Counts one more code for this address and says whether it may be sent. One
 * statement, so two requests at once cannot both slip under the limit.
 */
export async function takeCodeAllowance(
  db: D1Database,
  email: string,
  now: number = Date.now(),
  rule: LimitRule = CODES_PER_ADDRESS,
): Promise<LimitVerdict> {
  const key = await keyFor(email);
  const row = await db
    .prepare(
      `INSERT INTO code_send_limit (key, count, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
       RETURNING count, window_start`,
    )
    .bind(key, now, rule.windowMs)
    .first<{ count: number; window_start: number }>();
  // Now and then, the old windows are cleared away; it is one cheap statement.
  if (Math.random() < 0.05) await db.prepare('DELETE FROM code_send_limit WHERE window_start < ?').bind(now - rule.windowMs).run();
  if (row === null || row.count <= rule.max) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((row.window_start + rule.windowMs - now) / 1000)) };
}
